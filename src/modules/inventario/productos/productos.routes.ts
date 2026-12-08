import { Router } from "express";
import { requerirRol } from "../../auth/auth.middleware.js";
import { getConsultarCatalogo, getConsultarProducto } from "./productos.controller.js";

// --- RUTAS ---

/**
 * Router del catálogo de productos; se monta en `/api/productos` desde `server.ts`, DESPUÉS de `inventarioRouter`:
 * así `/` y `/sugerencias` (que usa Ventas) se atienden antes de que `/:idProducto` pueda capturarlos.
 */
export const productosRouter = Router();

// Listado del catálogo. Va antes que `/:idProducto` para que "catalogo" no se lea como un id
productosRouter.get("/catalogo", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarCatalogo);

// Detalle. Todos los roles consultan; qué campos recibe cada uno lo decide el service
productosRouter.get("/:idProducto", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarProducto);
