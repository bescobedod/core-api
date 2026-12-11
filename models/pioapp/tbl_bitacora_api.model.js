const { Model, DataTypes } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');


class BitacoraApi extends Model {}

BitacoraApi.init({
    id:             { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    metodo:         { type: DataTypes.STRING(10), allowNull: false },
    ruta:           { type: DataTypes.STRING(500), allowNull: false },
    status:         { type: DataTypes.SMALLINT, allowNull: true },
    duracion_ms:    { type: DataTypes.INTEGER, allowNull: true },
    usuario_id:     { type: DataTypes.STRING(100), allowNull: true },
    ip:             { type: DataTypes.STRING(64), allowNull: true },
    user_agent:     { type: DataTypes.STRING(300), allowNull: true },
    request_query:  { type: DataTypes.JSONB, allowNull: true },
    request_body:   { type: DataTypes.JSONB, allowNull: true },
    response_body:  { type: DataTypes.JSONB, allowNull: true },
    fecha:          { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    sequelize: sequelizePioApp,
    tableName: 'tbl_bitacora_api',
    schema: 'log',
    timestamps: false,
    indexes: [
        { name: 'idx_log_api_fecha', fields: [{ name: 'fecha', order: 'DESC' }] },
        { name: 'idx_log_api_ruta_fecha', fields: ['ruta', { name: 'fecha', order: 'DESC' }] }
    ]
});

module.exports =  BitacoraApi ;