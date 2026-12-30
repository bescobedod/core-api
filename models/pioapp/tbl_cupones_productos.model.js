const { Model, DataTypes } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');

class CuponesProductos extends Model {}

CuponesProductos.init({
    id:                 { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true, allowNull: false },
    item_code:          { type: DataTypes.STRING(255), allowNull: false },
    item_name:          { type: DataTypes.STRING(255), allowNull: false },
    description:        { type: DataTypes.STRING(255), allowNull: true },
    price:              { type: DataTypes.FLOAT, allowNull: false },
    image:              { type: DataTypes.STRING(255), allowNull: true },
    status:             { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    created_at:         { type: DataTypes.DATE, allowNull: true },
    updated_at:         { type: DataTypes.DATE, allowNull: true }
}, {
    sequelize: sequelizePioApp,
    tableName: 'tbl_cupones_productos',
    schema: 'app',
    timestamps: false,
    indexes: [
        {
            name: 'products_item_code_unique',
            unique: true,
            fields: ['item_code']
        }
    ]
});

module.exports = CuponesProductos;
