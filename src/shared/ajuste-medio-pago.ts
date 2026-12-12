// --- AJUSTE DE UN MEDIO DE PAGO ---

/**
 * Aplica a un importe el recargo o descuento de un medio de pago, redondeando al centavo (la mitad hacia arriba).
 * Es la unica definicion de esa cuenta: la usan el calculo de pagos (alta de venta, Liquidar Fiado y cobro de fiados) y el
 * reparto de lo revertido al anular un cobro, que la aplica con el porcentaje congelado del pago. Si las dos no fueran la
 * misma, lo revertido de un medio no llegaria a coincidir con lo que se cobro.
 * Vive en `shared` para que la use el reparto sin depender de un modulo.
 * @param baseCentavos Porcion base, en centavos enteros y sin ajuste.
 * @param ajusteBp Recargo (positivo) o descuento (negativo) en puntos base: 1000 es 10 %.
 * @returns El monto con el ajuste aplicado, en centavos enteros.
 */
export function calcularMontoConAjuste(baseCentavos: number, ajusteBp: number): number {
  return Math.round((baseCentavos * (10000 + ajusteBp)) / 10000);
}
