// --- LIMITES DE LAS TRANSACCIONES DE LECTURA ---

/**
 * Limites de las transacciones de solo lectura (historiales, listados y detalles), como segundo argumento de
 * `prisma.$transaction`. Con los predeterminados de Prisma (`maxWait` 2 s y `timeout` 5 s) una conexion fria o la latencia
 * contra Supabase respondian 500 (`P2028`). Son los mismos valores que ya usan las transacciones de escritura.
 * Las que bloquean filas usan las constantes de `transaccion-bloqueo-venta.ts`.
 */
export const LIMITES_TRANSACCION_LECTURA = {
  /** Espera maxima, en milisegundos, para tomar una conexion del pool y hacer el BEGIN. */
  maxWait: 10_000,
  /** Tiempo maximo, en milisegundos, de la transaccion una vez abierta. */
  timeout: 15_000,
} as const;
