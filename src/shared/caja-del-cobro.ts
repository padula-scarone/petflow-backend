// --- CAJA DEL COBRO CERRADA ---
// El mismo rechazo lo dan la anulación de un cobro (cuentas-corrientes) y la anulación de una venta que revierte cobros
// (ventas, que no puede importar de cuentas-corrientes): el código y el mensaje se definen una sola vez. Cada módulo arma
// su error de negocio con ellos.

/** `codigo` con el que el front reconoce que la caja de un cobro ya no está abierta. */
export const CODIGO_CAJA_DEL_COBRO_CERRADA = "CAJA_DEL_COBRO_CERRADA" as const;

/**
 * Mensaje del rechazo. Lleva solo el id del cobro: nunca datos del deudor (RNF-VENTAS-03).
 * @param idCobroDeudor Id del cobro cuya caja no está abierta.
 * @returns El mensaje para el usuario.
 */
export function construirMensajeCajaDelCobroCerrada(idCobroDeudor: number): string {
  return `La caja del cobro ${idCobroDeudor} ya está cerrada: no se puede anular`;
}
