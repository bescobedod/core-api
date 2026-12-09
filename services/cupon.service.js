const { QueryTypes } = require('sequelize');
const { buildCuponAprobacionHtml } = require('../integrations/notificaciones/formats/CuponNotification.format');
const { crearArchivoCsv, firmarTokenDescarga, buildCuponesDescargaHtml, COLUMNAS_CUPONES } = require('../integrations/notificaciones/formats/CuponNotificationFile.format');
const { enviarCorreo } = require('../integrations/notificaciones/mailClient');
const Cupones = require('../models/pioapp/tbl_cupones.model');
const UsersModel = require('../models/pioapp/users.model');
const { generarVerificador } = require('../utils/cryptof');
const { ACCIONES, HistorialCupones } = require('../models/pioapp/tbl_cupon_historial.model');
const { sequelizePioApp } = require('../configuration/db');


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

async function guardarCupones(datos, cantidad = 1, req) {
    const solicitante = req.user.codigo_user;
    const consultaAprobador = await getAprobador(req.user.id_jefe);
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
                documento: datos.documento?.trim() || null,
                portador: datos.portador?.trim() || null,
                descripcion: datos.descripcion?.trim() || null,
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

            creados.push(cupon);
        }
        const cuponH = Array.isArray(creados) ? creados[0] : creados;
        await registrarHistorial(
            {
                cupon:cuponH, usuario: req.user, accion: ACCIONES.CREACION, observacion: `Se crearon ${cantidad} cupones`,
                datosAnteriores: { monto: cuponH.monto, status: cuponH.status },
                datosNuevos: { monto: cuponH.monto, status: cuponH.status },
                req, transaction
            }
        );
        return cantidad === 1 ? creados[0] : creados;
    });
}

async function actualizarCupon({
    id,
    datosActualizacion,
    accion = ACCIONES.MODIFICACION,
    observacion,
    req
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

        const datosAnteriores = {};
        const datosNuevos = {};

        for (const campo of Object.keys(datosActualizacion)) {
            datosAnteriores[campo] = cupon.get(campo);
            datosNuevos[campo] = datosActualizacion[campo];
        }

        await cupon.update(datosActualizacion, { transaction });

        await registrarHistorial({
            cupon,
            usuario: req.user ?? '',
            accion,
            observacion,
            datosAnteriores,
            datosNuevos,
            req,
            transaction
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
    transaction
}) {

    return await HistorialCupones.create({

        cupon_id: cupon.id,
        usuario_id: usuario.codigo_user ?? '',
        accion,
        observacion,

        datos_anteriores: datosAnteriores,
        datos_nuevos: datosNuevos,

        ip_usuario: req?.ip || null,
        origen_accion: 'WEB',
        fecha_accion: new Date()

    }, { transaction });

}


async function notificarCupones({
    cuponesCreados,
    cantidad,
    usuario,

}) {
    try {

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

        const nuevoCupon = cuponesCreados;

        const email = buildCuponAprobacionHtml(
            nuevoCupon,
            usuario?.nombre ?? 'Usuario',
        );

        if (email.notificarA) {
            await enviarCorreo({
                emisor: 'PIOAPP',
                emailReceptor: email.notificarA,
                asunto: 'CUPON POLLO PINULITO',
                bodyHtml: email.html
            });
        }

    } catch (error) {
        console.error('Error en notificaciones de cupones:', error);
        // throw error;
    }
}




module.exports = { guardarCupones, getAprobador, notificarCupones ,actualizarCupon};