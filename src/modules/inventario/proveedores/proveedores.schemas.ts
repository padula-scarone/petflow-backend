import { z } from "zod";
import { EstadoRegistro } from "../../../generated/prisma/enums.js";
import { datosDeudorSchema } from "../../deudores/deudores.schemas.js";
import {
  CANTIDAD_POR_PAGINA_MAXIMA,
  CANTIDAD_POR_PAGINA_PREDETERMINADA,
  enteroDesdeTexto,
  PAGINA_MAXIMA,
} from "../../ventas/ventas.schemas.js";
import { textoLibre } from "../inventario.texto.js";

// --- CONSTANTES ---

/** Tope de los ids: máximo de una columna integer de PostgreSQL (más allá, la base falla con 500). */
export const ID_MAXIMO = 2_147_483_647;

/** Largos máximos: coinciden con las columnas VARCHAR de `proveedores`. */
export const RAZON_SOCIAL_LONGITUD_MAXIMA = 100;
export const PERSONA_CONTACTO_LONGITUD_MAXIMA = 100;
export const EMAIL_LONGITUD_MAXIMA = 150;

/** Tope de elementos de `categorias` y de `marcas`: acota el tamaño de la transacción. */
export const CANTIDAD_MAXIMA_IDS_POR_LISTA = 100;

/** Largo máximo de `busqueda`: el de la razón social, que es donde se busca. */
export const BUSQUEDA_LONGITUD_MAXIMA = RAZON_SOCIAL_LONGITUD_MAXIMA;

/** Valor de `estado` que pide proveedores activos e inactivos juntos. */
export const FILTRO_ESTADO_TODOS = "TODOS";

// --- CAMPOS ---

/**
 * Texto opcional: omitido, `null`, vacío o solo con espacios se guardan como `null`.
 * @param esquema Esquema de texto del que parte, que ya recorta los extremos.
 * @param descripcion Nombre del campo con artículo, para los mensajes.
 * @param longitudMaxima Máximo de caracteres, medido después de recortar.
 */
function textoOpcional(esquema: z.ZodString, descripcion: string, longitudMaxima: number) {
  return esquema
    .max(longitudMaxima, `${descripcion} admite hasta ${longitudMaxima} caracteres`)
    .nullish()
    .transform((texto) => (texto === undefined || texto === null || texto === "" ? null : texto));
}

/**
 * Lista opcional de ids sin repetidos. Omitida queda `undefined` (en la edición: no tocar) y `[]` se conserva
 * (en la edición: quitar todos). `null` no es una lista y se rechaza.
 * @param plural Nombre de lo que contiene, en femenino plural.
 * @param singular El mismo nombre en singular.
 */
function listaOpcionalDeIds(plural: string, singular: string) {
  const mensajeId = `Cada id de ${singular} debe ser un número entero positivo`;
  return z
    .array(z.number({ error: mensajeId }).int(mensajeId).min(1, mensajeId).max(ID_MAXIMO, mensajeId), {
      error: `Las ${plural} deben venir como una lista de ids`,
    })
    .max(CANTIDAD_MAXIMA_IDS_POR_LISTA, `No se admiten más de ${CANTIDAD_MAXIMA_IDS_POR_LISTA} ${plural}`)
    .refine((ids) => new Set(ids).size === ids.length, `La lista de ${plural} no admite ids repetidos`)
    .optional();
}

/**
 * Teléfono: la regla es la de Deudores (se usa tal cual, sin modificar ese módulo): se guarda solo con dígitos,
 * de 11 a 15. Delante solo se agrega el mensaje propio del campo vacío, que esa regla también rechaza.
 */
const telefonoProveedorSchema = z
  .string({ error: "El teléfono es obligatorio y debe ser texto" })
  .trim()
  .min(1, "El teléfono no puede estar vacío")
  .pipe(datosDeudorSchema.shape.telefono);

// --- ESQUEMAS ---

/**
 * Contrato de entrada del body de `POST /api/proveedores` y de `PUT /api/proveedores/:idProveedor`.
 * La edición reemplaza los datos: `personaContacto` y `email` omitidos quedan en `null`. Las listas son la excepción
 * (omitida = no tocar). Las claves desconocidas (por ejemplo `estado`) se descartan.
 */
export const datosProveedorSchema = z.object({
  razonSocial: textoLibre("La razón social es obligatoria y debe ser texto", "La razón social")
    .min(1, "La razón social no puede estar vacía")
    .max(RAZON_SOCIAL_LONGITUD_MAXIMA, `La razón social admite hasta ${RAZON_SOCIAL_LONGITUD_MAXIMA} caracteres`),
  telefono: telefonoProveedorSchema,
  personaContacto: textoOpcional(
    textoLibre("La persona de contacto debe ser texto", "La persona de contacto"),
    "La persona de contacto",
    PERSONA_CONTACTO_LONGITUD_MAXIMA,
  ),
  // El formato se valida después de recortar: así un email vacío es `null` y no un email inválido.
  // No usa `textoLibre`: el formato ya rechaza el carácter nulo y cualquier letra fuera de ASCII.
  email: textoOpcional(z.string({ error: "El email debe ser texto" }).trim(), "El email", EMAIL_LONGITUD_MAXIMA).pipe(
    z.email("El email no tiene un formato válido").nullable(),
  ),
  categorias: listaOpcionalDeIds("categorías", "categoría"),
  marcas: listaOpcionalDeIds("marcas", "marca"),
});

/**
 * Contrato de entrada de `GET /api/proveedores` (query params, todos opcionales).
 * Sin `estado` se listan solo los ACTIVO. Una `busqueda` vacía equivale a no buscar (lo resuelve el service).
 */
export const consultarProveedoresSchema = z.object({
  pagina: enteroDesdeTexto(1, PAGINA_MAXIMA).default(1),
  cantidadPorPagina: enteroDesdeTexto(1, CANTIDAD_POR_PAGINA_MAXIMA).default(CANTIDAD_POR_PAGINA_PREDETERMINADA),
  busqueda: textoLibre("La búsqueda debe ser un único texto", "La búsqueda")
    .max(BUSQUEDA_LONGITUD_MAXIMA, `La búsqueda admite hasta ${BUSQUEDA_LONGITUD_MAXIMA} caracteres`)
    .optional(),
  estado: z
    .enum([EstadoRegistro.ACTIVO, EstadoRegistro.INACTIVO, FILTRO_ESTADO_TODOS], {
      error: "El estado debe ser ACTIVO, INACTIVO o TODOS",
    })
    .default(EstadoRegistro.ACTIVO),
});

/** Contrato del parámetro de ruta `:idProveedor`. Llega como texto y la conversión es estricta. */
export const proveedorParametrosSchema = z.object({
  idProveedor: enteroDesdeTexto(1, ID_MAXIMO),
});
