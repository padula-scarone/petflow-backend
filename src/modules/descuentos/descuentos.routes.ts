import { Router } from "express";
import { requerirRol } from "../auth/auth.middleware.js";
import { getConsultarDescuentos, patchActualizarDescuento, postRegistrarDescuento } from "./descuentos.controller.js";

// --- RUTAS ---

/** Router de descuentos; se monta en `/api/descuentos` desde `server.ts`. No hay `DELETE`. */
export const descuentosRouter = Router();

// Alta: nace ACTIVO
descuentosRouter.post("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postRegistrarDescuento);

// Catálogo, filtrable por estado y sin paginar
descuentosRouter.get("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarDescuentos);

// Edición, baja lógica y reactivación
descuentosRouter.patch(
  "/:idDescuento",
  requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"),
  patchActualizarDescuento,
);
