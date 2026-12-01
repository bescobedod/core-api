const { Op } = require('sequelize');
const sequelizeInit = require('../configuration/db');
const initTiendaModel = require('../models/pdv/tTienda.model');
const PedidoEspecialModel = require('../models/core/tbl_pedido_especial.model');
const PedidoEspecialDetalleModel = require('../models/core/tbl_pedido_especial_detalle.model');
const PedidoEspecialHistorialModel = require('../models/core/tbl_pedido_especial_historial.model');
const TiendaRutaPolloModel = require('../models/core/tbl_tiendas_rutas_pollo.model');
const CatalogoRutaPolloModel = require('../models/core/tbl_catalogo_rutas_pollo.model');

// Vendor Name del archivo de Simphony que identifica un pedido especial.
const VENDOR_PEDIDO_ESPECIAL = 'PE AVICOLA';

function esPedidoEspecial(vendorName) {
    return (vendorName || '').trim().toUpperCase() === VENDOR_PEDIDO_ESPECIAL;
}

// Oracle Simphony manda fechas como 'AAAAMMDD' (ej. '20260718').
function formatearFechaOracle(valor) {
    if (!valor) return null;

    const texto = valor.toString();

    return `${texto.substring(0, 4)}-${texto.substring(4, 6)}-${texto.substring(6, 8)}`;
}

// Comentario del pedido: el campo «Información» de las líneas del .txt.
// SUPUESTO sin confirmar: si resulta que sale de otro campo, cambiar solo aquí.
// Si las líneas traen textos distintos se juntan sin repetir.
function comentarioDelPedido(lineas) {
    const textos = [...new Set(
        lineas
            .map(l => (l.informacion || '').toString().trim())
            .filter(Boolean)
    )];

    return textos.length > 0 ? textos.join(' | ') : null;
}

// Ruta de pollo vigente de la tienda, igual que en guardarPedidoPos. Sin
// asignación vigente el pedido queda sin ruta (no aparece en ninguna).
async function rutaPolloDeTienda(idTiendaSimphony, transaction) {
    const asignacion = await TiendaRutaPolloModel.findOne({
        where: { id_tienda_simphony: idTiendaSimphony, fecha_fin_asignacion: null },
        transaction
    });

    if (!asignacion) return null;

    return CatalogoRutaPolloModel.findByPk(asignacion.ruta_id, { transaction });
}

// Guarda un pedido especial del archivo de Simphony en sus propias tablas, en
// estado PENDIENTE_APROBACION, con la ruta de pollo de su tienda. Al
// autorizarlo pasa a RECIBIDO y sigue el flujo de Pollo.
async function guardarPedidoEspecial(datosPedido, archivo_origen) {
    const {
        vendor_name,
        vendor_id,
        numero_pedido,
        fecha_pedido,
        hora_pedido,
        delivery_location_id,
        lineas
    } = datosPedido;

    const sequelizeCore = await sequelizeInit.sequelizeInit('CORE');
    const t = await sequelizeCore.transaction();

    try {
        if (!delivery_location_id) {
            throw new Error('El pedido especial no trae la tienda (Delivery Location ID)');
        }

        const fecha_requerida = lineas.length > 0 ? formatearFechaOracle(lineas[0].fecha_entrega) : null;

        if (!fecha_requerida) {
            throw new Error('El pedido especial no trae fecha requerida');
        }

        const sequelizePdv = await sequelizeInit.sequelizeInit('PDV');
        const TiendaModel = initTiendaModel(sequelizePdv);
        const tienda = await TiendaModel.findOne({ where: { StoreNumberSimphony: delivery_location_id } });
        const ruta = await rutaPolloDeTienda(delivery_location_id, t);

        const ahora = new Date();

        const cabecera = await PedidoEspecialModel.create({
            codigo_empresa: tienda ? tienda.empresa : null,
            codigo_tienda: delivery_location_id,
            nombre_tienda: tienda ? tienda.tda_nombre : null,
            codigo_bodega: tienda ? tienda.whsCode : null,
            numero_pedido,
            fecha_pedido: formatearFechaOracle(fecha_pedido),
            hora_pedido,
            fecha_requerida,
            estado: 'PENDIENTE_APROBACION',
            comentario: comentarioDelPedido(lineas),
            ruta_id: ruta ? ruta.id : null,
            nombre_ruta: ruta ? ruta.nombre_ruta : null,
            codigo_bodega_simphony: vendor_id || null,
            nombre_bodega_simphony: vendor_name || null,
            archivo_origen: archivo_origen || null,
            fecha_recepcion: ahora,
            creado_en: ahora,
            actualizado_en: ahora
        }, { transaction: t });

        await PedidoEspecialDetalleModel.bulkCreate(lineas.map(linea => ({
            pedido_id: cabecera.id,
            numero_linea: linea.posicion,
            codigo_producto: linea.item_no || null,
            descripcion_producto: linea.nombre_articulo,
            unidad_medida: linea.unidad_orden,
            factor: linea.factor || 1,
            precio_unitario: linea.precio || null,
            importe_total: linea.cantidad && linea.precio ? linea.cantidad * linea.precio : null,
            cantidad_original: linea.cantidad,
            cantidad_solicitada: linea.cantidad,
            creado_en: ahora,
            actualizado_en: ahora
        })), { transaction: t });

        await PedidoEspecialHistorialModel.create({
            pedido_id: cabecera.id,
            estado_anterior: null,
            estado_nuevo: 'PENDIENTE_APROBACION',
            usuario: null,
            comentario: ruta
                ? `Pedido especial recibido desde Simphony (ruta ${ruta.nombre_ruta})`
                : 'Pedido especial recibido desde Simphony — la tienda no tiene ruta de pollo vigente',
            fecha: ahora
        }, { transaction: t });

        await t.commit();

        return {
            success: true,
            tipo: 'ESPECIAL',
            id_pedido: cabecera.id,
            numero_pedido,
            estado: 'PENDIENTE_APROBACION',
            total_lineas: lineas.length
        };
    } catch (error) {
        await t.rollback();

        return {
            success: false,
            tipo: 'ESPECIAL',
            numero_pedido,
            error: error.message
        };
    }
}

// ---------------------------------------------------------------------------
// Envío a SAP de la ruta de Pollo: los pedidos especiales validados viajan en
// el MISMO documento que las tiendas (y los clientes de pollo artesano). Lo
// usan los dos caminos del envío: enviarTransferenciaPollo (pedido.controller)
// y el envío con clientes (cargarGrupoRuta de pedido_artesano.controller).
// ---------------------------------------------------------------------------
const ESTADOS_ESPECIAL_POR_ENVIAR = ['VALIDADO', 'ERROR_ENVIO_SAP'];

// Especiales de la ruta y fecha listos para enviar, con el total por artículo
// (en bolsas, la unidad del pedido) y sus números para el comentario de SAP.
async function especialesPorEnviar(ruta_id, fecha, transaction) {
    const pedidos = await PedidoEspecialModel.findAll({
        where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: ESTADOS_ESPECIAL_POR_ENVIAR } },
        include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
        // Sin FOR UPDATE: Postgres no lo permite con el LEFT JOIN del detalle.
        // El candado de la ruta ya evita que dos personas la envíen a la vez.
        transaction
    });

    const totales = new Map();

    pedidos.forEach(p => p.detalle.forEach((d) => {
        const cantidad = Number(d.cantidad_asignada);
        if (d.codigo_producto && cantidad > 0) totales.set(d.codigo_producto, (totales.get(d.codigo_producto) || 0) + cantidad);
    }));

    const numeros = pedidos.map(p => (p.codigo_tienda ? `${p.numero_pedido} (${p.codigo_tienda})` : p.numero_pedido));

    return { pedidos, ids: pedidos.map(p => p.id), totales, numeros };
}

// SAP aceptó la transferencia: los especiales pasan a EN_TRANSITO con el
// documento y el camión/piloto de la ruta. Va dentro de la transacción del envío.
async function marcarEspecialesEnviados({ pedidos, documento, despacho, usuario, transaction }) {
    if (pedidos.length === 0) return;

    const ahora = new Date();
    const ids = pedidos.map(p => p.id);

    await PedidoEspecialModel.update({
        estado: 'EN_TRANSITO',
        fecha_envio_sap: ahora,
        sap_docentry: documento.DocEntry,
        sap_docnum: documento.DocNum,
        sap_error: null,
        camion_id: despacho ? despacho.camion_id : null,
        camion_placa: despacho ? despacho.camion_placa : null,
        piloto_id: despacho ? despacho.piloto_id : null,
        piloto_nombre: despacho ? despacho.piloto_nombre : null,
        actualizado_en: ahora
    }, { where: { id: { [Op.in]: ids } }, transaction });

    await PedidoEspecialDetalleModel.update(
        { estado_linea: 'DESPACHADA', actualizado_en: ahora },
        { where: { pedido_id: { [Op.in]: ids }, cantidad_asignada: { [Op.gt]: 0 } }, transaction }
    );

    await PedidoEspecialHistorialModel.bulkCreate(pedidos.map(p => ({
        pedido_id: p.id,
        estado_anterior: p.estado,
        estado_nuevo: 'EN_TRANSITO',
        usuario: usuario || null,
        comentario: `Enviado en la transferencia SAP #${documento.DocNum} de la ruta`,
        fecha: ahora
    })), { transaction });
}

// SAP rechazó la transferencia. cambiarEstado = true (envío de tiendas)
// deja los especiales en ERROR_ENVIO_SAP como las tiendas; false (envío con
// clientes) solo guarda el mensaje, y siguen VALIDADOS para reintentar.
async function marcarErrorEspeciales(ruta_id, fecha, mensaje, { cambiarEstado, usuario }) {
    try {
        const pedidos = await PedidoEspecialModel.findAll({
            where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: ESTADOS_ESPECIAL_POR_ENVIAR } },
            attributes: ['id', 'estado']
        });

        if (pedidos.length === 0) return;

        const ahora = new Date();
        const ids = pedidos.map(p => p.id);

        await PedidoEspecialModel.update(
            { sap_error: mensaje, ...(cambiarEstado ? { estado: 'ERROR_ENVIO_SAP' } : {}), actualizado_en: ahora },
            { where: { id: { [Op.in]: ids } } }
        );

        if (cambiarEstado) {
            const nuevos = pedidos.filter(p => p.estado !== 'ERROR_ENVIO_SAP');

            if (nuevos.length > 0) {
                await PedidoEspecialHistorialModel.bulkCreate(nuevos.map(p => ({
                    pedido_id: p.id,
                    estado_anterior: p.estado,
                    estado_nuevo: 'ERROR_ENVIO_SAP',
                    usuario: usuario || null,
                    comentario: `SAP rechazó la transferencia de la ruta: ${mensaje}`,
                    fecha: ahora
                })));
            }
        }
    } catch (error) {
        console.error('[PedidoEspecial] No se pudo guardar el error de SAP:', error.message);
    }
}

// ---------------------------------------------------------------------------
// Ticket y resumen de ruta de Pollo: los pedidos especiales van junto a las
// tiendas (mismo camión, mismo documento SAP). Misma forma que los helpers de
// clientes de pollo artesano (pedidoArtesanoEnReportes.js).
// ---------------------------------------------------------------------------
const ESTADOS_ESPECIAL_DESPACHADO = ['EN_TRANSITO', 'ENTREGADO', 'ENTREGADO_PARCIAL'];
const ESTADOS_ESPECIAL_CON_ASIGNACION = ['VALIDADO', 'ERROR_ENVIO_SAP', ...ESTADOS_ESPECIAL_DESPACHADO];

// Lo que suben al camión los especiales ya enviados de la ruta (en bolsas).
async function datosEspecialesTicket(ruta_id, fecha) {
    const pedidos = await PedidoEspecialModel.findAll({
        where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: ESTADOS_ESPECIAL_DESPACHADO } },
        include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
        order: [['numero_pedido', 'ASC']]
    });
    const porCodigo = new Map();

    pedidos.forEach(p => p.detalle.forEach((d) => {
        const cantidad = Number(d.cantidad_asignada);
        if (!d.codigo_producto || !(cantidad > 0)) return;

        const linea = porCodigo.get(d.codigo_producto) || {
            codigo_producto: d.codigo_producto,
            descripcion_producto: d.descripcion_producto,
            unidad_medida: d.unidad_medida || 'UND',
            cantidad: 0
        };

        linea.cantidad += cantidad;
        porCodigo.set(d.codigo_producto, linea);
    }));

    return {
        hayPedidos: pedidos.length > 0,
        enTransito: pedidos.some(p => p.estado === 'EN_TRANSITO'),
        lineas: [...porCodigo.values()],
        docnums: [...new Set(pedidos.map(p => p.sap_docnum).filter(Boolean))],
        // Camión y piloto, por si la ruta solo lleva especiales.
        primero: pedidos[0] || null
    };
}

// Columnas del resumen de ruta: una por pedido especial con lo asignado,
// rotulada "(especial)" para distinguirla de la tienda.
async function datosEspecialesResumenRuta(ruta_id, fecha) {
    const pedidos = await PedidoEspecialModel.findAll({
        where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: ESTADOS_ESPECIAL_CON_ASIGNACION } },
        include: [{ model: PedidoEspecialDetalleModel, as: 'detalle' }],
        order: [['nombre_tienda', 'ASC'], ['numero_pedido', 'ASC']]
    });

    const columnas = [];
    const cantidades = [];

    pedidos.forEach((p) => {
        const clave = `especial:${p.id}`;

        columnas.push({ codigo_tienda: clave, nombre_tienda: `${p.nombre_tienda || p.codigo_tienda} (especial)`, es_especial: true });

        p.detalle.forEach((d) => {
            const cantidad = Number(d.cantidad_asignada);
            if (!d.codigo_producto || !(cantidad > 0)) return;

            cantidades.push({
                clave,
                codigo_producto: d.codigo_producto,
                nombre_producto: d.descripcion_producto,
                unidad_medida: d.unidad_medida || 'UND',
                cantidad
            });
        });
    });

    return {
        columnas,
        cantidades,
        yaEnviada: pedidos.some(p => ESTADOS_ESPECIAL_DESPACHADO.includes(p.estado)),
        hayPedidos: pedidos.length > 0
    };
}

module.exports = {
    datosEspecialesTicket,
    datosEspecialesResumenRuta,
    esPedidoEspecial,
    formatearFechaOracle,
    guardarPedidoEspecial,
    rutaPolloDeTienda,
    especialesPorEnviar,
    marcarEspecialesEnviados,
    marcarErrorEspeciales
};
