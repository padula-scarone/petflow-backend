import { crearErrorNegocio, esErrorNegocio } from "../ventas/ventas.errors.js";
import type { ErrorNegocio, EstadoHttpNegocio } from "../ventas/ventas.errors.js";

// Los errores de negocio comparten el tipo y la guarda `esErrorNegocio` de ventas, por importacion.
// Los errores que significan lo mismo que en cambios (producto o venta inexistente, cantidad no entera, bolsa abierta,
// medio de pago y efectivo) se reutilizan de `cambios-mercaderia.errors.ts`: este modulo solo define los propios.

// --- CODIGO LEGIBLE POR MAQUINA ---

/**
 * Valores posibles de `codigo` en los errores de las devoluciones; la documentacion OpenAPI toma de aca su lista.
 * Incluye los de cambios que este modulo tambien produce (`DATOS_INVALIDOS`, `VENTA_NO_ENCONTRADA`, `CANTIDAD_EXCEDE_VENTA`
 * y, en la consulta del detalle, `CAMBIO_NO_ENCONTRADO`: el documento es una fila de `cambios_mercaderia`).
 */
export const CODIGOS_ERROR_DEVOLUCION = [
  "DATOS_INVALIDOS",
  "VENTA_NO_ENCONTRADA",
  "CAMBIO_NO_ENCONTRADO",
  "VENTA_NO_VINCULABLE",
  "CANTIDAD_EXCEDE_VENTA",
  "SIN_MONTO_REEMBOLSABLE",
  "ENTREGADO_NO_CUBRE_CAMBIO",
  "SIN_CAJA_ABIERTA",
  "STOCK_INSUFICIENTE",
  "DEVOLUCION_SIMULTANEA",
  // Solo de la anulacion (#77); van al final para no mover los codigos anteriores
  "PLAZO_VENCIDO",
  "CAMBIO_YA_ANULADO",
  "STOCK_INSUFICIENTE_PARA_REVERTIR",
  "DEVOLUCION_SIN_RENGLONES",
] as const;

/** Codigo con el que el front distingue el caso de un rechazo sin leer el texto del mensaje. */
export type CodigoErrorDevolucion = (typeof CODIGOS_ERROR_DEVOLUCION)[number];

/** Error de negocio de las devoluciones: el de ventas mas el `codigo`. Sigue siendo un dato puro (sin class ni new). */
export type ErrorNegocioDevolucion = ErrorNegocio & {
  codigo: CodigoErrorDevolucion;
};

// --- FABRICA Y GUARDA ---

/**
 * Crea un error de negocio de devoluciones: el de ventas con su codigo.
 * @param mensaje Mensaje legible para el frontend.
 * @param status 400, 404 o 409 (el mismo criterio que en ventas).
 * @param codigo Codigo legible por maquina que acompana al mensaje.
 */
export function crearErrorNegocioDevolucion(
  mensaje: string,
  status: EstadoHttpNegocio,
  codigo: CodigoErrorDevolucion,
): ErrorNegocioDevolucion {
  return { ...crearErrorNegocio(mensaje, status), codigo };
}

/**
 * Indica si un valor capturado es un error de negocio con `codigo`.
 * Es mas estricta que `esErrorNegocio`: un error de ventas sin codigo no pasa. Tambien reconoce los de cambios reutilizados.
 */
export function esErrorNegocioDevolucion(valor: unknown): valor is ErrorNegocioDevolucion {
  return esErrorNegocio(valor) && typeof (valor as { codigo?: unknown }).codigo === "string";
}

// --- FABRICAS: VENTA DE ORIGEN ---

/**
 * Crea el error de devolver sobre una venta anulada.
 * Usa 409 porque el pedido es valido pero choca con el estado actual de la venta.
 * @param idVenta Id de la venta anulada.
 */
export function crearErrorDevolucionVentaAnulada(idVenta: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(`La venta ${idVenta} está anulada: no admite devoluciones`, 409, "VENTA_NO_VINCULABLE");
}

/**
 * Crea el error de devolver sobre una venta que todavia no se pago (no hay dinero ni mercaderia entregada que devolver).
 * @param idVenta Id de la venta pendiente de pago.
 */
export function crearErrorDevolucionVentaPendientePago(idVenta: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `La venta ${idVenta} está pendiente de pago: no admite devoluciones hasta que se cobre`,
    409,
    "VENTA_NO_VINCULABLE",
  );
}

/**
 * Crea el error de devolver sobre una venta que se vendio al fiado, aunque ya este cobrada.
 * @param idVenta Id de la venta fiada.
 */
export function crearErrorDevolucionVentaFiada(idVenta: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(`La venta ${idVenta} fue fiada: no admite devoluciones`, 409, "VENTA_NO_VINCULABLE");
}

/**
 * Crea el error de que no quede dinero reconocible de la venta: lo pagado ya se devolvio por completo, o la parte que
 * corresponde al renglon es de menos de un centavo.
 * @param idVenta Id de la venta de origen.
 * @param idProducto Producto devuelto cuyo renglon no tiene valor.
 */
export function crearErrorSinMontoDevolvible(idVenta: number, idProducto: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `No queda monto para devolver del producto ${idProducto} de la venta ${idVenta}: lo pagado ya fue reconocido`,
    409,
    "SIN_MONTO_REEMBOLSABLE",
  );
}

// --- FABRICA: CANTIDADES ---

/**
 * Crea el error de una cantidad que, redondeada a las 3 decimales que guarda la base, queda en cero (por ejemplo 0.0004):
 * el esquema solo exige que sea positiva, pero lo que se guardaria es una cantidad nula.
 * @param nombreProducto Nombre del producto del renglon.
 * @param descripcion Que cantidad es, ya con su articulo (por ejemplo "devuelta" o "entregada").
 */
export function crearErrorCantidadRedondeadaACero(nombreProducto: string, descripcion: string): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `La cantidad ${descripcion} del producto ${nombreProducto} debe ser de al menos 0.001: las cantidades se guardan con 3 decimales`,
    400,
    "DATOS_INVALIDOS",
  );
}

// --- FABRICAS: COBERTURA, MEDIO DE PAGO, CAJA Y STOCK ---

/**
 * Crea el error de un cambio que no se cubre: lo entregado vale menos que lo que se cambia y un cambio no devuelve dinero.
 * @param valorEntregado Suma de lo entregado, ya formateada.
 * @param valorCambios Suma de los renglones devueltos con resolucion CAMBIO, ya formateada.
 */
export function crearErrorEntregadoNoCubreCambio(valorEntregado: string, valorCambios: string): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `Lo entregado (${valorEntregado}) no cubre lo que se cambia (${valorCambios}): un cambio no devuelve dinero. Entregá más productos o elegí el reembolso`,
    400,
    "ENTREGADO_NO_CUBRE_CAMBIO",
  );
}

/**
 * Crea el error de un saldo neto distinto de cero sin medio de pago.
 * @param saldoNeto Saldo neto con signo, ya formateado.
 */
export function crearErrorMedioPagoRequeridoDevolucion(saldoNeto: string): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `El saldo neto es ${saldoNeto}: se requiere un medio de pago para cobrarlo o devolverlo`,
    400,
    "DATOS_INVALIDOS",
  );
}

/** Crea el error de registrar una devolucion sin ninguna caja abierta (409). */
export function crearErrorSinCajaParaDevolucion(): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion("No hay una caja abierta para registrar la devolución", 409, "SIN_CAJA_ABIERTA");
}

/**
 * Crea el error de un producto entregado sin stock suficiente.
 * Usa 409 porque el pedido es valido pero choca con el estado actual del inventario.
 * @param idProducto Producto sin stock; si no se sabe cual (la guarda atomica de la base), el mensaje es general.
 */
export function crearErrorStockInsuficienteDevolucion(idProducto?: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    idProducto === undefined
      ? "El stock cambió mientras se procesaba la devolución y ya no alcanza"
      : `Stock insuficiente para el producto ${idProducto}`,
    409,
    "STOCK_INSUFICIENTE",
  );
}

/**
 * Crea el error de una devolucion que no pudo tomar los bloqueos a tiempo porque otras operaciones sobre la misma venta
 * o los mismos productos estaban en curso. No se guardo nada: se puede reintentar.
 */
export function crearErrorDevolucionSimultanea(): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    "Hay otras operaciones en curso sobre la misma venta o los mismos productos: no se guardó nada, reintentá en unos segundos",
    409,
    "DEVOLUCION_SIMULTANEA",
  );
}

// --- FABRICAS: ANULACION ---
// Los codigos son los de la anulacion de cambios (el front ya los conoce), pero los textos hablan de la devolucion.

/**
 * Crea el error de anular, por la ruta de devoluciones, un documento anterior a los renglones (`con_renglones` falso): su
 * stock y su caja se revierten con las columnas del modelo anterior, que sabe hacer la ruta de cambios.
 * Usa 409 porque el pedido es valido pero el documento se anula en otra ruta.
 * @param idCambio Id del documento anterior.
 */
export function crearErrorDevolucionSinRenglones(idCambio: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `El documento ${idCambio} es anterior a las devoluciones con renglones: anulalo en POST /api/cambios-mercaderia/${idCambio}/anulacion`,
    409,
    "DEVOLUCION_SIN_RENGLONES",
  );
}

/**
 * Crea el error de anular una devolucion que ya esta anulada (o que otra anulacion simultanea anulo antes).
 * Usa 409 porque el pedido es valido pero choca con el estado actual del documento.
 * @param idCambio Id del documento ya anulado.
 */
export function crearErrorDevolucionYaAnulada(idCambio: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(`La devolución ${idCambio} ya está anulada`, 409, "CAMBIO_YA_ANULADO");
}

/**
 * Crea el error de anular una devolucion fuera del plazo permitido.
 * Usa 403 con mensaje propio: la accion ya no esta permitida para este documento (no es un problema de rol).
 * @param limiteMinutos Minutos del plazo, para que el mensaje no quede desfasado de la constante.
 */
export function crearErrorPlazoVencidoDevolucion(limiteMinutos: number): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    `No se puede anular la devolución: pasaron más de ${limiteMinutos} minutos desde que se registró`,
    403,
    "PLAZO_VENCIDO",
  );
}

/**
 * Crea el error de anular una devolucion que movio dinero (saldo neto distinto de cero, a favor o en contra) sin ninguna caja abierta.
 * Usa 409 porque el pedido es valido pero choca con el estado actual de la caja.
 */
export function crearErrorSinCajaParaAnularDevolucion(): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    "No hay una caja abierta para anular una devolución que movió dinero",
    409,
    "SIN_CAJA_ABIERTA",
  );
}

/**
 * Crea el error de no poder revertir el stock de una devolucion porque algun producto quedaria con stock negativo (por ejemplo,
 * lo que ingreso con la devolucion ya se vendio). Con el mismo producto en ambos lados, la cantidad es el neto a descontar.
 * Usa 409 porque el pedido es valido pero choca con el estado actual del inventario.
 * @param nombreProducto Nombre del producto cuyo stock no alcanza; si no se sabe cual (la guarda atomica de la base), el mensaje es general.
 * @param cantidad Cantidad neta que habia que descontar, ya formateada; se informa junto con el nombre.
 */
export function crearErrorStockInsuficienteParaRevertirDevolucion(
  nombreProducto?: string,
  cantidad?: string,
): ErrorNegocioDevolucion {
  return crearErrorNegocioDevolucion(
    nombreProducto === undefined || cantidad === undefined
      ? "El stock cambió mientras se anulaba la devolución y ya no alcanza para revertirla"
      : `No se puede anular la devolución: el stock de ${nombreProducto} no alcanza para descontar ${cantidad}`,
    409,
    "STOCK_INSUFICIENTE_PARA_REVERTIR",
  );
}
