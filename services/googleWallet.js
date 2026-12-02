
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');

const credentials = JSON.parse(
    fs.readFileSync(
        path.resolve(process.env.GOOGLE_WALLET_CREDENTIALS),
        'utf8'
    )
);

const ISSUER_ID = process.env.GOOGLE_WALLET_ISSUER_ID;
const CLASS_ID = process.env.GOOGLE_WALLET_CLASS_ID;

function generarUrlGoogleWallet(cupon) {
     if (!credentials || !cupon) return null;

    if (cupon.status !== 'APROBADO') {
        throw new Error('El cupón debe estar aprobado');
    }

    // Identificador único del pase
    const objectId = `${ISSUER_ID}.cupon_${cupon.id}`;

    const genericObject = {
        id: objectId,
        classId: CLASS_ID,
        state: 'ACTIVE',

        cardTitle: {
            defaultValue: {
                language: 'es',
                value: 'CUPÓN ALISA'
            }
        },

        header: {
            defaultValue: {
                language: 'es',
                value: `Q ${cupon.monto}`
            }
        },

        subheader: {
            defaultValue: {
                language: 'es',
                value: `Serie: ${cupon.serie}`
            }
        },

        textModulesData: [
            {
                id: 'numero',
                header: 'Número de cupón',
                body: `${cupon.id}`
            },
            {
                id: 'verificador',
                header: 'Verificador',
                body: `${cupon.verificador}`
            },
            {
                id: 'solicitante',
                header: 'Solicitante',
                body: `${cupon.solicitante}`
            },
            {
                id: 'aprobador',
                header: 'Aprobado por',
                body: `${cupon.aprobador}`
            },
            {
                id: 'vencimiento',
                header: 'Fecha de vencimiento',
                body: `${cupon.fecha_vencimiento}`
            }
        ],

        barcode: {
            type: 'QR_CODE',
            value: `ALISA-CUPON-${cupon.id}`
        }
    };

    const claims = {
        iss: credentials.client_email,
        aud: 'google',
        origins: [],
        typ: 'savetowallet',

        payload: {
            genericObjects: [
                genericObject
            ]
        }
    };

    // Firmar JWT con la clave privada de Google
    const jwtFirmado = jwt.sign(
        claims,
        credentials.private_key,
        {
            algorithm: 'RS256'
        }
    );

    return `https://pay.google.com/gp/v/save/${jwtFirmado}`;
}

module.exports = {
    generarUrlGoogleWallet
};
