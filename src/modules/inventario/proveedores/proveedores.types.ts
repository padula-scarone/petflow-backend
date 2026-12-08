import type { z } from "zod";
import type { EstadoRegistro } from "../../../generated/prisma/enums.js";
import type { consultarProveedoresSchema, datosProveedorSchema } from "./proveedores.schemas.js";

// --- ENTRADA ---

/** Datos de un proveedor ya validados y normalizados. Las listas omitidas quedan `undefined`. */
export type DatosProveedor = z.infer<typeof datosProveedorSchema>;

/** Query validada de `GET /api/proveedores`, con los valores por defecto aplicados. */
export type ConsultarProveedoresInput = z.infer<typeof consultarProveedoresSchema>;

// --- DATOS DE LA BASE ---

/** Rubro de un proveedor: una categoría de producto. */
export type CategoriaDeProveedor = {
  idCategoria: number;
  nombre: string;
};

/** Marca que comercializa un proveedor (puede estar inactiva si se la dio de baja después de vincularla). */
export type MarcaDeProveedor = {
  idMarca: number;
  nombre: string;
};

/** Marca pedida en el alta o la edición, reducida a lo que decide si se puede vincular. */
export type MarcaReferenciada = {
  idMarca: number;
  estado: EstadoRegistro;
};

/** Elemento del listado de proveedores. */
export type ProveedorResumido = {
  idProveedor: number;
  razonSocial: string;
  /** Solo dígitos, de 11 a 15, con código de país. */
  telefono: string;
  estado: EstadoRegistro;
  categorias: CategoriaDeProveedor[];
  marcas: MarcaDeProveedor[];
};

/** Todos los datos de un proveedor. */
export type ProveedorDetalle = ProveedorResumido & {
  personaContacto: string | null;
  email: string | null;
};

/** Filtro del listado ya traducido. Solo se incluye lo que filtra. */
export type FiltroProveedores = {
  /** Texto contenido en la razón social. Nunca viene vacío. */
  busqueda?: string;
  /** Ausente cuando se piden todos. */
  estado?: EstadoRegistro;
};

/** Página de proveedores tal como la devuelve el repository. */
export type PaginaProveedores = {
  filas: ProveedorResumido[];
  /** Total que cumple el filtro, sin paginar. */
  totalRegistros: number;
};

/**
 * Resultado de crear o editar un proveedor en el repository.
 * La razón social repetida es un resultado esperado (pedidos simultáneos) y no una excepción.
 */
export type ResultadoGuardarProveedor =
  | { tipo: "GUARDADO"; idProveedor: number }
  | { tipo: "RAZON_SOCIAL_DUPLICADA" };

// --- RESPUESTA HTTP ---

/** Respuesta del alta (201), la edición, la desactivación y la reactivación (200). */
export type GuardarProveedorResponse = {
  exito: true;
  mensaje: string;
  proveedor: ProveedorDetalle;
};

/** Respuesta de `GET /api/proveedores/:idProveedor`. */
export type ConsultarProveedorResponse = {
  exito: true;
  proveedor: ProveedorDetalle;
};

/** Respuesta de `GET /api/proveedores`. Una página fuera de rango devuelve la lista vacía. */
export type ConsultarProveedoresResponse = {
  exito: true;
  proveedores: ProveedorResumido[];
  paginacion: {
    pagina: number;
    cantidadPorPagina: number;
    totalRegistros: number;
    totalPaginas: number;
  };
};
