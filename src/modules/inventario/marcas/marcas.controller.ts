import type { Request, Response } from "express";
import { construirRespuestaValidacion, responderErrorNegocio } from "../inventario.respuestas.js";
import { datosMarcaSchema } from "./marcas.schemas.js";
import { consultarMarcas, registrarMarca } from "./marcas.service.js";

// --- HANDLERS ---

/**
 * Handler de `POST /api/marcas`: valida el body y delega en el service.
 * La sesión y el rol los exige `requerirRol` en la ruta.
 * @param req Body `{ nombre }`.
 * @param res Responde 201; 400 con detalle por campo; 409 `MARCA_DUPLICADA`.
 * @throws Los errores inesperados suben al manejador general (500).
 */
export async function postRegistrarMarca(req: Request, res: Response): Promise<void> {
  // En Express 5 un POST sin body deja `req.body` en undefined: como objeto vacío, el error nombra el campo faltante
  const parseo = datosMarcaSchema.safeParse(req.body ?? {});
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de marca inválidos", parseo.error.issues));
    return;
  }

  try {
    const resultado = await registrarMarca(parseo.data);
    res.status(201).json(resultado);
  } catch (errorCapturado) {
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `GET /api/marcas`. No tiene entrada que validar (una query se ignora).
 * @param _req Petición (no se usa).
 * @param res Responde 200 con las marcas ACTIVO.
 * @throws Los errores inesperados suben al manejador general (500).
 */
export async function getConsultarMarcas(_req: Request, res: Response): Promise<void> {
  const resultado = await consultarMarcas();
  res.status(200).json(resultado);
}
