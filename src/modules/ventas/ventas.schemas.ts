import { z } from "zod";
import { telefonoSchema } from "../../shared/telefono.js";
import { textoLibre } from "../inventario/inventario.texto.js";

// --- HELPERS DE VALIDACIÓN ---

/**
 * Máximo de una columna integer de PostgreSQL. Un id mayor haría fallar la consulta con 500,
 * así que los ids del body se acotan aquí y responden 400. Va primero porque se evalúa al cargar el módulo.
 */
const ID_ENTERO_MAXIMO = 2_147_483_647;

/**
 * Crea un validador que acepta hasta `decimales` posiciones decimales.
 * Se compara contra un margen mínimo porque los números de JS no representan decimales exactos.
 */
export function conDecimalesMaximos(decimales: number) {
  const factor = 10 ** decimales;
  return (valor: number) => Math.abs(Math.round(valor * factor) - valor * factor) < 1e-6;
}

/**
 * Reporta como error cada repetición posterior a la primera aparición de un medio de pago.
 * La BD tiene unique (id_venta, id_medio_pago): un medio solo puede aparecer una vez por venta.
 * Es compartida por el alta de venta, por el cobro de un fiado y por el cobro de fiados de un deudor (cuentas-corrientes).
 */
export function validarMediosNoRepetidos(pagos: ReadonlyArray<{ idMedioPago: number }>, contexto: z.RefinementCtx): void {
  pagos.forEach((pago, index) => {
    const repetido = pagos.findIndex((otro) => otro.idMedioPago === pago.idMedioPago);
    if (repetido !== index) {
      contexto.addIssue({
        code: "custom",
        path: ["pagos", index, "idMedioPago"],
        message: "Un medio de pago no puede repetirse en la misma venta",
      });
    }
  });
}

// Cantidades: decimal(10,3) en BD. Montos: decimal(12,2) en BD.
const decimalesCantidad = conDecimalesMaximos(3);
const decimalesMonto = conDecimalesMaximos(2);

// --- ESQUEMAS DE ÍTEMS Y PAGOS ---

/** Un producto solicitado y su cantidad (admite decimales para productos a granel). */
const itemVentaSchema = z.object({
  idProducto: z.number().int().positive().max(ID_ENTERO_MAXIMO),
  cantidad: z
    .number()
    .positive()
    .refine(decimalesCantidad, "La cantidad admite hasta 3 decimales"),
});

/** Un pago parcial: el medio utilizado y la porción base que aporta (sin recargo). */
const pagoVentaSchema = z.object({
  idMedioPago: z.number().int().positive().max(ID_ENTERO_MAXIMO),
  monto: z
    .number()
    .positive()
    .refine(decimalesMonto, "El monto admite hasta 2 decimales"),
});

// --- ESQUEMAS DE PAGO CON MONTO RECIBIDO ---
// Van antes de `registrarVentaSchema` porque se evalúan al cargar el módulo: usarlos más arriba que su declaración fallaría.

/** Tope de `montoRecibido`: máximo de una columna decimal(12,2); más allá, la BD falla con 500. */
export const MONTO_RECIBIDO_MAXIMO = 9_999_999_999.99;

/** Largo máximo de `motivoDescuento`: coincide con la columna VARCHAR(200). */
export const MOTIVO_DESCUENTO_LONGITUD_MAXIMA = 200;

/**
 * Un pago con el monto recibido opcional. Lo comparten el alta de venta, el cobro de un fiado y el cobro de fiados de un deudor.
 * `montoRecibido` solo corresponde a un medio en efectivo, pero eso lo valida el service (el esquema no conoce el tipo del medio).
 */
export const pagoConMontoRecibidoSchema = pagoVentaSchema.extend({
  montoRecibido: z
    .number()
    .positive()
    .max(MONTO_RECIBIDO_MAXIMO)
    .refine(decimalesMonto, "El monto recibido admite hasta 2 decimales")
    .optional(),
});

// --- ESQUEMA DE FECHA DE CALENDARIO ---
// Va antes de `registrarVentaSchema` porque se evalúa al cargar el módulo: usarlo más arriba que su declaración fallaría.

/**
 * Fecha `AAAA-MM-DD` que además existe en el calendario.
 * Los mensajes son fijos y nunca repiten el valor recibido. Un texto vacío o con otro formato se rechaza.
 * La usan el alta de venta (`fechaEstimadaPago`) y los filtros de fecha de los historiales.
 */
export const fechaCalendarioSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Debe tener formato AAAA-MM-DD")
  .refine((fecha) => descomponerFechaCalendario(fecha) !== null, "La fecha no existe en el calendario");

// --- MODALIDAD DE ENTREGA Y DIRECCION DE ENVIO ---
// Van antes de `registrarVentaSchema` porque se evalúan al cargar el módulo: usarlas más arriba que su declaración fallaría.

/** Modalidades de entrega: los mismos valores del enum `ModalidadEntrega`. Las comparten el alta y el filtro del historial. */
export const MODALIDADES_ENTREGA = ["RETIRO", "ENVIO"] as const;

/** Largo máximo de `direccionEnvio`: coincide con la columna `ventas.direccion_envio` (VARCHAR(200)). */
export const DIRECCION_ENVIO_LONGITUD_MAXIMA = 200;

/** Largo máximo de `destinatarioEnvio`: coincide con la columna `ventas.destinatario_envio` (VARCHAR(100)). */
export const DESTINATARIO_ENVIO_LONGITUD_MAXIMA = 100;

// --- SEGUIMIENTO DEL ENVIO ---
// Va antes de `registrarVentaSchema` porque se evalúa al cargar el módulo: usarlo más arriba que su declaración fallaría.

/** Quién lleva el envío: los mismos valores que admite el `CHECK` `ventas_tipo_envio_check`. */
export const TIPOS_ENVIO = ["PROPIO", "UBER"] as const;

/** Largo máximo de `notasEnvio`: coincide con la columna `ventas.notas_envio` (VARCHAR(200)). */
export const NOTAS_ENVIO_LONGITUD_MAXIMA = 200;

/** Datos de seguimiento que solo tienen sentido con envío, con el mensaje que recibe cada uno si la venta es con retiro. */
const CAMPOS_SEGUIMIENTO_ENVIO = [
  ["tipoEnvio", "Una venta con retiro no admite tipo de envío"],
  ["telefonoEnvio", "Una venta con retiro no admite teléfono de envío"],
  ["notasEnvio", "Una venta con retiro no admite notas de envío"],
] as const;

// --- HORARIO DE ENTREGA ---
// Va antes de `registrarVentaSchema` porque se evalúa al cargar el módulo: usarlo más arriba que su declaración fallaría.

/** Hora `HH:MM` de 00:00 a 23:59, con dos dígitos en cada parte. Sin bandera `g`: se reutiliza con `test`. */
const PATRON_HORA_DEL_DIA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Mensaje único de una hora inválida: sirve para el formato, el texto vacío y el tipo de dato incorrecto. */
const MENSAJE_HORA_DEL_DIA = "La hora debe tener formato HH:MM (00:00 a 23:59)";

/** Hora del día como texto `HH:MM`. No se recorta: un texto con espacios se rechaza. */
export const horaDelDiaSchema = z
  .string({ error: MENSAJE_HORA_DEL_DIA })
  .regex(PATRON_HORA_DEL_DIA, MENSAJE_HORA_DEL_DIA);

// --- ESQUEMA PRINCIPAL ---

/**
 * Contrato de entrada de `POST /api/ventas`.
 * Si `pagos` viene vacío la venta es un fiado y `idDeudor` pasa a ser obligatorio; en una venta de contado `idDeudor` no se admite.
 * Que el deudor exista lo verifica el service (el esquema no conoce la base).
 * `direccionEnvio` es obligatoria con `modalidadEntrega` ENVIO y no se admite con RETIRO (400 en ambos casos). Es un dato
 * personal: ningún mensaje de validación repite el valor recibido (RNF-VENTAS-03).
 * `destinatarioEnvio` (1 a 100, recortado) es obligatorio con ENVIO y no se admite con RETIRO; tiene el mismo trato de dato
 * personal. Omitido con ENVIO pide el destinatario; `null` no equivale a omitido: se rechaza como tipo incorrecto.
 * `tipoEnvio` (PROPIO o UBER), `telefonoEnvio` (mismo formato y normalización que el de un deudor) y `notasEnvio` (1 a 200,
 * recortado) son opcionales con ENVIO y no se admiten con RETIRO. En los tres, omitido y `null` equivalen a "sin dato".
 * El teléfono y las notas son datos personales: mismo trato que la dirección.
 * `fechaEstimadaPago` (`AAAA-MM-DD`) es opcional y nula equivale a omitida ("sin fecha"); solo se admite en un fiado:
 * una venta de contado con fecha no nula es 400. Que no sea anterior a hoy lo verifica el service (depende del reloj).
 * `fechaEntrega` (`AAAA-MM-DD`) es obligatoria con ENVIO y no se admite con RETIRO. `horaEntregaDesde` y `horaEntregaHasta`
 * (`HH:MM`) son opcionales e independientes, tampoco se admiten con RETIRO y `desde` no puede ser posterior a `hasta` (iguales
 * sí). En los tres, omitido y `null` equivalen a "sin dato". Que la fecha no sea anterior a hoy lo verifica el service.
 * `idDescuento` (un descuento del catálogo) es opcional y excluye a `descuentoManual` mayor que 0 y a `motivoDescuento`:
 * el importe y el motivo los pone el servidor. Que exista y esté activo lo verifica el service.
 * Las reglas cruzadas del `superRefine` se evalúan aunque otro campo tenga un error de formato, pero Zod no las ejecuta si
 * algún campo tiene un tipo incorrecto, un enumerado inválido o falta un obligatorio: aparecen en el intento siguiente.
 * El vendedor no viaja en el body: sale del token. Si llega `idUsuario`, Zod lo descarta sin error (el objeto no es estricto).
 * Lo mismo pasa con `clienteReferencia`, que ya no forma parte del contrato: se descarta y no se guarda.
 */
export const registrarVentaSchema = z
  .object({
    origen: z.enum(["MOSTRADOR", "DIGITAL"]),
    modalidadEntrega: z.enum(MODALIDADES_ENTREGA),
    // Se recorta antes de medirla: un texto de solo espacios queda vacío y se rechaza. Los mensajes son fijos (no repiten el valor)
    direccionEnvio: z
      .string({ error: "La dirección de envío debe ser texto" })
      .trim()
      .min(1, "La dirección de envío no puede estar vacía")
      .max(DIRECCION_ENVIO_LONGITUD_MAXIMA, `La dirección de envío admite hasta ${DIRECCION_ENVIO_LONGITUD_MAXIMA} caracteres`)
      .optional(),
    // `optional` porque con RETIRO se omite; que con ENVIO sea obligatorio lo exige el superRefine. Mismo tratamiento que la
    // dirección: recortado y con mensajes fijos
    destinatarioEnvio: z
      .string({ error: "El destinatario de envío debe ser texto" })
      .trim()
      .min(1, "El destinatario de envío no puede estar vacío")
      .max(
        DESTINATARIO_ENVIO_LONGITUD_MAXIMA,
        `El destinatario de envío admite hasta ${DESTINATARIO_ENVIO_LONGITUD_MAXIMA} caracteres`,
      )
      .optional(),
    // Seguimiento del envío. `nullish`: null es "sin dato", igual que omitirlo. Que no vengan con RETIRO lo exige el superRefine
    tipoEnvio: z.enum(TIPOS_ENVIO, { error: "El tipo de envío debe ser PROPIO o UBER" }).nullish(),
    telefonoEnvio: telefonoSchema.nullish(),
    // `textoLibre` rechaza el carácter nulo (la base no lo admite), normaliza a NFC y recorta antes de medir
    notasEnvio: textoLibre("Las notas del envío deben ser texto", "El texto de las notas del envío")
      .min(1, "Las notas del envío no pueden estar vacías")
      .max(NOTAS_ENVIO_LONGITUD_MAXIMA, `Las notas del envío admiten hasta ${NOTAS_ENVIO_LONGITUD_MAXIMA} caracteres`)
      .nullish(),
    // Cuándo quiere recibir el envío. `nullish`: null es "sin dato", igual que omitirlo; la obligatoriedad va en el superRefine
    fechaEntrega: fechaCalendarioSchema.nullish(),
    horaEntregaDesde: horaDelDiaSchema.nullish(),
    horaEntregaHasta: horaDelDiaSchema.nullish(),
    idDeudor: z.number().int().positive().max(ID_ENTERO_MAXIMO).optional(),
    fechaEstimadaPago: fechaCalendarioSchema.nullish(),
    items: z.array(itemVentaSchema).min(1),
    pagos: z.array(pagoConMontoRecibidoSchema),
    descuentoManual: z
      .number()
      .nonnegative()
      .refine(decimalesMonto, "El descuento admite hasta 2 decimales")
      .optional(),
    // Una cadena vacía (o solo espacios) se rechaza: el front omite el campo cuando no hay descuento
    motivoDescuento: z
      .string()
      .trim()
      .min(1, "El motivo del descuento no puede estar vacío")
      .max(MOTIVO_DESCUENTO_LONGITUD_MAXIMA, `El motivo del descuento admite hasta ${MOTIVO_DESCUENTO_LONGITUD_MAXIMA} caracteres`)
      .optional(),
    // Descuento del catálogo a aplicar. El tope es el de un integer: un id mayor haría fallar la consulta con 500
    idDescuento: z.number().int().positive().max(ID_ENTERO_MAXIMO).optional(),
  })
  // Reglas que cruzan varios campos y no se pueden expresar en cada campo por separado
  .superRefine((data, ctx) => {
    // La dirección va de la mano de la modalidad: el envío la necesita y el retiro no tiene a dónde enviar.
    // Si el campo vino vacío o demasiado largo ya lo rechazó su propio campo; acá solo se cubre ausencia o contradicción
    if (data.modalidadEntrega === "ENVIO" && data.direccionEnvio === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["direccionEnvio"],
        message: "Una venta con envío requiere la dirección de envío",
      });
    }
    if (data.modalidadEntrega === "RETIRO" && data.direccionEnvio !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["direccionEnvio"],
        message: "Una venta con retiro no admite dirección de envío",
      });
    }
    // El destinatario sigue el mismo criterio: el envío necesita saber quién recibe y con retiro es una contradicción.
    // Solo se cubre la ausencia: un texto vacío o largo ya lo rechazó su propio campo y no debe sumar un segundo error
    if (data.modalidadEntrega === "ENVIO" && data.destinatarioEnvio === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["destinatarioEnvio"],
        message: "Una venta con envío requiere el destinatario de envío",
      });
    }
    if (data.modalidadEntrega === "RETIRO" && data.destinatarioEnvio !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["destinatarioEnvio"],
        message: "Una venta con retiro no admite destinatario de envío",
      });
    }

    // El seguimiento del envío es opcional con ENVIO, pero con RETIRO no hay envío que seguir: se marca cada dato enviado
    if (data.modalidadEntrega === "RETIRO") {
      for (const [campo, mensaje] of CAMPOS_SEGUIMIENTO_ENVIO) {
        if (data[campo] != null) {
          ctx.addIssue({ code: "custom", path: [campo], message: mensaje });
        }
      }
    }

    // La fecha de entrega también va de la mano de la modalidad: el envío la necesita y el retiro no la admite.
    // `!= null` cubre omitido y null. Una fecha mal formada cuenta como enviada: ya la rechazó su propio campo
    const hayFechaEntrega = data.fechaEntrega != null;
    if (data.modalidadEntrega === "ENVIO" && !hayFechaEntrega) {
      ctx.addIssue({
        code: "custom",
        path: ["fechaEntrega"],
        message: "Una venta con envío requiere la fecha de entrega",
      });
    }
    if (data.modalidadEntrega === "RETIRO" && hayFechaEntrega) {
      ctx.addIssue({
        code: "custom",
        path: ["fechaEntrega"],
        message: "Una venta con retiro no admite fecha de entrega",
      });
    }
    // Con retiro tampoco hay horario: se marca cada hora enviada
    if (data.modalidadEntrega === "RETIRO") {
      for (const campo of ["horaEntregaDesde", "horaEntregaHasta"] as const) {
        if (data[campo] != null) {
          ctx.addIssue({
            code: "custom",
            path: [campo],
            message: "Una venta con retiro no admite horario de entrega",
          });
        }
      }
    }
    // El orden de la franja solo se compara con envío y con las dos horas bien formadas: este bloque también corre cuando
    // una hora tiene mal formato, y comparar un texto como "" daría un segundo error falso. Con HH:MM la comparación de
    // texto equivale a la cronológica; horas iguales son válidas
    const { horaEntregaDesde, horaEntregaHasta } = data;
    if (
      data.modalidadEntrega === "ENVIO" &&
      horaEntregaDesde != null &&
      horaEntregaHasta != null &&
      PATRON_HORA_DEL_DIA.test(horaEntregaDesde) &&
      PATRON_HORA_DEL_DIA.test(horaEntregaHasta) &&
      horaEntregaDesde > horaEntregaHasta
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["horaEntregaHasta"],
        message: 'La hora "hasta" no puede ser anterior a la hora "desde"',
      });
    }

    // Fiado = sin pagos. Un fiado necesita deudor; una venta de contado con deudor se rechaza porque una venta
    // COMPLETADA con deudor solo podría ser un fiado ya cobrado y quedaría indistinguible de uno.
    // Los mensajes son fijos: nunca incluyen datos del deudor (RNF-VENTAS-03)
    const esFiado = data.pagos.length === 0;
    if (esFiado && data.idDeudor === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["idDeudor"],
        message: "Una venta al fiado requiere un deudor",
      });
    }
    if (!esFiado && data.idDeudor !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["idDeudor"],
        message: "Una venta de contado no admite deudor",
      });
    }
    // La fecha estimada es del fiado: en contado solo se admite ausente o nula (equivale a "sin fecha").
    // Mensaje fijo, igual que el del deudor: no repite el valor recibido
    if (!esFiado && data.fechaEstimadaPago !== undefined && data.fechaEstimadaPago !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["fechaEstimadaPago"],
        message: "Una venta de contado no admite fecha estimada de pago",
      });
    }

    // Se reporta como error cada repetición posterior a la primera aparición del producto
    data.items.forEach((item, index) => {
      const repetido = data.items.findIndex((otro) => otro.idProducto === item.idProducto);
      if (repetido !== index) {
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "idProducto"],
          message: "Un producto no puede repetirse en la misma venta",
        });
      }
    });

    validarMediosNoRepetidos(data.pagos, ctx);

    // El motivo y el descuento van de la mano: con descuento el motivo es obligatorio y sin descuento no tiene sentido.
    // Si el motivo vino vacío ya lo rechazó su propio campo; aquí solo se cubre el caso de ausencia o contradicción.
    const hayDescuento = (data.descuentoManual ?? 0) > 0;
    // Con un descuento del catálogo los dos campos manuales sobran (un importe 0 u omitido es válido). Las reglas de motivo
    // no corren en ese caso, para no pedir un motivo que después se rechazaría
    if (data.idDescuento !== undefined) {
      if (hayDescuento) {
        ctx.addIssue({
          code: "custom",
          path: ["descuentoManual"],
          message: "Con un descuento del catálogo no se admite descuento manual",
        });
      }
      if (data.motivoDescuento !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["motivoDescuento"],
          message: "Con un descuento del catálogo no se admite motivo del descuento",
        });
      }
    } else {
      if (hayDescuento && data.motivoDescuento === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["motivoDescuento"],
          message: "Un descuento manual requiere indicar el motivo",
        });
      }
      if (!hayDescuento && data.motivoDescuento !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["motivoDescuento"],
          message: "No se puede indicar un motivo sin descuento manual",
        });
      }
    }
  });

// --- COBRO DE FIADO: ESQUEMAS ---

/**
 * Contrato de entrada del body de `POST /api/ventas/:idVenta/cobro`.
 * El front no envía total ni vuelto: los calcula el servidor. El cobro es total, así que `pagos` no puede venir vacío.
 */
export const liquidarFiadoSchema = z
  .object({
    pagos: z.array(pagoConMontoRecibidoSchema).min(1),
  })
  .superRefine((data, ctx) => {
    validarMediosNoRepetidos(data.pagos, ctx);
  });

// --- CONSULTA DE HISTORIAL: CONSTANTES ---

/** Estados que se pueden filtrar en el historial. Incluye ANULADA: sin filtro se devuelven todos. */
export const ESTADOS_VENTA_HISTORIAL = ["COMPLETADA", "PENDIENTE_PAGO", "ANULADA"] as const;

/** Valores del filtro `estadoEntrega`: envíos no anulados sin marca de entrega (PENDIENTE) o con ella (ENTREGADO). */
export const ESTADOS_ENTREGA = ["PENDIENTE", "ENTREGADO"] as const;

/**
 * Valores del filtro `tipoEnvio`: los dos tipos que se cargan en el alta más `SIN_DEFINIR`, que es el tipo de envío nulo
 * (un envío sin indicar quién lo lleva). `SIN_DEFINIR` solo existe como filtro: no se puede cargar ni se devuelve.
 */
export const TIPOS_ENVIO_FILTRO = [...TIPOS_ENVIO, "SIN_DEFINIR"] as const;

/** Tamaño de página cuando el cliente no lo indica. */
export const CANTIDAD_POR_PAGINA_PREDETERMINADA = 20;

/** Tamaño de página máximo: mantiene liviano el payload de cada respuesta. */
export const CANTIDAD_POR_PAGINA_MAXIMA = 100;

/** Tope de `pagina`: evita desbordar el desplazamiento (skip) de la consulta con valores absurdos. */
export const PAGINA_MAXIMA = 1_000_000;

/** Tope de `idProducto`: es el máximo de una columna integer de PostgreSQL (más allá, la BD falla con 500). */
export const ID_PRODUCTO_MAXIMO = 2_147_483_647;

/** Tope de `idVenta`: mismo máximo de la columna integer de PostgreSQL; un valor mayor haría fallar la BD con 500. */
export const ID_VENTA_MAXIMO = 2_147_483_647;

// --- FILTROS DEL HISTORIAL: CONSTANTES ---

/** Orígenes que se pueden filtrar en el historial: los mismos valores del enum `OrigenVenta` y del front. */
export const ORIGENES_VENTA_HISTORIAL = ["MOSTRADOR", "DIGITAL"] as const;

/** Valor de `medioPago` que pide las ventas con más de un pago. El front lo manda en mayúsculas, en el mismo campo que el id. */
export const VALOR_MEDIO_PAGO_MIXTO = "MIXTO";

/** Tope de `medioPago` cuando es un id: máximo de una columna integer de PostgreSQL (más allá, la BD falla con 500). */
export const ID_MEDIO_PAGO_MAXIMO = 2_147_483_647;

/** Largo máximo de `textoCliente`: coincide con la columna `deudores.nombre_completo` (VARCHAR(100)), por la que se busca. */
export const TEXTO_CLIENTE_LONGITUD_MAXIMA = 100;

/**
 * Largo máximo de `textoEnvio`. Las columnas por las que se busca (`destinatario_envio` y `direccion_envio`) admiten más, pero un
 * texto de búsqueda más largo que esto no es un uso razonable y acota el patrón que recibe la base.
 */
export const TEXTO_ENVIO_LONGITUD_MAXIMA = 100;

/** Mensajes fijos de `textoEnvio`: no repiten el valor recibido, porque es un dato personal (RNF-VENTAS-03). */
const MENSAJE_TEXTO_ENVIO_TIPO = "textoEnvio debe ser texto";
const MENSAJE_TEXTO_ENVIO_LONGITUD = `textoEnvio admite hasta ${TEXTO_ENVIO_LONGITUD_MAXIMA} caracteres`;

/** Largo máximo de `numeroComprobante`: coincide con la columna `numero_comprobante` (VARCHAR(30)). */
export const NUMERO_COMPROBANTE_LONGITUD_MAXIMA = 30;

/** Mensaje de `incluirDatosEnvio` con un valor distinto de `true` (o repetido). Fijo: no repite lo recibido. */
const MENSAJE_INCLUIR_DATOS_ENVIO_VALOR = "incluirDatosEnvio solo admite el valor true";

/** Mensaje de `incluirDatosEnvio` sin envío acotado: el historial general nunca arrastra datos personales (RNF-VENTAS-03). */
const MENSAJE_INCLUIR_DATOS_ENVIO_ALCANCE =
  "incluirDatosEnvio solo se admite junto con modalidadEntrega=ENVIO o con estadoEntrega";

// --- CONSULTA DE HISTORIAL: AUXILIARES ---

/**
 * Descompone una fecha `AAAA-MM-DD` en ejercicio, mes y día.
 * @returns Las partes si el texto tiene el formato y la fecha existe en el calendario; `null` en otro caso.
 */
export function descomponerFechaCalendario(
  fecha: string,
): { ejercicio: number; mes: number; dia: number } | null {
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (coincidencia === null) {
    return null;
  }
  const ejercicio = Number(coincidencia[1]);
  const mes = Number(coincidencia[2]);
  const dia = Number(coincidencia[3]);

  // Ida y vuelta por Date.UTC: una fecha inexistente (2026-02-31) se desborda al mes siguiente y no coincide
  const instante = new Date(Date.UTC(ejercicio, mes - 1, dia));
  const existe =
    instante.getUTCFullYear() === ejercicio && instante.getUTCMonth() === mes - 1 && instante.getUTCDate() === dia;
  return existe ? { ejercicio, mes, dia } : null;
}

/**
 * Entero recibido como texto dentro de un rango.
 * Se usa regex + transform y no `z.coerce`: coerce acepta en silencio "1e1", " 2 " o ["1"].
 */
export function enteroDesdeTexto(minimo: number, maximo: number) {
  return z
    .string()
    .regex(/^\d+$/, "Debe ser un entero sin signo, sin espacios ni notación científica")
    .transform(Number)
    .pipe(z.number().int().min(minimo).max(maximo));
}

// --- FILTROS DEL HISTORIAL: MEDIO DE PAGO ---

/**
 * Filtro por medio de pago: el id de un medio (entero positivo) o el literal `MIXTO`.
 * Es un solo campo con dos formas porque así lo modela el front. Se valida en un único paso (no con una unión)
 * para que cualquier valor inválido dé un solo mensaje claro; con `abort` el rango no se evalúa si el formato ya falló.
 * Sale como `number` (id) o como el literal `"MIXTO"`; en minúsculas (`mixto`) se rechaza.
 */
export const medioPagoHistorialSchema = z
  .string()
  .regex(/^(MIXTO|\d+)$/, {
    error: `Debe ser el id de un medio de pago (entero sin signo) o ${VALOR_MEDIO_PAGO_MIXTO}`,
    abort: true,
  })
  .refine(
    (valor) => valor === VALOR_MEDIO_PAGO_MIXTO || (Number(valor) >= 1 && Number(valor) <= ID_MEDIO_PAGO_MAXIMO),
    `El id del medio de pago debe estar entre 1 y ${ID_MEDIO_PAGO_MAXIMO}`,
  )
  .transform((valor) => (valor === VALOR_MEDIO_PAGO_MIXTO ? VALOR_MEDIO_PAGO_MIXTO : Number(valor)));

// --- CONSULTA DE HISTORIAL: ESQUEMA ---

/**
 * Contrato de entrada de `GET /api/ventas` (query params, todos opcionales).
 * Los valores llegan como texto; la conversión a número es estricta (ver `enteroDesdeTexto`).
 * Las fechas son inclusivas en ambos extremos y se interpretan en hora de Argentina.
 * `textoCliente` (nombre del deudor) y `numeroComprobante` buscan dentro del texto (sin distinguir mayúsculas) y, si quedan vacíos
 * tras el recorte, equivalen a no filtrar (lo resuelve el service, igual que `busqueda` en productos).
 * `incluirDatosEnvio` no es un filtro: pide los datos personales del envío y los productos de cada venta. Solo admite `true` y solo
 * junto con `modalidadEntrega=ENVIO` o con `estadoEntrega` (400 en otro caso).
 * `fechaEntregaDesde`/`fechaEntregaHasta` (día de calendario, inclusivos, desde <= hasta) y `tipoEnvio` filtran los envíos por
 * fecha de entrega y por tipo. Los tres se suman con AND y actúan solo sobre envíos no anulados, igual que `estadoEntrega`.
 * `textoEnvio` busca dentro del destinatario y de la dirección (sin distinguir mayúsculas; vacío tras recortar no filtra) y
 * limita igual a envíos no anulados. Es un dato personal: ningún mensaje de error lo repite.
 */
export const consultarHistorialSchema = z
  .object({
    pagina: enteroDesdeTexto(1, PAGINA_MAXIMA).default(1),
    cantidadPorPagina: enteroDesdeTexto(1, CANTIDAD_POR_PAGINA_MAXIMA).default(CANTIDAD_POR_PAGINA_PREDETERMINADA),
    fechaDesde: fechaCalendarioSchema.optional(),
    fechaHasta: fechaCalendarioSchema.optional(),
    idProducto: enteroDesdeTexto(1, ID_PRODUCTO_MAXIMO).optional(),
    estado: z.enum(ESTADOS_VENTA_HISTORIAL).optional(),
    origen: z.enum(ORIGENES_VENTA_HISTORIAL).optional(),
    // Mismos valores que el alta (`MODALIDADES_ENTREGA`), así el filtro no puede divergir del campo que filtra
    modalidadEntrega: z.enum(MODALIDADES_ENTREGA).optional(),
    estadoEntrega: z.enum(ESTADOS_ENTREGA).optional(),
    // Día de entrega del envío (columna `date`), no la fecha de la venta: no se confunden con `fechaDesde`/`fechaHasta`
    fechaEntregaDesde: fechaCalendarioSchema.optional(),
    fechaEntregaHasta: fechaCalendarioSchema.optional(),
    tipoEnvio: z.enum(TIPOS_ENVIO_FILTRO).optional(),
    // Busca dentro del destinatario y de la dirección. `textoLibre` rechaza el carácter nulo (la base no lo admite, daría 500),
    // normaliza a NFC y recorta antes de medir. Vacío tras recortar equivale a no filtrar (lo resuelve el service)
    textoEnvio: textoLibre(MENSAJE_TEXTO_ENVIO_TIPO, "textoEnvio").max(TEXTO_ENVIO_LONGITUD_MAXIMA, MENSAJE_TEXTO_ENVIO_LONGITUD).optional(),
    medioPago: medioPagoHistorialSchema.optional(),
    textoCliente: z.string().trim().max(TEXTO_CLIENTE_LONGITUD_MAXIMA).optional(),
    numeroComprobante: z.string().trim().max(NUMERO_COMPROBANTE_LONGITUD_MAXIMA).optional(),
    // Solo el literal "true" (cualquier otro valor, incluido "false" y el vacío, es 400). Sale como `true` o ausente
    incluirDatosEnvio: z
      .literal("true", { error: MENSAJE_INCLUIR_DATOS_ENVIO_VALOR })
      .transform(() => true as const)
      .optional(),
  })
  // Con el formato AAAA-MM-DD la comparación de texto equivale a la cronológica
  .superRefine((consulta, contexto) => {
    // Los datos personales del envío solo salen en una consulta ya acotada a envíos: con ENVIO o con estadoEntrega
    // (que solo devuelve envíos). Con RETIRO, o sin ninguno de los dos, el historial podría arrastrar ventas sin envío
    if (
      consulta.incluirDatosEnvio === true &&
      consulta.modalidadEntrega !== "ENVIO" &&
      consulta.estadoEntrega === undefined
    ) {
      contexto.addIssue({
        code: "custom",
        path: ["incluirDatosEnvio"],
        message: MENSAJE_INCLUIR_DATOS_ENVIO_ALCANCE,
      });
    }

    if (
      consulta.fechaDesde !== undefined &&
      consulta.fechaHasta !== undefined &&
      consulta.fechaDesde > consulta.fechaHasta
    ) {
      contexto.addIssue({
        code: "custom",
        path: ["fechaDesde"],
        message: "fechaDesde no puede ser posterior a fechaHasta",
      });
    }

    // Mismo formato AAAA-MM-DD: la comparación de texto equivale a la cronológica
    if (
      consulta.fechaEntregaDesde !== undefined &&
      consulta.fechaEntregaHasta !== undefined &&
      consulta.fechaEntregaDesde > consulta.fechaEntregaHasta
    ) {
      contexto.addIssue({
        code: "custom",
        path: ["fechaEntregaDesde"],
        message: "fechaEntregaDesde no puede ser posterior a fechaEntregaHasta",
      });
    }
  });

// --- RESUMEN DE ENVÍOS: ESQUEMA ---

/**
 * Contrato de entrada de `GET /api/ventas/envios/resumen` (query param, opcional). `tipoEnvio` es PROPIO, UBER o SIN_DEFINIR en
 * mayúsculas; un valor vacío o repetido es 400 (es un enumerado, como `modalidadEntrega`). No pagina: no devuelve filas.
 */
export const consultarResumenEnviosSchema = z.object({
  tipoEnvio: z.enum(TIPOS_ENVIO_FILTRO).optional(),
});

// --- CONSULTA DE UNA VENTA: ESQUEMA ---

/**
 * Contrato de entrada de `GET /api/ventas/:idVenta` (parámetro de ruta).
 * Llega como texto y se convierte de forma estricta, igual que la query del historial.
 */
export const consultarVentaSchema = z.object({
  idVenta: enteroDesdeTexto(1, ID_VENTA_MAXIMO),
});

// --- MARCA DE ENTREGA ---

/**
 * Contrato de entrada del parámetro de ruta de `PATCH /api/ventas/:idVenta/entrega`.
 * Reutiliza el de la consulta, así el tope del id no puede divergir entre rutas.
 */
export const marcarEntregaParametrosSchema = consultarVentaSchema;

/**
 * Contrato de entrada del body de `PATCH /api/ventas/:idVenta/entrega`: `true` marca el envío como entregado y `false`
 * quita la marca. Las claves desconocidas (por ejemplo `idUsuario`) se descartan: quien marca sale siempre del token.
 */
export const marcarEntregaCuerpoSchema = z.object({
  entregado: z.boolean({ error: "El campo entregado es obligatorio y debe ser true o false" }),
});

// --- COBRO DE FIADO: PARÁMETRO DE RUTA ---

/**
 * Contrato de entrada del parámetro de ruta de `POST /api/ventas/:idVenta/cobro`.
 * Va después de `ID_VENTA_MAXIMO` y `enteroDesdeTexto` porque se evalúa al cargar el módulo.
 */
export const liquidarFiadoParametrosSchema = z.object({
  idVenta: enteroDesdeTexto(1, ID_VENTA_MAXIMO),
});

// --- ANULACIÓN DE VENTA: PARÁMETRO DE RUTA ---

/**
 * Contrato de entrada del parámetro de ruta de `POST /api/ventas/:idVenta/anulacion` (el body es `anularVentaCuerpoSchema`).
 * Reutiliza el esquema de la consulta (entero positivo hasta `ID_VENTA_MAXIMO`, conversión estricta)
 * en lugar de declarar uno idéntico: así el tope del id no puede divergir entre rutas.
 */
export const anularVentaParametrosSchema = consultarVentaSchema;

// --- ANULACIÓN DE VENTA: BODY ---

/** Largo máximo de `motivo` de la anulación: coincide con la columna VARCHAR(200). */
export const MOTIVO_ANULACION_LONGITUD_MAXIMA = 200;

/** Mensaje del motivo ausente o que no es texto. */
const MENSAJE_MOTIVO_ANULACION_OBLIGATORIO = "El motivo de la anulación es obligatorio y debe ser texto";

/** Mensaje del motivo vacío tras recortar. */
const MENSAJE_MOTIVO_ANULACION_VACIO = "El motivo de la anulación no puede estar vacío";

/** Mensaje del motivo más largo que la columna. */
const MENSAJE_MOTIVO_ANULACION_LARGO = `El motivo de la anulación admite hasta ${MOTIVO_ANULACION_LONGITUD_MAXIMA} caracteres`;

/**
 * Body `{ motivo }` de las anulaciones de cambios de mercadería y de devoluciones: obligatorio, de 1 a 200 caracteres
 * tras recortar. Las claves desconocidas (por ejemplo `idUsuario`) se descartan: quien anula sale siempre del token.
 * La anulación de ventas usa su propio esquema, que además rechaza el carácter nulo; pasar estas dos al mismo queda
 * como deuda técnica.
 * La cadena de validación repite a propósito la de `motivoDescuento` en `registrarVentaSchema` para no
 * tocar el alta, que ya está probada; unificar ambas queda como deuda técnica.
 */
export const motivoAnulacionCuerpoSchema = z.object({
  motivo: z
    .string({ error: MENSAJE_MOTIVO_ANULACION_OBLIGATORIO })
    .trim()
    .min(1, MENSAJE_MOTIVO_ANULACION_VACIO)
    .max(MOTIVO_ANULACION_LONGITUD_MAXIMA, MENSAJE_MOTIVO_ANULACION_LARGO),
});

/**
 * Contrato de entrada del body de `POST /api/ventas/:idVenta/anulacion`: el motivo es obligatorio
 * en la baja (la edición de una venta ocurre en el front antes de confirmarla, no pasa por aquí).
 * Rechaza el carácter nulo (PostgreSQL no lo admite y la escritura fallaba con 500), normaliza a NFC y recorta antes
 * de medir, así que un texto de solo espacios se rechaza. Las claves desconocidas (por ejemplo `idUsuario`) se descartan:
 * quien anula sale siempre del token.
 */
export const anularVentaCuerpoSchema = z.object({
  motivo: textoLibre(MENSAJE_MOTIVO_ANULACION_OBLIGATORIO, "El motivo de la anulación")
    .min(1, MENSAJE_MOTIVO_ANULACION_VACIO)
    .max(MOTIVO_ANULACION_LONGITUD_MAXIMA, MENSAJE_MOTIVO_ANULACION_LARGO),
});
