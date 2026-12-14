import { z } from "zod";
import { Decimal } from "../../shared/decimal.js";
import { ID_DEUDOR_MAXIMO } from "../deudores/deudores.schemas.js";
// Deuda técnica: `textoLibre` es de inventario y ya lo usa deudores; debería vivir en `shared`
import { textoLibre } from "../inventario/inventario.texto.js";
import {
  CANTIDAD_POR_PAGINA_MAXIMA,
  CANTIDAD_POR_PAGINA_PREDETERMINADA,
  conDecimalesMaximos,
  enteroDesdeTexto,
  ID_VENTA_MAXIMO,
  MONTO_RECIBIDO_MAXIMO,
  MOTIVO_ANULACION_LONGITUD_MAXIMA,
  PAGINA_MAXIMA,
  pagoConMontoRecibidoSchema,
  validarMediosNoRepetidos,
} from "../ventas/ventas.schemas.js";

// --- CONSTANTES ---

/** Largo máximo de `texto`: el mismo que `busqueda` de deudores y `textoCliente` del historial (columna VARCHAR(100)). */
export const TEXTO_BUSQUEDA_LONGITUD_MAXIMA = 100;

/**
 * Columnas por las que se puede ordenar el listado, con los nombres que usa el front.
 * Es una lista cerrada a propósito: el repository la traduce a fragmentos de SQL fijos (nunca se arma SQL con el texto recibido).
 */
export const CAMPOS_ORDEN_CUENTAS_CORRIENTES = ["nombre", "fiadosPendientes", "saldo", "fechaFiado", "proximoPago"] as const;

/** Sentidos del orden, en minúsculas estrictas (`ASC` da 400, igual que los demás enumerados de las queries). */
export const SENTIDOS_ORDEN_CUENTAS_CORRIENTES = ["asc", "desc"] as const;

/** Sentido que se aplica cuando llega `ordenarPor` sin `sentido`. */
export const SENTIDO_ORDEN_PREDETERMINADO = "asc";

/**
 * Valores del filtro `proximoPago`, con mayúsculas exactas. Es una lista cerrada: el service la traduce a límites de fecha
 * y el repository a fragmentos de SQL fijos (nunca se arma SQL con el texto recibido).
 */
export const FILTROS_PROXIMO_PAGO = ["hoy", "estaSemana", "vencidos", "sinFecha"] as const;

// --- AUXILIARES ---

/**
 * Booleano recibido como texto en una query: solo se admite `true` o `false`, en minúsculas.
 * Es estricto a propósito (igual que `MIXTO` en el historial): `TRUE`, `1` o `yes` dan 400 en lugar de interpretarse en silencio.
 */
const booleanoDesdeTexto = z
  .enum(["true", "false"], { error: "Debe ser true o false (en minúsculas)" })
  .transform((valor) => valor === "true");

// --- LISTADO DE DEUDORES CON SALDO ---

/**
 * Contrato de entrada de `GET /api/cuentas-corrientes` (query params, todos opcionales).
 * Los valores llegan como texto; la conversión a número es estricta (ver `enteroDesdeTexto` de ventas).
 * `texto` coincide de forma parcial, sin distinguir mayúsculas, con el nombre o el DNI; si queda vacío tras el recorte
 * equivale a no filtrar (lo resuelve el service). `incluirSinDeuda` vale `false` si se omite: solo salen los deudores con saldo.
 * `ordenarPor` y `sentido` son opcionales; sin ellos el orden es el de siempre (saldo descendente). `sentido` sin `ordenarPor`
 * es 400: ignorarlo en silencio haría creer al front que ordenó. Con `ordenarPor` y sin `sentido` se usa `SENTIDO_ORDEN_PREDETERMINADO`
 * (lo resuelve el service).
 * `proximoPago` filtra por la fecha estimada de pago más temprana de los fiados pendientes (ver `FILTROS_PROXIMO_PAGO`). Es un
 * enumerado estricto: un valor vacío o mal escrito es 400 (no se ignora en silencio, para que el front no crea que filtró).
 */
export const consultarCuentasCorrientesSchema = z
  .object({
    pagina: enteroDesdeTexto(1, PAGINA_MAXIMA).default(1),
    cantidadPorPagina: enteroDesdeTexto(1, CANTIDAD_POR_PAGINA_MAXIMA).default(CANTIDAD_POR_PAGINA_PREDETERMINADA),
    texto: z.string().trim().max(TEXTO_BUSQUEDA_LONGITUD_MAXIMA).optional(),
    incluirSinDeuda: booleanoDesdeTexto.default(false),
    ordenarPor: z.enum(CAMPOS_ORDEN_CUENTAS_CORRIENTES).optional(),
    sentido: z.enum(SENTIDOS_ORDEN_CUENTAS_CORRIENTES).optional(),
    proximoPago: z.enum(FILTROS_PROXIMO_PAGO).optional(),
  })
  .superRefine((consulta, contexto) => {
    if (consulta.sentido !== undefined && consulta.ordenarPor === undefined) {
      contexto.addIssue({
        code: "custom",
        path: ["sentido"],
        message: "El sentido requiere indicar ordenarPor",
      });
    }
  });

// --- ESTADO DE CUENTA DE UN DEUDOR ---

/**
 * Contrato de entrada del parámetro de ruta de `GET /api/cuentas-corrientes/:idDeudor`.
 * El id llega como texto y la conversión es estricta (entero positivo hasta `ID_DEUDOR_MAXIMO`).
 */
export const consultarEstadoCuentaSchema = z.object({
  idDeudor: enteroDesdeTexto(1, ID_DEUDOR_MAXIMO),
});

// --- FIADOS SALDADOS DE UN DEUDOR ---

/**
 * Contrato de entrada del parámetro de ruta de `GET /api/cuentas-corrientes/:idDeudor/fiados-saldados`: el mismo del estado
 * de cuenta (se reutiliza para que el tope del id no pueda divergir entre las rutas del módulo).
 */
export const consultarFiadosSaldadosParametrosSchema = consultarEstadoCuentaSchema;

/**
 * Contrato de entrada de la query de `GET /api/cuentas-corrientes/:idDeudor/fiados-saldados`: la misma paginación y las mismas
 * constantes que el listado de deudores y el historial de ventas. Ambos parámetros son opcionales.
 */
export const consultarFiadosSaldadosConsultaSchema = z.object({
  pagina: enteroDesdeTexto(1, PAGINA_MAXIMA).default(1),
  cantidadPorPagina: enteroDesdeTexto(1, CANTIDAD_POR_PAGINA_MAXIMA).default(CANTIDAD_POR_PAGINA_PREDETERMINADA),
});

// ===== COBROS DE UN DEUDOR =====

/**
 * Contrato de entrada del parametro de ruta de `GET /api/cuentas-corrientes/:idDeudor/cobros`: el mismo de los fiados saldados
 * (se reutiliza para que el tope del id no pueda divergir entre las rutas del modulo).
 */
export const consultarCobrosDeudorParametrosSchema = consultarFiadosSaldadosParametrosSchema;

/**
 * Contrato de entrada de la query de `GET /api/cuentas-corrientes/:idDeudor/cobros`: la misma paginacion de los fiados saldados
 * (`pagina` y `cantidadPorPagina`, opcionales), para que las dos pestañas de la ficha del deudor paginen igual.
 */
export const consultarCobrosDeudorConsultaSchema = consultarFiadosSaldadosConsultaSchema;

// ===== RECIBO DE UN COBRO =====

/** Tope de `idCobroDeudor`: maximo de una columna integer de PostgreSQL (mas alla, la base fallaria con 500 en lugar de dar 404). */
export const ID_COBRO_DEUDOR_MAXIMO = 2_147_483_647;

/**
 * Contrato de entrada del parametro de ruta de `GET /api/cuentas-corrientes/cobros/:idCobroDeudor`.
 * El id llega como texto y la conversion es estricta (entero positivo hasta `ID_COBRO_DEUDOR_MAXIMO`).
 */
export const consultarCobroSchema = z.object({
  idCobroDeudor: enteroDesdeTexto(1, ID_COBRO_DEUDOR_MAXIMO),
});

// ===== ANULACION DE UN COBRO =====

/**
 * Contrato de entrada del parametro de ruta de `POST /api/cuentas-corrientes/cobros/:idCobroDeudor/anulacion`.
 * Es el mismo del recibo: se reutiliza para que el tope del id no pueda divergir entre las dos rutas del cobro.
 */
export const anularCobroParametrosSchema = consultarCobroSchema;

/**
 * Contrato de entrada del body de la anulacion de un cobro: `motivo` obligatorio, de 1 a 200 caracteres tras recortar
 * (columna VARCHAR(200), el mismo largo que en la anulacion de ventas). Usa `textoLibre`: rechaza el caracter nulo
 * (PostgreSQL no lo admite y daria 500), normaliza a NFC y recorta. La anulacion de ventas valida igual con su propio
 * esquema (unificarlos queda como deuda tecnica). Las claves desconocidas (por ejemplo `idUsuario`) se descartan: quien
 * anula sale siempre del token.
 */
export const anularCobroCuerpoSchema = z.object({
  motivo: textoLibre("El motivo de la anulación es obligatorio y debe ser texto", "El motivo de la anulación")
    .min(1, "El motivo de la anulación no puede estar vacío")
    .max(MOTIVO_ANULACION_LONGITUD_MAXIMA, `El motivo de la anulación admite hasta ${MOTIVO_ANULACION_LONGITUD_MAXIMA} caracteres`),
});

// ===== COBRO DE FIADOS DE UN DEUDOR =====

/**
 * Contrato de entrada del parametro de ruta de `POST /api/cuentas-corrientes/:idDeudor/cobros`.
 * Es el mismo del estado de cuenta (entero positivo hasta `ID_DEUDOR_MAXIMO`, conversion estricta):
 * se reutiliza para que el tope del id no pueda divergir entre las rutas del modulo.
 */
export const registrarCobroParametrosSchema = consultarEstadoCuentaSchema;

/**
 * Un fiado a abonar: cual es y cuanto se le abona de la deuda.
 * El monto es mayor a 0 y admite hasta 2 decimales (columna `detalles_cobro_deudor.monto` NUMERIC(12,2)).
 * Que no supere lo que falta del fiado lo verifica el service con lo leido de la base (409), no este esquema.
 */
const fiadoACobrarSchema = z.object({
  idVenta: z.number().int().positive().max(ID_VENTA_MAXIMO),
  monto: z
    .number()
    .positive()
    .max(MONTO_RECIBIDO_MAXIMO)
    .refine(conDecimalesMaximos(2), "El monto admite hasta 2 decimales"),
});

/**
 * Contrato de entrada del body de `POST /api/cuentas-corrientes/:idDeudor/cobros`.
 * - `fiados`: al menos uno, sin `idVenta` repetido (la base tiene unico `id_cobro_deudor` + `id_venta`).
 * - `pagos`: al menos uno, con la misma forma que en Liquidar Fiado; `monto` es la porcion base (sin recargo) y
 *   `montoRecibido` solo corresponde al efectivo (lo valida el service, que conoce el tipo del medio). Sin medio repetido.
 * - La suma de los `monto` de `pagos` debe ser igual a la de `fiados`: se compara con Decimal exacto, sin sumar numeros de JS.
 * El usuario no viaja en el body: sale del token. Las claves desconocidas se descartan sin error.
 */
export const registrarCobroCuerpoSchema = z
  .object({
    fiados: z.array(fiadoACobrarSchema).min(1),
    pagos: z.array(pagoConMontoRecibidoSchema).min(1),
  })
  .superRefine((datos, contexto) => {
    // Se reporta como error cada repeticion posterior a la primera aparicion del fiado
    datos.fiados.forEach((fiado, indice) => {
      const primeraAparicion = datos.fiados.findIndex((otro) => otro.idVenta === fiado.idVenta);
      if (primeraAparicion !== indice) {
        contexto.addIssue({
          code: "custom",
          path: ["fiados", indice, "idVenta"],
          message: "Un fiado no puede repetirse en el mismo cobro",
        });
      }
    });

    validarMediosNoRepetidos(datos.pagos, contexto);

    // Decimal exacto: `Decimal(numero.toString())` conserva lo que escribio quien llamo (por ejemplo 0.1) sin ruido binario
    const sumaFiados = datos.fiados.reduce((suma, fiado) => suma.plus(new Decimal(fiado.monto.toString())), new Decimal(0));
    const sumaPagos = datos.pagos.reduce((suma, pago) => suma.plus(new Decimal(pago.monto.toString())), new Decimal(0));
    if (!sumaFiados.equals(sumaPagos)) {
      contexto.addIssue({
        code: "custom",
        path: ["pagos"],
        message: `La suma de los pagos (${sumaPagos.toFixed(2)}) no coincide con la suma abonada a los fiados (${sumaFiados.toFixed(2)})`,
      });
    }
  });
