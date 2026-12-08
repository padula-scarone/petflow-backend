import { prisma } from "../../../shared/prisma.js";
import type { Categoria } from "./categorias.types.js";

// --- CONSULTAS ---

/**
 * Lee todas las categorías, ordenadas por nombre y, ante empate (el nombre no es único), por id.
 * @returns Las categorías; lista vacía si no hay ninguna.
 * @throws Los errores de Prisma (base caída), que terminan en 500.
 */
export async function listarCategorias(): Promise<Categoria[]> {
  return prisma.categoria.findMany({
    select: { idCategoria: true, nombre: true },
    orderBy: [{ nombre: "asc" }, { idCategoria: "asc" }],
  });
}
