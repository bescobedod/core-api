const { firmarTokenAprobacion, buildCuponAprobacionHtml } = require('../integrations/notificaciones/formats/CuponNotification.format');
const { crearArchivoCsv, firmarTokenDescarga, buildCuponesDescargaHtml,COLUMNAS_CUPONES } = require('../integrations/notificaciones/formats/CuponNotificationFile.format');
const { enviarCorreo } = require('../integrations/notificaciones/mailClient');
const Cupones = require('../models/pioapp/tbl_cupones.model');
const UsersModel = require('../models/pioapp/users.model');
const { generarVerificador } = require('../utils/cryptof');
const { generarUrlGoogleWallet } = require('./googleWallet');


async function guardarCupones(datos, cantidad = 1,req) {
    const solicitante = req.user.codigo_user;
    const consultaAprobador = await getAprobador(req.user.id_jefe);
    const aprobador = consultaAprobador?.codigo_user;
    return Cupones.sequelize.transaction(async (transaction) => {
        const creados = [];

        for (let i = 0; i < cantidad; i++) {
            const cupon = await Cupones.create({
                tipo: datos.tipo,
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
                aprobador: datos.tipo == "INTERNO"?  aprobador:solicitante, //En el caso externo o donacion no hay proceso de aprobaion
                status: datos.status,
                email_solicitante: datos.email_solicitante,
                email_aprobador: datos.tipo == "INTERNO"?   datos.email_aprobador: datos.email_solicitante,
                fecha_creacion: new Date()
            }, { transaction });

            const verificador = await generarVerificador(cupon.id, datos.serie);

            await cupon.update({ verificador }, { transaction });

            creados.push(cupon);
        }

        return cantidad === 1 ? creados[0] : creados;
    });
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



async function notificarCupones({
    cuponesCreados,
    cantidad,
    serie,
    emailSolicitante,
    emailAprobador,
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

            if (emailSolicitante) {
                
                await enviarCorreo({
                    emisor: 'ALISA',
                    emailReceptor: emailSolicitante,
                    asunto: 'CUPONES GENERADOS',
                    bodyHtml: buildCuponesDescargaHtml({
                        cantidad: cuponesCreados.length,
                        serie,
                        linkDescarga
                    })
                });
            }

            return;
        }

        const nuevoCupon = cuponesCreados;

      

        const bodyHtml = buildCuponAprobacionHtml(
            nuevoCupon,
            usuario?.nombre ?? 'Usuario',                   
        );



        if (emailAprobador) {            
            await enviarCorreo({
                emisor: 'ALISA',
                emailReceptor: emailAprobador,
                asunto: 'CUPON POLLO PINULITO',
                bodyHtml
            });
        }

    } catch (error) {
        console.error('Error en notificaciones de cupones:', error);
        throw error;
    }
}




module.exports = { guardarCupones,getAprobador ,notificarCupones};