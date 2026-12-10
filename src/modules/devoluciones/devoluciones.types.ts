import type { z } from "zod";
import type { Decimal } from "../../shared/decimal.js";
import type {
  MedioPagoParaCambio,
  ProductoParaCambio,
  VentaParaReembolso,
} from "../cambios-mercaderia/cambios-mercaderia.types.js";
import type { FormatoVenta } from "../inventario/inventario.types.js";
import type { registrarDevolucionSchema, renglonDevueltoSchema, renglonEntregadoSchema } from "./devoluciones.schemas.js";

// --- TIPOS DE ENTRADA ---

/** Cuerpo validado de `POST /api/devoluciones`, inferido del esquema Zod. No incluye al usuario: sale del token. */
export type RegistrarDevolucionCuerpo = z.infer<typeof registrarDevolucionSchema>;

/** Un producto devuelto del cuerpo validado. */
export type RenglonDevueltoCuerpo = z.infer<typeof renglonDevueltoSchema>;

/** Un producto entregado del cuerpo validado. */
export type RenglonEntregadoCuerpo = z.infer<typeof renglonEntregadoSchema>;

/** Entrada completa del alta: el cuerpo del request mas el usuario, que viene del token ya verificado. */
export type RegistrarDevolucionInput = RegistrarDevolucionCuerpo & {
  /** Usuario de la sesion; nunca se toma del body. */
  idUsuario: number;
};

// --- TIPOS DEL DOCUMENTO ---

/** Que se hace con un producto devuelto. */
export type ResolucionDevolucion = RenglonDevueltoCuerpo["resolucion"];

/**
 * Que es el documento. No se guarda: se deriva de las resoluciones de sus renglones devueltos.
 * MIXTO tiene al menos un renglon CAMBIO y al menos uno REEMBOLSO.
 */
export type TipoDevolucion = ResolucionDevolucion | "MIXTO";

/** Hacia donde va el dinero del saldo neto en la caja. */
export type SentidoMovimientoCaja = "INGRESO" | "SALIDA" | "SIN_MOVIMIENTO";

// --- DATOS LEIDOS DE LA BASE ---
// Montos y cantidades como Decimal exacto (nunca `number`): asi no hay errores de coma flotante.

/** Producto leido con su fila bloqueada: los valores vigentes mas el stock, que no puede cambiar hasta el fin de la transaccion. */
export type ProductoBloqueado = ProductoParaCambio & {
  /** Stock fisico actual. */
  stockFisico: Decimal;
};

/**
 * Lo ya reconocido de la venta por una devolucion activa anterior: cantidad devuelta de un producto y el valor que se
 * le reconocio. Sale de los renglones (documentos nuevos) o de las columnas por producto (filas del modelo anterior).
 */
export type DevueltoPrevio = {
  idProducto: number;
  cantidad: Decimal;
  /** Valor reconocido: el prorrateado de un renglon, el monto de un reembolso o el credito de un cambio anterior. */
  valor: Decimal;
};

/**
 * Todo lo que el repository lee dentro de la transaccion y entrega al calculo puro.
 * Un recurso `null` significa que no existe (el calculo decide el 404); `medioPago` tambien es `null` si el body no lo pidio.
 */
export type LecturaDevolucion = {
  /** Los productos del documento y los granel de los que reciben bolsa abierta, ya bloqueados. */
  productos: ProductoBloqueado[];
  venta: VentaParaReembolso | null;
  /** Una fila por renglon (o por cambio anterior) activo de la venta. */
  devueltoPrevio: DevueltoPrevio[];
  medioPago: MedioPagoParaCambio | null;
  /** La caja abierta mas reciente; `null` si no hay ninguna. */
  idCaja: number | null;
};

// --- RESULTADO DEL CALCULO ---

/** Un renglon devuelto ya valuado, listo para persistir. */
export type RenglonDevueltoCalculado = {
  orden: number;
  idProducto: number;
  cantidad: Decimal;
  esBolsaAbierta: boolean;
  /** Kilos devueltos; solo con bolsa abierta (sin peso informado, el nominal de las bolsas). */
  pesoDevuelto: Decimal | null;
  resolucion: ResolucionDevolucion;
  motivo: string;
  /** Precio unitario del producto en la venta de origen. */
  precioUnitario: Decimal;
  /** Lo pagado que corresponde a este renglon, redondeado a centavos. */
  valorProrrateado: Decimal;
  idProductoStockIngresado: number;
  /** Unidades del producto ingresado, o kilos del granel con bolsa abierta. */
  cantidadStockIngresado: Decimal;
};

/** Un renglon entregado ya valuado, listo para persistir. */
export type RenglonEntregadoCalculado = {
  orden: number;
  idProducto: number;
  cantidad: Decimal;
  /** Precio de lista vigente. */
  precioUnitario: Decimal;
  /** Costo vigente, que se congela en el renglon. */
  costoUnitarioCongelado: Decimal;
  subtotal: Decimal;
};

/** Un cambio de stock de un producto: positivo ingresa, negativo descuenta. */
export type MovimientoDeStock = {
  idProducto: number;
  delta: Decimal;
};

/** Resultado de `calcularDevolucion`: todo lo que hay que escribir. */
export type DevolucionCalculada = {
  renglonesDevueltos: RenglonDevueltoCalculado[];
  renglonesEntregados: RenglonEntregadoCalculado[];
  /** Suma de los renglones devueltos con resolucion CAMBIO. */
  valorCambios: Decimal;
  /** Suma de los renglones devueltos con resolucion REEMBOLSO: es el dinero que sale. */
  valorReembolsos: Decimal;
  /** Suma de lo entregado. */
  valorEntregado: Decimal;
  /** Entregado - devuelto, con signo: positivo es ingreso a la caja y negativo es salida. */
  saldoNeto: Decimal;
  /** Medio con el que se cobra o se devuelve el neto; `null` con neto cero. */
  idMedioPago: number | null;
  /** Solo con efectivo y neto positivo, si el cliente informo lo recibido. */
  montoRecibido: Decimal | null;
  vuelto: Decimal | null;
  idCaja: number;
  /** Un movimiento por producto, ordenados por `idProducto`; solo los que cambian el stock. */
  movimientosStock: MovimientoDeStock[];
};

// --- DOCUMENTO RELEIDO ---

/** Renglon devuelto tal como lo lee la relectura, con los nombres vigentes de los productos. */
export type RenglonDevueltoLeido = {
  orden: number;
  idProducto: number;
  nombreProducto: string;
  formatoVenta: FormatoVenta;
  cantidad: Decimal;
  esBolsaAbierta: boolean;
  pesoDevuelto: Decimal | null;
  resolucion: ResolucionDevolucion;
  motivo: string | null;
  precioUnitario: Decimal;
  valorProrrateado: Decimal;
  idProductoStockIngresado: number;
  nombreProductoStockIngresado: string;
  cantidadStockIngresado: Decimal;
};

/** Renglon entregado tal como lo lee la relectura. */
export type RenglonEntregadoLeido = {
  orden: number;
  idProducto: number;
  nombreProducto: string;
  formatoVenta: FormatoVenta;
  cantidad: Decimal;
  precioUnitario: Decimal;
  subtotal: Decimal;
};

/** Documento completo releido dentro de la misma transaccion del alta. */
export type DevolucionDetalleLeida = {
  idCambio: number;
  fechaHora: Date;
  estado: "ACTIVO" | "ANULADO";
  idCaja: number;
  /** Entregado - devuelto, con signo. */
  saldoNeto: Decimal;
  ventaOriginal: { idVenta: number; numeroComprobante: string | null } | null;
  renglonesDevueltos: RenglonDevueltoLeido[];
  renglonesEntregados: RenglonEntregadoLeido[];
  medioPago: { idMedioPago: number; nombre: string } | null;
  montoRecibido: Decimal | null;
  vuelto: Decimal | null;
  vendedor: { idUsuario: number; nombre: string };
};

/** Resultado de la transaccion del alta: lo calculado y el documento releido, que es lo que se devuelve al front. */
export type ResultadoAltaDevolucion = {
  persistido: DevolucionCalculada;
  detalle: DevolucionDetalleLeida;
};

// --- RESPUESTA HTTP ---
// Importes como texto con 2 decimales y cantidades como texto con 3, igual que cambios y reembolsos.

/** Renglon devuelto de la respuesta. */
export type RenglonDevueltoRespuesta = {
  orden: number;
  idProducto: number;
  nombreProducto: string;
  formatoVenta: FormatoVenta;
  /** Con bolsa abierta son bolsas enteras. */
  cantidadDevuelta: string;
  esBolsaAbierta: boolean;
  /** Kilos devueltos; nulo si no es bolsa abierta. */
  pesoDevuelto: string | null;
  resolucion: ResolucionDevolucion;
  /** Nulo solo en renglones rellenados desde cambios anteriores sin motivo. */
  motivoCambio: string | null;
  /** Precio unitario del producto en la venta de origen. */
  precioUnitario: string;
  /** Lo pagado que corresponde a este renglon. */
  valorProrrateado: string;
  /** Producto que recibio el stock: el devuelto, o su granel si fue bolsa abierta. */
  productoStockIngresado: {
    idProducto: number;
    nombreProducto: string;
    /** Kilos que ingresaron al granel; nulo sin bolsa abierta (las unidades ya figuran en `cantidadDevuelta`). */
    cantidadStockIngresado: string | null;
  };
};

/** Renglon entregado de la respuesta. */
export type RenglonEntregadoRespuesta = {
  orden: number;
  idProducto: number;
  nombreProducto: string;
  formatoVenta: FormatoVenta;
  cantidadEntregada: string;
  /** Precio de lista vigente al momento de la devolucion. */
  precioUnitario: string;
  subtotal: string;
};

/** Documento de la respuesta del alta. */
export type DevolucionDetalle = {
  /** Es el `idCambio` de siempre: la misma id sirve en `/api/cambios-mercaderia`. */
  idCambio: number;
  fechaHora: string;
  estado: "ACTIVO" | "ANULADO";
  tipo: TipoDevolucion;
  ventaVinculada: { idVenta: number; numeroComprobante: string | null } | null;
  renglonesDevueltos: RenglonDevueltoRespuesta[];
  renglonesEntregados: RenglonEntregadoRespuesta[];
  /** Suma de lo devuelto (cambios y reembolsos). */
  valorDevuelto: string;
  valorCambios: string;
  valorReembolsos: string;
  valorEntregado: string;
  /** Entregado - devuelto, con signo. */
  saldoNeto: string;
  /** El unico movimiento de caja del documento. */
  movimientoCaja: {
    sentido: SentidoMovimientoCaja;
    /** Valor absoluto del saldo neto. */
    monto: string;
    idCaja: number;
  };
  /** Medio con el que se cobro o se devolvio el neto; nulo con neto cero. */
  pago: {
    idMedioPago: number;
    nombreMedioPago: string;
    montoRecibido: string | null;
    vuelto: string | null;
  } | null;
  vendedor: { idUsuario: number; nombre: string };
};

/** Respuesta 201 de `POST /api/devoluciones`. */
export type RegistrarDevolucionResponse = {
  exito: true;
  mensaje: string;
  fechaHoraServidor: string;
  devolucion: DevolucionDetalle;
};
