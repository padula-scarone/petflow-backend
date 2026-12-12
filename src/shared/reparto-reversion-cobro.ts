import { calcularMontoConAjuste } from "./ajuste-medio-pago.js";

// --- REPARTO DE LO REVERTIDO DE UN COBRO ENTRE SUS MEDIOS ---
// Al anular renglones de un cobro (lo aplicado a cada fiado) hay que decidir cuanto de cada medio de pago se revierte.
// Vive en `shared` porque la anulacion de un cobro (cuentas-corrientes) y la anulacion de una venta (ventas, que no puede
// importar de cuentas-corrientes) deben repartir exactamente igual. Todo en centavos enteros y sin base ni reloj.

/** Un renglon de cobro que se anula. */
export type RenglonARevertir = {
  idDetalle: number;
  /** Lo aplicado al fiado en este cobro, en centavos. */
  montoCentavos: number;
};

/** Un pago del cobro, con lo que ya se le revirtio en anulaciones anteriores. */
export type PagoARevertir = {
  idPago: number;
  idMedioPago: number;
  montoBaseCentavos: number;
  montoFinalCentavos: number;
  /** Porcentaje aplicado congelado en el pago, en puntos base (10.00 % es 1000). */
  ajusteBp: number;
  baseRevertidaCentavos: number;
  finalRevertidoCentavos: number;
};

/** Lo que se revierte de un pago por un renglon: una fila de `reversiones_pago_cobro_deudor`. */
export type ReversionDePago = {
  idDetalle: number;
  idPago: number;
  montoBaseCentavos: number;
  montoFinalCentavos: number;
};

/**
 * Parte proporcional `restante x monto / total`, redondeada a la mitad hacia arriba.
 * Con BigInt: el producto de dos importes grandes en centavos no entra exacto en un `number`.
 */
function calcularParteProporcional(restante: number, monto: number, total: number): number {
  const divisor = 2n * BigInt(total);
  return Number((2n * BigInt(restante) * BigInt(monto) + BigInt(total)) / divisor);
}

/**
 * Reparte la base de un renglon que no es el ultimo: cada medio aporta en proporcion a lo que le queda por revertir.
 * La suma de los redondeos puede no dar el monto del renglon: la diferencia va a los medios de mayor `restante` (desempate
 * por menor `id_medio_pago`), a cada uno solo lo que entra entre 0 y su `restante`. Con 2 o 3 medios la diferencia es de un
 * centavo y la absorbe entera el primero; con 4 o mas, cargarsela entera podria dejarlo en negativo.
 * @param pagos Pagos del cobro.
 * @param restantes Base sin revertir de cada pago, en el mismo orden.
 * @param monto Monto del renglon, no mayor a la suma de `restantes`.
 * @returns La base a revertir de cada pago, en el mismo orden.
 */
function repartirBaseProporcional(pagos: ReadonlyArray<PagoARevertir>, restantes: number[], monto: number): number[] {
  const total = restantes.reduce((suma, restante) => suma + restante, 0);
  const bases = restantes.map((restante) => calcularParteProporcional(restante, monto, total));
  let diferencia = monto - bases.reduce((suma, base) => suma + base, 0);

  const porPrioridad = pagos
    .map((pago, indice) => ({ indice, idMedioPago: pago.idMedioPago, restante: restantes[indice] ?? 0 }))
    .sort((uno, otro) => otro.restante - uno.restante || uno.idMedioPago - otro.idMedioPago);

  for (const { indice, restante } of porPrioridad) {
    const base = bases[indice] ?? 0;
    // Lo que este medio puede absorber sin salirse de 0..restante: hacia arriba si falta, hacia abajo si sobra
    const ajuste = diferencia > 0 ? Math.min(diferencia, restante - base) : Math.max(diferencia, -base);
    bases[indice] = base + ajuste;
    diferencia -= ajuste;
  }
  return bases;
}

/**
 * Calcula las reversiones por medio de pago de los renglones de un cobro que se anulan.
 * Los renglones se procesan por `idDetalle` ascendente y cada uno ve lo revertido por los anteriores:
 * - Si no es el ultimo renglon activo del cobro, la base se reparte en proporcion a lo que le queda a cada medio, y el final
 *   es `f(base revertida previa + base) - final ya revertido`: se redondea el acumulado, asi los redondeos no se suman.
 * - Si es el ultimo, revierte todo lo que queda de cada medio (base y final), sin redondear: al final de la anulacion la base
 *   revertida de cada medio es su `monto_base` y el final revertido su `monto_final`.
 * @param renglones Renglones ACTIVOS que se anulan.
 * @param pagos Pagos del cobro con lo ya revertido.
 * @param cantidadRenglonesActivos Renglones ACTIVOS que tiene el cobro antes de esta operacion, incluidos los que se anulan.
 * @returns Solo las filas con base mayor a 0, por renglon y en el orden de `pagos`.
 * @throws {Error} Si los datos no cierran (la base revertida no alcanzaria o el final quedaria inconsistente): es un error
 * del sistema, no del usuario, y aborta la transaccion sin escribir nada.
 */
export function repartirReversionCobro(
  renglones: ReadonlyArray<RenglonARevertir>,
  pagos: ReadonlyArray<PagoARevertir>,
  cantidadRenglonesActivos: number,
): ReversionDePago[] {
  const baseRevertida = pagos.map((pago) => pago.baseRevertidaCentavos);
  const finalRevertido = pagos.map((pago) => pago.finalRevertidoCentavos);
  const reversiones: ReversionDePago[] = [];

  const enOrden = [...renglones].sort((uno, otro) => uno.idDetalle - otro.idDetalle);
  enOrden.forEach((renglon, posicion) => {
    const esUltimoActivo = posicion === cantidadRenglonesActivos - 1;
    const restantes = pagos.map((pago, indice) => pago.montoBaseCentavos - (baseRevertida[indice] ?? 0));
    const total = restantes.reduce((suma, restante) => suma + restante, 0);
    // El ultimo debe cerrar justo; los demas, caber en lo que queda
    if (esUltimoActivo ? renglon.montoCentavos !== total : renglon.montoCentavos > total) {
      throw new Error(`Reparto inconsistente: el renglon ${renglon.idDetalle} no cierra con lo que queda por revertir`);
    }

    const bases = esUltimoActivo ? restantes : repartirBaseProporcional(pagos, restantes, renglon.montoCentavos);

    pagos.forEach((pago, indice) => {
      const base = bases[indice] ?? 0;
      const restante = restantes[indice] ?? 0;
      const finalPrevio = finalRevertido[indice] ?? 0;
      const baseAcumulada = (baseRevertida[indice] ?? 0) + base;
      const final = esUltimoActivo
        ? pago.montoFinalCentavos - finalPrevio
        : calcularMontoConAjuste(baseAcumulada, pago.ajusteBp) - finalPrevio;
      // Una fila con base 0 no se guarda, asi que no puede llevar final
      if (base < 0 || base > restante || final < 0 || (base === 0 && final !== 0)) {
        throw new Error(`Reparto inconsistente: renglon ${renglon.idDetalle}, pago ${pago.idPago}`);
      }
      baseRevertida[indice] = baseAcumulada;
      finalRevertido[indice] = finalPrevio + final;
      if (base > 0) {
        reversiones.push({ idDetalle: renglon.idDetalle, idPago: pago.idPago, montoBaseCentavos: base, montoFinalCentavos: final });
      }
    });
  });

  return reversiones;
}
