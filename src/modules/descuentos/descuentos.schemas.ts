import { z } from "zod";
import { EstadoRegistro } from "../../generated/prisma/enums.js";
import { textoLibre } from "../inventario/inventario.texto.js";
import { enteroDesdeTexto } from "../ventas/ventas.schemas.js";

// --- CONSTANTES ---

/** Largo máximo del nombre: coincide con la columna VARCHAR(60). */
export const NOMBRE_DESCUENTO_LONGITUD_MAXIMA = 60;

/** El porcentaje es mayor que el mínimo y menor que el máximo, sin incluirlos: es el CHECK de la columna. */
export const PORCENTAJE_DESCUENTO_MINIMO_EXCLUIDO = 0;
export const PORCENTAJE_DESCUENTO_MAXIMO_EXCLUIDO = 100;

/** Decimales del porcentaje: coincide con la columna NUMERIC(5,2). */
export const PORCENTAJE_DESCUENTO_DECIMALES = 2;

/** Tope de los ids: máximo de una columna integer de PostgreSQL (más allá, la base falla con 500). */
export const ID_DESCUENTO_MAXIMO = 2_147_483_647;

/** Valor de `estado` que pide descuentos activos e inactivos juntos. */
export const FILTRO_ESTADO_DESCUENTO_TODOS = "TODOS";

// --- CAMPOS ---

/** Nombre normalizado a NFC y recortado antes de medir su largo. */
const nombreDescuentoSchema = textoLibre(
  "El nombre del descuento es obligatorio y debe ser texto",
  "El nombre del descuento",
)
  .min(1, "El nombre del descuento no puede estar vacío")
  .max(
    NOMBRE_DESCUENTO_LONGITUD_MAXIMA,
    `El nombre del descuento admite hasta ${NOMBRE_DESCUENTO_LONGITUD_MAXIMA} caracteres`,
  );

/**
 * Porcentaje como número. Los decimales se comprueban con la igualdad exacta contra su redondeo, sin margen de
 * tolerancia: con un margen, 99.999999999 pasaría y se guardaría como 100.00, que la base rechaza (500).
 */
const porcentajeDescuentoSchema = z
  .number({ error: "El porcentaje es obligatorio y debe ser un número" })
  .gt(PORCENTAJE_DESCUENTO_MINIMO_EXCLUIDO, "El porcentaje debe ser mayor que 0")
  .lt(PORCENTAJE_DESCUENTO_MAXIMO_EXCLUIDO, "El porcentaje debe ser menor que 100")
  .refine(
    (porcentaje) => Number(porcentaje.toFixed(PORCENTAJE_DESCUENTO_DECIMALES)) === porcentaje,
    `El porcentaje admite hasta ${PORCENTAJE_DESCUENTO_DECIMALES} decimales`,
  );

// --- ESQUEMAS ---

/**
 * Contrato de entrada del body de `POST /api/descuentos`.
 * Las claves desconocidas (por ejemplo `estado`) se descartan: el descuento siempre nace ACTIVO.
 */
export const datosDescuentoSchema = z.object({
  nombre: nombreDescuentoSchema,
  porcentaje: porcentajeDescuentoSchema,
});

/**
 * Contrato de entrada del body de `PATCH /api/descuentos/:idDescuento`: edición, baja y reactivación.
 * Solo se modifica lo que llega. Las claves desconocidas se descartan, así que un body que solo traiga esas
 * cuenta como vacío.
 */
export const cambiosDescuentoSchema = z
  .object({
    nombre: nombreDescuentoSchema.optional(),
    porcentaje: porcentajeDescuentoSchema.optional(),
    estado: z
      .enum([EstadoRegistro.ACTIVO, EstadoRegistro.INACTIVO], { error: "El estado debe ser ACTIVO o INACTIVO" })
      .optional(),
  })
  .refine(
    (cambios) => cambios.nombre !== undefined || cambios.porcentaje !== undefined || cambios.estado !== undefined,
    "Debe informar al menos uno de estos campos: nombre, porcentaje o estado",
  );

/** Contrato de entrada de `GET /api/descuentos` (query opcional). Sin `estado` se listan solo los ACTIVO. */
export const consultarDescuentosSchema = z.object({
  estado: z
    .enum([EstadoRegistro.ACTIVO, EstadoRegistro.INACTIVO, FILTRO_ESTADO_DESCUENTO_TODOS], {
      error: "El estado debe ser ACTIVO, INACTIVO o TODOS",
    })
    .default(EstadoRegistro.ACTIVO),
});

/** Contrato del parámetro de ruta `:idDescuento`. Llega como texto y la conversión es estricta. */
export const descuentoParametrosSchema = z.object({
  idDescuento: enteroDesdeTexto(1, ID_DESCUENTO_MAXIMO),
});
