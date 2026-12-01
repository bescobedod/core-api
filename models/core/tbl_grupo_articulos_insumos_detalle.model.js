const { Model, DataTypes } = require('sequelize');
const { sequelize } = require('../../configuration/db');

// Artículos asignados a un grupo de Core (tbl_grupos_articulos_insumos).
// codigo_producto es la llave primaria: un artículo solo puede estar en UN
// grupo. Si el artículo también tiene prefijo de SAP (UL, UC...), deja de
// mostrarse en su categoría de SAP y aparece solo en este grupo.
// descripcion es el nombre de SAP al momento de asignarlo, solo referencia:
// el catálogo siempre muestra el nombre y estado vigentes de SAP.
class GrupoArticulosInsumosDetalleModel extends Model {}

GrupoArticulosInsumosDetalleModel.init({
    codigo_producto: { type: DataTypes.STRING(30), primaryKey: true, allowNull: false },
    grupo_id: { type: DataTypes.INTEGER, allowNull: false },
    descripcion: { type: DataTypes.STRING(200), allowNull: true },
    usuario_asigna: { type: DataTypes.STRING(100), allowNull: true },
    creado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    sequelize: sequelize,
    tableName: 'tbl_grupos_articulos_insumos_detalle',
    schema: 'logistica',
    timestamps: false
})

module.exports = GrupoArticulosInsumosDetalleModel;
