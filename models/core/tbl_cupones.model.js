const { Model, DataTypes } = require('sequelize');
const { sequelize } = require('../../configuration/db');

class Cupones extends Model {}

Cupones.init({
    id:             { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4, allowNull: false },
    
    serie:          { type: DataTypes.STRING(100), allowNull: false },
    numero:         { type: DataTypes.STRING(100), allowNull: false },
    verificador:    { type: DataTypes.STRING(100), allowNull: true },
    
    monto:              { type: DataTypes.FLOAT(10,2), allowNull: false },
    fecha_creacion:     { type: DataTypes.DATE, allowNull: true },
    fecha_vencimiento:  { type: DataTypes.DATE, allowNull: true },
    fecha_canjeo:       { type: DataTypes.DATE, allowNull: true },


    solicitante:        { type: DataTypes.STRING(100), allowNull: false },
    aprobador:          { type: DataTypes.STRING(100), allowNull: false },
    status:             { type: DataTypes.STRING(100), allowNull: false },   

    

}, {
    sequelize: sequelize,
    tableName: 'tbl_cupones',
    schema: 'logistica',
    timestamps: false
})

module.exports = Cupones;