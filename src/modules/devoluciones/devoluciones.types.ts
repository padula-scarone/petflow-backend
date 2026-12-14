import type { z } from "zod";
import type { Decimal } from "../../shared/decimal.js";
import type {
  MedioPagoParaCambio,
  ProductoParaCambio,
  VentaParaReembolso,
} from "../cambios-mercaderia/cambios-mercaderia.types.js";
import type { FormatoVenta } from "../inventario/inventario.types.js";
import type {
  anularDevolucionCuerpoSchema,
  anularDevolucionParametrosSchema,
  consultarDevolucionSchema,
  consultarHistorialDevolucionesSchema,
  registrarDevolucionSchema,
  renglonDevueltoSchema,
} from "./devoluciones.schemas.js";

// --- TIPOS DE ENTRADA ---

/** Cuerpo validado de `POST /api/devoluciones`, inferido del esquema Zod. No incluye al usuario: sale del token. */
export type RegistrarDevolucionCuerpo = z.infer<typeof registrarDevolucionSchema>;

/** Un producto devuelto del cuerpo validado. */
export type RenglonDevueltoCuerpo = z.infer<typeof renglonDevueltoSchema>;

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
  /**
   * Id del documento (`cambios_mercaderia`): se consulta en `GET /api/devoluciones/:idCambio`. El de una devolucion con renglones
   * responde 409 `DEVOLUCION_CON_RENGLONES` en `GET /api/cambios-mercaderia/:idCambio` y no sale en el historial de cambios.
   */
  idCambio: number;
  /** `DEVOLUCION-` mas `idCambio`. No se guarda: se arma al responder (ver `formatearNumeroDevolucion`). */
  numeroDevolucion: string;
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

// --- CONSULTA: ENTRADA Y FILTRO ---

/** Query validada de `GET /api/devoluciones`, inferida del esquema Zod (con los valores por defecto ya aplicados). */
export type ConsultarHistorialDevolucionesInput = z.infer<typeof consultarHistorialDevolucionesSchema>;

/** Parametro de ruta validado de `GET /api/devoluciones/:idCambio`. */
export type ConsultarDevolucionInput = z.infer<typeof consultarDevolucionSchema>;

/** Estado de un documento: el enum de `cambios_mercaderia`. */
export type EstadoDevolucion = "ACTIVO" | "ANULADO";

/**
 * Filtro del historial ya traducido para el repositorio: las fechas son instantes y solo figuran los filtros presentes.
 * La fecha final es exclusiva (00:00 del dia siguiente, hora de Argentina) para que el dia indicado entre completo.
 */
export type FiltroHistorialDevoluciones = {
  fechaDesdeInclusiva?: Date;
  fechaHastaExclusiva?: Date;
  idVenta?: number;
  estado?: EstadoDevolucion;
  tipo?: TipoDevolucion;
};

// --- CONSULTA: LECTURA DEL HISTORIAL ---

/** Una fila del historial tal como la entrega el repositorio: importes exactos y los dos indicadores del tipo. */
export type FilaHistorialDevolucion = {
  idCambio: number;
  fechaHora: Date;
  estado: EstadoDevolucion;
  idVentaOriginal: number | null;
  numeroComprobanteVentaOriginal: string | null;
  cantidadRenglonesDevueltos: number;
  cantidadRenglonesEntregados: number;
  /** Hay al menos un renglon devuelto con resolucion CAMBIO. */
  hayRenglonCambio: boolean;
  /** Hay al menos un renglon devuelto con resolucion REEMBOLSO. */
  hayRenglonReembolso: boolean;
  /** Suma de `valor_prorrateado` de los renglones devueltos (hecha en SQL). */
  valorDevueltoTotal: Decimal;
  /** Suma de `subtotal` de los renglones entregados (hecha en SQL). */
  valorEntregadoTotal: Decimal;
  /** Entregado - devuelto, con signo. En un documento anterior se deriva de las columnas del modelo viejo. */
  saldoNeto: Decimal;
  medioPago: { idMedioPago: number; nombre: string } | null;
  /** Quien registro el documento (`cambios_mercaderia.id_usuario`). */
  vendedor: { idUsuario: number; nombre: string };
};

/** Pagina del historial y el total de documentos que cumplen el filtro. */
export type PaginaHistorialDevoluciones = {
  filas: FilaHistorialDevolucion[];
  totalRegistros: number;
};

// --- CONSULTA: LECTURA DEL DETALLE ---

/** Renglon devuelto tal como lo lee la consulta del detalle (los importes ya son Decimal exacto). */
export type RenglonDevueltoConsultado = RenglonDevueltoLeido;

/** Renglon entregado tal como lo lee la consulta del detalle. No incluye el costo congelado: nunca sale de la base. */
export type RenglonEntregadoConsultado = RenglonEntregadoLeido;

/** Documento completo para la consulta del detalle; sirve igual para documentos nuevos y para los anteriores. */
export type DevolucionConsultadaLeida = {
  idCambio: number;
  fechaHora: Date;
  estado: EstadoDevolucion;
  idCaja: number;
  /** Entregado - devuelto, con signo; derivado de las columnas del modelo viejo si el documento es anterior. */
  saldoNeto: Decimal;
  ventaOriginal: { idVenta: number; numeroComprobante: string | null } | null;
  medioPago: { idMedioPago: number; nombre: string } | null;
  montoRecibido: Decimal | null;
  vuelto: Decimal | null;
  vendedor: { idUsuario: number; nombre: string };
  /** Solo hay auditoria completa en un documento anulado despues de registrarla; en cualquier otro caso es nula. */
  anulacion: { fechaHora: Date; usuario: { idUsuario: number; nombre: string }; motivo: string } | null;
  renglonesDevueltos: RenglonDevueltoConsultado[];
  renglonesEntregados: RenglonEntregadoConsultado[];
};

// --- CONSULTA: RESPUESTA HTTP ---

/** Una fila del historial en la respuesta. Importes como texto con 2 decimales. */
export type DevolucionHistorial = {
  idCambio: number;
  /** `DEVOLUCION-` mas `idCambio`. No se guarda: se arma al responder (ver `formatearNumeroDevolucion`). */
  numeroDevolucion: string;
  fechaHora: string;
  estado: EstadoDevolucion;
  /** Hasta cuando se puede anular: `fechaHora` mas el plazo de anulacion (ISO 8601); nulo si el documento esta ANULADO. */
  fechaHoraLimiteModificacion: string | null;
  idVentaOriginal: number | null;
  numeroComprobanteVentaOriginal: string | null;
  /** Derivado de las resoluciones de los renglones devueltos; nulo si el documento todavia no tiene renglones (falta el relleno). */
  tipo: TipoDevolucion | null;
  cantidadRenglonesDevueltos: number;
  cantidadRenglonesEntregados: number;
  valorDevueltoTotal: string;
  valorEntregadoTotal: string;
  /** Entregado - devuelto, con signo. */
  saldoNeto: string;
  /** Sale siempre de `saldoNeto`: nunca de `monto_reembolsado` ni de `saldo_resultante`. */
  sentidoSaldoNeto: SentidoMovimientoCaja;
  medioPago: { idMedioPago: number; nombre: string } | null;
  /** Quien registro el documento: el mismo nombre de campo que en el detalle y en el alta. */
  vendedor: { idUsuario: number; nombre: string };
};

/** Respuesta 200 de `GET /api/devoluciones`. */
export type ConsultarHistorialDevolucionesResponse = {
  exito: true;
  fechaHoraServidor: string;
  devoluciones: DevolucionHistorial[];
  paginacion: {
    pagina: number;
    cantidadPorPagina: number;
    totalRegistros: number;
    totalPaginas: number;
  };
};

/** Documento de la respuesta del detalle. */
export type DevolucionConsultada = {
  idCambio: number;
  /** `DEVOLUCION-` mas `idCambio`. No se guarda: se arma al responder (ver `formatearNumeroDevolucion`). */
  numeroDevolucion: string;
  fechaHora: string;
  estado: EstadoDevolucion;
  /** Hasta cuando se puede anular: `fechaHora` mas el plazo de anulacion (ISO 8601); nulo si el documento esta ANULADO. */
  fechaHoraLimiteModificacion: string | null;
  tipo: TipoDevolucion | null;
  ventaOriginal: { idVenta: number; numeroComprobante: string | null } | null;
  valorDevueltoTotal: string;
  valorEntregadoTotal: string;
  saldoNeto: string;
  sentidoSaldoNeto: SentidoMovimientoCaja;
  medioPago: { idMedioPago: number; nombre: string } | null;
  montoRecibido: string | null;
  vuelto: string | null;
  idCaja: number;
  vendedor: { idUsuario: number; nombre: string };
  anulacion: { fechaHora: string; usuario: { idUsuario: number; nombre: string }; motivo: string } | null;
  renglonesDevueltos: RenglonDevueltoRespuesta[];
  renglonesEntregados: RenglonEntregadoRespuesta[];
};

/** Respuesta 200 de `GET /api/devoluciones/:idCambio`. */
export type ConsultarDevolucionResponse = {
  exito: true;
  fechaHoraServidor: string;
  devolucion: DevolucionConsultada;
};

// --- ANULACION: ENTRADA ---

/** Parametro de ruta validado de `POST /api/devoluciones/:idCambio/anulacion`, inferido del esquema Zod. */
export type AnularDevolucionParametros = z.infer<typeof anularDevolucionParametrosSchema>;

/** Body validado de `POST /api/devoluciones/:idCambio/anulacion` (el motivo ya viene recortado), inferido del esquema Zod. */
export type AnularDevolucionCuerpo = z.infer<typeof anularDevolucionCuerpoSchema>;

/** Entrada completa de la anulacion: el documento de la ruta, el motivo del body y quien anula, que viene del token ya verificado. */
export type AnularDevolucionInput = AnularDevolucionParametros &
  AnularDevolucionCuerpo & {
    /** Usuario de la sesion que anula (no necesariamente quien registro la devolucion); nunca se toma del body. */
    idUsuario: number;
  };

// --- ANULACION: DATOS DE LA BASE Y DECISION ---

/**
 * Documento leido con su fila bloqueada para anularlo: solo lo necesario para validar el tipo de documento, el estado, el
 * plazo y la caja, y para calcular la reversion del stock a partir de sus renglones.
 */
export type DevolucionAnulable = {
  idCambio: number;
  /** Cualquier estado: la decision rechaza ANULADO. */
  estado: EstadoDevolucion;
  /** Falso en un documento anterior a los renglones: se anula por la ruta vieja de cambios. */
  conRenglones: boolean;
  /** Origen del plazo de anulacion. */
  fechaHora: Date;
  /** Entregado - devuelto, con signo: si no es cero, anular mueve dinero y exige una caja abierta. */
  saldoNeto: Decimal;
  /** Lo que ingreso al stock por cada renglon devuelto (unidades, o kilos del granel con bolsa abierta). */
  renglonesDevueltos: Array<{ idProductoStockIngresado: number; cantidadStockIngresado: Decimal }>;
  /** Lo que salio del stock por cada renglon entregado. */
  renglonesEntregados: Array<{ idProducto: number; cantidad: Decimal }>;
};

/** Resultado de `evaluarAnulacionDevolucion`: el documento se puede anular y estos son los datos para anularlo y revertir el stock. */
export type DecisionAnulacionDevolucion = {
  /** Instante minimo vigente: la `fechaHora` del documento debe ser mayor o igual a este valor. */
  limiteVentana: Date;
  /** Instante de la anulacion: el mismo `ahora` de la evaluacion, para que plazo y auditoria usen un unico reloj. */
  fechaHoraAnulacion: Date;
  /** Un cambio de stock por producto (positivo repone, negativo descuenta), ordenados por `idProducto`; solo los que no son cero. */
  movimientosStock: MovimientoDeStock[];
};

/** Stock de un producto leido con su fila bloqueada, para verificar que la reversion no lo deje negativo. */
export type StockDeProducto = {
  idProducto: number;
  nombre: string;
  stockFisico: Decimal;
};

// --- ANULACION: RESPUESTA HTTP ---

/** Respuesta 200 de `POST /api/devoluciones/:idCambio/anulacion`: el mismo documento del detalle, ya ANULADO y con su anulacion completa. */
export type AnularDevolucionResponse = {
  exito: true;
  mensaje: string;
  fechaHoraServidor: string;
  devolucion: DevolucionConsultada;
};
