import { crearErrorNegocio } from "../../ventas/ventas.errors.js";
import type { ErrorNegocio } from "../../ventas/ventas.errors.js";

// --- CÓDIGOS ---

/** Valores posibles de `codigo` en los errores de productos. */
export const CODIGOS_ERROR_PRODUCTO = ["PRODUCTO_NO_ENCONTRADO"] as const;

/** Código con el que el front distingue el caso sin leer el mensaje. */
export type CodigoErrorProducto = (typeof CODIGOS_ERROR_PRODUCTO)[number];

/** Error de negocio de productos: dato puro (sin class ni new) con `codigo`. */
export type ErrorNegocioProducto = ErrorNegocio & { codigo: CodigoErrorProducto };

// --- FÁBRICAS ---

/**
 * 404 del producto pedido en la ruta.
 * @param idProducto Id buscado.
 * @returns El error listo para lanzar.
 */
export function crearErrorProductoNoEncontrado(idProducto: number): ErrorNegocioProducto {
  return { ...crearErrorNegocio(`El producto ${idProducto} no existe`, 404), codigo: "PRODUCTO_NO_ENCONTRADO" };
}
