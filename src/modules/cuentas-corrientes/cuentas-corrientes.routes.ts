import { Router } from "express";
import { requerirRol } from "../auth/auth.middleware.js";
import {
  getConsultarCobro,
  getConsultarCobrosDeudor,
  getConsultarCuentasCorrientes,
  getConsultarEstadoCuenta,
  getConsultarFiadosSaldados,
  postAnularCobro,
  postRegistrarCobro,
} from "./cuentas-corrientes.controller.js";

// --- RUTAS ---

/** Router del módulo de cuentas corrientes; se monta en `/api/cuentas-corrientes` desde `server.ts`. Cinco lecturas, el cobro de fiados y su anulacion. */
export const cuentasCorrientesRouter = Router();

// GET /api/cuentas-corrientes: deudores con su saldo, paginado (por defecto solo los que deben). Requiere sesión validada; no exige caja abierta (CUB 1.5)
cuentasCorrientesRouter.get("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarCuentasCorrientes);

// GET /api/cuentas-corrientes/cobros/:idCobroDeudor: recibo de un cobro ya registrado. Requiere sesión validada; no exige caja abierta.
// Va ANTES de `/:idDeudor` a proposito. No chocan (`/:idDeudor` solo coincide con un segmento y esta ruta tiene dos), pero declarar
// primero la ruta con parte literal evita que un cambio futuro en las rutas con parametro la tape sin que nadie lo note
cuentasCorrientesRouter.get("/cobros/:idCobroDeudor", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarCobro);

// POST /api/cuentas-corrientes/cobros/:idCobroDeudor/anulacion: anular un cobro completo. Requiere sesión validada; exige que la
// caja DE ESE cobro siga abierta y que no hayan pasado 15 minutos (CUB 1.5 paso 6, RF-VENTAS-13 y 14)
cuentasCorrientesRouter.post(
  "/cobros/:idCobroDeudor/anulacion",
  requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"),
  postAnularCobro,
);

// GET /api/cuentas-corrientes/:idDeudor/fiados-saldados: fiados ya saldados de un deudor, paginados. Requiere sesión validada; no exige caja abierta.
// Misma cautela que `/cobros/:idCobroDeudor`: tiene dos segmentos y `/:idDeudor` uno solo, así que no chocan, pero va ANTES de
// `/:idDeudor` para que un cambio futuro en las rutas con parámetro no la tape sin que nadie lo note
cuentasCorrientesRouter.get("/:idDeudor/fiados-saldados", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarFiadosSaldados);

// GET /api/cuentas-corrientes/:idDeudor/cobros: cobros de un deudor, activos y anulados, paginados. Requiere sesión validada; no exige caja abierta.
// Va DESPUES de `/cobros/:idCobroDeudor` a proposito: el unico camino que coincide con las dos es `/cobros/cobros`, que asi sigue
// respondiendo como antes (400 del recibo por `idCobroDeudor` invalido)
cuentasCorrientesRouter.get("/:idDeudor/cobros", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarCobrosDeudor);

// GET /api/cuentas-corrientes/:idDeudor: estado de cuenta de un deudor (sus fiados pendientes y el saldo). Requiere sesión validada; no exige caja abierta
cuentasCorrientesRouter.get("/:idDeudor", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarEstadoCuenta);

// POST /api/cuentas-corrientes/:idDeudor/cobros: cobrar uno o varios fiados del deudor (pagos parciales, varios medios, recibo consolidado).
// Requiere sesión validada y caja abierta (CUB 1.5 paso 6, RF-VENTAS-13)
cuentasCorrientesRouter.post("/:idDeudor/cobros", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postRegistrarCobro);
