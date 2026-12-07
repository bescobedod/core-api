/**
 * SCRIPT de limpieza sirve para eliminar archivos temporales de cupones
 * 
 * 
 * 
 */



const { CARPETA_CSV } = require("../../integrations/notificaciones/formats/CuponNotificationFile.format");
const fs = require('fs/promises');
const path = require('path');

async function eliminarCsvAntiguos() {
    try {
        const archivos = await fs.readdir(CARPETA_CSV);

        const LIMITE_DIAS = 7;
        const LIMITE_MS = LIMITE_DIAS * 24 * 60 * 60 * 1000;
        const ahora = Date.now();

        for (const archivo of archivos) {
            if (!archivo.startsWith('cupones_')) continue;

            const ruta = path.join(CARPETA_CSV, archivo);
            const stats = await fs.stat(ruta);

            if (stats.isFile() && (ahora - stats.mtimeMs) > LIMITE_MS) {
                await fs.unlink(ruta);
                console.log(`Archivo eliminado: ${archivo}`);
            }
        }
    } catch (err) {
        console.error('Error al eliminar archivos CSV:', err);
    }
}

eliminarCsvAntiguos()