import { z } from "zod";
import { EstadoRegistro, FormatoVenta, MotivoBajaProducto, UnidadMedida } from "../generated/prisma/enums.js";
import { iniciarSesionSchema } from "../modules/auth/auth.schemas.js";
import { CODIGOS_ERROR_CAMBIO } from "../modules/cambios-mercaderia/cambios-mercaderia.errors.js";
import {
  anularCambioCuerpoSchema,
  anularCambioParametrosSchema,
  CANTIDAD_MAXIMA,
  consultarCambioSchema,
  consultarHistorialCambiosSchema,
  ID_CAMBIO_MAXIMO,
  ID_MEDIO_PAGO_MAXIMO,
  MOTIVO_CAMBIO_LONGITUD_MAXIMA,
  registrarCambioSchema,
  registrarReembolsoSchema,
} from "../modules/cambios-mercaderia/cambios-mercaderia.schemas.js";
import { CODIGOS_ERROR_COBRO } from "../modules/cuentas-corrientes/cuentas-corrientes.errors.js";
import {
  anularCobroCuerpoSchema,
  consultarCobroSchema,
  consultarCuentasCorrientesSchema,
  consultarEstadoCuentaSchema,
  consultarFiadosSaldadosConsultaSchema,
  consultarFiadosSaldadosParametrosSchema,
  ID_COBRO_DEUDOR_MAXIMO,
  registrarCobroCuerpoSchema,
  registrarCobroParametrosSchema,
  SENTIDO_ORDEN_PREDETERMINADO,
  TEXTO_BUSQUEDA_LONGITUD_MAXIMA as TEXTO_CUENTAS_CORRIENTES_LONGITUD_MAXIMA,
} from "../modules/cuentas-corrientes/cuentas-corrientes.schemas.js";
import { CODIGOS_ERROR_DESCUENTO } from "../modules/descuentos/descuentos.errors.js";
import {
  cambiosDescuentoSchema,
  consultarDescuentosSchema,
  datosDescuentoSchema,
  descuentoParametrosSchema,
  ID_DESCUENTO_MAXIMO,
  NOMBRE_DESCUENTO_LONGITUD_MAXIMA,
  PORCENTAJE_DESCUENTO_MAXIMO_EXCLUIDO,
  PORCENTAJE_DESCUENTO_MINIMO_EXCLUIDO,
} from "../modules/descuentos/descuentos.schemas.js";
import { CODIGOS_ERROR_DEUDOR } from "../modules/deudores/deudores.errors.js";
import {
  actualizarDeudorParametrosSchema,
  BUSQUEDA_LONGITUD_MAXIMA as BUSQUEDA_DEUDORES_LONGITUD_MAXIMA,
  consultarDeudoresSchema,
  datosDeudorSchema,
  ID_DEUDOR_MAXIMO,
  NOMBRE_COMPLETO_LONGITUD_MAXIMA,
} from "../modules/deudores/deudores.schemas.js";
import { CODIGOS_ERROR_DEVOLUCION } from "../modules/devoluciones/devoluciones.errors.js";
import {
  anularDevolucionCuerpoSchema,
  anularDevolucionParametrosSchema,
  consultarDevolucionSchema,
  consultarHistorialDevolucionesSchema,
  MAXIMO_RENGLONES_POR_LADO,
  registrarDevolucionSchema,
} from "../modules/devoluciones/devoluciones.schemas.js";
import {
  consultarProductosSchema,
  BUSQUEDA_LONGITUD_MAXIMA,
  CANTIDAD_MAXIMA_MAS_VENDIDOS,
  CANTIDAD_MAXIMA_VENDIDOS_RECIEN,
  DIAS_VENTANA_MAS_VENDIDOS,
} from "../modules/inventario/inventario.schemas.js";
import { CODIGOS_ERROR_MARCA } from "../modules/inventario/marcas/marcas.errors.js";
import { datosMarcaSchema, NOMBRE_MARCA_LONGITUD_MAXIMA } from "../modules/inventario/marcas/marcas.schemas.js";
import { CODIGOS_ERROR_PROVEEDOR } from "../modules/inventario/proveedores/proveedores.errors.js";
import {
  BUSQUEDA_LONGITUD_MAXIMA as BUSQUEDA_PROVEEDORES_LONGITUD_MAXIMA,
  CANTIDAD_MAXIMA_IDS_POR_LISTA,
  consultarProveedoresSchema,
  datosProveedorSchema,
  EMAIL_LONGITUD_MAXIMA,
  ID_MAXIMO as ID_PROVEEDOR_MAXIMO,
  PERSONA_CONTACTO_LONGITUD_MAXIMA,
  proveedorParametrosSchema,
  RAZON_SOCIAL_LONGITUD_MAXIMA,
} from "../modules/inventario/proveedores/proveedores.schemas.js";
import { CODIGOS_ERROR_PRODUCTO } from "../modules/inventario/productos/productos.errors.js";
import { consultarCatalogoSchema, productoParametrosSchema } from "../modules/inventario/productos/productos.schemas.js";
import {
  CANTIDAD_POR_PAGINA_MAXIMA,
  anularVentaCuerpoSchema,
  CANTIDAD_POR_PAGINA_PREDETERMINADA,
  consultarHistorialSchema,
  consultarResumenEnviosSchema,
  consultarVentaSchema,
  ID_PRODUCTO_MAXIMO,
  ID_VENTA_MAXIMO,
  liquidarFiadoSchema,
  marcarEntregaCuerpoSchema,
  MONTO_RECIBIDO_MAXIMO,
  NOTAS_ENVIO_LONGITUD_MAXIMA,
  NUMERO_COMPROBANTE_LONGITUD_MAXIMA,
  PAGINA_MAXIMA,
  registrarVentaSchema,
  TEXTO_CLIENTE_LONGITUD_MAXIMA,
  TEXTO_ENVIO_LONGITUD_MAXIMA,
  TIPOS_ENVIO,
  VALOR_MEDIO_PAGO_MIXTO,
} from "../modules/ventas/ventas.schemas.js";
import {
  CODIGO_FIADO_CON_COBROS,
  CODIGO_VENTA_ANULADA,
  CODIGO_VENTA_CON_CAMBIOS,
  CODIGO_VENTA_SIN_ENVIO,
} from "../modules/ventas/ventas.errors.js";

// --- ESQUEMAS REUTILIZABLES ---

/** Error de negocio (400/403/404/409): lo devuelve el controller al capturar un `ErrorNegocio`. */
const errorNegocio = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: { type: "string", example: "No hay una caja abierta" },
  },
};

/** Respuesta de `GET /api/salud` (ver `getSalud` en `salud.ts`). */
const estadoSalud = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    estado: { type: "string", example: "ok" },
  },
  required: ["exito", "estado"],
};

/**
 * Error de autenticación o autorización (401/403): lo devuelve el login o el middleware `requerirRol`.
 * Cada respuesta lleva su propio mensaje de ejemplo, el mismo que produce `auth.errors.ts`.
 * @param mensajeEjemplo Mensaje real de esa respuesta.
 */
function crearEsquemaErrorAutenticacion(mensajeEjemplo: string) {
  return {
    type: "object",
    properties: {
      exito: { type: "boolean", example: false },
      mensaje: { type: "string", example: mensajeEjemplo },
    },
  };
}

/** Respuesta exitosa de `POST /api/auth/login` (ver `IniciarSesionResponse`). Nunca incluye el hash. */
const sesionIniciada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Sesión iniciada" },
    token: { type: "string", description: "JWT: se envía como `Authorization: Bearer <token>`" },
    tipoToken: { type: "string", enum: ["Bearer"] },
    vigenciaSegundos: { type: "integer", example: 28800, description: "Vigencia del token (8 h)" },
    usuario: {
      type: "object",
      properties: {
        idUsuario: { type: "integer", example: 1 },
        username: { type: "string", example: "demo.vendedor" },
        nombre: { type: "string", example: "Vendedor Demo" },
        rol: { type: "string", enum: ["VENDEDOR", "GESTOR_COMERCIAL", "GERENTE"], example: "VENDEDOR" },
      },
      required: ["idUsuario", "username", "nombre", "rol"],
    },
  },
  required: ["exito", "mensaje", "token", "tipoToken", "vigenciaSegundos", "usuario"],
};

/** Respuestas 401 y 403 que agrega `requerirRol` a todo endpoint protegido. */
const respuestasProteccion = {
  "401": {
    description: "Token ausente, inválido o vencido",
    content: { "application/json": { schema: crearEsquemaErrorAutenticacion("Token de sesión vencido") } },
  },
  "403": {
    description: "El rol del usuario no está permitido en esta ruta",
    content: {
      "application/json": { schema: crearEsquemaErrorAutenticacion("No tiene permiso para realizar esta acción") },
    },
  },
};

/** Error de validación (400): un elemento por cada campo inválido del body. */
const errorValidacion = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: { type: "string", example: "Datos de venta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "items.0.cantidad" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

/** Error de validación (400) del login: mismo formato, con el mensaje y los campos propios de `auth.controller.ts`. */
const errorValidacionInicioSesion = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de inicio de sesión inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "username" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

// --- DEUDOR EN LAS RESPUESTAS DE VENTAS ---
// Van antes de las respuestas que los usan: una constante no se puede leer antes de su declaración al cargar el módulo.
// Los ejemplos usan datos claramente falsos (DNI 99000001, teléfono 5491100000001).

/** Deudor tal como lo devuelve la API (ver `Deudor`): las cuatro columnas, sin ningún otro dato. */
const deudor = {
  type: "object",
  properties: {
    idDeudor: { type: "integer", example: 1 },
    nombreCompleto: { type: "string", example: "Prueba Uno" },
    telefono: {
      type: "string",
      example: "5491100000001",
      description: "Solo dígitos (de 11 a 15), con código de país: se guarda normalizado, sin espacios, guiones ni `+`",
    },
    dni: { type: "string", example: "99000001", description: "De 7 u 8 dígitos, sin puntos. Es único: no hay dos deudores con el mismo DNI" },
  },
  required: ["idDeudor", "nombreCompleto", "telefono", "dni"],
};

/** Deudor en la grilla del historial (ver `DeudorResumido`): solo id y nombre, sin DNI ni teléfono (RNF-VENTAS-03). */
const deudorResumido = {
  type: "object",
  properties: {
    idDeudor: { type: "integer", example: 1 },
    nombreCompleto: { type: "string", example: "Prueba Uno" },
  },
  required: ["idDeudor", "nombreCompleto"],
};

// --- ESTADO DE LOS COBROS DE UN FIADO (#81) ---
// Los comparten el historial y el detalle de ventas, el estado de cuenta, los fiados saldados y el recibo. En esta etapa todo
// cobro está ACTIVO y `anulacion` es siempre nula: la anulación de cobros llega en los issues siguientes, pero la forma ya es la final.

/** Quien anuló un cobro o un renglón de cobro. */
const usuarioDeAnulacion = {
  type: "object",
  properties: {
    idUsuario: { type: "integer", example: 2 },
    nombre: { type: "string", example: "Gestor Comercial Demo" },
  },
  required: ["idUsuario", "nombre"],
};

/** Auditoría de la anulación de un pago de fiado (renglón de cobro), con su origen (ver `AnulacionDeRenglon`). */
const anulacionDeRenglon = {
  type: "object",
  nullable: true,
  description: "Nula si el pago está ACTIVO",
  properties: {
    fechaHora: { type: "string", format: "date-time", example: "2026-11-12T20:35:10.000Z" },
    motivo: { type: "string", example: "Error de carga" },
    usuario: { ...usuarioDeAnulacion, description: "Quien anuló" },
    origen: {
      type: "string",
      enum: ["COBRO", "VENTA"],
      description: "`COBRO`: se anuló el cobro completo. `VENTA`: se anuló la venta a la que se aplicaba",
    },
  },
  required: ["fechaHora", "motivo", "usuario", "origen"],
};

/**
 * Un pago de un fiado (ver `PagoFiado`): `pagosFiado` del detalle de venta y `pagos[]` del estado de cuenta y de los fiados saldados.
 * Los importes van como texto con 2 decimales.
 */
const pagoFiado = {
  type: "object",
  properties: {
    idCobroDeudor: {
      type: "integer",
      nullable: true,
      example: 4,
      description:
        "Sirve para consultar el recibo: `GET /api/cuentas-corrientes/cobros/{idCobroDeudor}`. Nulo solo en la línea sintética de un fiado " +
        "liquidado con Liquidar Fiado, que no deja renglones de cobro",
    },
    numeroRecibo: { type: "string", nullable: true, example: "PAGO-4", description: "Recibo del cobro. Nulo en la línea sintética" },
    fechaHora: {
      type: "string",
      format: "date-time",
      description: "Instante del cobro (ISO 8601). En la línea sintética, el de `fechaHoraPago` de la venta",
    },
    monto: {
      type: "string",
      example: "500.00",
      description:
        "Lo aplicado a ESTE fiado (no el total del cobro, que puede cubrir varios fiados), texto con 2 decimales. " +
        "En la línea sintética, la suma de las porciones base de `pagos` de la venta (el importe adeudado)",
    },
    mediosPago: {
      type: "array",
      description: "Medios con que se pagó el cobro, solo sus nombres (sin repartir importes entre medios)",
      items: {
        type: "object",
        properties: {
          idMedioPago: { type: "integer", example: 1 },
          nombreMedioPago: { type: "string", example: "Efectivo" },
        },
        required: ["idMedioPago", "nombreMedioPago"],
      },
    },
    estado: { type: "string", enum: ["ACTIVO", "ANULADO"], example: "ACTIVO", description: "Estado de este pago" },
    fechaHoraLimiteAnulacion: {
      type: "string",
      format: "date-time",
      nullable: true,
      description:
        "Hasta cuándo se puede anular el cobro (ISO 8601): `fechaHora` más 15 minutos. Nulo si el pago o su cobro están ANULADOS y en la línea sintética",
    },
    anulacion: anulacionDeRenglon,
  },
  required: ["idCobroDeudor", "numeroRecibo", "fechaHora", "monto", "mediosPago", "estado", "fechaHoraLimiteAnulacion", "anulacion"],
};

/** `esFiado`, `montoPagado` y `montoFaltante` de una venta: los mismos campos, con el mismo criterio, en el historial y en el detalle. */
const propiedadesEstadoFiado = {
  esFiado: {
    type: "boolean",
    example: true,
    description:
      "`true` si la venta es (o fue) un fiado: tiene deudor, tiene `clienteReferencia` o tiene algún renglón de cobro de deudor, de CUALQUIER estado " +
      "(haber sido fiada no cambia porque se anule un cobro)",
  },
  montoPagado: {
    type: "string",
    nullable: true,
    example: "500.00",
    description:
      "Lo cobrado de un fiado no anulado, texto con 2 decimales. `COMPLETADA`: el importe adeudado, sin importar si se saldó con cobros de deudor o con " +
      "Liquidar Fiado. `PENDIENTE_PAGO`: la suma de los cobros ACTIVOS. Nulo si la venta no es un fiado o está `ANULADA`",
  },
  montoFaltante: {
    type: "string",
    nullable: true,
    example: "1000.00",
    description:
      "Lo que falta de un fiado no anulado, texto con 2 decimales (`0.00` si está `COMPLETADA`). Nulo si la venta no es un fiado o está `ANULADA`",
  },
};

/**
 * Fecha estimada de pago de un fiado (ver `fechaEstimadaPago` de `RegistrarVentaResponse`, `VentaConsultada` y `FiadoDeEstadoCuenta`).
 * Se declara antes de las respuestas que la usan porque se evalúa al cargar el módulo.
 */
const fechaEstimadaPago = {
  type: "string",
  format: "date",
  nullable: true,
  example: "2026-12-15",
  description:
    "Fecha (`AAAA-MM-DD`, sin hora) en que el deudor prometió pagar el fiado. Solo informativa: no bloquea ni modifica cobros, saldo ni estados. " +
    "Nula en contado y en fiados sin fecha",
};

/**
 * Dirección de envío de una venta en las respuestas del alta y del detalle. En el historial solo sale con `incluirDatosEnvio=true` (dato personal).
 * Es el mismo texto en las dos respuestas; cada una ajusta el final de la descripción.
 */
const direccionEnvio = {
  type: "string",
  nullable: true,
  maxLength: 200,
  example: "Av. Siempre Viva 742, Piso 3 B",
  description:
    "Dirección a la que se envía el pedido. Con `modalidadEntrega` ENVIO siempre tiene valor; nula con RETIRO y en las ventas anteriores a que se registrara. " +
    "Dato personal: en el historial solo sale con `incluirDatosEnvio=true` y no se repite en mensajes de error",
};

/**
 * Destinatario del envío de una venta en las respuestas del alta y del detalle. En el historial solo sale con `incluirDatosEnvio=true` (dato personal).
 * Mismo criterio que `direccionEnvio`; cada respuesta ajusta el final de la descripción.
 */
const destinatarioEnvio = {
  type: "string",
  nullable: true,
  maxLength: 100,
  example: "María Gómez",
  description:
    "Nombre de quien recibe el pedido. Obligatorio al registrar con `modalidadEntrega` ENVIO; nulo con RETIRO y también puede serlo en las ventas anteriores a que se exigiera. " +
    "Dato personal: en el historial solo sale con `incluirDatosEnvio=true` y no se repite en mensajes de error",
};

/**
 * Fecha y horario en que el cliente quiere recibir el envío, en las respuestas (ver `FechaHorarioEntrega`). Los usan el alta,
 * el detalle, el historial y, a través de `datosEnvioVenta`, los fiados y la venta vinculada a un cambio.
 */
const fechaHorarioEntrega = {
  fechaEntrega: {
    type: "string",
    format: "date",
    nullable: true,
    example: "2026-12-15",
    description:
      "Fecha (`AAAA-MM-DD`, sin hora) en que el cliente quiere recibir el envío. Nula con RETIRO y en las ventas anteriores a que se registrara",
  },
  horaEntregaDesde: {
    type: "string",
    nullable: true,
    pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
    example: "09:00",
    description: "Hora (`HH:MM`) desde la que se puede entregar. Nula si no se indicó, con RETIRO y en las ventas anteriores",
  },
  horaEntregaHasta: {
    type: "string",
    nullable: true,
    pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
    example: "13:00",
    description: "Hora (`HH:MM`) hasta la que se puede entregar. Nula si no se indicó, con RETIRO y en las ventas anteriores",
  },
};

/** Campos requeridos de `fechaHorarioEntrega`: las claves vienen siempre, con `null` si no aplican. */
const requeridosFechaHorarioEntrega = ["fechaEntrega", "horaEntregaDesde", "horaEntregaHasta"];

// --- SEGUIMIENTO DEL ENVÍO ---
// Solo los usan las rutas de ventas. No forman parte de `datosEnvioVenta`, así que no aparecen en fiados ni en cambios.

/** Quién lleva el envío, en las respuestas del alta, del detalle y del historial. */
const tipoEnvio = {
  type: "string",
  enum: [...TIPOS_ENVIO, null],
  nullable: true,
  example: "UBER",
  description: "Quién lleva el envío. Nulo si no se indicó, con RETIRO y en las ventas anteriores a que se registrara",
};

/** Teléfono de contacto del envío, en el alta y en el detalle. En el historial solo sale con `incluirDatosEnvio=true` (dato personal). */
const telefonoEnvio = {
  type: "string",
  nullable: true,
  example: "5493515550097",
  description:
    "Teléfono de contacto del envío, solo dígitos. Nulo si no se indicó, con RETIRO y en las ventas anteriores. " +
    "Dato personal: en el historial solo sale con `incluirDatosEnvio=true` y no se repite en mensajes de error",
};

/** Indicaciones para la entrega, en el alta y en el detalle. En el historial solo salen con `incluirDatosEnvio=true` (dato personal). */
const notasEnvio = {
  type: "string",
  nullable: true,
  maxLength: NOTAS_ENVIO_LONGITUD_MAXIMA,
  example: "Tocar timbre",
  description:
    "Indicaciones para la entrega. Nulas si no se indicaron, con RETIRO y en las ventas anteriores. " +
    "Dato personal: en el historial solo salen con `incluirDatosEnvio=true` y no se repiten en mensajes de error",
};

/** Marca de entrega, en el detalle, el historial y la respuesta de la marca. */
const fechaHoraEntregado = {
  type: "string",
  format: "date-time",
  nullable: true,
  example: "2026-12-16T18:05:00.000Z",
  description:
    "Cuándo se marcó el envío como entregado (ISO 8601). Nulo mientras está pendiente y con RETIRO. " +
    "Una venta anulada conserva la marca: \"cancelado\" se deduce del estado de la venta",
};

/**
 * Datos de envío de una venta tal como los muestran las lecturas que traen una venta dentro de otro recurso: los fiados de la
 * ficha del deudor, los fiados de un recibo de cobro y la venta vinculada a un cambio (ver `DatosEnvioVenta`). Mismos nombres,
 * tipos y valores nulos que `GET /api/ventas/{idVenta}`. Se agregan al final de cada objeto, después de sus campos de siempre.
 */
const datosEnvioVenta = {
  modalidadEntrega: {
    type: "string",
    enum: ["RETIRO", "ENVIO"],
    description: "Cómo se entrega la venta: `RETIRO` (la retira el cliente) o `ENVIO`",
  },
  direccionEnvio,
  destinatarioEnvio,
  ...fechaHorarioEntrega,
};

/** Campos requeridos de `datosEnvioVenta`: siempre vienen (con `null` si no aplican), igual que en el detalle de la venta. */
const requeridosDatosEnvioVenta = ["modalidadEntrega", "direccionEnvio", "destinatarioEnvio", ...requeridosFechaHorarioEntrega];

/** Respuesta exitosa de `POST /api/ventas` (ver `RegistrarVentaResponse`). */
const ventaRegistrada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string" },
    venta: {
      type: "object",
      properties: {
        idVenta: { type: "integer", example: 1 },
        numeroComprobante: {
          type: "string",
          example: "VENTA-1",
          description:
            "Siempre presente. Toda venta emite comprobante al instante: ticket de pago si el estado es " +
            "COMPLETADA, ticket de deuda si es PENDIENTE_PAGO (el frontend lo deduce de `estado`)",
        },
        montoTotal: { type: "string", example: "1500.00" },
        estado: { type: "string", enum: ["COMPLETADA", "PENDIENTE_PAGO"] },
        fechaHora: { type: "string", format: "date-time" },
        pagos: {
          type: "array",
          description: "Arreglo vacío en un fiado. Permite mostrar el vuelto sin consultar de nuevo la venta",
          items: {
            type: "object",
            properties: {
              idMedioPago: { type: "integer", example: 1 },
              montoFinal: { type: "string", example: "1650.00" },
              montoRecibido: {
                type: "string",
                nullable: true,
                example: "2000.00",
                description: "Nulo si el medio no es efectivo o no se informó el monto recibido",
              },
              vuelto: {
                type: "string",
                nullable: true,
                example: "350.00",
                description: "Monto recibido menos monto final; nulo siempre que montoRecibido sea nulo",
              },
            },
            required: ["idMedioPago", "montoFinal", "montoRecibido", "vuelto"],
          },
        },
        deudor: {
          ...deudor,
          nullable: true,
          description: "Deudor del fiado, con sus cuatro datos. Nulo en una venta de contado",
        },
        fechaEstimadaPago: {
          ...fechaEstimadaPago,
          description: `${fechaEstimadaPago.description}. Es la fecha que quedó guardada (releída de la base)`,
        },
        direccionEnvio: {
          ...direccionEnvio,
          description: `${direccionEnvio.description}. Es el texto que quedó guardado, ya recortado (releído de la base)`,
        },
        destinatarioEnvio: {
          ...destinatarioEnvio,
          description: `${destinatarioEnvio.description}. Es el texto que quedó guardado, ya recortado (releído de la base)`,
        },
        // Releídos de la base, igual que los anteriores
        ...fechaHorarioEntrega,
        tipoEnvio,
        telefonoEnvio,
        notasEnvio,
      },
      // numeroComprobante nunca es nulo: se emite siempre, incluso en un fiado
      required: [
        "idVenta",
        "numeroComprobante",
        "montoTotal",
        "estado",
        "fechaHora",
        "pagos",
        "deudor",
        "fechaEstimadaPago",
        "direccionEnvio",
        "destinatarioEnvio",
        ...requeridosFechaHorarioEntrega,
        "tipoEnvio",
        "telefonoEnvio",
        "notasEnvio",
      ],
    },
  },
};

/** Error de validación (400) de la consulta del historial: mismo formato, con el mensaje propio de la query. */
const errorValidacionConsulta = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Parámetros de consulta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "pagina" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

/** Respuesta exitosa de `GET /api/ventas` (ver `ConsultarHistorialResponse`). */
const historialConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fechaHoraServidor: {
      type: "string",
      format: "date-time",
      description:
        "Hora del servidor al responder (ISO 8601), tomada después de leer. El front la compara con `fechaHoraLimiteModificacion` " +
        "para saber si la ventana de anulación sigue abierta",
    },
    ventas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idVenta: { type: "integer", example: 10 },
          numeroComprobante: {
            type: "string",
            nullable: true,
            example: "VENTA-10",
            description: "Nulo solo en datos anteriores al backfill",
          },
          fechaHora: { type: "string", format: "date-time" },
          estado: { type: "string", enum: ["COMPLETADA", "PENDIENTE_PAGO", "ANULADA"] },
          fechaHoraLimiteModificacion: {
            type: "string",
            format: "date-time",
            nullable: true,
            description:
              "Hasta cuándo se puede anular: 15 minutos desde el pago si la venta tiene pagos, y desde la venta si no (un fiado, aun completado por cobros). " +
              "Misma regla que la anulación. Nulo si la venta está ANULADA",
          },
          montoTotal: { type: "string", example: "1425.00" },
          clienteReferencia: {
            type: "string",
            nullable: true,
            deprecated: true,
            example: "Maria Lopez",
            description:
              "OBSOLETO, solo lectura: texto libre de las ventas anteriores al vínculo con deudores. Las ventas nuevas lo dejan nulo. Usar `deudor`",
          },
          deudor: {
            ...deudorResumido,
            nullable: true,
            description: "Deudor de la venta (id y nombre). Nulo en una venta de contado y en las anteriores al vínculo con deudores",
          },
          origen: { type: "string", enum: ["MOSTRADOR", "DIGITAL"] },
          modalidadEntrega: { type: "string", enum: ["RETIRO", "ENVIO"] },
          // Seguimiento del envío, sin datos personales: dirección, destinatario, teléfono y notas quedan en el detalle
          tipoEnvio,
          ...fechaHorarioEntrega,
          fechaHoraEntregado,
          cantidadCambiosActivos: {
            type: "integer",
            example: 1,
            description: "Cambios de mercadería con estado ACTIVO vinculados a la venta; 0 si no hay",
          },
          ...propiedadesEstadoFiado,
          productos: {
            type: "array",
            maxItems: 2,
            description:
              "Hasta 2 renglones de la venta, en orden de carga. Si la consulta trae `idProducto`, los renglones de ese producto van primero. " +
              "Muestra lo vendido: las devoluciones no lo modifican. En datos antiguos un mismo `idProducto` puede repetirse",
            items: {
              type: "object",
              properties: {
                idProducto: { type: "integer", example: 38 },
                nombreProducto: { type: "string", example: "Alimento perro 15 kg", description: "Nombre vigente del producto" },
                cantidad: { type: "string", example: "1.000", description: "Texto con 3 decimales" },
                formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
              },
              required: ["idProducto", "nombreProducto", "cantidad", "formatoVenta"],
            },
          },
          cantidadProductos: {
            type: "integer",
            example: 5,
            description: "Total de renglones de la venta (no suma cantidades). Puede ser mayor que el largo de `productos`",
          },
          // Solo con `incluirDatosEnvio=true`: no están en `required` porque sin el parámetro las claves no existen
          direccionEnvio,
          destinatarioEnvio,
          telefonoEnvio,
          notasEnvio,
          items: {
            type: "array",
            description:
              "Solo con `incluirDatosEnvio=true`. TODOS los renglones de la venta (no recortados como `productos`), en orden de carga y con los " +
              "mismos nombres y formato que los ítems de `GET /api/ventas/{idVenta}`. Muestra lo vendido: las devoluciones no lo modifican",
            items: {
              type: "object",
              properties: {
                idProducto: { type: "integer", example: 38 },
                nombreProducto: { type: "string", example: "Alimento perro 15 kg", description: "Nombre vigente del producto" },
                formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
                cantidad: { type: "string", example: "1.000", description: "Texto con 3 decimales" },
              },
              required: ["idProducto", "nombreProducto", "formatoVenta", "cantidad"],
            },
          },
        },
        required: [
          "idVenta",
          "numeroComprobante",
          "fechaHora",
          "estado",
          "fechaHoraLimiteModificacion",
          "montoTotal",
          "clienteReferencia",
          "deudor",
          "origen",
          "modalidadEntrega",
          "tipoEnvio",
          ...requeridosFechaHorarioEntrega,
          "fechaHoraEntregado",
          "cantidadCambiosActivos",
          "esFiado",
          "montoPagado",
          "montoFaltante",
          "productos",
          "cantidadProductos",
        ],
      },
    },
    paginacion: {
      type: "object",
      properties: {
        pagina: { type: "integer", example: 1 },
        cantidadPorPagina: { type: "integer", example: 20 },
        totalRegistros: { type: "integer", example: 10 },
        totalPaginas: { type: "integer", example: 1 },
      },
      required: ["pagina", "cantidadPorPagina", "totalRegistros", "totalPaginas"],
    },
  },
  required: ["exito", "fechaHoraServidor", "ventas", "paginacion"],
};

/** Error de validación (400) del parámetro de ruta de la consulta de una venta: mismo formato, con su mensaje propio. */
const errorValidacionConsultaVenta = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Parámetros de ruta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "idVenta" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

/** Respuesta 404 de `GET /api/ventas/:idVenta`: la venta no existe. */
const ventaInexistente = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: { type: "string", example: "La venta 999 no existe" },
  },
};

/** Respuesta exitosa de `GET /api/ventas/:idVenta` (ver `ConsultarVentaResponse`). Sin costo congelado. */
const ventaConsultada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fechaHoraServidor: {
      type: "string",
      format: "date-time",
      description:
        "Hora del servidor al responder (ISO 8601), tomada después de leer. El front la compara con `venta.fechaHoraLimiteModificacion`",
    },
    venta: {
      type: "object",
      properties: {
        idVenta: { type: "integer", example: 10 },
        numeroComprobante: {
          type: "string",
          nullable: true,
          example: "VENTA-10",
          description: "Nulo solo en datos anteriores al backfill",
        },
        fechaHora: { type: "string", format: "date-time" },
        fechaHoraPago: {
          type: "string",
          format: "date-time",
          nullable: true,
          description: "Nulo si es fiado (PENDIENTE_PAGO)",
        },
        estado: {
          type: "string",
          enum: ["COMPLETADA", "PENDIENTE_PAGO", "ANULADA"],
          description:
            "COMPLETADA = ticket de pago (pagos y fechaHoraPago con valor). PENDIENTE_PAGO = ticket de deuda " +
            "(pagos vacío y fechaHoraPago nulo). ANULADA se devuelve tal como quedó guardada",
        },
        fechaHoraLimiteModificacion: {
          type: "string",
          format: "date-time",
          nullable: true,
          description:
            "Hasta cuándo se puede anular: 15 minutos desde `fechaHoraPago` (o `fechaHora`) si `pagos` no está vacío, y desde `fechaHora` si lo está " +
            "(fiado pendiente o completado por cobros). " +
            "Misma regla que la anulación y que el historial. Nulo si la venta está ANULADA",
        },
        origen: { type: "string", enum: ["MOSTRADOR", "DIGITAL"] },
        modalidadEntrega: { type: "string", enum: ["RETIRO", "ENVIO"] },
        direccionEnvio,
        destinatarioEnvio,
        ...fechaHorarioEntrega,
        tipoEnvio,
        telefonoEnvio,
        notasEnvio,
        fechaHoraEntregado,
        usuarioEntregado: {
          type: "object",
          nullable: true,
          description:
            "Quien marcó el envío como entregado. Nulo con `RETIRO` y mientras está pendiente; anular la venta no lo borra. " +
            "No va en el historial",
          properties: {
            idUsuario: { type: "integer", example: 2 },
            nombre: { type: "string", example: "Gestor Comercial Demo" },
          },
          required: ["idUsuario", "nombre"],
        },
        clienteReferencia: {
          type: "string",
          nullable: true,
          deprecated: true,
          example: "Maria Lopez",
          description:
            "OBSOLETO, solo lectura: texto libre de las ventas anteriores al vínculo con deudores. Las ventas nuevas lo dejan nulo. Usar `deudor`",
        },
        deudor: {
          ...deudor,
          nullable: true,
          description:
            "Deudor de la venta con sus cuatro datos. Nulo en una venta de contado y en las anteriores al vínculo con deudores " +
            "(que conservan su `clienteReferencia`)",
        },
        fechaEstimadaPago: {
          ...fechaEstimadaPago,
          description: `${fechaEstimadaPago.description}. Se devuelve tal como se guardó, sea cual sea el estado actual de la venta`,
        },
        vendedor: {
          type: "object",
          properties: {
            idUsuario: { type: "integer", example: 1 },
            nombre: { type: "string", example: "Vendedor Demo" },
          },
          required: ["idUsuario", "nombre"],
        },
        subtotalBruto: { type: "string", example: "1500.00" },
        descuentoManual: { type: "string", example: "0.00" },
        motivoDescuento: {
          type: "string",
          nullable: true,
          example: "Cliente frecuente",
          description: "Con un descuento del catálogo es su nombre. Nulo si la venta no tuvo descuento o es anterior a que se registrara el motivo",
        },
        montoTotal: { type: "string", example: "1425.00" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              idProducto: { type: "integer", example: 3 },
              nombreProducto: { type: "string", example: "Alimento balanceado 15 kg" },
              formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
              cantidad: { type: "string", example: "2.500", description: "Texto con 3 decimales" },
              precioUnitario: { type: "string", example: "600.00", description: "Precio congelado al registrar la venta" },
              subtotal: { type: "string", example: "1500.00" },
              cantidadYaDevuelta: {
                type: "string",
                example: "1.000",
                description:
                  "Lo ya devuelto de este producto en documentos ACTIVOS vinculados a la venta (cambios, reembolsos y devoluciones con renglones), texto con 3 decimales (\"0.000\" si nada). " +
                  "Cuenta todos los renglones de una devolución con renglones, no solo el primero. Los documentos ANULADOS no cuentan. Con bolsa abierta cuenta bolsas, no kilos. " +
                  "Es el total del producto: si figura en más de una línea (datos antiguos), todas llevan el mismo valor. " +
                  "Es la misma cuenta con la que `POST /api/devoluciones` calcula lo ya devuelto",
              },
              cantidadDevolvible: {
                type: "string",
                example: "1.500",
                description:
                  "Lo que todavía se puede devolver de este producto: lo vendido (suma de sus líneas) menos `cantidadYaDevuelta`, nunca negativo. Texto con 3 decimales. " +
                  "No mira el estado de la venta: una venta ANULADA, pendiente de pago o fiada no admite devoluciones aunque tenga cantidad devolvible (se decide con `venta.estado`)",
              },
            },
            required: [
              "idProducto",
              "nombreProducto",
              "formatoVenta",
              "cantidad",
              "precioUnitario",
              "subtotal",
              "cantidadYaDevuelta",
              "cantidadDevolvible",
            ],
          },
        },
        pagos: {
          type: "array",
          description: "Arreglo vacío en un fiado (PENDIENTE_PAGO)",
          items: {
            type: "object",
            properties: {
              idMedioPago: { type: "integer", example: 2 },
              nombreMedioPago: { type: "string", example: "Transferencia" },
              montoBase: { type: "string", example: "1500.00" },
              porcentajeAplicado: {
                type: "string",
                example: "-5.00",
                description: "Ajuste neto (recargo − descuento) congelado al registrar; negativo si el medio da descuento",
              },
              montoFinal: { type: "string", example: "1425.00" },
              montoRecibido: {
                type: "string",
                nullable: true,
                example: "2000.00",
                description: "Nulo en ventas anteriores, si el medio no es efectivo o si no se informó el monto recibido",
              },
              vuelto: {
                type: "string",
                nullable: true,
                example: "575.00",
                description: "Monto recibido menos monto final; nulo siempre que montoRecibido sea nulo",
              },
            },
            required: ["idMedioPago", "nombreMedioPago", "montoBase", "porcentajeAplicado", "montoFinal", "montoRecibido", "vuelto"],
          },
        },
        anulacion: {
          type: "object",
          nullable: true,
          description:
            "Auditoría de la anulación: quién, cuándo y por qué. Nulo si la venta no está ANULADA o si se anuló " +
            "antes de que se registrara la auditoría",
          properties: {
            fechaHora: { type: "string", format: "date-time", example: "2026-11-12T20:35:10.000Z" },
            motivo: { type: "string", example: "El cliente cambió de producto" },
            usuario: {
              type: "object",
              description: "Quien anuló: puede ser distinto del vendedor original",
              properties: {
                idUsuario: { type: "integer", example: 2 },
                nombre: { type: "string", example: "Gestor Comercial Demo" },
              },
              required: ["idUsuario", "nombre"],
            },
          },
          required: ["fechaHora", "motivo", "usuario"],
        },
        ...propiedadesEstadoFiado,
        pagosFiado: {
          type: "array",
          description:
            "Cobros del fiado, del más viejo al más nuevo (`fechaHora` ascendente): sus renglones de cobro de deudor, activos y anulados, con su recibo, " +
            "los medios con que se pagó y, si se anuló, su auditoría. Si el fiado se liquidó con Liquidar Fiado (que no deja renglones de cobro) trae UNA línea " +
            "sintética sin recibo (`idCobroDeudor` y `numeroRecibo` nulos, `fechaHora` = `fechaHoraPago`, `monto` = suma de las porciones base de `pagos`). " +
            "Vacío si la venta no es un fiado. `pagos` conserva su forma y sigue vacío en un fiado pagado con cobros de deudor",
          items: pagoFiado,
        },
      },
      required: [
        "idVenta",
        "numeroComprobante",
        "fechaHora",
        "fechaHoraPago",
        "estado",
        "fechaHoraLimiteModificacion",
        "origen",
        "modalidadEntrega",
        "direccionEnvio",
        "destinatarioEnvio",
        ...requeridosFechaHorarioEntrega,
        "tipoEnvio",
        "telefonoEnvio",
        "notasEnvio",
        "fechaHoraEntregado",
        "usuarioEntregado",
        "clienteReferencia",
        "deudor",
        "fechaEstimadaPago",
        "vendedor",
        "subtotalBruto",
        "descuentoManual",
        "motivoDescuento",
        "montoTotal",
        "items",
        "pagos",
        "anulacion",
        "esFiado",
        "montoPagado",
        "montoFaltante",
        "pagosFiado",
      ],
    },
  },
  required: ["exito", "fechaHoraServidor", "venta"],
};

// --- MARCA DE ENTREGA ---

/** Respuesta exitosa de `PATCH /api/ventas/:idVenta/entrega` (ver `MarcarEntregaResponse`). */
const entregaMarcada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Envío marcado como entregado" },
    idVenta: { type: "integer", example: 10 },
    fechaHoraEntregado,
  },
  required: ["exito", "mensaje", "idVenta", "fechaHoraEntregado"],
};

/** Error de validación (400) de la marca de entrega: parámetro de ruta o body, con el mensaje propio de cada uno. */
const errorValidacionMarcaEntrega = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de entrega inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "entregado" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

// --- COBRO DE FIADO ---

/** Error de validación (400) del cobro de un fiado: mismo formato, con el mensaje y los campos propios del body. */
const errorValidacionCobroFiado = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de cobro inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "pagos.0.montoRecibido" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

/** Respuesta exitosa de `POST /api/ventas/:idVenta/cobro` (ver `LiquidarFiadoResponse`). */
const fiadoCobrado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Fiado cobrado, venta completada y recibo de pago emitido" },
    venta: {
      type: "object",
      properties: {
        idVenta: { type: "integer", example: 10 },
        numeroComprobante: {
          type: "string",
          nullable: true,
          example: "VENTA-10",
          description: "El mismo del ticket de deuda: el comprobante pasa a ser un recibo de pago. Nulo solo en datos anteriores al backfill",
        },
        estado: { type: "string", enum: ["COMPLETADA"] },
        montoTotal: {
          type: "string",
          example: "1650.00",
          description: "Suma de los montos finales, con los recargos o descuentos de hoy; puede diferir del importe del fiado",
        },
        fechaHoraPago: { type: "string", format: "date-time" },
        pagos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              idMedioPago: { type: "integer", example: 1 },
              montoFinal: { type: "string", example: "1650.00" },
              montoRecibido: {
                type: "string",
                nullable: true,
                example: "2000.00",
                description: "Nulo si el medio no es efectivo o no se informó el monto recibido",
              },
              vuelto: {
                type: "string",
                nullable: true,
                example: "350.00",
                description: "Monto recibido menos monto final; nulo siempre que montoRecibido sea nulo",
              },
            },
            required: ["idMedioPago", "montoFinal", "montoRecibido", "vuelto"],
          },
        },
      },
      required: ["idVenta", "numeroComprobante", "estado", "montoTotal", "fechaHoraPago", "pagos"],
    },
  },
  required: ["exito", "mensaje", "venta"],
};

// --- ANULACIÓN DE VENTA ---

/** Error de validación (400) de la anulación: mismo formato, con el mensaje y los campos propios del body (`motivo`). */
const errorValidacionAnulacionVenta = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de anulación inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "motivo" },
          mensaje: { type: "string", example: "El motivo de la anulación es obligatorio y debe ser texto" },
        },
      },
    },
  },
};

/** Respuesta exitosa de `POST /api/ventas/:idVenta/anulacion` (ver `AnularVentaResponse`). */
const ventaAnulada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Venta anulada, cobro revertido y stock repuesto" },
    venta: {
      type: "object",
      properties: {
        idVenta: { type: "integer", example: 42 },
        numeroComprobante: { type: "string", nullable: true, example: "VENTA-42" },
        estado: { type: "string", enum: ["ANULADA"], example: "ANULADA" },
        estadoAnterior: {
          type: "string",
          enum: ["COMPLETADA", "PENDIENTE_PAGO"],
          example: "COMPLETADA",
          description:
            "Estado que tenía antes de anularse. COMPLETADA revierte cobro; PENDIENTE_PAGO revierte los cobros parciales si los había (ver `cobrosRevertidos`)",
        },
        anulacion: {
          type: "object",
          description: "Auditoría de la anulación recién hecha. El usuario que anuló lo trae `GET /api/ventas/{idVenta}`",
          properties: {
            fechaHora: { type: "string", format: "date-time", example: "2026-11-12T20:35:10.000Z" },
            motivo: { type: "string", example: "El cliente cambió de producto" },
          },
          required: ["fechaHora", "motivo"],
        },
      },
      required: ["idVenta", "numeroComprobante", "estado", "estadoAnterior", "anulacion"],
    },
    cobrosRevertidos: {
      type: "array",
      description:
        "Lo que ESTA anulación revirtió de cada cobro de deudor (no el acumulado), ordenado por cobro. " +
        "Vacío si la venta no tenía cobros",
      items: {
        type: "object",
        properties: {
          idCobroDeudor: { type: "integer", example: 9 },
          numeroRecibo: { type: "string", nullable: true, example: "PAGO-9" },
          estado: {
            type: "string",
            enum: ["ACTIVO", "ANULADO"],
            example: "ACTIVO",
            description: "Cómo quedó el cobro: ACTIVO si todavía cubre otras ventas",
          },
          montoRevertido: { type: "string", example: "3333.33", description: "Lo que el cobro había aplicado a esta venta" },
          montoFinalRevertido: {
            type: "string",
            example: "3500.00",
            description: "Lo que sale de caja por esta anulación, con recargos y descuentos del medio",
          },
          pagos: {
            type: "array",
            description: "Reparto entre los medios con que se pagó el cobro; solo los que revierten algo",
            items: {
              type: "object",
              properties: {
                idMedioPago: { type: "integer", example: 2 },
                nombreMedioPago: { type: "string", example: "Transferencia" },
                montoBase: { type: "string", example: "1666.67" },
                montoFinal: { type: "string", example: "1833.34" },
              },
              required: ["idMedioPago", "nombreMedioPago", "montoBase", "montoFinal"],
            },
          },
        },
        required: ["idCobroDeudor", "numeroRecibo", "estado", "montoRevertido", "montoFinalRevertido", "pagos"],
      },
    },
  },
  required: ["exito", "mensaje", "venta", "cobrosRevertidos"],
};

// --- CAMBIO DE MERCADERÍA ---

/** Propiedad `codigo` de los errores de cambios: legible por máquina, alineada con `CodigoErrorCambio` del front. */
const propiedadCodigoErrorCambio = {
  type: "string",
  enum: [...CODIGOS_ERROR_CAMBIO],
  example: "SALDO_NEGATIVO",
  description:
    "Caso del rechazo, para que el front no lea el texto del mensaje. Los 404 de producto o medio de pago inexistente salen como " +
    "`DATOS_INVALIDOS` (el enum del front no tiene valores propios para esos dos casos). Los errores 401 y 403 de autenticación no lo traen",
};

/** Error de negocio (400/404/409) de cambios: el de siempre más `codigo`. */
const errorNegocioCambio = {
  type: "object",
  properties: {
    ...errorNegocio.properties,
    mensaje: { type: "string", example: "El saldo a cobrar es 2000.00: se requiere un medio de pago" },
    codigo: propiedadCodigoErrorCambio,
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Error de validación (400) del alta de un cambio: mismo formato, con el mensaje, los campos propios del body y `codigo`. */
const errorValidacionCambio = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de cambio inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "motivoCambio" },
          mensaje: { type: "string" },
        },
      },
    },
    codigo: { type: "string", enum: ["DATOS_INVALIDOS"], example: "DATOS_INVALIDOS" },
  },
};

/** Persona del cambio: quien lo cargó (vendedor) o quien lo anuló. */
const usuarioCambio = {
  type: "object",
  properties: {
    idUsuario: { type: "integer", example: 2 },
    nombre: { type: "string", example: "María López", description: "Nombre vigente" },
  },
  required: ["idUsuario", "nombre"],
};

/**
 * Propiedad `numeroDevolucion` de toda respuesta que devuelve `idCambio` (#89). No es una columna: se arma desde el id.
 * Los ejemplos con otro `idCambio` pisan `example`.
 */
const propiedadNumeroDevolucion = {
  type: "string",
  example: "DEVOLUCION-7",
  description: "`DEVOLUCION-` más `idCambio`, sin ceros a la izquierda. No se guarda: se arma al responder",
};

/**
 * Cambio completo (ver `CambioDetalle`): el contenido de `GET /api/cambios-mercaderia/{idCambio}` y la base de `cambio` en el `POST`.
 * Cantidades como texto con 3 decimales e importes como texto con 2.
 */
const propiedadesCambioDetalle = {
  idCambio: { type: "integer", example: 7 },
  numeroDevolucion: propiedadNumeroDevolucion,
  fechaHora: { type: "string", format: "date-time", example: "2026-11-13T15:20:00.000Z" },
  estado: { type: "string", enum: ["ACTIVO", "ANULADO"] },
  fechaHoraLimiteModificacion: {
    type: "string",
    format: "date-time",
    nullable: true,
    description: "`fechaHora` más los minutos de la ventana de anulación (15). Nulo si el cambio está ANULADO",
  },
  motivoCambio: {
    type: "string",
    nullable: true,
    example: "El cliente cambia de marca por una alergia de la mascota",
    description: "Texto del motivo, de hasta 200 caracteres. Nulo en los cambios anteriores a que se registrara",
  },
  ventaVinculada: {
    type: "object",
    nullable: true,
    description:
      "Venta original, con sus datos de envío (`modalidadEntrega`, `direccionEnvio`, `destinatarioEnvio`, `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta`, con el mismo formato que `GET /api/ventas/{idVenta}`). " +
      "Nulo si el cambio es desvinculado",
    properties: {
      idVenta: { type: "integer", example: 42 },
      numeroComprobante: {
        type: "string",
        nullable: true,
        example: "VENTA-42",
        description: "Nulo solo en datos anteriores al backfill del comprobante",
      },
      // Datos de envío de la venta vinculada (al final, para no mover los campos existentes)
      ...datosEnvioVenta,
    },
    required: ["idVenta", "numeroComprobante", ...requeridosDatosEnvioVenta],
  },
  articuloDevuelto: {
    type: "object",
    description: "Lo que entra: el artículo que devuelve el cliente",
    properties: {
      idProducto: { type: "integer", example: 1 },
      nombreProducto: { type: "string", example: "Alimento balanceado perro adulto 15 kg", description: "Nombre vigente" },
      formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
      cantidadDevuelta: { type: "string", example: "1.000", description: "Unidades devueltas (bolsas enteras con bolsa abierta). Texto con 3 decimales" },
      esBolsaAbierta: { type: "boolean", example: true },
      precioUnitario: {
        type: "string",
        example: "60000.00",
        description:
          "Precio unitario congelado al registrar el cambio (con ticket, el pagado; sin ticket, el vigente). Con bolsa abierta es el precio de la BOLSA. Texto con 2 decimales",
      },
      subtotal: {
        type: "string",
        example: "58000.00",
        description:
          "Crédito del devuelto. Con bolsa abierta, el de la fracción de bolsa devuelta. En un reembolso es el monto reembolsado (no es precio × cantidad: " +
          "sale de lo pagado). Texto con 2 decimales",
      },
    },
    required: ["idProducto", "nombreProducto", "formatoVenta", "cantidadDevuelta", "esBolsaAbierta", "precioUnitario", "subtotal"],
  },
  productoStockIngresado: {
    type: "object",
    description: "Producto que recibió el stock: el devuelto, o su granel si fue bolsa abierta. Siempre viene",
    properties: {
      idProducto: { type: "integer", example: 3 },
      nombreProducto: { type: "string", example: "Alimento balanceado perro adulto a granel", description: "Nombre vigente" },
      cantidadStockIngresado: {
        type: "string",
        nullable: true,
        example: "14.500",
        description: "Kilos que ingresaron al granel. Solo con `esBolsaAbierta`; nulo en caso contrario. Texto con 3 decimales",
      },
    },
    required: ["idProducto", "nombreProducto", "cantidadStockIngresado"],
  },
  articuloEntregado: {
    type: "object",
    nullable: true,
    description: "Lo que sale: el artículo que se lleva el cliente. Nulo en un reembolso, que no entrega nada",
    properties: {
      idProducto: { type: "integer", example: 2 },
      nombreProducto: { type: "string", example: "Alimento balanceado perro adulto 20 kg", description: "Nombre vigente" },
      formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
      cantidadEntregada: { type: "string", example: "1.000", description: "Texto con 3 decimales" },
      precioUnitario: { type: "string", example: "60000.00", description: "Precio unitario congelado al registrar el cambio. Texto con 2 decimales" },
      subtotal: { type: "string", example: "60000.00", description: "Precio unitario × cantidad, redondeado a centavos. Texto con 2 decimales" },
    },
    required: ["idProducto", "nombreProducto", "formatoVenta", "cantidadEntregada", "precioUnitario", "subtotal"],
  },
  valorDevuelto: {
    type: "string",
    example: "58000.00",
    description: "Crédito del producto devuelto (igual al subtotal del devuelto). En un reembolso es el monto reembolsado. Texto con 2 decimales",
  },
  valorEntregado: {
    type: "string",
    nullable: true,
    example: "60000.00",
    description: "Valor de lo entregado (igual al subtotal del entregado). Nulo en un reembolso. Texto con 2 decimales",
  },
  saldoResultante: {
    type: "string",
    example: "2000.00",
    description: "Valor entregado menos valor devuelto: nunca negativo. En un reembolso es \"0.00\". Texto con 2 decimales",
  },
  pagoSaldo: {
    type: "object",
    nullable: true,
    description: "Cómo se cobró el saldo. Nulo si el cambio no tuvo saldo y en un reembolso (ver `medioReembolso`)",
    properties: {
      idMedioPago: { type: "integer", example: 1 },
      nombreMedioPago: { type: "string", example: "Efectivo", description: "Nombre vigente" },
      montoRecibido: {
        type: "string",
        nullable: true,
        example: "5000.00",
        description: "Solo efectivo con monto informado; nulo en otro caso y en cambios anteriores. Texto con 2 decimales",
      },
      vuelto: { type: "string", nullable: true, example: "3000.00", description: "Monto recibido menos saldo, calculado por el servidor. Texto con 2 decimales" },
    },
    required: ["idMedioPago", "nombreMedioPago", "montoRecibido", "vuelto"],
  },
  vendedor: { ...usuarioCambio, description: "Usuario que cargó el cambio (el del token)" },
  anulacion: {
    type: "object",
    nullable: true,
    description: "Auditoría de la anulación. Nulo mientras el cambio no está ANULADO o si se anuló antes de que se registrara la auditoría",
    properties: {
      fechaHora: { type: "string", format: "date-time" },
      usuario: usuarioCambio,
      motivo: { type: "string", example: "Cambio cargado dos veces" },
    },
    required: ["fechaHora", "usuario", "motivo"],
  },
  tipo: {
    type: "string",
    enum: ["CAMBIO", "REEMBOLSO"],
    description: "`REEMBOLSO`: se devolvió dinero y no se entregó nada. `CAMBIO`: se entregó otro producto",
  },
  montoReembolsado: {
    type: "string",
    nullable: true,
    example: "4500.00",
    description: "Dinero devuelto al cliente. Nulo si es un cambio. Texto con 2 decimales",
  },
  medioReembolso: {
    type: "object",
    nullable: true,
    description: "Con qué medio se devolvió el dinero. Nulo si es un cambio",
    properties: {
      idMedioPago: { type: "integer", example: 1 },
      nombreMedioPago: { type: "string", example: "Efectivo", description: "Nombre vigente" },
    },
    required: ["idMedioPago", "nombreMedioPago"],
  },
};

/** Campos requeridos del cambio completo. */
const requeridosCambioDetalle = [
  "idCambio",
  "numeroDevolucion",
  "fechaHora",
  "estado",
  "fechaHoraLimiteModificacion",
  "motivoCambio",
  "ventaVinculada",
  "articuloDevuelto",
  "productoStockIngresado",
  "articuloEntregado",
  "valorDevuelto",
  "valorEntregado",
  "saldoResultante",
  "pagoSaldo",
  "vendedor",
  "anulacion",
  "tipo",
  "montoReembolsado",
  "medioReembolso",
];

/** Respuesta exitosa de `POST /api/cambios-mercaderia` (ver `RegistrarCambioResponse`). */
const cambioRegistrado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Cambio registrado, stock actualizado y saldo asentado en caja" },
    fechaHoraServidor: {
      type: "string",
      format: "date-time",
      description: "Hora del servidor al responder (ISO 8601). El front la compara con `cambio.fechaHoraLimiteModificacion`",
    },
    cambio: {
      type: "object",
      description:
        "El mismo contenido que `GET /api/cambios-mercaderia/{idCambio}` (releído dentro de la misma transacción del alta) " +
        "más los campos planos que el alta ya devolvía, que se conservan",
      properties: {
        ...propiedadesCambioDetalle,
        idVentaOriginal: { type: "integer", nullable: true, example: 42, description: "Nulo si el cambio no está vinculado a un ticket" },
        idProductoDevuelto: { type: "integer", example: 1 },
        cantidadDevuelta: { type: "string", example: "1.000", description: "Texto con 3 decimales" },
        esBolsaAbierta: { type: "boolean", example: true },
        precioUnitarioDevuelto: {
          type: "string",
          example: "60000.00",
          description: "Con ticket, el precio al que se vendió; sin ticket, el vigente. Con bolsa abierta, el de la bolsa. Texto con 2 decimales",
        },
        idProductoStockIngresado: {
          type: "integer",
          example: 3,
          description: "Producto cuyo stock recibe el ingreso: el devuelto, o su granel si es bolsa abierta",
        },
        cantidadStockIngresado: {
          type: "string",
          example: "14.500",
          description: "Unidades del producto ingresado, o kilos (el peso devuelto) si `esBolsaAbierta`. Texto con 3 decimales",
        },
        idProductoEntregado: { type: "integer", nullable: true, example: 2, description: "Nulo en un reembolso" },
        cantidadEntregada: { type: "string", nullable: true, example: "1.000", description: "Nulo en un reembolso. Texto con 3 decimales" },
        precioUnitarioEntregado: { type: "string", nullable: true, example: "60000.00", description: "Nulo en un reembolso. Texto con 2 decimales" },
        idMedioPago: {
          type: "integer",
          nullable: true,
          example: 1,
          description: "Medio del saldo cobrado o del reembolso. Nulo en un cambio con saldo 0",
        },
      },
      required: [
        ...requeridosCambioDetalle,
        "idVentaOriginal",
        "idProductoDevuelto",
        "cantidadDevuelta",
        "esBolsaAbierta",
        "precioUnitarioDevuelto",
        "idProductoStockIngresado",
        "cantidadStockIngresado",
        "idProductoEntregado",
        "cantidadEntregada",
        "precioUnitarioEntregado",
        "idMedioPago",
      ],
    },
  },
  required: ["exito", "mensaje", "fechaHoraServidor", "cambio"],
};

/** Respuesta exitosa de `POST /api/cambios-mercaderia/reembolsos`: la misma forma que la del alta de un cambio. */
const reembolsoRegistrado = {
  ...cambioRegistrado,
  properties: {
    ...cambioRegistrado.properties,
    mensaje: { type: "string", example: "Reembolso registrado y stock actualizado" },
  },
};

/** Error de validación (400) del reembolso: mismo formato que el del cambio, con su mensaje. */
const errorValidacionReembolso = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de reembolso inválidos" },
    codigo: { type: "string", enum: ["DATOS_INVALIDOS"], example: "DATOS_INVALIDOS" },
  },
};

// --- DEVOLUCIÓN CON RENGLONES ---

/** Propiedad `codigo` de los errores de `POST /api/devoluciones`: legible por máquina. */
const propiedadCodigoErrorDevolucion = {
  type: "string",
  enum: [...CODIGOS_ERROR_DEVOLUCION],
  example: "ENTREGADO_NO_CUBRE_CAMBIO",
  description:
    "Caso del rechazo, para que el front no lea el texto del mensaje. Los 404 de producto o medio de pago inexistente salen como " +
    "`DATOS_INVALIDOS`; el de venta inexistente, como `VENTA_NO_ENCONTRADA`. Los errores 401 y 403 de autenticación no lo traen",
};

/** Error de negocio (400/404/409) de `POST /api/devoluciones`: el de siempre más `codigo`. */
const errorNegocioDevolucion = {
  type: "object",
  properties: {
    ...errorNegocio.properties,
    mensaje: { type: "string", example: "El saldo neto es -4500.00: se requiere un medio de pago para cobrarlo o devolverlo" },
    codigo: propiedadCodigoErrorDevolucion,
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Error de validación (400) del body de `POST /api/devoluciones`: un elemento por campo con error, más `codigo`. */
const errorValidacionDevolucion = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de devolución inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "renglonesDevueltos.0.motivoCambio" },
          mensaje: { type: "string" },
        },
      },
    },
    codigo: { type: "string", enum: ["DATOS_INVALIDOS"], example: "DATOS_INVALIDOS" },
  },
};

/** Renglón devuelto de la respuesta del alta de una devolución (ver `RenglonDevueltoRespuesta`). */
const renglonDevueltoRespuesta = {
  type: "object",
  properties: {
    orden: { type: "integer", example: 1, description: "Posición en el pedido, desde 1" },
    idProducto: { type: "integer", example: 1 },
    nombreProducto: { type: "string", example: "Alimento balanceado perro adulto 15 kg", description: "Nombre vigente" },
    formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
    cantidadDevuelta: { type: "string", example: "1.000", description: "Con bolsa abierta son bolsas enteras. Texto con 3 decimales" },
    esBolsaAbierta: { type: "boolean", example: false },
    pesoDevuelto: {
      type: "string",
      nullable: true,
      example: "14.500",
      description: "Kilos devueltos. Nulo si no es bolsa abierta. Texto con 3 decimales",
    },
    resolucion: { type: "string", enum: ["CAMBIO", "REEMBOLSO"] },
    motivoCambio: {
      type: "string",
      nullable: true,
      example: "El cliente cambia de marca por una alergia de la mascota",
      description: "Nulo solo en renglones rellenados desde cambios anteriores que no tenían motivo",
    },
    precioUnitario: { type: "string", example: "5000.00", description: "Precio unitario del producto en la venta de origen. Texto con 2 decimales" },
    valorProrrateado: {
      type: "string",
      example: "4500.00",
      description:
        "Lo pagado que corresponde a este renglón: `pagado × (subtotal del producto ÷ subtotal bruto de la venta) × (unidades devueltas ÷ unidades vendidas)`, " +
        "un solo redondeo a 2 decimales, y nunca más de lo que queda sin reconocer de la venta. Texto con 2 decimales",
    },
    productoStockIngresado: {
      type: "object",
      description: "Producto que recibió el stock: el devuelto, o su granel si fue bolsa abierta",
      properties: {
        idProducto: { type: "integer", example: 3 },
        nombreProducto: { type: "string", example: "Alimento balanceado perro adulto a granel", description: "Nombre vigente" },
        cantidadStockIngresado: {
          type: "string",
          nullable: true,
          example: "14.500",
          description: "Kilos que ingresaron al granel. Solo con `esBolsaAbierta`; nulo en caso contrario (las unidades ya figuran en `cantidadDevuelta`). Texto con 3 decimales",
        },
      },
      required: ["idProducto", "nombreProducto", "cantidadStockIngresado"],
    },
  },
  required: [
    "orden",
    "idProducto",
    "nombreProducto",
    "formatoVenta",
    "cantidadDevuelta",
    "esBolsaAbierta",
    "pesoDevuelto",
    "resolucion",
    "motivoCambio",
    "precioUnitario",
    "valorProrrateado",
    "productoStockIngresado",
  ],
};

/** Renglón entregado de la respuesta del alta de una devolución (ver `RenglonEntregadoRespuesta`). */
const renglonEntregadoRespuesta = {
  type: "object",
  properties: {
    orden: { type: "integer", example: 1, description: "Posición en el pedido, desde 1" },
    idProducto: { type: "integer", example: 2 },
    nombreProducto: { type: "string", example: "Alimento balanceado perro adulto 20 kg", description: "Nombre vigente" },
    formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"] },
    cantidadEntregada: { type: "string", example: "1.000", description: "Texto con 3 decimales" },
    precioUnitario: { type: "string", example: "6000.00", description: "Precio de lista vigente al registrar la devolución. Texto con 2 decimales" },
    subtotal: { type: "string", example: "6000.00", description: "Precio unitario × cantidad, redondeado a centavos. Texto con 2 decimales" },
  },
  required: ["orden", "idProducto", "nombreProducto", "formatoVenta", "cantidadEntregada", "precioUnitario", "subtotal"],
};

// --- HISTORIAL Y DETALLE DE DEVOLUCIONES (#75) ---

/** Descripción de cada parámetro del historial de devoluciones (los rangos salen de las mismas constantes del esquema). */
const descripcionesParametrosHistorialDevoluciones: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  fechaDesde:
    "Día inicial inclusivo (AAAA-MM-DD), interpretado en hora de Argentina (UTC-3): desde las 00:00 de ese día.",
  fechaHasta:
    "Día final inclusivo (AAAA-MM-DD), interpretado en hora de Argentina (UTC-3): hasta las 23:59:59 de ese día. No puede ser anterior a fechaDesde.",
  idVenta: `Entero positivo (máximo ${ID_VENTA_MAXIMO}). Solo las devoluciones de esa venta original.`,
  estado: "Solo documentos en este estado. Sin este filtro se devuelven todos, incluidos los anulados.",
  tipo:
    "`CAMBIO`: todos los renglones devueltos son cambio. `REEMBOLSO`: todos son reembolso. `MIXTO`: hay de las dos resoluciones. " +
    "Se deduce de los renglones, no de las columnas heredadas del encabezado.",
};

// Los parámetros se derivan del esquema Zod real (io "input" = lo que envía el cliente), así no se desactualizan
const esquemaConsultaHistorialDevoluciones = z.toJSONSchema(consultarHistorialDevolucionesSchema, { io: "input", target: "draft-7" });
const parametrosHistorialDevoluciones = Object.entries(esquemaConsultaHistorialDevoluciones.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosHistorialDevoluciones[nombre],
  schema: esquema,
}));

// El parámetro de ruta también sale del esquema Zod real
const esquemaConsultaDevolucion = z.toJSONSchema(consultarDevolucionSchema, { io: "input", target: "draft-7" });
const parametroIdCambioDevolucion = {
  name: "idCambio",
  in: "path",
  required: true,
  description: `Id del documento: entero positivo (máximo ${ID_CAMBIO_MAXIMO}); es el \`idCambio\` que devuelve el historial de devoluciones y el alta.`,
  schema: (esquemaConsultaDevolucion.properties ?? {}).idCambio,
};

/** Error de validación (400) de los lectores de devoluciones: un elemento por parámetro con error, más `codigo`. */
const errorValidacionConsultaDevolucion = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Parámetros de consulta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "fechaDesde" },
          mensaje: { type: "string", example: "fechaDesde no puede ser posterior a fechaHasta" },
        },
      },
    },
    codigo: { type: "string", enum: ["DATOS_INVALIDOS"], example: "DATOS_INVALIDOS" },
  },
};

/** Sentido del saldo neto: el mismo vocabulario que `movimientoCaja.sentido` del alta. */
const propiedadSentidoSaldoNeto = {
  type: "string",
  enum: ["INGRESO", "SALIDA", "SIN_MOVIMIENTO"],
  example: "INGRESO",
  description:
    "Hacia donde va el dinero: `INGRESO` (saldo neto positivo, el cliente paga), `SALIDA` (negativo, sale de la caja) o `SIN_MOVIMIENTO` (cero). " +
    "Sale SIEMPRE de `saldoNeto`, nunca de `monto_reembolsado` ni de `saldo_resultante`: un reembolso con neto 0 conserva el monto reembolsado en el encabezado pero no mueve la caja",
};

/** Tipo derivado del documento, con el caso sin renglones. */
const propiedadTipoDevolucionConsultada = {
  type: "string",
  nullable: true,
  enum: ["CAMBIO", "REEMBOLSO", "MIXTO"],
  description:
    "Se deriva de las resoluciones de los renglones devueltos; no se guarda. `MIXTO` tiene de las dos. " +
    "Nulo si el documento todavía no tiene renglones (creado por la ruta vieja de cambios y sin relleno): es la señal de que hay que correr el relleno",
};

const propiedadSaldoNeto = {
  type: "string",
  example: "1500.00",
  description:
    "Entregado − devuelto, con signo. Texto con 2 decimales. En un documento anterior a las devoluciones con renglones se deriva de sus columnas: " +
    "un cambio es un ingreso de su saldo y un reembolso es una salida de su monto reembolsado",
};

const referenciaMedioPago = {
  type: "object",
  nullable: true,
  description: "Medio con el que se cobró o se devolvió el neto; nulo si el neto es 0. Nombre vigente",
  properties: {
    idMedioPago: { type: "integer", example: 1 },
    nombre: { type: "string", example: "Efectivo" },
  },
  required: ["idMedioPago", "nombre"],
};

const referenciaUsuario = {
  type: "object",
  properties: {
    idUsuario: { type: "integer", example: 3 },
    nombre: { type: "string", example: "Vendedor Demo", description: "Nombre vigente" },
  },
  required: ["idUsuario", "nombre"],
};

/** `fechaHoraLimiteModificacion` de los lectores de devoluciones y de la respuesta de su anulación (ver `DevolucionConsultada`). */
const propiedadFechaHoraLimiteModificacionDevolucion = {
  type: "string",
  format: "date-time",
  nullable: true,
  example: "2026-12-09T14:18:11.123Z",
  description:
    "Hasta cuándo se puede anular: `fechaHora` más 15 minutos (el instante exacto todavía permite anular). Nulo si el documento está ANULADO. " +
    "El front lo compara con `fechaHoraServidor`. Es una ayuda de pantalla: la regla la aplica `POST /api/devoluciones/{idCambio}/anulacion`. " +
    "El 201 de `POST /api/devoluciones` no trae este campo",
};

/** Respuesta exitosa de `GET /api/devoluciones` (ver `ConsultarHistorialDevolucionesResponse`). */
const historialDevolucionesConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fechaHoraServidor: { type: "string", format: "date-time", description: "Hora del servidor al responder (ISO 8601)" },
    devoluciones: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idCambio: { type: "integer", example: 90, description: "Es el `idCambio` de siempre: sirve en `GET /api/devoluciones/{idCambio}`" },
          numeroDevolucion: { ...propiedadNumeroDevolucion, example: "DEVOLUCION-90" },
          fechaHora: { type: "string", format: "date-time", example: "2026-12-09T14:03:11.123Z" },
          estado: { type: "string", enum: ["ACTIVO", "ANULADO"] },
          fechaHoraLimiteModificacion: propiedadFechaHoraLimiteModificacionDevolucion,
          idVentaOriginal: { type: "integer", nullable: true, example: 205, description: "Nulo solo en cambios anteriores sin ticket vinculado" },
          numeroComprobanteVentaOriginal: { type: "string", nullable: true, example: "VENTA-205" },
          tipo: propiedadTipoDevolucionConsultada,
          cantidadRenglonesDevueltos: { type: "integer", example: 2 },
          cantidadRenglonesEntregados: { type: "integer", example: 1 },
          valorDevueltoTotal: { type: "string", example: "9000.00", description: "Suma del valor prorrateado de los renglones devueltos. Texto con 2 decimales" },
          valorEntregadoTotal: { type: "string", example: "10500.00", description: "Suma de los subtotales de los renglones entregados. Texto con 2 decimales" },
          saldoNeto: propiedadSaldoNeto,
          sentidoSaldoNeto: propiedadSentidoSaldoNeto,
          medioPago: referenciaMedioPago,
          vendedor: { ...referenciaUsuario, description: "Quien registró el documento. El mismo campo que en el detalle y en el alta" },
        },
        required: [
          "idCambio",
          "numeroDevolucion",
          "fechaHora",
          "estado",
          "fechaHoraLimiteModificacion",
          "idVentaOriginal",
          "numeroComprobanteVentaOriginal",
          "tipo",
          "cantidadRenglonesDevueltos",
          "cantidadRenglonesEntregados",
          "valorDevueltoTotal",
          "valorEntregadoTotal",
          "saldoNeto",
          "sentidoSaldoNeto",
          "medioPago",
          "vendedor",
        ],
      },
    },
    paginacion: {
      type: "object",
      properties: {
        pagina: { type: "integer", example: 1 },
        cantidadPorPagina: { type: "integer", example: 20 },
        totalRegistros: { type: "integer", example: 23 },
        totalPaginas: { type: "integer", example: 2 },
      },
      required: ["pagina", "cantidadPorPagina", "totalRegistros", "totalPaginas"],
    },
  },
  required: ["exito", "fechaHoraServidor", "devoluciones", "paginacion"],
};

/** Respuesta exitosa de `GET /api/devoluciones/{idCambio}` (ver `ConsultarDevolucionResponse`). */
const devolucionConsultada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fechaHoraServidor: { type: "string", format: "date-time", description: "Hora del servidor al responder (ISO 8601)" },
    devolucion: {
      type: "object",
      properties: {
        idCambio: { type: "integer", example: 90 },
        numeroDevolucion: { ...propiedadNumeroDevolucion, example: "DEVOLUCION-90" },
        fechaHora: { type: "string", format: "date-time", example: "2026-12-09T14:03:11.123Z" },
        estado: { type: "string", enum: ["ACTIVO", "ANULADO"] },
        fechaHoraLimiteModificacion: propiedadFechaHoraLimiteModificacionDevolucion,
        tipo: propiedadTipoDevolucionConsultada,
        ventaOriginal: {
          type: "object",
          nullable: true,
          properties: {
            idVenta: { type: "integer", example: 205 },
            numeroComprobante: { type: "string", nullable: true, example: "VENTA-205" },
          },
          required: ["idVenta", "numeroComprobante"],
        },
        valorDevueltoTotal: { type: "string", example: "9000.00", description: "Suma del valor prorrateado de los renglones devueltos. Texto con 2 decimales" },
        valorEntregadoTotal: { type: "string", example: "10500.00", description: "Suma de los subtotales de los renglones entregados. Texto con 2 decimales" },
        saldoNeto: propiedadSaldoNeto,
        sentidoSaldoNeto: propiedadSentidoSaldoNeto,
        medioPago: referenciaMedioPago,
        montoRecibido: { type: "string", nullable: true, example: "2000.00", description: "Solo con efectivo y neto positivo si el cliente informó lo recibido. Texto con 2 decimales" },
        vuelto: { type: "string", nullable: true, example: "500.00", description: "Texto con 2 decimales" },
        idCaja: { type: "integer", example: 12, description: "Caja en la que quedó asentado el documento" },
        vendedor: { ...referenciaUsuario, description: "Quien registró el documento" },
        anulacion: {
          type: "object",
          nullable: true,
          description: "Nula mientras el documento no esté anulado o si se anuló antes de registrarse la auditoría",
          properties: {
            fechaHora: { type: "string", format: "date-time" },
            usuario: referenciaUsuario,
            motivo: { type: "string", example: "Error de carga" },
          },
          required: ["fechaHora", "usuario", "motivo"],
        },
        renglonesDevueltos: { type: "array", items: renglonDevueltoRespuesta, description: "Por `orden`. Sin costos" },
        renglonesEntregados: { type: "array", items: renglonEntregadoRespuesta, description: "Por `orden`. Sin costos" },
      },
      required: [
        "idCambio",
        "numeroDevolucion",
        "fechaHora",
        "estado",
        "fechaHoraLimiteModificacion",
        "tipo",
        "ventaOriginal",
        "valorDevueltoTotal",
        "valorEntregadoTotal",
        "saldoNeto",
        "sentidoSaldoNeto",
        "medioPago",
        "montoRecibido",
        "vuelto",
        "idCaja",
        "vendedor",
        "anulacion",
        "renglonesDevueltos",
        "renglonesEntregados",
      ],
    },
  },
  required: ["exito", "fechaHoraServidor", "devolucion"],
};

/** Respuesta 409 de `GET /api/cambios-mercaderia/{idCambio}` cuando el documento es una devolución con renglones. */
const cambioConRenglones = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: {
      type: "string",
      example: "El cambio 90 es una devolución con renglones: consultalo en GET /api/devoluciones/90",
    },
    codigo: { type: "string", enum: ["DEVOLUCION_CON_RENGLONES"], example: "DEVOLUCION_CON_RENGLONES" },
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Respuesta exitosa de `POST /api/devoluciones` (ver `RegistrarDevolucionResponse`). */
const devolucionRegistrada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: {
      type: "string",
      example: "Devolución registrada, stock actualizado y saldo asentado en caja",
      description:
        "Con saldo neto 0: \"Devolución registrada y stock actualizado\". Con saldo neto negativo: \"Devolución registrada, stock actualizado y reembolso asentado en caja\"",
    },
    fechaHoraServidor: { type: "string", format: "date-time", description: "Hora del servidor al responder (ISO 8601)" },
    devolucion: {
      type: "object",
      description: "El documento completo, releído dentro de la misma transacción del alta",
      properties: {
        idCambio: {
          type: "integer",
          example: 7,
          description:
            "Es la id del documento: sirve en `GET /api/devoluciones/{idCambio}`. `GET /api/cambios-mercaderia/{idCambio}` de una devolución " +
            "con renglones responde 409 `DEVOLUCION_CON_RENGLONES` y el historial de cambios no la lista",
        },
        numeroDevolucion: propiedadNumeroDevolucion,
        fechaHora: { type: "string", format: "date-time", example: "2026-11-13T15:20:00.000Z" },
        estado: { type: "string", enum: ["ACTIVO", "ANULADO"] },
        tipo: {
          type: "string",
          enum: ["CAMBIO", "REEMBOLSO", "MIXTO"],
          description: "Se deriva de las resoluciones de los renglones devueltos; no se guarda. `MIXTO` tiene al menos un renglón de cada una",
        },
        ventaVinculada: {
          type: "object",
          nullable: true,
          properties: {
            idVenta: { type: "integer", example: 42 },
            numeroComprobante: {
              type: "string",
              nullable: true,
              example: "VENTA-42",
              description: "Nulo solo en datos anteriores al backfill del comprobante",
            },
          },
          required: ["idVenta", "numeroComprobante"],
        },
        renglonesDevueltos: { type: "array", items: renglonDevueltoRespuesta },
        renglonesEntregados: {
          type: "array",
          items: renglonEntregadoRespuesta,
          description: "Vacío en una devolución solo con reembolso",
        },
        valorDevuelto: { type: "string", example: "9000.00", description: "Suma de los valores prorrateados de todos los renglones devueltos. Texto con 2 decimales" },
        valorCambios: { type: "string", example: "4500.00", description: "Suma de los renglones con resolución CAMBIO. Texto con 2 decimales" },
        valorReembolsos: { type: "string", example: "4500.00", description: "Suma de los renglones con resolución REEMBOLSO: es el dinero que sale. Texto con 2 decimales" },
        valorEntregado: { type: "string", example: "6000.00", description: "Suma de los subtotales entregados. Texto con 2 decimales" },
        saldoNeto: {
          type: "string",
          example: "-3000.00",
          description:
            "Valor entregado menos valor devuelto, con signo. Positivo: el cliente paga la diferencia (ingreso a caja). Negativo: se le devuelve dinero (salida de caja). " +
            "Cero: sin movimiento. Texto con 2 decimales",
        },
        movimientoCaja: {
          type: "object",
          description: "El único movimiento de caja del documento. No se modifica el saldo de la caja: el asiento es el documento con su `idCaja` y el saldo neto",
          properties: {
            sentido: { type: "string", enum: ["INGRESO", "SALIDA", "SIN_MOVIMIENTO"] },
            monto: { type: "string", example: "3000.00", description: "Valor absoluto del saldo neto. Texto con 2 decimales" },
            idCaja: { type: "integer", example: 5, description: "Última caja abierta al registrar" },
          },
          required: ["sentido", "monto", "idCaja"],
        },
        pago: {
          type: "object",
          nullable: true,
          description: "Con qué medio se cobró o se devolvió el saldo neto. Nulo con saldo neto 0",
          properties: {
            idMedioPago: { type: "integer", example: 1 },
            nombreMedioPago: { type: "string", example: "Efectivo", description: "Nombre vigente" },
            montoRecibido: {
              type: "string",
              nullable: true,
              example: "5000.00",
              description: "Solo efectivo con saldo a cobrar y monto informado; nulo en otro caso. Texto con 2 decimales",
            },
            vuelto: { type: "string", nullable: true, example: "2000.00", description: "Monto recibido menos saldo, calculado por el servidor. Texto con 2 decimales" },
          },
          required: ["idMedioPago", "nombreMedioPago", "montoRecibido", "vuelto"],
        },
        vendedor: { ...usuarioCambio, description: "Usuario que cargó la devolución (el del token)" },
      },
      required: [
        "idCambio",
        "numeroDevolucion",
        "fechaHora",
        "estado",
        "tipo",
        "ventaVinculada",
        "renglonesDevueltos",
        "renglonesEntregados",
        "valorDevuelto",
        "valorCambios",
        "valorReembolsos",
        "valorEntregado",
        "saldoNeto",
        "movimientoCaja",
        "pago",
        "vendedor",
      ],
    },
  },
  required: ["exito", "mensaje", "fechaHoraServidor", "devolucion"],
};

// --- DETALLE DE UN CAMBIO ---

/** Error de validación (400) del parámetro de ruta del detalle de un cambio: mismo formato, con su mensaje y `codigo`. */
const errorValidacionConsultaCambio = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Parámetros de consulta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "idCambio" },
          mensaje: { type: "string" },
        },
      },
    },
    codigo: { type: "string", enum: ["DATOS_INVALIDOS"], example: "DATOS_INVALIDOS" },
  },
};

/** Respuesta 404 de `GET /api/cambios-mercaderia/{idCambio}`: el cambio no existe. */
const cambioInexistente = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: { type: "string", example: "El cambio 999 no existe" },
    codigo: { type: "string", enum: ["CAMBIO_NO_ENCONTRADO"], example: "CAMBIO_NO_ENCONTRADO" },
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Respuesta exitosa de `GET /api/cambios-mercaderia/{idCambio}` (ver `ConsultarCambioResponse`). */
const cambioConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fechaHoraServidor: {
      type: "string",
      format: "date-time",
      description:
        "Hora del servidor al responder (ISO 8601), tomada después de leer. El front la compara con `cambio.fechaHoraLimiteModificacion`",
    },
    cambio: { type: "object", properties: propiedadesCambioDetalle, required: requeridosCambioDetalle },
  },
  required: ["exito", "fechaHoraServidor", "cambio"],
};

// --- ANULACIÓN DE UN CAMBIO ---

/** Error de validación (400) de la anulación de un cambio: `idCambio` o `motivo` inválidos, con su `codigo`. */
const errorValidacionAnulacionCambio = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de anulación inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "motivo" },
          mensaje: { type: "string", example: "El motivo de la anulación es obligatorio y debe ser texto" },
        },
      },
    },
    codigo: { type: "string", enum: ["DATOS_INVALIDOS"], example: "DATOS_INVALIDOS" },
  },
};

/** Respuesta 403 de negocio de la anulación de un cambio: la ventana de 15 minutos venció. */
const plazoVencidoCambio = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: {
      type: "string",
      example: "No se puede anular ni modificar el cambio: pasaron más de 15 minutos desde que se registró",
    },
    codigo: { type: "string", enum: ["PLAZO_VENCIDO"], example: "PLAZO_VENCIDO" },
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Respuesta exitosa de `POST /api/cambios-mercaderia/{idCambio}/anulacion` (ver `AnularCambioResponse`). */
const cambioAnulado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: {
      type: "string",
      example: "Cambio anulado, saldo revertido y stock repuesto",
      description: "Sin saldo cobrado: \"Cambio anulado y stock repuesto\". De un reembolso: \"Reembolso anulado y stock revertido\"",
    },
    fechaHoraServidor: { type: "string", format: "date-time", description: "Hora del servidor al responder (ISO 8601)" },
    cambio: {
      type: "object",
      description:
        "El mismo contenido que `GET /api/cambios-mercaderia/{idCambio}` (releído dentro de la misma transacción de la anulación), " +
        "ya con `estado` ANULADO, `fechaHoraLimiteModificacion` nulo y `anulacion` completa (fecha, usuario que anuló y motivo)",
      properties: propiedadesCambioDetalle,
      required: requeridosCambioDetalle,
    },
  },
  required: ["exito", "mensaje", "fechaHoraServidor", "cambio"],
};

// --- ANULACIÓN DE UNA DEVOLUCIÓN ---

// El parámetro de la anulación se deriva de su esquema Zod real (hoy es el mismo que el del detalle)
const esquemaAnulacionDevolucionParametros = z.toJSONSchema(anularDevolucionParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdCambioAnulacionDevolucion = {
  name: "idCambio",
  in: "path",
  required: true,
  description: `Id de la devolución a anular: entero positivo (máximo ${ID_CAMBIO_MAXIMO}), el \`idCambio\` que devuelve el historial de devoluciones.`,
  schema: (esquemaAnulacionDevolucionParametros.properties ?? {}).idCambio,
};

/** Respuesta 403 de negocio de la anulación de una devolución: la ventana de 15 minutos venció. */
const plazoVencidoDevolucion = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: {
      type: "string",
      example: "No se puede anular la devolución: pasaron más de 15 minutos desde que se registró",
    },
    codigo: { type: "string", enum: ["PLAZO_VENCIDO"], example: "PLAZO_VENCIDO" },
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Respuesta exitosa de `POST /api/devoluciones/{idCambio}/anulacion` (ver `AnularDevolucionResponse`). */
const devolucionAnulada = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: {
      type: "string",
      example: "Devolución anulada, stock revertido y saldo cobrado revertido",
      description:
        "Con saldo neto positivo: \"Devolución anulada, stock revertido y saldo cobrado revertido\". " +
        "Con saldo neto negativo: \"Devolución anulada, stock revertido y reembolso revertido\". Con saldo neto 0: \"Devolución anulada y stock revertido\"",
    },
    fechaHoraServidor: { type: "string", format: "date-time", description: "Hora del servidor al responder (ISO 8601)" },
    devolucion: {
      ...devolucionConsultada.properties.devolucion,
      description:
        "El mismo contenido que `GET /api/devoluciones/{idCambio}` (releído dentro de la misma transacción de la anulación), " +
        "ya con `estado` ANULADO, `fechaHoraLimiteModificacion` nulo y `anulacion` completa (fecha, usuario que anuló y motivo)",
    },
  },
  required: ["exito", "mensaje", "fechaHoraServidor", "devolucion"],
};

// --- HISTORIAL DE CAMBIOS ---

/** Respuesta exitosa de `GET /api/cambios-mercaderia` (ver `ConsultarHistorialCambiosResponse`). */
const historialCambiosConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fechaHoraServidor: {
      type: "string",
      format: "date-time",
      description:
        "Hora del servidor al responder. Se compara con `fechaHoraLimiteModificacion` de cada fila para saber si la ventana de 15 minutos sigue abierta",
    },
    cambios: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idCambio: { type: "integer", example: 7 },
          numeroDevolucion: propiedadNumeroDevolucion,
          fechaHora: { type: "string", format: "date-time" },
          estado: { type: "string", enum: ["ACTIVO", "ANULADO"] },
          fechaHoraLimiteModificacion: {
            type: "string",
            format: "date-time",
            nullable: true,
            description: "`fechaHora` más los minutos de la ventana de anulación. Nulo si el cambio está ANULADO",
          },
          idVentaOriginal: { type: "integer", nullable: true, example: 42, description: "Nulo si el cambio no está vinculado a un ticket" },
          numeroComprobanteVentaOriginal: {
            type: "string",
            nullable: true,
            example: "VENTA-42",
            description: "Nulo sin venta original o si la venta es anterior al backfill del comprobante",
          },
          idProductoDevuelto: { type: "integer", example: 1 },
          nombreProductoDevuelto: { type: "string", example: "Alimento balanceado perro adulto 15 kg", description: "Nombre vigente" },
          formatoVentaProductoDevuelto: { type: "string", enum: ["UNIDAD", "GRANEL"] },
          cantidadDevuelta: { type: "string", example: "1.000", description: "Texto con 3 decimales" },
          esBolsaAbierta: { type: "boolean", example: false },
          cantidadStockIngresado: {
            type: "string",
            nullable: true,
            example: "15.000",
            description: "Kilos que ingresaron al granel. Solo con `esBolsaAbierta`; nulo en caso contrario. Texto con 3 decimales",
          },
          idProductoEntregado: { type: "integer", nullable: true, example: 2, description: "Nulo en un reembolso" },
          nombreProductoEntregado: {
            type: "string",
            nullable: true,
            example: "Alimento balanceado perro adulto 20 kg",
            description: "Nombre vigente; nulo en un reembolso",
          },
          formatoVentaProductoEntregado: { type: "string", nullable: true, enum: ["UNIDAD", "GRANEL"], description: "Nulo en un reembolso" },
          cantidadEntregada: { type: "string", nullable: true, example: "1.000", description: "Nulo en un reembolso. Texto con 3 decimales" },
          saldoResultante: { type: "string", example: "500.00", description: "En un reembolso es \"0.00\". Texto con 2 decimales" },
          idMedioPago: { type: "integer", nullable: true, example: 1, description: "Medio del saldo o del reembolso. Nulo en un cambio con saldo 0" },
          nombreMedioPago: { type: "string", nullable: true, example: "Efectivo", description: "Nombre vigente; nulo en un cambio con saldo 0" },
          tipo: { type: "string", enum: ["CAMBIO", "REEMBOLSO"] },
          montoReembolsado: { type: "string", nullable: true, example: "4500.00", description: "Nulo si es un cambio. Texto con 2 decimales" },
        },
        required: [
          "idCambio",
          "numeroDevolucion",
          "fechaHora",
          "estado",
          "fechaHoraLimiteModificacion",
          "idVentaOriginal",
          "numeroComprobanteVentaOriginal",
          "idProductoDevuelto",
          "nombreProductoDevuelto",
          "formatoVentaProductoDevuelto",
          "cantidadDevuelta",
          "esBolsaAbierta",
          "cantidadStockIngresado",
          "idProductoEntregado",
          "nombreProductoEntregado",
          "formatoVentaProductoEntregado",
          "cantidadEntregada",
          "saldoResultante",
          "idMedioPago",
          "nombreMedioPago",
          "tipo",
          "montoReembolsado",
        ],
      },
    },
    paginacion: {
      type: "object",
      properties: {
        pagina: { type: "integer", example: 1 },
        cantidadPorPagina: { type: "integer", example: 20 },
        totalRegistros: { type: "integer", example: 10 },
        totalPaginas: { type: "integer", example: 1 },
      },
      required: ["pagina", "cantidadPorPagina", "totalRegistros", "totalPaginas"],
    },
  },
  required: ["exito", "fechaHoraServidor", "cambios", "paginacion"],
};

/** Descripción de cada parámetro de la consulta del historial de cambios (los rangos salen de las mismas constantes del esquema). */
const descripcionesParametrosHistorialCambios: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  fechaDesde:
    "Día inicial inclusivo (AAAA-MM-DD), interpretado en hora de Argentina (UTC-3): desde las 00:00 de ese día.",
  fechaHasta:
    "Día final inclusivo (AAAA-MM-DD), interpretado en hora de Argentina (UTC-3): hasta las 23:59:59 de ese día. No puede ser anterior a fechaDesde.",
  idProducto: `Entero positivo (máximo ${ID_PRODUCTO_MAXIMO}). Cambios cuyo producto devuelto o entregado es este.`,
  estado: "Solo cambios en este estado. Sin este filtro se devuelven todos, incluidos los anulados.",
  vinculo:
    "`VINCULADO`: solo cambios con venta original. `DESVINCULADO`: solo cambios sin ella. Sin este filtro se devuelven ambos.",
  idMedioPago: `Entero positivo (máximo ${ID_MEDIO_PAGO_MAXIMO}). Cambios cuyo saldo se cobró con este medio y reembolsos devueltos con él; los cambios de saldo 0 no tienen medio y no coinciden.`,
};

// Los parámetros se derivan del esquema Zod real (io "input" = lo que envía el cliente), así no se desactualizan
const esquemaConsultaHistorialCambios = z.toJSONSchema(consultarHistorialCambiosSchema, { io: "input", target: "draft-7" });
const parametrosHistorialCambios = Object.entries(esquemaConsultaHistorialCambios.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosHistorialCambios[nombre],
  schema: esquema,
}));

// --- PARÁMETRO DE RUTA DE LA CONSULTA DE UNA VENTA ---

// El parámetro se deriva del esquema Zod real, igual que los del historial, para que no se desactualice
const esquemaConsultaVenta = z.toJSONSchema(consultarVentaSchema, { io: "input", target: "draft-7" });
const parametroIdVenta = {
  name: "idVenta",
  in: "path",
  required: true,
  description: `Id de la venta: entero positivo (máximo ${ID_VENTA_MAXIMO}), por ejemplo el que devuelve el historial.`,
  schema: (esquemaConsultaVenta.properties ?? {}).idVenta,
};

// El parámetro se deriva del esquema Zod real, igual que el de la venta, para que no se desactualice
const esquemaConsultaCambio = z.toJSONSchema(consultarCambioSchema, { io: "input", target: "draft-7" });
const parametroIdCambio = {
  name: "idCambio",
  in: "path",
  required: true,
  description: `Id del cambio: entero positivo (máximo ${ID_CAMBIO_MAXIMO}), por ejemplo el que devuelve el historial de cambios.`,
  schema: (esquemaConsultaCambio.properties ?? {}).idCambio,
};

// El parámetro de la anulación también se deriva de su esquema Zod real (hoy es el mismo que el del detalle)
const esquemaAnulacionCambioParametros = z.toJSONSchema(anularCambioParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdCambioAnulacion = {
  name: "idCambio",
  in: "path",
  required: true,
  description: `Id del cambio a anular: entero positivo (máximo ${ID_CAMBIO_MAXIMO}), por ejemplo el que devuelve el historial de cambios.`,
  schema: (esquemaAnulacionCambioParametros.properties ?? {}).idCambio,
};

// --- PARÁMETROS DEL HISTORIAL ---

/**
 * Descripción de cada parámetro de la consulta. El esquema derivado de Zod solo aporta el patrón del texto:
 * los rangos y valores por defecto se escriben aquí, tomándolos de las mismas constantes del esquema.
 */
const descripcionesParametrosHistorial: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  fechaDesde:
    "Día inicial inclusivo (AAAA-MM-DD), interpretado en hora de Argentina (UTC-3): desde las 00:00 de ese día.",
  fechaHasta:
    "Día final inclusivo (AAAA-MM-DD), interpretado en hora de Argentina (UTC-3): hasta las 23:59:59 de ese día. No puede ser anterior a fechaDesde.",
  idProducto: `Entero positivo (máximo ${ID_PRODUCTO_MAXIMO}). Solo ventas que contienen este producto en sus detalles; además, ese producto va primero en \`productos\` de cada venta.`,
  estado: "Solo ventas en este estado. Sin este filtro se devuelven todas, incluidas las anuladas.",
  origen: "Solo ventas con este origen (MOSTRADOR o DIGITAL).",
  modalidadEntrega: "Solo ventas con esta modalidad de entrega (RETIRO o ENVIO), en mayúsculas.",
  estadoEntrega:
    "Solo envíos no anulados: PENDIENTE (sin marca de entrega) o ENTREGADO (con marca), en mayúsculas. Se combina con AND con los demás " +
    "filtros. Con PENDIENTE la lista se ordena por `fechaEntrega` y `horaEntregaDesde` ascendentes (nulos al final), con desempate por id. " +
    "Con ENTREGADO, por `fechaEntrega` y `horaEntregaDesde` descendentes (nulos al final), con desempate por id descendente.",
  fechaEntregaDesde:
    "Día de entrega inicial inclusivo (AAAA-MM-DD, la `fechaEntrega` del envío; no la fecha de la venta). Limita a envíos no anulados, igual que " +
    "`estadoEntrega`; los envíos sin `fechaEntrega` no coinciden. Se combina con AND con los demás filtros y no puede ser posterior a `fechaEntregaHasta`.",
  fechaEntregaHasta:
    "Día de entrega final inclusivo (AAAA-MM-DD, la `fechaEntrega` del envío; no la fecha de la venta). Limita a envíos no anulados, igual que " +
    "`estadoEntrega`; los envíos sin `fechaEntrega` no coinciden. Se combina con AND con los demás filtros.",
  tipoEnvio:
    "Solo envíos de este tipo: PROPIO, UBER o SIN_DEFINIR (envío sin tipo cargado), en mayúsculas. Limita a envíos no anulados, igual que " +
    "`estadoEntrega`. Se combina con AND con los demás filtros; con `estado=ANULADA` la lista queda vacía.",
  textoEnvio:
    `Texto contenido en el destinatario o en la dirección del envío (máximo ${TEXTO_ENVIO_LONGITUD_MAXIMA} caracteres), sin distinguir mayúsculas pero sí acentos. ` +
    "Coincidencia parcial. Vacío tras recortar equivale a no filtrar. Limita a envíos no anulados, igual que `estadoEntrega`. " +
    "Los caracteres `%` y `_` actúan como comodines. Es un dato personal: no conviene mandarlo en una URL que otros sistemas registren.",
  medioPago:
    `Id de un medio de pago (entero positivo, máximo ${ID_MEDIO_PAGO_MAXIMO}) o el literal \`${VALOR_MEDIO_PAGO_MIXTO}\` en mayúsculas. ` +
    "Con un id: solo las ventas con exactamente un pago, y que ese pago sea de ese medio. " +
    `Con \`${VALOR_MEDIO_PAGO_MIXTO}\`: ventas con más de un pago. Las ventas mixtas salen únicamente con \`${VALOR_MEDIO_PAGO_MIXTO}\` ` +
    "(nunca con un id): ambos filtros son conjuntos disjuntos. Un fiado pendiente no tiene pagos, así que no coincide con ninguno.",
  textoCliente:
    `Texto contenido en el nombre del deudor (máximo ${TEXTO_CLIENTE_LONGITUD_MAXIMA} caracteres), sin distinguir mayúsculas. ` +
    "Las ventas sin deudor (de contado o anteriores al vínculo con deudores) no coinciden. Vacío equivale a no filtrar. " +
    "Los caracteres `%` y `_` actúan como comodines.",
  numeroComprobante:
    `Texto contenido en el número de comprobante (máximo ${NUMERO_COMPROBANTE_LONGITUD_MAXIMA} caracteres), sin distinguir mayúsculas. ` +
    "Coincidencia parcial, no exacta. Vacío equivale a no filtrar. Los caracteres `%` y `_` actúan como comodines.",
  incluirDatosEnvio:
    "Solo admite el valor `true` (cualquier otro, incluido `false`, vacío o repetido, es 400). Suma a cada venta `direccionEnvio`, `destinatarioEnvio`, " +
    "`telefonoEnvio` y `notasEnvio` (nulos si no se cargaron) e `items` (todos los productos, como en el detalle). Solo se admite junto con " +
    "`modalidadEntrega=ENVIO` o con `estadoEntrega` (400 en otro caso), para que el historial general nunca arrastre datos personales. " +
    "Los productos se leen en una sola consulta para toda la página. Sin el parámetro la respuesta no cambia.",
};

// Los parámetros se derivan del esquema Zod real (io "input" = lo que envía el cliente), así no se desactualizan
const esquemaConsultaHistorial = z.toJSONSchema(consultarHistorialSchema, { io: "input", target: "draft-7" });
const parametrosHistorial = Object.entries(esquemaConsultaHistorial.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosHistorial[nombre],
  schema: esquema,
}));

// --- RESUMEN DE ENVÍOS ---

// El parámetro se deriva del esquema Zod real, igual que los del historial, para que no se desactualice
const esquemaConsultaResumenEnvios = z.toJSONSchema(consultarResumenEnviosSchema, { io: "input", target: "draft-7" });
const parametroTipoEnvioResumen = {
  name: "tipoEnvio",
  in: "query",
  required: false,
  description:
    "Solo los envíos con este tipo: PROPIO, UBER o SIN_DEFINIR (envío sin tipo cargado), en mayúsculas. Un valor vacío, repetido o en otro formato es 400. " +
    "Sin él se cuentan todos los envíos.",
  schema: (esquemaConsultaResumenEnvios.properties ?? {}).tipoEnvio,
};

/** Respuesta exitosa de `GET /api/ventas/envios/resumen` (ver `ConsultarResumenEnviosResponse`). */
const resumenEnviosConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    pendientes: { type: "integer", example: 7, description: "Envíos sin marca de entrega, con o sin `fechaEntrega`" },
    atrasados: { type: "integer", example: 2, description: "Pendientes con `fechaEntrega` anterior a hoy (hora de Argentina)" },
    paraHoy: { type: "integer", example: 3, description: "Pendientes con `fechaEntrega` igual a hoy (hora de Argentina)" },
    paraManana: { type: "integer", example: 1, description: "Pendientes con `fechaEntrega` igual a mañana (hora de Argentina)" },
    entregados: { type: "integer", example: 12, description: "Envíos con marca de entrega" },
  },
  required: ["exito", "pendientes", "atrasados", "paraHoy", "paraManana", "entregados"],
};

// --- CATÁLOGO DE PRODUCTOS Y MEDIOS DE PAGO ---

// El parámetro se deriva del esquema Zod real, igual que los del historial, para que no se desactualice
const esquemaConsultaProductos = z.toJSONSchema(consultarProductosSchema, { io: "input", target: "draft-7" });
const parametroBusqueda = {
  name: "busqueda",
  in: "query",
  required: false,
  description:
    `Texto a buscar dentro del nombre, sin distinguir mayúsculas ni normalizar acentos; máximo ${BUSQUEDA_LONGITUD_MAXIMA} caracteres. ` +
    "Los caracteres `%` y `_` actúan como comodines. Vacío o ausente devuelve todos los productos activos.",
  schema: (esquemaConsultaProductos.properties ?? {}).busqueda,
};

/** Error de validación (400) de la búsqueda de productos: mismo formato, con el mensaje propio de la query. */
const errorValidacionBusquedaProductos = {
  ...errorValidacionConsulta,
  properties: {
    ...errorValidacionConsulta.properties,
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "busqueda" },
          mensaje: { type: "string" },
        },
      },
    },
  },
};

/** Respuesta exitosa de `GET /api/productos` (ver `ConsultarProductosResponse`). */
const productosConsultados = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    productos: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idProducto: { type: "integer", example: 1 },
          nombre: { type: "string", example: "Alimento balanceado perro adulto 15 kg" },
          categoria: {
            type: "string",
            example: "Alimento balanceado",
            description: "Nombre vigente de la categoría del producto; siempre tiene valor",
          },
          precioVenta: { type: "string", example: "45000.00", description: "Texto con 2 decimales" },
          stockFisico: { type: "string", example: "12.000", description: "Texto con 3 decimales" },
          formatoVenta: { type: "string", enum: ["UNIDAD", "GRANEL"], example: "UNIDAD" },
          permiteBolsaAbierta: {
            type: "boolean",
            example: true,
            description:
              "Si el producto admite devolverse como bolsa abierta en un cambio: es UNIDAD, tiene un producto a granel activo asociado y un peso unitario cargado",
          },
          idProductoGranel: {
            type: "integer",
            nullable: true,
            example: 4,
            description: "Id del producto a granel vinculado; nulo si no tiene. Se informa aunque ese granel esté inactivo",
          },
          nombreProductoGranel: {
            type: "string",
            nullable: true,
            example: "Alimento balanceado perro adulto a granel",
            description: "Nombre vigente del producto a granel vinculado; nulo si no tiene",
          },
          pesoUnitario: {
            type: "string",
            nullable: true,
            example: "3.000",
            description: "Kilos por unidad, texto con 3 decimales; nulo si no está cargado",
          },
        },
        required: [
          "idProducto",
          "nombre",
          "categoria",
          "precioVenta",
          "stockFisico",
          "formatoVenta",
          "permiteBolsaAbierta",
          "idProductoGranel",
          "nombreProductoGranel",
          "pesoUnitario",
        ],
      },
    },
  },
  required: ["exito", "productos"],
};

/** Respuesta exitosa de `GET /api/productos/sugerencias` (ver `ConsultarSugerenciasResponse`). */
const sugerenciasConsultadas = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    masVendidos: {
      type: "array",
      maxItems: CANTIDAD_MAXIMA_MAS_VENDIDOS,
      items: { type: "integer" },
      example: [38, 44, 12],
      description: "Ids de producto, en orden de mostrado; puede venir vacía",
    },
    vendidosRecien: {
      type: "array",
      maxItems: CANTIDAD_MAXIMA_VENDIDOS_RECIEN,
      items: { type: "integer" },
      example: [7, 21],
      description: "Ids de producto, del vendido más recientemente al más antiguo, sin repetir los de `masVendidos`; puede venir vacía",
    },
  },
  required: ["exito", "masVendidos", "vendidosRecien"],
};

/** Respuesta exitosa de `GET /api/medios-pago` (ver `ListarMediosPagoResponse`). */
const mediosPagoListados = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mediosPago: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idMedioPago: { type: "integer", example: 1 },
          nombre: { type: "string", example: "Efectivo" },
          tipo: { type: "string", enum: ["EFECTIVO", "TRANSFERENCIA", "TARJETA", "BILLETERA_VIRTUAL"], example: "EFECTIVO" },
          porcentajeRecargo: { type: "string", example: "0.00", description: "Texto con 2 decimales" },
          porcentajeDescuento: { type: "string", example: "5.00", description: "Texto con 2 decimales" },
        },
        required: ["idMedioPago", "nombre", "tipo", "porcentajeRecargo", "porcentajeDescuento"],
      },
    },
  },
  required: ["exito", "mediosPago"],
};

// --- DEUDORES ---
// Todos los ejemplos usan datos claramente falsos (DNI 99000001, teléfono 5491100000001).

// (`deudor` y `deudorResumido` se declaran más arriba, antes de las respuestas de ventas que los usan)

// El body se deriva del esquema Zod real (io "input" = lo que envía el cliente); el formato de cada campo
// se agrega aparte porque Zod no lo guarda como descripción y el patrón derivado no cubre la cantidad de dígitos
const esquemaDatosDeudor = z.toJSONSchema(datosDeudorSchema, { io: "input", target: "draft-7" });
const propiedadesDatosDeudor = esquemaDatosDeudor.properties ?? {};

/** Esquema derivado de un campo del body (en JSON Schema una propiedad también puede ser un booleano: aquí nunca lo es). */
function esquemaCampoDeudor(nombre: string): object {
  const esquemaCampo = propiedadesDatosDeudor[nombre];
  return typeof esquemaCampo === "object" ? esquemaCampo : {};
}

const cuerpoDatosDeudor = {
  ...esquemaDatosDeudor,
  properties: {
    nombreCompleto: {
      ...esquemaCampoDeudor("nombreCompleto"),
      description: `Nombre y apellido. Se recortan los espacios de los extremos; de 1 a ${NOMBRE_COMPLETO_LONGITUD_MAXIMA} caracteres`,
      example: "Prueba Uno",
    },
    telefono: {
      ...esquemaCampoDeudor("telefono"),
      description:
        "Teléfono de 11 a 15 dígitos, con código de país (no se exige que empiece con 54). " +
        "En la entrada se aceptan espacios, guiones y un `+` solo al inicio; se guarda y se devuelve solo con dígitos",
      example: "5491100000001",
    },
    dni: {
      ...esquemaCampoDeudor("dni"),
      description: "DNI de 7 u 8 dígitos, sin puntos. Se recortan los espacios de los extremos; se guarda como texto",
      example: "99000001",
    },
  },
  example: { nombreCompleto: "Prueba Uno", telefono: "5491100000001", dni: "99000001" },
};

/** Error de negocio (404/409) de deudores: el de siempre más `codigo` y, en el 409, el deudor que ya tiene ese DNI. */
const errorNegocioDeudor = {
  type: "object",
  properties: {
    ...errorNegocio.properties,
    mensaje: { type: "string", example: "Ya existe un deudor con ese DNI" },
    codigo: {
      type: "string",
      enum: [...CODIGOS_ERROR_DEUDOR],
      example: "DNI_DUPLICADO",
      description: "Caso del rechazo, para que el front no lea el texto del mensaje. Los errores 400 y 401 no lo traen",
    },
    deudorExistente: {
      ...deudor,
      description: "Solo en `DNI_DUPLICADO`: el deudor que ya tiene ese DNI, para que el front lo seleccione",
    },
  },
  required: ["exito", "mensaje", "codigo"],
};

/** Respuesta 409 de deudores: el DNI ya pertenece a otro deudor. El mensaje es fijo y no repite el DNI. */
const dniDuplicado = {
  ...errorNegocioDeudor,
  properties: {
    ...errorNegocioDeudor.properties,
    codigo: { type: "string", enum: ["DNI_DUPLICADO"], example: "DNI_DUPLICADO" },
  },
  required: ["exito", "mensaje", "codigo", "deudorExistente"],
};

/** Respuesta 404 de `PUT /api/deudores/{idDeudor}`: el deudor no existe. */
const deudorInexistente = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: false },
    mensaje: { type: "string", example: "El deudor 999 no existe" },
    codigo: { type: "string", enum: ["DEUDOR_NO_ENCONTRADO"], example: "DEUDOR_NO_ENCONTRADO" },
  },
  required: ["exito", "mensaje", "codigo"],
};

/**
 * Error de validación (400) del body de deudores (alta y edición) o de su id de ruta: mismo formato que el resto,
 * sin `codigo`. Los mensajes son fijos y nunca repiten el valor recibido (RNF-VENTAS-03).
 */
const errorValidacionDeudor = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de deudor inválidos", description: "En el id de ruta de la edición es \"Parámetros de ruta inválidos\"" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "dni" },
          mensaje: { type: "string", example: "El DNI debe tener 7 u 8 dígitos, sin puntos" },
        },
      },
    },
  },
};

/** Respuesta exitosa de `POST /api/deudores` (ver `RegistrarDeudorResponse`). */
const deudorRegistrado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Deudor registrado" },
    deudor,
  },
  required: ["exito", "mensaje", "deudor"],
};

/** Respuesta exitosa de `PUT /api/deudores/{idDeudor}` (ver `ActualizarDeudorResponse`). */
const deudorActualizado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Deudor actualizado" },
    deudor,
  },
  required: ["exito", "mensaje", "deudor"],
};

/** Respuesta exitosa de `GET /api/deudores` (ver `ConsultarDeudoresResponse`). */
const deudoresConsultados = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    deudores: { type: "array", items: deudor },
    paginacion: {
      type: "object",
      properties: {
        pagina: { type: "integer", example: 1 },
        cantidadPorPagina: { type: "integer", example: 20 },
        totalRegistros: { type: "integer", example: 1 },
        totalPaginas: { type: "integer", example: 1 },
      },
      required: ["pagina", "cantidadPorPagina", "totalRegistros", "totalPaginas"],
    },
  },
  required: ["exito", "deudores", "paginacion"],
};

/** Descripción de cada parámetro de la búsqueda de deudores (los rangos salen de las mismas constantes del esquema). */
const descripcionesParametrosDeudores: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  busqueda:
    `Texto contenido en el nombre completo o en el DNI (máximo ${BUSQUEDA_DEUDORES_LONGITUD_MAXIMA} caracteres), sin distinguir mayúsculas ni tildes: ` +
    "`gomez` encuentra a `Gómez` y al revés, y la `ñ` y la `ü` se tratan como `n` y `u` (`munoz` encuentra a `Muñoz`). " +
    "Se recortan los espacios de los extremos y el texto se normaliza a NFC. Coincidencia parcial, no exacta. Vacío o ausente equivale a no filtrar. " +
    "Los caracteres `%` y `_` actúan como comodines. No admite el carácter nulo (400).",
};

// Los parámetros se derivan del esquema Zod real, igual que los del historial, para que no se desactualicen
const esquemaConsultaDeudores = z.toJSONSchema(consultarDeudoresSchema, { io: "input", target: "draft-7" });
const parametrosDeudores = Object.entries(esquemaConsultaDeudores.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosDeudores[nombre],
  schema: esquema,
}));

// El parámetro de ruta también se deriva del esquema Zod real
const esquemaActualizacionDeudorParametros = z.toJSONSchema(actualizarDeudorParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdDeudor = {
  name: "idDeudor",
  in: "path",
  required: true,
  description: `Id del deudor: entero positivo (máximo ${ID_DEUDOR_MAXIMO}), por ejemplo el que devuelve la búsqueda de deudores.`,
  schema: (esquemaActualizacionDeudorParametros.properties ?? {}).idDeudor,
};

// --- CUENTAS CORRIENTES (subárea de Ventas) ---

/** Un deudor en el listado de cuentas corrientes (ver `CuentaCorrienteListada`). Los importes van como texto con 2 decimales. */
const cuentaCorrienteListada = {
  type: "object",
  properties: {
    idDeudor: { type: "integer", example: 1 },
    nombreCompleto: { type: "string", example: "Prueba Uno" },
    dni: { type: "string", example: "99000001" },
    saldo: {
      type: "string",
      example: "4500.00",
      description: "Lo que el deudor debe hoy: suma de lo que falta pagar de sus fiados pendientes (`0.00` si no tiene ninguno)",
    },
    cantidadFiadosPendientes: { type: "integer", example: 2, description: "Cantidad de fiados `PENDIENTE_PAGO` del deudor" },
    fiadoDesde: {
      type: "string",
      format: "date-time",
      nullable: true,
      example: "2026-10-30T15:20:00.000Z",
      description: "`fechaHora` (ISO 8601) del fiado `PENDIENTE_PAGO` más antiguo del deudor. Nulo si no tiene fiados pendientes",
    },
    proximaFechaEstimadaPago: {
      type: "string",
      format: "date",
      nullable: true,
      example: "2026-12-15",
      description:
        "La `fechaEstimadaPago` (`AAAA-MM-DD`, sin hora) más temprana entre los fiados pendientes del deudor; incluye las ya vencidas. " +
        "Nula si ninguno tiene fecha. Es solo informativa",
    },
  },
  required: ["idDeudor", "nombreCompleto", "dni", "saldo", "cantidadFiadosPendientes", "fiadoDesde", "proximaFechaEstimadaPago"],
};

/** Respuesta exitosa de `GET /api/cuentas-corrientes` (ver `ConsultarCuentasCorrientesResponse`). */
const cuentasCorrientesConsultadas = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    cuentasCorrientes: { type: "array", items: cuentaCorrienteListada },
    paginacion: {
      type: "object",
      properties: {
        pagina: { type: "integer", example: 1 },
        cantidadPorPagina: { type: "integer", example: 20 },
        totalRegistros: { type: "integer", example: 1 },
        totalPaginas: { type: "integer", example: 1 },
      },
      required: ["pagina", "cantidadPorPagina", "totalRegistros", "totalPaginas"],
    },
  },
  required: ["exito", "cuentasCorrientes", "paginacion"],
};

/** Descripción de cada parámetro del listado (los rangos salen de las mismas constantes del esquema). */
const descripcionesParametrosCuentasCorrientes: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  texto:
    `Texto contenido en el nombre completo o en el DNI (máximo ${TEXTO_CUENTAS_CORRIENTES_LONGITUD_MAXIMA} caracteres), sin distinguir mayúsculas. ` +
    "Se recortan los espacios de los extremos. Coincidencia parcial, no exacta. Vacío o ausente equivale a no filtrar. " +
    "A diferencia de `textoCliente` del historial, `%` y `_` se buscan como caracteres literales (no son comodines). Distingue tildes.",
  incluirSinDeuda:
    "`true` o `false` (en minúsculas; cualquier otro valor da 400). Por defecto `false`: solo se listan los deudores con saldo mayor a 0. " +
    "Con `true` se suman los que no deben (saldo `0.00`).",
  ordenarPor:
    "Columna del orden: `nombre`, `fiadosPendientes`, `saldo`, `fechaFiado` (el fiado pendiente más antiguo) o `proximoPago` " +
    "(la fecha estimada de pago más temprana). Distingue mayúsculas; otro valor da 400. Sin `ordenarPor` el orden es el de siempre: saldo descendente. " +
    "Los nulos (deudores sin fiados pendientes o sin fecha estimada) van siempre al final, con `asc` y con `desc`. " +
    "El desempate es siempre nombre ascendente y luego id ascendente.",
  sentido:
    "`asc` o `desc` (en minúsculas). Solo se admite junto con `ordenarPor` (solo, da 400). " +
    `Con \`ordenarPor\` y sin \`sentido\` se usa \`${SENTIDO_ORDEN_PREDETERMINADO}\`.`,
  proximoPago:
    "Filtra por `proximaFechaEstimadaPago` (la fecha estimada más temprana entre los fiados pendientes, incluidas las vencidas). " +
    "Distingue mayúsculas; otro valor, incluido el vacío, da 400. Omitido no filtra. \"Hoy\" es la fecha de Argentina (UTC-3), la misma de `vencido` en la ficha. " +
    "`hoy`: la fecha es hoy. `estaSemana`: desde hoy hasta el domingo de esta semana (lunes a domingo), ambos inclusive; no incluye vencidas " +
    "(si hoy es domingo, solo hoy). `vencidos`: la fecha es anterior a hoy. `sinFecha`: tiene fiados pendientes pero ninguno con fecha estimada. " +
    "Con `proximoPago` solo salen deudores con al menos un fiado pendiente, sin importar `incluirSinDeuda`. " +
    "Se combina con `texto`, `ordenarPor`, `sentido`, `pagina` y `cantidadPorPagina`; `totalRegistros` y `totalPaginas` reflejan el filtro.",
};

// Los parámetros se derivan del esquema Zod real, igual que los del historial, para que no se desactualicen
const esquemaConsultaCuentasCorrientes = z.toJSONSchema(consultarCuentasCorrientesSchema, { io: "input", target: "draft-7" });
const parametrosCuentasCorrientes = Object.entries(esquemaConsultaCuentasCorrientes.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosCuentasCorrientes[nombre],
  // El booleano llega como texto: Zod describe la entrada con un valor por defecto booleano, que en la query no es cierto
  schema: nombre === "incluirSinDeuda" ? { type: "string", enum: ["true", "false"], default: "false" } : esquema,
}));

// El parámetro de ruta también se deriva del esquema Zod real
const esquemaConsultaEstadoCuenta = z.toJSONSchema(consultarEstadoCuentaSchema, { io: "input", target: "draft-7" });
const parametroIdDeudorEstadoCuenta = {
  name: "idDeudor",
  in: "path",
  required: true,
  description: `Id del deudor: entero positivo (máximo ${ID_DEUDOR_MAXIMO}), por ejemplo el que devuelve el listado de cuentas corrientes.`,
  schema: (esquemaConsultaEstadoCuenta.properties ?? {}).idDeudor,
};

/** Un fiado pendiente en el estado de cuenta (ver `FiadoDeEstadoCuenta`). Los importes van como texto con 2 decimales. */
const fiadoDeEstadoCuenta = {
  type: "object",
  properties: {
    idVenta: { type: "integer", example: 10 },
    numeroComprobante: {
      type: "string",
      nullable: true,
      example: "VENTA-10",
      description: "Ticket de deuda del fiado. Nulo solo en datos muy anteriores",
    },
    fechaHora: { type: "string", format: "date-time", description: "Instante de la venta (ISO 8601)" },
    fechaEstimadaPago,
    vencido: {
      type: "boolean",
      example: false,
      description:
        "`true` si tiene `fechaEstimadaPago`, esa fecha es anterior a hoy (hora de Argentina; hoy no cuenta) y todavía falta pagar algo. " +
        "Se calcula al consultar, no se guarda. Es solo informativo",
    },
    importeAdeudado: { type: "string", example: "1500.00", description: "Subtotal bruto menos descuento manual de la venta" },
    yaPagado: {
      type: "string",
      example: "0.00",
      description: "Suma de lo cobrado hasta ahora de este fiado: solo los cobros ACTIVOS (los anulados no cuentan)",
    },
    falta: { type: "string", example: "1500.00", description: "`importeAdeudado - yaPagado`" },
    pagos: {
      type: "array",
      description:
        "Cobros aplicados a este fiado, del más viejo al más nuevo (`fechaHora` ascendente, desempate por `idCobroDeudor`), con los ANULADOS incluidos " +
        "(con su `estado` y su `anulacion`). **No sumar `pagos[]` a ciegas:** `yaPagado`, `falta` y el `saldo` cuentan solo los cobros ACTIVOS, " +
        "así que la suma de los `monto` de los ACTIVOS es `yaPagado`. Vacío si todavía no se cobró nada",
      items: pagoFiado,
    },
    // Datos de envío de la venta del fiado (al final, para no mover los campos existentes)
    ...datosEnvioVenta,
  },
  required: [
    "idVenta",
    "numeroComprobante",
    "fechaHora",
    "fechaEstimadaPago",
    "vencido",
    "importeAdeudado",
    "yaPagado",
    "falta",
    "pagos",
    ...requeridosDatosEnvioVenta,
  ],
};

/** Respuesta exitosa de `GET /api/cuentas-corrientes/{idDeudor}` (ver `EstadoCuentaResponse`). */
const estadoCuentaConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    deudor,
    saldo: {
      type: "string",
      example: "1500.00",
      description: "Suma de los `falta` de `fiados`, calculada a partir de esas mismas filas (`0.00` si no hay fiados pendientes)",
    },
    fiados: {
      type: "array",
      description: "Fiados pendientes del deudor, del más viejo al más nuevo (`fechaHora` ascendente, desempate por `idVenta`). Vacío si no debe nada",
      items: fiadoDeEstadoCuenta,
    },
    cantidadFiadosSaldados: {
      type: "integer",
      example: 3,
      description:
        "Cantidad de fiados ya saldados del deudor (ventas `COMPLETADA` con ese deudor; una `ANULADA` no cuenta). " +
        "Se listan con `GET /api/cuentas-corrientes/{idDeudor}/fiados-saldados`",
    },
    cantidadCobros: {
      type: "integer",
      example: 4,
      description:
        "Cantidad de cobros del deudor, activos y anulados (lo cobrado con Liquidar Fiado no cuenta); `0` si no tiene. " +
        "Coincide con `paginacion.totalRegistros` de `GET /api/cuentas-corrientes/{idDeudor}/cobros`",
    },
  },
  required: ["exito", "deudor", "saldo", "fiados", "cantidadFiadosSaldados", "cantidadCobros"],
};

// --- FIADOS SALDADOS DE UN DEUDOR ---

// Los parámetros se derivan de los esquemas Zod reales, para que no se desactualicen
const esquemaFiadosSaldadosParametros = z.toJSONSchema(consultarFiadosSaldadosParametrosSchema, { io: "input", target: "draft-7" });
const esquemaFiadosSaldadosConsulta = z.toJSONSchema(consultarFiadosSaldadosConsultaSchema, { io: "input", target: "draft-7" });
const parametrosFiadosSaldados = [
  {
    name: "idDeudor",
    in: "path",
    required: true,
    description: `Id del deudor: entero positivo (máximo ${ID_DEUDOR_MAXIMO}).`,
    schema: (esquemaFiadosSaldadosParametros.properties ?? {}).idDeudor,
  },
  ...Object.entries(esquemaFiadosSaldadosConsulta.properties ?? {}).map(([nombre, esquema]) => ({
    name: nombre,
    in: "query",
    required: false,
    description: descripcionesParametrosCuentasCorrientes[nombre],
    schema: esquema,
  })),
];

/** Respuesta exitosa de `GET /api/cuentas-corrientes/{idDeudor}/fiados-saldados` (ver `ConsultarFiadosSaldadosResponse`). */
const fiadosSaldadosConsultados = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    fiados: {
      type: "array",
      description: "Fiados ya saldados del deudor, del que se saldó más recientemente al más antiguo (`fechaHoraPago` e `idVenta` descendentes)",
      items: {
        type: "object",
        properties: {
          idVenta: { type: "integer", example: 10 },
          numeroComprobante: { type: "string", nullable: true, example: "VENTA-10", description: "Ticket de deuda del fiado. Nulo solo en datos muy anteriores" },
          fechaHora: { type: "string", format: "date-time", description: "Instante de la venta (ISO 8601)" },
          fechaHoraPago: {
            type: "string",
            format: "date-time",
            nullable: true,
            description: "Cuándo se saldó el fiado (ISO 8601). Nulo solo en datos inconsistentes",
          },
          importeAdeudado: { type: "string", example: "1500.00", description: "Subtotal bruto menos descuento manual de la venta" },
          yaPagado: {
            type: "string",
            example: "1500.00",
            description: "Igual al `importeAdeudado`: un fiado saldado está pagado por completo, sin importar si se saldó con cobros de deudor o con Liquidar Fiado",
          },
          pagos: {
            type: "array",
            description:
              "Cobros del fiado, del más viejo al más nuevo, con la misma forma que `pagos[]` del estado de cuenta. " +
              "Si se liquidó con Liquidar Fiado, una única línea sintética sin recibo",
            items: pagoFiado,
          },
        },
        required: ["idVenta", "numeroComprobante", "fechaHora", "fechaHoraPago", "importeAdeudado", "yaPagado", "pagos"],
      },
    },
    paginacion: cuentasCorrientesConsultadas.properties.paginacion,
  },
  required: ["exito", "fiados", "paginacion"],
};

// --- COBROS DE UN DEUDOR ---
// Los parámetros son los de los fiados saldados (`parametrosFiadosSaldados`): la ruta valida con esos mismos esquemas Zod

/** Respuesta exitosa de `GET /api/cuentas-corrientes/{idDeudor}/cobros` (ver `ConsultarCobrosDeudorResponse`). */
const cobrosDeudorConsultados = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    cobros: {
      type: "array",
      description: "Cobros del deudor, activos y anulados, del más nuevo al más antiguo (`fechaHora` e `idCobroDeudor` descendentes)",
      items: {
        type: "object",
        properties: {
          idCobroDeudor: { type: "integer", example: 9, description: "Sirve para consultar el recibo del cobro" },
          numeroRecibo: { type: "string", nullable: true, example: "PAGO-9" },
          fechaHora: { type: "string", format: "date-time", description: "Instante del cobro (ISO 8601)" },
          estado: { type: "string", enum: ["ACTIVO", "ANULADO"], example: "ACTIVO" },
          totalCobrado: {
            type: "string",
            example: "3000.30",
            description: "Suma de los montos finales de los pagos del cobro, con recargos o descuentos. Es el original: no descuenta lo revertido",
          },
          totalRevertido: {
            type: "string",
            example: "500.30",
            description: "Suma de los montos finales revertidos de esos pagos (`0.00` si nada). Un cobro `ACTIVO` puede tener una parte revertida",
          },
        },
        required: ["idCobroDeudor", "numeroRecibo", "fechaHora", "estado", "totalCobrado", "totalRevertido"],
      },
    },
    paginacion: cuentasCorrientesConsultadas.properties.paginacion,
  },
  required: ["exito", "cobros", "paginacion"],
};

/** Error de validación (400) del id de ruta del estado de cuenta: mismo formato que el resto, con el mensaje propio de la ruta. */
const errorValidacionEstadoCuenta = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Parámetros de ruta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "idDeudor" },
          mensaje: { type: "string", example: "Debe ser un entero sin signo, sin espacios ni notación científica" },
        },
      },
    },
  },
};

// --- COBRO DE FIADOS DE UN DEUDOR ---

// El body y el parámetro de ruta se derivan de los esquemas Zod reales, para que no se desactualicen
const esquemaCobroCuerpo = z.toJSONSchema(registrarCobroCuerpoSchema, { io: "input", target: "draft-7" });
const esquemaCobroParametros = z.toJSONSchema(registrarCobroParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdDeudorCobro = {
  name: "idDeudor",
  in: "path",
  required: true,
  description: `Id del deudor dueño de los fiados: entero positivo (máximo ${ID_DEUDOR_MAXIMO}).`,
  schema: (esquemaCobroParametros.properties ?? {}).idDeudor,
};

/**
 * Error de negocio con `codigo` del cobro de fiados (404/409): `{ exito: false, mensaje, codigo }`.
 * Los mensajes nunca llevan datos personales del deudor (RNF-VENTAS-03): solo ids e importes.
 * @param codigo Uno de `CODIGOS_ERROR_COBRO`, `DEUDOR_NO_ENCONTRADO` o `FIADO_CON_COBROS`.
 * @param mensajeEjemplo Mensaje real que produce el servicio para ese código.
 */
function crearEsquemaErrorConCodigo(codigo: string, mensajeEjemplo: string) {
  return {
    type: "object",
    properties: {
      exito: { type: "boolean", example: false },
      mensaje: { type: "string", example: mensajeEjemplo },
      codigo: { type: "string", enum: [codigo], example: codigo },
    },
    required: ["exito", "mensaje", "codigo"],
  };
}

/** Los códigos del cobro vienen del enum real del servicio: si se agrega uno y no se documenta, falla al cargar (no en producción). */
const [
  CODIGO_FIADO_NO_ENCONTRADO,
  CODIGO_FIADO_NO_PENDIENTE,
  CODIGO_MONTO_EXCEDE_FALTA,
  CODIGO_SIN_CAJA_ABIERTA,
  CODIGO_COBRO_SIMULTANEO,
  CODIGO_COBRO_NO_ENCONTRADO,
  CODIGO_COBRO_YA_ANULADO,
  CODIGO_PLAZO_VENCIDO,
  CODIGO_CAJA_DEL_COBRO_CERRADA,
] = CODIGOS_ERROR_COBRO;

/** 404 del cobro: el deudor no existe, o un `idVenta` no existe o no es un fiado de ese deudor. */
const fiadoODeudorInexistente = {
  oneOf: [
    crearEsquemaErrorConCodigo("DEUDOR_NO_ENCONTRADO", "El deudor 999 no existe"),
    crearEsquemaErrorConCodigo(CODIGO_FIADO_NO_ENCONTRADO, "La venta 123 no es un fiado del deudor 7"),
  ],
};

/** Mensaje de `COBRO_SIMULTANEO`: el mismo al registrar y al anular un cobro. */
const MENSAJE_COBRO_SIMULTANEO =
  "Otra operación está procesando este cobro o sus fiados: no se guardó ningún cambio, reintente en unos segundos";

/** 409 del cobro: cada código es un motivo distinto del rechazo. */
const conflictoCobro = {
  oneOf: [
    crearEsquemaErrorConCodigo(CODIGO_FIADO_NO_PENDIENTE, "El fiado 12 ya no está pendiente de pago"),
    crearEsquemaErrorConCodigo(CODIGO_MONTO_EXCEDE_FALTA, "El monto 900.00 supera lo que falta pagar (500.00) del fiado 12"),
    crearEsquemaErrorConCodigo(CODIGO_SIN_CAJA_ABIERTA, "No hay una caja abierta para registrar el cobro"),
    crearEsquemaErrorConCodigo(CODIGO_COBRO_SIMULTANEO, MENSAJE_COBRO_SIMULTANEO),
  ],
};

/** 409 de Liquidar Fiado (fiado con cobros de deudor ACTIVOS). */
const fiadoConCobros = crearEsquemaErrorConCodigo(
  CODIGO_FIADO_CON_COBROS,
  "El fiado 12 ya tiene cobros registrados: no se puede cobrar por completo",
);

/** 403 de la anulación (baja) de una venta fuera de la ventana. */
const plazoVencidoVenta = crearEsquemaErrorConCodigo(
  CODIGO_PLAZO_VENCIDO,
  "No se puede anular: pasaron más de 15 minutos desde la venta",
);

/** 409 de la anulación (baja) de una venta cuando la caja de uno de sus cobros ya no está abierta. */
const cajaDelCobroCerradaVenta = crearEsquemaErrorConCodigo(
  CODIGO_CAJA_DEL_COBRO_CERRADA,
  "La caja del cobro 9 ya está cerrada: no se puede anular",
);

/** 409 de la anulación (baja) sobre una venta con cambios de mercadería ACTIVOS vinculados. */
const ventaConCambios = crearEsquemaErrorConCodigo(
  CODIGO_VENTA_CON_CAMBIOS,
  "La venta 42 tiene devoluciones activas: anule primero las devoluciones y vuelva a intentar",
);

/** 409 de la marca de entrega: la venta es con retiro o está anulada. */
const conflictoMarcaEntrega = {
  oneOf: [
    crearEsquemaErrorConCodigo(CODIGO_VENTA_SIN_ENVIO, "La venta 42 es con retiro: no tiene un envío para marcar"),
    crearEsquemaErrorConCodigo(CODIGO_VENTA_ANULADA, "La venta 42 está anulada: no se puede cambiar la entrega"),
  ],
};

/** Error de validación (400) del cobro de fiados: mismo formato, con los campos propios del body. */
const errorValidacionCobroDeudor = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de cobro inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "pagos" },
          mensaje: {
            type: "string",
            example: "La suma de los pagos (1000.00) no coincide con la suma abonada a los fiados (1500.00)",
          },
        },
      },
    },
  },
};

/** Respuesta exitosa (201) de `POST /api/cuentas-corrientes/{idDeudor}/cobros` (ver `RegistrarCobroResponse`). Importes como texto con 2 decimales. */
const cobroDeudorRegistrado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    cobro: {
      type: "object",
      properties: {
        idCobroDeudor: { type: "integer", example: 5 },
        numeroRecibo: { type: "string", example: "PAGO-5", description: "`PAGO-` más el id del cobro, sin ceros a la izquierda" },
        fechaHora: { type: "string", format: "date-time", description: "Instante del cobro; es también la fecha de pago de los fiados que se completaron" },
      },
      required: ["idCobroDeudor", "numeroRecibo", "fechaHora"],
    },
    deudor,
    fiados: {
      type: "array",
      description: "Los fiados abonados, en el orden pedido",
      items: {
        type: "object",
        properties: {
          idVenta: { type: "integer", example: 12 },
          numeroComprobante: { type: "string", nullable: true, example: "VENTA-12" },
          montoAbonado: { type: "string", example: "500.00" },
          faltaAntes: { type: "string", example: "1500.00" },
          faltaDespues: { type: "string", example: "1000.00", description: "`faltaAntes - montoAbonado`" },
          estado: {
            type: "string",
            enum: ["PENDIENTE_PAGO", "COMPLETADA"],
            example: "PENDIENTE_PAGO",
            description: "`COMPLETADA` si `faltaDespues` es 0 (el fiado se completó en este cobro); si no, sigue `PENDIENTE_PAGO`",
          },
        },
        required: ["idVenta", "numeroComprobante", "montoAbonado", "faltaAntes", "faltaDespues", "estado"],
      },
    },
    pagos: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idMedioPago: { type: "integer", example: 1 },
          nombreMedioPago: { type: "string", example: "Efectivo" },
          montoBase: { type: "string", example: "500.00", description: "Porción base que aporta este medio, antes del recargo o descuento" },
          porcentajeAplicado: { type: "string", example: "0.00", description: "Recargo (positivo) o descuento (negativo) vigente hoy del medio, congelado en el cobro" },
          montoFinal: { type: "string", example: "500.00", description: "`montoBase` con el ajuste del medio: lo que paga el cliente y lo que ingresa a caja" },
          montoRecibido: { type: "string", nullable: true, example: "1000.00", description: "Solo efectivo; nulo si el medio no es efectivo o no se informó" },
          vuelto: { type: "string", nullable: true, example: "500.00", description: "Monto recibido menos monto final; nulo siempre que `montoRecibido` sea nulo" },
        },
        required: ["idMedioPago", "nombreMedioPago", "montoBase", "porcentajeAplicado", "montoFinal", "montoRecibido", "vuelto"],
      },
    },
    totalAbonado: { type: "string", example: "500.00", description: "Suma de lo abonado a los fiados (suma de las bases): lo que baja la deuda" },
    totalCobrado: { type: "string", example: "500.00", description: "Suma de los montos finales: lo que paga el cliente, con los recargos o descuentos" },
    saldoDeudorDespues: { type: "string", example: "1000.00", description: "Lo que debe el deudor después del cobro, con la misma fórmula de su estado de cuenta" },
  },
  required: ["exito", "cobro", "deudor", "fiados", "pagos", "totalAbonado", "totalCobrado", "saldoDeudorDespues"],
};

// --- RECIBO DE UN COBRO ---

// El parámetro de ruta se deriva del esquema Zod real, igual que el resto, para que no se desactualice
const esquemaConsultaCobro = z.toJSONSchema(consultarCobroSchema, { io: "input", target: "draft-7" });
const parametroIdCobroDeudor = {
  name: "idCobroDeudor",
  in: "path",
  required: true,
  description: `Id del cobro: entero positivo (máximo ${ID_COBRO_DEUDOR_MAXIMO}), por ejemplo el \`idCobroDeudor\` de un pago de la ficha del deudor, del listado de sus cobros o del 201 del cobro.`,
  schema: (esquemaConsultaCobro.properties ?? {}).idCobroDeudor,
};

/** Error de validación (400) del id de ruta del recibo: mismo formato que el resto, con el campo propio de la ruta. */
const errorValidacionConsultaCobro = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Parámetros de ruta inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "idCobroDeudor" },
          mensaje: { type: "string", example: "Debe ser un entero sin signo, sin espacios ni notación científica" },
        },
      },
    },
  },
};

/** 404 del recibo: el cobro no existe. El mensaje lleva solo el id. */
const cobroInexistente = crearEsquemaErrorConCodigo(CODIGO_COBRO_NO_ENCONTRADO, "El cobro 999 no existe");

// --- ANULACIÓN DE UN COBRO ---

/** Respuesta exitosa (200) de `POST /api/cuentas-corrientes/cobros/{idCobroDeudor}/anulacion` (ver `AnularCobroResponse`). */
const cobroAnulado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    mensaje: { type: "string", example: "Cobro anulado" },
    fechaHoraServidor: { type: "string", format: "date-time", description: "Instante del servidor al responder" },
    cobro: {
      type: "object",
      properties: {
        idCobroDeudor: { type: "integer", example: 9 },
        numeroRecibo: { type: "string", nullable: true, example: "PAGO-9" },
        estado: { type: "string", enum: ["ANULADO"] },
        anulacion: {
          type: "object",
          properties: {
            fechaHora: { type: "string", format: "date-time" },
            motivo: { type: "string", example: "Se cargó un importe equivocado" },
            usuario: {
              type: "object",
              properties: { idUsuario: { type: "integer", example: 2 }, nombre: { type: "string", example: "Vera" } },
              required: ["idUsuario", "nombre"],
            },
          },
          required: ["fechaHora", "motivo", "usuario"],
        },
      },
      required: ["idCobroDeudor", "numeroRecibo", "estado", "anulacion"],
    },
    fiados: {
      type: "array",
      description: "Lo que recuperó cada venta que este cobro había pagado, en el orden en que se cargaron",
      items: {
        type: "object",
        properties: {
          idVenta: { type: "integer", example: 30 },
          montoRevertido: { type: "string", example: "199.91" },
          faltaAntes: { type: "string", example: "0.00" },
          faltaDespues: { type: "string", example: "199.91" },
          estado: { type: "string", enum: ["PENDIENTE_PAGO"] },
        },
        required: ["idVenta", "montoRevertido", "faltaAntes", "faltaDespues", "estado"],
      },
    },
    saldoDeudorDespues: { type: "string", example: "699.91", description: "Lo que el deudor debe después de anular" },
  },
  required: ["exito", "mensaje", "fechaHoraServidor", "cobro", "fiados", "saldoDeudorDespues"],
};

/** Ejemplo completo del 200 de la anulación: un fiado que seguía pendiente y otro que el cobro había saldado. */
const ejemploCobroAnulado = {
  exito: true,
  mensaje: "Cobro anulado",
  fechaHoraServidor: "2026-12-12T15:04:03.120Z",
  cobro: {
    idCobroDeudor: 9,
    numeroRecibo: "PAGO-9",
    estado: "ANULADO",
    anulacion: {
      fechaHora: "2026-12-12T15:04:02.480Z",
      motivo: "Se cargó un importe equivocado",
      usuario: { idUsuario: 2, nombre: "Vera" },
    },
  },
  fiados: [
    { idVenta: 31, montoRevertido: "100.09", faltaAntes: "399.91", faltaDespues: "500.00", estado: "PENDIENTE_PAGO" },
    { idVenta: 30, montoRevertido: "199.91", faltaAntes: "0.00", faltaDespues: "199.91", estado: "PENDIENTE_PAGO" },
  ],
  saldoDeudorDespues: "699.91",
};

/** Error de validación (400) del motivo de la anulación de un cobro. No lleva `codigo`, como el resto del módulo. */
const errorValidacionAnulacionCobro = {
  ...errorValidacion,
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "Datos de anulación inválidos" },
    errores: {
      type: "array",
      items: {
        type: "object",
        properties: {
          campo: { type: "string", example: "motivo" },
          mensaje: { type: "string", example: "El motivo de la anulación no puede estar vacío" },
        },
      },
    },
  },
};

/** 403 de la anulación de un cobro por plazo vencido. */
const plazoVencidoCobro = crearEsquemaErrorConCodigo(CODIGO_PLAZO_VENCIDO, "Venció el plazo de 15 minutos para anular el cobro 9");

/** 409 de la anulación de un cobro: cada código es un motivo distinto del rechazo. */
const conflictoAnulacionCobro = {
  oneOf: [
    crearEsquemaErrorConCodigo(CODIGO_COBRO_YA_ANULADO, "El cobro 9 ya está anulado"),
    ventaConCambios,
    crearEsquemaErrorConCodigo(CODIGO_CAJA_DEL_COBRO_CERRADA, "La caja del cobro 9 ya está cerrada: no se puede anular"),
    crearEsquemaErrorConCodigo(CODIGO_COBRO_SIMULTANEO, MENSAJE_COBRO_SIMULTANEO),
  ],
};

/**
 * Respuesta exitosa (200) de `GET /api/cuentas-corrientes/cobros/{idCobroDeudor}` (ver `ConsultarCobroResponse`).
 * `cobro` y `pagos` son los mismos del 201 del cobro (se reutilizan para que no diverjan); el deudor no trae DNI ni teléfono.
 */
const reciboCobroConsultado = {
  type: "object",
  properties: {
    exito: { type: "boolean", example: true },
    // Se extiende una copia: el `cobro` del 201 no cambia
    cobro: {
      ...cobroDeudorRegistrado.properties.cobro,
      properties: {
        ...cobroDeudorRegistrado.properties.cobro.properties,
        estado: { type: "string", enum: ["ACTIVO", "ANULADO"], example: "ACTIVO", description: "Estado del cobro completo" },
        anulacion: {
          type: "object",
          nullable: true,
          description: "Auditoría de la anulación del cobro completo. Nula si el cobro está ACTIVO",
          properties: {
            fechaHora: { type: "string", format: "date-time", example: "2026-11-12T20:35:10.000Z" },
            motivo: { type: "string", example: "Error de carga" },
            usuario: { ...usuarioDeAnulacion, description: "Quien anuló" },
          },
          required: ["fechaHora", "motivo", "usuario"],
        },
        fechaHoraLimiteAnulacion: {
          type: "string",
          format: "date-time",
          nullable: true,
          description: "Hasta cuándo se puede anular el cobro (ISO 8601): `fechaHora` más 15 minutos. Nulo si el cobro está ANULADO",
        },
      },
      required: [...cobroDeudorRegistrado.properties.cobro.required, "estado", "anulacion", "fechaHoraLimiteAnulacion"],
    },
    deudor: {
      type: "object",
      description: "Deudor del cobro: solo id y nombre (sin DNI ni teléfono)",
      properties: {
        idDeudor: { type: "integer", example: 7 },
        nombreCompleto: { type: "string", example: "Prueba Uno" },
      },
      required: ["idDeudor", "nombreCompleto"],
    },
    usuario: {
      type: "object",
      description: "Quien registró el cobro",
      properties: {
        idUsuario: { type: "integer", example: 1 },
        nombre: { type: "string", example: "Vendedor Demo" },
      },
      required: ["idUsuario", "nombre"],
    },
    fiados: {
      type: "array",
      description: "Los fiados que cubrió el cobro, en el orden en que se pidieron",
      items: {
        type: "object",
        properties: {
          idVenta: { type: "integer", example: 12 },
          numeroComprobante: { type: "string", nullable: true, example: "VENTA-12" },
          montoAbonado: { type: "string", example: "500.00", description: "Lo aplicado a este fiado en este cobro" },
          // Datos de envío de la venta del fiado (al final, para no mover los campos existentes)
          ...datosEnvioVenta,
          estado: { type: "string", enum: ["ACTIVO", "ANULADO"], example: "ACTIVO", description: "Estado de lo aplicado a este fiado en este cobro" },
          anulacion: anulacionDeRenglon,
        },
        required: ["idVenta", "numeroComprobante", "montoAbonado", ...requeridosDatosEnvioVenta, "estado", "anulacion"],
      },
    },
    pagos: {
      ...cobroDeudorRegistrado.properties.pagos,
      description:
        "Cómo se pagó el cobro, en el orden en que se pidió. `porcentajeAplicado` es el recargo (positivo) o descuento (negativo) congelado en el cobro; " +
        "su importe es `montoFinal - montoBase`. `montoRecibido` y `vuelto` solo existen si el medio es efectivo y se informó el recibido. " +
        "`montoBaseRevertido` y `montoFinalRevertido` son lo que se revirtió de ese medio al anular renglones (`0.00` si nada); el neto es el monto menos lo revertido",
      items: {
        ...cobroDeudorRegistrado.properties.pagos.items,
        properties: {
          ...cobroDeudorRegistrado.properties.pagos.items.properties,
          montoBaseRevertido: { type: "string", example: "0.00", description: "Suma de lo revertido de la base de este medio" },
          montoFinalRevertido: { type: "string", example: "0.00", description: "Suma de lo revertido del monto final de este medio" },
        },
        required: [...cobroDeudorRegistrado.properties.pagos.items.required, "montoBaseRevertido", "montoFinalRevertido"],
      },
    },
    totalCobrado: { type: "string", example: "500.00", description: "Suma de los montos finales: lo que pagó el cliente, con los recargos o descuentos" },
  },
  required: ["exito", "cobro", "deudor", "usuario", "fiados", "pagos", "totalCobrado"],
};

// --- CUERPO DEL ALTA DE VENTA ---

const esquemaAltaVenta = z.toJSONSchema(registrarVentaSchema, { io: "input", target: "draft-7" });
/**
 * Body de `POST /api/ventas`, derivado del esquema Zod. Zod describe los campos opcionales y nulos (`fechaEstimadaPago`, la
 * entrega y el seguimiento del envío) con un `anyOf` que incluye `type: "null"`, que OpenAPI 3.0.3 no admite: se reescriben
 * con `nullable`.
 */
const cuerpoAltaVenta = {
  ...esquemaAltaVenta,
  properties: {
    ...(esquemaAltaVenta.properties ?? {}),
    fechaEstimadaPago: {
      type: "string",
      format: "date",
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      nullable: true,
      example: "2026-12-15",
      description:
        "Opcional; nula u omitida equivale a \"sin fecha\". Fecha `AAAA-MM-DD` (que exista en el calendario) en que el deudor promete pagar. " +
        "Solo en un fiado (`pagos` vacío): en contado con fecha no nula es 400. No puede ser anterior a hoy en hora de Argentina (hoy sí vale): 400. " +
        "Se guarda tal cual, sin hora. Es solo informativa",
    },
    // Zod ya aporta `type`, `minLength` y `maxLength`: solo se suma la regla cruzada con la modalidad, que Zod no expresa en el campo
    direccionEnvio: {
      ...((esquemaAltaVenta.properties ?? {}).direccionEnvio as object),
      description:
        "Dirección de envío (se recorta; de 1 a 200 caracteres). Obligatoria si `modalidadEntrega` es ENVIO (400 si falta) " +
        "y no se admite con RETIRO (400 si viene). Los mensajes de error nunca repiten su valor",
    },
    // Igual que la dirección: Zod aporta el tipo y los largos; se suma la regla cruzada con la modalidad, que Zod no expresa en el campo
    destinatarioEnvio: {
      ...((esquemaAltaVenta.properties ?? {}).destinatarioEnvio as object),
      description:
        "Nombre de quien recibe el pedido (se recorta; de 1 a 100 caracteres). Obligatorio si `modalidadEntrega` es ENVIO (400 si falta) " +
        "y no se admite con RETIRO (400 si viene). Vacío o de solo espacios es 400. Los mensajes de error nunca repiten su valor",
    },
    fechaEntrega: {
      type: "string",
      format: "date",
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      nullable: true,
      example: "2026-12-15",
      description:
        "Fecha `AAAA-MM-DD` (que exista en el calendario) en que el cliente quiere recibir el envío. Obligatoria con `modalidadEntrega` " +
        "ENVIO y no se admite con RETIRO (400 en ambos casos). No puede ser anterior a hoy en hora de Argentina (hoy sí vale). " +
        "Omitida equivale a nula; el texto vacío es 400",
    },
    horaEntregaDesde: {
      type: "string",
      pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
      nullable: true,
      example: "09:00",
      description:
        "Opcional con ENVIO e independiente de `horaEntregaHasta`; no se admite con RETIRO. De 00:00 a 23:59. " +
        "Omitida equivale a nula; el texto vacío es 400",
    },
    horaEntregaHasta: {
      type: "string",
      pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
      nullable: true,
      example: "13:00",
      description:
        "Opcional con ENVIO; no se admite con RETIRO. De 00:00 a 23:59 y no anterior a `horaEntregaDesde` (iguales sí). " +
        "Sin ninguna hora se entiende todo el día. Omitida equivale a nula; el texto vacío es 400",
    },
    tipoEnvio: {
      type: "string",
      enum: [...TIPOS_ENVIO, null],
      nullable: true,
      example: "UBER",
      description: "Opcional con ENVIO; no se admite con RETIRO (400). Omitido equivale a nulo",
    },
    // Mismo formato y normalización que el teléfono de un deudor (`src/shared/telefono.ts`)
    telefonoEnvio: {
      type: "string",
      pattern: "^\\+?[\\d\\s-]+$",
      nullable: true,
      example: "+54 9 351 555-0097",
      description:
        "Opcional con ENVIO; no se admite con RETIRO (400). Teléfono con código de país: admite espacios, guiones y un `+` al inicio, " +
        "y se guarda solo con dígitos (de 11 a 15). Omitido equivale a nulo; el texto vacío es 400. Los mensajes de error nunca repiten su valor",
    },
    notasEnvio: {
      type: "string",
      minLength: 1,
      maxLength: NOTAS_ENVIO_LONGITUD_MAXIMA,
      nullable: true,
      example: "Tocar timbre",
      description:
        `Opcional con ENVIO; no se admite con RETIRO (400). Indicaciones para la entrega (se recortan; de 1 a ${NOTAS_ENVIO_LONGITUD_MAXIMA} caracteres). ` +
        "Omitidas equivalen a nulas; vacías o de solo espacios son 400. Los mensajes de error nunca repiten su valor",
    },
  },
};

// --- CUERPO Y PARÁMETRO DE LA MARCA DE ENTREGA ---

// El body se deriva de su esquema Zod real, para que no se desactualice (el parámetro es el mismo del detalle)
const esquemaMarcaEntregaCuerpo = z.toJSONSchema(marcarEntregaCuerpoSchema, { io: "input", target: "draft-7" });

// --- INVENTARIO: CATEGORÍAS, MARCAS Y PROVEEDORES ---

const categoriaInventario = {
  type: "object",
  properties: {
    idCategoria: { type: "integer", example: 1 },
    nombre: { type: "string", example: "Alimentos" },
  },
  required: ["idCategoria", "nombre"],
};

const marcaDeProveedor = {
  type: "object",
  properties: {
    idMarca: { type: "integer", example: 1 },
    nombre: { type: "string", example: "Marca Ejemplo" },
  },
  required: ["idMarca", "nombre"],
};

const marcaInventario = {
  type: "object",
  properties: { ...marcaDeProveedor.properties, estado: { type: "string", enum: ["ACTIVO", "INACTIVO"] } },
  required: ["idMarca", "nombre", "estado"],
};

const proveedorResumido = {
  type: "object",
  properties: {
    idProveedor: { type: "integer", example: 1 },
    razonSocial: { type: "string", example: "Distribuidora Ejemplo" },
    telefono: { type: "string", example: "5491100000001", description: "Solo dígitos (de 11 a 15), con código de país" },
    estado: { type: "string", enum: ["ACTIVO", "INACTIVO"] },
    categorias: { type: "array", items: categoriaInventario, description: "Rubros, ordenados por nombre" },
    marcas: { type: "array", items: marcaDeProveedor, description: "Marcas, ordenadas por nombre" },
  },
  required: ["idProveedor", "razonSocial", "telefono", "estado", "categorias", "marcas"],
};

const proveedorDetalle = {
  type: "object",
  properties: {
    ...proveedorResumido.properties,
    personaContacto: { type: "string", nullable: true, example: "Contacto Ejemplo" },
    email: { type: "string", nullable: true, example: "contacto@example.com" },
  },
  required: [...proveedorResumido.required, "personaContacto", "email"],
};

/** Arma el esquema de una respuesta exitosa `{ exito, ...propiedades }`. */
function respuestaInventario(propiedades: Record<string, object>) {
  return {
    type: "object",
    properties: { exito: { type: "boolean", example: true }, ...propiedades },
    required: ["exito", ...Object.keys(propiedades)],
  };
}

const proveedorGuardado = respuestaInventario({
  mensaje: { type: "string", example: "Proveedor registrado" },
  proveedor: proveedorDetalle,
});

/** Error de Inventario. `errores` solo viene en el 400 de validación y `codigo` solo en los de negocio. */
const errorInventario = {
  type: "object",
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "La marca 99 no existe" },
    codigo: { type: "string", enum: [...CODIGOS_ERROR_MARCA, ...CODIGOS_ERROR_PROVEEDOR, ...CODIGOS_ERROR_PRODUCTO] },
  },
  required: ["exito", "mensaje"],
};

/** Respuesta de error de Inventario con su descripción. */
function falloInventario(descripcion: string) {
  return { description: descripcion, content: { "application/json": { schema: errorInventario } } };
}

/** Respuesta exitosa en JSON con su descripción. */
function exitoInventario(descripcion: string, esquema: object) {
  return { description: descripcion, content: { "application/json": { schema: esquema } } };
}

// El body de marcas y los parámetros se derivan de los esquemas Zod reales. El body del proveedor se escribe a mano con
// las constantes del esquema: sus opcionales admiten `null`, que OpenAPI 3.0 expresa con `nullable` y no como Zod
const cuerpoDatosMarca = {
  ...z.toJSONSchema(datosMarcaSchema, { io: "input", target: "draft-7" }),
  example: { nombre: "Marca Ejemplo" },
};

/** Lista de ids del body del proveedor, con la regla de la edición en la descripción. */
function listaDeIdsProveedor(detalle: string) {
  return {
    type: "array",
    items: { type: "integer", minimum: 1, maximum: ID_PROVEEDOR_MAXIMO },
    maxItems: CANTIDAD_MAXIMA_IDS_POR_LISTA,
    uniqueItems: true,
    description: `${detalle} En la edición, omitida no se toca, \`[]\` quita todos y una lista reemplaza el conjunto. \`null\` es 400`,
  };
}

const cuerpoDatosProveedor = {
  type: "object",
  // Los obligatorios salen del esquema Zod real
  required: z.toJSONSchema(datosProveedorSchema, { io: "input", target: "draft-7" }).required ?? [],
  properties: {
    razonSocial: {
      type: "string",
      minLength: 1,
      maxLength: RAZON_SOCIAL_LONGITUD_MAXIMA,
      description: "Se recortan los extremos. Única sin distinguir mayúsculas",
    },
    telefono: {
      type: "string",
      description: "De 11 a 15 dígitos con código de país; admite espacios, guiones y un `+` al inicio",
    },
    personaContacto: {
      type: "string",
      nullable: true,
      maxLength: PERSONA_CONTACTO_LONGITUD_MAXIMA,
      description: "Omitida, nula, vacía o solo con espacios se guarda como nula",
    },
    email: {
      type: "string",
      format: "email",
      nullable: true,
      maxLength: EMAIL_LONGITUD_MAXIMA,
      description: "Omitido, nulo, vacío o solo con espacios se guarda como nulo",
    },
    categorias: listaDeIdsProveedor("Ids de categorías existentes."),
    marcas: listaDeIdsProveedor("Ids de marcas existentes y ACTIVO."),
  },
  example: {
    razonSocial: "Distribuidora Ejemplo",
    telefono: "+54 9 11 0000-0001",
    personaContacto: "Contacto Ejemplo",
    email: "contacto@example.com",
    categorias: [1],
    marcas: [1],
  },
};

const descripcionesParametrosProveedores: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  busqueda:
    `Texto contenido en la razón social (máximo ${BUSQUEDA_PROVEEDORES_LONGITUD_MAXIMA}), sin distinguir mayúsculas. ` +
    "Vacío equivale a no buscar. `%` y `_` actúan como comodines.",
  estado: "`ACTIVO` (por defecto), `INACTIVO` o `TODOS`.",
};
const esquemaConsultaProveedores = z.toJSONSchema(consultarProveedoresSchema, { io: "input", target: "draft-7" });
const parametrosProveedores = Object.entries(esquemaConsultaProveedores.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosProveedores[nombre],
  schema: esquema,
}));

const esquemaParametrosProveedor = z.toJSONSchema(proveedorParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdProveedor = {
  name: "idProveedor",
  in: "path",
  required: true,
  description: `Id del proveedor: entero positivo (máximo ${ID_PROVEEDOR_MAXIMO}).`,
  schema: (esquemaParametrosProveedor.properties ?? {}).idProveedor,
};

const rolesGestionInventario = "Requiere sesión (roles GESTOR_COMERCIAL o GERENTE; el Vendedor recibe 403).";

/** Desactivar y reactivar: solo cambian el resumen y el código del 409. */
function operacionEstadoProveedor(resumen: string, codigoConflicto: string) {
  return {
    post: {
      tags: ["Inventario"],
      security: [{ bearerAuth: [] }],
      summary: resumen,
      description: `Sin body. Cambia solo el estado; no existe el borrado de proveedores. ${rolesGestionInventario}`,
      parameters: [parametroIdProveedor],
      responses: {
        "200": exitoInventario("Proveedor con su estado nuevo", proveedorGuardado),
        "400": falloInventario("`idProveedor` inválido"),
        "404": falloInventario("`PROVEEDOR_NO_ENCONTRADO`"),
        "409": falloInventario(`\`${codigoConflicto}\``),
        ...respuestasProteccion,
      },
    },
  };
}

// --- VENTAS: CATÁLOGO DE DESCUENTOS ---

const rolesDescuentos = "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE).";

const descuentoCatalogo = {
  type: "object",
  properties: {
    idDescuento: { type: "integer", example: 1 },
    nombre: { type: "string", example: "Jubilados" },
    porcentaje: { type: "string", example: "10.00", description: "Texto con 2 decimales" },
    estado: { type: "string", enum: ["ACTIVO", "INACTIVO"] },
  },
  required: ["idDescuento", "nombre", "porcentaje", "estado"],
};

/** Arma la respuesta del alta y de la edición, que solo se distinguen por el mensaje. */
function descuentoGuardado(mensajeEjemplo: string) {
  return {
    type: "object",
    properties: {
      exito: { type: "boolean", example: true },
      mensaje: { type: "string", example: mensajeEjemplo },
      descuento: descuentoCatalogo,
    },
    required: ["exito", "mensaje", "descuento"],
  };
}

const descuentosListados = {
  type: "object",
  properties: { exito: { type: "boolean", example: true }, descuentos: { type: "array", items: descuentoCatalogo } },
  required: ["exito", "descuentos"],
};

/** Error de descuentos. `errores` solo viene en el 400 de validación y `codigo` solo en los de negocio. */
const errorDescuento = {
  type: "object",
  properties: {
    ...errorValidacion.properties,
    mensaje: { type: "string", example: "El descuento 99 no existe" },
    codigo: { type: "string", enum: [...CODIGOS_ERROR_DESCUENTO] },
  },
  required: ["exito", "mensaje"],
};

/** Respuesta de error de descuentos con su descripción. */
function falloDescuento(descripcion: string) {
  return { description: descripcion, content: { "application/json": { schema: errorDescuento } } };
}

// Los campos de los bodies se escriben a mano: el porcentaje tiene extremos excluidos, que OpenAPI 3.0 expresa con
// `exclusiveMinimum: true` y no como los convierte Zod
const camposDescuento = {
  nombre: {
    type: "string",
    minLength: 1,
    maxLength: NOMBRE_DESCUENTO_LONGITUD_MAXIMA,
    description: "Se recortan los extremos. Único sin distinguir mayúsculas, contando los inactivos",
  },
  porcentaje: {
    type: "number",
    minimum: PORCENTAJE_DESCUENTO_MINIMO_EXCLUIDO,
    exclusiveMinimum: true,
    maximum: PORCENTAJE_DESCUENTO_MAXIMO_EXCLUIDO,
    exclusiveMaximum: true,
    description: "Mayor que 0 y menor que 100, con hasta 2 decimales",
  },
};

const cuerpoDatosDescuento = {
  type: "object",
  // Los obligatorios salen del esquema Zod real
  required: z.toJSONSchema(datosDescuentoSchema, { io: "input", target: "draft-7" }).required ?? [],
  properties: camposDescuento,
  example: { nombre: "Jubilados", porcentaje: 10 },
};

const cuerpoCambiosDescuento = {
  type: "object",
  minProperties: 1,
  properties: {
    ...camposDescuento,
    estado: {
      type: "string",
      enum: cambiosDescuentoSchema.shape.estado.unwrap().options,
      description: "`INACTIVO` da de baja y `ACTIVO` reactiva",
    },
  },
  example: { estado: "INACTIVO" },
};

const esquemaConsultaDescuentos = z.toJSONSchema(consultarDescuentosSchema, { io: "input", target: "draft-7" });
const parametroEstadoDescuento = {
  name: "estado",
  in: "query",
  required: false,
  description: "`ACTIVO` (por defecto), `INACTIVO` o `TODOS`.",
  schema: (esquemaConsultaDescuentos.properties ?? {}).estado,
};

const esquemaParametrosDescuento = z.toJSONSchema(descuentoParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdDescuento = {
  name: "idDescuento",
  in: "path",
  required: true,
  description: `Id del descuento: entero positivo (máximo ${ID_DESCUENTO_MAXIMO}).`,
  schema: (esquemaParametrosDescuento.properties ?? {}).idDescuento,
};

// --- INVENTARIO: CATÁLOGO DE PRODUCTOS ---

const elementoCatalogo = {
  type: "object",
  properties: {
    idProducto: { type: "integer", example: 1 },
    nombre: { type: "string", example: "Alimento balanceado perro adulto 15 kg" },
    categoria: categoriaInventario,
    unidadMedida: { type: "string", enum: Object.values(UnidadMedida), description: "Cómo se cuenta el stock" },
    formatoVenta: { type: "string", enum: Object.values(FormatoVenta), description: "Cómo se vende" },
    precio: { type: "string", example: "45000.00", description: "Precio de venta, texto con 2 decimales" },
    stockFisico: { type: "string", example: "12.000", description: "Texto con 3 decimales" },
    stockMinimo: { type: "string", example: "2.000", description: "Texto con 3 decimales" },
    estado: { type: "string", enum: Object.values(EstadoRegistro) },
    codigoBarras: { type: "string", nullable: true, example: "7790000000001" },
    imagenPrincipal: {
      type: "string",
      nullable: true,
      example: "https://example.com/imagen.jpg",
      description: "Dirección pública de la imagen principal; nula si no tiene",
    },
    costo: {
      type: "string",
      example: "30000.00",
      description: "Texto con 2 decimales. Solo GERENTE y GESTOR_COMERCIAL: para el Vendedor la clave no existe",
    },
  },
  required: [
    "idProducto",
    "nombre",
    "categoria",
    "unidadMedida",
    "formatoVenta",
    "precio",
    "stockFisico",
    "stockMinimo",
    "estado",
    "codigoBarras",
    "imagenPrincipal",
  ],
};

const detalleProducto = {
  type: "object",
  properties: {
    ...elementoCatalogo.properties,
    proveedores: {
      type: "array",
      description: "Por razón social; vacía si no tiene. Incluye los inactivos",
      items: {
        type: "object",
        properties: {
          idProveedor: { type: "integer", example: 1 },
          razonSocial: { type: "string", example: "Distribuidora Ejemplo" },
          estado: { type: "string", enum: Object.values(EstadoRegistro) },
        },
        required: ["idProveedor", "razonSocial", "estado"],
      },
    },
    imagenes: {
      type: "array",
      description: "La principal primero; vacía si no tiene",
      items: {
        type: "object",
        properties: {
          idImagen: { type: "integer", example: 1 },
          url: { type: "string", example: "https://example.com/imagen.jpg" },
          esPrincipal: { type: "boolean", example: true },
        },
        required: ["idImagen", "url", "esPrincipal"],
      },
    },
    desactivacion: {
      type: "object",
      description:
        "Solo GERENTE y GESTOR_COMERCIAL, y solo si el producto está INACTIVO. Ambos nulos si no hay motivo registrado",
      properties: {
        motivo: { type: "string", nullable: true, enum: [...Object.values(MotivoBajaProducto), null] },
        detalle: { type: "string", nullable: true, example: "Detalle de la baja" },
      },
      required: ["motivo", "detalle"],
    },
  },
  required: [...elementoCatalogo.required, "proveedores", "imagenes"],
};

const descripcionesParametrosCatalogo: Record<string, string> = {
  pagina: `Número de página, entero entre 1 y ${PAGINA_MAXIMA}. Por defecto 1.`,
  cantidadPorPagina: `Filas por página, entero entre 1 y ${CANTIDAD_POR_PAGINA_MAXIMA}. Por defecto ${CANTIDAD_POR_PAGINA_PREDETERMINADA}.`,
  busqueda:
    `Texto contenido en el nombre (máximo ${BUSQUEDA_LONGITUD_MAXIMA}), sin distinguir mayúsculas. Vacío equivale a no buscar. ` +
    "`%` y `_` actúan como comodines. La barra invertida `\\` escapa al carácter que le sigue, que se busca literal " +
    "(`\\%` busca un `%` y `\\\\` una barra). Una barra sin pareja al final se combina con el `%` que agrega el sistema: " +
    "`abc\\` busca los nombres que terminan en `abc%`.",
  idCategoria:
    "Id de categoría (entero positivo). Para no filtrar se OMITE: enviarlo vacío es 400. Una categoría inexistente devuelve lista vacía.",
  estado: "`ACTIVO` (por defecto), `INACTIVO` o `TODOS`. Para usar el valor por defecto se OMITE: enviarlo vacío es 400.",
};
const esquemaConsultaCatalogo = z.toJSONSchema(consultarCatalogoSchema, { io: "input", target: "draft-7" });
const parametrosCatalogo = Object.entries(esquemaConsultaCatalogo.properties ?? {}).map(([nombre, esquema]) => ({
  name: nombre,
  in: "query",
  required: false,
  description: descripcionesParametrosCatalogo[nombre],
  schema: esquema,
}));

const esquemaParametrosProducto = z.toJSONSchema(productoParametrosSchema, { io: "input", target: "draft-7" });
const parametroIdProductoCatalogo = {
  name: "idProducto",
  in: "path",
  required: true,
  description: `Id del producto: entero positivo (máximo ${ID_PRODUCTO_MAXIMO}).`,
  schema: (esquemaParametrosProducto.properties ?? {}).idProducto,
};

const rolesConsultaCatalogo =
  "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE). El Vendedor no recibe datos de gestión.";

// --- DOCUMENTO OPENAPI ---

/**
 * Especificación OpenAPI 3.0 de la API, servida por Swagger UI en `/docs`.
 * El body de `POST /api/ventas` y los parámetros de `GET /api/ventas` se derivan de los esquemas Zod reales,
 * así el contrato no se desactualiza.
 * Al agregar un endpoint nuevo hay que sumar su entrada en `paths`.
 */
export const openapiDocument = {
  openapi: "3.0.3",
  info: {
    title: "PetFlow API",
    version: "1.0.0",
    // La nota del 400 de URL va aca porque vale para toda ruta con parametros, no para una operacion en particular
    description:
      "API del Sistema de Gestión ERP de Mundo Mascotas.\n\n" +
      "Una URL con codificación inválida (por ejemplo `/api/productos/%ZZ`) responde 400 `{ exito: false, mensaje }` " +
      "con un mensaje fijo, con o sin sesión.",
  },
  tags: [
    { name: "Seguridad", description: "Inicio de sesión y control de acceso" },
    { name: "Ventas", description: "Alta y gestión de ventas" },
    { name: "Inventario", description: "Catálogo de productos, categorías, marcas y proveedores" },
    { name: "Caja", description: "Medios de pago" },
    { name: "Sistema", description: "Estado del servicio" },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "Token obtenido en `POST /api/auth/login` (vigencia de 8 horas)",
      },
    },
  },
  paths: {
    "/api/salud": {
      get: {
        tags: ["Sistema"],
        summary: "Comprobar que el servicio está activo",
        description:
          "Chequeo de salud para la plataforma de deploy. Público: no requiere token. " +
          "No consulta la base de datos, así que responde 200 aunque la base no esté disponible.",
        responses: {
          "200": {
            description: "El servicio está activo",
            content: { "application/json": { schema: estadoSalud } },
          },
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["Seguridad"],
        summary: "Iniciar sesión",
        description:
          "Valida `username` y `clave` y devuelve un JWT con vigencia de 8 horas, sin refresh token. " +
          "Usuario inexistente, clave errónea y usuario inactivo responden igual (401 genérico). " +
          "Cerrar sesión no tiene endpoint: el frontend descarta el token.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(iniciarSesionSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "200": {
            description: "Sesión iniciada",
            content: { "application/json": { schema: sesionIniciada } },
          },
          "400": {
            description: "Body inválido (campo faltante, vacío o `username` de más de 50 caracteres)",
            content: { "application/json": { schema: errorValidacionInicioSesion } },
          },
          "401": {
            description: "Credenciales inválidas",
            content: { "application/json": { schema: crearEsquemaErrorAutenticacion("Credenciales inválidas") } },
          },
        },
      },
    },
    "/api/productos": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Buscar productos activos para el carrito",
        description:
          "Devuelve solo productos con estado ACTIVO, sin filtrar por stock (el alta de venta valida el stock). " +
          "Sin paginación. Orden: nombre ascendente y id ascendente como desempate. Sin coincidencias devuelve 200 con lista vacía. " +
          "No expone costo ni código de barras. Cada producto trae `categoria` (el nombre vigente de su categoría), `permiteBolsaAbierta`, la misma regla que valida el alta de un cambio, " +
          "y los datos de su granel vinculado (`idProductoGranel`, `nombreProductoGranel`) y `pesoUnitario`, nulos si no aplican. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: [parametroBusqueda],
        responses: {
          "200": {
            description: "Productos activos que coinciden con la búsqueda",
            content: { "application/json": { schema: productosConsultados } },
          },
          "400": {
            description: "`busqueda` de más de 100 caracteres o repetida",
            content: { "application/json": { schema: errorValidacionBusquedaProductos } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/productos/sugerencias": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Sugerir productos para registrar una venta",
        description:
          "Devuelve ids de producto para ofrecer sin que el vendedor escriba. Sin parámetros ni body (si llegan se ignoran). " +
          "Cuentan las ventas COMPLETADA y PENDIENTE_PAGO (no las ANULADA), fechadas por `fechaHora`; lo entregado en un cambio de mercadería no cuenta. " +
          `\`masVendidos\`: hasta ${CANTIDAD_MAXIMA_MAS_VENDIDOS} productos según en cuántas ventas distintas aparecieron en las últimas ${DIAS_VENTANA_MAS_VENDIDOS} x 24 horas ` +
          "(no se suman cantidades); desempate por la venta más reciente y después por id ascendente. " +
          `\`vendidosRecien\`: hasta ${CANTIDAD_MAXIMA_VENDIDOS_RECIEN} productos más, del vendido más recientemente al más antiguo, sin límite de antigüedad; desempate por id ascendente. ` +
          "Solo se sugieren productos ACTIVO con stock mayor que 0, filtrados antes de cortar cada lista. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        responses: {
          "200": {
            description: "Sugerencias; cualquiera de las dos listas puede venir vacía",
            content: { "application/json": { schema: sugerenciasConsultadas } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/productos/catalogo": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar el catálogo de productos (paginado)",
        description:
          "Solo consulta; es independiente de `GET /api/productos` (el buscador del carrito). Por nombre ascendente e id. " +
          "`idCategoria` y `estado` se omiten, no se envían vacíos. Una página fuera de rango devuelve lista vacía con el total real. " +
          rolesConsultaCatalogo,
        parameters: parametrosCatalogo,
        responses: {
          "200": exitoInventario(
            "Página del catálogo; vacía si no hay coincidencias",
            respuestaInventario({
              productos: { type: "array", items: elementoCatalogo },
              paginacion: {
                type: "object",
                properties: {
                  pagina: { type: "integer", example: 1 },
                  cantidadPorPagina: { type: "integer", example: 20 },
                  totalRegistros: { type: "integer", example: 1 },
                  totalPaginas: { type: "integer", example: 1 },
                },
              },
            }),
          ),
          "400": falloInventario("Parámetros de consulta inválidos"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/productos/{idProducto}": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar un producto",
        description: `Con sus proveedores e imágenes, en cualquier estado. ${rolesConsultaCatalogo}`,
        parameters: [parametroIdProductoCatalogo],
        responses: {
          "200": exitoInventario("Producto", respuestaInventario({ producto: detalleProducto })),
          "400": falloInventario("`idProducto` inválido"),
          "404": falloInventario("`PRODUCTO_NO_ENCONTRADO`"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/categorias": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Listar las categorías de productos",
        description:
          "Dato de referencia, solo lectura. Todas las categorías (no tienen estado), por nombre. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE).",
        responses: {
          "200": exitoInventario(
            "Categorías",
            respuestaInventario({ categorias: { type: "array", items: categoriaInventario } }),
          ),
          ...respuestasProteccion,
        },
      },
    },
    "/api/marcas": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Listar las marcas activas",
        description: `Solo las ACTIVO, por nombre y sin paginar. ${rolesGestionInventario}`,
        responses: {
          "200": exitoInventario(
            "Marcas activas",
            respuestaInventario({ marcas: { type: "array", items: marcaInventario } }),
          ),
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar una marca",
        description:
          `Nombre de 1 a ${NOMBRE_MARCA_LONGITUD_MAXIMA} caracteres, único sin distinguir mayúsculas. Nace ACTIVO. ` +
          `No hay edición ni baja. ${rolesGestionInventario}`,
        requestBody: { required: true, content: { "application/json": { schema: cuerpoDatosMarca } } },
        responses: {
          "201": exitoInventario(
            "Marca registrada",
            respuestaInventario({ mensaje: { type: "string", example: "Marca registrada" }, marca: marcaInventario }),
          ),
          "400": falloInventario("Body inválido"),
          "409": falloInventario("`MARCA_DUPLICADA`"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/proveedores": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Listar proveedores (paginado)",
        description:
          "Por razón social ascendente, con sus rubros y marcas. Una página fuera de rango devuelve lista vacía. " +
          rolesGestionInventario,
        parameters: parametrosProveedores,
        responses: {
          "200": exitoInventario(
            "Página de proveedores",
            respuestaInventario({
              proveedores: { type: "array", items: proveedorResumido },
              paginacion: {
                type: "object",
                properties: {
                  pagina: { type: "integer", example: 1 },
                  cantidadPorPagina: { type: "integer", example: 20 },
                  totalRegistros: { type: "integer", example: 1 },
                  totalPaginas: { type: "integer", example: 1 },
                },
              },
            }),
          ),
          "400": falloInventario("Parámetros de consulta inválidos"),
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar un proveedor",
        description:
          "Nace ACTIVO. El proveedor y sus vínculos se guardan juntos o no se guarda nada. " +
          `Orden de evaluación: 400, razón social (409), categorías y marcas. ${rolesGestionInventario}`,
        requestBody: { required: true, content: { "application/json": { schema: cuerpoDatosProveedor } } },
        responses: {
          "201": exitoInventario("Proveedor registrado", proveedorGuardado),
          "400": falloInventario("Body inválido o `MARCA_INACTIVA`"),
          "404": falloInventario("`CATEGORIA_NO_ENCONTRADA` o `MARCA_NO_ENCONTRADA`; el mensaje dice cuál id falló"),
          "409": falloInventario("`RAZON_SOCIAL_DUPLICADA`"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/proveedores/{idProveedor}": {
      get: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar un proveedor",
        description: `Todos sus datos, en cualquier estado. ${rolesGestionInventario}`,
        parameters: [parametroIdProveedor],
        responses: {
          "200": exitoInventario("Proveedor", respuestaInventario({ proveedor: proveedorDetalle })),
          "400": falloInventario("`idProveedor` inválido"),
          "404": falloInventario("`PROVEEDOR_NO_ENCONTRADO`"),
          ...respuestasProteccion,
        },
      },
      put: {
        tags: ["Inventario"],
        security: [{ bearerAuth: [] }],
        summary: "Editar un proveedor",
        description:
          "Reemplaza los datos (`personaContacto` y `email` omitidos quedan nulos). Las listas omitidas no se tocan. " +
          `No cambia el estado y se puede editar un INACTIVO. Todo o nada. ${rolesGestionInventario}`,
        parameters: [parametroIdProveedor],
        requestBody: { required: true, content: { "application/json": { schema: cuerpoDatosProveedor } } },
        responses: {
          "200": exitoInventario("Proveedor actualizado", proveedorGuardado),
          "400": falloInventario("`idProveedor` o body inválidos, o `MARCA_INACTIVA`"),
          "404": falloInventario("`PROVEEDOR_NO_ENCONTRADO`, `CATEGORIA_NO_ENCONTRADA` o `MARCA_NO_ENCONTRADA`"),
          "409": falloInventario("`RAZON_SOCIAL_DUPLICADA`"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/proveedores/{idProveedor}/desactivacion": operacionEstadoProveedor(
      "Desactivar un proveedor",
      "PROVEEDOR_YA_INACTIVO",
    ),
    "/api/proveedores/{idProveedor}/reactivacion": operacionEstadoProveedor(
      "Reactivar un proveedor",
      "PROVEEDOR_YA_ACTIVO",
    ),
    "/api/medios-pago": {
      get: {
        tags: ["Caja"],
        security: [{ bearerAuth: [] }],
        summary: "Listar los medios de pago activos",
        description:
          "Devuelve solo medios con estado ACTIVO, ordenados por id ascendente, con su recargo y descuento porcentuales. " +
          "\"Fiado\" no es un medio de pago: es una venta sin pagos. Sin parámetros. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        responses: {
          "200": {
            description: "Medios de pago activos",
            content: { "application/json": { schema: mediosPagoListados } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/descuentos": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Listar el catálogo de descuentos",
        description: `Por nombre e id, sin paginar. ${rolesDescuentos}`,
        parameters: [parametroEstadoDescuento],
        responses: {
          "200": {
            description: "Descuentos que cumplen el filtro",
            content: { "application/json": { schema: descuentosListados } },
          },
          "400": falloDescuento("`estado` inválido"),
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar un descuento",
        description: `Nace ACTIVO; un \`estado\` en el body se ignora. ${rolesDescuentos}`,
        requestBody: { required: true, content: { "application/json": { schema: cuerpoDatosDescuento } } },
        responses: {
          "201": {
            description: "Descuento registrado",
            content: { "application/json": { schema: descuentoGuardado("Descuento registrado") } },
          },
          "400": falloDescuento("Body inválido"),
          "409": falloDescuento("`DESCUENTO_DUPLICADO`"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/descuentos/{idDescuento}": {
      patch: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Editar, dar de baja o reactivar un descuento",
        description:
          "Solo cambia lo que llega; hace falta al menos un campo. Pedir el estado que ya tiene responde 200. " +
          `No existe el borrado y no se modifica ninguna venta. ${rolesDescuentos}`,
        parameters: [parametroIdDescuento],
        requestBody: { required: true, content: { "application/json": { schema: cuerpoCambiosDescuento } } },
        responses: {
          "200": {
            description: "Descuento actualizado",
            content: { "application/json": { schema: descuentoGuardado("Descuento actualizado") } },
          },
          "400": falloDescuento("`idDescuento` o body inválido"),
          "404": falloDescuento("`DESCUENTO_NO_ENCONTRADO`"),
          "409": falloDescuento("`DESCUENTO_DUPLICADO`"),
          ...respuestasProteccion,
        },
      },
    },
    "/api/ventas": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar el historial de ventas (paginado, con filtros)",
        description:
          "Alimenta la grilla del historial. Orden: fecha de la venta descendente con desempate por id descendente; " +
          "con `estadoEntrega=PENDIENTE`, `fechaEntrega` y `horaEntregaDesde` ascendentes (nulos al final) con desempate por id; " +
          "con `estadoEntrega=ENTREGADO`, `fechaEntrega` y `horaEntregaDesde` descendentes (nulos al final) con desempate por id descendente. " +
          "Los filtros son opcionales y se combinan con AND (fechas, producto, estado, origen, modalidad y estado de entrega, fecha de entrega, tipo de envío, texto del envío (destinatario o dirección), medio de pago, nombre del deudor y comprobante). " +
          "`fechaEntregaDesde`, `fechaEntregaHasta`, `tipoEnvio` y `textoEnvio` limitan a envíos no anulados, igual que `estadoEntrega`. " +
          "Cada venta trae `tipoEnvio`, `fechaEntrega`, `horaEntregaDesde`, `horaEntregaHasta` y `fechaHoraEntregado`, nulos con retiro; " +
          "la dirección, el destinatario, el teléfono y las notas del envío no se devuelven aquí salvo con `incluirDatosEnvio=true` (ver ese parámetro). " +
          "Una página fuera de rango devuelve 200 con lista vacía. " +
          "Cada venta trae `fechaHoraLimiteModificacion`, `cantidadCambiosActivos` y `deudor` (id y nombre; nulo si es de contado o anterior al vínculo con deudores), y la raíz `fechaHoraServidor`. " +
          "`clienteReferencia` es obsoleto y solo lectura: las ventas anteriores lo conservan. " +
          "Cada venta trae además `productos` (hasta 2 renglones) y `cantidadProductos` (total de renglones). " +
          "Cada venta trae `esFiado` (tiene deudor, `clienteReferencia` o algún renglón de cobro de cualquier estado), y `montoPagado` y `montoFaltante` " +
          "(lo cobrado, contando solo los cobros ACTIVOS, y lo que falta; nulos si no es un fiado o está ANULADA). " +
          "El detalle completo y los pagos están en `GET /api/ventas/{idVenta}`. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: parametrosHistorial,
        responses: {
          "200": {
            description: "Página del historial con sus metadatos de paginación",
            content: { "application/json": { schema: historialConsultado } },
          },
          "400": {
            description:
              "Parámetros de consulta inválidos (formato, rango, fecha inexistente, rango de fechas invertido (`fechaDesde`/`fechaHasta` o `fechaEntregaDesde`/`fechaEntregaHasta`), `tipoEnvio` fuera de PROPIO/UBER/SIN_DEFINIR, `textoEnvio` más largo que su máximo o con carácter nulo, `origen` fuera de MOSTRADOR/DIGITAL, `modalidadEntrega` fuera de RETIRO/ENVIO, " +
              "`estadoEntrega` fuera de PENDIENTE/ENTREGADO, `incluirDatosEnvio` distinto de `true` o sin `modalidadEntrega=ENVIO` ni `estadoEntrega`, " +
              "`medioPago` que no es un id positivo ni `MIXTO` en mayúsculas, o `textoCliente` (nombre del deudor) / `numeroComprobante` más largos que su máximo)",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar una venta (cobrada o fiado)",
        description:
          "Con `pagos` vacío la venta queda `PENDIENTE_PAGO` (fiado) y exige `idDeudor` (400 si falta). " +
          "En una venta de contado (`pagos` no vacío) `idDeudor` no se admite (400). Un deudor inexistente da 404 con `codigo` `DEUDOR_NO_ENCONTRADO`, " +
          "sin descontar stock ni crear nada. La respuesta trae `deudor` con sus cuatro datos, o `null` en contado. " +
          "`fechaEstimadaPago` (`AAAA-MM-DD`) es opcional, solo informativa y solo se admite en un fiado: nula u omitida equivale a \"sin fecha\", " +
          "en contado con fecha no nula es 400, una fecha anterior a hoy en hora de Argentina es 400 (hoy sí vale) y con formato inválido o inexistente (`2026-13-45`) es 400; " +
          "se guarda sin hora y la respuesta la devuelve tal como quedó guardada (`null` si no hay). " +
          "`clienteReferencia` ya no forma parte del contrato: si llega se descarta sin error y no se guarda. " +
          "`direccionEnvio` (1 a 200 caracteres) es obligatoria con `modalidadEntrega` ENVIO y no se admite con RETIRO; la respuesta la devuelve tal como quedó guardada (`null` con retiro) " +
          "y `GET /api/ventas/{idVenta}` también. En el historial solo va con `incluirDatosEnvio=true` y no se repite en los mensajes de error (dato personal). " +
          "`destinatarioEnvio` (1 a 100 caracteres, quien recibe el pedido) es obligatorio con ENVIO y no se admite con RETIRO; se devuelve igual que la dirección (`null` con retiro) y con el mismo trato. " +
          "`fechaEntrega` (`AAAA-MM-DD`) es obligatoria con ENVIO y no puede ser anterior a hoy en hora de Argentina; `horaEntregaDesde` y `horaEntregaHasta` (`HH:MM`) son opcionales " +
          "y `desde` no puede ser posterior a `hasta`. Con RETIRO no se admite ninguno de los tres. La respuesta los devuelve tal como quedaron guardados (`null` si no hay). " +
          "`tipoEnvio` (PROPIO o UBER), `telefonoEnvio` (mismo formato que el de un deudor) y `notasEnvio` (1 a 200 caracteres) son opcionales con ENVIO y no se admiten con RETIRO; " +
          "omitidos equivalen a nulos y la respuesta los devuelve tal como quedaron guardados. El teléfono y las notas son datos personales: en el historial solo van con `incluirDatosEnvio=true` y no se repiten en los mensajes de error. " +
          "Descuenta stock y congela precio y costo de cada ítem. Los cobros se asocian a la última caja abierta. " +
          "Toda venta, cobrada o fiado, devuelve su `numeroComprobante` (ticket de pago o ticket de deuda). " +
          "El vendedor es el usuario del token: un `idUsuario` en el body se ignora sin error. " +
          "`motivoDescuento` (1 a 200 caracteres) es obligatorio si `descuentoManual` es mayor que 0 y no se admite sin descuento; aplica a venta inmediata y a fiado. " +
          "`idDescuento` (opcional) aplica un descuento del catálogo: excluye `descuentoManual` mayor que 0 y `motivoDescuento`. " +
          "El importe es subtotal bruto × porcentaje / 100 redondeado a centavos (la mitad hacia arriba); se guarda como `descuentoManual` y el nombre del descuento como `motivoDescuento`. " +
          "El recargo o descuento del medio de pago se aplica sobre lo que queda, y las porciones base de `pagos` deben sumar exactamente eso. " +
          "`pagos[].montoRecibido` es opcional y solo se admite en un medio EFECTIVO, mayor o igual al monto final de esa línea; " +
          "el servidor calcula el vuelto (solo registro: la caja suma siempre el monto final). Sin `montoRecibido`, recibido y vuelto quedan nulos. " +
          `El monto recibido admite hasta ${MONTO_RECIBIDO_MAXIMO} y 2 decimales. La respuesta incluye \`pagos\` con recibido y vuelto (vacío en un fiado).`,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // Derivado de Zod con `io: "input"` (lo que el cliente envía, no el resultado ya transformado); ver `cuerpoAltaVenta`
              schema: cuerpoAltaVenta,
            },
          },
        },
        responses: {
          "201": {
            description: "Venta registrada",
            content: { "application/json": { schema: ventaRegistrada } },
          },
          "400": {
            description:
              "Body inválido o regla de negocio incumplida (stock, montos, producto inactivo, descuento sin motivo o motivo sin descuento, " +
              "fiado sin `idDeudor`, venta de contado con `idDeudor` o con `fechaEstimadaPago` no nula, `fechaEstimadaPago` con formato inválido o anterior a hoy, " +
              "envío sin `direccionEnvio`, retiro con `direccionEnvio` o dirección vacía o de más de 200 caracteres, " +
              "envío sin `destinatarioEnvio`, retiro con `destinatarioEnvio` o destinatario vacío o de más de 100 caracteres, " +
              "envío sin `fechaEntrega`, `fechaEntrega` mal formada, inexistente o anterior a hoy, hora que no sea `HH:MM`, " +
              "`horaEntregaDesde` posterior a `horaEntregaHasta`, retiro con fecha u horario de entrega, " +
              "`tipoEnvio` fuera de PROPIO/UBER, `telefonoEnvio` mal formado, `notasEnvio` vacía o de más de 200 caracteres, retiro con tipo, teléfono o notas de envío, " +
              "`montoRecibido` menor al monto final o en un medio que no es efectivo, " +
              "`idDescuento` junto con descuento manual o motivo, descuento del catálogo inactivo (`codigo` `DESCUENTO_INACTIVO`) " +
              "o con un importe mayor o igual al subtotal o mayor al máximo admitido)",
            content: {
              "application/json": {
                schema: {
                  anyOf: [errorValidacion, errorNegocio, crearEsquemaErrorConCodigo("DESCUENTO_INACTIVO", "El descuento 3 está inactivo")],
                },
              },
            },
          },
          "404": {
            description:
              "Usuario, deudor (`codigo` `DEUDOR_NO_ENCONTRADO`), descuento (`codigo` `DESCUENTO_NO_ENCONTRADO`), producto o medio " +
              "de pago inexistente. Solo el del deudor y el del descuento traen `codigo`",
            content: {
              "application/json": {
                schema: {
                  anyOf: [errorNegocio, deudorInexistente, crearEsquemaErrorConCodigo("DESCUENTO_NO_ENCONTRADO", "El descuento 99 no existe")],
                },
              },
            },
          },
          "409": {
            description: "No hay una caja abierta",
            content: { "application/json": { schema: errorNegocio } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/ventas/envios/resumen": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Resumen de envíos: pendientes, atrasados, para hoy, para mañana y entregados",
        description:
          "Cuenta los envíos (`modalidadEntrega` ENVIO) no anulados con UNA sola consulta a la base; no pagina ni devuelve filas ni datos personales. " +
          "`pendientes` son los envíos sin marca de entrega (incluidos los anteriores que no tienen `fechaEntrega`); `atrasados`, `paraHoy` y `paraManana` son " +
          "pendientes con `fechaEntrega` anterior a hoy, igual a hoy e igual a mañana (los sin `fechaEntrega` no cuentan en esos tres); `entregados` son los que tienen marca. " +
          "\"Hoy\" es el de Argentina (UTC-3). Con `tipoEnvio` cuenta solo ese tipo (`SIN_DEFINIR` = sin tipo cargado). " +
          "Los números coinciden con `GET /api/ventas` filtrado con `estadoEntrega`. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE, los mismos del historial); no exige caja abierta.",
        parameters: [parametroTipoEnvioResumen],
        responses: {
          "200": {
            description: "Conteos de envíos",
            content: { "application/json": { schema: resumenEnviosConsultado } },
          },
          "400": {
            description: "`tipoEnvio` fuera de PROPIO/UBER/SIN_DEFINIR, vacío o repetido",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/ventas/{idVenta}": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar una venta (detalle del comprobante)",
        description:
          "Detalle de una venta con sus ítems y pagos, en cualquier estado (incluida ANULADA). " +
          "Los importes salen tal como se guardaron: precio unitario y porcentaje aplicado de ese momento. " +
          "El tipo de comprobante se deduce de `estado`. No devuelve el costo congelado. " +
          "Devuelve `motivoDescuento` (nivel venta) y, en cada pago, `montoRecibido` y `vuelto`; son nulos en ventas anteriores o cuando no aplican. " +
          "Devuelve `deudor` con sus cuatro datos, nulo en una venta de contado y en las anteriores al vínculo con deudores " +
          "(que conservan `clienteReferencia`, obsoleto y solo lectura). " +
          "Devuelve `direccionEnvio`, nula con retiro y en las ventas anteriores a que se registrara (el historial solo la trae con `incluirDatosEnvio=true`). " +
          "Devuelve `destinatarioEnvio`, nulo con retiro y, a veces, en las ventas anteriores a que se exigiera (el historial solo lo trae con `incluirDatosEnvio=true`). " +
          "Devuelve `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta`, nulos con retiro y en las ventas anteriores; las horas también si no se indicaron (el historial también los trae). " +
          "Devuelve `tipoEnvio` y `fechaHoraEntregado` (también en el historial), y `telefonoEnvio` y `notasEnvio` (el historial solo los trae con `incluirDatosEnvio=true`): los cuatro nulos con retiro o si no hay dato. " +
          "Devuelve `anulacion` (fecha, motivo y usuario que anuló), nula si la venta no está ANULADA o se anuló antes de que se registrara la auditoría. " +
          "Devuelve `esFiado`, `montoPagado` y `montoFaltante` (mismo criterio que el historial) y `pagosFiado`: los cobros del fiado, activos y anulados, " +
          "con su recibo, sus medios y su auditoría de anulación (vacío si no es un fiado; una línea sintética sin recibo si se liquidó con Liquidar Fiado). " +
          "Devuelve `fechaHoraServidor` en la raíz, `venta.fechaHoraLimiteModificacion` (nula si está ANULADA) y, por ítem, `cantidadYaDevuelta` y `cantidadDevolvible` (vendida menos ya devuelta, sin pasar de 0). " +
          "`cantidadYaDevuelta` suma los documentos ACTIVOS de la venta, incluidas las devoluciones con renglones (todos sus renglones). " +
          "Solo lectura: no modifica stock, caja ni estado. Cualquier rol autorizado ve cualquier venta " +
          "(VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: [parametroIdVenta],
        responses: {
          "200": {
            description: "Detalle de la venta",
            content: { "application/json": { schema: ventaConsultada } },
          },
          "400": {
            description: "`idVenta` inválido (no es un entero positivo)",
            content: { "application/json": { schema: errorValidacionConsultaVenta } },
          },
          "404": {
            description: "La venta no existe",
            content: { "application/json": { schema: ventaInexistente } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/ventas/{idVenta}/entrega": {
      patch: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Marcar un envío como entregado o quitar la marca",
        description:
          "Con `entregado` en `true` guarda la fecha, la hora y el usuario del token; repetirlo conserva la marca original. " +
          "Con `false` borra las dos. La fecha la pone el servidor y un `idUsuario` en el body se ignora. " +
          "No depende de la caja, del estado de cobro (un fiado se puede marcar) ni de la ventana de anulación. " +
          "Solo para ventas con envío y no anuladas. Anular la venta después no borra la marca. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: [parametroIdVenta],
        requestBody: {
          required: true,
          content: { "application/json": { schema: esquemaMarcaEntregaCuerpo } },
        },
        responses: {
          "200": {
            description: "Marca guardada o quitada; `fechaHoraEntregado` es lo que quedó guardado",
            content: { "application/json": { schema: entregaMarcada } },
          },
          "400": {
            description: "`idVenta` inválido, o body sin `entregado` o con un valor que no es `true` ni `false`",
            content: { "application/json": { schema: errorValidacionMarcaEntrega } },
          },
          "404": {
            description: "La venta no existe",
            content: { "application/json": { schema: ventaInexistente } },
          },
          "409": {
            description: "La venta es con retiro (`codigo` `VENTA_SIN_ENVIO`) o está anulada (`codigo` `VENTA_ANULADA`)",
            content: { "application/json": { schema: conflictoMarcaEntrega } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/ventas/{idVenta}/cobro": {
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Liquidar un fiado (cobro)",
        description:
          "Cobra por completo una venta en estado `PENDIENTE_PAGO`, sin límite de tiempo. El front no envía el total ni el vuelto: " +
          "el servidor calcula el importe adeudado (subtotal bruto menos descuento manual) y aplica a cada porción base " +
          "el recargo o descuento VIGENTE HOY de su medio. Las porciones base de `pagos` deben sumar exactamente ese importe. " +
          "`montoRecibido` es opcional y solo se admite en un medio EFECTIVO: debe ser mayor o igual al monto final de esa línea " +
          "y el servidor calcula el vuelto. El ingreso a caja es siempre el monto final, nunca el recibido, y se asienta en la " +
          "última caja abierta (la del día en curso, no la del día del fiado). La venta pasa a `COMPLETADA`, registra la fecha de " +
          "pago, su `montoTotal` pasa a ser la suma de los montos finales y conserva el mismo `numeroComprobante`. " +
          "Un fiado no puede cobrarse dos veces: ante cobros simultáneos, uno responde 409. " +
          `El monto recibido admite hasta ${MONTO_RECIBIDO_MAXIMO} y 2 decimales.`,
        parameters: [parametroIdVenta],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(liquidarFiadoSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "200": {
            description: "Fiado cobrado: la venta queda COMPLETADA",
            content: { "application/json": { schema: fiadoCobrado } },
          },
          "400": {
            description:
              "`idVenta` o body inválido, o regla de negocio incumplida (suma de pagos que no cuadra, " +
              "`montoRecibido` menor al monto final o en un medio que no es efectivo, medio de pago inactivo)",
            content: {
              "application/json": {
                schema: { oneOf: [errorValidacionConsultaVenta, errorValidacionCobroFiado, errorNegocio] },
              },
            },
          },
          "404": {
            description: "La venta o un medio de pago no existe",
            content: { "application/json": { schema: ventaInexistente } },
          },
          "409": {
            description:
              "La venta no está PENDIENTE_PAGO, no hay una caja abierta, se detectó un doble cobro, o el fiado tiene cobros de deudor " +
              "`ACTIVOS` (`FIADO_CON_COBROS`: un fiado con cobros parciales se salda desde su cuenta corriente, no se liquida por " +
              "completo; los cobros anulados no cuentan)",
            content: {
              "application/json": {
                schema: { oneOf: [errorNegocio, fiadoConCobros] },
                examples: {
                  "Fiado con cobros": {
                    value: {
                      exito: false,
                      mensaje: "El fiado 12 ya tiene cobros registrados: no se puede cobrar por completo",
                      codigo: "FIADO_CON_COBROS",
                    },
                  },
                },
              },
            },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/ventas/{idVenta}/anulacion": {
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Anular una venta (baja)",
        description:
          "Anula una venta `COMPLETADA` o `PENDIENTE_PAGO` dentro de una ventana de 15 minutos, con el reloj del servidor. " +
          "La ventana corre desde `fechaHoraPago` (o `fechaHora` si es nula) cuando la venta tiene pagos (contado o Liquidar Fiado), " +
          "y desde `fechaHora` cuando no los tiene (fiado pendiente o completado por cobros de deudor). Es la misma regla que informa " +
          "`fechaHoraLimiteModificacion`. " +
          "Es una baja lógica y **todo o nada**: la venta pasa a `ANULADA` y no se borra ni se edita ningún pago. Repone el stock de cada " +
          "ítem (la misma cantidad vendida al mismo producto) en la misma transacción. " +
          "**Fiado con cobros:** se revierte solo lo que cada cobro le aplicó a ESTA venta. Lo aplicado queda anulado con origen `VENTA`; " +
          "un cobro que pagó además otras ventas sigue `ACTIVO` por lo restante, y uno que solo pagaba esta pasa a `ANULADO`. " +
          "Lo revertido de cada medio de pago queda registrado aparte y se informa en `cobrosRevertidos` (siempre presente, `[]` si no " +
          "había cobros). " +
          "**Caja:** la de cada cobro que se revierte tiene que estar abierta (409 `CAJA_DEL_COBRO_CERRADA`, aunque haya otra abierta). " +
          "Una venta con pagos exige además alguna caja abierta (409 si no hay); un fiado sin cobros solo repone stock. " +
          "El body exige `motivo` (texto de 1 a 200 caracteres, recortado; no admite el carácter nulo). " +
          "La anulación deja auditoría en la misma operación que cambia el estado: quién (el usuario del token, no el vendedor original), " +
          "cuándo (reloj del servidor) y por qué; un `idUsuario` en el body se ignora. La respuesta trae `anulacion` con la fecha y el motivo, " +
          "y `GET /api/ventas/{idVenta}` la devuelve completa, con el usuario (nula en una venta no anulada o anulada antes de que se registrara). " +
          "Una venta `ANULADA` no se puede anular de nuevo (la auditoría original no se modifica) ni cobrar (409). " +
          "Una venta con al menos un cambio de mercadería `ACTIVO` vinculado no se puede anular (409 `VENTA_CON_CAMBIOS`, sin modificar la venta ni el stock): " +
          "primero hay que anular esas devoluciones: las devoluciones con renglones (`POST /api/devoluciones`) con `POST /api/devoluciones/{idCambio}/anulacion` " +
          "y los cambios y reembolsos anteriores con `POST /api/cambios-mercaderia/{idCambio}/anulacion`. Los cambios `ANULADO` no bloquean. " +
          "**Concurrencia:** se bloquea la venta y después sus cobros. Si otra operación la cambió antes, o la espera no terminó, " +
          "responde 409 sin guardar nada. Anular a la vez la venta y uno de sus cobros no siempre da 409: la que llega segunda actúa " +
          "sobre lo que quedó. " +
          "Orden de evaluación: 400, 404, 409 (ya anulada), 403 (`PLAZO_VENCIDO`), 409 (con devoluciones activas: `VENTA_CON_CAMBIOS`), " +
          "409 (caja de un cobro cerrada: `CAJA_DEL_COBRO_CERRADA`), 409 (sin caja abierta).",
        parameters: [parametroIdVenta],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(anularVentaCuerpoSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "200": {
            description: "Venta anulada, cobros revertidos, stock repuesto y auditoría registrada",
            content: { "application/json": { schema: ventaAnulada } },
          },
          "400": {
            description:
              "`idVenta` inválido, o `motivo` ausente, vacío, solo espacios, que no es texto, con el carácter nulo o de más de 200 caracteres " +
              "(se valida antes de consultar la venta)",
            content: {
              "application/json": { schema: { oneOf: [errorValidacionConsultaVenta, errorValidacionAnulacionVenta] } },
            },
          },
          "401": respuestasProteccion["401"],
          "403": {
            description:
              "Pasaron más de 15 minutos desde el pago (venta con pagos) o desde la venta (sin pagos): " +
              "`codigo` `PLAZO_VENCIDO`. " +
              "También responde 403, con otro mensaje y sin `codigo`, si el rol del usuario no está permitido",
            content: { "application/json": { schema: plazoVencidoVenta } },
          },
          "404": {
            description: "La venta no existe",
            content: { "application/json": { schema: ventaInexistente } },
          },
          "409": {
            description:
              "No se guardó nada. La venta ya está ANULADA; cambió de estado mientras se procesaba; había otra operación en curso " +
              "(reintentar); tiene devoluciones activas (`VENTA_CON_CAMBIOS`: anular primero los cambios); la caja de uno de sus cobros " +
              "está cerrada (`CAJA_DEL_COBRO_CERRADA`); o tiene pagos y no hay ninguna caja abierta. Las dos últimas condiciones y la " +
              "de devoluciones se evalúan después del plazo de 15 minutos",
            content: {
              "application/json": {
                // `anyOf` y no `oneOf`: un error con `codigo` cumple además el esquema genérico, que no lo prohíbe
                schema: { anyOf: [errorNegocio, ventaConCambios, cajaDelCobroCerradaVenta] },
                examples: {
                  "Venta con devoluciones activas": {
                    value: {
                      exito: false,
                      mensaje: "La venta 42 tiene devoluciones activas: anule primero las devoluciones y vuelva a intentar",
                      codigo: "VENTA_CON_CAMBIOS",
                    },
                  },
                  "Caja del cobro cerrada": {
                    value: {
                      exito: false,
                      mensaje: "La caja del cobro 9 ya está cerrada: no se puede anular",
                      codigo: "CAJA_DEL_COBRO_CERRADA",
                    },
                  },
                  "Sin caja abierta": {
                    value: { exito: false, mensaje: "No hay una caja abierta para anular una venta con cobro" },
                  },
                  "Ya anulada": { value: { exito: false, mensaje: "La venta 42 ya está anulada" } },
                  "Cambió de estado": {
                    value: { exito: false, mensaje: "La venta 42 cambió de estado o venció el plazo mientras se procesaba" },
                  },
                  "Operación en curso": {
                    value: {
                      exito: false,
                      mensaje:
                        "No se pudo anular la venta 42 porque había otra operación en curso. No se guardó nada: volvé a intentar",
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/cambios-mercaderia": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar el historial de cambios de mercadería (paginado, con filtros)",
        description:
          "Alimenta la grilla del historial de cambios. Orden fijo: fecha descendente con desempate por id descendente. " +
          "Incluye los reembolsos (`tipo` `REEMBOLSO`), con los datos del producto entregado en nulo. " +
          "**No incluye las devoluciones con renglones** (las que crea `POST /api/devoluciones`): se consultan en `GET /api/devoluciones`; " +
          "la paginación y los totales no las cuentan. " +
          "Los filtros son opcionales y se combinan con AND. Una página fuera de rango devuelve 200 con lista vacía. " +
          "Los nombres de producto y de medio de pago son los vigentes. No incluye precios unitarios ni costos. " +
          "`fechaHoraLimiteModificacion` es la fecha del cambio más la ventana de anulación (15 minutos) y es nulo en los anulados; " +
          "la raíz trae `fechaHoraServidor` para evaluar esa ventana con la hora del servidor. " +
          "`cantidadStockIngresado` solo se informa en una bolsa abierta (kilos que ingresaron al granel). " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: parametrosHistorialCambios,
        responses: {
          "200": {
            description: "Página del historial de cambios con sus metadatos de paginación",
            content: { "application/json": { schema: historialCambiosConsultado } },
          },
          "400": {
            description: "Parámetros de consulta inválidos (formato, rango, fecha inexistente o rango de fechas invertido)",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar un cambio de mercadería posventa",
        description:
          "Un artículo entra (`idProductoDevuelto`) y otro sale (`idProductoEntregado`). Con `idVentaOriginal` el cambio queda vinculado a un ticket; sin él es un cambio aislado. " +
          "Ingresa el stock del devuelto, descuenta el del entregado y registra el cambio en una única transacción. " +
          "El usuario es el del token: un `idUsuario` en el body se ignora sin error. " +
          "La respuesta trae el mismo cambio completo que el detalle: con ticket vinculado, `ventaVinculada` incluye los datos de envío de esa venta (`modalidadEntrega`, `direccionEnvio`, `destinatarioEnvio`, `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta`). " +
          `Las cantidades admiten hasta 3 decimales y no pueden superar ${CANTIDAD_MAXIMA}; un producto por unidad exige cantidad entera. ` +
          `**Motivo:** \`motivoCambio\` es obligatorio: texto de 1 a ${MOTIVO_CAMBIO_LONGITUD_MAXIMA} caracteres tras recortar los espacios de los extremos (el front arma el texto a partir del motivo elegido). ` +
          "**Bolsa abierta (`esBolsaAbierta`):** solo si el devuelto es por unidad y tiene un producto a granel activo asociado y un peso unitario cargado " +
          "(`permiteBolsaAbierta` en `GET /api/productos`). `cantidadDevuelta` son bolsas enteras y `pesoDevuelto` (opcional, solo con bolsa abierta; con `esBolsaAbierta` falso es 400) son los kilos que se devuelven en total: " +
          "debe ser mayor que 0 y no superar el peso nominal (peso unitario × `cantidadDevuelta`); sin él se usa el peso nominal. " +
          "El granel recibe esos kilos y `cantidadStockIngresado` los guarda. Con bolsa cerrada ingresa el mismo producto y `cantidadStockIngresado` = `cantidadDevuelta`. " +
          "**Precios y crédito:** el devuelto con ticket vale lo que se pagó por él (el precio del detalle, sin prorratear el descuento manual de la venta); " +
          "sin ticket y el entregado, el precio vigente. El crédito de una bolsa abierta es el precio de la BOLSA (nunca el del granel) por la fracción devuelta: " +
          "`precio de la bolsa × (pesoDevuelto ÷ peso unitario)`, con Decimal exacto y un solo redondeo a 2 decimales (la mitad hacia arriba). " +
          "Ejemplo: bolsa de 15 kg a 60000 que vuelve con 14,5 kg → crédito 58000; si el cliente se lleva otra de 60000, el saldo es 2000. " +
          "**Saldo:** entregado menos devuelto, calculado por el servidor. " +
          "Negativo es 400 (un cambio no devuelve dinero; para eso está `POST /api/cambios-mercaderia/reembolsos`); 0 deja `idMedioPago`, `montoRecibido` y vuelto nulos e ignora los del body; mayor a 0 exige `idMedioPago` de un medio activo, " +
          "sin recargo ni descuento. **Efectivo:** `montoRecibido` solo se admite con un medio en efectivo y saldo mayor que 0 (con otro medio es 400) y debe ser mayor o igual al saldo; " +
          "el servidor calcula el `vuelto` (recibido − saldo). Mismas reglas y mensajes que el cobro de una venta. El `vuelto` no viaja en el body. " +
          "El ingreso queda en la última caja abierta (`idCaja` + `saldoResultante`); no se modifica el saldo de la caja. " +
          "**Ticket vinculado:** la venta debe estar `COMPLETADA` (409 si está `ANULADA` o `PENDIENTE_PAGO`), el producto devuelto debe figurar en sus detalles (400) " +
          "y la cantidad no puede superar lo vendido menos lo ya devuelto en cambios activos de ese ticket (409). No hay límite de tiempo para dar de alta un cambio sobre un ticket viejo. " +
          "No emite comprobante. " +
          "**Simultaneidad con ticket:** los cambios y la anulación de una misma venta se procesan de a uno. Un segundo cambio ve lo que devolvió el primero " +
          "(409 `CANTIDAD_EXCEDE_VENTA` si ya no alcanza) y, si la venta se anuló antes, responde 409 `VENTA_NO_VINCULABLE`. " +
          "**Respuesta:** `cambio` trae el mismo contenido que `GET /api/cambios-mercaderia/{idCambio}` (releído dentro de la misma transacción) más los campos planos que el alta ya devolvía, y `fechaHoraServidor` en la raíz. " +
          "**Errores:** todos traen `codigo`, legible por máquina (`DATOS_INVALIDOS`, `SALDO_NEGATIVO`, `VENTA_NO_ENCONTRADA`, `VENTA_NO_VINCULABLE`, `CANTIDAD_EXCEDE_VENTA`, `SIN_CAJA_ABIERTA`, `STOCK_INSUFICIENTE`); " +
          "producto o medio de pago inexistente es 404 con `DATOS_INVALIDOS`. " +
          "Orden de evaluación: 400 (formato), 404 (producto devuelto, entregado, venta), 400 (entregado inactivo, cantidades, bolsa abierta y peso), " +
          "ticket (409 estado, 400 producto ausente, 409 cantidad), saldo, medio de pago y efectivo (400, 404), 409 (sin caja abierta), 409 (stock insuficiente del entregado). " +
          "Ante cualquier fallo no queda nada escrito.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(registrarCambioSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "201": {
            description: "Cambio registrado",
            content: { "application/json": { schema: cambioRegistrado } },
          },
          "400": {
            description:
              "Body inválido (incluidos `motivoCambio` ausente o vacío y `pesoDevuelto` sin bolsa abierta), o regla de negocio incumplida: entregado inactivo, cantidad con decimales en un producto por unidad, " +
              "bolsa abierta no admitida, peso devuelto mayor al nominal, producto devuelto ausente en el ticket, saldo negativo (`SALDO_NEGATIVO`), saldo mayor a 0 sin medio de pago o con medio inactivo, " +
              "monto recibido con un medio que no es efectivo o menor al saldo",
            content: { "application/json": { schema: { oneOf: [errorValidacionCambio, errorNegocioCambio] } } },
          },
          "404": {
            description: "Producto devuelto, producto entregado o medio de pago inexistente (`DATOS_INVALIDOS`), o venta vinculada inexistente (`VENTA_NO_ENCONTRADA`)",
            content: { "application/json": { schema: errorNegocioCambio } },
          },
          "409": {
            description:
              "Venta vinculada anulada o pendiente de pago (`VENTA_NO_VINCULABLE`), cantidad a devolver mayor a la disponible del ticket (`CANTIDAD_EXCEDE_VENTA`), " +
              "no hay una caja abierta (`SIN_CAJA_ABIERTA`) o stock insuficiente del producto entregado (`STOCK_INSUFICIENTE`)",
            content: { "application/json": { schema: errorNegocioCambio } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cambios-mercaderia/reembolsos": {
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar una devolución con reembolso del dinero",
        description:
          "El cliente devuelve un producto de una venta, no se lleva nada y recibe el dinero. En una transacción ingresa el stock devuelto " +
          "(no descuenta ningún producto) y crea el registro en la última caja abierta (`idCaja` + `montoReembolsado`); no modifica el saldo de la caja. " +
          "El usuario es el del token. No viajan el monto ni el producto entregado: si llegan se descartan sin error. " +
          "**Entrada:** `idVentaOriginal` e `idMedioPago` son obligatorios (cualquier medio activo, aunque no sea el de la venta; su recargo o descuento no se aplica); " +
          "`motivoCambio` es obligatorio; `cantidadDevuelta`, `esBolsaAbierta` y `pesoDevuelto` funcionan como en el cambio. " +
          "**Venta:** debe estar `COMPLETADA` y no haber sido fiada (409 `VENTA_NO_VINCULABLE` si está anulada, pendiente de pago o fue fiada; " +
          "es fiada si tiene deudor, `clienteReferencia` o cobros de deudor). El producto debe figurar en sus detalles (400) y la cantidad no puede superar " +
          "lo vendido menos lo ya devuelto en cambios y reembolsos activos (409 `CANTIDAD_EXCEDE_VENTA`). Sin plazo para devolver. " +
          "**Monto:** `pagado × (subtotal del producto ÷ subtotal de la venta) × (unidades devueltas ÷ unidades vendidas)`, donde `pagado` es la suma de los " +
          "montos finales de los pagos (incluye descuento manual y recargo o descuento del medio). Con bolsa abierta las unidades son `peso devuelto ÷ peso unitario`. " +
          "Un solo redondeo a 2 decimales. La suma de reembolsos activos de una venta nunca supera lo pagado; si no queda nada, 409 `SIN_MONTO_REEMBOLSABLE`. " +
          "Ejemplo: dos productos de 5000 pagados 9000, devolver uno reembolsa 4500. " +
          "**Después:** cuenta como cantidad ya devuelta del ticket y bloquea la anulación de la venta. Se anula con `POST /api/cambios-mercaderia/{idCambio}/anulacion` " +
          "(15 minutos, motivo y caja abierta). " +
          "Orden de evaluación: 400 (formato), 404 (producto, venta), 400 (cantidad, bolsa abierta y peso), 409 (estado de la venta, fiada), 400 (producto ausente), " +
          "409 (cantidad, monto), medio de pago (404, 400), 409 (sin caja abierta). Ante cualquier fallo no queda nada escrito. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE).",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(registrarReembolsoSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "201": {
            description: "Reembolso registrado. `cambio` tiene la forma del alta de un cambio, con `tipo` REEMBOLSO y lo entregado en nulo",
            content: { "application/json": { schema: reembolsoRegistrado } },
          },
          "400": {
            description:
              "Body inválido (incluidos `idVentaOriginal`, `idMedioPago` o `motivoCambio` ausentes), cantidad con decimales en un producto por unidad, " +
              "bolsa abierta no admitida, peso mayor al nominal, producto ausente en el ticket o medio de pago inactivo (`DATOS_INVALIDOS`)",
            content: { "application/json": { schema: { oneOf: [errorValidacionReembolso, errorNegocioCambio] } } },
          },
          "404": {
            description: "Producto o medio de pago inexistente (`DATOS_INVALIDOS`), o venta inexistente (`VENTA_NO_ENCONTRADA`)",
            content: { "application/json": { schema: errorNegocioCambio } },
          },
          "409": {
            description:
              "Venta anulada, pendiente de pago o fiada (`VENTA_NO_VINCULABLE`), cantidad mayor a la disponible (`CANTIDAD_EXCEDE_VENTA`), " +
              "sin monto para devolver (`SIN_MONTO_REEMBOLSABLE`) o sin caja abierta (`SIN_CAJA_ABIERTA`)",
            content: { "application/json": { schema: errorNegocioCambio } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/devoluciones": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar el historial de devoluciones con renglones (paginado, con filtros)",
        description:
          "Alimenta la grilla del historial de devoluciones. Orden fijo: fecha descendente con desempate por id descendente. " +
          "Incluye TODOS los documentos: los de `POST /api/devoluciones` y los de cambios y reembolsos anteriores (estos últimos a través de los renglones que rellenó la migración). " +
          "Cada fila trae el `tipo` (`CAMBIO`, `REEMBOLSO` o `MIXTO`, derivado de las resoluciones de los renglones devueltos), la cantidad de renglones de cada lado, " +
          "`valorDevueltoTotal` y `valorEntregadoTotal` (sumas hechas en la base), `saldoNeto` (entregado − devuelto, con signo) y `sentidoSaldoNeto` (`INGRESO`, `SALIDA` o `SIN_MOVIMIENTO`), " +
          "que sale siempre del saldo neto: un reembolso con neto 0 es `SIN_MOVIMIENTO`, sin medio de pago. " +
          "Los documentos anteriores no guardan el saldo neto: se deriva de sus columnas (un cambio es un ingreso de su saldo y un reembolso, una salida de su monto reembolsado). " +
          "Los filtros son opcionales y se combinan con AND; un parámetro vacío (por ejemplo `estado=`) es 400. Una página fuera de rango devuelve 200 con lista vacía. " +
          "Los nombres de medio de pago y de usuario son los vigentes. No incluye costos. Solo lectura, en una transacción de lectura consistente: 2 sentencias por pedido (la página con sus agregados y el total), sin una consulta por documento. " +
          "`fechaHoraLimiteModificacion` es la fecha del documento más 15 minutos (nulo en los anulados) y la raíz trae `fechaHoraServidor` para evaluarlo con la hora del servidor; se calcula sin consultas extra. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: parametrosHistorialDevoluciones,
        responses: {
          "200": {
            description: "Página del historial de devoluciones con sus metadatos de paginación",
            content: { "application/json": { schema: historialDevolucionesConsultado } },
          },
          "400": {
            description: "Parámetros de consulta inválidos (formato, rango, valor fuera del enum, fecha inexistente, rango de fechas invertido o parámetro vacío): `codigo` `DATOS_INVALIDOS`",
            content: { "application/json": { schema: errorValidacionConsultaDevolucion } },
          },
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar una devolución con renglones (cambios y reembolsos en un mismo documento)",
        description:
          "Un solo documento de una venta con varios productos devueltos (`renglonesDevueltos`, cada uno con su `resolucion`: `CAMBIO` o `REEMBOLSO`) " +
          "y, opcionalmente, varios productos entregados (`renglonesEntregados`). Ingresa el stock de lo devuelto, descuenta el de lo entregado y asienta el saldo neto en la caja, " +
          "todo en una única transacción. El usuario es el del token: un `idUsuario` en el body se ignora sin error. " +
          "No viajan los precios, los valores, el saldo, el vuelto ni el producto que recibe el ingreso: los calcula el servidor. " +
          "Convive con `POST /api/cambios-mercaderia` y `POST /api/cambios-mercaderia/reembolsos`, que no cambian. " +
          "**Entrada:** `idVentaOriginal` es obligatorio (sin ticket no se sabe cuánto se pagó). " +
          `\`renglonesDevueltos\` lleva de 1 a ${MAXIMO_RENGLONES_POR_LADO} productos y \`renglonesEntregados\` de 0 a ${MAXIMO_RENGLONES_POR_LADO} (si se omite es una lista vacía); ` +
          "un mismo producto no puede repetirse dentro de un lado (400), pero sí figurar en ambos. " +
          "Cada devuelto lleva `idProductoDevuelto`, `cantidadDevuelta`, `resolucion`, `motivoCambio` (obligatorio, de 1 a 200 caracteres tras recortar) y, opcionalmente, `esBolsaAbierta` y `pesoDevuelto`. " +
          "Las cantidades admiten hasta 3 decimales; un producto por unidad exige cantidad entera. " +
          "**Bolsa abierta:** funciona como en el cambio: `pesoDevuelto` solo con `esBolsaAbierta` (si no, 400), no puede superar el peso nominal (peso unitario × `cantidadDevuelta`) " +
          "y sin él se usa el nominal; el granel recibe esos kilos. " +
          "**Venta:** debe estar `COMPLETADA` y no haber sido fiada (409 `VENTA_NO_VINCULABLE` si está anulada, pendiente de pago o fue fiada). " +
          "Cada producto devuelto debe figurar en sus detalles (400) y la cantidad no puede superar lo vendido menos lo ya devuelto en cambios, reembolsos y devoluciones activos de ese ticket (409 `CANTIDAD_EXCEDE_VENTA`). Sin plazo para devolver. " +
          "**Valor de cada devuelto (`valorProrrateado`):** el de un reembolso y también el de un cambio se valúan sobre lo efectivamente pagado: " +
          "`pagado × (subtotal del producto ÷ subtotal bruto de la venta) × (unidades devueltas ÷ unidades vendidas)`, donde `pagado` incluye el descuento manual y el recargo o descuento del medio. " +
          "Los renglones se valúan en orden y cada uno no puede superar lo que queda sin reconocer del ticket, así que el total nunca excede lo pagado; " +
          "si no queda nada, 409 `SIN_MONTO_REEMBOLSABLE`. Ejemplo: dos productos de 5000 pagados 9000, devolver ambos reconoce 4500 + 4500. " +
          "**Saldo neto:** `valorEntregado − valorDevuelto`, con signo. Positivo es ingreso a la caja; negativo es salida (se devuelve dinero); cero no mueve caja. " +
          "**Cobertura del cambio:** lo entregado debe cubrir al menos la suma de los renglones `CAMBIO` (un cambio no devuelve dinero); si no, 400 `ENTREGADO_NO_CUBRE_CAMBIO`. " +
          "Un reembolso sí puede devolver dinero: por eso el neto puede ser negativo. " +
          "**Medio de pago y efectivo:** con neto distinto de 0 `idMedioPago` es obligatorio (medio activo, sin recargo ni descuento); con neto 0 se ignora junto con `montoRecibido`. " +
          "`montoRecibido` solo se admite con un medio en efectivo y neto mayor que 0 (con otro medio es 400) y debe ser mayor o igual al neto; el servidor calcula el `vuelto`. Con neto negativo `montoRecibido` se ignora. " +
          "**Caja:** exige una caja abierta aun con neto 0 (409 `SIN_CAJA_ABIERTA`); el asiento queda en la última caja abierta (`idCaja` + saldo neto con signo + medio) y no se modifica el saldo de la caja. " +
          "**Stock:** ingresa lo devuelto (kilos del granel con bolsa abierta) y descuenta lo entregado; si el stock de un entregado no alcanza, 409 `STOCK_INSUFICIENTE`. " +
          "Cuando un mismo producto figura en ambos lados se compensa en un único movimiento. " +
          "**Simultaneidad:** las operaciones sobre una misma venta se procesan de a una (se bloquea la venta y luego los productos en orden de id). " +
          "Si otra operación en curso impide tomar los bloqueos a tiempo, 409 `DEVOLUCION_SIMULTANEA`: no se guardó nada y se puede reintentar. " +
          "**Respuesta:** `devolucion` trae el documento con sus renglones, `tipo` (`CAMBIO`, `REEMBOLSO` o `MIXTO`, derivado), los valores, `saldoNeto`, `movimientoCaja` y `pago`. " +
          "Su `idCambio` sirve en `GET /api/devoluciones/{idCambio}`; el documento NO se consulta por `/api/cambios-mercaderia`: `GET /api/cambios-mercaderia/{idCambio}` " +
          "responde 409 `DEVOLUCION_CON_RENGLONES` y el historial de cambios no lo lista. " +
          "**Anulación:** una devolución con renglones se anula con `POST /api/devoluciones/{idCambio}/anulacion`, no con `POST /api/cambios-mercaderia/{idCambio}/anulacion` (esa ruta responde 409 `DEVOLUCION_CON_RENGLONES`). " +
          "**Errores:** todos traen `codigo`, legible por máquina. " +
          "Orden de evaluación: 400 (formato), 404 (productos devueltos y entregados, venta), 400 (entregado inactivo, cantidades, bolsa abierta y peso), 409 (estado de la venta, fiada), " +
          "400 (producto ausente en el ticket), 409 (cantidad, monto), 400 (entregado no cubre el cambio), medio de pago y efectivo (400, 404), 409 (sin caja abierta), 409 (stock insuficiente). " +
          "Ante cualquier fallo no queda nada escrito. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE).",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(registrarDevolucionSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "201": {
            description: "Devolución registrada",
            content: { "application/json": { schema: devolucionRegistrada } },
          },
          "400": {
            description:
              "Body inválido (incluidos `idVentaOriginal` o `motivoCambio` ausentes, productos repetidos en un lado, más de 10 renglones y `pesoDevuelto` sin bolsa abierta), " +
              "o regla de negocio incumplida: usuario del token inactivo, entregado inactivo, cantidad que redondeada a 3 decimales queda en cero, cantidad con decimales en un producto por unidad, bolsa abierta no admitida, peso mayor al nominal, " +
              "producto ausente en el ticket, lo entregado no cubre los cambios (`ENTREGADO_NO_CUBRE_CAMBIO`), saldo neto distinto de 0 sin medio de pago o con medio inactivo, " +
              "monto recibido con un medio que no es efectivo o menor al saldo, o un importe que no entra en su columna " +
              "(saldo a cobrar mayor a 99999999.99; saldo neto, valor devuelto, monto reembolsado o subtotal entregado mayor a 9999999999.99; stock resultante mayor a 9999999.999)",
            content: { "application/json": { schema: { oneOf: [errorValidacionDevolucion, errorNegocioDevolucion] } } },
          },
          "404": {
            description:
              "Producto o medio de pago inexistente (`DATOS_INVALIDOS`), venta inexistente (`VENTA_NO_ENCONTRADA`) o usuario del token inexistente (sin `codigo`)",
            content: { "application/json": { schema: errorNegocioDevolucion } },
          },
          "409": {
            description:
              "Venta anulada, pendiente de pago o fiada (`VENTA_NO_VINCULABLE`), cantidad mayor a la disponible (`CANTIDAD_EXCEDE_VENTA`), " +
              "sin monto para devolver (`SIN_MONTO_REEMBOLSABLE`), sin caja abierta (`SIN_CAJA_ABIERTA`), stock insuficiente de un producto entregado (`STOCK_INSUFICIENTE`) " +
              "u otras operaciones en curso sobre la misma venta o productos (`DEVOLUCION_SIMULTANEA`)",
            content: { "application/json": { schema: errorNegocioDevolucion } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cambios-mercaderia/{idCambio}": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar un cambio de mercadería (detalle)",
        description:
          "Detalle de un cambio o reembolso, en cualquier estado. En un reembolso `articuloEntregado`, `valorEntregado` y `pagoSaldo` son nulos, " +
          "`valorDevuelto` es el monto reembolsado y `medioReembolso` dice con qué se devolvió. Trae la venta vinculada (nula si es desvinculado) con sus datos de envío (`modalidadEntrega`, `direccionEnvio`, `destinatarioEnvio`, `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta`: " +
          "los mismos nombres y formato que `GET /api/ventas/{idVenta}`; la dirección y el destinatario son nulos con retiro o si no se cargaron), el artículo devuelto y el entregado con su precio unitario y subtotal, " +
          "el producto que recibió el stock (el devuelto, o el granel si fue bolsa abierta; con la cantidad solo si fue bolsa abierta), " +
          "los valores (`valorDevuelto`, `valorEntregado` y `saldoResultante`), el pago del saldo (`pagoSaldo`: medio, `montoRecibido` y `vuelto`; nulo si no hubo saldo), el vendedor y `anulacion` " +
          "(fecha, usuario y motivo; nula mientras el cambio no esté anulado). `motivoCambio` es nulo en los cambios anteriores a que se registrara, y también lo son `montoRecibido` y `vuelto`. " +
          "En un cambio, el crédito del devuelto sale de restar el saldo al valor de lo entregado, así que es exacto aunque el peso del producto cambie después. " +
          "Los nombres son los vigentes. `fechaHoraLimiteModificacion` es la fecha del cambio más 15 minutos (nula si está ANULADO) y la raíz trae `fechaHoraServidor` para evaluarla con la hora del servidor. " +
          "Si el documento es una devolución con renglones (creada por `POST /api/devoluciones`) responde 409 `DEVOLUCION_CON_RENGLONES`: se consulta en `GET /api/devoluciones/{idCambio}`. " +
          "Las lecturas salen de la misma foto de la base. Solo lectura: no modifica stock, caja ni estado. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: [parametroIdCambio],
        responses: {
          "200": {
            description: "Detalle del cambio",
            content: { "application/json": { schema: cambioConsultado } },
          },
          "400": {
            description: "`idCambio` inválido (no es un entero positivo): `codigo` `DATOS_INVALIDOS`",
            content: { "application/json": { schema: errorValidacionConsultaCambio } },
          },
          "404": {
            description: "El cambio no existe (`CAMBIO_NO_ENCONTRADO`)",
            content: { "application/json": { schema: cambioInexistente } },
          },
          "409": {
            description: "El documento es una devolución con renglones (`DEVOLUCION_CON_RENGLONES`): consultarlo en `GET /api/devoluciones/{idCambio}`",
            content: { "application/json": { schema: cambioConRenglones } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/devoluciones/{idCambio}": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar una devolución con sus renglones (detalle)",
        description:
          "Detalle de un documento de devolución, en cualquier estado: encabezado (fecha, estado, tipo, venta original con su comprobante, `saldoNeto` y `sentidoSaldoNeto`, medio de pago, `montoRecibido`, `vuelto`, caja, vendedor y, si está anulado, la auditoría de anulación), " +
          "`renglonesDevueltos` (producto, cantidad, bolsa abierta y peso, resolución, motivo, valor prorrateado y el producto y la cantidad que recibieron el stock) y `renglonesEntregados` (producto, cantidad, precio unitario y subtotal), cada lado por `orden`. " +
          "Sirve igual para los documentos nuevos y para los de cambios y reembolsos anteriores, que se leen por los renglones que rellenó la migración (`motivoCambio` puede ser nulo en estos últimos). " +
          "`fechaHoraLimiteModificacion` es la fecha del documento más 15 minutos (nulo si está ANULADO) y la raíz trae `fechaHoraServidor` para evaluarlo con la hora del servidor. " +
          "No devuelve costos: el costo congelado no sale de la base. Los nombres son los vigentes. Solo lectura: una sola sentencia, sin bloqueos. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE); no exige caja abierta.",
        parameters: [parametroIdCambioDevolucion],
        responses: {
          "200": {
            description: "Detalle de la devolución",
            content: { "application/json": { schema: devolucionConsultada } },
          },
          "400": {
            description: "`idCambio` inválido (no es un entero positivo): `codigo` `DATOS_INVALIDOS`",
            content: { "application/json": { schema: errorValidacionConsultaDevolucion } },
          },
          "404": {
            description: "El documento no existe (`CAMBIO_NO_ENCONTRADO`)",
            content: { "application/json": { schema: cambioInexistente } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/devoluciones/{idCambio}/anulacion": {
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Anular una devolución con renglones y revertir su stock",
        description:
          "Anula una devolución en estado `ACTIVO` creada por `POST /api/devoluciones`, dentro de una ventana de 15 minutos contada desde su `fechaHora` " +
          "(el instante exacto del límite todavía permite anular); el reloj es el del servidor, tomado una sola vez por operación. " +
          "Es una baja lógica: el documento pasa a `ANULADO` y no se borra ni se edita ningún renglón, precio ni cantidad. " +
          "**Stock:** en la misma transacción se revierte, producto por producto, exactamente lo que hizo el alta, calculado desde los renglones guardados: " +
          "se descuenta lo que ingresó (`cantidadStockIngresado` en `idProductoStockIngresado`: unidades, o los kilos del granel con bolsa abierta) y se repone lo entregado. " +
          "Si un mismo producto figura en ambos lados se aplica solo el neto, y un producto con neto 0 no se toca. " +
          "El descuento tiene guarda: si el stock de un producto ya no alcanza (por ejemplo, lo devuelto ya se vendió), 409 `STOCK_INSUFICIENTE_PARA_REVERTIR` y no queda nada escrito. " +
          "**Caja:** un documento con saldo neto distinto de 0 (se cobró o se devolvió dinero) exige alguna caja abierta (409 `SIN_CAJA_ABIERTA`; cualquiera, no hace falta la del documento); " +
          "con saldo neto 0 no la exige. No se escribe ningún contramovimiento ni se modifica el saldo de la caja: el saldo neto del documento deja de contar por su estado. " +
          "No se escriben movimientos de stock. " +
          "**Auditoría:** queda en el mismo UPDATE que cambia el estado: quién (el usuario del token, que debe existir y estar activo; un `idUsuario` en el body se ignora), " +
          "cuándo (el mismo reloj del servidor) y por qué (`motivo`, texto de 1 a 200 caracteres, recortado). " +
          "Una devolución anulada deja de contar en lo ya devuelto del ticket (esa cantidad vuelve a estar disponible) y deja de bloquear la anulación de la venta. " +
          "Ante dos anulaciones simultáneas del mismo documento solo una gana y la otra responde 409 `CAMBIO_YA_ANULADO`. " +
          "**Documentos anteriores:** un cambio o reembolso anterior a las devoluciones con renglones (`conRenglones` falso) no se anula acá: responde 409 `DEVOLUCION_SIN_RENGLONES` " +
          "y el mensaje indica `POST /api/cambios-mercaderia/{idCambio}/anulacion`. " +
          "**Respuesta:** `devolucion` es el mismo documento que `GET /api/devoluciones/{idCambio}`, releído dentro de la misma transacción, ya `ANULADO`, con `fechaHoraLimiteModificacion` nulo y `anulacion` completa. " +
          "Todos los errores de negocio y de validación traen `codigo`. " +
          "Orden de evaluación: 400 (formato), 404 (no existe), 409 (documento anterior), 409 (ya anulada), 403 (plazo vencido), 409 (sin caja abierta), 409 (stock insuficiente para revertir). " +
          "Las operaciones simultáneas se serializan bloqueando primero el documento y después los productos en orden de id (sin bloquear la venta); " +
          "si otra operación impide tomar los bloqueos a tiempo, 409 `DEVOLUCION_SIMULTANEA` sin escribir nada. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE).",
        parameters: [parametroIdCambioAnulacionDevolucion],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(anularDevolucionCuerpoSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "200": {
            description: "Devolución anulada, stock revertido y auditoría registrada",
            content: { "application/json": { schema: devolucionAnulada } },
          },
          "400": {
            description:
              "`idCambio` inválido, o `motivo` ausente, vacío, solo espacios, que no es texto o de más de 200 caracteres " +
              "(se valida antes de consultar el documento): `codigo` `DATOS_INVALIDOS`; o el usuario del token está inactivo (sin `codigo`)",
            content: { "application/json": { schema: { oneOf: [errorValidacionAnulacionCambio, errorNegocioDevolucion] } } },
          },
          "401": respuestasProteccion["401"],
          "403": {
            description:
              "`PLAZO_VENCIDO`: pasaron más de 15 minutos desde el registro de la devolución (mensaje propio de negocio, con `codigo`). " +
              "También responde 403, con otro mensaje y sin `codigo`, si el rol del usuario no está permitido",
            content: { "application/json": { schema: plazoVencidoDevolucion } },
          },
          "404": {
            description: "El documento no existe (`CAMBIO_NO_ENCONTRADO`) o el usuario del token no existe (sin `codigo`)",
            content: { "application/json": { schema: cambioInexistente } },
          },
          "409": {
            description:
              "El documento es anterior a las devoluciones con renglones (`DEVOLUCION_SIN_RENGLONES`, con el mensaje que indica la ruta vieja); " +
              "ya está ANULADO o lo anuló otra operación a la vez (`CAMBIO_YA_ANULADO`); tiene saldo neto distinto de 0 y no hay ninguna caja abierta (`SIN_CAJA_ABIERTA`); " +
              "no alcanza el stock para revertirlo (`STOCK_INSUFICIENTE_PARA_REVERTIR`) " +
              "u otras operaciones en curso sobre los mismos productos (`DEVOLUCION_SIMULTANEA`)",
            content: { "application/json": { schema: errorNegocioDevolucion } },
          },
        },
      },
    },
    "/api/cambios-mercaderia/{idCambio}/anulacion": {
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Anular un cambio de mercadería (baja y modificación)",
        description:
          "Anula un cambio `ACTIVO` dentro de una ventana de 15 minutos contada desde su `fechaHora` (el instante exacto del límite todavía permite anular); " +
          "el reloj es el del servidor, tomado dentro de la transacción. Es una baja lógica: el cambio pasa a `ANULADO` y no se borra ni se edita ningún pago, precio ni cantidad. " +
          "En la misma transacción revierte el stock: repone al producto entregado la cantidad entregada y descuenta al producto que recibió el stock lo que ingresó " +
          "(unidades, o los kilos del granel si fue bolsa abierta; el descuento tiene guarda, y si el stock ya no alcanza —por ejemplo el granel ya se vendió— responde 409 y no queda nada escrito). " +
          "Un reembolso, o un cambio que cobró saldo (mayor a 0), exige alguna caja abierta (409 si no hay; cualquiera, no hace falta la del cambio); un cambio con saldo 0 no la exige. " +
          "Anular un reembolso solo descuenta el stock que había ingresado (no hay producto entregado que reponer). " +
          "No se modifica el saldo de la caja: el saldo o el monto reembolsado dejan de contar por el estado. " +
          "El body exige `motivo` (texto de 1 a 200 caracteres, recortado): vale tanto para la baja como para la edición. " +
          "La anulación deja auditoría en el mismo UPDATE que cambia el estado: quién (el usuario del token, no el vendedor original), " +
          "cuándo (reloj del servidor) y por qué; un `idUsuario` en el body se ignora. " +
          "Un cambio anulado deja de contar en lo ya devuelto del ticket (vuelve a quedar disponible esa cantidad), en `cantidadYaDevuelta` y en `cantidadCambiosActivos` de las ventas, " +
          "y en el historial pasa a figurar con `estado` ANULADO y `fechaHoraLimiteModificacion` nulo. " +
          "Ante dos anulaciones simultáneas del mismo cambio solo una gana y la otra responde 409 `CAMBIO_YA_ANULADO`. " +
          "**Devoluciones con renglones:** si el documento es una devolución con renglones (creada por `POST /api/devoluciones`) responde 409 `DEVOLUCION_CON_RENGLONES` " +
          "sin escribir nada, antes de cualquier otra regla salvo la existencia del documento: se anula con `POST /api/devoluciones/{idCambio}/anulacion`. " +
          "La respuesta trae el mismo cambio completo que el detalle, con los datos de envío de la venta vinculada en `ventaVinculada`. " +
          "Todos los errores de negocio y de validación traen `codigo`. " +
          "Orden de evaluación: 400, 404, 409 (devolución con renglones), 409 (ya anulado), 403 (ventana vencida), 409 (sin caja abierta), 409 (stock insuficiente para revertir). " +
          "**Edición ágil (modificar un cambio):** no hay un endpoint aparte. El front anula con este endpoint, consulta el detalle " +
          "con `GET /api/cambios-mercaderia/{idCambio}` (que sigue funcionando sobre un cambio `ANULADO`) y vuelve a registrar el cambio " +
          "con `POST /api/cambios-mercaderia`. Son llamadas independientes: si la última falla, el cambio original queda anulado. " +
          "Requiere sesión (roles VENDEDOR, GESTOR_COMERCIAL o GERENTE).",
        parameters: [parametroIdCambioAnulacion],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(anularCambioCuerpoSchema, { io: "input", target: "draft-7" }),
            },
          },
        },
        responses: {
          "200": {
            description: "Cambio anulado, stock revertido y auditoría registrada",
            content: { "application/json": { schema: cambioAnulado } },
          },
          "400": {
            description:
              "`idCambio` inválido, o `motivo` ausente, vacío, solo espacios, que no es texto o de más de 200 caracteres " +
              "(se valida antes de consultar el cambio): `codigo` `DATOS_INVALIDOS`",
            content: { "application/json": { schema: errorValidacionAnulacionCambio } },
          },
          "401": respuestasProteccion["401"],
          "403": {
            description:
              "`PLAZO_VENCIDO`: pasaron más de 15 minutos desde el registro del cambio (mensaje propio de negocio, con `codigo`). " +
              "También responde 403, con otro mensaje y sin `codigo`, si el rol del usuario no está permitido",
            content: { "application/json": { schema: plazoVencidoCambio } },
          },
          "404": {
            description: "El cambio no existe (`CAMBIO_NO_ENCONTRADO`)",
            content: { "application/json": { schema: cambioInexistente } },
          },
          "409": {
            description:
              "El documento es una devolución con renglones (`DEVOLUCION_CON_RENGLONES`): se anula en `POST /api/devoluciones/{idCambio}/anulacion`; " +
              "el cambio ya está ANULADO o lo anuló otra operación a la vez (`CAMBIO_YA_ANULADO`); es un reembolso o tuvo saldo cobrado y no hay ninguna caja abierta (`SIN_CAJA_ABIERTA`); " +
              "o no alcanza el stock para revertirlo (`STOCK_INSUFICIENTE_PARA_REVERTIR`)",
            content: { "application/json": { schema: errorNegocioCambio } },
          },
        },
      },
    },
    "/api/deudores": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Buscar deudores (paginado)",
        description:
          "Alimenta el buscador de deudores. `busqueda` coincide de forma parcial, sin distinguir mayúsculas ni tildes, con el nombre completo o con el DNI; " +
          "vacía o ausente devuelve todos. Orden fijo: nombre completo ascendente con desempate por id ascendente " +
          "(el orden alfabético depende de la intercalación de la base). Una página fuera de rango devuelve 200 con lista vacía. " +
          "La lista y el total salen de la misma foto de la base. Solo lectura. " +
          "Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        parameters: parametrosDeudores,
        responses: {
          "200": {
            description: "Página de deudores con sus metadatos de paginación",
            content: { "application/json": { schema: deudoresConsultados } },
          },
          "400": {
            description: "Parámetros de consulta inválidos (formato, rango, o `busqueda` de más de 100 caracteres, repetida o con el carácter nulo)",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Registrar un deudor",
        description:
          "Da de alta un deudor con nombre completo, teléfono y DNI. El DNI es único: si ya existe, responde 409 `DNI_DUPLICADO` " +
          "con `deudorExistente` (el deudor que ya lo tiene), también cuando dos altas con el mismo DNI llegan a la vez. " +
          "**Formatos:** DNI de 7 u 8 dígitos sin puntos (se recortan los espacios de los extremos y se guarda como texto); " +
          "teléfono de 11 a 15 dígitos con código de país, donde la entrada admite espacios, guiones y un `+` solo al inicio y se guarda solo con dígitos. " +
          "Los mensajes de error son fijos y nunca repiten el DNI ni el teléfono. Una clave desconocida en el body (por ejemplo `idDeudor`) se ignora sin error. " +
          "Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        requestBody: {
          required: true,
          content: {
            // El esquema se deriva de Zod con `io: "input"`: describe lo que envía el cliente, no el resultado ya transformado
            "application/json": { schema: cuerpoDatosDeudor },
          },
        },
        responses: {
          "201": {
            description: "Deudor registrado",
            content: { "application/json": { schema: deudorRegistrado } },
          },
          "400": {
            description: "Body inválido: nombre vacío o de más de 100 caracteres, DNI que no tiene 7 u 8 dígitos, o teléfono con caracteres no admitidos o que no tiene de 11 a 15 dígitos",
            content: { "application/json": { schema: errorValidacionDeudor } },
          },
          "409": {
            description: "Ya existe un deudor con ese DNI (`DNI_DUPLICADO`); `deudorExistente` trae sus datos",
            content: { "application/json": { schema: dniDuplicado } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/deudores/{idDeudor}": {
      put: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Editar un deudor",
        description:
          "Reemplaza los tres datos del deudor (nombre completo, teléfono y DNI), con los mismos formatos y reglas que el alta. " +
          "Conservar su propio DNI no es un conflicto: una edición idéntica también responde 200. El DNI de otro deudor responde 409 `DNI_DUPLICADO` " +
          "con `deudorExistente`. El id sale siempre de la ruta: un `idDeudor` en el body se ignora. No existe baja: no hay DELETE ni estado. " +
          "Orden de evaluación: 400 (id y body), 404 (el deudor no existe), 409 (DNI de otro deudor). " +
          "Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        parameters: [parametroIdDeudor],
        requestBody: {
          required: true,
          content: {
            // El esquema se deriva de Zod con `io: "input"`: describe lo que envía el cliente, no el resultado ya transformado
            "application/json": { schema: cuerpoDatosDeudor },
          },
        },
        responses: {
          "200": {
            description: "Deudor actualizado",
            content: { "application/json": { schema: deudorActualizado } },
          },
          "400": {
            description: "`idDeudor` inválido (no es un entero positivo) o body inválido (mismas reglas que el alta)",
            content: { "application/json": { schema: errorValidacionDeudor } },
          },
          "404": {
            description: "El deudor no existe (`DEUDOR_NO_ENCONTRADO`)",
            content: { "application/json": { schema: deudorInexistente } },
          },
          "409": {
            description: "El DNI ya pertenece a otro deudor (`DNI_DUPLICADO`); `deudorExistente` trae sus datos",
            content: { "application/json": { schema: dniDuplicado } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cuentas-corrientes": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Listar deudores con su saldo (paginado)",
        description:
          "Cuenta corriente de los deudores: por cada uno, lo que debe hoy y cuántos fiados pendientes tiene. " +
          "El saldo no se guarda: es la suma de lo que falta pagar (importe adeudado menos lo ya abonado) de sus fiados `PENDIENTE_PAGO`; " +
          "las ventas `COMPLETADA` y `ANULADA` no cuentan. Por defecto solo salen los deudores con saldo mayor a 0; `incluirSinDeuda=true` suma los de saldo 0. " +
          "**Orden:** sin parámetros, saldo descendente, desempate por nombre completo ascendente y luego por id ascendente " +
          "(el orden alfabético depende de la intercalación de la base). Con `ordenarPor` (y `sentido`) se ordena por esa columna; " +
          "los nulos van siempre al final y el desempate sigue siendo nombre e id ascendentes. " +
          "Cada deudor trae `fiadoDesde` (su fiado pendiente más antiguo) y `proximaFechaEstimadaPago` (la fecha estimada más temprana entre sus fiados pendientes), nulos si no aplican. " +
          "`proximoPago` (`hoy`, `estaSemana`, `vencidos` o `sinFecha`) filtra por esa fecha en la base y solo trae deudores con fiados pendientes. `texto` busca por nombre completo (parcial, sin distinguir mayúsculas) o por DNI. " +
          "Una página fuera de rango devuelve 200 con lista vacía y el `totalRegistros` real. La lista y el total salen de la misma foto de la base. " +
          "Solo lectura. Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        parameters: parametrosCuentasCorrientes,
        responses: {
          "200": {
            description: "Página de deudores con su saldo y los metadatos de paginación",
            content: { "application/json": { schema: cuentasCorrientesConsultadas } },
          },
          "400": {
            description:
              "Parámetros de consulta inválidos (formato, rango, `texto` de más de 100 caracteres, `incluirSinDeuda` distinto de `true` o `false`, " +
              "`ordenarPor`, `sentido` o `proximoPago` con un valor no admitido (incluido vacío), o `sentido` sin `ordenarPor`)",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cuentas-corrientes/cobros/{idCobroDeudor}": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Consultar el recibo de un cobro",
        description:
          "Devuelve el recibo de un cobro ya registrado: `numeroRecibo` y `fechaHora`, el deudor (id y nombre, sin DNI ni teléfono), " +
          "el usuario que cobró, los fiados cubiertos (`idVenta`, `numeroComprobante`, lo aplicado a cada uno y los datos de envío de su venta: " +
          "`modalidadEntrega`, `direccionEnvio`, `destinatarioEnvio`, `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta`, nulos todos menos la modalidad con retiro o si no se cargaron), los pagos " +
          "(medio, monto base, recargo o descuento, monto final, y monto recibido y vuelto si es efectivo) y el `totalCobrado` (suma de los montos finales). " +
          "El `idCobroDeudor` sale de `pagos[]` de la ficha del deudor, del listado `GET /api/cuentas-corrientes/{idDeudor}/cobros` o del 201 del cobro. " +
          "Además trae el estado del cobro (`cobro.estado`, `cobro.anulacion` y `cobro.fechaHoraLimiteAnulacion`), el estado y la auditoría de cada fiado cubierto " +
          "(`fiados[].estado` y `fiados[].anulacion`) y lo revertido por medio (`pagos[].montoBaseRevertido` y `montoFinalRevertido`). " +
          "Un cobro ya no es inmutable, por eso se lee en una sola transacción de lectura repetible. " +
          "Los importes salen tal como se guardaron y en texto con 2 decimales. Solo lectura. " +
          "Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta. " +
          "No choca con `GET /api/cuentas-corrientes/{idDeudor}`: esa ruta tiene un solo segmento.",
        parameters: [parametroIdCobroDeudor],
        responses: {
          "200": {
            description: "Recibo del cobro",
            content: { "application/json": { schema: reciboCobroConsultado } },
          },
          "400": {
            description: "`idCobroDeudor` inválido (no es un entero positivo)",
            content: { "application/json": { schema: errorValidacionConsultaCobro } },
          },
          "404": {
            description: "El cobro no existe (`COBRO_NO_ENCONTRADO`)",
            content: { "application/json": { schema: cobroInexistente } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cuentas-corrientes/cobros/{idCobroDeudor}/anulacion": {
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Anular un cobro de fiados",
        description:
          "Anula un cobro COMPLETO, con todos los fiados que pagó, y guarda fecha, usuario y motivo. Es una baja lógica: nada se borra " +
          "y los pagos originales no cambian; lo revertido de cada medio se guarda aparte y se ve en el recibo. " +
          "Se revierten solo los renglones que sigan `ACTIVO`: lo anulado antes por anular una venta no se toca ni aparece en `fiados[]`. " +
          "Ninguna venta se anula: cada una recupera lo que este cobro le había pagado, y la que había quedado `COMPLETADA` vuelve a " +
          "`PENDIENTE_PAGO` sin fecha de pago. " +
          "Se puede hasta 15 minutos después de registrar el cobro (`fechaHoraLimiteAnulacion` del recibo; el instante límite todavía vale), " +
          "con la caja DE ESE cobro abierta y sin devoluciones activas en las ventas que volverían a quedar pendientes. " +
          "Las reglas se evalúan en este orden: 400, 404, ya anulado, plazo, devoluciones y caja. " +
          "**Todo o nada:** ante cualquier error no se guarda nada. **Concurrencia:** si otra operación tiene bloqueado el cobro o sus " +
          "ventas responde 409 `COBRO_SIMULTANEO` (reintentar). El usuario sale del token; un `idUsuario` en el body se ignora. " +
          "Pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE).",
        parameters: [parametroIdCobroDeudor],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              // `io: "input"` describe lo que el cliente envía, no el resultado ya transformado
              schema: z.toJSONSchema(anularCobroCuerpoSchema, { io: "input", target: "draft-7" }),
              example: { motivo: "Se cargó un importe equivocado" },
            },
          },
        },
        responses: {
          "200": {
            description: "Cobro anulado, con lo que recuperó cada fiado y el saldo del deudor",
            content: { "application/json": { schema: cobroAnulado, example: ejemploCobroAnulado } },
          },
          "400": {
            description:
              "`idCobroDeudor` inválido, o `motivo` ausente, vacío, solo espacios, que no es texto, de más de 200 caracteres " +
              "o con el carácter nulo (sin `codigo`). También, con solo `mensaje`, si el usuario de la sesión está inactivo",
            content: { "application/json": { schema: errorValidacionAnulacionCobro } },
          },
          "401": respuestasProteccion["401"],
          "403": {
            description:
              "`PLAZO_VENCIDO`: pasaron más de 15 minutos desde que se registró el cobro. También responde 403, con otro mensaje " +
              "y sin `codigo`, si el rol del usuario no está permitido",
            content: { "application/json": { schema: plazoVencidoCobro } },
          },
          "404": {
            description: "El cobro no existe (`COBRO_NO_ENCONTRADO`). También, con solo `mensaje`, si el usuario de la sesión no existe",
            content: { "application/json": { schema: cobroInexistente } },
          },
          "409": {
            description:
              "El cobro ya está anulado (`COBRO_YA_ANULADO`), una venta que volvería a deberse tiene devoluciones activas (`VENTA_CON_CAMBIOS`), " +
              "la caja del cobro ya está cerrada (`CAJA_DEL_COBRO_CERRADA`) u otra operación está procesando el cobro o sus fiados " +
              "(`COBRO_SIMULTANEO`, reintentar). No se guarda nada",
            content: {
              "application/json": {
                schema: conflictoAnulacionCobro,
                examples: {
                  "Ya anulado": {
                    value: { exito: false, mensaje: "El cobro 9 ya está anulado", codigo: "COBRO_YA_ANULADO" },
                  },
                  "Devoluciones activas": {
                    value: {
                      exito: false,
                      mensaje: "La venta 30 tiene devoluciones activas: anule primero las devoluciones y vuelva a intentar",
                      codigo: "VENTA_CON_CAMBIOS",
                    },
                  },
                  "Caja cerrada": {
                    value: {
                      exito: false,
                      mensaje: "La caja del cobro 9 ya está cerrada: no se puede anular",
                      codigo: "CAJA_DEL_COBRO_CERRADA",
                    },
                  },
                  "Operación simultánea": {
                    value: { exito: false, mensaje: MENSAJE_COBRO_SIMULTANEO, codigo: "COBRO_SIMULTANEO" },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/cuentas-corrientes/{idDeudor}/fiados-saldados": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Fiados saldados de un deudor (paginado)",
        description:
          "Los fiados ya saldados del deudor (ventas `COMPLETADA` con ese deudor; las `ANULADA` no cuentan), del que se saldó más recientemente al más antiguo " +
          "(`fechaHoraPago` descendente, desempate por `idVenta` descendente; los de fecha de pago nula van al final). " +
          "Cada fiado trae `importeAdeudado`, `yaPagado` (igual al importe adeudado: está saldado) y `pagos[]` con la misma forma que el estado de cuenta, " +
          "con los pagos anulados incluidos. Si se saldó con Liquidar Fiado, `pagos[]` trae una única línea sintética sin recibo. " +
          "Si el deudor no existe responde 404 `DEUDOR_NO_ENCONTRADO` antes de paginar. Una página fuera de rango devuelve 200 con lista vacía y el `totalRegistros` real. " +
          "La página y el total salen de la misma foto de la base, y los `pagos[]` de la página se leen en una sola consulta. " +
          "`cantidadFiadosSaldados` del estado de cuenta es el total de este listado. " +
          "Solo lectura. Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        parameters: parametrosFiadosSaldados,
        responses: {
          "200": {
            description: "Página de fiados saldados con sus pagos y los metadatos de paginación",
            content: { "application/json": { schema: fiadosSaldadosConsultados } },
          },
          "400": {
            description: "`idDeudor` no es un entero positivo, o `pagina` o `cantidadPorPagina` inválidos (formato o rango)",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          "404": {
            description: "El deudor no existe (`DEUDOR_NO_ENCONTRADO`)",
            content: { "application/json": { schema: deudorInexistente } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cuentas-corrientes/{idDeudor}": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Estado de cuenta de un deudor",
        description:
          "Los fiados pendientes del deudor con, por cada uno, el importe adeudado (subtotal bruto menos descuento manual), lo ya pagado y lo que falta, " +
          "y el saldo del deudor: la suma de los `falta` de esas mismas filas. Sin paginar; del fiado más viejo al más nuevo (`fechaHora` ascendente, desempate por `idVenta`). " +
          "Un deudor sin fiados pendientes devuelve 200 con saldo `0.00` y `fiados` vacío. " +
          "Cada fiado trae `fechaEstimadaPago` (`AAAA-MM-DD` o `null`) y `vencido`, calculado al consultar (no se guarda): " +
          "`true` si tiene fecha, es anterior a hoy en hora de Argentina y todavía falta pagar algo. La fecha es solo informativa y no cambia el saldo ni el orden. " +
          "Cada fiado trae `pagos[]`: los cobros aplicados a ese fiado (`idCobroDeudor`, `numeroRecibo`, `fechaHora`, `monto` —lo aplicado a ESE fiado—, `mediosPago`, `estado`, `fechaHoraLimiteAnulacion` y `anulacion`), por fecha ascendente, con los anulados incluidos. " +
          "`yaPagado`, `falta` y el `saldo` cuentan solo los cobros ACTIVOS: el front no debe sumar `pagos[]` a ciegas. " +
          "La respuesta trae además `cantidadFiadosSaldados` (los fiados `COMPLETADA` del deudor), que se listan en `GET /api/cuentas-corrientes/{idDeudor}/fiados-saldados`. " +
          "También trae `cantidadCobros` (los cobros del deudor, activos y anulados), que se listan en `GET /api/cuentas-corrientes/{idDeudor}/cobros`. " +
          "Cada fiado trae además `modalidadEntrega`, `direccionEnvio`, `destinatarioEnvio`, `fechaEntrega`, `horaEntregaDesde` y `horaEntregaHasta` (los mismos nombres y formato que `GET /api/ventas/{idVenta}`; todos menos la modalidad son nulos con retiro o si no se cargaron). " +
          "Solo lectura. Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        parameters: [parametroIdDeudorEstadoCuenta],
        responses: {
          "200": {
            description: "Estado de cuenta del deudor",
            content: { "application/json": { schema: estadoCuentaConsultado } },
          },
          "400": {
            description: "`idDeudor` inválido (no es un entero positivo)",
            content: { "application/json": { schema: errorValidacionEstadoCuenta } },
          },
          "404": {
            description: "El deudor no existe (`DEUDOR_NO_ENCONTRADO`)",
            content: { "application/json": { schema: deudorInexistente } },
          },
          ...respuestasProteccion,
        },
      },
    },
    "/api/cuentas-corrientes/{idDeudor}/cobros": {
      get: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Cobros de un deudor (paginado)",
        description:
          "Los cobros del deudor, `ACTIVO` y `ANULADO`, del más nuevo al más antiguo (`fechaHora` descendente, desempate por `idCobroDeudor` descendente). " +
          "Cada cobro es una fila, aunque haya pagado varios fiados. " +
          "`totalCobrado` es la suma de los montos finales de sus pagos (el original, sin descontar lo revertido) y `totalRevertido` la de sus reversiones " +
          "(`0.00` si no hay); un cobro `ACTIVO` puede tener una parte revertida porque se anuló una de las ventas que pagaba. " +
          "Lo cobrado con Liquidar Fiado (`POST /api/ventas/{idVenta}/cobro`) no aparece: no es un cobro de deudor. " +
          "No trae datos del deudor ni de las ventas: para eso está el recibo, `GET /api/cuentas-corrientes/cobros/{idCobroDeudor}`. " +
          "Si el deudor no existe responde 404 `DEUDOR_NO_ENCONTRADO` antes de paginar. Una página fuera de rango devuelve 200 con lista vacía y el `totalRegistros` real. " +
          "La página y el total salen de la misma foto de la base. " +
          "Solo lectura. Requiere sesión; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE) y no exige caja abierta.",
        parameters: parametrosFiadosSaldados,
        responses: {
          "200": {
            description: "Página de cobros del deudor y los metadatos de paginación",
            content: { "application/json": { schema: cobrosDeudorConsultados } },
          },
          "400": {
            description: "`idDeudor` no es un entero positivo, o `pagina` o `cantidadPorPagina` inválidos (formato o rango)",
            content: { "application/json": { schema: errorValidacionConsulta } },
          },
          "404": {
            description: "El deudor no existe (`DEUDOR_NO_ENCONTRADO`)",
            content: { "application/json": { schema: deudorInexistente } },
          },
          ...respuestasProteccion,
        },
      },
      post: {
        tags: ["Ventas"],
        security: [{ bearerAuth: [] }],
        summary: "Cobrar uno o varios fiados de un deudor",
        description:
          "Registra en una sola operación el cobro de uno o varios fiados (`PENDIENTE_PAGO`) del mismo deudor, con pagos parciales, " +
          "uno o varios medios de pago y un recibo consolidado (`PAGO-` más el id del cobro). " +
          "**fiados:** por cada uno, `idVenta` y `monto` (mayor a 0, hasta 2 decimales y no mayor a lo que falta de ese fiado; sin `idVenta` repetido). " +
          "Lo que falta es el importe adeudado (subtotal bruto menos descuento manual) menos lo ya cobrado: es el mismo `falta` del estado de cuenta. " +
          "**pagos:** la misma forma que en Liquidar Fiado: `idMedioPago`, `monto` (la porción base, sin recargo) y `montoRecibido` opcional, solo en un medio EFECTIVO " +
          "(debe ser mayor o igual al monto final de esa línea; el servidor calcula el vuelto). Sin medio repetido. " +
          "La suma de los `monto` de `pagos` debe ser igual a la suma de los `monto` de `fiados`. " +
          "El recargo o descuento VIGENTE HOY de cada medio se aplica sobre su porción base, una sola vez para todo el cobro (no por fiado). " +
          "Cuando lo que falta de un fiado llega a 0 pasa a `COMPLETADA` en la misma transacción, con la fecha del cobro como fecha de pago; " +
          "su `montoTotal` no se modifica y conserva `id_caja` en null: la caja vive en el cobro. Si queda algo por pagar, sigue `PENDIENTE_PAGO`. " +
          "El ingreso a caja es el monto final de cada pago (nunca el recibido) y se asienta en la última caja abierta; el usuario del cobro sale del token. " +
          "**Todo o nada:** ante cualquier error no se guarda nada. " +
          "**Concurrencia:** los fiados se bloquean ordenados por id antes de calcular, así que dos cobros simultáneos sobre el mismo fiado no pueden pagar de más: " +
          "el segundo calcula con lo que falta ya actualizado y responde 409 (`MONTO_EXCEDE_FALTA` o `FIADO_NO_PENDIENTE`); " +
          "si la espera del bloqueo vence responde 409 `COBRO_SIMULTANEO` (reintentar). " +
          "Un fiado con al menos un cobro `ACTIVO` no se puede liquidar por completo (409 `FIADO_CON_COBROS`). " +
          "Anular la venta (`POST /api/ventas/{idVenta}/anulacion`) revierte lo que cada cobro le aplicó. " +
          "Un cobro se anula con `POST /api/cuentas-corrientes/cobros/{idCobroDeudor}/anulacion`. " +
          "Requiere sesión y caja abierta; pueden usarlo los tres roles (VENDEDOR, GESTOR_COMERCIAL y GERENTE).",
        parameters: [parametroIdDeudorCobro],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: esquemaCobroCuerpo,
              examples: {
                "Pago parcial de un fiado, en efectivo con vuelto": {
                  value: { fiados: [{ idVenta: 12, monto: 500 }], pagos: [{ idMedioPago: 1, monto: 500, montoRecibido: 1000 }] },
                },
                "Dos fiados (uno completo) con dos medios de pago": {
                  value: {
                    fiados: [
                      { idVenta: 12, monto: 1000 },
                      { idVenta: 15, monto: 250.5 },
                    ],
                    pagos: [
                      { idMedioPago: 1, monto: 750.5 },
                      { idMedioPago: 2, monto: 500 },
                    ],
                  },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Cobro registrado: recibo consolidado con el detalle de fiados y pagos, y el saldo del deudor después del cobro",
            content: {
              "application/json": {
                schema: cobroDeudorRegistrado,
                example: {
                  exito: true,
                  cobro: { idCobroDeudor: 5, numeroRecibo: "PAGO-5", fechaHora: "2026-11-22T15:30:00.000Z" },
                  deudor: { idDeudor: 7, nombreCompleto: "Prueba Uno", telefono: "5491100000001", dni: "99000001" },
                  fiados: [
                    {
                      idVenta: 12,
                      numeroComprobante: "VENTA-12",
                      montoAbonado: "500.00",
                      faltaAntes: "1500.00",
                      faltaDespues: "1000.00",
                      estado: "PENDIENTE_PAGO",
                    },
                  ],
                  pagos: [
                    {
                      idMedioPago: 1,
                      nombreMedioPago: "Efectivo",
                      montoBase: "500.00",
                      porcentajeAplicado: "0.00",
                      montoFinal: "500.00",
                      montoRecibido: "1000.00",
                      vuelto: "500.00",
                    },
                  ],
                  totalAbonado: "500.00",
                  totalCobrado: "500.00",
                  saldoDeudorDespues: "1000.00",
                },
              },
            },
          },
          "400": {
            description:
              "`idDeudor` o body inválido (`fiados` o `pagos` vacíos, `idVenta` o medio repetido, monto menor o igual a 0 o con más de 2 decimales, " +
              "suma de pagos distinta de la suma de fiados), o regla de los pagos incumplida (medio inactivo, `montoRecibido` menor al monto final o en un medio que no es efectivo)",
            content: { "application/json": { schema: { oneOf: [errorValidacionCobroDeudor, errorNegocio] } } },
          },
          "404": {
            description:
              "El deudor no existe (`DEUDOR_NO_ENCONTRADO`), un `idVenta` no existe o no es un fiado de ese deudor (`FIADO_NO_ENCONTRADO`), o un medio de pago no existe (sin código)",
            content: {
              "application/json": {
                schema: { oneOf: [...fiadoODeudorInexistente.oneOf, errorNegocio] },
                examples: {
                  "Deudor inexistente": {
                    value: { exito: false, mensaje: "El deudor 999 no existe", codigo: "DEUDOR_NO_ENCONTRADO" },
                  },
                  "Fiado inexistente o de otro deudor": {
                    value: { exito: false, mensaje: "La venta 123 no es un fiado del deudor 7", codigo: "FIADO_NO_ENCONTRADO" },
                  },
                },
              },
            },
          },
          "409": {
            description:
              "Un fiado ya no está pendiente (`FIADO_NO_PENDIENTE`), un monto supera lo que falta (`MONTO_EXCEDE_FALTA`), no hay caja abierta (`SIN_CAJA_ABIERTA`) " +
              "o otro cobro tiene bloqueados los mismos fiados (`COBRO_SIMULTANEO`, reintentar). No se guarda nada",
            content: {
              "application/json": {
                schema: conflictoCobro,
                examples: {
                  "Fiado ya cobrado o anulado": {
                    value: { exito: false, mensaje: "El fiado 12 ya no está pendiente de pago", codigo: "FIADO_NO_PENDIENTE" },
                  },
                  "Monto mayor a lo que falta": {
                    value: {
                      exito: false,
                      mensaje: "El monto 900.00 supera lo que falta pagar (500.00) del fiado 12",
                      codigo: "MONTO_EXCEDE_FALTA",
                    },
                  },
                  "Sin caja abierta": {
                    value: { exito: false, mensaje: "No hay una caja abierta para registrar el cobro", codigo: "SIN_CAJA_ABIERTA" },
                  },
                  "Cobro simultáneo": {
                    value: { exito: false, mensaje: MENSAJE_COBRO_SIMULTANEO, codigo: "COBRO_SIMULTANEO" },
                  },
                },
              },
            },
          },
          ...respuestasProteccion,
        },
      },
    },
  },
};
