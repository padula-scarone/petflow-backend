import { z } from "zod";
import { EstadoRegistro } from "../../../generated/prisma/enums.js";
import {
  CANTIDAD_POR_PAGINA_MAXIMA,
  CANTIDAD_POR_PAGINA_PREDETERMINADA,
  ID_PRODUCTO_MAXIMO,
  PAGINA_MAXIMA,
} from "../../ventas/ventas.schemas.js";
import { BUSQUEDA_LONGITUD_MAXIMA } from "../inventario.schemas.js";
import { textoLibre } from "../inventario.texto.js";

// --- CONSTANTES ---

/** Tope de `idCategoria`: máximo de una columna integer de PostgreSQL (más allá, la base falla con 500). */
export const ID_CATEGORIA_MAXIMO = 2_147_483_647;

/** Valor de `estado` que pide productos activos e inactivos juntos. */
export const FILTRO_ESTADO_TODOS = "TODOS";

// --- CAMPOS ---

/**
 * Entero positivo recibido como texto, con un único mensaje propio para cualquier fallo (vacío, repetido, texto, cero
 * o fuera de rango). Acepta lo mismo que `enteroDesdeTexto` de ventas, cuyos mensajes de rango son genéricos.
 * Cada `abort` evita que un mismo valor acumule varios mensajes.
 * @param descripcion Nombre del campo con artículo.
 * @param maximo Mayor valor admitido.
 */
function enteroPositivo(descripcion: string, maximo: number) {
  const mensaje = `${descripcion} debe ser un número entero entre 1 y ${maximo}`;
  return z
    .string({ error: mensaje })
    .regex(/^\d+$/, { error: mensaje, abort: true })
    .transform(Number)
    .pipe(
      z
        .number({ error: mensaje })
        .int({ error: mensaje, abort: true })
        .min(1, { error: mensaje, abort: true })
        .max(maximo, mensaje),
    );
}

// --- ESQUEMAS ---

/**
 * Contrato de entrada de `GET /api/productos/catalogo` (query params, todos opcionales).
 * Sin `estado` se listan solo los ACTIVO. Una `busqueda` vacía equivale a no buscar (lo resuelve el service);
 * `idCategoria` y `estado` vacíos son un error: para no usarlos se omiten.
 */
export const consultarCatalogoSchema = z.object({
  pagina: enteroPositivo("La página", PAGINA_MAXIMA).default(1),
  cantidadPorPagina: enteroPositivo("La cantidad por página", CANTIDAD_POR_PAGINA_MAXIMA).default(
    CANTIDAD_POR_PAGINA_PREDETERMINADA,
  ),
  busqueda: textoLibre("La búsqueda debe ser un único texto", "La búsqueda")
    .max(BUSQUEDA_LONGITUD_MAXIMA, `La búsqueda admite hasta ${BUSQUEDA_LONGITUD_MAXIMA} caracteres`)
    .optional(),
  idCategoria: enteroPositivo("La categoría", ID_CATEGORIA_MAXIMO).optional(),
  estado: z
    .enum([EstadoRegistro.ACTIVO, EstadoRegistro.INACTIVO, FILTRO_ESTADO_TODOS], {
      error: "El estado debe ser ACTIVO, INACTIVO o TODOS",
    })
    .default(EstadoRegistro.ACTIVO),
});

/** Contrato del parámetro de ruta `:idProducto`. */
export const productoParametrosSchema = z.object({
  idProducto: enteroPositivo("El id del producto", ID_PRODUCTO_MAXIMO),
});
