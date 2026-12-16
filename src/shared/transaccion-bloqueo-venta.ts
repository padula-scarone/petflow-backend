// --- TRANSACCIONES QUE BLOQUEAN UNA VENTA ---

/**
 * Tiempo máximo, en milisegundos, de las transacciones interactivas que escriben y bloquean filas (opción `timeout` de
 * `prisma.$transaction`): las que compiten por la fila de una venta (alta de cambio, de reembolso, de devolución y de cobro
 * de fiados, Liquidar Fiado, anulación de la venta y de un cobro) y la anulación de un cambio, que bloquea sus productos.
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

/**
 * Cuánto se espera una conexión libre, en milisegundos, para empezar esas mismas transacciones (opción `maxWait`). Es mayor
 * que el predeterminado de Prisma (2000) porque abrir una conexión fría contra Supabase ya consume cerca de 1,2 s. El alta
 * de devolución y su anulación usan su propia constante, con el mismo valor.
 */
export const ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS = 10_000;

// --- CONFLICTOS ENTRE OPERACIONES SIMULTÁNEAS ---
// Los comparten la anulación de un cobro (cuentas-corrientes) y la de una venta (ventas, que no puede importar de
// cuentas-corrientes). Cada una traduce el conflicto a su propio 409.

/**
 * Códigos de error de Prisma que significan "otra operación tenía bloqueado lo mismo": `P2028` (la transacción venció
 * o no consiguió conexión) y `P2034` (la base abortó por un conflicto de escritura o un deadlock). Ambos son reintentables.
 */
const CODIGOS_PRISMA_BLOQUEO_SIMULTANEO: ReadonlyArray<string> = ["P2028", "P2034"];

/**
 * En SQL crudo (`$queryRaw`, el de los bloqueos) Prisma no traduce el conflicto a `P2034`: entrega `P2010` ("falló la
 * consulta cruda") con la causa del adaptador en `meta.driverAdapterError.cause`. `P2010` solo no alcanza, porque también
 * es el de un SQL mal escrito o un CHECK violado, que son errores del servidor: hay que mirar la causa.
 */
const CODIGO_PRISMA_SQL_CRUDO_FALLIDO = "P2010";

/** Causa con la que el adaptador de PostgreSQL informa un deadlock (`40P01`) o un fallo de serialización (`40001`). */
const CAUSA_CONFLICTO_DE_ESCRITURA = "TransactionWriteConflict";

/** Lo que se mira de un error de Prisma para saber si es un conflicto: su código y, en SQL crudo, la causa del adaptador. */
type ErrorDePrisma = {
  code?: unknown;
  meta?: { driverAdapterError?: { cause?: { kind?: unknown } | null } };
};

/**
 * Indica si un error capturado es de Prisma y significa que otra operación tenía bloqueado lo mismo (reintentable).
 * @param valor Lo capturado, de cualquier tipo.
 * @returns `true` con `P2028`, `P2034`, o `P2010` cuya causa es un conflicto de escritura (deadlock en SQL crudo).
 */
export function esErrorDeBloqueoSimultaneo(valor: unknown): boolean {
  if (typeof valor !== "object" || valor === null) {
    return false;
  }
  const { code, meta } = valor as ErrorDePrisma;
  if (code === CODIGO_PRISMA_SQL_CRUDO_FALLIDO) {
    return meta?.driverAdapterError?.cause?.kind === CAUSA_CONFLICTO_DE_ESCRITURA;
  }
  return typeof code === "string" && CODIGOS_PRISMA_BLOQUEO_SIMULTANEO.includes(code);
}
