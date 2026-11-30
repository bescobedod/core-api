const Cupones = require('../../models/core/tbl_cupones.model');
const active = require('../../controllers/core/active_directory.controller.js'); //Obtener manager
const initEmpleadoModel = require('../../models/nomina/tEmpleado.model');
const crypto = require('crypto');
const { Op } = require('sequelize');
const  sequelize  = require('../../configuration/db.js');

// ======================================
// GET - Obtener todos los cupones
// ======================================
async function getCupones(req, res) {
    try {

        const cupones = await Cupones.findAll({
            order: [['fecha_creacion', 'DESC']]
        });

        return res.status(200).json({
            success: true,
            total: cupones.length,
            data: cupones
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
            serie,
            numero,            
            monto,
            fecha_creacion,
            fecha_vencimiento,
            fecha_canjeo,
            status
        } = req.body;

        const solicitante = req.user.codigo_user;
        const aprobador = await getAprobador(req.user.codigo_user);


        // Validaciones básicas
        if (
            !serie ||
            !numero ||
            monto === undefined ||
            monto === null ||
            !fecha_creacion ||
            !fecha_vencimiento ||
            !solicitante ||
            !aprobador
        ) {
            return res.status(400).json({
                success: false,
                message: 'Faltan campos obligatorios'
            });
        }

        if (!Number.isFinite(Number(monto)) || Number(monto) < 0) {
            return res.status(400).json({
                success: false,
                message: 'El monto no puede ser negativo'
            });
        }

        const verificador = generarVerificador(numero,serie);


        const nuevoCupon = await Cupones.create({
            serie,
            numero,
            verificador,
            monto,
            fecha_creacion,
            fecha_vencimiento,
            fecha_canjeo: fecha_canjeo || null,
            solicitante,
            aprobador,
            status: status || 'PENDIENTE'
        });

        return res.status(201).json({
            success: true,
            message: 'Cupón creado correctamente',
            data: nuevoCupon
        });

    } catch (err) {
        console.error('Error al crear cupón:', err);

        return res.status(500).json({
            success: false,
            error: err.message
        });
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

        await cupon.update(datosActualizacion);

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

async function getJefeInmediatio(req,res){
    const aprobador = await getAprobador(req.user.codigo_user);
    return res.status(200).json({nombre:aprobador})
}


async function getAprobador(identifier) {
    if (!identifier) return null;

    const sequelizeNomina = await sequelize.sequelizeInit('NOMINA');
    const EmpleadoModel = initEmpleadoModel(sequelizeNomina);
    const empleado = await EmpleadoModel.findOne({
        attributes: ['codEmpleadoJefe'],
        where: {
            [Op.or]: [
                { aliasCodigo: identifier },
                { email: identifier }
            ],
            
        }
    });
    console.log(empleado)
    if (!empleado?.codEmpleadoJefe) return null;

    const jefe =  await EmpleadoModel.findOne({
        where: {
            codEmpleado: empleado.codEmpleadoJefe,
            
        }
    });
    return jefe.aliasCodigo;
}

function generarVerificador(numero, serie) {
  return crypto
    .createHash('md5')
    .update(`${numero}|${serie}`, 'utf8')
    .digest('hex')
    .substring(0, 5)
    .toUpperCase();
}


module.exports = {
    getCupones,
    getCuponById,
    createCupon,
    updateCupon,
    deleteCupon,
    getJefeInmediatio
};