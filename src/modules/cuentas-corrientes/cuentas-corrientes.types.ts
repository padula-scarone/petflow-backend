import type { z } from "zod";
import type { DatosEnvioVenta } from "../../shared/datos-envio-venta.js";
import type { Decimal } from "../../shared/decimal.js";
import type { ReversionDePago } from "../../shared/reparto-reversion-cobro.js";
import type {
  AnulacionDeRenglon,
  AnulacionDeRenglonLeida,
  EstadoCobro,
  PagoFiado,
  RenglonCobroLeido,
  UsuarioDeAnulacion,
} from "../../shared/pagos-fiado.js";
import type { Deudor } from "../deudores/deudores.types.js";
import type { MedioPagoVigente, PagoCobroCalculado } from "../ventas/ventas.types.js";
import type {
  anularCobroCuerpoSchema,
  consultarCobroSchema,
  consultarCobrosDeudorConsultaSchema,
  consultarCobrosDeudorParametrosSchema,
  consultarCuentasCorrientesSchema,
  consultarEstadoCuentaSchema,
  consultarFiadosSaldadosConsultaSchema,
  registrarCobroCuerpoSchema,
  registrarCobroParametrosSchema,
} from "./cuentas-corrientes.schemas.js";

// --- ENTRADA ---

/** Query validada de `GET /api/cuentas-corrientes`, con los valores por defecto ya aplicados. */
export type ConsultarCuentasCorrientesInput = z.infer<typeof consultarCuentasCorrientesSchema>;

/** Parámetro de ruta validado de `GET /api/cuentas-corrientes/:idDeudor`. */
export type ConsultarEstadoCuentaInput = z.infer<typeof consultarEstadoCuentaSchema>;

/** Entrada de `GET /api/cuentas-corrientes/:idDeudor/fiados-saldados`: el deudor de la ruta y la paginación de la query. */
export type ConsultarFiadosSaldadosInput = ConsultarEstadoCuentaInput & z.infer<typeof consultarFiadosSaldadosConsultaSchema>;

/** Entrada de `GET /api/cuentas-corrientes/:idDeudor/cobros`: el deudor de la ruta y la paginación de la query. */
export type ConsultarCobrosDeudorInput = z.infer<typeof consultarCobrosDeudorParametrosSchema> &
  z.infer<typeof consultarCobrosDeudorConsultaSchema>;

// --- DATOS DE LA BASE ---

/** Columna por la que se ordena el listado: uno de los valores de `ordenarPor`. */
export type CampoOrdenCuentasCorrientes = NonNullable<ConsultarCuentasCorrientesInput["ordenarPor"]>;

/** Sentido del orden: ascendente o descendente. */
export type SentidoOrdenCuentasCorrientes = NonNullable<ConsultarCuentasCorrientesInput["sentido"]>;

/** Orden pedido por el cliente, ya con el sentido resuelto (el service aplica el predeterminado). */
export type OrdenCuentasCorrientes = {
  campo: CampoOrdenCuentasCorrientes;
  sentido: SentidoOrdenCuentasCorrientes;
};

/** Valor del filtro `proximoPago` tal como llega validado de la query. */
export type ValorProximoPago = NonNullable<ConsultarCuentasCorrientesInput["proximoPago"]>;

/**
 * Filtro por próxima fecha estimada de pago ya resuelto por el service: el repository recibe fechas de calendario
 * (`AAAA-MM-DD`) y no sabe qué es "hoy" ni "esta semana". Todas las variantes exigen al menos un fiado pendiente.
 * - `hoy` y `estaSemana`: la fecha está entre `fechaDesde` y `fechaHasta`, ambas inclusive (en `hoy` son iguales).
 * - `vencidos`: la fecha es anterior a `fechaAntesDe` (que no cuenta).
 * - `sinFecha`: ningún fiado pendiente tiene fecha estimada.
 */
export type FiltroProximoPago =
  | { tipo: "hoy" | "estaSemana"; fechaDesde: string; fechaHasta: string }
  | { tipo: "vencidos"; fechaAntesDe: string }
  | { tipo: "sinFecha" };

/** Filtro del listado ya traducido a lo que consulta el repository. */
export type FiltroCuentasCorrientes = {
  /** Texto a buscar dentro del nombre o del DNI, sin distinguir mayúsculas. Nunca viene vacío; ausente = sin filtro de texto. */
  texto?: string;
  /** Con `false` solo se listan los deudores con saldo mayor a 0. */
  incluirSinDeuda: boolean;
  /** Filtro por próxima fecha estimada de pago. Ausente = sin filtro. Si está, manda sobre `incluirSinDeuda` (solo con fiados pendientes). */
  proximoPago?: FiltroProximoPago;
  /**
   * Orden pedido. Ausente = el orden de siempre (saldo descendente, nombre y id ascendentes). No es un filtro, pero viaja junto
   * a ellos porque el repository arma una sola consulta con el filtro y el orden.
   */
  orden?: OrdenCuentasCorrientes;
};

/** Un deudor con su saldo, tal como lo devuelve el repository (el saldo ya sumado en la base, con decimal exacto). */
export type FilaCuentaCorriente = {
  idDeudor: number;
  nombreCompleto: string;
  dni: string;
  /** Suma de lo que falta pagar de sus fiados pendientes; 0 si no tiene ninguno. */
  saldo: Decimal;
  cantidadFiadosPendientes: number;
  /** `fechaHora` del fiado `PENDIENTE_PAGO` más antiguo; `null` si no tiene fiados pendientes. */
  fiadoDesde: Date | null;
  /** Fecha estimada de pago (`AAAA-MM-DD`) más temprana entre sus fiados pendientes; `null` si ninguno tiene. */
  proximaFechaEstimadaPago: string | null;
};

/** Página del listado tal como la devuelve el repository. */
export type PaginaCuentasCorrientes = {
  filas: FilaCuentaCorriente[];
  /** Total de deudores que cumplen el filtro, sin paginar. */
  totalRegistros: number;
};

/** Un fiado pendiente de un deudor con lo necesario para calcular lo que falta pagar. */
export type FiadoLeido = {
  idVenta: number;
  /** Toda venta nueva lo tiene; es nulo solo en ventas muy anteriores. */
  numeroComprobante: string | null;
  fechaHora: Date;
  /** Fecha estimada de pago (`AAAA-MM-DD`, sin hora); nula si el fiado no la tiene. */
  fechaEstimadaPago: string | null;
  subtotalBruto: Decimal;
  descuentoManual: Decimal;
  /** Monto de cada cobro aplicado a este fiado (`detalles_cobro_deudor.monto`); vacío si todavía no se cobró nada. */
  montosCobrados: Decimal[];
};

/**
 * Un cobro aplicado a un fiado, tal como lo lee el estado de cuenta: cuándo, con qué recibo, cuánto se aplicó a ESE fiado, su
 * estado, los medios con que se pagó y, si se anuló, su auditoría. Es el renglón compartido con el detalle de venta.
 */
export type PagoDeFiadoLeido = RenglonCobroLeido;

/**
 * Un fiado pendiente con el detalle de sus cobros y sus datos de envío, para el estado de cuenta. Los cobros ya vienen ordenados
 * por fecha ascendente e INCLUYEN los anulados: `montosCobrados` (de `FiadoLeido`) trae solo los ACTIVOS, que son los que cuentan
 * para `yaPagado`, la falta y el saldo. Los datos de envío se suman acá y no en `FiadoLeido`, porque `FiadoLeido` también lo lee
 * el cobro (que no los necesita).
 */
export type FiadoConPagosLeido = FiadoLeido &
  DatosEnvioVenta & {
    pagos: PagoDeFiadoLeido[];
  };

/** Lo que lee el repository para el estado de cuenta: el deudor (o `null` si no existe) y sus fiados pendientes ya ordenados. */
export type EstadoCuentaLeido = {
  deudor: Deudor | null;
  fiados: FiadoConPagosLeido[];
  /** Ventas `COMPLETADA` del deudor (fiados ya saldados; una `ANULADA` no cuenta). Es 0 si el deudor no existe. */
  cantidadFiadosSaldados: number;
  /** Cobros del deudor, activos y anulados. Es 0 si el deudor no existe. */
  cantidadCobros: number;
};

// --- FIADOS SALDADOS: DATOS DE LA BASE ---

/** Un fiado ya saldado (venta `COMPLETADA` con deudor), tal como lo lee `GET /api/cuentas-corrientes/:idDeudor/fiados-saldados`. */
export type FiadoSaldadoLeido = {
  idVenta: number;
  numeroComprobante: string | null;
  fechaHora: Date;
  /** Cuándo se saldó. Nulo solo en datos inconsistentes: una venta `COMPLETADA` siempre lo tiene. */
  fechaHoraPago: Date | null;
  subtotalBruto: Decimal;
  descuentoManual: Decimal;
  /** Renglones de cobro de deudor de cualquier estado, del cobro más viejo al más nuevo. Vacío si se liquidó con Liquidar Fiado. */
  renglones: RenglonCobroLeido[];
  /** Pagos de la venta (`pagos_venta`): solo hay si se liquidó con Liquidar Fiado. En el orden en que se guardaron. */
  pagosVenta: Array<{ idMedioPago: number; nombreMedioPago: string; montoBase: Decimal }>;
};

/** Una página de fiados saldados con el total, o `null` si el deudor no existe (el service decide el 404 antes de armar nada). */
export type PaginaFiadosSaldadosLeida = {
  fiados: FiadoSaldadoLeido[];
  /** Total de fiados saldados del deudor, sin paginar. */
  totalRegistros: number;
} | null;

// --- RESPUESTA HTTP ---

/** Un deudor en el listado de cuentas corrientes. Los importes van como texto con 2 decimales. */
export type CuentaCorrienteListada = {
  idDeudor: number;
  nombreCompleto: string;
  dni: string;
  /** Lo que el deudor debe hoy: suma de lo que falta de sus fiados pendientes. */
  saldo: string;
  cantidadFiadosPendientes: number;
  /** `fechaHora` (ISO 8601) del fiado pendiente más antiguo; `null` si el deudor no tiene fiados pendientes. */
  fiadoDesde: string | null;
  /**
   * Fecha estimada de pago (`AAAA-MM-DD`, sin hora) más temprana entre sus fiados pendientes, incluidas las ya vencidas;
   * `null` si ninguno tiene fecha. Es solo informativa.
   */
  proximaFechaEstimadaPago: string | null;
};

/** Metadatos de paginación de `GET /api/cuentas-corrientes` (la misma forma que el historial de ventas). */
export type PaginacionCuentasCorrientes = {
  /** Página solicitada (empieza en 1). */
  pagina: number;
  cantidadPorPagina: number;
  /** Total de deudores que cumplen el filtro, sin paginar. */
  totalRegistros: number;
  /** Techo de totalRegistros / cantidadPorPagina; 0 si no hay filas. */
  totalPaginas: number;
};

/**
 * Respuesta exitosa de `GET /api/cuentas-corrientes`. Una página fuera de rango devuelve `cuentasCorrientes` vacío.
 * Orden: el pedido con `ordenarPor` y `sentido` (los nulos siempre al final) o, sin ellos, saldo descendente;
 * en ambos casos el desempate es nombre ascendente y luego id ascendente.
 */
export type ConsultarCuentasCorrientesResponse = {
  exito: true;
  cuentasCorrientes: CuentaCorrienteListada[];
  paginacion: PaginacionCuentasCorrientes;
};

/**
 * Un cobro aplicado a un fiado, en el estado de cuenta y en los fiados saldados: el mismo tipo que `pagosFiado` del detalle de
 * venta. El `monto` va como texto con 2 decimales y es lo aplicado a ESTE fiado. Trae `estado`, `fechaHoraLimiteAnulacion`,
 * `mediosPago` y `anulacion`; los anulados vienen en la lista, así que el front NO debe sumar `pagos[]` a ciegas: lo cobrado
 * es `yaPagado`, que cuenta solo los ACTIVOS.
 */
export type PagoDeFiado = PagoFiado;

/**
 * Un fiado pendiente en el estado de cuenta. Los importes van como texto con 2 decimales.
 * Además de lo propio del fiado trae los datos de envío de la venta (`DatosEnvioVenta`: modalidad, dirección, destinatario,
 * fecha y horario de entrega), con el mismo formato que `GET /api/ventas/:idVenta`: todos menos la modalidad son `null` con
 * retiro o si no se cargaron.
 */
export type FiadoDeEstadoCuenta = {
  idVenta: number;
  numeroComprobante: string | null;
  /** Instante de la venta, en ISO 8601. */
  fechaHora: string;
  /** Fecha estimada de pago (`AAAA-MM-DD`, sin hora) o `null` si no tiene. Es solo informativa. */
  fechaEstimadaPago: string | null;
  /**
   * `true` si tiene fecha estimada, esa fecha es anterior a hoy (hora de Argentina) y todavía falta pagar algo.
   * Se calcula al consultar; no se guarda.
   */
  vencido: boolean;
  /** Subtotal bruto menos descuento manual de la venta. */
  importeAdeudado: string;
  /** Suma de lo cobrado hasta ahora de este fiado: solo los cobros ACTIVOS. */
  yaPagado: string;
  /** `importeAdeudado - yaPagado`. */
  falta: string;
  /**
   * Cobros aplicados a este fiado, del más viejo al más nuevo (`fechaHora` ascendente, desempate por `idCobroDeudor`), con los
   * anulados incluidos (con su `estado` y su `anulacion`). `yaPagado` es la suma de los `monto` de los ACTIVOS solamente.
   * Vacío si todavía no se cobró nada.
   */
  pagos: PagoDeFiado[];
} & DatosEnvioVenta;

/**
 * Respuesta exitosa de `GET /api/cuentas-corrientes/:idDeudor`. El `saldo` es la suma de los `falta` de `fiados`,
 * calculada a partir de esas mismas filas. Los fiados van del más viejo al más nuevo.
 */
export type EstadoCuentaResponse = {
  exito: true;
  deudor: Deudor;
  saldo: string;
  fiados: FiadoDeEstadoCuenta[];
  /** Cantidad de fiados ya saldados del deudor (ventas `COMPLETADA` con ese deudor; una `ANULADA` no cuenta). Se listan en `fiados-saldados`. */
  cantidadFiadosSaldados: number;
  /** Cantidad de cobros del deudor, activos y anulados (la misma que `paginacion.totalRegistros` de su listado de cobros). */
  cantidadCobros: number;
};

// --- FIADOS SALDADOS: RESPUESTA HTTP ---

/** Un fiado saldado en la respuesta. Los importes van como texto con 2 decimales. */
export type FiadoSaldado = {
  idVenta: number;
  numeroComprobante: string | null;
  /** Instante de la venta, en ISO 8601. */
  fechaHora: string;
  /** Instante en que se saldó (ISO 8601). */
  fechaHoraPago: string | null;
  /** Subtotal bruto menos descuento manual de la venta. */
  importeAdeudado: string;
  /** Igual al `importeAdeudado`: un fiado saldado está pagado por completo, sin importar la vía (cobros de deudor o Liquidar Fiado). */
  yaPagado: string;
  /** Cobros del fiado, del más viejo al más nuevo; con Liquidar Fiado, una única línea sintética sin recibo. */
  pagos: PagoDeFiado[];
};

/**
 * Respuesta exitosa de `GET /api/cuentas-corrientes/:idDeudor/fiados-saldados`.
 * Orden: `fechaHoraPago` e `idVenta` descendentes. Una página fuera de rango devuelve `fiados` vacío.
 */
export type ConsultarFiadosSaldadosResponse = {
  exito: true;
  fiados: FiadoSaldado[];
  paginacion: PaginacionCuentasCorrientes;
};

// ===== COBROS DE UN DEUDOR =====

/** Un cobro tal como lo lee el listado de cobros de un deudor: lo que muestra la fila y los importes de sus dos totales. */
export type CobroDeDeudorLeido = {
  idCobroDeudor: number;
  /** La columna es nullable: se informa tal cual esta guardada. */
  numeroRecibo: string | null;
  fechaHora: Date;
  estado: EstadoCobro;
  /** Montos finales originales de los pagos del cobro. */
  pagos: Array<{ montoFinal: Decimal }>;
  /** Montos finales de las reversiones de todos sus pagos, en una sola lista; vacia si no se revirtio nada. */
  reversiones: Array<{ montoFinal: Decimal }>;
};

/** Una pagina de cobros de un deudor con el total, o `null` si el deudor no existe (el service decide el 404). */
export type PaginaCobrosDeudorLeida = {
  cobros: CobroDeDeudorLeido[];
  /** Total de cobros del deudor, activos y anulados, sin paginar. */
  totalRegistros: number;
} | null;

/** Un cobro en el listado. No lleva datos del deudor ni de las ventas. Los importes van como texto con 2 decimales. */
export type CobroDeDeudor = {
  idCobroDeudor: number;
  numeroRecibo: string | null;
  /** Instante del cobro, en ISO 8601. */
  fechaHora: string;
  estado: EstadoCobro;
  /** Suma de los montos finales de los pagos del cobro: el original, sin descontar lo revertido. */
  totalCobrado: string;
  /** Suma de los montos finales revertidos (`"0.00"` si nada). Un cobro `ACTIVO` puede tener una parte revertida. */
  totalRevertido: string;
};

/**
 * Respuesta exitosa de `GET /api/cuentas-corrientes/:idDeudor/cobros`.
 * Orden: `fechaHora` e `idCobroDeudor` descendentes. Una página fuera de rango devuelve `cobros` vacío.
 */
export type ConsultarCobrosDeudorResponse = {
  exito: true;
  cobros: CobroDeDeudor[];
  paginacion: PaginacionCuentasCorrientes;
};

// ===== COBRO DE FIADOS: ENTRADA =====

/** Parametro de ruta validado de `POST /api/cuentas-corrientes/:idDeudor/cobros`. */
export type RegistrarCobroParametros = z.infer<typeof registrarCobroParametrosSchema>;

/** Body validado del cobro, inferido del esquema Zod. No incluye al usuario: sale del token. */
export type RegistrarCobroCuerpo = z.infer<typeof registrarCobroCuerpoSchema>;

/** Entrada completa del cobro: el deudor de la ruta, el body y el usuario del token ya verificado. */
export type RegistrarCobroInput = RegistrarCobroCuerpo &
  RegistrarCobroParametros & {
    /** Usuario de la sesion; nunca se toma del body. Queda como `cobros_deudor.id_usuario`. */
    idUsuario: number;
  };

// ===== COBRO DE FIADOS: DATOS DE LA BASE =====

/** Estado de una venta tal como se lee para cobrarla: el service rechaza todo el que no sea `PENDIENTE_PAGO`. */
export type EstadoVentaLeida = "COMPLETADA" | "PENDIENTE_PAGO" | "ANULADA";

/** Un fiado del deudor leido para cobrarlo: lo del estado de cuenta mas su estado actual (puede haber cambiado). */
export type FiadoParaCobro = FiadoLeido & {
  estado: EstadoVentaLeida;
};

/** Medio de pago leido para el cobro: lo que necesita el calculo de ventas mas el nombre vigente para el recibo. */
export type MedioPagoCobro = MedioPagoVigente & {
  nombre: string;
};

/**
 * Lo que lee el repository dentro de la transaccion, ya con los fiados bloqueados, para que el service calcule el cobro.
 * `fiados` trae solo los pedidos que existen y son del deudor, ordenados por `idVenta`: un pedido que falta es un 404.
 */
export type LecturaCobro = {
  /** El deudor, o `null` si no existe (el service decide el 404). */
  deudor: Deudor | null;
  fiados: FiadoParaCobro[];
  medios: MedioPagoCobro[];
};

// ===== COBRO DE FIADOS: RESULTADO DEL CALCULO =====

/** Un fiado del cobro con lo abonado y lo que falta antes y despues. Todo con Decimal exacto. */
export type FiadoCobradoCalculado = {
  idVenta: number;
  numeroComprobante: string | null;
  montoAbonado: Decimal;
  faltaAntes: Decimal;
  /** `faltaAntes - montoAbonado`. Si es 0 el repository pasa el fiado a `COMPLETADA` en la misma transaccion. */
  faltaDespues: Decimal;
};

/** Un pago ya calculado (recargo o descuento, recibido y vuelto, en centavos como en ventas) con el nombre de su medio. */
export type PagoCobroConNombre = PagoCobroCalculado & {
  nombreMedioPago: string;
};

/** Resultado de `calcularCobro`, listo para persistir. */
export type CobroCalculado = {
  deudor: Deudor;
  /** En el orden en que se pidieron. */
  fiados: FiadoCobradoCalculado[];
  /** En el orden en que se pidieron. */
  pagos: PagoCobroConNombre[];
  /** Suma de lo abonado a los fiados (igual a la suma de las bases de los pagos). */
  totalAbonado: Decimal;
};

/** Lo que devuelve el repository tras guardar: el recibo y los fiados pendientes que le quedan al deudor, releidos. */
export type CobroPersistido = {
  idCobroDeudor: number;
  /** `PAGO-` mas el id del cobro, sin ceros a la izquierda (ver `formatearNumeroPago`). */
  numeroRecibo: string;
  /** Instante del cobro; es tambien la `fecha_hora_pago` de los fiados que se completaron. */
  fechaHora: Date;
  /** Fiados `PENDIENTE_PAGO` del deudor despues de escribir: de ahi sale `saldoDeudorDespues` con la misma formula del estado de cuenta. */
  fiadosPendientesDespues: FiadoLeido[];
};

// ===== COBRO DE FIADOS: RESPUESTA HTTP =====

/** Un fiado en el recibo. Los importes van como texto con 2 decimales. */
export type FiadoCobrado = {
  idVenta: number;
  numeroComprobante: string | null;
  montoAbonado: string;
  faltaAntes: string;
  faltaDespues: string;
  /** `COMPLETADA` si `faltaDespues` es 0; si no, sigue `PENDIENTE_PAGO`. */
  estado: "PENDIENTE_PAGO" | "COMPLETADA";
};

/** Un pago en el recibo. Los importes van como texto con 2 decimales y el porcentaje con 2 (recargo positivo, descuento negativo). */
export type PagoDeCobro = {
  idMedioPago: number;
  nombreMedioPago: string;
  montoBase: string;
  porcentajeAplicado: string;
  montoFinal: string;
  /** Nulo si el medio no es efectivo o no se informo el monto recibido. */
  montoRecibido: string | null;
  /** Nulo siempre que `montoRecibido` sea nulo. */
  vuelto: string | null;
};

/** Respuesta exitosa (201) de `POST /api/cuentas-corrientes/:idDeudor/cobros`. */
export type RegistrarCobroResponse = {
  exito: true;
  cobro: {
    idCobroDeudor: number;
    numeroRecibo: string;
    /** Instante del cobro en ISO 8601. */
    fechaHora: string;
  };
  deudor: Deudor;
  fiados: FiadoCobrado[];
  pagos: PagoDeCobro[];
  /** Suma de lo abonado a los fiados (suma de las bases): lo que baja la deuda. */
  totalAbonado: string;
  /** Suma de los montos finales: lo que paga el cliente, con los recargos o descuentos de los medios. */
  totalCobrado: string;
  /** Lo que el deudor debe despues del cobro, con la misma formula que su estado de cuenta. */
  saldoDeudorDespues: string;
};

/** Lo que devuelve `registrarCobroAtomico` al service: el calculo que se guardo y lo que quedo persistido. */
export type CobroRegistrado = {
  calculo: CobroCalculado;
  persistido: CobroPersistido;
};

// ===== RECIBO DE UN COBRO: ENTRADA Y DATOS DE LA BASE =====

/** Parametro de ruta validado de `GET /api/cuentas-corrientes/cobros/:idCobroDeudor`. */
export type ConsultarCobroInput = z.infer<typeof consultarCobroSchema>;

/** Un fiado cubierto por un cobro, tal como lo lee el recibo: cuanto de ese cobro se aplico a el y como se entrega. */
export type FiadoCobroLeido = {
  idVenta: number;
  numeroComprobante: string | null;
  /** Lo aplicado a este fiado (`detalles_cobro_deudor.monto`). */
  monto: Decimal;
  /** Estado del renglon: ACTIVO o ANULADO (su cobro o la venta se anularon). */
  estado: EstadoCobro;
  /** Nulo si el renglon esta ACTIVO. */
  anulacion: AnulacionDeRenglonLeida | null;
} & DatosEnvioVenta;

/** Un pago de un cobro, tal como se guardo (recargo o descuento congelado). Todo con Decimal exacto. */
export type PagoCobroLeido = {
  idMedioPago: number;
  /** Nombre vigente del medio de pago al consultar. */
  nombreMedioPago: string;
  montoBase: Decimal;
  /** Recargo (positivo) o descuento (negativo) que se aplico en ese cobro. */
  porcentajeAplicado: Decimal;
  montoFinal: Decimal;
  /** Nulo si el medio no es efectivo o no se informo el monto recibido. */
  montoRecibido: Decimal | null;
  /** Nulo siempre que `montoRecibido` sea nulo. */
  vuelto: Decimal | null;
  /** Suma de `monto_base` de las reversiones de este medio (0 si no hay): lo que se revirtio al anular renglones. */
  montoBaseRevertido: Decimal;
  /** Suma de `monto_final` de las reversiones de este medio (0 si no hay). */
  montoFinalRevertido: Decimal;
};

/** Auditoria de la anulacion de un cobro completo, tal como se leyo. */
export type AnulacionCobroLeida = {
  fechaHora: Date;
  motivo: string;
  usuario: UsuarioDeAnulacion;
};

/** Cobro completo con su deudor, usuario, fiados y pagos, tal como lo entrega el repository. Sin DNI ni telefono del deudor. */
export type CobroLeido = {
  idCobroDeudor: number;
  /** Se asigna en la misma transaccion que crea el cobro, pero la columna es nullable: se informa tal cual esta guardada. */
  numeroRecibo: string | null;
  fechaHora: Date;
  estado: EstadoCobro;
  /** Nulo si el cobro esta ACTIVO. */
  anulacion: AnulacionCobroLeida | null;
  deudor: DeudorDeRecibo;
  /** Quien registro el cobro (el usuario de la sesion de ese momento). */
  usuario: UsuarioDeRecibo;
  /** En el orden en que se guardaron (el mismo en que se pidieron). */
  fiados: FiadoCobroLeido[];
  /** En el orden en que se guardaron (el mismo en que se pidieron). */
  pagos: PagoCobroLeido[];
};

// ===== RECIBO DE UN COBRO: RESPUESTA HTTP =====

/** Deudor reducido a lo que muestra el recibo: sin DNI ni telefono (RNF-VENTAS-03). */
export type DeudorDeRecibo = Pick<Deudor, "idDeudor" | "nombreCompleto">;

/** Usuario que registro el cobro. */
export type UsuarioDeRecibo = {
  idUsuario: number;
  nombre: string;
};

/**
 * Un fiado cubierto por el cobro en el recibo. El importe va como texto con 2 decimales.
 * Trae también los datos de envío de la venta (`DatosEnvioVenta`: modalidad, dirección, destinatario, fecha y horario de entrega),
 * con el mismo formato que `GET /api/ventas/:idVenta`: todos menos la modalidad son `null` con retiro o si no se cargaron.
 */
export type FiadoDeRecibo = {
  idVenta: number;
  numeroComprobante: string | null;
  /** Lo aplicado a este fiado en este cobro. */
  montoAbonado: string;
  /** Estado del renglon: ACTIVO o ANULADO. */
  estado: EstadoCobro;
  /** Nulo si el renglon esta ACTIVO; si no, fecha, motivo, usuario y origen (`COBRO` o `VENTA`) de la anulacion. */
  anulacion: AnulacionDeRenglon | null;
} & DatosEnvioVenta;

/** Un pago en el recibo: lo del 201 del cobro mas lo que se revirtio de ese medio. Los importes van como texto con 2 decimales. */
export type PagoDeRecibo = PagoDeCobro & {
  /** Suma de lo revertido de la base de este medio (`"0.00"` si nada). El neto es `montoBase` menos este valor. */
  montoBaseRevertido: string;
  /** Suma de lo revertido del monto final de este medio (`"0.00"` si nada). */
  montoFinalRevertido: string;
};

/** Auditoria de la anulacion de un cobro completo en la respuesta. */
export type AnulacionDeCobro = {
  /** ISO 8601. */
  fechaHora: string;
  motivo: string;
  usuario: UsuarioDeAnulacion;
};

/** Respuesta exitosa (200) de `GET /api/cuentas-corrientes/cobros/:idCobroDeudor`. Los pagos son los del 201 del cobro mas lo revertido. */
export type ConsultarCobroResponse = {
  exito: true;
  cobro: {
    idCobroDeudor: number;
    numeroRecibo: string | null;
    /** Instante del cobro en ISO 8601. */
    fechaHora: string;
    estado: EstadoCobro;
    /** Nulo si el cobro esta ACTIVO. */
    anulacion: AnulacionDeCobro | null;
    /** Hasta cuando se puede anular el cobro (ISO 8601): `fechaHora` mas `LIMITE_MINUTOS_ANULACION`. Nulo si esta ANULADO. */
    fechaHoraLimiteAnulacion: string | null;
  };
  deudor: DeudorDeRecibo;
  usuario: UsuarioDeRecibo;
  fiados: FiadoDeRecibo[];
  pagos: PagoDeRecibo[];
  /** Suma de los montos finales de los pagos: lo que pago el cliente, con los recargos o descuentos de los medios. */
  totalCobrado: string;
};

// ===== ANULACION DE UN COBRO: ENTRADA =====

/** Body validado de la anulacion de un cobro. No incluye al usuario: sale del token. */
export type AnularCobroCuerpo = z.infer<typeof anularCobroCuerpoSchema>;

/** Entrada completa de la anulacion: el cobro de la ruta, el motivo del body y el usuario del token ya verificado. */
export type AnularCobroInput = ConsultarCobroInput &
  AnularCobroCuerpo & {
    /** Usuario de la sesion; nunca se toma del body. Queda como `id_usuario_anulacion`. */
    idUsuario: number;
  };

// ===== ANULACION DE UN COBRO: DATOS DE LA BASE =====

/** Un renglon del cobro a anular, con lo necesario de su venta. Trae tambien los que ya estan anulados. */
export type RenglonAnulableLeido = {
  /** `detalles_cobro_deudor.id_detalle_cobro_deudor`. */
  idDetalle: number;
  idVenta: number;
  /** Lo que este cobro aplico a esa venta. */
  monto: Decimal;
  estado: EstadoCobro;
  estadoVenta: EstadoVentaLeida;
  subtotalBruto: Decimal;
  descuentoManual: Decimal;
  /** Suma de los renglones ACTIVOS de esa venta, de cualquier cobro (incluido este si sigue activo). */
  yaPagado: Decimal;
};

/** Un medio de pago del cobro a anular, con lo que ya se le revirtio. */
export type PagoAnulableLeido = {
  /** `pagos_cobro_deudor.id_pago_cobro_deudor`. */
  idPago: number;
  idMedioPago: number;
  montoBase: Decimal;
  /** Recargo (positivo) o descuento (negativo) congelado al registrar el cobro. */
  porcentajeAplicado: Decimal;
  montoFinal: Decimal;
  montoBaseRevertido: Decimal;
  montoFinalRevertido: Decimal;
};

/** El cobro a anular, leido dentro de la transaccion con sus ventas y el cobro ya bloqueados. */
export type CobroAnulable = {
  idCobroDeudor: number;
  idDeudor: number;
  numeroRecibo: string | null;
  fechaHora: Date;
  estado: EstadoCobro;
  /** Estado de la caja de ESTE cobro (no de la caja abierta del momento). */
  estadoCaja: "ABIERTA" | "CERRADA";
  renglones: RenglonAnulableLeido[];
  pagos: PagoAnulableLeido[];
  /** Ids de las ventas del cobro que tienen devoluciones activas. */
  idsVentasConCambios: number[];
};

/** Lo que lee el repository para decidir la anulacion: el usuario y el cobro, o `null` si no existen. */
export type LecturaAnulacionCobro = {
  usuario: { nombre: string; estado: "ACTIVO" | "INACTIVO" } | null;
  cobro: CobroAnulable | null;
};

// ===== ANULACION DE UN COBRO: RESULTADO DE LAS REGLAS =====

/** Lo que recupera una venta al anular el cobro, con su falta antes y despues. */
export type FiadoRevertido = {
  idVenta: number;
  /** Lo que este cobro le habia aplicado y vuelve a deberse. */
  montoRevertido: Decimal;
  faltaAntes: Decimal;
  faltaDespues: Decimal;
};

/** Lo que `evaluarAnulacionCobro` decide: todo lo que hay que escribir y lo que se responde. */
export type DecisionAnulacionCobro = {
  idCobroDeudor: number;
  idDeudor: number;
  numeroRecibo: string | null;
  /** Instante unico de la anulacion: el mismo con el que se evaluo la ventana y el de la auditoria. */
  fechaHora: Date;
  motivo: string;
  usuario: UsuarioDeAnulacion;
  /** Renglones ACTIVOS del cobro: los que pasan a ANULADO. */
  idsRenglones: number[];
  /** Ventas `COMPLETADA` que vuelven a `PENDIENTE_PAGO`. */
  idsVentasAReabrir: number[];
  /** Filas a insertar en `reversiones_pago_cobro_deudor`. */
  reversiones: ReversionDePago[];
  /** Un elemento por renglon anulado, en el orden en que se guardaron. */
  fiados: FiadoRevertido[];
};

/** Lo que devuelve el repository tras anular: lo decidido y los fiados pendientes que le quedan al deudor, releidos. */
export type CobroAnuladoPersistido = {
  decision: DecisionAnulacionCobro;
  fiadosPendientesDespues: FiadoLeido[];
};

// ===== ANULACION DE UN COBRO: RESPUESTA HTTP =====

/** Respuesta exitosa (200) de `POST /api/cuentas-corrientes/cobros/:idCobroDeudor/anulacion`. Importes como texto con 2 decimales. */
export type AnularCobroResponse = {
  exito: true;
  mensaje: string;
  /** Instante del servidor al responder, en ISO 8601. */
  fechaHoraServidor: string;
  cobro: {
    idCobroDeudor: number;
    numeroRecibo: string | null;
    estado: "ANULADO";
    anulacion: AnulacionDeCobro;
  };
  /** Las ventas que recuperaron saldo. Todas quedan pendientes de pago. */
  fiados: Array<{
    idVenta: number;
    montoRevertido: string;
    faltaAntes: string;
    faltaDespues: string;
    estado: "PENDIENTE_PAGO";
  }>;
  /** Lo que el deudor debe despues de anular, con la misma formula que su estado de cuenta. */
  saldoDeudorDespues: string;
};
