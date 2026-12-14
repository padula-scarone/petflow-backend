// --- NUMERACION DE COMPROBANTES (#89) ---
// Los tres numeros que ve el cliente tienen la misma forma: un prefijo y el id de su registro, sin ceros a la izquierda.
// Viven juntos en `shared` para que haya una sola definicion del formato. Ningun codigo debe leer el prefijo ni el largo:
// en la base conviven numeros del formato anterior hasta que se renombren a mano.

// --- VENTA Y PAGO (se guardan en la base) ---

/**
 * Arma el numero de comprobante de una venta. Se guarda en `ventas.numero_comprobante` en la misma transaccion del alta.
 * @param idVenta Id de la venta recien creada.
 * @returns El numero de comprobante.
 * @example formatearNumeroVenta(7) // "VENTA-7"
 */
export function formatearNumeroVenta(idVenta: number): string {
  return `VENTA-${idVenta}`;
}

/**
 * Arma el numero de recibo de un cobro de fiados. Se guarda en `cobros_deudor.numero_recibo` en la misma transaccion del cobro.
 * @param idCobroDeudor Id del cobro recien creado.
 * @returns El numero de recibo.
 * @example formatearNumeroPago(7) // "PAGO-7"
 */
export function formatearNumeroPago(idCobroDeudor: number): string {
  return `PAGO-${idCobroDeudor}`;
}

// --- DEVOLUCION (no se guarda) ---

/**
 * Arma el numero de un documento de `cambios_mercaderia`: cambio, reembolso o devolucion con renglones.
 * NO se guarda: sale entero de `idCambio`, que no cambia nunca, asi que se arma al responder y los documentos anteriores
 * tambien lo tienen sin migrar datos.
 * @param idCambio Id del documento.
 * @returns El numero de devolucion.
 * @example formatearNumeroDevolucion(7) // "DEVOLUCION-7"
 */
export function formatearNumeroDevolucion(idCambio: number): string {
  return `DEVOLUCION-${idCambio}`;
}
