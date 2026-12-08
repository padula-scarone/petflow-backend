import { calcularDesplazamiento, calcularTotalPaginas } from "../../ventas/ventas.service.js";
import {
  crearErrorCategoriaNoEncontrada,
  crearErrorMarcaInactiva,
  crearErrorMarcaNoEncontrada,
  crearErrorProveedorNoEncontrado,
  crearErrorProveedorYaActivo,
  crearErrorProveedorYaInactivo,
  crearErrorRazonSocialDuplicada,
} from "./proveedores.errors.js";
import {
  actualizarProveedorPorId,
  buscarIdsCategoriasExistentes,
  buscarMarcasReferenciadas,
  buscarPaginaProveedores,
  buscarProveedorPorId,
  cambiarEstadoProveedor,
  crearProveedor,
  existeRazonSocial,
} from "./proveedores.repository.js";
import { FILTRO_ESTADO_TODOS } from "./proveedores.schemas.js";
import type {
  ConsultarProveedoresInput,
  ConsultarProveedoresResponse,
  ConsultarProveedorResponse,
  DatosProveedor,
  FiltroProveedores,
  GuardarProveedorResponse,
  ProveedorDetalle,
} from "./proveedores.types.js";

// --- CONSTANTES ---

const MENSAJE_PROVEEDOR_REGISTRADO = "Proveedor registrado";
const MENSAJE_PROVEEDOR_ACTUALIZADO = "Proveedor actualizado";
const MENSAJE_PROVEEDOR_DESACTIVADO = "Proveedor desactivado";
const MENSAJE_PROVEEDOR_REACTIVADO = "Proveedor reactivado";

// --- REGLAS ---

/**
 * Exige que existan las categorías y que las marcas existan y estén ACTIVO.
 * Informa el primer id que falla, en el orden pedido; las categorías se revisan antes que las marcas.
 * @param datos Datos del alta o la edición; una lista omitida o vacía no se revisa.
 * @throws {ErrorNegocioProveedor} 404 `CATEGORIA_NO_ENCONTRADA` o `MARCA_NO_ENCONTRADA`; 400 `MARCA_INACTIVA`.
 */
async function verificarReferencias(datos: DatosProveedor): Promise<void> {
  const idsCategorias = datos.categorias ?? [];
  if (idsCategorias.length > 0) {
    const existentes = new Set(await buscarIdsCategoriasExistentes(idsCategorias));
    const idInexistente = idsCategorias.find((idCategoria) => !existentes.has(idCategoria));
    if (idInexistente !== undefined) {
      throw crearErrorCategoriaNoEncontrada(idInexistente);
    }
  }

  const idsMarcas = datos.marcas ?? [];
  if (idsMarcas.length > 0) {
    const encontradas = await buscarMarcasReferenciadas(idsMarcas);
    const estadoPorId = new Map(encontradas.map((marca) => [marca.idMarca, marca.estado]));
    for (const idMarca of idsMarcas) {
      const estado = estadoPorId.get(idMarca);
      if (estado === undefined) {
        throw crearErrorMarcaNoEncontrada(idMarca);
      }
      if (estado !== "ACTIVO") {
        throw crearErrorMarcaInactiva(idMarca);
      }
    }
  }
}

/**
 * Lee un proveedor que tiene que existir.
 * @throws {ErrorNegocioProveedor} 404 `PROVEEDOR_NO_ENCONTRADO`.
 */
async function obtenerProveedor(idProveedor: number): Promise<ProveedorDetalle> {
  const proveedor = await buscarProveedorPorId(idProveedor);
  if (proveedor === null) {
    throw crearErrorProveedorNoEncontrado(idProveedor);
  }
  return proveedor;
}

// --- ALTA Y EDICIÓN ---

/**
 * Registra un proveedor con sus rubros y marcas.
 * Orden de evaluación: razón social repetida y después las referencias.
 * @param datos Datos ya validados por Zod.
 * @returns El proveedor creado, releído de la base.
 * @throws {ErrorNegocioProveedor} 409 `RAZON_SOCIAL_DUPLICADA`; 404 o 400 de las referencias.
 */
export async function registrarProveedor(datos: DatosProveedor): Promise<GuardarProveedorResponse> {
  // La comprobación previa da el 409 en el caso normal; el índice único de la base cubre los pedidos simultáneos
  if (await existeRazonSocial(datos.razonSocial)) {
    throw crearErrorRazonSocialDuplicada(datos.razonSocial);
  }
  await verificarReferencias(datos);

  const resultado = await crearProveedor(datos);
  if (resultado.tipo === "RAZON_SOCIAL_DUPLICADA") {
    throw crearErrorRazonSocialDuplicada(datos.razonSocial);
  }

  return {
    exito: true,
    mensaje: MENSAJE_PROVEEDOR_REGISTRADO,
    proveedor: await obtenerProveedor(resultado.idProveedor),
  };
}

/**
 * Edita un proveedor, activo o inactivo; no cambia su estado.
 * Orden de evaluación: existencia, razón social de otro y referencias.
 * @param idProveedor Id de la ruta.
 * @param datos Datos ya validados; las listas omitidas no se tocan.
 * @returns El proveedor actualizado, releído de la base.
 * @throws {ErrorNegocioProveedor} 404 del proveedor; 409 `RAZON_SOCIAL_DUPLICADA`; 404 o 400 de las referencias.
 */
export async function actualizarProveedor(
  idProveedor: number,
  datos: DatosProveedor,
): Promise<GuardarProveedorResponse> {
  await obtenerProveedor(idProveedor);
  // El propio proveedor no cuenta: puede conservar su razón social o cambiarle las mayúsculas
  if (await existeRazonSocial(datos.razonSocial, idProveedor)) {
    throw crearErrorRazonSocialDuplicada(datos.razonSocial);
  }
  await verificarReferencias(datos);

  const resultado = await actualizarProveedorPorId(idProveedor, datos);
  if (resultado.tipo === "RAZON_SOCIAL_DUPLICADA") {
    throw crearErrorRazonSocialDuplicada(datos.razonSocial);
  }

  return { exito: true, mensaje: MENSAJE_PROVEEDOR_ACTUALIZADO, proveedor: await obtenerProveedor(idProveedor) };
}

// --- ESTADO ---

/**
 * Desactiva un proveedor (baja lógica; no hay borrado).
 * @param idProveedor Id de la ruta.
 * @returns El proveedor ya INACTIVO.
 * @throws {ErrorNegocioProveedor} 404 del proveedor; 409 `PROVEEDOR_YA_INACTIVO`.
 */
export async function desactivarProveedor(idProveedor: number): Promise<GuardarProveedorResponse> {
  await obtenerProveedor(idProveedor);
  // La condición sobre el estado anterior resuelve a la vez el "ya estaba" y dos pedidos simultáneos
  if (!(await cambiarEstadoProveedor(idProveedor, "ACTIVO", "INACTIVO"))) {
    throw crearErrorProveedorYaInactivo(idProveedor);
  }
  return { exito: true, mensaje: MENSAJE_PROVEEDOR_DESACTIVADO, proveedor: await obtenerProveedor(idProveedor) };
}

/**
 * Reactiva un proveedor inactivo.
 * @param idProveedor Id de la ruta.
 * @returns El proveedor ya ACTIVO.
 * @throws {ErrorNegocioProveedor} 404 del proveedor; 409 `PROVEEDOR_YA_ACTIVO`.
 */
export async function reactivarProveedor(idProveedor: number): Promise<GuardarProveedorResponse> {
  await obtenerProveedor(idProveedor);
  if (!(await cambiarEstadoProveedor(idProveedor, "INACTIVO", "ACTIVO"))) {
    throw crearErrorProveedorYaActivo(idProveedor);
  }
  return { exito: true, mensaje: MENSAJE_PROVEEDOR_REACTIVADO, proveedor: await obtenerProveedor(idProveedor) };
}

// --- CONSULTAS ---

/**
 * Consulta un proveedor con todos sus datos.
 * @param idProveedor Id de la ruta.
 * @returns El proveedor, en cualquier estado.
 * @throws {ErrorNegocioProveedor} 404 `PROVEEDOR_NO_ENCONTRADO`.
 */
export async function consultarProveedor(idProveedor: number): Promise<ConsultarProveedorResponse> {
  return { exito: true, proveedor: await obtenerProveedor(idProveedor) };
}

/**
 * Consulta una página de proveedores.
 * @param consulta Query ya validada, con los valores por defecto (estado ACTIVO).
 * @returns Los proveedores de la página y la paginación; lista vacía si la página está fuera de rango.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function consultarProveedores(consulta: ConsultarProveedoresInput): Promise<ConsultarProveedoresResponse> {
  const filtro: FiltroProveedores = {
    // Una búsqueda vacía tras el recorte equivale a no buscar
    ...(consulta.busqueda !== undefined && consulta.busqueda !== "" && { busqueda: consulta.busqueda }),
    ...(consulta.estado !== FILTRO_ESTADO_TODOS && { estado: consulta.estado }),
  };
  const desplazamiento = calcularDesplazamiento(consulta.pagina, consulta.cantidadPorPagina);

  const pagina = await buscarPaginaProveedores(filtro, desplazamiento, consulta.cantidadPorPagina);

  return {
    exito: true,
    proveedores: pagina.filas,
    paginacion: {
      pagina: consulta.pagina,
      cantidadPorPagina: consulta.cantidadPorPagina,
      totalRegistros: pagina.totalRegistros,
      totalPaginas: calcularTotalPaginas(pagina.totalRegistros, consulta.cantidadPorPagina),
    },
  };
}
