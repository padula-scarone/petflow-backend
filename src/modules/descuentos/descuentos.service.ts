import { crearErrorDescuentoDuplicado, crearErrorDescuentoNoEncontrado } from "./descuentos.errors.js";
import {
  actualizarDescuentoPorId,
  buscarDescuentoPorId,
  crearDescuento,
  existeDescuentoConNombre,
  listarDescuentos,
} from "./descuentos.repository.js";
import { FILTRO_ESTADO_DESCUENTO_TODOS, PORCENTAJE_DESCUENTO_DECIMALES } from "./descuentos.schemas.js";
import type {
  CambiosDescuento,
  ConsultarDescuentosInput,
  ConsultarDescuentosResponse,
  DatosDescuento,
  Descuento,
  DescuentoLeido,
  GuardarDescuentoResponse,
} from "./descuentos.types.js";

// --- CONSTANTES ---

const MENSAJE_DESCUENTO_REGISTRADO = "Descuento registrado";
const MENSAJE_DESCUENTO_ACTUALIZADO = "Descuento actualizado";

// --- FUNCIONES AUXILIARES ---

/** Pasa lo leído a la forma de la API: el porcentaje viaja como texto con 2 decimales. */
function convertirDescuento(descuento: DescuentoLeido): Descuento {
  return {
    idDescuento: descuento.idDescuento,
    nombre: descuento.nombre,
    porcentaje: descuento.porcentaje.toFixed(PORCENTAJE_DESCUENTO_DECIMALES),
    estado: descuento.estado,
  };
}

// --- ALTA ---

/**
 * Registra un descuento con un nombre que no exista, sin distinguir mayúsculas.
 * @param datos Datos ya validados por Zod.
 * @returns El descuento creado.
 * @throws {ErrorNegocioDescuento} 409 `DESCUENTO_DUPLICADO`.
 */
export async function registrarDescuento(datos: DatosDescuento): Promise<GuardarDescuentoResponse> {
  // La comprobación previa da el 409 en el caso normal; el índice único de la base cubre los pedidos simultáneos
  if (await existeDescuentoConNombre(datos.nombre)) {
    throw crearErrorDescuentoDuplicado(datos.nombre);
  }

  const resultado = await crearDescuento(datos);
  if (resultado.tipo === "NOMBRE_DUPLICADO") {
    throw crearErrorDescuentoDuplicado(datos.nombre);
  }

  return { exito: true, mensaje: MENSAJE_DESCUENTO_REGISTRADO, descuento: convertirDescuento(resultado.descuento) };
}

// --- EDICIÓN, BAJA Y REACTIVACIÓN ---

/**
 * Edita un descuento, activo o inactivo. La baja y la reactivación son un cambio de `estado`; pedir el estado que ya
 * tiene no es un error. No modifica ninguna venta.
 * Orden de evaluación: existencia y nombre de otro.
 * @param idDescuento Id de la ruta.
 * @param cambios Cambios ya validados; lo ausente no se toca.
 * @returns El descuento actualizado.
 * @throws {ErrorNegocioDescuento} 404 `DESCUENTO_NO_ENCONTRADO`; 409 `DESCUENTO_DUPLICADO`.
 */
export async function actualizarDescuento(
  idDescuento: number,
  cambios: CambiosDescuento,
): Promise<GuardarDescuentoResponse> {
  if ((await buscarDescuentoPorId(idDescuento)) === null) {
    throw crearErrorDescuentoNoEncontrado(idDescuento);
  }

  const { nombre } = cambios;
  // El propio descuento no cuenta: puede conservar su nombre o cambiarle las mayúsculas
  if (nombre !== undefined && (await existeDescuentoConNombre(nombre, idDescuento))) {
    throw crearErrorDescuentoDuplicado(nombre);
  }

  const resultado = await actualizarDescuentoPorId(idDescuento, cambios);
  if (resultado.tipo === "NOMBRE_DUPLICADO") {
    // Solo se llega acá si venía un nombre: sin él no hay choque posible en el índice
    throw crearErrorDescuentoDuplicado(nombre ?? "");
  }

  return { exito: true, mensaje: MENSAJE_DESCUENTO_ACTUALIZADO, descuento: convertirDescuento(resultado.descuento) };
}

// --- CONSULTA ---

/**
 * Consulta el catálogo de descuentos.
 * @param consulta Query ya validada, con el valor por defecto (estado ACTIVO).
 * @returns Los descuentos ordenados por nombre, sin paginar (catálogo corto).
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function consultarDescuentos(consulta: ConsultarDescuentosInput): Promise<ConsultarDescuentosResponse> {
  const descuentos = await listarDescuentos(
    consulta.estado === FILTRO_ESTADO_DESCUENTO_TODOS ? {} : { estado: consulta.estado },
  );
  return { exito: true, descuentos: descuentos.map(convertirDescuento) };
}
