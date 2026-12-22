/// Empresa NOMINA -> Empresa Coreweb 
const { QueryTypes } = require("sequelize");
const  sequelizeInit  = require("../configuration/db");


const DRY = process.argv.includes('--dry'); //No guardar solo probar

async function migrateEmpresa(identifier) {
    try {
        if (!identifier) {
            throw new Error("Debe proporcionar un identifier.");
        }

        console.log(`Buscando empresa: ${identifier}`);

        const empresa = await migrateEmpresa(    
            identifier
        );

        if (!empresa) {
            throw new Error("No se encontro la empresa");
        }

       
    } catch (error) {
        console.error("Error en migración:", error.message);
        process.exitCode = 1;
    } finally {
        await initEmpleadoModel.sequelize?.close();
        await UsersModel.sequelize?.close();
    }
}

async function migrateEmpresa(identifier) {

    const sequelizeNomina = await sequelizeInit.sequelizeInit('NOMINA');
    const sequelizeCore = await sequelizeInit.sequelizeInit('CORE');
    let t;

    try {
        // 1. Leer la empresa en NOMINA
        const [empresa] = await sequelizeNomina.query(`
            SELECT nombre, codEmpresa, nombreCorto
            FROM tEmpresa
            WHERE nombreCorto = :identifier
        `, {
            replacements: { identifier },
            type: QueryTypes.SELECT
        });

        if (!empresa) {
            throw new Error(`No existe la empresa con nombreCorto = ${identifier}`);
        }

        // 2. Insertar en CORE
        t = await sequelizeCore.transaction();

        await sequelizeCore.query(`
            INSERT INTO config.tbl_empresa
                (id,nombre, sap_database, sap_user, sap_password, id_pdv, esta_activo, fecha_creacion, codigo)
            VALUES
                (gen_random_uuid(),:nombre, NULL, NULL, NULL, :idPdv, :estaActivo, CURRENT_TIMESTAMP, :codigo)
        `, {
            replacements: {
                nombre: empresa.nombre,
                idPdv: empresa.codEmpresa,
                estaActivo: true,
                codigo: empresa.nombreCorto
            },
            type: QueryTypes.INSERT,
            transaction: t
        });

        if (DRY) {
            await t.rollback();
            console.log('DRY RUN: no se guardó nada', empresa);
        } else {
            await t.commit();
            console.log('Migración terminada');
        }
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        console.error('Falló, se revirtió todo:', error);
        process.exitCode = 1;
    } finally {
        await sequelizeNomina.close();
        await sequelizeCore.close();
    }
}





const identifier = process.argv[2];

migrateEmpresa(identifier);

