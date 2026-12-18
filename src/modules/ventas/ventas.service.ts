import {
  anularVentaAtomica,
  buscarHistorialVentas,
  buscarVentaPorId,
  buscarVentaSinMarca,
  contarResumenEnvios,
  escribirMarcaEntrega,
  liquidarFiadoAtomico,
  registrarVentaAtomica,
} from "./ventas.repository.js";
// Deuda técnica: importación entre módulos (deudores y descuentos ya importan de ventas); los errores deberían vivir en `shared`
import { crearErrorDeudorNoEncontrado } from "../deudores/deudores.errors.js";
import { crearErrorDescuentoInactivo, crearErrorDescuentoNoEncontrado } from "../descuentos/descuentos.errors.js";
import type { Deudor } from "../deudores/deudores.types.js";
import { calcularMontoConAjuste } from "../../shared/ajuste-medio-pago.js";
import { Decimal, redondearAMoneda } from "../../shared/decimal.js";
import { esVentaFiada } from "../../shared/es-fiado.js";
import {
  calcularDiaSiguiente,
  calcularHoyArgentina,
  HORAS_DESFASE_ARGENTINA_RESPECTO_UTC,
} from "../../shared/fecha-argentina.js";
import { calcularImporteAdeudado } from "../../shared/importe-adeudado.js";
import { armarPagosFiado } from "../../shared/pagos-fiado.js";
import { repartirReversionCobro, type ReversionDePago } from "../../shared/reparto-reversion-cobro.js";
import {
  crearErrorAnulacionSimultanea,
  crearErrorCajaDelCobroCerrada,
  crearErrorEntregaDeVentaAnulada,
  crearErrorFiadoConCobros,
  crearErrorNegocio,
  crearErrorSinCajaParaAnular,
  crearErrorStockInsuficiente,
  crearErrorVentaConCambios,
  crearErrorVentaNoPendientePago,
  crearErrorVentaSinEnvio,
  crearErrorVentaYaAnulada,
  crearErrorVentanaAnulacionVencida,
  type ErrorNegocio,
} from "./ventas.errors.js";
import { descomponerFechaCalendario } from "./ventas.schemas.js";
import type {
  AnulacionPersistida,
  AnularVentaInput,
  AnularVentaResponse,
  CobroFiadoCalculado,
  CobroFiadoPersistido,
  CobroRevertido,
  CobroRevertidoRespuesta,
  ConsultarHistorialInput,
  ConsultarHistorialResponse,
  ConsultarResumenEnviosInput,
  ConsultarResumenEnviosResponse,
  ConsultarVentaInput,
  ConsultarVentaResponse,
  DecisionAnulacion,
  DecisionReversionVenta,
  DescuentoVigente,
  EstadoVentaHistorial,
  FilaHistorialVenta,
  FiltroHistorialVentas,
  ItemVentaConsultado,
  ItemVentaDetallado,
  LecturaReversionVenta,
  LiquidarFiadoInput,
  LiquidarFiadoResponse,
  MarcarEntregaInput,
  MarcarEntregaResponse,
  MedioPagoVigente,
  PagoCobrado,
  PagoCobroCalculado,
  PagoVentaConsultado,
  PagoVentaCalculado,
  PagoVentaDetallado,
  ProductoDeVentaHistorial,
  ProductoVigente,
  RegistrarVentaInput,
  RegistrarVentaResponse,
  RenglonHistorialVenta,
  ResumenProductosVenta,
  TipoMedioPago,
  TotalesVentaCalculados,
  VentaAdeudada,
  VentaAnulable,
  VentaDetallada,
  VentaHistorial,
  VentaSinMarca,
} from "./ventas.types.js";

// --- CONSTANTES ---

/**
 * Minutos que dura la ventana para anular una venta, contados desde el pago si tiene `pagos_venta` y desde la venta
 * si no tiene (ver `calcularFechaReferenciaAnulacion`).
 * Se exporta para que los cambios de mercadería reutilicen la misma regla.
 */
export const LIMITE_MINUTOS_ANULACION = 15;

/** Milisegundos que dura un minuto, para convertir la ventana a un instante. */
const MILISEGUNDOS_POR_MINUTO = 60_000;

/** Máximo de `ventas.descuento_manual` (numeric(10,2)), en centavos: más allá, la base falla con 500. */
const DESCUENTO_MAXIMO_CENTAVOS = 9_999_999_999;

/** Renglones de cada venta que muestra la tarjeta del historial. */
const CANTIDAD_PRODUCTOS_EN_HISTORIAL = 2;

// --- ORQUESTACIÓN ---

/**
 * Registra una venta: calcula con reglas puras y persiste en una única transacción.
 * El cálculo se inyecta al repositorio como función para que corra dentro de la transacción,
 * con los datos leídos en ese mismo momento (incluido el deudor, si la venta lo trae).
 * @param input Cuerpo ya validado por Zod.
 * @returns Respuesta lista para enviar al frontend.
 * @throws {ErrorNegocio} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function registrarVenta(input: RegistrarVentaInput): Promise<RegistrarVentaResponse> {
  const venta = await registrarVentaAtomica(input, (productos, medios, deudor, descuento) =>
    // El reloj se toma aquí, dentro de la transacción, y se inyecta: `calcularVenta` sigue siendo pura (decide qué es "hoy")
    calcularVenta(input, productos, medios, deudor, descuento, new Date()),
  );

  const esFiado = venta.estado === "PENDIENTE_PAGO";

  return {
    exito: true,
    mensaje: esFiado
      ? "Venta registrada como pendiente de pago, stock descontado y ticket de deuda emitido"
      : "Venta registrada y stock descontado",
    venta: {
      idVenta: venta.idVenta,
      numeroComprobante: venta.numeroComprobante,
      montoTotal: formatearCentavos(venta.montoTotalCentavos),
      estado: venta.estado,
      fechaHora: venta.fechaHora.toISOString(),
      // Con el recibido y el vuelto ya calculados, el front los muestra sin consultar de nuevo la venta
      pagos: venta.pagos.map(convertirPagoCobrado),
      // Nulo en contado: el repositorio solo lo lee si el body trajo `idDeudor`
      deudor: venta.deudor,
      // Lo que quedó guardado (releído de la base), no un eco del body: nulo en contado y en un fiado sin fecha
      fechaEstimadaPago: venta.fechaEstimadaPago,
      // Lo guardado, no un eco del body: nula con retiro
      direccionEnvio: venta.direccionEnvio,
      destinatarioEnvio: venta.destinatarioEnvio,
      fechaEntrega: venta.fechaEntrega,
      horaEntregaDesde: venta.horaEntregaDesde,
      horaEntregaHasta: venta.horaEntregaHasta,
      // También releídos de la base; nulos con retiro y si no se indicaron
      tipoEnvio: venta.tipoEnvio,
      telefonoEnvio: venta.telefonoEnvio,
      notasEnvio: venta.notasEnvio,
    },
  };
}

// --- CÁLCULO PURO ---

/**
 * Aplica todas las reglas de negocio de una venta sin acceder a la base de datos.
 * Es pura a propósito: así se prueba con datos de ejemplo sin conectarse a Supabase.
 * @param input Cuerpo validado de la venta.
 * @param productos Productos leídos de la BD con sus valores vigentes.
 * @param medios Medios de pago leídos de la BD, con su tipo.
 * @param deudor Deudor leído de la BD para `input.idDeudor`, o `null` si el body no lo trajo o no existe.
 * @param descuento Descuento leído de la BD para `input.idDescuento`, o `null` si el body no lo trajo o no existe.
 * @param ahora Instante actual del servidor: define qué día es "hoy" en Argentina para validar la fecha estimada de pago
 * y la fecha de entrega.
 * @returns Líneas, pagos (con recibido y vuelto si corresponde), totales y estado final de la venta.
 * @throws {ErrorNegocio} Deudor inexistente (404), fecha estimada de pago o fecha de entrega anterior a hoy (400), producto o
 * medio inexistente/inactivo, cantidad inválida, descuento excesivo, pagos que no cuadran, stock insuficiente en algún producto,
 * monto recibido en un medio que no es efectivo o menor al monto final. Con un descuento del catálogo, además: inexistente
 * (404), inactivo (400), o importe mayor o igual al subtotal o mayor al máximo de la columna (400).
 * Se lanza como objeto puro, no como Error.
 */
export function calcularVenta(
  input: RegistrarVentaInput,
  productos: ProductoVigente[],
  medios: MedioPagoVigente[],
  deudor: Deudor | null,
  descuento: DescuentoVigente | null,
  ahora: Date,
): TotalesVentaCalculados {
  // Primera comprobación: un deudor inexistente (404) no puede quedar tapado por un error de stock o de producto.
  // Que un fiado traiga deudor y un contado no, ya lo garantiza el esquema Zod
  if (input.idDeudor !== undefined && deudor === null) {
    throw crearErrorDeudorNoEncontrado(input.idDeudor);
  }

  // El descuento del catálogo se valida junto con el deudor, antes de recorrer los ítems: no se llega a descontar stock
  const descuentoDelCatalogo =
    input.idDescuento === undefined ? null : exigirDescuentoAplicable(input.idDescuento, descuento);

  // La fecha estimada de pago no puede ser anterior a hoy (en hora de Argentina); hoy sí vale. Va antes de recorrer los ítems:
  // si se rechaza no se llegó a descontar stock. Es solo informativa: no cambia ningún cálculo posterior.
  // Zod ya garantizó que viene en un fiado y con formato válido; la comparación de texto equivale a la cronológica (AAAA-MM-DD)
  if (input.fechaEstimadaPago != null && input.fechaEstimadaPago < calcularHoyArgentina(ahora)) {
    throw crearErrorNegocio("La fecha estimada de pago no puede ser anterior a hoy", 400);
  }

  // Tampoco se puede pedir un envío para un día pasado; hoy vale, sin mirar si la hora ya pasó. Va antes de los ítems por
  // el mismo motivo: no se llega a descontar stock. El esquema Zod garantiza que solo viene con ENVIO
  if (input.fechaEntrega != null && input.fechaEntrega < calcularHoyArgentina(ahora)) {
    throw crearErrorNegocio("La fecha de entrega no puede ser anterior a hoy", 400);
  }

  const productosPorId = new Map(productos.map((producto) => [producto.idProducto, producto]));

  // Cada línea congela precio y costo vigentes: cambios futuros de precio no alteran ventas pasadas
  const lineas = input.items.map((item) => {
    const producto = productosPorId.get(item.idProducto);
    if (!producto) {
      throw crearErrorNegocio(`El producto ${item.idProducto} no existe`, 404);
    }
    if (!producto.activo) {
      throw crearErrorNegocio(`El producto ${producto.nombre} está inactivo`, 400);
    }

    // Un producto por unidad no se puede vender fraccionado (1.5 bolsas no tiene sentido)
    const cantidadMilesimas = aMilesimas(item.cantidad);
    if (producto.formatoVenta === "UNIDAD" && cantidadMilesimas % 1000 !== 0) {
      throw crearErrorNegocio(
        `El producto ${producto.nombre} se vende por unidad: la cantidad debe ser entera`,
        400,
      );
    }
    if (cantidadMilesimas > producto.stockMilesimas) {
      throw crearErrorStockInsuficiente(producto.idProducto);
    }

    return {
      idProducto: producto.idProducto,
      cantidadMilesimas,
      precioUnitarioCentavos: producto.precioCentavos,
      costoUnitarioCentavos: producto.costoCentavos,
      subtotalCentavos: Math.round((producto.precioCentavos * cantidadMilesimas) / 1000),
    };
  });

  const subtotalBrutoCentavos = lineas.reduce((suma, linea) => suma + linea.subtotalCentavos, 0);

  // El descuento manual es un monto fijo y no puede dejar el total en negativo.
  // Con un descuento del catálogo el importe sale de su porcentaje y el motivo, de su nombre vigente
  const descuentoManualCentavos =
    descuentoDelCatalogo === null
      ? aCentavos(input.descuentoManual ?? 0)
      : calcularImporteDescuentoCatalogo(subtotalBrutoCentavos, descuentoDelCatalogo.porcentaje);
  const motivoDescuento = descuentoDelCatalogo === null ? (input.motivoDescuento ?? null) : descuentoDelCatalogo.nombre;
  const idDescuento = descuentoDelCatalogo === null ? null : descuentoDelCatalogo.idDescuento;
  if (descuentoManualCentavos > subtotalBrutoCentavos) {
    throw crearErrorNegocio("El descuento no puede superar el subtotal", 400);
  }
  const aCobrarCentavos = subtotalBrutoCentavos - descuentoManualCentavos;

  // Fiado: sin pagos no hay medio de pago, así que no hay recargo ni impacto en caja
  if (input.pagos.length === 0) {
    return {
      lineas,
      pagos: [],
      subtotalBrutoCentavos,
      descuentoManualCentavos,
      motivoDescuento,
      idDescuento,
      montoTotalCentavos: aCobrarCentavos,
      estado: "PENDIENTE_PAGO",
    };
  }

  // El vuelto es solo registro: el total y la caja siguen saliendo de los montos finales
  const pagos = adjuntarMontoRecibidoYVuelto(
    input.pagos,
    calcularPagosVenta(input.pagos, medios, aCobrarCentavos),
    medios,
  );

  return {
    lineas,
    pagos,
    subtotalBrutoCentavos,
    descuentoManualCentavos,
    motivoDescuento,
    idDescuento,
    // El total es lo que paga el cliente, recargos incluidos
    montoTotalCentavos: pagos.reduce((suma, pago) => suma + pago.montoFinalCentavos, 0),
    estado: "COMPLETADA",
  };
}

// --- DESCUENTO DEL CATÁLOGO ---

/**
 * Exige que el descuento pedido exista y esté activo.
 * @param idDescuento Id que trajo el body.
 * @param descuento Lo leído de la BD para ese id, o `null`.
 * @returns El descuento, listo para aplicar.
 * @throws {ErrorNegocio} 404 `DESCUENTO_NO_ENCONTRADO` o 400 `DESCUENTO_INACTIVO`.
 */
function exigirDescuentoAplicable(idDescuento: number, descuento: DescuentoVigente | null): DescuentoVigente {
  if (descuento === null) {
    throw crearErrorDescuentoNoEncontrado(idDescuento);
  }
  if (!descuento.activo) {
    throw crearErrorDescuentoInactivo(idDescuento);
  }
  return descuento;
}

/**
 * Calcula el importe de un descuento del catálogo: subtotal × porcentaje / 100, al centavo y con la mitad hacia arriba.
 * @param subtotalBrutoCentavos Subtotal de la venta, en centavos enteros.
 * @param porcentaje Porcentaje exacto del descuento.
 * @returns El importe en centavos enteros.
 * @throws {ErrorNegocio} 400 si el importe redondeado alcanza el subtotal o no entra en `descuento_manual`.
 */
function calcularImporteDescuentoCatalogo(subtotalBrutoCentavos: number, porcentaje: Decimal): number {
  // Se opera con Decimal: el producto no pasa por coma flotante ni por enteros fuera del rango seguro
  const importeCentavos = new Decimal(subtotalBrutoCentavos)
    .times(porcentaje)
    .div(100)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  if (importeCentavos.gte(subtotalBrutoCentavos)) {
    throw crearErrorNegocio("El descuento del catálogo no puede ser mayor o igual al subtotal", 400);
  }
  if (importeCentavos.gt(DESCUENTO_MAXIMO_CENTAVOS)) {
    throw crearErrorNegocio("El importe del descuento supera el máximo admitido", 400);
  }
  return importeCentavos.toNumber();
}

// --- CÁLCULO PURO DE PAGOS ---

/**
 * Aplica a cada pago el ajuste vigente de su medio y verifica que las porciones base cuadren con el importe.
 * Es compartida por el alta de venta y por el cobro de un fiado: ambos calculan los pagos igual.
 * @param pagosSolicitados Pagos del cuerpo: medio y porción base en pesos.
 * @param medios Medios de pago leídos de la BD (puede traer más datos que los usados aquí).
 * @param importeCentavos Importe que los pagos deben cubrir exactamente, antes de recargos o descuentos.
 * @returns Un pago calculado por cada pago solicitado, en el mismo orden.
 * @throws {ErrorNegocio} Medio inexistente (404), medio inactivo o con ajuste inválido (400),
 * o suma de porciones base distinta del importe (400). Se lanza como objeto puro, no como Error.
 */
export function calcularPagosVenta(
  pagosSolicitados: ReadonlyArray<{ idMedioPago: number; monto: number }>,
  medios: MedioPagoVigente[],
  importeCentavos: number,
): PagoVentaCalculado[] {
  const mediosPorId = new Map(medios.map((medio) => [medio.idMedioPago, medio]));

  // El monto de cada pago es la porción base que aporta ese medio.
  // El recargo (o descuento) del medio se aplica sobre esa porción: final = base × (1 + neto)
  const pagos = pagosSolicitados.map((pago) => {
    const medio = mediosPorId.get(pago.idMedioPago);
    if (!medio) {
      throw crearErrorNegocio(`El medio de pago ${pago.idMedioPago} no existe`, 404);
    }
    if (!medio.activo) {
      throw crearErrorNegocio(`El medio de pago ${pago.idMedioPago} está inactivo`, 400);
    }
    // Un descuento del 100% o más haría que el cliente pague cero o negativo
    if (10000 + medio.ajusteBp <= 0) {
      throw crearErrorNegocio(`El medio de pago ${pago.idMedioPago} tiene un ajuste inválido`, 400);
    }

    const montoBaseCentavos = aCentavos(pago.monto);
    return {
      idMedioPago: medio.idMedioPago,
      montoBaseCentavos,
      porcentajeAplicadoBp: medio.ajusteBp,
      montoFinalCentavos: calcularMontoConAjuste(montoBaseCentavos, medio.ajusteBp),
    };
  });

  // El cuadre se hace sobre las porciones base: es exacto y no depende de redondeos del recargo
  const sumaBaseCentavos = pagos.reduce((suma, pago) => suma + pago.montoBaseCentavos, 0);
  if (sumaBaseCentavos !== importeCentavos) {
    throw crearErrorNegocio(
      `La suma de los pagos (${formatearCentavos(sumaBaseCentavos)}) no coincide con el total a cobrar (${formatearCentavos(importeCentavos)})`,
      400,
    );
  }

  return pagos;
}

/**
 * Completa cada pago calculado con su monto recibido y su vuelto.
 * Es compartida por el alta de venta, por Liquidar Fiado y por el cobro de fiados de un deudor
 * (módulo cuentas-corrientes, que la importa): todos tratan el efectivo igual.
 * @param pagosSolicitados Pagos del cuerpo, con el monto recibido opcional.
 * @param pagosCalculados Resultado de `calcularPagosVenta` para esos mismos pagos.
 * @param medios Medios de pago leídos de la BD, con su tipo.
 * @returns Un pago por cada solicitado, en el mismo orden.
 * @throws {ErrorNegocio} 400 si el recibido va en un medio que no es efectivo o no alcanza el monto final.
 */
export function adjuntarMontoRecibidoYVuelto(
  pagosSolicitados: ReadonlyArray<{ idMedioPago: number; montoRecibido?: number | undefined }>,
  pagosCalculados: PagoVentaCalculado[],
  medios: MedioPagoVigente[],
): PagoCobroCalculado[] {
  // Los medios no se repiten (lo garantiza el esquema), así que el medio identifica de forma única cada pago
  const pagosCalculadosPorMedio = new Map(pagosCalculados.map((pago) => [pago.idMedioPago, pago]));
  const tiposPorMedio = new Map(medios.map((medio) => [medio.idMedioPago, medio.tipo]));

  return pagosSolicitados.map((pagoSolicitado): PagoCobroCalculado => {
    const pagoCalculado = pagosCalculadosPorMedio.get(pagoSolicitado.idMedioPago);
    if (pagoCalculado === undefined) {
      // Inalcanzable: calcularPagosVenta devuelve un pago por cada solicitado; es una defensa
      throw crearErrorNegocio(`El medio de pago ${pagoSolicitado.idMedioPago} no se pudo calcular`, 400);
    }
    return {
      ...pagoCalculado,
      ...calcularMontoRecibidoYVuelto(
        pagoSolicitado.idMedioPago,
        tiposPorMedio.get(pagoSolicitado.idMedioPago),
        pagoSolicitado.montoRecibido,
        pagoCalculado.montoFinalCentavos,
      ),
    };
  });
}

// --- UTILIDADES DE MONEDA Y CANTIDAD ---

/**
 * Convierte centavos enteros a texto con 2 decimales.
 * @example formatearCentavos(415000) // "4150.00"
 */
export function formatearCentavos(centavos: number): string {
  return (centavos / 100).toFixed(2);
}

/** Igual que `formatearCentavos`, pero conserva `null` (ventas anteriores o montos que no aplican). */
function formatearCentavosOpcional(centavos: number | null): string | null {
  return centavos === null ? null : formatearCentavos(centavos);
}

/** Convierte un monto decimal a centavos enteros, redondeando para absorber el error de coma flotante. */
function aCentavos(monto: number): number {
  return Math.round(monto * 100);
}

/** Convierte una cantidad decimal a milésimas enteras (la BD guarda 3 decimales). */
function aMilesimas(cantidad: number): number {
  return Math.round(cantidad * 1000);
}

// --- CONSULTA DE HISTORIAL ---

/**
 * Consulta una página del historial de ventas con sus filtros.
 * @param consulta Query ya validada por Zod (con valores por defecto aplicados).
 * @returns Las ventas de la página y los metadatos de paginación. Una página fuera de rango devuelve lista vacía.
 */
export async function consultarHistorial(consulta: ConsultarHistorialInput): Promise<ConsultarHistorialResponse> {
  const filtro = calcularFiltroHistorial(consulta);
  const desplazamiento = calcularDesplazamiento(consulta.pagina, consulta.cantidadPorPagina);

  // `incluirDatosEnvio` es `true` o ausente (el esquema rechaza cualquier otro valor)
  const incluirDatosEnvio = consulta.incluirDatosEnvio === true;

  const paginaEncontrada = await buscarHistorialVentas(
    filtro,
    desplazamiento,
    consulta.cantidadPorPagina,
    incluirDatosEnvio,
  );
  const resumenesPorVenta = resumirProductosPorVenta(paginaEncontrada.renglones, filtro.idProducto);
  // Los items salen de los mismos renglones que ya se leyeron para `productos`: no suman ninguna consulta
  const itemsPorVenta = incluirDatosEnvio ? agruparItemsPorVenta(paginaEncontrada.renglones) : null;

  return {
    exito: true,
    // El reloj se toma una sola vez y recién después de leer: es lo más cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    ventas: paginaEncontrada.filas.map((fila) =>
      // El alta exige al menos un renglon; una venta sin ninguno solo podria venir de datos cargados por fuera
      convertirFilaHistorial(
        fila,
        resumenesPorVenta.get(fila.idVenta) ?? { productos: [], cantidadProductos: 0 },
        itemsPorVenta === null ? null : (itemsPorVenta.get(fila.idVenta) ?? []),
      ),
    ),
    paginacion: {
      pagina: consulta.pagina,
      cantidadPorPagina: consulta.cantidadPorPagina,
      totalRegistros: paginaEncontrada.totalRegistros,
      totalPaginas: calcularTotalPaginas(paginaEncontrada.totalRegistros, consulta.cantidadPorPagina),
    },
  };
}

// --- RESUMEN DE ENVÍOS ---

/**
 * Cuenta los envíos no anulados por situación de entrega: pendientes, atrasados, para hoy, para mañana y entregados.
 * "Hoy" es el de Argentina (`calcularHoyArgentina`) y "mañana" el día siguiente (`calcularDiaSiguiente`). El reloj lo recibe
 * como parámetro (por defecto el del servidor) para poder probar cualquier instante. No pagina ni devuelve filas.
 * @param consulta Query ya validada por Zod (`tipoEnvio` opcional).
 * @param ahora Instante de referencia; lo toma quien orquesta.
 */
export async function consultarResumenEnvios(
  consulta: ConsultarResumenEnviosInput,
  ahora: Date = new Date(),
): Promise<ConsultarResumenEnviosResponse> {
  const hoy = calcularHoyArgentina(ahora);
  const conteos = await contarResumenEnvios({
    ...(consulta.tipoEnvio !== undefined ? { tipoEnvio: consulta.tipoEnvio } : {}),
    hoy,
    manana: calcularDiaSiguiente(hoy),
  });
  return { exito: true, ...conteos };
}

// --- CÁLCULO PURO DEL HISTORIAL ---

/**
 * Traduce los filtros de la query a los valores que consulta el repositorio.
 * Solo se incluyen los filtros presentes.
 * @throws {ErrorNegocio} Si una fecha no existe en el calendario (el esquema Zod ya lo impide; es una defensa).
 */
export function calcularFiltroHistorial(consulta: ConsultarHistorialInput): FiltroHistorialVentas {
  return {
    // Desde: 00:00 (hora argentina) del día indicado, inclusivo
    ...(consulta.fechaDesde !== undefined
      ? { fechaDesdeInclusiva: calcularInicioDiaArgentina(consulta.fechaDesde, 0) }
      : {}),
    // Hasta: el día indicado debe quedar incluido completo, así que el límite es 00:00 del día siguiente, exclusivo
    ...(consulta.fechaHasta !== undefined
      ? { fechaHastaExclusiva: calcularInicioDiaArgentina(consulta.fechaHasta, 1) }
      : {}),
    ...(consulta.idProducto !== undefined ? { idProducto: consulta.idProducto } : {}),
    ...(consulta.estado !== undefined ? { estado: consulta.estado } : {}),
    ...(consulta.origen !== undefined ? { origen: consulta.origen } : {}),
    ...(consulta.modalidadEntrega !== undefined ? { modalidadEntrega: consulta.modalidadEntrega } : {}),
    ...(consulta.estadoEntrega !== undefined ? { estadoEntrega: consulta.estadoEntrega } : {}),
    // Los días de entrega pasan como texto: la columna es `date` y la conversión a fecha la hace el repository
    ...(consulta.fechaEntregaDesde !== undefined ? { fechaEntregaDesde: consulta.fechaEntregaDesde } : {}),
    ...(consulta.fechaEntregaHasta !== undefined ? { fechaEntregaHasta: consulta.fechaEntregaHasta } : {}),
    ...(consulta.tipoEnvio !== undefined ? { tipoEnvio: consulta.tipoEnvio } : {}),
    // Un texto vacío tras el recorte equivale a no filtrar, igual que `textoCliente`
    ...(consulta.textoEnvio !== undefined && consulta.textoEnvio !== "" ? { textoEnvio: consulta.textoEnvio } : {}),
    ...(consulta.medioPago !== undefined ? { medioPago: consulta.medioPago } : {}),
    // Un texto vacío tras el recorte equivale a no filtrar (el front lo manda así cuando el campo está limpio)
    ...(consulta.textoCliente !== undefined && consulta.textoCliente !== ""
      ? { textoCliente: consulta.textoCliente }
      : {}),
    ...(consulta.numeroComprobante !== undefined && consulta.numeroComprobante !== ""
      ? { numeroComprobante: consulta.numeroComprobante }
      : {}),
  };
}

// --- LÍMITE DE ANULACIÓN DE UNA VENTA ---

/**
 * Instante desde el que corre la ventana de anulación: con `pagos_venta` (contado o Liquidar Fiado), el pago
 * (`fechaHoraPago ?? fechaHora`); sin ellos (fiado pendiente o completado por cobros de deudor), la venta: lo que se
 * cobró después entra por cobros, que tienen su propio plazo, y no vuelve a abrir la ventana de la venta.
 * La usan la regla pura y el límite que ve el front; el `where` del UPDATE de `anularVentaAtomica` dice lo mismo en SQL.
 * @param venta Fechas de la venta y si tiene `pagos_venta`.
 * @returns El instante de referencia.
 */
function calcularFechaReferenciaAnulacion(venta: { fechaHora: Date; fechaHoraPago: Date | null; tienePagos: boolean }): Date {
  return venta.tienePagos ? (venta.fechaHoraPago ?? venta.fechaHora) : venta.fechaHora;
}

/**
 * Calcula hasta cuándo se puede anular una venta: `LIMITE_MINUTOS_ANULACION` minutos desde la fecha de referencia
 * (`calcularFechaReferenciaAnulacion`).
 * Es el valor de `fechaHoraLimiteModificacion`: el nombre es del contrato con el front y se mantiene,
 * pero hoy solo representa la ventana de anulación (la edición ocurre en el front, antes de confirmar la venta).
 * ATENCIÓN: es la misma regla que aplican `evaluarAnulacion` y el `where` del UPDATE de `anularVentaAtomica`.
 * Si cambia una, hay que cambiar las tres.
 * @param venta Estado, fechas y si la venta tiene `pagos_venta`.
 * @returns El instante límite, o `null` si la venta está ANULADA (ya no tiene ventana).
 */
export function calcularLimiteModificacionVenta(venta: {
  estado: EstadoVentaHistorial;
  fechaHora: Date;
  fechaHoraPago: Date | null;
  tienePagos: boolean;
}): Date | null {
  if (venta.estado === "ANULADA") {
    return null;
  }
  return new Date(calcularFechaReferenciaAnulacion(venta).getTime() + LIMITE_MINUTOS_ANULACION * MILISEGUNDOS_POR_MINUTO);
}

/**
 * Devuelve el instante UTC en que empieza un día en Argentina.
 * @param fecha Fecha `AAAA-MM-DD`.
 * @param diasAdicionales Días a sumar al día indicado (0 = el mismo día, 1 = el siguiente).
 * @example calcularInicioDiaArgentina("2026-10-30", 0) // 2026-10-30T03:00:00.000Z
 */
export function calcularInicioDiaArgentina(fecha: string, diasAdicionales: number): Date {
  const partes = descomponerFechaCalendario(fecha);
  if (partes === null) {
    throw crearErrorNegocio(`La fecha ${fecha} no existe en el calendario`, 400);
  }

  // Date.UTC normaliza el desborde de día (31 + 1 pasa al mes siguiente) sin contar días por mes
  return new Date(
    Date.UTC(partes.ejercicio, partes.mes - 1, partes.dia + diasAdicionales, HORAS_DESFASE_ARGENTINA_RESPECTO_UTC),
  );
}

/** Cantidad de filas a saltar para llegar a una página (la página 1 no salta ninguna). */
export function calcularDesplazamiento(pagina: number, cantidadPorPagina: number): number {
  return (pagina - 1) * cantidadPorPagina;
}

/** Total de páginas: techo de registros / tamaño de página; 0 si no hay registros. */
export function calcularTotalPaginas(totalRegistros: number, cantidadPorPagina: number): number {
  return Math.ceil(totalRegistros / cantidadPorPagina);
}

// --- ESTADO DE LOS COBROS DE UN FIADO ---

/**
 * Calcula cuánto lleva pagado y cuánto falta de un fiado, para el historial y el detalle. Es pura.
 * - Sin fiado, o con la venta `ANULADA`: no hay montos (`null` los dos).
 * - `COMPLETADA`: ya se saldó, así que no falta nada (`"0.00"`) y lo pagado es el importe adeudado, sin importar la vía:
 *   cobros de deudor o Liquidar Fiado (que no deja renglones de cobro, así que no se podría sumar).
 * - `PENDIENTE_PAGO`: lo pagado es la suma de los cobros ACTIVOS y falta el resto.
 * @param datos Si es fiado, el estado de la venta, el importe adeudado (`calcularImporteAdeudado`) y lo cobrado ACTIVO.
 */
export function calcularMontosFiado(datos: {
  esFiado: boolean;
  estado: EstadoVentaHistorial;
  importeAdeudado: Decimal;
  yaPagado: Decimal;
}): Pick<VentaHistorial, "montoPagado" | "montoFaltante"> {
  if (!datos.esFiado || datos.estado === "ANULADA") {
    return { montoPagado: null, montoFaltante: null };
  }
  if (datos.estado === "COMPLETADA") {
    return { montoPagado: redondearAMoneda(datos.importeAdeudado).toFixed(2), montoFaltante: "0.00" };
  }
  return {
    montoPagado: redondearAMoneda(datos.yaPagado).toFixed(2),
    montoFaltante: redondearAMoneda(datos.importeAdeudado.minus(datos.yaPagado)).toFixed(2),
  };
}

/**
 * Convierte una fila del repositorio al formato de la respuesta (fechas ISO y monto con 2 decimales)
 * y le suma el resumen de sus productos.
 * @param items Todos los productos de la venta si se pidió `incluirDatosEnvio`; `null` si no (entonces la fila tampoco trae
 * datos personales y la respuesta es la de siempre, sin las claves nuevas).
 */
function convertirFilaHistorial(
  fila: FilaHistorialVenta,
  resumen: ResumenProductosVenta,
  items: ProductoDeVentaHistorial[] | null,
): VentaHistorial {
  const limiteModificacion = calcularLimiteModificacionVenta(fila);
  const esFiado = esVentaFiada({
    idDeudor: fila.deudor === null ? null : fila.deudor.idDeudor,
    clienteReferencia: fila.clienteReferencia,
    cantidadRenglonesCobro: fila.cantidadRenglonesCobro,
  });
  const montosFiado = calcularMontosFiado({
    esFiado,
    estado: fila.estado,
    importeAdeudado: calcularImporteAdeudado(fila.subtotalBruto, fila.descuentoManual),
    yaPagado: fila.yaPagadoPorCobros,
  });

  return {
    idVenta: fila.idVenta,
    numeroComprobante: fila.numeroComprobante,
    fechaHora: fila.fechaHora.toISOString(),
    estado: fila.estado,
    fechaHoraLimiteModificacion: limiteModificacion === null ? null : limiteModificacion.toISOString(),
    montoTotal: formatearCentavos(fila.montoTotalCentavos),
    // Solo lectura: las ventas anteriores al vínculo con deudores conservan este texto y su `deudor` es nulo
    clienteReferencia: fila.clienteReferencia,
    deudor: fila.deudor,
    origen: fila.origen,
    modalidadEntrega: fila.modalidadEntrega,
    // Seguimiento del envío: todo nulo con retiro. Sin dirección, destinatario, teléfono ni notas: esos cuatro solo se suman
    // más abajo, con `incluirDatosEnvio`
    tipoEnvio: fila.tipoEnvio,
    fechaEntrega: fila.fechaEntrega,
    horaEntregaDesde: fila.horaEntregaDesde,
    horaEntregaHasta: fila.horaEntregaHasta,
    // Una venta anulada conserva la marca: "cancelado" se deduce de `estado`
    fechaHoraEntregado: fila.fechaHoraEntregado === null ? null : fila.fechaHoraEntregado.toISOString(),
    cantidadCambiosActivos: fila.cantidadCambiosActivos,
    esFiado,
    ...montosFiado,
    ...resumen,
    // Solo con `incluirDatosEnvio`: datos personales del envío (RNF-VENTAS-03) y todos los productos
    ...(fila.datosEnvio !== null && items !== null ? { ...fila.datosEnvio, items } : {}),
  };
}

// --- PRODUCTOS DE LA VENTA EN EL HISTORIAL ---

/**
 * Agrupa por venta TODOS los renglones de una página para `items` (`incluirDatosEnvio`). A diferencia de
 * `resumirProductosPorVenta` no recorta ni prioriza por `idProducto`: va en orden de carga (`idDetalle`), igual que los
 * ítems de `GET /api/ventas/:idVenta`, con el mismo formato (`cantidad` con 3 decimales). Es pura y no modifica la entrada.
 * @param renglones Renglones de todas las ventas de la página, en cualquier orden.
 * @returns Los items de cada venta con renglones; una venta sin renglones no aparece.
 */
export function agruparItemsPorVenta(
  renglones: ReadonlyArray<RenglonHistorialVenta>,
): Map<number, ProductoDeVentaHistorial[]> {
  const renglonesOrdenados = [...renglones].sort((uno, otro) => uno.idDetalle - otro.idDetalle);

  const itemsPorVenta = new Map<number, ProductoDeVentaHistorial[]>();
  for (const renglon of renglonesOrdenados) {
    const item: ProductoDeVentaHistorial = {
      idProducto: renglon.idProducto,
      nombreProducto: renglon.nombreProducto,
      formatoVenta: renglon.formatoVenta,
      cantidad: formatearMilesimas(renglon.cantidadMilesimas),
    };
    const itemsDeLaVenta = itemsPorVenta.get(renglon.idVenta);
    if (itemsDeLaVenta === undefined) {
      itemsPorVenta.set(renglon.idVenta, [item]);
    } else {
      itemsDeLaVenta.push(item);
    }
  }
  return itemsPorVenta;
}

/**
 * Agrupa por venta los renglones de una pagina y arma lo que muestra cada tarjeta: los primeros
 * `CANTIDAD_PRODUCTOS_EN_HISTORIAL` renglones y cuantos tiene en total. Es pura y no modifica la entrada.
 * @param renglones Renglones de todas las ventas de la pagina, en cualquier orden.
 * @param idProductoFiltrado Producto del filtro `idProducto` de la consulta, si vino.
 * @returns Un resumen por venta con renglones; una venta sin renglones no aparece.
 */
export function resumirProductosPorVenta(
  renglones: ReadonlyArray<RenglonHistorialVenta>,
  idProductoFiltrado: number | undefined,
): Map<number, ResumenProductosVenta> {
  const renglonesPorVenta = new Map<number, RenglonHistorialVenta[]>();
  for (const renglon of renglones) {
    const renglonesDeLaVenta = renglonesPorVenta.get(renglon.idVenta);
    if (renglonesDeLaVenta === undefined) {
      renglonesPorVenta.set(renglon.idVenta, [renglon]);
    } else {
      renglonesDeLaVenta.push(renglon);
    }
  }

  // El producto filtrado va primero para que la tarjeta muestre por que la venta aparecio en la busqueda,
  // aunque se haya cargado despues del recorte; el resto queda en orden de carga (idDetalle)
  const prioridad = (renglon: RenglonHistorialVenta) => (renglon.idProducto === idProductoFiltrado ? 0 : 1);

  const resumenesPorVenta = new Map<number, ResumenProductosVenta>();
  for (const [idVenta, renglonesDeLaVenta] of renglonesPorVenta) {
    // La cantidad se toma antes de recortar: cuenta renglones, no suma cantidades
    const cantidadProductos = renglonesDeLaVenta.length;
    const productos = renglonesDeLaVenta
      .sort((uno, otro) => prioridad(uno) - prioridad(otro) || uno.idDetalle - otro.idDetalle)
      .slice(0, CANTIDAD_PRODUCTOS_EN_HISTORIAL)
      .map((renglon) => ({
        idProducto: renglon.idProducto,
        nombreProducto: renglon.nombreProducto,
        cantidad: formatearMilesimas(renglon.cantidadMilesimas),
        formatoVenta: renglon.formatoVenta,
      }));
    resumenesPorVenta.set(idVenta, { productos, cantidadProductos });
  }
  return resumenesPorVenta;
}

// --- CONSULTA DE UNA VENTA ---

/**
 * Devuelve el detalle de una venta con sus ítems y pagos. Es solo lectura y sirve en cualquier estado.
 * Los importes salen tal como se guardaron: no se recalcula nada con precios o porcentajes actuales.
 * @param consulta Parámetros de ruta ya validados por Zod.
 * @throws {ErrorNegocio} 404 si la venta no existe. Se lanza como objeto puro, no como Error.
 */
export async function consultarVenta(consulta: ConsultarVentaInput): Promise<ConsultarVentaResponse> {
  const venta = await buscarVentaPorId(consulta.idVenta);
  if (venta === null) {
    throw crearErrorNegocio(`La venta ${consulta.idVenta} no existe`, 404);
  }

  // El reloj se toma una sola vez y recién después de leer, igual que en el historial
  return { exito: true, fechaHoraServidor: new Date().toISOString(), venta: convertirVentaDetallada(venta) };
}

/**
 * Convierte la venta del repositorio al formato de la respuesta.
 * El tipo de comprobante no se agrega: el frontend lo deduce de `estado` (pagos vacíos y
 * `fechaHoraPago` nulo en un fiado; pagos y `fechaHoraPago` con valor en una venta cobrada).
 */
function convertirVentaDetallada(venta: VentaDetallada): ConsultarVentaResponse["venta"] {
  // El detalle ya trae los pagos de la venta: con ellos se sabe desde cuándo corre la ventana
  const limiteModificacion = calcularLimiteModificacionVenta({ ...venta, tienePagos: venta.pagos.length > 0 });
  // Se calcula una vez por venta, no por ítem
  const milesimasVendidasPorProducto = calcularMilesimasVendidasPorProducto(venta.items);

  // Cuenta los renglones de cobro de cualquier estado (ver `esVentaFiada`); lo pagado suma solo los ACTIVOS
  const esFiado = esVentaFiada({
    idDeudor: venta.deudor === null ? null : venta.deudor.idDeudor,
    clienteReferencia: venta.clienteReferencia,
    cantidadRenglonesCobro: venta.renglonesCobro.length,
  });
  const yaPagado = venta.renglonesCobro
    .filter((renglon) => renglon.estado === "ACTIVO")
    .reduce((suma, renglon) => suma.plus(renglon.monto), new Decimal(0));
  // La venta guarda centavos enteros y `calcularImporteAdeudado` es lineal: la resta en centavos y un solo paso a pesos es exacta
  const importeAdeudado = calcularImporteAdeudado(
    new Decimal(venta.subtotalBrutoCentavos),
    new Decimal(venta.descuentoManualCentavos),
  ).div(100);
  const montosFiado = calcularMontosFiado({ esFiado, estado: venta.estado, importeAdeudado, yaPagado });

  return {
    idVenta: venta.idVenta,
    numeroComprobante: venta.numeroComprobante,
    fechaHora: venta.fechaHora.toISOString(),
    // Un fiado no cobrado no tiene fecha de pago
    fechaHoraPago: venta.fechaHoraPago === null ? null : venta.fechaHoraPago.toISOString(),
    estado: venta.estado,
    fechaHoraLimiteModificacion: limiteModificacion === null ? null : limiteModificacion.toISOString(),
    origen: venta.origen,
    modalidadEntrega: venta.modalidadEntrega,
    // Nula con retiro y en las ventas anteriores; el historial (`convertirFilaHistorial`) no la devuelve a propósito, salvo con `incluirDatosEnvio`
    direccionEnvio: venta.direccionEnvio,
    // Nulo con retiro y, a veces, en ventas anteriores a que se exigiera. Como la dirección, no va en el historial salvo con `incluirDatosEnvio`
    destinatarioEnvio: venta.destinatarioEnvio,
    // Mismo criterio: nulas con retiro y en las ventas anteriores, y fuera del historial
    fechaEntrega: venta.fechaEntrega,
    horaEntregaDesde: venta.horaEntregaDesde,
    horaEntregaHasta: venta.horaEntregaHasta,
    // Seguimiento del envío; el teléfono y las notas, como la dirección, no van en el historial salvo con `incluirDatosEnvio`
    tipoEnvio: venta.tipoEnvio,
    telefonoEnvio: venta.telefonoEnvio,
    notasEnvio: venta.notasEnvio,
    fechaHoraEntregado: venta.fechaHoraEntregado === null ? null : venta.fechaHoraEntregado.toISOString(),
    usuarioEntregado: venta.usuarioEntregado,
    // Solo lectura: las ventas anteriores al vínculo con deudores conservan este texto y su `deudor` es nulo
    clienteReferencia: venta.clienteReferencia,
    deudor: venta.deudor,
    fechaEstimadaPago: venta.fechaEstimadaPago,
    vendedor: venta.vendedor,
    subtotalBruto: formatearCentavos(venta.subtotalBrutoCentavos),
    descuentoManual: formatearCentavos(venta.descuentoManualCentavos),
    motivoDescuento: venta.motivoDescuento,
    montoTotal: formatearCentavos(venta.montoTotalCentavos),
    items: venta.items.map((item) => convertirItemVenta(item, milesimasVendidasPorProducto)),
    pagos: venta.pagos.map(convertirPagoVenta),
    // Solo una venta anulada tiene auditoría; las anuladas antes de registrarla también devuelven null
    anulacion:
      venta.anulacion === null
        ? null
        : {
            fechaHora: venta.anulacion.fechaHora.toISOString(),
            motivo: venta.anulacion.motivo,
            usuario: venta.anulacion.usuario,
          },
    esFiado,
    ...montosFiado,
    // Los renglones de cobro y, si se liquido con Liquidar Fiado, una linea sintetica tomada de `pagos` (monto = suma de las bases)
    pagosFiado: armarPagosFiado({
      renglones: venta.renglonesCobro,
      esFiado,
      fechaHoraPago: venta.fechaHoraPago,
      pagosVenta: venta.pagos.map((pago) => ({
        idMedioPago: pago.idMedioPago,
        nombreMedioPago: pago.nombreMedioPago,
        montoBase: new Decimal(pago.montoBaseCentavos).div(100),
      })),
      minutosLimite: LIMITE_MINUTOS_ANULACION,
    }),
  };
}

/** Convierte un ítem al formato de la respuesta: precio con 2 decimales y cantidades con 3. */
function convertirItemVenta(
  item: ItemVentaDetallado,
  milesimasVendidasPorProducto: ReadonlyMap<number, number>,
): ItemVentaConsultado {
  return {
    idProducto: item.idProducto,
    nombreProducto: item.nombreProducto,
    formatoVenta: item.formatoVenta,
    cantidad: formatearMilesimas(item.cantidadMilesimas),
    precioUnitario: formatearCentavos(item.precioUnitarioCentavos),
    subtotal: formatearCentavos(item.subtotalCentavos),
    // El decimal exacto de la base se formatea sin pasar por Number; sin cambios activos de ese producto no hay suma
    cantidadYaDevuelta: item.cantidadYaDevuelta === null ? formatearMilesimas(0) : item.cantidadYaDevuelta.toFixed(3),
    cantidadDevolvible: formatearMilesimas(
      calcularMilesimasDevolvibles(milesimasVendidasPorProducto.get(item.idProducto) ?? 0, item.cantidadYaDevuelta),
    ),
  };
}

/**
 * Suma lo vendido de cada producto en milésimas enteras (exactas). Si un producto figura en más de una línea (datos
 * antiguos) se suman todas: es lo mismo que hace el tope del alta (`validarCantidadDisponible`).
 */
function calcularMilesimasVendidasPorProducto(items: ItemVentaDetallado[]): Map<number, number> {
  const milesimas = new Map<number, number>();
  for (const item of items) {
    milesimas.set(item.idProducto, (milesimas.get(item.idProducto) ?? 0) + item.cantidadMilesimas);
  }
  return milesimas;
}

/**
 * Lo que todavía se puede devolver de un producto: lo vendido menos lo ya devuelto, en milésimas y nunca negativo (con
 * datos inconsistentes, más devuelto que vendido, es 0: igual que el alta). La resta es entera, sin coma flotante.
 * @param milesimasVendidas Suma de las líneas del producto en la venta.
 * @param cantidadYaDevuelta Suma exacta de lo ya devuelto en documentos activos, o `null` si no hubo ninguno.
 */
export function calcularMilesimasDevolvibles(
  milesimasVendidas: number,
  cantidadYaDevuelta: ItemVentaDetallado["cantidadYaDevuelta"],
): number {
  // Lo devuelto sale de columnas decimal(10,3): el texto con 3 decimales por 1000 son las milésimas exactas
  const milesimasYaDevueltas =
    cantidadYaDevuelta === null ? 0 : new Decimal(cantidadYaDevuelta.toFixed(3)).times(1000).toNumber();
  return Math.max(0, milesimasVendidas - milesimasYaDevueltas);
}

/** Convierte un pago al formato de la respuesta: montos y porcentaje con 2 decimales; recibido y vuelto pueden ser nulos. */
function convertirPagoVenta(pago: PagoVentaDetallado): PagoVentaConsultado {
  return {
    idMedioPago: pago.idMedioPago,
    nombreMedioPago: pago.nombreMedioPago,
    montoBase: formatearCentavos(pago.montoBaseCentavos),
    porcentajeAplicado: formatearBasisPoints(pago.porcentajeAplicadoBp),
    montoFinal: formatearCentavos(pago.montoFinalCentavos),
    montoRecibido: formatearCentavosOpcional(pago.montoRecibidoCentavos),
    vuelto: formatearCentavosOpcional(pago.vueltoCentavos),
  };
}

/**
 * Convierte milésimas enteras a texto con 3 decimales.
 * @example formatearMilesimas(2500) // "2.500"
 */
function formatearMilesimas(milesimas: number): string {
  return (milesimas / 1000).toFixed(3);
}

/**
 * Convierte basis points a texto de porcentaje con 2 decimales; conserva el signo del descuento.
 * @example formatearBasisPoints(-500) // "-5.00"
 */
export function formatearBasisPoints(basisPoints: number): string {
  return (basisPoints / 100).toFixed(2);
}

// --- MARCA DE ENTREGA ---

/**
 * Marca un envío como entregado o quita la marca. No depende de la caja, del estado de cobro (un fiado se puede marcar)
 * ni de la ventana de 15 minutos. Es idempotente: repetir `true` conserva la marca original.
 * @param input Parámetro de ruta y body ya validados por Zod, más el usuario del token.
 * @returns Respuesta con lo que quedó guardado.
 * @throws {ErrorNegocio} Venta inexistente (404), con retiro (409 `VENTA_SIN_ENVIO`) o anulada (409 `VENTA_ANULADA`).
 */
export async function marcarEntrega(input: MarcarEntregaInput): Promise<MarcarEntregaResponse> {
  // La fecha la pone el servidor, nunca el cliente
  const marca = await escribirMarcaEntrega(input, new Date());
  if (marca === null) {
    throw construirErrorMarcaRechazada(input.idVenta, await buscarVentaSinMarca(input.idVenta));
  }

  return {
    exito: true,
    mensaje: input.entregado ? "Envío marcado como entregado" : "Marca de entrega quitada",
    idVenta: input.idVenta,
    fechaHoraEntregado: marca.fechaHoraEntregado,
  };
}

/**
 * Explica por qué una venta no admitió la marca. Es pura.
 * La escritura solo rechaza tres casos (no existe, retiro o anulada) y ninguno se revierte: una venta no cambia de
 * modalidad, no vuelve de ANULADA ni se borra. Por eso lo leído después sigue siendo la causa.
 * El orden es parte del contrato: 404, retiro y por último anulada.
 * @param idVenta Id pedido.
 * @param venta Modalidad y estado leídos, o `null` si la venta no existe.
 */
export function construirErrorMarcaRechazada(idVenta: number, venta: VentaSinMarca | null): ErrorNegocio {
  if (venta === null) {
    return crearErrorNegocio(`La venta ${idVenta} no existe`, 404);
  }
  if (venta.modalidadEntrega !== "ENVIO") {
    return crearErrorVentaSinEnvio(idVenta);
  }
  return crearErrorEntregaDeVentaAnulada(idVenta);
}

// --- COBRO DE FIADO: ORQUESTACIÓN ---

/**
 * Cobra un fiado: calcula con reglas puras y persiste en una única transacción.
 * El cálculo se inyecta al repositorio como función para que corra dentro de la transacción,
 * con la venta leída en ese mismo momento.
 * @param input Parámetro de ruta y body ya validados por Zod.
 * @returns Respuesta lista para enviar al frontend.
 * @throws {ErrorNegocio} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function liquidarFiado(input: LiquidarFiadoInput): Promise<LiquidarFiadoResponse> {
  const cobro = await liquidarFiadoAtomico(input, (venta, medios) => calcularCobroFiado(input, venta, medios));

  return {
    exito: true,
    mensaje: "Fiado cobrado, venta completada y recibo de pago emitido",
    venta: convertirCobroPersistido(cobro),
  };
}

// --- COBRO DE FIADO: CÁLCULO PURO ---

/**
 * Aplica las reglas de negocio del cobro de un fiado sin acceder a la base de datos.
 * Es pura a propósito: así se prueba con datos de ejemplo sin conectarse a Supabase.
 * @param input Parámetro de ruta y body validados.
 * @param venta Venta leída de la BD, o `null` si no existe.
 * @param medios Medios de pago leídos de la BD, con su tipo.
 * @returns Pagos con vuelto, importe adeudado y total cobrado.
 * @throws {ErrorNegocio} Venta inexistente (404), venta que no está pendiente de pago (409),
 * fiado que ya tiene cobros (409 `FIADO_CON_COBROS`: este flujo cobra por completo y no puede desconocer lo ya abonado),
 * medio inexistente (404), inactivo o con ajuste inválido (400), suma de pagos que no cuadra (400),
 * monto recibido en un medio que no es efectivo (400) o menor al monto final (400).
 * Se lanza como objeto puro, no como Error.
 */
export function calcularCobroFiado(
  input: LiquidarFiadoInput,
  venta: VentaAdeudada | null,
  medios: MedioPagoVigente[],
): CobroFiadoCalculado {
  if (venta === null) {
    throw crearErrorNegocio(`La venta ${input.idVenta} no existe`, 404);
  }
  if (venta.estado !== "PENDIENTE_PAGO") {
    throw crearErrorVentaNoPendientePago(venta.idVenta);
  }
  // Un fiado con cobros parciales se salda desde su cuenta corriente: este cobro es total sobre el importe adeudado
  // y cobraria de mas (RF-VENTAS-13)
  if (venta.tieneCobros) {
    throw crearErrorFiadoConCobros(venta.idVenta, "cobrar por completo");
  }

  // Se cobra lo que se debe (subtotal − descuento) y no el montoTotal guardado:
  // el cobro es total y el descuento manual solo se carga en el alta
  const importeAdeudadoCentavos = calcularImporteAdeudado(
    new Decimal(venta.subtotalBrutoCentavos),
    new Decimal(venta.descuentoManualCentavos),
  ).toNumber();
  const pagos = adjuntarMontoRecibidoYVuelto(
    input.pagos,
    calcularPagosVenta(input.pagos, medios, importeAdeudadoCentavos),
    medios,
  );

  return {
    pagos,
    importeAdeudadoCentavos,
    // El total es lo que paga el cliente, recargos incluidos; puede diferir del importe del fiado
    montoTotalCentavos: pagos.reduce((suma, pago) => suma + pago.montoFinalCentavos, 0),
    numeroComprobante: venta.numeroComprobante,
  };
}

/**
 * Valida el monto recibido de un pago y calcula su vuelto.
 * Solo el efectivo admite monto recibido. Si no se informa, no se asume pago exacto: ambos quedan nulos.
 * ATENCIÓN: es la misma regla, con las mismas validaciones y los mismos mensajes, que
 * `calcularMontoRecibidoYVueltoCambio` de `cambios-mercaderia.service.ts` (que trabaja con Decimal exacto).
 * Si cambia una, hay que cambiar la otra.
 * @param idMedioPago Medio del pago, para el mensaje de error.
 * @param tipo Tipo del medio.
 * @param montoRecibido Monto recibido en pesos, si el cliente lo informó.
 * @param montoFinalCentavos Monto final de la línea, con el ajuste del medio ya aplicado.
 * @throws {ErrorNegocio} 400 si el medio no es efectivo o el recibido no alcanza el monto final.
 */
function calcularMontoRecibidoYVuelto(
  idMedioPago: number,
  tipo: TipoMedioPago | undefined,
  montoRecibido: number | undefined,
  montoFinalCentavos: number,
): Pick<PagoCobroCalculado, "montoRecibidoCentavos" | "vueltoCentavos"> {
  if (montoRecibido === undefined) {
    return { montoRecibidoCentavos: null, vueltoCentavos: null };
  }
  if (tipo !== "EFECTIVO") {
    throw crearErrorNegocio(`El medio de pago ${idMedioPago} no es efectivo: no admite monto recibido`, 400);
  }

  const montoRecibidoCentavos = aCentavos(montoRecibido);
  if (montoRecibidoCentavos < montoFinalCentavos) {
    throw crearErrorNegocio(
      `El monto recibido (${formatearCentavos(montoRecibidoCentavos)}) es menor al monto final (${formatearCentavos(montoFinalCentavos)}) del medio de pago ${idMedioPago}`,
      400,
    );
  }

  return { montoRecibidoCentavos, vueltoCentavos: montoRecibidoCentavos - montoFinalCentavos };
}

// --- COBRO DE FIADO: RESPUESTA ---

/** Convierte el cobro persistido al formato de la respuesta: fecha ISO y montos con 2 decimales. */
function convertirCobroPersistido(cobro: CobroFiadoPersistido): LiquidarFiadoResponse["venta"] {
  return {
    idVenta: cobro.idVenta,
    numeroComprobante: cobro.numeroComprobante,
    estado: "COMPLETADA",
    montoTotal: formatearCentavos(cobro.montoTotalCentavos),
    fechaHoraPago: cobro.fechaHoraPago.toISOString(),
    pagos: cobro.pagos.map(convertirPagoCobrado),
  };
}

/** Convierte un pago al formato de la respuesta del alta y del cobro; recibido y vuelto siguen nulos si no aplican. */
function convertirPagoCobrado(pago: PagoCobroCalculado): PagoCobrado {
  return {
    idMedioPago: pago.idMedioPago,
    montoFinal: formatearCentavos(pago.montoFinalCentavos),
    montoRecibido: formatearCentavosOpcional(pago.montoRecibidoCentavos),
    vuelto: formatearCentavosOpcional(pago.vueltoCentavos),
  };
}

// --- ANULACIÓN DE VENTA: ORQUESTACIÓN ---

/**
 * Anula una venta (baja): evalúa las reglas puras y persiste en una única transacción la transición, la reversión de
 * la parte de cada cobro de deudor aplicada a esa venta y la reposición de stock.
 * Las dos evaluaciones se inyectan al repositorio como funciones para que corran dentro de la transacción, con datos
 * leídos en ese mismo momento. El reloj se toma una sola vez, en la primera: es el instante de la ventana y de toda la
 * auditoría.
 * La anulación deja auditoría (quién, cuándo y por qué) en la misma operación que cambia el estado.
 * @param input Parámetro de ruta y motivo ya validados por Zod, más el usuario del token.
 * @returns Respuesta lista para enviar al frontend.
 * @throws {ErrorNegocio} Si alguna regla de negocio no se cumple o hay otra operación en curso (nada queda escrito).
 */
export async function anularVenta(input: AnularVentaInput): Promise<AnularVentaResponse> {
  const anulacion = await anularVentaAtomica(
    input,
    // El reloj se toma aquí, dentro de la transacción: así la espera de una conexión no le regala tiempo a la ventana
    (venta) => evaluarAnulacion(input, venta, new Date()),
    (decision, lectura) => evaluarReversionDeAnulacion(input.idVenta, decision, lectura),
  );

  return {
    exito: true,
    mensaje: construirMensajeAnulacion(anulacion),
    venta: convertirAnulacionPersistida(anulacion),
    cobrosRevertidos: anulacion.cobrosRevertidos.map(convertirCobroRevertido),
  };
}

/**
 * Mensaje de éxito: dice si además de reponer stock se revirtió dinero. Un fiado pendiente sin cobros activos no
 * revierte nada; uno con cobros sí, aunque la venta no estuviera completada.
 * @param anulacion Lo persistido.
 * @returns El mensaje para el usuario.
 */
function construirMensajeAnulacion(anulacion: AnulacionPersistida): string {
  if (anulacion.estadoAnterior === "COMPLETADA") {
    return "Venta anulada, cobro revertido y stock repuesto";
  }
  return anulacion.cobrosRevertidos.length > 0
    ? "Venta pendiente de pago anulada, cobros revertidos y stock repuesto"
    : "Venta pendiente de pago anulada y stock repuesto";
}

// --- ANULACIÓN DE VENTA: REGLAS PURAS ---

/**
 * Calcula el instante mínimo vigente para anular: ahora menos la ventana.
 * @param ahora Instante de referencia (reloj del servidor).
 */
export function calcularLimiteVentana(ahora: Date): Date {
  return new Date(ahora.getTime() - LIMITE_MINUTOS_ANULACION * MILISEGUNDOS_POR_MINUTO);
}

/**
 * Aplica las reglas de la anulación que se deciden con la venta sola, sin acceder a la base de datos ni al reloj.
 * Es pura a propósito: así se prueba con datos de ejemplo sin conectarse a Supabase.
 * El orden de las comprobaciones es parte del contrato: 404, 409 (ya anulada), 403 (ventana) y, con la venta ya
 * bloqueada (`evaluarReversionDeAnulacion`), 409 (cambios activos), 409 (caja de un cobro) y 409 (sin caja).
 * @param input Entrada validada de la anulación (solo se usa el id de la venta; el motivo y el usuario los persiste el repositorio).
 * @param venta Venta leída de la BD, o `null` si no existe.
 * @param ahora Instante actual del servidor.
 * @returns El estado anterior, el límite de la ventana y el instante de la anulación, para que el repositorio
 * condicione la transición y registre la auditoría con ese mismo instante.
 * @throws {ErrorNegocio} Venta inexistente (404), ya anulada (409) o ventana vencida (403 `PLAZO_VENCIDO`).
 * Se lanza como objeto puro, no como Error.
 */
export function evaluarAnulacion(input: AnularVentaInput, venta: VentaAnulable | null, ahora: Date): DecisionAnulacion {
  if (venta === null) {
    throw crearErrorNegocio(`La venta ${input.idVenta} no existe`, 404);
  }
  // Narrowing: tras descartar ANULADA, el estado leído es uno de los anulables
  if (venta.estado === "ANULADA") {
    throw crearErrorVentaYaAnulada(venta.idVenta);
  }

  // ATENCIÓN: es la misma regla que expone `calcularLimiteModificacionVenta` al front (`fechaHoraLimiteModificacion`)
  // y que repite el `where` del UPDATE en el repositorio. Si cambia una, hay que cambiar las tres.
  const limiteVentana = calcularLimiteVentana(ahora);
  if (calcularFechaReferenciaAnulacion(venta) < limiteVentana) {
    throw crearErrorVentanaAnulacionVencida(LIMITE_MINUTOS_ANULACION);
  }

  // El mismo `ahora` fija el límite de la ventana y el instante de la anulación: un único reloj por operación
  return {
    numeroComprobante: venta.numeroComprobante,
    estadoAnterior: venta.estado,
    tienePagos: venta.tienePagos,
    limiteVentana,
    fechaHoraAnulacion: ahora,
  };
}

/** Convierte un importe exacto de la base a centavos enteros (con 2 decimales, por 100 es un entero exacto). */
function importeACentavos(importe: Decimal): number {
  return importe.times(100).toNumber();
}

/**
 * Segunda parte de las reglas de la anulación, con la venta y sus cobros ya bloqueados, y todo lo que hay que escribir
 * de esos cobros. Pura: no accede a la base ni al reloj.
 * De cada cobro se revierte solo lo aplicado a ESTA venta: si le quedan otros renglones activos sigue ACTIVO por lo
 * restante. El reparto entre medios de pago es el mismo de la anulación de un cobro (`repartirReversionCobro`).
 * @param idVenta Id de la venta que se anula.
 * @param decision Lo decidido por `evaluarAnulacion`.
 * @param lectura Cobros, caja y cambios leídos después de bloquear.
 * @returns Renglones a anular, cobros que quedan sin nada activo, reversiones por medio y lo revertido de cada cobro.
 * @throws {ErrorNegocio} La venta cambió desde que se evaluó (409), tiene cambios activos (409 `VENTA_CON_CAMBIOS`),
 * la caja de uno de sus cobros no está abierta (409 `CAJA_DEL_COBRO_CERRADA`) o se cobró con `pagos_venta` y no hay
 * ninguna caja abierta (409). Se lanza como objeto puro, no como Error.
 * @throws {Error} Si los montos leídos no cierran (dato roto): lo detecta `repartirReversionCobro`.
 */
export function evaluarReversionDeAnulacion(
  idVenta: number,
  decision: DecisionAnulacion,
  lectura: LecturaReversionVenta,
): DecisionReversionVenta {
  // La ventana se evaluó según tuviera o no `pagos_venta`: si eso cambió, lo decidido ya no vale
  if (lectura.tienePagos !== decision.tienePagos) {
    throw crearErrorAnulacionSimultanea(idVenta);
  }

  // La anulación repone todo lo vendido: con devoluciones activas, lo ya devuelto entraría dos veces al stock.
  // Va después de la ventana: si el plazo venció, pedir que anulen las devoluciones no serviría de nada
  if (lectura.tieneCambiosActivos) {
    throw crearErrorVentaConCambios(idVenta);
  }

  // Cada cobro tiene que poder revertirse en SU caja: que haya otra abierta no alcanza. Con varias cerradas se informa
  // la del cobro de menor id, para que la respuesta sea siempre la misma
  const cobros = [...lectura.cobros].sort((uno, otro) => uno.idCobroDeudor - otro.idCobroDeudor);
  const cerrado = cobros.find((cobro) => cobro.estadoCaja !== "ABIERTA");
  if (cerrado !== undefined) {
    throw crearErrorCajaDelCobroCerrada(cerrado.idCobroDeudor);
  }

  // Una venta cobrada con `pagos_venta` revierte una caja al anularse: exige que haya una abierta, cualquiera
  if (lectura.tienePagos && !lectura.hayCajaAbierta) {
    throw crearErrorSinCajaParaAnular();
  }

  const reversiones: ReversionDePago[] = [];
  const cobrosRevertidos = cobros.map((cobro): CobroRevertido => {
    const delCobro = repartirReversionCobro(
      [{ idDetalle: cobro.idDetalle, montoCentavos: importeACentavos(cobro.monto) }],
      cobro.pagos.map((pago) => ({
        idPago: pago.idPago,
        idMedioPago: pago.idMedioPago,
        montoBaseCentavos: importeACentavos(pago.montoBase),
        montoFinalCentavos: importeACentavos(pago.montoFinal),
        // El porcentaje congelado por 100 son los basis points con los que se calculó el monto final
        ajusteBp: importeACentavos(pago.porcentajeAplicado),
        baseRevertidaCentavos: importeACentavos(pago.montoBaseRevertido),
        finalRevertidoCentavos: importeACentavos(pago.montoFinalRevertido),
      })),
      // Cuántos renglones activos tenía el cobro: si este es el único, se lleva el resto exacto de cada medio
      cobro.cantidadRenglonesActivos,
    );
    reversiones.push(...delCobro);

    // Solo los medios que devolvieron algo, en el orden en que se guardaron
    const pagos = delCobro.flatMap((reversion) =>
      cobro.pagos
        .filter((pago) => pago.idPago === reversion.idPago)
        .map((pago) => ({
          idMedioPago: pago.idMedioPago,
          nombreMedioPago: pago.nombreMedioPago,
          montoBaseCentavos: reversion.montoBaseCentavos,
          montoFinalCentavos: reversion.montoFinalCentavos,
        })),
    );

    return {
      idCobroDeudor: cobro.idCobroDeudor,
      numeroRecibo: cobro.numeroRecibo,
      estado: cobro.cantidadRenglonesActivos === 1 ? "ANULADO" : "ACTIVO",
      montoRevertidoCentavos: delCobro.reduce((suma, reversion) => suma + reversion.montoBaseCentavos, 0),
      montoFinalRevertidoCentavos: delCobro.reduce((suma, reversion) => suma + reversion.montoFinalCentavos, 0),
      pagos,
    };
  });

  return {
    idsRenglones: cobros.map((cobro) => cobro.idDetalle),
    idsCobrosAAnular: cobrosRevertidos.filter((cobro) => cobro.estado === "ANULADO").map((cobro) => cobro.idCobroDeudor),
    reversiones,
    cobrosRevertidos,
  };
}

// --- ANULACIÓN DE VENTA: RESPUESTA ---

/** Convierte la anulación persistida al formato de la respuesta: la venta queda siempre ANULADA. */
function convertirAnulacionPersistida(anulacion: AnulacionPersistida): AnularVentaResponse["venta"] {
  return {
    idVenta: anulacion.idVenta,
    numeroComprobante: anulacion.numeroComprobante,
    estado: "ANULADA",
    estadoAnterior: anulacion.estadoAnterior,
    anulacion: { fechaHora: anulacion.fechaHoraAnulacion.toISOString(), motivo: anulacion.motivo },
  };
}

/** Convierte lo revertido de un cobro al formato de la respuesta: importes como texto con 2 decimales. */
function convertirCobroRevertido(cobro: CobroRevertido): CobroRevertidoRespuesta {
  return {
    idCobroDeudor: cobro.idCobroDeudor,
    numeroRecibo: cobro.numeroRecibo,
    estado: cobro.estado,
    montoRevertido: formatearCentavos(cobro.montoRevertidoCentavos),
    montoFinalRevertido: formatearCentavos(cobro.montoFinalRevertidoCentavos),
    pagos: cobro.pagos.map((pago) => ({
      idMedioPago: pago.idMedioPago,
      nombreMedioPago: pago.nombreMedioPago,
      montoBase: formatearCentavos(pago.montoBaseCentavos),
      montoFinal: formatearCentavos(pago.montoFinalCentavos),
    })),
  };
}
