import { Decimal } from "../../shared/decimal.js";
import { formatearNumeroDevolucion } from "../../shared/numeracion-comprobantes.js";
import { crearErrorCambioNoEncontrado } from "../cambios-mercaderia/cambios-mercaderia.errors.js";
import { calcularLimiteModificacionCambio } from "../cambios-mercaderia/cambios-mercaderia.service.js";
import {
  calcularDesplazamiento,
  calcularInicioDiaArgentina,
  calcularLimiteVentana,
  calcularTotalPaginas,
  LIMITE_MINUTOS_ANULACION,
} from "../ventas/ventas.service.js";
import {
  calcularDevolucion,
  calcularReversionDeStock,
  determinarTipoDevolucion,
  verificarStockParaRevertir,
} from "./devoluciones.calculo.js";
import {
  crearErrorDevolucionSinRenglones,
  crearErrorDevolucionYaAnulada,
  crearErrorPlazoVencidoDevolucion,
  crearErrorSinCajaParaAnularDevolucion,
} from "./devoluciones.errors.js";
import {
  anularDevolucionAtomica,
  buscarDetalleDevolucion,
  buscarHistorialDevoluciones,
  registrarDevolucionAtomica,
} from "./devoluciones.repository.js";
import type {
  AnularDevolucionInput,
  AnularDevolucionResponse,
  ConsultarDevolucionInput,
  ConsultarDevolucionResponse,
  ConsultarHistorialDevolucionesInput,
  ConsultarHistorialDevolucionesResponse,
  DevolucionConsultada,
  DevolucionAnulable,
  DevolucionConsultadaLeida,
  DecisionAnulacionDevolucion,
  DevolucionDetalle,
  DevolucionDetalleLeida,
  DevolucionHistorial,
  EstadoDevolucion,
  FilaHistorialDevolucion,
  FiltroHistorialDevoluciones,
  RegistrarDevolucionInput,
  RegistrarDevolucionResponse,
  RenglonDevueltoRespuesta,
  RenglonEntregadoRespuesta,
  ResolucionDevolucion,
  SentidoMovimientoCaja,
  TipoDevolucion,
} from "./devoluciones.types.js";

// --- ORQUESTACION ---

/**
 * Registra una devolucion con renglones (cambios y reembolsos en un mismo documento): calcula con reglas puras y
 * persiste en una unica transaccion.
 * El calculo se inyecta al repositorio como funcion para que corra dentro de la transaccion, con los datos leidos y
 * bloqueados en ese mismo momento. El repositorio relee el documento creado dentro de esa misma transaccion, asi que
 * lo que se devuelve es lo que quedo guardado.
 * @param input Cuerpo ya validado por Zod mas el usuario del token.
 * @returns Respuesta lista para enviar al frontend: el documento completo con renglones, valores y saldo.
 * @throws {ErrorNegocioDevolucion} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function registrarDevolucion(input: RegistrarDevolucionInput): Promise<RegistrarDevolucionResponse> {
  const { persistido, detalle } = await registrarDevolucionAtomica(input, (lectura) =>
    calcularDevolucion(input, lectura),
  );

  return {
    exito: true,
    mensaje: construirMensajeAlta(persistido.saldoNeto),
    // El reloj se toma despues de confirmar la transaccion: es lo mas cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    devolucion: construirDetalleDevolucion(detalle),
  };
}

/** Mensaje del alta segun lo que paso en la caja: se cobro un saldo, se devolvio dinero o no hubo movimiento. */
function construirMensajeAlta(saldoNeto: Decimal): string {
  if (saldoNeto.gt(0)) {
    return "Devolución registrada, stock actualizado y saldo asentado en caja";
  }
  if (saldoNeto.isNegative()) {
    return "Devolución registrada, stock actualizado y reembolso asentado en caja";
  }
  return "Devolución registrada y stock actualizado";
}

// --- RESPUESTA ---

/**
 * Arma el documento de la respuesta a partir de lo releido. Todo el calculo es con Decimal exacto: los totales salen
 * de sumar los renglones guardados, no de recalcular con precios que pueden cambiar despues.
 * @param documento Documento tal como lo entrega el repositorio.
 * @returns El documento de la respuesta del alta, con `numeroDevolucion` armado desde `idCambio`.
 * @example construirDetalleDevolucion(documento).numeroDevolucion // "DEVOLUCION-90" si `documento.idCambio` es 90
 */
export function construirDetalleDevolucion(documento: DevolucionDetalleLeida): DevolucionDetalle {
  const valorDevuelto = documento.renglonesDevueltos.reduce(
    (suma, renglon) => suma.plus(renglon.valorProrrateado),
    new Decimal(0),
  );
  const valorCambios = documento.renglonesDevueltos
    .filter((renglon) => renglon.resolucion === "CAMBIO")
    .reduce((suma, renglon) => suma.plus(renglon.valorProrrateado), new Decimal(0));
  const valorEntregado = documento.renglonesEntregados.reduce(
    (suma, renglon) => suma.plus(renglon.subtotal),
    new Decimal(0),
  );

  return {
    idCambio: documento.idCambio,
    // No hay columna: se arma al responder porque sale entero de `idCambio`
    numeroDevolucion: formatearNumeroDevolucion(documento.idCambio),
    fechaHora: documento.fechaHora.toISOString(),
    estado: documento.estado,
    tipo: determinarTipoDevolucion(documento.renglonesDevueltos.map((renglon) => renglon.resolucion)),
    ventaVinculada: documento.ventaOriginal,
    renglonesDevueltos: documento.renglonesDevueltos.map((renglon) => ({
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      nombreProducto: renglon.nombreProducto,
      formatoVenta: renglon.formatoVenta,
      cantidadDevuelta: formatearCantidad(renglon.cantidad),
      esBolsaAbierta: renglon.esBolsaAbierta,
      pesoDevuelto: renglon.pesoDevuelto === null ? null : formatearCantidad(renglon.pesoDevuelto),
      resolucion: renglon.resolucion,
      motivoCambio: renglon.motivo,
      precioUnitario: formatearImporte(renglon.precioUnitario),
      valorProrrateado: formatearImporte(renglon.valorProrrateado),
      productoStockIngresado: {
        idProducto: renglon.idProductoStockIngresado,
        nombreProducto: renglon.nombreProductoStockIngresado,
        // Sin bolsa abierta la columna guarda las unidades devueltas, que ya figuran en `cantidadDevuelta`: no se repiten
        cantidadStockIngresado: renglon.esBolsaAbierta ? formatearCantidad(renglon.cantidadStockIngresado) : null,
      },
    })),
    renglonesEntregados: documento.renglonesEntregados.map((renglon) => ({
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      nombreProducto: renglon.nombreProducto,
      formatoVenta: renglon.formatoVenta,
      cantidadEntregada: formatearCantidad(renglon.cantidad),
      precioUnitario: formatearImporte(renglon.precioUnitario),
      subtotal: formatearImporte(renglon.subtotal),
    })),
    valorDevuelto: formatearImporte(valorDevuelto),
    valorCambios: formatearImporte(valorCambios),
    valorReembolsos: formatearImporte(valorDevuelto.minus(valorCambios)),
    valorEntregado: formatearImporte(valorEntregado),
    saldoNeto: formatearImporte(documento.saldoNeto),
    movimientoCaja: {
      sentido: determinarSentidoMovimiento(documento.saldoNeto),
      monto: formatearImporte(documento.saldoNeto.abs()),
      idCaja: documento.idCaja,
    },
    pago:
      documento.medioPago === null
        ? null
        : {
            idMedioPago: documento.medioPago.idMedioPago,
            nombreMedioPago: documento.medioPago.nombre,
            montoRecibido: documento.montoRecibido === null ? null : formatearImporte(documento.montoRecibido),
            vuelto: documento.vuelto === null ? null : formatearImporte(documento.vuelto),
          },
    vendedor: documento.vendedor,
  };
}

/**
 * Indica hacia donde va el dinero del saldo neto en la caja: positivo es ingreso, negativo es salida y cero no
 * genera movimiento.
 * @param saldoNeto Entregado - devuelto, con signo.
 */
export function determinarSentidoMovimiento(saldoNeto: Decimal): SentidoMovimientoCaja {
  if (saldoNeto.gt(0)) {
    return "INGRESO";
  }
  return saldoNeto.isNegative() ? "SALIDA" : "SIN_MOVIMIENTO";
}

// --- CONSULTA DE HISTORIAL ---

/**
 * Consulta una pagina del historial de devoluciones con sus filtros. Es solo lectura y no exige caja abierta.
 * @param consulta Query ya validada por Zod (con los valores por defecto aplicados).
 * @returns Los documentos de la pagina, la paginacion y la hora del servidor. Una pagina fuera de rango devuelve lista vacia.
 */
export async function consultarHistorialDevoluciones(
  consulta: ConsultarHistorialDevolucionesInput,
): Promise<ConsultarHistorialDevolucionesResponse> {
  const filtro = calcularFiltroHistorialDevoluciones(consulta);
  const desplazamiento = calcularDesplazamiento(consulta.pagina, consulta.cantidadPorPagina);

  const paginaEncontrada = await buscarHistorialDevoluciones(filtro, desplazamiento, consulta.cantidadPorPagina);

  return {
    exito: true,
    // El reloj se toma despues de leer: es lo mas cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    devoluciones: paginaEncontrada.filas.map(convertirFilaHistorial),
    paginacion: {
      pagina: consulta.pagina,
      cantidadPorPagina: consulta.cantidadPorPagina,
      totalRegistros: paginaEncontrada.totalRegistros,
      totalPaginas: calcularTotalPaginas(paginaEncontrada.totalRegistros, consulta.cantidadPorPagina),
    },
  };
}

/**
 * Traduce los filtros de la query a los valores que consulta el repositorio. Solo se incluyen los filtros presentes.
 * @param consulta Query ya validada por Zod.
 * @throws {ErrorNegocio} Si una fecha no existe en el calendario (el esquema Zod ya lo impide; es una defensa).
 */
export function calcularFiltroHistorialDevoluciones(
  consulta: ConsultarHistorialDevolucionesInput,
): FiltroHistorialDevoluciones {
  return {
    // Desde: 00:00 (hora argentina) del dia indicado, inclusivo
    ...(consulta.fechaDesde !== undefined
      ? { fechaDesdeInclusiva: calcularInicioDiaArgentina(consulta.fechaDesde, 0) }
      : {}),
    // Hasta: el dia indicado debe quedar incluido completo, asi que el limite es 00:00 del dia siguiente, exclusivo
    ...(consulta.fechaHasta !== undefined
      ? { fechaHastaExclusiva: calcularInicioDiaArgentina(consulta.fechaHasta, 1) }
      : {}),
    ...(consulta.idVenta !== undefined ? { idVenta: consulta.idVenta } : {}),
    ...(consulta.estado !== undefined ? { estado: consulta.estado } : {}),
    ...(consulta.tipo !== undefined ? { tipo: consulta.tipo } : {}),
  };
}

/**
 * Convierte una fila del repositorio al formato de la respuesta: importes con 2 decimales y el tipo y el sentido derivados.
 * @param fila Fila del historial tal como la entrega el repositorio.
 * @returns La fila de la respuesta, con `numeroDevolucion` armado desde `idCambio`.
 * @example convertirFilaHistorial(fila).numeroDevolucion // "DEVOLUCION-90" si `fila.idCambio` es 90
 */
function convertirFilaHistorial(fila: FilaHistorialDevolucion): DevolucionHistorial {
  return {
    idCambio: fila.idCambio,
    // No hay columna: se arma al responder porque sale entero de `idCambio`
    numeroDevolucion: formatearNumeroDevolucion(fila.idCambio),
    fechaHora: fila.fechaHora.toISOString(),
    estado: fila.estado,
    fechaHoraLimiteModificacion: construirLimiteModificacion(fila.fechaHora, fila.estado),
    idVentaOriginal: fila.idVentaOriginal,
    numeroComprobanteVentaOriginal: fila.numeroComprobanteVentaOriginal,
    tipo: derivarTipoDevolucion(fila.hayRenglonCambio, fila.hayRenglonReembolso),
    cantidadRenglonesDevueltos: fila.cantidadRenglonesDevueltos,
    cantidadRenglonesEntregados: fila.cantidadRenglonesEntregados,
    valorDevueltoTotal: formatearImporte(fila.valorDevueltoTotal),
    valorEntregadoTotal: formatearImporte(fila.valorEntregadoTotal),
    saldoNeto: formatearImporte(fila.saldoNeto),
    sentidoSaldoNeto: derivarSentidoSaldoNeto(fila.saldoNeto),
    medioPago: fila.medioPago,
    vendedor: fila.vendedor,
  };
}

/**
 * Calcula el `fechaHoraLimiteModificacion` de un documento para los lectores: hasta cuando se puede anular, en ISO 8601.
 * Delega en `calcularLimiteModificacionCambio` (cambios-mercaderia), la unica definicion de la regla (`fechaHora` mas
 * `LIMITE_MINUTOS_ANULACION`; el limite exacto todavia permite anular). Se calcula en memoria con lo que el lector ya trae:
 * no suma ninguna consulta.
 * @param fechaHora Fecha y hora del documento.
 * @param estado Estado del documento.
 * @returns El instante limite en ISO 8601, o `null` si el documento esta ANULADO (ya no tiene plazo).
 */
function construirLimiteModificacion(fechaHora: Date, estado: EstadoDevolucion): string | null {
  const limite = calcularLimiteModificacionCambio(fechaHora, estado);
  return limite === null ? null : limite.toISOString();
}

/**
 * Deriva el tipo del documento de las resoluciones que aparecen entre sus renglones devueltos. Es pura y NUNCA mira las
 * columnas heredadas del encabezado (`monto_reembolsado`, `saldo_resultante`): en un documento nuevo son solo un espejo.
 * Reutiliza `determinarTipoDevolucion`, la regla del alta, para que haya una sola.
 * @param hayCambio Hay al menos un renglon devuelto con resolucion CAMBIO.
 * @param hayReembolso Hay al menos un renglon devuelto con resolucion REEMBOLSO.
 * @returns CAMBIO, REEMBOLSO o MIXTO; `null` si no hay ningun renglon (documento sin relleno).
 */
export function derivarTipoDevolucion(hayCambio: boolean, hayReembolso: boolean): TipoDevolucion | null {
  if (!hayCambio && !hayReembolso) {
    return null;
  }
  const resoluciones: ResolucionDevolucion[] = [];
  if (hayCambio) {
    resoluciones.push("CAMBIO");
  }
  if (hayReembolso) {
    resoluciones.push("REEMBOLSO");
  }
  return determinarTipoDevolucion(resoluciones);
}

/**
 * Deriva hacia donde va el dinero de un documento a partir de su saldo neto: positivo es INGRESO, negativo es SALIDA y
 * cero es SIN_MOVIMIENTO. Es pura y usa el mismo vocabulario que el alta (`movimientoCaja.sentido`).
 * La direccion sale SIEMPRE del saldo neto y nunca de `monto_reembolsado` ni de `saldo_resultante`: un reembolso con neto
 * cero conserva `monto_reembolsado` en el encabezado pero no tiene medio de pago ni movimiento de caja, asi que debe leerse
 * como SIN_MOVIMIENTO. El cero se mira primero (`isZero` tambien cubre el -0, que `isNegative` contaria como negativo).
 * @param saldoNeto Entregado - devuelto, con signo.
 */
export function derivarSentidoSaldoNeto(saldoNeto: Decimal): SentidoMovimientoCaja {
  if (saldoNeto.isZero()) {
    return "SIN_MOVIMIENTO";
  }
  return saldoNeto.isPositive() ? "INGRESO" : "SALIDA";
}

// --- CONSULTA DE DETALLE ---

/**
 * Consulta una devolucion completa por su id (el `idCambio` de siempre). Es solo lectura y no exige caja abierta.
 * El costo congelado nunca llega hasta aca: el repositorio no lo lee.
 * @param consulta Parametro de ruta ya validado por Zod.
 * @returns El documento con sus renglones y la hora del servidor.
 * @throws {ErrorNegocioCambio} 404 `CAMBIO_NO_ENCONTRADO` si el documento no existe. Se lanza como objeto puro, no como Error.
 */
export async function consultarDevolucion(consulta: ConsultarDevolucionInput): Promise<ConsultarDevolucionResponse> {
  const documento = await buscarDetalleDevolucion(consulta.idCambio);
  if (documento === null) {
    throw crearErrorCambioNoEncontrado(consulta.idCambio);
  }

  return {
    exito: true,
    fechaHoraServidor: new Date().toISOString(),
    devolucion: construirRespuestaDetalleDevolucion(documento),
  };
}

/**
 * Arma el documento de la respuesta del detalle a partir de lo leido. Es el unico ensamblado de esta forma: lo usan el
 * detalle (`GET /api/devoluciones/:idCambio`) y la anulacion, que responde con el mismo documento ya ANULADO.
 * Los totales salen de sumar los renglones guardados, con Decimal exacto.
 * @param documento Documento tal como lo entrega la lectura del detalle.
 * @returns El documento de la respuesta, con `numeroDevolucion` armado desde `idCambio`.
 * @example construirRespuestaDetalleDevolucion(documento).numeroDevolucion // "DEVOLUCION-90" si `documento.idCambio` es 90
 */
export function construirRespuestaDetalleDevolucion(documento: DevolucionConsultadaLeida): DevolucionConsultada {
  const valorDevueltoTotal = documento.renglonesDevueltos.reduce(
    (suma, renglon) => suma.plus(renglon.valorProrrateado),
    new Decimal(0),
  );
  const valorEntregadoTotal = documento.renglonesEntregados.reduce(
    (suma, renglon) => suma.plus(renglon.subtotal),
    new Decimal(0),
  );

  return {
    idCambio: documento.idCambio,
    // No hay columna: se arma al responder porque sale entero de `idCambio`
    numeroDevolucion: formatearNumeroDevolucion(documento.idCambio),
    fechaHora: documento.fechaHora.toISOString(),
    estado: documento.estado,
    fechaHoraLimiteModificacion: construirLimiteModificacion(documento.fechaHora, documento.estado),
    tipo: derivarTipoDevolucion(
      documento.renglonesDevueltos.some((renglon) => renglon.resolucion === "CAMBIO"),
      documento.renglonesDevueltos.some((renglon) => renglon.resolucion === "REEMBOLSO"),
    ),
    ventaOriginal: documento.ventaOriginal,
    valorDevueltoTotal: formatearImporte(valorDevueltoTotal),
    valorEntregadoTotal: formatearImporte(valorEntregadoTotal),
    saldoNeto: formatearImporte(documento.saldoNeto),
    sentidoSaldoNeto: derivarSentidoSaldoNeto(documento.saldoNeto),
    medioPago: documento.medioPago,
    montoRecibido: documento.montoRecibido === null ? null : formatearImporte(documento.montoRecibido),
    vuelto: documento.vuelto === null ? null : formatearImporte(documento.vuelto),
    idCaja: documento.idCaja,
    vendedor: documento.vendedor,
    anulacion:
      documento.anulacion === null
        ? null
        : {
            fechaHora: documento.anulacion.fechaHora.toISOString(),
            usuario: documento.anulacion.usuario,
            motivo: documento.anulacion.motivo,
          },
    renglonesDevueltos: documento.renglonesDevueltos.map(convertirRenglonDevuelto),
    renglonesEntregados: documento.renglonesEntregados.map(convertirRenglonEntregado),
  };
}

/** Convierte un renglon devuelto al formato de la respuesta (el mismo que devuelve el alta): cantidades con 3 decimales e importes con 2. */
function convertirRenglonDevuelto(renglon: DevolucionDetalleLeida["renglonesDevueltos"][number]): RenglonDevueltoRespuesta {
  return {
    orden: renglon.orden,
    idProducto: renglon.idProducto,
    nombreProducto: renglon.nombreProducto,
    formatoVenta: renglon.formatoVenta,
    cantidadDevuelta: formatearCantidad(renglon.cantidad),
    esBolsaAbierta: renglon.esBolsaAbierta,
    pesoDevuelto: renglon.pesoDevuelto === null ? null : formatearCantidad(renglon.pesoDevuelto),
    resolucion: renglon.resolucion,
    motivoCambio: renglon.motivo,
    precioUnitario: formatearImporte(renglon.precioUnitario),
    valorProrrateado: formatearImporte(renglon.valorProrrateado),
    productoStockIngresado: {
      idProducto: renglon.idProductoStockIngresado,
      nombreProducto: renglon.nombreProductoStockIngresado,
      // Sin bolsa abierta la columna guarda las unidades devueltas, que ya figuran en `cantidadDevuelta`: no se repiten
      cantidadStockIngresado: renglon.esBolsaAbierta ? formatearCantidad(renglon.cantidadStockIngresado) : null,
    },
  };
}

/** Convierte un renglon entregado al formato de la respuesta (el mismo que devuelve el alta). */
function convertirRenglonEntregado(renglon: DevolucionDetalleLeida["renglonesEntregados"][number]): RenglonEntregadoRespuesta {
  return {
    orden: renglon.orden,
    idProducto: renglon.idProducto,
    nombreProducto: renglon.nombreProducto,
    formatoVenta: renglon.formatoVenta,
    cantidadEntregada: formatearCantidad(renglon.cantidad),
    precioUnitario: formatearImporte(renglon.precioUnitario),
    subtotal: formatearImporte(renglon.subtotal),
  };
}

// --- UTILIDADES DE MONEDA Y CANTIDAD ---

/**
 * Convierte un importe a texto con 2 decimales.
 * @example formatearImporte(new Decimal("1500")) // "1500.00"
 */
function formatearImporte(importe: Decimal): string {
  return importe.toFixed(2);
}

/**
 * Convierte una cantidad o un peso a texto con 3 decimales.
 * @example formatearCantidad(new Decimal("1.875")) // "1.875"
 */
function formatearCantidad(cantidad: Decimal): string {
  return cantidad.toFixed(3);
}

// --- ANULACION: ORQUESTACION ---

/**
 * Anula una devolucion con renglones: evalua las reglas puras y persiste el cambio de estado y la reversion del stock en una
 * unica transaccion. Anular una devolucion es una baja logica: no se escribe ningun contramovimiento de caja ni de stock
 * (el saldo deja de contar por el estado y no hay movimientos de stock, igual que en el alta).
 * La evaluacion se inyecta al repositorio como funcion para que corra dentro de la transaccion, con el documento y la caja
 * leidos en ese mismo momento y con el reloj tomado en ese instante. El repositorio relee el documento ya anulado dentro de
 * la misma transaccion, asi que lo que se devuelve es lo que quedo guardado.
 * @param input Parametro de ruta y motivo ya validados por Zod, mas el usuario del token.
 * @returns El documento anulado, con la misma forma que el detalle, y la hora del servidor.
 * @throws {ErrorNegocioDevolucion} Si alguna regla de negocio no se cumple (nada queda escrito). Se lanza como objeto puro, no como Error.
 * @throws {ErrorNegocio} Usuario inexistente (404) o inactivo (400), como en el alta.
 */
export async function anularDevolucion(input: AnularDevolucionInput): Promise<AnularDevolucionResponse> {
  const documento = await anularDevolucionAtomica(
    input,
    // El reloj se toma aqui, dentro de la transaccion: asi la espera de conexion o de bloqueos no le regala tiempo al plazo
    (documentoLeido, hayCajaAbierta) => evaluarAnulacionDevolucion(input, documentoLeido, new Date(), hayCajaAbierta),
    verificarStockParaRevertir,
  );

  return {
    exito: true,
    mensaje: construirMensajeAnulacion(documento.saldoNeto),
    // El reloj se toma despues de confirmar la transaccion: es lo mas cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    devolucion: construirRespuestaDetalleDevolucion(documento),
  };
}

/** Mensaje de la anulacion segun lo que se revirtio en la caja: un saldo cobrado, un reembolso o solo el stock. */
function construirMensajeAnulacion(saldoNeto: Decimal): string {
  if (saldoNeto.gt(0)) {
    return "Devolución anulada, stock revertido y saldo cobrado revertido";
  }
  if (saldoNeto.isNegative()) {
    return "Devolución anulada, stock revertido y reembolso revertido";
  }
  return "Devolución anulada y stock revertido";
}

// --- ANULACION: REGLAS PURAS ---

/**
 * Aplica las reglas de negocio de la anulacion de una devolucion sin acceder a la base de datos ni al reloj.
 * Es pura a proposito: asi se prueba con datos de ejemplo sin conectarse a Supabase.
 * El orden de las comprobaciones es parte del contrato: 404, 409 (documento anterior a los renglones), 409 (ya anulado),
 * 403 (plazo), 409 (sin caja). El stock insuficiente para revertir se verifica despues, con el stock ya bloqueado
 * (`verificarStockParaRevertir`).
 * @param input Entrada validada de la anulacion (solo se usa el id; el motivo y el usuario los persiste el repositorio).
 * @param documento Documento leido de la BD con su fila bloqueada, o `null` si no existe.
 * @param ahora Instante actual del servidor.
 * @param hayCajaAbierta Si existe al menos una sesion de caja abierta (cualquiera, no hace falta la del documento).
 * @returns El limite del plazo, el instante de la anulacion y los movimientos de stock a aplicar, para que el repositorio
 * condicione la transicion y registre la auditoria con ese mismo instante.
 * @throws {ErrorNegocioCambio} Documento inexistente (404 `CAMBIO_NO_ENCONTRADO`).
 * @throws {ErrorNegocioDevolucion} Documento anterior a los renglones (409 `DEVOLUCION_SIN_RENGLONES`), ya anulado (409
 * `CAMBIO_YA_ANULADO`), plazo vencido (403 `PLAZO_VENCIDO`) o saldo neto distinto de cero sin caja abierta (409
 * `SIN_CAJA_ABIERTA`). Se lanza como objeto puro, no como Error.
 */
export function evaluarAnulacionDevolucion(
  input: AnularDevolucionInput,
  documento: DevolucionAnulable | null,
  ahora: Date,
  hayCajaAbierta: boolean,
): DecisionAnulacionDevolucion {
  if (documento === null) {
    throw crearErrorCambioNoEncontrado(input.idCambio);
  }
  // Un documento anterior a los renglones se revierte con las columnas del modelo viejo: eso lo hace la ruta de cambios
  if (!documento.conRenglones) {
    throw crearErrorDevolucionSinRenglones(documento.idCambio);
  }
  if (documento.estado === "ANULADO") {
    throw crearErrorDevolucionYaAnulada(documento.idCambio);
  }

  // El plazo corre desde la fecha y hora del documento; el limite exacto todavia permite anular.
  // ATENCION: es la misma regla que aplica `evaluarAnulacionCambio` (cambios-mercaderia) y la que expone
  // `calcularLimiteModificacionCambio` (`fechaHoraLimiteModificacion`). Si cambia una, hay que cambiar las otras.
  const limiteVentana = calcularLimiteVentana(ahora);
  if (documento.fechaHora < limiteVentana) {
    throw crearErrorPlazoVencidoDevolucion(LIMITE_MINUTOS_ANULACION);
  }

  // Con saldo neto 0 no hay dinero que revertir y no se exige caja; con cualquier otro (cobro o reembolso) se exige alguna abierta
  if (!documento.saldoNeto.isZero() && !hayCajaAbierta) {
    throw crearErrorSinCajaParaAnularDevolucion();
  }

  // El mismo `ahora` fija el limite del plazo y el instante de la anulacion: un unico reloj por operacion
  return {
    limiteVentana,
    fechaHoraAnulacion: ahora,
    movimientosStock: calcularReversionDeStock(documento.renglonesDevueltos, documento.renglonesEntregados),
  };
}
