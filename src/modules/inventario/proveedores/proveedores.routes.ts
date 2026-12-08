import { Router } from "express";
import { requerirRol } from "../../auth/auth.middleware.js";
import {
  getConsultarProveedor,
  getConsultarProveedores,
  postDesactivarProveedor,
  postReactivarProveedor,
  postRegistrarProveedor,
  putActualizarProveedor,
} from "./proveedores.controller.js";

// --- RUTAS ---

/** Router de proveedores; se monta en `/api/proveedores` desde `server.ts`. No hay `DELETE`. */
export const proveedoresRouter = Router();

// Alta (también la usará el atajo "crear proveedor" del alta de producto)
proveedoresRouter.post("/", requerirRol("GESTOR_COMERCIAL", "GERENTE"), postRegistrarProveedor);

// Listado paginado con búsqueda por razón social y filtro por estado
proveedoresRouter.get("/", requerirRol("GESTOR_COMERCIAL", "GERENTE"), getConsultarProveedores);

// Detalle
proveedoresRouter.get("/:idProveedor", requerirRol("GESTOR_COMERCIAL", "GERENTE"), getConsultarProveedor);

// Edición de datos, rubros y marcas
proveedoresRouter.put("/:idProveedor", requerirRol("GESTOR_COMERCIAL", "GERENTE"), putActualizarProveedor);

// Baja lógica y reactivación, como subrecursos de acción (igual que la anulación de ventas)
proveedoresRouter.post(
  "/:idProveedor/desactivacion",
  requerirRol("GESTOR_COMERCIAL", "GERENTE"),
  postDesactivarProveedor,
);
proveedoresRouter.post(
  "/:idProveedor/reactivacion",
  requerirRol("GESTOR_COMERCIAL", "GERENTE"),
  postReactivarProveedor,
);
