import type { Request, Response } from "express";
import type { SesionAutenticada } from "../auth/auth.types.js";
import { esErrorNegocio } from "../ventas/ventas.errors.js";
import { esErrorNegocioDevolucion } from "./devoluciones.errors.js";
import {
  anularDevolucionCuerpoSchema,
  anularDevolucionParametrosSchema,
  consultarDevolucionSchema,
  consultarHistorialDevolucionesSchema,
  registrarDevolucionSchema,
} from "./devoluciones.schemas.js";
import {
  anularDevolucion,
  consultarDevolucion,
  consultarHistorialDevoluciones,
  registrarDevolucion,
} from "./devoluciones.service.js";

// --- FUNCIONES AUXILIARES ---

/** Incidencia de validacion de Zod reducida a lo que necesita la respuesta. */
type IncidenciaValidacion = {
  path: ReadonlyArray<PropertyKey>;
  message: string;
};

/**
 * Arma el cuerpo de la respuesta 400 por datos invalidos: un elemento por cada campo con error y el `codigo` legible por maquina.
 * Copia local de la de cambios, que no se exporta: se evita tocar ese modulo. Su extraccion a `shared` es deuda registrada.
 * @param mensaje Mensaje general (por ejemplo "Datos de devolución inválidos").
 * @param incidencias Incidencias reportadas por Zod.
 */
function construirRespuestaValidacion(mensaje: string, incidencias: ReadonlyArray<IncidenciaValidacion>) {
  return {
    exito: false,
    mensaje,
    errores: incidencias.map((incidencia) => ({
      campo: incidencia.path.join("."),
      mensaje: incidencia.message,
    })),
    codigo: "DATOS_INVALIDOS",
  };
}

/**
 * Responde un error de negocio con su codigo HTTP, su mensaje y su `codigo`.
 * Un error de negocio sin `codigo` (no deberia ocurrir en este modulo) se responde igual, sin el.
 * @returns `true` si el valor era un error de negocio y ya se respondio; `false` si hay que relanzarlo.
 */
function responderErrorNegocio(res: Response, errorCapturado: unknown): boolean {
  if (esErrorNegocioDevolucion(errorCapturado)) {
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

// --- HANDLERS ---

/**
 * Handler de `POST /api/devoluciones`: registra una devolucion con renglones (cambios y reembolsos).
 * Valida el body y delega en el service. No contiene reglas de negocio.
 * El usuario es el del token (`res.locals.sesion`, que deja `requerirRol`); un `idUsuario` en el body se ignora.
 * Respuestas: 201 si se registra; 400 con detalle por campo si el body es invalido o con mensaje si falla una regla de
 * datos (por ejemplo, lo entregado no cubre los cambios); 404 si la venta, un producto o el medio de pago no existen;
 * 409 si la venta esta anulada, pendiente de pago o fue fiada, se excede lo devolvible o lo pagado, no hay caja abierta,
 * no alcanza el stock de lo entregado o hay otras operaciones en curso sobre la misma venta.
 * Todo error de negocio o de validacion trae ademas `codigo`, legible por maquina.
 */
export async function postRegistrarDevolucion(req: Request, res: Response): Promise<void> {
  // En Express 5 un POST sin body deja `req.body` en undefined: se trata como objeto vacio para que los errores
  // salgan con el nombre de cada campo faltante
  const parseo = registrarDevolucionSchema.safeParse(req.body ?? {});
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de devolución inválidos", parseo.error.issues));
    return;
  }

  // La sesion ya fue verificada por requerirRol: aqui solo se lee para identificar al usuario
  const sesion = res.locals.sesion as SesionAutenticada;

  try {
    const resultado = await registrarDevolucion({ ...parseo.data, idUsuario: sesion.idUsuario });
    res.status(201).json(resultado);
  } catch (errorCapturado) {
    // Los errores de negocio (objetos puros) se traducen a su codigo HTTP;
    // cualquier otro valor (BD caida, bug) no pasa la guarda y sube a Express
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `GET /api/devoluciones`: historial paginado de devoluciones con filtros opcionales.
 * Valida la query y delega en el service. No contiene reglas de negocio ni exige caja abierta.
 * La sesion validada (cualquier rol permitido) la exige `requerirRol` en la ruta, no este handler.
 * Respuestas: 200 con la pagina (vacia si esta fuera de rango); 400 con detalle por parametro y `codigo` si la query es invalida.
 */
export async function getConsultarHistorialDevoluciones(req: Request, res: Response): Promise<void> {
  // Los query params llegan siempre como texto: el esquema los convierte de forma estricta
  const parseo = consultarHistorialDevolucionesSchema.safeParse(req.query);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }

  try {
    const resultado = await consultarHistorialDevoluciones(parseo.data);
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Los errores de negocio (objetos puros) se traducen; cualquier otro valor sube a Express
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `GET /api/devoluciones/:idCambio`: detalle de una devolucion con sus renglones.
 * Valida el parametro y delega en el service. No contiene reglas de negocio ni exige caja abierta.
 * La sesion validada (cualquier rol permitido) la exige `requerirRol` en la ruta, no este handler.
 * Respuestas: 200 con el documento; 400 con `codigo` si `idCambio` no es un entero valido; 404 `CAMBIO_NO_ENCONTRADO` si no existe.
 */
export async function getConsultarDevolucion(req: Request, res: Response): Promise<void> {
  // Los parametros de ruta llegan siempre como texto: el esquema los convierte de forma estricta
  const parseo = consultarDevolucionSchema.safeParse(req.params);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }

  try {
    const resultado = await consultarDevolucion(parseo.data);
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `POST /api/devoluciones/:idCambio/anulacion`: anula una devolucion con renglones y revierte su stock.
 * Valida el parametro de ruta y el body (el motivo es obligatorio) y delega en el service. No contiene reglas de negocio.
 * La sesion y el rol los exige `requerirRol` en la ruta, no este handler.
 * Quien anula es el usuario del token (`res.locals.sesion`); un `idUsuario` en el body se ignora.
 * Respuestas: 200 con el documento anulado (la misma forma que el detalle); 400 con detalle por campo si `idCambio` o el motivo
 * son invalidos (o el usuario del token esta inactivo); 403 si paso el plazo; 404 si el documento (o el usuario del token) no existe;
 * 409 si es un documento anterior a los renglones, ya esta anulado (o lo anulo otra operacion a la vez), movio dinero y no hay caja
 * abierta, no alcanza el stock para revertir o hay otras operaciones en curso. Todo error de negocio o de validacion de este
 * modulo trae ademas `codigo`.
 */
export async function postAnularDevolucion(req: Request, res: Response): Promise<void> {
  // El parametro de ruta llega como texto: el esquema lo convierte de forma estricta
  const parseoParametros = anularDevolucionParametrosSchema.safeParse(req.params);
  if (!parseoParametros.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseoParametros.error.issues));
    return;
  }

  // En Express 5 un POST sin body deja `req.body` en undefined: se trata como objeto vacio para que el error
  // salga con el campo "motivo" y no con un campo vacio. Un body que no es objeto (por ejemplo un arreglo) sigue dando 400
  const parseoCuerpo = anularDevolucionCuerpoSchema.safeParse(req.body ?? {});
  if (!parseoCuerpo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de anulación inválidos", parseoCuerpo.error.issues));
    return;
  }

  // La sesion ya fue verificada por requerirRol: aqui solo se lee para identificar a quien anula
  const sesion = res.locals.sesion as SesionAutenticada;

  try {
    const resultado = await anularDevolucion({ ...parseoParametros.data, ...parseoCuerpo.data, idUsuario: sesion.idUsuario });
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Los errores de negocio (objetos puros, incluido el 403 del plazo) se traducen; cualquier otro valor sube a Express
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}
