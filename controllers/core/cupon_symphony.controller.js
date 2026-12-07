const Cupones = require('../../models/pioapp/tbl_cupones.model');
const UsersModel = require('../../models/pioapp/users.model');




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
                'id',
                'monto',
                'fecha_inicio',
                'fecha_vencimiento',               
               
            ],
            where: {
                serie: serieCupon,
                id: idVale,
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
            idValeComida: cupon.id,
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

        if (!serieCupon || !idVale || !verificador) {
            return res.status(400).json({
                success: false,
                message: 'Serie, id y verificador son obligatorios'
            });
        }

        const [filasActualizadas, cuponesActualizados] = await Cupones.update(
            { status: 'CANJEADO', fecha_canjeo: new Date(), empresa: req.body.empresa, tienda_canje: req.body.tienda },
            {
                where: {
                    serie: serieCupon,
                    id: idVale,
                    verificador,
                    status: 'APROBADO'
                },
                returning: true,
                limit: 1,
                logging: (sql, options) => {
                    console.log('SQL:', sql);
                    console.log('Valores:', options.bind);
                }
            }
        );

        if (filasActualizadas === 0) {
            return res.status(404).json({
                existe: 0,
                error: "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó"

            });
        }
        const cupon = cuponesActualizados[0];
        return res.status(200).json({
            validado: 1,
            montoTotal: cupon.monto
        });

    } catch (err) {
        console.error('Error al canjear cupón:', err);

         return res.status(404).json({
                existe: 0,
                error: "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó"

        });
    }
}




module.exports = {
    consultarCuponMonto,
    canjearCupon

}