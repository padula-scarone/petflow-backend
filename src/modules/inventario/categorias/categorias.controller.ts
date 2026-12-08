import type { Request, Response } from "express";
import { consultarCategorias } from "./categorias.service.js";

// --- HANDLERS ---

/**
 * Handler de `GET /api/categorias`. No tiene entrada que validar (una query se ignora).
 * La sesión y el rol los exige `requerirRol` en la ruta.
 * @param _req Petición (no se usa).
 * @param res Responde 200 con `{ exito, categorias }`.
 * @throws Los errores inesperados suben al manejador general (500).
 */
export async function getConsultarCategorias(_req: Request, res: Response): Promise<void> {
  const resultado = await consultarCategorias();
  res.status(200).json(resultado);
}
