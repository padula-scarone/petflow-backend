import type { Request, Response } from "express";
import { construirRespuestaValidacion, responderErrorNegocio } from "../inventario.respuestas.js";
import { consultarProveedoresSchema, datosProveedorSchema, proveedorParametrosSchema } from "./proveedores.schemas.js";
import {
  actualizarProveedor,
  consultarProveedor,
  consultarProveedores,
  desactivarProveedor,
  reactivarProveedor,
  registrarProveedor,
} from "./proveedores.service.js";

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

/** Valida `:idProveedor`. Devuelve `null` después de responder 400. */
function leerIdProveedor(req: Request, res: Response): number | null {
  const parseo = proveedorParametrosSchema.safeParse(req.params);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseo.error.issues));
    return null;
  }
  return parseo.data.idProveedor;
}

// --- HANDLERS ---

/**
 * `POST /api/proveedores`.
 * @param req Body con los datos del proveedor.
 * @param res Responde 201, 400, 404 (referencia) o 409.
 * @throws Los errores inesperados.
 */
export async function postRegistrarProveedor(req: Request, res: Response): Promise<void> {
  // En Express 5 un POST sin body deja `req.body` en undefined: como objeto vacío, los errores nombran cada campo
  const parseo = datosProveedorSchema.safeParse(req.body ?? {});
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de proveedor inválidos", parseo.error.issues));
    return;
  }
  await responder(res, 201, () => registrarProveedor(parseo.data));
}

/**
 * `GET /api/proveedores`.
 * @param req Query opcional: `busqueda`, `estado`, `pagina`, `cantidadPorPagina`.
 * @param res Responde 200 o 400.
 * @throws Los errores inesperados.
 */
export async function getConsultarProveedores(req: Request, res: Response): Promise<void> {
  const parseo = consultarProveedoresSchema.safeParse(req.query);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }
  await responder(res, 200, () => consultarProveedores(parseo.data));
}

/**
 * `GET /api/proveedores/:idProveedor`.
 * @param req Id en la ruta.
 * @param res Responde 200, 400 o 404.
 * @throws Los errores inesperados.
 */
export async function getConsultarProveedor(req: Request, res: Response): Promise<void> {
  const idProveedor = leerIdProveedor(req, res);
  if (idProveedor === null) {
    return;
  }
  await responder(res, 200, () => consultarProveedor(idProveedor));
}

/**
 * `PUT /api/proveedores/:idProveedor`.
 * @param req Id en la ruta y body con los datos.
 * @param res Responde 200, 400, 404 o 409.
 * @throws Los errores inesperados.
 */
export async function putActualizarProveedor(req: Request, res: Response): Promise<void> {
  const idProveedor = leerIdProveedor(req, res);
  if (idProveedor === null) {
    return;
  }
  const parseo = datosProveedorSchema.safeParse(req.body ?? {});
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de proveedor inválidos", parseo.error.issues));
    return;
  }
  await responder(res, 200, () => actualizarProveedor(idProveedor, parseo.data));
}

/**
 * `POST /api/proveedores/:idProveedor/desactivacion`. No lleva body.
 * @param req Id en la ruta.
 * @param res Responde 200, 400, 404 o 409.
 * @throws Los errores inesperados.
 */
export async function postDesactivarProveedor(req: Request, res: Response): Promise<void> {
  const idProveedor = leerIdProveedor(req, res);
  if (idProveedor === null) {
    return;
  }
  await responder(res, 200, () => desactivarProveedor(idProveedor));
}

/**
 * `POST /api/proveedores/:idProveedor/reactivacion`. No lleva body.
 * @param req Id en la ruta.
 * @param res Responde 200, 400, 404 o 409.
 * @throws Los errores inesperados.
 */
export async function postReactivarProveedor(req: Request, res: Response): Promise<void> {
  const idProveedor = leerIdProveedor(req, res);
  if (idProveedor === null) {
    return;
  }
  await responder(res, 200, () => reactivarProveedor(idProveedor));
}
