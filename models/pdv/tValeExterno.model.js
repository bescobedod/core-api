const { Model, DataTypes } = require('sequelize');

class ValeExternoModel extends Model {}

function initValeExternoModel(sequelizeInstance) {
    ValeExternoModel.init({
        idVale: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
        tipoVale: { type: DataTypes.CHAR(1), allowNull: false },
        serie: { type: DataTypes.STRING(32), allowNull: true },
        numero: { type: DataTypes.STRING(16), allowNull: false },
        fechaInicio: { type: DataTypes.DATEONLY, allowNull: false },
        fechaFin: { type: DataTypes.DATEONLY, allowNull: false },
        noDocumento: { type: DataTypes.STRING(15), allowNull: true },
        nombre: { type: DataTypes.STRING(128), allowNull: true },
        montoTotal: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
        fechaCanje: { type: DataTypes.DATE, allowNull: true },
        empresaCanje: { type: DataTypes.STRING(5), allowNull: true },
        tiendaCanje: { type: DataTypes.STRING(5), allowNull: true },
        descripcionVale: { type: DataTypes.STRING(250), allowNull: true },
        codEmpleado: { type: DataTypes.INTEGER, allowNull: true },
        idApiToken: { type: DataTypes.INTEGER, allowNull: true }
    }, {
        sequelize: sequelizeInstance,
        tableName: 'ValeExterno',
        schema: 'dbo',
        timestamps: false
    })

    return ValeExternoModel
}

module.exports = initValeExternoModel;