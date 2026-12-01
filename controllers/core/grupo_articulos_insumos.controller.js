const GrupoArticulosInsumosModel = require('../../models/core/tbl_grupo_articulos_insumos.model');
const GrupoArticulosInsumosDetalleModel = require('../../models/core/tbl_grupo_articulos_insumos_detalle.model');
const { consultarArticulosInsumosPorCodigo } = require('../../integrations/sap/sapClient');

// ------------------------------------------------------------
// Grupos de artículos de Core para el catálogo de Pedidos de Insumos
// (FixedAssetsView). Los grupos y la asignación de artículos viven en Core;
// nombre, unidad y estado del artículo se leen siempre en vivo de SAP (base
// de insumos), así que no hace falta sincronizar nada.
// ------------------------------------------------------------

function usuarioDe(req) {
    return (req.user && (req.user.nombre || req.user.id_usuario)) || null;
}

function errorSap(error) {
    const sapErrorData = error.response?.data?.error;
    const sapMessage = typeof sapErrorData?.message === 'string' ? sapErrorData.message : sapErrorData?.message?.value;
    return sapMessage || error.message;
}

// Lista todos los grupos (activos e inactivos) con sus artículos y el estado
// vigente de cada uno en SAP: ACTIVO, INACTIVO_SAP (congelado o no válido) o
// NO_EXISTE_SAP. Si SAP no responde, devuelve los grupos igual con
// estado_sap null y un aviso, para que la vista se pueda seguir usando.
async function getGrupos(req, res) {
    try {
        const grupos = await GrupoArticulosInsumosModel.findAll({ order: [['nombre', 'ASC']] });
        const detalles = await GrupoArticulosInsumosDetalleModel.findAll({ order: [['descripcion', 'ASC']] });

        let articuloPorCodigo = null;
        let avisoSap = null;

        try {
            const articulosSap = await consultarArticulosInsumosPorCodigo(detalles.map(d => d.codigo_producto));
            articuloPorCodigo = new Map(articulosSap.map(a => [a.ItemCode, a]));
        } catch (error) {
            avisoSap = `No se pudo consultar el estado de los artículos en SAP: ${errorSap(error)}`;
        }

        const resultado = grupos.map(grupo => ({
            id: grupo.id,
            nombre: grupo.nombre,
            activo: grupo.activo,
            usuario_crea: grupo.usuario_crea,
            creado_en: grupo.creado_en,
            articulos: detalles
                .filter(d => d.grupo_id === grupo.id)
                .map(d => {
                    const sap = articuloPorCodigo ? articuloPorCodigo.get(d.codigo_producto) : undefined;
                    let estado_sap = null;
                    if (articuloPorCodigo) {
                        estado_sap = !sap ? 'NO_EXISTE_SAP' : (sap.activo ? 'ACTIVO' : 'INACTIVO_SAP');
                    }

                    return {
                        codigo_producto: d.codigo_producto,
                        // Nombre vigente de SAP; si no se pudo leer, el guardado al asignarlo.
                        descripcion: sap?.ItemName || d.descripcion,
                        unidad: sap?.SalesUnit || null,
                        grupo_sap: sap?.grupo_sap || null,
                        estado_sap,
                        usuario_asigna: d.usuario_asigna,
                        creado_en: d.creado_en
                    };
                })
        }));

        return res.json({ success: true, grupos: resultado, aviso_sap: avisoSap });
    } catch (error) {
        return res.status(500).json({
            error: 'Error al obtener los grupos de artículos',
            details: error.message,
            success: false
        });
    }
}

async function crearGrupo(req, res) {
    const nombre = String(req.body.nombre || '').trim();

    if (!nombre) {
        return res.status(400).json({ error: 'El nombre del grupo es requerido', success: false });
    }

    if (nombre.length > 100) {
        return res.status(400).json({ error: 'El nombre no puede tener más de 100 caracteres', success: false });
    }

    try {
        const ahora = new Date();
        const grupo = await GrupoArticulosInsumosModel.create({
            nombre,
            activo: true,
            usuario_crea: usuarioDe(req),
            creado_en: ahora,
            actualizado_en: ahora
        });

        return res.json({ success: true, grupo });
    } catch (error) {
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ error: 'Ya existe un grupo con ese nombre', success: false });
        }

        return res.status(500).json({
            error: 'Error al crear el grupo',
            details: error.message,
            success: false
        });
    }
}

// Cambia nombre y/o activo. Un grupo inactivo no se muestra en el catálogo:
// sus artículos con prefijo de SAP vuelven a su categoría de SAP.
async function actualizarGrupo(req, res) {
    const { id } = req.params;
    const { nombre, activo } = req.body;

    try {
        const grupo = await GrupoArticulosInsumosModel.findByPk(id);

        if (!grupo) {
            return res.status(404).json({ error: 'Grupo no encontrado', success: false });
        }

        const cambios = { actualizado_en: new Date() };

        if (nombre !== undefined) {
            const nombreLimpio = String(nombre || '').trim();
            if (!nombreLimpio) {
                return res.status(400).json({ error: 'El nombre del grupo no puede quedar vacío', success: false });
            }
            if (nombreLimpio.length > 100) {
                return res.status(400).json({ error: 'El nombre no puede tener más de 100 caracteres', success: false });
            }
            cambios.nombre = nombreLimpio;
        }

        if (activo !== undefined) cambios.activo = !!activo;

        await grupo.update(cambios);

        return res.json({ success: true, grupo });
    } catch (error) {
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ error: 'Ya existe un grupo con ese nombre', success: false });
        }

        return res.status(500).json({
            error: 'Error al actualizar el grupo',
            details: error.message,
            success: false
        });
    }
}

// Busca un artículo por código EXACTO en la base de insumos de SAP (cualquier
// prefijo) e indica si ya está asignado a algún grupo de Core.
async function buscarArticuloSap(req, res) {
    const codigo = String(req.query.codigo || '').trim();

    if (!codigo) {
        return res.status(400).json({ error: 'El código del artículo es requerido', success: false });
    }

    try {
        const [articulo] = await consultarArticulosInsumosPorCodigo([codigo]);

        if (!articulo) {
            return res.status(404).json({ error: `No existe el artículo ${codigo} en SAP`, success: false });
        }

        const asignacion = await GrupoArticulosInsumosDetalleModel.findByPk(articulo.ItemCode);
        let grupoAsignado = null;

        if (asignacion) {
            const grupo = await GrupoArticulosInsumosModel.findByPk(asignacion.grupo_id);
            grupoAsignado = grupo ? { id: grupo.id, nombre: grupo.nombre } : null;
        }

        return res.json({
            success: true,
            articulo: {
                codigo_producto: articulo.ItemCode,
                descripcion: articulo.ItemName,
                unidad: articulo.SalesUnit,
                grupo_sap: articulo.grupo_sap,
                activo_sap: articulo.activo,
                grupo_asignado: grupoAsignado
            }
        });
    } catch (error) {
        return res.status(500).json({
            error: 'Error al consultar el artículo en SAP',
            details: errorSap(error),
            success: false
        });
    }
}

// Asigna un artículo a un grupo. Valida en SAP que exista y esté activo y
// válido. Un artículo solo puede estar en un grupo: si ya está en otro, se
// rechaza indicando en cuál (hay que quitarlo de ahí primero).
async function asignarArticulo(req, res) {
    const { id } = req.params;
    const codigo = String(req.body.codigo_producto || '').trim();

    if (!codigo) {
        return res.status(400).json({ error: 'El código del artículo es requerido', success: false });
    }

    try {
        const grupo = await GrupoArticulosInsumosModel.findByPk(id);

        if (!grupo) {
            return res.status(404).json({ error: 'Grupo no encontrado', success: false });
        }

        let articulo;
        try {
            [articulo] = await consultarArticulosInsumosPorCodigo([codigo]);
        } catch (error) {
            return res.status(502).json({
                error: 'No se pudo validar el artículo en SAP',
                details: errorSap(error),
                success: false
            });
        }

        if (!articulo) {
            return res.status(404).json({ error: `No existe el artículo ${codigo} en SAP`, success: false });
        }

        if (!articulo.activo) {
            return res.status(400).json({
                error: `El artículo ${articulo.ItemCode} está inactivo o no es válido en SAP`,
                success: false
            });
        }

        const existente = await GrupoArticulosInsumosDetalleModel.findByPk(articulo.ItemCode);

        if (existente) {
            const grupoExistente = await GrupoArticulosInsumosModel.findByPk(existente.grupo_id);
            const nombreGrupo = grupoExistente ? grupoExistente.nombre : `#${existente.grupo_id}`;
            const mismo = Number(existente.grupo_id) === Number(grupo.id);

            return res.status(409).json({
                error: mismo
                    ? `El artículo ${articulo.ItemCode} ya está en este grupo`
                    : `El artículo ${articulo.ItemCode} ya está asignado al grupo "${nombreGrupo}". Quítalo de ese grupo primero.`,
                success: false
            });
        }

        const detalle = await GrupoArticulosInsumosDetalleModel.create({
            codigo_producto: articulo.ItemCode,
            grupo_id: grupo.id,
            descripcion: (articulo.ItemName || '').substring(0, 200) || null,
            usuario_asigna: usuarioDe(req),
            creado_en: new Date()
        });

        return res.json({ success: true, articulo: detalle });
    } catch (error) {
        // Dos asignaciones simultáneas del mismo código: gana la primera (PK).
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ error: 'Ese artículo ya está asignado a un grupo', success: false });
        }

        return res.status(500).json({
            error: 'Error al asignar el artículo',
            details: error.message,
            success: false
        });
    }
}

async function quitarArticulo(req, res) {
    const { id, codigo } = req.params;

    try {
        const eliminados = await GrupoArticulosInsumosDetalleModel.destroy({
            where: { grupo_id: id, codigo_producto: codigo }
        });

        if (eliminados === 0) {
            return res.status(404).json({ error: 'El artículo no está en este grupo', success: false });
        }

        return res.json({ success: true });
    } catch (error) {
        return res.status(500).json({
            error: 'Error al quitar el artículo del grupo',
            details: error.message,
            success: false
        });
    }
}

module.exports = {
    getGrupos,
    crearGrupo,
    actualizarGrupo,
    buscarArticuloSap,
    asignarArticulo,
    quitarArticulo
};
