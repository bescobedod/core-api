const { Model, DataTypes } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');
const UsersModel = require('../pioapp/users.model');

class Cupones extends Model {}

Cupones.init({
    id:                 { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },

    serie:              { type: DataTypes.STRING(100), allowNull: false },
    numero:             { type: DataTypes.STRING(50),  allowNull: true },
    verificador:        { type: DataTypes.STRING(100), allowNull: true },

    documento:          { type: DataTypes.STRING(50),  allowNull: true },
    portador:           { type: DataTypes.STRING(100), allowNull: true },
    motivo:             { type: DataTypes.STRING(200), allowNull: true },
    descripcion:        { type: DataTypes.STRING(120), allowNull: true },

    cantidad:           { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    monto:              { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    monto_total:        { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },

    fecha_inicio:       { type: DataTypes.DATE, allowNull: true },
    fecha_vencimiento:  { type: DataTypes.DATE, allowNull: true },
    fecha_canjeo:       { type: DataTypes.DATE, allowNull: true },
    fecha_creacion:     { type: DataTypes.DATE, allowNull: true },

    solicitante:        { type: DataTypes.STRING(100), allowNull: false },
    aprobador:          { type: DataTypes.STRING(100), allowNull: false },
    status:             { type: DataTypes.STRING(100), allowNull: false },

    empresa:            { type: DataTypes.STRING(200), allowNull: true },
    tienda_canje:       { type: DataTypes.STRING(200), allowNull: true },
}, {
    sequelize: sequelizePioApp,
    tableName: 'tbl_cupones',
    schema: 'app',
    timestamps: false
});

Cupones.belongsTo(UsersModel, {
    foreignKey: 'solicitante',
    targetKey: 'codigo_user',
    as: 'usuarioS',
    constraints: false
});

Cupones.belongsTo(UsersModel, {
    foreignKey: 'aprobador',
    targetKey: 'codigo_user',
    as: 'usuarioA',
    constraints: false
});

module.exports = Cupones;