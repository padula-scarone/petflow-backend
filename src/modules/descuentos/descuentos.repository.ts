import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";
import { PORCENTAJE_DESCUENTO_DECIMALES } from "./descuentos.schemas.js";
import type {
  CambiosDescuento,
  DatosDescuento,
  DescuentoLeido,
  FiltroDescuentos,
  ResultadoGuardarDescuento,
} from "./descuentos.types.js";

// --- CONSTANTES ---

/** Columnas que se leen de un descuento, para que una columna futura no se filtre sola a la respuesta. */
const SELECCION_DESCUENTO = {
  idDescuento: true,
  nombre: true,
  porcentaje: true,
  estado: true,
} satisfies Prisma.DescuentoSelect;

// --- FUNCIONES AUXILIARES ---

/** Indica si un error es la violación de una restricción única (P2002). Se mira la forma, no la clase de Prisma. */
function esErrorUnicidadPrisma(valor: unknown): boolean {
  return typeof valor === "object" && valor !== null && "code" in valor && valor.code === "P2002";
}

/**
 * Traduce el fallo de un guardado. Respalda la comprobación previa del service: dos pedidos simultáneos pueden pasarla
 * y chocar en el índice sobre lower(nombre), que Prisma no modela. En vez de interpretar `meta`, se repite la
 * búsqueda: solo es 409 si el nombre ya está.
 * @throws El error original si no es de unicidad o si el nombre no está tomado.
 */
async function resolverConflictoNombre(
  errorCapturado: unknown,
  nombre: string | undefined,
  idDescuentoExcluido?: number,
): Promise<ResultadoGuardarDescuento> {
  if (
    nombre !== undefined &&
    esErrorUnicidadPrisma(errorCapturado) &&
    (await existeDescuentoConNombre(nombre, idDescuentoExcluido))
  ) {
    return { tipo: "NOMBRE_DUPLICADO" };
  }
  throw errorCapturado;
}

// --- CONSULTAS ---

/**
 * Indica si otro descuento ya tiene ese nombre, sin distinguir mayúsculas (cuenta también los inactivos).
 * Es SQL a propósito: el `equals` con `mode: "insensitive"` de Prisma genera `ILIKE` sin escapar, así que
 * `%` y `_` actuarían como comodines y darían falsos duplicados. La expresión es la del índice único de la base.
 * @param nombre Nombre ya recortado.
 * @param idDescuentoExcluido Descuento que se está editando: su propio nombre no es un duplicado.
 * @returns `true` si existe.
 * @throws Los errores de Prisma (base caída), que terminan en 500.
 */
export async function existeDescuentoConNombre(nombre: string, idDescuentoExcluido?: number): Promise<boolean> {
  const exclusion =
    idDescuentoExcluido === undefined ? Prisma.empty : Prisma.sql`AND id_descuento <> ${idDescuentoExcluido}`;
  const filas = await prisma.$queryRaw<{ id_descuento: number }[]>(Prisma.sql`
    SELECT id_descuento FROM descuentos WHERE lower(nombre) = lower(${nombre}::text) ${exclusion} LIMIT 1
  `);
  return filas.length > 0;
}

/**
 * Lee los descuentos, ordenados por nombre (según la intercalación de la base) y por id.
 * @param filtro Filtro ya traducido; sin `estado` trae todos.
 * @returns Los descuentos; lista vacía si no hay ninguno.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function listarDescuentos(filtro: FiltroDescuentos): Promise<DescuentoLeido[]> {
  return prisma.descuento.findMany({
    where: filtro,
    select: SELECCION_DESCUENTO,
    orderBy: [{ nombre: "asc" }, { idDescuento: "asc" }],
  });
}

/**
 * Lee un descuento en cualquier estado.
 * @param idDescuento Id buscado.
 * @returns El descuento, o `null` si no existe.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarDescuentoPorId(idDescuento: number): Promise<DescuentoLeido | null> {
  return prisma.descuento.findUnique({ where: { idDescuento }, select: SELECCION_DESCUENTO });
}

// --- ESCRITURA ---

/**
 * Crea un descuento; nace ACTIVO por el valor por defecto de la columna.
 * @param datos Datos ya validados.
 * @returns El descuento creado, o `NOMBRE_DUPLICADO` si otra alta simultánea ganó la carrera.
 * @throws El error original de Prisma si no se debe a un nombre repetido.
 */
export async function crearDescuento(datos: DatosDescuento): Promise<ResultadoGuardarDescuento> {
  try {
    const descuento = await prisma.descuento.create({
      data: { nombre: datos.nombre, porcentaje: datos.porcentaje.toFixed(PORCENTAJE_DESCUENTO_DECIMALES) },
      select: SELECCION_DESCUENTO,
    });
    return { tipo: "GUARDADO", descuento };
  } catch (errorCapturado) {
    return resolverConflictoNombre(errorCapturado, datos.nombre);
  }
}

/**
 * Modifica un descuento existente. Es una sola sentencia sobre `descuentos`: no toca ninguna venta.
 * @param idDescuento Descuento existente (no hay borrado, así que no desaparece).
 * @param cambios Campos a modificar; los ausentes no se tocan.
 * @returns El descuento actualizado, o `NOMBRE_DUPLICADO` si otro pedido simultáneo tomó el nombre.
 * @throws El error original de Prisma en cualquier otro fallo.
 */
export async function actualizarDescuentoPorId(
  idDescuento: number,
  cambios: CambiosDescuento,
): Promise<ResultadoGuardarDescuento> {
  try {
    const descuento = await prisma.descuento.update({
      where: { idDescuento },
      // Solo se incluye lo que llegó, así lo demás queda como estaba (`exactOptionalPropertyTypes` no admite undefined)
      data: {
        ...(cambios.nombre !== undefined && { nombre: cambios.nombre }),
        ...(cambios.porcentaje !== undefined && {
          porcentaje: cambios.porcentaje.toFixed(PORCENTAJE_DESCUENTO_DECIMALES),
        }),
        ...(cambios.estado !== undefined && { estado: cambios.estado }),
      },
      select: SELECCION_DESCUENTO,
    });
    return { tipo: "GUARDADO", descuento };
  } catch (errorCapturado) {
    return resolverConflictoNombre(errorCapturado, cambios.nombre, idDescuento);
  }
}
