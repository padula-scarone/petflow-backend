import { Prisma } from "../../../generated/prisma/client.js";
import type { EstadoRegistro } from "../../../generated/prisma/enums.js";
import { prisma } from "../../../shared/prisma.js";
import type {
  DatosProveedor,
  FiltroProveedores,
  MarcaReferenciada,
  PaginaProveedores,
  ProveedorDetalle,
  ResultadoGuardarProveedor,
} from "./proveedores.types.js";

// --- CONSTANTES ---

/**
 * Tiempo máximo de las transacciones de proveedores (listado, alta y edición). Hacen varios viajes a la base y, con
 * latencia alta hasta Supabase, el listado superó los 5 s predeterminados de Prisma (respondía 500, `P2028`). Es el
 * mismo valor que usa el historial de ventas. No quita la demora.
 */
const TIEMPO_MAXIMO_TRANSACCION_PROVEEDORES_MS = 15_000;

/**
 * Espera máxima para iniciar esas transacciones (`maxWait`): cubre tomar una conexión del pool y el `BEGIN`. Con los 2 s
 * predeterminados de Prisma, el listado respondió 500 (`P2028`) cuando la conexión no llegaba a abrirse a tiempo.
 */
const ESPERA_MAXIMA_TRANSACCION_PROVEEDORES_MS = 10_000;

/** Los dos límites juntos, para que las tres transacciones no queden con valores distintos. */
const LIMITES_TRANSACCION_PROVEEDORES = {
  maxWait: ESPERA_MAXIMA_TRANSACCION_PROVEEDORES_MS,
  timeout: TIEMPO_MAXIMO_TRANSACCION_PROVEEDORES_MS,
};

/** Columnas del listado, con los rubros y las marcas ordenados por nombre. */
const SELECCION_PROVEEDOR_RESUMIDO = {
  idProveedor: true,
  razonSocial: true,
  telefono: true,
  estado: true,
  categorias: {
    select: { categoria: { select: { idCategoria: true, nombre: true } } },
    orderBy: [{ categoria: { nombre: "asc" } }, { idCategoria: "asc" }],
  },
  marcas: {
    select: { marca: { select: { idMarca: true, nombre: true } } },
    orderBy: [{ marca: { nombre: "asc" } }, { idMarca: "asc" }],
  },
} satisfies Prisma.ProveedorSelect;

/** Columnas del detalle: las del listado más el contacto y el email. */
const SELECCION_PROVEEDOR_DETALLE = {
  ...SELECCION_PROVEEDOR_RESUMIDO,
  personaContacto: true,
  email: true,
} satisfies Prisma.ProveedorSelect;

// --- FUNCIONES AUXILIARES ---

/** Indica si un error es la violación de una restricción única (P2002). Se mira la forma, no la clase de Prisma. */
function esErrorUnicidadPrisma(valor: unknown): boolean {
  return typeof valor === "object" && valor !== null && "code" in valor && valor.code === "P2002";
}

/** Saca el nivel intermedio de las tablas de vínculo: la API expone directamente categorías y marcas. */
function aplanarVinculos<Categoria, Marca>(proveedor: {
  categorias: { categoria: Categoria }[];
  marcas: { marca: Marca }[];
}) {
  return {
    categorias: proveedor.categorias.map((vinculo) => vinculo.categoria),
    marcas: proveedor.marcas.map((vinculo) => vinculo.marca),
  };
}

/**
 * Traduce el fallo de un guardado. Respalda la comprobación previa del service: dos pedidos simultáneos pueden pasarla
 * y chocar en el índice sobre lower(razon_social), que Prisma no modela. En vez de interpretar `meta`, se repite la
 * búsqueda, fuera de la transacción (en PostgreSQL el error la deja abortada).
 * @throws El error original si no es de unicidad o si la razón social no está tomada.
 */
async function resolverConflictoRazonSocial(
  errorCapturado: unknown,
  razonSocial: string,
  idProveedorExcluido?: number,
): Promise<ResultadoGuardarProveedor> {
  if (esErrorUnicidadPrisma(errorCapturado) && (await existeRazonSocial(razonSocial, idProveedorExcluido))) {
    return { tipo: "RAZON_SOCIAL_DUPLICADA" };
  }
  throw errorCapturado;
}

// --- VÍNCULOS CON CATEGORÍAS Y MARCAS ---

// EXCEPCIÓN a "prohibido el DELETE físico", acotada a `proveedor_categorias` y `proveedor_marcas`: son vínculos sin
// historia propia, así que quitar un rubro o una marca es borrar su fila. Ninguna otra tabla se borra.

/** Vincula categorías al proveedor. Las que ya tenía se conservan. */
async function agregarCategorias(
  transaccion: Prisma.TransactionClient,
  idProveedor: number,
  idsCategorias: number[],
): Promise<void> {
  if (idsCategorias.length === 0) {
    return;
  }
  await transaccion.proveedorCategoria.createMany({
    data: idsCategorias.map((idCategoria) => ({ idProveedor, idCategoria })),
    skipDuplicates: true,
  });
}

/** Vincula marcas al proveedor. Las que ya tenía se conservan. */
async function agregarMarcas(
  transaccion: Prisma.TransactionClient,
  idProveedor: number,
  idsMarcas: number[],
): Promise<void> {
  if (idsMarcas.length === 0) {
    return;
  }
  await transaccion.proveedorMarca.createMany({
    data: idsMarcas.map((idMarca) => ({ idProveedor, idMarca })),
    skipDuplicates: true,
  });
}

/** Deja al proveedor exactamente con las categorías pedidas: borra las que sobran y agrega las que faltan. */
async function reemplazarCategorias(
  transaccion: Prisma.TransactionClient,
  idProveedor: number,
  idsCategorias: number[],
): Promise<void> {
  // Con la lista vacía, `notIn: []` coincide con todas las filas del proveedor: se quitan todas
  await transaccion.proveedorCategoria.deleteMany({ where: { idProveedor, idCategoria: { notIn: idsCategorias } } });
  await agregarCategorias(transaccion, idProveedor, idsCategorias);
}

/** Igual que `reemplazarCategorias`, para las marcas. */
async function reemplazarMarcas(
  transaccion: Prisma.TransactionClient,
  idProveedor: number,
  idsMarcas: number[],
): Promise<void> {
  await transaccion.proveedorMarca.deleteMany({ where: { idProveedor, idMarca: { notIn: idsMarcas } } });
  await agregarMarcas(transaccion, idProveedor, idsMarcas);
}

// --- CONSULTAS ---

/**
 * Indica si otro proveedor ya tiene esa razón social, sin distinguir mayúsculas (cuenta también los inactivos).
 * Es SQL a propósito: el `equals` con `mode: "insensitive"` de Prisma genera `ILIKE` sin escapar, así que
 * `%` y `_` actuarían como comodines y darían falsos duplicados. La expresión es la del índice único de la base.
 * @param razonSocial Razón social ya recortada.
 * @param idProveedorExcluido Proveedor que se está editando: su propio valor no es un duplicado.
 * @returns `true` si existe.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function existeRazonSocial(razonSocial: string, idProveedorExcluido?: number): Promise<boolean> {
  const exclusion =
    idProveedorExcluido === undefined ? Prisma.empty : Prisma.sql`AND id_proveedor <> ${idProveedorExcluido}`;
  const filas = await prisma.$queryRaw<{ id_proveedor: number }[]>(Prisma.sql`
    SELECT id_proveedor FROM proveedores WHERE lower(razon_social) = lower(${razonSocial}::text) ${exclusion} LIMIT 1
  `);
  return filas.length > 0;
}

/**
 * Indica cuáles de los ids pedidos corresponden a categorías existentes.
 * @param idsCategorias Ids sin repetidos.
 * @returns Los ids que existen, sin orden definido.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarIdsCategoriasExistentes(idsCategorias: number[]): Promise<number[]> {
  const categorias = await prisma.categoria.findMany({
    where: { idCategoria: { in: idsCategorias } },
    select: { idCategoria: true },
  });
  return categorias.map((categoria) => categoria.idCategoria);
}

/**
 * Lee el estado de las marcas pedidas.
 * @param idsMarcas Ids sin repetidos.
 * @returns Las que existen, sin orden definido.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarMarcasReferenciadas(idsMarcas: number[]): Promise<MarcaReferenciada[]> {
  return prisma.marca.findMany({ where: { idMarca: { in: idsMarcas } }, select: { idMarca: true, estado: true } });
}

/**
 * Lee un proveedor con sus rubros y marcas, en cualquier estado.
 * @param idProveedor Id buscado.
 * @returns El proveedor, o `null` si no existe.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarProveedorPorId(idProveedor: number): Promise<ProveedorDetalle | null> {
  const proveedor = await prisma.proveedor.findUnique({ where: { idProveedor }, select: SELECCION_PROVEEDOR_DETALLE });
  if (proveedor === null) {
    return null;
  }
  return {
    idProveedor: proveedor.idProveedor,
    razonSocial: proveedor.razonSocial,
    telefono: proveedor.telefono,
    personaContacto: proveedor.personaContacto,
    email: proveedor.email,
    estado: proveedor.estado,
    ...aplanarVinculos(proveedor),
  };
}

/**
 * Busca una página de proveedores y el total que cumple el filtro.
 * Orden: razón social ascendente (según la intercalación de la base) y id como desempate, para que la paginación sea
 * estable. La lista y el total se leen en una transacción `RepeatableRead`, como en el listado de deudores.
 * En `busqueda`, `%` y `_` actúan como comodines (igual que en deudores).
 * @param filtro Filtro ya traducido.
 * @param desplazamiento Filas a saltar.
 * @param cantidadPorPagina Máximo de filas.
 * @returns Las filas de la página y el total.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarPaginaProveedores(
  filtro: FiltroProveedores,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaProveedores> {
  const condicion: Prisma.ProveedorWhereInput = {
    ...(filtro.estado !== undefined && { estado: filtro.estado }),
    ...(filtro.busqueda !== undefined && { razonSocial: { contains: filtro.busqueda, mode: "insensitive" } }),
  };

  const [filas, totalRegistros] = await prisma.$transaction(
    [
      prisma.proveedor.findMany({
        where: condicion,
        orderBy: [{ razonSocial: "asc" }, { idProveedor: "asc" }],
        skip: desplazamiento,
        take: cantidadPorPagina,
        select: SELECCION_PROVEEDOR_RESUMIDO,
      }),
      prisma.proveedor.count({ where: condicion }),
    ],
    { isolationLevel: "RepeatableRead", ...LIMITES_TRANSACCION_PROVEEDORES },
  );

  return {
    filas: filas.map((proveedor) => ({
      idProveedor: proveedor.idProveedor,
      razonSocial: proveedor.razonSocial,
      telefono: proveedor.telefono,
      estado: proveedor.estado,
      ...aplanarVinculos(proveedor),
    })),
    totalRegistros,
  };
}

// --- ESCRITURA ---

/**
 * Crea un proveedor con sus rubros y marcas en una sola transacción: si algo falla no queda nada.
 * Nace ACTIVO por el valor por defecto de la columna. Las listas omitidas equivalen a vacías.
 * @param datos Datos validados, con las referencias ya verificadas por el service.
 * @returns El id creado, o `RAZON_SOCIAL_DUPLICADA` si otro pedido simultáneo ganó la carrera.
 * @throws El error original de Prisma en cualquier otro fallo.
 */
export async function crearProveedor(datos: DatosProveedor): Promise<ResultadoGuardarProveedor> {
  try {
    const idProveedor = await prisma.$transaction(async (transaccion) => {
      const creado = await transaccion.proveedor.create({
        data: {
          razonSocial: datos.razonSocial,
          telefono: datos.telefono,
          personaContacto: datos.personaContacto,
          email: datos.email,
        },
        select: { idProveedor: true },
      });
      await agregarCategorias(transaccion, creado.idProveedor, datos.categorias ?? []);
      await agregarMarcas(transaccion, creado.idProveedor, datos.marcas ?? []);
      return creado.idProveedor;
    }, LIMITES_TRANSACCION_PROVEEDORES);
    return { tipo: "GUARDADO", idProveedor };
  } catch (errorCapturado) {
    return resolverConflictoRazonSocial(errorCapturado, datos.razonSocial);
  }
}

/**
 * Reemplaza los datos de un proveedor y, si vienen, sus listas, en una sola transacción.
 * Una lista `undefined` no se toca; una vacía quita todos los vínculos.
 * @param idProveedor Proveedor existente (no hay borrado, así que no desaparece).
 * @param datos Datos validados, con las referencias ya verificadas por el service.
 * @returns El id, o `RAZON_SOCIAL_DUPLICADA` si otro pedido simultáneo tomó la razón social.
 * @throws El error original de Prisma en cualquier otro fallo.
 */
export async function actualizarProveedorPorId(
  idProveedor: number,
  datos: DatosProveedor,
): Promise<ResultadoGuardarProveedor> {
  try {
    await prisma.$transaction(async (transaccion) => {
      // Va primero a propósito: el UPDATE bloquea la fila y dos ediciones del mismo proveedor quedan en fila,
      // así cada reemplazo ve los vínculos que dejó la anterior y no se mezclan los conjuntos
      await transaccion.proveedor.update({
        where: { idProveedor },
        data: {
          razonSocial: datos.razonSocial,
          telefono: datos.telefono,
          personaContacto: datos.personaContacto,
          email: datos.email,
        },
        select: { idProveedor: true },
      });
      if (datos.categorias !== undefined) {
        await reemplazarCategorias(transaccion, idProveedor, datos.categorias);
      }
      if (datos.marcas !== undefined) {
        await reemplazarMarcas(transaccion, idProveedor, datos.marcas);
      }
    }, LIMITES_TRANSACCION_PROVEEDORES);
    return { tipo: "GUARDADO", idProveedor };
  } catch (errorCapturado) {
    return resolverConflictoRazonSocial(errorCapturado, datos.razonSocial, idProveedor);
  }
}

/**
 * Cambia el estado solo si el proveedor sigue en el estado anterior, en una única sentencia.
 * @param idProveedor Proveedor a cambiar.
 * @param estadoAnterior Estado que debe tener.
 * @param estadoNuevo Estado al que pasa.
 * @returns `false` si no cambió nada (otro pedido lo hizo antes).
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function cambiarEstadoProveedor(
  idProveedor: number,
  estadoAnterior: EstadoRegistro,
  estadoNuevo: EstadoRegistro,
): Promise<boolean> {
  const resultado = await prisma.proveedor.updateMany({
    where: { idProveedor, estado: estadoAnterior },
    data: { estado: estadoNuevo },
  });
  return resultado.count === 1;
}
