import { z } from "zod";
import { textoLibre } from "../inventario.texto.js";

// --- CONSTANTES ---

/** Largo máximo del nombre de una marca: coincide con la columna VARCHAR(100). */
export const NOMBRE_MARCA_LONGITUD_MAXIMA = 100;

// --- ESQUEMAS ---

/**
 * Contrato de entrada del body de `POST /api/marcas`.
 * El nombre se normaliza y se recorta antes de validar su largo. Las claves desconocidas (por ejemplo `estado`)
 * se descartan.
 */
export const datosMarcaSchema = z.object({
  nombre: textoLibre("El nombre de la marca es obligatorio y debe ser texto", "El nombre de la marca")
    .min(1, "El nombre de la marca no puede estar vacío")
    .max(NOMBRE_MARCA_LONGITUD_MAXIMA, `El nombre de la marca admite hasta ${NOMBRE_MARCA_LONGITUD_MAXIMA} caracteres`),
});
