import { Prisma } from "../../generated/prisma/client.js";
import { convertirFechaHorarioEntrega, SELECCION_DATOS_ENVIO_VENTA } from "../../shared/datos-envio-venta.js";
import { aDecimal, Decimal } from "../../shared/decimal.js";
import { esVentaFiada } from "../../shared/es-fiado.js";
import { LIMITES_TRANSACCION_LECTURA } from "../../shared/limites-transaccion.js";
import { prisma } from "../../shared/prisma.js";
import {
  ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS,
  TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS,
} from "../../shared/transaccion-bloqueo-venta.js";
import {
  crearErrorCambioYaAnulado,
  crearErrorSinCajaParaCambio,
  crearErrorSinCajaParaReembolso,
  crearErrorStockInsuficienteCambio,
  crearErrorStockInsuficienteParaRevertir,
} from "./cambios-mercaderia.errors.js";
import type {
  AnularCambioInput,
  CambioAnulable,
  CambioCalculado,
  CambioDetalleLeido,
  CambioPersistido,
  DecisionAnulacionCambio,
  FiltroHistorialCambios,
  LecturaCambio,
  LecturaReembolso,
  MedioPagoParaCambio,
  PaginaHistorialCambios,
  ProductoParaCambio,
  ReembolsoCalculado,
  RegistrarCambioInput,
  RegistrarReembolsoInput,
  ResultadoAltaCambio,
  ResultadoAltaReembolso,
  VentaOriginalLeida,
  VentaParaReembolso,
} from "./cambios-mercaderia.types.js";

// --- TIPOS DEL REPOSITORIO ---

/** Función de cálculo que inyecta el service; recibe lo leído de la BD y devuelve el cambio calculado o lanza el error de negocio. */
type CalcularCambio = (lectura: LecturaCambio) => CambioCalculado;

/** Función de evaluación que inyecta el service; recibe el cambio leído y si hay caja abierta, y devuelve la decisión o lanza el error de negocio. */
type EvaluarAnulacionCambio = (cambio: CambioAnulable | null, hayCajaAbierta: boolean) => DecisionAnulacionCambio;

/** Función de cálculo del reembolso que inyecta el service. */
type CalcularReembolso = (lectura: LecturaReembolso) => ReembolsoCalculado;

/** Una escritura de stock del cambio: descontar lo entregado o ingresar lo devuelto. */
type OperacionStock = {
  idProducto: number;
  tipo: "DESCUENTO" | "INGRESO";
  /** Cantidad a mover. */
  cantidad: Decimal;
};

/** Desempate de dos operaciones sobre el mismo producto: primero se descuenta y después se ingresa. */
const ORDEN_DE_TIPO_DE_OPERACION: Record<OperacionStock["tipo"], number> = { DESCUENTO: 0, INGRESO: 1 };

// --- CONDICIÓN DE CAMBIOS ACTIVOS DE UNA VENTA ---

/**
 * Condición de los cambios que cuentan como "ya devuelto" de una venta: los vinculados a ella y en estado ACTIVO.
 * Es la única definición de ese criterio: la comparten el tope de cantidad del alta y las consultas de ventas
 * (cantidad de cambios activos y cantidad ya devuelta por ítem), para que no diverjan.
 * Un cambio ANULADO no cuenta: al anularse, vuelve a quedar disponible lo que había devuelto.
 * @param idVentaOriginal Una venta, o varias (`{ in: [...] }`) para consultar por lote.
 * @returns Fragmento de `where`; el llamador le suma sus propios filtros (por ejemplo, el producto devuelto).
 */
export function construirCondicionCambiosActivos(
  idVentaOriginal: number | { in: number[] },
): Prisma.CambioMercaderiaWhereInput {
  return { idVentaOriginal, estado: "ACTIVO" };
}

// --- ALTA DE CAMBIO ---

/**
 * Guarda un cambio de mercadería completo en una única transacción: ingresa el stock devuelto,
 * descuenta el entregado, crea el registro y lo relee con el mismo detalle que consulta `GET /:idCambio`.
 * Es la única capa del módulo que toca Prisma.
 * Si algo falla (recurso, regla, caja, stock, BD) se revierte todo: no quedan stocks movidos sin cambio registrado.
 * La relectura va antes de confirmar: lo que se responde es exactamente lo que quedó guardado.
 * Usa el nivel de aislamiento predeterminado (READ COMMITTED), como el resto de las transacciones del sistema.
 * No toca `saldoActual` de la caja: el ingreso queda como `idCaja` + `saldoResultante`, igual que en las ventas.
 *
 * Concurrencia: con venta vinculada, lo primero es bloquear su fila (`SELECT ... FOR UPDATE`) y recién después leerla.
 * Así este alta queda en fila con la anulación de esa venta (no se confirman las dos) y con otros cambios del mismo
 * ticket (el segundo ve lo que devolvió el primero y no puede superar lo vendido). READ COMMITTED a propósito: cada
 * sentencia posterior al bloqueo ve lo confirmado por quien tenía la fila antes.
 * Orden de bloqueos, el mismo que la anulación de venta: primero la venta y después los productos por `idProducto`.
 * La espera del bloqueo cuenta dentro del tiempo de la transacción: por eso usa `TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS`.
 * @param input Cuerpo validado del cambio más el usuario tomado del token.
 * @param calcular Cálculo de negocio, ejecutado dentro de la transacción con datos recién leídos.
 * @returns Los datos del cambio persistido y el cambio releído (detalle completo).
 * @throws {ErrorNegocioCambio} Las del cálculo (404/400/409), no hay caja abierta (409) o el stock del entregado
 * no alcanza (409). Se lanza como objeto puro, no como Error.
 */
export async function registrarCambioAtomico(
  input: RegistrarCambioInput,
  calcular: CalcularCambio,
): Promise<ResultadoAltaCambio> {
  return prisma.$transaction(async (transaccion) => {
    // --- BLOQUEO DE LA VENTA ---
    // Va antes de toda lectura: el estado de la venta y lo ya devuelto se leen recién con la fila tomada
    if (input.idVentaOriginal !== undefined) {
      await bloquearVenta(transaccion, input.idVentaOriginal);
    }

    // --- LECTURA ---
    const productos = await leerProductos(transaccion, [...new Set([input.idProductoDevuelto, input.idProductoEntregado])]);

    // Solo se lee lo que el body pidió; que no exista lo decide el cálculo (404)
    const ventaOriginal =
      input.idVentaOriginal === undefined ? null : await leerVentaOriginal(transaccion, input.idVentaOriginal);

    const cantidadYaDevuelta =
      ventaOriginal === null
        ? new Decimal(0)
        : await sumarCantidadYaDevuelta(transaccion, ventaOriginal.idVenta, input.idProductoDevuelto);

    // El medio se lee siempre que venga: el cálculo decide si hace falta (con saldo 0 se ignora)
    const medioPago = input.idMedioPago === undefined ? null : await leerMedioPago(transaccion, input.idMedioPago);

    // --- CÁLCULO ---
    const calculo = calcular({
      devuelto: productos.find((producto) => producto.idProducto === input.idProductoDevuelto) ?? null,
      entregado: productos.find((producto) => producto.idProducto === input.idProductoEntregado) ?? null,
      ventaOriginal,
      cantidadYaDevuelta,
      medioPago,
    });

    // --- CAJA ---
    // Se exige aunque el saldo sea 0 porque `idCaja` es obligatorio en el modelo
    const caja = await buscarCajaAbiertaMasReciente(transaccion);
    if (caja === null) {
      throw crearErrorSinCajaParaCambio();
    }

    // --- STOCK ---
    // Orden fijo por producto: dos cambios simultáneos que comparten productos bloquean las filas
    // en el mismo orden y no se traban entre sí (deadlock)
    const operaciones: OperacionStock[] = [
      { idProducto: input.idProductoEntregado, tipo: "DESCUENTO", cantidad: calculo.cantidadEntregada },
      { idProducto: calculo.idProductoStockIngresado, tipo: "INGRESO", cantidad: calculo.cantidadStockIngresado },
    ];
    operaciones.sort(
      (primera, segunda) =>
        primera.idProducto - segunda.idProducto ||
        ORDEN_DE_TIPO_DE_OPERACION[primera.tipo] - ORDEN_DE_TIPO_DE_OPERACION[segunda.tipo],
    );

    for (const operacion of operaciones) {
      const cantidad = operacion.cantidad.toFixed(3);
      if (operacion.tipo === "DESCUENTO") {
        // Descuento condicionado: solo descuenta si todavía alcanza. Si otra operación consumió el stock
        // entre la lectura y este paso (o nunca alcanzó), count vale 0 y se aborta con 409.
        // Con el mismo producto en ambos lados el stock debe cubrir lo entregado sin contar lo que ingresa
        const actualizados = await transaccion.producto.updateMany({
          where: { idProducto: operacion.idProducto, stockFisico: { gte: cantidad } },
          data: { stockFisico: { decrement: cantidad } },
        });
        if (actualizados.count !== 1) {
          throw crearErrorStockInsuficienteCambio(operacion.idProducto);
        }
      } else {
        await ingresarStock(transaccion, operacion.idProducto, cantidad);
      }
    }

    // --- GUARDADO DEL CAMBIO ---
    const cambioCreado = await transaccion.cambioMercaderia.create({
      data: {
        idVentaOriginal: ventaOriginal === null ? null : ventaOriginal.idVenta,
        idUsuario: input.idUsuario,
        idCaja: caja.idCaja,
        idProductoDevuelto: input.idProductoDevuelto,
        cantidadDevuelta: calculo.cantidadDevuelta.toFixed(3),
        esBolsaAbierta: input.esBolsaAbierta,
        precioUnitarioDevuelto: calculo.precioUnitarioDevuelto.toFixed(2),
        idProductoStockIngresado: calculo.idProductoStockIngresado,
        cantidadStockIngresado: calculo.cantidadStockIngresado.toFixed(3),
        idProductoEntregado: input.idProductoEntregado,
        cantidadEntregada: calculo.cantidadEntregada.toFixed(3),
        precioUnitarioEntregado: calculo.precioUnitarioEntregado.toFixed(2),
        costoUnitarioCongeladoEntregado: calculo.costoUnitarioEntregado.toFixed(2),
        saldoResultante: calculo.saldo.toFixed(2),
        idMedioPago: calculo.idMedioPago,
        motivoCambio: input.motivoCambio,
        // Nulos si no hubo saldo, si el medio no es efectivo o si no se informó el recibido
        montoRecibido: calculo.montoRecibido === null ? null : calculo.montoRecibido.toFixed(2),
        vuelto: calculo.vuelto === null ? null : calculo.vuelto.toFixed(2),
      },
      select: { idCambio: true, fechaHora: true },
    });

    // --- RELECTURA ---
    // Dentro de la misma transacción: ve lo que se acaba de escribir y nada puede cambiarlo antes de responder
    const detalle = await leerDetalleCambio(transaccion, cambioCreado.idCambio);
    if (detalle === null) {
      // Inalcanzable: el cambio se creó en esta misma transacción. El error revierte todo y sube a Express como 500
      throw new Error(`No se pudo releer el cambio ${cambioCreado.idCambio} recién creado`);
    }

    return {
      persistido: {
        ...calculo,
        idCambio: cambioCreado.idCambio,
        fechaHora: cambioCreado.fechaHora,
        idVentaOriginal: ventaOriginal === null ? null : ventaOriginal.idVenta,
        idProductoDevuelto: input.idProductoDevuelto,
        esBolsaAbierta: input.esBolsaAbierta,
        idProductoEntregado: input.idProductoEntregado,
      },
      detalle,
    };
  }, { timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS, maxWait: ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS });
}

// --- ALTA DE REEMBOLSO ---

/**
 * Guarda un reembolso en una única transacción: ingresa el stock devuelto, crea el registro y lo relee.
 * No descuenta ningún producto y no toca `saldoActual` de la caja: la salida de dinero queda como
 * `idCaja` + `montoReembolsado`.
 * Concurrencia: usa el mismo bloqueo de la venta que el alta de un cambio, así dos reembolsos del mismo ticket quedan
 * en fila (el segundo ve la cantidad y el monto del primero) y la anulación de la venta no puede cruzarse.
 * @param input Cuerpo validado del reembolso más el usuario tomado del token.
 * @param calcular Cálculo de negocio, ejecutado dentro de la transacción con datos recién leídos.
 * @returns Lo calculado y el registro releído.
 * @throws {ErrorNegocioCambio} Las del cálculo o no hay caja abierta (409). Se lanza como objeto puro, no como Error.
 */
export async function registrarReembolsoAtomico(
  input: RegistrarReembolsoInput,
  calcular: CalcularReembolso,
): Promise<ResultadoAltaReembolso> {
  return prisma.$transaction(async (transaccion) => {
    // --- BLOQUEO Y LECTURA ---
    await bloquearVenta(transaccion, input.idVentaOriginal);
    const productos = await leerProductos(transaccion, [input.idProductoDevuelto]);
    const ventaOriginal = await leerVentaParaReembolso(transaccion, input.idVentaOriginal);
    const cantidadYaDevuelta = await sumarCantidadYaDevuelta(transaccion, input.idVentaOriginal, input.idProductoDevuelto);
    // Lo reembolsado de TODA la venta (todos sus productos) es el tope contra lo pagado. Un cambio no suma: monto nulo
    const reembolsos = await transaccion.cambioMercaderia.aggregate({
      _sum: { montoReembolsado: true },
      where: construirCondicionCambiosActivos(input.idVentaOriginal),
    });
    const medioPago = await leerMedioPago(transaccion, input.idMedioPago);

    // --- CÁLCULO ---
    const calculo = calcular({
      devuelto: productos[0] ?? null,
      ventaOriginal,
      cantidadYaDevuelta,
      montoYaReembolsado:
        reembolsos._sum.montoReembolsado === null ? new Decimal(0) : aDecimal(reembolsos._sum.montoReembolsado),
      medioPago,
    });

    // --- CAJA Y STOCK ---
    const caja = await buscarCajaAbiertaMasReciente(transaccion);
    if (caja === null) {
      throw crearErrorSinCajaParaReembolso();
    }
    await ingresarStock(transaccion, calculo.idProductoStockIngresado, calculo.cantidadStockIngresado.toFixed(3));

    // --- GUARDADO Y RELECTURA ---
    // Las columnas del entregado y del cobro del saldo quedan nulas (CHECK cambios_mercaderia_tipo_check)
    const creado = await transaccion.cambioMercaderia.create({
      data: {
        idVentaOriginal: input.idVentaOriginal,
        idUsuario: input.idUsuario,
        idCaja: caja.idCaja,
        idProductoDevuelto: input.idProductoDevuelto,
        cantidadDevuelta: calculo.cantidadDevuelta.toFixed(3),
        esBolsaAbierta: input.esBolsaAbierta,
        precioUnitarioDevuelto: calculo.precioUnitarioDevuelto.toFixed(2),
        idProductoStockIngresado: calculo.idProductoStockIngresado,
        cantidadStockIngresado: calculo.cantidadStockIngresado.toFixed(3),
        saldoResultante: "0.00",
        idMedioPago: calculo.idMedioPago,
        motivoCambio: input.motivoCambio,
        montoReembolsado: calculo.montoReembolsado.toFixed(2),
      },
      select: { idCambio: true },
    });
    const detalle = await leerDetalleCambio(transaccion, creado.idCambio);
    if (detalle === null) {
      // Inalcanzable: se creó en esta misma transacción. El error revierte todo y sube a Express como 500
      throw new Error(`No se pudo releer el reembolso ${creado.idCambio} recién creado`);
    }

    return { persistido: calculo, detalle };
  }, { timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS, maxWait: ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS });
}

// --- ANULACIÓN DE CAMBIO ---

/**
 * Anula un cambio de mercadería y revierte su stock en una única transacción.
 * Es la única capa que toca Prisma en esta acción. Si algo falla (cambio, ventana, caja, carrera, stock, BD)
 * se revierte todo: no queda el cambio anulado con el stock a medio revertir ni stock revertido sin anular.
 * Usa el nivel de aislamiento predeterminado (READ COMMITTED) a propósito: ante dos anulaciones simultáneas del
 * mismo cambio, la segunda espera el bloqueo de fila de la primera y luego ve el estado ya cambiado (409),
 * sin error de serialización.
 * Baja lógica: no se borra ni se edita ningún pago, precio ni cantidad; la reversión de caja es pasar a ANULADO
 * (no se toca `saldoActual`: el saldo del cambio deja de contar por su estado, igual que en la Baja Venta).
 * La auditoría (fecha, usuario y motivo) se escribe en el mismo UPDATE que el estado.
 * La relectura va antes de confirmar: lo que se responde es exactamente lo que quedó guardado.
 * @param input Parámetro de ruta, motivo validado y usuario del token.
 * @param evaluar Evaluación de negocio, ejecutada dentro de la transacción con datos recién leídos.
 * @returns El cambio releído (detalle completo, ya ANULADO).
 * @throws {ErrorNegocioCambio} Las de la evaluación (404/409/403/409), una anulación simultánea que ganó antes (409)
 * o el stock que no alcanza para revertir (409). Se lanza como objeto puro, no como Error.
 */
export async function anularCambioAtomico(
  input: AnularCambioInput,
  evaluar: EvaluarAnulacionCambio,
): Promise<CambioDetalleLeido> {
  return prisma.$transaction(async (transaccion) => {
    // --- LECTURA Y EVALUACIÓN ---
    const cambioLeido = await transaccion.cambioMercaderia.findUnique({
      where: { idCambio: input.idCambio },
      select: {
        idCambio: true,
        estado: true,
        conRenglones: true,
        fechaHora: true,
        saldoResultante: true,
        montoReembolsado: true,
        idProductoEntregado: true,
        cantidadEntregada: true,
        productoEntregado: { select: { nombre: true } },
        idProductoStockIngresado: true,
        cantidadStockIngresado: true,
        productoStockIngresado: { select: { nombre: true } },
      },
    });
    const cambio: CambioAnulable | null =
      cambioLeido === null
        ? null
        : {
            idCambio: cambioLeido.idCambio,
            estado: cambioLeido.estado,
            conRenglones: cambioLeido.conRenglones,
            fechaHora: cambioLeido.fechaHora,
            saldoResultante: aDecimal(cambioLeido.saldoResultante),
            montoReembolsado: cambioLeido.montoReembolsado === null ? null : aDecimal(cambioLeido.montoReembolsado),
            // Las columnas del entregado son nulas todas juntas (CHECK de la base): se comprueban las tres que se usan
            productoEntregado:
              cambioLeido.idProductoEntregado === null ||
              cambioLeido.productoEntregado === null ||
              cambioLeido.cantidadEntregada === null
                ? null
                : {
                    idProducto: cambioLeido.idProductoEntregado,
                    nombre: cambioLeido.productoEntregado.nombre,
                    cantidadEntregada: aDecimal(cambioLeido.cantidadEntregada),
                  },
            productoStockIngresado: {
              idProducto: cambioLeido.idProductoStockIngresado,
              nombre: cambioLeido.productoStockIngresado.nombre,
              cantidadStockIngresado: aDecimal(cambioLeido.cantidadStockIngresado),
            },
          };

    // Cualquier caja abierta sirve (no hace falta la del cambio). Se lee siempre y el service decide
    // si hace falta: así la regla "solo un cambio con saldo cobrado exige caja" queda fuera del repositorio
    const cajaAbierta = await transaccion.sesionCaja.findFirst({
      where: { estado: "ABIERTA" },
      select: { idCaja: true },
    });

    const decision = evaluar(cambio, cajaAbierta !== null);

    // --- CAMBIO DE ESTADO CONDICIONADO ---
    // El estado y la ventana se exigen en el where del UPDATE y no en un if después del SELECT:
    // entre la lectura y la escritura otra transacción pudo anular este cambio, y un if sobre lo leído lo dejaría
    // pasar dos veces. El UPDATE toma el bloqueo de fila y, si otra transacción lo cambió, vuelve a evaluar el where
    // sobre la fila nueva: no coincide, count vale 0 y se aborta con 409.
    const actualizados = await transaccion.cambioMercaderia.updateMany({
      where: {
        idCambio: input.idCambio,
        estado: "ACTIVO",
        fechaHora: { gte: decision.limiteVentana },
      },
      // La auditoría va en el mismo UPDATE que el estado: o se anula con su quién, cuándo y por qué, o no se escribe nada.
      // Un cambio ya ANULADO nunca coincide con el where, así que su auditoría original no se pisa.
      // Quien anula sale del token (input.idUsuario), no del vendedor original del cambio.
      data: {
        estado: "ANULADO",
        fechaHoraAnulacion: decision.fechaHoraAnulacion,
        idUsuarioAnulacion: input.idUsuario,
        motivoAnulacion: input.motivo,
      },
    });
    if (actualizados.count !== 1) {
      // El límite de la ventana ya pasó la evaluación y `fechaHora` no cambia: solo pudo cambiar el estado
      throw crearErrorCambioYaAnulado(input.idCambio);
    }

    // --- REVERSIÓN DE STOCK ---
    // Va DESPUÉS de verificar el count: solo la transacción que ganó la transición revierte, así el stock se mueve
    // una sola vez. Las operaciones vienen ordenadas por producto (y con la reposición primero si es el mismo
    // producto en ambos lados): ver `calcularReversionStock`.
    for (const operacion of decision.operaciones) {
      const cantidad = operacion.cantidad.toFixed(3);
      if (operacion.tipo === "REPOSICION") {
        await ingresarStock(transaccion, operacion.idProducto, cantidad);
      } else {
        // Descuento condicionado: solo descuenta si todavía alcanza (por ejemplo, el granel de la bolsa abierta ya
        // se vendió). Si no, count vale 0 y se aborta: el rollback deshace también el cambio de estado y la reposición
        const descontados = await transaccion.producto.updateMany({
          where: { idProducto: operacion.idProducto, stockFisico: { gte: cantidad } },
          data: { stockFisico: { decrement: cantidad } },
        });
        if (descontados.count !== 1) {
          throw crearErrorStockInsuficienteParaRevertir(operacion.nombreProducto, cantidad);
        }
      }
    }

    // --- RELECTURA ---
    // Dentro de la misma transacción: ve lo que se acaba de escribir y nada puede cambiarlo antes de responder
    const detalle = await leerDetalleCambio(transaccion, input.idCambio);
    if (detalle === null) {
      // Inalcanzable: el cambio existe y esta transacción lo acaba de actualizar. El error revierte todo y sube a Express como 500
      throw new Error(`No se pudo releer el cambio ${input.idCambio} recién anulado`);
    }
    return detalle;
  }, { timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS, maxWait: ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS });
}

// --- LECTURAS AUXILIARES ---

/** Cliente de transacción de Prisma, tal como lo recibe el callback de `$transaction`. */
type ClienteTransaccion = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Bloquea la fila de la venta hasta el fin de la transacción. Prisma no tiene FOR UPDATE: SQL crudo (`Prisma.sql`,
 * el valor va como parámetro, nunca concatenado). Si la venta no existe no bloquea nada y el cálculo responde 404.
 */
async function bloquearVenta(transaccion: ClienteTransaccion, idVenta: number): Promise<void> {
  await transaccion.$queryRaw(Prisma.sql`
    SELECT id_venta
    FROM ventas
    WHERE id_venta = ${idVenta}
    FOR UPDATE
  `);
}

/** Lee los productos de un cambio o reembolso con los valores vigentes; los que no existen no aparecen. */
async function leerProductos(transaccion: ClienteTransaccion, idsProductos: number[]): Promise<ProductoParaCambio[]> {
  const productos = await transaccion.producto.findMany({
    where: { idProducto: { in: idsProductos } },
    select: {
      idProducto: true,
      nombre: true,
      formatoVenta: true,
      estado: true,
      precioVenta: true,
      costoActual: true,
      pesoUnitario: true,
      productoGranel: { select: { idProducto: true, formatoVenta: true, estado: true } },
    },
  });
  return productos.map((producto) => ({
    idProducto: producto.idProducto,
    nombre: producto.nombre,
    formatoVenta: producto.formatoVenta,
    activo: producto.estado === "ACTIVO",
    precioVenta: aDecimal(producto.precioVenta),
    costoActual: aDecimal(producto.costoActual),
    pesoUnitario: producto.pesoUnitario === null ? null : aDecimal(producto.pesoUnitario),
    productoGranel:
      producto.productoGranel === null
        ? null
        : {
            idProducto: producto.productoGranel.idProducto,
            formatoVenta: producto.productoGranel.formatoVenta,
            activo: producto.productoGranel.estado === "ACTIVO",
          },
  }));
}

/**
 * Suma lo ya devuelto de un producto de una venta en cambios y reembolsos ACTIVOS: uno anulado vuelve a dejar
 * disponible la cantidad.
 */
async function sumarCantidadYaDevuelta(
  transaccion: ClienteTransaccion,
  idVenta: number,
  idProductoDevuelto: number,
): Promise<Decimal> {
  const acumulado = await transaccion.cambioMercaderia.aggregate({
    _sum: { cantidadDevuelta: true },
    where: { ...construirCondicionCambiosActivos(idVenta), idProductoDevuelto },
  });
  return acumulado._sum.cantidadDevuelta === null ? new Decimal(0) : aDecimal(acumulado._sum.cantidadDevuelta);
}

/** La caja abierta más reciente (mismo patrón que el cobro de un fiado), o `null` si no hay ninguna. */
async function buscarCajaAbiertaMasReciente(transaccion: ClienteTransaccion): Promise<{ idCaja: number } | null> {
  return transaccion.sesionCaja.findFirst({
    where: { estado: "ABIERTA" },
    orderBy: { fechaApertura: "desc" },
    select: { idCaja: true },
  });
}

/** Incremento atómico en la BD con el decimal exacto: sin pasar por coma flotante ni leer el stock antes. */
async function ingresarStock(transaccion: ClienteTransaccion, idProducto: number, cantidad: string): Promise<void> {
  await transaccion.producto.update({
    where: { idProducto },
    data: { stockFisico: { increment: cantidad } },
    select: { idProducto: true },
  });
}

/**
 * Lee la venta de un reembolso: sus detalles con subtotal y lo pagado.
 * Fiada = tiene deudor, tiene `cliente_referencia` o tiene cobros de deudor. Desde que existe el vínculo con deudores
 * alcanza con el deudor (el contado no lo admite y Liquidar Fiado no lo borra). Antes de eso la referencia era
 * obligatoria en el fiado y opcional en el contado, y no hay forma segura de distinguirlos: se prefiere rechazar un
 * contado viejo con referencia antes que reembolsar una venta fiada.
 * @returns La venta, o `null` si no existe (el cálculo decide el 404).
 */
async function leerVentaParaReembolso(
  transaccion: ClienteTransaccion,
  idVenta: number,
): Promise<VentaParaReembolso | null> {
  const venta = await transaccion.venta.findUnique({
    where: { idVenta },
    select: {
      idVenta: true,
      estado: true,
      subtotalBruto: true,
      idDeudor: true,
      clienteReferencia: true,
      _count: { select: { detallesCobroDeudor: true } },
      detalles: {
        orderBy: { idDetalle: "asc" },
        select: { idProducto: true, cantidad: true, precioUnitarioVigente: true, subtotal: true },
      },
      pagos: { select: { montoFinal: true } },
    },
  });
  if (venta === null) {
    return null;
  }
  return {
    idVenta: venta.idVenta,
    estado: venta.estado,
    // El conteo es de renglones de cualquier estado a proposito: ver `esVentaFiada`
    esFiada: esVentaFiada({
      idDeudor: venta.idDeudor,
      clienteReferencia: venta.clienteReferencia,
      cantidadRenglonesCobro: venta._count.detallesCobroDeudor,
    }),
    subtotalBruto: aDecimal(venta.subtotalBruto),
    // `monto_final` ya trae el descuento manual y el recargo o descuento del medio; el vuelto no se resta
    totalPagado: venta.pagos.reduce((suma, pago) => suma.plus(aDecimal(pago.montoFinal)), new Decimal(0)),
    detalles: venta.detalles.map((detalle) => ({
      idProducto: detalle.idProducto,
      cantidad: aDecimal(detalle.cantidad),
      precioUnitario: aDecimal(detalle.precioUnitarioVigente),
      subtotal: aDecimal(detalle.subtotal),
    })),
  };
}

/**
 * Lee la venta a la que se vincula el cambio con sus detalles, ordenados por `idDetalle`
 * (el primero de un producto repetido es el que fija el precio).
 * @returns La venta, o `null` si no existe (el cálculo decide el 404).
 */
async function leerVentaOriginal(transaccion: ClienteTransaccion, idVenta: number): Promise<VentaOriginalLeida | null> {
  const venta = await transaccion.venta.findUnique({
    where: { idVenta },
    select: {
      idVenta: true,
      estado: true,
      detalles: {
        orderBy: { idDetalle: "asc" },
        select: { idProducto: true, cantidad: true, precioUnitarioVigente: true },
      },
    },
  });
  if (venta === null) {
    return null;
  }
  return {
    idVenta: venta.idVenta,
    estado: venta.estado,
    detalles: venta.detalles.map((detalle) => ({
      idProducto: detalle.idProducto,
      cantidad: aDecimal(detalle.cantidad),
      precioUnitario: aDecimal(detalle.precioUnitarioVigente),
    })),
  };
}

/**
 * Lee un medio de pago.
 * @returns El medio con su estado y su tipo (decide si admite monto recibido), o `null` si no existe (el cálculo decide el 404).
 */
async function leerMedioPago(transaccion: ClienteTransaccion, idMedioPago: number): Promise<MedioPagoParaCambio | null> {
  const medio = await transaccion.medioPago.findUnique({
    where: { idMedioPago },
    select: { idMedioPago: true, estado: true, tipo: true },
  });
  return medio === null ? null : { idMedioPago: medio.idMedioPago, activo: medio.estado === "ACTIVO", tipo: medio.tipo };
}

// --- CONSULTA DE HISTORIAL ---

/**
 * Traduce el filtro del historial a la condición de Prisma.
 * Cada filtro presente suma una condición y todas se combinan con AND (son claves del mismo objeto).
 * Se arma con propiedades condicionales porque el tsconfig no admite asignar `undefined` a una propiedad opcional.
 */
function construirCondicionHistorial(filtro: FiltroHistorialCambios): Prisma.CambioMercaderiaWhereInput {
  const hayFiltroDeFecha = filtro.fechaDesdeInclusiva !== undefined || filtro.fechaHastaExclusiva !== undefined;

  return {
    // Las devoluciones con renglones (`con_renglones`) se consultan en `GET /api/devoluciones`: aca leerian solo el espejo
    // de su primer renglon y se verian mal. El mismo where filtra la lista y el total, asi que la paginacion es coherente
    conRenglones: false,
    ...(hayFiltroDeFecha
      ? {
          fechaHora: {
            ...(filtro.fechaDesdeInclusiva !== undefined ? { gte: filtro.fechaDesdeInclusiva } : {}),
            ...(filtro.fechaHastaExclusiva !== undefined ? { lt: filtro.fechaHastaExclusiva } : {}),
          },
        }
      : {}),
    ...(filtro.estado !== undefined ? { estado: filtro.estado } : {}),
    // El producto puede ser el devuelto o el entregado. No se mira el producto que recibió el stock (el granel de una bolsa abierta)
    ...(filtro.idProducto !== undefined
      ? { OR: [{ idProductoDevuelto: filtro.idProducto }, { idProductoEntregado: filtro.idProducto }] }
      : {}),
    // Con venta original = `idVentaOriginal` no nulo; sin ella, nulo
    ...(filtro.vinculo !== undefined
      ? { idVentaOriginal: filtro.vinculo === "VINCULADO" ? { not: null } : null }
      : {}),
    ...(filtro.idMedioPago !== undefined ? { idMedioPago: filtro.idMedioPago } : {}),
  };
}

/**
 * Busca una página del historial de cambios y el total de registros que cumplen el filtro.
 * Es solo lectura. Orden fijo: fecha descendente con desempate por id descendente; sin desempate
 * la paginación podría repetir o saltarse filas que comparten la misma fecha.
 * Los nombres de producto y de medio de pago son los vigentes: no se congelan en el cambio.
 * @param filtro Filtros ya traducidos (fechas como instantes).
 * @param desplazamiento Cantidad de filas a saltar.
 * @param cantidadPorPagina Cantidad máxima de filas a devolver.
 */
export async function buscarHistorialCambios(
  filtro: FiltroHistorialCambios,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaHistorialCambios> {
  // El mismo where en las filas y en el conteo, para que el total sea coherente con la lista
  const condicion = construirCondicionHistorial(filtro);

  // RepeatableRead: ambas consultas ven la misma foto de la BD aunque entre un cambio nuevo a mitad de camino
  const [filas, totalRegistros] = await prisma.$transaction(
    [
      prisma.cambioMercaderia.findMany({
        where: condicion,
        orderBy: [{ fechaHora: "desc" }, { idCambio: "desc" }],
        skip: desplazamiento,
        take: cantidadPorPagina,
        // Solo las columnas de la grilla: sin precios unitarios ni costos congelados
        select: {
          idCambio: true,
          fechaHora: true,
          estado: true,
          idVentaOriginal: true,
          ventaOriginal: { select: { numeroComprobante: true } },
          idProductoDevuelto: true,
          productoDevuelto: { select: { nombre: true, formatoVenta: true } },
          cantidadDevuelta: true,
          esBolsaAbierta: true,
          cantidadStockIngresado: true,
          idProductoEntregado: true,
          productoEntregado: { select: { nombre: true, formatoVenta: true } },
          cantidadEntregada: true,
          saldoResultante: true,
          idMedioPago: true,
          medioPago: { select: { nombre: true } },
          montoReembolsado: true,
        },
      }),
      prisma.cambioMercaderia.count({ where: condicion }),
    ],
    { isolationLevel: "RepeatableRead", ...LIMITES_TRANSACCION_LECTURA },
  );

  return {
    filas: filas.map((fila) => ({
      idCambio: fila.idCambio,
      fechaHora: fila.fechaHora,
      estado: fila.estado,
      idVentaOriginal: fila.idVentaOriginal,
      numeroComprobanteVentaOriginal: fila.ventaOriginal?.numeroComprobante ?? null,
      idProductoDevuelto: fila.idProductoDevuelto,
      nombreProductoDevuelto: fila.productoDevuelto.nombre,
      formatoVentaProductoDevuelto: fila.productoDevuelto.formatoVenta,
      cantidadDevuelta: aDecimal(fila.cantidadDevuelta),
      esBolsaAbierta: fila.esBolsaAbierta,
      cantidadStockIngresado: fila.cantidadStockIngresado === null ? null : aDecimal(fila.cantidadStockIngresado),
      idProductoEntregado: fila.idProductoEntregado,
      nombreProductoEntregado: fila.productoEntregado?.nombre ?? null,
      formatoVentaProductoEntregado: fila.productoEntregado?.formatoVenta ?? null,
      cantidadEntregada: fila.cantidadEntregada === null ? null : aDecimal(fila.cantidadEntregada),
      saldoResultante: aDecimal(fila.saldoResultante),
      idMedioPago: fila.idMedioPago,
      nombreMedioPago: fila.medioPago?.nombre ?? null,
      montoReembolsado: fila.montoReembolsado === null ? null : aDecimal(fila.montoReembolsado),
    })),
    totalRegistros,
  };
}

// --- DETALLE DE CAMBIO ---

/**
 * Lee un cambio completo con una sola consulta: el cambio y, por relación, la venta, los tres productos,
 * el medio de pago y los dos usuarios (vendedor y quien anuló). Así no hay una consulta por relación (N+1)
 * y todo sale de la misma lectura.
 * Recibe el cliente para poder usarse dentro de la transacción del alta (relectura del cambio recién creado)
 * y dentro de la lectura de solo lectura del detalle.
 * Los nombres de producto, de medio de pago y de usuario son los vigentes: no se congelan en el cambio.
 * @returns El cambio, o `null` si no existe (el service decide el 404).
 */
async function leerDetalleCambio(transaccion: ClienteTransaccion, idCambio: number): Promise<CambioDetalleLeido | null> {
  const cambio = await transaccion.cambioMercaderia.findUnique({
    where: { idCambio },
    select: {
      idCambio: true,
      fechaHora: true,
      estado: true,
      motivoCambio: true,
      // Solo para que el service responda 409 si es una devolucion con renglones (ver `consultarCambio`)
      conRenglones: true,
      esBolsaAbierta: true,
      cantidadDevuelta: true,
      precioUnitarioDevuelto: true,
      cantidadStockIngresado: true,
      cantidadEntregada: true,
      precioUnitarioEntregado: true,
      saldoResultante: true,
      montoRecibido: true,
      vuelto: true,
      fechaHoraAnulacion: true,
      motivoAnulacion: true,
      idVentaOriginal: true,
      // Solo el detalle suma los datos de envío de la venta vinculada; el select de la grilla (historial) no los pide
      ventaOriginal: { select: { numeroComprobante: true, ...SELECCION_DATOS_ENVIO_VENTA } },
      idProductoDevuelto: true,
      productoDevuelto: { select: { nombre: true, formatoVenta: true } },
      idProductoStockIngresado: true,
      productoStockIngresado: { select: { nombre: true } },
      idProductoEntregado: true,
      productoEntregado: { select: { nombre: true, formatoVenta: true } },
      idMedioPago: true,
      medioPago: { select: { nombre: true } },
      usuario: { select: { idUsuario: true, nombre: true } },
      usuarioAnulacion: { select: { idUsuario: true, nombre: true } },
      montoReembolsado: true,
    },
  });
  if (cambio === null) {
    return null;
  }

  return {
    idCambio: cambio.idCambio,
    fechaHora: cambio.fechaHora,
    estado: cambio.estado,
    motivoCambio: cambio.motivoCambio,
    conRenglones: cambio.conRenglones,
    // Con venta vinculada trae sus datos de envío tal como están guardados (nulos con retiro o si no se cargaron).
    // Sin ella (cambio aislado) sigue en nulo, igual que antes
    ventaOriginal:
      cambio.idVentaOriginal === null || cambio.ventaOriginal === null
        ? null
        : {
            idVenta: cambio.idVentaOriginal,
            numeroComprobante: cambio.ventaOriginal.numeroComprobante,
            modalidadEntrega: cambio.ventaOriginal.modalidadEntrega,
            direccionEnvio: cambio.ventaOriginal.direccionEnvio,
            destinatarioEnvio: cambio.ventaOriginal.destinatarioEnvio,
            ...convertirFechaHorarioEntrega(cambio.ventaOriginal),
          },
    productoDevuelto: {
      idProducto: cambio.idProductoDevuelto,
      nombre: cambio.productoDevuelto.nombre,
      formatoVenta: cambio.productoDevuelto.formatoVenta,
      cantidadDevuelta: aDecimal(cambio.cantidadDevuelta),
      esBolsaAbierta: cambio.esBolsaAbierta,
      precioUnitario: aDecimal(cambio.precioUnitarioDevuelto),
    },
    productoStockIngresado: {
      idProducto: cambio.idProductoStockIngresado,
      nombre: cambio.productoStockIngresado.nombre,
      cantidadStockIngresado: aDecimal(cambio.cantidadStockIngresado),
    },
    // Nulo en un reembolso. Las columnas del entregado son nulas todas juntas (CHECK de la base)
    productoEntregado:
      cambio.idProductoEntregado === null ||
      cambio.productoEntregado === null ||
      cambio.cantidadEntregada === null ||
      cambio.precioUnitarioEntregado === null
        ? null
        : {
            idProducto: cambio.idProductoEntregado,
            nombre: cambio.productoEntregado.nombre,
            formatoVenta: cambio.productoEntregado.formatoVenta,
            cantidadEntregada: aDecimal(cambio.cantidadEntregada),
            precioUnitario: aDecimal(cambio.precioUnitarioEntregado),
          },
    saldoResultante: aDecimal(cambio.saldoResultante),
    montoReembolsado: cambio.montoReembolsado === null ? null : aDecimal(cambio.montoReembolsado),
    medioPago:
      cambio.idMedioPago === null || cambio.medioPago === null
        ? null
        : { idMedioPago: cambio.idMedioPago, nombre: cambio.medioPago.nombre },
    montoRecibido: cambio.montoRecibido === null ? null : aDecimal(cambio.montoRecibido),
    vuelto: cambio.vuelto === null ? null : aDecimal(cambio.vuelto),
    vendedor: { idUsuario: cambio.usuario.idUsuario, nombre: cambio.usuario.nombre },
    // Solo hay auditoría completa en un cambio anulado después de registrarla; en cualquier otro caso es nula
    anulacion:
      cambio.fechaHoraAnulacion === null || cambio.motivoAnulacion === null || cambio.usuarioAnulacion === null
        ? null
        : {
            fechaHora: cambio.fechaHoraAnulacion,
            usuario: { idUsuario: cambio.usuarioAnulacion.idUsuario, nombre: cambio.usuarioAnulacion.nombre },
            motivo: cambio.motivoAnulacion,
          },
  };
}

/**
 * Busca un cambio completo para `GET /api/cambios-mercaderia/:idCambio`. Es solo lectura.
 * Corre en una transacción `RepeatableRead` como el resto de las consultas del sistema: todas las lecturas
 * ven la misma foto de la base aunque el motor resuelva las relaciones con más de una consulta.
 * @returns El cambio, o `null` si no existe.
 */
export async function buscarDetalleCambio(idCambio: number): Promise<CambioDetalleLeido | null> {
  return prisma.$transaction((transaccion) => leerDetalleCambio(transaccion, idCambio), {
    isolationLevel: "RepeatableRead",
    ...LIMITES_TRANSACCION_LECTURA,
  });
}
