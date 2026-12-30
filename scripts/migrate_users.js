
const { Op } = require("sequelize");
const initEmpleadoModel = require("../models/nomina/tEmpleado.model");
const UsersModel = require("../models/pioapp/users.model");
const { sequelizeInit } = require("../configuration/db");
const bcrypt = require('bcrypt');

async function migrateUser(identifier) {
    try {
        if (!identifier) {
            throw new Error("Debe proporcionar un identifier.");
        }

        console.log(`Buscando empleado: ${identifier}`);

        const empleado = await findEmployeeInNomina(    
            identifier
        );

        if (!empleado) {
            throw new Error("No se encontró el empleado en nómina.");
        }

        const user = await createUserFromEmployee(
            UsersModel,
            empleado
        );

        console.log("Usuario migrado correctamente:");
        console.log(user);

    } catch (error) {
        console.error("Error en migración:", error.message);
        process.exitCode = 1;
    } finally {
        await initEmpleadoModel.sequelize?.close();
        await UsersModel.sequelize?.close();
    }
}

async function findEmployeeInNomina(identifier) {
    const sequelizeNomina = await sequelizeInit('NOMINA');
    const EmpleadoModel = initEmpleadoModel(sequelizeNomina);
   

    return await EmpleadoModel.findOne({
        where: {
            [Op.or]: [
                { aliasCodigo: identifier },
                { email: identifier }
            ],
        
        }
    });
}


async function createUserFromEmployee(UsersModel, empleadoResult) {
    const now = new Date();

    return await UsersModel.create({
        id_users: empleadoResult.codEmpleado,
        codigo_user: empleadoResult.aliasCodigo,
        id_rol: 2,
        first_name: empleadoResult.nombreEmpleado,
        second_name: empleadoResult.segundoNombre,
        first_last_name: empleadoResult.apellidoEmpleado,
        second_last_name: empleadoResult.segundoApellido,
        email: empleadoResult.email,
        password: bcrypt.hashSync(empleadoResult.password, 10),
        dpi: empleadoResult.noDoc,
        fecha_nacimiento: empleadoResult.fechaNac,
        direccion: empleadoResult.direccion,
        puesto_trabajo: empleadoResult.nomPuesto,
        createdAt: now,
        updatedAt: now,
        is_temporal_password: true,
        last_password_change: now,
        password_expiration_days: 60,
        division: null,
        id_departamento: null,
        id_area: null,
        id_empleado_jefe: empleadoResult.codEmpleadoJefe
    });
}


const identifier = process.argv[2];

migrateUser(identifier);
