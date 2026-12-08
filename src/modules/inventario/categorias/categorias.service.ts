import { listarCategorias } from "./categorias.repository.js";
import type { ConsultarCategoriasResponse } from "./categorias.types.js";

// --- CONSULTA ---

/**
 * Consulta las categorías para los selectores del front (proveedores y filtro del catálogo).
 * @returns Todas las categorías, ordenadas por nombre.
 * @throws Los errores de Prisma (base caída), que terminan en 500.
 */
export async function consultarCategorias(): Promise<ConsultarCategoriasResponse> {
  return { exito: true, categorias: await listarCategorias() };
}
