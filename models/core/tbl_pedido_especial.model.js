const { Model, DataTypes } = require('sequelize');
const { sequelize } = require('../../configuration/db');
const PedidoEspecialDetalleModel = require('./tbl_pedido_especial_detalle.model');
const PedidoEspecialHistorialModel = require('./tbl_pedido_especial_historial.model');

class PedidoEspecialModel extends Model {}

// Pedidos especiales: llegan de Simphony con el vendor PE AVICOLA y se
// autorizan en Core. Ya autorizados siguen el mismo flujo que Pollo:
// RECIBIDO -> VALIDADO -> EN_TRANSITO -> ENTREGADO/ENTREGADO_PARCIAL (este
// último lo pone PioApp), en la ruta de pollo de su tienda y en el camión de
// esa ruta. Viven en sus propias tablas, aparte de tbl_pedidos_pos_*.
PedidoEspecialModel.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4, allowNull: false },
    codigo_empresa: { type: DataTypes.STRING(12), allowNull: true },
    codigo_tienda: { type: DataTypes.STRING(20), allowNull: false }, // StoreNumberSimphony
    nombre_tienda: { type: DataTypes.STRING(150), allowNull: true },
    codigo_bodega: { type: DataTypes.STRING(20), allowNull: true },
    numero_pedido: { type: DataTypes.STRING(30), allowNull: false },
    fecha_pedido: { type: DataTypes.DATEONLY, allowNull: false },
    hora_pedido: { type: DataTypes.TIME, allowNull: false },
    fecha_requerida: { type: DataTypes.DATEONLY, allowNull: false },
    estado: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'PENDIENTE_APROBACION' },
    comentario: { type: DataTypes.TEXT, allowNull: true },
    codigo_bodega_simphony: { type: DataTypes.STRING(20), allowNull: true },
    nombre_bodega_simphony: { type: DataTypes.STRING(150), allowNull: true },
    archivo_origen: { type: DataTypes.STRING(200), allowNull: true },
    fecha_recepcion: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    autorizado_por: { type: DataTypes.BIGINT, allowNull: true },
    autorizado_por_nombre: { type: DataTypes.STRING(150), allowNull: true },
    fecha_autorizacion: { type: DataTypes.DATE, allowNull: true },
    motivo_rechazo: { type: DataTypes.TEXT, allowNull: true },
    // Ruta de pollo vigente de la tienda al recibir el pedido.
    ruta_id: { type: DataTypes.UUID, allowNull: true },
    nombre_ruta: { type: DataTypes.STRING(100), allowNull: true },
    fecha_validacion: { type: DataTypes.DATE, allowNull: true },
    // Transferencia a SAP del muelle al camión.
    fecha_envio_sap: { type: DataTypes.DATE, allowNull: true },
    sap_docentry: { type: DataTypes.INTEGER, allowNull: true },
    sap_docnum: { type: DataTypes.INTEGER, allowNull: true },
    sap_error: { type: DataTypes.TEXT, allowNull: true },
    // Camión y piloto de la ruta (se copian de tbl_despacho_ruta, como en Pollo).
    camion_id: { type: DataTypes.UUID, allowNull: true },
    camion_placa: { type: DataTypes.STRING(20), allowNull: true },
    piloto_id: { type: DataTypes.BIGINT, allowNull: true },
    piloto_nombre: { type: DataTypes.STRING(500), allowNull: true },
    fecha_asignacion_transporte: { type: DataTypes.DATE, allowNull: true },
    usuario_asigno_transporte: { type: DataTypes.STRING(100), allowNull: true },
    fecha_cancelacion: { type: DataTypes.DATE, allowNull: true },
    usuario_cancelacion: { type: DataTypes.STRING(150), allowNull: true },
    motivo_cancelacion: { type: DataTypes.TEXT, allowNull: true },
    // Los llena PioApp al confirmar la recepción — Core solo los lee.
    sap_delivery_docentry: { type: DataTypes.INTEGER, allowNull: true },
    sap_delivery_docnum: { type: DataTypes.INTEGER, allowNull: true },
    sap_entry_docentry: { type: DataTypes.INTEGER, allowNull: true },
    sap_entry_docnum: { type: DataTypes.INTEGER, allowNull: true },
    creado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    actualizado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    sequelize: sequelize,
    tableName: 'tbl_pedido_especial',
    schema: 'logistica',
    timestamps: false
})

// Estados del pedido especial, en orden del flujo.
PedidoEspecialModel.ESTADOS = Object.freeze({
    PENDIENTE_APROBACION: 'PENDIENTE_APROBACION',
    RECHAZADO: 'RECHAZADO',
    RECIBIDO: 'RECIBIDO',
    VALIDADO: 'VALIDADO',
    ERROR_ENVIO_SAP: 'ERROR_ENVIO_SAP',
    EN_TRANSITO: 'EN_TRANSITO',
    ENTREGADO: 'ENTREGADO',
    ENTREGADO_PARCIAL: 'ENTREGADO_PARCIAL',
    CANCELADO: 'CANCELADO'
});

PedidoEspecialModel.hasMany(PedidoEspecialDetalleModel, { foreignKey: 'pedido_id', as: 'detalle' });
PedidoEspecialDetalleModel.belongsTo(PedidoEspecialModel, { foreignKey: 'pedido_id', as: 'pedido' });
PedidoEspecialModel.hasMany(PedidoEspecialHistorialModel, { foreignKey: 'pedido_id', as: 'historial' });

module.exports = PedidoEspecialModel;
