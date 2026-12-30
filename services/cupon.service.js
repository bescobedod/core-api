const { QueryTypes } = require('sequelize');
const { buildCuponAprobacionHtml } = require('../integrations/notificaciones/formats/CuponNotification.format');
const { crearArchivoCsv, firmarTokenDescarga, buildCuponesDescargaHtml, COLUMNAS_CUPONES } = require('../integrations/notificaciones/formats/CuponNotificationFile.format');
const { enviarCorreo } = require('../integrations/notificaciones/mailClient');
const Cupones = require('../models/pioapp/tbl_cupones.model');
const CuponesItems = require('../models/pioapp/tbl_cupones_items.model');
const CuponesProductos = require('../models/pioapp/tbl_cupones_productos.model');
const UsersModel = require('../models/pioapp/users.model');
const { generarVerificador } = require('../utils/cryptof');
const { ACCIONES, HistorialCupones } = require('../models/pioapp/tbl_cupon_historial.model');
const { sequelizePioApp } = require('../configuration/db');
const { enviarNotificacion } = require('./notificacionService');


//Fix: migraciones esquema viejo
async function reservarNumeros(serie, cantidad, transaction) {
    const [row] = await Cupones.sequelize.query(
        `INSERT INTO app.tbl_cupones_serie (serie, ultimo_numero)
         VALUES (:serie, :cantidad)
         ON CONFLICT (serie)
         DO UPDATE SET ultimo_numero = tbl_cupones_serie.ultimo_numero + :cantidad
         RETURNING ultimo_numero`,
        { replacements: { serie, cantidad }, type: QueryTypes.SELECT, transaction }
    );
    return row.ultimo_numero - cantidad + 1; // primer número del rango
}

function errorItems(mensaje) {
    const error = new Error(mensaje);
    error.code = 'ITEMS_INVALIDOS';
    return error;
}

// Convierte [{ item_code, cantidad }] en [{ producto_id, cantidad }] usando el catálogo.
// Los item_code repetidos se suman en una sola línea.
async function resolverItems(items) {
    if (items == null) return [];
    if (!Array.isArray(items)) throw errorItems('items debe ser un arreglo');

    const cantidades = new Map();
    for (const item of items) {
        const codigo = String(item?.item_code ?? '').trim();
        const cantidad = Number(item?.cantidad ?? 1);

        if (!codigo) throw errorItems('Cada item debe tener item_code');
        if (!Number.isInteger(cantidad) || cantidad < 1) {
            throw errorItems(`La cantidad del item ${codigo} debe ser un entero mayor a 0`);
        }
        cantidades.set(codigo, (cantidades.get(codigo) ?? 0) + cantidad);
    }
    if (cantidades.size === 0) return [];

    const productos = await CuponesProductos.findAll({
        where: { item_code: [...cantidades.keys()], status: true }
    });

    const encontrados = new Set(productos.map(p => p.item_code));
    const faltantes = [...cantidades.keys()].filter(codigo => !encontrados.has(codigo));
    if (faltantes.length) {
        throw errorItems(`Productos no encontrados o inactivos: ${faltantes.join(', ')}`);
    }

    return productos.map(p => ({ producto_id: p.id, cantidad: cantidades.get(p.item_code) }));
}

async function guardarCupones(datos, cantidad = 1, req,origen="WEB") {
    const items = await resolverItems(datos.items);
    const solicitante = req.user.codigo_user;
    const jefe = req.user.id_jefe ?? req.user.id_empleado_jefe; 
    const consultaAprobador = await getAprobador(jefe);
    const aprobador = consultaAprobador?.codigo_user;
    return Cupones.sequelize.transaction(async (transaction) => {
        const creados = [];
        const primerNumero = await reservarNumeros(datos.tipo, cantidad, transaction);
        for (let i = 0; i < cantidad; i++) {
            const cupon = await Cupones.create({
                tipo: datos.tipo,
                numero: primerNumero + i,
                serie: datos.serie,
                monto: datos.montoNum,
                monto_total: datos.monto_total ?? 0,
                motivo: datos.motivo?.trim() || null,
                documento: datos.documento?.trim() || 'VERIFICAR DPI',
                portador: datos.portador?.trim() || 'AL PORTADOR',
                descripcion: datos.descripcion?.trim() || null,
                item_code: datos.item_code || null,
                fecha_inicio: datos.fecha_inicio,
                fecha_vencimiento: datos.fecha_vencimiento,
                fecha_canjeo: datos.fecha_canjeo || null,
                solicitante: solicitante,
                aprobador: datos.tipo == "INTERNO" ? aprobador : solicitante, //En el caso externo o donacion no hay proceso de aprobaion
                status: datos.status,
                email_solicitante: datos.email_solicitante,
                email_aprobador: datos.email_aprobador,
                fecha_creacion: new Date()
            }, { transaction });

            const verificador = await generarVerificador(cupon.numero, datos.serie);

            await cupon.update({ verificador }, { transaction });
            let mensajeRegistro = cantidad == 1 ? `Se creo 1 cupon` : `Se crearon ${cantidad} cupones de esta serie`
            await registrarHistorial(
                {
                    cupon: cupon, usuario: req.user.codigo_user, accion: ACCIONES.CREACION, observacion: mensajeRegistro,
                    datosAnteriores: { serie: cupon.serie, status: cupon.status },
                    datosNuevos: { serie: cupon.serie, status: cupon.status },
                    req, transaction,
                    origen
                }
            );
            creados.push(cupon);
        }

        // Cada cupón creado lleva los mismos productos
        if (items.length) {
            await CuponesItems.bulkCreate(
                creados.flatMap(cupon => items.map(item => ({ ...item, cupon_id: cupon.id }))),
                { transaction }
            );
        }

        return cantidad === 1 ? creados[0] : creados;
    });
}

async function actualizarCupon({
    id,
    datosActualizacion,
    accion = ACCIONES.MODIFICACION,
    observacion,
    req,
    usuario,
    origen = 'WEB'
}) {
    const transaction = await sequelizePioApp.transaction();

    try {
        const cupon = await Cupones.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        if (!cupon) {
            await transaction.rollback();
            return null;
        }

        if (
            accion === ACCIONES.CANJEO &&
            cupon.status !== 'APROBADO'
        ) {
            throw new Error('El cupón ya no está disponible para canje.');
        }

        // Evita que dos solicitudes simultáneas tomen el mismo cupón
        if (
            datosActualizacion.api_token != null &&
            (cupon.api_token !== null || cupon.status !== 'APROBADO')
        ) {
            const error = new Error('El cupón ya no está disponible.');
            error.code = 'CUPON_NO_DISPONIBLE';
            throw error;
        }

        const datosAnteriores = {};
        const datosNuevos = {};

        for (const campo of Object.keys(datosActualizacion)) {
            datosAnteriores[campo] = cupon.get(campo);
            datosNuevos[campo] = datosActualizacion[campo];
        }

        await cupon.update(datosActualizacion, { transaction });

        await registrarHistorial({
            cupon,
            usuario: usuario ?? '',
            accion,
            observacion,
            datosAnteriores,
            datosNuevos,
            req,
            transaction,
            origen
        });

        await transaction.commit();

        return cupon;

    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}



async function getAprobador(identifier) {
    if (!identifier) return null;

    const patron = await UsersModel.findOne({
        where: {
            id_users: identifier
        }
    });
    return patron ?? null;
}


async function registrarHistorial({
    cupon,
    usuario,
    accion,
    observacion,
    datosAnteriores = null,
    datosNuevos = null,
    req,
    transaction,
    origen = 'WEB'
}) {

    return await HistorialCupones.create({

        cupon_id: cupon.id,
        usuario_id: usuario ?? '',
        accion,
        observacion,

        datos_anteriores: datosAnteriores,
        datos_nuevos: datosNuevos,

        ip_usuario: req?.ip || null,
        origen_accion: origen,
        fecha_accion: new Date()

    }, { transaction });

}


async function notificarCupones({
    cuponesCreados,
    cantidad,
    usuario,

}) {
    try {
        return true; 
        if (cantidad > 1) {
            const archivo = await crearArchivoCsv(
                'cupones',
                COLUMNAS_CUPONES,
                cuponesCreados
            );

            const tokenDescarga = firmarTokenDescarga(archivo.nombre);
            const linkDescarga =
                `${process.env.APP_NOTIFICATIONS}/cupones/descargar/${tokenDescarga}`;

            const cupon = cuponesCreados[0];

            if (cupon.email_solicitante) {

                await enviarCorreo({
                    emisor: 'PIOAPP',
                    emailReceptor: cupon.email_solicitante,
                    asunto: 'CUPONES GENERADOS',
                    bodyHtml: buildCuponesDescargaHtml({
                        cantidad: cuponesCreados.length,
                        serie: cupon.serie,
                        linkDescarga
                    })
                });
            }

            return;
        }

        const incluirUsuarios = [
            { model: UsersModel, as: 'usuarioS' },
            { model: UsersModel, as: 'usuarioA' }
        ];

        const nuevoCupon = await Cupones.findByPk(cuponesCreados.id, {
            include: incluirUsuarios
        });
        const email = buildCuponAprobacionHtml(
            nuevoCupon,
            usuario?.nombre ?? 'Usuario',
            usuario
        );

        if (email.notificarA) {
            await enviarCorreo({
                emisor: 'PIOAPP',
                emailReceptor: email.notificarA,
                asunto: 'CUPON POLLO PINULITO',
                bodyHtml: email.html
            });
        }

        try {
            if (email.notificarApp) {
                try {
                    await enviarNotificacion({
                        user: email.notificarApp,
                        title: email.texto.titulo,
                        body: email.texto.mensajeApp,
                        dataPayload: { solicitudId: nuevoCupon.id },
                    });
                } catch (error) {
                    console.error("[Notificacion]", error);
                }
            }
        } catch (error) {
            console.error("[Notificacion]", error);
        }

    } catch (error) {
        console.error('Error en notificaciones de cupones:', error);
        // throw error;
    }
}




module.exports = { guardarCupones, getAprobador, notificarCupones, actualizarCupon };