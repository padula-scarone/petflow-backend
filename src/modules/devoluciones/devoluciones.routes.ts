import { Router } from "express";
import { requerirRol } from "../auth/auth.middleware.js";
import { postRegistrarDevolucion } from "./devoluciones.controller.js";

// --- RUTAS ---

/** Router del modulo de devoluciones con renglones; se monta en `/api/devoluciones` desde `server.ts`. */
export const devolucionesRouter = Router();

// POST /api/devoluciones: registrar una devolucion con renglones devueltos (cambio o reembolso) y entregados. Mismos roles que el cambio y el reembolso; exige caja abierta (CUB 1.4)
devolucionesRouter.post("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postRegistrarDevolucion);
