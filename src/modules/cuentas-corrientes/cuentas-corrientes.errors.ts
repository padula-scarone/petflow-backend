import { CODIGO_CAJA_DEL_COBRO_CERRADA, construirMensajeCajaDelCobroCerrada } from "../../shared/caja-del-cobro.js";
import { crearErrorNegocio } from "../ventas/ventas.errors.js";
import type { ErrorNegocio } from "../ventas/ventas.errors.js";

// Los errores de negocio comparten el tipo y las fabricas de ventas, por importacion
// (el mismo criterio que deudores y cambios-mercaderia). Moverlos a `shared` queda como deuda tecnica registrada.

// --- CODIGO LEGIBLE POR MAQUINA ---

/**
 * Valores posibles de `codigo` en los errores del cobro de fiados de un deudor y de su anulacion.
 * La anulacion tambien responde `VENTA_CON_CAMBIOS`, que vive en `ventas.errors.ts` porque lo comparte con la anulacion de ventas.
 * `FIADO_CON_COBROS` (409 de Liquidar Fiado) vive en `ventas.errors.ts` porque lo produce ese flujo.
 * `DEUDOR_NO_ENCONTRADO` (404) lo produce la fabrica del modulo deudores.
 */
export const CODIGOS_ERROR_COBRO = [
  "FIADO_NO_ENCONTRADO",
  "FIADO_NO_PENDIENTE",
  "MONTO_EXCEDE_FALTA",
  "SIN_CAJA_ABIERTA",
  "COBRO_SIMULTANEO",
  // Va al final a proposito: `openapi.ts` desestructura este arreglo por posicion, y asi los cinco anteriores no se mueven
  "COBRO_NO_ENCONTRADO",
  // Los de la anulacion de un cobro, tambien al final por el mismo motivo
  "COBRO_YA_ANULADO",
  "PLAZO_VENCIDO",
  // Lo comparte con la anulacion de ventas, por eso se define en `shared`
  CODIGO_CAJA_DEL_COBRO_CERRADA,
] as const;

/** Codigo con el que el front distingue el motivo de un rechazo del cobro sin leer el texto del mensaje. */
export type CodigoErrorCobro = (typeof CODIGOS_ERROR_COBRO)[number];

/**
 * Error de negocio del cobro de fiados: el de ventas mas el `codigo` legible por maquina.
 * Sigue siendo un dato puro (sin class ni new) y `esErrorNegocio` lo sigue reconociendo.
 * Los mensajes nunca llevan datos personales del deudor (RNF-VENTAS-03): solo ids e importes.
 */
export type ErrorNegocioCobro = ErrorNegocio & { codigo: CodigoErrorCobro };

// --- FABRICAS ---

/**
 * Crea el error de un fiado que no existe o no es un fiado del deudor del cobro.
 * Los dos casos responden igual a proposito: no se revela si la venta existe y es de otro deudor.
 * @param idVenta Id del fiado pedido.
 * @param idDeudor Id del deudor del cobro.
 */
export function crearErrorFiadoNoEncontrado(idVenta: number, idDeudor: number): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(`La venta ${idVenta} no es un fiado del deudor ${idDeudor}`, 404),
    codigo: "FIADO_NO_ENCONTRADO",
  };
}

/**
 * Crea el error de cobrar un fiado que ya no esta pendiente de pago (completado por otro cobro o anulado).
 * Usa 409 porque el pedido es valido pero choca con el estado actual del fiado.
 * @param idVenta Id del fiado que ya no esta pendiente.
 */
export function crearErrorFiadoNoPendiente(idVenta: number): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(`El fiado ${idVenta} ya no está pendiente de pago`, 409),
    codigo: "FIADO_NO_PENDIENTE",
  };
}

/**
 * Crea el error de abonar a un fiado mas de lo que falta pagar.
 * Usa 409 porque el monto era valido al enviarlo pero choca con el estado actual de la deuda
 * (otro cobro pudo haber bajado lo que falta).
 * @param idVenta Id del fiado.
 * @param monto Monto que se intento abonar, con 2 decimales.
 * @param falta Lo que falta pagar del fiado, con 2 decimales.
 */
export function crearErrorMontoExcedeFalta(idVenta: number, monto: string, falta: string): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(`El monto ${monto} supera lo que falta pagar (${falta}) del fiado ${idVenta}`, 409),
    codigo: "MONTO_EXCEDE_FALTA",
  };
}

/**
 * Crea el error de cobrar sin una caja abierta.
 * Usa 409 porque el pedido es valido pero choca con el estado actual de la caja.
 */
export function crearErrorSinCajaParaCobrar(): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio("No hay una caja abierta para registrar el cobro", 409),
    codigo: "SIN_CAJA_ABIERTA",
  };
}

/**
 * Crea el error de consultar el recibo de un cobro que no existe.
 * El mensaje lleva solo el id: nunca datos del deudor (RNF-VENTAS-03).
 * @param idCobroDeudor Id del cobro pedido.
 */
export function crearErrorCobroNoEncontrado(idCobroDeudor: number): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(`El cobro ${idCobroDeudor} no existe`, 404),
    codigo: "COBRO_NO_ENCONTRADO",
  };
}

/**
 * Crea el error de anular un cobro que ya esta anulado.
 * Usa 409 porque el pedido es valido pero choca con el estado actual del cobro.
 * @param idCobroDeudor Id del cobro pedido.
 */
export function crearErrorCobroYaAnulado(idCobroDeudor: number): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(`El cobro ${idCobroDeudor} ya está anulado`, 409),
    codigo: "COBRO_YA_ANULADO",
  };
}

/**
 * Crea el error de anular un cobro cuando ya paso la ventana de 15 minutos desde que se registro.
 * Usa 403 porque la accion deja de estar permitida, igual que en la anulacion de ventas.
 * @param idCobroDeudor Id del cobro pedido.
 */
export function crearErrorPlazoAnulacionCobroVencido(idCobroDeudor: number): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(`Venció el plazo de 15 minutos para anular el cobro ${idCobroDeudor}`, 403),
    codigo: "PLAZO_VENCIDO",
  };
}

/**
 * Crea el error de anular un cobro cuya caja ya no esta abierta.
 * Usa 409 porque el pedido es valido pero choca con el estado actual de la caja de ese cobro.
 * @param idCobroDeudor Id del cobro pedido.
 */
export function crearErrorCajaDelCobroCerrada(idCobroDeudor: number): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(construirMensajeCajaDelCobroCerrada(idCobroDeudor), 409),
    codigo: CODIGO_CAJA_DEL_COBRO_CERRADA,
  };
}

/**
 * Crea el error de un cobro, o de su anulacion, que no pudo completarse porque otra operacion tenia bloqueado lo mismo
 * (la transaccion vencio esperando el bloqueo o la base la abortó por un conflicto). No se guardo nada: se puede reintentar.
 * El mensaje es neutro a proposito: sirve para registrar y para anular.
 */
export function crearErrorCobroSimultaneo(): ErrorNegocioCobro {
  return {
    ...crearErrorNegocio(
      "Otra operación está procesando este cobro o sus fiados: no se guardó ningún cambio, reintente en unos segundos",
      409,
    ),
    codigo: "COBRO_SIMULTANEO",
  };
}
