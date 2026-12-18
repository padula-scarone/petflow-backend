import { Prisma } from "../../generated/prisma/client.js";
import { convertirFechaHorarioEntrega, type FechaHorarioEntrega } from "../../shared/datos-envio-venta.js";
import { aDecimal, Decimal } from "../../shared/decimal.js";
import { fechaCalendarioATexto, textoAFechaCalendario } from "../../shared/fecha-calendario.js";
import { textoAHoraDelDia } from "../../shared/hora-del-dia.js";
import { LIMITES_TRANSACCION_LECTURA } from "../../shared/limites-transaccion.js";
import { formatearNumeroVenta } from "../../shared/numeracion-comprobantes.js";
import { convertirRenglonCobroLeido, SELECCION_RENGLON_COBRO } from "../../shared/pagos-fiado.js";
import { prisma } from "../../shared/prisma.js";
import {
  ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS,
  esErrorDeBloqueoSimultaneo,
  TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS,
} from "../../shared/transaccion-bloqueo-venta.js";
import { construirCondicionCambiosActivos } from "../cambios-mercaderia/cambios-mercaderia.repository.js";
import type { Deudor } from "../deudores/deudores.types.js";
import { construirSqlCantidadYaDevueltaPorProducto } from "../devoluciones/devoluciones.repository.js";
import type { DecimalExacto } from "../inventario/inventario.types.js";
import {
  crearErrorAnulacionConOperacionEnCurso,
  crearErrorAnulacionSimultanea,
  crearErrorDobleCobro,
  crearErrorFiadoConCobros,
  crearErrorNegocio,
  crearErrorStockInsuficiente,
} from "./ventas.errors.js";
import type {
  AnulacionPersistida,
  AnularVentaInput,
  CobroARevertir,
  CobroFiadoCalculado,
  ConteosResumenEnvios,
  DecisionAnulacion,
  DecisionReversionVenta,
  DescuentoVigente,
  CobroFiadoPersistido,
  DatosSeguimientoEnvio,
  EstadoVenta,
  FiltroHistorialVentas,
  FiltroResumenEnvios,
  LecturaReversionVenta,
  LiquidarFiadoInput,
  MarcaEntregaGuardada,
  MarcarEntregaInput,
  MedioPagoVigente,
  PagoCobroCalculado,
  PaginaHistorialVentas,
  ProductoVigente,
  RegistrarVentaInput,
  RenglonHistorialVenta,
  TipoEnvio,
  TotalesVentaCalculados,
  VentaAdeudada,
  VentaAnulable,
  VentaDetallada,
  VentaSinMarca,
} from "./ventas.types.js";

// --- CONSTANTES ---

/**
 * Columnas del deudor completo que devuelven el alta y el detalle: las cuatro de la API, para que una columna
 * futura no se filtre sola. Copia local de la de `deudores.repository.ts` (que usa el `prisma` global, fuera
 * de la transacción del alta). Deuda técnica: duplicación mínima entre módulos.
 */
const SELECCION_DEUDOR_COMPLETO = {
  idDeudor: true,
  nombreCompleto: true,
  telefono: true,
  dni: true,
} satisfies Prisma.DeudorSelect;

/**
 * Limites de la transaccion del alta: tiempo maximo (`timeout`) y espera de una conexion libre (`maxWait`). Hace varios viajes
 * a la base y con los predeterminados de Prisma (5 s y 2 s) queda cerca de responder 500 (`P2028`). Son propios del alta:
 * no bloquea una venta, asi que no comparte las constantes de las transacciones que si.
 */
const TIEMPO_MAXIMO_TRANSACCION_ALTA_VENTA_MS = 15_000;
const ESPERA_MAXIMA_TRANSACCION_ALTA_VENTA_MS = 10_000;

/** Columnas del deudor en la grilla del historial: sin DNI ni teléfono (RNF-VENTAS-03). */
const SELECCION_DEUDOR_RESUMIDO = {
  idDeudor: true,
  nombreCompleto: true,
} satisfies Prisma.DeudorSelect;

// --- TIPOS DEL REPOSITORIO ---

/** Datos de la venta ya guardada que necesita el service para armar la respuesta. */
export type VentaPersistida = {
  idVenta: number;
  /** Siempre presente: se emite para toda venta, cobrada o fiado. */
  numeroComprobante: string;
  montoTotalCentavos: number;
  estado: EstadoVenta;
  fechaHora: Date;
  /** Pagos calculados con su recibido y vuelto; vacío en un fiado. */
  pagos: PagoCobroCalculado[];
  /** Deudor leído al registrar (el de `idDeudor`); nulo en una venta de contado. */
  deudor: Deudor | null;
  /** Fecha estimada de pago (`AAAA-MM-DD`) releída de la base al guardar; nula en contado y en un fiado sin fecha. */
  fechaEstimadaPago: string | null;
  /** Dirección de envío releída de la base al guardar; nula con retiro. */
  direccionEnvio: string | null;
  /** Destinatario del envío releído de la base al guardar; nulo con retiro. */
  destinatarioEnvio: string | null;
  // Suma la fecha y el horario de entrega, y los datos de seguimiento, releídos de la base
} & FechaHorarioEntrega &
  DatosSeguimientoEnvio;

/** Función de cálculo que inyecta el service; recibe lo leído de la BD (incluidos deudor y descuento, si los hay) y devuelve los totales. */
type CalcularVenta = (
  productos: ProductoVigente[],
  medios: MedioPagoVigente[],
  deudor: Deudor | null,
  descuento: DescuentoVigente | null,
) => TotalesVentaCalculados;

/** Función de cálculo del cobro que inyecta el service; recibe la venta (o `null`) y los medios leídos. */
type CalcularCobroFiado = (venta: VentaAdeudada | null, medios: MedioPagoVigente[]) => CobroFiadoCalculado;

/**
 * Función de evaluación de la anulación que inyecta el service; recibe la venta (o `null`).
 * Lanza el error de negocio que corresponda o devuelve el estado a anular y el límite de la ventana.
 */
type EvaluarAnulacion = (venta: VentaAnulable | null) => DecisionAnulacion;

/** Segunda evaluación de la anulación, con la venta y sus cobros ya bloqueados: qué revertir de cada cobro. */
type EvaluarReversion = (decision: DecisionAnulacion, lectura: LecturaReversionVenta) => DecisionReversionVenta;

// --- ALTA DE VENTA ---

/**
 * Guarda una venta completa en una única transacción.
 * Es la única capa del módulo que toca Prisma. Si algo falla (usuario, caja, stock, BD)
 * se revierte todo: no queda stock descontado ni ventas a medias.
 * @param input Cuerpo validado de la venta más el vendedor tomado del token.
 * @param calcular Cálculo de negocio, ejecutado dentro de la transacción con datos recién leídos.
 * @returns Los datos de la venta persistida.
 * @throws {ErrorNegocio} Usuario inexistente o inactivo (404/400), deudor inexistente (404, lo lanza el cálculo),
 * descuento del catálogo inexistente (404), inactivo o no aplicable (400, también del cálculo),
 * no hay caja abierta (409) o otra venta consumió el stock antes de descontarlo (409). Se lanza como objeto puro, no como Error.
 */
export async function registrarVentaAtomica(
  input: RegistrarVentaInput,
  calcular: CalcularVenta,
): Promise<VentaPersistida> {
  return prisma.$transaction(async (tx) => {
    // --- VALIDACIÓN DEL VENDEDOR ---
    const usuario = await tx.usuario.findUnique({
      where: { idUsuario: input.idUsuario },
      select: { estado: true },
    });
    if (!usuario) {
      throw crearErrorNegocio(`El usuario ${input.idUsuario} no existe`, 404);
    }
    if (usuario.estado !== "ACTIVO") {
      throw crearErrorNegocio(`El usuario ${input.idUsuario} está inactivo`, 400);
    }

    // --- LECTURA Y CÁLCULO ---
    // El deudor se lee junto con las demás referencias y ANTES de descontar stock: si no existe, el cálculo
    // responde 404 y la transacción se revierte sin haber escrito nada. Solo se consulta si el body trajo `idDeudor`
    // (el esquema lo admite únicamente en un fiado). La misma lectura alimenta la respuesta: no hay una segunda consulta
    const deudor =
      input.idDeudor === undefined
        ? null
        : await tx.deudor.findUnique({
            where: { idDeudor: input.idDeudor },
            select: SELECCION_DEUDOR_COMPLETO,
          });
    // El descuento del catálogo se lee dentro de la transacción y antes de descontar stock; el cálculo decide si se puede aplicar
    const descuento =
      input.idDescuento === undefined
        ? null
        : await tx.descuento.findUnique({
            where: { idDescuento: input.idDescuento },
            select: { idDescuento: true, nombre: true, porcentaje: true, estado: true },
          });
    const productos = await tx.producto.findMany({
      where: { idProducto: { in: input.items.map((item) => item.idProducto) } },
    });
    const medios = await tx.medioPago.findMany({
      where: { idMedioPago: { in: input.pagos.map((pago) => pago.idMedioPago) } },
    });

    // Se convierte lo leído (Decimal) a enteros antes de calcular, para no operar con decimales
    const calculo = calcular(
      productos.map((producto) => ({
        idProducto: producto.idProducto,
        nombre: producto.nombre,
        formatoVenta: producto.formatoVenta,
        activo: producto.estado === "ACTIVO",
        precioCentavos: aCentavos(producto.precioVenta),
        costoCentavos: aCentavos(producto.costoActual),
        stockMilesimas: aMilesimas(producto.stockFisico),
      })),
      medios.map((medio) => ({
        idMedioPago: medio.idMedioPago,
        // El tipo decide en el service si el pago admite monto recibido (solo efectivo)
        tipo: medio.tipo,
        activo: medio.estado === "ACTIVO",
        ajusteBp: aBasisPoints(medio.porcentajeRecargo) - aBasisPoints(medio.porcentajeDescuento),
      })),
      deudor,
      descuento === null
        ? null
        : {
            idDescuento: descuento.idDescuento,
            nombre: descuento.nombre,
            porcentaje: aDecimal(descuento.porcentaje),
            activo: descuento.estado === "ACTIVO",
          },
    );

    // --- CAJA ---
    // Impacto en caja: la caja se simula como siempre abierta. Solo las ventas cobradas se asocian a ella.
    // Los fiados no tienen caja ni impacto en caja.
    let idCaja: number | null = null;
    if (calculo.estado === "COMPLETADA") {
      const caja = await tx.sesionCaja.findFirst({
        where: { estado: "ABIERTA" },
        orderBy: { fechaApertura: "desc" },
        select: { idCaja: true },
      });
      if (!caja) {
        throw crearErrorNegocio("No hay una caja abierta para registrar la venta", 409);
      }
      idCaja = caja.idCaja;
    }

    // --- DESCUENTO DE STOCK ---
    // Descuento de stock condicionado: solo descuenta si todavía alcanza.
    // Si otra venta consumió el stock entre la lectura y este paso, count vale 0 y se aborta.
    for (const linea of calculo.lineas) {
      const cantidad = milesimasAString(linea.cantidadMilesimas);
      const actualizados = await tx.producto.updateMany({
        where: { idProducto: linea.idProducto, stockFisico: { gte: cantidad } },
        data: { stockFisico: { decrement: cantidad } },
      });
      if (actualizados.count !== 1) {
        throw crearErrorStockInsuficiente(linea.idProducto);
      }
    }

    // --- GUARDADO DE LA VENTA ---
    const cobrada = calculo.estado === "COMPLETADA";

    // La venta, sus detalles y sus pagos se crean juntos con escritura anidada
    const venta = await tx.venta.create({
      data: {
        origen: input.origen,
        modalidadEntrega: input.modalidadEntrega,
        // El esquema Zod garantiza que existe si y solo si la modalidad es ENVIO (ya viene recortada)
        direccionEnvio: input.direccionEnvio ?? null,
        // El esquema Zod garantiza que existe si y solo si la modalidad es ENVIO (ya viene recortado)
        destinatarioEnvio: input.destinatarioEnvio ?? null,
        // Columnas date y time: se escriben en UTC para que no corran ni el día ni la hora. Omitido o null se guarda
        // nulo, sin completar valores por defecto (sin horas significa todo el día)
        fechaEntrega: textoAFechaCalendario(input.fechaEntrega),
        horaEntregaDesde: textoAHoraDelDia(input.horaEntregaDesde),
        horaEntregaHasta: textoAHoraDelDia(input.horaEntregaHasta),
        // Seguimiento del envío: el esquema Zod garantiza que solo vienen con ENVIO (lo exige también un CHECK).
        // El teléfono ya viene normalizado y las notas recortadas
        tipoEnvio: input.tipoEnvio ?? null,
        telefonoEnvio: input.telefonoEnvio ?? null,
        notasEnvio: input.notasEnvio ?? null,
        estado: calculo.estado,
        // `clienteReferencia` ya no se escribe: queda nulo. El deudor es nulo en contado (el esquema no lo admite ahí)
        idDeudor: input.idDeudor ?? null,
        // Columna date: se escribe como medianoche UTC para que no corra un día. Nula si se omitió o vino nula
        fechaEstimadaPago: textoAFechaCalendario(input.fechaEstimadaPago),
        subtotalBruto: centavosAString(calculo.subtotalBrutoCentavos),
        descuentoManual: centavosAString(calculo.descuentoManualCentavos),
        // Con descuento manual es el motivo del body; con uno del catálogo, su nombre vigente. Nulo sin descuento
        motivoDescuento: calculo.motivoDescuento,
        idDescuento: calculo.idDescuento,
        montoTotal: centavosAString(calculo.montoTotalCentavos),
        fechaHoraPago: cobrada ? new Date() : null,
        idUsuario: input.idUsuario,
        idCaja,
        detalles: {
          create: calculo.lineas.map((linea) => ({
            idProducto: linea.idProducto,
            cantidad: milesimasAString(linea.cantidadMilesimas),
            precioUnitarioVigente: centavosAString(linea.precioUnitarioCentavos),
            costoUnitarioCongelado: centavosAString(linea.costoUnitarioCentavos),
            subtotal: centavosAString(linea.subtotalCentavos),
          })),
        },
        pagos: {
          create: calculo.pagos.map((pago) => ({
            idMedioPago: pago.idMedioPago,
            montoBase: centavosAString(pago.montoBaseCentavos),
            porcentajeAplicado: basisPointsAString(pago.porcentajeAplicadoBp),
            montoFinal: centavosAString(pago.montoFinalCentavos),
            // Nulos si el medio no es efectivo o no se informó el recibido
            montoRecibido: centavosOpcionalAString(pago.montoRecibidoCentavos),
            vuelto: centavosOpcionalAString(pago.vueltoCentavos),
          })),
        },
      },
      select: {
        idVenta: true,
        fechaHora: true,
        fechaEstimadaPago: true,
        direccionEnvio: true,
        destinatarioEnvio: true,
        fechaEntrega: true,
        horaEntregaDesde: true,
        horaEntregaHasta: true,
        tipoEnvio: true,
        telefonoEnvio: true,
        notasEnvio: true,
      },
    });

    // Toda venta emite comprobante al instante (ticket de pago o ticket de deuda).
    // Depende del id, así que se asigna después del insert, dentro de la misma transacción:
    // si algo falla, hace rollback y nunca queda una venta sin comprobante.
    const numeroComprobante = formatearNumeroVenta(venta.idVenta);
    await tx.venta.update({
      where: { idVenta: venta.idVenta },
      data: { numeroComprobante },
    });

    return {
      idVenta: venta.idVenta,
      numeroComprobante,
      montoTotalCentavos: calculo.montoTotalCentavos,
      estado: calculo.estado,
      fechaHora: venta.fechaHora,
      pagos: calculo.pagos,
      deudor,
      // La fecha que devolvió la base, no la del body: así el 201 prueba que no hubo corrimiento de día
      fechaEstimadaPago: fechaCalendarioATexto(venta.fechaEstimadaPago),
      // Lo que devolvió la base, igual que la fecha estimada: el 201 refleja lo guardado y no un eco del body
      direccionEnvio: venta.direccionEnvio,
      destinatarioEnvio: venta.destinatarioEnvio,
      ...convertirFechaHorarioEntrega(venta),
      tipoEnvio: aTipoEnvio(venta.tipoEnvio),
      telefonoEnvio: venta.telefonoEnvio,
      notasEnvio: venta.notasEnvio,
    };
  }, { timeout: TIEMPO_MAXIMO_TRANSACCION_ALTA_VENTA_MS, maxWait: ESPERA_MAXIMA_TRANSACCION_ALTA_VENTA_MS });
}

// --- COBRO DE FIADO ---

/**
 * Cobra un fiado en una única transacción.
 * Es la única capa que toca Prisma en esta acción. Si algo falla (venta, caja, doble cobro, BD)
 * se revierte todo: no queda la venta cobrada a medias ni pagos sueltos.
 * Usa el nivel de aislamiento predeterminado (READ COMMITTED) a propósito: ante dos cobros simultáneos,
 * el segundo espera el bloqueo de fila del primero y luego ve el estado ya cambiado (409), sin error de serialización.
 * @param input Parámetro de ruta y body validados.
 * @param calcular Cálculo de negocio, ejecutado dentro de la transacción con datos recién leídos.
 * @returns Los datos del cobro persistido.
 * @throws {ErrorNegocio} Las del cálculo (404/409/400), no hay caja abierta (409), otro cobro cambió el estado de la venta
 * antes de este (409) o un cobro parcial del deudor se confirmó antes de este (409 `FIADO_CON_COBROS`, detectado tras el bloqueo
 * con un `count` de `detalles_cobro_deudor`). Se lanza como objeto puro, no como Error.
 */
export async function liquidarFiadoAtomico(
  input: LiquidarFiadoInput,
  calcular: CalcularCobroFiado,
): Promise<CobroFiadoPersistido> {
  return prisma.$transaction(async (tx) => {
    // --- LECTURA Y CÁLCULO ---
    const ventaLeida = await tx.venta.findUnique({
      where: { idVenta: input.idVenta },
      select: {
        idVenta: true,
        numeroComprobante: true,
        estado: true,
        subtotalBruto: true,
        descuentoManual: true,
        // Cuantos cobros ACTIVOS tiene: el service rechaza (409) un fiado ya cobrado parcialmente, en el mismo select (sin
        // consulta aparte). Un cobro anulado ya no cuenta: no hay nada pagado que desconocer
        _count: { select: { detallesCobroDeudor: { where: { estado: "ACTIVO" } } } },
      },
    });
    const medios = await tx.medioPago.findMany({
      where: { idMedioPago: { in: input.pagos.map((pago) => pago.idMedioPago) } },
    });

    // Se convierte lo leído (Decimal) a enteros antes de calcular, para no operar con decimales
    const calculo = calcular(
      ventaLeida === null
        ? null
        : {
            idVenta: ventaLeida.idVenta,
            numeroComprobante: ventaLeida.numeroComprobante,
            estado: ventaLeida.estado,
            subtotalBrutoCentavos: aCentavos(ventaLeida.subtotalBruto),
            descuentoManualCentavos: aCentavos(ventaLeida.descuentoManual),
            tieneCobros: ventaLeida._count.detallesCobroDeudor > 0,
          },
      medios.map((medio) => ({
        idMedioPago: medio.idMedioPago,
        tipo: medio.tipo,
        activo: medio.estado === "ACTIVO",
        ajusteBp: aBasisPoints(medio.porcentajeRecargo) - aBasisPoints(medio.porcentajeDescuento),
      })),
    );

    // --- CAJA ---
    // El ingreso va a la caja abierta del día en curso, no a la del día del fiado (que no tenía caja).
    // La caja se simula como siempre abierta: se toma la más reciente, igual que en el alta.
    const caja = await tx.sesionCaja.findFirst({
      where: { estado: "ABIERTA" },
      orderBy: { fechaApertura: "desc" },
      select: { idCaja: true },
    });
    if (!caja) {
      throw crearErrorNegocio("No hay una caja abierta para registrar el cobro", 409);
    }

    // --- CAMBIO DE ESTADO CONDICIONADO ---
    // Va ANTES de crear los pagos: toma el bloqueo de la fila. Si otro cobro simultáneo ya la cambió,
    // el where no coincide y count vale 0: se aborta con 409 sin llegar a duplicar pagos (unique idVenta+idMedioPago).
    const fechaHoraPago = new Date();
    const actualizadas = await tx.venta.updateMany({
      where: { idVenta: input.idVenta, estado: "PENDIENTE_PAGO" },
      data: {
        estado: "COMPLETADA",
        fechaHoraPago,
        idCaja: caja.idCaja,
        montoTotal: centavosAString(calculo.montoTotalCentavos),
      },
    });
    if (actualizadas.count !== 1) {
      throw crearErrorDobleCobro(input.idVenta);
    }

    // --- RECHEQUEO DE COBROS PARCIALES ---
    // El updateMany ya tiene la fila bloqueada. Un cobro parcial de un deudor NO modifica la fila de la venta (solo inserta
    // en detalles_cobro_deudor), asi que el where por estado no lo ve: si uno se confirmo entre la lectura y este punto,
    // el fiado sigue PENDIENTE_PAGO y el updateMany pasaria. Este count (una sentencia nueva en READ COMMITTED) si lo ve,
    // y el rollback deshace el cambio de estado.
    // Solo cuentan los ACTIVO, igual que el primer chequeo: un renglon anulado no es plata cobrada
    const cobrosRegistrados = await tx.detalleCobroDeudor.count({ where: { idVenta: input.idVenta, estado: "ACTIVO" } });
    if (cobrosRegistrados > 0) {
      throw crearErrorFiadoConCobros(input.idVenta, "cobrar por completo");
    }

    // --- GUARDADO DE LOS PAGOS ---
    // El numeroComprobante no se toca: el recibo conserva el número del ticket de deuda
    await tx.pagoVenta.createMany({
      data: calculo.pagos.map((pago) => ({
        idVenta: input.idVenta,
        idMedioPago: pago.idMedioPago,
        montoBase: centavosAString(pago.montoBaseCentavos),
        porcentajeAplicado: basisPointsAString(pago.porcentajeAplicadoBp),
        montoFinal: centavosAString(pago.montoFinalCentavos),
        // Nulos si el medio no es efectivo o no se informó el recibido
        montoRecibido: centavosOpcionalAString(pago.montoRecibidoCentavos),
        vuelto: centavosOpcionalAString(pago.vueltoCentavos),
      })),
    });

    return {
      idVenta: input.idVenta,
      numeroComprobante: calculo.numeroComprobante,
      montoTotalCentavos: calculo.montoTotalCentavos,
      fechaHoraPago,
      pagos: calculo.pagos,
    };
  }, { timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS, maxWait: ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS });
}

// --- ANULACIÓN DE VENTA ---

/** Un medio de pago de un cobro tal como sale del `json_agg` de la lectura: los importes como texto. */
type PagoDeCobroJson = {
  idPago: number;
  idMedioPago: number;
  nombreMedioPago: string;
  montoBase: string;
  porcentajeAplicado: string;
  montoFinal: string;
  baseRevertida: string;
  finalRevertido: string;
};

/** Un cobro con un renglón activo de la venta tal como sale del `json_agg` de la lectura. */
type CobroDeVentaJson = {
  idCobroDeudor: number;
  numeroRecibo: string | null;
  estadoCaja: "ABIERTA" | "CERRADA";
  idDetalle: number;
  monto: string;
  cantidadRenglonesActivos: number;
  pagos: unknown;
};

/** La única fila de la lectura de la anulación: las colecciones llegan como `json_agg`. */
type FilaAnulacionVenta = {
  tienePagos: boolean;
  hayCajaAbierta: boolean;
  items: unknown;
  cobros: unknown;
};

/**
 * Comprueba que una columna `json_agg` haya llegado ya interpretada como arreglo (lo hace el adaptador). Si llegara como
 * texto, el recorrido daría cualquier cosa sin avisar; es preferible cortar la transacción.
 * @param valor Valor de la columna.
 * @param columna Nombre de la columna, para el mensaje.
 * @returns El mismo valor, como arreglo.
 * @throws {Error} Si no es un arreglo.
 */
function exigirArreglo<Elemento>(valor: unknown, columna: string): Elemento[] {
  if (!Array.isArray(valor)) {
    // El valor no va en el mensaje: solo qué columna falló y con qué tipo llegó
    throw new Error(`La columna "${columna}" de la anulacion de venta no llego como arreglo (llego ${typeof valor})`);
  }
  return valor as Elemento[];
}

/**
 * Lee en una sola consulta todo lo que hace falta con la venta ya bloqueada: si tiene `pagos_venta`, si hay una caja
 * abierta, sus ítems y cada cobro con un renglón ACTIVO de ella (con su caja, sus renglones activos, sus medios y lo
 * ya revertido). Se hace junta para ahorrar viajes a la base mientras hay filas bloqueadas.
 * Los NUMERIC van como texto para no pasar por coma flotante.
 * @param transaccion Cliente de la transacción, con la venta y sus cobros ya bloqueados.
 * @param idVenta Id de la venta.
 * @returns La fila leída.
 * @throws {Error} Si la base no devolviera ninguna fila.
 */
async function leerVentaParaAnular(transaccion: Prisma.TransactionClient, idVenta: number): Promise<FilaAnulacionVenta> {
  // Los ítems van ordenados por producto: dos anulaciones simultáneas que comparten productos bloquean esas filas
  // en el mismo orden y no se traban entre sí (deadlock)
  const filas = await transaccion.$queryRaw<FilaAnulacionVenta[]>(Prisma.sql`
    SELECT EXISTS (SELECT 1 FROM public.pagos_venta pv WHERE pv.id_venta = ${idVenta}) AS "tienePagos",
           EXISTS (SELECT 1 FROM public.sesiones_caja sa WHERE sa.estado = 'ABIERTA') AS "hayCajaAbierta",
           (SELECT COALESCE(json_agg(json_build_object(
                     'idProducto', dv.id_producto,
                     'cantidad', dv.cantidad::text
                   ) ORDER BY dv.id_producto, dv.id_detalle), '[]'::json)
            FROM public.detalles_venta dv
            WHERE dv.id_venta = ${idVenta}) AS "items",
           (SELECT COALESCE(json_agg(json_build_object(
                     'idCobroDeudor', c.id_cobro_deudor,
                     'numeroRecibo', c.numero_recibo,
                     'estadoCaja', s.estado::text,
                     'idDetalle', d.id_detalle_cobro_deudor,
                     'monto', d.monto::text,
                     'cantidadRenglonesActivos', (SELECT COUNT(*)
                                                  FROM public.detalles_cobro_deudor a
                                                  WHERE a.id_cobro_deudor = c.id_cobro_deudor AND a.estado = 'ACTIVO'),
                     'pagos', (SELECT COALESCE(json_agg(json_build_object(
                                        'idPago', p.id_pago_cobro_deudor,
                                        'idMedioPago', p.id_medio_pago,
                                        'nombreMedioPago', m.nombre,
                                        'montoBase', p.monto_base::text,
                                        'porcentajeAplicado', p.porcentaje_aplicado::text,
                                        'montoFinal', p.monto_final::text,
                                        'baseRevertida', (SELECT COALESCE(SUM(r.monto_base), 0)::text
                                                          FROM public.reversiones_pago_cobro_deudor r
                                                          WHERE r.id_pago_cobro_deudor = p.id_pago_cobro_deudor),
                                        'finalRevertido', (SELECT COALESCE(SUM(r.monto_final), 0)::text
                                                           FROM public.reversiones_pago_cobro_deudor r
                                                           WHERE r.id_pago_cobro_deudor = p.id_pago_cobro_deudor)
                                      ) ORDER BY p.id_pago_cobro_deudor), '[]'::json)
                               FROM public.pagos_cobro_deudor p
                               JOIN public.medios_pago m ON m.id_medio_pago = p.id_medio_pago
                               WHERE p.id_cobro_deudor = c.id_cobro_deudor)
                   ) ORDER BY c.id_cobro_deudor), '[]'::json)
            FROM public.detalles_cobro_deudor d
            JOIN public.cobros_deudor c ON c.id_cobro_deudor = d.id_cobro_deudor
            JOIN public.sesiones_caja s ON s.id_caja = c.id_caja
            WHERE d.id_venta = ${idVenta} AND d.estado = 'ACTIVO') AS "cobros"
  `);

  const fila = filas[0];
  if (fila === undefined) {
    throw new Error("La lectura de la anulacion de venta no devolvio ninguna fila");
  }
  return fila;
}

/**
 * Convierte los cobros leídos al tipo que evalúan las reglas, con Decimal exacto.
 * @param cobros Columna `cobros` de la lectura.
 * @returns Los cobros con un renglón activo de la venta.
 * @throws {Error} Si alguna colección no llegó como arreglo.
 */
function convertirCobrosARevertir(cobros: unknown): CobroARevertir[] {
  return exigirArreglo<CobroDeVentaJson>(cobros, "cobros").map((cobro) => ({
    ...cobro,
    monto: new Decimal(cobro.monto),
    pagos: exigirArreglo<PagoDeCobroJson>(cobro.pagos, "pagos").map((pago) => ({
      idPago: pago.idPago,
      idMedioPago: pago.idMedioPago,
      nombreMedioPago: pago.nombreMedioPago,
      montoBase: new Decimal(pago.montoBase),
      porcentajeAplicado: new Decimal(pago.porcentajeAplicado),
      montoFinal: new Decimal(pago.montoFinal),
      montoBaseRevertido: new Decimal(pago.baseRevertida),
      montoFinalRevertido: new Decimal(pago.finalRevertido),
    })),
  }));
}

/**
 * Anula una venta, revierte la parte de cada cobro de deudor aplicada a ella y repone su stock en una única
 * transacción: es todo o nada y la baja es lógica (nada se borra).
 * Es la única capa que toca Prisma en esta acción.
 * Usa el nivel de aislamiento predeterminado (READ COMMITTED) a propósito: quien espera un bloqueo ve después lo que
 * confirmó el que lo tenía, sin error de serialización.
 * No edita ni borra pagos ni `idCaja`: la reversión de `pagos_venta` es pasar la venta a ANULADA, y la de un cobro son
 * filas nuevas en `reversiones_pago_cobro_deudor`. Tampoco toca `monto_recibido`, `vuelto` ni el saldo de la caja.
 * La auditoría (fecha, usuario y motivo) se escribe en el mismo UPDATE que el estado.
 *
 * Orden de bloqueos, que respeta cualquier flujo que tome ambos (la anulación de un cobro y el cobro):
 * 1. la venta, con el propio `updateMany` condicionado. No se agrega un `FOR UPDATE` antes de leer a propósito: con él,
 *    un Liquidar Fiado simultáneo se vería ya confirmado y la venta recién cobrada se anularía, en lugar de responder 409;
 * 2. sus cobros activos, con `SELECT ... FOR UPDATE` ordenado por `id_cobro_deudor`: dos anulaciones de ventas que
 *    comparten un cobro se hacen una después de la otra. La lista no puede crecer: registrar un cobro de esta venta
 *    exige bloquearla;
 * 3. recién entonces se leen cobros, renglones, medios, reversiones, cajas y cambios, para escribir sobre lo vigente.
 * Cada UPDATE se condiciona al estado anterior y verifica cuántas filas cambió; si no es lo esperado, se revierte todo.
 * La caja se lee sin bloquear porque hoy nada la cierra; el cierre de caja, cuando exista, tendrá que bloquearla.
 * La espera del bloqueo cuenta dentro del tiempo de la transacción: por eso usa `TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS`.
 * @param input Parámetro de ruta, motivo validado y usuario del token.
 * @param evaluar Reglas que se deciden con la venta sola, ejecutadas dentro de la transacción.
 * @param evaluarReversion Reglas y reparto de los cobros, ejecutados con la venta y sus cobros ya bloqueados.
 * @returns Los datos de la anulación persistida.
 * @throws {ErrorNegocio} Las de las reglas, 409 si la venta o sus cobros cambiaron antes de escribir, o 409 si otra
 * operación tenía bloqueado lo mismo (`P2028`, `P2034` o un deadlock). Se lanza como objeto puro, no como Error.
 */
export async function anularVentaAtomica(
  input: AnularVentaInput,
  evaluar: EvaluarAnulacion,
  evaluarReversion: EvaluarReversion,
): Promise<AnulacionPersistida> {
  try {
    return await prisma.$transaction(
      async (transaccion) => {
        // --- LECTURA Y EVALUACIÓN ---
        const ventaLeida = await transaccion.venta.findUnique({
          where: { idVenta: input.idVenta },
          select: {
            idVenta: true,
            numeroComprobante: true,
            estado: true,
            fechaHora: true,
            fechaHoraPago: true,
            // Si tiene `pagos_venta` la ventana corre desde el pago; si no, desde la venta
            _count: { select: { pagos: true } },
          },
        });

        const decision = evaluar(
          ventaLeida === null
            ? null
            : {
                idVenta: ventaLeida.idVenta,
                numeroComprobante: ventaLeida.numeroComprobante,
                estado: ventaLeida.estado,
                fechaHora: ventaLeida.fechaHora,
                fechaHoraPago: ventaLeida.fechaHoraPago,
                tienePagos: ventaLeida._count.pagos > 0,
              },
        );

        // La base exige (CHECK) que un anulado tenga toda su auditoría: venta, renglones y cobros usan la misma
        const auditoria = {
          fechaHoraAnulacion: decision.fechaHoraAnulacion,
          // Quien anula sale del token (input.idUsuario), no del vendedor original de la venta
          idUsuarioAnulacion: input.idUsuario,
          motivoAnulacion: input.motivo,
        };

        // --- CAMBIO DE ESTADO CONDICIONADO (bloquea la venta) ---
        // El estado y la ventana se exigen en el where del UPDATE y no en un if después del SELECT:
        // entre la lectura y la escritura otra transacción pudo cobrar o anular esta venta, y un if sobre
        // lo leído la dejaría pasar dos veces. El UPDATE toma el bloqueo de fila y, si otra transacción la cambió,
        // vuelve a evaluar el where sobre la fila nueva: no coincide, count vale 0 y se aborta con 409.
        // La ventana es la de `calcularFechaReferenciaAnulacion`. Prisma no tiene COALESCE, así que "con pagos:
        // fechaHoraPago ?? fechaHora; sin pagos: fechaHora" se escribe como tres ramas de un OR
        const actualizadas = await transaccion.venta.updateMany({
          where: {
            idVenta: input.idVenta,
            estado: decision.estadoAnterior,
            OR: [
              { pagos: { none: {} }, fechaHora: { gte: decision.limiteVentana } },
              { pagos: { some: {} }, fechaHoraPago: { gte: decision.limiteVentana } },
              { pagos: { some: {} }, fechaHoraPago: null, fechaHora: { gte: decision.limiteVentana } },
            ],
          },
          // Una venta ya ANULADA nunca coincide con el where, así que su auditoría original no se pisa
          data: { estado: "ANULADA", ...auditoria },
        });
        if (actualizadas.count !== 1) {
          throw crearErrorAnulacionSimultanea(input.idVenta);
        }

        // --- BLOQUEO DE LOS COBROS ---
        // Después de la venta y ordenados por id: el mismo orden para todos, sin deadlocks entre anulaciones.
        // Prisma no tiene FOR UPDATE: SQL crudo con los valores como parámetros
        await transaccion.$queryRaw(Prisma.sql`
          SELECT id_cobro_deudor
          FROM public.cobros_deudor
          WHERE id_cobro_deudor IN (SELECT id_cobro_deudor FROM public.detalles_cobro_deudor
                                    WHERE id_venta = ${input.idVenta} AND estado = 'ACTIVO')
          ORDER BY id_cobro_deudor
          FOR UPDATE
        `);

        // --- LECTURA DE LO QUE SE VA A ESCRIBIR ---
        // Siempre DESPUÉS de bloquear: en READ COMMITTED cada sentencia ya ve lo que confirmó quien tenía el bloqueo antes
        const fila = await leerVentaParaAnular(transaccion, input.idVenta);
        // Cambios ACTIVOS vinculados a la venta: el alta de un cambio la bloquea, así que ya no puede aparecer otro
        const cambiosActivos = await transaccion.cambioMercaderia.count({
          where: construirCondicionCambiosActivos(input.idVenta),
        });

        const reversion = evaluarReversion(decision, {
          tienePagos: fila.tienePagos,
          hayCajaAbierta: fila.hayCajaAbierta,
          tieneCambiosActivos: cambiosActivos > 0,
          cobros: convertirCobrosARevertir(fila.cobros),
        });

        // --- RENGLONES Y COBROS ---
        if (reversion.idsRenglones.length > 0) {
          const renglones = await transaccion.detalleCobroDeudor.updateMany({
            where: { idDetalleCobroDeudor: { in: reversion.idsRenglones }, estado: "ACTIVO" },
            // El origen distingue este caso del renglón que se anula porque se anuló su cobro completo
            data: { estado: "ANULADO", origenAnulacion: "VENTA", ...auditoria },
          });
          if (renglones.count !== reversion.idsRenglones.length) {
            throw crearErrorAnulacionSimultanea(input.idVenta);
          }
        }

        // Solo los cobros que se quedan sin ningún renglón activo: el resto sigue ACTIVO por las otras ventas
        if (reversion.idsCobrosAAnular.length > 0) {
          const cobros = await transaccion.cobroDeudor.updateMany({
            where: { idCobroDeudor: { in: reversion.idsCobrosAAnular }, estado: "ACTIVO" },
            data: { estado: "ANULADO", ...auditoria },
          });
          if (cobros.count !== reversion.idsCobrosAAnular.length) {
            throw crearErrorAnulacionSimultanea(input.idVenta);
          }
        }

        // Solo se insertan: los pagos originales no se modifican y lo neto de un medio es su monto menos sus reversiones
        if (reversion.reversiones.length > 0) {
          await transaccion.reversionPagoCobroDeudor.createMany({
            data: reversion.reversiones.map((filaReversion) => ({
              idDetalleCobroDeudor: filaReversion.idDetalle,
              idPagoCobroDeudor: filaReversion.idPago,
              montoBase: new Decimal(filaReversion.montoBaseCentavos).div(100).toFixed(2),
              montoFinal: new Decimal(filaReversion.montoFinalCentavos).div(100).toFixed(2),
            })),
          });
        }

        // --- REPOSICIÓN DE STOCK ---
        // Va después de verificar los count: solo la transacción que ganó la transición repone, así el stock
        // vuelve una sola vez
        for (const item of exigirArreglo<{ idProducto: number; cantidad: string }>(fila.items, "items")) {
          // Incremento atómico en la BD con el decimal exacto leído: sin pasar por coma flotante ni leer el stock antes.
          // Sin tope ni conversión UNIDAD/GRANEL: se devuelve al mismo producto la cantidad que salió
          await transaccion.producto.update({
            where: { idProducto: item.idProducto },
            data: { stockFisico: { increment: item.cantidad } },
          });
        }

        return {
          idVenta: input.idVenta,
          numeroComprobante: decision.numeroComprobante,
          estadoAnterior: decision.estadoAnterior,
          fechaHoraAnulacion: decision.fechaHoraAnulacion,
          motivo: input.motivo,
          cobrosRevertidos: reversion.cobrosRevertidos,
        };
      },
      { timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS, maxWait: ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS },
    );
  } catch (errorCapturado) {
    // Un bloqueo que no se liberó a tiempo (o un conflicto que la base abortó) no es un error del servidor: no se guardó
    // nada y reintentar es válido. Cualquier otro valor (errores de negocio, BD caída) sigue su camino
    if (esErrorDeBloqueoSimultaneo(errorCapturado)) {
      throw crearErrorAnulacionConOperacionEnCurso(input.idVenta);
    }
    throw errorCapturado;
  }
}

// --- LECTURAS AGRUPADAS DE CAMBIOS Y PAGOS ---
// Una consulta por conjunto de ventas (no una por fila): evitan el N+1 del historial y del detalle.

/**
 * Cliente de consulta que aceptan las lecturas agrupadas: el cliente normal de Prisma o el de una transacción interactiva.
 * Solo se exige lo que usan, para poder reutilizarlas dentro y fuera de una transacción.
 */
type ClienteConsulta = Pick<typeof prisma, "cambioMercaderia" | "pagoVenta" | "detalleVenta" | "detalleCobroDeudor" | "$queryRaw">;

/**
 * Cuenta los cambios ACTIVOS vinculados a cada venta de un conjunto, en una sola consulta.
 * El criterio de "cambio activo de una venta" es el mismo del tope de cantidad del alta de cambios
 * (`construirCondicionCambiosActivos`). Las ventas sin cambios no aparecen en el resultado: el llamador asume 0.
 * @param idsVentas Ids de la página; vacío no consulta.
 */
async function contarCambiosActivosPorVenta(
  cliente: ClienteConsulta,
  idsVentas: number[],
): Promise<Map<number, number>> {
  const cantidades = new Map<number, number>();
  if (idsVentas.length === 0) {
    return cantidades;
  }

  const grupos = await cliente.cambioMercaderia.groupBy({
    by: ["idVentaOriginal"],
    where: construirCondicionCambiosActivos({ in: idsVentas }),
    _count: { _all: true },
  });
  for (const grupo of grupos) {
    // El where ya excluye los cambios sin venta; la guarda es solo para el tipo (la columna es nullable)
    if (grupo.idVentaOriginal !== null) {
      cantidades.set(grupo.idVentaOriginal, grupo._count._all);
    }
  }
  return cantidades;
}

/** Lo que tiene una venta en `detalles_cobro_deudor`: cuántos renglones (de cualquier estado) y cuánto suman los ACTIVOS. */
type ResumenCobrosDeVenta = {
  cantidadRenglones: number;
  yaPagadoActivo: Decimal;
};

/**
 * Resume los renglones de cobro de deudor de cada venta de un conjunto, en una sola consulta agrupada (sin N+1).
 * Agrupa por venta Y estado, sin filtrar por estado: `esFiado` necesita saber si la venta tuvo algún renglón de CUALQUIER
 * estado (haber sido fiada no cambia al anular un cobro), y `yaPagado` necesita la suma de solo los ACTIVOS. Una consulta
 * filtrada por `ACTIVO` serviría para lo segundo pero ocultaría los renglones anulados de lo primero. Usa el índice
 * `detalles_cobro_deudor_id_venta_estado_idx`.
 * Las ventas sin renglones no aparecen en el resultado: el llamador asume 0.
 * @param idsVentas Ids de la página; vacío no consulta.
 */
async function resumirCobrosDeudorPorVenta(
  cliente: ClienteConsulta,
  idsVentas: number[],
): Promise<Map<number, ResumenCobrosDeVenta>> {
  const resumenes = new Map<number, ResumenCobrosDeVenta>();
  if (idsVentas.length === 0) {
    return resumenes;
  }

  const grupos = await cliente.detalleCobroDeudor.groupBy({
    by: ["idVenta", "estado"],
    where: { idVenta: { in: idsVentas } },
    _count: { _all: true },
    _sum: { monto: true },
  });
  for (const grupo of grupos) {
    const resumen = resumenes.get(grupo.idVenta) ?? { cantidadRenglones: 0, yaPagadoActivo: new Decimal(0) };
    resumen.cantidadRenglones += grupo._count._all;
    // Solo los ACTIVOS suman a lo pagado; `_sum.monto` es nulo solo si el grupo no tiene filas
    if (grupo.estado === "ACTIVO" && grupo._sum.monto !== null) {
      resumen.yaPagadoActivo = resumen.yaPagadoActivo.plus(aDecimal(grupo._sum.monto));
    }
    resumenes.set(grupo.idVenta, resumen);
  }
  return resumenes;
}

/** Fila de lo ya devuelto de un producto de la venta: la cantidad llega como texto exacto (`::text`). */
type FilaSqlCantidadYaDevuelta = { id_producto: number; cantidad: string };

/**
 * Consulta lo ya devuelto de cada producto de una venta: suma de las cantidades de los documentos ACTIVOS vinculados a ella,
 * agrupada por producto. Es EXACTAMENTE la misma lógica con que el alta de devoluciones calcula lo ya devuelto
 * (`construirSqlDevueltoPrevio`): los renglones de los documentos nuevos y las columnas por producto de los anteriores,
 * sin contar nada dos veces. Los documentos ANULADOS no cuentan.
 * No se resuelve aquí (devuelve la consulta sin esperar) para poder sumarla a un `$transaction([...])` con la lectura de la venta.
 */
function consultarCantidadYaDevueltaPorProducto(cliente: ClienteConsulta, idVenta: number) {
  return cliente.$queryRaw<FilaSqlCantidadYaDevuelta[]>(construirSqlCantidadYaDevueltaPorProducto(idVenta));
}

/**
 * Busca los ids de las ventas con más de un pago. Prisma no puede contar una relación dentro de un `where`,
 * así que se agrupan los pagos por venta y se filtra con `having`. Un fiado pendiente (sin pagos) nunca aparece.
 * Las ventas ANULADAS conservan sus pagos y sí aparecen.
 * Es la única fuente de "venta mixta" del historial: el filtro `MIXTO` la incluye y el filtro por un medio puntual
 * la excluye, así que los dos conjuntos son disjuntos por construcción.
 */
async function buscarIdsVentasConPagoMixto(cliente: ClienteConsulta): Promise<number[]> {
  const grupos = await cliente.pagoVenta.groupBy({
    by: ["idVenta"],
    having: { idPagoVenta: { _count: { gt: 1 } } },
  });
  return grupos.map((grupo) => grupo.idVenta);
}

// --- PRODUCTOS DE LA VENTA EN EL HISTORIAL ---

/**
 * Trae los renglones de un conjunto de ventas con una sola llamada (`idVenta in`), sin importar cuantas ventas sean.
 * No ordena ni recorta: esas reglas son del service. No lleva `take` a proposito: un tope global dejaria ventas
 * incompletas y falsearia su cantidad de renglones.
 * El nombre y el formato son los vigentes del producto, igual que en "Consultar Venta".
 * @param idsVentas Ids de la pagina; vacio no consulta.
 */
async function buscarRenglonesDeVentas(
  cliente: ClienteConsulta,
  idsVentas: number[],
): Promise<RenglonHistorialVenta[]> {
  if (idsVentas.length === 0) {
    return [];
  }

  // Solo lo que muestra la tarjeta: precios y costos no salen de la base
  const detalles = await cliente.detalleVenta.findMany({
    where: { idVenta: { in: idsVentas } },
    select: {
      idDetalle: true,
      idVenta: true,
      idProducto: true,
      cantidad: true,
      producto: { select: { nombre: true, formatoVenta: true } },
    },
  });

  return detalles.map((detalle) => ({
    idDetalle: detalle.idDetalle,
    idVenta: detalle.idVenta,
    idProducto: detalle.idProducto,
    nombreProducto: detalle.producto.nombre,
    formatoVenta: detalle.producto.formatoVenta,
    cantidadMilesimas: aMilesimas(detalle.cantidad),
  }));
}

// --- CONSULTA DE HISTORIAL ---

/**
 * Columnas personales del envío que el historial pide solo con `incluirDatosEnvio` (RNF-VENTAS-03). Sin el parámetro no se
 * agregan al `select`: esos datos ni siquiera salen de la base.
 */
const SELECCION_DATOS_ENVIO_PERSONALES = {
  direccionEnvio: true,
  destinatarioEnvio: true,
  telefonoEnvio: true,
  notasEnvio: true,
} satisfies Prisma.VentaSelect;

/**
 * Condiciones de los filtros de envío del historial: `estadoEntrega`, día de entrega (`fechaEntregaDesde`/`fechaEntregaHasta`)
 * `tipoEnvio` y `textoEnvio`. Si hay alguno, la lista se limita a envíos no anulados (los dos primeros ítems) y cada filtro suma su ítem;
 * sin ninguno devuelve una lista vacía y el historial queda como siempre. Se devuelven como lista para que el llamador las
 * ponga en UN solo `AND`.
 * La fecha de entrega es una columna `date`: se compara con la fecha de calendario (medianoche UTC) que escribe Prisma, no con
 * la hora argentina. `SIN_DEFINIR` es el tipo nulo, y en Prisma el nulo se pide con `null`, no con una igualdad de texto.
 */
function construirCondicionesEnvio(filtro: FiltroHistorialVentas): Prisma.VentaWhereInput[] {
  // `textoAFechaCalendario` devuelve `null` si no hay texto: así "hay filtro" y "el valor" salen de la misma variable
  const fechaEntregaDesde = textoAFechaCalendario(filtro.fechaEntregaDesde);
  const fechaEntregaHasta = textoAFechaCalendario(filtro.fechaEntregaHasta);
  const hayFiltroDeEnvio =
    filtro.estadoEntrega !== undefined ||
    fechaEntregaDesde !== null ||
    fechaEntregaHasta !== null ||
    filtro.tipoEnvio !== undefined ||
    filtro.textoEnvio !== undefined;
  if (!hayFiltroDeEnvio) {
    return [];
  }

  const condiciones: Prisma.VentaWhereInput[] = [{ modalidadEntrega: "ENVIO" }, { estado: { not: "ANULADA" } }];
  if (filtro.estadoEntrega !== undefined) {
    condiciones.push({ fechaHoraEntregado: filtro.estadoEntrega === "PENDIENTE" ? null : { not: null } });
  }
  if (fechaEntregaDesde !== null || fechaEntregaHasta !== null) {
    condiciones.push({
      fechaEntrega: {
        ...(fechaEntregaDesde !== null ? { gte: fechaEntregaDesde } : {}),
        ...(fechaEntregaHasta !== null ? { lte: fechaEntregaHasta } : {}),
      },
    });
  }
  if (filtro.tipoEnvio !== undefined) {
    condiciones.push({ tipoEnvio: filtro.tipoEnvio === "SIN_DEFINIR" ? null : filtro.tipoEnvio });
  }
  // Destinatario O dirección (cada uno con "contains" sin distinguir mayúsculas, ILIKE; no ignora acentos). `%` y `_` actúan
  // como comodines de LIKE. Las dos columnas son nulables: un envío sin dato en una de ellas coincide por la otra
  if (filtro.textoEnvio !== undefined) {
    condiciones.push({
      OR: [
        { destinatarioEnvio: { contains: filtro.textoEnvio, mode: "insensitive" } },
        { direccionEnvio: { contains: filtro.textoEnvio, mode: "insensitive" } },
      ],
    });
  }
  return condiciones;
}

/**
 * Traduce el filtro del historial a la condición de Prisma.
 * Cada filtro presente suma una condición y todas se combinan con AND (son claves del mismo objeto).
 * Se arma con propiedades condicionales porque el tsconfig no admite asignar `undefined` a una propiedad opcional.
 * @param idsVentasMixtas Ids de las ventas con más de un pago; se usan con cualquier filtro de `medioPago`
 * (con `"MIXTO"` se incluyen y con un medio puntual se excluyen).
 */
function construirCondicionHistorial(filtro: FiltroHistorialVentas, idsVentasMixtas: number[]): Prisma.VentaWhereInput {
  const hayFiltroDeFecha = filtro.fechaDesdeInclusiva !== undefined || filtro.fechaHastaExclusiva !== undefined;
  const condicionesEnvio = construirCondicionesEnvio(filtro);

  return {
    ...(hayFiltroDeFecha
      ? {
          fechaHora: {
            ...(filtro.fechaDesdeInclusiva !== undefined ? { gte: filtro.fechaDesdeInclusiva } : {}),
            ...(filtro.fechaHastaExclusiva !== undefined ? { lt: filtro.fechaHastaExclusiva } : {}),
          },
        }
      : {}),
    ...(filtro.estado !== undefined ? { estado: filtro.estado } : {}),
    // "some" evita duplicar la venta cuando el producto aparece en más de un detalle
    ...(filtro.idProducto !== undefined ? { detalles: { some: { idProducto: filtro.idProducto } } } : {}),
    ...(filtro.origen !== undefined ? { origen: filtro.origen } : {}),
    // Es una columna propia de la venta (no una relación): filtro de igualdad, como `origen`
    ...(filtro.modalidadEntrega !== undefined ? { modalidadEntrega: filtro.modalidadEntrega } : {}),
    // Filtros de envío (`estadoEntrega`, día de entrega y tipo): solo envíos no anulados. Van dentro de UN solo `AND` y no
    // como claves sueltas: así no pisan los filtros `estado` ni `modalidadEntrega` y se combinan con ellos (una combinación
    // contradictoria da lista vacía). Con `estadoEntrega` los tres primeros ítems son los de siempre y en el mismo orden
    ...(condicionesEnvio.length > 0 ? { AND: condicionesEnvio } : {}),
    // Medio puntual: exactamente un pago y de ese medio. Se logra con "some" del medio y excluyendo las ventas mixtas
    // (más de un pago), así una venta que usó ese medio junto con otro sale solo con "MIXTO" y nunca en los dos filtros.
    // "MIXTO": las ventas con más de un pago, por sus ids. Ambos usan la misma lista de ids mixtos, de modo que sus
    // resultados no se solapan
    ...(typeof filtro.medioPago === "number"
      ? { pagos: { some: { idMedioPago: filtro.medioPago } }, idVenta: { notIn: idsVentasMixtas } }
      : {}),
    ...(filtro.medioPago === "MIXTO" ? { idVenta: { in: idsVentasMixtas } } : {}),
    // Cliente = nombre del deudor. "is" sobre la relación opcional: una venta sin deudor (contado o anterior al vínculo)
    // no tiene fila relacionada y nunca coincide. "contains" con mode insensitive: coincidencia parcial sin distinguir
    // mayúsculas; `%` y `_` actúan como comodines de LIKE. La clave `deudor` no se repite en ningún otro filtro
    ...(filtro.textoCliente !== undefined
      ? { deudor: { is: { nombreCompleto: { contains: filtro.textoCliente, mode: "insensitive" } } } }
      : {}),
    ...(filtro.numeroComprobante !== undefined
      ? { numeroComprobante: { contains: filtro.numeroComprobante, mode: "insensitive" } }
      : {}),
  };
}

/**
 * Orden de la lista del historial. Con `estadoEntrega` PENDIENTE, los envíos que hay que entregar antes van primero:
 * fecha de entrega y hora "desde" ascendentes con los nulos al final, y desempate por id. Con ENTREGADO, al revés: los
 * entregados más recientes primero (fecha de entrega y hora "desde" descendentes, nulos al final, desempate por id
 * descendente). En cualquier otro caso, fecha de la venta e id descendentes. Todos terminan en el id, así que la
 * paginación no repite ni saltea filas.
 */
function construirOrdenHistorial(filtro: FiltroHistorialVentas): Prisma.VentaOrderByWithRelationInput[] {
  if (filtro.estadoEntrega === "PENDIENTE") {
    return [
      { fechaEntrega: { sort: "asc", nulls: "last" } },
      { horaEntregaDesde: { sort: "asc", nulls: "last" } },
      { idVenta: "asc" },
    ];
  }
  if (filtro.estadoEntrega === "ENTREGADO") {
    // "nulls last" explícito: en PostgreSQL un orden descendente pondría los nulos primero por omisión
    return [
      { fechaEntrega: { sort: "desc", nulls: "last" } },
      { horaEntregaDesde: { sort: "desc", nulls: "last" } },
      { idVenta: "desc" },
    ];
  }
  return [{ fechaHora: "desc" }, { idVenta: "desc" }];
}

/**
 * Busca una página del historial de ventas y el total de registros que cumplen el filtro.
 * El orden sale de `construirOrdenHistorial`; sin desempate por id la paginación podría repetir o saltarse filas que
 * comparten la misma fecha.
 * Todo corre en una transacción `RepeatableRead` (ids de ventas mixtas si hace falta, lista, total, cambios activos,
 * cobros de deudor y renglones), así que la página, el total, los conteos y los productos salen de la misma foto de la base.
 * Los cobros de deudor se resumen con UNA consulta agrupada por página (`resumirCobrosDeudorPorVenta`), sin N+1.
 * @param filtro Filtros ya traducidos (fechas como instantes).
 * @param desplazamiento Cantidad de filas a saltar.
 * @param cantidadPorPagina Cantidad máxima de filas a devolver.
 * @param incluirDatosEnvio Si es `true`, el mismo `select` de la lista suma dirección, destinatario, teléfono y notas (sin
 * ninguna consulta más; los productos ya se leen para toda la página). Sin él, esas columnas no se piden.
 */
export async function buscarHistorialVentas(
  filtro: FiltroHistorialVentas,
  desplazamiento: number,
  cantidadPorPagina: number,
  incluirDatosEnvio: boolean,
): Promise<PaginaHistorialVentas> {
  // Transacción interactiva (y no el arreglo de consultas) porque hay lecturas que dependen de otras:
  // los ids mixtos arman el where y los ids de la página arman el conteo de cambios.
  // RepeatableRead: todas ven la misma foto de la BD aunque entre una venta o un cambio nuevo a mitad de camino
  return prisma.$transaction(
    async (transaccion) => {
      // Cualquier filtro de medio de pago necesita saber qué ventas tienen más de un pago: "MIXTO" las incluye y un
      // medio puntual las excluye. Sin ese filtro no hace falta consultarlas
      const idsVentasMixtas = filtro.medioPago !== undefined ? await buscarIdsVentasConPagoMixto(transaccion) : [];

      // El mismo where en las filas y en el conteo, para que el total sea coherente con la lista
      const condicion = construirCondicionHistorial(filtro, idsVentasMixtas);

      const filas = await transaccion.venta.findMany({
        where: condicion,
        orderBy: construirOrdenHistorial(filtro),
        skip: desplazamiento,
        take: cantidadPorPagina,
        // Solo las columnas de la grilla: payload liviano. `fechaHoraPago` sirve para calcular el límite de anulación
        select: {
          idVenta: true,
          numeroComprobante: true,
          fechaHora: true,
          fechaHoraPago: true,
          estado: true,
          montoTotal: true,
          // Base del importe adeudado de un fiado (para `montoPagado` y `montoFaltante`)
          subtotalBruto: true,
          descuentoManual: true,
          // Obsoleto, pero las ventas anteriores al vínculo con deudores lo conservan
          clienteReferencia: true,
          // En el mismo select de la venta (un JOIN, sin consulta por fila)
          deudor: { select: SELECCION_DEUDOR_RESUMIDO },
          origen: true,
          modalidadEntrega: true,
          // Seguimiento del envío sin datos personales: dirección, destinatario, teléfono y notas no salen en la grilla
          tipoEnvio: true,
          fechaEntrega: true,
          horaEntregaDesde: true,
          horaEntregaHasta: true,
          fechaHoraEntregado: true,
          // Datos personales del envío: solo con `incluirDatosEnvio`, en este mismo select (sin consulta aparte)
          ...(incluirDatosEnvio ? SELECCION_DATOS_ENVIO_PERSONALES : {}),
          // Si tiene `pagos_venta` la ventana de anulación corre desde el pago; si no, desde la venta
          _count: { select: { pagos: true } },
        },
      });
      const totalRegistros = await transaccion.venta.count({ where: condicion });

      // Una sola consulta agrupada para toda la página (no una por venta)
      const idsVentas = filas.map((fila) => fila.idVenta);
      const cambiosActivosPorVenta = await contarCambiosActivosPorVenta(transaccion, idsVentas);

      // Y una sola para los cobros de deudor de toda la página: alimenta `esFiado`, `montoPagado` y `montoFaltante`
      const cobrosPorVenta = await resumirCobrosDeudorPorVenta(transaccion, idsVentas);

      // Los renglones de toda la pagina tambien van juntos (sin N+1) y dentro de la misma foto que la lista
      const renglones = await buscarRenglonesDeVentas(transaccion, idsVentas);

      return {
        filas: filas.map((fila) => ({
          idVenta: fila.idVenta,
          numeroComprobante: fila.numeroComprobante,
          fechaHora: fila.fechaHora,
          fechaHoraPago: fila.fechaHoraPago,
          tienePagos: fila._count.pagos > 0,
          estado: fila.estado,
          montoTotalCentavos: aCentavos(fila.montoTotal),
          clienteReferencia: fila.clienteReferencia,
          deudor: fila.deudor,
          origen: fila.origen,
          modalidadEntrega: fila.modalidadEntrega,
          // Las ventas sin cambios no vienen del groupBy: valen 0
          cantidadCambiosActivos: cambiosActivosPorVenta.get(fila.idVenta) ?? 0,
          subtotalBruto: aDecimal(fila.subtotalBruto),
          descuentoManual: aDecimal(fila.descuentoManual),
          // Las ventas sin renglones de cobro tampoco vienen del groupBy: valen 0
          cantidadRenglonesCobro: cobrosPorVenta.get(fila.idVenta)?.cantidadRenglones ?? 0,
          yaPagadoPorCobros: cobrosPorVenta.get(fila.idVenta)?.yaPagadoActivo ?? new Decimal(0),
          tipoEnvio: aTipoEnvio(fila.tipoEnvio),
          ...convertirFechaHorarioEntrega(fila),
          fechaHoraEntregado: fila.fechaHoraEntregado,
          datosEnvio: incluirDatosEnvio
            ? {
                direccionEnvio: fila.direccionEnvio ?? null,
                destinatarioEnvio: fila.destinatarioEnvio ?? null,
                telefonoEnvio: fila.telefonoEnvio ?? null,
                notasEnvio: fila.notasEnvio ?? null,
              }
            : null,
        })),
        totalRegistros,
        renglones,
      };
    },
    { isolationLevel: "RepeatableRead", ...LIMITES_TRANSACCION_LECTURA },
  );
}

// --- CONSULTA DE UNA VENTA ---

/**
 * Busca una venta por id con sus ítems y pagos. Es solo lectura.
 * El `select` pide únicamente lo que el contrato devuelve; el costo congelado nunca sale de la base.
 * `motivoDescuento`, `montoRecibido` y `vuelto` son nulos en las ventas que no los tienen.
 * Ítems y pagos van ordenados por id para que la respuesta sea determinista.
 * La venta y lo ya devuelto por producto se leen en un `$transaction([...])` con `RepeatableRead` explícito
 * (el nivel por defecto, READ COMMITTED, no garantiza la misma foto entre las dos lecturas).
 * @param idVenta Id de la venta, ya validado.
 * @returns La venta, o `null` si no existe (el service decide el 404).
 */
export async function buscarVentaPorId(idVenta: number): Promise<VentaDetallada | null> {
  // Las consultas se declaran sin esperar y se ejecutan juntas en el $transaction de más abajo
  const consultaVenta = prisma.venta.findUnique({
    where: { idVenta },
    select: {
      idVenta: true,
      numeroComprobante: true,
      fechaHora: true,
      fechaHoraPago: true,
      estado: true,
      origen: true,
      modalidadEntrega: true,
      // Solo el detalle la pide: la grilla del historial no la lleva (dato personal). Nula con retiro y en ventas anteriores
      direccionEnvio: true,
      destinatarioEnvio: true,
      fechaEntrega: true,
      horaEntregaDesde: true,
      horaEntregaHasta: true,
      // Seguimiento del envío. El teléfono y las notas son datos personales: solo los pide el detalle
      tipoEnvio: true,
      telefonoEnvio: true,
      notasEnvio: true,
      fechaHoraEntregado: true,
      // Quien marco la entrega: solo el detalle lo pide, nulo si no esta marcada
      usuarioEntregado: { select: { idUsuario: true, nombre: true } },
      // Obsoleto, pero las ventas anteriores al vínculo con deudores lo conservan
      clienteReferencia: true,
      // En el mismo select de la venta (sin consulta aparte); nulo en contado y en ventas anteriores al vínculo
      deudor: { select: SELECCION_DEUDOR_COMPLETO },
      fechaEstimadaPago: true,
      subtotalBruto: true,
      descuentoManual: true,
      motivoDescuento: true,
      montoTotal: true,
      usuario: { select: { idUsuario: true, nombre: true } },
      // Auditoría de la anulación: nula en ventas no anuladas y en las anuladas antes de registrarla
      fechaHoraAnulacion: true,
      motivoAnulacion: true,
      usuarioAnulacion: { select: { idUsuario: true, nombre: true } },
      detalles: {
        orderBy: { idDetalle: "asc" },
        select: {
          cantidad: true,
          precioUnitarioVigente: true,
          subtotal: true,
          producto: { select: { idProducto: true, nombre: true, formatoVenta: true } },
        },
      },
      pagos: {
        orderBy: { idPagoVenta: "asc" },
        select: {
          montoBase: true,
          porcentajeAplicado: true,
          montoFinal: true,
          montoRecibido: true,
          vuelto: true,
          medioPago: { select: { idMedioPago: true, nombre: true } },
        },
      },
      // Todos los renglones de cobro de deudor, de cualquier estado (con su auditoria y los medios del cobro), del cobro
      // mas viejo al mas nuevo: alimentan `esFiado`, `montoPagado` y `pagosFiado`. En el mismo select de la venta, sin N+1
      detallesCobroDeudor: {
        orderBy: [{ cobro: { fechaHora: "asc" } }, { idCobroDeudor: "asc" }],
        select: SELECCION_RENGLON_COBRO,
      },
    },
  });

  const [venta, devueltoPorProducto] = await prisma.$transaction(
    [consultaVenta, consultarCantidadYaDevueltaPorProducto(prisma, idVenta)],
    { isolationLevel: "RepeatableRead", ...LIMITES_TRANSACCION_LECTURA },
  );

  // 404 antes de armar nada: sin venta no hay ítems a los que asignarles lo ya devuelto
  if (venta === null) {
    return null;
  }

  // Suma de lo devuelto por producto: se busca por idProducto al armar cada ítem
  const cantidadYaDevueltaPorProducto = new Map<number, DecimalExacto>();
  for (const fila of devueltoPorProducto) {
    cantidadYaDevueltaPorProducto.set(Number(fila.id_producto), aDecimal(fila.cantidad));
  }

  // Se convierte lo leído (Decimal) a enteros para que el service formatee sin coma flotante
  return {
    idVenta: venta.idVenta,
    numeroComprobante: venta.numeroComprobante,
    fechaHora: venta.fechaHora,
    fechaHoraPago: venta.fechaHoraPago,
    estado: venta.estado,
    origen: venta.origen,
    modalidadEntrega: venta.modalidadEntrega,
    direccionEnvio: venta.direccionEnvio,
    destinatarioEnvio: venta.destinatarioEnvio,
    ...convertirFechaHorarioEntrega(venta),
    tipoEnvio: aTipoEnvio(venta.tipoEnvio),
    telefonoEnvio: venta.telefonoEnvio,
    notasEnvio: venta.notasEnvio,
    fechaHoraEntregado: venta.fechaHoraEntregado,
    usuarioEntregado: venta.usuarioEntregado,
    clienteReferencia: venta.clienteReferencia,
    deudor: venta.deudor,
    fechaEstimadaPago: fechaCalendarioATexto(venta.fechaEstimadaPago),
    vendedor: { idUsuario: venta.usuario.idUsuario, nombre: venta.usuario.nombre },
    subtotalBrutoCentavos: aCentavos(venta.subtotalBruto),
    descuentoManualCentavos: aCentavos(venta.descuentoManual),
    motivoDescuento: venta.motivoDescuento,
    montoTotalCentavos: aCentavos(venta.montoTotal),
    items: venta.detalles.map((detalle) => ({
      idProducto: detalle.producto.idProducto,
      nombreProducto: detalle.producto.nombre,
      formatoVenta: detalle.producto.formatoVenta,
      cantidadMilesimas: aMilesimas(detalle.cantidad),
      precioUnitarioCentavos: aCentavos(detalle.precioUnitarioVigente),
      subtotalCentavos: aCentavos(detalle.subtotal),
      // Es el total del producto en la venta: si figura en dos líneas (datos antiguos) ambas llevan el mismo valor,
      // igual que el tope del alta de cambios, que suma por producto
      cantidadYaDevuelta: cantidadYaDevueltaPorProducto.get(detalle.producto.idProducto) ?? null,
    })),
    pagos: venta.pagos.map((pago) => ({
      idMedioPago: pago.medioPago.idMedioPago,
      nombreMedioPago: pago.medioPago.nombre,
      montoBaseCentavos: aCentavos(pago.montoBase),
      porcentajeAplicadoBp: aBasisPoints(pago.porcentajeAplicado),
      montoFinalCentavos: aCentavos(pago.montoFinal),
      // Nulos en ventas anteriores, en medios que no son efectivo o si no se informó el recibido
      montoRecibidoCentavos: pago.montoRecibido === null ? null : aCentavos(pago.montoRecibido),
      vueltoCentavos: pago.vuelto === null ? null : aCentavos(pago.vuelto),
    })),
    // Solo se arma si están las tres columnas: es lo que escribe una anulación completa; cualquier otro caso es nulo
    anulacion:
      venta.fechaHoraAnulacion === null || venta.motivoAnulacion === null || venta.usuarioAnulacion === null
        ? null
        : {
            fechaHora: venta.fechaHoraAnulacion,
            motivo: venta.motivoAnulacion,
            usuario: { idUsuario: venta.usuarioAnulacion.idUsuario, nombre: venta.usuarioAnulacion.nombre },
          },
    renglonesCobro: venta.detallesCobroDeudor.map(convertirRenglonCobroLeido),
  };
}

// --- MARCA DE ENTREGA ---

/**
 * Escribe o quita la marca de entrega de un envío no anulado en UNA sola sentencia, sin transacción.
 * - La condición va en el `WHERE`: una anulación simultánea bloquea la fila y PostgreSQL vuelve a evaluar la condición
 *   sobre la venta ya anulada, así que la marca no puede pisarla.
 * - Con `entregado` verdadero, `COALESCE` conserva la fecha y el usuario originales (repetir no cambia nada); con falso
 *   quedan los dos nulos (el `CHECK` `ventas_entregado_completo_check` exige que vayan juntos).
 * - `RETURNING` devuelve lo que quedó guardado, sin una segunda lectura.
 * Va en SQL propio porque `updateMany` de Prisma no puede conservar el valor de una columna ni devolver la fila. La fecha
 * viaja como texto con zona (`Z`), así no depende de la zona horaria de la sesión, y vuelve en ISO 8601 en UTC.
 * @param input Venta, valor pedido y usuario del token.
 * @param fechaHora Reloj del servidor: la marca que se guarda si todavía no había una.
 * @returns Lo guardado, o `null` si ninguna fila cumplió la condición (no existe, es con retiro o está anulada).
 */
export async function escribirMarcaEntrega(
  input: MarcarEntregaInput,
  fechaHora: Date,
): Promise<MarcaEntregaGuardada | null> {
  const filas = await prisma.$queryRaw<MarcaEntregaGuardada[]>(Prisma.sql`
    UPDATE public.ventas
    SET fecha_hora_entregado = CASE WHEN ${input.entregado}::boolean
                                    THEN COALESCE(fecha_hora_entregado, ${fechaHora.toISOString()}::timestamptz) END,
        id_usuario_entregado = CASE WHEN ${input.entregado}::boolean
                                    THEN COALESCE(id_usuario_entregado, ${input.idUsuario}::int) END
    WHERE id_venta = ${input.idVenta} AND modalidad_entrega = 'ENVIO' AND estado <> 'ANULADA'
    RETURNING to_char(fecha_hora_entregado AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "fechaHoraEntregado"
  `);
  return filas[0] ?? null;
}

/**
 * Lee lo necesario para explicar por qué una venta no admitió la marca.
 * @param idVenta Id de la venta.
 * @returns Su modalidad y estado, o `null` si no existe.
 */
export async function buscarVentaSinMarca(idVenta: number): Promise<VentaSinMarca | null> {
  return prisma.venta.findUnique({
    where: { idVenta },
    select: { modalidadEntrega: true, estado: true },
  });
}

// --- RESUMEN DE ENVÍOS ---

/** Fila de la consulta del resumen: los conteos llegan como `integer` (`::int`) y por eso como número. */
type FilaSqlResumenEnvios = {
  pendientes: number;
  atrasados: number;
  para_hoy: number;
  para_manana: number;
  entregados: number;
};

/**
 * Cuenta los envíos no anulados por situación de entrega, con UNA sola sentencia (`COUNT(*) FILTER`) y sin transacción: una
 * sola sentencia ya lee una foto consistente. No trae filas ni datos personales.
 * Es SQL propio (`$queryRaw`) porque Prisma no puede calcular varios conteos condicionales en una consulta. Los valores van
 * como parámetros (`Prisma.sql`), nunca concatenados; el texto fijo son literales de la regla de negocio.
 * Tipos de las columnas (`schema.prisma`): `modalidad_entrega` y `estado` son enumerados (`modalidad_entrega`, `estado_venta`)
 * y se comparan con literales sin tipo, que PostgreSQL resuelve al enumerado (por eso no llevan cast); `tipo_envio` es
 * `varchar(10)`; `fecha_entrega` es `date` y se compara con parámetros `::date`; `fecha_hora_entregado` es `timestamptz` y solo se
 * pregunta si es nulo. `COUNT(*)` llega como `bigint`, por eso `::int`. TypeScript no valida los nombres de tablas y columnas.
 * Las ventas sin `fecha_entrega` (envíos anteriores) cuentan como pendientes pero no como atrasadas, de hoy ni de mañana (la
 * comparación con NULL no es verdadera).
 * @param filtro Tipo de envío opcional y las fechas de hoy y de mañana, ya resueltas por el service.
 */
export async function contarResumenEnvios(filtro: FiltroResumenEnvios): Promise<ConteosResumenEnvios> {
  // `SIN_DEFINIR` es el tipo nulo: se pregunta con IS NULL, no con una igualdad
  const condicionTipoEnvio =
    filtro.tipoEnvio === undefined
      ? Prisma.empty
      : filtro.tipoEnvio === "SIN_DEFINIR"
        ? Prisma.sql`AND tipo_envio IS NULL`
        : Prisma.sql`AND tipo_envio = ${filtro.tipoEnvio}`;

  const filas = await prisma.$queryRaw<FilaSqlResumenEnvios[]>(Prisma.sql`
    SELECT
      COUNT(*) FILTER (WHERE fecha_hora_entregado IS NULL)::int AS pendientes,
      COUNT(*) FILTER (WHERE fecha_hora_entregado IS NULL AND fecha_entrega < ${filtro.hoy}::date)::int AS atrasados,
      COUNT(*) FILTER (WHERE fecha_hora_entregado IS NULL AND fecha_entrega = ${filtro.hoy}::date)::int AS para_hoy,
      COUNT(*) FILTER (WHERE fecha_hora_entregado IS NULL AND fecha_entrega = ${filtro.manana}::date)::int AS para_manana,
      COUNT(*) FILTER (WHERE fecha_hora_entregado IS NOT NULL)::int AS entregados
    FROM public.ventas
    WHERE modalidad_entrega = 'ENVIO' AND estado <> 'ANULADA' ${condicionTipoEnvio}
  `);

  // Un agregado sin GROUP BY siempre devuelve una fila (con ceros si no hay envíos): que falte sería un fallo, no un "0"
  const fila = filas[0];
  if (fila === undefined) {
    throw new Error("El resumen de envíos no devolvió ninguna fila");
  }
  return {
    pendientes: fila.pendientes,
    atrasados: fila.atrasados,
    paraHoy: fila.para_hoy,
    paraManana: fila.para_manana,
    entregados: fila.entregados,
  };
}

// --- UTILIDADES ---

/**
 * `tipo_envio` es un texto en la base, pero el `CHECK` `ventas_tipo_envio_check` solo admite los valores de `TipoEnvio`.
 */
function aTipoEnvio(valor: string | null): TipoEnvio | null {
  return valor as TipoEnvio | null;
}

// Conversiones desde Decimal de Prisma a enteros internos
/** Pesos (decimal de BD) a centavos enteros. */
function aCentavos(valor: { toNumber(): number }): number {
  return Math.round(valor.toNumber() * 100);
}

/** Cantidad (decimal de BD) a milésimas enteras. */
function aMilesimas(valor: { toNumber(): number }): number {
  return Math.round(valor.toNumber() * 1000);
}

/** Porcentaje (decimal de BD) a basis points: 10.00% pasa a 1000. */
function aBasisPoints(valor: { toNumber(): number }): number {
  return Math.round(valor.toNumber() * 100);
}

// Conversiones desde enteros internos a strings para columnas Decimal
// Se usan strings para que Prisma reciba el valor exacto, sin pasar por coma flotante
/** Centavos enteros a texto con 2 decimales. */
function centavosAString(centavos: number): string {
  return (centavos / 100).toFixed(2);
}

/** Igual que `centavosAString`, pero conserva `null` para las columnas decimales que admiten nulo. */
function centavosOpcionalAString(centavos: number | null): string | null {
  return centavos === null ? null : centavosAString(centavos);
}

/** Milésimas enteras a texto con 3 decimales. */
function milesimasAString(milesimas: number): string {
  return (milesimas / 1000).toFixed(3);
}

/** Basis points a texto de porcentaje con 2 decimales: 1000 pasa a "10.00". */
function basisPointsAString(basisPoints: number): string {
  return (basisPoints / 100).toFixed(2);
}
