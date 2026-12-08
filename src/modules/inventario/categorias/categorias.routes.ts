import { Router } from "express";
import { requerirRol } from "../../auth/auth.middleware.js";
import { getConsultarCategorias } from "./categorias.controller.js";

// --- RUTAS ---

/** Router de categorías; se monta en `/api/categorias` desde `server.ts`. */
export const categoriasRouter = Router();

// GET /api/categorias: dato de referencia, solo lectura. Lo usan los tres roles (el Vendedor, para filtrar el catálogo)
categoriasRouter.get("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarCategorias);
