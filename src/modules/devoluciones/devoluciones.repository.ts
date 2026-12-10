import { Prisma } from "../../generated/prisma/client.js";
import { aDecimal, Decimal } from "../../shared/decimal.js";
import { prisma } from "../../shared/prisma.js";
import { TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS } from "../../shared/transaccion-bloqueo-venta.js";
import type { MedioPagoParaCambio, VentaParaReembolso } from "../cambios-mercaderia/cambios-mercaderia.types.js";
import type { FormatoVenta } from "../inventario/inventario.types.js";
import type { TipoMedioPago } from "../ventas/ventas.types.js";
import { crearErrorDevolucionSimultanea, crearErrorStockInsuficienteDevolucion } from "./devoluciones.errors.js";
import type {
  DevolucionCalculada,
  DevolucionDetalleLeida,
  DevueltoPrevio,
  LecturaDevolucion,
  ProductoBloqueado,
  RegistrarDevolucionInput,
  ResultadoAltaDevolucion,
} from "./devoluciones.types.js";

// --- TIPOS DEL REPOSITORIO ---

/** Funcion de calculo que inyecta el service; recibe lo leido de la BD y devuelve lo calculado o lanza el error de negocio. */
type CalcularDevolucion = (lectura: LecturaDevolucion) => DevolucionCalculada;

/** Cliente de transaccion de Prisma, tal como lo recibe el callback de `$transaction`. */
type ClienteTransaccion = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Valor de una columna decimal leida con SQL crudo. La sentencia lo pide con `::text`: llega como el texto exacto que
 * escribe PostgreSQL (por ejemplo "4500.00") y `aDecimal` lo convierte sin pasar por `number` ni depender del tipo que
 * el adaptador asigne a los NUMERIC.
 */
type ValorNumerico = string;

/** Fila de producto tal como la devuelve el SELECT ... FOR UPDATE (nombres de columna de la base). */
type FilaProducto = {
  id_producto: number;
  nombre: string;
  formato_venta: string;
  estado: string;
  precio_venta: ValorNumerico;
  costo_actual: ValorNumerico;
  peso_unitario: ValorNumerico | null;
  stock_fisico: ValorNumerico;
  id_producto_granel: number | null;
};

/** Fila de lo ya devuelto de una venta: un renglon o un cambio anterior. */
type FilaDevueltoPrevio = {
  id_producto: number;
  cantidad: ValorNumerico;
  valor: ValorNumerico;
};

/** Fila de la lectura conjunta del medio de pago y de la caja abierta mas reciente. */
type FilaMedioYCaja = {
  id_caja: number | null;
  id_medio_pago: number | null;
  estado: string | null;
  tipo: string | null;
};

// --- LIMITES DE LA TRANSACCION ---

/**
 * Espera maxima para iniciar la transaccion (`maxWait`): cubre tomar una conexion del pool y el BEGIN. Con el
 * predeterminado de Prisma (2 s) el listado de proveedores respondio 500 (`P2028`) contra Supabase: se usa el mismo
 * valor que alli (#67).
 */
const ESPERA_MAXIMA_TRANSACCION_DEVOLUCION_MS = 10_000;

/**
 * Limites de la transaccion del alta. El tiempo total es el de las transacciones que compiten por la fila de una venta
 * (`TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS`): el que espera el bloqueo gasta su propio tiempo.
 */
const LIMITES_TRANSACCION_DEVOLUCION = {
  timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS,
  maxWait: ESPERA_MAXIMA_TRANSACCION_DEVOLUCION_MS,
};

/** Codigos de Prisma que significan "no se pudo tomar la transaccion a tiempo": vencio o hubo un conflicto de escritura. */
const CODIGOS_PRISMA_ESPERA_VENCIDA: ReadonlyArray<string> = ["P2028", "P2034"];

// --- ALTA DE DEVOLUCION ---

/**
 * Guarda una devolucion con renglones en una unica transaccion y la relee con el mismo detalle que devuelve el alta.
 * Es la unica capa del modulo que toca Prisma. Si algo falla (recurso, regla, caja, stock, BD) se revierte todo:
 * no quedan stocks movidos sin documento ni renglones sin encabezado.
 * Usa el nivel de aislamiento predeterminado (READ COMMITTED) a proposito: cada sentencia posterior al bloqueo de la
 * venta ve lo confirmado por quien tenia la fila antes.
 *
 * Cantidad de viajes a la base, fija sin importar cuantos renglones haya (cada uno cuesta unos 250 a 300 ms):
 * 1 BEGIN, 2 bloqueo de la venta, 3 lectura de la venta con sus detalles y pagos, 4 bloqueo y lectura de todos los
 * productos, 5 lo ya devuelto, 6 medio de pago y caja, 7 stock de todos los productos en una sola sentencia,
 * 8 encabezado, 9 renglones devueltos, 10 renglones entregados (si hay), 11 relectura, 12 COMMIT.
 * Dentro del bucle de renglones no hay ninguna consulta.
 *
 * Concurrencia: lo primero es bloquear la fila de la venta y recien despues leerla; despues se bloquean los productos
 * por `idProducto` ascendente (el mismo orden que el cambio y la anulacion de venta). Asi dos documentos sobre el mismo
 * ticket quedan en fila y el segundo ve lo que devolvio el primero. Si la espera agota los limites de la transaccion
 * (`P2028`), no se guardo nada y se responde 409 `DEVOLUCION_SIMULTANEA` en vez de un 500.
 * No toca `saldoActual` de la caja ni escribe movimientos de stock (issue de Inventario): el asiento de caja es
 * `idCaja` mas `saldoNeto` del encabezado.
 * @param input Cuerpo validado de la devolucion mas el usuario tomado del token.
 * @param calcular Calculo de negocio, ejecutado dentro de la transaccion con datos recien leidos y bloqueados.
 * @returns Lo calculado y el documento releido.
 * @throws {ErrorNegocioDevolucion} Las del calculo (400, 404, 409) o la espera vencida (409). Se lanza como objeto puro, no como Error.
 */
export async function registrarDevolucionAtomica(
  input: RegistrarDevolucionInput,
  calcular: CalcularDevolucion,
): Promise<ResultadoAltaDevolucion> {
  try {
    return await prisma.$transaction(async (transaccion) => {
      // --- BLOQUEO Y LECTURA ---
      // El estado de la venta y lo ya devuelto se leen recien con la fila tomada
      await bloquearVenta(transaccion, input.idVentaOriginal);
      const venta = await leerVentaParaDevolucion(transaccion, input.idVentaOriginal);

      const idsProductos = [
        ...new Set([
          ...input.renglonesDevueltos.map((renglon) => renglon.idProductoDevuelto),
          ...input.renglonesEntregados.map((renglon) => renglon.idProductoEntregado),
        ]),
      ];
      const productos = await bloquearYLeerProductos(transaccion, idsProductos);
      const devueltoPrevio = await leerDevueltoPrevio(transaccion, input.idVentaOriginal);
      const medioYCaja = await leerMedioPagoYCaja(transaccion, input.idMedioPago);

      // --- CALCULO ---
      const calculo = calcular({
        productos,
        venta,
        devueltoPrevio,
        medioPago: medioYCaja.medioPago,
        idCaja: medioYCaja.idCaja,
      });

      // --- STOCK ---
      await aplicarMovimientosDeStock(transaccion, calculo);

      // --- GUARDADO ---
      const idCambio = await guardarDocumento(transaccion, input, calculo);

      // --- RELECTURA ---
      // Dentro de la misma transaccion: ve lo que se acaba de escribir y nada puede cambiarlo antes de responder
      const detalle = await leerDetalleDevolucion(transaccion, idCambio);
      if (detalle === null) {
        // Inalcanzable: el documento se creo en esta misma transaccion. El error revierte todo y sube a Express como 500
        throw new Error(`No se pudo releer la devolucion ${idCambio} recien creada`);
      }
      return { persistido: calculo, detalle };
    }, LIMITES_TRANSACCION_DEVOLUCION);
  } catch (errorCapturado) {
    if (esEsperaDeTransaccionVencida(errorCapturado)) {
      throw crearErrorDevolucionSimultanea();
    }
    throw errorCapturado;
  }
}

/** Indica si un error de Prisma significa que la transaccion no pudo tomarse o terminarse a tiempo (se identifica por su `code`). */
function esEsperaDeTransaccionVencida(valor: unknown): boolean {
  return (
    typeof valor === "object" &&
    valor !== null &&
    typeof (valor as { code?: unknown }).code === "string" &&
    CODIGOS_PRISMA_ESPERA_VENCIDA.includes((valor as { code: string }).code)
  );
}

// --- LECTURAS CON BLOQUEO ---

/**
 * Bloquea la fila de la venta hasta el fin de la transaccion. Prisma no tiene FOR UPDATE: SQL crudo (`Prisma.sql`,
 * el valor va como parametro, nunca concatenado). Si la venta no existe no bloquea nada y el calculo responde 404.
 */
async function bloquearVenta(transaccion: ClienteTransaccion, idVenta: number): Promise<void> {
  await transaccion.$queryRaw(Prisma.sql`
    SELECT id_venta
    FROM public.ventas
    WHERE id_venta = ${idVenta}
    FOR UPDATE
  `);
}

/**
 * Bloquea y lee, en una sola sentencia, los productos del documento y los granel de los que reciben bolsa abierta.
 * Se bloquean en orden ascendente de `id_producto`: dos documentos simultaneos que comparten productos toman las filas
 * en el mismo orden y no se traban entre si (deadlock). Con las filas bloqueadas, el stock leido es el real.
 * Los productos que no existen no aparecen y el calculo responde 404.
 */
async function bloquearYLeerProductos(transaccion: ClienteTransaccion, idsProductos: number[]): Promise<ProductoBloqueado[]> {
  const filas = await transaccion.$queryRaw<FilaProducto[]>(Prisma.sql`
    SELECT p.id_producto,
           p.nombre,
           p.formato_venta::text AS formato_venta,
           p.estado::text AS estado,
           p.precio_venta::text AS precio_venta,
           p.costo_actual::text AS costo_actual,
           p.peso_unitario::text AS peso_unitario,
           p.stock_fisico::text AS stock_fisico,
           p.id_producto_granel
    FROM public.productos p
    WHERE p.id_producto IN (${Prisma.join(idsProductos)})
       OR p.id_producto IN (
         SELECT g.id_producto_granel
         FROM public.productos g
         WHERE g.id_producto IN (${Prisma.join(idsProductos)})
           AND g.id_producto_granel IS NOT NULL
       )
    ORDER BY p.id_producto
    FOR UPDATE OF p
  `);

  return filas.map((fila) => {
    const filaGranel =
      fila.id_producto_granel === null
        ? undefined
        : filas.find((candidata) => Number(candidata.id_producto) === Number(fila.id_producto_granel));
    return {
      idProducto: Number(fila.id_producto),
      nombre: fila.nombre,
      formatoVenta: convertirFormatoVenta(fila.formato_venta),
      activo: fila.estado === "ACTIVO",
      precioVenta: aDecimal(fila.precio_venta),
      costoActual: aDecimal(fila.costo_actual),
      pesoUnitario: fila.peso_unitario === null ? null : aDecimal(fila.peso_unitario),
      stockFisico: aDecimal(fila.stock_fisico),
      productoGranel:
        filaGranel === undefined
          ? null
          : {
              idProducto: Number(filaGranel.id_producto),
              formatoVenta: convertirFormatoVenta(filaGranel.formato_venta),
              activo: filaGranel.estado === "ACTIVO",
            },
    };
  });
}

/** Convierte el texto del enum `formato_venta` al tipo del dominio (la base solo admite UNIDAD y GRANEL). */
function convertirFormatoVenta(texto: string): FormatoVenta {
  return texto === "GRANEL" ? "GRANEL" : "UNIDAD";
}

// --- LECTURAS ---

/**
 * Lee la venta de origen: sus detalles con subtotal y lo pagado.
 * Fiada = tiene deudor, tiene `cliente_referencia` o tiene cobros de deudor (el mismo criterio conservador del reembolso:
 * se prefiere rechazar un contado viejo con referencia antes que devolver sobre una venta fiada).
 * @returns La venta, o `null` si no existe (el calculo decide el 404).
 */
async function leerVentaParaDevolucion(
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
    esFiada: venta.idDeudor !== null || venta.clienteReferencia !== null || venta._count.detallesCobroDeudor > 0,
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
 * Lee, en una sola sentencia, lo ya devuelto de la venta por documentos ACTIVOS: cantidad por producto y valor reconocido.
 * Une las dos formas de guardar una devolucion sin contar ninguna dos veces ni dejar ninguna afuera:
 * los documentos nuevos (`con_renglones`) se leen de sus renglones, y las filas del modelo anterior (tambien las que
 * sigan creando las rutas de cambios y reembolsos, que no tienen renglones) de sus columnas por producto. Cada fila
 * sale de una sola de las dos fuentes porque el filtro `con_renglones` las separa.
 * Valor de una fila anterior: el monto de un reembolso, o el credito de un cambio (valor entregado menos saldo, la misma
 * cuenta con la que el detalle de un cambio calcula `valorDevuelto`).
 * Un documento ANULADO no cuenta: al anularse vuelve a quedar disponible lo que habia devuelto.
 */
async function leerDevueltoPrevio(transaccion: ClienteTransaccion, idVenta: number): Promise<DevueltoPrevio[]> {
  const filas = await transaccion.$queryRaw<FilaDevueltoPrevio[]>(Prisma.sql`
    SELECT r.id_producto, r.cantidad::text AS cantidad, r.valor_prorrateado::text AS valor
    FROM public.renglones_devueltos r
    JOIN public.cambios_mercaderia c ON c.id_cambio = r.id_cambio
    WHERE c.id_venta_original = ${idVenta}
      AND c.estado = 'ACTIVO'
      AND c.con_renglones
    UNION ALL
    SELECT c.id_producto_devuelto,
           c.cantidad_devuelta::text,
           (CASE WHEN c.monto_reembolsado IS NOT NULL
                 THEN c.monto_reembolsado
                 ELSE round(c.cantidad_entregada * c.precio_unitario_entregado, 2) - c.saldo_resultante
            END)::text
    FROM public.cambios_mercaderia c
    WHERE c.id_venta_original = ${idVenta}
      AND c.estado = 'ACTIVO'
      AND NOT c.con_renglones
  `);
  return filas.map((fila) => ({
    idProducto: Number(fila.id_producto),
    cantidad: aDecimal(fila.cantidad),
    valor: aDecimal(fila.valor),
  }));
}

/**
 * Lee, en una sola sentencia, el medio de pago pedido (si se pidio) y la caja abierta mas reciente.
 * Siempre devuelve una fila: `medioPago` es `null` si no se pidio o no existe (el calculo decide el 404, y solo si el
 * neto no es cero) e `idCaja` es `null` si no hay ninguna caja abierta (el calculo decide el 409).
 */
async function leerMedioPagoYCaja(
  transaccion: ClienteTransaccion,
  idMedioPago: number | undefined,
): Promise<{ medioPago: MedioPagoParaCambio | null; idCaja: number | null }> {
  const filas = await transaccion.$queryRaw<FilaMedioYCaja[]>(Prisma.sql`
    SELECT (
             SELECT s.id_caja
             FROM public.sesiones_caja s
             WHERE s.estado = 'ABIERTA'
             ORDER BY s.fecha_apertura DESC
             LIMIT 1
           ) AS id_caja,
           m.id_medio_pago,
           m.estado::text AS estado,
           m.tipo::text AS tipo
    FROM (SELECT 1) AS base
    LEFT JOIN public.medios_pago m ON m.id_medio_pago = CAST(${idMedioPago ?? null} AS INTEGER)
  `);
  const fila = filas[0];
  if (fila === undefined) {
    // Inalcanzable: un SELECT sin FROM real sobre (SELECT 1) siempre devuelve una fila
    throw new Error("La lectura del medio de pago y de la caja no devolvio ninguna fila");
  }
  return {
    idCaja: fila.id_caja === null ? null : Number(fila.id_caja),
    medioPago:
      fila.id_medio_pago === null || fila.tipo === null
        ? null
        : {
            idMedioPago: Number(fila.id_medio_pago),
            activo: fila.estado === "ACTIVO",
            // La base solo admite los cuatro tipos del enum: el texto ya es uno de ellos
            tipo: fila.tipo as TipoMedioPago,
          },
  };
}

// --- ESCRITURAS ---

/**
 * Aplica todos los cambios de stock del documento en una sola sentencia (un viaje, sin importar cuantos productos).
 * Las filas ya estan bloqueadas por `bloquearYLeerProductos`, asi que el orden de las filas dentro del UPDATE no puede
 * generar deadlocks. La guarda `stock + delta >= 0` es la ultima barrera (el calculo ya verifico el stock): si no
 * actualiza todas las filas, se aborta con 409 y el rollback deshace todo.
 */
async function aplicarMovimientosDeStock(transaccion: ClienteTransaccion, calculo: DevolucionCalculada): Promise<void> {
  if (calculo.movimientosStock.length === 0) {
    return;
  }
  const valores = calculo.movimientosStock.map(
    (movimiento) => Prisma.sql`(${movimiento.idProducto}::integer, ${movimiento.delta.toFixed(3)}::numeric)`,
  );
  const actualizados = await transaccion.$executeRaw(Prisma.sql`
    UPDATE public.productos AS producto
    SET stock_fisico = producto.stock_fisico + valores.delta
    FROM (VALUES ${Prisma.join(valores)}) AS valores (id_producto, delta)
    WHERE producto.id_producto = valores.id_producto
      AND producto.stock_fisico + valores.delta >= 0
  `);
  if (actualizados !== calculo.movimientosStock.length) {
    throw crearErrorStockInsuficienteDevolucion();
  }
}

/**
 * Crea el encabezado y los renglones del documento.
 * El encabezado es una fila de `cambios_mercaderia` con `con_renglones` verdadero y el movimiento neto de caja en
 * `saldo_neto`. Las columnas por producto de esa tabla son `NOT NULL` en la base: se llenan con el primer renglon
 * devuelto (y el primer entregado, si hay) como espejo para que las rutas de cambios que leen la fila no fallen. El dato
 * valido son los renglones. `saldo_resultante` espeja la parte positiva del neto y `monto_reembolsado` la suma de los
 * renglones REEMBOLSO (nulo si no hay), igual que un reembolso anterior.
 * @returns El `id_cambio` del documento creado.
 */
async function guardarDocumento(
  transaccion: ClienteTransaccion,
  input: RegistrarDevolucionInput,
  calculo: DevolucionCalculada,
): Promise<number> {
  const primerDevuelto = calculo.renglonesDevueltos[0];
  if (primerDevuelto === undefined) {
    // Inalcanzable: el esquema exige al menos un renglon devuelto
    throw new Error("La devolucion no tiene renglones devueltos");
  }
  const primerEntregado = calculo.renglonesEntregados[0];

  const encabezado = await transaccion.cambioMercaderia.create({
    data: {
      idVentaOriginal: input.idVentaOriginal,
      idUsuario: input.idUsuario,
      idCaja: calculo.idCaja,
      conRenglones: true,
      saldoNeto: calculo.saldoNeto.toFixed(2),
      // Espejo del primer renglon devuelto
      idProductoDevuelto: primerDevuelto.idProducto,
      cantidadDevuelta: primerDevuelto.cantidad.toFixed(3),
      esBolsaAbierta: primerDevuelto.esBolsaAbierta,
      precioUnitarioDevuelto: primerDevuelto.precioUnitario.toFixed(2),
      idProductoStockIngresado: primerDevuelto.idProductoStockIngresado,
      cantidadStockIngresado: primerDevuelto.cantidadStockIngresado.toFixed(3),
      // Espejo del primer renglon entregado; nulos si el documento no entrega nada
      idProductoEntregado: primerEntregado === undefined ? null : primerEntregado.idProducto,
      cantidadEntregada: primerEntregado === undefined ? null : primerEntregado.cantidad.toFixed(3),
      precioUnitarioEntregado: primerEntregado === undefined ? null : primerEntregado.precioUnitario.toFixed(2),
      costoUnitarioCongeladoEntregado:
        primerEntregado === undefined ? null : primerEntregado.costoUnitarioCongelado.toFixed(2),
      saldoResultante: (calculo.saldoNeto.isPositive() ? calculo.saldoNeto : new Decimal(0)).toFixed(2),
      montoReembolsado: calculo.valorReembolsos.gt(0) ? calculo.valorReembolsos.toFixed(2) : null,
      idMedioPago: calculo.idMedioPago,
      motivoCambio: primerDevuelto.motivo,
      // Nulos si no hubo cobro, si el medio no es efectivo o si no se informo lo recibido
      montoRecibido: calculo.montoRecibido === null ? null : calculo.montoRecibido.toFixed(2),
      vuelto: calculo.vuelto === null ? null : calculo.vuelto.toFixed(2),
    },
    select: { idCambio: true },
  });

  // Una sola sentencia por tabla, sin importar cuantos renglones haya
  await transaccion.renglonDevuelto.createMany({
    data: calculo.renglonesDevueltos.map((renglon) => ({
      idCambio: encabezado.idCambio,
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      cantidad: renglon.cantidad.toFixed(3),
      esBolsaAbierta: renglon.esBolsaAbierta,
      pesoDevuelto: renglon.pesoDevuelto === null ? null : renglon.pesoDevuelto.toFixed(3),
      resolucion: renglon.resolucion,
      motivo: renglon.motivo,
      precioUnitario: renglon.precioUnitario.toFixed(2),
      valorProrrateado: renglon.valorProrrateado.toFixed(2),
      idProductoStockIngresado: renglon.idProductoStockIngresado,
      cantidadStockIngresado: renglon.cantidadStockIngresado.toFixed(3),
    })),
  });
  if (calculo.renglonesEntregados.length > 0) {
    await transaccion.renglonEntregado.createMany({
      data: calculo.renglonesEntregados.map((renglon) => ({
        idCambio: encabezado.idCambio,
        orden: renglon.orden,
        idProducto: renglon.idProducto,
        cantidad: renglon.cantidad.toFixed(3),
        precioUnitario: renglon.precioUnitario.toFixed(2),
        costoUnitarioCongelado: renglon.costoUnitarioCongelado.toFixed(2),
        subtotal: renglon.subtotal.toFixed(2),
      })),
    });
  }
  return encabezado.idCambio;
}

// --- RELECTURA DEL DOCUMENTO ---

/**
 * Lee el documento completo con una sola consulta: el encabezado y, por relacion, la venta, los renglones con los
 * nombres de sus productos, el medio de pago y el vendedor. Los nombres son los vigentes: no se congelan en el documento.
 * Recibe el cliente para usarse dentro de la transaccion del alta (relectura del documento recien creado).
 * @returns El documento, o `null` si no existe.
 */
async function leerDetalleDevolucion(
  transaccion: ClienteTransaccion,
  idCambio: number,
): Promise<DevolucionDetalleLeida | null> {
  const documento = await transaccion.cambioMercaderia.findUnique({
    where: { idCambio },
    select: {
      idCambio: true,
      fechaHora: true,
      estado: true,
      idCaja: true,
      saldoNeto: true,
      montoRecibido: true,
      vuelto: true,
      ventaOriginal: { select: { idVenta: true, numeroComprobante: true } },
      medioPago: { select: { idMedioPago: true, nombre: true } },
      usuario: { select: { idUsuario: true, nombre: true } },
      renglonesDevueltos: {
        orderBy: { orden: "asc" },
        select: {
          orden: true,
          idProducto: true,
          cantidad: true,
          esBolsaAbierta: true,
          pesoDevuelto: true,
          resolucion: true,
          motivo: true,
          precioUnitario: true,
          valorProrrateado: true,
          idProductoStockIngresado: true,
          cantidadStockIngresado: true,
          producto: { select: { nombre: true, formatoVenta: true } },
          productoStockIngresado: { select: { nombre: true } },
        },
      },
      renglonesEntregados: {
        orderBy: { orden: "asc" },
        select: {
          orden: true,
          idProducto: true,
          cantidad: true,
          precioUnitario: true,
          subtotal: true,
          producto: { select: { nombre: true, formatoVenta: true } },
        },
      },
    },
  });
  if (documento === null) {
    return null;
  }

  return {
    idCambio: documento.idCambio,
    fechaHora: documento.fechaHora,
    estado: documento.estado,
    idCaja: documento.idCaja,
    // Un documento con renglones siempre trae el saldo neto (CHECK de la base): el 0 solo satisface al tipo, es inalcanzable
    saldoNeto: documento.saldoNeto === null ? new Decimal(0) : aDecimal(documento.saldoNeto),
    ventaOriginal: documento.ventaOriginal,
    renglonesDevueltos: documento.renglonesDevueltos.map((renglon) => ({
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      nombreProducto: renglon.producto.nombre,
      formatoVenta: renglon.producto.formatoVenta,
      cantidad: aDecimal(renglon.cantidad),
      esBolsaAbierta: renglon.esBolsaAbierta,
      pesoDevuelto: renglon.pesoDevuelto === null ? null : aDecimal(renglon.pesoDevuelto),
      resolucion: renglon.resolucion,
      motivo: renglon.motivo,
      precioUnitario: aDecimal(renglon.precioUnitario),
      valorProrrateado: aDecimal(renglon.valorProrrateado),
      idProductoStockIngresado: renglon.idProductoStockIngresado,
      nombreProductoStockIngresado: renglon.productoStockIngresado.nombre,
      cantidadStockIngresado: aDecimal(renglon.cantidadStockIngresado),
    })),
    renglonesEntregados: documento.renglonesEntregados.map((renglon) => ({
      orden: renglon.orden,
      idProducto: renglon.idProducto,
      nombreProducto: renglon.producto.nombre,
      formatoVenta: renglon.producto.formatoVenta,
      cantidad: aDecimal(renglon.cantidad),
      precioUnitario: aDecimal(renglon.precioUnitario),
      subtotal: aDecimal(renglon.subtotal),
    })),
    medioPago: documento.medioPago,
    montoRecibido: documento.montoRecibido === null ? null : aDecimal(documento.montoRecibido),
    vuelto: documento.vuelto === null ? null : aDecimal(documento.vuelto),
    vendedor: documento.usuario,
  };
}
