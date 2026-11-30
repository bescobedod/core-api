const { Model, DataTypes } = require('sequelize');
const { sequelize } = require('../../configuration/db');

// Grupos de artículos definidos en Core (no en SAP) para el catálogo de
// Pedidos de Insumos (FixedAssetsView). Se muestran debajo de las categorías
// que vienen de SAP (prefijos UL/UC/UA/RA/PR/PU). Los artículos de cada grupo
// están en tbl_grupos_articulos_insumos_detalle.
class GrupoArticulosInsumosModel extends Model {}

GrupoArticulosInsumosModel.init({
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    nombre: { type: DataTypes.STRING(100), allowNull: false },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    usuario_crea: { type: DataTypes.STRING(100), allowNull: true },
    creado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    actualizado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    sequelize: sequelize,
    tableName: 'tbl_grupos_articulos_insumos',
    schema: 'logistica',
    timestamps: false
})

module.exports = GrupoArticulosInsumosModel;
