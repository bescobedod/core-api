import fs  from 'fs/promises';
import  os from 'os';
import  path from 'path';
import jwt from 'jsonwebtoken';
import { escapeHtml } from '../../../utils/html.js';
import { escaparCsv } from '../../../utils/csv.js';
import { formatFecha } from '../../../utils/formatters.js';

const SECRET = process.env.CUPON_APPROVAL_SECRET ?? 'unsecretomuylarog';
const CARPETA_CSV =os.tmpdir();
const COLUMNAS_CUPONES = [
    { titulo: 'Serie',        campo: 'serie' },
    { titulo: 'Número',       campo: 'numero' },
    { titulo: 'Verificador',  campo: 'verificador' },
    { titulo: 'Documento',    campo: 'documento' },
    { titulo: 'Portador',     campo: 'portador' },  
    { titulo: 'Monto',        valor: (c) => Number(c.monto).toFixed(2) },  
    { titulo: 'Inicio',       valor: (c) => formatFecha(c.fecha_inicio) },
    { titulo: 'Vencimiento',  valor: (c) => formatFecha(c.fecha_vencimiento) },
   
];

export const firmarTokenDescarga = (archivo) =>
    jwt.sign({ tipo: 'DESCARGA_CSV', archivo }, SECRET, { expiresIn: '7d' });

export const verificarTokenDescarga = (token) => {
    const data = jwt.verify(token, SECRET);
    if (data.tipo !== 'DESCARGA_CSV') throw new Error('Token no válido para descarga');
    return data;
};
function generarCsv(columnas, filas) {
    const encabezado = columnas.map((c) => escaparCsv(c.titulo)).join(',');
    const cuerpo = filas.map((fila) =>
        columnas.map((c) => escaparCsv(c.valor ? c.valor(fila) : fila[c.campo])).join(',')
    );
    return '\uFEFF' + [encabezado, ...cuerpo].join('\r\n');
}

async function crearArchivoCsv(nombreBase, columnas, filas) {
    const marca = new Date().toISOString().slice(0, 10);
    const uuid = crypto.randomUUID();

    const nombre = `${nombreBase}_${marca}_${uuid}.csv`;
    const ruta = path.join(os.tmpdir(), nombre);

    const contenido = generarCsv(columnas, filas);
    await fs.writeFile(ruta, contenido, 'utf8');

    return { nombre, ruta, contenido };
}

function buildCuponesDescargaHtml({ cantidad, serie, linkDescarga }) {
    return `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#374151;max-width:600px;">
        <h2 style="color:#2183AE;margin-bottom:8px;">Asignacion cupones</h2>
        <p>Se generaron <strong>${cantidad}</strong> cupones de la serie <strong>${escapeHtml(serie)}</strong>.</p>
        <p style="margin:24px 0;">
            <a href="${linkDescarga}"
               style="background:#2183AE;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;">
                Descargar CSV
            </a>
        </p>
        <p style="font-size:12px;color:#6b7280;">
            El enlace vence en 7 días. Si el botón no funciona, copia este enlace:<br>${linkDescarga}
        </p>
    </div>`;
}

export  { generarCsv, crearArchivoCsv,COLUMNAS_CUPONES,CARPETA_CSV,buildCuponesDescargaHtml};