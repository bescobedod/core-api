import jwt from 'jsonwebtoken';

const SECRET = process.env.CUPON_APPROVAL_SECRET;

export const firmarTokenAprobacion = (cupon) =>
    jwt.sign(
        { cuponId: cupon.id, aprobador: cupon.aprobador, accion: 'APROBAR' },
        SECRET,
        { expiresIn: '2d' }
    );

export const verificarTokenAprobacion = (token) => jwt.verify(token, SECRET);



const escapeHtml = (v) =>
    String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

const formatFecha = (f) =>
    f ? new Date(f).toLocaleDateString('es-GT', { timeZone: 'America/Guatemala' }) : '-';

const formatMonto = (m) =>
    `Q ${Number(m).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fila = (etiqueta, valor) => `
    <tr>
        <td style="padding:8px 12px;background:#f3f4f6;font-weight:bold;border:1px solid #e5e7eb;width:35%;">${etiqueta}</td>
        <td style="padding:8px 12px;border:1px solid #e5e7eb;">${escapeHtml(valor)}</td>
    </tr>`;

/**
 * Builds the HTML body for the coupon approval email.
 * @param {object} cupon        Coupon record (serie, numero, verificador, monto, motivo, fecha_inicio, fecha_vencimiento)
 * @param {string} solicitante  Name (or code) of the person requesting it
 * @returns {string} HTML
 */
function buildCuponAprobacionHtml(cupon, solicitante,linkAprobar) {
    return `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#374151;max-width:600px;">
        <h2 style="color:#2183AE;margin-bottom:8px;">Solicitud de aprobación de cupón</h2>
        <p>Se ha solicitado la aprobación del siguiente cupón:</p>

        <table style="border-collapse:collapse;width:100%;font-size:14px;">
            ${fila('Serie', cupon.serie)}
            ${fila('Número', cupon.id ?? '-')}
            ${fila('Verificador', cupon.verificador)}
            ${fila('Vigencia', `${formatFecha(cupon.fecha_inicio)} al ${formatFecha(cupon.fecha_vencimiento)}`)}
            ${fila('Monto', formatMonto(cupon.monto))}
            ${fila('Solicitante', solicitante)}
            ${fila('Motivo', cupon.motivo ?? '-')}
        </table>

          <p style="margin:24px 0;">
            <a href="${linkAprobar}"
               style="background:#2183AE;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;">
                Revisar
            </a>
        </p>

        <p style="font-size:12px;color:#6b7280;margin-top:16px;">
            Puedes revisarlo desde la plataforma
            Desde el correo se tienen 2 dias para confirmarlo por este medio
            Este es un mensaje automático, por favor no respondas a este correo.
        </p>
    </div>`;
}

export { buildCuponAprobacionHtml };