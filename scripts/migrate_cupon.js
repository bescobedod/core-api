const { Op ,QueryTypes} = require('sequelize');
const { sequelizePioApp } = require('../configuration/db');           
const sequelizeInit = require('../configuration/db');     

const Cupones = require('../models/pioapp/tbl_cupones.model');            
const initValeComidaModel = require('../models/pdv/tValeComida.model');
const initValeExternoModel = require('../models/pdv/tValeExterno.model');     
const { generarVerificador } = require('../utils/cryptof');

const DRY = process.argv.includes('--dry');
const SERIE_COMIDA = 'INTERNO';     
const SERIE_EXTERNO = 'EXTERNO';  
const MIGRACION = 'AL9914'; 
const LOTE = 500;


const hoy = () => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};
const cortar = (v, n) => (v == null ? null : String(v).trim().slice(0, n));

async function  mapComida(v) {
    
    return {
        tipo: v.codEmpleado ? 'INTERNO' : 'EXTERNO',     
        serie: SERIE_COMIDA,
        numero: String(v.idValeComida),
        verificador:  await generarVerificador(v.idValeComida, SERIE_COMIDA),
        documento: cortar(v.dpi, 50),
        portador: cortar(v.nombreCliente, 100),
        motivo: cortar(v.motivo, 200),
        monto: v.montoTotal,
        monto_total: v.montoTotal,
        fecha_inicio: v.fechaInicio,
        fecha_vencimiento: v.fechaFin,
        fecha_creacion: v.fechaCrea,
        solicitante: cortar(v.solicitante ?? MIGRACION, 100),
        aprobador: cortar(v.aprobador ?? MIGRACION, 100),
        status: v.autorizadoPor ? 'APROBADO' : 'PENDIENTE',
    };
}

async function mapExterno(v) {
    return {
        tipo: 'EXTERNO',                                   
        serie: cortar(v.serie, 100) || SERIE_EXTERNO,
        numero: cortar(v.idVale, 16),
        verificador: await generarVerificador(v.idVale, v.serie),
        documento: cortar(v.noDocumento, 50),
        portador: cortar(v.nombre, 100),
        motivo: cortar(v.descripcionVale, 200),
        descripcion: cortar(v.descripcionVale, 120),
        monto: v.montoTotal,
        monto_total: v.montoTotal,
        fecha_inicio: v.fechaInicio,
        fecha_vencimiento: v.fechaFin,
        solicitante: cortar(v.solicitante ?? MIGRACION, 100),
        aprobador:  cortar(v.solicitante ?? MIGRACION, 100),
        status: 'APROBADO',
    };
}

async function insertar(filas, nombre, t) {
    if (!filas.length) return console.log(`${nombre}: nada que migrar`);

    const existentes = await Cupones.findAll({
        where: { [Op.or]: [...new Set(filas.map((f) => f.serie))].map((s) => ({ serie: s })) },
        attributes: ['serie', 'numero'],
        raw: true,
        transaction: t,
    });
    const ya = new Set(existentes.map((e) => `${e.serie}|${e.numero}`));
    const nuevas = filas.filter((f) => !ya.has(`${f.serie}|${f.numero}`));

    for (let i = 0; i < nuevas.length; i += LOTE) {
        await Cupones.bulkCreate(nuevas.slice(i, i + LOTE), {
            transaction: t,
            ignoreDuplicates: true,   // red de seguridad por el índice único
            validate: true,
        });
    }
    console.log(`${nombre}: encontrados ${filas.length}, insertados ${nuevas.length}, ya existían ${filas.length - nuevas.length}`);
}

async function migrar() {
   const sequelizePdv = await sequelizeInit.sequelizeInit('PDV');   
  
   const comida = await sequelizePdv.query(`
    SELECT tvc.idValeComida, tvc.codEmpleado, tvc.autorizadoPor,
           tvc.motivo, tvc.montoTotal, tvc.dpi, tvc.nombreCliente, tvc.fechaCrea,
           CONVERT(varchar(10), tvc.fechaInicio, 23) AS fechaInicio,
           CONVERT(varchar(10), tvc.fechaFin, 23)    AS fechaFin,
           sol.aliasCodigo AS solicitante,
           apr.aliasCodigo AS aprobador
    FROM mydb2.dbo.tValeComida tvc
    LEFT JOIN mydb.dbo.tEmpleado sol ON sol.codEmpleado = tvc.codEmpleado
    LEFT JOIN mydb.dbo.tEmpleado apr ON apr.codEmpleado = tvc.autorizadoPor
    WHERE tvc.fechaFin >= CAST(GETDATE() AS date)
      AND tvc.fechaCanje IS NULL
      AND tvc.anuladoPor IS NULL
      AND tvc.vigencia = 1
    ORDER BY tvc.idValeComida
`, { type: QueryTypes.SELECT });

const externos = await sequelizePdv.query(`
    SELECT tve.serie, tve.idVale, tve.noDocumento, tve.nombre, tve.montoTotal,
           tve.descripcionVale, tve.codEmpleado,
           CONVERT(varchar(10), tve.fechaInicio, 23) AS fechaInicio,
           CONVERT(varchar(10), tve.fechaFin, 23)    AS fechaFin,
           sol.aliasCodigo AS solicitante
    FROM mydb2.dbo.tValeExterno tve
    LEFT JOIN mydb.dbo.tEmpleado sol ON sol.codEmpleado = tve.codEmpleado
    WHERE tve.fechaFin >= CAST(GETDATE() AS date)
      AND tve.fechaCanje IS NULL
    ORDER BY tve.numero
`, { type: QueryTypes.SELECT });

    const t = await sequelizePioApp.transaction();
    try {
      const filasI = await Promise.all(comida.map(mapComida));
        await insertar(filasI, 'ValeComida', t);
        const filasE = await Promise.all(externos.map(mapExterno));
        await insertar(filasE, 'ValeExterno', t);

        if (DRY) {
            await t.rollback();
            console.log('DRY RUN: no se guardó nada');
        } else {
            await t.commit();
            console.log('Migración terminada');
        }
    } catch (error) {
        await t.rollback();
        console.error('Falló, se revirtió todo:', error);
        process.exitCode = 1;
    } finally {
        await sequelizePdv.close();
        await sequelizePioApp.close();
    }
}

migrar();