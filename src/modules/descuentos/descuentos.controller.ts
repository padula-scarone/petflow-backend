import type { Request, Response } from "express";
import { construirRespuestaValidacion, responderErrorNegocio } from "../inventario/inventario.respuestas.js";
import {
  cambiosDescuentoSchema,
  consultarDescuentosSchema,
  datosDescuentoSchema,
  descuentoParametrosSchema,
} from "./descuentos.schemas.js";
import { actualizarDescuento, consultarDescuentos, registrarDescuento } from "./descuentos.service.js";

// Los handlers solo traducen HTTP. La sesión y el rol los exige `requerirRol` en cada ruta; los errores
// inesperados suben al manejador general (500).

// --- FUNCIONES AUXILIARES ---

/** Ejecuta la acción y responde con el status pedido; traduce los errores de negocio y relanza el resto. */
async function responder(res: Response, status: 200 | 201, accion: () => Promise<unknown>): Promise<void> {
  try {
    res.status(status).json(await accion());
  } catch (errorCapturado) {
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

// --- HANDLERS ---

/**
 * Handler de `POST /api/descuentos`: valida el body y delega en el service.
 * @param req Body `{ nombre, porcentaje }`.
 * @param res Responde 201; 400 con detalle por campo; 409 `DESCUENTO_DUPLICADO`.
 * @throws Los errores inesperados.
 */
export async function postRegistrarDescuento(req: Request, res: Response): Promise<void> {
  // En Express 5 un POST sin body deja `req.body` en undefined: como objeto vacío, los errores nombran cada campo
  const parseo = datosDescuentoSchema.safeParse(req.body ?? {});
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de descuento inválidos", parseo.error.issues));
    return;
  }
  await responder(res, 201, () => registrarDescuento(parseo.data));
}

/**
 * Handler de `GET /api/descuentos`.
 * @param req Query opcional `estado`.
 * @param res Responde 200 o 400.
 * @throws Los errores inesperados.
 */
export async function getConsultarDescuentos(req: Request, res: Response): Promise<void> {
  const parseo = consultarDescuentosSchema.safeParse(req.query);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }
  await responder(res, 200, () => consultarDescuentos(parseo.data));
}

/**
 * Handler de `PATCH /api/descuentos/:idDescuento`: edición, baja y reactivación. Valida primero el id y después el body.
 * @param req Id en la ruta y body con `nombre`, `porcentaje` y/o `estado`.
 * @param res Responde 200, 400, 404 o 409.
 * @throws Los errores inesperados.
 */
export async function patchActualizarDescuento(req: Request, res: Response): Promise<void> {
  const parametros = descuentoParametrosSchema.safeParse(req.params);
  if (!parametros.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parametros.error.issues));
    return;
  }
  const cuerpo = cambiosDescuentoSchema.safeParse(req.body ?? {});
  if (!cuerpo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de descuento inválidos", cuerpo.error.issues));
    return;
  }
  await responder(res, 200, () => actualizarDescuento(parametros.data.idDescuento, cuerpo.data));
}
