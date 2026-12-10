import { Decimal } from "../../shared/decimal.js";
import { calcularDevolucion, determinarTipoDevolucion } from "./devoluciones.calculo.js";
import { registrarDevolucionAtomica } from "./devoluciones.repository.js";
import type {
  DevolucionDetalle,
  DevolucionDetalleLeida,
  RegistrarDevolucionInput,
  RegistrarDevolucionResponse,
  SentidoMovimientoCaja,
} from "./devoluciones.types.js";

// --- ORQUESTACION ---

/**
 * Registra una devolucion con renglones (cambios y reembolsos en un mismo documento): calcula con reglas puras y
 * persiste en una unica transaccion.
 * El calculo se inyecta al repositorio como funcion para que corra dentro de la transaccion, con los datos leidos y
 * bloqueados en ese mismo momento. El repositorio relee el documento creado dentro de esa misma transaccion, asi que
 * lo que se devuelve es lo que quedo guardado.
 * @param input Cuerpo ya validado por Zod mas el usuario del token.
 * @returns Respuesta lista para enviar al frontend: el documento completo con renglones, valores y saldo.
 * @throws {ErrorNegocioDevolucion} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function registrarDevolucion(input: RegistrarDevolucionInput): Promise<RegistrarDevolucionResponse> {
  const { persistido, detalle } = await registrarDevolucionAtomica(input, (lectura) =>
    calcularDevolucion(input, lectura),
  );

  return {
    exito: true,
    mensaje: construirMensajeAlta(persistido.saldoNeto),
    // El reloj se toma despues de confirmar la transaccion: es lo mas cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    devolucion: construirDetalleDevolucion(detalle),
  };
}

/** Mensaje del alta segun lo que paso en la caja: se cobro un saldo, se devolvio dinero o no hubo movimiento. */
function construirMensajeAlta(saldoNeto: Decimal): string {
  if (saldoNeto.gt(0)) {
    return "Devolución registrada, stock actualizado y saldo asentado en caja";
  }
  if (saldoNeto.isNegative()) {
    return "Devolución registrada, stock actualizado y reembolso asentado en caja";
  }
  return "Devolución registrada y stock actualizado";
}

// --- RESPUESTA ---

/**
 * Arma el documento de la respuesta a partir de lo releido. Todo el calculo es con Decimal exacto: los totales salen
 * de sumar los renglones guardados, no de recalcular con precios que pueden cambiar despues.
 * @param documento Documento tal como lo entrega el repositorio.
 */
export function construirDetalleDevolucion(documento: DevolucionDetalleLeida): DevolucionDetalle {
  const valorDevuelto = documento.renglonesDevueltos.reduce(
    (suma, renglon) => suma.plus(renglon.valorProrrateado),
    new Decimal(0),
  );
  const valorCambios = documento.renglonesDevueltos
    .filter((renglon) => renglon.resolucion === "CAMBIO")
    .reduce((suma, renglon) => suma.plus(renglon.valorProrrateado), new Decimal(0));
  const valorEntregado = documento.renglonesEntregados.reduce(
    (suma, renglon) => suma.plus(renglon.subtotal),
    new Decimal(0),
  );

  return {
    idCambio: documento.idCambio,
    fechaHora: documento.fechaHora.toISOString(),
    estado: documento.estado,
    tipo: determinarTipoDevolucion(documento.renglonesDevueltos.map((renglon) => renglon.resolucion)),
    ventaVinculada: documento.ventaOriginal,
    renglonesDevueltos: documento.renglonesDevueltos.map((renglon) => ({
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      nombreProducto: renglon.nombreProducto,
      formatoVenta: renglon.formatoVenta,
      cantidadDevuelta: formatearCantidad(renglon.cantidad),
      esBolsaAbierta: renglon.esBolsaAbierta,
      pesoDevuelto: renglon.pesoDevuelto === null ? null : formatearCantidad(renglon.pesoDevuelto),
      resolucion: renglon.resolucion,
      motivoCambio: renglon.motivo,
      precioUnitario: formatearImporte(renglon.precioUnitario),
      valorProrrateado: formatearImporte(renglon.valorProrrateado),
      productoStockIngresado: {
        idProducto: renglon.idProductoStockIngresado,
        nombreProducto: renglon.nombreProductoStockIngresado,
        // Sin bolsa abierta la columna guarda las unidades devueltas, que ya figuran en `cantidadDevuelta`: no se repiten
        cantidadStockIngresado: renglon.esBolsaAbierta ? formatearCantidad(renglon.cantidadStockIngresado) : null,
      },
    })),
    renglonesEntregados: documento.renglonesEntregados.map((renglon) => ({
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      nombreProducto: renglon.nombreProducto,
      formatoVenta: renglon.formatoVenta,
      cantidadEntregada: formatearCantidad(renglon.cantidad),
      precioUnitario: formatearImporte(renglon.precioUnitario),
      subtotal: formatearImporte(renglon.subtotal),
    })),
    valorDevuelto: formatearImporte(valorDevuelto),
    valorCambios: formatearImporte(valorCambios),
    valorReembolsos: formatearImporte(valorDevuelto.minus(valorCambios)),
    valorEntregado: formatearImporte(valorEntregado),
    saldoNeto: formatearImporte(documento.saldoNeto),
    movimientoCaja: {
      sentido: determinarSentidoMovimiento(documento.saldoNeto),
      monto: formatearImporte(documento.saldoNeto.abs()),
      idCaja: documento.idCaja,
    },
    pago:
      documento.medioPago === null
        ? null
        : {
            idMedioPago: documento.medioPago.idMedioPago,
            nombreMedioPago: documento.medioPago.nombre,
            montoRecibido: documento.montoRecibido === null ? null : formatearImporte(documento.montoRecibido),
            vuelto: documento.vuelto === null ? null : formatearImporte(documento.vuelto),
          },
    vendedor: documento.vendedor,
  };
}

/**
 * Indica hacia donde va el dinero del saldo neto en la caja: positivo es ingreso, negativo es salida y cero no
 * genera movimiento.
 * @param saldoNeto Entregado - devuelto, con signo.
 */
export function determinarSentidoMovimiento(saldoNeto: Decimal): SentidoMovimientoCaja {
  if (saldoNeto.gt(0)) {
    return "INGRESO";
  }
  return saldoNeto.isNegative() ? "SALIDA" : "SIN_MOVIMIENTO";
}

// --- UTILIDADES DE MONEDA Y CANTIDAD ---

/**
 * Convierte un importe a texto con 2 decimales.
 * @example formatearImporte(new Decimal("1500")) // "1500.00"
 */
function formatearImporte(importe: Decimal): string {
  return importe.toFixed(2);
}

/**
 * Convierte una cantidad o un peso a texto con 3 decimales.
 * @example formatearCantidad(new Decimal("1.875")) // "1.875"
 */
function formatearCantidad(cantidad: Decimal): string {
  return cantidad.toFixed(3);
}
