import { Router } from "express";
import { requerirRol } from "../../auth/auth.middleware.js";
import { getConsultarMarcas, postRegistrarMarca } from "./marcas.controller.js";

// --- RUTAS ---

/** Router de marcas; se monta en `/api/marcas` desde `server.ts`. No hay edición ni baja. */
export const marcasRouter = Router();

// POST /api/marcas: alta desde el formulario del proveedor ("Agregar marca")
marcasRouter.post("/", requerirRol("GESTOR_COMERCIAL", "GERENTE"), postRegistrarMarca);

// GET /api/marcas: marcas activas para el selector
marcasRouter.get("/", requerirRol("GESTOR_COMERCIAL", "GERENTE"), getConsultarMarcas);
