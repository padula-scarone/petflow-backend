import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";
import type { ActividadProductoSugerible, ProductoLeido } from "./inventario.types.js";

// --- TIPOS DEL REPOSITORIO ---

/** Fila cruda de la actividad de ventas por producto. El conteo sale como entero y la fecha como texto. */
type FilaSqlActividadProducto = {
  id_producto: number;
  cantidad_ventas_recientes: number;
  fecha_hora_ultima_venta_texto: string;
};

// --- CONSULTA DE PRODUCTOS ---

/**
 * Lee los productos activos, con filtro opcional por nombre.
 * Es la única capa del módulo que toca Prisma. Solo lectura: no usa transacción.
 *
 * Sobre `%` y `_` en `busqueda`: verificado contra la BD, `contains` NO los escapa. Actúan como
 * comodines de LIKE y no como texto literal (buscar "%" devuelve todos los productos activos).
 * Se deja así a propósito, sin escapar; la búsqueda tampoco normaliza acentos.
 *
 * @param busqueda Texto a buscar dentro de `nombre`, sin distinguir mayúsculas; `undefined` devuelve todos los activos.
 * @returns Los productos ordenados por nombre y, ante empate, por id (ambos ascendentes).
 */
export async function buscarProductosActivos(busqueda: string | undefined): Promise<ProductoLeido[]> {
  return prisma.producto.findMany({
    where: {
      estado: "ACTIVO",
      // Sin condición de nombre cuando no hay búsqueda: se devuelve todo el catálogo activo
      ...(busqueda !== undefined && { nombre: { contains: busqueda, mode: "insensitive" } }),
    },
    // Select explícito: payload liviano y sin exponer costo ni código de barras.
    // La categoría trae solo su nombre vigente, en la misma consulta (sin N+1).
    // El peso y el granel asociado (id y nombre vigente) salen en la respuesta y además deciden `permiteBolsaAbierta`
    select: {
      idProducto: true,
      nombre: true,
      categoria: { select: { nombre: true } },
      precioVenta: true,
      stockFisico: true,
      formatoVenta: true,
      pesoUnitario: true,
      idProductoGranel: true,
      productoGranel: { select: { nombre: true, formatoVenta: true, estado: true } },
    },
    // El id desempata para que el orden sea estable entre consultas
    orderBy: [{ nombre: "asc" }, { idProducto: "asc" }],
  });
}

// --- SUGERENCIAS ---

/**
 * Resume las ventas de cada producto sugerible: en cuántas ventas distintas aparece desde `inicioVentana`
 * y cuándo se vendió por última vez. Solo lectura, una sola sentencia (sin N+1 y con las dos medidas de la misma foto).
 *
 * Usa SQL crudo porque el `groupBy` de Prisma solo agrega columnas del propio modelo: no puede sacar el máximo de
 * `ventas.fecha_hora` agrupando `detalles_venta` por producto, ni contar ventas distintas. Con el cliente habría que
 * traer todo el historial a memoria; así la base agrupa y viaja como mucho una fila por producto.
 *
 * Los valores van como parámetros de `Prisma.sql`. Los nombres de tablas y columnas son los físicos y TypeScript no
 * los valida. La fecha viaja como texto en ambos sentidos para no depender de cómo convierte el adaptador `timestamptz`.
 *
 * @param inicioVentana Desde cuándo (inclusive) se cuentan las ventas recientes.
 * @returns Una fila por producto ACTIVO, con stock y con alguna venta no anulada; sin orden definido.
 */
export async function buscarActividadProductosSugeribles(inicioVentana: Date): Promise<ActividadProductoSugerible[]> {
  // Anuladas, productos inactivos y sin stock quedan afuera antes de que el service corte las listas.
  // Solo se leen detalles de venta: lo entregado en un cambio de mercadería no cuenta como vendido
  const filas = await prisma.$queryRaw<FilaSqlActividadProducto[]>(Prisma.sql`
    SELECT
      detalles_venta.id_producto,
      (COUNT(DISTINCT ventas.id_venta)
        FILTER (WHERE ventas.fecha_hora >= ${inicioVentana.toISOString()}::timestamptz))::int AS cantidad_ventas_recientes,
      to_char(MAX(ventas.fecha_hora) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS fecha_hora_ultima_venta_texto
    FROM detalles_venta
    JOIN ventas ON ventas.id_venta = detalles_venta.id_venta
    JOIN productos ON productos.id_producto = detalles_venta.id_producto
    WHERE ventas.estado IN ('COMPLETADA', 'PENDIENTE_PAGO')
      AND productos.estado = 'ACTIVO'
      AND productos.stock_fisico > 0
    GROUP BY detalles_venta.id_producto
  `);

  return filas.map((fila) => ({
    idProducto: fila.id_producto,
    cantidadVentasRecientes: fila.cantidad_ventas_recientes,
    fechaHoraUltimaVenta: fila.fecha_hora_ultima_venta_texto,
  }));
}
