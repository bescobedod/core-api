const { Model, DataTypes } = require('sequelize');
const { sequelizePioApp } = require('../../configuration/db');
const Cupones = require('./tbl_cupones.model');
const CuponesProductos = require('./tbl_cupones_productos.model');


class CuponesItems extends Model {}

CuponesItems.init({
    id:                 { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true, allowNull: false },
    cupon_id:           { type: DataTypes.INTEGER, allowNull: false },
    producto_id:        { type: DataTypes.BIGINT, allowNull: false },
    cantidad:           { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1 } }
}, {
    sequelize: sequelizePioApp,
    tableName: 'tbl_cupones_items',
    schema: 'app',
    timestamps: false,
    indexes: [
        {
            name: 'ux_cupones_items_cupon_producto',
            unique: true,
            fields: ['cupon_id', 'producto_id']
        }
    ]
});

Cupones.hasMany(CuponesItems, {
    foreignKey: 'cupon_id',
    as: 'items',
    constraints: false
});

CuponesItems.belongsTo(Cupones, {
    foreignKey: 'cupon_id',
    as: 'cupon',
    constraints: false
});

// FK real: impide eliminar un producto que está en uso por algún cupón
CuponesItems.belongsTo(CuponesProductos, {
    foreignKey: 'producto_id',
    as: 'producto',
    onDelete: 'RESTRICT'
});

module.exports = CuponesItems;
