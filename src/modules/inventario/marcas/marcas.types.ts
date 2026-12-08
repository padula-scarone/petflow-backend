import type { z } from "zod";
import type { EstadoRegistro } from "../../../generated/prisma/enums.js";
import type { datosMarcaSchema } from "./marcas.schemas.js";

// --- ENTRADA ---

/** Datos de una marca ya validados (nombre recortado). */
export type DatosMarca = z.infer<typeof datosMarcaSchema>;

// --- DATOS DE LA BASE ---

/** Marca tal como la devuelve la API. */
export type Marca = {
  idMarca: number;
  nombre: string;
  estado: EstadoRegistro;
};

/**
 * Resultado de crear una marca en el repository.
 * El nombre repetido es un resultado esperado (dos altas simultáneas) y no una excepción.
 */
export type ResultadoGuardarMarca = { tipo: "GUARDADA"; marca: Marca } | { tipo: "NOMBRE_DUPLICADO" };

// --- RESPUESTA HTTP ---

/** Respuesta exitosa de `POST /api/marcas` (201). */
export type RegistrarMarcaResponse = {
  exito: true;
  mensaje: string;
  marca: Marca;
};

/** Respuesta exitosa de `GET /api/marcas`: solo las marcas ACTIVO, sin paginar. */
export type ConsultarMarcasResponse = {
  exito: true;
  marcas: Marca[];
};
