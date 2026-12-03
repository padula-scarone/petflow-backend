import { z } from "zod";

// --- CONSULTA DE PRODUCTOS: CONSTANTES ---

/** Largo máximo de `busqueda`: coincide con el largo de la columna `nombre` (varchar(100)). */
export const BUSQUEDA_LONGITUD_MAXIMA = 100;

// --- CONSULTA DE PRODUCTOS: ESQUEMA ---

/**
 * Contrato de entrada de `GET /api/productos` (query params, todos opcionales).
 * `busqueda` repetida llega como arreglo y `z.string()` la rechaza, así que responde 400 sin regla extra.
 */
export const consultarProductosSchema = z.object({
  busqueda: z.string().trim().max(BUSQUEDA_LONGITUD_MAXIMA).optional(),
});

// --- SUGERENCIAS: CONSTANTES ---

// `GET /api/productos/sugerencias` no tiene entrada, así que no hay esquema: solo los límites del contrato

/** Antigüedad máxima, en días de 24 horas, de las ventas que cuentan para los más vendidos. */
export const DIAS_VENTANA_MAS_VENDIDOS = 14;

/** Tope de productos de `masVendidos`. */
export const CANTIDAD_MAXIMA_MAS_VENDIDOS = 5;

/** Tope de productos de `vendidosRecien`. */
export const CANTIDAD_MAXIMA_VENDIDOS_RECIEN = 3;
