const BitacoraApi = require('../models/pioapp/tbl_bitacora_api.model');

const RUTAS_EXCLUIDAS = ['/health', '/favicon.ico'];
const CAMPOS_SENSIBLES = ['password', 'contrasena', 'token', 'authorization', 'secret'];
const MAX_LARGO = 10000; 

function sanitizar(valor, nivel = 0) {
    if (valor === null || typeof valor !== 'object') return valor;
    if (nivel > 5) return '[...]';
    if (Array.isArray(valor)) return valor.slice(0, 50).map(v => sanitizar(v, nivel + 1));

    return Object.fromEntries(
        Object.entries(valor).map(([clave, v]) => [
            clave,
            CAMPOS_SENSIBLES.some(c => clave.toLowerCase().includes(c)) ? '***' : sanitizar(v, nivel + 1)
        ])
    );
}

function preparar(body) {
    if (body === undefined || body === null || body === '') return null;
    if (Buffer.isBuffer(body)) return { _binario: true, bytes: body.length };

    let valor = body;
    if (typeof valor === 'string') {
        try { valor = JSON.parse(valor); }
        catch { return { _texto: valor.slice(0, MAX_LARGO) }; }
    }

    const limpio = sanitizar(valor);
    const texto = JSON.stringify(limpio);
    return texto.length > MAX_LARGO
        ? { _truncado: true, preview: texto.slice(0, MAX_LARGO) }
        : limpio;
}

function logApi(req, res, next) {
    if (RUTAS_EXCLUIDAS.some(r => req.path.startsWith(r))) return next();

    const inicio = process.hrtime.bigint();
    let responseBody;

    
    const jsonOriginal = res.json.bind(res);
    res.json = (body) => {
        responseBody = body;
        return jsonOriginal(body);
    };

    const sendOriginal = res.send.bind(res);
    res.send = (body) => {
        if (responseBody === undefined) responseBody = body; 
        return sendOriginal(body);
    };


    res.on('finish', () => {
        const duracionMs = Number(process.hrtime.bigint() - inicio) / 1e6;

        BitacoraApi.create({
            metodo:        req.method,
            ruta:          req.originalUrl.split('?')[0],
            status:        res.statusCode,
            duracion_ms:   Math.round(duracionMs),
            usuario_id:    req.user?.codigo_user ?? null,
            ip:            req.ip,
            user_agent:    req.get('user-agent')?.slice(0, 300) ?? null,
            request_query: Object.keys(req.query || {}).length ? preparar(req.query) : null,
            request_body:  preparar(req.body),
            response_body: preparar(responseBody)
        }).catch(err => console.error('Error al guardar log de API:', err.message));
    });

    next();
}

module.exports = { logApi };