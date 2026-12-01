const { Op, fn, col } = require('sequelize');
const sequelizeInit = require('../../configuration/db');
const UsersModel = require('../../models/pioapp/users.model');
const CatalogoRutaPolloModel = require('../../models/core/tbl_catalogo_rutas_pollo.model');
const BloqueoRutaPolloModel = require('../../models/core/tbl_bloqueo_ruta_pollo.model');
const DespachoRutaModel = require('../../models/core/tbl_despacho_ruta.model');
const { consultarStockPollo } = require('../../integrations/sap/sapClient');
const { nivelPermisoDeMenu, nombreDelUsuario } = require('../../services/permisosMenu.service');
const { parsearPaginacion, armarPaginacion } = require('../../services/paginacion.service');
const PedidoEspecialModel = require('../../models/core/tbl_pedido_especial.model');
const PedidoEspecialDetalleModel = require('../../models/core/tbl_pedido_especial_detalle.model');
const PedidoEspecialHistorialModel = require('../../models/core/tbl_pedido_especial_historial.model');
const { viajesConCarga } = require('../../services/canastasPollo');
const { construirExcelEnTransito } = require('../../services/pedidoReportesExcel');
const {
    obtenerCodigosTiendaPorDivision,
    obtenerMapaDivisionPorTienda,
    construirBloquesPedido,
    responderReporteDetalleAvanzado,
    dibujarPdfEnTransito,
    enviarLibroExcel,
    parsearDivisiones,
    parsearMuelles,
    parsearFormato,
    parsearBusquedaAvanzada,
    describirFiltrosReporte,
    fechaHoyGuatemala,
    fechaDdMmAaaa,
    MUELLES_POLLO,
    DIVISIONES_VALIDAS
} = require('./pedido.controller');
const { rutaPolloDeTienda } = require('../../services/pedidoEspecial.service');

// Menús (config.tbl_menu.nombre_menu) que dan acceso a cada parte. El permiso
// sale de tbl_menu_rol por rol, igual que en el resto de Core.
const MENU_AUTORIZAR = 'AutorizarPedidosEspecialesView';
const MENU_DESPACHO = 'PedidosEspecialesView';
// Los especiales se despachan dentro de Pedidos de Pollo: su permiso también vale.
const MENU_PEDIDOS_POLLO = 'PedidosPolloView';
// De mayor a menor alcance.
const ORDEN_NIVELES = ['escritura', 'lectura', 'lectura_division'];

// Nivel para despachar o consultar especiales: el mayor entre el menú de
// Pedidos Especiales y el de Pedidos de Pollo (null si no tiene ninguno).
async function nivelDespacho(req) {
    const niveles = await Promise.all([
        nivelPermisoDeMenu(req, MENU_DESPACHO),
        nivelPermisoDeMenu(req, MENU_PEDIDOS_POLLO)
    ]);

    return ORDEN_NIVELES.find(n => niveles.includes(n)) || null;
}

// Mismo flujo que Pollo una vez autorizado: RECIBIDO -> VALIDADO ->
// EN_TRANSITO -> ENTREGADO/ENTREGADO_PARCIAL (lo pone PioApp).
const ESTADOS = PedidoEspecialModel.ESTADOS;
const ESTADOS_VALIDOS = Object.values(ESTADOS);
// Lo que se ve en la ruta (ya autorizado y no cancelado).
const ESTADOS_EN_RUTA = [ESTADOS.RECIBIDO, ESTADOS.VALIDADO, ESTADOS.ERROR_ENVIO_SAP, ESTADOS.EN_TRANSITO, ESTADOS.ENTREGADO, ESTADOS.ENTREGADO_PARCIAL];
// Lo que todavía se puede asignar (como en Pollo, se puede volver a asignar
// mientras no se haya enviado a SAP).
const ESTADOS_POR_ASIGNAR = [ESTADOS.RECIBIDO, ESTADOS.VALIDADO, ESTADOS.ERROR_ENVIO_SAP];
// Lo que entra a la transferencia de SAP.
const ESTADOS_POR_ENVIAR = [ESTADOS.VALIDADO, ESTADOS.ERROR_ENVIO_SAP];
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ZONA_HORARIA = 'America/Guatemala';

class ErrorPedidoEspecial extends Error {
    constructor(status, mensaje) {
        super(mensaje);
        this.status = status;
    }
}

function responderError(res, error, mensajeGenerico) {
    if (error instanceof ErrorPedidoEspecial) {
        return res.status(error.status).json({ error: error.message, success: false });
    }

    return res.status(500).json({ error: mensajeGenerico, details: error.message, success: false });
}

// Quien autoriza necesita el menú de autorizar con nivel 'escritura'.
async function exigirAutorizacion(req) {
    if ((await nivelPermisoDeMenu(req, MENU_AUTORIZAR)) !== 'escritura') {
        throw new ErrorPedidoEspecial(403, 'No tienes permiso para autorizar pedidos especiales');
    }
}

// Quien despacha necesita el menú de pedidos especiales con nivel 'escritura'.
async function exigirDespacho(req) {
    if ((await nivelDespacho(req)) !== 'escritura') {
        throw new ErrorPedidoEspecial(403, 'No tienes permiso para despachar pedidos especiales');
    }
}

// Para ver la ruta basta cualquier nivel del menú de despacho.
async function exigirLecturaDespacho(req) {
    if (!(await nivelDespacho(req))) {
        throw new ErrorPedidoEspecial(403, 'No tienes permiso para ver los pedidos especiales');
    }
}

function validarRutaYFecha(ruta_id, fecha) {
    if (!ruta_id || !REGEX_UUID.test(ruta_id)) throw new ErrorPedidoEspecial(400, 'ruta_id inválido');
    if (!REGEX_FECHA.test(String(fecha || ''))) throw new ErrorPedidoEspecial(400, 'La fecha debe tener el formato YYYY-MM-DD');
}

async function rutaExistente(ruta_id) {
    const ruta = await CatalogoRutaPolloModel.findByPk(ruta_id);
    if (!ruta) throw new ErrorPedidoEspecial(404, 'La ruta no existe');
    return ruta;
}

// Mismo candado que Pedidos de Pollo (uno por muelle): solo quien lo tiene
// activo para esta ruta y fecha puede calcular, asignar o enviar.
async function exigirCandadoDeRuta(req, ruta_id, fecha) {
    const candado = await BloqueoRutaPolloModel.findOne({ where: { ruta_id, fecha, estado: 'ACTIVO' } });

    if (!candado || String(candado.id_usuario) !== String(req.user.id_usuario)) {
        throw new ErrorPedidoEspecial(403, 'Debes tomar el candado de esta ruta primero');
    }
}

// Pedidos especiales de una ruta y fecha en los estados indicados, con su
// detalle, en orden FIFO (fecha y hora del pedido).
function pedidosDeRuta(ruta_id, fecha, estados, transaction) {
    return PedidoEspecialModel.findAll({
        where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: estados } },
        include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
        order: [['fecha_pedido', 'ASC'], ['hora_pedido', 'ASC'], ['numero_pedido', 'ASC']],
        transaction
    });
}

// Un pedido con la misma forma que una tienda de getPedidosPos (Pollo), para
// que el frontend use los mismos componentes. Trae además el comentario.
function pedidoComoTienda(pedido) {
    const p = pedido.get({ plain: true });

    return {
        pedido_id: p.id,
        codigo_tienda: p.codigo_tienda,
        nombre_tienda: p.nombre_tienda || p.codigo_tienda,
        codigo_empresa: p.codigo_empresa,
        codigo_bodega: p.codigo_bodega,
        numero_pedido: p.numero_pedido,
        fecha_pedido: p.fecha_pedido,
        hora_pedido: p.hora_pedido,
        fecha_requerida: p.fecha_requerida,
        estado: p.estado,
        sap_docentry: p.sap_docentry,
        sap_docnum: p.sap_docnum,
        sap_error: p.sap_error,
        comentario: p.comentario,
        items: [...(p.detalle || [])]
            .sort((a, b) => a.numero_linea - b.numero_linea)
            .map(d => ({
                id: d.id,
                codigo_producto: d.codigo_producto,
                descripcion_producto: d.descripcion_producto,
                unidad_medida: d.unidad_medida,
                fecha_requerida: p.fecha_requerida,
                cantidad_solicitada: String(d.cantidad_solicitada),
                cantidad_asignada: String(d.cantidad_asignada),
                estado_linea: d.estado_linea
            }))
    };
}

function fechaGuatemala(fecha) {
    return fecha ? new Date(fecha).toLocaleDateString('en-CA', { timeZone: ZONA_HORARIA }) : null;
}

function mapearPedido(pedido, divisionPorTienda) {
    const p = pedido.get({ plain: true });

    return {
        id: p.id,
        numero_pedido: p.numero_pedido,
        codigo_tienda: p.codigo_tienda,
        nombre_tienda: p.nombre_tienda || p.codigo_tienda,
        division: divisionPorTienda.get(p.codigo_tienda) || null,
        fecha_pedido: p.fecha_pedido,
        hora_pedido: p.hora_pedido,
        fecha_requerida: p.fecha_requerida,
        estado: p.estado,
        ruta_id: p.ruta_id,
        nombre_ruta: p.nombre_ruta,
        sap_docnum: p.sap_docnum,
        comentario: p.comentario,
        motivo_rechazo: p.motivo_rechazo,
        autorizado_por: p.autorizado_por_nombre,
        fecha_autorizacion: fechaGuatemala(p.fecha_autorizacion),
        items: [...(p.detalle || [])]
            .sort((a, b) => a.numero_linea - b.numero_linea)
            .map(d => ({
                id: d.id,
                codigo_producto: d.codigo_producto,
                descripcion_producto: d.descripcion_producto,
                unidad_medida: d.unidad_medida,
                cantidad_solicitada: Number(d.cantidad_solicitada),
                cantidad_asignada: Number(d.cantidad_asignada)
            }))
    };
}

async function cargarPedidoMapeado(id) {
    const pedido = await PedidoEspecialModel.findByPk(id, {
        include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }]
    });

    return mapearPedido(pedido, await obtenerMapaDivisionPorTienda());
}

function validarId(id) {
    if (!id || !REGEX_UUID.test(id)) throw new ErrorPedidoEspecial(400, 'id de pedido inválido');
}

// Pedido con su detalle, dentro de la transacción. El cambio de estado se
// protege con un UPDATE condicionado al estado leído (ver cambiarEstado).
async function pedidoParaCambio(id, transaction) {
    const pedido = await PedidoEspecialModel.findByPk(id, {
        include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
        transaction
    });

    if (!pedido) throw new ErrorPedidoEspecial(404, 'El pedido no existe');

    return pedido;
}

// Cambia el estado solo si nadie más lo cambió antes (evita que dos personas
// autoricen o procesen el mismo pedido a la vez) y deja el rastro en el historial.
async function cambiarEstado(pedido, estadosPermitidos, estadoNuevo, campos, usuario, comentario, transaction) {
    if (!estadosPermitidos.includes(pedido.estado)) {
        throw new ErrorPedidoEspecial(409, 'El pedido ya no está en un estado que permita esta acción');
    }

    const ahora = new Date();

    const [actualizados] = await PedidoEspecialModel.update(
        { ...campos, estado: estadoNuevo, actualizado_en: ahora },
        { where: { id: pedido.id, estado: pedido.estado }, transaction }
    );

    if (actualizados !== 1) {
        throw new ErrorPedidoEspecial(409, 'El pedido cambió mientras lo procesabas, vuelve a cargarlo');
    }

    await PedidoEspecialHistorialModel.create({
        pedido_id: pedido.id,
        estado_anterior: pedido.estado,
        estado_nuevo: estadoNuevo,
        usuario,
        comentario,
        fecha: ahora
    }, { transaction });
}

// GET /pedidoEspecial/getPedidos?estados=A,B&fecha_desde=&fecha_hasta=
// Quien tiene el menú de autorizar o el de despacho con nivel 'lectura' o
// 'escritura' ve todos; con 'lectura_division' (asistente de división) solo
// los de las tiendas de SU división, que se toma de su usuario, no de la petición.
async function getPedidos(req, res) {
    try {
        const [nivelAutorizar, nivelVer] = await Promise.all([
            nivelPermisoDeMenu(req, MENU_AUTORIZAR),
            nivelDespacho(req)
        ]);

        if (!nivelAutorizar && !nivelVer) {
            throw new ErrorPedidoEspecial(403, 'No tienes permiso para ver pedidos especiales');
        }

        const where = {};

        if (req.query.estados) {
            const estados = String(req.query.estados).split(',').map(e => e.trim()).filter(Boolean);

            if (estados.length === 0 || estados.some(e => !ESTADOS_VALIDOS.includes(e))) {
                throw new ErrorPedidoEspecial(400, 'estados inválidos');
            }

            where.estado = { [Op.in]: estados };
        }

        const { fecha_desde, fecha_hasta } = req.query;

        if ((fecha_desde && !REGEX_FECHA.test(fecha_desde)) || (fecha_hasta && !REGEX_FECHA.test(fecha_hasta))) {
            throw new ErrorPedidoEspecial(400, 'Las fechas deben tener el formato YYYY-MM-DD');
        }

        if (fecha_desde && fecha_hasta && fecha_desde > fecha_hasta) {
            throw new ErrorPedidoEspecial(400, 'fecha_desde no puede ser mayor que fecha_hasta');
        }

        if (fecha_desde || fecha_hasta) {
            where.fecha_requerida = {};
            if (fecha_desde) where.fecha_requerida[Op.gte] = fecha_desde;
            if (fecha_hasta) where.fecha_requerida[Op.lte] = fecha_hasta;
        }

        if (!nivelAutorizar && nivelVer === 'lectura_division') {
            const usuario = await UsersModel.findByPk(req.user.id_usuario, { attributes: ['division'] });

            if (!usuario || !usuario.division) {
                throw new ErrorPedidoEspecial(403, 'Tu usuario no tiene una división asignada');
            }

            where.codigo_tienda = { [Op.in]: await obtenerCodigosTiendaPorDivision(String(usuario.division)) };
        }

        const solicitada = parsearPaginacion(req.query);
        const { page, pageSize, total, totalPages, offset } = armarPaginacion(
            await PedidoEspecialModel.count({ where }),
            solicitada.page,
            solicitada.pageSize
        );

        const [pedidos, divisionPorTienda] = await Promise.all([
            PedidoEspecialModel.findAll({
                where,
                include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
                order: [['fecha_requerida', 'ASC'], ['numero_pedido', 'ASC']],
                limit: pageSize,
                offset
            }),
            obtenerMapaDivisionPorTienda()
        ]);

        return res.json({
            success: true,
            pedidos: pedidos.map(p => mapearPedido(p, divisionPorTienda)),
            paginacion: { page, pageSize, total, totalPages }
        });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pedidos especiales');
    }
}

// POST /pedidoEspecial/autorizar  { id, items: [{ item_id, cantidad_solicitada }] }
// Autoriza un pedido pendiente; las cantidades que mande reemplazan las pedidas
// (cantidad_original conserva lo que pidió la tienda).
async function autorizar(req, res) {
    try {
        await exigirAutorizacion(req);

        const { id, items } = req.body;
        validarId(id);

        if (!Array.isArray(items)) throw new ErrorPedidoEspecial(400, 'items es requerido');

        const usuario = await nombreDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await pedidoParaCambio(id, t);
            const lineas = new Map(pedido.detalle.map(d => [d.id, d]));
            const cambios = [];

            for (const item of items) {
                const linea = lineas.get(item.item_id);
                const cantidad = Number(item.cantidad_solicitada);

                if (!linea) throw new ErrorPedidoEspecial(400, 'Una línea no pertenece a este pedido');
                if (!Number.isFinite(cantidad) || cantidad < 0) {
                    throw new ErrorPedidoEspecial(400, `Cantidad inválida en ${linea.descripcion_producto}`);
                }

                if (cantidad !== Number(linea.cantidad_solicitada)) {
                    cambios.push(`${linea.descripcion_producto}: ${Number(linea.cantidad_solicitada)} → ${cantidad}`);
                    linea.cantidad_solicitada = cantidad;
                }
            }

            if (pedido.detalle.every(d => Number(d.cantidad_solicitada) === 0)) {
                throw new ErrorPedidoEspecial(400, 'Al menos una línea debe tener cantidad mayor a 0');
            }

            const ahora = new Date();

            for (const linea of pedido.detalle) {
                await PedidoEspecialDetalleModel.update(
                    { cantidad_solicitada: linea.cantidad_solicitada, actualizado_en: ahora },
                    { where: { id: linea.id }, transaction: t }
                );
            }

            // Si la tienda no tenía ruta al recibir el pedido, se vuelve a
            // buscar: pudieron asignársela después.
            const campos = { autorizado_por: req.user.id_usuario, autorizado_por_nombre: usuario, fecha_autorizacion: ahora };
            let textoRuta = '';

            if (!pedido.ruta_id) {
                const ruta = await rutaPolloDeTienda(pedido.codigo_tienda, t);

                if (ruta) {
                    campos.ruta_id = ruta.id;
                    campos.nombre_ruta = ruta.nombre_ruta;
                    textoRuta = ` — ruta ${ruta.nombre_ruta}`;
                } else {
                    textoRuta = ' — la tienda no tiene ruta de pollo vigente';
                }
            }

            // Autorizado = RECIBIDO del flujo de Pollo: ya puede validarse en su ruta.
            await cambiarEstado(
                pedido,
                [ESTADOS.PENDIENTE_APROBACION],
                ESTADOS.RECIBIDO,
                campos,
                usuario,
                (cambios.length > 0 ? `Autorizado con cantidades ajustadas — ${cambios.join('; ')}` : 'Pedido autorizado') + textoRuta,
                t
            );

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: await cargarPedidoMapeado(id) });
    } catch (error) {
        return responderError(res, error, 'Error al autorizar el pedido');
    }
}

// POST /pedidoEspecial/rechazar  { id, motivo }
async function rechazar(req, res) {
    try {
        await exigirAutorizacion(req);

        const { id } = req.body;
        const motivo = String(req.body.motivo || '').trim();
        validarId(id);

        if (motivo.length < 5) throw new ErrorPedidoEspecial(400, 'El motivo del rechazo es obligatorio (mínimo 5 caracteres)');

        const usuario = await nombreDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await pedidoParaCambio(id, t);

            await cambiarEstado(
                pedido,
                [ESTADOS.PENDIENTE_APROBACION],
                ESTADOS.RECHAZADO,
                {
                    autorizado_por: req.user.id_usuario,
                    autorizado_por_nombre: usuario,
                    fecha_autorizacion: new Date(),
                    motivo_rechazo: motivo
                },
                usuario,
                `Rechazado: ${motivo}`,
                t
            );

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: await cargarPedidoMapeado(id) });
    } catch (error) {
        return responderError(res, error, 'Error al rechazar el pedido');
    }
}

// ---------------------------------------------------------------------------
// Despacho por ruta: mismo flujo y mismo candado que Pedidos de Pollo.
// ---------------------------------------------------------------------------

// GET /pedidoEspecial/getPedidosRuta?ruta_id=&fecha_requerida=
// Pedidos especiales de la ruta y fecha con la forma de getPedidosPos (Pollo):
// { rutas: [{ ruta_id, nombre_ruta, camion/piloto, estado_general, sap_docnum, tiendas }] }.
// Camión y piloto salen de tbl_despacho_ruta (los mismos de la ruta de Pollo).
async function getPedidosRuta(req, res) {
    try {
        await exigirLecturaDespacho(req);

        const { ruta_id, fecha_requerida } = req.query;
        validarRutaYFecha(ruta_id, fecha_requerida);

        const [ruta, despacho, pedidos] = await Promise.all([
            rutaExistente(ruta_id),
            DespachoRutaModel.findOne({ where: { ruta_id, fecha: fecha_requerida } }),
            pedidosDeRuta(ruta_id, fecha_requerida, ESTADOS_EN_RUTA)
        ]);

        if (pedidos.length === 0) {
            return res.json({ success: true, tipo_pedido: 'ESPECIAL', fecha_requerida, rutas: [] });
        }

        const tiendas = pedidos.map(pedidoComoTienda);
        const estados = [...new Set(tiendas.map(t => t.estado))];
        const conDocumento = tiendas.find(t => t.sap_docnum);

        return res.json({
            success: true,
            tipo_pedido: 'ESPECIAL',
            fecha_requerida,
            rutas: [{
                ruta_id,
                nombre_ruta: ruta.nombre_ruta,
                camion_id: despacho ? despacho.camion_id : null,
                camion_placa: despacho ? despacho.camion_placa : null,
                piloto_id: despacho && despacho.piloto_id ? Number(despacho.piloto_id) : null,
                piloto_nombre: despacho ? despacho.piloto_nombre : null,
                estado_general: estados.length === 1 ? estados[0] : 'MIXTO',
                sap_docnum: conDocumento ? conDocumento.sap_docnum : null,
                sap_docentry: conDocumento ? conDocumento.sap_docentry : null,
                tiendas
            }]
        });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pedidos especiales de la ruta');
    }
}

// GET /pedidoEspecial/getResumenRutas?fecha=YYYY-MM-DD
// Cuántos pedidos especiales tiene cada ruta ese día, para el selector de ruta.
async function getResumenRutas(req, res) {
    try {
        await exigirLecturaDespacho(req);

        const { fecha } = req.query;

        if (!REGEX_FECHA.test(String(fecha || ''))) throw new ErrorPedidoEspecial(400, 'La fecha debe tener el formato YYYY-MM-DD');

        const filas = await PedidoEspecialModel.findAll({
            attributes: ['ruta_id', 'estado', [fn('COUNT', col('id')), 'total']],
            where: { fecha_requerida: fecha, ruta_id: { [Op.ne]: null }, estado: { [Op.in]: ESTADOS_EN_RUTA } },
            group: ['ruta_id', 'estado'],
            raw: true
        });

        const rutas = new Map();

        filas.forEach((f) => {
            const actual = rutas.get(f.ruta_id) || { ruta_id: f.ruta_id, total: 0, por_validar: 0, validados: 0, enviados: 0 };
            const cantidad = Number(f.total);

            actual.total += cantidad;
            if (f.estado === ESTADOS.RECIBIDO) actual.por_validar += cantidad;
            if (ESTADOS_POR_ENVIAR.includes(f.estado)) actual.validados += cantidad;
            if ([ESTADOS.EN_TRANSITO, ESTADOS.ENTREGADO, ESTADOS.ENTREGADO_PARCIAL].includes(f.estado)) actual.enviados += cantidad;
            rutas.set(f.ruta_id, actual);
        });

        return res.json({ success: true, fecha, rutas: [...rutas.values()] });
    } catch (error) {
        return responderError(res, error, 'Error al obtener el resumen de rutas');
    }
}

// GET /pedidoEspecial/getComparativoRuta?ruta_id=&fecha=
// Igual que getComparativoStockPollo: total solicitado por artículo de los
// pedidos de la ruta que todavía se pueden asignar, contra el stock del muelle
// de la ruta (whs_code_origen) en bolsas completas. Pide el candado.
async function getComparativoRuta(req, res) {
    try {
        await exigirDespacho(req);

        const { ruta_id, fecha } = req.query;
        validarRutaYFecha(ruta_id, fecha);

        const ruta = await rutaExistente(ruta_id);
        await exigirCandadoDeRuta(req, ruta_id, fecha);

        const pedidos = await pedidosDeRuta(ruta_id, fecha, ESTADOS_POR_ASIGNAR);
        const totales = new Map();

        for (const pedido of pedidos) {
            for (const d of pedido.detalle) {
                const clave = d.codigo_producto || `sin-codigo-${d.id}`;

                if (!totales.has(clave)) {
                    totales.set(clave, {
                        codigo_producto: d.codigo_producto || null,
                        descripcion_producto: d.descripcion_producto,
                        unidad_medida: d.unidad_medida,
                        cantidad_solicitada_total: 0
                    });
                }

                totales.get(clave).cantidad_solicitada_total += Number(d.cantidad_solicitada);
            }
        }

        const codigos = [...totales.values()].map(t => t.codigo_producto).filter(Boolean);
        let stockSap;

        try {
            stockSap = await consultarStockPollo(codigos, ruta.whs_code_origen);
        } catch (error) {
            throw new ErrorPedidoEspecial(502, `No se pudo consultar el stock en SAP: ${error.message}`);
        }

        const stockPorCodigo = new Map(stockSap.map(s => [s.codigo_articulo, s]));

        const comparativo = [...totales.values()].map((t) => {
            const info = t.codigo_producto ? stockPorCodigo.get(t.codigo_producto) : null;
            const stockDisponible = info ? Number(info.bolsas_completas ?? info.stock_disponible) : 0;

            return {
                ...t,
                stock_disponible: stockDisponible,
                encontrado_en_sap: !!info,
                diferencia: stockDisponible - t.cantidad_solicitada_total
            };
        });

        return res.json({ success: true, fecha, ruta_id, whs_code: ruta.whs_code_origen, comparativo });
    } catch (error) {
        return responderError(res, error, 'Error al obtener el comparativo de stock');
    }
}

// POST /pedidoEspecial/guardarAsignacionRuta
// { ruta_id, fecha, asignaciones: [{ detalle_id, cantidad_asignada, ajustado_manual }] }
// Igual que guardarAsignacionCantidades de Pollo: guarda lo asignado por línea
// y los pedidos tocados pasan a VALIDADO (aunque alguna línea quede en 0,
// como en Pollo). No toca SAP. Pide el candado.
async function guardarAsignacionRuta(req, res) {
    try {
        await exigirDespacho(req);

        const { ruta_id, fecha, asignaciones } = req.body;
        validarRutaYFecha(ruta_id, fecha);

        if (!Array.isArray(asignaciones) || asignaciones.length === 0) {
            throw new ErrorPedidoEspecial(400, 'asignaciones es requerido');
        }

        await exigirCandadoDeRuta(req, ruta_id, fecha);

        const asignadas = new Map(asignaciones.map(a => [String(a.detalle_id), {
            cantidad: Number(a.cantidad_asignada),
            manual: a.ajustado_manual === true
        }]));

        const usuario = await nombreDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();
        let pedidosValidados = 0;

        try {
            const pedidos = await pedidosDeRuta(ruta_id, fecha, ESTADOS_POR_ASIGNAR, t);
            const lineas = new Map();

            pedidos.forEach(p => p.detalle.forEach(d => lineas.set(String(d.id), d)));

            for (const [detalleId, { cantidad }] of asignadas) {
                const linea = lineas.get(detalleId);

                if (!linea) throw new ErrorPedidoEspecial(409, 'Una línea ya no está pendiente en esta ruta, vuelve a calcular el stock');
                if (!Number.isFinite(cantidad) || cantidad < 0) throw new ErrorPedidoEspecial(400, `Cantidad inválida en ${linea.descripcion_producto}`);
                if (cantidad > Number(linea.cantidad_solicitada)) {
                    throw new ErrorPedidoEspecial(400, `No se puede asignar más de lo solicitado en ${linea.descripcion_producto} (${Number(linea.cantidad_solicitada)})`);
                }
            }

            const ahora = new Date();

            for (const pedido of pedidos) {
                if (!pedido.detalle.some(d => asignadas.has(String(d.id)))) continue;

                const resumen = [];

                for (const linea of pedido.detalle) {
                    const asignada = asignadas.get(String(linea.id));

                    // Las líneas sin código de SAP no entran al FIFO: quedan en 0.
                    if (!asignada && linea.codigo_producto) {
                        throw new ErrorPedidoEspecial(400, `Falta asignar ${linea.descripcion_producto} del pedido ${pedido.numero_pedido}`);
                    }

                    const cantidad = asignada ? asignada.cantidad : 0;
                    const solicitada = Number(linea.cantidad_solicitada);

                    let estadoLinea = 'PARCIAL';
                    if (cantidad <= 0) estadoLinea = 'SIN_STOCK';
                    else if (cantidad >= solicitada) estadoLinea = 'VALIDADA';

                    await PedidoEspecialDetalleModel.update({
                        cantidad_asignada: cantidad,
                        estado_linea: estadoLinea,
                        usuario_ajuste: usuario,
                        fecha_ajuste: ahora,
                        actualizado_en: ahora
                    }, { where: { id: linea.id }, transaction: t });

                    resumen.push(`${linea.descripcion_producto}: ${cantidad}/${solicitada}${asignada && asignada.manual ? ' (ajuste manual)' : ''}`);
                }

                await cambiarEstado(
                    pedido,
                    ESTADOS_POR_ASIGNAR,
                    ESTADOS.VALIDADO,
                    { fecha_validacion: ahora },
                    usuario,
                    `Asignación guardada — ${resumen.join('; ')}`,
                    t
                );

                pedidosValidados++;
            }

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedidos_actualizados: pedidosValidados, lineas_actualizadas: asignaciones.length });
    } catch (error) {
        return responderError(res, error, 'Error al guardar la asignación de cantidades');
    }
}

// El envío a SAP, el ticket, el resumen de ruta y los QRs de los especiales
// están en Pedidos de Pollo (pedido.controller.js / pedido_artesano.controller.js),
// en el mismo documento y el mismo ticket que las tiendas.
const ESTADOS_DESPACHADOS = [ESTADOS.EN_TRANSITO, ESTADOS.ENTREGADO, ESTADOS.ENTREGADO_PARCIAL];

// ---------------------------------------------------------------------------
// Cambiar fecha y cancelar: mismas reglas que en Pollo
// (cambiarFechaRequeridaPedido y cancelarPedido de pedido.controller.js).
// ---------------------------------------------------------------------------
const ESTADOS_FECHA_EDITABLE = [ESTADOS.PENDIENTE_APROBACION, ESTADOS.RECIBIDO, ESTADOS.VALIDADO];
const ESTADOS_CANCELABLES = [ESTADOS.RECIBIDO];
const NIVELES_QUE_CANCELAN = ['escritura', 'lectura_division'];
const MOTIVO_CANCELACION_MIN = 5;
const MOTIVO_CANCELACION_MAX = 500;

// ¿La ruta y fecha están tomadas (mismo candado de Pollo) por OTRO usuario?
function candadoAjeno(ruta_id, fechas, id_usuario, transaction) {
    return BloqueoRutaPolloModel.findOne({
        where: { ruta_id, fecha: { [Op.in]: fechas.filter(Boolean) }, estado: 'ACTIVO', id_usuario: { [Op.ne]: id_usuario } },
        transaction
    });
}

// División (1 o 2) del usuario de PioApp, o null.
async function divisionDelUsuario(req) {
    const usuario = await UsersModel.findByPk(req.user.id_usuario, { attributes: ['division'] });

    return usuario && usuario.division !== null && usuario.division !== undefined ? String(usuario.division).trim() : null;
}

// POST /pedidoEspecial/cambiarFecha { pedido_id, fecha_requerida }
// Si el pedido estaba VALIDADO se le quita la asignación y vuelve a RECIBIDO.
// Lo puede hacer quien despacha o quien autoriza (con 'escritura').
async function cambiarFecha(req, res) {
    try {
        const [nivelVer, nivelAutorizar] = await Promise.all([
            nivelDespacho(req),
            nivelPermisoDeMenu(req, MENU_AUTORIZAR)
        ]);

        if (nivelVer !== 'escritura' && nivelAutorizar !== 'escritura') {
            throw new ErrorPedidoEspecial(403, 'No tienes permiso para cambiar la fecha de pedidos especiales');
        }

        const { pedido_id, fecha_requerida } = req.body;
        validarId(pedido_id);

        if (!REGEX_FECHA.test(String(fecha_requerida || '')) || isNaN(Date.parse(fecha_requerida))) {
            throw new ErrorPedidoEspecial(400, 'fecha_requerida debe tener el formato YYYY-MM-DD');
        }

        if (fecha_requerida < fechaHoyGuatemala()) {
            throw new ErrorPedidoEspecial(400, 'La nueva fecha de entrega no puede ser anterior a hoy');
        }

        const usuario = await nombreDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();
        let respuesta;

        try {
            const pedido = await PedidoEspecialModel.findByPk(pedido_id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoEspecial(404, 'El pedido no existe');

            const fechaAnterior = pedido.fecha_requerida;
            const estadoAnterior = pedido.estado;

            if (!ESTADOS_FECHA_EDITABLE.includes(estadoAnterior)) {
                throw new ErrorPedidoEspecial(409, `No se puede cambiar la fecha de un pedido en estado ${estadoAnterior}: ya fue enviado a SAP o está en proceso de envío`);
            }

            if (fechaAnterior === fecha_requerida) {
                throw new ErrorPedidoEspecial(400, 'La nueva fecha es igual a la fecha actual del pedido');
            }

            if (pedido.ruta_id) {
                const ajeno = await candadoAjeno(pedido.ruta_id, [fechaAnterior, fecha_requerida], req.user.id_usuario, t);

                if (ajeno) {
                    throw new ErrorPedidoEspecial(409, `La ruta ${pedido.nombre_ruta || ''} está en proceso por otro usuario para el ${fechaDdMmAaaa(ajeno.fecha)}. Debe liberarla antes de cambiar la fecha.`);
                }

                // Como en Pollo: si los especiales de la ruta ya salieron esa
                // fecha, el pedido no puede sumarse a ese envío.
                const despachado = await PedidoEspecialModel.findOne({
                    where: { ruta_id: pedido.ruta_id, fecha_requerida, estado: { [Op.in]: ESTADOS_DESPACHADOS } },
                    attributes: ['id'],
                    transaction: t
                });

                if (despachado) {
                    throw new ErrorPedidoEspecial(409, `Los pedidos especiales de la ruta ${pedido.nombre_ruta || ''} ya fueron despachados para el ${fechaDdMmAaaa(fecha_requerida)}; elige otra fecha.`);
                }
            }

            const ahora = new Date();
            const eraValidado = estadoAnterior === ESTADOS.VALIDADO;
            const estadoNuevo = eraValidado ? ESTADOS.RECIBIDO : estadoAnterior;

            await pedido.update({
                fecha_requerida,
                estado: estadoNuevo,
                ...(eraValidado ? { fecha_validacion: null } : {}),
                actualizado_en: ahora
            }, { transaction: t });

            if (eraValidado) {
                await PedidoEspecialDetalleModel.update(
                    { cantidad_asignada: 0, estado_linea: 'PENDIENTE', actualizado_en: ahora },
                    { where: { pedido_id }, transaction: t }
                );
            }

            await PedidoEspecialHistorialModel.create({
                pedido_id,
                estado_anterior: estadoAnterior,
                estado_nuevo: estadoNuevo,
                usuario,
                comentario: `Fecha de entrega cambiada de ${fechaDdMmAaaa(fechaAnterior)} a ${fechaDdMmAaaa(fecha_requerida)}` +
                    (eraValidado ? ' (se quitó la asignación de cantidades: el pedido vuelve a Recibido)' : ''),
                fecha: ahora
            }, { transaction: t });

            await t.commit();

            respuesta = {
                success: true,
                pedido_id,
                numero_pedido: pedido.numero_pedido,
                fecha_anterior: fechaAnterior,
                fecha_requerida,
                estado: estadoNuevo,
                asignacion_reiniciada: eraValidado
            };
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json(respuesta);
    } catch (error) {
        return responderError(res, error, 'Error al cambiar la fecha de entrega');
    }
}

// POST /pedidoEspecial/cancelar { pedido_id, motivo }
// Igual que cancelarPedido de Pollo: solo RECIBIDO, motivo obligatorio,
// nivel 'escritura' o 'lectura_division' (esta, solo tiendas de su división)
// y sin candado de otro usuario. No se borra: queda CANCELADO.
async function cancelar(req, res) {
    try {
        const nivel = await nivelDespacho(req);

        if (!NIVELES_QUE_CANCELAN.includes(nivel)) {
            throw new ErrorPedidoEspecial(403, 'No tienes permiso para cancelar pedidos (requiere escritura o lectura por división)');
        }

        const { pedido_id } = req.body;
        const motivo = typeof req.body.motivo === 'string' ? req.body.motivo.trim() : '';
        validarId(pedido_id);

        if (motivo.length < MOTIVO_CANCELACION_MIN || motivo.length > MOTIVO_CANCELACION_MAX) {
            throw new ErrorPedidoEspecial(400, `Indica el motivo de la cancelación (entre ${MOTIVO_CANCELACION_MIN} y ${MOTIVO_CANCELACION_MAX} caracteres)`);
        }

        const usuario = await nombreDelUsuario(req);
        const miDivision = nivel === 'lectura_division' ? await divisionDelUsuario(req) : null;
        const t = await sequelizeInit.sequelize.transaction();
        let respuesta;

        try {
            const pedido = await PedidoEspecialModel.findByPk(pedido_id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido || pedido.estado === ESTADOS.CANCELADO) throw new ErrorPedidoEspecial(404, 'El pedido no existe o ya fue cancelado');

            if (nivel === 'lectura_division') {
                const divisionTienda = (await obtenerMapaDivisionPorTienda()).get(pedido.codigo_tienda) || null;

                if (!miDivision || divisionTienda !== miDivision) {
                    throw new ErrorPedidoEspecial(403, 'Solo puedes cancelar pedidos de tiendas de tu división');
                }
            }

            if (!ESTADOS_CANCELABLES.includes(pedido.estado)) {
                throw new ErrorPedidoEspecial(409, `Solo se pueden cancelar pedidos en estado RECIBIDO; este pedido está en estado ${pedido.estado}`);
            }

            if (pedido.ruta_id) {
                const ajeno = await candadoAjeno(pedido.ruta_id, [pedido.fecha_requerida], req.user.id_usuario, t);

                if (ajeno) {
                    throw new ErrorPedidoEspecial(409, `La ruta ${pedido.nombre_ruta || ''} está en proceso por otro usuario para el ${fechaDdMmAaaa(ajeno.fecha)}. Debe liberarla antes de cancelar el pedido.`);
                }
            }

            await cambiarEstado(
                pedido,
                ESTADOS_CANCELABLES,
                ESTADOS.CANCELADO,
                { fecha_cancelacion: new Date(), usuario_cancelacion: usuario, motivo_cancelacion: motivo },
                usuario,
                `Cancelado: ${motivo}`,
                t
            );

            await t.commit();

            respuesta = { success: true, pedido_id, numero_pedido: pedido.numero_pedido, estado: ESTADOS.CANCELADO };
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json(respuesta);
    } catch (error) {
        return responderError(res, error, 'Error al cancelar el pedido');
    }
}

// ---------------------------------------------------------------------------
// Reportes: los mismos de Pollo (detalle por ruta y en tránsito, PDF o Excel),
// solo con pedidos especiales.
// ---------------------------------------------------------------------------

// Divisiones del reporte: con 'lectura_division' siempre la del usuario.
async function divisionesDelReporte(req, nivel) {
    if (nivel !== 'lectura_division') return parsearDivisiones(req.query.division);

    const miDivision = await divisionDelUsuario(req);
    if (!miDivision) throw new ErrorPedidoEspecial(403, 'Tu usuario no tiene una división asignada');

    return [miDivision];
}

// GET /pedidoEspecial/generarReporteDetalle?fecha=&division=&muelles=&formato=pdf|excel&fecha_hasta=&productos=
// Igual que generarReporteDetallePollo. Con 'lectura' o 'lectura_division'
// solo salen los ya despachados. Sin la sección de tiendas sin pedido (no
// aplica a especiales).
async function generarReporteDetalle(req, res) {
    try {
        const nivel = await nivelDespacho(req);
        if (!nivel) throw new ErrorPedidoEspecial(403, 'No tienes permiso para ver los pedidos especiales');

        const { fecha } = req.query;
        if (!REGEX_FECHA.test(String(fecha || ''))) throw new ErrorPedidoEspecial(400, 'fecha es requerida con el formato YYYY-MM-DD');

        let divisiones;
        let muelles;
        let formato;
        let busqueda;

        try {
            divisiones = await divisionesDelReporte(req, nivel);
            muelles = parsearMuelles(req.query.muelles);
            formato = parsearFormato(req.query.formato);
            busqueda = parsearBusquedaAvanzada(req.query);
        } catch (error) {
            if (error instanceof ErrorPedidoEspecial) throw error;
            throw new ErrorPedidoEspecial(400, error.message);
        }

        const where = {
            estado: { [Op.in]: ['lectura', 'lectura_division'].includes(nivel) ? ESTADOS_DESPACHADOS : ESTADOS_EN_RUTA },
            fecha_requerida: busqueda.esRango ? { [Op.between]: [fecha, busqueda.fechaHasta] } : fecha
        };

        if (divisiones) where.codigo_tienda = { [Op.in]: await obtenerCodigosTiendaPorDivision(divisiones) };

        if (muelles) {
            const rutas = await CatalogoRutaPolloModel.findAll({ where: { whs_code_origen: { [Op.in]: muelles } }, attributes: ['id'], raw: true });
            where.ruta_id = { [Op.in]: rutas.map(r => r.id) };
        }

        const cabeceras = await PedidoEspecialModel.findAll({
            where,
            include: [{
                model: PedidoEspecialDetalleModel,
                as: 'detalle',
                ...(busqueda.productos ? { where: { codigo_producto: { [Op.in]: busqueda.productos } } } : {})
            }],
            order: [['fecha_requerida', 'ASC'], ['nombre_ruta', 'ASC'], ['nombre_tienda', 'ASC']]
        });

        return await responderReporteDetalleAvanzado(res, {
            tipo: 'POLLO',
            formato,
            fecha,
            busqueda,
            cabeceras,
            faltantes: null,
            descripcionFiltros: `Pedidos especiales   ·   ${describirFiltrosReporte(divisiones, muelles)}`,
            nombreBase: `detalle_pedidos_especiales_${fecha}`,
            conCarga: true
        });
    } catch (error) {
        return responderError(res, error, 'Error al generar el reporte');
    }
}

// GET /pedidoEspecial/generarReporteEnTransito?division=&formato=pdf|excel
// Igual que generarReporteEnTransitoPollo: pedidos especiales EN_TRANSITO de
// cualquier fecha, una sección por división, con el muelle de su ruta.
async function generarReporteEnTransito(req, res) {
    try {
        const nivel = await nivelDespacho(req);
        if (!nivel) throw new ErrorPedidoEspecial(403, 'No tienes permiso para ver los pedidos especiales');

        let divisiones;
        let formato;

        try {
            divisiones = (await divisionesDelReporte(req, nivel)) || DIVISIONES_VALIDAS;
            formato = parsearFormato(req.query.formato);
        } catch (error) {
            if (error instanceof ErrorPedidoEspecial) throw error;
            throw new ErrorPedidoEspecial(400, error.message);
        }

        const [codigosTienda, divisionPorTienda] = await Promise.all([
            obtenerCodigosTiendaPorDivision(divisiones),
            obtenerMapaDivisionPorTienda()
        ]);

        const cabeceras = await PedidoEspecialModel.findAll({
            where: { estado: ESTADOS.EN_TRANSITO, codigo_tienda: { [Op.in]: codigosTienda } },
            include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
            order: [['fecha_requerida', 'ASC'], ['nombre_ruta', 'ASC'], ['nombre_tienda', 'ASC']]
        });

        if (cabeceras.length === 0) throw new ErrorPedidoEspecial(404, 'No hay pedidos especiales en tránsito');

        const rutaIds = [...new Set(cabeceras.map(c => c.ruta_id).filter(Boolean))];
        const rutas = await CatalogoRutaPolloModel.findAll({ where: { id: { [Op.in]: rutaIds } }, attributes: ['id', 'whs_code_origen'], raw: true });
        const muellePorRuta = new Map(rutas.map(r => [r.id, r.whs_code_origen]));
        const bloquesPorDivision = new Map(divisiones.map(d => [d, []]));

        for (const bloque of construirBloquesPedido(cabeceras)) {
            const codigoMuelle = muellePorRuta.get(bloque.ruta_id);
            bloque.muelle = codigoMuelle ? `${MUELLES_POLLO[codigoMuelle] || codigoMuelle} (${codigoMuelle})` : 'Sin muelle';

            const division = divisionPorTienda.get(bloque.codigo_tienda);
            if (bloquesPorDivision.has(division)) bloquesPorDivision.get(division).push(bloque);
        }

        const secciones = [...bloquesPorDivision.entries()]
            .filter(([, bloques]) => bloques.length > 0)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([division, bloques]) => ({ division, bloques }));

        const viajes = viajesConCarga(secciones.flatMap(s => s.bloques));

        if (formato === 'excel') {
            const libro = construirExcelEnTransito({ secciones, viajes, tituloTipo: 'Pedidos especiales', conMuelle: true });
            return await enviarLibroExcel(res, libro, 'pedidos_especiales_en_transito.xlsx');
        }

        dibujarPdfEnTransito(res, {
            secciones,
            viajes,
            tituloTipo: 'Pedidos especiales',
            nombreArchivo: 'pedidos_especiales_en_transito.pdf'
        });
    } catch (error) {
        return responderError(res, error, 'Error al generar el reporte de pedidos en tránsito');
    }
}

// GET /pedidoEspecial/getPedidosPorDivision?fecha_requerida=&division=1|2
// Para la vista de solo lectura de Pedidos de Pollo: los especiales de la
// fecha de las tiendas de una división, agrupados por ruta con la misma forma
// que getPedidosPorDivision de Pollo. Con 'lectura_division' siempre es la
// división del usuario, aunque pida otra.
async function getPedidosPorDivision(req, res) {
    try {
        const nivel = await nivelDespacho(req);
        if (!nivel) throw new ErrorPedidoEspecial(403, 'No tienes permiso para ver los pedidos especiales');

        const { fecha_requerida } = req.query;
        if (!REGEX_FECHA.test(String(fecha_requerida || ''))) throw new ErrorPedidoEspecial(400, 'fecha_requerida debe tener el formato YYYY-MM-DD');

        let division = String(req.query.division || '');

        if (nivel === 'lectura_division') {
            division = await divisionDelUsuario(req);
            if (!division) throw new ErrorPedidoEspecial(403, 'Tu usuario no tiene una división asignada');
        }

        if (!DIVISIONES_VALIDAS.includes(division)) throw new ErrorPedidoEspecial(400, "division es requerida y debe ser '1' o '2'");

        const codigosTienda = await obtenerCodigosTiendaPorDivision(division);

        if (codigosTienda.length === 0) return res.json({ success: true, fecha_requerida, rutas: [] });

        const pedidos = await PedidoEspecialModel.findAll({
            where: { fecha_requerida, codigo_tienda: { [Op.in]: codigosTienda }, estado: { [Op.in]: ESTADOS_EN_RUTA } },
            include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
            order: [['nombre_ruta', 'ASC'], ['nombre_tienda', 'ASC']]
        });

        const rutas = new Map();

        for (const pedido of pedidos) {
            const clave = pedido.ruta_id || 'sin_ruta';

            if (!rutas.has(clave)) {
                rutas.set(clave, {
                    ruta_id: pedido.ruta_id,
                    nombre_ruta: pedido.nombre_ruta || 'Sin ruta asignada',
                    camion_id: pedido.camion_id,
                    camion_placa: pedido.camion_placa,
                    piloto_id: pedido.piloto_id ? Number(pedido.piloto_id) : null,
                    piloto_nombre: pedido.piloto_nombre,
                    sap_docnum: null,
                    sap_docentry: null,
                    tiendas: []
                });
            }

            rutas.get(clave).tiendas.push(pedidoComoTienda(pedido));
        }

        return res.json({
            success: true,
            fecha_requerida,
            rutas: [...rutas.values()].map((r) => {
                const estados = [...new Set(r.tiendas.map(t => t.estado))];
                const conDocumento = r.tiendas.find(t => t.sap_docnum);

                return {
                    ...r,
                    estado_general: estados.length === 1 ? estados[0] : 'MIXTO',
                    sap_docnum: conDocumento ? conDocumento.sap_docnum : null,
                    sap_docentry: conDocumento ? conDocumento.sap_docentry : null
                };
            })
        });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pedidos especiales por división');
    }
}

module.exports = {
    getPedidos,
    getPedidosPorDivision,
    autorizar,
    rechazar,
    cambiarFecha,
    cancelar,
    generarReporteDetalle,
    generarReporteEnTransito,
    // Los usa Pedidos de Pollo para integrar los especiales en la ruta.
    getPedidosRuta,
    getResumenRutas,
    getComparativoRuta,
    guardarAsignacionRuta
};
