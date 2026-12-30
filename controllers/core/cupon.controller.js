const fs = require('fs/promises');
const path = require('path');
const { Op } = require('sequelize');
const Cupones = require('../../models/pioapp/tbl_cupones.model.js');
const CuponesItems = require('../../models/pioapp/tbl_cupones_items.model.js');
const CuponesProductos = require('../../models/pioapp/tbl_cupones_productos.model.js');
const { ACCIONES, HistorialCupones } = require('../../models/pioapp/tbl_cupon_historial.model.js');
const UsersModel = require('../../models/pioapp/users.model.js');
const AreaModel = require('../../models/pioapp/tbl_area.model.js');
const EmpresaModel = require('../../models/core/tbl_empresa.model.js');
const { verificarTokenAprobacion } = require('../../integrations/notificaciones/formats/CuponNotification.format.js');
const { CARPETA_CSV, verificarTokenDescarga } = require('../../integrations/notificaciones/formats/CuponNotificationFile.format.js');
const { actualizarCupon, getAprobador, guardarCupones, notificarCupones } = require('../../services/cupon.service.js');
const { generarCuponPdf } = require('../../services/cuponPdf.js');
const { generarUrlCorta, generarUrlGoogleWallet } = require('../../services/googleWallet.js');
const { isEmpty } = require('../../utils/formatters.js');
const { pagina } = require('../../views/cupon.js');

// ======================================
// CONSTANTES
// ======================================
const REQUIRED_ALWAYS = ['tipo', 'serie', 'monto', 'fecha_inicio', 'fecha_vencimiento'];
const REQUIRED_BY_SERIE = {
    INTERNO: ['motivo'],
    EXTERNO: ['documento', 'portador', 'cantidad', 'descripcion'],
    DONACION: ['motivo'],
    DEFAULT: ['motivo']
};

// ======================================
// CONSULTAS
// ======================================
// GET - Obtener cupones por solicitante o por aprobador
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

// GET - Obtener todos los cupones con diferentes filtros
async function getAllCupones(req, res) {
    const codigo = req.user.codigo_user;

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 10, 1),
        100
    );

    const empresas = await EmpresaModel.findAll({
        attributes: ['id', 'nombre', 'codigo'],
        where: {
            esta_activo: true
        }
    });

    const {
        tipoConsulta = 'general',
        numero,
        serie,
        verificador,
        desde,
        hasta,
        status,
        tipo,
    } = req.query;

    try {
        const tiposPermitidos = ['general', 'solicitante', 'aprobador'];

        if (!tiposPermitidos.includes(tipoConsulta)) {
            return res.status(400).json({
                success: false,
                error: 'Tipo de consulta no válido'
            });
        }


        const where = {};

        if (tipo?.trim()) {
            where.tipo = tipo.trim();
        }

        if (numero?.trim()) {
            where.numero = numero.trim();
        }

        if (serie?.trim()) {
            where.serie = { [Op.iLike]: `%${serie.trim()}%` };
        }


        if (verificador?.trim()) {
            where.verificador = {
                [Op.iLike]: `%${verificador.trim()}%`
            };
        }

        if (desde || hasta) {
            const rangoInicio = {};   // fecha sin hora: se comparan los strings
            const rangoCanje = {};    // fecha con hora: día de Guatemala

            if (desde) {
                rangoInicio[Op.gte] = desde;
                rangoCanje[Op.gte] = new Date(`${desde}T00:00:00.000-06:00`);
            }

            if (hasta) {
                rangoInicio[Op.lte] = hasta;

                const fechaHasta = new Date(`${hasta}T00:00:00.000-06:00`);
                fechaHasta.setUTCDate(fechaHasta.getUTCDate() + 1);
                rangoCanje[Op.lt] = fechaHasta;
            }

            where[Op.and] = [
                ...(where[Op.and] || []),
                {
                    [Op.or]: [
                        { fecha_inicio: rangoInicio },
                        { fecha_canjeo: rangoCanje }
                    ]
                }
            ];
        }

        if (status?.trim() && status != "Todos") {
            where.status = status.trim();
        }
        const usuarioS = {
            model: UsersModel,
            as: 'usuarioS',
            attributes: [
                'codigo_user',
                'first_name',
                'second_name',
                'first_last_name',
                'second_last_name'
            ],
            required: tipoConsulta != "general"
        };

        const usuarioA = {
            model: UsersModel,
            as: 'usuarioA',
            attributes: [
                'codigo_user',
                'first_name',
                'second_name',
                'first_last_name',
                'second_last_name'
            ],
            required: tipoConsulta != "general"
        };
    
        if (tipoConsulta === 'solicitante') {
            usuarioS.where = { codigo_user: codigo };
        }

        if (tipoConsulta === 'aprobador') {
            usuarioA.where = { codigo_user: codigo };        
            where.status = 'PENDIENTE';
        }

        const { rows, count } = await Cupones.findAndCountAll({
            where,
            include: [usuarioS, usuarioA],
            order: [

                ['id', 'DESC']
            ],
            limit,
            offset: (page - 1) * limit,
            distinct: true
        });

        const data = rows.map(cupon => {
            const item = cupon.toJSON();
            const esPropio = item.solicitante == req.user.codigo_user;
            const prefijo = String(item.solicitante).slice(0, 2).toUpperCase();
            const empresaUsuario = empresas.find(e => e.codigo?.trim().toUpperCase() === prefijo);
            const empresa = item.tipo == "INTERNO"
                ? (empresaUsuario?.nombre ?? "N/A")
                : "N/A";
            return {
                ...item,
                propio: esPropio,
                empresa: empresa
            };
        });

        return res.status(200).json({
            success: true,
            total: count,
            page,
            limit,
            totalPages: Math.ceil(count / limit),
            data: data
        });

    } catch (err) {
        console.error('Error al buscar cupones:', err);

        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
}

// GET - Obtener un cupón por ID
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

// GET - Obtener el historial de un cupón
async function getHistorialCupon(req, res) {
    try {
        const { id } = req.params;

        const historial = await HistorialCupones.findAll({
            where: { cupon_id: id },
            include: [{
                model: UsersModel,
                as: 'usuario',
                attributes: ['codigo_user']
            }],
            order: [['fecha_accion', 'DESC']]
        });

        return res.status(200).json({
            success: true,
            data: historial
        });

    } catch (err) {
        console.error('Error al consultar historial:', err);

        return res.status(500).json({
            success: false,
            message: 'Error al consultar el historial'
        });
    }
}

// ======================================
// CREACIÓN, ACTUALIZACIÓN Y ELIMINACIÓN
// ======================================
// POST - Crear un cupón
async function createCupon(req, res) {
    try {
        const {
            tipo,
            serie,
            monto,
            cantidad,
            fecha_inicio,
            fecha_vencimiento,
        } = req.body;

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
        let cuponesCreados;
        switch (tipo) {
            case "EXTERNO":
                cuponesCreados = await guardarCupones({
                    ...req.body,
                    montoNum,
                    status: 'APROBADO',
                }, cantidadNum, req);
                break;
            case "INTERNO":
                cuponesCreados = await guardarCupones({
                    ...req.body,
                    montoNum,
                    status: 'PENDIENTE',
                }, cantidadNum, req);
                break;
            case "DONACION":
                cuponesCreados = await guardarCupones({
                    ...req.body,
                    montoNum,
                    status: 'APROBADO',
                }, cantidadNum, req);
                break;
            default:
                cuponesCreados = await guardarCupones({
                    ...req.body,
                    montoNum,
                    status: 'PENDIENTE',
                }, cantidadNum, req);
                break;
        }

        await notificarCupones({
            cuponesCreados,
            cantidad: cantidadNum,
            usuario: req.user
        });


        return res.status(201).json({
            success: true,
            message: 'Cupón creado correctamente',
            data: cuponesCreados
        });

    } catch (err) {
        console.error('Error al crear cupón:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// POST - Crear un cupón de cumpleaños
async function createCuponBirthday(req, res) {
    try {
        const {
            tipo,
            serie,
            monto,
            cantidad,
            fecha_inicio,
            fecha_vencimiento,
        } = req.body;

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
        let cuponesCreados;
        const user = await UsersModel.findOne({
            where: { codigo_user: req.body.codigo_user },
            limit: 1
        })
        req.user = user;
        cuponesCreados = await guardarCupones({
            ...req.body,
            montoNum,
            status: 'APROBADO',
        }, cantidadNum, req);

        return res.status(201).json({
            success: true,
            message: 'Cupón creado correctamente',
            data: cuponesCreados
        });

    } catch (err) {
        console.error('Error al crear cupón:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// PUT - Actualizar un cupón
async function updateCupon(req, res) {
    try {
        const { id } = req.params;

        const camposPermitidos = [
            'serie', 'numero', 'verificador', 'monto',
            'fecha_creacion', 'fecha_vencimiento',
            'fecha_canjeo', 'solicitante', 'status'
        ]; 

        const datosActualizacion = {};
        for (const campo of camposPermitidos) {
            if (Object.prototype.hasOwnProperty.call(req.body, campo)) {
                datosActualizacion[campo] = req.body[campo];
            }
        }

        if (datosActualizacion.monto !== undefined &&
            (!Number.isFinite(Number(datosActualizacion.monto)) ||
                Number(datosActualizacion.monto) <= 0)) {
            return res.status(400).json({
                success: false,
                message: 'El monto debe ser un número mayor que cero'
            });
        }

        const cuponActual = await Cupones.findByPk(id);

        if (!cuponActual) {
            return res.status(404).json({
                success: false,
                message: 'Cupón no encontrado'
            });
        }

        const cambioStatus =
            datosActualizacion.status !== undefined &&
            datosActualizacion.status !== cuponActual.status;

        const codigoUsuario = String(req.user.codigo_user ?? '').trim();
        const codigoAprobador = String(cuponActual.aprobador ?? '').trim();

        const requiereAprobador =
            cambioStatus &&
            cuponActual.tipo === 'INTERNO' &&
            datosActualizacion.status === 'APROBADO';

        if (requiereAprobador && (!codigoUsuario || codigoUsuario !== codigoAprobador)) {
            return res.status(403).json({
                success: false,
                message: 'Solo el aprobador asignado puede aprobar el cupón'
            });
        }

        const cupon = await actualizarCupon({
            id,
            datosActualizacion,
            usuario: req.user,
            accion: ACCIONES.MODIFICACION,
            observacion: 'Se modificó el cupón',
            req,
            usuario: req.user.codigo_user
        });

        if (cambioStatus && cupon.email_solicitante) {
            await notificarCupones({
                cuponesCreados: cupon,
                cantidad: 1,
                usuario: req.user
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

// DELETE - Eliminar un cupón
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

// ======================================
// DATOS DEL SOLICITANTE
// ======================================
// GET - Obtener el jefe inmediato (aprobador) del usuario
async function getJefeInmediato(req, res) {

    const aprobador = await getAprobador(req.user.id_jefe);
    if (!aprobador) {
        return res.status(200).json({
            nombre: "",
            codigo: "",
            mail_jefe: "",
            mail_solicitante: req.user.email_office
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

// GET - Obtener el área del usuario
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

// ======================================
// APROBACIONES POR CORREO
// ======================================
// Mostrar la página de confirmación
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

// Aprobar o denegar un cupón por token
async function revisarPorToken(req, res) {
    try {
        const { cuponId } = verificarTokenAprobacion(req.params.token);

        const cuponActual = await Cupones.findByPk(cuponId);

        if (!cuponActual)
            return res.status(404).send(pagina('Cupón no encontrado', ''));

        if (cuponActual.status !== 'PENDIENTE')
            return res.send(pagina(
                'Solicitud ya procesada',
                `Estado actual: ${cuponActual.status}`
            ));

        const esDenegacion = req.path.includes('/denegar/');

        const nuevoStatus = esDenegacion ? 'DENEGADO' : 'APROBADO';

        const cupon = await actualizarCupon({
            id: cuponId,
            datosActualizacion: { status: nuevoStatus },
            accion: esDenegacion ? ACCIONES.RECHAZO : ACCIONES.APROBACION,
            observacion: esDenegacion ? 'Cupón denegado' : 'Cupón aprobado',
            req,
            usuario: cuponActual.aprobador ?? 'CORREO',
            origen: 'CORREO'
        });

        await notificarCupones({
            cuponesCreados: cupon,
            cantidad: 1,
            usuario: req.user
        });

        return res.send(pagina(
            esDenegacion ? 'Cupón denegado' : 'Cupón aprobado',
            'La respuesta quedó registrada.'
        ));

    } catch (err) {
        console.error(err);
        return res.status(400).send(
            pagina('Enlace inválido o vencido', 'Solicita uno nuevo.')
        );
    }
}

// ======================================
// DESCARGAS Y WALLET
// ======================================
// Descargar el CSV de cupones por token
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

// Descargar el PDF de un cupón por token
async function descargarPdf(req, res) {
    const { cuponId } = verificarTokenAprobacion(req.params.token);

    try {
        const cupon = await Cupones.findByPk(cuponId, {
            include: [
                {
                    model: UsersModel,
                    as: 'usuarioS',
                    attributes: [
                        'codigo_user',
                        'first_name',
                        'second_name',
                        'first_last_name',
                        'second_last_name'
                    ],
                    required: true
                },
                {
                    model: UsersModel,
                    as: 'usuarioA',
                    attributes: [
                        'codigo_user',
                        'first_name',
                        'second_name',
                        'first_last_name',
                        'second_last_name'
                    ],
                    required: true
                }
            ]
        });
        if (!cupon) return res.status(404).send("Cupón no encontrado");

        const pdf = await generarCuponPdf(cupon);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="CUPON-${cupon.serie}-${cupon.id}.pdf"`
        );
        res.send(pdf);
    } catch (error) {
        console.error(error);
        res.status(500).send("No se pudo generar el PDF");
    }
}

// GET - Obtener la URL corta de un cupón
async function getRedirectUrl(req, res) {
    try {
        const cuponId = req.params.id;
        const cupon = await Cupones.findOne({ where: { id: cuponId } });
        return res.status(200).json({ url: generarUrlCorta(cupon) });
    } catch (e) {
        return res.status(400).json({ error: e.message });
    }
}

// Redirigir a Google Wallet
async function getUrlWallet(req, res) {
    const cuponId = req.params.id;
    const cupon = await Cupones.findOne({ where: { id: cuponId } });

    const verificadorBD = String(cupon?.verificador ?? '').trim();
    const verificadorURL = String(req.params.verificador ?? '').trim();

    if (!cupon || verificadorBD !== verificadorURL) {
        return res.status(404).send('Cupón no encontrado');
    }



    try {
        return res.redirect(302, generarUrlGoogleWallet(cupon));
    } catch (e) {
        return res.status(400).send(e.message);
    }
}

// ======================================
// SISTEMAS EXTERNOS (GENESIS)
// ======================================
// GET - Obtener cupones con sus productos
async function getCuponesExternal(req, res) {


    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 10, 1),
        100
    );

    const {
        serie,
        status,
        item_code,
        disponible,
        api_token,
        generado,
    } = req.query;

    try {
        const where = {};

        if (serie?.trim()) {
            const lista = serie.split(',').map(s => s.trim()).filter(Boolean);
          
            const exactas = lista.filter(s => !s.endsWith('*'));
            const prefijos = lista.filter(s => s.endsWith('*')).map(s => s.slice(0, -1));

            if (prefijos.length) {
                where.serie = {
                    [Op.or]: [
                        ...(exactas.length ? [{ [Op.in]: exactas }] : []),
                        ...prefijos.map(p => ({ [Op.startsWith]: p }))
                    ]
                };
            } else if (exactas.length) {
                where.serie = { [Op.in]: exactas };
            }
        }

        if (status?.trim() && status != "Todos") {
            where.status = status.trim();
        }

        if (item_code?.trim()) {
            where.item_code = item_code.trim();
        }

        // Disponible: aprobado, sin api_token asignado y no vencido
        if (disponible === 'true') {
            const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guatemala' }).format(new Date());
            where.status = 'APROBADO';
            where.api_token = null;
            where.fecha_vencimiento = { [Op.gte]: hoy };
        }

        if (generado === 'true') {
            where.api_token = { [Op.ne]: null };
        }

        if (api_token?.trim()) {
            where.api_token = api_token.trim();
        }


        const { rows, count } = await Cupones.findAndCountAll({
            where,
            include: [{
                model: CuponesItems,
                as: 'items',
                attributes: ['id', 'cupon_id', 'producto_id', 'cantidad'],
                separate: true,
                include: [{
                    model: CuponesProductos,
                    as: 'producto',
                    attributes: ['id', 'item_code', 'item_name', 'description', 'price', 'image']
                }]
            }],
            order: [

                ['id', 'DESC']
            ],
            limit,
            offset: (page - 1) * limit,
            distinct: true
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

// POST - Crear un cupón externo
async function createExternalCupon(req, res) {
    try {
        const {
            serie,
            monto,
            cantidad,
            fecha_inicio,
            fecha_vencimiento,
            tipo,
            motivo,
        } = req.body;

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

        req.user.codigo_user = process.env.CUPON_CODIGO_USER ?? "AL9914";
        req.user.id_jefe = process.env.CUPON_ID_JEFE ?? "9914";
        const cuponesCreados = await guardarCupones({
            ...req.body,
            montoNum,
            status: 'APROBADO',
            origen: 'EXTERNO'
        }, cantidadNum, req);

        return res.status(201).json({
            success: true,
            message: 'Cupón creado correctamente',
            data: cuponesCreados
        });

    } catch (err) {
        console.error('Error al crear cupón:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// PUT - Asignar api_token a un cupón externo
async function assignApiToken(req, res) {
    try {
        const id = Number(req.params.id);
        const apiToken = Number(req.body.api_token);

        if (![id, apiToken].every((n) => Number.isInteger(n) && n > 0)) {
            return res.status(400).json({
                success: false,
                message: 'id y api_token deben ser enteros mayores a 0'
            });
        }

        const cupon = await actualizarCupon({
            id,
            datosActualizacion: { api_token: apiToken },
            observacion: `Se asigno api_token ${apiToken}`,
            req,
            usuario: 'GENESIS'
        });

        if (!cupon) {
            return res.status(404).json({ success: false, message: 'Cupón no encontrado' });
        }

        return res.status(200).json({ success: true, data: cupon });

    } catch (err) {
        if (err.code === 'CUPON_NO_DISPONIBLE') {
            return res.status(409).json({ success: false, message: err.message });
        }

        console.error('Error al asignar api_token:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

module.exports = {
    // Consultas
    getCupones,
    getAllCupones,
    getCuponById,
    getHistorialCupon,

    // Creación, actualización y eliminación
    createCupon,
    createCuponBirthday,
    updateCupon,
    deleteCupon,

    // Datos del solicitante
    getJefeInmediato,
    getAreaCupon,

    // Aprobaciones por correo
    confirmarAprobacion,
    revisarPorToken,

    // Descargas y wallet
    descargarCsv,
    descargarPdf,
    getRedirectUrl,
    getUrlWallet,

    // Sistemas externos (Genesis)
    getCuponesExternal,
    createExternalCupon,
    assignApiToken
};
