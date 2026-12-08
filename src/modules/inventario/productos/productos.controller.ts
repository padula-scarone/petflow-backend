import type { Request, Response } from "express";
import type { RolUsuario, SesionAutenticada } from "../../auth/auth.types.js";
import { construirRespuestaValidacion, responderErrorNegocio } from "../inventario.respuestas.js";
import { consultarCatalogoSchema, productoParametrosSchema } from "./productos.schemas.js";
import { consultarCatalogo, consultarProducto } from "./productos.service.js";

// Los handlers solo traducen HTTP. La sesión y el rol los exige `requerirRol` en cada ruta; los errores
// inesperados suben al manejador general (500).

// --- FUNCIONES AUXILIARES ---

/** Ejecuta la consulta y responde 200; traduce los errores de negocio y relanza el resto. */
async function responder(res: Response, accion: () => Promise<unknown>): Promise<void> {
  try {
    res.status(200).json(await accion());
  } catch (errorCapturado) {
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/** Rol de la sesión que dejó `requerirRol`. Sale del token, nunca de la petición. */
function leerRol(res: Response): RolUsuario {
  return (res.locals.sesion as SesionAutenticada).rol;
}

// --- HANDLERS ---

/**
 * `GET /api/productos/catalogo`.
 * @param req Query opcional: `busqueda`, `idCategoria`, `estado`, `pagina`, `cantidadPorPagina`.
 * @param res Responde 200 o 400.
 * @throws Los errores inesperados.
 */
export async function getConsultarCatalogo(req: Request, res: Response): Promise<void> {
  const parseo = consultarCatalogoSchema.safeParse(req.query);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }
  await responder(res, () => consultarCatalogo(parseo.data, leerRol(res)));
}

/**
 * `GET /api/productos/:idProducto`.
 * @param req Id en la ruta.
 * @param res Responde 200, 400 o 404.
 * @throws Los errores inesperados.
 */
export async function getConsultarProducto(req: Request, res: Response): Promise<void> {
  const parseo = productoParametrosSchema.safeParse(req.params);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseo.error.issues));
    return;
  }
  await responder(res, () => consultarProducto(parseo.data.idProducto, leerRol(res)));
}
