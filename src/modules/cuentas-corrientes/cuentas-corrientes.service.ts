import { Decimal, redondearAMoneda } from "../../shared/decimal.js";
import { repartirReversionCobro } from "../../shared/reparto-reversion-cobro.js";
import { calcularDomingoDeLaSemana, calcularHoyArgentina } from "../../shared/fecha-argentina.js";
import { calcularImporteAdeudado } from "../../shared/importe-adeudado.js";
import { armarPagosFiado, calcularLimiteAnulacionCobro, construirPagoFiado } from "../../shared/pagos-fiado.js";
import { crearErrorDeudorNoEncontrado } from "../deudores/deudores.errors.js";
import { crearErrorNegocio, crearErrorVentaConCambios } from "../ventas/ventas.errors.js";
import {
  adjuntarMontoRecibidoYVuelto,
  calcularDesplazamiento,
  calcularPagosVenta,
  calcularTotalPaginas,
  formatearBasisPoints,
  formatearCentavos,
  LIMITE_MINUTOS_ANULACION,
} from "../ventas/ventas.service.js";
import {
  crearErrorCajaDelCobroCerrada,
  crearErrorCobroNoEncontrado,
  crearErrorCobroYaAnulado,
  crearErrorFiadoNoEncontrado,
  crearErrorFiadoNoPendiente,
  crearErrorMontoExcedeFalta,
  crearErrorPlazoAnulacionCobroVencido,
} from "./cuentas-corrientes.errors.js";
import {
  anularCobroAtomico,
  buscarCobroPorId,
  buscarCobrosDeudor,
  buscarEstadoCuentaDeudor,
  buscarFiadosSaldadosDeudor,
  buscarPaginaCuentasCorrientes,
  registrarCobroAtomico,
} from "./cuentas-corrientes.repository.js";
import { SENTIDO_ORDEN_PREDETERMINADO } from "./cuentas-corrientes.schemas.js";
import type {
  AnularCobroInput,
  AnularCobroResponse,
  CobroAnuladoPersistido,
  CobroCalculado,
  CobroLeido,
  CobroRegistrado,
  CobroDeDeudor,
  ConsultarCobroInput,
  ConsultarCobrosDeudorInput,
  ConsultarCobrosDeudorResponse,
  ConsultarCobroResponse,
  ConsultarCuentasCorrientesInput,
  ConsultarCuentasCorrientesResponse,
  ConsultarEstadoCuentaInput,
  ConsultarFiadosSaldadosInput,
  ConsultarFiadosSaldadosResponse,
  CuentaCorrienteListada,
  DecisionAnulacionCobro,
  EstadoCuentaLeido,
  EstadoCuentaResponse,
  FilaCuentaCorriente,
  FiadoCobrado,
  FiadoCobradoCalculado,
  FiadoDeEstadoCuenta,
  FiadoDeRecibo,
  FiadoLeido,
  FiadoRevertido,
  FiadoSaldado,
  FiltroCuentasCorrientes,
  FiltroProximoPago,
  LecturaAnulacionCobro,
  LecturaCobro,
  OrdenCuentasCorrientes,
  PaginaCobrosDeudorLeida,
  PaginaFiadosSaldadosLeida,
  PagoDeCobro,
  PagoDeRecibo,
  RegistrarCobroInput,
  ValorProximoPago,
  RegistrarCobroResponse,
} from "./cuentas-corrientes.types.js";

// --- UTILIDADES ---

/** Convierte un importe exacto a texto con 2 decimales (la mitad hacia arriba). */
function formatearImporte(importe: Decimal): string {
  return redondearAMoneda(importe).toFixed(2);
}

/**
 * Suma exacta, con `Decimal` y sin pasar por `number`, de los montos finales de los pagos de un cobro (o de sus
 * reversiones). Es la unica definicion de ese total: asi no puede diferir entre las lecturas que lo muestran.
 * @param movimientos Pagos o reversiones de un cobro.
 * @returns La suma sin redondear; 0 si no hay movimientos.
 */
export function sumarMontosFinales(movimientos: ReadonlyArray<{ montoFinal: Decimal }>): Decimal {
  return movimientos.reduce((suma, movimiento) => suma.plus(movimiento.montoFinal), new Decimal(0));
}

// --- LISTADO DE DEUDORES CON SALDO ---

/**
 * Resuelve el orden pedido en la query. Sin `ordenarPor` no hay orden pedido (`undefined`): el repository aplica el de siempre.
 * Con `ordenarPor` y sin `sentido` se usa `SENTIDO_ORDEN_PREDETERMINADO`. Que `sentido` no llegue solo ya lo rechazó el esquema.
 * @param consulta Query ya validada por Zod.
 */
export function calcularOrdenCuentasCorrientes(consulta: ConsultarCuentasCorrientesInput): OrdenCuentasCorrientes | undefined {
  if (consulta.ordenarPor === undefined) {
    return undefined;
  }
  return { campo: consulta.ordenarPor, sentido: consulta.sentido ?? SENTIDO_ORDEN_PREDETERMINADO };
}

/**
 * Resuelve el filtro `proximoPago` a fechas de calendario concretas, para que el repository no tenga lógica de calendario.
 * "Hoy" sale de `calcularHoyArgentina`, el mismo helper con el que se marca un fiado como `vencido` en la ficha:
 * así "vencidos" del listado y `vencido` de la ficha coinciden siempre (y a medianoche argentina cambian a la vez).
 * - `hoy`: desde hoy hasta hoy.
 * - `estaSemana`: desde hoy hasta el domingo de esta semana (lunes a domingo), ambos inclusive. No incluye vencidas;
 *   si hoy es domingo, es solo hoy.
 * - `vencidos`: anteriores a hoy (hoy no cuenta).
 * - `sinFecha`: no necesita fechas.
 * @param proximoPago Valor ya validado por Zod.
 * @param ahora Instante actual del servidor (se inyecta para poder probar la función con fechas fijas).
 */
export function calcularFiltroProximoPago(proximoPago: ValorProximoPago, ahora: Date): FiltroProximoPago {
  const hoy = calcularHoyArgentina(ahora);
  switch (proximoPago) {
    case "hoy":
      return { tipo: "hoy", fechaDesde: hoy, fechaHasta: hoy };
    case "estaSemana":
      return { tipo: "estaSemana", fechaDesde: hoy, fechaHasta: calcularDomingoDeLaSemana(hoy) };
    case "vencidos":
      return { tipo: "vencidos", fechaAntesDe: hoy };
    case "sinFecha":
      return { tipo: "sinFecha" };
  }
}

/**
 * Traduce la query al filtro del repository. Un texto vacío tras el recorte equivale a no filtrar
 * (el front lo manda así cuando el campo está limpio), igual que `textoCliente` en el historial de ventas.
 * @param consulta Query ya validada por Zod.
 * @param ahora Instante actual del servidor: define "hoy" en Argentina para el filtro `proximoPago`.
 */
export function calcularFiltroCuentasCorrientes(consulta: ConsultarCuentasCorrientesInput, ahora: Date): FiltroCuentasCorrientes {
  const orden = calcularOrdenCuentasCorrientes(consulta);
  return {
    incluirSinDeuda: consulta.incluirSinDeuda,
    ...(consulta.texto !== undefined && consulta.texto !== "" ? { texto: consulta.texto } : {}),
    ...(consulta.proximoPago !== undefined ? { proximoPago: calcularFiltroProximoPago(consulta.proximoPago, ahora) } : {}),
    ...(orden !== undefined ? { orden } : {}),
  };
}

/**
 * Convierte un deudor con saldo al formato de la respuesta: el saldo como texto con 2 decimales,
 * `fiadoDesde` en ISO 8601 y la próxima fecha estimada tal como la entrega el repository (`AAAA-MM-DD`).
 */
function convertirFilaCuentaCorriente(fila: FilaCuentaCorriente): CuentaCorrienteListada {
  return {
    idDeudor: fila.idDeudor,
    nombreCompleto: fila.nombreCompleto,
    dni: fila.dni,
    saldo: formatearImporte(fila.saldo),
    cantidadFiadosPendientes: fila.cantidadFiadosPendientes,
    fiadoDesde: fila.fiadoDesde === null ? null : fila.fiadoDesde.toISOString(),
    proximaFechaEstimadaPago: fila.proximaFechaEstimadaPago,
  };
}

/**
 * Consulta una página del listado de deudores con su saldo.
 * El saldo, el filtro de saldo, el orden y la paginación los resuelve el repository en la base; acá solo se arma la respuesta.
 * @param consulta Query ya validada por Zod (con los valores por defecto aplicados).
 * @param ahora Instante actual (por defecto el reloj del servidor): define "hoy" en Argentina para el filtro `proximoPago`.
 * @returns Los deudores de la página y los metadatos de paginación. Una página fuera de rango devuelve lista vacía.
 */
export async function consultarCuentasCorrientes(
  consulta: ConsultarCuentasCorrientesInput,
  ahora: Date = new Date(),
): Promise<ConsultarCuentasCorrientesResponse> {
  const filtro = calcularFiltroCuentasCorrientes(consulta, ahora);
  const desplazamiento = calcularDesplazamiento(consulta.pagina, consulta.cantidadPorPagina);

  const paginaEncontrada = await buscarPaginaCuentasCorrientes(filtro, desplazamiento, consulta.cantidadPorPagina);

  return {
    exito: true,
    cuentasCorrientes: paginaEncontrada.filas.map(convertirFilaCuentaCorriente),
    paginacion: {
      pagina: consulta.pagina,
      cantidadPorPagina: consulta.cantidadPorPagina,
      totalRegistros: paginaEncontrada.totalRegistros,
      totalPaginas: calcularTotalPaginas(paginaEncontrada.totalRegistros, consulta.cantidadPorPagina),
    },
  };
}

// --- ESTADO DE CUENTA: CÁLCULO PURO ---

/**
 * Calcula lo que debe un fiado: importe adeudado, ya pagado y lo que falta, con decimal exacto.
 * @param fiado Lo que hace falta de un fiado leído de la base: subtotal bruto, descuento manual y lo cobrado.
 * @returns Los tres importes como `Decimal` (sin formatear); el llamador suma los `falta` para el saldo.
 */
export function calcularImportesFiado(
  fiado: Pick<FiadoLeido, "subtotalBruto" | "descuentoManual" | "montosCobrados">,
): { importeAdeudado: Decimal; yaPagado: Decimal; falta: Decimal } {
  // Misma regla que usa el cobro de un fiado (función compartida): subtotal bruto menos descuento manual
  const importeAdeudado = calcularImporteAdeudado(fiado.subtotalBruto, fiado.descuentoManual);
  // Sin cobros la suma es 0 (todavía no hay pagos parciales registrados)
  const yaPagado = fiado.montosCobrados.reduce((suma, monto) => suma.plus(monto), new Decimal(0));
  return { importeAdeudado, yaPagado, falta: importeAdeudado.minus(yaPagado) };
}

/**
 * Indica si un fiado está vencido: tiene fecha estimada de pago, esa fecha es anterior a hoy y todavía falta pagar algo.
 * Hoy no cuenta como vencido. La comparación de texto equivale a la cronológica porque el formato es `AAAA-MM-DD`.
 * Es solo informativo: no cambia cobros, saldo ni estados.
 * @param fechaEstimadaPago Fecha estimada (`AAAA-MM-DD`) o `null` si el fiado no la tiene.
 * @param hoy Fecha de hoy en Argentina (`AAAA-MM-DD`).
 * @param falta Lo que falta pagar del fiado.
 */
export function calcularVencido(fechaEstimadaPago: string | null, hoy: string, falta: Decimal): boolean {
  return fechaEstimadaPago !== null && fechaEstimadaPago < hoy && falta.gt(0);
}

/**
 * Arma el estado de cuenta de un deudor a partir de lo leído, sin acceder a la base ni al reloj (es pura a propósito).
 * El saldo es la suma de los `falta` de las mismas filas que se devuelven: coincide por construcción, sin segunda consulta.
 * Orden de reglas: primero que el deudor exista (404) y después el cálculo. Los fiados mantienen el orden del repository
 * (del más viejo al más nuevo).
 * @param idDeudor Id pedido (para el mensaje del 404).
 * @param leido Deudor (o `null` si no existe) y sus fiados pendientes.
 * @param ahora Instante actual del servidor: define qué día es "hoy" en Argentina para marcar los fiados vencidos.
 * @throws {ErrorNegocioDeudor} 404 `DEUDOR_NO_ENCONTRADO` si el deudor no existe. Se lanza como objeto puro, no como Error.
 */
export function calcularEstadoCuenta(idDeudor: number, leido: EstadoCuentaLeido, ahora: Date): EstadoCuentaResponse {
  if (leido.deudor === null) {
    throw crearErrorDeudorNoEncontrado(idDeudor);
  }

  const hoy = calcularHoyArgentina(ahora);
  let saldo = new Decimal(0);

  const fiados = leido.fiados.map((fiado): FiadoDeEstadoCuenta => {
    const { importeAdeudado, yaPagado, falta } = calcularImportesFiado(fiado);
    saldo = saldo.plus(falta);
    return {
      idVenta: fiado.idVenta,
      numeroComprobante: fiado.numeroComprobante,
      fechaHora: fiado.fechaHora.toISOString(),
      fechaEstimadaPago: fiado.fechaEstimadaPago,
      vencido: calcularVencido(fiado.fechaEstimadaPago, hoy, falta),
      importeAdeudado: formatearImporte(importeAdeudado),
      yaPagado: formatearImporte(yaPagado),
      falta: formatearImporte(falta),
      // Mantienen el orden del repository (fecha del cobro ascendente) e incluyen los anulados; el monto es lo aplicado a
      // ESTE fiado. `yaPagado` y `falta` ya cuentan solo los ACTIVOS (lo decide el repository), asi que no salen de sumar esta lista.
      // No hay linea sintetica: un fiado pendiente nunca se liquido con Liquidar Fiado
      pagos: fiado.pagos.map((pago) => construirPagoFiado(pago, LIMITE_MINUTOS_ANULACION)),
      // Al final del objeto para no mover los campos existentes; se copian tal cual (nulos con retiro o sin dato cargado)
      modalidadEntrega: fiado.modalidadEntrega,
      direccionEnvio: fiado.direccionEnvio,
      destinatarioEnvio: fiado.destinatarioEnvio,
      fechaEntrega: fiado.fechaEntrega,
      horaEntregaDesde: fiado.horaEntregaDesde,
      horaEntregaHasta: fiado.horaEntregaHasta,
    };
  });

  return {
    exito: true,
    deudor: leido.deudor,
    saldo: formatearImporte(saldo),
    fiados,
    cantidadFiadosSaldados: leido.cantidadFiadosSaldados,
    cantidadCobros: leido.cantidadCobros,
  };
}

// --- ESTADO DE CUENTA: ORQUESTACIÓN ---

/**
 * Consulta el estado de cuenta de un deudor: sus fiados pendientes con lo que falta pagar de cada uno y el saldo.
 * Solo lectura. El reloj se toma después de leer (lo más cercano al momento en que el front recibe la respuesta).
 * @param entrada Parámetro de ruta ya validado por Zod.
 * @throws {ErrorNegocioDeudor} 404 `DEUDOR_NO_ENCONTRADO` si el deudor no existe.
 */
export async function consultarEstadoCuenta(entrada: ConsultarEstadoCuentaInput): Promise<EstadoCuentaResponse> {
  const leido = await buscarEstadoCuentaDeudor(entrada.idDeudor);
  return calcularEstadoCuenta(entrada.idDeudor, leido, new Date());
}

// --- FIADOS SALDADOS DE UN DEUDOR ---

/**
 * Consulta una pagina de los fiados ya saldados de un deudor. Solo lectura.
 * El 404 del deudor se resuelve antes de armar nada: el repository corta apenas ve que no existe y no pagina.
 * @param entrada Parametro de ruta y paginacion ya validados por Zod.
 * @throws {ErrorNegocioDeudor} 404 `DEUDOR_NO_ENCONTRADO` si el deudor no existe.
 */
export async function consultarFiadosSaldados(entrada: ConsultarFiadosSaldadosInput): Promise<ConsultarFiadosSaldadosResponse> {
  const desplazamiento = calcularDesplazamiento(entrada.pagina, entrada.cantidadPorPagina);
  const leida = await buscarFiadosSaldadosDeudor(entrada.idDeudor, desplazamiento, entrada.cantidadPorPagina);
  return armarFiadosSaldados(entrada, leida);
}

/**
 * Arma la respuesta de los fiados saldados a partir de lo leido, sin acceder a la base ni al reloj (es pura a proposito).
 * Un fiado saldado esta pagado por completo, asi que `yaPagado` es el importe adeudado sin importar la via: cobros de deudor
 * (suma de sus renglones activos) o Liquidar Fiado (que no deja renglones y se muestra como una linea sintetica en `pagos`).
 * Los pagos incluyen los renglones anulados con su auditoria.
 * @param entrada Parametro de ruta y paginacion (para el 404 y para los metadatos).
 * @param leida La pagina leida, o `null` si el deudor no existe.
 * @throws {ErrorNegocioDeudor} 404 `DEUDOR_NO_ENCONTRADO` si el deudor no existe.
 */
export function armarFiadosSaldados(
  entrada: ConsultarFiadosSaldadosInput,
  leida: PaginaFiadosSaldadosLeida,
): ConsultarFiadosSaldadosResponse {
  if (leida === null) {
    throw crearErrorDeudorNoEncontrado(entrada.idDeudor);
  }

  return {
    exito: true,
    fiados: leida.fiados.map((fiado): FiadoSaldado => {
      const importeAdeudado = formatearImporte(calcularImporteAdeudado(fiado.subtotalBruto, fiado.descuentoManual));
      return {
        idVenta: fiado.idVenta,
        numeroComprobante: fiado.numeroComprobante,
        fechaHora: fiado.fechaHora.toISOString(),
        fechaHoraPago: fiado.fechaHoraPago === null ? null : fiado.fechaHoraPago.toISOString(),
        importeAdeudado,
        yaPagado: importeAdeudado,
        pagos: armarPagosFiado({
          renglones: fiado.renglones,
          // Una venta COMPLETADA con deudor es siempre un fiado
          esFiado: true,
          fechaHoraPago: fiado.fechaHoraPago,
          pagosVenta: fiado.pagosVenta,
          minutosLimite: LIMITE_MINUTOS_ANULACION,
        }),
      };
    }),
    paginacion: {
      pagina: entrada.pagina,
      cantidadPorPagina: entrada.cantidadPorPagina,
      totalRegistros: leida.totalRegistros,
      totalPaginas: calcularTotalPaginas(leida.totalRegistros, entrada.cantidadPorPagina),
    },
  };
}

// ===== COBRO DE FIADOS: ORQUESTACION =====

/**
 * Registra el cobro de uno o varios fiados de un deudor: calcula con reglas puras y persiste en una unica transaccion.
 * El calculo se inyecta al repository como funcion para que corra dentro de la transaccion, con los fiados ya bloqueados
 * y leidos en ese mismo momento (asi la falta de cada fiado es la vigente, no la de una lectura vieja).
 * @param entrada Parametro de ruta, body validado y usuario del token.
 * @returns Respuesta lista para enviar al frontend (recibo consolidado).
 * @throws {ErrorNegocio} Si alguna regla de negocio no se cumple (nada queda escrito). Se lanza como objeto puro, no como Error.
 */
export async function registrarCobro(entrada: RegistrarCobroInput): Promise<RegistrarCobroResponse> {
  const registrado = await registrarCobroAtomico(entrada, (lectura) => calcularCobro(entrada, lectura));
  return armarRespuestaCobro(registrado);
}

// ===== COBRO DE FIADOS: CALCULO PURO =====

/**
 * Aplica las reglas de negocio del cobro sin acceder a la base ni al reloj (es pura a proposito: se prueba con datos de ejemplo).
 * La falta de cada fiado sale de `calcularImportesFiado`, la misma funcion del estado de cuenta: una sola definicion.
 * Orden de comprobaciones (parte del contrato): deudor 404; todos los fiados existen y son del deudor, 404; luego,
 * fiado por fiado en el orden pedido, no pendiente 409 y monto mayor a la falta 409; por ultimo los pagos
 * (medio inexistente 404, inactivo 400, recibido 400). La caja (409) la comprueba el repository despues.
 * El recargo o descuento de cada medio se aplica sobre la porcion base de cada pago, una sola vez para todo el cobro
 * (no por fiado), con `calcularPagosVenta`, igual que en el alta de venta y en Liquidar Fiado.
 * Dinero: sumas y comparaciones con Decimal exacto. Los centavos enteros solo se usan para llamar a las funciones de pagos
 * de ventas (que trabajan en centavos); un entero es exacto, no hay coma flotante.
 * @param entrada Parametro de ruta y body validados.
 * @param lectura Deudor, fiados bloqueados y medios de pago, leidos dentro de la transaccion.
 * @throws {ErrorNegocio} 404 deudor o fiado, 409 fiado no pendiente o monto mayor a la falta, y los de los pagos (404/400).
 */
export function calcularCobro(entrada: RegistrarCobroInput, lectura: LecturaCobro): CobroCalculado {
  if (lectura.deudor === null) {
    throw crearErrorDeudorNoEncontrado(entrada.idDeudor);
  }

  const fiadosPorId = new Map(lectura.fiados.map((fiado) => [fiado.idVenta, fiado]));

  // Primero que todos existan: un 404 no debe quedar tapado por un 409 de otro fiado del mismo pedido.
  // La lectura solo trae fiados de este deudor, asi que "no esta" cubre "no existe" y "es de otro deudor"
  for (const fiadoPedido of entrada.fiados) {
    if (!fiadosPorId.has(fiadoPedido.idVenta)) {
      throw crearErrorFiadoNoEncontrado(fiadoPedido.idVenta, entrada.idDeudor);
    }
  }

  const fiados = entrada.fiados.map((fiadoPedido): FiadoCobradoCalculado => {
    const fiado = fiadosPorId.get(fiadoPedido.idVenta);
    if (fiado === undefined) {
      // Inalcanzable: el bucle anterior ya lo verifico; es una defensa que ademas estrecha el tipo
      throw crearErrorFiadoNoEncontrado(fiadoPedido.idVenta, entrada.idDeudor);
    }
    if (fiado.estado !== "PENDIENTE_PAGO") {
      throw crearErrorFiadoNoPendiente(fiado.idVenta);
    }

    const { falta } = calcularImportesFiado(fiado);
    // `toString` del numero del body conserva lo que escribio quien llamo (0.1), sin ruido binario
    const montoAbonado = new Decimal(fiadoPedido.monto.toString());
    if (montoAbonado.gt(falta)) {
      throw crearErrorMontoExcedeFalta(fiado.idVenta, formatearImporte(montoAbonado), formatearImporte(falta));
    }

    return {
      idVenta: fiado.idVenta,
      numeroComprobante: fiado.numeroComprobante,
      montoAbonado,
      faltaAntes: falta,
      faltaDespues: falta.minus(montoAbonado),
    };
  });

  const totalAbonado = fiados.reduce((suma, fiado) => suma.plus(fiado.montoAbonado), new Decimal(0));

  // Los pagos deben cubrir exactamente lo abonado (el esquema ya lo exigio; `calcularPagosVenta` lo vuelve a verificar).
  // Un importe con 2 decimales por 100 es un entero exacto: no hay redondeo ni coma flotante
  const importeCentavos = totalAbonado.times(100).toNumber();
  const pagosCalculados = adjuntarMontoRecibidoYVuelto(
    entrada.pagos,
    calcularPagosVenta(entrada.pagos, lectura.medios, importeCentavos),
    lectura.medios,
  );

  const nombresPorMedio = new Map(lectura.medios.map((medio) => [medio.idMedioPago, medio.nombre]));
  const pagos = pagosCalculados.map((pago) => ({
    ...pago,
    // El valor vacio es inalcanzable: `calcularPagosVenta` ya exigio que cada medio exista
    nombreMedioPago: nombresPorMedio.get(pago.idMedioPago) ?? "",
  }));

  return { deudor: lectura.deudor, fiados, pagos, totalAbonado };
}

// ===== COBRO DE FIADOS: RESPUESTA =====

/** Igual que `formatearCentavos`, pero conserva `null` (recibido y vuelto no aplican fuera del efectivo). */
function formatearCentavosOpcional(centavos: number | null): string | null {
  return centavos === null ? null : formatearCentavos(centavos);
}

/** Convierte un fiado del cobro al formato de la respuesta; queda `COMPLETADA` solo si ya no falta nada. */
function convertirFiadoCobrado(fiado: FiadoCobradoCalculado): FiadoCobrado {
  return {
    idVenta: fiado.idVenta,
    numeroComprobante: fiado.numeroComprobante,
    montoAbonado: formatearImporte(fiado.montoAbonado),
    faltaAntes: formatearImporte(fiado.faltaAntes),
    faltaDespues: formatearImporte(fiado.faltaDespues),
    estado: fiado.faltaDespues.isZero() ? "COMPLETADA" : "PENDIENTE_PAGO",
  };
}

/**
 * Arma el recibo del cobro a partir de lo calculado y lo persistido. Pura: no accede a la base ni al reloj.
 * `saldoDeudorDespues` suma los `falta` de los fiados pendientes releidos tras escribir, con `calcularImportesFiado`
 * (la misma formula del estado de cuenta). `totalCobrado` es la suma de los montos finales (centavos enteros, exacta).
 * @param registrado Calculo guardado y datos persistidos (recibo, fecha y fiados pendientes que quedan).
 */
export function armarRespuestaCobro(registrado: CobroRegistrado): RegistrarCobroResponse {
  const { calculo, persistido } = registrado;

  const saldoDeudorDespues = persistido.fiadosPendientesDespues.reduce(
    (suma, fiado) => suma.plus(calcularImportesFiado(fiado).falta),
    new Decimal(0),
  );
  const totalCobradoCentavos = calculo.pagos.reduce((suma, pago) => suma + pago.montoFinalCentavos, 0);

  return {
    exito: true,
    cobro: {
      idCobroDeudor: persistido.idCobroDeudor,
      numeroRecibo: persistido.numeroRecibo,
      fechaHora: persistido.fechaHora.toISOString(),
    },
    deudor: calculo.deudor,
    fiados: calculo.fiados.map(convertirFiadoCobrado),
    pagos: calculo.pagos.map(
      (pago): PagoDeCobro => ({
        idMedioPago: pago.idMedioPago,
        nombreMedioPago: pago.nombreMedioPago,
        montoBase: formatearCentavos(pago.montoBaseCentavos),
        porcentajeAplicado: formatearBasisPoints(pago.porcentajeAplicadoBp),
        montoFinal: formatearCentavos(pago.montoFinalCentavos),
        montoRecibido: formatearCentavosOpcional(pago.montoRecibidoCentavos),
        vuelto: formatearCentavosOpcional(pago.vueltoCentavos),
      }),
    ),
    totalAbonado: formatearImporte(calculo.totalAbonado),
    totalCobrado: formatearCentavos(totalCobradoCentavos),
    saldoDeudorDespues: formatearImporte(saldoDeudorDespues),
  };
}

// ===== RECIBO DE UN COBRO =====

/**
 * Consulta el recibo de un cobro ya registrado. Solo lectura: no escribe nada ni toma el reloj, porque el recibo muestra
 * lo que quedo guardado (la fecha del cobro es la guardada, no la de la consulta).
 * @param entrada Parametro de ruta ya validado por Zod.
 * @returns El recibo, con los mismos formatos de importes que el 201 del cobro.
 * @throws {ErrorNegocioCobro} 404 `COBRO_NO_ENCONTRADO` si el cobro no existe. Se lanza como objeto puro, no como Error.
 */
export async function consultarCobro(entrada: ConsultarCobroInput): Promise<ConsultarCobroResponse> {
  const cobro = await buscarCobroPorId(entrada.idCobroDeudor);
  return armarReciboCobro(entrada.idCobroDeudor, cobro);
}

/**
 * Arma el recibo de un cobro a partir de lo leido. Pura: no accede a la base ni al reloj.
 * `totalCobrado` es la suma de los montos finales de los pagos (lo que pago el cliente, con recargos o descuentos), con Decimal
 * exacto y sin pasar por `number`: es la misma definicion del 201 del cobro, asi que el recibo y el alta coinciden.
 * Los importes salen en texto con 2 decimales; el porcentaje aplicado tambien (recargo positivo, descuento negativo).
 * @param idCobroDeudor Id pedido (para el mensaje del 404).
 * @param cobro Cobro leido, o `null` si no existe.
 * @throws {ErrorNegocioCobro} 404 `COBRO_NO_ENCONTRADO` si el cobro no existe.
 */
export function armarReciboCobro(idCobroDeudor: number, cobro: CobroLeido | null): ConsultarCobroResponse {
  if (cobro === null) {
    throw crearErrorCobroNoEncontrado(idCobroDeudor);
  }

  // El total es el original del cobro: lo revertido no se descuenta, va aparte en cada pago
  const totalCobrado = sumarMontosFinales(cobro.pagos);
  const limiteAnulacion = calcularLimiteAnulacionCobro(cobro.fechaHora, cobro.estado, LIMITE_MINUTOS_ANULACION);

  return {
    exito: true,
    cobro: {
      idCobroDeudor: cobro.idCobroDeudor,
      numeroRecibo: cobro.numeroRecibo,
      fechaHora: cobro.fechaHora.toISOString(),
      estado: cobro.estado,
      anulacion:
        cobro.anulacion === null
          ? null
          : {
              fechaHora: cobro.anulacion.fechaHora.toISOString(),
              motivo: cobro.anulacion.motivo,
              usuario: cobro.anulacion.usuario,
            },
      fechaHoraLimiteAnulacion: limiteAnulacion === null ? null : limiteAnulacion.toISOString(),
    },
    deudor: cobro.deudor,
    usuario: cobro.usuario,
    fiados: cobro.fiados.map(
      (fiado): FiadoDeRecibo => ({
        idVenta: fiado.idVenta,
        numeroComprobante: fiado.numeroComprobante,
        montoAbonado: formatearImporte(fiado.monto),
        estado: fiado.estado,
        anulacion:
          fiado.anulacion === null
            ? null
            : {
                fechaHora: fiado.anulacion.fechaHora.toISOString(),
                motivo: fiado.anulacion.motivo,
                usuario: fiado.anulacion.usuario,
                origen: fiado.anulacion.origen,
              },
        // Al final del objeto para no mover los campos existentes; se copian tal cual (nulos con retiro o sin dato cargado)
        modalidadEntrega: fiado.modalidadEntrega,
        direccionEnvio: fiado.direccionEnvio,
        destinatarioEnvio: fiado.destinatarioEnvio,
        fechaEntrega: fiado.fechaEntrega,
        horaEntregaDesde: fiado.horaEntregaDesde,
        horaEntregaHasta: fiado.horaEntregaHasta,
      }),
    ),
    pagos: cobro.pagos.map(
      (pago): PagoDeRecibo => ({
        idMedioPago: pago.idMedioPago,
        nombreMedioPago: pago.nombreMedioPago,
        montoBase: formatearImporte(pago.montoBase),
        porcentajeAplicado: formatearImporte(pago.porcentajeAplicado),
        montoFinal: formatearImporte(pago.montoFinal),
        montoRecibido: pago.montoRecibido === null ? null : formatearImporte(pago.montoRecibido),
        vuelto: pago.vuelto === null ? null : formatearImporte(pago.vuelto),
        // El monto de arriba es el original: lo revertido va aparte y el neto de un medio es la resta
        montoBaseRevertido: formatearImporte(pago.montoBaseRevertido),
        montoFinalRevertido: formatearImporte(pago.montoFinalRevertido),
      }),
    ),
    totalCobrado: formatearImporte(totalCobrado),
  };
}

// ===== COBROS DE UN DEUDOR =====

/**
 * Consulta una pagina de los cobros de un deudor, activos y anulados. Solo lectura. Lo cobrado con Liquidar Fiado no sale
 * aca: deja `pagos_venta`, no un cobro de deudor.
 * @param entrada Parametro de ruta y paginacion ya validados por Zod.
 * @throws {ErrorNegocioDeudor} 404 `DEUDOR_NO_ENCONTRADO` si el deudor no existe.
 */
export async function consultarCobrosDeudor(entrada: ConsultarCobrosDeudorInput): Promise<ConsultarCobrosDeudorResponse> {
  const desplazamiento = calcularDesplazamiento(entrada.pagina, entrada.cantidadPorPagina);
  const leida = await buscarCobrosDeudor(entrada.idDeudor, desplazamiento, entrada.cantidadPorPagina);
  return armarCobrosDeudor(entrada, leida);
}

/**
 * Arma la respuesta de los cobros de un deudor a partir de lo leido, sin acceder a la base ni al reloj (es pura a proposito).
 * Los dos totales salen de `sumarMontosFinales`, la misma suma del recibo: `totalCobrado` es lo que se cobro en su momento
 * (no descuenta lo revertido, que va aparte en `totalRevertido`). El orden de las filas es el del repository.
 * @param entrada Parametro de ruta y paginacion (para el 404 y para los metadatos).
 * @param leida La pagina leida, o `null` si el deudor no existe.
 * @throws {ErrorNegocioDeudor} 404 `DEUDOR_NO_ENCONTRADO` si el deudor no existe.
 */
export function armarCobrosDeudor(entrada: ConsultarCobrosDeudorInput, leida: PaginaCobrosDeudorLeida): ConsultarCobrosDeudorResponse {
  if (leida === null) {
    throw crearErrorDeudorNoEncontrado(entrada.idDeudor);
  }

  return {
    exito: true,
    cobros: leida.cobros.map(
      (cobro): CobroDeDeudor => ({
        idCobroDeudor: cobro.idCobroDeudor,
        numeroRecibo: cobro.numeroRecibo,
        fechaHora: cobro.fechaHora.toISOString(),
        estado: cobro.estado,
        totalCobrado: formatearImporte(sumarMontosFinales(cobro.pagos)),
        totalRevertido: formatearImporte(sumarMontosFinales(cobro.reversiones)),
      }),
    ),
    paginacion: {
      pagina: entrada.pagina,
      cantidadPorPagina: entrada.cantidadPorPagina,
      totalRegistros: leida.totalRegistros,
      totalPaginas: calcularTotalPaginas(leida.totalRegistros, entrada.cantidadPorPagina),
    },
  };
}

// ===== ANULACION DE UN COBRO: REGLA PURA =====

/** Convierte un importe exacto a centavos enteros (un importe con 2 decimales por 100 es un entero exacto). */
function aCentavos(importe: Decimal): number {
  return importe.times(100).toNumber();
}

/**
 * Decide si un cobro se puede anular y, si se puede, todo lo que hay que escribir. Pura: no accede a la base ni al reloj.
 * El cobro se anula entero (sus renglones activos): ninguna venta se anula, cada una recupera lo que ese cobro le pago.
 *
 * Orden de comprobaciones (parte del contrato): usuario inexistente 404 o inactivo 400 (tambien si el cobro no existe);
 * cobro inexistente 404; ya anulado 409; pasaron los 15 minutos 403 (el instante limite exacto todavia se puede);
 * devoluciones activas en una venta que volveria a quedar pendiente 409; caja de ESE cobro no abierta 409
 * (que haya otra caja abierta no alcanza).
 *
 * ATENCION: la ventana es la misma regla que informa `calcularLimiteAnulacionCobro` (`shared/pagos-fiado.ts`): si cambia
 * una de las dos, hay que cambiar la otra.
 * @param input Cobro de la ruta, motivo del body y usuario del token.
 * @param lectura Usuario y cobro leidos dentro de la transaccion, con las ventas y el cobro ya bloqueados.
 * @param ahora Instante del servidor: con el se evalua la ventana y queda como fecha de la anulacion.
 * @returns Renglones a anular, ventas a reabrir, reversiones por medio y los fiados con su falta antes y despues.
 * @throws {ErrorNegocio} Las del orden anterior, como objeto puro.
 * @throws {Error} Si los datos leidos se contradicen (un renglon activo de una venta anulada o montos que no alcanzan).
 */
export function evaluarAnulacionCobro(
  input: AnularCobroInput,
  lectura: LecturaAnulacionCobro,
  ahora: Date,
): DecisionAnulacionCobro {
  const { usuario, cobro } = lectura;
  if (usuario === null) {
    throw crearErrorNegocio(`El usuario ${input.idUsuario} no existe`, 404);
  }
  if (usuario.estado !== "ACTIVO") {
    throw crearErrorNegocio(`El usuario ${input.idUsuario} está inactivo`, 400);
  }
  if (cobro === null) {
    throw crearErrorCobroNoEncontrado(input.idCobroDeudor);
  }
  if (cobro.estado === "ANULADO") {
    throw crearErrorCobroYaAnulado(cobro.idCobroDeudor);
  }

  // Se pasa "ACTIVO" porque el anulado ya se descarto arriba: con ese estado la funcion siempre devuelve un instante
  const limite = calcularLimiteAnulacionCobro(cobro.fechaHora, "ACTIVO", LIMITE_MINUTOS_ANULACION);
  if (limite === null || ahora.getTime() > limite.getTime()) {
    throw crearErrorPlazoAnulacionCobroVencido(cobro.idCobroDeudor);
  }

  // Los renglones que ya estan anulados (porque se anulo su venta) no se tocan ni cuentan para nada
  const activos = cobro.renglones
    .filter((renglon) => renglon.estado === "ACTIVO")
    .sort((primerRenglon, segundoRenglon) => primerRenglon.idDetalle - segundoRenglon.idDetalle);

  // Solo importan las devoluciones de las ventas que volverian a quedar pendientes: las que este cobro habia saldado
  const aReabrir = activos.filter((renglon) => renglon.estadoVenta === "COMPLETADA");
  const conCambios = aReabrir.map((renglon) => renglon.idVenta).filter((idVenta) => cobro.idsVentasConCambios.includes(idVenta));
  if (conCambios.length > 0) {
    throw crearErrorVentaConCambios(Math.min(...conCambios));
  }

  if (cobro.estadoCaja !== "ABIERTA") {
    throw crearErrorCajaDelCobroCerrada(cobro.idCobroDeudor);
  }

  // Defensa: anular una venta anula sus renglones, asi que un renglon activo de una venta anulada es un dato roto
  const roto = activos.find((renglon) => renglon.estadoVenta === "ANULADA");
  if (roto !== undefined) {
    throw new Error(`El renglon activo ${roto.idDetalle} pertenece a la venta anulada ${roto.idVenta}`);
  }

  const reversiones = repartirReversionCobro(
    activos.map((renglon) => ({ idDetalle: renglon.idDetalle, montoCentavos: aCentavos(renglon.monto) })),
    cobro.pagos.map((pago) => ({
      idPago: pago.idPago,
      idMedioPago: pago.idMedioPago,
      montoBaseCentavos: aCentavos(pago.montoBase),
      montoFinalCentavos: aCentavos(pago.montoFinal),
      // El porcentaje congelado por 100 son los basis points con los que se calculo el monto final
      ajusteBp: aCentavos(pago.porcentajeAplicado),
      baseRevertidaCentavos: aCentavos(pago.montoBaseRevertido),
      finalRevertidoCentavos: aCentavos(pago.montoFinalRevertido),
    })),
    // Se anulan todos los activos, asi que el ultimo se lleva el resto exacto de cada medio
    activos.length,
  );

  const fiados = activos.map((renglon): FiadoRevertido => {
    // La misma formula del estado de cuenta: `yaPagado` ya trae la suma de los renglones activos de la venta
    const { falta } = calcularImportesFiado({
      subtotalBruto: renglon.subtotalBruto,
      descuentoManual: renglon.descuentoManual,
      montosCobrados: [renglon.yaPagado],
    });
    return {
      idVenta: renglon.idVenta,
      montoRevertido: renglon.monto,
      faltaAntes: falta,
      faltaDespues: falta.plus(renglon.monto),
    };
  });

  return {
    idCobroDeudor: cobro.idCobroDeudor,
    idDeudor: cobro.idDeudor,
    numeroRecibo: cobro.numeroRecibo,
    fechaHora: ahora,
    motivo: input.motivo,
    usuario: { idUsuario: input.idUsuario, nombre: usuario.nombre },
    idsRenglones: activos.map((renglon) => renglon.idDetalle),
    idsVentasAReabrir: aReabrir.map((renglon) => renglon.idVenta),
    reversiones,
    fiados,
  };
}

// ===== ANULACION DE UN COBRO: RESPUESTA =====

/**
 * Arma la respuesta de la anulacion a partir de lo decidido y lo releido. Pura: no accede a la base ni al reloj.
 * `saldoDeudorDespues` suma los `falta` de los fiados pendientes releidos tras escribir, con la formula del estado de cuenta.
 * @param persistido Decision guardada y fiados pendientes que le quedan al deudor.
 * @param ahora Instante del servidor al responder (`fechaHoraServidor`).
 * @returns El cuerpo del 200, con los importes como texto con 2 decimales.
 */
export function armarRespuestaAnulacionCobro(persistido: CobroAnuladoPersistido, ahora: Date): AnularCobroResponse {
  const { decision, fiadosPendientesDespues } = persistido;

  const saldoDeudorDespues = fiadosPendientesDespues.reduce(
    (suma, fiado) => suma.plus(calcularImportesFiado(fiado).falta),
    new Decimal(0),
  );

  return {
    exito: true,
    mensaje: "Cobro anulado",
    fechaHoraServidor: ahora.toISOString(),
    cobro: {
      idCobroDeudor: decision.idCobroDeudor,
      numeroRecibo: decision.numeroRecibo,
      estado: "ANULADO",
      anulacion: {
        fechaHora: decision.fechaHora.toISOString(),
        motivo: decision.motivo,
        usuario: decision.usuario,
      },
    },
    fiados: decision.fiados.map((fiado) => ({
      idVenta: fiado.idVenta,
      montoRevertido: formatearImporte(fiado.montoRevertido),
      faltaAntes: formatearImporte(fiado.faltaAntes),
      faltaDespues: formatearImporte(fiado.faltaDespues),
      // Todas vuelven a deber algo: la que estaba completada se reabre y la que estaba pendiente lo sigue
      estado: "PENDIENTE_PAGO",
    })),
    saldoDeudorDespues: formatearImporte(saldoDeudorDespues),
  };
}

// ===== ANULACION DE UN COBRO: ORQUESTACION =====

/**
 * Anula un cobro completo: las reglas puras deciden y el repository persiste en una unica transaccion.
 * El reloj se toma dentro de la transaccion, ya con los bloqueos tomados: es un unico instante para evaluar la ventana de
 * 15 minutos y para la auditoria, y la espera de un bloqueo no lo atrasa.
 * @param entrada Parametro de ruta, motivo del body y usuario del token.
 * @returns Respuesta lista para enviar al frontend.
 * @throws {ErrorNegocio} Si alguna regla no se cumple o hay otra operacion en curso (nada queda escrito).
 */
export async function anularCobro(entrada: AnularCobroInput): Promise<AnularCobroResponse> {
  const persistido = await anularCobroAtomico(entrada, (lectura) => evaluarAnulacionCobro(entrada, lectura, new Date()));
  return armarRespuestaAnulacionCobro(persistido, new Date());
}
