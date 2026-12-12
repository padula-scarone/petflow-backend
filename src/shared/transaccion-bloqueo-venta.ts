// --- TRANSACCIONES QUE BLOQUEAN UNA VENTA ---

/**
 * Tiempo máximo, en milisegundos, de las transacciones interactivas que compiten por la fila de una venta: el alta de un
 * cambio de mercadería, el alta de un reembolso, el alta de una devolución con renglones, la anulación de la venta y la
 * anulación de un cobro de fiados (opción `timeout` de `prisma.$transaction`).
 *
 * Por qué no alcanza el predeterminado de Prisma (5 s): ante dos pedidos simultáneos sobre la misma venta, el segundo
 * espera el bloqueo mientras corre SU propio tiempo, así que gasta lo que tarda el primero más lo suyo. Con unos 230 ms por
 * viaje a la base (entorno local contra Supabase) un alta de cambio ronda los 5 s y el segundo vencía con un 500 (`P2028`)
 * en lugar de responder su 409 o su 201. 15 s cubren esa espera con margen; no cubren una fila larga de pedidos sobre la
 * misma venta. No cambia la espera para obtener una conexión (`maxWait`).
 *
 * Es compartida para que las operaciones que se esperan entre sí no queden con límites distintos.
 */
export const TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS = 15_000;
