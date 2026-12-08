import { crearErrorMarcaDuplicada } from "./marcas.errors.js";
import { crearMarca, existeMarcaConNombre, listarMarcasActivas } from "./marcas.repository.js";
import type { ConsultarMarcasResponse, DatosMarca, RegistrarMarcaResponse } from "./marcas.types.js";

// --- CONSTANTES ---

const MENSAJE_MARCA_REGISTRADA = "Marca registrada";

// --- ALTA ---

/**
 * Registra una marca nueva con un nombre que no exista, sin distinguir mayúsculas.
 * @param datos Datos ya validados por Zod.
 * @returns La marca creada.
 * @throws {ErrorNegocioMarca} 409 `MARCA_DUPLICADA`.
 */
export async function registrarMarca(datos: DatosMarca): Promise<RegistrarMarcaResponse> {
  // La comprobación previa da el 409 en el caso normal; el índice único de la base cubre los pedidos simultáneos
  if (await existeMarcaConNombre(datos.nombre)) {
    throw crearErrorMarcaDuplicada(datos.nombre);
  }

  const resultado = await crearMarca(datos.nombre);
  if (resultado.tipo === "NOMBRE_DUPLICADO") {
    throw crearErrorMarcaDuplicada(datos.nombre);
  }

  return { exito: true, mensaje: MENSAJE_MARCA_REGISTRADA, marca: resultado.marca };
}

// --- CONSULTA ---

/**
 * Consulta las marcas que se pueden elegir al cargar un proveedor.
 * @returns Las marcas ACTIVO ordenadas por nombre, sin paginar (lista corta de un selector).
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function consultarMarcas(): Promise<ConsultarMarcasResponse> {
  return { exito: true, marcas: await listarMarcasActivas() };
}
