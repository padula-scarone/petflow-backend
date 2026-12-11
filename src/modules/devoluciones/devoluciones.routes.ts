import { Router } from "express";
import { requerirRol } from "../auth/auth.middleware.js";
import {
  getConsultarDevolucion,
  getConsultarHistorialDevoluciones,
  postAnularDevolucion,
  postRegistrarDevolucion,
} from "./devoluciones.controller.js";

// --- RUTAS ---

/** Router del modulo de devoluciones con renglones; se monta en `/api/devoluciones` desde `server.ts`. */
export const devolucionesRouter = Router();

// POST /api/devoluciones: registrar una devolucion con renglones devueltos (cambio o reembolso) y entregados. Mismos roles que el cambio y el reembolso; exige caja abierta (CUB 1.4)
devolucionesRouter.post("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postRegistrarDevolucion);

// GET /api/devoluciones: historial paginado con filtros (fecha, venta, estado, tipo). Mismos roles que el historial de cambios; no exige caja abierta
devolucionesRouter.get("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarHistorialDevoluciones);

// GET /api/devoluciones/:idCambio: detalle de una devolucion con sus renglones devueltos y entregados. No exige caja abierta
devolucionesRouter.get("/:idCambio", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarDevolucion);

// POST /api/devoluciones/:idCambio/anulacion: anula una devolucion con renglones (pasa a ANULADO con su auditoria y revierte el stock). Mismos roles que la anulacion de cambios; exige caja abierta solo si el saldo neto no es cero
devolucionesRouter.post("/:idCambio/anulacion", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postAnularDevolucion);
