const Cupones = require('../../models/pioapp/tbl_cupones.model.js');
const active = require('../../controllers/core/active_directory.controller.js'); //Obtener manager
const initEmpleadoModel = require('../../models/nomina/tEmpleado.model');
const { Op } = require('sequelize');
const sequelize = require('../../configuration/db.js');
const UsersModel = require('../../models/pioapp/users.model');
const { enviarCorreo, enviarCorreoConAdjunto } = require('../../integrations/notificaciones/mailClient');
const { buildCuponAprobacionHtml, firmarTokenAprobacion, verificarTokenAprobacion } = require('../../integrations/notificaciones/formats/CuponNotification.format.js');
const { crearArchivoCsv, COLUMNAS_CUPONES } = require('../../integrations/notificaciones/formats/CuponNotificationFile.format.js')
const path = require('path');
const fs = require('fs/promises');
const { firmarTokenDescarga, CARPETA_CSV, verificarTokenDescarga, buildCuponesDescargaHtml } = require('../../integrations/notificaciones/formats/CuponNotificationFile.format.js')
const { generarVerificador } = require('../../utils/cryptof.js')
const { isEmpty } = require('../../utils/formatters.js')
const { generarUrlGoogleWallet } = require('../../services/googleWallet.js');
const AreaModel = require('../../models/pioapp/tbl_area.model');


const REQUIRED_ALWAYS = ['tipo', 'serie', 'monto', 'fecha_inicio', 'fecha_vencimiento'];
const REQUIRED_BY_SERIE = {
    INTERNO: ['motivo'],
    EXTERNO: ['documento', 'portador', 'cantidad', 'descripcion'],
    DONACION: ['motivo'],
    DEFAULT: ['motivo']
};



// ======================================
// GET - Obtener todos los cupones
// ======================================
async function getCupones(req, res) {
    const codigo = req.user.codigo_user;
    const campo = req.query.tipo === 'aprobador' ? 'aprobador' : 'solicitante';

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);

    try {
        const atr = ['codigo_user', 'first_name', 'second_name', 'first_last_name', 'second_last_name'];

        const { rows, count } = await Cupones.findAndCountAll({
            where: {
                [campo]: codigo,
                ...(campo == "aprobador" && { status: 'PENDIENTE' })
            },
            include: [
                { model: UsersModel, as: 'usuarioS', attributes: atr, required: false },
                { model: UsersModel, as: 'usuarioA', attributes: atr, required: false }
            ],
            order: [['fecha_creacion', 'DESC'], ['id', 'DESC']],
            limit,
            offset: (page - 1) * limit
        });

        return res.status(200).json({
            success: true,
            total: count,
            page,
            limit,
            totalPages: Math.ceil(count / limit),
            data: rows
        });

    } catch (err) {
        console.error('Error al buscar cupones:', err);

        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
}


// ======================================
// GET - Obtener un cupón por ID
// ======================================
async function getCuponById(req, res) {
    try {

        const { id } = req.params;

        const cupon = await Cupones.findByPk(id);

        if (!cupon) {
            return res.status(404).json({
                success: false,
                message: 'Cupón no encontrado'
            });
        }

        return res.status(200).json({
            success: true,
            data: cupon
        });

    } catch (err) {
        console.error('Error al buscar cupón:', err);

        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
}


// ======================================
// POST - Crear un cupón  
// ======================================

async function createCupon(req, res) {
    try {
        const {
            tipo,
            serie,
            monto,
            motivo,
            documento,
            portador,
            descripcion,
            cantidad,
            fecha_inicio,
            fecha_vencimiento,
            fecha_canjeo,
            status,
            email_aprobador,
            email_solicitante
        } = req.body;

        const solicitante = req.user.codigo_user;
        const consultaAprobador = await getAprobador(req.user.id_jefe);
        const aprobador = consultaAprobador?.codigo_user;

        // Required fields for this serie
        const body = req.body;
        const serieKey = String(serie ?? '').toUpperCase();
        const required = [
            ...REQUIRED_ALWAYS,
            ...(REQUIRED_BY_SERIE[serieKey] ?? REQUIRED_BY_SERIE.DEFAULT)
        ];

        const missing = required.filter((campo) => isEmpty(body[campo]));
        if (missing.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Faltan campos obligatorios',
                campos: missing
            });
        }

        if (!solicitante || !aprobador) {
            return res.status(400).json({
                success: false,
                message: 'No se pudo determinar el solicitante o el aprobador'
            });
        }

        const montoNum = Number(monto);
        if (!Number.isFinite(montoNum) || montoNum <= 0) {
            return res.status(400).json({
                success: false,
                message: 'El monto no puede ser negativo o igual a 0'
            });
        }

        const cantidadNum = isEmpty(cantidad) ? 1 : Number(cantidad);
        if (!Number.isInteger(cantidadNum) || cantidadNum < 1) {
            return res.status(400).json({
                success: false,
                message: 'La cantidad debe ser un entero mayor a 0'
            });
        }

        if (new Date(fecha_vencimiento) < new Date(fecha_inicio)) {
            return res.status(400).json({
                success: false,
                message: 'La fecha de vencimiento no puede ser anterior a la fecha de inicio'
            });
        }

        const monto_total = Math.round(cantidadNum * montoNum * 100) / 100;

        if (tipo == "EXTERNO" && cantidad > 1) {
            const cuponesCreados = await Cupones.sequelize.transaction(async (transaction) => {
                const creados = [];

                for (let i = 0; i < cantidadNum; i++) {
                    const cupon = await Cupones.create({
                        tipo,
                        serie,
                        monto: montoNum,
                        motivo: motivo?.trim() || null,
                        documento: documento?.trim() || null,
                        portador: portador?.trim() || null,
                        descripcion: descripcion?.trim() || null,
                        fecha_inicio,
                        fecha_vencimiento,
                        fecha_canjeo: fecha_canjeo || null,
                        solicitante,
                        aprobador,
                        status: 'APROBADO',
                        fecha_creacion: new Date(),
                        email_solicitante,
                        email_aprobador
                    }, { transaction });

                    const verificador = generarVerificador(cupon.id, serie);
                    await cupon.update({ verificador }, { transaction });

                    creados.push(cupon);
                }

                return creados;
            });

            const archivo = await crearArchivoCsv('cupones', COLUMNAS_CUPONES, cuponesCreados);

            const tokenDescarga = firmarTokenDescarga(archivo.nombre);
            const linkDescarga = `${process.env.APP_NOTIFICATIONS}/cupones/descargar/${tokenDescarga}`;

            try {
                if (email_solicitante) {
                    await enviarCorreo({
                        emisor: 'ALISA',
                        emailReceptor: email_solicitante,
                        asunto: 'Cupones generados',
                        bodyHtml: buildCuponesDescargaHtml({ cantidad: cuponesCreados.length, serie, linkDescarga })
                    });
                }
            } catch (mailErr) {
                console.error('Error al enviar correo con enlace de descarga:', mailErr);
            }

            return res.status(201).json({
                success: true,
                message: `${cuponesCreados.length} cupones creados correctamente`,
                data: cuponesCreados
            });

        } else {
            const nuevoCupon = await Cupones.sequelize.transaction(async (transaction) => {
                const cupon = await Cupones.create({
                    tipo,
                    serie,
                    monto: montoNum,
                    monto_total,
                    motivo: motivo?.trim() || null,
                    documento: documento?.trim() || null,
                    portador: portador?.trim() || null,
                    descripcion: descripcion?.trim() || null,
                    fecha_inicio,
                    fecha_vencimiento,
                    fecha_canjeo: fecha_canjeo || null,
                    solicitante,
                    aprobador,
                    status: tipo == "DONACION" ? "APROBADO" : 'PENDIENTE',
                    fecha_creacion: new Date(),
                    email_solicitante,
                    email_aprobador
                }, { transaction });

                const verificador = await generarVerificador(cupon.id, serie);
                await cupon.update({ verificador }, { transaction });

                return cupon;
            });
            const token = firmarTokenAprobacion(nuevoCupon);
            const linkAprobar = `${process.env.APP_NOTIFICATIONS}/cupones/aprobar/${token}`;
            const bodyHtml = buildCuponAprobacionHtml(nuevoCupon, req.user.nombre ?? solicitante, linkAprobar);

            await enviarCorreo({
                emisor: 'ALISA',
                emailReceptor: email_aprobador,
                asunto: `Solicitud aprobacion de cupones`,
                bodyHtml
            });
            return res.status(201).json({
                success: true,
                message: 'Cupón creado correctamente',
                data: nuevoCupon
            });
        }






    } catch (err) {
        console.error('Error al crear cupón:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}


// ======================================
// PUT - Actualizar un cupón
// ======================================
async function updateCupon(req, res) {
    try {

        const { id } = req.params;

        const cupon = await Cupones.findByPk(id);

        if (!cupon) {
            return res.status(404).json({
                success: false,
                message: 'Cupón no encontrado'
            });
        }
        const statusAnterior = cupon.status;
        const camposPermitidos = [
            'serie',
            'numero',
            'verificador',
            'monto',
            'fecha_creacion',
            'fecha_vencimiento',
            'fecha_canjeo',
            'solicitante',
            'aprobador',
            'status'
        ];

        const datosActualizacion = {};

        for (const campo of camposPermitidos) {
            if (Object.prototype.hasOwnProperty.call(req.body, campo)) {
                datosActualizacion[campo] = req.body[campo];
            }
        }

        if (
            datosActualizacion.monto !== undefined &&
            (!Number.isFinite(Number(datosActualizacion.monto)) ||
                Number(datosActualizacion.monto) <= 0)
        ) {
            return res.status(400).json({
                success: false,
                message: 'El monto debe ser un número mayor que cero'
            });
        }

        const cambioStatus =
            datosActualizacion.status !== undefined &&
            datosActualizacion.status !== statusAnterior;

        await cupon.update(datosActualizacion);

        const urlGoogleWallet = generarUrlGoogleWallet(cupon);

        if (cambioStatus && cupon.email_solicitante) {
            await enviarCorreo({
                emisor: 'ALISA',
                emailReceptor: cupon.email_solicitante,
                asunto: `Actualización status cupon`,
                bodyHtml: `La solicitud del cupon
                 ${cupon.serie}-${cupon.id}-${cupon.verificador} fue ${datosActualizacion.status}
              
                 <a href="${urlGoogleWallet}">
                    <img
                        src="https://developers.google.com/static/wallet/images/add-to-google-wallet-button.png"
                        alt="Agregar a Google Wallet"
                        style="width:200px;height:auto;"
                    />
                </a>
                 
                 `
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Cupón actualizado correctamente',
            data: cupon
        });

    } catch (err) {
        console.error('Error al actualizar cupón:', err);

        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
}


// ======================================
// DELETE - Eliminar un cupón
// ======================================
async function deleteCupon(req, res) {
    try {

        const { id } = req.params;

        const cupon = await Cupones.findByPk(id);

        if (!cupon) {
            return res.status(404).json({
                success: false,
                message: 'Cupón no encontrado'
            });
        }

        await cupon.destroy();

        return res.status(200).json({
            success: true,
            message: 'Cupón eliminado correctamente'
        });

    } catch (err) {
        console.error('Error al eliminar cupón:', err);

        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
}

async function getJefeInmediato(req, res) {
    const aprobador = await getAprobador(req.user.id_jefe);
    if (!aprobador) {
        return res.status(404).json({
            success: false,
            message: 'Jefe inmediato no encontrado'
        });
    }
    return res.status(200).json(
        {
            nombre: aprobador.first_name + " " + aprobador.first_last_name,
            codigo: aprobador.codigo_user,
            mail_jefe: aprobador.email_office,
            mail_solicitante: req.user.email_office
        }

    )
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




/*
APROBACIONES CORREO
*/
const pagina = (titulo, mensaje, boton = '') => `
<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title></head>
<body style="font-family:Arial,sans-serif;display:flex;justify-content:center;padding:48px;">
  <div style="max-width:420px;text-align:center;">
    <h2>${titulo}</h2><p>${mensaje}</p>${boton}
  </div>
</body></html>`;

async function confirmarAprobacion(req, res) {
    try {
        const { cuponId } = verificarTokenAprobacion(req.params.token);
        const cupon = await Cupones.findByPk(cuponId);

        if (!cupon) return res.status(404).send(pagina('Cupón no encontrado', ''));
        if (cupon.status !== 'PENDIENTE')
            return res.send(pagina('Solicitud ya procesada', `Estado actual: ${cupon.status}`));

        return res.send(pagina(
            'Aprobar cupón',
            `¿Aprobar el cupón ${cupon.serie} ${cupon.numero ?? ''} por Q ${Number(cupon.monto).toFixed(2)}?`,
            `<form method="POST" style="display:flex;gap:12px;justify-content:center;">
               <button type="submit" name="accion" value="APROBAR"
                 style="background:#2183AE;color:#fff;padding:12px 24px;border:0;border-radius:8px;font-size:16px;">
                 Aprobar
               </button>
               <button type="submit" name="accion" value="DENEGAR"
                 style="background:#DC2626;color:#fff;padding:12px 24px;border:0;border-radius:8px;font-size:16px;">
                 Denegar
               </button>
            </form>`
        ));
    } catch (err) {
        return res.status(400).send(pagina('Enlace inválido o vencido', 'Solicita uno nuevo.'));
    }
}

async function revisarPorToken(req, res) {
    try {
        const { cuponId } = verificarTokenAprobacion(req.params.token);
        const cupon = await Cupones.findByPk(cuponId);

        if (!cupon) return res.status(404).send(pagina('Cupón no encontrado', ''));
        if (cupon.status !== 'PENDIENTE')
            return res.send(pagina('Solicitud ya procesada', `Estado actual: ${cupon.status}`));

        const accion = req.body?.accion === 'DENEGAR' ? 'DENEGAR' : 'APROBAR';

        await cupon.update({ status: accion === 'DENEGAR' ? 'DENEGADO' : 'APROBADO' });




        return res.send(pagina(
            accion === 'DENEGAR' ? 'Cupón denegado' : 'Cupón aprobado',
            'La respuesta quedó registrada.'
        ));
    } catch (err) {
        return res.status(400).send(pagina('Enlace inválido o vencido', 'Solicita uno nuevo.'));
    }
}

async function descargarCsv(req, res) {
    try {
        const { archivo } = verificarTokenDescarga(req.params.token);

        const ruta = path.join(CARPETA_CSV, archivo);
        await fs.access(ruta);

        return res.download(ruta, 'cupones.csv');
    } catch (err) {
        return res.status(400).send(pagina('Enlace inválido o vencido', 'Solicita uno nuevo.'));
    }
}

async function getAreaCupon(req, res) {
    try {
        
        const area = await AreaModel.findByPk(req.user.id_area);

        if (!area) {
            return res.status(200).json({
                area: "sin area"
            })
        }

        return res.status(200).json({
            area: area.nombre
        });

    } catch (err) {
        return res.status(500).json({
            message: "Error al obtener el área",
            error: err
        });
    }
}






module.exports = {
    getCupones,
    getCuponById,
    createCupon,
    updateCupon,
    deleteCupon,
    getJefeInmediato,
    confirmarAprobacion,
    revisarPorToken,
    descargarCsv,
    getAreaCupon
};