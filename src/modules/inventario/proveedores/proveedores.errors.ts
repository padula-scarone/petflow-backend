import { crearErrorNegocio } from "../../ventas/ventas.errors.js";
import type { ErrorNegocio, EstadoHttpNegocio } from "../../ventas/ventas.errors.js";

// --- CÓDIGOS ---

/** Valores posibles de `codigo` en los errores de proveedores. */
export const CODIGOS_ERROR_PROVEEDOR = [
  "PROVEEDOR_NO_ENCONTRADO",
  "CATEGORIA_NO_ENCONTRADA",
  "MARCA_NO_ENCONTRADA",
  "MARCA_INACTIVA",
  "RAZON_SOCIAL_DUPLICADA",
  "PROVEEDOR_YA_INACTIVO",
  "PROVEEDOR_YA_ACTIVO",
] as const;

/** Código con el que el front distingue el caso sin leer el mensaje. */
export type CodigoErrorProveedor = (typeof CODIGOS_ERROR_PROVEEDOR)[number];

/** Error de negocio de proveedores: dato puro (sin class ni new) con `codigo`. */
export type ErrorNegocioProveedor = ErrorNegocio & { codigo: CodigoErrorProveedor };

// --- FÁBRICAS ---

/** Arma un error de negocio con su código. */
function crearError(mensaje: string, status: EstadoHttpNegocio, codigo: CodigoErrorProveedor): ErrorNegocioProveedor {
  return { ...crearErrorNegocio(mensaje, status), codigo };
}

/**
 * 404 del proveedor pedido en la ruta.
 * @param idProveedor Id buscado.
 * @returns El error listo para lanzar.
 */
export function crearErrorProveedorNoEncontrado(idProveedor: number): ErrorNegocioProveedor {
  return crearError(`El proveedor ${idProveedor} no existe`, 404, "PROVEEDOR_NO_ENCONTRADO");
}

/**
 * 404 de una categoría referenciada en el body (mismo criterio que un producto inexistente en una venta).
 * @param idCategoria Id que falló.
 * @returns El error listo para lanzar.
 */
export function crearErrorCategoriaNoEncontrada(idCategoria: number): ErrorNegocioProveedor {
  return crearError(`La categoría ${idCategoria} no existe`, 404, "CATEGORIA_NO_ENCONTRADA");
}

/**
 * 404 de una marca referenciada en el body.
 * @param idMarca Id que falló.
 * @returns El error listo para lanzar.
 */
export function crearErrorMarcaNoEncontrada(idMarca: number): ErrorNegocioProveedor {
  return crearError(`La marca ${idMarca} no existe`, 404, "MARCA_NO_ENCONTRADA");
}

/**
 * 400 de una marca inactiva (mismo criterio que un producto o un medio de pago inactivo).
 * @param idMarca Id que falló.
 * @returns El error listo para lanzar.
 */
export function crearErrorMarcaInactiva(idMarca: number): ErrorNegocioProveedor {
  return crearError(`La marca ${idMarca} está inactiva`, 400, "MARCA_INACTIVA");
}

/**
 * 409 de una razón social que ya tiene otro proveedor, sin distinguir mayúsculas.
 * @param razonSocial Razón social pedida (dato comercial: puede ir en el mensaje).
 * @returns El error listo para lanzar.
 */
export function crearErrorRazonSocialDuplicada(razonSocial: string): ErrorNegocioProveedor {
  return crearError(`Ya existe un proveedor con la razón social "${razonSocial}"`, 409, "RAZON_SOCIAL_DUPLICADA");
}

/**
 * 409 de desactivar un proveedor que ya está inactivo.
 * @param idProveedor Id del proveedor.
 * @returns El error listo para lanzar.
 */
export function crearErrorProveedorYaInactivo(idProveedor: number): ErrorNegocioProveedor {
  return crearError(`El proveedor ${idProveedor} ya está inactivo`, 409, "PROVEEDOR_YA_INACTIVO");
}

/**
 * 409 de reactivar un proveedor que ya está activo.
 * @param idProveedor Id del proveedor.
 * @returns El error listo para lanzar.
 */
export function crearErrorProveedorYaActivo(idProveedor: number): ErrorNegocioProveedor {
  return crearError(`El proveedor ${idProveedor} ya está activo`, 409, "PROVEEDOR_YA_ACTIVO");
}
