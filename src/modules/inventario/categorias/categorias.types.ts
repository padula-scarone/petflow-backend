// --- DATOS ---

/** Categoría de producto como dato de referencia. La tabla no tiene estado: todas están vigentes. */
export type Categoria = {
  idCategoria: number;
  nombre: string;
};

// --- RESPUESTA HTTP ---

/** Cuerpo de la respuesta 200 de `GET /api/categorias`. */
export type ConsultarCategoriasResponse = {
  exito: true;
  categorias: Categoria[];
};
