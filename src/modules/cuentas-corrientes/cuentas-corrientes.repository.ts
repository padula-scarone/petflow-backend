import { Prisma } from "../../generated/prisma/client.js";
import { convertirFechaHorarioEntrega, SELECCION_DATOS_ENVIO_VENTA } from "../../shared/datos-envio-venta.js";
import { aDecimal, Decimal } from "../../shared/decimal.js";
import { fechaCalendarioATexto } from "../../shared/fecha-calendario.js";
import { formatearNumeroPago } from "../../shared/numeracion-comprobantes.js";
import { convertirRenglonCobroLeido, SELECCION_RENGLON_COBRO } from "../../shared/pagos-fiado.js";
import { prisma } from "../../shared/prisma.js";
import {
  ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS,
  esErrorDeBloqueoSimultaneo,
  TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS,
} from "../../shared/transaccion-bloqueo-venta.js";
import { construirCondicionCambiosActivos } from "../cambios-mercaderia/cambios-mercaderia.repository.js";
import { crearErrorNegocio } from "../ventas/ventas.errors.js";
import {
  crearErrorCobroSimultaneo,
  crearErrorFiadoNoPendiente,
  crearErrorSinCajaParaCobrar,
} from "./cuentas-corrientes.errors.js";
import type {
  AnularCobroInput,
  CampoOrdenCuentasCorrientes,
  CobroAnulable,
  CobroAnuladoPersistido,
  CobroCalculado,
  CobroLeido,
  CobroRegistrado,
  DecisionAnulacionCobro,
  EstadoCuentaLeido,
  FilaCuentaCorriente,
  FiadoConPagosLeido,
  FiadoLeido,
  FiltroCuentasCorrientes,
  FiltroProximoPago,
  LecturaAnulacionCobro,
  LecturaCobro,
  OrdenCuentasCorrientes,
  PaginaCobrosDeudorLeida,
  PaginaCuentasCorrientes,
  PaginaFiadosSaldadosLeida,
  RegistrarCobroInput,
  SentidoOrdenCuentasCorrientes,
} from "./cuentas-corrientes.types.js";

// --- CONSTANTES ---

/**
 * Columnas de un fiado que se leen para calcular lo que falta pagar: las comparten el estado de cuenta y el cobro,
 * para que ambos lean (y por lo tanto calculen) exactamente lo mismo. Los cobros ya aplicados van en el mismo `select`.
 * Solo trae los renglones ACTIVO: un renglon anulado ya no cuenta como pagado, asi que `yaPagado`, la falta y el saldo
 * salen de lo vigente sin que cada calculo tenga que acordarse de filtrar.
 */
const SELECCION_FIADO = {
  idVenta: true,
  numeroComprobante: true,
  fechaHora: true,
  fechaEstimadaPago: true,
  subtotalBruto: true,
  descuentoManual: true,
  detallesCobroDeudor: { where: { estado: "ACTIVO" }, select: { monto: true } },
} satisfies Prisma.VentaSelect;

/** Fila de venta leida con `SELECCION_FIADO`. */
type FiadoLeidoDePrisma = Prisma.VentaGetPayload<{ select: typeof SELECCION_FIADO }>;

/**
 * Lo mismo que `SELECCION_FIADO`, pero cada cobro trae ademas su id, su recibo, su fecha, su estado, su auditoria y los medios
 * con que se pago (`SELECCION_RENGLON_COBRO`): solo lo usa el estado de cuenta, que los muestra. Es una seleccion aparte
 * (y no se amplia la compartida) para que el cobro, que lee los fiados bloqueados, no cargue joins que no necesita.
 * A PROPOSITO trae los renglones de TODOS los estados (los anulados se muestran con su auditoria): quien calcula `yaPagado`,
 * la falta y el saldo (`convertirFiadoConPagosLeido`) suma solo los ACTIVO. Los cobros van ordenados por fecha ascendente con
 * desempate por id: `monto` es lo aplicado a ESTE fiado (`detalles_cobro_deudor`).
 * Suma ademas los datos de envio de la venta (`SELECCION_DATOS_ENVIO_VENTA`), que el estado de cuenta muestra y el cobro no usa.
 */
const SELECCION_FIADO_CON_PAGOS = {
  ...SELECCION_FIADO,
  ...SELECCION_DATOS_ENVIO_VENTA,
  detallesCobroDeudor: {
    orderBy: [{ cobro: { fechaHora: "asc" } }, { idCobroDeudor: "asc" }],
    select: SELECCION_RENGLON_COBRO,
  },
} satisfies Prisma.VentaSelect;

/** Fila de venta leida con `SELECCION_FIADO_CON_PAGOS`. */
type FiadoConPagosDePrisma = Prisma.VentaGetPayload<{ select: typeof SELECCION_FIADO_CON_PAGOS }>;

/**
 * Tiempo maximo de la transaccion del cobro, en milisegundos (el predeterminado de Prisma, escrito a proposito).
 * Incluye la espera del bloqueo de los fiados: si otro cobro los retiene mas que esto, la transaccion se aborta
 * y el cobro responde 409 `COBRO_SIMULTANEO` sin haber guardado nada.
 */
const TIEMPO_MAXIMO_TRANSACCION_COBRO_MS = 5000;

/**
 * Tiempo maximo de la transaccion del listado de cobros de un deudor, en milisegundos. Son 8 sentencias en serie (con `BEGIN` y
 * `COMMIT`): a unos 240 a 300 ms por viaje rondan los 2 s, y con latencia alta los 5 s predeterminados de Prisma ya dieron 500
 * (`P2028`) en otras lecturas del proyecto. No bloquea filas: un limite largo solo retiene la conexion.
 */
const TIEMPO_MAXIMO_TRANSACCION_COBROS_DEUDOR_MS = 15_000;

/**
 * Cuanto espera el listado de cobros una conexion libre para empezar (`maxWait`), en milisegundos. Es mas que los 2 s
 * predeterminados porque abrir una conexion fria contra Supabase ya consume cerca de 1,2 s.
 */
const ESPERA_MAXIMA_TRANSACCION_COBROS_DEUDOR_MS = 10_000;

/** Columnas que se leen de un deudor: las cuatro que devuelve la API. Copia local de la de `deudores.repository.ts` (deuda técnica: duplicación mínima). */
const SELECCION_DEUDOR = {
  idDeudor: true,
  nombreCompleto: true,
  telefono: true,
  dni: true,
} satisfies Prisma.DeudorSelect;

/** Carácter de escape del `LIKE` de la búsqueda de texto. Se eligió `!` (y no `\`) para no mezclar escapes de JavaScript y de SQL. */
const CARACTER_ESCAPE_LIKE = "!";

// --- TIPOS DEL REPOSITORIO ---

/**
 * Fila cruda del listado, con los nombres físicos de las columnas. Los `numeric` salen como texto, los conteos como entero
 * y las fechas como texto (ver `SQL_SALDOS_POR_DEUDOR` y `buscarPaginaCuentasCorrientes`).
 */
type FilaSqlCuentaCorriente = {
  id_deudor: number;
  nombre_completo: string;
  dni: string;
  saldo_texto: string;
  cantidad_fiados_pendientes: number;
  /** Instante UTC en ISO 8601 (`AAAA-MM-DDTHH:MI:SS.mmmZ`); nulo si no hay fiados pendientes. */
  fiado_desde_texto: string | null;
  /** `AAAA-MM-DD`; nulo si ningún fiado pendiente tiene fecha estimada. */
  proxima_fecha_estimada_pago_texto: string | null;
};

/** Fila cruda del conteo del listado. */
type FilaSqlTotal = {
  total: number;
};

// --- SQL CRUDO: SALDO POR DEUDOR ---

/**
 * Escapa los caracteres que `LIKE` interpreta como comodines (`%` y `_`) y el propio carácter de escape,
 * para que el texto buscado se compare de forma literal. A diferencia de `textoCliente` del historial y de la búsqueda de
 * deudores (donde `%` y `_` siguen siendo comodines, deuda registrada), acá "%" busca un "%" de verdad.
 */
function escaparComodinesLike(texto: string): string {
  return texto.replace(/[!%_]/g, `${CARACTER_ESCAPE_LIKE}$&`);
}

/**
 * SQL común del listado: calcula el saldo de cada deudor. Lo comparten la consulta de la página y la del total,
 * para que el total sea coherente con la lista.
 *
 * ATENCIÓN (SQL crudo): los nombres de tablas y columnas están escritos a mano (`ventas`, `deudores`, `detalles_cobro_deudor`,
 * `estado`, `id_deudor`, etc.). TypeScript NO los valida: si una columna cambia en la base, esto falla recién al ejecutarse.
 * Reglas para todo SQL crudo del proyecto: siempre `Prisma.sql` (los valores van como parámetros, nunca concatenados),
 * `::text` en los `numeric` (llegan exactos y se convierten con `aDecimal`) y `::int` en los conteos (si no, llegan como `bigint`).
 *
 * El importe adeudado (`subtotal_bruto - descuento_manual`) repite en SQL la regla de `calcularImporteAdeudado`
 * (`shared/importe-adeudado.ts`), que usa el estado de cuenta. Si cambia una, hay que cambiar la otra.
 * La resta se hace por fiado (y no sobre sumas) para que un fiado con varios cobros no cuente dos veces su importe.
 *
 * Solo cuentan los fiados: ventas `PENDIENTE_PAGO` con deudor. `yaPagado` es la suma de `detalles_cobro_deudor.monto` de los
 * renglones ACTIVO. Ese filtro va en el `ON` del `LEFT JOIN` y NO en el `WHERE`: en el `WHERE` descartaria las filas de los
 * fiados que no tienen ningun renglon activo (NULL no cumple `estado = 'ACTIVO'`) y esos fiados desaparecerian del saldo.
 * Las dos fechas del listado salen de los mismos fiados pendientes: `fiado_desde` es la `fecha_hora` más antigua y
 * `proxima_fecha_estimada_pago` la `fecha_estimada_pago` más temprana (incluye las ya vencidas). `MIN` ignora los nulos,
 * así que valen `NULL` si el deudor no tiene fiados pendientes o si ninguno tiene fecha estimada.
 * Deja definida la tabla `cuentas` (un deudor por fila, con saldo 0 si no tiene fiados pendientes).
 */
const SQL_SALDOS_POR_DEUDOR = Prisma.sql`
  WITH faltas AS (
    SELECT v.id_deudor,
           v.fecha_hora,
           v.fecha_estimada_pago,
           (v.subtotal_bruto - v.descuento_manual) - COALESCE(SUM(d.monto), 0) AS falta
    FROM ventas v
    LEFT JOIN detalles_cobro_deudor d ON d.id_venta = v.id_venta AND d.estado = 'ACTIVO'
    WHERE v.estado = 'PENDIENTE_PAGO' AND v.id_deudor IS NOT NULL
    GROUP BY v.id_venta, v.id_deudor, v.fecha_hora, v.fecha_estimada_pago, v.subtotal_bruto, v.descuento_manual
  ),
  saldos AS (
    SELECT id_deudor,
           SUM(falta) AS saldo,
           COUNT(*) AS cantidad_fiados_pendientes,
           MIN(fecha_hora) AS fiado_desde,
           MIN(fecha_estimada_pago) AS proxima_fecha_estimada_pago
    FROM faltas
    GROUP BY id_deudor
  ),
  cuentas AS (
    SELECT de.id_deudor,
           de.nombre_completo,
           de.dni,
           COALESCE(s.saldo, 0) AS saldo,
           COALESCE(s.cantidad_fiados_pendientes, 0) AS cantidad_fiados_pendientes,
           s.fiado_desde,
           s.proxima_fecha_estimada_pago
    FROM deudores de
    LEFT JOIN saldos s ON s.id_deudor = de.id_deudor
  )
`;

// --- SQL CRUDO: ORDEN DEL LISTADO ---

/**
 * Orden de siempre del listado: saldo descendente, desempate por nombre y luego por id ascendentes.
 * Se usa cuando el cliente no pide `ordenarPor`.
 */
const SQL_ORDEN_PREDETERMINADO = Prisma.sql`ORDER BY saldo DESC, nombre_completo ASC, id_deudor ASC`;

/**
 * Columna de la tabla `cuentas` por la que ordena cada valor de `ordenarPor`. Mapa cerrado y tipado (`Record` exige una entrada
 * por cada valor del enumerado): el SQL sale de estas constantes y NUNCA del texto recibido, así no hay inyección posible.
 * Cada nombre es una columna de `cuentas`, no un alias de salida: con `saldo` se ordena el `numeric` (no el texto `saldo_texto`)
 * y las fechas se ordenan como fecha (no como el texto `*_texto`). `nombre_completo` y `cantidad_fiados_pendientes` coinciden
 * con su alias de salida, pero ese alias tiene el mismo valor y tipo comparable, así que el orden es el mismo.
 */
const SQL_COLUMNA_ORDEN: Record<CampoOrdenCuentasCorrientes, Prisma.Sql> = {
  nombre: Prisma.sql`nombre_completo`,
  fiadosPendientes: Prisma.sql`cantidad_fiados_pendientes`,
  saldo: Prisma.sql`saldo`,
  fechaFiado: Prisma.sql`fiado_desde`,
  proximoPago: Prisma.sql`proxima_fecha_estimada_pago`,
};

/** Sentido del orden como fragmento fijo de SQL (mismo criterio que `SQL_COLUMNA_ORDEN`). */
const SQL_SENTIDO_ORDEN: Record<SentidoOrdenCuentasCorrientes, Prisma.Sql> = {
  asc: Prisma.sql`ASC`,
  desc: Prisma.sql`DESC`,
};

/**
 * Arma el `ORDER BY` del listado. Siempre termina en desempates fijos (nombre y luego id ascendentes): sin ellos la paginación
 * podría repetir o saltarse filas que empatan en la columna elegida.
 * `NULLS LAST` va explícito porque PostgreSQL pone los nulos PRIMERO en `DESC`: así los nulos (deudores sin fiados pendientes o
 * sin fecha estimada) quedan siempre al final, sea cual sea el sentido. Para `nombre` no hace falta: `nombre_completo` nunca es nulo.
 * @param orden Orden pedido, o `undefined` para el orden de siempre.
 */
function construirOrden(orden: OrdenCuentasCorrientes | undefined): Prisma.Sql {
  if (orden === undefined) {
    return SQL_ORDEN_PREDETERMINADO;
  }
  const columna = SQL_COLUMNA_ORDEN[orden.campo];
  const sentido = SQL_SENTIDO_ORDEN[orden.sentido];

  if (orden.campo === "nombre") {
    // Dos deudores con el mismo nombre se desempatan por id, que es único
    return Prisma.sql`ORDER BY ${columna} ${sentido}, id_deudor ASC`;
  }
  return Prisma.sql`ORDER BY ${columna} ${sentido} NULLS LAST, nombre_completo ASC, id_deudor ASC`;
}

/**
 * Arma la condición del filtro `proximoPago` sobre la tabla `cuentas`. Se compara contra `proxima_fecha_estimada_pago`
 * (la fecha estimada más temprana entre los fiados pendientes, incluidas las vencidas). Las fechas ya vienen resueltas por el
 * service (aquí no hay "hoy" ni "semana") y van como parámetros con `::date`; el SQL sale solo de estos fragmentos fijos.
 * Todas las variantes exigen al menos un fiado pendiente: sin eso la fecha es nula y `sinFecha` incluiría a todos los
 * deudores sin deuda (que tampoco tienen fecha), cuando solo debe traer a los que sí deben pero no tienen fecha.
 * Un `ELSE` imposible no hace falta: `FiltroProximoPago` es una unión cerrada y TypeScript verifica que se cubran todas.
 */
function construirCondicionProximoPago(filtro: FiltroProximoPago): Prisma.Sql {
  const conFiadosPendientes = Prisma.sql`cantidad_fiados_pendientes > 0`;
  switch (filtro.tipo) {
    case "hoy":
    case "estaSemana":
      return Prisma.sql`${conFiadosPendientes} AND proxima_fecha_estimada_pago BETWEEN ${filtro.fechaDesde}::date AND ${filtro.fechaHasta}::date`;
    case "vencidos":
      return Prisma.sql`${conFiadosPendientes} AND proxima_fecha_estimada_pago < ${filtro.fechaAntesDe}::date`;
    case "sinFecha":
      return Prisma.sql`${conFiadosPendientes} AND proxima_fecha_estimada_pago IS NULL`;
  }
}

/**
 * Arma el `WHERE` del listado sobre la tabla `cuentas` de `SQL_SALDOS_POR_DEUDOR`: el filtro de saldo, el de texto y el de próximo pago.
 * Lo usan la consulta de la página y la del total, por eso los dos filtran igual.
 * Los valores van como parámetros de `Prisma.sql`; el texto solo se arma en el patrón, con sus comodines escapados.
 */
function construirCondicionCuentas(filtro: FiltroCuentasCorrientes): Prisma.Sql {
  const condiciones: Prisma.Sql[] = [];

  // Por defecto solo los que deben. Con `incluirSinDeuda` no se filtra por saldo
  if (!filtro.incluirSinDeuda) {
    condiciones.push(Prisma.sql`saldo > 0`);
  }
  // Con `proximoPago` solo cuentan los deudores con fiados pendientes, sea cual sea `incluirSinDeuda` (lo exige la propia condición)
  if (filtro.proximoPago !== undefined) {
    condiciones.push(construirCondicionProximoPago(filtro.proximoPago));
  }
  // Nombre o DNI, parcial y sin distinguir mayúsculas (ILIKE), con los comodines del texto escapados
  if (filtro.texto !== undefined) {
    const patron = `%${escaparComodinesLike(filtro.texto)}%`;
    condiciones.push(Prisma.sql`(nombre_completo ILIKE ${patron} ESCAPE '!' OR dni ILIKE ${patron} ESCAPE '!')`);
  }

  return condiciones.length > 0 ? Prisma.sql`WHERE ${Prisma.join(condiciones, " AND ")}` : Prisma.empty;
}

// --- LISTADO DE DEUDORES CON SALDO ---

/**
 * Busca una página de deudores con su saldo y el total que cumple el filtro.
 * El filtro de saldo, el orden y la paginación se resuelven en la base (SQL crudo): Prisma no puede filtrar ni ordenar
 * por un saldo calculado con una suma de otra tabla, y cargar todos los deudores en memoria no escala.
 * Orden: el pedido en `filtro.orden` (ver `construirOrden`) o, sin él, saldo descendente (sobre el `numeric`, no sobre el texto),
 * desempate por nombre ascendente y luego por id ascendente; sin desempate la paginación podría repetir o saltarse filas.
 * El orden alfabético depende de la intercalación de la base.
 * Las fechas (`fiado_desde` y `proxima_fecha_estimada_pago`) salen como texto armado por la base con `to_char`: así no dependen
 * de cómo el adaptador devuelve `timestamptz` y `date` (la regla de siempre para los tipos que no son texto ni entero).
 * La página y el total salen de una transacción `RepeatableRead` (la misma foto de la base). El total es una consulta aparte
 * y no `COUNT(*) OVER()`: con una página fuera de rango no hay filas y el total saldría 0.
 * @param filtro Filtro ya traducido.
 * @param desplazamiento Cantidad de filas a saltar.
 * @param cantidadPorPagina Cantidad máxima de filas a devolver.
 */
export async function buscarPaginaCuentasCorrientes(
  filtro: FiltroCuentasCorrientes,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaCuentasCorrientes> {
  const condicion = construirCondicionCuentas(filtro);
  const orden = construirOrden(filtro.orden);

  const [filas, totales] = await prisma.$transaction(
    [
      // Los alias de salida de las columnas `numeric` y de fecha (`saldo_texto`, `fiado_desde_texto` y
      // `proxima_fecha_estimada_pago_texto`) son distintos del nombre de la columna por la que se ordena: en un ORDER BY un
      // nombre que coincide con una columna de salida se interpreta como esa columna; con `saldo` ordenaría el texto
      // ("9.00" después de "10.00") en lugar del numérico. El instante sale en UTC y con el formato de `Date.toISOString()`
      prisma.$queryRaw<FilaSqlCuentaCorriente[]>`
        ${SQL_SALDOS_POR_DEUDOR}
        SELECT id_deudor,
               nombre_completo,
               dni,
               saldo::text AS saldo_texto,
               cantidad_fiados_pendientes::int AS cantidad_fiados_pendientes,
               to_char(fiado_desde AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS fiado_desde_texto,
               to_char(proxima_fecha_estimada_pago, 'YYYY-MM-DD') AS proxima_fecha_estimada_pago_texto
        FROM cuentas
        ${condicion}
        ${orden}
        LIMIT ${cantidadPorPagina} OFFSET ${desplazamiento}
      `,
      prisma.$queryRaw<FilaSqlTotal[]>`
        ${SQL_SALDOS_POR_DEUDOR}
        SELECT COUNT(*)::int AS total FROM cuentas
        ${condicion}
      `,
    ],
    { isolationLevel: "RepeatableRead" },
  );

  return {
    filas: filas.map(
      (fila): FilaCuentaCorriente => ({
        idDeudor: fila.id_deudor,
        nombreCompleto: fila.nombre_completo,
        dni: fila.dni,
        saldo: aDecimal(fila.saldo_texto),
        cantidadFiadosPendientes: fila.cantidad_fiados_pendientes,
        // El texto ya es un instante ISO en UTC: `new Date` lo lee sin corrimiento
        fiadoDesde: fila.fiado_desde_texto === null ? null : new Date(fila.fiado_desde_texto),
        proximaFechaEstimadaPago: fila.proxima_fecha_estimada_pago_texto,
      }),
    ),
    totalRegistros: totales[0]?.total ?? 0,
  };
}

// --- CONDICION DE LOS COBROS DE UN DEUDOR ---

/**
 * Que cobros son de un deudor: todos, activos y anulados. La comparten la cantidad de la ficha y la pagina y el total del
 * listado de cobros, para que esos numeros no puedan contar cosas distintas. Lo cobrado con Liquidar Fiado queda afuera
 * porque va a `pagos_venta` y no crea un cobro de deudor.
 * @param idDeudor Id del deudor, ya validado.
 */
function construirCondicionCobrosDeudor(idDeudor: number) {
  return { idDeudor } satisfies Prisma.CobroDeudorWhereInput;
}

// --- ESTADO DE CUENTA DE UN DEUDOR ---

/**
 * Lee un deudor y sus fiados pendientes con lo ya cobrado de cada uno, en una sola foto de la base (`RepeatableRead`).
 * Un fiado es una venta `PENDIENTE_PAGO` con ese deudor: las `COMPLETADA` y las `ANULADA` no cuentan.
 * Los cobros de cada fiado (con su recibo, fecha, estado y medios, anulados incluidos) van en el mismo `select` de la venta
 * (sin consulta por fila). Suma la cantidad de fiados ya saldados del deudor (ventas `COMPLETADA`) y la de sus cobros
 * (activos y anulados), en la misma foto.
 * Orden fijo: del más viejo al más nuevo (`fechaHora` ascendente, desempate por `idVenta` ascendente).
 * @param idDeudor Id del deudor, ya validado.
 * @returns El deudor (o `null` si no existe: el service decide el 404), sus fiados pendientes, cuántos fiados saldó y
 * cuántos cobros tiene.
 */
export async function buscarEstadoCuentaDeudor(idDeudor: number): Promise<EstadoCuentaLeido> {
  const [deudor, fiados, cantidadFiadosSaldados, cantidadCobros] = await prisma.$transaction(
    [
      prisma.deudor.findUnique({ where: { idDeudor }, select: SELECCION_DEUDOR }),
      prisma.venta.findMany({
        where: { idDeudor, estado: "PENDIENTE_PAGO" },
        orderBy: [{ fechaHora: "asc" }, { idVenta: "asc" }],
        select: SELECCION_FIADO_CON_PAGOS,
      }),
      // Una venta ANULADA no es COMPLETADA, asi que no cuenta como saldada
      prisma.venta.count({ where: { idDeudor, estado: "COMPLETADA" } }),
      // Para la ficha: la misma condicion que el listado de cobros, asi coincide con su `totalRegistros`
      prisma.cobroDeudor.count({ where: construirCondicionCobrosDeudor(idDeudor) }),
    ],
    { isolationLevel: "RepeatableRead" },
  );

  return { deudor, fiados: fiados.map(convertirFiadoConPagosLeido), cantidadFiadosSaldados, cantidadCobros };
}

// --- FIADOS SALDADOS DE UN DEUDOR ---

/**
 * Lee una pagina de los fiados ya saldados de un deudor (ventas `COMPLETADA` con ese deudor) y el total, en una sola foto de
 * la base (`RepeatableRead`).
 * Primero se busca el deudor y, si no existe, se corta ahi: no se pagina nada (el service responde 404 `DEUDOR_NO_ENCONTRADO`).
 * Los renglones de cobro de cada fiado (con recibo, estado, auditoria y medios) y sus `pagos_venta` (para la linea sintetica
 * de Liquidar Fiado) van anidados en el `select` de la pagina: una sola consulta de la pagina, sin consulta por fila.
 * Orden fijo: `fecha_hora_pago` descendente con desempate por `id_venta` descendente (sin desempate la paginacion podria repetir
 * o saltarse filas que se saldaron en el mismo instante, como cuando un cobro salda varios fiados).
 * @param idDeudor Id del deudor, ya validado.
 * @param desplazamiento Cantidad de filas a saltar.
 * @param cantidadPorPagina Cantidad maxima de filas a devolver.
 * @returns La pagina y el total, o `null` si el deudor no existe.
 */
export async function buscarFiadosSaldadosDeudor(
  idDeudor: number,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaFiadosSaldadosLeida> {
  return prisma.$transaction(
    async (transaccion) => {
      const deudor = await transaccion.deudor.findUnique({ where: { idDeudor }, select: { idDeudor: true } });
      if (deudor === null) {
        return null;
      }

      const condicion = { idDeudor, estado: "COMPLETADA" } satisfies Prisma.VentaWhereInput;
      const fiados = await transaccion.venta.findMany({
        where: condicion,
        // Una COMPLETADA siempre tiene fecha de pago; `nulls: "last"` evita que un dato inconsistente (nulo) quede primero en DESC
        orderBy: [{ fechaHoraPago: { sort: "desc", nulls: "last" } }, { idVenta: "desc" }],
        skip: desplazamiento,
        take: cantidadPorPagina,
        select: {
          idVenta: true,
          numeroComprobante: true,
          fechaHora: true,
          fechaHoraPago: true,
          subtotalBruto: true,
          descuentoManual: true,
          detallesCobroDeudor: {
            orderBy: [{ cobro: { fechaHora: "asc" } }, { idCobroDeudor: "asc" }],
            select: SELECCION_RENGLON_COBRO,
          },
          pagos: {
            orderBy: { idPagoVenta: "asc" },
            select: { montoBase: true, medioPago: { select: { idMedioPago: true, nombre: true } } },
          },
        },
      });
      const totalRegistros = await transaccion.venta.count({ where: condicion });

      return {
        fiados: fiados.map((fiado) => ({
          idVenta: fiado.idVenta,
          numeroComprobante: fiado.numeroComprobante,
          fechaHora: fiado.fechaHora,
          fechaHoraPago: fiado.fechaHoraPago,
          subtotalBruto: aDecimal(fiado.subtotalBruto),
          descuentoManual: aDecimal(fiado.descuentoManual),
          renglones: fiado.detallesCobroDeudor.map(convertirRenglonCobroLeido),
          pagosVenta: fiado.pagos.map((pago) => ({
            idMedioPago: pago.medioPago.idMedioPago,
            nombreMedioPago: pago.medioPago.nombre,
            montoBase: aDecimal(pago.montoBase),
          })),
        })),
        totalRegistros,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

// --- CONVERSION DE UN FIADO LEIDO ---

/**
 * Arma un `FiadoLeido` con los montos cobrados que le pasan: la parte comun de las dos conversiones, que solo difieren en de
 * donde sacan los montos. Pasa la fecha de calendario a texto y los importes al Decimal aislado.
 */
function armarFiadoLeido(fiado: Omit<FiadoLeidoDePrisma, "detallesCobroDeudor">, montosCobrados: Decimal[]): FiadoLeido {
  return {
    idVenta: fiado.idVenta,
    numeroComprobante: fiado.numeroComprobante,
    fechaHora: fiado.fechaHora,
    fechaEstimadaPago: fechaCalendarioATexto(fiado.fechaEstimadaPago),
    subtotalBruto: aDecimal(fiado.subtotalBruto),
    descuentoManual: aDecimal(fiado.descuentoManual),
    montosCobrados,
  };
}

/**
 * Convierte un fiado leido de Prisma al Decimal aislado, y su fecha de calendario a texto. Lo usan el cobro y sus relecturas,
 * cuya seleccion (`SELECCION_FIADO`) ya trae solo los renglones ACTIVO: todos cuentan como pagados.
 */
function convertirFiadoLeido(fiado: FiadoLeidoDePrisma): FiadoLeido {
  return armarFiadoLeido(
    fiado,
    fiado.detallesCobroDeudor.map((detalle) => aDecimal(detalle.monto)),
  );
}

/**
 * Convierte un fiado leido con sus cobros detallados: lo mismo que `convertirFiadoLeido` mas `pagos`.
 * `pagos` trae los renglones de TODOS los estados (los anulados se muestran), pero `montosCobrados` suma solo los ACTIVO: un
 * renglon anulado no es plata cobrada, asi que no entra en `yaPagado`, la falta ni el saldo. Por eso el filtro se hace aca y
 * no se confia en que quien muestra la lista la sume.
 */
function convertirFiadoConPagosLeido(fiado: FiadoConPagosDePrisma): FiadoConPagosLeido {
  return {
    ...armarFiadoLeido(
      fiado,
      fiado.detallesCobroDeudor.filter((detalle) => detalle.estado === "ACTIVO").map((detalle) => aDecimal(detalle.monto)),
    ),
    // Tal como estan guardados: la direccion y el destinatario son nulos con retiro o si no se cargaron
    modalidadEntrega: fiado.modalidadEntrega,
    direccionEnvio: fiado.direccionEnvio,
    destinatarioEnvio: fiado.destinatarioEnvio,
    ...convertirFechaHorarioEntrega(fiado),
    pagos: fiado.detallesCobroDeudor.map(convertirRenglonCobroLeido),
  };
}

// ===== COBRO DE FIADOS =====

/** Funcion de calculo que inyecta el service: recibe lo leido (con los fiados ya bloqueados) y devuelve el cobro calculado. */
type CalcularCobro = (lectura: LecturaCobro) => CobroCalculado;

/**
 * Registra el cobro de uno o varios fiados de un deudor en una unica transaccion.
 * Es la unica capa que toca Prisma en esta accion. Si algo falla (usuario, deudor, fiado, monto, medio, caja, BD)
 * se revierte todo: no queda un cobro a medias, ni un detalle suelto, ni un fiado completado sin su cobro.
 *
 * Concurrencia (dos cobros sobre el mismo fiado no pueden dejar un pago de mas): los fiados pedidos se bloquean con
 * `SELECT ... FOR UPDATE` ordenado por `id_venta` (todos los cobros toman los bloqueos en el mismo orden: sin deadlocks) y
 * RECIEN DESPUES se leen con sus cobros. Se usa el aislamiento predeterminado (READ COMMITTED) a proposito: cada sentencia
 * ve lo confirmado por quien tenia el bloqueo antes, asi que el segundo cobro calcula con la falta vigente y responde 409
 * (`MONTO_EXCEDE_FALTA` o `FIADO_NO_PENDIENTE`) en lugar de pagar de mas. El mismo bloqueo ordena este cobro con Liquidar Fiado y
 * con la anulacion de la venta (que toman la fila con su `updateMany`) y con la anulacion de un cobro (`anularCobroAtomico`,
 * que bloquea las mismas filas en el mismo orden). Si la espera supera `TIEMPO_MAXIMO_TRANSACCION_COBRO_MS`,
 * responde 409 `COBRO_SIMULTANEO` (reintentar).
 *
 * El fiado conserva `id_caja` en null y su `monto_total`: la caja vive en el cobro. Un fiado se completa (`COMPLETADA` y
 * `fecha_hora_pago` = fecha del cobro) en la misma transaccion en que su falta llega a 0.
 * @param input Parametro de ruta, body validado y usuario del token.
 * @param calcular Calculo de negocio, ejecutado dentro de la transaccion con datos recien leidos.
 * @returns El calculo guardado y lo persistido (recibo, fecha y fiados pendientes que le quedan al deudor).
 * @throws {ErrorNegocio} Usuario inexistente o inactivo (404/400), las del calculo (404/409/400), no hay caja abierta (409),
 * un fiado dejo de estar pendiente entre el bloqueo y el cambio de estado (409) o cobro simultaneo (409 `COBRO_SIMULTANEO`).
 * Se lanza como objeto puro, no como Error.
 */
export async function registrarCobroAtomico(input: RegistrarCobroInput, calcular: CalcularCobro): Promise<CobroRegistrado> {
  try {
    return await prisma.$transaction(
      async (transaccion) => {
        // --- VALIDACION DEL USUARIO ---
        // Igual que el alta de venta: el middleware solo verifica el token, no que el usuario siga existiendo y activo
        const usuario = await transaccion.usuario.findUnique({
          where: { idUsuario: input.idUsuario },
          select: { estado: true },
        });
        if (!usuario) {
          throw crearErrorNegocio(`El usuario ${input.idUsuario} no existe`, 404);
        }
        if (usuario.estado !== "ACTIVO") {
          throw crearErrorNegocio(`El usuario ${input.idUsuario} está inactivo`, 400);
        }

        // --- DEUDOR, BLOQUEO Y LECTURA ---
        const deudor = await transaccion.deudor.findUnique({
          where: { idDeudor: input.idDeudor },
          select: SELECCION_DEUDOR,
        });

        // Sin deudor no hay nada que bloquear: el calculo responde el 404
        let fiados: Array<FiadoLeidoDePrisma & { estado: LecturaCobro["fiados"][number]["estado"] }> = [];
        if (deudor !== null) {
          // El filtro por deudor deja afuera lo que no le pertenece: no se bloquea ni se revela una venta ajena.
          // Prisma no tiene FOR UPDATE: SQL crudo (Prisma.sql: los valores van como parametros, nunca concatenados).
          // ORDER BY id_venta fija el orden en que se toman los bloqueos, igual para todos los cobros
          const bloqueadas = await transaccion.$queryRaw<Array<{ id_venta: number }>>(Prisma.sql`
            SELECT id_venta
            FROM ventas
            WHERE id_deudor = ${input.idDeudor}
              AND id_venta IN (${Prisma.join(input.fiados.map((fiado) => fiado.idVenta))})
            ORDER BY id_venta
            FOR UPDATE
          `);

          // Se lee DESPUES de bloquear: en READ COMMITTED esta sentencia ya ve los cobros y estados que confirmo
          // quien tenia el bloqueo antes (leer antes mostraria una falta vieja)
          fiados = await transaccion.venta.findMany({
            where: { idVenta: { in: bloqueadas.map((fila) => fila.id_venta) } },
            orderBy: { idVenta: "asc" },
            select: { ...SELECCION_FIADO, estado: true },
          });
        }

        const medios = await transaccion.medioPago.findMany({
          where: { idMedioPago: { in: input.pagos.map((pago) => pago.idMedioPago) } },
        });

        // --- CALCULO ---
        // El ajuste del medio en basis points (recargo menos descuento) con Decimal: un porcentaje de 2 decimales por 100 es entero exacto
        const calculo = calcular({
          deudor,
          fiados: fiados.map((fiado) => ({ ...convertirFiadoLeido(fiado), estado: fiado.estado })),
          medios: medios.map((medio) => ({
            idMedioPago: medio.idMedioPago,
            nombre: medio.nombre,
            // El tipo decide en el service si el pago admite monto recibido (solo efectivo)
            tipo: medio.tipo,
            activo: medio.estado === "ACTIVO",
            ajusteBp: aDecimal(medio.porcentajeRecargo).minus(aDecimal(medio.porcentajeDescuento)).times(100).toNumber(),
          })),
        });

        // --- CAJA ---
        // El ingreso va a la caja abierta mas reciente (la caja se simula como siempre abierta, igual que en el alta y en
        // Liquidar Fiado). Queda en el cobro: el fiado conserva `id_caja` en null
        const caja = await transaccion.sesionCaja.findFirst({
          where: { estado: "ABIERTA" },
          orderBy: { fechaApertura: "desc" },
          select: { idCaja: true },
        });
        if (!caja) {
          throw crearErrorSinCajaParaCobrar();
        }

        // --- GUARDADO DEL COBRO ---
        // Un unico reloj: la fecha del cobro es tambien la `fecha_hora_pago` de los fiados que se completan.
        // Se toma despues de los bloqueos, no antes: la espera no atrasa el instante registrado
        const fechaHora = new Date();
        const cobro = await transaccion.cobroDeudor.create({
          data: {
            idDeudor: input.idDeudor,
            idCaja: caja.idCaja,
            idUsuario: input.idUsuario,
            fechaHora,
          },
          select: { idCobroDeudor: true },
        });

        // El recibo depende del id, asi que se asigna despues del insert, dentro de la misma transaccion:
        // si algo falla hace rollback y nunca queda un cobro sin recibo
        const numeroRecibo = formatearNumeroPago(cobro.idCobroDeudor);
        await transaccion.cobroDeudor.update({
          where: { idCobroDeudor: cobro.idCobroDeudor },
          data: { numeroRecibo },
        });

        await transaccion.detalleCobroDeudor.createMany({
          data: calculo.fiados.map((fiado) => ({
            idCobroDeudor: cobro.idCobroDeudor,
            idVenta: fiado.idVenta,
            // El Decimal exacto se envia como texto: sin pasar por coma flotante
            monto: fiado.montoAbonado.toFixed(2),
          })),
        });

        await transaccion.pagoCobroDeudor.createMany({
          data: calculo.pagos.map((pago) => ({
            idCobroDeudor: cobro.idCobroDeudor,
            idMedioPago: pago.idMedioPago,
            montoBase: new Decimal(pago.montoBaseCentavos).div(100).toFixed(2),
            porcentajeAplicado: new Decimal(pago.porcentajeAplicadoBp).div(100).toFixed(2),
            montoFinal: new Decimal(pago.montoFinalCentavos).div(100).toFixed(2),
            // Nulos si el medio no es efectivo o no se informo el recibido
            montoRecibido: pago.montoRecibidoCentavos === null ? null : new Decimal(pago.montoRecibidoCentavos).div(100).toFixed(2),
            vuelto: pago.vueltoCentavos === null ? null : new Decimal(pago.vueltoCentavos).div(100).toFixed(2),
          })),
        });

        // --- FIADOS QUE LLEGARON A CERO ---
        // Un fiado PENDIENTE_PAGO nunca debe quedar con falta 0: pasa a COMPLETADA en esta misma transaccion.
        // `monto_total` e `id_caja` no se tocan (la caja vive en el cobro). El where por estado es una defensa: el bloqueo
        // ya garantiza que nadie lo cambio, pero si el count no es 1 se aborta todo en lugar de dejar un estado inconsistente
        for (const fiado of calculo.fiados) {
          if (!fiado.faltaDespues.isZero()) {
            continue;
          }
          const completados = await transaccion.venta.updateMany({
            where: { idVenta: fiado.idVenta, estado: "PENDIENTE_PAGO" },
            data: { estado: "COMPLETADA", fechaHoraPago: fechaHora },
          });
          if (completados.count !== 1) {
            throw crearErrorFiadoNoPendiente(fiado.idVenta);
          }
        }

        // --- RELECTURA PARA EL SALDO ---
        // Los fiados pendientes del deudor ya con este cobro: de ahi sale `saldoDeudorDespues` con la misma formula
        // del estado de cuenta (misma lectura, mismo calculo). Un cobro de OTRO fiado del mismo deudor que se confirme
        // en este instante puede estar reflejado: el saldo es el de la base al leer, no el de antes menos lo abonado
        const pendientesDespues = await transaccion.venta.findMany({
          where: { idDeudor: input.idDeudor, estado: "PENDIENTE_PAGO" },
          orderBy: [{ fechaHora: "asc" }, { idVenta: "asc" }],
          select: SELECCION_FIADO,
        });

        return {
          calculo,
          persistido: {
            idCobroDeudor: cobro.idCobroDeudor,
            numeroRecibo,
            fechaHora,
            fiadosPendientesDespues: pendientesDespues.map(convertirFiadoLeido),
          },
        };
      },
      { timeout: TIEMPO_MAXIMO_TRANSACCION_COBRO_MS },
    );
  } catch (errorCapturado) {
    // Un bloqueo que no se libero a tiempo (o un conflicto que la base aborto) no es un error del servidor: no se guardo nada
    // y reintentar es valido. Cualquier otro valor (errores de negocio, BD caida) sigue su camino
    if (esErrorDeBloqueoSimultaneo(errorCapturado)) {
      throw crearErrorCobroSimultaneo();
    }
    throw errorCapturado;
  }
}

// ===== RECIBO DE UN COBRO =====

/**
 * Busca un cobro de deudor por id con todo lo que muestra su recibo: el deudor (solo id y nombre), el usuario que cobro,
 * los fiados cubiertos con lo aplicado a cada uno y los pagos con su medio. Es solo lectura.
 * Una sola consulta con `select` anidado (sin consulta por fila), dentro de una transaccion de solo lectura `RepeatableRead`.
 * Antes iba sin transaccion porque un cobro era inmutable; desde la reforma de cobros (#81) puede anularse (su estado, sus
 * renglones y sus reversiones cambian), asi que el motor, que resuelve las relaciones con mas de una sentencia, debe ver la misma
 * foto en todas: sin ella, un cobro anulado en medio de la lectura mostraria el cobro ACTIVO con sus renglones ya ANULADOS.
 * Es la misma razon (y el mismo nivel) que el detalle de un cambio de mercaderia.
 * El `select` pide solo lo que el contrato devuelve: nunca el DNI ni el telefono del deudor (RNF-VENTAS-03).
 * Fiados y pagos van ordenados por su id: es el orden en que se guardaron, que es el orden en que se pidieron.
 * @param idCobroDeudor Id del cobro, ya validado.
 * @returns El cobro, o `null` si no existe (el service decide el 404).
 */
export async function buscarCobroPorId(idCobroDeudor: number): Promise<CobroLeido | null> {
  const cobro = await prisma.$transaction(
    (transaccion) =>
      transaccion.cobroDeudor.findUnique({
        where: { idCobroDeudor },
        select: {
          idCobroDeudor: true,
          numeroRecibo: true,
          fechaHora: true,
          estado: true,
          fechaHoraAnulacion: true,
          motivoAnulacion: true,
          usuarioAnulacion: { select: { idUsuario: true, nombre: true } },
          deudor: { select: { idDeudor: true, nombreCompleto: true } },
          usuario: { select: { idUsuario: true, nombre: true } },
          detalles: {
            orderBy: { idDetalleCobroDeudor: "asc" },
            select: {
              monto: true,
              estado: true,
              origenAnulacion: true,
              fechaHoraAnulacion: true,
              motivoAnulacion: true,
              usuarioAnulacion: { select: { idUsuario: true, nombre: true } },
              venta: { select: { idVenta: true, numeroComprobante: true, ...SELECCION_DATOS_ENVIO_VENTA } },
            },
          },
          pagos: {
            orderBy: { idPagoCobroDeudor: "asc" },
            select: {
              montoBase: true,
              porcentajeAplicado: true,
              montoFinal: true,
              montoRecibido: true,
              vuelto: true,
              medioPago: { select: { idMedioPago: true, nombre: true } },
              // Lo revertido de este medio: se suma abajo (el neto de un medio es su monto menos sus reversiones)
              reversiones: { select: { montoBase: true, montoFinal: true } },
            },
          },
        },
      }),
    { isolationLevel: "RepeatableRead" },
  );

  if (cobro === null) {
    return null;
  }

  // Lo leido (Decimal de Prisma) se pasa al Decimal aislado para que el service calcule con aritmetica exacta
  return {
    idCobroDeudor: cobro.idCobroDeudor,
    numeroRecibo: cobro.numeroRecibo,
    fechaHora: cobro.fechaHora,
    estado: cobro.estado,
    // Solo se arma si esta ANULADO y tiene sus tres datos (lo exige un CHECK de la base): un cobro ACTIVO nunca tiene anulacion
    anulacion:
      cobro.estado === "ANULADO" &&
      cobro.fechaHoraAnulacion !== null &&
      cobro.motivoAnulacion !== null &&
      cobro.usuarioAnulacion !== null
        ? { fechaHora: cobro.fechaHoraAnulacion, motivo: cobro.motivoAnulacion, usuario: cobro.usuarioAnulacion }
        : null,
    deudor: cobro.deudor,
    usuario: cobro.usuario,
    fiados: cobro.detalles.map((detalle) => ({
      idVenta: detalle.venta.idVenta,
      numeroComprobante: detalle.venta.numeroComprobante,
      monto: aDecimal(detalle.monto),
      estado: detalle.estado,
      anulacion:
        detalle.estado === "ANULADO" &&
        detalle.fechaHoraAnulacion !== null &&
        detalle.motivoAnulacion !== null &&
        detalle.usuarioAnulacion !== null &&
        detalle.origenAnulacion !== null
          ? {
              fechaHora: detalle.fechaHoraAnulacion,
              motivo: detalle.motivoAnulacion,
              usuario: detalle.usuarioAnulacion,
              origen: detalle.origenAnulacion,
            }
          : null,
      // Los datos de envio de la venta, tal como estan guardados (nulos con retiro o si no se cargaron)
      modalidadEntrega: detalle.venta.modalidadEntrega,
      direccionEnvio: detalle.venta.direccionEnvio,
      destinatarioEnvio: detalle.venta.destinatarioEnvio,
      ...convertirFechaHorarioEntrega(detalle.venta),
    })),
    pagos: cobro.pagos.map((pago) => ({
      idMedioPago: pago.medioPago.idMedioPago,
      nombreMedioPago: pago.medioPago.nombre,
      montoBase: aDecimal(pago.montoBase),
      porcentajeAplicado: aDecimal(pago.porcentajeAplicado),
      montoFinal: aDecimal(pago.montoFinal),
      // Nulos si el medio no es efectivo o no se informo el recibido
      montoRecibido: pago.montoRecibido === null ? null : aDecimal(pago.montoRecibido),
      vuelto: pago.vuelto === null ? null : aDecimal(pago.vuelto),
      // Sin reversiones (cobro que nunca se anulo) la suma es 0
      montoBaseRevertido: pago.reversiones.reduce((suma, reversion) => suma.plus(aDecimal(reversion.montoBase)), new Decimal(0)),
      montoFinalRevertido: pago.reversiones.reduce((suma, reversion) => suma.plus(aDecimal(reversion.montoFinal)), new Decimal(0)),
    })),
  };
}

// ===== COBROS DE UN DEUDOR =====

/**
 * Lee una pagina de los cobros de un deudor (activos y anulados) y el total, con el deudor, en una sola foto de la base
 * (`RepeatableRead`). Es solo lectura.
 * Primero se busca el deudor y, si no existe, se corta ahi: no se pagina nada (el service responde 404 `DEUDOR_NO_ENCONTRADO`).
 * Es una fila por cobro, aunque haya pagado varios fiados: no se leen sus renglones ni sus ventas. Los pagos y sus reversiones
 * van anidados en el `select`, y el motor los pide con una sentencia cada uno para toda la pagina, sin consulta por fila.
 * Orden fijo: `fechaHora` descendente con desempate por `idCobroDeudor` descendente (sin desempate la paginacion podria repetir
 * o saltarse cobros del mismo instante).
 * @param idDeudor Id del deudor, ya validado.
 * @param desplazamiento Cantidad de filas a saltar.
 * @param cantidadPorPagina Cantidad maxima de filas a devolver.
 * @returns La pagina y el total, o `null` si el deudor no existe.
 */
export async function buscarCobrosDeudor(
  idDeudor: number,
  desplazamiento: number,
  cantidadPorPagina: number,
): Promise<PaginaCobrosDeudorLeida> {
  return prisma.$transaction(
    async (transaccion) => {
      const deudor = await transaccion.deudor.findUnique({ where: { idDeudor }, select: { idDeudor: true } });
      if (deudor === null) {
        return null;
      }

      // La misma condicion para la pagina y para el total: asi no pueden contar cosas distintas
      const condicion = construirCondicionCobrosDeudor(idDeudor);
      const cobros = await transaccion.cobroDeudor.findMany({
        where: condicion,
        orderBy: [{ fechaHora: "desc" }, { idCobroDeudor: "desc" }],
        skip: desplazamiento,
        take: cantidadPorPagina,
        select: {
          idCobroDeudor: true,
          numeroRecibo: true,
          fechaHora: true,
          estado: true,
          pagos: { select: { montoFinal: true, reversiones: { select: { montoFinal: true } } } },
        },
      });
      const totalRegistros = await transaccion.cobroDeudor.count({ where: condicion });

      // Lo leido (Decimal de Prisma) se pasa al Decimal aislado para que el service sume con aritmetica exacta
      return {
        cobros: cobros.map((cobro) => ({
          idCobroDeudor: cobro.idCobroDeudor,
          numeroRecibo: cobro.numeroRecibo,
          fechaHora: cobro.fechaHora,
          estado: cobro.estado,
          pagos: cobro.pagos.map((pago) => ({ montoFinal: aDecimal(pago.montoFinal) })),
          // Las reversiones cuelgan de cada pago: se juntan en una sola lista porque el total es del cobro, no de cada medio
          reversiones: cobro.pagos.flatMap((pago) =>
            pago.reversiones.map((reversion) => ({ montoFinal: aDecimal(reversion.montoFinal) })),
          ),
        })),
        totalRegistros,
      };
    },
    {
      isolationLevel: "RepeatableRead",
      timeout: TIEMPO_MAXIMO_TRANSACCION_COBROS_DEUDOR_MS,
      maxWait: ESPERA_MAXIMA_TRANSACCION_COBROS_DEUDOR_MS,
    },
  );
}

// ===== ANULACION DE UN COBRO =====

/** Reglas que inyecta el service: reciben lo leido (con las ventas y el cobro ya bloqueados) y deciden que escribir. */
type EvaluarAnulacion = (lectura: LecturaAnulacionCobro) => DecisionAnulacionCobro;

/** Un renglon tal como sale del `json_agg` de la lectura: los importes como texto. */
type RenglonAnulableJson = {
  idDetalle: number;
  idVenta: number;
  monto: string;
  estado: "ACTIVO" | "ANULADO";
  estadoVenta: "COMPLETADA" | "PENDIENTE_PAGO" | "ANULADA";
  subtotalBruto: string;
  descuentoManual: string;
  yaPagado: string;
};

/** Un medio de pago del cobro tal como sale del `json_agg` de la lectura: los importes como texto. */
type PagoAnulableJson = {
  idPago: number;
  idMedioPago: number;
  montoBase: string;
  porcentajeAplicado: string;
  montoFinal: string;
  baseRevertida: string;
  finalRevertido: string;
};

/** La unica fila de la lectura consolidada. Los datos del usuario o del cobro vienen en `null` si no existen. */
type FilaAnulacion = {
  usuarioNombre: string | null;
  usuarioEstado: "ACTIVO" | "INACTIVO" | null;
  idCobroDeudor: number | null;
  idDeudor: number;
  numeroRecibo: string | null;
  fechaHora: string;
  estado: "ACTIVO" | "ANULADO";
  estadoCaja: "ABIERTA" | "CERRADA";
  renglones: unknown;
  pagos: unknown;
};

/**
 * Comprueba que una columna `json_agg` haya llegado ya interpretada como arreglo (lo hace el adaptador). Si llegara como
 * texto, el recorrido daria cualquier cosa sin avisar; es preferible cortar la transaccion.
 * @param valor Valor de la columna.
 * @param columna Nombre de la columna, para el mensaje.
 * @returns El mismo valor, como arreglo.
 * @throws {Error} Si no es un arreglo.
 */
function exigirArregloDeAnulacion<Elemento>(valor: unknown, columna: string): Elemento[] {
  if (!Array.isArray(valor)) {
    // El valor no va en el mensaje: solo que columna fallo y con que tipo llego
    throw new Error(`La columna "${columna}" de la anulacion de cobro no llego como arreglo (llego ${typeof valor})`);
  }
  return valor as Elemento[];
}

/**
 * Convierte la fila leida al cobro que evaluan las reglas, con Decimal exacto. No incluye las devoluciones activas, que
 * se consultan aparte.
 * @param fila Fila de la lectura consolidada.
 * @param idCobroDeudor Id del cobro leido (la fila ya se sabe que existe).
 * @returns El cobro con sus renglones y sus medios, y sin devoluciones marcadas.
 */
function convertirCobroAnulable(fila: FilaAnulacion, idCobroDeudor: number): CobroAnulable {
  return {
    idCobroDeudor,
    idDeudor: fila.idDeudor,
    numeroRecibo: fila.numeroRecibo,
    fechaHora: new Date(fila.fechaHora),
    estado: fila.estado,
    estadoCaja: fila.estadoCaja,
    renglones: exigirArregloDeAnulacion<RenglonAnulableJson>(fila.renglones, "renglones").map((renglon) => ({
      idDetalle: renglon.idDetalle,
      idVenta: renglon.idVenta,
      monto: new Decimal(renglon.monto),
      estado: renglon.estado,
      estadoVenta: renglon.estadoVenta,
      subtotalBruto: new Decimal(renglon.subtotalBruto),
      descuentoManual: new Decimal(renglon.descuentoManual),
      yaPagado: new Decimal(renglon.yaPagado),
    })),
    pagos: exigirArregloDeAnulacion<PagoAnulableJson>(fila.pagos, "pagos").map((pago) => ({
      idPago: pago.idPago,
      idMedioPago: pago.idMedioPago,
      montoBase: new Decimal(pago.montoBase),
      porcentajeAplicado: new Decimal(pago.porcentajeAplicado),
      montoFinal: new Decimal(pago.montoFinal),
      montoBaseRevertido: new Decimal(pago.baseRevertida),
      montoFinalRevertido: new Decimal(pago.finalRevertido),
    })),
    idsVentasConCambios: [],
  };
}

/**
 * Lee en una sola consulta el usuario, el cobro, el estado de su caja, sus renglones (con su venta y lo pagado de cada una)
 * y sus medios (con lo ya revertido). Se hace junta para ahorrar viajes a la base mientras hay filas bloqueadas.
 * @param transaccion Cliente de la transaccion, con las ventas y el cobro ya bloqueados.
 * @param input Cobro y usuario de la anulacion.
 * @returns La fila leida (siempre una, con `null` en lo que no exista).
 * @throws {Error} Si la base no devolviera ninguna fila.
 */
async function leerCobroParaAnular(transaccion: Prisma.TransactionClient, input: AnularCobroInput): Promise<FilaAnulacion> {
  // `FROM (SELECT 1)` con LEFT JOIN garantiza una fila aunque falten el usuario o el cobro: asi el service decide cual error
  // corresponde primero. Los NUMERIC van como texto para no pasar por coma flotante
  const filas = await transaccion.$queryRaw<FilaAnulacion[]>(Prisma.sql`
    SELECT u.nombre AS "usuarioNombre",
           u.estado::text AS "usuarioEstado",
           c.id_cobro_deudor AS "idCobroDeudor",
           c.id_deudor AS "idDeudor",
           c.numero_recibo AS "numeroRecibo",
           to_char(c.fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "fechaHora",
           c.estado::text AS "estado",
           s.estado::text AS "estadoCaja",
           (SELECT COALESCE(json_agg(json_build_object(
                     'idDetalle', d.id_detalle_cobro_deudor,
                     'idVenta', d.id_venta,
                     'monto', d.monto::text,
                     'estado', d.estado::text,
                     'estadoVenta', v.estado::text,
                     'subtotalBruto', v.subtotal_bruto::text,
                     'descuentoManual', v.descuento_manual::text,
                     'yaPagado', (SELECT COALESCE(SUM(a.monto), 0)::text
                                  FROM public.detalles_cobro_deudor a
                                  WHERE a.id_venta = d.id_venta AND a.estado = 'ACTIVO')
                   ) ORDER BY d.id_detalle_cobro_deudor), '[]'::json)
            FROM public.detalles_cobro_deudor d
            JOIN public.ventas v ON v.id_venta = d.id_venta
            WHERE d.id_cobro_deudor = c.id_cobro_deudor) AS "renglones",
           (SELECT COALESCE(json_agg(json_build_object(
                     'idPago', p.id_pago_cobro_deudor,
                     'idMedioPago', p.id_medio_pago,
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
            WHERE p.id_cobro_deudor = c.id_cobro_deudor) AS "pagos"
    FROM (SELECT 1) AS base
    LEFT JOIN public.usuarios u ON u.id_usuario = ${input.idUsuario}
    LEFT JOIN public.cobros_deudor c ON c.id_cobro_deudor = ${input.idCobroDeudor}
    LEFT JOIN public.sesiones_caja s ON s.id_caja = c.id_caja
  `);

  const fila = filas[0];
  if (fila === undefined) {
    throw new Error("La lectura de la anulacion de cobro no devolvio ninguna fila");
  }
  return fila;
}

/**
 * Anula un cobro completo en una unica transaccion: es todo o nada y la baja es logica (nada se borra).
 * Es la unica capa que toca Prisma en esta accion.
 *
 * Concurrencia (READ COMMITTED, como el cobro). Orden de bloqueos, que hay que respetar en cualquier flujo que tome ambos:
 * 1. las ventas del cobro, por `id_venta` (el mismo orden que usa el cobro: sin deadlocks entre ellos). Un cobro nunca gana
 *    renglones despues de creado, asi que la lista de ventas que sale de la subconsulta no puede cambiar;
 * 2. el cobro, por `id_cobro_deudor`: dos anulaciones del mismo cobro se hacen una despues de la otra;
 * 3. recien entonces se lee todo y se evaluan las reglas, para que la segunda vea lo que confirmo la primera. Las
 *    devoluciones activas se consultan tambien despues de bloquear: el alta de un cambio bloquea la venta.
 * Cada UPDATE se condiciona al estado anterior y verifica cuantas filas cambio; si no es lo esperado, se revierte todo.
 * No toca `pagos_cobro_deudor`, `monto_recibido`, `vuelto` ni el saldo de la caja: lo revertido queda en su propia tabla.
 * La caja se lee sin bloquear porque hoy nada la cierra; el cierre de caja, cuando exista, tendra que bloquearla.
 * Usa el limite compartido de las transacciones que compiten por una venta (15 s), para que esperar a un cobro, un cambio
 * o una devolucion de esas ventas no la haga vencer.
 * @param input Cobro de la ruta, motivo y usuario del token.
 * @param evaluar Reglas de negocio, ejecutadas dentro de la transaccion con datos recien leidos.
 * @returns Lo decidido y los fiados pendientes que le quedan al deudor.
 * @throws {ErrorNegocio} Las de las reglas, o 409 `COBRO_SIMULTANEO` si otra operacion tenia bloqueado lo mismo o cambio
 * algo que se iba a escribir. Se lanza como objeto puro, no como Error.
 */
export async function anularCobroAtomico(input: AnularCobroInput, evaluar: EvaluarAnulacion): Promise<CobroAnuladoPersistido> {
  try {
    return await prisma.$transaction(
      async (transaccion) => {
        // --- BLOQUEOS ---
        // Primero las ventas y despues el cobro. Prisma no tiene FOR UPDATE: SQL crudo con los valores como parametros
        await transaccion.$queryRaw(Prisma.sql`
          SELECT id_venta
          FROM public.ventas
          WHERE id_venta IN (SELECT id_venta FROM public.detalles_cobro_deudor WHERE id_cobro_deudor = ${input.idCobroDeudor})
          ORDER BY id_venta
          FOR UPDATE
        `);
        const cobroBloqueado = await transaccion.$queryRaw<Array<{ id_cobro_deudor: number }>>(Prisma.sql`
          SELECT id_cobro_deudor
          FROM public.cobros_deudor
          WHERE id_cobro_deudor = ${input.idCobroDeudor}
          ORDER BY id_cobro_deudor
          FOR UPDATE
        `);

        // --- LECTURA ---
        // Siempre DESPUES de bloquear: en READ COMMITTED cada sentencia ya ve lo que confirmo quien tenia el bloqueo antes
        const fila = await leerCobroParaAnular(transaccion, input);
        // Sin fila bloqueada el cobro no existe para esta operacion, aunque la lectura siguiente lo encontrara (creado en el
        // medio): anularlo seria hacerlo sin bloqueo. Las reglas responden 404, despues de las del usuario
        const cobro =
          cobroBloqueado.length === 0 || fila.idCobroDeudor === null ? null : convertirCobroAnulable(fila, fila.idCobroDeudor);

        if (cobro !== null) {
          const cambios = await transaccion.cambioMercaderia.findMany({
            where: construirCondicionCambiosActivos({ in: cobro.renglones.map((renglon) => renglon.idVenta) }),
            select: { idVentaOriginal: true },
          });
          // La columna admite null (cambios sin venta), pero el filtro por venta ya los deja afuera
          cobro.idsVentasConCambios = cambios.flatMap((cambio) => (cambio.idVentaOriginal === null ? [] : [cambio.idVentaOriginal]));
        }

        // --- REGLAS ---
        const decision = evaluar({
          usuario:
            fila.usuarioNombre === null || fila.usuarioEstado === null
              ? null
              : { nombre: fila.usuarioNombre, estado: fila.usuarioEstado },
          cobro,
        });

        // --- ANULACION DE LOS RENGLONES Y DEL COBRO ---
        // La base exige (CHECK) que un anulado tenga toda su auditoria: se escribe todo en la misma sentencia
        const auditoria = {
          fechaHoraAnulacion: decision.fechaHora,
          idUsuarioAnulacion: input.idUsuario,
          motivoAnulacion: input.motivo,
        };

        const renglones = await transaccion.detalleCobroDeudor.updateMany({
          where: { idCobroDeudor: input.idCobroDeudor, estado: "ACTIVO" },
          // El origen distingue este caso del renglon que se anula porque se anulo su venta
          data: { estado: "ANULADO", origenAnulacion: "COBRO", ...auditoria },
        });
        if (renglones.count !== decision.idsRenglones.length) {
          throw crearErrorCobroSimultaneo();
        }

        const cabecera = await transaccion.cobroDeudor.updateMany({
          where: { idCobroDeudor: input.idCobroDeudor, estado: "ACTIVO" },
          data: { estado: "ANULADO", ...auditoria },
        });
        if (cabecera.count !== 1) {
          throw crearErrorCobroSimultaneo();
        }

        // --- REVERSIONES POR MEDIO ---
        // Solo se insertan: los pagos originales no se modifican y lo neto de un medio es su monto menos sus reversiones
        await transaccion.reversionPagoCobroDeudor.createMany({
          data: decision.reversiones.map((reversion) => ({
            idDetalleCobroDeudor: reversion.idDetalle,
            idPagoCobroDeudor: reversion.idPago,
            montoBase: new Decimal(reversion.montoBaseCentavos).div(100).toFixed(2),
            montoFinal: new Decimal(reversion.montoFinalCentavos).div(100).toFixed(2),
          })),
        });

        // --- VENTAS QUE VUELVEN A DEBERSE ---
        // Una venta que este cobro habia saldado vuelve a PENDIENTE_PAGO y deja de tener fecha de pago; `monto_total` e
        // `id_caja` no se tocan. El where por estado es la condicion sobre el estado anterior
        if (decision.idsVentasAReabrir.length > 0) {
          const reabiertas = await transaccion.venta.updateMany({
            where: { idVenta: { in: decision.idsVentasAReabrir }, estado: "COMPLETADA" },
            data: { estado: "PENDIENTE_PAGO", fechaHoraPago: null },
          });
          if (reabiertas.count !== decision.idsVentasAReabrir.length) {
            throw crearErrorCobroSimultaneo();
          }
        }

        // --- RELECTURA PARA EL SALDO ---
        const pendientesDespues = await transaccion.venta.findMany({
          where: { idDeudor: decision.idDeudor, estado: "PENDIENTE_PAGO" },
          orderBy: [{ fechaHora: "asc" }, { idVenta: "asc" }],
          select: SELECCION_FIADO,
        });

        return { decision, fiadosPendientesDespues: pendientesDespues.map(convertirFiadoLeido) };
      },
      { timeout: TIEMPO_MAXIMO_TRANSACCION_BLOQUEO_VENTA_MS, maxWait: ESPERA_MAXIMA_CONEXION_BLOQUEO_VENTA_MS },
    );
  } catch (errorCapturado) {
    // Igual que en el cobro: un bloqueo que no se libero a tiempo o un conflicto abortado por la base no guarda nada
    if (esErrorDeBloqueoSimultaneo(errorCapturado)) {
      throw crearErrorCobroSimultaneo();
    }
    throw errorCapturado;
  }
}
