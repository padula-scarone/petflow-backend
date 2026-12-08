import { Prisma } from "../../../generated/prisma/client.js";
import { prisma } from "../../../shared/prisma.js";
import type { Marca, ResultadoGuardarMarca } from "./marcas.types.js";

// --- CONSTANTES ---

/** Columnas que se leen de una marca, para que una columna futura no se filtre sola a la respuesta. */
const SELECCION_MARCA = { idMarca: true, nombre: true, estado: true } satisfies Prisma.MarcaSelect;

// --- FUNCIONES AUXILIARES ---

/** Indica si un error es la violación de una restricción única (P2002). Se mira la forma, no la clase de Prisma. */
function esErrorUnicidadPrisma(valor: unknown): boolean {
  return typeof valor === "object" && valor !== null && "code" in valor && valor.code === "P2002";
}

// --- CONSULTAS ---

/**
 * Indica si ya hay una marca con ese nombre, sin distinguir mayúsculas (cuenta también las inactivas).
 * Es SQL a propósito: el `equals` con `mode: "insensitive"` de Prisma genera `ILIKE` sin escapar, así que
 * `%` y `_` actuarían como comodines y darían falsos duplicados. La expresión es la del índice único de la base.
 * @param nombre Nombre ya recortado.
 * @returns `true` si existe.
 * @throws Los errores de Prisma (base caída), que terminan en 500.
 */
export async function existeMarcaConNombre(nombre: string): Promise<boolean> {
  const filas = await prisma.$queryRaw<{ id_marca: number }[]>(Prisma.sql`
    SELECT id_marca FROM marcas WHERE lower(nombre) = lower(${nombre}::text) LIMIT 1
  `);
  return filas.length > 0;
}

/**
 * Lee las marcas ACTIVO, ordenadas por nombre (según la intercalación de la base) y por id.
 * @returns Las marcas; lista vacía si no hay ninguna.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function listarMarcasActivas(): Promise<Marca[]> {
  return prisma.marca.findMany({
    where: { estado: "ACTIVO" },
    select: SELECCION_MARCA,
    orderBy: [{ nombre: "asc" }, { idMarca: "asc" }],
  });
}

// --- ESCRITURA ---

/**
 * Crea una marca; nace ACTIVO por el valor por defecto de la columna.
 * @param nombre Nombre ya recortado.
 * @returns La marca creada, o `NOMBRE_DUPLICADO` si otra alta simultánea ganó la carrera.
 * @throws El error original de Prisma si no se debe a un nombre repetido.
 */
export async function crearMarca(nombre: string): Promise<ResultadoGuardarMarca> {
  try {
    const marca = await prisma.marca.create({ data: { nombre }, select: SELECCION_MARCA });
    return { tipo: "GUARDADA", marca };
  } catch (errorCapturado) {
    // Respaldo de la comprobación previa: dos pedidos pueden pasarla a la vez y chocar en el índice sobre lower(nombre),
    // que Prisma no modela. En vez de interpretar `meta`, se repite la búsqueda: solo es 409 si el nombre ya está
    if (esErrorUnicidadPrisma(errorCapturado) && (await existeMarcaConNombre(nombre))) {
      return { tipo: "NOMBRE_DUPLICADO" };
    }
    throw errorCapturado;
  }
}
