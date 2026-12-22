
const initValeComidaModel = require('../../models/pdv/tValeComida.model');
const sequelizeInit = require('../../configuration/db');


const PDV_CONNECTION = 'PDV';


async function getVale(req,res){
    try {
        const sequelizePdv = await sequelizeInit.sequelizeInit(PDV_CONNECTION);
        const ValeComidaModel = initValeComidaModel(sequelizePdv);
        
        const vales = await ValeComidaModel.findAll();
        res.json(vales);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message });
    }
};


module.exports = {
   getVale

};