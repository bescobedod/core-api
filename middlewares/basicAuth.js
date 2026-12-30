import basicAuth  from 'express-basic-auth';

export function fncBasicAuth(req, res, next) {
    const header = req.headers.authorization || '';
    const [scheme, encoded] = header.split(' ');

    if (scheme !== 'Basic' || !encoded) {
        res.set('WWW-Authenticate', 'Basic realm="core"');
        return res.status(401).json({ success: false, error: 'No autorizado' });
    }

    const [user, pass] = Buffer.from(encoded, 'base64').toString().split(':');

    if (user !== process.env.CORE_API_USERNAME || pass !== process.env.CORE_API_PASSWORD) {
        return res.status(401).json({ success: false, error: 'Credenciales inválidas' });
    }

    req.user = { codigo_user: 'EXTERNO' };   
    next();
}