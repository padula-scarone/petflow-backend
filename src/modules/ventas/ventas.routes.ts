import { Router } from "express";
import { requerirRol } from "../auth/auth.middleware.js";
import {
  getConsultarHistorial,
  getConsultarResumenEnvios,
  getConsultarVenta,
  patchMarcarEntrega,
  postAnularVenta,
  postLiquidarFiado,
  postRegistrarVenta,
} from "./ventas.controller.js";

// --- RUTAS ---

/** Router del módulo de ventas; se monta en `/api/ventas` desde `server.ts`. */
export const ventasRouter = Router();

// POST /api/ventas: registrar una venta (cobrada o fiado). Requiere sesión validada (CUB 1.1)
ventasRouter.post("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postRegistrarVenta);

// GET /api/ventas: historial paginado con filtros (fecha, producto, estado, origen, modalidad y estado de entrega, medio de pago, deudor y comprobante). Requiere sesión validada (CUB 1.2)
ventasRouter.get("/", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarHistorial);

// GET /api/ventas/envios/resumen: conteos de envíos (pendientes, atrasados, para hoy y mañana, entregados). Requiere sesión validada.
// Las rutas fijas van antes que las de parámetro (`/:idVenta`); no chocan igual porque esta tiene dos segmentos
ventasRouter.get("/envios/resumen", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarResumenEnvios);

// GET /api/ventas/:idVenta: detalle de una venta con ítems y pagos. Requiere sesión validada; no exige caja abierta
ventasRouter.get("/:idVenta", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), getConsultarVenta);

// PATCH /api/ventas/:idVenta/entrega: marcar un envío como entregado o quitar la marca. Requiere sesión validada; no exige caja abierta
ventasRouter.patch("/:idVenta/entrega", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), patchMarcarEntrega);

// POST /api/ventas/:idVenta/cobro: liquidar un fiado (cobro total, sin límite de tiempo). Requiere sesión validada y caja abierta (CUB 1.2)
ventasRouter.post("/:idVenta/cobro", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postLiquidarFiado);

// POST /api/ventas/:idVenta/anulacion: anular una venta (baja) dentro de 15 min, con reposicion de stock y auditoria. El body exige el motivo. Requiere sesion validada (CUB 1.2)
ventasRouter.post("/:idVenta/anulacion", requerirRol("VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"), postAnularVenta);
