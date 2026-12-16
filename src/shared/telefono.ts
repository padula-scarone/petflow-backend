import { z } from "zod";

// --- TELEFONO ---
// Vive en `shared` porque lo usan deudores y ventas. No puede quedar en `deudores.schemas`: ese archivo ya importa de
// `ventas.schemas`, así que importarlo desde ventas formaría un ciclo y el servidor no arrancaría.

/**
 * Teléfono con código de país. Se acepta con espacios, guiones y un `+` solo al inicio; se guarda solo con dígitos.
 * Se valida en dos pasos: primero los caracteres permitidos, después de normalizar, la cantidad de dígitos (11 a 15).
 * No se exige que empiece con 54. La salida del esquema ya es el valor normalizado.
 * Los mensajes son fijos y nunca repiten el valor recibido: es un dato personal (RNF-VENTAS-03).
 */
export const telefonoSchema = z
  .string({ error: "El teléfono es obligatorio y debe ser texto" })
  .trim()
  .regex(/^\+?[\d\s-]+$/, "El teléfono solo admite dígitos, espacios, guiones y un + al inicio")
  .transform((telefono) => telefono.replace(/[\s+-]/g, ""))
  .pipe(z.string().regex(/^\d{11,15}$/, "El teléfono debe tener entre 11 y 15 dígitos"));
