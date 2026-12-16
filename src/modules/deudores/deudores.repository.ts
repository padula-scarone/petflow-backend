import { Prisma } from "../../generated/prisma/client.js";
import { LIMITES_TRANSACCION_LECTURA } from "../../shared/limites-transaccion.js";
import { prisma } from "../../shared/prisma.js";
import type {
  DatosDeudor,
  Deudor,
  FilaSqlDeudor,
  FilaSqlTotalDeudores,
  FiltroDeudores,
  PaginaDeudores,
  ResultadoGuardarDeudor,
} from "./deudores.types.js";

// --- CONSTANTES ---

/** Columnas que se leen de un deudor: las cuatro que devuelve la API, para que una columna futura no se filtre sola. */
const SELECCION_DEUDOR = {
  idDeudor: true,
  nombreCompleto: true,
  telefono: true,
  dni: true,
} satisfies Prisma.DeudorSelect;

// --- FUNCIONES AUXILIARES ---

/**
 * Indica si un error capturado es la violación de una restricción única de Prisma (P2002).
 * Se verifica la forma del error y no su clase: en `catch` el valor llega como `unknown` y no se importan clases de Prisma.
 * En esta tabla la única restricción única además de la clave primaria es el DNI, así que P2002 significa DNI repetido.
 */
function esErrorUnicidadPrisma(valor: unknown): boolean {
  return typeof valor === "object" && valor !== null && "code" in valor && valor.code === "P2002";
}

/**
 * Resuelve el fallo de un guardado: si fue por DNI repetido, relee al deudor que lo tiene y lo informa como resultado.
 * La relectura es una consulta nueva y va fuera de cualquier transacción: en PostgreSQL un error de unicidad
 * deja abortada la transacción en curso y toda consulta posterior dentro de ella fallaría.
 * @param errorCapturado Error del `create` o `update`.
 * @param dni DNI que se intentaba guardar.
 * @throws El error original si no es de unicidad o si el deudor que causó el conflicto ya no se encuentra.
 */
async function resolverConflictoDni(errorCapturado: unknown, dni: string): Promise<ResultadoGuardarDeudor> {
  if (!esErrorUnicidadPrisma(errorCapturado)) {
    throw errorCapturado;
  }
  const deudorExistente = await buscarDeudorPorDni(dni);
  if (deudorExistente === null) {
    throw errorCapturado;
  }
  return { tipo: "DNI_DUPLICADO", deudorExistente };
}

// --- LECTURA DE UN DEUDOR ---

/**
 * Busca un deudor por su DNI (único).
 * @returns El deudor, o `null` si ningún deudor tiene ese DNI.
 */
export async function buscarDeudorPorDni(dni: string): Promise<Deudor | null> {
  return prisma.deudor.findUnique({ where: { dni }, select: SELECCION_DEUDOR });
}

/**
 * Busca un deudor por su id.
 * @returns El deudor, o `null` si no existe.
 */
export async function buscarDeudorPorId(idDeudor: number): Promise<Deudor | null> {
  return prisma.deudor.findUnique({ where: { idDeudor }, select: SELECCION_DEUDOR });
}

// --- ESCRITURA ---

/**
 * Crea un deudor.
 * Si otra alta con el mismo DNI se coló entre la verificación del service y este insert (índice único de la base),
 * devuelve `DNI_DUPLICADO` con el deudor que ganó la carrera.
 */
export async function crearDeudor(datos: DatosDeudor): Promise<ResultadoGuardarDeudor> {
  try {
    const deudor = await prisma.deudor.create({
      data: { nombreCompleto: datos.nombreCompleto, telefono: datos.telefono, dni: datos.dni },
      select: SELECCION_DEUDOR,
    });
    return { tipo: "GUARDADO", deudor };
  } catch (errorCapturado) {
    return resolverConflictoDni(errorCapturado, datos.dni);
  }
}

/**
 * Reemplaza los tres datos de un deudor existente.
 * Igual que en el alta, un DNI que otro deudor tomó mientras tanto se informa como `DNI_DUPLICADO`.
 * El service verifica antes que el deudor exista: acá no se maneja su ausencia (no hay bajas, así que no desaparece).
 */
export async function actualizarDeudorPorId(idDeudor: number, datos: DatosDeudor): Promise<ResultadoGuardarDeudor> {
  try {
    const deudor = await prisma.deudor.update({
      where: { idDeudor },
      data: { nombreCompleto: datos.nombreCompleto, telefono: datos.telefono, dni: datos.dni },
      select: SELECCION_DEUDOR,
    });
    return { tipo: "GUARDADO", deudor };
  } catch (errorCapturado) {
    return resolverConflictoDni(errorCapturado, datos.dni);
  }
}

// --- BÚSQUEDA PAGINADA ---

/**
 * Traduce el filtro a la condición SQL: el texto debe aparecer en el nombre o en el DNI, sin distinguir
 * mayúsculas ni tildes. Sin texto no se filtra (`Prisma.empty`).
 * Los dos lados de la comparación pasan por `unaccent`, así "gomez", "Gómez" y "GÓMEZ" coinciden con "Gómez" y con
 * "Gomez". Se compara en SQL y no quitando tildes en el service con `normalize("NFD")`: ese truco solo serviría si la
 * columna también estuviera normalizada, y los datos se guardan con sus tildes. `unaccent` también pliega la ñ a n
 * y la ü a u ("munoz" encuentra "Muñoz").
 * La función va calificada con su esquema (`extensions`, el de Supabase): no se depende del `search_path`.
 * El texto viaja como parámetro (`Prisma.sql` convierte cada `${}` en `$n`), nunca concatenado al SQL. El patrón
 * `%texto%` se arma en JavaScript y es un único parámetro. `%` y `_` del texto siguen actuando como comodines
 * de `ILIKE`, igual que antes (no se escapan).
 * La usan la consulta de la página y la del total, por eso los dos filtran igual.
 */
function construirCondicionDeudores(filtro: FiltroDeudores): Prisma.Sql {
  if (filtro.busqueda === undefined) {
    return Prisma.empty;
  }
  const patron = `%${filtro.busqueda}%`;
  return Prisma.sql`WHERE (
    extensions.unaccent(nombre_completo) ILIKE extensions.unaccent(${patron}::text)
    OR extensions.unaccent(dni) ILIKE extensions.unaccent(${patron}::text)
  )`;
}

/**
 * Busca una página de deudores y el total que cumple el filtro.
 * Es SQL propio (`$queryRaw`) porque Prisma no puede aplicar `unaccent` a una columna; la consulta es de una sola
 * tabla, así que se resuelve toda en SQL y quedan 2 sentencias, las mismas que antes (`findMany` y `count`).
 * Todas las tablas van calificadas con `public`: en la base existe una copia de `deudores` en el esquema `respaldo_2511`.
 * Orden fijo: nombre ascendente con desempate por id ascendente; sin desempate la paginación podría repetir
 * o saltarse filas que comparten nombre. El orden alfabético depende de la intercalación de la base (no se aplica
 * `unaccent` al orden: sigue siendo el de siempre).
 * La lista y el total se leen en una transacción `RepeatableRead` con la misma condición: salen de la misma foto
 * de la base, como en el historial. No hay lecturas dependientes, así que alcanza la forma de arreglo.
 * `id_deudor` es `integer` y llega como número; el conteo es `bigint` y por eso va `::int`.
 * TypeScript no valida los nombres de tablas y columnas: si la base cambia, fallan al ejecutar.
 * @param filtro Filtro ya traducido.
 * @param desplazamiento Cantidad de filas a saltar.
 * @param cantidadPorPagina Cantidad máxima de filas a devolver.
 * @throws Los errores de Prisma (por ejemplo, la extensión `unaccent` ausente), que terminan en 500.
 */
export async function buscarPaginaDeudores(
  filtro: FiltroDeudores,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaDeudores> {
  const condicion = construirCondicionDeudores(filtro);

  const [filas, totales] = await prisma.$transaction(
    [
      prisma.$queryRaw<FilaSqlDeudor[]>(Prisma.sql`
        SELECT id_deudor, nombre_completo, telefono, dni
        FROM public.deudores
        ${condicion}
        ORDER BY nombre_completo ASC, id_deudor ASC
        LIMIT ${cantidadPorPagina} OFFSET ${desplazamiento}
      `),
      prisma.$queryRaw<FilaSqlTotalDeudores[]>(Prisma.sql`
        SELECT count(*)::int AS total FROM public.deudores ${condicion}
      `),
    ],
    { isolationLevel: "RepeatableRead", ...LIMITES_TRANSACCION_LECTURA },
  );

  return {
    // Mismas cuatro claves y mismo orden que el `select` de Prisma: el JSON de la respuesta no cambia
    filas: filas.map(
      (fila): Deudor => ({
        idDeudor: fila.id_deudor,
        nombreCompleto: fila.nombre_completo,
        telefono: fila.telefono,
        dni: fila.dni,
      }),
    ),
    totalRegistros: totales[0]?.total ?? 0,
  };
}
