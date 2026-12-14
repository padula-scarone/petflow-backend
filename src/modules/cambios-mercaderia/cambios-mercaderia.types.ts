import type { z } from "zod";
import type { DatosEnvioVenta } from "../../shared/datos-envio-venta.js";
import type { Decimal } from "../../shared/decimal.js";
import type { FormatoVenta, ProductoGranelAsociado } from "../inventario/inventario.types.js";
import type { PaginacionHistorial, TipoMedioPago } from "../ventas/ventas.types.js";
import type {
  anularCambioCuerpoSchema,
  anularCambioParametrosSchema,
  consultarCambioSchema,
  consultarHistorialCambiosSchema,
  ESTADOS_CAMBIO_HISTORIAL,
  registrarCambioSchema,
  registrarReembolsoSchema,
  VINCULOS_CAMBIO_HISTORIAL,
} from "./cambios-mercaderia.schemas.js";

// --- TIPOS DE ENTRADA ---

/** Cuerpo validado de `POST /api/cambios-mercaderia`, inferido del esquema Zod. No incluye al usuario: sale del token. */
export type RegistrarCambioCuerpo = z.infer<typeof registrarCambioSchema>;

/** Entrada completa del alta: el cuerpo del request más el usuario, que viene del token ya verificado. */
export type RegistrarCambioInput = RegistrarCambioCuerpo & {
  /** Usuario de la sesión; nunca se toma del body. */
  idUsuario: number;
};

/** Cuerpo validado de `POST /api/cambios-mercaderia/reembolsos`, inferido del esquema Zod. */
export type RegistrarReembolsoCuerpo = z.infer<typeof registrarReembolsoSchema>;

/** Entrada completa del reembolso: el cuerpo del request más el usuario del token. */
export type RegistrarReembolsoInput = RegistrarReembolsoCuerpo & {
  /** Usuario de la sesión; nunca se toma del body. */
  idUsuario: number;
};

// --- TIPO DE REGISTRO ---

/**
 * Qué es el registro: un cambio (entrega otro producto) o un reembolso (devuelve dinero y no entrega nada).
 * No se guarda: se deriva de `monto_reembolsado`, que solo tiene valor en un reembolso.
 */
export type TipoCambio = "CAMBIO" | "REEMBOLSO";

// --- DATOS LEÍDOS DE LA BASE ---
// Montos y cantidades como Decimal exacto (nunca `number`): así no hay errores de coma flotante.

/** Producto granel asociado a un producto por unidad, con su id para saber a quién ingresa el stock. */
export type ProductoGranelParaCambio = ProductoGranelAsociado & {
  idProducto: number;
};

/** Producto leído para un cambio, con los valores vigentes al momento de registrarlo. */
export type ProductoParaCambio = {
  idProducto: number;
  nombre: string;
  /** UNIDAD solo admite cantidades enteras; GRANEL admite decimales. */
  formatoVenta: FormatoVenta;
  activo: boolean;
  /** Precio de venta actual, en pesos. */
  precioVenta: Decimal;
  /** Costo actual, en pesos. Se congela en el cambio solo si el producto es el entregado. */
  costoActual: Decimal;
  /** Kilos por unidad; nulo si no está cargado. */
  pesoUnitario: Decimal | null;
  /** Producto GRANEL asociado; nulo si el producto no lo tiene. */
  productoGranel: ProductoGranelParaCambio | null;
};

/** Estados que puede tener la venta a la que se vincula un cambio. */
export type EstadoVentaOriginal = "COMPLETADA" | "PENDIENTE_PAGO" | "ANULADA";

/** Un detalle de la venta original: lo necesario para validar la cantidad y tomar el precio vendido. */
export type DetalleVentaLeido = {
  idProducto: number;
  /** Cantidad vendida. */
  cantidad: Decimal;
  /** Precio unitario congelado en la venta, en pesos. */
  precioUnitario: Decimal;
};

/** Venta original leída para vincular un cambio, con sus detalles ordenados por `idDetalle`. */
export type VentaOriginalLeida = {
  idVenta: number;
  estado: EstadoVentaOriginal;
  detalles: DetalleVentaLeido[];
};

/**
 * Medio de pago leído para el saldo: importa que exista, esté activo y su tipo (solo el efectivo admite monto recibido).
 * El cambio no aplica recargo ni descuento.
 */
export type MedioPagoParaCambio = {
  idMedioPago: number;
  activo: boolean;
  tipo: TipoMedioPago;
};

/**
 * Todo lo que el repository lee dentro de la transacción y entrega al cálculo puro.
 * Un recurso `null` significa que no existe (el cálculo decide el 404); `ventaOriginal` y `medioPago`
 * también son `null` si el body no los pidió.
 */
export type LecturaCambio = {
  devuelto: ProductoParaCambio | null;
  entregado: ProductoParaCambio | null;
  ventaOriginal: VentaOriginalLeida | null;
  /** Suma de lo devuelto en cambios ACTIVO de esa venta y ese producto; 0 si no hay ticket. */
  cantidadYaDevuelta: Decimal;
  medioPago: MedioPagoParaCambio | null;
};

// --- DATOS LEÍDOS PARA UN REEMBOLSO ---

/** Detalle de la venta para un reembolso: suma el subtotal, base del prorrateo de lo pagado. */
export type DetalleVentaParaReembolso = DetalleVentaLeido & {
  /** Subtotal de la línea, sin descuento manual ni ajuste del medio de pago. */
  subtotal: Decimal;
};

/** Venta leída para un reembolso. */
export type VentaParaReembolso = {
  idVenta: number;
  estado: EstadoVentaOriginal;
  /** Se vendió al fiado, esté o no cobrada (criterio en `leerVentaParaReembolso`). */
  esFiada: boolean;
  /** Suma de los subtotales, antes del descuento manual. */
  subtotalBruto: Decimal;
  /** Lo que el cliente pagó de verdad: suma de `monto_final` de sus pagos, con descuento manual y ajuste del medio. */
  totalPagado: Decimal;
  detalles: DetalleVentaParaReembolso[];
};

/** Lo que el repository lee dentro de la transacción para el cálculo del reembolso. `null` = no existe. */
export type LecturaReembolso = {
  devuelto: ProductoParaCambio | null;
  ventaOriginal: VentaParaReembolso | null;
  /** Suma de lo devuelto en cambios y reembolsos ACTIVOS de esa venta y ese producto. */
  cantidadYaDevuelta: Decimal;
  /** Suma de los reembolsos ACTIVOS de la venta, de todos sus productos. */
  montoYaReembolsado: Decimal;
  medioPago: MedioPagoParaCambio | null;
};

/** Resultado de `calcularReembolso`, listo para persistir. */
export type ReembolsoCalculado = {
  cantidadDevuelta: Decimal;
  /** Producto que recibe el ingreso: el mismo devuelto, o su granel si es bolsa abierta. */
  idProductoStockIngresado: number;
  /** Unidades del producto ingresado, o kilos si ingresa a granel. */
  cantidadStockIngresado: Decimal;
  /** Precio unitario del ticket; con bolsa abierta es el precio de la bolsa. */
  precioUnitarioDevuelto: Decimal;
  /** Dinero a devolver, redondeado a centavos y siempre mayor a 0. */
  montoReembolsado: Decimal;
  idMedioPago: number;
};

// --- RESULTADO DEL CÁLCULO ---

/** Resultado completo de `calcularCambio`, listo para persistir. */
export type CambioCalculado = {
  cantidadDevuelta: Decimal;
  /** Producto que recibe el ingreso: el mismo devuelto, o su granel si es bolsa abierta. */
  idProductoStockIngresado: number;
  /** Unidades del producto ingresado, o kilos si ingresa a granel. */
  cantidadStockIngresado: Decimal;
  /** Precio unitario del devuelto: el del ticket o, sin él, el vigente. Con bolsa abierta es el precio de la bolsa. */
  precioUnitarioDevuelto: Decimal;
  cantidadEntregada: Decimal;
  precioUnitarioEntregado: Decimal;
  costoUnitarioEntregado: Decimal;
  /** Crédito del producto devuelto, redondeado a centavos. Con bolsa abierta, el de la fracción de bolsa devuelta. */
  valorDevuelto: Decimal;
  /** Valor de lo entregado (precio × cantidad), redondeado a centavos. */
  valorEntregado: Decimal;
  /** Diferencia a favor del local: nunca negativa (no hay reembolsos). */
  saldo: Decimal;
  /** Nulo si el saldo es 0. */
  idMedioPago: number | null;
  /** Solo con medio en efectivo y saldo mayor a 0, si el cuerpo informó el monto; nulo en otro caso. */
  montoRecibido: Decimal | null;
  /** Monto recibido menos saldo; nulo cuando `montoRecibido` es nulo. */
  vuelto: Decimal | null;
};

/**
 * Qué producto recibe el ingreso al stock y cuánto entra. Con bolsa abierta trae además el peso nominal de una
 * bolsa, que es la base de la fracción con la que se valúa el crédito.
 */
export type IngresoAlStockCalculado = Pick<CambioCalculado, "idProductoStockIngresado" | "cantidadStockIngresado"> & {
  /** Kilos que pesa una bolsa; nulo si no es bolsa abierta (el crédito es precio × cantidad). */
  pesoNominalUnitario: Decimal | null;
};

// --- DATOS PERSISTIDOS Y RESPUESTA HTTP ---

/** Resultado de la transacción del reembolso: lo calculado y el registro releído. */
export type ResultadoAltaReembolso = {
  persistido: ReembolsoCalculado;
  detalle: CambioDetalleLeido;
};

/** Datos del cambio ya guardado que necesita el service para armar la respuesta. */
export type CambioPersistido = CambioCalculado & {
  idCambio: number;
  fechaHora: Date;
  idVentaOriginal: number | null;
  idProductoDevuelto: number;
  esBolsaAbierta: boolean;
  idProductoEntregado: number;
};

/**
 * Resultado de la transacción del alta: lo calculado y persistido más el cambio releído dentro de la misma
 * transacción, que es lo que se devuelve al front.
 */
export type ResultadoAltaCambio = {
  persistido: CambioPersistido;
  detalle: CambioDetalleLeido;
};

/**
 * Cambio de la respuesta de `POST /api/cambios-mercaderia`: el mismo contenido que el detalle (`CambioDetalle`)
 * más los campos planos que ya devolvía el alta, que se conservan para no romper a quien los lea.
 * Montos como texto con 2 decimales, cantidades con 3.
 */
export type CambioRegistrado = CambioDetalle & {
  idVentaOriginal: number | null;
  idProductoDevuelto: number;
  cantidadDevuelta: string;
  esBolsaAbierta: boolean;
  precioUnitarioDevuelto: string;
  idProductoStockIngresado: number;
  /** Unidades del producto ingresado, o kilos si `esBolsaAbierta`. */
  cantidadStockIngresado: string;
  /** Nulo en un reembolso, igual que la cantidad y el precio entregados. */
  idProductoEntregado: number | null;
  cantidadEntregada: string | null;
  precioUnitarioEntregado: string | null;
  /** Medio del saldo cobrado o, en un reembolso, del dinero devuelto. */
  idMedioPago: number | null;
};

/** Respuesta exitosa de `POST /api/cambios-mercaderia`. */
export type RegistrarCambioResponse = {
  exito: true;
  mensaje: string;
  /** Hora del servidor al responder (ISO 8601): el front la compara con `cambio.fechaHoraLimiteModificacion`. */
  fechaHoraServidor: string;
  cambio: CambioRegistrado;
};

// --- HISTORIAL DE CAMBIOS: ENTRADA Y FILTRO ---

/** Query validada de `GET /api/cambios-mercaderia`, inferida del esquema Zod (ya con valores por defecto aplicados). */
export type ConsultarHistorialCambiosInput = z.infer<typeof consultarHistorialCambiosSchema>;

/** Estados consultables en el historial de cambios. */
export type EstadoCambioHistorial = (typeof ESTADOS_CAMBIO_HISTORIAL)[number];

/** Vínculos filtrables: con venta original (`VINCULADO`) o sin ella (`DESVINCULADO`). */
export type VinculoCambioHistorial = (typeof VINCULOS_CAMBIO_HISTORIAL)[number];

/** Filtros del historial ya traducidos a valores listos para consultar. Todos se combinan con AND. */
export type FiltroHistorialCambios = {
  /** Límite inferior inclusivo: 00:00 (hora de Argentina) del día `fechaDesde`. */
  fechaDesdeInclusiva?: Date;
  /** Límite superior exclusivo: 00:00 (hora de Argentina) del día siguiente a `fechaHasta`. */
  fechaHastaExclusiva?: Date;
  /** Solo cambios cuyo producto devuelto o entregado es este. */
  idProducto?: number;
  estado?: EstadoCambioHistorial;
  vinculo?: VinculoCambioHistorial;
  /** Solo cambios cuyo saldo se cobró con este medio; los de saldo 0 (sin medio) nunca coinciden. */
  idMedioPago?: number;
};

// --- HISTORIAL DE CAMBIOS: DATOS DE LA BASE ---
// Cantidades y saldo como Decimal exacto, como el resto del módulo.

/** Fila del historial tal como la entrega el repositorio: solo las columnas de la grilla. */
export type FilaHistorialCambio = {
  idCambio: number;
  fechaHora: Date;
  estado: EstadoCambioHistorial;
  idVentaOriginal: number | null;
  /** Nulo sin venta original, o si la venta es anterior al backfill del comprobante. */
  numeroComprobanteVentaOriginal: string | null;
  idProductoDevuelto: number;
  /** Nombre vigente del producto (no se congela en el cambio). */
  nombreProductoDevuelto: string;
  formatoVentaProductoDevuelto: FormatoVenta;
  cantidadDevuelta: Decimal;
  esBolsaAbierta: boolean;
  /**
   * Lo que entró al stock: unidades si no es bolsa abierta (el alta guarda la cantidad devuelta) o kilos si lo es.
   * Se tipa con nulo por defensa: la columna es NOT NULL, así que hoy el repositorio siempre entrega un número.
   */
  cantidadStockIngresado: Decimal | null;
  /** Los cuatro datos del entregado son nulos en un reembolso. */
  idProductoEntregado: number | null;
  nombreProductoEntregado: string | null;
  formatoVentaProductoEntregado: FormatoVenta | null;
  cantidadEntregada: Decimal | null;
  saldoResultante: Decimal;
  idMedioPago: number | null;
  /** Nombre vigente del medio de pago; nulo si el cambio no tuvo saldo. */
  nombreMedioPago: string | null;
  /** Dinero devuelto; nulo si es un cambio. */
  montoReembolsado: Decimal | null;
};

/** Una página de filas más el total de registros que cumplen el filtro (sin paginar). */
export type PaginaHistorialCambios = {
  filas: FilaHistorialCambio[];
  totalRegistros: number;
};

// --- HISTORIAL DE CAMBIOS: RESPUESTA HTTP ---

/** Fila de la grilla de historial en la respuesta. Cantidades como texto con 3 decimales y saldo con 2. */
export type CambioHistorial = {
  idCambio: number;
  /** `DEVOLUCION-` mas `idCambio`. No se guarda: se arma al responder (ver `formatearNumeroDevolucion`). */
  numeroDevolucion: string;
  /** Fecha y hora en formato ISO 8601. */
  fechaHora: string;
  estado: EstadoCambioHistorial;
  /**
   * Hasta cuándo se puede anular o editar (ISO 8601): `fechaHora` más `LIMITE_MINUTOS_ANULACION`.
   * Nulo si el cambio está anulado: ya no tiene ventana.
   */
  fechaHoraLimiteModificacion: string | null;
  idVentaOriginal: number | null;
  numeroComprobanteVentaOriginal: string | null;
  idProductoDevuelto: number;
  nombreProductoDevuelto: string;
  formatoVentaProductoDevuelto: FormatoVenta;
  cantidadDevuelta: string;
  esBolsaAbierta: boolean;
  /** Kilos que ingresaron al granel si es bolsa abierta; nulo en caso contrario. */
  cantidadStockIngresado: string | null;
  /** Los cuatro datos del entregado son nulos en un reembolso. */
  idProductoEntregado: number | null;
  nombreProductoEntregado: string | null;
  formatoVentaProductoEntregado: FormatoVenta | null;
  cantidadEntregada: string | null;
  saldoResultante: string;
  /** Medio del saldo cobrado o, en un reembolso, del dinero devuelto. */
  idMedioPago: number | null;
  nombreMedioPago: string | null;
  tipo: TipoCambio;
  /** Dinero devuelto, con 2 decimales; nulo si es un cambio. */
  montoReembolsado: string | null;
};

/** Respuesta exitosa de `GET /api/cambios-mercaderia`. Una página fuera de rango devuelve `cambios` vacío. */
export type ConsultarHistorialCambiosResponse = {
  exito: true;
  /** Hora del servidor al responder (ISO 8601): el front la compara con `fechaHoraLimiteModificacion`. */
  fechaHoraServidor: string;
  cambios: CambioHistorial[];
  paginacion: PaginacionHistorial;
};

// --- DETALLE DE UN CAMBIO: ENTRADA ---

/** Parámetro de ruta validado de `GET /api/cambios-mercaderia/:idCambio`, inferido del esquema Zod. */
export type ConsultarCambioInput = z.infer<typeof consultarCambioSchema>;

// --- DETALLE DE UN CAMBIO: DATOS DE LA BASE ---
// Cantidades e importes como Decimal exacto; las fechas, como `Date`.

/** Persona de una auditoría o del registro del cambio: quien lo cargó o quien lo anuló. */
export type UsuarioCambio = {
  idUsuario: number;
  nombre: string;
};

/** Cambio completo tal como lo entrega el repositorio: sin cálculos, solo lo que está guardado y los nombres vigentes. */
export type CambioDetalleLeido = {
  idCambio: number;
  fechaHora: Date;
  estado: EstadoCambioHistorial;
  /** Nulo en los cambios anteriores a que se registrara el motivo. */
  motivoCambio: string | null;
  /** Verdadero si es una devolución con renglones: sus datos viven en los renglones y se consultan en `GET /api/devoluciones/:idCambio`. */
  conRenglones: boolean;
  /** Venta a la que se vinculó el cambio, con sus datos de envío; nulo si es un cambio aislado. */
  ventaOriginal:
    | ({
        idVenta: number;
        /** Nulo solo en datos anteriores al backfill del comprobante. */
        numeroComprobante: string | null;
      } & DatosEnvioVenta)
    | null;
  productoDevuelto: {
    idProducto: number;
    nombre: string;
    formatoVenta: FormatoVenta;
    cantidadDevuelta: Decimal;
    esBolsaAbierta: boolean;
    /** Precio unitario congelado al registrar el cambio; con bolsa abierta es el precio de la bolsa. */
    precioUnitario: Decimal;
  };
  /** Producto que recibió el stock: el devuelto, o su granel si fue bolsa abierta. La columna es NOT NULL. */
  productoStockIngresado: {
    idProducto: number;
    nombre: string;
    /** Unidades del producto ingresado, o kilos si ingresó a granel. */
    cantidadStockIngresado: Decimal;
  };
  /** Nulo en un reembolso, que no entrega nada. */
  productoEntregado: {
    idProducto: number;
    nombre: string;
    formatoVenta: FormatoVenta;
    cantidadEntregada: Decimal;
    /** Precio unitario congelado al registrar el cambio. */
    precioUnitario: Decimal;
  } | null;
  saldoResultante: Decimal;
  /** Dinero devuelto; nulo si es un cambio. */
  montoReembolsado: Decimal | null;
  /** Medio del saldo cobrado o del reembolso; nulo en un cambio sin saldo. */
  medioPago: { idMedioPago: number; nombre: string } | null;
  /** Solo efectivo con monto recibido informado; nulo en otro caso y en cambios anteriores. */
  montoRecibido: Decimal | null;
  vuelto: Decimal | null;
  vendedor: UsuarioCambio;
  /** Nulo mientras el cambio no esté anulado o si se anuló antes de que se registrara la auditoría. */
  anulacion: { fechaHora: Date; usuario: UsuarioCambio; motivo: string } | null;
};

// --- DETALLE DE UN CAMBIO: RESPUESTA HTTP ---

/** Artículo devuelto en la respuesta del detalle. Cantidad con 3 decimales e importes con 2, como texto. */
export type ArticuloDevueltoDetalle = {
  idProducto: number;
  nombreProducto: string;
  formatoVenta: FormatoVenta;
  cantidadDevuelta: string;
  esBolsaAbierta: boolean;
  /** Precio unitario congelado al registrar el cambio; con bolsa abierta es el precio de la bolsa. */
  precioUnitario: string;
  /** Crédito del devuelto; con bolsa abierta, el de la fracción de bolsa que se devolvió. */
  subtotal: string;
};

/** Artículo entregado en la respuesta del detalle. Cantidad con 3 decimales e importes con 2, como texto. */
export type ArticuloEntregadoDetalle = {
  idProducto: number;
  nombreProducto: string;
  formatoVenta: FormatoVenta;
  cantidadEntregada: string;
  /** Precio unitario congelado al registrar el cambio. */
  precioUnitario: string;
  /** Valor de lo entregado: precio unitario × cantidad, redondeado a centavos. */
  subtotal: string;
};

/**
 * Cambio completo de `GET /api/cambios-mercaderia/:idCambio` y del `POST`.
 * Cantidades como texto con 3 decimales e importes como texto con 2.
 */
export type CambioDetalle = {
  idCambio: number;
  /** `DEVOLUCION-` mas `idCambio`. No se guarda: se arma al responder (ver `formatearNumeroDevolucion`). */
  numeroDevolucion: string;
  /** Fecha y hora en formato ISO 8601. */
  fechaHora: string;
  estado: EstadoCambioHistorial;
  /** Hasta cuándo se puede anular o editar (ISO 8601); nulo si el cambio está anulado. */
  fechaHoraLimiteModificacion: string | null;
  /** Nulo en los cambios anteriores a que se registrara el motivo. */
  motivoCambio: string | null;
  /**
   * Venta original con sus datos de envío (modalidad, dirección, destinatario, fecha y horario de entrega, con el mismo formato que
   * `GET /api/ventas/:idVenta`). Nulo si el cambio es aislado.
   */
  ventaVinculada: ({ idVenta: number; numeroComprobante: string | null } & DatosEnvioVenta) | null;
  articuloDevuelto: ArticuloDevueltoDetalle;
  /** Producto que recibió el stock: el devuelto, o su granel si fue bolsa abierta. */
  productoStockIngresado: {
    idProducto: number;
    nombreProducto: string;
    /** Kilos que ingresaron al granel si fue bolsa abierta; nulo en otro caso. */
    cantidadStockIngresado: string | null;
  };
  /** Nulo en un reembolso. */
  articuloEntregado: ArticuloEntregadoDetalle | null;
  /** Crédito del producto devuelto: igual al subtotal del devuelto. En un reembolso es el monto reembolsado. */
  valorDevuelto: string;
  /** Valor de lo entregado: igual al subtotal del entregado. Nulo en un reembolso. */
  valorEntregado: string | null;
  saldoResultante: string;
  /** Nulo si el cambio no tuvo saldo que cobrar. */
  pagoSaldo: {
    idMedioPago: number;
    nombreMedioPago: string;
    /** Solo efectivo con monto recibido informado. */
    montoRecibido: string | null;
    vuelto: string | null;
  } | null;
  vendedor: UsuarioCambio;
  /** Nulo mientras el cambio no esté anulado o si se anuló antes de que se registrara la auditoría. */
  anulacion: { fechaHora: string; usuario: UsuarioCambio; motivo: string } | null;
  tipo: TipoCambio;
  /** Dinero devuelto, con 2 decimales; nulo si es un cambio. */
  montoReembolsado: string | null;
  /** Con qué medio se devolvió el dinero; nulo si es un cambio. */
  medioReembolso: { idMedioPago: number; nombreMedioPago: string } | null;
};

/** Respuesta exitosa de `GET /api/cambios-mercaderia/:idCambio`. */
export type ConsultarCambioResponse = {
  exito: true;
  /** Hora del servidor al responder (ISO 8601): el front la compara con `fechaHoraLimiteModificacion`. */
  fechaHoraServidor: string;
  cambio: CambioDetalle;
};

// --- ANULACIÓN DE UN CAMBIO: ENTRADA ---

/** Parámetro de ruta validado de `POST /api/cambios-mercaderia/:idCambio/anulacion`, inferido del esquema Zod. */
export type AnularCambioParametros = z.infer<typeof anularCambioParametrosSchema>;

/** Body validado de `POST /api/cambios-mercaderia/:idCambio/anulacion` (el motivo ya viene recortado), inferido del esquema Zod. */
export type AnularCambioCuerpo = z.infer<typeof anularCambioCuerpoSchema>;

/** Entrada completa de la anulación: el cambio de la ruta, el motivo del body y quien anula, que viene del token ya verificado. */
export type AnularCambioInput = AnularCambioParametros &
  AnularCambioCuerpo & {
    /** Usuario de la sesión que anula (no necesariamente el vendedor original); nunca se toma del body. */
    idUsuario: number;
  };

// --- ANULACIÓN DE UN CAMBIO: DATOS DE LA BASE Y DECISIÓN ---

/** Cambio leído para anularlo: solo lo necesario para validar estado, ventana y caja, y para calcular la reversión del stock. */
export type CambioAnulable = {
  idCambio: number;
  /** Cualquier estado: el service rechaza ANULADO. */
  estado: EstadoCambioHistorial;
  /** Verdadero en una devolución con renglones: esta ruta solo revertiría el stock de su primer renglón, así que la rechaza. */
  conRenglones: boolean;
  /** Origen de la ventana de anulación. */
  fechaHora: Date;
  /** Si es mayor a 0, el cambio cobró saldo y su anulación exige una caja abierta. */
  saldoResultante: Decimal;
  /** No nulo en un reembolso, cuya anulación exige caja abierta (el dinero vuelve a la caja). */
  montoReembolsado: Decimal | null;
  /** Producto entregado al cliente: la anulación le repone lo entregado. Nulo en un reembolso. */
  productoEntregado: { idProducto: number; nombre: string; cantidadEntregada: Decimal } | null;
  /** Producto que recibió el stock (el devuelto, o su granel si fue bolsa abierta): la anulación le descuenta lo que ingresó. */
  productoStockIngresado: { idProducto: number; nombre: string; cantidadStockIngresado: Decimal };
};

/** Movimiento de stock de la reversión: reponer lo entregado o descontar lo que ingresó. */
export type OperacionReversionStock = {
  idProducto: number;
  nombreProducto: string;
  tipo: "REPOSICION" | "DESCUENTO";
  /** Cantidad a mover: unidades, o kilos si el producto es el granel de una bolsa abierta. */
  cantidad: Decimal;
};

/** Resultado de `evaluarAnulacionCambio`: el cambio se puede anular y estos son los datos para transicionarlo y revertir el stock. */
export type DecisionAnulacionCambio = {
  /** Instante mínimo vigente: la `fechaHora` del cambio debe ser mayor o igual a este valor. */
  limiteVentana: Date;
  /** Instante de la anulación: el mismo `ahora` de la evaluación, para que ventana y auditoría usen un único reloj. */
  fechaHoraAnulacion: Date;
  /** Movimientos de stock ya en el orden en que deben aplicarse (ver `calcularReversionStock`). */
  operaciones: OperacionReversionStock[];
};

// --- ANULACIÓN DE UN CAMBIO: RESPUESTA HTTP ---

/** Respuesta exitosa de `POST /api/cambios-mercaderia/:idCambio/anulacion`. */
export type AnularCambioResponse = {
  exito: true;
  mensaje: string;
  /** Hora del servidor al responder (ISO 8601). */
  fechaHoraServidor: string;
  /** El mismo contenido que `GET /api/cambios-mercaderia/:idCambio`, ya con estado ANULADO y `anulacion` completa. */
  cambio: CambioDetalle;
};
