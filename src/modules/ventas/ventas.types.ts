import type { z } from "zod";
import type { FechaHorarioEntrega } from "../../shared/datos-envio-venta.js";
import type { Decimal } from "../../shared/decimal.js";
import type { EstadoCobro, PagoFiado, RenglonCobroLeido } from "../../shared/pagos-fiado.js";
import type { ReversionDePago } from "../../shared/reparto-reversion-cobro.js";
import type { Deudor } from "../deudores/deudores.types.js";
import type { DecimalExacto } from "../inventario/inventario.types.js";
import type {
  anularVentaCuerpoSchema,
  anularVentaParametrosSchema,
  consultarHistorialSchema,
  consultarResumenEnviosSchema,
  consultarVentaSchema,
  ESTADOS_ENTREGA,
  ESTADOS_VENTA_HISTORIAL,
  liquidarFiadoParametrosSchema,
  liquidarFiadoSchema,
  marcarEntregaCuerpoSchema,
  marcarEntregaParametrosSchema,
  registrarVentaSchema,
  TIPOS_ENVIO,
  TIPOS_ENVIO_FILTRO,
} from "./ventas.schemas.js";

// --- TIPOS DE ENTRADA ---

/** Cuerpo validado de `POST /api/ventas`, inferido del esquema Zod. No incluye al vendedor: sale del token. */
export type RegistrarVentaCuerpo = z.infer<typeof registrarVentaSchema>;

/** Entrada completa del alta: el cuerpo del request más el vendedor, que viene del token ya verificado. */
export type RegistrarVentaInput = RegistrarVentaCuerpo & {
  /** Usuario de la sesión; nunca se toma del body. */
  idUsuario: number;
};

/** Canal por el que se originó la venta. */
export type OrigenVenta = RegistrarVentaCuerpo["origen"];

/** Forma de entrega de la mercadería. */
export type ModalidadEntrega = RegistrarVentaCuerpo["modalidadEntrega"];

/** Estados con los que puede nacer una venta: cobrada o fiado. */
export type EstadoVenta = "COMPLETADA" | "PENDIENTE_PAGO";

// --- SEGUIMIENTO DEL ENVÍO ---

/** Quién lleva el envío. */
export type TipoEnvio = (typeof TIPOS_ENVIO)[number];

/** Valor del filtro `estadoEntrega` del historial. */
export type EstadoEntrega = (typeof ESTADOS_ENTREGA)[number];

/** Datos de seguimiento que se cargan al registrar un envío. Los tres son nulos con retiro y si no se indicaron. */
export type DatosSeguimientoEnvio = {
  tipoEnvio: TipoEnvio | null;
  /** Solo dígitos, ya normalizado. Dato personal: no va al historial, a errores ni a logs. */
  telefonoEnvio: string | null;
  /** Indicaciones para la entrega. Dato personal: mismo trato que el teléfono. */
  notasEnvio: string | null;
};

// --- DEUDOR DE LA VENTA ---
// El deudor completo (`Deudor`) se toma del módulo deudores. Deuda técnica: importación entre módulos.

/**
 * Deudor reducido a lo que muestra la grilla del historial: sin DNI ni teléfono (RNF-VENTAS-03),
 * que solo viajan en el detalle de una venta.
 */
export type DeudorResumido = Pick<Deudor, "idDeudor" | "nombreCompleto">;

// --- DATOS LEÍDOS DE LA BASE ---
// Montos en centavos (enteros), cantidades en milésimas (enteros) y porcentajes en
// centésimas de punto (basis points). Así no hay errores de coma flotante.

/** Producto con sus valores vigentes al momento de vender. */
export type ProductoVigente = {
  idProducto: number;
  nombre: string;
  /** UNIDAD solo admite cantidades enteras; GRANEL admite decimales. */
  formatoVenta: "UNIDAD" | "GRANEL";
  activo: boolean;
  /** Precio de venta actual, en centavos. */
  precioCentavos: number;
  /** Costo actual, en centavos. Se congela en el detalle de la venta. */
  costoCentavos: number;
  /** Stock físico disponible, en milésimas. */
  stockMilesimas: number;
};

/** Tipo de un medio de pago; solo EFECTIVO admite monto recibido y vuelto. */
export type TipoMedioPago = "EFECTIVO" | "TRANSFERENCIA" | "TARJETA" | "BILLETERA_VIRTUAL";

/** Medio de pago con su ajuste porcentual ya resuelto y su tipo (decide si admite monto recibido y vuelto). */
export type MedioPagoVigente = {
  idMedioPago: number;
  tipo: TipoMedioPago;
  activo: boolean;
  /** Neto del medio: recargo − descuento, en basis points (ej. 1000 = 10%). */
  ajusteBp: number;
};

/** Descuento del catálogo tal como se lee dentro de la transacción del alta. */
export type DescuentoVigente = {
  idDescuento: number;
  /** Nombre vigente: queda copiado como motivo del descuento de la venta. */
  nombre: string;
  /** Porcentaje exacto, mayor que 0 y menor que 100. */
  porcentaje: Decimal;
  activo: boolean;
};

// --- RESULTADO DEL CÁLCULO ---

/** Una línea de la venta con el precio y costo congelados. */
export type LineaVentaCalculada = {
  idProducto: number;
  cantidadMilesimas: number;
  precioUnitarioCentavos: number;
  costoUnitarioCentavos: number;
  /** precio unitario × cantidad, redondeado a centavos. */
  subtotalCentavos: number;
};

/** Un pago con el ajuste del medio ya aplicado. */
export type PagoVentaCalculado = {
  idMedioPago: number;
  /** Porción base aportada por este medio, antes del ajuste. */
  montoBaseCentavos: number;
  /** Ajuste aplicado (recargo − descuento) en basis points. */
  porcentajeAplicadoBp: number;
  /** Lo que efectivamente paga el cliente por este medio: base × (1 + ajuste). */
  montoFinalCentavos: number;
};

/** Resultado completo de `calcularVenta`, listo para persistir. */
export type TotalesVentaCalculados = {
  lineas: LineaVentaCalculada[];
  /** Vacío en un fiado. Cada pago trae monto recibido y vuelto (nulos si no aplican). */
  pagos: PagoCobroCalculado[];
  subtotalBrutoCentavos: number;
  /** Importe descontado: el manual o el calculado con el descuento del catálogo. */
  descuentoManualCentavos: number;
  /** Motivo a guardar: el del body o el nombre del descuento del catálogo. Nulo sin descuento. */
  motivoDescuento: string | null;
  /** Descuento del catálogo aplicado; nulo si no se usó ninguno. */
  idDescuento: number | null;
  /** Fiado: subtotal − descuento. Cobrada: suma de los montos finales de los pagos. */
  montoTotalCentavos: number;
  estado: EstadoVenta;
};

// --- RESPUESTA HTTP ---

/** Respuesta exitosa de `POST /api/ventas`. Los montos viajan como texto con 2 decimales. */
export type RegistrarVentaResponse = {
  exito: true;
  mensaje: string;
  venta: {
    idVenta: number;
    /** Siempre presente: toda venta emite comprobante al instante (ticket de pago si queda COMPLETADA, ticket de deuda si queda PENDIENTE_PAGO). */
    numeroComprobante: string;
    montoTotal: string;
    estado: EstadoVenta;
    /** Fecha y hora en formato ISO 8601. */
    fechaHora: string;
    /** Vacío en un fiado. Permite al front mostrar el vuelto sin otra consulta. */
    pagos: PagoCobrado[];
    /** Deudor del fiado, con sus cuatro datos. Nulo en una venta de contado. */
    deudor: Deudor | null;
    /** Fecha estimada de pago del fiado (`AAAA-MM-DD`, sin hora), tal como quedó guardada. Nula en contado y en fiados sin fecha. */
    fechaEstimadaPago: string | null;
    /** Dirección de envío tal como quedó guardada (ya recortada). Nula con retiro. Dato personal: no se repite en errores ni en logs. */
    direccionEnvio: string | null;
    /** Destinatario del envío tal como quedó guardado (ya recortado). Nulo con retiro. Dato personal. */
    destinatarioEnvio: string | null;
    // Suma `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta`, y `tipoEnvio`, `telefonoEnvio` y `notasEnvio`,
    // tal como quedaron guardados
  } & FechaHorarioEntrega &
    DatosSeguimientoEnvio;
};

// --- RESUMEN DE ENVÍOS ---

/** Query validada de `GET /api/ventas/envios/resumen`, inferida del esquema Zod. */
export type ConsultarResumenEnviosInput = z.infer<typeof consultarResumenEnviosSchema>;

/** Valor del filtro `tipoEnvio`: PROPIO, UBER o SIN_DEFINIR (tipo de envío nulo). */
export type TipoEnvioFiltro = (typeof TIPOS_ENVIO_FILTRO)[number];

/** Filtro del resumen ya traducido: el tipo y las dos fechas de calendario (`AAAA-MM-DD`, hora de Argentina) ya resueltas. */
export type FiltroResumenEnvios = {
  tipoEnvio?: TipoEnvioFiltro;
  /** Hoy en Argentina. */
  hoy: string;
  /** El día siguiente a `hoy`. */
  manana: string;
};

/** Conteos del resumen de envíos no anulados. Son enteros; ningún envío cuenta en `pendientes` y en `entregados` a la vez. */
export type ConteosResumenEnvios = {
  /** Envíos sin marca de entrega (incluye los que no tienen `fechaEntrega`). */
  pendientes: number;
  /** Pendientes con `fechaEntrega` anterior a hoy. */
  atrasados: number;
  /** Pendientes con `fechaEntrega` igual a hoy. */
  paraHoy: number;
  /** Pendientes con `fechaEntrega` igual a mañana. */
  paraManana: number;
  /** Envíos con marca de entrega. */
  entregados: number;
};

/** Respuesta exitosa de `GET /api/ventas/envios/resumen`. */
export type ConsultarResumenEnviosResponse = { exito: true } & ConteosResumenEnvios;

// --- HISTORIAL DE VENTAS: ENTRADA Y FILTRO ---

/** Query validada de `GET /api/ventas`, inferida del esquema Zod (ya con valores por defecto aplicados). */
export type ConsultarHistorialInput = z.infer<typeof consultarHistorialSchema>;

/** Estados consultables en el historial: incluye ANULADA, que no existe al registrar una venta. */
export type EstadoVentaHistorial = (typeof ESTADOS_VENTA_HISTORIAL)[number];

/** Filtros del historial ya traducidos a valores listos para consultar. Todos se combinan con AND. */
export type FiltroHistorialVentas = {
  /** Límite inferior inclusivo: 00:00 (hora de Argentina) del día `fechaDesde`. */
  fechaDesdeInclusiva?: Date;
  /** Límite superior exclusivo: 00:00 (hora de Argentina) del día siguiente a `fechaHasta`. */
  fechaHastaExclusiva?: Date;
  /** Solo ventas que contienen este producto en sus detalles. */
  idProducto?: number;
  estado?: EstadoVentaHistorial;
  /** Solo ventas con este origen. */
  origen?: OrigenVenta;
  /** Solo ventas con esta modalidad de entrega (RETIRO o ENVIO). */
  modalidadEntrega?: ModalidadEntrega;
  /**
   * Solo envíos no anulados, sin marca de entrega (PENDIENTE) o con ella (ENTREGADO). Cambia además el orden de la lista:
   * por fecha y hora de entrega, ascendente con PENDIENTE y descendente con ENTREGADO.
   */
  estadoEntrega?: EstadoEntrega;
  /** Límite inferior inclusivo del día de entrega (`AAAA-MM-DD`, columna `date`). Limita a envíos no anulados. */
  fechaEntregaDesde?: string;
  /** Límite superior inclusivo del día de entrega (`AAAA-MM-DD`, columna `date`). Limita a envíos no anulados. */
  fechaEntregaHasta?: string;
  /** Solo envíos de este tipo; `SIN_DEFINIR` es el tipo nulo. Limita a envíos no anulados. */
  tipoEnvio?: TipoEnvioFiltro;
  /**
   * Texto contenido en `destinatarioEnvio` o en `direccionEnvio`, ya recortado y no vacío. Dato personal (RNF-VENTAS-03): no va
   * a logs ni a mensajes. Limita a envíos no anulados.
   */
  textoEnvio?: string;
  /**
   * Un id: ventas con exactamente un pago, y que sea de ese medio (las mixtas no entran).
   * `"MIXTO"`: ventas con más de un pago. Los dos filtros son disjuntos: ninguna venta sale en ambos.
   * Un fiado pendiente no tiene pagos y no coincide con ninguno.
   */
  medioPago?: number | "MIXTO";
  /** Texto contenido en el nombre del deudor (`deudor.nombreCompleto`), ya recortado y no vacío. Una venta sin deudor no coincide. */
  textoCliente?: string;
  /** Texto contenido en `numeroComprobante`, ya recortado y no vacío. */
  numeroComprobante?: string;
};

// --- HISTORIAL DE VENTAS: DATOS DE LA BASE ---

/** Fila del historial tal como la entrega el repositorio. */
export type FilaHistorialVenta = {
  idVenta: number;
  /**
   * Nulo solo en datos anteriores al backfill: la columna sigue siendo nullable en el esquema,
   * aunque toda venta nueva emite comprobante al instante.
   */
  numeroComprobante: string | null;
  fechaHora: Date;
  /** Instante del pago; es el origen de la ventana de anulación solo si la venta tiene `pagos_venta`. */
  fechaHoraPago: Date | null;
  /** `true` si la venta tiene al menos un `pagos_venta` (contado o Liquidar Fiado): decide desde cuándo corre la ventana. */
  tienePagos: boolean;
  estado: EstadoVentaHistorial;
  montoTotalCentavos: number;
  /** @deprecated Texto libre de las ventas anteriores al vínculo con deudores; las ventas nuevas lo dejan nulo. */
  clienteReferencia: string | null;
  /** Deudor de la venta, o `null` si es de contado o anterior al vínculo con deudores. Sale en el mismo select de la venta. */
  deudor: DeudorResumido | null;
  origen: OrigenVenta;
  modalidadEntrega: ModalidadEntrega;
  /** Cambios de mercadería ACTIVOS vinculados a esta venta; 0 si no hay. */
  cantidadCambiosActivos: number;
  // --- ESTADO DE LOS COBROS (#81): lo que hace falta para `esFiado`, `montoPagado` y `montoFaltante` ---
  /** Base del importe adeudado de un fiado (con `descuentoManual`, ver `calcularImporteAdeudado`). */
  subtotalBruto: Decimal;
  descuentoManual: Decimal;
  /** Renglones de cobro de deudor de la venta de CUALQUIER estado: alimenta `esVentaFiada`. 0 si no hay. */
  cantidadRenglonesCobro: number;
  /** Suma de los renglones de cobro ACTIVO; 0 si no hay. Los anulados no cuentan como pagado. */
  yaPagadoPorCobros: Decimal;
  // --- SEGUIMIENTO DEL ENVÍO: sin datos personales, todo nulo con retiro ---
  tipoEnvio: TipoEnvio | null;
  /** Instante en que se marcó como entregado; nulo mientras está pendiente. */
  fechaHoraEntregado: Date | null;
  /**
   * Dirección, destinatario, teléfono y notas del envío. Solo viene con `incluirDatosEnvio`; sin él es `null` y el
   * repositorio ni siquiera pide esas columnas a la base.
   */
  datosEnvio: DatosEnvioPersonales | null;
  // Suma la fecha y el horario de entrega, ya convertidos a texto por el repositorio
} & FechaHorarioEntrega;

/**
 * Datos personales de un envío (RNF-VENTAS-03): nulos con retiro, si no se cargaron y en las ventas anteriores.
 * No se imprimen en logs ni se repiten en mensajes de error.
 */
export type DatosEnvioPersonales = {
  direccionEnvio: string | null;
  destinatarioEnvio: string | null;
  telefonoEnvio: string | null;
  notasEnvio: string | null;
};

/** Una página de filas más el total de registros que cumplen el filtro (sin paginar). */
export type PaginaHistorialVentas = {
  filas: FilaHistorialVenta[];
  totalRegistros: number;
  /** Todos los renglones de las ventas de la pagina, en una sola lista y sin orden garantizado. */
  renglones: RenglonHistorialVenta[];
};

// --- PRODUCTOS DE LA VENTA EN EL HISTORIAL ---
// Nombre, formato y cantidad siguen el mismo criterio que los items de "Consultar Venta", por eso se derivan de sus tipos.

/** Renglon de una venta de la pagina tal como lo entrega el repositorio (sin precios ni costos). */
export type RenglonHistorialVenta = Pick<
  ItemVentaDetallado,
  "idProducto" | "nombreProducto" | "formatoVenta" | "cantidadMilesimas"
> & {
  /** Venta a la que pertenece: el service agrupa por este id. */
  idVenta: number;
  /** Define el orden de carga dentro de la venta. */
  idDetalle: number;
};

/** Producto mostrado en una venta del historial; `cantidad` es texto con 3 decimales. */
export type ProductoDeVentaHistorial = Pick<
  ItemVentaConsultado,
  "idProducto" | "nombreProducto" | "cantidad" | "formatoVenta"
>;

/** Lo que el historial muestra de los renglones de una venta. */
export type ResumenProductosVenta = {
  /**
   * Hasta 2 renglones: primero los del producto filtrado (si la consulta trae `idProducto`) y despues en orden de carga.
   * En datos antiguos un mismo producto puede ocupar dos renglones, asi que `idProducto` puede repetirse.
   */
  productos: ProductoDeVentaHistorial[];
  /** Total de renglones de la venta (no suma cantidades). */
  cantidadProductos: number;
};

// --- HISTORIAL DE VENTAS: RESPUESTA HTTP ---

/**
 * Fila de la grilla de historial en la respuesta. De los renglones trae solo un resumen (`ResumenProductosVenta`);
 * el detalle completo y los pagos son de "Consultar Venta".
 */
export type VentaHistorial = {
  idVenta: number;
  /** Nulo solo en datos anteriores al backfill. */
  numeroComprobante: string | null;
  /** Fecha y hora en formato ISO 8601. */
  fechaHora: string;
  estado: EstadoVentaHistorial;
  /**
   * Hasta cuándo se puede anular (ISO 8601): `LIMITE_MINUTOS_ANULACION` minutos desde el pago si la venta tiene
   * `pagos_venta` y desde la venta si no (un fiado, aun completado por cobros). Nulo si la venta está ANULADA.
   */
  fechaHoraLimiteModificacion: string | null;
  /** Monto total como texto con 2 decimales, igual que en el alta. */
  montoTotal: string;
  /**
   * @deprecated Solo lectura: texto libre de las ventas anteriores al vínculo con deudores; nulo en las demás.
   * Usar `deudor`.
   */
  clienteReferencia: string | null;
  /** Deudor de la venta (id y nombre), o `null` si es de contado o anterior al vínculo con deudores. */
  deudor: DeudorResumido | null;
  origen: OrigenVenta;
  modalidadEntrega: ModalidadEntrega;
  /** Cambios de mercadería ACTIVOS vinculados a esta venta; 0 si no hay. */
  cantidadCambiosActivos: number;
  /** `true` si la venta es (o fue) un fiado: tiene deudor, referencia o algún renglón de cobro de cualquier estado. */
  esFiado: boolean;
  /**
   * Lo cobrado de un fiado no anulado, texto con 2 decimales: con `COMPLETADA` es el importe adeudado (sin importar si se
   * saldó con cobros de deudor o con Liquidar Fiado) y con `PENDIENTE_PAGO` la suma de los cobros ACTIVOS. `null` si no es
   * un fiado o está `ANULADA`.
   */
  montoPagado: string | null;
  /** Lo que falta de un fiado no anulado, texto con 2 decimales ("0.00" si está `COMPLETADA`). `null` si no es un fiado o está `ANULADA`. */
  montoFaltante: string | null;
  /** Quién lleva el envío; nulo con retiro y si no se indicó. */
  tipoEnvio: TipoEnvio | null;
  /**
   * Cuándo se marcó como entregado (ISO 8601); nulo con retiro y mientras está pendiente. Una venta anulada conserva la
   * marca: "cancelado" se deduce de `estado`.
   */
  fechaHoraEntregado: string | null;
  // Suma la fecha y el horario de entrega, nulos con retiro
} & FechaHorarioEntrega &
  ResumenProductosVenta &
  Partial<DatosEnvioHistorial>;

/**
 * Lo que suma `incluirDatosEnvio` a cada venta del historial: los datos personales del envío y todos sus productos, con los
 * mismos nombres y formato que `GET /api/ventas/:idVenta` (`cantidad` es texto con 3 decimales). Sin el parámetro las claves
 * no existen (por eso `VentaHistorial` los toma como parciales).
 */
export type DatosEnvioHistorial = DatosEnvioPersonales & {
  /** Todos los renglones de la venta, en orden de carga y sin recortar (a diferencia de `productos`). */
  items: ProductoDeVentaHistorial[];
};

/** Metadatos de paginación de la respuesta. */
export type PaginacionHistorial = {
  /** Página solicitada (empieza en 1). */
  pagina: number;
  cantidadPorPagina: number;
  /** Total de ventas que cumplen el filtro, sin paginar. */
  totalRegistros: number;
  /** Techo de totalRegistros / cantidadPorPagina; 0 si no hay filas. */
  totalPaginas: number;
};

/** Respuesta exitosa de `GET /api/ventas`. Una página fuera de rango devuelve `ventas` vacío. */
export type ConsultarHistorialResponse = {
  exito: true;
  /** Hora del servidor al responder (ISO 8601): el front la compara con `fechaHoraLimiteModificacion`. */
  fechaHoraServidor: string;
  ventas: VentaHistorial[];
  paginacion: PaginacionHistorial;
};

// --- CONSULTA DE UNA VENTA: ENTRADA ---

/** Parámetros de ruta validados de `GET /api/ventas/:idVenta`, inferidos del esquema Zod. */
export type ConsultarVentaInput = z.infer<typeof consultarVentaSchema>;

// --- CONSULTA DE UNA VENTA: DATOS DE LA BASE ---
// Solo incluye lo que el contrato permite devolver: el costo congelado no se pide a la base.

/** Una línea de la venta tal como se guardó (precio congelado al registrar). */
export type ItemVentaDetallado = {
  idProducto: number;
  /** Nombre actual del producto: el esquema no lo congela en el detalle. */
  nombreProducto: string;
  formatoVenta: "UNIDAD" | "GRANEL";
  cantidadMilesimas: number;
  precioUnitarioCentavos: number;
  subtotalCentavos: number;
  /**
   * Lo devuelto de este producto en documentos ACTIVOS vinculados a la venta (cambios, reembolsos y devoluciones con
   * renglones; suma por producto, no por línea), con su exactitud decimal. Nulo si no hubo ninguno.
   */
  cantidadYaDevuelta: DecimalExacto | null;
};

/** Un pago de la venta tal como se guardó (porcentaje congelado al registrar). */
export type PagoVentaDetallado = {
  idMedioPago: number;
  /** Nombre actual del medio de pago: el esquema no lo congela en el pago. */
  nombreMedioPago: string;
  montoBaseCentavos: number;
  /** Ajuste neto (recargo − descuento) aplicado, en basis points. */
  porcentajeAplicadoBp: number;
  montoFinalCentavos: number;
  /** Lo que entregó el cliente en efectivo. Nulo en ventas anteriores o si no se informó. */
  montoRecibidoCentavos: number | null;
  /** Recibido − monto final. Nulo siempre que el recibido sea nulo. */
  vueltoCentavos: number | null;
};

/** Vendedor que registró la venta. */
export type VendedorVenta = {
  idUsuario: number;
  nombre: string;
};

/** Quien marcó la entrega del envío, con el mismo formato que `vendedor`. */
export type UsuarioEntregaVenta = {
  idUsuario: number;
  nombre: string;
};

/** Venta completa con sus ítems y pagos, tal como la entrega el repositorio. */
export type VentaDetallada = {
  idVenta: number;
  /** Nulo solo en datos anteriores al backfill. */
  numeroComprobante: string | null;
  fechaHora: Date;
  /** Nulo si es fiado y todavía no se cobró. */
  fechaHoraPago: Date | null;
  estado: EstadoVentaHistorial;
  origen: OrigenVenta;
  modalidadEntrega: ModalidadEntrega;
  /** @deprecated Texto libre de las ventas anteriores al vínculo con deudores; las ventas nuevas lo dejan nulo. */
  clienteReferencia: string | null;
  /** Deudor de la venta con sus cuatro datos, o `null` si es de contado o anterior al vínculo con deudores. */
  deudor: Deudor | null;
  /** Fecha estimada de pago (`AAAA-MM-DD`, sin hora) ya convertida a texto por el repositorio; nula si no tiene. */
  fechaEstimadaPago: string | null;
  /** Dirección de envío; nula con retiro y en las ventas anteriores a que se registrara. */
  direccionEnvio: string | null;
  /** Destinatario del envío; nulo con retiro. También puede serlo en las ventas anteriores a que se exigiera. */
  destinatarioEnvio: string | null;
  vendedor: VendedorVenta;
  subtotalBrutoCentavos: number;
  descuentoManualCentavos: number;
  /** Nulo si la venta no tuvo descuento o es anterior a que se registrara el motivo. */
  motivoDescuento: string | null;
  montoTotalCentavos: number;
  items: ItemVentaDetallado[];
  /** Vacío en un fiado no cobrado. */
  pagos: PagoVentaDetallado[];
  /** Nulo si la venta no está ANULADA o si se anuló antes de que se registrara la auditoría. */
  anulacion: AnulacionVenta | null;
  /**
   * Renglones de cobro de deudor de la venta, de CUALQUIER estado y ordenados por fecha del cobro ascendente. Vacío si no
   * tiene. Sirve para `pagosFiado`, para `esFiado` (cuenta todos) y para `montoPagado` (suma solo los ACTIVOS).
   */
  renglonesCobro: RenglonCobroLeido[];
  /** Instante en que se marcó el envío como entregado; nulo con retiro y mientras está pendiente. */
  fechaHoraEntregado: Date | null;
  /** Quien marcó la entrega; nulo mientras no esté marcada. */
  usuarioEntregado: UsuarioEntregaVenta | null;
  // Suma la fecha y el horario de entrega, ya convertidos a texto por el repositorio, y los datos de seguimiento
} & FechaHorarioEntrega &
  DatosSeguimientoEnvio;

// --- CONSULTA DE UNA VENTA: RESPUESTA HTTP ---

/** Línea de la venta en la respuesta: precio como texto con 2 decimales, cantidad con 3. */
export type ItemVentaConsultado = {
  idProducto: number;
  nombreProducto: string;
  formatoVenta: "UNIDAD" | "GRANEL";
  /** Texto con 3 decimales. */
  cantidad: string;
  /** Texto con 2 decimales. */
  precioUnitario: string;
  /** Texto con 2 decimales. */
  subtotal: string;
  /**
   * Lo ya devuelto de este producto en documentos ACTIVOS de la venta (cambios, reembolsos y devoluciones con renglones),
   * texto con 3 decimales ("0.000" si nada). Es el total del producto: si figura en más de una línea (datos antiguos),
   * todas llevan el mismo valor. Es la misma cuenta con la que el alta de devoluciones calcula lo ya devuelto.
   */
  cantidadYaDevuelta: string;
  /**
   * Lo que todavía se puede devolver de este producto: lo vendido (suma de sus líneas) menos `cantidadYaDevuelta`, nunca
   * negativo; texto con 3 decimales. No mira el estado de la venta: una anulada, pendiente de pago o fiada no admite
   * devoluciones aunque tenga cantidad devolvible (eso se decide con `venta.estado`).
   */
  cantidadDevolvible: string;
};

/** Pago de la venta en la respuesta: montos como texto con 2 decimales. */
export type PagoVentaConsultado = {
  idMedioPago: number;
  nombreMedioPago: string;
  montoBase: string;
  /** Ajuste neto como texto con 2 decimales; negativo si el medio da descuento (ej. "-5.00"). */
  porcentajeAplicado: string;
  montoFinal: string;
} & Pick<PagoCobrado, "montoRecibido" | "vuelto">;

/** Venta en la respuesta. El tipo de comprobante se deduce de `estado`; no hay un campo aparte. */
export type VentaConsultada = {
  idVenta: number;
  /** Nulo solo en datos anteriores al backfill. */
  numeroComprobante: string | null;
  /** Fecha y hora en formato ISO 8601. */
  fechaHora: string;
  /** Fecha y hora de pago en formato ISO 8601; nulo si es fiado. */
  fechaHoraPago: string | null;
  estado: EstadoVentaHistorial;
  /** Hasta cuándo se puede anular (ISO 8601); nulo si la venta está ANULADA. Misma regla que el historial. */
  fechaHoraLimiteModificacion: string | null;
  origen: OrigenVenta;
  modalidadEntrega: ModalidadEntrega;
  /**
   * @deprecated Solo lectura: texto libre de las ventas anteriores al vínculo con deudores; nulo en las demás.
   * Usar `deudor`.
   */
  clienteReferencia: string | null;
  /** Deudor de la venta con sus cuatro datos, o `null` si es de contado o anterior al vínculo con deudores. */
  deudor: Deudor | null;
  /**
   * Fecha estimada de pago del fiado (`AAAA-MM-DD`, sin hora), o `null` si no tiene (contado, fiado sin fecha o venta anterior).
   * Es solo informativa y se devuelve tal como se guardó, sea cual sea el estado actual de la venta.
   */
  fechaEstimadaPago: string | null;
  /** Dirección de envío, o `null` con retiro y en las ventas anteriores. En el historial viaja solo con `incluirDatosEnvio` (dato personal). */
  direccionEnvio: string | null;
  /** Destinatario del envío, o `null` con retiro (también en ventas anteriores a que se exigiera). En el historial viaja solo con `incluirDatosEnvio` (dato personal). */
  destinatarioEnvio: string | null;
  vendedor: VendedorVenta;
  /** Montos como texto con 2 decimales. */
  subtotalBruto: string;
  descuentoManual: string;
  /** Nulo si la venta no tuvo descuento o es anterior a que se registrara el motivo. */
  motivoDescuento: string | null;
  montoTotal: string;
  items: ItemVentaConsultado[];
  /** Arreglo vacío si es un ticket de deuda (PENDIENTE_PAGO). */
  pagos: PagoVentaConsultado[];
  /** Nulo si la venta no está ANULADA o si se anuló antes de que se registrara la auditoría. */
  anulacion: AnulacionConsultada | null;
  /** `true` si la venta es (o fue) un fiado: tiene deudor, referencia o algún renglón de cobro de cualquier estado. */
  esFiado: boolean;
  /** Lo cobrado de un fiado no anulado, texto con 2 decimales; mismo criterio que en el historial. `null` si no es un fiado o está `ANULADA`. */
  montoPagado: string | null;
  /** Lo que falta de un fiado no anulado, texto con 2 decimales; `null` si no es un fiado o está `ANULADA`. */
  montoFaltante: string | null;
  /**
   * Cobros del fiado, del más viejo al más nuevo: sus renglones de cobro (activos y anulados) y, si se liquidó con
   * Liquidar Fiado, una línea sintética sin recibo. Vacío si no es un fiado. `pagos` conserva su forma y sigue vacío en un
   * fiado pagado con cobros de deudor.
   */
  pagosFiado: PagoFiado[];
  /** Cuándo se marcó el envío como entregado (ISO 8601); nulo con retiro y mientras está pendiente. */
  fechaHoraEntregado: string | null;
  /**
   * Quien marcó la entrega; nulo con retiro y mientras está pendiente. Anular la venta no lo borra. Solo en el detalle:
   * no va en el historial.
   */
  usuarioEntregado: UsuarioEntregaVenta | null;
  // Suma la fecha y el horario de entrega, nulos con retiro y en las ventas anteriores, y `tipoEnvio`, `telefonoEnvio`
  // y `notasEnvio`. El teléfono y las notas viajan en el historial solo con `incluirDatosEnvio` (datos personales)
} & FechaHorarioEntrega &
  DatosSeguimientoEnvio;

/** Respuesta exitosa de `GET /api/ventas/:idVenta`. */
export type ConsultarVentaResponse = {
  exito: true;
  /** Hora del servidor al responder (ISO 8601): el front la compara con `fechaHoraLimiteModificacion`. */
  fechaHoraServidor: string;
  venta: VentaConsultada;
};

// --- MARCA DE ENTREGA ---

/** Parámetro de ruta validado de `PATCH /api/ventas/:idVenta/entrega`, inferido del esquema Zod. */
export type MarcarEntregaParametros = z.infer<typeof marcarEntregaParametrosSchema>;

/** Body validado de `PATCH /api/ventas/:idVenta/entrega`, inferido del esquema Zod. */
export type MarcarEntregaCuerpo = z.infer<typeof marcarEntregaCuerpoSchema>;

/** Entrada completa de la marca: la venta de la ruta, el valor del body y quien marca, que viene del token ya verificado. */
export type MarcarEntregaInput = MarcarEntregaParametros &
  MarcarEntregaCuerpo & {
    /** Usuario de la sesión; nunca se toma del body. */
    idUsuario: number;
  };

/** Lo que quedó guardado al escribir la marca. */
export type MarcaEntregaGuardada = {
  /** ISO 8601 en UTC; nulo si se quitó la marca. */
  fechaHoraEntregado: string | null;
};

/** Lo que se lee de una venta que no admitió la marca, para saber por qué. */
export type VentaSinMarca = {
  modalidadEntrega: ModalidadEntrega;
  estado: EstadoVentaHistorial;
};

/** Respuesta exitosa de `PATCH /api/ventas/:idVenta/entrega`. */
export type MarcarEntregaResponse = {
  exito: true;
  mensaje: string;
  idVenta: number;
} & MarcaEntregaGuardada;

// --- COBRO DE FIADO: ENTRADA ---

/** Parámetro de ruta validado de `POST /api/ventas/:idVenta/cobro`, inferido del esquema Zod. */
export type LiquidarFiadoParametros = z.infer<typeof liquidarFiadoParametrosSchema>;

/** Body validado de `POST /api/ventas/:idVenta/cobro`, inferido del esquema Zod. */
export type LiquidarFiadoCuerpo = z.infer<typeof liquidarFiadoSchema>;

/** Entrada completa del cobro: la venta que viene de la ruta y los pagos que vienen del body. */
export type LiquidarFiadoInput = LiquidarFiadoParametros & LiquidarFiadoCuerpo;

// --- COBRO DE FIADO: DATOS DE LA BASE ---

/** Venta leída para cobrarla: solo lo necesario para validar su estado y calcular el importe adeudado. */
export type VentaAdeudada = {
  idVenta: number;
  /** Se conserva tal cual en el cobro. Nulo solo en datos anteriores al backfill. */
  numeroComprobante: string | null;
  /** Cualquier estado: el service rechaza el que no sea PENDIENTE_PAGO. */
  estado: EstadoVentaHistorial;
  subtotalBrutoCentavos: number;
  descuentoManualCentavos: number;
  /** `true` si la venta tiene al menos un cobro ACTIVO en `detalles_cobro_deudor`: ya no se puede liquidar por completo. */
  tieneCobros: boolean;
};

// --- COBRO DE FIADO: RESULTADO DEL CÁLCULO ---

/**
 * Un pago con el ajuste del medio aplicado y, si corresponde, el monto recibido y el vuelto.
 * Lo comparten el alta de venta y el cobro de un fiado.
 */
export type PagoCobroCalculado = PagoVentaCalculado & {
  /** Lo que entregó el cliente en efectivo. Nulo si el medio no es efectivo o no se informó. */
  montoRecibidoCentavos: number | null;
  /** Recibido − monto final. Nulo siempre que el recibido sea nulo. */
  vueltoCentavos: number | null;
};

/** Resultado completo de `calcularCobroFiado`, listo para persistir. */
export type CobroFiadoCalculado = {
  pagos: PagoCobroCalculado[];
  /** Subtotal bruto − descuento manual: lo que los pagos (porciones base) deben cubrir. */
  importeAdeudadoCentavos: number;
  /** Suma de los montos finales: lo que paga el cliente con recargos o descuentos del día. */
  montoTotalCentavos: number;
  /** Se conserva el del ticket de deuda; nunca se emite uno nuevo. */
  numeroComprobante: string | null;
};

// --- COBRO DE FIADO: DATOS PERSISTIDOS Y RESPUESTA HTTP ---

/** Datos del cobro ya guardado que necesita el service para armar la respuesta. */
export type CobroFiadoPersistido = {
  idVenta: number;
  numeroComprobante: string | null;
  montoTotalCentavos: number;
  fechaHoraPago: Date;
  pagos: PagoCobroCalculado[];
};

/** Pago en la respuesta del alta y del cobro: montos como texto con 2 decimales. */
export type PagoCobrado = {
  idMedioPago: number;
  montoFinal: string;
  /** Nulo si el medio no es efectivo o no se informó el monto recibido. */
  montoRecibido: string | null;
  /** Nulo siempre que `montoRecibido` sea nulo. */
  vuelto: string | null;
};

/** Respuesta exitosa de `POST /api/ventas/:idVenta/cobro`. */
export type LiquidarFiadoResponse = {
  exito: true;
  mensaje: string;
  venta: {
    idVenta: number;
    /** El mismo del ticket de deuda: el comprobante pasa a ser un recibo de pago. */
    numeroComprobante: string | null;
    estado: "COMPLETADA";
    /** Total pagado con los recargos o descuentos del día; cambia respecto del importe del fiado. */
    montoTotal: string;
    /** Fecha y hora del cobro en formato ISO 8601. */
    fechaHoraPago: string;
    pagos: PagoCobrado[];
  };
};

// --- ANULACIÓN DE VENTA: ENTRADA ---

/** Parámetro de ruta validado de `POST /api/ventas/:idVenta/anulacion`, inferido del esquema Zod. */
export type AnularVentaParametros = z.infer<typeof anularVentaParametrosSchema>;

/** Body validado de `POST /api/ventas/:idVenta/anulacion` (el motivo ya viene recortado), inferido del esquema Zod. */
export type AnularVentaCuerpo = z.infer<typeof anularVentaCuerpoSchema>;

/** Entrada completa de la anulación: la venta de la ruta, el motivo del body y quien anula, que viene del token ya verificado. */
export type AnularVentaInput = AnularVentaParametros &
  AnularVentaCuerpo & {
    /** Usuario de la sesión que anula (no necesariamente el vendedor original); nunca se toma del body. */
    idUsuario: number;
  };

/**
 * Estados desde los que se puede anular una venta: cobrada (inmediata o fiado ya cobrado) o fiado pendiente.
 * Tipo aparte de `EstadoVenta` (que describe cómo nace una venta) aunque hoy coincidan los valores.
 */
export type EstadoVentaAnulable = "COMPLETADA" | "PENDIENTE_PAGO";

// --- ANULACIÓN DE VENTA: DATOS DE LA BASE ---

/** Venta leída para anularla: solo lo necesario para validar su estado y la ventana de tiempo. */
export type VentaAnulable = {
  idVenta: number;
  /** Se devuelve tal cual en la respuesta. Nulo solo en datos anteriores al backfill. */
  numeroComprobante: string | null;
  /** Cualquier estado: el service rechaza ANULADA. */
  estado: EstadoVentaHistorial;
  /** Origen de la ventana si la venta no tiene `pagos_venta` o no tiene fecha de pago. */
  fechaHora: Date;
  /** Origen de la ventana si la venta tiene `pagos_venta`. */
  fechaHoraPago: Date | null;
  /** `true` si tiene al menos un `pagos_venta` (contado o Liquidar Fiado); un fiado, aun completado por cobros, no tiene. */
  tienePagos: boolean;
};

/** Resultado de `evaluarAnulacion`: la venta se puede anular y estos son los datos para transicionarla. */
export type DecisionAnulacion = {
  /** Comprobante de la venta, para devolverlo en la respuesta sin volver a leerla. */
  numeroComprobante: string | null;
  /** Estado leído: la transición exige que siga siendo este al momento de escribir. */
  estadoAnterior: EstadoVentaAnulable;
  /** Si la venta tenía `pagos_venta` al evaluar la ventana. */
  tienePagos: boolean;
  /** Instante mínimo vigente: la fecha de referencia de la venta debe ser mayor o igual a este valor. */
  limiteVentana: Date;
  /** Instante de la anulación: el mismo `ahora` de la evaluación, para que ventana y auditoría usen un único reloj. */
  fechaHoraAnulacion: Date;
};

// --- ANULACIÓN DE VENTA: REVERSIÓN DE LOS COBROS DE DEUDOR ---

/** Un pago de un cobro que la anulación va a revertir en parte, con lo que ya se le revirtió antes. */
export type PagoDeCobroARevertir = {
  idPago: number;
  idMedioPago: number;
  nombreMedioPago: string;
  montoBase: Decimal;
  porcentajeAplicado: Decimal;
  montoFinal: Decimal;
  montoBaseRevertido: Decimal;
  montoFinalRevertido: Decimal;
};

/** Un cobro con un renglón ACTIVO de la venta que se anula (a lo sumo uno por cobro: lo exige la base). */
export type CobroARevertir = {
  idCobroDeudor: number;
  numeroRecibo: string | null;
  /** Estado de la caja de ESE cobro: tiene que estar abierta. */
  estadoCaja: "ABIERTA" | "CERRADA";
  /** El renglón ACTIVO de la venta y lo que el cobro le aplicó. */
  idDetalle: number;
  monto: Decimal;
  /** Renglones ACTIVOS del cobro antes de esta operación, incluido el de esta venta. */
  cantidadRenglonesActivos: number;
  /** Ordenados por id. */
  pagos: PagoDeCobroARevertir[];
};

/** Lo que se lee para revertir los cobros, ya con la venta y esos cobros bloqueados. */
export type LecturaReversionVenta = {
  tienePagos: boolean;
  /** `true` si hay al menos una sesión de caja abierta (cualquiera). */
  hayCajaAbierta: boolean;
  /** `true` si hay al menos un cambio de mercadería ACTIVO vinculado. Los ANULADOS no cuentan. */
  tieneCambiosActivos: boolean;
  cobros: CobroARevertir[];
};

/** Lo revertido de un medio de pago de un cobro por ESTA anulación. */
export type PagoRevertido = {
  idMedioPago: number;
  nombreMedioPago: string;
  montoBaseCentavos: number;
  montoFinalCentavos: number;
};

/** Lo revertido de un cobro por ESTA anulación (no el acumulado). */
export type CobroRevertido = {
  idCobroDeudor: number;
  numeroRecibo: string | null;
  /** Estado en que queda el cobro: ACTIVO si todavía le quedan otras ventas. */
  estado: EstadoCobro;
  montoRevertidoCentavos: number;
  montoFinalRevertidoCentavos: number;
  pagos: PagoRevertido[];
};

/** Resultado de `evaluarReversionDeAnulacion`: todo lo que hay que escribir de los cobros. */
export type DecisionReversionVenta = {
  /** Renglones ACTIVOS de la venta, que pasan a ANULADO con origen VENTA. */
  idsRenglones: number[];
  /** Cobros que se quedan sin ningún renglón activo y pasan a ANULADO. */
  idsCobrosAAnular: number[];
  /** Filas a insertar en `reversiones_pago_cobro_deudor`. */
  reversiones: ReversionDePago[];
  cobrosRevertidos: CobroRevertido[];
};

// --- ANULACIÓN DE VENTA: DATOS PERSISTIDOS Y RESPUESTA HTTP ---

/** Datos de la anulación ya guardada que necesita el service para armar la respuesta. */
export type AnulacionPersistida = {
  idVenta: number;
  numeroComprobante: string | null;
  estadoAnterior: EstadoVentaAnulable;
  /** Instante en que se anuló, tal como quedó guardado. */
  fechaHoraAnulacion: Date;
  /** Motivo recortado, tal como quedó guardado. */
  motivo: string;
  /** Vacío si la venta no tenía cobros de deudor activos. */
  cobrosRevertidos: CobroRevertido[];
};

/** Lo revertido de un cobro en la respuesta: importes como texto con 2 decimales. */
export type CobroRevertidoRespuesta = {
  idCobroDeudor: number;
  numeroRecibo: string | null;
  estado: EstadoCobro;
  montoRevertido: string;
  montoFinalRevertido: string;
  pagos: Array<{
    idMedioPago: number;
    nombreMedioPago: string;
    montoBase: string;
    montoFinal: string;
  }>;
};

/** Respuesta exitosa de `POST /api/ventas/:idVenta/anulacion`. */
export type AnularVentaResponse = {
  exito: true;
  mensaje: string;
  venta: {
    idVenta: number;
    numeroComprobante: string | null;
    estado: "ANULADA";
    /** Estado que tenía antes: permite al front saber si hubo cobro revertido o solo stock repuesto. */
    estadoAnterior: EstadoVentaAnulable;
    /** Auditoría de la anulación recién hecha. El usuario no viaja aquí: lo trae `GET /api/ventas/:idVenta`. */
    anulacion: {
      /** Fecha y hora de la anulación en formato ISO 8601. */
      fechaHora: string;
      motivo: string;
    };
  };
  /** Siempre presente: `[]` si la venta no tenía cobros de deudor. */
  cobrosRevertidos: CobroRevertidoRespuesta[];
};

// --- ANULACIÓN DE VENTA: AUDITORÍA EN LA CONSULTA ---

/** Auditoría de una venta anulada, tal como la entrega el repositorio. */
export type AnulacionVenta = {
  fechaHora: Date;
  motivo: string;
  /** Quien anuló: puede ser distinto del vendedor original. */
  usuario: { idUsuario: number; nombre: string };
};

/** Auditoría de una venta anulada en la respuesta de `GET /api/ventas/:idVenta`. */
export type AnulacionConsultada = {
  /** Fecha y hora de la anulación en formato ISO 8601. */
  fechaHora: string;
  motivo: string;
  usuario: { idUsuario: number; nombre: string };
};
