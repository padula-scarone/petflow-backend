import type { z } from "zod";
import type { EstadoRegistro } from "../../generated/prisma/enums.js";
import type {
  cambiosDescuentoSchema,
  consultarDescuentosSchema,
  datosDescuentoSchema,
} from "./descuentos.schemas.js";

// --- ENTRADA ---

/** Datos de un alta ya validados (nombre recortado). */
export type DatosDescuento = z.infer<typeof datosDescuentoSchema>;

/** Cambios ya validados: trae al menos uno de sus campos. Lo ausente no se toca. */
export type CambiosDescuento = z.infer<typeof cambiosDescuentoSchema>;

/** Query validada de `GET /api/descuentos`, con el valor por defecto aplicado. */
export type ConsultarDescuentosInput = z.infer<typeof consultarDescuentosSchema>;

// --- DATOS DE LA BASE ---

/** Descuento tal como lo lee el repository, con el porcentaje todavía como decimal exacto. */
export type DescuentoLeido = {
  idDescuento: number;
  nombre: string;
  /** Solo se declara lo que se usa del decimal, para que el service no dependa de Prisma. */
  porcentaje: { toFixed(decimales: number): string };
  estado: EstadoRegistro;
};

/** Filtro del listado ya traducido. */
export type FiltroDescuentos = {
  /** Ausente cuando se piden todos. */
  estado?: EstadoRegistro;
};

/**
 * Resultado de crear o editar un descuento en el repository.
 * El nombre repetido es un resultado esperado (pedidos simultáneos) y no una excepción.
 */
export type ResultadoGuardarDescuento =
  | { tipo: "GUARDADO"; descuento: DescuentoLeido }
  | { tipo: "NOMBRE_DUPLICADO" };

// --- RESPUESTA HTTP ---

/** Descuento tal como lo devuelve la API. */
export type Descuento = {
  idDescuento: number;
  nombre: string;
  /** Texto con 2 decimales, como los importes. */
  porcentaje: string;
  estado: EstadoRegistro;
};

/** Respuesta del alta (201) y de la edición, la baja y la reactivación (200). */
export type GuardarDescuentoResponse = {
  exito: true;
  mensaje: string;
  descuento: Descuento;
};

/** Respuesta de `GET /api/descuentos`: sin paginar. */
export type ConsultarDescuentosResponse = {
  exito: true;
  descuentos: Descuento[];
};
