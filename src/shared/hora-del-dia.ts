// --- HORAS DEL DIA (COLUMNAS `time`) ---
// Una columna `time` no tiene fecha ni huso horario: Prisma la maneja como un instante del 1970-01-01 en UTC.
// `@prisma/adapter-pg` escribe la hora con las partes UTC de ese instante y la lee como si fuera UTC, así que
// se convierte SIEMPRE con partes UTC. Con la hora local (`getHours`, `toLocaleTimeString`,
// `new Date(1970, 0, 1, horas, minutos)`) la hora se correría según la zona horaria del servidor.
// Solo los repositories las usan: son quienes hablan con Prisma; el resto del código ve texto `HH:MM`.

/**
 * Convierte un texto `HH:MM` al instante que escribe Prisma en una columna `time`.
 * @param hora Hora ya validada (de 00:00 a 23:59), o `null`/`undefined` si no hay.
 * @returns El instante, o `null` si no hay (`undefined` también se guarda como nulo).
 * @example textoAHoraDelDia("14:30") // 1970-01-01T14:30:00.000Z
 */
export function textoAHoraDelDia(hora: string | null | undefined): Date | null {
  return hora === undefined || hora === null ? null : new Date(`1970-01-01T${hora}:00.000Z`);
}

/**
 * Convierte una hora leída de una columna `time` a texto `HH:MM` (partes UTC). Los segundos no se muestran.
 * @param hora Hora leída de Prisma, o `null` si la columna es nula.
 * @returns El texto, o `null` si no hay hora.
 */
export function horaDelDiaATexto(hora: Date | null): string | null {
  // En el texto ISO las posiciones 11 a 15 son siempre HH:MM en UTC
  return hora === null ? null : hora.toISOString().slice(11, 16);
}
