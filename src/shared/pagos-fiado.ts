import type { Prisma } from "../generated/prisma/client.js";
import { aDecimal, Decimal, redondearAMoneda } from "./decimal.js";

// --- ESTADO DE LOS COBROS DE UN FIADO ---
// Lo comparten el detalle de una venta (`pagosFiado`), el estado de cuenta y los fiados saldados de un deudor: los tres muestran
// los cobros de un fiado con la misma forma. Vive en `shared` para que ni ventas ni cuentas corrientes dependan una de la otra
// (cuentas corrientes ya importa de ventas: el cruce inverso formaria un ciclo).

/** Estado de un cobro o de un renglon de cobro. */
export type EstadoCobro = "ACTIVO" | "ANULADO";

/** Por que se anulo un renglon: se anulo su cobro completo (`COBRO`) o la venta a la que se aplicaba (`VENTA`). */
export type OrigenAnulacion = "COBRO" | "VENTA";

/** Usuario que anulo un cobro o un renglon. */
export type UsuarioDeAnulacion = {
  idUsuario: number;
  nombre: string;
};

/** Medio de pago de un cobro: solo el nombre, sin repartir importes entre medios. */
export type MedioDePagoDeCobro = {
  idMedioPago: number;
  nombreMedioPago: string;
};

// --- SELECCION DE UN RENGLON DE COBRO ---

/**
 * Columnas de un renglon de cobro (`detalles_cobro_deudor`) con lo necesario para mostrarlo como un pago del fiado: lo aplicado
 * a ESTA venta, su estado y su auditoria, y del cobro su recibo, su fecha, su estado y los medios con que se pago.
 * Es el unico lugar donde se listan: el detalle de venta, el estado de cuenta y los fiados saldados la suman a su `select`
 * y asi los tres leen exactamente lo mismo, en la misma consulta de la venta (sin consulta por fila).
 * A diferencia de `SELECCION_FIADO` de cuentas corrientes, NO filtra por estado: trae tambien los renglones anulados, que se
 * muestran con su auditoria. Quien calcule `yaPagado` debe sumar solo los `ACTIVO`.
 */
export const SELECCION_RENGLON_COBRO = {
  idCobroDeudor: true,
  monto: true,
  estado: true,
  origenAnulacion: true,
  fechaHoraAnulacion: true,
  motivoAnulacion: true,
  usuarioAnulacion: { select: { idUsuario: true, nombre: true } },
  cobro: {
    select: {
      numeroRecibo: true,
      fechaHora: true,
      estado: true,
      // Los medios del cobro completo, en el orden en que se guardaron
      pagos: {
        orderBy: { idPagoCobroDeudor: "asc" },
        select: { medioPago: { select: { idMedioPago: true, nombre: true } } },
      },
    },
  },
} satisfies Prisma.DetalleCobroDeudorSelect;

/** Renglon de cobro leido de Prisma con `SELECCION_RENGLON_COBRO`. */
export type RenglonCobroDePrisma = Prisma.DetalleCobroDeudorGetPayload<{ select: typeof SELECCION_RENGLON_COBRO }>;

// --- TIPOS ---

/** Auditoria de la anulacion de un renglon, tal como se leyo. */
export type AnulacionDeRenglonLeida = {
  fechaHora: Date;
  motivo: string;
  usuario: UsuarioDeAnulacion;
  origen: OrigenAnulacion;
};

/** Un renglon de cobro (lo aplicado a un fiado en un cobro) leido de la base, con Decimal exacto. */
export type RenglonCobroLeido = {
  idCobroDeudor: number;
  /** Se asigna en la misma transaccion que crea el cobro, pero la columna es nullable: se informa tal cual esta guardada. */
  numeroRecibo: string | null;
  /** Instante del cobro. */
  fechaHora: Date;
  estadoCobro: EstadoCobro;
  /** Lo aplicado a ESTE fiado (`detalles_cobro_deudor.monto`), no el total del cobro. */
  monto: Decimal;
  /** Estado del renglon. */
  estado: EstadoCobro;
  mediosPago: MedioDePagoDeCobro[];
  /** Nulo si el renglon esta ACTIVO. */
  anulacion: AnulacionDeRenglonLeida | null;
};

/** Auditoria de la anulacion de un renglon en la respuesta. */
export type AnulacionDeRenglon = {
  /** ISO 8601. */
  fechaHora: string;
  motivo: string;
  usuario: UsuarioDeAnulacion;
  origen: OrigenAnulacion;
};

/**
 * Un pago de un fiado en la respuesta (`pagosFiado` del detalle de venta y `pagos[]` del estado de cuenta y de los fiados saldados).
 * Los importes van como texto con 2 decimales.
 */
export type PagoFiado = {
  /** Nulo solo en la linea sintetica de un fiado liquidado con Liquidar Fiado, que no deja renglones de cobro. */
  idCobroDeudor: number | null;
  /** Numero del recibo, tal como esta guardado (los nuevos son `PAGO-` mas el id del cobro); nulo en la linea sintetica. */
  numeroRecibo: string | null;
  /** Instante del cobro, en ISO 8601 (en la linea sintetica, el de `fecha_hora_pago` de la venta). */
  fechaHora: string;
  /** Lo aplicado a ESTE fiado (no el total del cobro, que puede cubrir varios fiados). */
  monto: string;
  mediosPago: MedioDePagoDeCobro[];
  estado: EstadoCobro;
  /** Hasta cuando se puede anular el cobro (ISO 8601). Nulo si ya esta anulado y en la linea sintetica. */
  fechaHoraLimiteAnulacion: string | null;
  /** Nulo si el pago esta ACTIVO. */
  anulacion: AnulacionDeRenglon | null;
};

/** Pago de una venta (`pagos_venta`) reducido a lo que necesita la linea sintetica de Liquidar Fiado. */
export type PagoVentaDeLiquidacion = {
  idMedioPago: number;
  nombreMedioPago: string;
  /** Porcion base del pago, sin recargo ni descuento del medio: su suma es el importe adeudado del fiado. */
  montoBase: Decimal;
};

// --- UTILIDADES ---

/** Milisegundos que dura un minuto, para convertir la ventana de anulacion a un instante. */
const MILISEGUNDOS_POR_MINUTO = 60_000;

/** Convierte un importe exacto a texto con 2 decimales (la mitad hacia arriba). */
function formatearImporte(importe: Decimal): string {
  return redondearAMoneda(importe).toFixed(2);
}

/**
 * Calcula hasta cuando se puede anular un cobro: `minutosLimite` minutos desde la fecha del cobro mientras siga ACTIVO.
 * ATENCION: es la misma regla que aplica la regla pura `evaluarAnulacionCobro` de cuentas corrientes (la anulacion
 * de un cobro) y usa la misma constante de 15 minutos, `LIMITE_MINUTOS_ANULACION` de `ventas.service.ts`: quien llama la pasa
 * por parametro para que `shared` no importe de un modulo. Si cambia una de las dos reglas, hay que cambiar la otra
 * (igual que `calcularLimiteModificacionVenta` y `evaluarAnulacion` en ventas, o la de los cambios de mercaderia).
 * @param fechaHoraCobro Instante en que se registro el cobro.
 * @param estado Estado del cobro (o del renglon, el que este anulado): con ANULADO ya no hay ventana.
 * @param minutosLimite Minutos de la ventana (`LIMITE_MINUTOS_ANULACION`).
 * @returns El instante limite, o `null` si esta ANULADO.
 */
export function calcularLimiteAnulacionCobro(fechaHoraCobro: Date, estado: EstadoCobro, minutosLimite: number): Date | null {
  if (estado === "ANULADO") {
    return null;
  }
  return new Date(fechaHoraCobro.getTime() + minutosLimite * MILISEGUNDOS_POR_MINUTO);
}

// --- CONVERSION DE LO LEIDO ---

/**
 * Convierte un renglon de cobro leido de Prisma al tipo del dominio, con Decimal exacto.
 * La auditoria solo se arma si el renglon esta ANULADO y tiene todos sus datos (lo exige un CHECK de la base): un renglon
 * ACTIVO nunca tiene `anulacion`.
 */
export function convertirRenglonCobroLeido(renglon: RenglonCobroDePrisma): RenglonCobroLeido {
  const { estado, fechaHoraAnulacion, motivoAnulacion, usuarioAnulacion, origenAnulacion } = renglon;

  return {
    idCobroDeudor: renglon.idCobroDeudor,
    numeroRecibo: renglon.cobro.numeroRecibo,
    fechaHora: renglon.cobro.fechaHora,
    estadoCobro: renglon.cobro.estado,
    monto: aDecimal(renglon.monto),
    estado: renglon.estado,
    mediosPago: renglon.cobro.pagos.map((pago) => ({
      idMedioPago: pago.medioPago.idMedioPago,
      nombreMedioPago: pago.medioPago.nombre,
    })),
    anulacion:
      estado === "ANULADO" &&
      fechaHoraAnulacion !== null &&
      motivoAnulacion !== null &&
      usuarioAnulacion !== null &&
      origenAnulacion !== null
        ? { fechaHora: fechaHoraAnulacion, motivo: motivoAnulacion, usuario: usuarioAnulacion, origen: origenAnulacion }
        : null,
  };
}

// --- ARMADO DE LA RESPUESTA ---

/**
 * Convierte un renglon de cobro al pago de la respuesta.
 * El limite de anulacion es nulo si el renglon O su cobro estan anulados: un renglon anulado por anulacion de la venta
 * (`origen` VENTA) pertenece a un cobro que puede seguir ACTIVO, pero ese pago ya no se puede anular.
 * @param renglon Renglon leido.
 * @param minutosLimite Minutos de la ventana de anulacion (`LIMITE_MINUTOS_ANULACION`).
 */
export function construirPagoFiado(renglon: RenglonCobroLeido, minutosLimite: number): PagoFiado {
  const estadoEfectivo: EstadoCobro = renglon.estado === "ANULADO" || renglon.estadoCobro === "ANULADO" ? "ANULADO" : "ACTIVO";
  const limite = calcularLimiteAnulacionCobro(renglon.fechaHora, estadoEfectivo, minutosLimite);

  return {
    idCobroDeudor: renglon.idCobroDeudor,
    numeroRecibo: renglon.numeroRecibo,
    fechaHora: renglon.fechaHora.toISOString(),
    monto: formatearImporte(renglon.monto),
    mediosPago: renglon.mediosPago,
    estado: renglon.estado,
    fechaHoraLimiteAnulacion: limite === null ? null : limite.toISOString(),
    anulacion:
      renglon.anulacion === null
        ? null
        : {
            fechaHora: renglon.anulacion.fechaHora.toISOString(),
            motivo: renglon.anulacion.motivo,
            usuario: renglon.anulacion.usuario,
            origen: renglon.anulacion.origen,
          },
  };
}

/**
 * Arma la linea sintetica de un fiado liquidado con Liquidar Fiado: ese flujo cobra todo de una vez y deja `pagos_venta`
 * en lugar de renglones de cobro, asi que no tiene recibo ni cobro que anular. El monto es la suma de las porciones base
 * (sin recargo ni descuento del medio), que es el importe adeudado: coherente con `calcularImporteAdeudado`.
 * @param fechaHoraPago `fecha_hora_pago` de la venta: cuando se liquido.
 * @param pagosVenta Pagos de la venta, con su medio.
 */
function construirPagoSinteticoDeLiquidacion(fechaHoraPago: Date, pagosVenta: ReadonlyArray<PagoVentaDeLiquidacion>): PagoFiado {
  const monto = pagosVenta.reduce((suma, pago) => suma.plus(pago.montoBase), new Decimal(0));

  return {
    idCobroDeudor: null,
    numeroRecibo: null,
    fechaHora: fechaHoraPago.toISOString(),
    monto: formatearImporte(monto),
    mediosPago: pagosVenta.map((pago) => ({ idMedioPago: pago.idMedioPago, nombreMedioPago: pago.nombreMedioPago })),
    estado: "ACTIVO",
    fechaHoraLimiteAnulacion: null,
    anulacion: null,
  };
}

/** Lo que hace falta para armar los pagos de un fiado. */
export type DatosPagosFiado = {
  /** Renglones de cobro del fiado, de cualquier estado, ya ordenados por fecha del cobro ascendente. */
  renglones: ReadonlyArray<RenglonCobroLeido>;
  /** Resultado de `esVentaFiada`: una venta de contado no tiene pagos de fiado. */
  esFiado: boolean;
  /** `fecha_hora_pago` de la venta; nula si todavia no se cobro. */
  fechaHoraPago: Date | null;
  /** Pagos de la venta (`pagos_venta`); vacios salvo que se haya liquidado con Liquidar Fiado. */
  pagosVenta: ReadonlyArray<PagoVentaDeLiquidacion>;
  minutosLimite: number;
};

/**
 * Arma los pagos de un fiado: sus renglones de cobro (activos y anulados, con su auditoria) y, si se liquido con Liquidar
 * Fiado, UNA linea sintetica. La linea sintetica sale cuando el fiado tiene filas en `pagos_venta`, aunque tambien tenga
 * renglones anulados (Liquidar Fiado solo se bloquea con renglones ACTIVO). Una venta de contado devuelve una lista vacia.
 * Orden: fecha ascendente (los renglones ya vienen ordenados; el desempate conserva ese orden).
 * @returns Los pagos listos para la respuesta.
 */
export function armarPagosFiado(datos: DatosPagosFiado): PagoFiado[] {
  if (!datos.esFiado) {
    return [];
  }

  const pagos = datos.renglones.map((renglon) => construirPagoFiado(renglon, datos.minutosLimite));
  if (datos.pagosVenta.length > 0 && datos.fechaHoraPago !== null) {
    pagos.push(construirPagoSinteticoDeLiquidacion(datos.fechaHoraPago, datos.pagosVenta));
  }

  // El texto ISO 8601 en UTC ordena igual que el instante; `sort` es estable
  return pagos.sort((uno, otro) => Date.parse(uno.fechaHora) - Date.parse(otro.fechaHora));
}
