import type { Prisma } from "../generated/prisma/client.js";
import { fechaCalendarioATexto } from "./fecha-calendario.js";
import { horaDelDiaATexto } from "./hora-del-dia.js";

// --- SELECCIÓN DE LOS DATOS DE ENVÍO ---

/**
 * Columnas de una venta que describen su entrega: la modalidad (retiro o envío), la dirección y el destinatario del envío, y
 * la fecha y el horario en que el cliente quiere recibirlo.
 * Es el único lugar donde se listan para las lecturas de solo lectura que muestran la venta de otro recurso (los fiados del
 * estado de cuenta, los fiados de un recibo de cobro y la venta vinculada a un cambio): la suman a su `select`, así los tres
 * devuelven exactamente las mismas columnas. Vive en `shared` para que ningún módulo dependa del otro
 * (`ventas.repository` ya importa de `cambios-mercaderia.repository`: el cruce inverso formaría un ciclo).
 * La dirección y el destinatario son datos personales: no se imprimen en logs ni se repiten en mensajes de error (RNF-VENTAS-03).
 */
export const SELECCION_DATOS_ENVIO_VENTA = {
  modalidadEntrega: true,
  direccionEnvio: true,
  destinatarioEnvio: true,
  fechaEntrega: true,
  horaEntregaDesde: true,
  horaEntregaHasta: true,
} satisfies Prisma.VentaSelect;

// --- FECHA Y HORARIO DE ENTREGA ---

/**
 * Cuándo quiere el cliente recibir el envío, ya como texto. Los tres son `null` con retiro y en las ventas anteriores a que
 * se registraran; con envío cada hora es `null` si el cliente no puso ese límite (las dos nulas: todo el día).
 */
export type FechaHorarioEntrega = {
  /** `AAAA-MM-DD`, sin hora. */
  fechaEntrega: string | null;
  /** `HH:MM` desde la que se puede entregar. */
  horaEntregaDesde: string | null;
  /** `HH:MM` hasta la que se puede entregar. */
  horaEntregaHasta: string | null;
};

// --- TIPO DE LOS DATOS DE ENVÍO ---

/** Las columnas del `select` de arriba tal como las devuelve Prisma (`date` y `time` llegan como instantes en UTC). */
type DatosEnvioVentaLeidos = Prisma.VentaGetPayload<{ select: typeof SELECCION_DATOS_ENVIO_VENTA }>;

/**
 * Datos de envío de una venta, con los mismos nombres y formato que `GET /api/ventas/:idVenta`.
 * La dirección, el destinatario, la fecha y las horas son `null` cuando la venta es RETIRO, cuando el dato no se cargó y en las
 * ventas anteriores a que se registraran. La modalidad, la dirección y el destinatario se derivan del `select`, para que el
 * tipo y la consulta no puedan divergir; la fecha y las horas se reemplazan por su forma de texto.
 */
export type DatosEnvioVenta = Omit<DatosEnvioVentaLeidos, keyof FechaHorarioEntrega> & FechaHorarioEntrega;

// --- CONVERSIÓN ---

/**
 * Convierte la fecha y el horario de entrega leídos de Prisma al formato de las respuestas.
 * Solo lo usan los repositories. Devuelve únicamente esos tres campos, aunque reciba la venta entera.
 * @param venta Venta leída con las tres columnas de entrega.
 */
export function convertirFechaHorarioEntrega(
  venta: Pick<DatosEnvioVentaLeidos, keyof FechaHorarioEntrega>,
): FechaHorarioEntrega {
  return {
    fechaEntrega: fechaCalendarioATexto(venta.fechaEntrega),
    horaEntregaDesde: horaDelDiaATexto(venta.horaEntregaDesde),
    horaEntregaHasta: horaDelDiaATexto(venta.horaEntregaHasta),
  };
}
