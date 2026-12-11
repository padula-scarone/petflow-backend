import { aDecimal, Decimal, redondearACantidad } from "../../shared/decimal.js";
import {
  crearErrorProductoEntregadoInactivo,
  crearErrorProductoNoExiste,
  crearErrorValorExcedeMaximo,
  crearErrorVentaOriginalNoExiste,
} from "../cambios-mercaderia/cambios-mercaderia.errors.js";
import {
  calcularIngresoAlStock,
  calcularMontoRecibidoYVueltoCambio,
  calcularMontoReembolsable,
  calcularSubtotal,
  validarCantidadDisponible,
  validarCantidadEntera,
  validarMedioPago,
} from "../cambios-mercaderia/cambios-mercaderia.service.js";
import type { IngresoAlStockCalculado, VentaParaReembolso } from "../cambios-mercaderia/cambios-mercaderia.types.js";
import {
  crearErrorCantidadRedondeadaACero,
  crearErrorDevolucionVentaAnulada,
  crearErrorDevolucionVentaFiada,
  crearErrorDevolucionVentaPendientePago,
  crearErrorEntregadoNoCubreCambio,
  crearErrorMedioPagoRequeridoDevolucion,
  crearErrorSinCajaParaDevolucion,
  crearErrorSinMontoDevolvible,
  crearErrorStockInsuficienteDevolucion,
  crearErrorStockInsuficienteParaRevertirDevolucion,
} from "./devoluciones.errors.js";
import type {
  DevolucionCalculada,
  DevueltoPrevio,
  LecturaDevolucion,
  MovimientoDeStock,
  ProductoBloqueado,
  RegistrarDevolucionInput,
  RenglonDevueltoCalculado,
  RenglonDevueltoCuerpo,
  RenglonEntregadoCalculado,
  ResolucionDevolucion,
  StockDeProducto,
  TipoDevolucion,
} from "./devoluciones.types.js";

// --- CONSTANTES ---

// Una constante por precision de columna: lo que se valida aca es lo que la base admite, para que un valor demasiado
// grande sea un 400 con mensaje y no un 500 por desborde numerico (22003) al escribir.

/**
 * Maximo de una columna decimal(12,2): 9.999.999.999,99.
 * Columnas: `cambios_mercaderia.saldo_neto` y `monto_reembolsado`, `renglones_devueltos.valor_prorrateado` y
 * `renglones_entregados.subtotal` (`monto_recibido` y `vuelto` los acota el esquema con el mismo valor).
 */
const MAXIMO_IMPORTE_12_2 = new Decimal("9999999999.99");

/**
 * Maximo de una columna decimal(10,2): 99.999.999,99.
 * Columna: `cambios_mercaderia.saldo_resultante`, el espejo no negativo del saldo neto. Es mas chica que `saldo_neto`,
 * asi que un saldo a cobrar entre este tope y el de 12,2 entra en una columna y en la otra no.
 * Los precios y el costo (`precio_unitario*`, `costo_unitario_congelado*`) salen de columnas del mismo tipo y no pueden excederlo.
 */
const MAXIMO_IMPORTE_10_2 = new Decimal("99999999.99");

/**
 * Maximo de una columna decimal(10,3): 9.999.999,999.
 * Columnas: las cantidades y el peso de los renglones y del encabezado, y `productos.stock_fisico`
 * (el esquema acota lo pedido con el mismo valor; aca se valida el stock resultante).
 */
const MAXIMO_CANTIDAD_10_3 = new Decimal("9999999.999");

// --- TIPOS INTERNOS ---

/** Un renglon devuelto con su producto ya encontrado y sus cantidades normalizadas, antes de valuarlo. */
type DevueltoPreparado = {
  renglon: RenglonDevueltoCuerpo;
  producto: ProductoBloqueado;
  cantidad: Decimal;
  ingreso: IngresoAlStockCalculado;
};

/** Un renglon entregado ya valuado a precio de lista. */
type EntregadoPreparado = {
  producto: ProductoBloqueado;
  calculado: RenglonEntregadoCalculado;
};

// --- CALCULO PRINCIPAL ---

/**
 * Aplica todas las reglas de negocio de una devolucion con renglones sin acceder a la base de datos.
 * Es pura a proposito: asi se prueba con datos de ejemplo sin conectarse a Supabase.
 * El orden de las comprobaciones es parte del contrato: 404 (productos, venta); 400 (producto entregado inactivo,
 * cantidad que redondeada a 3 decimales queda en cero, cantidades enteras, bolsa abierta y peso); 409 (venta anulada, pendiente de pago o fiada); por cada renglon devuelto, en el
 * orden del pedido, 400 (producto ausente del ticket), 409 (cantidad) y 409 (sin monto); 400 (lo entregado no cubre los
 * cambios); el medio de pago (400, 404) y el efectivo (400); 409 (sin caja) y por ultimo 409 (stock insuficiente).
 * Todo valor que no entre en su columna (subtotal, valor devuelto, monto reembolsado, saldo, stock resultante) es un 400
 * en el punto donde se calcula, antes de escribir nada.
 * Todo importe y toda cantidad se calcula con Decimal exacto, sin pasar por `number`.
 * @param input Cuerpo validado de la devolucion.
 * @param lectura Recursos leidos de la BD dentro de la transaccion, con las filas ya bloqueadas.
 * @returns Los renglones valuados, los totales, el cobro y los movimientos de stock, listos para persistir.
 * @throws {ErrorNegocioDevolucion} Segun la regla que falle. Se lanza como objeto puro, no como Error.
 */
export function calcularDevolucion(input: RegistrarDevolucionInput, lectura: LecturaDevolucion): DevolucionCalculada {
  // --- RECURSOS ---
  // Todos los 404 antes de cualquier otra regla: primero los productos devueltos y despues los entregados
  const devueltosEncontrados = input.renglonesDevueltos.map((renglon) => ({
    renglon,
    producto: buscarProductoLeido(lectura.productos, renglon.idProductoDevuelto),
  }));
  const entregadosEncontrados = input.renglonesEntregados.map((renglon) => ({
    renglon,
    producto: buscarProductoLeido(lectura.productos, renglon.idProductoEntregado),
  }));
  const { venta } = lectura;
  if (venta === null) {
    throw crearErrorVentaOriginalNoExiste(input.idVentaOriginal);
  }

  // --- ENTREGADOS: PRODUCTO ACTIVO, CANTIDAD ENTERA Y SUBTOTAL ---
  const entregadosPreparados: EntregadoPreparado[] = [];
  for (const [posicion, { renglon, producto }] of entregadosEncontrados.entries()) {
    // El devuelto puede estar inactivo (se pudo desactivar despues de venderlo); el entregado sale hoy del local
    if (!producto.activo) {
      throw crearErrorProductoEntregadoInactivo(producto.nombre);
    }
    const cantidad = redondearACantidad(aDecimal(renglon.cantidadEntregada));
    // El esquema solo pide "mayor a cero": 1e-10 lo cumple y al redondear a 3 decimales queda en cero
    if (!cantidad.gt(0)) {
      throw crearErrorCantidadRedondeadaACero(producto.nombre, "entregada");
    }
    validarCantidadEntera(producto, cantidad);
    const subtotal = calcularSubtotal(producto.precioVenta, cantidad);
    if (subtotal.gt(MAXIMO_IMPORTE_12_2)) {
      throw crearErrorValorExcedeMaximo("El valor de lo entregado");
    }
    entregadosPreparados.push({
      producto,
      calculado: {
        orden: posicion + 1,
        idProducto: producto.idProducto,
        cantidad,
        precioUnitario: producto.precioVenta,
        // El costo se congela del entregado, igual que en el cambio
        costoUnitarioCongelado: producto.costoActual,
        subtotal,
      },
    });
  }

  // --- DEVUELTOS: CANTIDAD ENTERA, BOLSA ABIERTA Y PESO ---
  const devueltosPreparados: DevueltoPreparado[] = [];
  for (const { renglon, producto } of devueltosEncontrados) {
    const cantidad = redondearACantidad(aDecimal(renglon.cantidadDevuelta));
    if (!cantidad.gt(0)) {
      throw crearErrorCantidadRedondeadaACero(producto.nombre, "devuelta");
    }
    validarCantidadEntera(producto, cantidad);
    // La misma regla de bolsa abierta y de peso que el cambio y el reembolso
    const ingreso = calcularIngresoAlStock(renglon, producto, cantidad);
    devueltosPreparados.push({ renglon, producto, cantidad, ingreso });
  }

  // --- VENTA PAGADA ---
  // El estado va antes que la marca de fiada: un fiado sin cobrar informa que esta pendiente
  validarVentaAdmiteDevolucion(venta);

  // --- VALUACION DE LOS RENGLONES DEVUELTOS ---
  const renglonesDevueltos = valuarRenglonesDevueltos(devueltosPreparados, venta, lectura.devueltoPrevio);

  // --- TOTALES Y SALDO NETO ---
  const renglonesEntregados = entregadosPreparados.map((preparado) => preparado.calculado);
  const valorCambios = sumarValores(renglonesDevueltos.filter((renglon) => renglon.resolucion === "CAMBIO"));
  const valorReembolsos = sumarValores(renglonesDevueltos.filter((renglon) => renglon.resolucion === "REEMBOLSO"));
  // Cada renglon entra en su columna, pero la suma de los reembolsos es la que se guarda en `monto_reembolsado`
  if (valorReembolsos.gt(MAXIMO_IMPORTE_12_2)) {
    throw crearErrorValorExcedeMaximo("El monto reembolsado");
  }
  const valorEntregado = renglonesEntregados.reduce((suma, renglon) => suma.plus(renglon.subtotal), new Decimal(0));
  const saldoNeto = calcularSaldoNeto(valorEntregado, valorCambios, valorReembolsos);

  // --- COBRO O DEVOLUCION DEL NETO ---
  const cobro = resolverCobro(input, lectura, saldoNeto);

  // --- CAJA ---
  // Se exige aunque el neto sea 0 porque `idCaja` es obligatorio en el modelo
  if (lectura.idCaja === null) {
    throw crearErrorSinCajaParaDevolucion();
  }

  // --- STOCK ---
  const movimientosStock = calcularMovimientosDeStock(lectura.productos, renglonesDevueltos, renglonesEntregados);

  return {
    renglonesDevueltos,
    renglonesEntregados,
    valorCambios,
    valorReembolsos,
    valorEntregado,
    saldoNeto,
    ...cobro,
    idCaja: lectura.idCaja,
    movimientosStock,
  };
}

// --- REGLAS AUXILIARES ---

/**
 * Busca un producto entre los leidos.
 * @throws {ErrorNegocioCambio} 404 si el producto no existe.
 */
function buscarProductoLeido(productos: ProductoBloqueado[], idProducto: number): ProductoBloqueado {
  const producto = productos.find((candidato) => candidato.idProducto === idProducto);
  if (producto === undefined) {
    throw crearErrorProductoNoExiste(idProducto);
  }
  return producto;
}

/**
 * Exige que la venta este pagada y no haya sido fiada: solo asi hay un pago real sobre el que prorratear.
 * @throws {ErrorNegocioDevolucion} 409 si esta anulada, pendiente de pago o fue fiada.
 */
function validarVentaAdmiteDevolucion(venta: VentaParaReembolso): void {
  if (venta.estado === "ANULADA") {
    throw crearErrorDevolucionVentaAnulada(venta.idVenta);
  }
  if (venta.estado === "PENDIENTE_PAGO") {
    throw crearErrorDevolucionVentaPendientePago(venta.idVenta);
  }
  if (venta.esFiada) {
    throw crearErrorDevolucionVentaFiada(venta.idVenta);
  }
}

/**
 * Valua cada renglon devuelto con lo realmente pagado, prorrateado: la formula de `calcularMontoReembolsable`
 * (descuento manual y ajuste del medio incluidos; con bolsa abierta, proporcional al peso).
 * Los renglones se valuan en el orden del pedido y cada uno suma al "ya reconocido" que topea al siguiente: asi lo
 * reconocido de la venta (devoluciones anteriores mas este documento) nunca supera lo pagado, y el redondeo a centavos
 * por renglon no puede devolver de mas (puede quedar un centavo sin devolver).
 * @param devueltos Renglones con su producto, cantidad e ingreso al stock.
 * @param venta Venta de origen, con sus detalles y lo pagado.
 * @param devueltoPrevio Lo ya devuelto de la venta por devoluciones activas anteriores.
 * @returns Los renglones listos para persistir, con su valor prorrateado.
 * @throws {ErrorNegocioCambio} 400 si el producto no figura en el ticket o 409 si la cantidad supera lo disponible.
 * @throws {ErrorNegocioDevolucion} 409 si no queda monto reconocible.
 */
function valuarRenglonesDevueltos(
  devueltos: DevueltoPreparado[],
  venta: VentaParaReembolso,
  devueltoPrevio: DevueltoPrevio[],
): RenglonDevueltoCalculado[] {
  let valorYaReconocido = devueltoPrevio.reduce((suma, previo) => suma.plus(previo.valor), new Decimal(0));
  const renglones: RenglonDevueltoCalculado[] = [];

  for (const [posicion, { renglon, producto, cantidad, ingreso }] of devueltos.entries()) {
    const cantidadYaDevuelta = devueltoPrevio
      .filter((previo) => previo.idProducto === producto.idProducto)
      .reduce((suma, previo) => suma.plus(previo.cantidad), new Decimal(0));

    // Producto ausente del ticket (400) o cantidad mayor a lo vendido menos lo ya devuelto (409)
    const { lineas, precioUnitario } = validarCantidadDisponible(
      venta.detalles,
      venta.idVenta,
      producto.idProducto,
      cantidad,
      cantidadYaDevuelta,
    );

    const valorProrrateado = calcularMontoReembolsable(venta, lineas, cantidad, ingreso, valorYaReconocido);
    if (!valorProrrateado.gt(0)) {
      throw crearErrorSinMontoDevolvible(venta.idVenta, producto.idProducto);
    }
    // El valor no puede superar lo pagado, pero lo pagado es una suma de pagos y puede no entrar en la columna
    if (valorProrrateado.gt(MAXIMO_IMPORTE_12_2)) {
      throw crearErrorValorExcedeMaximo(`El valor devuelto del producto ${producto.idProducto}`);
    }
    valorYaReconocido = valorYaReconocido.plus(valorProrrateado);

    renglones.push({
      orden: posicion + 1,
      idProducto: producto.idProducto,
      cantidad,
      esBolsaAbierta: renglon.esBolsaAbierta,
      // Con bolsa abierta el ingreso trae el peso devuelto (el informado o el nominal); la base exige que figure
      pesoDevuelto: ingreso.pesoNominalUnitario === null ? null : ingreso.cantidadStockIngresado,
      resolucion: renglon.resolucion,
      motivo: renglon.motivoCambio,
      precioUnitario,
      valorProrrateado,
      idProductoStockIngresado: ingreso.idProductoStockIngresado,
      cantidadStockIngresado: ingreso.cantidadStockIngresado,
    });
  }
  return renglones;
}

/** Suma el valor prorrateado de un conjunto de renglones devueltos. */
function sumarValores(renglones: RenglonDevueltoCalculado[]): Decimal {
  return renglones.reduce((suma, renglon) => suma.plus(renglon.valorProrrateado), new Decimal(0));
}

/**
 * Calcula el saldo neto del documento: `entregado - cambios - reembolsos` (equivale a entregado - devuelto).
 * Positivo es dinero que entra a la caja; negativo, dinero que sale. Antes exige que lo entregado cubra los renglones
 * CAMBIO: un cambio no devuelve dinero, el dinero que sale es solo el de los renglones REEMBOLSO.
 * @param valorEntregado Suma de lo entregado a precio de lista.
 * @param valorCambios Suma de los renglones devueltos con resolucion CAMBIO.
 * @param valorReembolsos Suma de los renglones devueltos con resolucion REEMBOLSO.
 * @returns El saldo neto con signo, redondeado a centavos por construccion (suma de importes de centavos).
 * @throws {ErrorNegocioDevolucion} 400 si lo entregado no cubre los cambios.
 * @throws {ErrorNegocioCambio} 400 si el saldo no entra en su columna.
 */
export function calcularSaldoNeto(valorEntregado: Decimal, valorCambios: Decimal, valorReembolsos: Decimal): Decimal {
  if (valorEntregado.lt(valorCambios)) {
    throw crearErrorEntregadoNoCubreCambio(valorEntregado.toFixed(2), valorCambios.toFixed(2));
  }
  const saldoNeto = valorEntregado.minus(valorCambios).minus(valorReembolsos);
  if (saldoNeto.abs().gt(MAXIMO_IMPORTE_12_2)) {
    throw crearErrorValorExcedeMaximo("El saldo neto");
  }
  // El saldo a cobrar tambien se guarda en `saldo_resultante`, que es decimal(10,2) y admite menos que `saldo_neto`
  if (saldoNeto.gt(MAXIMO_IMPORTE_10_2)) {
    throw crearErrorValorExcedeMaximo("El saldo a cobrar");
  }
  return saldoNeto;
}

/**
 * Resuelve el cobro o la devolucion del neto: medio de pago, monto recibido y vuelto.
 * Con neto 0 no hay movimiento: el medio, el monto recibido y el vuelto quedan nulos y los del body se ignoran.
 * Con neto distinto de 0 el medio es obligatorio, debe existir y estar activo (cualquiera; no se aplica recargo ni descuento).
 * El monto recibido solo corresponde al efectivo y a un neto positivo (se cobra): es la regla del saldo de un cambio.
 * Con neto negativo se devuelve dinero y `montoRecibido` se ignora, como en el reembolso.
 * @throws {ErrorNegocioDevolucion} 400 si falta el medio.
 * @throws {ErrorNegocioCambio} 404 si el medio no existe, 400 si esta inactivo o el efectivo es invalido.
 */
function resolverCobro(
  input: RegistrarDevolucionInput,
  lectura: LecturaDevolucion,
  saldoNeto: Decimal,
): Pick<DevolucionCalculada, "idMedioPago" | "montoRecibido" | "vuelto"> {
  if (saldoNeto.isZero()) {
    return { idMedioPago: null, montoRecibido: null, vuelto: null };
  }
  if (input.idMedioPago === undefined) {
    throw crearErrorMedioPagoRequeridoDevolucion(saldoNeto.toFixed(2));
  }
  const medioPago = validarMedioPago(input.idMedioPago, lectura.medioPago);
  if (saldoNeto.isNegative()) {
    return { idMedioPago: medioPago.idMedioPago, montoRecibido: null, vuelto: null };
  }
  return {
    idMedioPago: medioPago.idMedioPago,
    ...calcularMontoRecibidoYVueltoCambio(medioPago.idMedioPago, medioPago.tipo, input.montoRecibido, saldoNeto),
  };
}

/**
 * Calcula los cambios de stock de un documento, uno por producto: lo devuelto ingresa (al mismo producto, o a su granel
 * con bolsa abierta) y lo entregado descuenta. Con el mismo producto en ambos lados se aplica la diferencia.
 * El stock debe cubrir lo entregado sin contar lo que ingresa, igual que el cambio: las filas ya estan bloqueadas, asi
 * que el stock leido es el real y no puede cambiar hasta el fin de la transaccion.
 * @param productos Productos leidos con su stock, incluidos los granel que reciben bolsa abierta.
 * @param devueltos Renglones devueltos ya valuados.
 * @param entregados Renglones entregados ya valuados.
 * @returns Los movimientos con diferencia distinta de cero, ordenados por `idProducto` ascendente.
 * @throws {ErrorNegocioDevolucion} 409 si el stock no cubre lo entregado de un producto.
 * @throws {ErrorNegocioCambio} 400 si el stock resultante no entra en su columna.
 */
export function calcularMovimientosDeStock(
  productos: ProductoBloqueado[],
  devueltos: RenglonDevueltoCalculado[],
  entregados: RenglonEntregadoCalculado[],
): MovimientoDeStock[] {
  const ingresos = new Map<number, Decimal>();
  for (const renglon of devueltos) {
    const acumulado = ingresos.get(renglon.idProductoStockIngresado) ?? new Decimal(0);
    ingresos.set(renglon.idProductoStockIngresado, acumulado.plus(renglon.cantidadStockIngresado));
  }
  const egresos = new Map<number, Decimal>();
  for (const renglon of entregados) {
    const acumulado = egresos.get(renglon.idProducto) ?? new Decimal(0);
    egresos.set(renglon.idProducto, acumulado.plus(renglon.cantidad));
  }

  // Orden fijo por producto: el mismo en el que el repositorio bloqueo las filas
  const idsProductos = [...new Set([...ingresos.keys(), ...egresos.keys()])].sort((primero, segundo) => primero - segundo);
  const movimientos: MovimientoDeStock[] = [];
  for (const idProducto of idsProductos) {
    const producto = buscarProductoLeido(productos, idProducto);
    const ingreso = ingresos.get(idProducto) ?? new Decimal(0);
    const egreso = egresos.get(idProducto) ?? new Decimal(0);
    if (producto.stockFisico.lt(egreso)) {
      throw crearErrorStockInsuficienteDevolucion(idProducto);
    }
    const delta = ingreso.minus(egreso);
    if (producto.stockFisico.plus(delta).gt(MAXIMO_CANTIDAD_10_3)) {
      throw crearErrorValorExcedeMaximo("El stock resultante");
    }
    if (!delta.isZero()) {
      movimientos.push({ idProducto, delta });
    }
  }
  return movimientos;
}

/**
 * Deriva el tipo del documento de las resoluciones de sus renglones devueltos: solo CAMBIO, solo REEMBOLSO o MIXTO.
 * @param resoluciones Resolucion de cada renglon devuelto (al menos una).
 */
export function determinarTipoDevolucion(resoluciones: ResolucionDevolucion[]): TipoDevolucion {
  const hayCambio = resoluciones.includes("CAMBIO");
  const hayReembolso = resoluciones.includes("REEMBOLSO");
  if (hayCambio && hayReembolso) {
    return "MIXTO";
  }
  return hayReembolso ? "REEMBOLSO" : "CAMBIO";
}

// --- REVERSION DE STOCK (ANULACION) ---

/**
 * Calcula los cambios de stock que deshacen una devolucion: es la inversa exacta de `calcularMovimientosDeStock`. Lo que
 * ingreso con lo devuelto se descuenta y lo entregado se repone, con UN movimiento neto por producto.
 * Se deriva de los renglones guardados (lo que realmente ingreso, por ejemplo los kilos del granel de una bolsa abierta) y
 * nunca de las columnas espejo del encabezado, que solo reflejan el primer renglon, ni del peso unitario actual, que pudo
 * cambiar desde el alta.
 * Va por el neto y no renglon por renglon porque el alta guardo el neto: con el mismo producto en ambos lados solo importa
 * que el stock final no quede negativo, y aplicar un solo movimiento hace que el resultado no dependa del orden.
 * La acumulacion esta duplicada a proposito respecto del alta (para no tocarla); `delta` de cada producto es exactamente
 * el opuesto del que calcula `calcularMovimientosDeStock` sobre los mismos renglones.
 * @param devueltos Renglones devueltos del documento: solo se usa el producto que recibio el stock y cuanto recibio.
 * @param entregados Renglones entregados del documento: solo se usa el producto y la cantidad.
 * @returns Los movimientos con diferencia distinta de cero, ordenados por `idProducto` ascendente (el orden de bloqueo).
 */
export function calcularReversionDeStock(
  devueltos: ReadonlyArray<Pick<RenglonDevueltoCalculado, "idProductoStockIngresado" | "cantidadStockIngresado">>,
  entregados: ReadonlyArray<Pick<RenglonEntregadoCalculado, "idProducto" | "cantidad">>,
): MovimientoDeStock[] {
  const ingresos = new Map<number, Decimal>();
  for (const renglon of devueltos) {
    const acumulado = ingresos.get(renglon.idProductoStockIngresado) ?? new Decimal(0);
    ingresos.set(renglon.idProductoStockIngresado, acumulado.plus(renglon.cantidadStockIngresado));
  }
  const egresos = new Map<number, Decimal>();
  for (const renglon of entregados) {
    const acumulado = egresos.get(renglon.idProducto) ?? new Decimal(0);
    egresos.set(renglon.idProducto, acumulado.plus(renglon.cantidad));
  }

  // Orden fijo por producto: el mismo en el que el repositorio bloquea las filas
  const idsProductos = [...new Set([...ingresos.keys(), ...egresos.keys()])].sort((primero, segundo) => primero - segundo);
  const movimientos: MovimientoDeStock[] = [];
  for (const idProducto of idsProductos) {
    // El alta sumo lo ingresado y resto lo entregado: aca se repone lo entregado y se descuenta lo ingresado
    const delta = (egresos.get(idProducto) ?? new Decimal(0)).minus(ingresos.get(idProducto) ?? new Decimal(0));
    if (!delta.isZero()) {
      movimientos.push({ idProducto, delta });
    }
  }
  return movimientos;
}

/**
 * Verifica que aplicar la reversion no deje ningun stock negativo (el stock ya esta bloqueado: no puede cambiar hasta el
 * fin de la transaccion). Solo un movimiento negativo puede fallar; si el mismo producto esta en ambos lados, el movimiento
 * ya es el neto, asi que solo se rechaza si el stock final quedaria por debajo de cero.
 * @param movimientos Movimientos de la reversion (`calcularReversionDeStock`).
 * @param stocks Stock de cada producto con movimiento, leido con su fila bloqueada.
 * @throws {ErrorNegocioDevolucion} 409 `STOCK_INSUFICIENTE_PARA_REVERTIR` con el producto y la cantidad que faltaria descontar.
 */
export function verificarStockParaRevertir(movimientos: ReadonlyArray<MovimientoDeStock>, stocks: ReadonlyArray<StockDeProducto>): void {
  for (const movimiento of movimientos) {
    const stock = stocks.find((candidato) => candidato.idProducto === movimiento.idProducto);
    if (stock === undefined) {
      // Inalcanzable: las claves foraneas de los renglones hacia `productos` son RESTRICT, asi que el producto existe
      throw new Error(`No se pudo leer el stock del producto ${movimiento.idProducto} para revertir la devolucion`);
    }
    if (stock.stockFisico.plus(movimiento.delta).isNegative()) {
      throw crearErrorStockInsuficienteParaRevertirDevolucion(stock.nombre, movimiento.delta.abs().toFixed(3));
    }
  }
}
