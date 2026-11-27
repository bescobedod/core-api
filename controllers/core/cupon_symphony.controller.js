const Cupones = require('../../models/core/tbl_cupones.model');



// ======================================
// GET - Obtener todos los cupones
// ======================================
async function consultarCuponMonto(req, res) {
    try {

        const { serieCupon, idVale, verificador } = req.body;

        const cupon = await Cupones.findOne({
            where: {
                serie: serieCupon,
                numero: idVale,
                verificador: verificador
            }
        });

        if (!cupon) {
            return res.status(404).json({
                existe: 0,
                error: "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó"

            });
        }

        return res.status(200).json({
            
            
                existe: "",
                montoTotal: Number(cupon.monto ?? 0),
                noDocumento: "",
                nombre: "",
                tipoVale: "",
                idValeComida: "",
                valido: "",
                fechaCanje: "",
                tda_nombre: "",
                mensaje: 'Asegurese de verificar la identidad de la persona indicada.'
            
        });



    } catch (err) {

        return res.status(500).json({
            existe: 0,
            error: "El cupón no es valido, verifique los datos:\n- Fecha de inicio y Final\n- Número y Verificador\n- Persona que autorizó"
        });
    }


}


module.exports = {
    consultarCuponMonto
}