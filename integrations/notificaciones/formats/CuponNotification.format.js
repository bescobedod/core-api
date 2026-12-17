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



function buildCuponAprobacionHtml(cupon, solicitante, usuario) {
    const emailSolicitante = cupon.email_solicitante;
    const emailAprobador = cupon.email_aprobador;

    const textos = {
        'EXTERNO-APROBADO': {
            titulo: 'Información de cupón',
            descripcion: 'Se le ha compartido un cupón con la siguiente información:',
            footer: 'Este cupón ha sido generado para uso externo.',
            wallet: true,
            descargarPdf: true,
            notificarA: emailSolicitante,
            mostrarFilas: [
                'serie',
                'numero',
                'verificador',
                'vigencia',
                'monto',
                'motivo'
            ],
            notificarApp: cupon.usuarioS.id_users ,
            mensajeApp: 'Tu cupón externo fue aprobado y ya está disponible.'
        },

        'INTERNO-PENDIENTE': {
            titulo: 'Solicitud de aprobación de cupón interno',
            descripcion: 'Se ha solicitado la aprobación del siguiente cupón interno:',
            footer: 'Puedes revisar y aprobar esta solicitud desde la plataforma.',
            revisar: 'Revisar solicitud',
            notificarA: emailAprobador,
            mostrarFilas: [
                'serie',
                'numero',
                'verificador',
                'vigencia',
                'monto',
                'solicitante',
                'motivo'
            ],
            notificarApp: cupon.usuarioA.id_users,
            mensajeApp: 'Tienes una solicitud de cupón pendiente de aprobación.'
        },

        'INTERNO-APROBADO': {
            titulo: 'Cupón aprobado',
            descripcion: 'Se ha APROBADO el siguiente cupón:',
            footer: 'Puedes descargar el cupón a tu billetera.',
            wallet: true,
            descargarPdf: true,
            notificarA: emailSolicitante,
            mostrarFilas: [
                'serie',
                'numero',
                'verificador',
                'vigencia',
                'monto',
                'motivo'
            ],
            notificarApp: cupon.usuarioS.id_users,
            mensajeApp: 'Tu cupón fue aprobado. Ya puedes descargarlo.'
        },

        'INTERNO-DENEGADO': {
            titulo: 'Solicitud de aprobación de cupón interno',
            descripcion: 'Su cupón ha sido DENEGADO.',
            notificarA: emailSolicitante,
            mostrarFilas: [
                'serie',
                'numero',
                'verificador',
                'vigencia',
                'monto',
                'motivo'
            ],
            notificarApp:  cupon.usuarioS.id_users ,
            mensajeApp: 'Tu solicitud de cupón fue denegada.'
        },

        'DONACION-APROBADO': {
            titulo: 'Notificación de cupón por donación',
            descripcion: 'Se ha generado el siguiente cupón por donación:',
            wallet: true,
            descargarPdf: true,
            notificarA: emailSolicitante,
            mostrarFilas: [
                'serie',
                'numero',
                'verificador',
                'vigencia',
                'monto'
            ],
            notificarApp: cupon.usuarioS.id_users ,
            mensajeApp: 'Se generó un cupón por donación.'
        },

        DEFAULT: {
            titulo: 'Solicitud de aprobación de cupón',
            descripcion: 'Se ha solicitado la aprobación del siguiente cupón:',
            footer: 'Puedes revisar esta solicitud desde la plataforma.',
            revisar: 'Revisar',
            notificarA: emailSolicitante,
            mostrarFilas: [
                'serie',
                'numero',
                'verificador',
                'vigencia',
                'monto',
                'solicitante',
                'motivo'
            ],
            notificarApp: cupon.usuarioS.id_users,
            mensajeApp: 'Tu solicitud de cupón fue registrada.'
        }
    };

    const clave = [cupon.tipo, cupon.status]
        .filter(Boolean)
        .join('-')
        .toUpperCase();

    const texto = textos[clave] ?? textos.DEFAULT;

    const linkAprobar = texto.revisar
        ? `${process.env.APP_NOTIFICATIONS}/cupones/aprobar/${firmarTokenAprobacion(cupon)}`
        : null;
    const linkDenegar = texto.revisar
        ? `${process.env.APP_NOTIFICATIONS}/cupones/denegar/${firmarTokenAprobacion(cupon)}`
        : null;

    const linkDescargarPdf = texto.descargarPdf
        ? `${process.env.APP_NOTIFICATIONS}/cupones/pdf/${firmarTokenAprobacion(cupon)}`
        : null;

    const linkGoogle = texto.wallet
        ? generarUrlGoogleWallet(cupon)
        : null;

    const logoWallet = `${process.env.AWS_S3}cupones/es419_add_to_google_wallet_add-wallet-badge.png`;

    // Botón para revisar solicitud
    const botonesRevision = !linkAprobar ? '' : `
    <p style="margin:24px 0;text-align:center;">
        <a href="${linkAprobar}"
           style="display:inline-block;background:#2183AE;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;margin-right:10px;">
            ✓ Aceptar
        </a>

        <a href="${linkDenegar}"
           style="display:inline-block;background:#DC3545;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;">
            ✕ Denegar
        </a>
    </p>`;

    // Botón Google Wallet
    const botonWallet = !linkGoogle ? '' : `
    <td style="padding:0 12px 0 0;vertical-align:middle;">
        <a href="${linkGoogle}" target="_blank" style="display:inline-block;text-decoration:none;">
            <img src="${logoWallet}" alt="Agregar a la Billetera de Google" height="48"
                 style="display:block;height:48px;width:auto;border:0;" />
        </a>
    </td>`;
    //Boton descarga pdf
    const botonPdf = !linkDescargarPdf ? '' : `
    <td style="vertical-align:middle;">
        <a href="${linkDescargarPdf}" target="_blank"
           style="display:inline-block;height:48px;line-height:48px;padding:0 24px;background-color:#000000;color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;text-decoration:none;border-radius:24px;white-space:nowrap;">
            &#11015; Descargar PDF
        </a>
    </td>`;

    const botones = !botonWallet && !botonPdf ? '' : `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
        <tr>${botonWallet}${botonPdf}</tr>
    </table>`;

    // Definición de todas las filas disponibles
    const filas = {
        serie: () => fila('Serie', cupon.serie),
        numero: () => fila('Número', cupon.numero ?? '-'),
        verificador: () => fila('Verificador', cupon.verificador),
        vigencia: () => fila(
            'Vigencia',
            `${formatFecha(cupon.fecha_inicio)} al ${formatFecha(cupon.fecha_vencimiento)}`
        ),
        monto: () => fila('Monto', formatMonto(cupon.monto)),
        solicitante: () => fila('Solicitante', solicitante),
        motivo: () => fila('Motivo', cupon.motivo ?? '-')
    };

    // Construir tabla según las filas configuradas
    const mostrarFilas = texto.mostrarFilas ?? Object.keys(filas);

    const tabla = `
        <table style="border-collapse:collapse;width:100%;font-size:14px;">
            ${mostrarFilas
            .map(campo => filas[campo]?.() ?? '')
            .join('')}
        </table>`;

    // Cuerpo del correo
    const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#374151;max-width:600px;">
        <h2 style="color:#ffdd00;margin-bottom:8px;">
            ${texto.titulo}
        </h2>

        <p>${texto.descripcion}</p>

        ${tabla}

        ${botonesRevision}
      

        ${botones}

        <p style="font-size:12px;color:#6b7280;margin-top:16px;">
            ${texto.footer ? `${texto.footer}<br><br>` : ''}
            Este es un mensaje automático, por favor no respondas a este correo.
        </p>
    </div>`;

    return {
        notificarApp: texto.notificarApp ?? null,
        notificarA: texto.notificarA ?? null,
        html,
        texto
    };
}


export { buildCuponAprobacionHtml };