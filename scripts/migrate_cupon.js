const { Op ,QueryTypes} = require('sequelize');
const { sequelizePioApp } = require('../configuration/db');           
const sequelizeInit = require('../configuration/db');     

const Cupones = require('../models/pioapp/tbl_cupones.model');              
const CuponesItems = require('../models/pioapp/tbl_cupones_items.model');
const CuponesProductos = require('../models/pioapp/tbl_cupones_productos.model');
const { generarVerificador } = require('../utils/cryptof');

const DRY = process.argv.includes('--dry');
const SERIE_COMIDA = 'INTERNO';     
const SERIE_EXTERNO = 'EXTERNO';  
const MIGRACION = 'AL9914'; 
const LOTE = 500;

const USO = 'Uso: node <script> [--dry] [--mydb=NOMBRE] [--mydb2=NOMBRE] [--comida=ID] [--externo=[SERIE:]ID]';
const OPCIONES = ['mydb', 'mydb2', 'comida', 'externo'];


const leerArgs = (argv) => {
    const args = {};
    for (const a of argv) {
        if (a === '--dry') continue;
        const m = a.match(/^--([^=]+)=(.+)$/);
        if (!m || !OPCIONES.includes(m[1])) throw new Error(`Argumento no válido: ${a}`);
        args[m[1]] = m[2].trim();
    }
    return args;
};


const nombreBase = (v) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) throw new Error(`Nombre de base no válido: ${v}`);
    return `[${v}]`;
};

const leerConfig = () => {
    const args = leerArgs(process.argv.slice(2));
    const config = {
        mydb: nombreBase(args.mydb ?? 'mydb'),
        mydb2: nombreBase(args.mydb2 ?? 'mydb2'),
        idComida: null,
        idExterno: null,
        serieExterno: null,
        unico: args.comida !== undefined || args.externo !== undefined,
    };

    if (args.comida !== undefined) {
        if (!/^\d+$/.test(args.comida)) throw new Error('--comida debe ser un idValeComida numérico');
        config.idComida = args.comida;
    }
    if (args.externo !== undefined) {
        const corte = args.externo.lastIndexOf(':');
        config.serieExterno = corte >= 0 ? args.externo.slice(0, corte) : null;
        config.idExterno = args.externo.slice(corte + 1);
        if (!config.idExterno || config.serieExterno === '') throw new Error('--externo debe ser ID o SERIE:ID');
    }
    return config;
};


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
        item_code: v.items.size === 1 ? [...v.items.keys()][0] : null,
    };
}

async function insertar(filas, nombre, t) {
    if (!filas.length) {
        console.log(`${nombre}: nada que migrar`);
        return [];
    }

    const existentes = await Cupones.findAll({
        where: { [Op.or]: [...new Set(filas.map((f) => f.serie))].map((s) => ({ serie: s })) },
        attributes: ['serie', 'numero'],
        raw: true,
        transaction: t,
        logging:false
    });
    const ya = new Set(existentes.map((e) => `${e.serie}|${e.numero}`));
    const nuevas = filas.filter((f) => !ya.has(`${f.serie}|${f.numero}`));

    for (let i = 0; i < nuevas.length; i += LOTE) {
        await Cupones.bulkCreate(nuevas.slice(i, i + LOTE), {
            transaction: t,
            ignoreDuplicates: true,   // red de seguridad por el índice único
            validate: true,
            logging: false,
        });
    }
    console.log(`${nombre}: encontrados ${filas.length}, insertados ${nuevas.length}, ya existían ${filas.length - nuevas.length}`);
    return nuevas;
}


function agruparExternos(filas) {
    const vales = new Map();
    for (const { idValeDetalle, itemCode, cantidad, ...vale } of filas) {
        if (!vales.has(vale.idVale)) vales.set(vale.idVale, { ...vale, items: new Map() });
        if (idValeDetalle == null) continue;

        const codigo = String(itemCode ?? '').trim();
        const cant = Number(cantidad);
        if (!codigo || !Number.isInteger(cant) || cant < 1) {
            throw new Error(`Detalle ${idValeDetalle} no válido: itemCode="${codigo}", cantidad=${cantidad}`);
        }
        const { items } = vales.get(vale.idVale);
        items.set(codigo, (items.get(codigo) ?? 0) + cant);
    }
    return [...vales.values()];
}


async function insertarItems(nuevas, itemsPorCupon, t) {
    const clave = (c) => `${c.serie}|${c.numero}`;
    const conItems = new Set(nuevas.map(clave).filter((k) => itemsPorCupon.get(k)?.size));
    if (!conItems.size) {
        console.log('Items: nada que migrar');
        return 0;
    }

    const codigos = [...new Set([...conItems].flatMap((k) => [...itemsPorCupon.get(k).keys()]))];
    const productos = await CuponesProductos.findAll({
        where: { item_code: codigos },
        attributes: ['id', 'item_code'],
        raw: true,
        transaction: t,
        logging: false,
    });
    const idProducto = new Map(productos.map((p) => [p.item_code, p.id]));
    const faltantes = codigos.filter((c) => !idProducto.has(c));
    if (faltantes.length) {
        console.warn(`AVISO: items omitidos, productos que faltan en tbl_cupones_productos: ${faltantes.join(', ')}`);
    }
   
    const cupones = await Cupones.findAll({
        where: { serie: [...new Set(nuevas.map((n) => n.serie))] },
        attributes: ['id', 'serie', 'numero'],
        raw: true,
        transaction: t,
        logging: false,
    });
    const items = cupones
        .filter((c) => conItems.has(clave(c)))
        .flatMap((c) => [...itemsPorCupon.get(clave(c))]
            .filter(([codigo]) => idProducto.has(codigo))
            .map(([codigo, cantidad]) => ({ cupon_id: c.id, producto_id: idProducto.get(codigo), cantidad })));

    for (let i = 0; i < items.length; i += LOTE) {
        await CuponesItems.bulkCreate(items.slice(i, i + LOTE), { transaction: t, validate: true, logging: false });
    }
    console.log(`Items: insertados ${items.length} en ${new Set(items.map((i) => i.cupon_id)).size} de ${conItems.size} cupones con detalle`);
    return items.length;
}

async function migrar() {
   const { mydb, mydb2, idComida, idExterno, serieExterno, unico } = leerConfig();
   const sequelizePdv = await sequelizeInit.sequelizeInit('PDV');   
  

   const comida = unico && !idComida ? [] : await sequelizePdv.query(`
    SELECT tvc.idValeComida, tvc.codEmpleado, tvc.autorizadoPor,
           tvc.motivo, tvc.montoTotal, tvc.dpi, tvc.nombreCliente, tvc.fechaCrea,
           CONVERT(varchar(10), tvc.fechaInicio, 23) AS fechaInicio,
           CONVERT(varchar(10), tvc.fechaFin, 23)    AS fechaFin,
           sol.aliasCodigo AS solicitante,
           apr.aliasCodigo AS aprobador
    FROM ${mydb2}.dbo.tValeComida tvc
    LEFT JOIN ${mydb}.dbo.tEmpleado sol ON sol.codEmpleado = tvc.codEmpleado
    LEFT JOIN ${mydb}.dbo.tEmpleado apr ON apr.codEmpleado = tvc.autorizadoPor
    WHERE tvc.fechaFin >= CAST(GETDATE() AS date)
      AND tvc.fechaCanje IS NULL
      AND tvc.anuladoPor IS NULL
      AND tvc.vigencia = 1
      ${idComida ? 'AND tvc.idValeComida = :idComida' : ''}
    ORDER BY tvc.idValeComida
`, { type: QueryTypes.SELECT, replacements: { idComida }, logging:false });

const filasExternos = unico && !idExterno ? [] : await sequelizePdv.query(`
    SELECT tve.serie, tve.idVale, tve.noDocumento, tve.nombre, tve.montoTotal,
           tve.descripcionVale, tve.codEmpleado,
           CONVERT(varchar(10), tve.fechaInicio, 23) AS fechaInicio,
           CONVERT(varchar(10), tve.fechaFin, 23)    AS fechaFin,
           sol.aliasCodigo AS solicitante,
           tved.idValeDetalle, tved.itemCode, tved.cantidad
    FROM ${mydb2}.dbo.tValeExterno tve
    LEFT JOIN ${mydb2}.dbo.tValeExternoDetalle tved ON tved.serieVale = tve.serie
    LEFT JOIN ${mydb}.dbo.tEmpleado sol ON sol.codEmpleado = tve.codEmpleado
    WHERE tve.fechaFin >= CAST(GETDATE() AS date)
      AND tve.fechaCanje IS NULL
      ${idExterno ? 'AND tve.idVale = :idExterno' : ''}
      ${serieExterno ? 'AND tve.serie = :serieExterno' : ''}
    ORDER BY tve.numero
`, { type: QueryTypes.SELECT, replacements: { idExterno, serieExterno },logging:false });

    const externos = agruparExternos(filasExternos);

    const cerrar = () => Promise.all([sequelizePdv.close(), sequelizePioApp.close()]);

    if (idComida && !comida.length) console.log(`ValeComida ${idComida}: no existe o no está vigente/pendiente de canje`);
    if (idExterno && !externos.length) console.log(`ValeExterno ${idExterno}: no existe o no está vigente/pendiente de canje`);
    if (idExterno && externos.length > 1) {
        console.error(`ValeExterno ${idExterno} está en varias series (${externos.map((e) => e.serie).join(', ')}). Use --externo=SERIE:ID`);
        process.exitCode = 1;
        return cerrar();
    }

    const t = await sequelizePioApp.transaction();
    try {
      const filasI = await Promise.all(comida.map(mapComida));
        const nuevasC = await insertar(filasI, 'ValeComida', t);
        const filasE = await Promise.all(externos.map(mapExterno));
        const nuevasE = await insertar(filasE, 'ValeExterno', t);
        const itemsPorCupon = new Map(filasE.map((f, i) => [`${f.serie}|${f.numero}`, externos[i].items]));
        const totalItems = await insertarItems(nuevasE, itemsPorCupon, t);

        if (DRY) {
            await t.rollback();
            console.log('DRY RUN: no se guardó nada');
        } else {
            await t.commit();
            console.log('Migración terminada');
        }
        console.log(`TOTAL CUPONES MIGRADOS: ${nuevasC.length + nuevasE.length}, ITEMS: ${totalItems}`);
    } catch (error) {
        await t.rollback();
        console.error('Falló, se revirtió todo:', error);
        process.exitCode = 1;
    } finally {
        await cerrar();
    }
}

migrar().catch((error) => {
    console.error(`${error.message}\n${USO}`);
    process.exit(1);
});