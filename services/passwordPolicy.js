// Reglas de contraseña del sistema. Usar esta función en todo lugar donde se
// defina o cambie una contraseña. El frontend repite estas mismas reglas en
// app/pages/OlvidePasswordModal.tsx: si se cambian aquí, cambiarlas allá también.

// bcrypt ignora lo que pasa de 72 bytes, así que no se aceptan contraseñas más largas.
const PASSWORD_MAX_LENGTH = 72;
// Mínimo 8 caracteres, con al menos una letra y un número.
const PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

// Devuelve null si la contraseña es válida, o el mensaje de error.
function validarPassword(password) {
    if (typeof password !== 'string' || password.length === 0) {
        return 'La contraseña es obligatoria';
    }

    if (password !== password.trim()) {
        return 'La contraseña no puede tener espacios al inicio ni al final';
    }

    if (password.length > PASSWORD_MAX_LENGTH) {
        return `La contraseña no puede tener más de ${PASSWORD_MAX_LENGTH} caracteres`;
    }

    if (!PASSWORD_REGEX.test(password)) {
        return 'La contraseña debe tener al menos 8 caracteres, con al menos una letra y un número';
    }

    return null;
}

module.exports = {
    validarPassword,
    PASSWORD_MAX_LENGTH
};
