
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');


const BANNER = `${process.env.AWS_S3}cupones/banner.webp` ;
const LOGO = `${process.env.AWS_S3}cupones/logo-original.jpg` ;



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
    const objectId = `${ISSUER_ID}.cupones_${cupon.id}_${cupon.verificador}`;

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
                id: 'serie',
                header: 'Serie',
                body: `${cupon.serie}`
            },
            {
                id: 'numero',
                header: 'Número de cupón',
                body: `${cupon.numero}`
            },
            {
                id: 'verificador',
                header: 'Verificador',
                body: `${cupon.verificador}`
            },
            {
                id: 'inicio',
                header: 'Fecha de inicio',
                body: `${cupon.fecha_inicio}`
            },
            {
                id: 'vencimiento',
                header: 'Fecha de vencimiento',
                body: `${cupon.fecha_vencimiento}`
            }
        ],

        barcode: {
            type: 'QR_CODE',
            value: `{no:${cupon.id}, key:"${cupon.verificador}, tipo:${cupon.tipo}}`
        },

          
        hexBackgroundColor: '#ffdd00',
        // Logo circular, arriba a la izquierda
        logo: {
            sourceUri: { uri: LOGO},
            contentDescription: {
                defaultValue: { language: 'es', value: 'Logo ALISA' }
            }
        },

        // Banner
        heroImage: {
            sourceUri: { uri: BANNER },
            contentDescription: {
                defaultValue: { language: 'es', value: 'Banner de cupón' }
            }
        },
    };

     const claims = {
        iss: credentials.client_email,
        aud: 'google',
        origins: [],
        typ: 'savetowallet',
        payload: {
            genericClasses: [
                { id: CLASS_ID }
            ],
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

function generarUrlCorta(cupon) {
  if (!cupon) throw new Error('Cupón no encontrado');
  if (cupon.status !== 'APROBADO') throw new Error('El cupón debe estar aprobado');

  return `${process.env.PUBLIC_API_URL}/cupones/wallet/${cupon.id}/${encodeURIComponent(cupon.verificador)}`;
}





module.exports = {
    generarUrlGoogleWallet,generarUrlCorta
};
