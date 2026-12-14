import { aDecimal, Decimal, redondearACantidad, redondearAMoneda } from "../../shared/decimal.js";
import { formatearNumeroDevolucion } from "../../shared/numeracion-comprobantes.js";
import { evaluarBolsaAbierta } from "../inventario/inventario.service.js";
import {
  calcularDesplazamiento,
  calcularInicioDiaArgentina,
  calcularLimiteVentana,
  calcularTotalPaginas,
  LIMITE_MINUTOS_ANULACION,
} from "../ventas/ventas.service.js";
import type { TipoMedioPago } from "../ventas/ventas.types.js";
import {
  crearErrorAnularCambioConRenglones,
  crearErrorBolsaAbiertaNoPermitida,
  crearErrorCambioConRenglones,
  crearErrorCambioNoEncontrado,
  crearErrorCambioYaAnulado,
  crearErrorPlazoVencidoCambio,
  crearErrorSinCajaParaAnularCambio,
  crearErrorSinCajaParaAnularReembolso,
  crearErrorCantidadExcedeVenta,
  crearErrorCantidadNoEntera,
  crearErrorMedioPagoInactivo,
  crearErrorMedioPagoNoExiste,
  crearErrorMedioPagoRequerido,
  crearErrorMontoRecibidoInsuficiente,
  crearErrorMontoRecibidoNoEfectivo,
  crearErrorPesoDevueltoExcedeBolsa,
  crearErrorPesoDevueltoNoPositivo,
  crearErrorProductoEntregadoInactivo,
  crearErrorProductoNoExiste,
  crearErrorProductoNoFiguraEnVenta,
  crearErrorReembolsoVentaAnulada,
  crearErrorReembolsoVentaFiada,
  crearErrorReembolsoVentaPendientePago,
  crearErrorSinMontoReembolsable,
  crearErrorSaldoNegativo,
  crearErrorValorExcedeMaximo,
  crearErrorVentaOriginalAnulada,
  crearErrorVentaOriginalNoExiste,
  crearErrorVentaOriginalPendientePago,
} from "./cambios-mercaderia.errors.js";
import {
  anularCambioAtomico,
  buscarDetalleCambio,
  buscarHistorialCambios,
  registrarCambioAtomico,
  registrarReembolsoAtomico,
} from "./cambios-mercaderia.repository.js";
import type {
  AnularCambioInput,
  AnularCambioResponse,
  CambioAnulable,
  CambioCalculado,
  CambioDetalle,
  CambioDetalleLeido,
  CambioHistorial,
  CambioRegistrado,
  CambioPersistido,
  ConsultarCambioInput,
  ConsultarCambioResponse,
  ConsultarHistorialCambiosInput,
  ConsultarHistorialCambiosResponse,
  DecisionAnulacionCambio,
  DetalleVentaLeido,
  DetalleVentaParaReembolso,
  EstadoCambioHistorial,
  FilaHistorialCambio,
  FiltroHistorialCambios,
  IngresoAlStockCalculado,
  LecturaCambio,
  LecturaReembolso,
  MedioPagoParaCambio,
  OperacionReversionStock,
  ProductoParaCambio,
  ReembolsoCalculado,
  RegistrarCambioInput,
  RegistrarCambioResponse,
  RegistrarReembolsoInput,
  ResultadoAltaReembolso,
  TipoCambio,
  VentaOriginalLeida,
  VentaParaReembolso,
} from "./cambios-mercaderia.types.js";

// --- CONSTANTES ---

/** Máximo de una columna decimal(10,3): 9.999.999,999. */
const MAXIMO_CANTIDAD_COLUMNA = new Decimal("9999999.999");

/** Máximo de una columna decimal(10,2): 99.999.999,99. */
const MAXIMO_IMPORTE_COLUMNA = new Decimal("99999999.99");

/** Milisegundos que dura un minuto, para convertir la ventana de modificación a un instante. */
const MILISEGUNDOS_POR_MINUTO = 60_000;

// --- ORQUESTACIÓN ---

/**
 * Registra un cambio de mercadería: calcula con reglas puras y persiste en una única transacción.
 * El cálculo se inyecta al repositorio como función para que corra dentro de la transacción,
 * con los datos leídos en ese mismo momento. El repositorio relee el cambio creado dentro de esa misma
 * transacción, así que lo que se devuelve es lo que quedó guardado.
 * @param input Cuerpo ya validado por Zod más el usuario del token.
 * @returns Respuesta lista para enviar al frontend: los campos planos de siempre más el detalle completo.
 * @throws {ErrorNegocioCambio} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function registrarCambio(input: RegistrarCambioInput): Promise<RegistrarCambioResponse> {
  const { persistido, detalle } = await registrarCambioAtomico(input, (lectura) => calcularCambio(input, lectura));

  return {
    exito: true,
    mensaje: persistido.saldo.gt(0)
      ? "Cambio registrado, stock actualizado y saldo asentado en caja"
      : "Cambio registrado y stock actualizado",
    // El reloj se toma después de confirmar la transacción: es lo más cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    // Los campos planos van primero: si el detalle repite un nombre (idCambio, fechaHora, estado, saldoResultante), prevalece el detalle
    cambio: { ...convertirCamposPlanosDelCambio(persistido), ...construirDetalleCambio(detalle) },
  };
}

/**
 * Registra un reembolso: el cliente devuelve un producto de una venta, no se lleva nada y recibe el dinero.
 * Igual que el alta de un cambio, el cálculo puro se inyecta al repositorio para que corra dentro de la transacción.
 * @param input Cuerpo ya validado por Zod más el usuario del token.
 * @returns La misma forma que el alta de un cambio, con `tipo` REEMBOLSO y los datos del entregado en nulo.
 * @throws {ErrorNegocioCambio} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function registrarReembolso(input: RegistrarReembolsoInput): Promise<RegistrarCambioResponse> {
  const resultado = await registrarReembolsoAtomico(input, (lectura) => calcularReembolso(input, lectura));

  return {
    exito: true,
    mensaje: "Reembolso registrado y stock actualizado",
    // El reloj se toma después de confirmar la transacción, igual que en el alta de un cambio
    fechaHoraServidor: new Date().toISOString(),
    cambio: { ...convertirCamposPlanosDelReembolso(input, resultado), ...construirDetalleCambio(resultado.detalle) },
  };
}

// --- CÁLCULO PURO DEL REEMBOLSO ---

/**
 * Aplica todas las reglas de negocio de un reembolso sin acceder a la base de datos.
 * El orden de las comprobaciones es parte del contrato: 404 (producto, venta), 400 (cantidad, bolsa abierta y peso),
 * 409 (venta anulada, pendiente de pago o fiada), 400 (producto ausente en el ticket), 409 (cantidad), 409 (sin monto)
 * y por último el medio de pago (404, 400). La falta de caja la resuelve el repositorio después de este cálculo.
 * @param input Cuerpo validado del reembolso.
 * @param lectura Recursos leídos de la BD dentro de la transacción.
 * @returns Cantidades, producto que recibe el ingreso, monto a devolver y medio, listos para persistir.
 * @throws {ErrorNegocioCambio} Según la regla que falle. Se lanza como objeto puro, no como Error.
 */
export function calcularReembolso(input: RegistrarReembolsoInput, lectura: LecturaReembolso): ReembolsoCalculado {
  // --- RECURSOS ---
  const { devuelto, ventaOriginal } = lectura;
  if (devuelto === null) {
    throw crearErrorProductoNoExiste(input.idProductoDevuelto);
  }
  if (ventaOriginal === null) {
    throw crearErrorVentaOriginalNoExiste(input.idVentaOriginal);
  }

  // --- CANTIDAD E INGRESO AL STOCK ---
  // El devuelto puede estar inactivo, igual que en un cambio
  const cantidadDevuelta = redondearACantidad(aDecimal(input.cantidadDevuelta));
  validarCantidadEntera(devuelto, cantidadDevuelta);
  const ingreso = calcularIngresoAlStock(input, devuelto, cantidadDevuelta);

  // --- VENTA PAGADA ---
  // El estado va antes que la marca de fiada: un fiado sin cobrar informa que está pendiente
  if (ventaOriginal.estado === "ANULADA") {
    throw crearErrorReembolsoVentaAnulada(ventaOriginal.idVenta);
  }
  if (ventaOriginal.estado === "PENDIENTE_PAGO") {
    throw crearErrorReembolsoVentaPendientePago(ventaOriginal.idVenta);
  }
  if (ventaOriginal.esFiada) {
    throw crearErrorReembolsoVentaFiada(ventaOriginal.idVenta);
  }

  // --- CANTIDAD DISPONIBLE Y MONTO ---
  const { lineas, precioUnitario } = validarCantidadDisponible(
    ventaOriginal.detalles,
    ventaOriginal.idVenta,
    devuelto.idProducto,
    cantidadDevuelta,
    lectura.cantidadYaDevuelta,
  );
  const montoReembolsado = calcularMontoReembolsable(
    ventaOriginal,
    lineas,
    cantidadDevuelta,
    ingreso,
    lectura.montoYaReembolsado,
  );
  if (!montoReembolsado.gt(0)) {
    throw crearErrorSinMontoReembolsable(ventaOriginal.idVenta);
  }

  return {
    cantidadDevuelta,
    idProductoStockIngresado: ingreso.idProductoStockIngresado,
    cantidadStockIngresado: ingreso.cantidadStockIngresado,
    precioUnitarioDevuelto: precioUnitario,
    montoReembolsado,
    idMedioPago: validarMedioPago(input.idMedioPago, lectura.medioPago).idMedioPago,
  };
}

/**
 * Calcula cuánto de lo pagado corresponde a lo devuelto:
 * `pagado × (subtotal del producto ÷ subtotal de la venta) × (unidades devueltas ÷ unidades vendidas)`.
 * Así el descuento manual y el recargo o descuento del medio se reparten en proporción. Con bolsa abierta, las
 * unidades devueltas son la fracción `peso devuelto ÷ peso nominal`. Se multiplica primero, se divide una sola vez y
 * se redondea una sola vez a centavos. El resultado nunca supera lo pagado menos lo ya reembolsado de la venta: el
 * redondeo de varias devoluciones parciales no puede devolver de más (sí puede quedar un centavo sin devolver).
 * Ejemplo: dos productos de 5000 pagados 9000 → devolver uno reembolsa 4500.
 * @param venta Totales de la venta: lo pagado y el subtotal bruto.
 * @param lineas Líneas de la venta con el producto devuelto (más de una solo en datos antiguos).
 * @param ingreso Peso devuelto (en `cantidadStockIngresado`) y peso nominal de una bolsa, si es bolsa abierta.
 * @returns El monto en pesos; 0 si no queda nada para devolver.
 */
export function calcularMontoReembolsable(
  venta: Pick<VentaParaReembolso, "totalPagado" | "subtotalBruto">,
  lineas: DetalleVentaParaReembolso[],
  cantidadDevuelta: Decimal,
  ingreso: IngresoAlStockCalculado,
  montoYaReembolsado: Decimal,
): Decimal {
  const cantidadVendida = lineas.reduce((suma, linea) => suma.plus(linea.cantidad), new Decimal(0));
  const subtotalDelProducto = lineas.reduce((suma, linea) => suma.plus(linea.subtotal), new Decimal(0));
  // Una venta sin importe no tiene nada para devolver (y así no se divide por cero)
  if (!venta.subtotalBruto.gt(0) || !cantidadVendida.gt(0)) {
    return new Decimal(0);
  }

  const unidades = ingreso.pesoNominalUnitario === null ? cantidadDevuelta : ingreso.cantidadStockIngresado;
  const pesoPorUnidad = ingreso.pesoNominalUnitario ?? new Decimal(1);
  const proporcional = redondearAMoneda(
    venta.totalPagado
      .mul(subtotalDelProducto)
      .mul(unidades)
      .div(cantidadVendida.mul(venta.subtotalBruto).mul(pesoPorUnidad)),
  );

  const sinReembolsar = venta.totalPagado.minus(montoYaReembolsado);
  const disponible = sinReembolsar.isNegative() ? new Decimal(0) : sinReembolsar;
  return proporcional.gt(disponible) ? disponible : proporcional;
}

// --- CÁLCULO PURO ---

/**
 * Aplica todas las reglas de negocio de un cambio sin acceder a la base de datos.
 * Es pura a propósito: así se prueba con datos de ejemplo sin conectarse a Supabase.
 * El orden de las comprobaciones es parte del contrato: 404 (devuelto, entregado, venta), 400 (entregado inactivo,
 * cantidades, bolsa abierta y peso devuelto), vínculo con la venta (409 estado, 400 producto ausente, 409 exceso) y por
 * último el saldo, el medio de pago y el efectivo. El vínculo va antes que el saldo porque el precio del devuelto sale del ticket.
 * La falta de caja y el stock insuficiente del entregado los resuelve el repositorio después de este cálculo.
 * Todo importe y todo peso se calcula con Decimal exacto, sin pasar por `number`.
 * @param input Cuerpo validado del cambio.
 * @param lectura Recursos leídos de la BD dentro de la transacción.
 * @returns Cantidades, precios, crédito, saldo, cobro y producto que recibe el ingreso, listos para persistir.
 * @throws {ErrorNegocioCambio} Recurso inexistente (404), regla de bolsa, peso, cantidad, saldo, medio o efectivo inválido (400),
 * venta anulada, pendiente de pago o cantidad excedida (409). Se lanza como objeto puro, no como Error.
 */
export function calcularCambio(input: RegistrarCambioInput, lectura: LecturaCambio): CambioCalculado {
  // --- RECURSOS ---
  const { devuelto, entregado, ventaOriginal } = lectura;
  if (devuelto === null) {
    throw crearErrorProductoNoExiste(input.idProductoDevuelto);
  }
  if (entregado === null) {
    throw crearErrorProductoNoExiste(input.idProductoEntregado);
  }
  if (input.idVentaOriginal !== undefined && ventaOriginal === null) {
    throw crearErrorVentaOriginalNoExiste(input.idVentaOriginal);
  }

  // --- ENTREGADO Y CANTIDADES ---
  // El devuelto puede estar inactivo (se pudo desactivar después de venderlo); el entregado sale hoy del local
  if (!entregado.activo) {
    throw crearErrorProductoEntregadoInactivo(entregado.nombre);
  }
  // La BD guarda 3 decimales: se normaliza la cantidad igual que lo hacía el redondeo a milésimas
  const cantidadDevuelta = redondearACantidad(aDecimal(input.cantidadDevuelta));
  const cantidadEntregada = redondearACantidad(aDecimal(input.cantidadEntregada));
  validarCantidadEntera(devuelto, cantidadDevuelta);
  validarCantidadEntera(entregado, cantidadEntregada);

  // --- INGRESO AL STOCK ---
  const ingreso = calcularIngresoAlStock(input, devuelto, cantidadDevuelta);

  // --- VÍNCULO CON LA VENTA ORIGINAL ---
  // Con ticket, el devuelto vale lo que se pagó por él; sin ticket, su precio actual
  const precioUnitarioDevuelto =
    ventaOriginal === null
      ? devuelto.precioVenta
      : validarVentaOriginal(ventaOriginal, devuelto.idProducto, cantidadDevuelta, lectura.cantidadYaDevuelta);

  // --- VALORES, SALDO Y COBRO ---
  const valorDevuelto = calcularCreditoDevuelto(precioUnitarioDevuelto, cantidadDevuelta, ingreso);
  const valorEntregado = calcularSubtotal(entregado.precioVenta, cantidadEntregada);
  const saldo = calcularSaldo(valorDevuelto, valorEntregado);
  const cobro = resolverCobro(input, lectura, saldo);

  return {
    cantidadDevuelta,
    idProductoStockIngresado: ingreso.idProductoStockIngresado,
    cantidadStockIngresado: ingreso.cantidadStockIngresado,
    precioUnitarioDevuelto,
    cantidadEntregada,
    precioUnitarioEntregado: entregado.precioVenta,
    // El costo se congela del entregado; el del devuelto no se guarda (el modelo no tiene dónde)
    costoUnitarioEntregado: entregado.costoActual,
    valorDevuelto,
    valorEntregado,
    saldo,
    ...cobro,
  };
}

// --- REGLAS AUXILIARES ---

/**
 * Exige cantidad entera a un producto por unidad (1.5 bolsas no tiene sentido).
 * @throws {ErrorNegocioCambio} 400 si el producto es UNIDAD y la cantidad tiene decimales.
 */
export function validarCantidadEntera(producto: ProductoParaCambio, cantidad: Decimal): void {
  if (producto.formatoVenta === "UNIDAD" && !cantidad.isInteger()) {
    throw crearErrorCantidadNoEntera(producto.nombre);
  }
}

/**
 * Decide qué producto recibe el ingreso y cuánto entra.
 * Bolsa cerrada (o devuelto a granel): ingresa el mismo producto y la misma cantidad.
 * Bolsa abierta: ingresan al granel los kilos que informa el vendedor (`pesoDevuelto`); si no lo informa, el peso
 * nominal de las bolsas (peso por bolsa × cantidad), que es el comportamiento de antes. El peso devuelto no puede
 * superar ese peso nominal ni ser cero.
 * @throws {ErrorNegocioCambio} 400 si el producto no admite bolsa abierta, si el peso es inválido o si los kilos no entran en la columna.
 */
export function calcularIngresoAlStock(
  input: Pick<RegistrarCambioInput, "esBolsaAbierta" | "pesoDevuelto">,
  devuelto: ProductoParaCambio,
  cantidadDevuelta: Decimal,
): IngresoAlStockCalculado {
  if (!input.esBolsaAbierta) {
    return { idProductoStockIngresado: devuelto.idProducto, cantidadStockIngresado: cantidadDevuelta, pesoNominalUnitario: null };
  }

  // La misma regla que decide `permiteBolsaAbierta` en el catálogo: así no pueden divergir
  const motivo = evaluarBolsaAbierta({
    formatoVenta: devuelto.formatoVenta,
    // Solo decide si el peso está cargado y es positivo; el cálculo posterior usa el Decimal exacto
    pesoUnitarioMilesimas: devuelto.pesoUnitario === null ? null : devuelto.pesoUnitario.mul(1000).toNumber(),
    productoGranel: devuelto.productoGranel,
  });
  const { productoGranel, pesoUnitario } = devuelto;
  // Las comprobaciones de nulo son inalcanzables si `motivo` es nulo; sirven para que TypeScript lo sepa
  if (motivo !== null || productoGranel === null || pesoUnitario === null) {
    throw crearErrorBolsaAbiertaNoPermitida(devuelto.nombre, motivo ?? "no tiene producto a granel o peso cargado");
  }

  // Producto UNIDAD ya validado como entero: la cantidad son bolsas completas
  const pesoMaximo = cantidadDevuelta.mul(pesoUnitario);
  const pesoDevuelto =
    input.pesoDevuelto === undefined ? pesoMaximo : redondearACantidad(aDecimal(input.pesoDevuelto));
  if (!pesoDevuelto.gt(0)) {
    throw crearErrorPesoDevueltoNoPositivo();
  }
  if (pesoDevuelto.gt(pesoMaximo)) {
    throw crearErrorPesoDevueltoExcedeBolsa(formatearCantidad(pesoDevuelto), formatearCantidad(pesoMaximo));
  }
  if (pesoDevuelto.gt(MAXIMO_CANTIDAD_COLUMNA)) {
    throw crearErrorValorExcedeMaximo("La cantidad que ingresa al granel");
  }
  return {
    idProductoStockIngresado: productoGranel.idProducto,
    cantidadStockIngresado: pesoDevuelto,
    pesoNominalUnitario: pesoUnitario,
  };
}

/**
 * Valida el vínculo con la venta original y devuelve el precio al que se vendió el producto devuelto.
 * Si el producto figura en más de un detalle (datos antiguos), se suman las cantidades y se toma el precio del primero.
 * @param cantidadYaDevuelta Lo devuelto antes en cambios activos de esta venta y este producto.
 * @returns Precio unitario del devuelto en pesos, sin prorratear el descuento manual de la venta.
 * @throws {ErrorNegocioCambio} Venta anulada o pendiente de pago (409), producto ausente (400) o cantidad excedida (409).
 */
function validarVentaOriginal(
  ventaOriginal: VentaOriginalLeida,
  idProductoDevuelto: number,
  cantidadDevuelta: Decimal,
  cantidadYaDevuelta: Decimal,
): Decimal {
  if (ventaOriginal.estado === "ANULADA") {
    throw crearErrorVentaOriginalAnulada(ventaOriginal.idVenta);
  }
  if (ventaOriginal.estado === "PENDIENTE_PAGO") {
    throw crearErrorVentaOriginalPendientePago();
  }

  return validarCantidadDisponible(
    ventaOriginal.detalles,
    ventaOriginal.idVenta,
    idProductoDevuelto,
    cantidadDevuelta,
    cantidadYaDevuelta,
  ).precioUnitario;
}

/**
 * Comprueba que el producto figure en la venta y que la cantidad no supere lo vendido menos lo ya devuelto.
 * La comparten el cambio y el reembolso: los dos descuentan del mismo disponible del ticket.
 * Si el producto figura en más de un detalle (datos antiguos), se suman las cantidades y se toma el precio del primero.
 * @returns Las líneas del producto y el precio unitario de la primera.
 * @throws {ErrorNegocioCambio} Producto ausente (400) o cantidad excedida (409).
 */
export function validarCantidadDisponible<Detalle extends DetalleVentaLeido>(
  detalles: Detalle[],
  idVenta: number,
  idProductoDevuelto: number,
  cantidadDevuelta: Decimal,
  cantidadYaDevuelta: Decimal,
): { lineas: Detalle[]; precioUnitario: Decimal } {
  const lineas = detalles.filter((detalle) => detalle.idProducto === idProductoDevuelto);
  const primerDetalle = lineas[0];
  if (primerDetalle === undefined) {
    throw crearErrorProductoNoFiguraEnVenta(idProductoDevuelto, idVenta);
  }

  const cantidadVendida = lineas.reduce((suma, detalle) => suma.plus(detalle.cantidad), new Decimal(0));
  const cantidadRestante = cantidadVendida.minus(cantidadYaDevuelta);
  // Con datos inconsistentes (más devuelto que vendido) lo disponible es 0, nunca negativo
  const cantidadDisponible = cantidadRestante.isNegative() ? new Decimal(0) : cantidadRestante;
  if (cantidadDevuelta.gt(cantidadDisponible)) {
    throw crearErrorCantidadExcedeVenta(
      idProductoDevuelto,
      idVenta,
      formatearCantidad(cantidadDevuelta),
      formatearCantidad(cantidadDisponible),
    );
  }
  return { lineas, precioUnitario: primerDetalle.precioUnitario };
}

/** Precio unitario × cantidad, redondeado a centavos. El producto es exacto: no hay desborde posible. */
export function calcularSubtotal(precioUnitario: Decimal, cantidad: Decimal): Decimal {
  return redondearAMoneda(precioUnitario.mul(cantidad));
}

/**
 * Calcula el crédito del producto devuelto, redondeado a centavos.
 * Bolsa cerrada (o a granel): `precio unitario × cantidad devuelta`.
 * Bolsa abierta: el precio de la BOLSA (no el del granel) por la fracción que se devuelve:
 * `precio de la bolsa × (peso devuelto ÷ peso nominal)`. Se multiplica primero y se divide al final, con 40
 * dígitos de precisión, y se redondea una sola vez a 2 decimales (la mitad hacia arriba).
 * Ejemplo: bolsa de 15 kg a 60000 devuelta con 14,5 kg → 60000 × 14,5 ÷ 15 = 58000,00.
 * Sin peso devuelto, el peso es el nominal y el resultado coincide con `precio × cantidad` (sin pérdida de exactitud).
 * @param precioUnitarioDevuelto Precio unitario del devuelto (del ticket o vigente); con bolsa abierta, el de la bolsa.
 * @param cantidadDevuelta Unidades devueltas (bolsas enteras con bolsa abierta).
 * @param ingreso Peso devuelto (en `cantidadStockIngresado`) y peso nominal de una bolsa, si es bolsa abierta.
 */
function calcularCreditoDevuelto(
  precioUnitarioDevuelto: Decimal,
  cantidadDevuelta: Decimal,
  ingreso: IngresoAlStockCalculado,
): Decimal {
  if (ingreso.pesoNominalUnitario === null) {
    return calcularSubtotal(precioUnitarioDevuelto, cantidadDevuelta);
  }
  return redondearAMoneda(
    precioUnitarioDevuelto.mul(ingreso.cantidadStockIngresado).div(ingreso.pesoNominalUnitario),
  );
}

/**
 * Calcula el saldo a favor del local: el valor de lo entregado menos el crédito del devuelto, con Decimal exacto.
 * Cada lado ya viene redondeado a centavos por separado, igual que el subtotal de una línea de venta.
 * @throws {ErrorNegocioCambio} 400 si el saldo es negativo (no hay reembolsos) o no entra en su columna.
 */
function calcularSaldo(valorDevuelto: Decimal, valorEntregado: Decimal): Decimal {
  const saldo = valorEntregado.minus(valorDevuelto);

  if (saldo.lt(0)) {
    throw crearErrorSaldoNegativo(saldo.toFixed(2));
  }
  if (saldo.gt(MAXIMO_IMPORTE_COLUMNA)) {
    throw crearErrorValorExcedeMaximo("El saldo");
  }
  return saldo;
}

/**
 * Resuelve el cobro del saldo: medio de pago, monto recibido y vuelto.
 * Con saldo 0 no hay cobro: el medio, el monto recibido y el vuelto son nulos, y los que traiga el body se ignoran.
 * Con saldo mayor a 0 el medio es obligatorio, debe existir y estar activo. No hay recargo ni descuento: el monto
 * a cobrar es el saldo. El monto recibido solo corresponde al efectivo (ver `calcularMontoRecibidoYVueltoCambio`).
 * @throws {ErrorNegocioCambio} 400 si falta, está inactivo o el efectivo es inválido; 404 si el medio no existe.
 */
function resolverCobro(
  input: RegistrarCambioInput,
  lectura: LecturaCambio,
  saldo: Decimal,
): Pick<CambioCalculado, "idMedioPago" | "montoRecibido" | "vuelto"> {
  if (saldo.isZero()) {
    return { idMedioPago: null, montoRecibido: null, vuelto: null };
  }
  if (input.idMedioPago === undefined) {
    throw crearErrorMedioPagoRequerido(saldo.toFixed(2));
  }
  const medioPago = validarMedioPago(input.idMedioPago, lectura.medioPago);
  return {
    idMedioPago: medioPago.idMedioPago,
    ...calcularMontoRecibidoYVueltoCambio(medioPago.idMedioPago, medioPago.tipo, input.montoRecibido, saldo),
  };
}

/**
 * Exige que el medio de pago pedido exista y esté activo.
 * @throws {ErrorNegocioCambio} 404 si no existe; 400 si está inactivo.
 */
export function validarMedioPago(idMedioPago: number, medioPago: MedioPagoParaCambio | null): MedioPagoParaCambio {
  if (medioPago === null) {
    throw crearErrorMedioPagoNoExiste(idMedioPago);
  }
  if (!medioPago.activo) {
    throw crearErrorMedioPagoInactivo(idMedioPago);
  }
  return medioPago;
}

/**
 * Valida el monto recibido del saldo de un cambio y calcula su vuelto, con Decimal exacto.
 * Solo el efectivo admite monto recibido. Si no se informa, no se asume pago exacto: ambos quedan nulos.
 * ATENCIÓN: es la misma regla, con las mismas validaciones y los mismos mensajes, que
 * `calcularMontoRecibidoYVuelto` de `ventas.service.ts` (que trabaja con centavos enteros). Si cambia una,
 * hay que cambiar la otra.
 * @param idMedioPago Medio del pago, para el mensaje de error.
 * @param tipo Tipo del medio.
 * @param montoRecibido Monto recibido en pesos, si el cliente lo informó.
 * @param montoFinal Monto a cobrar: el saldo (el cambio no aplica recargo ni descuento).
 * @throws {ErrorNegocioCambio} 400 si el medio no es efectivo o el recibido no alcanza el monto final.
 */
export function calcularMontoRecibidoYVueltoCambio(
  idMedioPago: number,
  tipo: TipoMedioPago,
  montoRecibido: number | undefined,
  montoFinal: Decimal,
): Pick<CambioCalculado, "montoRecibido" | "vuelto"> {
  if (montoRecibido === undefined) {
    return { montoRecibido: null, vuelto: null };
  }
  if (tipo !== "EFECTIVO") {
    throw crearErrorMontoRecibidoNoEfectivo(idMedioPago);
  }

  const montoRecibidoEnPesos = redondearAMoneda(aDecimal(montoRecibido));
  if (montoRecibidoEnPesos.lt(montoFinal)) {
    throw crearErrorMontoRecibidoInsuficiente(montoRecibidoEnPesos.toFixed(2), montoFinal.toFixed(2), idMedioPago);
  }

  return { montoRecibido: montoRecibidoEnPesos, vuelto: montoRecibidoEnPesos.minus(montoFinal) };
}

// --- RESPUESTA ---

/**
 * Convierte lo calculado y persistido a los campos planos que el alta ya devolvía (los que el detalle no tiene).
 * Se conservan para no romper a quien los lea; el resto del cambio sale de `construirDetalleCambio`.
 * Cantidades como texto con 3 decimales y montos con 2.
 */
function convertirCamposPlanosDelCambio(cambio: CambioPersistido): Omit<CambioRegistrado, keyof CambioDetalle> {
  return {
    idVentaOriginal: cambio.idVentaOriginal,
    idProductoDevuelto: cambio.idProductoDevuelto,
    cantidadDevuelta: formatearCantidad(cambio.cantidadDevuelta),
    esBolsaAbierta: cambio.esBolsaAbierta,
    precioUnitarioDevuelto: formatearImporte(cambio.precioUnitarioDevuelto),
    idProductoStockIngresado: cambio.idProductoStockIngresado,
    cantidadStockIngresado: formatearCantidad(cambio.cantidadStockIngresado),
    idProductoEntregado: cambio.idProductoEntregado,
    cantidadEntregada: formatearCantidad(cambio.cantidadEntregada),
    precioUnitarioEntregado: formatearImporte(cambio.precioUnitarioEntregado),
    idMedioPago: cambio.idMedioPago,
  };
}

/** Campos planos del alta de un reembolso, con la misma forma que los de un cambio: lo entregado queda en nulo. */
function convertirCamposPlanosDelReembolso(
  input: RegistrarReembolsoInput,
  { persistido }: ResultadoAltaReembolso,
): Omit<CambioRegistrado, keyof CambioDetalle> {
  return {
    idVentaOriginal: input.idVentaOriginal,
    idProductoDevuelto: input.idProductoDevuelto,
    cantidadDevuelta: formatearCantidad(persistido.cantidadDevuelta),
    esBolsaAbierta: input.esBolsaAbierta,
    precioUnitarioDevuelto: formatearImporte(persistido.precioUnitarioDevuelto),
    idProductoStockIngresado: persistido.idProductoStockIngresado,
    cantidadStockIngresado: formatearCantidad(persistido.cantidadStockIngresado),
    idProductoEntregado: null,
    cantidadEntregada: null,
    precioUnitarioEntregado: null,
    idMedioPago: persistido.idMedioPago,
  };
}

// --- CONSULTA DE HISTORIAL ---

/**
 * Consulta una página del historial de cambios con sus filtros.
 * @param consulta Query ya validada por Zod (con valores por defecto aplicados).
 * @returns Los cambios de la página, los metadatos de paginación y la hora del servidor. Una página fuera de rango devuelve lista vacía.
 */
export async function consultarHistorialCambios(
  consulta: ConsultarHistorialCambiosInput,
): Promise<ConsultarHistorialCambiosResponse> {
  const filtro = calcularFiltroHistorialCambios(consulta);
  const desplazamiento = calcularDesplazamiento(consulta.pagina, consulta.cantidadPorPagina);

  const paginaEncontrada = await buscarHistorialCambios(filtro, desplazamiento, consulta.cantidadPorPagina);

  return {
    exito: true,
    // El reloj se toma recién después de leer: es lo más cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    cambios: paginaEncontrada.filas.map(convertirFilaHistorialCambio),
    paginacion: {
      pagina: consulta.pagina,
      cantidadPorPagina: consulta.cantidadPorPagina,
      totalRegistros: paginaEncontrada.totalRegistros,
      totalPaginas: calcularTotalPaginas(paginaEncontrada.totalRegistros, consulta.cantidadPorPagina),
    },
  };
}

// --- CÁLCULO PURO DEL HISTORIAL ---

/**
 * Traduce los filtros de la query a los valores que consulta el repositorio.
 * Solo se incluyen los filtros presentes.
 * @throws {ErrorNegocio} Si una fecha no existe en el calendario (el esquema Zod ya lo impide; es una defensa).
 */
export function calcularFiltroHistorialCambios(consulta: ConsultarHistorialCambiosInput): FiltroHistorialCambios {
  return {
    // Desde: 00:00 (hora argentina) del día indicado, inclusivo
    ...(consulta.fechaDesde !== undefined
      ? { fechaDesdeInclusiva: calcularInicioDiaArgentina(consulta.fechaDesde, 0) }
      : {}),
    // Hasta: el día indicado debe quedar incluido completo, así que el límite es 00:00 del día siguiente, exclusivo
    ...(consulta.fechaHasta !== undefined
      ? { fechaHastaExclusiva: calcularInicioDiaArgentina(consulta.fechaHasta, 1) }
      : {}),
    ...(consulta.idProducto !== undefined ? { idProducto: consulta.idProducto } : {}),
    ...(consulta.estado !== undefined ? { estado: consulta.estado } : {}),
    ...(consulta.vinculo !== undefined ? { vinculo: consulta.vinculo } : {}),
    ...(consulta.idMedioPago !== undefined ? { idMedioPago: consulta.idMedioPago } : {}),
  };
}

/**
 * Calcula hasta cuándo se puede anular o editar un cambio: su fecha y hora más la ventana de anulación de ventas.
 * ATENCIÓN: es la misma regla que aplica `evaluarAnulacionCambio` (referencia `fechaHora` y la misma constante;
 * el límite exacto todavía permite anular). Si cambia una, hay que cambiar la otra.
 * @returns El instante límite, o `null` si el cambio está anulado (ya no tiene ventana).
 */
export function calcularLimiteModificacionCambio(fechaHora: Date, estado: EstadoCambioHistorial): Date | null {
  if (estado === "ANULADO") {
    return null;
  }
  return new Date(fechaHora.getTime() + LIMITE_MINUTOS_ANULACION * MILISEGUNDOS_POR_MINUTO);
}

/**
 * Convierte una fila del repositorio al formato de la respuesta (fechas ISO, cantidades con 3 decimales y saldo con 2).
 * @param fila Fila de la grilla tal como la entrega el repositorio.
 * @returns La fila de la respuesta, con `numeroDevolucion` armado desde `idCambio`.
 * @example convertirFilaHistorialCambio(fila).numeroDevolucion // "DEVOLUCION-7" si `fila.idCambio` es 7
 */
function convertirFilaHistorialCambio(fila: FilaHistorialCambio): CambioHistorial {
  const limiteModificacion = calcularLimiteModificacionCambio(fila.fechaHora, fila.estado);

  return {
    idCambio: fila.idCambio,
    // No hay columna: se arma al responder porque sale entero de `idCambio`
    numeroDevolucion: formatearNumeroDevolucion(fila.idCambio),
    fechaHora: fila.fechaHora.toISOString(),
    estado: fila.estado,
    fechaHoraLimiteModificacion: limiteModificacion === null ? null : limiteModificacion.toISOString(),
    idVentaOriginal: fila.idVentaOriginal,
    numeroComprobanteVentaOriginal: fila.numeroComprobanteVentaOriginal,
    idProductoDevuelto: fila.idProductoDevuelto,
    nombreProductoDevuelto: fila.nombreProductoDevuelto,
    formatoVentaProductoDevuelto: fila.formatoVentaProductoDevuelto,
    cantidadDevuelta: formatearCantidad(fila.cantidadDevuelta),
    esBolsaAbierta: fila.esBolsaAbierta,
    // Sin bolsa abierta el alta guarda aquí las unidades devueltas, que ya figuran en `cantidadDevuelta`: no se repiten
    cantidadStockIngresado:
      fila.esBolsaAbierta && fila.cantidadStockIngresado !== null ? formatearCantidad(fila.cantidadStockIngresado) : null,
    idProductoEntregado: fila.idProductoEntregado,
    nombreProductoEntregado: fila.nombreProductoEntregado,
    formatoVentaProductoEntregado: fila.formatoVentaProductoEntregado,
    cantidadEntregada: fila.cantidadEntregada === null ? null : formatearCantidad(fila.cantidadEntregada),
    saldoResultante: formatearImporte(fila.saldoResultante),
    idMedioPago: fila.idMedioPago,
    nombreMedioPago: fila.nombreMedioPago,
    tipo: determinarTipoCambio(fila.montoReembolsado),
    montoReembolsado: fila.montoReembolsado === null ? null : formatearImporte(fila.montoReembolsado),
  };
}

// --- DETALLE DE CAMBIO ---

/**
 * Consulta un cambio completo por su id. No exige caja abierta ni distingue roles: lo decide la ruta.
 * @param consulta Parámetro de ruta ya validado por Zod.
 * @returns El cambio con sus valores calculados y la hora del servidor.
 * @throws {ErrorNegocioCambio} 404 si el cambio no existe y 409 `DEVOLUCION_CON_RENGLONES` si es una devolución con renglones. Se lanza como objeto puro, no como Error.
 */
export async function consultarCambio(consulta: ConsultarCambioInput): Promise<ConsultarCambioResponse> {
  const cambioLeido = await buscarDetalleCambio(consulta.idCambio);
  if (cambioLeido === null) {
    throw crearErrorCambioNoEncontrado(consulta.idCambio);
  }
  // Un documento con renglones ya no se lee por aca (su detalle completo esta en `GET /api/devoluciones/:idCambio`)
  if (cambioLeido.conRenglones) {
    throw crearErrorCambioConRenglones(consulta.idCambio);
  }

  return {
    exito: true,
    // El reloj se toma recién después de leer: es lo más cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    cambio: construirDetalleCambio(cambioLeido),
  };
}

/**
 * Arma el cambio de la respuesta a partir de lo leído. Lo comparten el detalle y el alta (que relee el cambio
 * recién creado), así los dos devuelven exactamente el mismo contenido.
 * Todo el cálculo es con Decimal exacto: el valor de lo entregado se redondea a centavos igual que en el alta
 * y el crédito del devuelto sale de restar el saldo a ese valor. En un reembolso no hay entregado: el crédito
 * es el monto reembolsado guardado.
 * `ventaVinculada` pasa tal cual lo leído: además del id y el comprobante trae los datos de envío de la venta
 * (modalidad, dirección, destinatario, fecha y horario de entrega), y sigue en `null` si el cambio es aislado.
 * @param cambio Cambio tal como lo entrega el repositorio.
 * @returns El cambio completo de la respuesta, con `numeroDevolucion` armado desde `idCambio`.
 * @example construirDetalleCambio(cambioLeido).numeroDevolucion // "DEVOLUCION-7" si `cambioLeido.idCambio` es 7
 */
export function construirDetalleCambio(cambio: CambioDetalleLeido): CambioDetalle {
  const { productoDevuelto, productoStockIngresado, productoEntregado, medioPago, montoReembolsado } = cambio;
  const tipo = determinarTipoCambio(montoReembolsado);
  const valorEntregado =
    productoEntregado === null
      ? null
      : calcularSubtotal(productoEntregado.precioUnitario, productoEntregado.cantidadEntregada);
  const valorDevuelto = calcularValorDevuelto(montoReembolsado, valorEntregado, cambio.saldoResultante);
  const limiteModificacion = calcularLimiteModificacionCambio(cambio.fechaHora, cambio.estado);

  return {
    idCambio: cambio.idCambio,
    // No hay columna: se arma al responder porque sale entero de `idCambio`
    numeroDevolucion: formatearNumeroDevolucion(cambio.idCambio),
    fechaHora: cambio.fechaHora.toISOString(),
    estado: cambio.estado,
    fechaHoraLimiteModificacion: limiteModificacion === null ? null : limiteModificacion.toISOString(),
    motivoCambio: cambio.motivoCambio,
    ventaVinculada: cambio.ventaOriginal,
    articuloDevuelto: {
      idProducto: productoDevuelto.idProducto,
      nombreProducto: productoDevuelto.nombre,
      formatoVenta: productoDevuelto.formatoVenta,
      cantidadDevuelta: formatearCantidad(productoDevuelto.cantidadDevuelta),
      esBolsaAbierta: productoDevuelto.esBolsaAbierta,
      precioUnitario: formatearImporte(productoDevuelto.precioUnitario),
      subtotal: formatearImporte(valorDevuelto),
    },
    productoStockIngresado: {
      idProducto: productoStockIngresado.idProducto,
      nombreProducto: productoStockIngresado.nombre,
      // Sin bolsa abierta la columna guarda las unidades devueltas, que ya figuran en `cantidadDevuelta`: no se repiten
      cantidadStockIngresado: productoDevuelto.esBolsaAbierta
        ? formatearCantidad(productoStockIngresado.cantidadStockIngresado)
        : null,
    },
    articuloEntregado:
      productoEntregado === null || valorEntregado === null
        ? null
        : {
            idProducto: productoEntregado.idProducto,
            nombreProducto: productoEntregado.nombre,
            formatoVenta: productoEntregado.formatoVenta,
            cantidadEntregada: formatearCantidad(productoEntregado.cantidadEntregada),
            precioUnitario: formatearImporte(productoEntregado.precioUnitario),
            subtotal: formatearImporte(valorEntregado),
          },
    valorDevuelto: formatearImporte(valorDevuelto),
    valorEntregado: valorEntregado === null ? null : formatearImporte(valorEntregado),
    saldoResultante: formatearImporte(cambio.saldoResultante),
    // En un reembolso el medio es el del dinero devuelto, no el de un saldo cobrado: va en `medioReembolso`
    pagoSaldo:
      medioPago === null || tipo === "REEMBOLSO"
        ? null
        : {
            idMedioPago: medioPago.idMedioPago,
            nombreMedioPago: medioPago.nombre,
            montoRecibido: cambio.montoRecibido === null ? null : formatearImporte(cambio.montoRecibido),
            vuelto: cambio.vuelto === null ? null : formatearImporte(cambio.vuelto),
          },
    vendedor: cambio.vendedor,
    anulacion:
      cambio.anulacion === null
        ? null
        : {
            fechaHora: cambio.anulacion.fechaHora.toISOString(),
            usuario: cambio.anulacion.usuario,
            motivo: cambio.anulacion.motivo,
          },
    tipo,
    montoReembolsado: montoReembolsado === null ? null : formatearImporte(montoReembolsado),
    medioReembolso:
      medioPago === null || tipo === "CAMBIO"
        ? null
        : { idMedioPago: medioPago.idMedioPago, nombreMedioPago: medioPago.nombre },
  };
}

/** Distingue un reembolso de un cambio: solo el reembolso tiene monto reembolsado. */
function determinarTipoCambio(montoReembolsado: Decimal | null): TipoCambio {
  return montoReembolsado === null ? "CAMBIO" : "REEMBOLSO";
}

/**
 * Valor de lo devuelto. En un reembolso es el monto devuelto al cliente. En un cambio, el saldo se guardó como
 * (valor entregado − crédito), cada lado redondeado a centavos: el crédito es exactamente la resta inversa. No se
 * recalcula con el peso nominal porque no se guarda y `productos.peso_unitario` puede cambiar después.
 * @throws {Error} Si el registro no tiene monto reembolsado ni entregado: la base lo impide con un CHECK (500).
 */
function calcularValorDevuelto(montoReembolsado: Decimal | null, valorEntregado: Decimal | null, saldo: Decimal): Decimal {
  if (montoReembolsado !== null) {
    return montoReembolsado;
  }
  if (valorEntregado === null) {
    throw new Error("Cambio inconsistente: no tiene producto entregado ni monto reembolsado");
  }
  return valorEntregado.minus(saldo);
}

// --- UTILIDADES DE MONEDA Y CANTIDAD ---

/**
 * Convierte un importe a texto con 2 decimales.
 * @example formatearImporte(new Decimal("1500")) // "1500.00"
 */
function formatearImporte(importe: Decimal): string {
  return importe.toFixed(2);
}

/**
 * Convierte una cantidad o un peso a texto con 3 decimales.
 * @example formatearCantidad(new Decimal("1.875")) // "1.875"
 */
function formatearCantidad(cantidad: Decimal): string {
  return cantidad.toFixed(3);
}

// --- ANULACIÓN DE CAMBIO: ORQUESTACIÓN ---

/**
 * Anula un cambio de mercadería (baja y modificación son esta misma operación: modificar es anular y volver a cargar
 * con el alta): evalúa las reglas puras y persiste la transición y la reversión del stock en una única transacción.
 * La evaluación se inyecta al repositorio como función para que corra dentro de la transacción, con el cambio y la caja
 * leídos en ese mismo momento y con el reloj tomado en ese instante. El repositorio relee el cambio ya anulado dentro de
 * la misma transacción, así que lo que se devuelve es lo que quedó guardado.
 * @param input Parámetro de ruta y motivo ya validados por Zod, más el usuario del token.
 * @returns Respuesta lista para enviar al frontend.
 * @throws {ErrorNegocioCambio} Si alguna regla de negocio no se cumple (nada queda escrito).
 */
export async function anularCambio(input: AnularCambioInput): Promise<AnularCambioResponse> {
  const detalle = await anularCambioAtomico(input, (cambio, hayCajaAbierta) =>
    // El reloj se toma aquí, dentro de la transacción: así la espera de conexión o de bloqueos no le regala tiempo a la ventana
    evaluarAnulacionCambio(input, cambio, new Date(), hayCajaAbierta),
  );

  return {
    exito: true,
    mensaje: construirMensajeAnulacion(detalle),
    // El reloj se toma después de confirmar la transacción: es lo más cercano al momento en que el front recibe la respuesta
    fechaHoraServidor: new Date().toISOString(),
    cambio: construirDetalleCambio(detalle),
  };
}

/** Mensaje de la anulación según lo que se revirtió: un reembolso, un saldo cobrado o solo stock. */
function construirMensajeAnulacion(cambio: CambioDetalleLeido): string {
  if (cambio.montoReembolsado !== null) {
    return "Reembolso anulado y stock revertido";
  }
  return cambio.saldoResultante.gt(0) ? "Cambio anulado, saldo revertido y stock repuesto" : "Cambio anulado y stock repuesto";
}

// --- ANULACIÓN DE CAMBIO: REGLAS PURAS ---

/**
 * Aplica las reglas de negocio de la anulación de un cambio sin acceder a la base de datos ni al reloj.
 * Es pura a propósito: así se prueba con datos de ejemplo sin conectarse a Supabase.
 * El orden de las comprobaciones es parte del contrato: 404, 409 (devolución con renglones), 409 (ya anulado), 403 (ventana),
 * 409 (sin caja).
 * El stock insuficiente para revertir lo resuelve el repositorio después, con una guarda atómica.
 * @param input Entrada validada de la anulación (solo se usa el id del cambio; el motivo y el usuario los persiste el repositorio).
 * @param cambio Cambio leído de la BD, o `null` si no existe.
 * @param ahora Instante actual del servidor.
 * @param hayCajaAbierta Si existe al menos una sesión de caja abierta (cualquiera, no hace falta la del cambio).
 * @returns El límite de la ventana, el instante de la anulación y los movimientos de stock a aplicar, para que el
 * repositorio condicione la transición y registre la auditoría con ese mismo instante.
 * @throws {ErrorNegocioCambio} Cambio inexistente (404), devolución con renglones (409 `DEVOLUCION_CON_RENGLONES`), ya anulado
 * (409), ventana vencida (403) o reembolso o cambio con saldo cobrado sin caja abierta (409). Se lanza como objeto puro, no como Error.
 */
export function evaluarAnulacionCambio(
  input: AnularCambioInput,
  cambio: CambioAnulable | null,
  ahora: Date,
  hayCajaAbierta: boolean,
): DecisionAnulacionCambio {
  if (cambio === null) {
    throw crearErrorCambioNoEncontrado(input.idCambio);
  }
  // Candado en código (antes lo hacía un trigger de la base): esta ruta solo conoce el espejo del primer renglón y revertiría
  // solo ese stock. Va antes de cualquier escritura y después del 404, igual que en el detalle
  if (cambio.conRenglones) {
    throw crearErrorAnularCambioConRenglones(cambio.idCambio);
  }
  if (cambio.estado === "ANULADO") {
    throw crearErrorCambioYaAnulado(cambio.idCambio);
  }

  // La ventana corre desde la fecha y hora del cambio.
  // ATENCIÓN: es la misma regla que expone `calcularLimiteModificacionCambio` al front (`fechaHoraLimiteModificacion`).
  // Si cambia una, hay que cambiar la otra. La repite `evaluarAnulacionDevolucion` y la reutilizan los lectores de devoluciones.
  const limiteVentana = calcularLimiteVentana(ahora);
  if (cambio.fechaHora < limiteVentana) {
    throw crearErrorPlazoVencidoCambio(LIMITE_MINUTOS_ANULACION);
  }

  // Anular un reembolso devuelve dinero a la caja, así que la exige siempre
  if (cambio.montoReembolsado !== null && !hayCajaAbierta) {
    throw crearErrorSinCajaParaAnularReembolso();
  }
  // En un cambio, solo si cobró saldo (mayor a 0) revierte caja y por eso exige una caja abierta; con saldo 0 no hay nada que revertir
  if (cambio.saldoResultante.gt(0) && !hayCajaAbierta) {
    throw crearErrorSinCajaParaAnularCambio();
  }

  // El mismo `ahora` fija el límite de la ventana y el instante de la anulación: un único reloj por operación
  return {
    limiteVentana,
    fechaHoraAnulacion: ahora,
    operaciones: calcularReversionStock(cambio),
  };
}

// --- ANULACIÓN DE CAMBIO: REVERSIÓN DE STOCK ---

/**
 * Calcula los movimientos de stock que deshacen un cambio, con Decimal exacto y ya en el orden en que deben aplicarse:
 * reponer al producto entregado la cantidad entregada y descontar al producto que recibió el stock lo que ingresó
 * (unidades, o kilos del granel si fue bolsa abierta: la columna guarda exactamente lo que entró).
 * Un reembolso no entregó nada: solo se descuenta lo que ingresó.
 * Orden por `idProducto` ascendente: dos anulaciones o altas simultáneas que comparten productos bloquean las filas en
 * el mismo orden y no se traban entre sí (deadlock).
 * Si ambos lados son el mismo producto, la reposición va ANTES que el descuento (al revés que en el alta): así la guarda
 * del descuento cuenta lo repuesto y solo se rechaza si el stock final quedaría negativo, que es lo que importa.
 * @param cambio Cambio leído para anular.
 */
export function calcularReversionStock(cambio: CambioAnulable): OperacionReversionStock[] {
  const { productoEntregado, productoStockIngresado } = cambio;
  const operaciones: OperacionReversionStock[] = [
    {
      idProducto: productoStockIngresado.idProducto,
      nombreProducto: productoStockIngresado.nombre,
      tipo: "DESCUENTO",
      cantidad: productoStockIngresado.cantidadStockIngresado,
    },
  ];
  if (productoEntregado !== null) {
    operaciones.push({
      idProducto: productoEntregado.idProducto,
      nombreProducto: productoEntregado.nombre,
      tipo: "REPOSICION",
      cantidad: productoEntregado.cantidadEntregada,
    });
  }

  // Con el mismo producto el desempate pone la reposición primero (REPOSICION = 0, DESCUENTO = 1)
  const prioridadDeTipo: Record<OperacionReversionStock["tipo"], number> = { REPOSICION: 0, DESCUENTO: 1 };
  return operaciones.sort(
    (primera, segunda) => primera.idProducto - segunda.idProducto || prioridadDeTipo[primera.tipo] - prioridadDeTipo[segunda.tipo],
  );
}
