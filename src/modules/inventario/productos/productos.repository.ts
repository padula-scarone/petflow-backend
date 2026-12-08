import { Prisma } from "../../../generated/prisma/client.js";
import type { EstadoRegistro, FormatoVenta, MotivoBajaProducto, UnidadMedida } from "../../../generated/prisma/enums.js";
import { prisma } from "../../../shared/prisma.js";
import type {
  DetalleLeido,
  FiltroCatalogo,
  ImagenDeProducto,
  PaginaCatalogo,
  ProductoLeido,
  ProveedorDeProducto,
} from "./productos.types.js";

// Las consultas del catálogo son SQL a propósito: sin `relationJoins` (que exige tocar el esquema), Prisma pide cada
// relación en una sentencia aparte (4 el listado y 5 el detalle), y cada viaje a la base es caro.
// Los nombres de tablas y columnas son los físicos y TypeScript NO los valida.
// Reglas: valores siempre como parámetros de `Prisma.sql`; columnas nombradas una por una (nunca `*` ni la fila
// entera como JSON, que traería datos de gestión); `::text` en importes, cantidades y enums; `::int` en el conteo.

// --- TIPOS DEL REPOSITORIO ---

/** Columnas comunes al listado y al detalle, tal como las devuelve la base. */
type FilaSqlProducto = {
  id_producto: number;
  nombre: string;
  id_categoria: number;
  nombre_categoria: string;
  unidad_medida: UnidadMedida;
  formato_venta: FormatoVenta;
  precio_texto: string;
  stock_fisico_texto: string;
  stock_minimo_texto: string;
  estado: EstadoRegistro;
  codigo_barras: string | null;
  /** Solo existe si la consulta incluyó los datos de gestión. */
  costo_texto?: string;
};

/** Fila del listado con un producto. */
type FilaSqlElemento = FilaSqlProducto & {
  total_registros: number;
  url_imagen_principal: string | null;
};

/** El listado siempre trae al menos una fila: si la página está vacía, solo el total y el resto en NULL. */
type FilaSqlPagina = FilaSqlElemento | { total_registros: number; id_producto: null };

/** Fila del detalle. Las listas deben llegar como JSON ya interpretado; `exigirArreglo` lo comprueba. */
type FilaSqlDetalle = FilaSqlProducto & {
  imagenes: unknown;
  proveedores: unknown;
  motivo_baja?: MotivoBajaProducto | null;
  detalle_baja?: string | null;
};

// --- FUNCIONES AUXILIARES ---

/**
 * Arma la condición del catálogo. La usan el conteo y la página, para que no puedan divergir.
 * En `busqueda`, `%` y `_` actúan como comodines y la barra `\` como escape de `ILIKE` (no se escapan).
 */
function construirCondicionCatalogo(filtro: FiltroCatalogo): Prisma.Sql {
  const condiciones = [Prisma.sql`TRUE`];
  if (filtro.estado !== undefined) {
    condiciones.push(Prisma.sql`p.estado = ${filtro.estado}::estado_registro`);
  }
  if (filtro.idCategoria !== undefined) {
    condiciones.push(Prisma.sql`p.id_categoria = ${filtro.idCategoria}::int`);
  }
  if (filtro.busqueda !== undefined) {
    condiciones.push(Prisma.sql`p.nombre ILIKE ${`%${filtro.busqueda}%`}`);
  }
  return Prisma.join(condiciones, " AND ");
}

/** Pasa las columnas comunes a la forma del módulo. */
function convertirFilaProducto(fila: FilaSqlProducto): ProductoLeido {
  return {
    idProducto: fila.id_producto,
    nombre: fila.nombre,
    categoria: { idCategoria: fila.id_categoria, nombre: fila.nombre_categoria },
    unidadMedida: fila.unidad_medida,
    formatoVenta: fila.formato_venta,
    precio: fila.precio_texto,
    stockFisico: fila.stock_fisico_texto,
    stockMinimo: fila.stock_minimo_texto,
    estado: fila.estado,
    codigoBarras: fila.codigo_barras,
    ...(fila.costo_texto !== undefined && { costo: fila.costo_texto }),
  };
}

/**
 * Comprueba que una columna de `json_agg` haya llegado como arreglo. `$queryRaw` no valida tipos: si llegara como texto,
 * la respuesta saldría con el contrato roto y sin ningún error. El texto no se interpreta a propósito: taparía la causa.
 * @param valor Lo que entregó la base.
 * @param columna Nombre de la columna, para el log.
 * @returns El mismo arreglo.
 * @throws {Error} Si no es un arreglo; termina en 500.
 */
function exigirArreglo<Elemento>(valor: unknown, columna: string): Elemento[] {
  if (!Array.isArray(valor)) {
    // El valor no va en el mensaje: solo qué columna falló y con qué tipo llegó
    throw new Error(`La columna "${columna}" del detalle de producto no llegó como arreglo (llegó ${typeof valor})`);
  }
  return valor as Elemento[];
}

// --- CONSULTAS ---

/**
 * Lee una página del catálogo y el total que cumple el filtro en UNA sola sentencia: un viaje, una conexión y la
 * misma foto de la base para ambos. El total va en una subconsulta y la página se le une con `LEFT JOIN`, así una
 * página fuera de rango igual devuelve el total. Orden: nombre (según la intercalación de la base) e id.
 * La imagen principal sale de una subconsulta con `LIMIT 1`: no puede repetir un producto.
 * @param filtro Filtro ya traducido.
 * @param desplazamiento Filas a saltar.
 * @param cantidadPorPagina Máximo de filas.
 * @param incluirDatosDeGestion Si es `false`, la sentencia no nombra el costo: el dato no sale de la base.
 * @returns Las filas de la página y el total.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarPaginaCatalogo(
  filtro: FiltroCatalogo,
  desplazamiento: number,
  cantidadPorPagina: number,
  incluirDatosDeGestion: boolean,
): Promise<PaginaCatalogo> {
  const condicion = construirCondicionCatalogo(filtro);
  // El costo se excluye de la consulta en vez de borrarlo de la respuesta: lo que no se lee no se puede filtrar mal
  const costoDeLaPagina = incluirDatosDeGestion
    ? Prisma.sql`, p.costo_actual::text AS costo_texto`
    : Prisma.empty;
  const costoDeLaSalida = incluirDatosDeGestion ? Prisma.sql`, pagina.costo_texto` : Prisma.empty;

  const filas = await prisma.$queryRaw<FilaSqlPagina[]>(Prisma.sql`
    SELECT
      conteo.total_registros,
      pagina.id_producto, pagina.nombre, pagina.id_categoria, pagina.nombre_categoria,
      pagina.unidad_medida, pagina.formato_venta, pagina.precio_texto, pagina.stock_fisico_texto,
      pagina.stock_minimo_texto, pagina.estado, pagina.codigo_barras, pagina.url_imagen_principal${costoDeLaSalida}
    FROM (
      SELECT count(*)::int AS total_registros FROM productos p WHERE ${condicion}
    ) AS conteo
    LEFT JOIN (
      SELECT
        p.id_producto, p.nombre, c.id_categoria, c.nombre AS nombre_categoria,
        p.unidad_medida::text AS unidad_medida, p.formato_venta::text AS formato_venta,
        p.precio_venta::text AS precio_texto, p.stock_fisico::text AS stock_fisico_texto,
        p.stock_minimo::text AS stock_minimo_texto, p.estado::text AS estado, p.codigo_barras,
        (SELECT i.url FROM imagenes_producto i
          WHERE i.id_producto = p.id_producto AND i.es_principal
          ORDER BY i.id_imagen LIMIT 1) AS url_imagen_principal${costoDeLaPagina}
      FROM productos p
      JOIN categorias c ON c.id_categoria = p.id_categoria
      WHERE ${condicion}
      ORDER BY p.nombre ASC, p.id_producto ASC
      LIMIT ${cantidadPorPagina} OFFSET ${desplazamiento}
    ) AS pagina ON TRUE
    ORDER BY pagina.nombre ASC, pagina.id_producto ASC
  `);

  return {
    filas: filas
      // Descarta la fila que solo trae el total (página vacía)
      .filter((fila): fila is FilaSqlElemento => fila.id_producto !== null)
      .map((fila) => ({ ...convertirFilaProducto(fila), imagenPrincipal: fila.url_imagen_principal })),
    totalRegistros: filas[0]?.total_registros ?? 0,
  };
}

/**
 * Lee un producto, en cualquier estado, con sus imágenes y proveedores en UNA sola sentencia.
 * Cada lista sale de su propia subconsulta: con dos JOIN las filas de una multiplicarían las de la otra.
 * @param idProducto Id buscado.
 * @param incluirDatosDeGestion Si es `false`, la sentencia no nombra el costo ni el motivo de baja.
 * @returns El producto, o `null` si no existe.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarProductoPorId(
  idProducto: number,
  incluirDatosDeGestion: boolean,
): Promise<DetalleLeido | null> {
  const columnasDeGestion = incluirDatosDeGestion
    ? Prisma.sql`, p.costo_actual::text AS costo_texto, p.motivo_baja::text AS motivo_baja, p.detalle_baja`
    : Prisma.empty;

  const filas = await prisma.$queryRaw<FilaSqlDetalle[]>(Prisma.sql`
    SELECT
      p.id_producto, p.nombre, c.id_categoria, c.nombre AS nombre_categoria,
      p.unidad_medida::text AS unidad_medida, p.formato_venta::text AS formato_venta,
      p.precio_venta::text AS precio_texto, p.stock_fisico::text AS stock_fisico_texto,
      p.stock_minimo::text AS stock_minimo_texto, p.estado::text AS estado, p.codigo_barras,
      (SELECT coalesce(json_agg(
          json_build_object('idImagen', i.id_imagen, 'url', i.url, 'esPrincipal', i.es_principal)
          ORDER BY i.es_principal DESC, i.id_imagen ASC), '[]'::json)
        FROM imagenes_producto i
        WHERE i.id_producto = p.id_producto) AS imagenes,
      (SELECT coalesce(json_agg(
          json_build_object('idProveedor', pr.id_proveedor, 'razonSocial', pr.razon_social, 'estado', pr.estado::text)
          ORDER BY pr.razon_social ASC, pr.id_proveedor ASC), '[]'::json)
        FROM producto_proveedor v
        JOIN proveedores pr ON pr.id_proveedor = v.id_proveedor
        WHERE v.id_producto = p.id_producto) AS proveedores${columnasDeGestion}
    FROM productos p
    JOIN categorias c ON c.id_categoria = p.id_categoria
    WHERE p.id_producto = ${idProducto}::int
  `);

  const fila = filas[0];
  if (fila === undefined) {
    return null;
  }
  return {
    ...convertirFilaProducto(fila),
    imagenes: exigirArreglo<ImagenDeProducto>(fila.imagenes, "imagenes"),
    proveedores: exigirArreglo<ProveedorDeProducto>(fila.proveedores, "proveedores"),
    ...(fila.motivo_baja !== undefined && { motivoBaja: fila.motivo_baja }),
    ...(fila.detalle_baja !== undefined && { detalleBaja: fila.detalle_baja }),
  };
}
