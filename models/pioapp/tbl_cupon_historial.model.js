
const { Model, DataTypes } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');
const UsersModel = require('../pioapp/users.model');
const Cupones = require('./tbl_cupones.model');

class HistorialCupones extends Model {}

const ACCIONES = Object.freeze({
    CREACION: 'CREACION',
    MODIFICACION: 'MODIFICACION',
    APROBACION: 'APROBACION',
    RECHAZO: 'RECHAZO',
    CANJEO: 'CANJEO',
    ANULACION: 'ANULACION',
    ELIMINACION: 'ELIMINACION'
});

HistorialCupones.init({
    id:                 { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    cupon_id:           { type: DataTypes.INTEGER, allowNull: false },
    usuario_id:         { type: DataTypes.STRING(100), allowNull: false },
    accion:             { type: DataTypes.ENUM(...Object.values(ACCIONES))},
    observacion:        { type: DataTypes.TEXT, allowNull: true },
    datos_anteriores:   { type: DataTypes.JSON, allowNull: true },
    datos_nuevos:       { type: DataTypes.JSON, allowNull: true },   
    origen_accion:      { type: DataTypes.STRING(30), allowNull: true, defaultValue: 'WEB' },
    fecha_accion:       { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    sequelize: sequelizePioApp,
    tableName: 'tbl_historial_cupones',
    schema: 'app',
    timestamps: false
});

HistorialCupones.belongsTo(Cupones, {
    foreignKey: 'cupon_id',
    as: 'cupon',
    constraints: false
});

HistorialCupones.belongsTo(UsersModel, {
    foreignKey: 'usuario_id',
    targetKey: 'codigo_user',
    as: 'usuario',
    constraints: false
});

module.exports = {HistorialCupones,ACCIONES};
