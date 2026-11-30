const UsersModel = require('../../models/pioapp/users.model');
const CamionModel = require('../../models/core/tbl_camion.model');
const SedePilotoModel = require('../../models/core/tbl_sede_piloto.model');
const SedeCamionModel = require('../../models/core/tbl_sede_camion.model');
const DespachoRutaModel = require('../../models/core/tbl_despacho_ruta.model');
const PedidoPosCabeceraModel = require('../../models/core/tbl_pedido_pos_cabecera.model');
const PedidoEspecialModel = require('../../models/core/tbl_pedido_especial.model');
const PedidoArtesanoModel = require('../../models/core/tbl_pedido_artesano.model');
const { Op } = require('sequelize');

// Sedes = muelles de Pollo (misma lista fija que en el resto de Core) más
// INSUMOS, que no es una bodega sino el grupo de pilotos/camiones que se
// muestran primero al despachar Pedidos de Insumos.
const SEDES_TRANSPORTE = ['RAS-002', 'RAS-003', 'RAS-004', 'INSUMOS'];

// Roles de PioApp (app.users.id_rol).
const ROL_PILOTO = 1;
const ROL_EMPLEADO = 3;

// Estados con los que una ruta todavía depende de su piloto, por tabla.
// "Por despachar": ya tiene transporte asignado pero no ha salido (no se ha
// movido el stock en SAP). "En tránsito": ya salió y falta entregar.
const ESTADOS_PILOTO_OCUPADO = {
    pos: { porDespachar: ['PENDIENTE_ENRIQUECIMIENTO', 'RECIBIDO', 'VALIDADO', 'ERROR_ENVIO_SAP'], enTransito: ['EN_TRANSITO'] },
    especial: { porDespachar: ['RECIBIDO', 'VALIDADO', 'ERROR_ENVIO_SAP'], enTransito: ['EN_TRANSITO'] },
    artesano: { porDespachar: ['CREADO', 'VALIDADO'], enTransito: ['EN_TRANSITO'] }
};

function sedeValida(whs_code_origen) {
    return SEDES_TRANSPORTE.includes(whs_code_origen);
}

function nombreCompleto(u) {
    return [u.first_name, u.second_name, u.first_last_name, u.second_last_name].filter(Boolean).join(' ');
}

// GET: pilotos y camiones asignados a una sede, con nombre y placa, para la
// vista de mantenimiento "Pilotos y Camiones por Sede".
async function getAsignacionesSede(req, res) {
    const { whs_code_origen } = req.query;

    if (!sedeValida(whs_code_origen)) {
        return res.status(400).json({ error: `whs_code_origen debe ser uno de: ${SEDES_TRANSPORTE.join(', ')}`, success: false });
    }

    try {
        const [sedePilotos, sedeCamiones] = await Promise.all([
            SedePilotoModel.findAll({ where: { whs_code_origen, activo: true } }),
            SedeCamionModel.findAll({ where: { whs_code_origen, activo: true } })
        ]);

        // PioApp y Core son bases distintas: el cruce se hace en JS.
        const [usuarios, camiones] = await Promise.all([
            sedePilotos.length === 0 ? [] : UsersModel.findAll({
                where: { id_users: sedePilotos.map(s => s.piloto_id) },
                attributes: ['id_users', 'codigo_user', 'first_name', 'second_name', 'first_last_name', 'second_last_name']
            }),
            sedeCamiones.length === 0 ? [] : CamionModel.findAll({
                where: { id_camion: sedeCamiones.map(s => s.id_camion) },
                attributes: ['id_camion', 'placa', 'marca', 'linea', 'estado']
            })
        ]);

        const usuarioPorId = new Map(usuarios.map(u => [String(u.id_users), u]));
        const camionPorId = new Map(camiones.map(c => [c.id_camion, c]));

        const pilotos = sedePilotos.map(s => {
            const u = usuarioPorId.get(String(s.piloto_id));
            return {
                piloto_id: Number(s.piloto_id),
                codigo_user: u ? u.codigo_user : null,
                nombre: u ? nombreCompleto(u) : `Piloto #${s.piloto_id}`
            };
        }).sort((a, b) => a.nombre.localeCompare(b.nombre));

        const camionesSede = sedeCamiones.map(s => {
            const c = camionPorId.get(s.id_camion);
            return {
                id_camion: s.id_camion,
                placa: c ? c.placa : '(camión eliminado)',
                descripcion: c ? [c.marca, c.linea].filter(Boolean).join(' ') : null,
                estado: c ? c.estado : null
            };
        }).sort((a, b) => a.placa.localeCompare(b.placa));

        return res.json({ success: true, pilotos, camiones: camionesSede });
    } catch (error) {
        return res.status(500).json({ error: 'Error al obtener las asignaciones de la sede', details: error.message, success: false });
    }
}

// GET: todas las asignaciones vigentes (piloto/camión -> sede). Lo usan los
// dropdowns de transporte de Pedidos de Pollo para separar los de la sede
// que se está despachando de los que no tienen sede.
async function getMapaSedes(req, res) {
    try {
        const [pilotos, camiones] = await Promise.all([
            SedePilotoModel.findAll({ where: { activo: true }, attributes: ['piloto_id', 'whs_code_origen'], raw: true }),
            SedeCamionModel.findAll({ where: { activo: true }, attributes: ['id_camion', 'whs_code_origen'], raw: true })
        ]);

        return res.json({
            success: true,
            pilotos: pilotos.map(p => ({ piloto_id: Number(p.piloto_id), whs_code_origen: p.whs_code_origen })),
            camiones
        });
    } catch (error) {
        return res.status(500).json({ error: 'Error al obtener las sedes de pilotos y camiones', details: error.message, success: false });
    }
}

// Asigna (o reactiva) un registro sede-recurso. El índice único de la tabla
// es (whs_code_origen, <recurso>), así que nunca se duplica.
async function asignar(Model, campo, req, res, etiqueta) {
    const { whs_code_origen } = req.body;
    const valor = req.body[campo];

    if (!sedeValida(whs_code_origen) || !valor) {
        return res.status(400).json({ error: `whs_code_origen (${SEDES_TRANSPORTE.join(', ')}) y ${campo} son requeridos`, success: false });
    }

    try {
        const [registro] = await Model.findOrCreate({
            where: { whs_code_origen, [campo]: valor },
            defaults: { whs_code_origen, [campo]: valor, activo: true, creado_en: new Date() }
        });

        if (!registro.activo) await registro.update({ activo: true });

        return res.json({ success: true, asignacion: registro });
    } catch (error) {
        return res.status(500).json({ error: `Error al asignar el ${etiqueta} a la sede`, details: error.message, success: false });
    }
}

// Quita un recurso de una sede (se desactiva, no se borra).
async function quitar(Model, campo, req, res, etiqueta) {
    const { whs_code_origen } = req.body;
    const valor = req.body[campo];

    if (!sedeValida(whs_code_origen) || !valor) {
        return res.status(400).json({ error: `whs_code_origen (${SEDES_TRANSPORTE.join(', ')}) y ${campo} son requeridos`, success: false });
    }

    try {
        const [actualizados] = await Model.update(
            { activo: false },
            { where: { whs_code_origen, [campo]: valor, activo: true } }
        );

        return res.json({ success: true, actualizado: actualizados > 0 });
    } catch (error) {
        return res.status(500).json({ error: `Error al quitar el ${etiqueta} de la sede`, details: error.message, success: false });
    }
}

const asignarPiloto = (req, res) => asignar(SedePilotoModel, 'piloto_id', req, res, 'piloto');
const quitarPiloto = (req, res) => quitar(SedePilotoModel, 'piloto_id', req, res, 'piloto');
const asignarCamion = (req, res) => asignar(SedeCamionModel, 'id_camion', req, res, 'camión');
const quitarCamion = (req, res) => quitar(SedeCamionModel, 'id_camion', req, res, 'camión');

function fechaDdMmAaaa(fecha) {
    const [anio, mes, dia] = String(fecha || '').split('-');
    return anio && mes && dia ? `${dia}/${mes}/${anio}` : String(fecha || '');
}

// Rutas (ruta + fecha) donde el piloto sigue haciendo falta: las que tienen
// su transporte asignado y todavía no salen, y las que ya salieron pero
// tienen pedidos sin entregar. Las rutas ya entregadas no cuentan.
async function rutasPendientesDelPiloto(pilotoId) {
    const despachos = await DespachoRutaModel.findAll({
        where: { piloto_id: pilotoId },
        attributes: ['ruta_id', 'fecha'],
        raw: true
    });

    if (despachos.length === 0) return [];

    const clave = (rutaId, fecha) => `${rutaId}|${fecha}`;
    const despachosPiloto = new Set(despachos.map(d => clave(d.ruta_id, d.fecha)));
    const rutaIds = [...new Set(despachos.map(d => d.ruta_id))];
    const fechas = [...new Set(despachos.map(d => d.fecha))];

    const buscar = (Model, estados) => Model.findAll({
        where: {
            ruta_id: { [Op.in]: rutaIds },
            fecha_requerida: { [Op.in]: fechas },
            estado: { [Op.in]: [...estados.porDespachar, ...estados.enTransito] }
        },
        attributes: ['ruta_id', 'nombre_ruta', 'fecha_requerida', 'estado'],
        raw: true
    }).then(filas => filas.map(f => ({ ...f, enTransito: estados.enTransito.includes(f.estado) })));

    const filas = (await Promise.all([
        buscar(PedidoPosCabeceraModel, ESTADOS_PILOTO_OCUPADO.pos),
        buscar(PedidoEspecialModel, ESTADOS_PILOTO_OCUPADO.especial),
        buscar(PedidoArtesanoModel, ESTADOS_PILOTO_OCUPADO.artesano)
    ])).flat();

    const rutas = new Map();

    for (const f of filas) {
        const k = clave(f.ruta_id, f.fecha_requerida);
        if (!despachosPiloto.has(k)) continue;

        const ruta = rutas.get(k) || { nombre_ruta: null, fecha: f.fecha_requerida, en_transito: false };
        ruta.en_transito = ruta.en_transito || f.enTransito;
        ruta.nombre_ruta = ruta.nombre_ruta || f.nombre_ruta || null;
        rutas.set(k, ruta);
    }

    return [...rutas.values()]
        .map(r => ({ ...r, nombre_ruta: r.nombre_ruta || 'Ruta sin nombre' }))
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}

// POST: el usuario deja de ser piloto. Se le cambia el rol en PioApp a
// empleado (3) y se le quitan sus sedes. No se toca ningún pedido ni ruta:
// si todavía tiene rutas por despachar o pedidos en tránsito, no se permite.
async function darDeBajaPiloto(req, res) {
    const pilotoId = Number(req.body.piloto_id);

    if (!Number.isInteger(pilotoId) || pilotoId <= 0) {
        return res.status(400).json({ error: 'piloto_id es requerido', success: false });
    }

    try {
        const usuario = await UsersModel.findByPk(pilotoId, {
            attributes: ['id_users', 'id_rol', 'first_name', 'second_name', 'first_last_name', 'second_last_name']
        });

        if (!usuario) {
            return res.status(404).json({ error: 'El usuario no existe', success: false });
        }

        if (Number(usuario.id_rol) !== ROL_PILOTO) {
            return res.status(400).json({ error: 'El usuario no tiene rol de piloto', success: false });
        }

        const pendientes = await rutasPendientesDelPiloto(pilotoId);

        if (pendientes.length > 0) {
            const describir = r => `${r.nombre_ruta} del ${fechaDdMmAaaa(r.fecha)}`;
            const enTransito = pendientes.filter(r => r.en_transito);
            const porDespachar = pendientes.filter(r => !r.en_transito);
            const partes = [];

            if (porDespachar.length > 0) {
                partes.push(`Tiene rutas por despachar (${porDespachar.map(describir).join(', ')}): cambie antes la asignación de transporte.`);
            }

            if (enTransito.length > 0) {
                partes.push(`Tiene pedidos en tránsito (${enTransito.map(describir).join(', ')}): deben entregarse primero.`);
            }

            return res.status(409).json({
                error: `${nombreCompleto(usuario)} no se puede dar de baja como piloto. ${partes.join(' ')}`,
                rutas: pendientes,
                success: false
            });
        }

        // Solo si sigue siendo piloto, por si otro usuario lo cambió mientras tanto.
        const [actualizados] = await UsersModel.update(
            { id_rol: ROL_EMPLEADO },
            { where: { id_users: pilotoId, id_rol: ROL_PILOTO } }
        );

        if (actualizados === 0) {
            return res.status(409).json({ error: 'El usuario ya no tiene rol de piloto', success: false });
        }

        await SedePilotoModel.update({ activo: false }, { where: { piloto_id: pilotoId, activo: true } });

        return res.json({ success: true, piloto_id: pilotoId, nombre: nombreCompleto(usuario) });
    } catch (error) {
        return res.status(500).json({ error: 'Error al dar de baja al piloto', details: error.message, success: false });
    }
}

module.exports = {
    getAsignacionesSede,
    getMapaSedes,
    asignarPiloto,
    quitarPiloto,
    asignarCamion,
    quitarCamion,
    darDeBajaPiloto
};
