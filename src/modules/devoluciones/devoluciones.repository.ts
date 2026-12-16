import { Prisma } from "../../generated/prisma/client.js";
import { aDecimal, Decimal } from "../../shared/decimal.js";
import { esVentaFiada } from "../../shared/es-fiado.js";
import { LIMITES_TRANSACCION_LECTURA } from "../../shared/limites-transaccion.js";
import { prisma } from "../../shared/prisma.js";
import { TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS } from "../../shared/transaccion-bloqueo-venta.js";
import type { MedioPagoParaCambio, VentaParaReembolso } from "../cambios-mercaderia/cambios-mercaderia.types.js";
import type { FormatoVenta } from "../inventario/inventario.types.js";
import { crearErrorNegocio } from "../ventas/ventas.errors.js";
import type { TipoMedioPago } from "../ventas/ventas.types.js";
import {
  crearErrorDevolucionSimultanea,
  crearErrorDevolucionYaAnulada,
  crearErrorStockInsuficienteDevolucion,
  crearErrorStockInsuficienteParaRevertirDevolucion,
} from "./devoluciones.errors.js";
import type {
  AnularDevolucionInput,
  DecisionAnulacionDevolucion,
  DevolucionAnulable,
  DevolucionCalculada,
  DevolucionConsultadaLeida,
  DevolucionDetalleLeida,
  DevueltoPrevio,
  EstadoDevolucion,
  FiltroHistorialDevoluciones,
  LecturaDevolucion,
  MovimientoDeStock,
  PaginaHistorialDevoluciones,
  ProductoBloqueado,
  RegistrarDevolucionInput,
  ResolucionDevolucion,
  ResultadoAltaDevolucion,
  StockDeProducto,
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

/** Fila de la lectura conjunta del medio de pago, de la caja abierta mas reciente y del estado del usuario. */
type FilaMedioCajaYUsuario = {
  id_caja: number | null;
  id_medio_pago: number | null;
  estado: string | null;
  tipo: string | null;
  estado_usuario: string | null;
};

// --- LIMITES DE LA TRANSACCION ---

/**
 * Espera maxima para iniciar la transaccion (`maxWait`): cubre tomar una conexion del pool y el BEGIN. Con el
 * predeterminado de Prisma (2 s) el listado de proveedores respondio 500 (`P2028`) contra Supabase: se usa el mismo
 * valor que alli (#67).
 */
const ESPERA_MAXIMA_TRANSACCION_DEVOLUCION_MS = 10_000;

/**
 * Limites de la transaccion, compartidos por el alta y la anulacion. El tiempo total es el de las transacciones que compiten
 * por la fila de una venta (el alta) o por la del documento y las de los productos (la anulacion)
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
 * Sentencias que se piden a la base, fijas sin importar cuantos renglones haya (cada viaje cuesta unos 250 a 300 ms):
 * 1 bloqueo de la venta, 2 lectura de la venta con sus detalles y pagos, 3 bloqueo y lectura de todos los productos,
 * 4 lo ya devuelto, 5 medio de pago, caja y estado del usuario, 6 stock de todos los productos en una sola sentencia,
 * 7 encabezado, 8 renglones devueltos, 9 renglones entregados (si hay), 10 relectura; mas el BEGIN y el COMMIT.
 * Dentro del bucle de renglones no hay ninguna consulta. ATENCION: es la cuenta de llamadas de este codigo, no de
 * viajes medidos: las dos lecturas con `findUnique` anidado (2 y 10) las resuelve Prisma con consultas adicionales, una
 * por relacion, asi que los viajes reales son mas que 12. No se midio.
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
 * @throws {ErrorNegocio} Usuario inexistente (404) o inactivo (400), como en el alta de una venta.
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
      const medioCajaYUsuario = await leerMedioPagoCajaYUsuario(transaccion, input.idMedioPago, input.idUsuario);

      // --- VENDEDOR ---
      // Mismo control y mismos errores que el alta de una venta; va antes del calculo, que es donde empiezan las reglas de negocio
      validarUsuarioActivo(input.idUsuario, medioCajaYUsuario.estadoUsuario);

      // --- CALCULO ---
      const calculo = calcular({
        productos,
        venta,
        devueltoPrevio,
        medioPago: medioCajaYUsuario.medioPago,
        idCaja: medioCajaYUsuario.idCaja,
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
 * Usa `FOR NO KEY UPDATE` y no `FOR UPDATE` porque lo unico que se escribe es `stock_fisico`, que no es clave: asi el
 * bloqueo sigue frenando a cualquier otra escritura de la fila (incluidos los `FOR UPDATE` de las ventas y los cambios),
 * pero no frena a los INSERT con clave foranea hacia `productos` (detalles de venta, renglones, ingresos), que toman
 * `FOR KEY SHARE` sobre el producto y con `FOR UPDATE` quedarian esperando todo el documento.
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
    FOR NO KEY UPDATE OF p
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
  const filas = await transaccion.$queryRaw<FilaDevueltoPrevio[]>(construirSqlDevueltoPrevio(idVenta));
  return filas.map((fila) => ({
    idProducto: Number(fila.id_producto),
    cantidad: aDecimal(fila.cantidad),
    valor: aDecimal(fila.valor),
  }));
}

/**
 * Arma la sentencia de lo ya devuelto de una venta por documentos ACTIVOS: una fila por renglon (documentos nuevos) o por
 * cambio anterior (filas del modelo anterior), con `id_producto`, `cantidad` y `valor` como texto exacto.
 * Es la unica definicion de ese criterio: la usan el alta de devoluciones (`leerDevueltoPrevio`) y el detalle de una venta
 * (`cantidadYaDevuelta` y `cantidadDevolvible`), para que no diverjan. Devuelve la sentencia sin ejecutarla: cada
 * llamador la corre con su propio cliente (transaccion del alta o lote de solo lectura). No lleva clausulas de bloqueo.
 * @param idVenta Id de la venta de origen.
 */
export function construirSqlDevueltoPrevio(idVenta: number): Prisma.Sql {
  return Prisma.sql`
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
  `;
}

/**
 * Arma la sentencia de lo ya devuelto de cada producto de una venta: la cantidad sumada por `id_producto` (en SQL, con
 * NUMERIC, como texto), con exactamente el criterio de `construirSqlDevueltoPrevio`. La usa el detalle de una venta, que
 * la corre dentro de su lote de solo lectura. Se cuentan las cantidades del renglon o del cambio (con bolsa abierta,
 * bolsas enteras del producto devuelto), igual que el tope del alta: nunca los kilos del granel.
 * @param idVenta Id de la venta.
 */
export function construirSqlCantidadYaDevueltaPorProducto(idVenta: number): Prisma.Sql {
  return Prisma.sql`
    SELECT previo.id_producto, SUM(previo.cantidad::numeric)::text AS cantidad
    FROM (${construirSqlDevueltoPrevio(idVenta)}) AS previo
    GROUP BY previo.id_producto
  `;
}

/**
 * Lee, en una sola sentencia, el medio de pago pedido (si se pidio), la caja abierta mas reciente y el estado del
 * usuario del token. Va todo junto para no sumar un viaje a la base por cada dato.
 * Siempre devuelve una fila: `medioPago` es `null` si no se pidio o no existe (el calculo decide el 404, y solo si el
 * neto no es cero), `idCaja` es `null` si no hay ninguna caja abierta (el calculo decide el 409) y `estadoUsuario` es
 * `null` si el usuario no existe (lo decide `validarUsuarioActivo`).
 * Ni la caja ni el medio de pago se bloquean (deuda conocida): se leen con el estado que tengan en este momento.
 */
async function leerMedioPagoCajaYUsuario(
  transaccion: ClienteTransaccion,
  idMedioPago: number | undefined,
  idUsuario: number,
): Promise<{ medioPago: MedioPagoParaCambio | null; idCaja: number | null; estadoUsuario: string | null }> {
  const filas = await transaccion.$queryRaw<FilaMedioCajaYUsuario[]>(Prisma.sql`
    SELECT (
             SELECT s.id_caja
             FROM public.sesiones_caja s
             WHERE s.estado = 'ABIERTA'
             ORDER BY s.fecha_apertura DESC
             LIMIT 1
           ) AS id_caja,
           (
             SELECT u.estado::text
             FROM public.usuarios u
             WHERE u.id_usuario = ${idUsuario}
           ) AS estado_usuario,
           m.id_medio_pago,
           m.estado::text AS estado,
           m.tipo::text AS tipo
    FROM (SELECT 1) AS base
    LEFT JOIN public.medios_pago m ON m.id_medio_pago = CAST(${idMedioPago ?? null} AS INTEGER)
  `);
  const fila = filas[0];
  if (fila === undefined) {
    // Inalcanzable: un SELECT sin FROM real sobre (SELECT 1) siempre devuelve una fila
    throw new Error("La lectura del medio de pago, de la caja y del usuario no devolvio ninguna fila");
  }
  return {
    estadoUsuario: fila.estado_usuario,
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

/**
 * Exige que el usuario del token exista y este activo, con los mismos errores y status que el alta de una venta
 * (`registrarVentaAtomica`): 404 si no existe y 400 si esta inactivo.
 * @param estadoUsuario Estado leido junto con el medio de pago y la caja; `null` si el usuario no existe.
 * @throws {ErrorNegocio} 404 o 400, sin `codigo` (igual que en ventas). Se lanza como objeto puro, no como Error.
 */
function validarUsuarioActivo(idUsuario: number, estadoUsuario: string | null): void {
  if (estadoUsuario === null) {
    throw crearErrorNegocio(`El usuario ${idUsuario} no existe`, 404);
  }
  if (estadoUsuario !== "ACTIVO") {
    throw crearErrorNegocio(`El usuario ${idUsuario} está inactivo`, 400);
  }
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

  // Los dos CHECK reales de `cambios_mercaderia` que gobiernan este INSERT (la base los aplica; Prisma no los modela):
  //
  //   cambios_mercaderia_tipo_check =
  //       con_renglones
  //    OR (forma cambio:     monto_reembolsado IS NULL
  //                          AND num_nulls(id_producto_entregado, cantidad_entregada, precio_unitario_entregado,
  //                                        costo_unitario_congelado_entregado) = 0)
  //    OR (forma reembolso:  monto_reembolsado > 0
  //                          AND num_nonnulls(id_producto_entregado, cantidad_entregada, precio_unitario_entregado,
  //                                           costo_unitario_congelado_entregado, monto_recibido, vuelto) = 0
  //                          AND id_venta_original IS NOT NULL AND id_medio_pago IS NOT NULL
  //                          AND saldo_resultante = 0)
  //
  //   cambios_mercaderia_con_renglones_check =
  //       NOT con_renglones OR (saldo_neto IS NOT NULL AND saldo_resultante >= 0)
  //
  // Con `conRenglones: true` el primero se cumple por su primera alternativa, asi que el espejo de abajo no tiene que
  // parecerse a ninguna de las dos formas viejas (un MIXTO puede traer entregado y monto reembolsado a la vez, o un
  // reembolso con neto 0 puede quedar sin medio de pago). Lo que si exige el segundo: `saldo_neto` siempre informado
  // y `saldo_resultante` no negativo (por eso es el maximo entre el neto y cero).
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

// --- CONSULTAS DE LECTURA: FRAGMENTOS COMUNES ---
// Valen para el historial y el detalle. Solo lectura: ninguna sentencia de esta seccion lleva clausulas de bloqueo.

/** Formato del instante en UTC con la misma forma que `Date.toISOString()`. La `Z` fija solo es correcta si la columna es `timestamptz`. */
const FORMATO_INSTANTE_UTC = Prisma.raw(`'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`);

/**
 * Saldo neto de un documento, con signo, como texto. Un documento nuevo trae `saldo_neto`; uno anterior (modelo viejo,
 * sin relleno retroactivo) lo deriva de sus columnas: un cambio es un ingreso de `saldo_resultante` y un reembolso es una
 * salida de `monto_reembolsado`. La direccion del dinero sale SIEMPRE de este valor y no de `monto_reembolsado` a secas:
 * un reembolso nuevo con neto cero conserva `monto_reembolsado`, pero no tiene medio de pago ni movimiento de caja.
 * @param alias Alias de `cambios_mercaderia` en la sentencia que lo usa.
 */
function construirSqlSaldoNeto(alias: string): Prisma.Sql {
  const columna = (nombre: string) => Prisma.raw(`${alias}.${nombre}`);
  return Prisma.sql`COALESCE(${columna("saldo_neto")},
        CASE WHEN ${columna("monto_reembolsado")} IS NOT NULL THEN -${columna("monto_reembolsado")} ELSE ${columna("saldo_resultante")} END
      )::text`;
}

// --- CONSULTA DE HISTORIAL ---

/** Fila de la pagina del historial tal como la devuelve la sentencia (nombres de columna de la base; los NUMERIC van como texto). */
type FilaSqlHistorialDevolucion = {
  id_cambio: number;
  fecha_hora_texto: string;
  estado: string;
  id_venta_original: number | null;
  numero_comprobante: string | null;
  id_medio_pago: number | null;
  nombre_medio_pago: string | null;
  id_usuario: number;
  nombre_usuario: string;
  saldo_neto_texto: ValorNumerico;
  cantidad_renglones_devueltos: number;
  valor_devuelto_texto: ValorNumerico;
  hay_renglon_cambio: boolean;
  hay_renglon_reembolso: boolean;
  cantidad_renglones_entregados: number;
  valor_entregado_texto: ValorNumerico;
};

/**
 * Traduce el filtro del historial a un `WHERE` de SQL (vacio si no hay filtros). Cada filtro presente suma una condicion
 * y todas se combinan con AND. Los valores van como parametros; lo unico que se escribe literal son constantes del codigo.
 * El tipo no es una columna: se deduce de las resoluciones de los renglones devueltos con `EXISTS`, sin agrupar.
 */
function construirCondicionHistorial(filtro: FiltroHistorialDevoluciones): Prisma.Sql {
  const condiciones: Prisma.Sql[] = [];
  const existeResolucion = (resolucion: ResolucionDevolucion) =>
    Prisma.sql`EXISTS (SELECT 1 FROM public.renglones_devueltos r WHERE r.id_cambio = c.id_cambio AND r.resolucion = ${Prisma.raw(`'${resolucion}'`)})`;

  if (filtro.fechaDesdeInclusiva !== undefined) {
    condiciones.push(Prisma.sql`c.fecha_hora >= ${filtro.fechaDesdeInclusiva.toISOString()}::timestamptz`);
  }
  if (filtro.fechaHastaExclusiva !== undefined) {
    condiciones.push(Prisma.sql`c.fecha_hora < ${filtro.fechaHastaExclusiva.toISOString()}::timestamptz`);
  }
  if (filtro.idVenta !== undefined) {
    condiciones.push(Prisma.sql`c.id_venta_original = ${filtro.idVenta}`);
  }
  if (filtro.estado !== undefined) {
    condiciones.push(Prisma.sql`c.estado::text = ${filtro.estado}`);
  }
  if (filtro.tipo === "CAMBIO") {
    condiciones.push(Prisma.sql`${existeResolucion("CAMBIO")} AND NOT ${existeResolucion("REEMBOLSO")}`);
  } else if (filtro.tipo === "REEMBOLSO") {
    condiciones.push(Prisma.sql`${existeResolucion("REEMBOLSO")} AND NOT ${existeResolucion("CAMBIO")}`);
  } else if (filtro.tipo === "MIXTO") {
    condiciones.push(Prisma.sql`${existeResolucion("CAMBIO")} AND ${existeResolucion("REEMBOLSO")}`);
  }

  return condiciones.length === 0 ? Prisma.empty : Prisma.sql`WHERE ${Prisma.join(condiciones, " AND ")}`;
}

/**
 * Busca una pagina del historial de devoluciones y el total que cumple el filtro. Es solo lectura.
 * Incluye TODOS los documentos: los nuevos y los del modelo anterior, estos ultimos a traves de los renglones que relleno
 * la migracion. Un documento sin renglones (creado por la ruta vieja despues de la migracion y sin relleno) igual aparece,
 * con conteos en cero.
 *
 * Son DOS sentencias en un lote `RepeatableRead` (la misma foto para la lista y el total), sin consulta por documento:
 * 1) un CTE pagina y filtra `cambios_mercaderia` (orden fecha descendente y, para desempatar, id descendente) y sobre las
 * filas de esa pagina se resuelven los agregados de los dos tipos de renglones con `LEFT JOIN LATERAL`: conteo, suma del
 * valor (hecha en SQL, con NUMERIC) y dos indicadores de resolucion con los que el service deriva el tipo;
 * 2) el total, con el mismo `WHERE`.
 * El `ORDER BY` se repite en el `SELECT` externo: el orden de un CTE no se conserva despues de los joins.
 * Los NUMERIC salen con `::text` y los conteos con `::int`; el instante sale en UTC con `to_char`. Los nombres de usuario
 * y de medio de pago son los vigentes. Ninguna sentencia nombra costos.
 * @param filtro Filtro ya traducido (fechas como instantes).
 * @param desplazamiento Filas a saltar.
 * @param cantidadPorPagina Maximo de filas.
 * @throws Los errores de Prisma, que terminan en 500.
 */
export async function buscarHistorialDevoluciones(
  filtro: FiltroHistorialDevoluciones,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaHistorialDevoluciones> {
  // El mismo WHERE en la pagina y en el conteo, para que el total sea coherente con la lista
  const condicion = construirCondicionHistorial(filtro);

  const [filas, totales] = await prisma.$transaction(
    [
      prisma.$queryRaw<FilaSqlHistorialDevolucion[]>(Prisma.sql`
        WITH pagina AS (
          SELECT c.id_cambio, c.fecha_hora, c.estado, c.id_venta_original, c.id_medio_pago, c.id_usuario,
                 c.saldo_neto, c.saldo_resultante, c.monto_reembolsado
          FROM public.cambios_mercaderia c
          ${condicion}
          ORDER BY c.fecha_hora DESC, c.id_cambio DESC
          LIMIT ${cantidadPorPagina} OFFSET ${desplazamiento}
        )
        SELECT p.id_cambio,
               to_char(p.fecha_hora AT TIME ZONE 'UTC', ${FORMATO_INSTANTE_UTC}) AS fecha_hora_texto,
               p.estado::text AS estado,
               p.id_venta_original,
               v.numero_comprobante,
               p.id_medio_pago,
               m.nombre AS nombre_medio_pago,
               p.id_usuario,
               u.nombre AS nombre_usuario,
               ${construirSqlSaldoNeto("p")} AS saldo_neto_texto,
               d.cantidad::int AS cantidad_renglones_devueltos,
               d.valor::text AS valor_devuelto_texto,
               d.hay_cambio AS hay_renglon_cambio,
               d.hay_reembolso AS hay_renglon_reembolso,
               e.cantidad::int AS cantidad_renglones_entregados,
               e.valor::text AS valor_entregado_texto
        FROM pagina p
        JOIN public.usuarios u ON u.id_usuario = p.id_usuario
        LEFT JOIN public.ventas v ON v.id_venta = p.id_venta_original
        LEFT JOIN public.medios_pago m ON m.id_medio_pago = p.id_medio_pago
        LEFT JOIN LATERAL (
          SELECT count(*) AS cantidad,
                 COALESCE(sum(r.valor_prorrateado), 0) AS valor,
                 COALESCE(bool_or(r.resolucion = 'CAMBIO'), false) AS hay_cambio,
                 COALESCE(bool_or(r.resolucion = 'REEMBOLSO'), false) AS hay_reembolso
          FROM public.renglones_devueltos r
          WHERE r.id_cambio = p.id_cambio
        ) d ON true
        LEFT JOIN LATERAL (
          SELECT count(*) AS cantidad,
                 COALESCE(sum(r.subtotal), 0) AS valor
          FROM public.renglones_entregados r
          WHERE r.id_cambio = p.id_cambio
        ) e ON true
        ORDER BY p.fecha_hora DESC, p.id_cambio DESC
      `),
      prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
        SELECT count(*)::int AS total
        FROM public.cambios_mercaderia c
        ${condicion}
      `),
    ],
    // RepeatableRead: las dos sentencias ven la misma foto aunque entre una devolucion nueva a mitad de camino
    { isolationLevel: "RepeatableRead", ...LIMITES_TRANSACCION_LECTURA },
  );

  return {
    filas: filas.map((fila) => ({
      idCambio: Number(fila.id_cambio),
      // El texto ya es un instante ISO en UTC: `new Date` lo lee sin corrimiento
      fechaHora: new Date(fila.fecha_hora_texto),
      estado: convertirEstado(fila.estado),
      idVentaOriginal: fila.id_venta_original === null ? null : Number(fila.id_venta_original),
      numeroComprobanteVentaOriginal: fila.numero_comprobante,
      cantidadRenglonesDevueltos: Number(fila.cantidad_renglones_devueltos),
      cantidadRenglonesEntregados: Number(fila.cantidad_renglones_entregados),
      hayRenglonCambio: fila.hay_renglon_cambio,
      hayRenglonReembolso: fila.hay_renglon_reembolso,
      valorDevueltoTotal: aDecimal(fila.valor_devuelto_texto),
      valorEntregadoTotal: aDecimal(fila.valor_entregado_texto),
      saldoNeto: aDecimal(fila.saldo_neto_texto),
      medioPago:
        fila.id_medio_pago === null || fila.nombre_medio_pago === null
          ? null
          : { idMedioPago: Number(fila.id_medio_pago), nombre: fila.nombre_medio_pago },
      vendedor: { idUsuario: Number(fila.id_usuario), nombre: fila.nombre_usuario },
    })),
    totalRegistros: Number(totales[0]?.total ?? 0),
  };
}

/** Convierte el texto del enum `estado_cambio` al tipo del dominio (la base solo admite ACTIVO y ANULADO). */
function convertirEstado(texto: string): EstadoDevolucion {
  return texto === "ANULADO" ? "ANULADO" : "ACTIVO";
}

// --- CONSULTA DE DETALLE ---

/** Lo unico que necesita la lectura del detalle de un cliente: correr SQL crudo. Lo cumplen el cliente global y el de una transaccion. */
type ClienteConsultaDetalle = Pick<typeof prisma, "$queryRaw">;

/** Renglon devuelto dentro del JSON de la sentencia del detalle: todo importe y cantidad viaja como texto. */
type JsonRenglonDevuelto = {
  orden: number;
  idProducto: number;
  nombreProducto: string;
  formatoVenta: string;
  cantidad: ValorNumerico;
  esBolsaAbierta: boolean;
  pesoDevuelto: ValorNumerico | null;
  resolucion: string;
  motivo: string | null;
  precioUnitario: ValorNumerico;
  valorProrrateado: ValorNumerico;
  idProductoStockIngresado: number;
  nombreProductoStockIngresado: string;
  cantidadStockIngresado: ValorNumerico;
};

/** Renglon entregado dentro del JSON de la sentencia del detalle. No incluye el costo congelado. */
type JsonRenglonEntregado = {
  orden: number;
  idProducto: number;
  nombreProducto: string;
  formatoVenta: string;
  cantidad: ValorNumerico;
  precioUnitario: ValorNumerico;
  subtotal: ValorNumerico;
};

/** Fila de la sentencia del detalle: el encabezado y los dos arreglos de renglones. */
type FilaSqlDetalleDevolucion = {
  id_cambio: number;
  fecha_hora_texto: string;
  estado: string;
  id_caja: number;
  id_venta_original: number | null;
  numero_comprobante: string | null;
  saldo_neto_texto: ValorNumerico;
  id_medio_pago: number | null;
  nombre_medio_pago: string | null;
  monto_recibido_texto: ValorNumerico | null;
  vuelto_texto: ValorNumerico | null;
  id_usuario: number;
  nombre_usuario: string;
  fecha_hora_anulacion_texto: string | null;
  motivo_anulacion: string | null;
  id_usuario_anulacion: number | null;
  nombre_usuario_anulacion: string | null;
  renglones_devueltos_json: unknown;
  renglones_entregados_json: unknown;
};

/**
 * Comprueba que una columna de `json_agg` haya llegado como arreglo. `$queryRaw` no valida tipos: si llegara como texto,
 * la respuesta saldria con el contrato roto y sin ningun error. El texto no se interpreta a proposito: taparia la causa.
 * @param valor Lo que entrego la base.
 * @param columna Nombre de la columna, para el mensaje.
 * @returns El mismo arreglo.
 * @throws {Error} Si no es un arreglo; termina en 500.
 */
function exigirArreglo<Elemento>(valor: unknown, columna: string): Elemento[] {
  if (!Array.isArray(valor)) {
    // El valor no va en el mensaje: solo que columna fallo y con que tipo llego
    throw new Error(`La columna "${columna}" del detalle de devolucion no llego como arreglo (llego ${typeof valor})`);
  }
  return valor as Elemento[];
}

/**
 * Lee una devolucion completa con UNA sola sentencia: el encabezado, el vendedor, el medio de pago, la venta, la
 * auditoria de anulacion y los dos tipos de renglones como arreglos JSON (`json_agg` con `ORDER BY orden` dentro).
 * Una sola sentencia ya es una foto consistente: no hace falta transaccion. Es solo lectura y sin bloqueos.
 * Sirve igual para los documentos nuevos y para los anteriores (estos ultimos por sus renglones rellenados).
 * Todo importe y cantidad dentro del JSON va con `::text` (un numero JSON pasaria por coma flotante). La sentencia NO
 * nombra `costo_unitario_congelado`: el costo no sale de la base, asi que el VENDEDOR nunca lo ve.
 * Los dos `JOIN` a `productos` de los renglones devueltos (el producto y el que recibio el stock) son internos a proposito:
 * `renglones_devueltos.id_producto` e `id_producto_stock_ingresado` son `NOT NULL` con clave foranea `ON DELETE RESTRICT`
 * (`schema.prisma`, modelo `RenglonDevuelto`), y el relleno copia `cambios_mercaderia.id_producto_stock_ingresado`, que tambien
 * es `NOT NULL`. Un renglon no puede quedar sin producto, asi que ningun `JOIN` interno lo hace desaparecer del detalle.
 * Recibe el cliente para poder correr dentro de una transaccion (la relectura de la anulacion ve lo que acaba de escribir);
 * sin cliente usa el de Prisma, que es lo que hace el detalle de solo lectura.
 * @param idCambio Id del documento.
 * @param cliente Cliente de consulta: el global (por omision) o el de una transaccion interactiva.
 * @returns El documento, o `null` si no existe (el service decide el 404).
 * @throws Los errores de Prisma, o un `Error` si una columna JSON no llega como arreglo (500).
 */
export async function buscarDetalleDevolucion(
  idCambio: number,
  cliente: ClienteConsultaDetalle = prisma,
): Promise<DevolucionConsultadaLeida | null> {
  const filas = await cliente.$queryRaw<FilaSqlDetalleDevolucion[]>(Prisma.sql`
    SELECT c.id_cambio,
           to_char(c.fecha_hora AT TIME ZONE 'UTC', ${FORMATO_INSTANTE_UTC}) AS fecha_hora_texto,
           c.estado::text AS estado,
           c.id_caja,
           c.id_venta_original,
           v.numero_comprobante,
           ${construirSqlSaldoNeto("c")} AS saldo_neto_texto,
           c.id_medio_pago,
           m.nombre AS nombre_medio_pago,
           c.monto_recibido::text AS monto_recibido_texto,
           c.vuelto::text AS vuelto_texto,
           c.id_usuario,
           u.nombre AS nombre_usuario,
           to_char(c.fecha_hora_anulacion AT TIME ZONE 'UTC', ${FORMATO_INSTANTE_UTC}) AS fecha_hora_anulacion_texto,
           c.motivo_anulacion,
           c.id_usuario_anulacion,
           ua.nombre AS nombre_usuario_anulacion,
           (
             SELECT COALESCE(json_agg(json_build_object(
                      'orden', r.orden,
                      'idProducto', r.id_producto,
                      'nombreProducto', p.nombre,
                      'formatoVenta', p.formato_venta::text,
                      'cantidad', r.cantidad::text,
                      'esBolsaAbierta', r.es_bolsa_abierta,
                      'pesoDevuelto', r.peso_devuelto::text,
                      'resolucion', r.resolucion::text,
                      'motivo', r.motivo,
                      'precioUnitario', r.precio_unitario::text,
                      'valorProrrateado', r.valor_prorrateado::text,
                      'idProductoStockIngresado', r.id_producto_stock_ingresado,
                      'nombreProductoStockIngresado', ps.nombre,
                      'cantidadStockIngresado', r.cantidad_stock_ingresado::text
                    ) ORDER BY r.orden), '[]'::json)
             FROM public.renglones_devueltos r
             JOIN public.productos p ON p.id_producto = r.id_producto
             JOIN public.productos ps ON ps.id_producto = r.id_producto_stock_ingresado
             WHERE r.id_cambio = c.id_cambio
           ) AS renglones_devueltos_json,
           (
             SELECT COALESCE(json_agg(json_build_object(
                      'orden', r.orden,
                      'idProducto', r.id_producto,
                      'nombreProducto', p.nombre,
                      'formatoVenta', p.formato_venta::text,
                      'cantidad', r.cantidad::text,
                      'precioUnitario', r.precio_unitario::text,
                      'subtotal', r.subtotal::text
                    ) ORDER BY r.orden), '[]'::json)
             FROM public.renglones_entregados r
             JOIN public.productos p ON p.id_producto = r.id_producto
             WHERE r.id_cambio = c.id_cambio
           ) AS renglones_entregados_json
    FROM public.cambios_mercaderia c
    JOIN public.usuarios u ON u.id_usuario = c.id_usuario
    LEFT JOIN public.usuarios ua ON ua.id_usuario = c.id_usuario_anulacion
    LEFT JOIN public.ventas v ON v.id_venta = c.id_venta_original
    LEFT JOIN public.medios_pago m ON m.id_medio_pago = c.id_medio_pago
    WHERE c.id_cambio = ${idCambio}
  `);
  const fila = filas[0];
  if (fila === undefined) {
    return null;
  }

  const devueltos = exigirArreglo<JsonRenglonDevuelto>(fila.renglones_devueltos_json, "renglones_devueltos_json");
  const entregados = exigirArreglo<JsonRenglonEntregado>(fila.renglones_entregados_json, "renglones_entregados_json");

  return {
    idCambio: Number(fila.id_cambio),
    fechaHora: new Date(fila.fecha_hora_texto),
    estado: convertirEstado(fila.estado),
    idCaja: Number(fila.id_caja),
    saldoNeto: aDecimal(fila.saldo_neto_texto),
    ventaOriginal:
      fila.id_venta_original === null
        ? null
        : { idVenta: Number(fila.id_venta_original), numeroComprobante: fila.numero_comprobante },
    medioPago:
      fila.id_medio_pago === null || fila.nombre_medio_pago === null
        ? null
        : { idMedioPago: Number(fila.id_medio_pago), nombre: fila.nombre_medio_pago },
    montoRecibido: fila.monto_recibido_texto === null ? null : aDecimal(fila.monto_recibido_texto),
    vuelto: fila.vuelto_texto === null ? null : aDecimal(fila.vuelto_texto),
    vendedor: { idUsuario: Number(fila.id_usuario), nombre: fila.nombre_usuario },
    // Solo se arma si estan las tres columnas: es lo que escribe una anulacion completa; cualquier otro caso es nulo
    anulacion:
      fila.fecha_hora_anulacion_texto === null ||
      fila.motivo_anulacion === null ||
      fila.id_usuario_anulacion === null ||
      fila.nombre_usuario_anulacion === null
        ? null
        : {
            fechaHora: new Date(fila.fecha_hora_anulacion_texto),
            usuario: { idUsuario: Number(fila.id_usuario_anulacion), nombre: fila.nombre_usuario_anulacion },
            motivo: fila.motivo_anulacion,
          },
    renglonesDevueltos: devueltos.map((renglon) => ({
      orden: Number(renglon.orden),
      idProducto: Number(renglon.idProducto),
      nombreProducto: renglon.nombreProducto,
      formatoVenta: convertirFormatoVenta(renglon.formatoVenta),
      cantidad: aDecimal(renglon.cantidad),
      esBolsaAbierta: renglon.esBolsaAbierta,
      pesoDevuelto: renglon.pesoDevuelto === null ? null : aDecimal(renglon.pesoDevuelto),
      resolucion: renglon.resolucion === "REEMBOLSO" ? "REEMBOLSO" : "CAMBIO",
      motivo: renglon.motivo,
      precioUnitario: aDecimal(renglon.precioUnitario),
      valorProrrateado: aDecimal(renglon.valorProrrateado),
      idProductoStockIngresado: Number(renglon.idProductoStockIngresado),
      nombreProductoStockIngresado: renglon.nombreProductoStockIngresado,
      cantidadStockIngresado: aDecimal(renglon.cantidadStockIngresado),
    })),
    renglonesEntregados: entregados.map((renglon) => ({
      orden: Number(renglon.orden),
      idProducto: Number(renglon.idProducto),
      nombreProducto: renglon.nombreProducto,
      formatoVenta: convertirFormatoVenta(renglon.formatoVenta),
      cantidad: aDecimal(renglon.cantidad),
      precioUnitario: aDecimal(renglon.precioUnitario),
      subtotal: aDecimal(renglon.subtotal),
    })),
  };
}

// --- ANULACION DE DEVOLUCION ---

/** Evaluacion que inyecta el service; recibe el documento leido y si hay caja abierta, y devuelve la decision o lanza el error de negocio. */
type EvaluarAnulacionDevolucion = (
  documento: DevolucionAnulable | null,
  hayCajaAbierta: boolean,
) => DecisionAnulacionDevolucion;

/** Verificacion de stock que inyecta el service; lanza el 409 si la reversion dejaria algun stock negativo. */
type VerificarStockParaRevertir = (
  movimientos: ReadonlyArray<MovimientoDeStock>,
  stocks: ReadonlyArray<StockDeProducto>,
) => void;

/** Fila de la lectura con bloqueo del documento a anular (nombres de columna de la base; los NUMERIC van como texto). */
type FilaDocumentoAnulable = {
  id_cambio: number;
  estado: string;
  con_renglones: boolean;
  fecha_hora_texto: string;
  saldo_neto_texto: ValorNumerico;
  hay_caja_abierta: boolean;
  estado_usuario: string | null;
  renglones_devueltos_json: unknown;
  renglones_entregados_json: unknown;
};

/** Lo que ingreso al stock por un renglon devuelto, dentro del JSON de la lectura del documento. */
type JsonIngresoAlStock = { idProductoStockIngresado: number; cantidadStockIngresado: ValorNumerico };

/** Lo que salio del stock por un renglon entregado, dentro del JSON de la lectura del documento. */
type JsonEgresoDelStock = { idProducto: number; cantidad: ValorNumerico };

/** Fila del stock de un producto bloqueado. */
type FilaStockDeProducto = { id_producto: number; nombre: string; stock_fisico: ValorNumerico };

/**
 * Anula una devolucion con renglones y revierte su stock en una unica transaccion.
 * Es la unica capa del modulo que toca Prisma en esta accion. Si algo falla (documento, plazo, caja, stock, BD) se revierte
 * todo: no queda el documento anulado con el stock a medio revertir ni stock revertido sin anular.
 * Usa el nivel de aislamiento predeterminado (READ COMMITTED) a proposito: ante dos anulaciones simultaneas del mismo
 * documento, la segunda espera el bloqueo de fila de la primera y luego ve el documento ya ANULADO (409 `CAMBIO_YA_ANULADO`),
 * sin error de serializacion.
 * Baja logica: no se borra ni se edita ningun renglon, y NO se escriben movimientos de stock (el alta tampoco los escribio)
 * ni contramovimientos de caja: la caja suma los documentos ACTIVOS, asi que pasar a ANULADO es la reversion.
 * La auditoria (fecha, usuario y motivo) se escribe en el mismo UPDATE que el estado.
 *
 * Sentencias que se piden a la base, fijas sin importar cuantos renglones haya (cada viaje cuesta unos 250 a 300 ms):
 * 1 bloqueo y lectura del documento (con sus renglones, la caja y el estado del usuario), 2 bloqueo y lectura del stock de
 * los productos con movimiento, 3 UPDATE condicionado del documento, 4 UPDATE del stock de todos los productos, 5 relectura;
 * mas el BEGIN y el COMMIT: 7 viajes. Sin movimientos de stock (neto de stock cero en todos los productos) se omiten la 2 y
 * la 4. Dentro del bucle de renglones no hay ninguna consulta.
 *
 * Orden de bloqueos: primero el documento y despues los productos por `idProducto` ascendente; NO se bloquea la venta.
 * El alta de devoluciones toma venta y despues productos y nunca espera un documento ya existente; la anulacion de una venta
 * toma la venta y despues los productos y solo cuenta documentos sin bloquearlos; las rutas viejas toman venta o documento y
 * despues productos. Todas respetan el orden venta, documento, productos, asi que no hay ciclos. Bloquear tambien la venta
 * solo serializaria cada anulacion con cualquier otra operacion del ticket sin ganar seguridad: las intercalaciones con el alta
 * (que ve de menos lo devolvible hasta que esta confirme) y con la anulacion de la venta (que da 409 `VENTA_CON_CAMBIOS` mientras
 * el documento siga ACTIVO) son conservadoras.
 * Si la espera agota los limites de la transaccion (`P2028`) o hay un conflicto de escritura (`P2034`), no se guardo nada y
 * se responde 409 `DEVOLUCION_SIMULTANEA` en vez de un 500.
 * @param input Parametro de ruta, motivo validado y usuario del token.
 * @param evaluar Evaluacion de negocio, ejecutada dentro de la transaccion con el documento recien leido y bloqueado.
 * @param verificarStock Verificacion del stock ya bloqueado: lanza el 409 si la reversion lo dejaria negativo.
 * @returns El documento releido (el mismo detalle de la consulta, ya ANULADO y con su anulacion completa).
 * @throws {ErrorNegocioDevolucion} Las de la evaluacion (404, 409, 403, 409), el stock que no alcanza para revertir (409), una
 * anulacion simultanea que gano antes (409) o la espera vencida (409). Se lanza como objeto puro, no como Error.
 * @throws {ErrorNegocio} Con el documento existente: usuario inexistente (404) o inactivo (400), igual que en el alta.
 * Con el documento inexistente no se valida el usuario y manda el 404 del documento.
 */
export async function anularDevolucionAtomica(
  input: AnularDevolucionInput,
  evaluar: EvaluarAnulacionDevolucion,
  verificarStock: VerificarStockParaRevertir,
): Promise<DevolucionConsultadaLeida> {
  try {
    return await prisma.$transaction(async (transaccion) => {
      // --- BLOQUEO, LECTURA Y EVALUACION ---
      const lectura = await bloquearYLeerDocumentoAnulable(transaccion, input.idCambio, input.idUsuario);
      // Con documento existente: usuario inexistente da 404 e inactivo da 400, igual que en el alta.
      // Sin documento no hay fila que traiga el estado del usuario, asi que no se valida y manda el 404 del documento
      if (lectura.documento !== null) {
        validarUsuarioActivo(input.idUsuario, lectura.estadoUsuario);
      }
      const decision = evaluar(lectura.documento, lectura.hayCajaAbierta);

      // --- STOCK BLOQUEADO Y VERIFICADO ---
      // Despues del documento y por id ascendente (ver el orden de bloqueos arriba); solo los productos que se van a tocar
      const stocks = await bloquearYLeerStockDeProductos(
        transaccion,
        decision.movimientosStock.map((movimiento) => movimiento.idProducto),
      );
      verificarStock(decision.movimientosStock, stocks);

      // --- CAMBIO DE ESTADO CONDICIONADO ---
      // El estado y el plazo se exigen en el where del UPDATE y no en un if despues del SELECT, como en la anulacion de cambios.
      // La fila ya esta bloqueada por esta transaccion, asi que `count` solo puede ser 0 si el documento cambio de estado
      // fuera de este camino: se aborta con 409 y el rollback deshace todo.
      const actualizados = await transaccion.cambioMercaderia.updateMany({
        where: {
          idCambio: input.idCambio,
          estado: "ACTIVO",
          conRenglones: true,
          fechaHora: { gte: decision.limiteVentana },
        },
        // La auditoria va en el mismo UPDATE que el estado: o se anula con su quien, cuando y por que, o no se escribe nada.
        // Quien anula sale del token (input.idUsuario), no del vendedor original de la devolucion.
        data: {
          estado: "ANULADO",
          fechaHoraAnulacion: decision.fechaHoraAnulacion,
          idUsuarioAnulacion: input.idUsuario,
          motivoAnulacion: input.motivo,
        },
      });
      if (actualizados.count !== 1) {
        throw crearErrorDevolucionYaAnulada(input.idCambio);
      }

      // --- REVERSION DE STOCK ---
      // Va DESPUES de verificar el count: solo la transaccion que gano la transicion revierte, asi el stock se mueve una sola vez
      await aplicarReversionDeStock(transaccion, decision.movimientosStock);

      // --- RELECTURA ---
      // Dentro de la misma transaccion: ve lo que se acaba de escribir y nada puede cambiarlo antes de responder
      const detalle = await buscarDetalleDevolucion(input.idCambio, transaccion);
      if (detalle === null) {
        // Inalcanzable: el documento existe y esta transaccion lo acaba de actualizar. El error revierte todo y sube a Express como 500
        throw new Error(`No se pudo releer la devolucion ${input.idCambio} recien anulada`);
      }
      return detalle;
    }, LIMITES_TRANSACCION_DEVOLUCION);
  } catch (errorCapturado) {
    if (esEsperaDeTransaccionVencida(errorCapturado)) {
      throw crearErrorDevolucionSimultanea();
    }
    throw errorCapturado;
  }
}

/**
 * Bloquea la fila del documento (`FOR UPDATE`) y lo lee, junto con sus renglones, si hay alguna caja abierta y el estado del
 * usuario del token, todo en UNA sentencia (los renglones, la caja y el usuario son subconsultas: no suman viajes).
 * El bloqueo se toma antes de leer el estado: una anulacion simultanea queda esperando y, al liberarse, esta lectura ya ve
 * el documento ANULADO. Si no existe el documento no devuelve ninguna fila y el service responde el 404.
 * Los NUMERIC salen con `::text`; el instante sale en UTC con `to_char` a milisegundos, y como el limite del plazo es un
 * numero entero de milisegundos, comparar el texto truncado da lo mismo que comparar la columna.
 * El saldo neto sale de `construirSqlSaldoNeto`, la misma definicion que usan los lectores.
 */
async function bloquearYLeerDocumentoAnulable(
  transaccion: ClienteTransaccion,
  idCambio: number,
  idUsuario: number,
): Promise<{ documento: DevolucionAnulable | null; hayCajaAbierta: boolean; estadoUsuario: string | null }> {
  const filas = await transaccion.$queryRaw<FilaDocumentoAnulable[]>(Prisma.sql`
    SELECT c.id_cambio,
           c.estado::text AS estado,
           c.con_renglones,
           to_char(c.fecha_hora AT TIME ZONE 'UTC', ${FORMATO_INSTANTE_UTC}) AS fecha_hora_texto,
           ${construirSqlSaldoNeto("c")} AS saldo_neto_texto,
           EXISTS (SELECT 1 FROM public.sesiones_caja s WHERE s.estado = 'ABIERTA') AS hay_caja_abierta,
           (SELECT u.estado::text FROM public.usuarios u WHERE u.id_usuario = ${idUsuario}) AS estado_usuario,
           (
             SELECT COALESCE(json_agg(json_build_object(
                      'idProductoStockIngresado', r.id_producto_stock_ingresado,
                      'cantidadStockIngresado', r.cantidad_stock_ingresado::text
                    ) ORDER BY r.orden), '[]'::json)
             FROM public.renglones_devueltos r
             WHERE r.id_cambio = c.id_cambio
           ) AS renglones_devueltos_json,
           (
             SELECT COALESCE(json_agg(json_build_object(
                      'idProducto', r.id_producto,
                      'cantidad', r.cantidad::text
                    ) ORDER BY r.orden), '[]'::json)
             FROM public.renglones_entregados r
             WHERE r.id_cambio = c.id_cambio
           ) AS renglones_entregados_json
    FROM public.cambios_mercaderia c
    WHERE c.id_cambio = ${idCambio}
    FOR UPDATE OF c
  `);
  const fila = filas[0];
  if (fila === undefined) {
    return { documento: null, hayCajaAbierta: false, estadoUsuario: null };
  }

  const devueltos = exigirArreglo<JsonIngresoAlStock>(fila.renglones_devueltos_json, "renglones_devueltos_json");
  const entregados = exigirArreglo<JsonEgresoDelStock>(fila.renglones_entregados_json, "renglones_entregados_json");
  return {
    hayCajaAbierta: fila.hay_caja_abierta,
    estadoUsuario: fila.estado_usuario,
    documento: {
      idCambio: Number(fila.id_cambio),
      estado: convertirEstado(fila.estado),
      conRenglones: fila.con_renglones,
      fechaHora: new Date(fila.fecha_hora_texto),
      saldoNeto: aDecimal(fila.saldo_neto_texto),
      renglonesDevueltos: devueltos.map((renglon) => ({
        idProductoStockIngresado: Number(renglon.idProductoStockIngresado),
        cantidadStockIngresado: aDecimal(renglon.cantidadStockIngresado),
      })),
      renglonesEntregados: entregados.map((renglon) => ({
        idProducto: Number(renglon.idProducto),
        cantidad: aDecimal(renglon.cantidad),
      })),
    },
  };
}

/**
 * Bloquea y lee, en una sola sentencia, el stock de los productos que la reversion va a tocar, en orden ascendente de
 * `id_producto`: dos documentos simultaneos que comparten productos toman las filas en el mismo orden y no se traban entre si.
 * Usa `FOR NO KEY UPDATE` por el mismo motivo que el alta: lo unico que se escribe es `stock_fisico`, que no es clave.
 * Sin productos no consulta nada.
 */
async function bloquearYLeerStockDeProductos(
  transaccion: ClienteTransaccion,
  idsProductos: number[],
): Promise<StockDeProducto[]> {
  if (idsProductos.length === 0) {
    return [];
  }
  const filas = await transaccion.$queryRaw<FilaStockDeProducto[]>(Prisma.sql`
    SELECT p.id_producto, p.nombre, p.stock_fisico::text AS stock_fisico
    FROM public.productos p
    WHERE p.id_producto IN (${Prisma.join(idsProductos)})
    ORDER BY p.id_producto
    FOR NO KEY UPDATE OF p
  `);
  return filas.map((fila) => ({
    idProducto: Number(fila.id_producto),
    nombre: fila.nombre,
    stockFisico: aDecimal(fila.stock_fisico),
  }));
}

/**
 * Aplica la reversion de stock en una sola sentencia (un viaje, sin importar cuantos productos). Las filas ya estan
 * bloqueadas por `bloquearYLeerStockDeProductos`, asi que el orden dentro del UPDATE no puede generar deadlocks. La guarda
 * `stock + delta >= 0` es la ultima barrera (la verificacion ya la hizo con el stock bloqueado): si no actualiza todas las
 * filas, se aborta con 409 y el rollback deshace tambien el cambio de estado.
 * Copia la sentencia de `aplicarMovimientosDeStock` del alta, que no se toca; su unificacion es deuda registrada.
 */
async function aplicarReversionDeStock(
  transaccion: ClienteTransaccion,
  movimientos: ReadonlyArray<MovimientoDeStock>,
): Promise<void> {
  if (movimientos.length === 0) {
    return;
  }
  const valores = movimientos.map(
    (movimiento) => Prisma.sql`(${movimiento.idProducto}::integer, ${movimiento.delta.toFixed(3)}::numeric)`,
  );
  const actualizados = await transaccion.$executeRaw(Prisma.sql`
    UPDATE public.productos AS producto
    SET stock_fisico = producto.stock_fisico + valores.delta
    FROM (VALUES ${Prisma.join(valores)}) AS valores (id_producto, delta)
    WHERE producto.id_producto = valores.id_producto
      AND producto.stock_fisico + valores.delta >= 0
  `);
  if (actualizados !== movimientos.length) {
    throw crearErrorStockInsuficienteParaRevertirDevolucion();
  }
}
