const { Model, DataTypes, Sequelize } = require('sequelize');

class ValeComidaModel extends Model {}

function initValeComidaModel(sequelizeInstance) {
    ValeComidaModel.init({
        idValeComida: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
        codEmpleado: { type: DataTypes.INTEGER, allowNull: true },
        motivo: { type: DataTypes.STRING(128), allowNull: true },
        montoTotal: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
        tipoVale: { type: DataTypes.STRING(16), allowNull: true },
        fechaCrea: { type: DataTypes.DATE, allowNull: true, defaultValue: Sequelize.fn('getdate') },
        creadoPor: { type: DataTypes.INTEGER, allowNull: true },
        autorizadoPor: { type: DataTypes.INTEGER, allowNull: true },
        fechaInicio: { type: DataTypes.DATEONLY, allowNull: true },
        fechaFin: { type: DataTypes.DATEONLY, allowNull: true },
        dpi: { type: DataTypes.STRING(15), allowNull: true },
        nombreCliente: { type: DataTypes.STRING(64), allowNull: true },
        fechaHoraAutorizado: { type: DataTypes.DATE, allowNull: true },
        fechaCanje: { type: DataTypes.DATE, allowNull: true },
        empresaCanje: { type: DataTypes.STRING(5), allowNull: true },
        tiendaCanje: { type: DataTypes.STRING(5), allowNull: true },
        anuladoPor: { type: DataTypes.INTEGER, allowNull: true },
        vigencia: { type: DataTypes.BOOLEAN, allowNull: true },
        fechaAnulado: { type: DataTypes.DATE, allowNull: true },
        comentarioAnula: { type: DataTypes.STRING(257), allowNull: true },
        actRecursosHumanos: { type: DataTypes.INTEGER, allowNull: true }
    }, {
        sequelize: sequelizeInstance,
        tableName: 'tValeComida',
        schema: 'dbo',
        timestamps: false
    })

    return ValeComidaModel
}

module.exports = initValeComidaModel;