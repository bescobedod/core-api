const  crypto = require('crypto');

function generarVerificador(numero, serie) {
    return crypto
        .createHash('md5')
        .update(`${numero}|${serie}`, 'utf8')
        .digest('hex')
        .substring(0, 5)
        .toUpperCase();
}

module.exports= {
    generarVerificador
};