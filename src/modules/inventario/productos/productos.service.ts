import { aDecimal } from "../../../shared/decimal.js";
import type { RolUsuario } from "../../auth/auth.types.js";
import { calcularDesplazamiento, calcularTotalPaginas } from "../../ventas/ventas.service.js";
import { crearErrorProductoNoEncontrado } from "./productos.errors.js";
import { buscarPaginaCatalogo, buscarProductoPorId } from "./productos.repository.js";
import { FILTRO_ESTADO_TODOS } from "./productos.schemas.js";
import type {
  ConsultarCatalogoInput,
  ConsultarCatalogoResponse,
  ConsultarProductoResponse,
  DetalleLeido,
  DetalleProducto,
  ElementoCatalogo,
  FiltroCatalogo,
  ProductoLeido,
} from "./productos.types.js";

// --- CAMPOS POR ROL ---

/** Roles que reciben el costo y el motivo de baja. Es una lista de permitidos: un rol nuevo queda afuera. */
const ROLES_CON_DATOS_DE_GESTION: ReadonlyArray<RolUsuario> = ["GERENTE", "GESTOR_COMERCIAL"];

/**
 * Indica si un rol recibe los datos de gestión (costo y motivo de baja).
 * Lo decide el service, no el front: de esto depende lo que se le pide a la base.
 * @param rol Rol de la sesión.
 * @returns `true` para GERENTE y GESTOR_COMERCIAL. No lanza.
 */
export function puedeVerDatosDeGestion(rol: RolUsuario): boolean {
  return ROLES_CON_DATOS_DE_GESTION.includes(rol);
}

// --- CONVERSIONES ---

/** Importe con 2 decimales (decisión 25), sin pasar por `number`. */
function formatearImporte(valor: string): string {
  return aDecimal(valor).toFixed(2);
}

/** Cantidad de stock con 3 decimales, como en Ventas. */
function formatearCantidad(valor: string): string {
  return aDecimal(valor).toFixed(3);
}

/** Campos comunes al listado y al detalle. `costo` exige que el rol lo vea y que la base lo haya entregado. */
function convertirProducto(
  producto: ProductoLeido,
  incluirDatosDeGestion: boolean,
): Omit<ElementoCatalogo, "imagenPrincipal"> {
  return {
    idProducto: producto.idProducto,
    nombre: producto.nombre,
    categoria: producto.categoria,
    unidadMedida: producto.unidadMedida,
    formatoVenta: producto.formatoVenta,
    precio: formatearImporte(producto.precio),
    stockFisico: formatearCantidad(producto.stockFisico),
    stockMinimo: formatearCantidad(producto.stockMinimo),
    estado: producto.estado,
    codigoBarras: producto.codigoBarras,
    // Sin la clave (no como null) para quien no ve datos de gestión. La marca se revisa aunque el repository ya
    // excluya el costo: si una consulta llegara a traerlo, igual no sale en la respuesta
    ...(incluirDatosDeGestion && producto.costo !== undefined && { costo: formatearImporte(producto.costo) }),
  };
}

/** Arma el detalle. `desactivacion` solo existe para gestión y con el producto INACTIVO. */
function convertirDetalle(producto: DetalleLeido, incluirDatosDeGestion: boolean): DetalleProducto {
  const imagenPrincipal = producto.imagenes.find((imagen) => imagen.esPrincipal);
  return {
    ...convertirProducto(producto, incluirDatosDeGestion),
    imagenPrincipal: imagenPrincipal?.url ?? null,
    proveedores: producto.proveedores,
    imagenes: producto.imagenes,
    // Se mira el estado y no solo el motivo: un producto activo no informa una baja
    ...(incluirDatosDeGestion &&
      producto.estado === "INACTIVO" && {
        desactivacion: { motivo: producto.motivoBaja ?? null, detalle: producto.detalleBaja ?? null },
      }),
  };
}

// --- CONSULTAS ---

/**
 * Consulta una página del catálogo.
 * @param consulta Query ya validada, con los valores por defecto (estado ACTIVO).
 * @param rol Rol de la sesión: decide si viaja el costo.
 * @returns Los productos de la página y la paginación; lista vacía si no hay coincidencias o la página está fuera de rango.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function consultarCatalogo(
  consulta: ConsultarCatalogoInput,
  rol: RolUsuario,
): Promise<ConsultarCatalogoResponse> {
  const filtro: FiltroCatalogo = {
    // Una búsqueda vacía tras el recorte equivale a no buscar
    ...(consulta.busqueda !== undefined && consulta.busqueda !== "" && { busqueda: consulta.busqueda }),
    ...(consulta.idCategoria !== undefined && { idCategoria: consulta.idCategoria }),
    ...(consulta.estado !== FILTRO_ESTADO_TODOS && { estado: consulta.estado }),
  };

  const incluirDatosDeGestion = puedeVerDatosDeGestion(rol);

  const pagina = await buscarPaginaCatalogo(
    filtro,
    calcularDesplazamiento(consulta.pagina, consulta.cantidadPorPagina),
    consulta.cantidadPorPagina,
    incluirDatosDeGestion,
  );

  return {
    exito: true,
    productos: pagina.filas.map((fila) => ({
      ...convertirProducto(fila, incluirDatosDeGestion),
      imagenPrincipal: fila.imagenPrincipal,
    })),
    paginacion: {
      pagina: consulta.pagina,
      cantidadPorPagina: consulta.cantidadPorPagina,
      totalRegistros: pagina.totalRegistros,
      totalPaginas: calcularTotalPaginas(pagina.totalRegistros, consulta.cantidadPorPagina),
    },
  };
}

/**
 * Consulta un producto con sus proveedores e imágenes, en cualquier estado y con cualquier rol.
 * @param idProducto Id de la ruta.
 * @param rol Rol de la sesión: decide si viajan el costo y el motivo de baja.
 * @returns El producto.
 * @throws {ErrorNegocioProducto} 404 `PRODUCTO_NO_ENCONTRADO`.
 */
export async function consultarProducto(idProducto: number, rol: RolUsuario): Promise<ConsultarProductoResponse> {
  const incluirDatosDeGestion = puedeVerDatosDeGestion(rol);
  const producto = await buscarProductoPorId(idProducto, incluirDatosDeGestion);
  if (producto === null) {
    throw crearErrorProductoNoEncontrado(idProducto);
  }
  return { exito: true, producto: convertirDetalle(producto, incluirDatosDeGestion) };
}
