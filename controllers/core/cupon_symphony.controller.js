const { ACCIONES } = require('../../models/pioapp/tbl_cupon_historial.model');
const Cupones = require('../../models/pioapp/tbl_cupones.model');
const UsersModel = require('../../models/pioapp/users.model');
const { actualizarCupon } = require('../../services/cupon.service');




const MENSAJE_INVALIDO = "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó";


const hoyGuatemala = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guatemala' }).format(new Date());


const soloFecha = fecha => new Date(fecha).toISOString().slice(0, 10);

function estaVigente(cupon) {
    if (!cupon.fecha_inicio || !cupon.fecha_vencimiento) return false;

    const hoy = hoyGuatemala();

    return hoy >= soloFecha(cupon.fecha_inicio) &&
        hoy <= soloFecha(cupon.fecha_vencimiento);
}



// ======================================
// GET - Obtener todos los cupones
// ======================================
async function consultarCuponMonto(req, res) {
    try {
        const { serieCupon, idVale, verificador } = req.body;

        const cupon = await Cupones.findOne({
            attributes: [
                'numero',
                'monto',
                'fecha_inicio',
                'fecha_vencimiento',               
               
            ],
            where: {
                serie: serieCupon,
                numero: idVale,
                verificador: verificador,
                status: "APROBADO"
            },
            include: [
                {
                    model: UsersModel,
                    as: 'usuarioS',
                    attributes: ['first_name', 'first_last_name'],
                    required: false
                }
                
            ],
            benchmark: true
        });

        if (!cupon || !estaVigente(cupon)) {
            return res.status(404).json({
                existe: 0,
                error: "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó"
            });
        }

        return res.status(200).json({
            existe: 1,
            montoTotal: Number(cupon.monto ?? 0),
            noDocumento: "",
            nombre: `${cupon.usuarioS?.first_name ?? ''} ${cupon.usuarioS?.first_last_name ?? ''}`.trim(),
            tipoVale: "Vale Descuento",
            idValeComida: cupon.numero,
            valido: 1,
            fechaCanje: null,
            tda_nombre: "",
            mensaje: 'Asegurese de verificar la identidad de la persona indicada.'
        });

    } catch (err) {
        console.error('Error consultarCuponMonto:', err);

        return res.status(500).json({
            existe: 0,
            error: "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó"
        });
    }
}

// ======================================
// PUT - Actualizar un cupón
// ======================================
async function canjearCupon(req, res) {
    try {
        const { serieCupon, idVale, verificador } = req.body;

        const cupon = await Cupones.findOne({
            where: {
                serie:serieCupon,
                numero:idVale,
                verificador,
                status: 'APROBADO'
            }
        });

        if (!cupon) {
            return res.status(404).json({
                existe: 0,
                mensaje: MENSAJE_INVALIDO
            });
        }

        const cuponActualizado = await actualizarCupon({
            id: cupon.id,
            datosActualizacion: {
                status: 'CANJEADO',
                fecha_canjeo: new Date(),
                empresa: req.body.empresa,
                tienda_canje: req.body.tienda,
                contador_canje: cupon.contador_canje +1
            },
            accion: ACCIONES.CANJEO,
            observacion: `Cupón canjeado en ${req.body.empresa}, tienda ${req.body.tienda}`,
            req,
            usuario: 'SIMPHONY'
        });

        return res.status(200).json({
            validado: 1,
            montoTotal: cupon.monto
        });

    } catch (error) {
        console.error('Error al canjear cupón:', error);

        return res.status(500).json({
            success: false,
            message: 'Error al canjear el cupón.'
        });
    }
}




module.exports = {
    consultarCuponMonto,
    canjearCupon

}