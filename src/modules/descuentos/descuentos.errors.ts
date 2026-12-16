import { crearErrorNegocio } from "../ventas/ventas.errors.js";
import type { ErrorNegocio } from "../ventas/ventas.errors.js";

// --- CÓDIGOS ---

/** Valores posibles de `codigo` en los errores de descuentos. */
export const CODIGOS_ERROR_DESCUENTO = ["DESCUENTO_DUPLICADO", "DESCUENTO_NO_ENCONTRADO", "DESCUENTO_INACTIVO"] as const;

/** Código con el que el front distingue el caso sin leer el mensaje. */
export type CodigoErrorDescuento = (typeof CODIGOS_ERROR_DESCUENTO)[number];

/** Error de negocio de descuentos: dato puro (sin class ni new) con `codigo`. */
export type ErrorNegocioDescuento = ErrorNegocio & { codigo: CodigoErrorDescuento };

// --- FÁBRICAS ---

/**
 * Crea el 409 de un nombre de descuento que ya existe, sin distinguir mayúsculas.
 * @param nombre Nombre pedido (no es un dato personal: puede ir en el mensaje).
 * @returns El error listo para lanzar. No lanza.
 */
export function crearErrorDescuentoDuplicado(nombre: string): ErrorNegocioDescuento {
  return {
    ...crearErrorNegocio(`Ya existe un descuento con el nombre "${nombre}"`, 409),
    codigo: "DESCUENTO_DUPLICADO",
  };
}

/**
 * Crea el 404 del descuento pedido en la ruta.
 * @param idDescuento Id buscado.
 * @returns El error listo para lanzar. No lanza.
 */
export function crearErrorDescuentoNoEncontrado(idDescuento: number): ErrorNegocioDescuento {
  return { ...crearErrorNegocio(`El descuento ${idDescuento} no existe`, 404), codigo: "DESCUENTO_NO_ENCONTRADO" };
}

/**
 * Crea el 400 de querer aplicar en una venta un descuento dado de baja.
 * @param idDescuento Descuento pedido.
 * @returns El error listo para lanzar. No lanza.
 */
export function crearErrorDescuentoInactivo(idDescuento: number): ErrorNegocioDescuento {
  return { ...crearErrorNegocio(`El descuento ${idDescuento} está inactivo`, 400), codigo: "DESCUENTO_INACTIVO" };
}
