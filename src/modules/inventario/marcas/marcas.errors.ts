import { crearErrorNegocio } from "../../ventas/ventas.errors.js";
import type { ErrorNegocio } from "../../ventas/ventas.errors.js";

// --- CÓDIGOS ---

/** Valores posibles de `codigo` en los errores de marcas. */
export const CODIGOS_ERROR_MARCA = ["MARCA_DUPLICADA"] as const;

/** Código con el que el front distingue el caso sin leer el mensaje. */
export type CodigoErrorMarca = (typeof CODIGOS_ERROR_MARCA)[number];

/** Error de negocio de marcas: dato puro (sin class ni new) con `codigo`. */
export type ErrorNegocioMarca = ErrorNegocio & { codigo: CodigoErrorMarca };

// --- FÁBRICAS ---

/**
 * Crea el 409 de un nombre de marca que ya existe, sin distinguir mayúsculas.
 * @param nombre Nombre pedido (no es un dato personal: puede ir en el mensaje).
 * @returns El error listo para lanzar. No lanza.
 */
export function crearErrorMarcaDuplicada(nombre: string): ErrorNegocioMarca {
  return { ...crearErrorNegocio(`Ya existe una marca con el nombre "${nombre}"`, 409), codigo: "MARCA_DUPLICADA" };
}
