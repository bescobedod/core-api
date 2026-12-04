require('dotenv').config();

const { Op } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');

const Cupon = require('../../models/pioapp/tbl_cupones.model');
const CuponHistorico = require('../../models/pioapp/tbl_cupones_historic.model');


async function archivarCupones() {
    const transaction = await sequelizePioApp.transaction();

    try {
        console.log(`[${new Date().toISOString()}] Starting coupon archival...`);

        const fechaLimite = new Date();
        fechaLimite.setDate(fechaLimite.getDate() - 30);

        const cupones = await Cupon.findAll({
            where: {
                status: {
                    [Op.in]: ['APROBADO', 'DENEGADO']
                },
                fecha_vencimiento: {
                    [Op.lt]: fechaLimite
                }
            },
            transaction,
            raw: true
        });

        if (cupones.length === 0) {
            console.log('No coupons to archive.');
            await transaction.commit();
            return;
        }


        const historicos = cupones.map(cupon => ({
            id: cupon.id,
            tipo: cupon.tipo,
            serie: cupon.serie,
            verificador: cupon.verificador,
            documento: cupon.documento,
            portador: cupon.portador,
            motivo: cupon.motivo,
            descripcion: cupon.descripcion,
            monto: cupon.monto,
            monto_total: cupon.monto_total,
            fecha_inicio: cupon.fecha_inicio,
            fecha_vencimiento: cupon.fecha_vencimiento,
            fecha_canjeo: cupon.fecha_canjeo,
            fecha_creacion: cupon.fecha_creacion,
            solicitante: cupon.solicitante,
            email_solicitante: cupon.email_solicitante,
            aprobador: cupon.aprobador,
            email_aprobador: cupon.email_aprobador,
            status: cupon.status,
            empresa: cupon.empresa,
            tienda_canje: cupon.tienda_canje
        }));


        const resultado = await CuponHistorico.bulkCreate(
            historicos,
            {
                transaction,
                returning: true,
                validate: true
            }
        );

        const ids = cupones.map(cupon => cupon.id);

        await Cupon.destroy({
            where: {
                id: {
                    [Op.in]: ids
                }
            },
            transaction
        });

        await transaction.commit();

        console.log(`${cupones.length} coupons successfully archived.`);

    } catch (error) {
        await transaction.rollback();

        console.error('Error archiving coupons:', error);
        process.exitCode = 1;

    } finally {
        await sequelizePioApp.close();
    }
}

archivarCupones();