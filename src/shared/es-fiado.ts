// --- DEFINICION DE VENTA FIADA ---

/** Lo que hace falta saber de una venta para decidir si es (o fue) un fiado. */
export type DatosParaEsFiado = {
  /** Deudor de la venta; nulo en contado y en ventas anteriores al vinculo con deudores. */
  idDeudor: number | null;
  /** Texto libre obsoleto de las ventas anteriores al vinculo con deudores; nulo en las nuevas. */
  clienteReferencia: string | null;
  /** Cantidad de renglones de `detalles_cobro_deudor` de la venta, de CUALQUIER estado. */
  cantidadRenglonesCobro: number;
};

/**
 * Indica si una venta es (o fue) un fiado: tiene deudor, tiene `cliente_referencia` o tiene algun renglon de cobro de deudor.
 * Es la unica definicion de esa regla: la usan el historial y el detalle de ventas, el reembolso de cambios y las devoluciones.
 *
 * Cuenta los renglones de cobro de CUALQUIER estado, no solo los ACTIVO: haber sido fiada no cambia porque un cobro
 * se anule despues (un fiado con todos sus cobros anulados sigue siendo un fiado). Por eso quien la llama debe pasar el
 * conteo de todos los renglones y nunca uno filtrado por estado.
 *
 * El criterio es conservador a proposito (el mismo de siempre): una venta de contado anterior al vinculo con deudores que
 * conserve `cliente_referencia` tambien cuenta como fiada, porque no hay forma segura de distinguirla.
 * @param datos Deudor, referencia y cantidad de renglones de cobro de la venta.
 */
export function esVentaFiada(datos: DatosParaEsFiado): boolean {
  return datos.idDeudor !== null || datos.clienteReferencia !== null || datos.cantidadRenglonesCobro > 0;
}
