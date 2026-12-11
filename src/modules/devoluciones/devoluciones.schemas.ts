import { z } from "zod";
import {
  anularCambioCuerpoSchema,
  CANTIDAD_MAXIMA,
  ESTADOS_CAMBIO_HISTORIAL,
  ID_CAMBIO_MAXIMO,
  ID_MEDIO_PAGO_MAXIMO,
  MOTIVO_CAMBIO_LONGITUD_MAXIMA,
} from "../cambios-mercaderia/cambios-mercaderia.schemas.js";
import {
  CANTIDAD_POR_PAGINA_MAXIMA,
  CANTIDAD_POR_PAGINA_PREDETERMINADA,
  descomponerFechaCalendario,
  ID_PRODUCTO_MAXIMO,
  ID_VENTA_MAXIMO,
  MONTO_RECIBIDO_MAXIMO,
  PAGINA_MAXIMA,
} from "../ventas/ventas.schemas.js";

// --- CONSTANTES ---

/** Maximo de renglones por lado de una devolucion (devueltos y entregados). */
export const MAXIMO_RENGLONES_POR_LADO = 10;

/** Que se hace con un producto devuelto: se cambia por otro o se devuelve el dinero. */
export const RESOLUCIONES_DEVOLUCION = ["CAMBIO", "REEMBOLSO"] as const;

// --- HELPERS DE VALIDACION ---

/**
 * Crea un validador que acepta hasta `decimales` posiciones decimales.
 * Copia local de la de cambios, que no se exporta: se evita tocar ese modulo. Su extraccion a `shared` es deuda registrada.
 * Se compara contra un margen minimo porque los numeros de JS no representan decimales exactos.
 */
function conDecimalesMaximos(decimales: number) {
  const factor = 10 ** decimales;
  return (valor: number) => Math.abs(Math.round(valor * factor) - valor * factor) < 1e-6;
}

/** Identificador entero positivo, con mensajes que nombran el campo (tambien cuando falta o no es un numero). */
function identificadorSchema(nombreCampo: string, maximo: number) {
  return z
    .number({ error: `${nombreCampo} es obligatorio y debe ser un número` })
    .int(`${nombreCampo} debe ser un número entero`)
    .positive(`${nombreCampo} debe ser mayor a cero`)
    .max(maximo, `${nombreCampo} no puede superar ${maximo}`);
}

/** Cantidad o peso: positivo, hasta 3 decimales y dentro del tope de la columna decimal(10,3). */
function cantidadPositivaSchema(nombreCampo: string) {
  return z
    .number({ error: `${nombreCampo} es obligatorio y debe ser un número` })
    .positive(`${nombreCampo} debe ser mayor a cero`)
    .max(CANTIDAD_MAXIMA, `${nombreCampo} no puede superar ${CANTIDAD_MAXIMA}`)
    .refine(conDecimalesMaximos(3), `${nombreCampo} admite hasta 3 decimales`);
}

/** Texto del motivo de un renglon devuelto; el front lo arma a partir del motivo elegido. Se recorta antes de medirlo. */
const motivoCambioSchema = z
  .string({ error: "El motivo de cada producto devuelto es obligatorio y debe ser texto" })
  .trim()
  .min(1, "El motivo de cada producto devuelto no puede estar vacío")
  .max(
    MOTIVO_CAMBIO_LONGITUD_MAXIMA,
    `El motivo de cada producto devuelto admite hasta ${MOTIVO_CAMBIO_LONGITUD_MAXIMA} caracteres`,
  );

/**
 * Marca cada producto que se repite dentro de un lado de la devolucion: el segundo y los siguientes llevan el error,
 * en la posicion del renglon repetido.
 * @param idsProductos Ids de producto de los renglones, en el orden del pedido.
 * @param nombreLista Nombre de la lista dentro del cuerpo (`renglonesDevueltos` o `renglonesEntregados`).
 * @param nombreCampo Nombre del campo del id dentro de cada renglon.
 * @param contexto Contexto de la refinacion de Zod, donde se agregan los errores.
 */
function marcarProductosRepetidos(
  idsProductos: number[],
  nombreLista: string,
  nombreCampo: string,
  contexto: z.RefinementCtx,
): void {
  const vistos = new Set<number>();
  idsProductos.forEach((idProducto, posicion) => {
    if (vistos.has(idProducto)) {
      contexto.addIssue({
        code: "custom",
        path: [nombreLista, posicion, nombreCampo],
        message: `El producto ${idProducto} figura más de una vez en ${nombreLista}`,
      });
    }
    vistos.add(idProducto);
  });
}

// --- RENGLONES ---

/**
 * Un producto que devuelve el cliente. Los nombres son los del alta de cambios y de reembolsos.
 * Informar el peso sin marcar bolsa abierta se rechaza: descartarlo en silencio dejaria ingresar al stock otra cantidad.
 * Las reglas que dependen de la base (formato del producto, tope del peso, ticket) las valida el calculo.
 */
export const renglonDevueltoSchema = z
  .object({
    idProductoDevuelto: identificadorSchema("idProductoDevuelto", ID_PRODUCTO_MAXIMO),
    /** Unidades devueltas; con bolsa abierta son bolsas enteras. */
    cantidadDevuelta: cantidadPositivaSchema("cantidadDevuelta"),
    /** Bolsa abierta: el contenido se suma al granel del producto devuelto. */
    esBolsaAbierta: z.boolean({ error: "esBolsaAbierta debe ser verdadero o falso" }).default(false),
    /** Kilos que se devuelven de la bolsa abierta (el total, si son varias bolsas); sin el se usa el peso nominal. */
    pesoDevuelto: cantidadPositivaSchema("pesoDevuelto").optional(),
    /** CAMBIO: se compensa con lo entregado. REEMBOLSO: se devuelve el dinero. */
    resolucion: z.enum(RESOLUCIONES_DEVOLUCION, { error: "La resolución debe ser CAMBIO o REEMBOLSO" }),
    motivoCambio: motivoCambioSchema,
  })
  .superRefine((renglon, contexto) => {
    if (renglon.pesoDevuelto !== undefined && !renglon.esBolsaAbierta) {
      contexto.addIssue({
        code: "custom",
        path: ["pesoDevuelto"],
        message: "El peso devuelto solo se informa con bolsa abierta",
      });
    }
  });

/** Un producto que se lleva el cliente. Vale el precio de lista vigente: no viaja el precio. */
export const renglonEntregadoSchema = z.object({
  idProductoEntregado: identificadorSchema("idProductoEntregado", ID_PRODUCTO_MAXIMO),
  cantidadEntregada: cantidadPositivaSchema("cantidadEntregada"),
});

// --- ESQUEMA PRINCIPAL ---

/**
 * Contrato de entrada de `POST /api/devoluciones`.
 * El usuario no viaja en el body: sale del token. Si llega `idUsuario`, Zod lo descarta sin error (el objeto no es estricto).
 * Tampoco viajan los precios, los valores, el saldo, el vuelto ni el producto que recibe el ingreso: los calcula el servidor.
 * `renglonesEntregados` puede omitirse (devolucion solo con reembolso); sin repetidos dentro de cada lado.
 * `idMedioPago` es obligatorio solo si el saldo neto no es cero; con saldo cero se ignora. `montoRecibido` solo
 * se admite con un medio en efectivo y saldo a cobrar: lo valida el calculo (el esquema no conoce el tipo del medio).
 */
export const registrarDevolucionSchema = z
  .object({
    /** Venta de la que salen los productos devueltos: sin ella no se sabe cuanto se pago. */
    idVentaOriginal: identificadorSchema("idVentaOriginal", ID_VENTA_MAXIMO),
    renglonesDevueltos: z
      .array(renglonDevueltoSchema, { error: "renglonesDevueltos es obligatorio y debe ser una lista" })
      .min(1, "La devolución necesita al menos un producto devuelto")
      .max(
        MAXIMO_RENGLONES_POR_LADO,
        `La devolución admite hasta ${MAXIMO_RENGLONES_POR_LADO} productos devueltos`,
      ),
    renglonesEntregados: z
      .array(renglonEntregadoSchema, { error: "renglonesEntregados debe ser una lista" })
      .max(
        MAXIMO_RENGLONES_POR_LADO,
        `La devolución admite hasta ${MAXIMO_RENGLONES_POR_LADO} productos entregados`,
      )
      .default([]),
    idMedioPago: identificadorSchema("idMedioPago", ID_MEDIO_PAGO_MAXIMO).optional(),
    montoRecibido: z
      .number({ error: "montoRecibido debe ser un número" })
      .positive("montoRecibido debe ser mayor a cero")
      .max(MONTO_RECIBIDO_MAXIMO, `montoRecibido no puede superar ${MONTO_RECIBIDO_MAXIMO}`)
      .refine(conDecimalesMaximos(2), "montoRecibido admite hasta 2 decimales")
      .optional(),
  })
  .superRefine((cuerpo, contexto) => {
    marcarProductosRepetidos(
      cuerpo.renglonesDevueltos.map((renglon) => renglon.idProductoDevuelto),
      "renglonesDevueltos",
      "idProductoDevuelto",
      contexto,
    );
    marcarProductosRepetidos(
      cuerpo.renglonesEntregados.map((renglon) => renglon.idProductoEntregado),
      "renglonesEntregados",
      "idProductoEntregado",
      contexto,
    );
  });

// --- CONSULTA: CONSTANTES ---

/** Estados que se pueden filtrar en el historial: los del enum de cambios, sin redefinirlos. */
export const ESTADOS_DEVOLUCION_HISTORIAL = ESTADOS_CAMBIO_HISTORIAL;

/** Tipos que se pueden filtrar en el historial. Es un valor derivado de las resoluciones, no una columna. */
export const TIPOS_DEVOLUCION_HISTORIAL = [...RESOLUCIONES_DEVOLUCION, "MIXTO"] as const;

// --- CONSULTA: HELPERS DE VALIDACION ---

/**
 * Entero recibido como texto dentro de un rango, con mensajes que nombran el campo.
 * Igual de estricto que `enteroDesdeTexto` de ventas (regex + transform, no `z.coerce`), pero ese da el mismo mensaje
 * generico a todos los campos. El texto vacio se corta con `abort`: da un solo mensaje y no evalua el resto.
 * Los mensajes nunca repiten el valor recibido.
 */
function enteroConsultaSchema(nombreCampo: string, minimo: number, maximo: number) {
  return z
    .string({ error: `${nombreCampo} debe indicarse una sola vez` })
    .min(1, { error: `${nombreCampo} no puede estar vacío`, abort: true })
    .regex(/^\d+$/, `${nombreCampo} debe ser un entero sin signo, sin espacios ni notación científica`)
    .transform(Number)
    .pipe(
      z
        .number()
        .int(`${nombreCampo} debe ser un número entero`)
        .min(minimo, `${nombreCampo} debe ser como mínimo ${minimo}`)
        .max(maximo, `${nombreCampo} no puede superar ${maximo}`),
    );
}

/** Fecha `AAAA-MM-DD` que existe en el calendario, con mensajes que nombran el campo y sin repetir el valor recibido. */
function fechaConsultaSchema(nombreCampo: string) {
  return z
    .string({ error: `${nombreCampo} debe indicarse una sola vez` })
    .min(1, { error: `${nombreCampo} no puede estar vacío`, abort: true })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${nombreCampo} debe tener formato AAAA-MM-DD`)
    .refine((fecha) => descomponerFechaCalendario(fecha) !== null, `${nombreCampo} no existe en el calendario`);
}

// --- CONSULTA: ESQUEMAS ---

/**
 * Contrato de entrada de `GET /api/devoluciones` (query params, todos opcionales). Los valores llegan como texto.
 * Las fechas son inclusivas en ambos extremos y se interpretan en hora de Argentina. Un parametro vacio (`?estado=`) es 400:
 * no equivale a omitirlo. Todos los filtros se combinan con AND.
 */
export const consultarHistorialDevolucionesSchema = z
  .object({
    pagina: enteroConsultaSchema("pagina", 1, PAGINA_MAXIMA).default(1),
    cantidadPorPagina: enteroConsultaSchema("cantidadPorPagina", 1, CANTIDAD_POR_PAGINA_MAXIMA).default(
      CANTIDAD_POR_PAGINA_PREDETERMINADA,
    ),
    fechaDesde: fechaConsultaSchema("fechaDesde").optional(),
    fechaHasta: fechaConsultaSchema("fechaHasta").optional(),
    /** Venta original de la devolucion. */
    idVenta: enteroConsultaSchema("idVenta", 1, ID_VENTA_MAXIMO).optional(),
    estado: z.enum(ESTADOS_DEVOLUCION_HISTORIAL, { error: "estado debe ser ACTIVO o ANULADO" }).optional(),
    tipo: z.enum(TIPOS_DEVOLUCION_HISTORIAL, { error: "tipo debe ser CAMBIO, REEMBOLSO o MIXTO" }).optional(),
  })
  // Con el formato AAAA-MM-DD la comparacion de texto equivale a la cronologica
  .superRefine((consulta, contexto) => {
    if (
      consulta.fechaDesde !== undefined &&
      consulta.fechaHasta !== undefined &&
      consulta.fechaDesde > consulta.fechaHasta
    ) {
      contexto.addIssue({
        code: "custom",
        path: ["fechaDesde"],
        message: "fechaDesde no puede ser posterior a fechaHasta",
      });
    }
  });

/** Contrato de entrada de `GET /api/devoluciones/:idCambio`: el id llega como texto por la ruta. Es el mismo `idCambio` de `/api/cambios-mercaderia`. */
export const consultarDevolucionSchema = z.object({
  idCambio: enteroConsultaSchema("idCambio", 1, ID_CAMBIO_MAXIMO),
});

// --- ANULACION ---

/**
 * Contrato de entrada del parametro de ruta de `POST /api/devoluciones/:idCambio/anulacion`: el mismo `idCambio` del detalle
 * (entero positivo hasta `ID_CAMBIO_MAXIMO`, conversion estricta y mensajes que nombran el campo). Se reutiliza para que el
 * tope del id no pueda divergir entre rutas.
 */
export const anularDevolucionParametrosSchema = consultarDevolucionSchema;

/**
 * Contrato de entrada del body de `POST /api/devoluciones/:idCambio/anulacion`: `{ motivo }` obligatorio, de 1 a 200
 * caracteres tras recortar (un texto de solo espacios se rechaza como vacio). Es el mismo esquema que la anulacion de ventas
 * y de cambios, y la columna `motivo_anulacion` es VARCHAR(200). Un `idUsuario` en el body se descarta: quien anula sale del token.
 */
export const anularDevolucionCuerpoSchema = anularCambioCuerpoSchema;
