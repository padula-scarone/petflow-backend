import type { Request, Response } from "express";
import type { SesionAutenticada } from "../auth/auth.types.js";
import { esErrorNegocio, esErrorNegocioConCodigo } from "./ventas.errors.js";
import {
  anularVentaCuerpoSchema,
  anularVentaParametrosSchema,
  consultarHistorialSchema,
  consultarResumenEnviosSchema,
  consultarVentaSchema,
  liquidarFiadoParametrosSchema,
  liquidarFiadoSchema,
  marcarEntregaCuerpoSchema,
  marcarEntregaParametrosSchema,
  registrarVentaSchema,
} from "./ventas.schemas.js";
import {
  anularVenta,
  consultarHistorial,
  consultarResumenEnvios,
  consultarVenta,
  liquidarFiado,
  marcarEntrega,
  registrarVenta,
} from "./ventas.service.js";

// --- FUNCIONES AUXILIARES ---

/** Incidencia de validación de Zod reducida a lo que necesita la respuesta. */
type IncidenciaValidacion = {
  path: ReadonlyArray<PropertyKey>;
  message: string;
};

/**
 * Arma el cuerpo de la respuesta 400 por datos inválidos: un elemento por cada campo con error.
 * Se centraliza para que todos los endpoints del módulo respondan con el mismo formato.
 * @param mensaje Mensaje general (por ejemplo "Datos de venta inválidos").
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
  };
}

/**
 * Responde un error de negocio con su código HTTP y su mensaje.
 * Solo los errores que traen `codigo` lo suman: el de un deudor inexistente (`DEUDOR_NO_ENCONTRADO`, en el alta),
 * los de un descuento del catálogo (`DESCUENTO_NO_ENCONTRADO` y `DESCUENTO_INACTIVO`, en el alta),
 * el de un fiado con cobros (`FIADO_CON_COBROS`, en Liquidar Fiado), en la anulación `PLAZO_VENCIDO`,
 * `VENTA_CON_CAMBIOS` y `CAJA_DEL_COBRO_CERRADA`, y en la marca de entrega `VENTA_SIN_ENVIO` y `VENTA_ANULADA`. Todos los demás mantienen el formato de siempre
 * `{ exito: false, mensaje }`, sin `codigo`.
 * @returns `true` si el valor era un error de negocio y ya se respondió; `false` si hay que relanzarlo.
 */
function responderErrorNegocio(res: Response, errorCapturado: unknown): boolean {
  if (esErrorNegocioConCodigo(errorCapturado)) {
    res.status(errorCapturado.status).json({
      exito: false,
      mensaje: errorCapturado.mensaje,
      codigo: errorCapturado.codigo,
    });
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
 * Handler de `POST /api/ventas`.
 * Valida el body y delega en el service. No contiene reglas de negocio.
 * El vendedor es el usuario del token (`res.locals.sesion`, que deja `requerirRol`); un `idUsuario` en el body se ignora.
 * Respuestas: 201 si se registra (con el `deudor` y la `fechaEstimadaPago` si es un fiado); 400 con detalle por campo si el body es inválido
 * (incluidos una fecha estimada en una venta de contado, un envío sin fecha de entrega y un retiro con fecha u horario);
 * el código del error de negocio (400/404/409) si falla una regla de negocio; el 404 de un deudor inexistente y los errores
 * de un descuento del catálogo (404 inexistente, 400 inactivo) suman `codigo`.
 */
export async function postRegistrarVenta(req: Request, res: Response): Promise<void> {
  // safeParse no lanza: permite responder el detalle de cada campo inválido
  const parseo = registrarVentaSchema.safeParse(req.body);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de venta inválidos", parseo.error.issues));
    return;
  }

  // La sesión ya fue verificada por requerirRol: aquí solo se lee para identificar al vendedor
  const sesion = res.locals.sesion as SesionAutenticada;

  try {
    const resultado = await registrarVenta({ ...parseo.data, idUsuario: sesion.idUsuario });
    res.status(201).json(resultado);
  } catch (errorCapturado) {
    // Los errores de negocio (objetos puros) se traducen a su código HTTP;
    // cualquier otro valor (BD caída, bug) no pasa la guarda y sube a Express
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `GET /api/ventas`: lista paginada del historial con filtros opcionales.
 * Valida la query y delega en el service. No contiene reglas de negocio ni exige caja abierta.
 * La sesión validada (cualquier rol) la exige `requerirRol` en la ruta, no este handler.
 * Filtros opcionales (AND entre sí): fechas, producto, estado, `origen`, `fechaEntregaDesde`/`fechaEntregaHasta`, `tipoEnvio` y `textoEnvio` (limitan a envíos no anulados), `medioPago` (id de un medio con un único pago, o `MIXTO` para más de un pago), `textoCliente` y `numeroComprobante`.
 * Con `incluirDatosEnvio=true` (solo junto con `modalidadEntrega=ENVIO` o `estadoEntrega`) cada venta suma los datos personales del envío y `items`.
 * Respuestas: 200 con la página (vacía si está fuera de rango) y la hora del servidor; 400 con detalle por parámetro si la query es inválida.
 */
export async function getConsultarHistorial(req: Request, res: Response): Promise<void> {
  // Los query params llegan siempre como texto: el esquema los convierte de forma estricta
  const parseo = consultarHistorialSchema.safeParse(req.query);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }

  try {
    const resultado = await consultarHistorial(parseo.data);
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Igual que en el alta: los errores de negocio se traducen y cualquier otro valor sube a Express
    if (esErrorNegocio(errorCapturado)) {
      res.status(errorCapturado.status).json({ exito: false, mensaje: errorCapturado.mensaje });
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `GET /api/ventas/envios/resumen`: conteos de los envíos no anulados (pendientes, atrasados, para hoy, para
 * mañana y entregados), con `tipoEnvio` opcional. No contiene reglas de negocio ni exige caja abierta; la sesión y el rol
 * (los mismos del historial) los exige `requerirRol` en la ruta.
 * Respuestas: 200 `{ exito, pendientes, atrasados, paraHoy, paraManana, entregados }`; 400 con detalle por parámetro si la query es inválida.
 */
export async function getConsultarResumenEnvios(req: Request, res: Response): Promise<void> {
  const parseo = consultarResumenEnviosSchema.safeParse(req.query);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de consulta inválidos", parseo.error.issues));
    return;
  }

  try {
    const resultado = await consultarResumenEnvios(parseo.data);
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Igual que en el historial: los errores de negocio se traducen y cualquier otro valor sube a Express
    if (esErrorNegocio(errorCapturado)) {
      res.status(errorCapturado.status).json({ exito: false, mensaje: errorCapturado.mensaje });
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `GET /api/ventas/:idVenta`: detalle de una venta con sus ítems y pagos.
 * Valida el parámetro de ruta y delega en el service. No contiene reglas de negocio ni exige caja abierta.
 * La sesión y el rol los exige `requerirRol` en la ruta, no este handler.
 * Respuestas: 200 con la venta y la hora del servidor; 400 con detalle por parámetro si `idVenta` es inválido; 404 si la venta no existe.
 */
export async function getConsultarVenta(req: Request, res: Response): Promise<void> {
  // El parámetro de ruta llega como texto: el esquema lo convierte de forma estricta
  const parseo = consultarVentaSchema.safeParse(req.params);
  if (!parseo.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseo.error.issues));
    return;
  }

  try {
    const resultado = await consultarVenta(parseo.data);
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Igual que en los otros handlers: el 404 de negocio se traduce y cualquier otro valor sube a Express
    if (esErrorNegocio(errorCapturado)) {
      res.status(errorCapturado.status).json({ exito: false, mensaje: errorCapturado.mensaje });
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `PATCH /api/ventas/:idVenta/entrega`: marca un envío como entregado o quita la marca.
 * Valida el parámetro de ruta y el body, y delega en el service. No contiene reglas de negocio ni exige caja abierta.
 * La sesión y el rol los exige `requerirRol` en la ruta. Quien marca es el usuario del token; un `idUsuario` en el body
 * se ignora.
 * Respuestas: 200 `{ exito, mensaje, idVenta, fechaHoraEntregado }`; 400 con detalle por campo si el id o el body son
 * inválidos; 404 si la venta no existe; 409 si es con retiro (`codigo` `VENTA_SIN_ENVIO`) o está anulada (`VENTA_ANULADA`).
 */
export async function patchMarcarEntrega(req: Request, res: Response): Promise<void> {
  const parseoParametros = marcarEntregaParametrosSchema.safeParse(req.params);
  if (!parseoParametros.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseoParametros.error.issues));
    return;
  }

  // Sin body, `req.body` queda en undefined: se trata como objeto vacío para que el error salga en el campo "entregado"
  const parseoCuerpo = marcarEntregaCuerpoSchema.safeParse(req.body ?? {});
  if (!parseoCuerpo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de entrega inválidos", parseoCuerpo.error.issues));
    return;
  }

  const sesion = res.locals.sesion as SesionAutenticada;

  try {
    const resultado = await marcarEntrega({ ...parseoParametros.data, ...parseoCuerpo.data, idUsuario: sesion.idUsuario });
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `POST /api/ventas/:idVenta/cobro`: cobra un fiado (liquidar fiado).
 * Valida el parámetro de ruta y el body, y delega en el service. No contiene reglas de negocio.
 * La sesión y el rol los exige `requerirRol` en la ruta, no este handler.
 * Respuestas: 200 si se cobra; 400 con detalle por campo si los datos son inválidos o falla una regla de negocio;
 * 404 si la venta no existe; 409 si no está pendiente de pago, no hay caja abierta, hubo un doble cobro o el fiado ya tiene
 * cobros parciales (este último con `codigo` `FIADO_CON_COBROS`).
 */
export async function postLiquidarFiado(req: Request, res: Response): Promise<void> {
  // El parámetro de ruta llega como texto: el esquema lo convierte de forma estricta
  const parseoParametros = liquidarFiadoParametrosSchema.safeParse(req.params);
  if (!parseoParametros.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseoParametros.error.issues));
    return;
  }

  const parseoCuerpo = liquidarFiadoSchema.safeParse(req.body);
  if (!parseoCuerpo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de cobro inválidos", parseoCuerpo.error.issues));
    return;
  }

  try {
    const resultado = await liquidarFiado({ ...parseoParametros.data, ...parseoCuerpo.data });
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Igual que en los otros handlers: los errores de negocio se traducen (el de un fiado con cobros suma `codigo`)
    // y cualquier otro valor sube a Express
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}

/**
 * Handler de `POST /api/ventas/:idVenta/anulacion`: anula una venta, repone su stock y revierte la parte de los cobros
 * de deudor aplicada a ella (baja de venta).
 * Valida el parámetro de ruta y el body (el motivo es obligatorio) y delega en el service. No contiene reglas de negocio.
 * La sesión y el rol los exige `requerirRol` en la ruta, no este handler.
 * Quien anula es el usuario del token (`res.locals.sesion`); un `idUsuario` en el body se ignora.
 * Respuestas, en el orden en que se evalúan: 400 con detalle por campo si `idVenta` o el motivo son inválidos; 404 si la
 * venta no existe; 409 si ya está anulada; 403 si venció la ventana de tiempo (`codigo` `PLAZO_VENCIDO`); 409 si tiene
 * devoluciones activas (`codigo` `VENTA_CON_CAMBIOS`), si la caja de uno de sus cobros está cerrada (`codigo`
 * `CAJA_DEL_COBRO_CERRADA`) o si se cobró con `pagos_venta` y no hay caja abierta. También 409 si cambió de estado
 * durante el proceso o había otra operación en curso. 200 si se anula, con `cobrosRevertidos`.
 */
export async function postAnularVenta(req: Request, res: Response): Promise<void> {
  // El parámetro de ruta llega como texto: el esquema lo convierte de forma estricta
  const parseoParametros = anularVentaParametrosSchema.safeParse(req.params);
  if (!parseoParametros.success) {
    res.status(400).json(construirRespuestaValidacion("Parámetros de ruta inválidos", parseoParametros.error.issues));
    return;
  }

  // En Express 5 un POST sin body deja `req.body` en undefined: se trata como objeto vacío para que el error
  // salga con el campo "motivo" y no con un campo vacío. Un body que no es objeto (por ejemplo un arreglo) sigue dando 400
  const parseoCuerpo = anularVentaCuerpoSchema.safeParse(req.body ?? {});
  if (!parseoCuerpo.success) {
    res.status(400).json(construirRespuestaValidacion("Datos de anulación inválidos", parseoCuerpo.error.issues));
    return;
  }

  // La sesión ya fue verificada por requerirRol: aquí solo se lee para identificar a quien anula
  const sesion = res.locals.sesion as SesionAutenticada;

  try {
    const resultado = await anularVenta({ ...parseoParametros.data, ...parseoCuerpo.data, idUsuario: sesion.idUsuario });
    res.status(200).json(resultado);
  } catch (errorCapturado) {
    // Igual que en los otros handlers: los errores de negocio se traducen (incluido el 403 de ventana vencida, con su
    // `codigo`) y cualquier otro valor sube a Express
    if (responderErrorNegocio(res, errorCapturado)) {
      return;
    }
    throw errorCapturado;
  }
}
