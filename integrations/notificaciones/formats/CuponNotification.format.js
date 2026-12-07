import jwt from 'jsonwebtoken';
import { escapeHtml } from '../../../utils/html.js';
import { formatFecha, formatMonto } from '../../../utils/formatters.js';
import { generarUrlGoogleWallet } from '../../../services/googleWallet.js';


const SECRET = process.env.CUPON_APPROVAL_SECRET;

export const firmarTokenAprobacion = (cupon) =>
    jwt.sign(
        { cuponId: cupon.id, aprobador: cupon.aprobador, accion: 'APROBAR' },
        SECRET,
        { expiresIn: '2d' }
    );

export const verificarTokenAprobacion = (token) => jwt.verify(token, SECRET);

const fila = (etiqueta, valor) => `
    <tr>
        <td style="padding:8px 12px;background:#f3f4f6;font-weight:bold;border:1px solid #e5e7eb;width:35%;">${etiqueta}</td>
        <td style="padding:8px 12px;border:1px solid #e5e7eb;">${escapeHtml(valor)}</td>
    </tr>`;


function buildCuponAprobacionHtml(cupon, solicitante) {

    const textos = {
        'EXTERNO-APROBADO': {
            titulo: 'Información de cupón',
            descripcion: 'Se le ha compartido un cupón con la siguiente información:',
            footer: 'Este cupón ha sido generado para uso externo.',
            wallet: true
        },
        'INTERNO-PENDIENTE': {
            titulo: 'Solicitud de aprobación de cupón interno',
            descripcion: 'Se ha solicitado la aprobación del siguiente cupón interno:',
            footer: 'Puedes revisar y aprobar esta solicitud desde la plataforma.',
            revisar: 'Revisar solicitud'
        },
        'INTERNO-APROBADO': {
            titulo: 'Cupón aprobado',
            descripcion: 'Se ha aprobado el siguiente cupón:',
            footer: 'Puedes descargar el cupón a tu billetera.',
            wallet: true
        },
        'INTERNO-DENEGADO': {
            titulo: 'Solicitud de aprobación de cupón interno',
            descripcion: 'Su cupón ha sido denegado.',
            mostrarTabla: true
        },
        'DONACION-APROBADO': {
            titulo: 'Notificación de cupón por donación',
            descripcion: 'Se ha generado el siguiente cupón por donación:',
            wallet: true
        },
        DEFAULT: {
            titulo: 'Solicitud de aprobación de cupón',
            descripcion: 'Se ha solicitado la aprobación del siguiente cupón:',
            footer: 'Puedes revisar esta solicitud desde la plataforma.',
            revisar: 'Revisar'
        }
    };

    const clave = [cupon.tipo, cupon.status].filter(Boolean).join('-').toUpperCase();
    const texto = textos[clave] ?? textos.DEFAULT;

    const linkAprobar = texto.revisar
        ? `${process.env.APP_NOTIFICATIONS}/cupones/aprobar/${firmarTokenAprobacion(cupon)}`
        : null;

    const linkGoogle = texto.wallet ? generarUrlGoogleWallet(cupon) : null;

    const logoWallet = `${process.env.AWS_S3}cupones/es419_add_to_google_wallet_add-wallet-badge.png` ;

    const botonRevisar = !linkAprobar ? '' : `
        <p style="margin:24px 0;">
            <a href="${linkAprobar}"
               style="display:inline-block;background:#2183AE;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;">
                ${texto.revisar}
            </a>
        </p>`;

    const botonWallet = !linkGoogle ? '' : `
        <p style="margin:24px 0;">
            <a href="${linkGoogle}" target="_blank" style="display:inline-block;text-decoration:none;">
                <img src="${logoWallet}" alt="Agregar a la Billetera de Google"
                     height="48" style="display:block;height:48px;width:auto;border:0;" />
            </a>
        </p>`;

    const tabla = texto.mostrarTabla === false ? '' : `
        <table style="border-collapse:collapse;width:100%;font-size:14px;">
            ${fila('Serie', cupon.serie)}
            ${fila('Número', cupon.id ?? '-')}
            ${fila('Verificador', cupon.verificador)}
            ${fila('Vigencia', `${formatFecha(cupon.fecha_inicio)} al ${formatFecha(cupon.fecha_vencimiento)}`)}
            ${fila('Monto', formatMonto(cupon.monto))}
            ${fila('Solicitante', solicitante)}
            ${fila('Motivo', cupon.motivo ?? '-')}
        </table>`;

    return `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#374151;max-width:600px;">
        <h2 style="color:#2183AE;margin-bottom:8px;">${texto.titulo}</h2>
        <p>${texto.descripcion}</p>
        ${tabla}
        ${botonRevisar}
        ${botonWallet}
        <p style="font-size:12px;color:#6b7280;margin-top:16px;">
            ${texto.footer ? `${texto.footer}<br><br>` : ''}
            Este es un mensaje automático, por favor no respondas a este correo.
        </p>
    </div>`;
}

export { buildCuponAprobacionHtml };