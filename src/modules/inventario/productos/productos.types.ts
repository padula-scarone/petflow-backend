import type { z } from "zod";
import type { EstadoRegistro, FormatoVenta, MotivoBajaProducto, UnidadMedida } from "../../../generated/prisma/enums.js";
import type { consultarCatalogoSchema } from "./productos.schemas.js";

// --- ENTRADA ---

/** Query validada de `GET /api/productos/catalogo`, con los valores por defecto aplicados. */
export type ConsultarCatalogoInput = z.infer<typeof consultarCatalogoSchema>;

/** Filtro del catálogo ya traducido. Solo se incluye lo que filtra. */
export type FiltroCatalogo = {
  /** Texto contenido en el nombre. Nunca viene vacío. */
  busqueda?: string;
  idCategoria?: number;
  /** Ausente cuando se piden todos. */
  estado?: EstadoRegistro;
};

// --- DATOS ANIDADOS ---

/** Categoría de un producto. */
export type CategoriaDeProducto = {
  idCategoria: number;
  nombre: string;
};

/** Imagen de un producto. La ruta de almacenamiento no se expone. */
export type ImagenDeProducto = {
  idImagen: number;
  /** Dirección pública con la que se muestra. */
  url: string;
  esPrincipal: boolean;
};

/** Proveedor de un producto, reducido a lo que ven todos los roles (puede estar inactivo). */
export type ProveedorDeProducto = {
  idProveedor: number;
  razonSocial: string;
  estado: EstadoRegistro;
};

/** Motivo de la baja de un producto INACTIVO. Ambos nulos si la baja no tiene motivo registrado. */
export type DesactivacionProducto = {
  motivo: MotivoBajaProducto | null;
  detalle: string | null;
};

// --- DATOS LEÍDOS DE LA BASE ---

/** Datos de un producto que comparten el listado y el detalle. Los importes y las cantidades llegan como texto exacto. */
export type ProductoLeido = {
  idProducto: number;
  nombre: string;
  categoria: CategoriaDeProducto;
  unidadMedida: UnidadMedida;
  formatoVenta: FormatoVenta;
  precio: string;
  stockFisico: string;
  stockMinimo: string;
  estado: EstadoRegistro;
  codigoBarras: string | null;
  /** Dato de gestión: ausente cuando no se le pidió a la base. */
  costo?: string;
};

/** Elemento del listado tal como lo entrega el repository. */
export type ElementoLeido = ProductoLeido & {
  imagenPrincipal: string | null;
};

/** Producto completo tal como lo entrega el repository. */
export type DetalleLeido = ProductoLeido & {
  /** La principal primero. */
  imagenes: ImagenDeProducto[];
  /** Por razón social. */
  proveedores: ProveedorDeProducto[];
  /** Dato de gestión: ausente cuando no se le pidió a la base. */
  motivoBaja?: MotivoBajaProducto | null;
  /** Dato de gestión: ausente cuando no se le pidió a la base. */
  detalleBaja?: string | null;
};

/** Página del catálogo tal como la entrega el repository. */
export type PaginaCatalogo = {
  filas: ElementoLeido[];
  /** Total que cumple el filtro, sin paginar. */
  totalRegistros: number;
};

// --- RESPUESTA HTTP ---

/** Elemento del listado del catálogo. */
export type ElementoCatalogo = {
  idProducto: number;
  nombre: string;
  categoria: CategoriaDeProducto;
  /** Cómo se cuenta el stock. No confundir con `formatoVenta` (cómo se vende). */
  unidadMedida: UnidadMedida;
  formatoVenta: FormatoVenta;
  /** Precio de venta, texto con 2 decimales. */
  precio: string;
  /** Texto con 3 decimales. */
  stockFisico: string;
  /** Texto con 3 decimales. */
  stockMinimo: string;
  estado: EstadoRegistro;
  codigoBarras: string | null;
  imagenPrincipal: string | null;
  /** Texto con 2 decimales. Solo GERENTE y GESTOR_COMERCIAL: para el resto la clave no existe. */
  costo?: string;
};

/** Producto completo. */
export type DetalleProducto = ElementoCatalogo & {
  proveedores: ProveedorDeProducto[];
  imagenes: ImagenDeProducto[];
  /** Solo GERENTE y GESTOR_COMERCIAL, y solo si el producto está INACTIVO. */
  desactivacion?: DesactivacionProducto;
};

/** Respuesta de `GET /api/productos/catalogo`. Una página fuera de rango devuelve la lista vacía. */
export type ConsultarCatalogoResponse = {
  exito: true;
  productos: ElementoCatalogo[];
  paginacion: {
    pagina: number;
    cantidadPorPagina: number;
    totalRegistros: number;
    totalPaginas: number;
  };
};

/** Respuesta de `GET /api/productos/:idProducto`. */
export type ConsultarProductoResponse = {
  exito: true;
  producto: DetalleProducto;
};
