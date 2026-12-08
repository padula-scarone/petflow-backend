import { z } from "zod";

// --- CONSTANTES ---

/** PostgreSQL no admite este carácter dentro de un texto: sin rechazarlo antes, la consulta falla con 500. */
const CARACTER_NULO = "\u0000";

// --- CAMPOS ---

/**
 * Base de los textos libres de Inventario que llegan a la base. Rechaza el carácter nulo, normaliza a NFC y recorta
 * los extremos, en ese orden: así "é" escrita como una letra o como "e" más tilde se compara y se guarda igual.
 * Los `.min()` y `.max()` que se encadenen miden el texto ya normalizado. Los espacios internos no se tocan.
 * @param mensajeTipo Mensaje cuando el valor falta o no es texto.
 * @param descripcion Nombre del campo con artículo, para el mensaje del carácter nulo.
 */
export function textoLibre(mensajeTipo: string, descripcion: string) {
  return z
    .string({ error: mensajeTipo })
    .refine((texto) => !texto.includes(CARACTER_NULO), {
      error: `${descripcion} no admite el carácter nulo`,
      abort: true,
    })
    .normalize("NFC")
    .trim();
}
