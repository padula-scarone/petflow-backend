import { buscarActividadProductosSugeribles, buscarProductosActivos } from "./inventario.repository.js";
import {
  CANTIDAD_MAXIMA_MAS_VENDIDOS,
  CANTIDAD_MAXIMA_VENDIDOS_RECIEN,
  DIAS_VENTANA_MAS_VENDIDOS,
} from "./inventario.schemas.js";
import type {
  ActividadProductoSugerible,
  ConsultarProductosInput,
  ConsultarProductosResponse,
  ConsultarSugerenciasResponse,
  DecimalExacto,
  ProductoCatalogo,
  ProductoLeido,
  ProductoParaBolsaAbierta,
} from "./inventario.types.js";

// --- CONSTANTES ---

const MILISEGUNDOS_POR_DIA = 24 * 60 * 60 * 1000;

// --- REGLA DE BOLSA ABIERTA ---

/**
 * Evalúa si un producto admite devolverse como bolsa abierta (su contenido se suma al granel).
 * Es la única implementación de la regla: el catálogo y el alta de cambios la comparten para no divergir.
 * Es pura a propósito: no accede a la base de datos.
 * @param producto Producto con su formato, su peso unitario y su granel asociado.
 * @returns `null` si la admite; si no, el motivo, redactado para completar "no admite bolsa abierta: ...".
 */
export function evaluarBolsaAbierta(producto: ProductoParaBolsaAbierta): string | null {
  if (producto.formatoVenta !== "UNIDAD") {
    return "se vende a granel";
  }
  if (producto.productoGranel === null) {
    return "no tiene un producto a granel asociado";
  }
  if (producto.productoGranel.formatoVenta !== "GRANEL") {
    return "su producto a granel asociado no se vende a granel";
  }
  if (!producto.productoGranel.activo) {
    return "su producto a granel asociado está inactivo";
  }
  // Sin peso no se sabe cuántos kilos sumar al granel
  if (producto.pesoUnitarioMilesimas === null || producto.pesoUnitarioMilesimas <= 0) {
    return "no tiene peso unitario cargado";
  }
  return null;
}

/** Indica si un producto admite bolsa abierta; es `evaluarBolsaAbierta` sin el motivo. */
export function permiteBolsaAbierta(producto: ProductoParaBolsaAbierta): boolean {
  return evaluarBolsaAbierta(producto) === null;
}

// --- FUNCIONES AUXILIARES ---

/**
 * Convierte un decimal exacto de 3 decimales a milésimas enteras sin pasar por `number` decimal.
 * @example convertirAMilesimas(decimal("3.000")) // 3000
 */
function convertirAMilesimas(valor: DecimalExacto): number {
  return Number(valor.toFixed(3).replace(".", ""));
}

/** Convierte un producto leído de la BD al formato de respuesta, con los montos como texto exacto. */
function convertirProducto(producto: ProductoLeido): ProductoCatalogo {
  return {
    idProducto: producto.idProducto,
    nombre: producto.nombre,
    // Se expone el nombre vigente de la categoría, sin congelarlo
    categoria: producto.categoria.nombre,
    // toFixed del decimal evita pasar por number y perder exactitud
    precioVenta: producto.precioVenta.toFixed(2),
    stockFisico: producto.stockFisico.toFixed(3),
    formatoVenta: producto.formatoVenta,
    permiteBolsaAbierta: permiteBolsaAbierta({
      formatoVenta: producto.formatoVenta,
      pesoUnitarioMilesimas: producto.pesoUnitario === null ? null : convertirAMilesimas(producto.pesoUnitario),
      productoGranel:
        producto.productoGranel === null
          ? null
          : { formatoVenta: producto.productoGranel.formatoVenta, activo: producto.productoGranel.estado === "ACTIVO" },
    }),
    // El granel vinculado se informa tal cual, aunque esté inactivo: `permiteBolsaAbierta` ya dice si se puede usar
    idProductoGranel: producto.idProductoGranel,
    nombreProductoGranel: producto.productoGranel === null ? null : producto.productoGranel.nombre,
    pesoUnitario: producto.pesoUnitario === null ? null : producto.pesoUnitario.toFixed(3),
  };
}

// --- CONSULTA DE PRODUCTOS ---

/**
 * Busca productos activos para el carrito de Alta Venta.
 * No filtra por stock: esa validación la hace el alta de venta.
 * @param consulta Query ya validada por Zod.
 * @returns La lista de coincidencias; vacía si no hay ninguna.
 */
export async function buscarProductos(consulta: ConsultarProductosInput): Promise<ConsultarProductosResponse> {
  // Una búsqueda vacía tras el trim equivale a no buscar: se devuelve el catálogo completo
  const busqueda = consulta.busqueda === "" ? undefined : consulta.busqueda;

  const productos = await buscarProductosActivos(busqueda);

  return { exito: true, productos: productos.map(convertirProducto) };
}

// --- REGLAS DE SUGERENCIAS ---

/**
 * Calcula desde cuándo cuentan las ventas para los más vendidos. Es pura: el reloj se recibe.
 * @param ahora Hora del servidor.
 * @returns El instante `DIAS_VENTANA_MAS_VENDIDOS` x 24 horas anterior; una venta justo en ese instante cuenta.
 */
export function calcularInicioVentana(ahora: Date): Date {
  return new Date(ahora.getTime() - DIAS_VENTANA_MAS_VENDIDOS * MILISEGUNDOS_POR_DIA);
}

/** Ordena del vendido más recientemente al más antiguo; ante la misma fecha y hora, por id ascendente. */
function compararPorVentaMasReciente(primero: ActividadProductoSugerible, segundo: ActividadProductoSugerible): number {
  // El texto es de ancho fijo y en UTC: comparar caracteres es comparar instantes
  if (primero.fechaHoraUltimaVenta !== segundo.fechaHoraUltimaVenta) {
    return primero.fechaHoraUltimaVenta > segundo.fechaHoraUltimaVenta ? -1 : 1;
  }
  return primero.idProducto - segundo.idProducto;
}

/**
 * Arma las dos listas de sugerencias. Es pura: no accede a la base de datos ni modifica la entrada.
 * @param actividad Resumen de los productos sugeribles (el repository ya excluyó inactivos, sin stock y ventas anuladas).
 */
export function calcularSugerencias(actividad: ReadonlyArray<ActividadProductoSugerible>): ConsultarSugerenciasResponse {
  // Manda en cuántas ventas apareció, no cuánto se llevó
  const masVendidos = actividad
    .filter((producto) => producto.cantidadVentasRecientes > 0)
    .sort(
      (primero, segundo) =>
        segundo.cantidadVentasRecientes - primero.cantidadVentasRecientes || compararPorVentaMasReciente(primero, segundo),
    )
    .slice(0, CANTIDAD_MAXIMA_MAS_VENDIDOS)
    .map((producto) => producto.idProducto);

  // Solo se excluyen los que quedaron en la lista: un candidato que no entró en el corte puede aparecer acá
  const yaSugeridos = new Set(masVendidos);
  const vendidosRecien = actividad
    .filter((producto) => !yaSugeridos.has(producto.idProducto))
    .sort(compararPorVentaMasReciente)
    .slice(0, CANTIDAD_MAXIMA_VENDIDOS_RECIEN)
    .map((producto) => producto.idProducto);

  return { exito: true, masVendidos, vendidosRecien };
}

// --- CONSULTA DE SUGERENCIAS ---

/**
 * Sugiere productos para Registrar Venta sin que el vendedor escriba.
 * @param ahora Hora del servidor; se inyecta para poder fijarla.
 */
export async function consultarSugerencias(ahora: Date = new Date()): Promise<ConsultarSugerenciasResponse> {
  const actividad = await buscarActividadProductosSugeribles(calcularInicioVentana(ahora));

  return calcularSugerencias(actividad);
}
