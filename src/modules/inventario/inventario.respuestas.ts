import type { Response } from "express";
import { esErrorNegocio, esErrorNegocioConCodigo } from "../ventas/ventas.errors.js";

// Respuestas de error que comparten los controllers de `marcas` y `proveedores`.

// --- TIPOS ---

/** Incidencia de validación de Zod reducida a lo que necesita la respuesta. */
type IncidenciaValidacion = {
  path: ReadonlyArray<PropertyKey>;
  message: string;
};

// --- RESPUESTAS DE ERROR ---

/**
 * Arma el cuerpo de la respuesta 400 por datos inválidos: un elemento por cada campo con error.
 * Copia de la que ya tienen otros controllers, que no la exportan: se evita tocar esos módulos.
 * @param mensaje Mensaje general (por ejemplo "Datos de proveedor inválidos").
 * @param incidencias Incidencias reportadas por Zod.
 * @returns El cuerpo `{ exito: false, mensaje, errores }`. No lanza.
 */
export function construirRespuestaValidacion(mensaje: string, incidencias: ReadonlyArray<IncidenciaValidacion>) {
  return {
    exito: false,
    mensaje,
    errores: incidencias.map((incidencia) => ({
      campo: incidencia.path.join("."),
      mensaje: incidencia.message,
    })),
  };
}

/**
 * Responde un error de negocio con su status y su mensaje, más `codigo` si lo trae.
 * @param res Respuesta de Express.
 * @param errorCapturado Valor atrapado en el `catch` del handler.
 * @returns `true` si era un error de negocio y ya se respondió; `false` si hay que relanzarlo. No lanza.
 */
export function responderErrorNegocio(res: Response, errorCapturado: unknown): boolean {
  if (esErrorNegocioConCodigo(errorCapturado)) {
    res
      .status(errorCapturado.status)
      .json({ exito: false, mensaje: errorCapturado.mensaje, codigo: errorCapturado.codigo });
    return true;
  }
  if (esErrorNegocio(errorCapturado)) {
    res.status(errorCapturado.status).json({ exito: false, mensaje: errorCapturado.mensaje });
    return true;
  }
  return false;
}
