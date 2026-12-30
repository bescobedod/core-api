const { Model, DataTypes } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');
const UsersModel = require('../pioapp/users.model');

class Cupones extends Model {}

const TIPOS_CUPON = ['INTERNO', 'EXTERNO', 'DONACION'];
const STATUS = ['PENDIENTE', 'APROBADO', 'DENEGADO','CANJEADO'];


Cupones.init({
    id:                 { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    tipo:               { type: DataTypes.ENUM(...TIPOS_CUPON),  allowNull: false,    defaultValue: 'INTERNO',    validate: { isIn: [TIPOS_CUPON] }
},
    numero:             { type: DataTypes.INTEGER, allowNull: false },
    serie:              { type: DataTypes.STRING(100), allowNull: false },
    verificador:        { type: DataTypes.STRING(100), allowNull: true },

    documento:          { type: DataTypes.STRING(50),  allowNull: true },
    portador:           { type: DataTypes.STRING(100), allowNull: true },
    motivo:             { type: DataTypes.STRING(200), allowNull: true },
    descripcion:        { type: DataTypes.STRING(120), allowNull: true },

    monto:              { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    

    fecha_inicio:       { type: DataTypes.DATEONLY, allowNull: true },
    fecha_vencimiento:  { type: DataTypes.DATEONLY, allowNull: true },
    fecha_canjeo:       { type: DataTypes.DATE, allowNull: true },
    fecha_creacion:     { type: DataTypes.DATE, allowNull: true },

    solicitante:        { type: DataTypes.STRING(100), allowNull: false },
    email_solicitante:  { type: DataTypes.STRING(100), allowNull: true },
    aprobador:          { type: DataTypes.STRING(100), allowNull: false },
    email_aprobador:    { type: DataTypes.STRING(100), allowNull: true },

    status:             { type:  DataTypes.ENUM(...STATUS), allowNull: false, validate: { isIn: [STATUS] }},

    empresa:            { type: DataTypes.STRING(200), allowNull: true },
    tienda_canje:       { type: DataTypes.STRING(200), allowNull: true },
    contador_canje:     { type: DataTypes.INTEGER, allowNull: true  },

    item_code:          { type: DataTypes.STRING(255), allowNull: true },
    api_token:          { type: DataTypes.INTEGER, allowNull: true  },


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