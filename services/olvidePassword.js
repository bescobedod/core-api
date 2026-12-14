const bcrypt = require('bcrypt');
const { QueryTypes } = require('sequelize');
const { sequelizePioApp } = require('../configuration/db');
const { validarPassword } = require('./passwordPolicy');

// "¿Olvidaste tu contraseña?": el usuario se identifica con su código de empleado,
// DPI y fecha de nacimiento (contra app.users) y en el mismo paso define su nueva
// contraseña. No hay correo ni token de recuperación.

const MAX_FALLOS = 5;
const VENTANA_MS = 15 * 60 * 1000;
const MENSAJE_NO_COINCIDE = 'Los datos no coinciden con nuestros registros';

// Fallos por código de empleado (en mayúsculas): { fallos, desde }.
// La clave no es la IP porque detrás del balanceador todas llegan con la misma.
// Vive en memoria: cada instancia del backend lleva su propio conteo.
const intentos = new Map();

// Limpia cada tanto las ventanas vencidas para que el Map no crezca sin límite.
setInterval(() => {
    const ahora = Date.now();
    for (const [clave, registro] of intentos) {
        if (ahora - registro.desde >= VENTANA_MS) intentos.delete(clave);
    }
}, VENTANA_MS).unref();

// Minutos que faltan de bloqueo para ese código, o 0 si no está bloqueado.
function minutosDeBloqueo(clave) {
    const registro = intentos.get(clave);
    if (!registro) return 0;

    const transcurrido = Date.now() - registro.desde;
    if (transcurrido >= VENTANA_MS) {
        intentos.delete(clave);
        return 0;
    }

    if (registro.fallos < MAX_FALLOS) return 0;

    return Math.ceil((VENTANA_MS - transcurrido) / 60000);
}

function registrarFallo(clave) {
    const ahora = Date.now();
    const registro = intentos.get(clave);

    if (!registro || ahora - registro.desde >= VENTANA_MS) {
        intentos.set(clave, { fallos: 1, desde: ahora });
    } else {
        registro.fallos += 1;
    }
}

function limpiarDpi(valor) {
    return String(valor ?? '').replace(/[\s-]+/g, '');
}

async function olvidePassword(req, res) {
    try {
        const { cod_empleado, dpi, fecha_nacimiento, newPassword } = req.body || {};

        // Validaciones de formato, en este orden.
        const codigo = String(cod_empleado ?? '').replace(/\s+/g, '');
        if (!/^[a-zA-Z]{2}\d+$/.test(codigo)) {
            return res.status(400).json({ error: 'El código de empleado no es válido' });
        }

        const dpiEscrito = limpiarDpi(dpi);
        if (!/^\d{13}$/.test(dpiEscrito)) {
            return res.status(400).json({ error: 'El DPI debe tener exactamente 13 dígitos' });
        }

        const fecha = String(fecha_nacimiento ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
            return res.status(400).json({ error: 'La fecha de nacimiento debe tener el formato yyyy-mm-dd' });
        }

        const errorPassword = validarPassword(newPassword);
        if (errorPassword) {
            return res.status(400).json({ error: errorPassword });
        }

        // Límite de intentos: después del formato y antes de consultar la base.
        const clave = codigo.toUpperCase();
        const minutos = minutosDeBloqueo(clave);
        if (minutos > 0) {
            return res.status(429).json({
                error: `Demasiados intentos. Intenta de nuevo en ${minutos} minuto(s).`
            });
        }

        // fecha_nacimiento es date: se trae ya como texto yyyy-mm-dd desde la base
        // para no pasar por Date/toISOString y que la zona horaria no corra el día.
        const usuarios = await sequelizePioApp.query(
            `SELECT id_users,
                    password,
                    dpi,
                    to_char(fecha_nacimiento, 'YYYY-MM-DD') AS fecha_nacimiento,
                    baja
               FROM app.users
              WHERE UPPER(REPLACE(codigo_user, ' ', '')) = :codigo
              LIMIT 1`,
            { replacements: { codigo: clave }, type: QueryTypes.SELECT }
        );
        const user = usuarios[0];

        const dpiGuardado = limpiarDpi(user?.dpi);
        const datosCoinciden = Boolean(
            user &&
            user.baja !== true &&
            dpiGuardado !== '' &&
            dpiGuardado === dpiEscrito &&
            user.fecha_nacimiento === fecha
        );

        // Cualquier fallo responde lo mismo: no se revela qué dato falló ni si el código existe.
        if (!datosCoinciden) {
            registrarFallo(clave);
            return res.status(400).json({ error: MENSAJE_NO_COINCIDE });
        }

        // No cuenta como intento fallido: los datos sí coincidieron.
        if (user.password && await bcrypt.compare(newPassword, user.password)) {
            return res.status(400).json({ error: 'La nueva contraseña debe ser diferente a la actual' });
        }

        const hash = await bcrypt.hash(newPassword, 10);

        await sequelizePioApp.query(
            `UPDATE app.users
                SET password = :hash,
                    is_temporal_password = false,
                    last_password_change = now(),
                    "updatedAt" = now(),
                    "userUpdatedAt" = :id
              WHERE id_users = :id`,
            { replacements: { hash, id: user.id_users }, type: QueryTypes.UPDATE }
        );

        intentos.delete(clave);

        return res.status(200).json({ details: 'Contraseña actualizada' });
    } catch (err) {
        console.error('Error en olvidePassword:', err);
        return res.status(500).json({ error: 'Error al restablecer la contraseña' });
    }
}

module.exports = {
    olvidePassword
};
