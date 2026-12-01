const { Op, QueryTypes, fn, col } = require('sequelize');
const sequelizeInit = require('../../configuration/db');
const CatalogoRutaPolloModel = require('../../models/core/tbl_catalogo_rutas_pollo.model');
const TiendaRutaPolloModel = require('../../models/core/tbl_tiendas_rutas_pollo.model');
const ClienteAvicolaModel = require('../../models/core/tbl_cliente_avicola.model');
const UsersModel = require('../../models/pioapp/users.model');
const ClienteAvicolaPrecioModel = require('../../models/core/tbl_cliente_avicola_precio.model');
const PedidoArtesanoModel = require('../../models/core/tbl_pedido_artesano.model');
const PedidoArtesanoDetalleModel = require('../../models/core/tbl_pedido_artesano_detalle.model');
const PedidoArtesanoHistorialModel = require('../../models/core/tbl_pedido_artesano_historial.model');
const PedidoArtesanoProductoModel = require('../../models/core/tbl_pedido_artesano_producto.model');
const PedidoArtesanoDepositoModel = require('../../models/core/tbl_pedido_artesano_deposito.model');
const BloqueoRutaPolloModel = require('../../models/core/tbl_bloqueo_ruta_pollo.model');
const DespachoRutaModel = require('../../models/core/tbl_despacho_ruta.model');
const PedidoPosCabeceraModel = require('../../models/core/tbl_pedido_pos_cabecera.model');
const PedidoPosDetalleModel = require('../../models/core/tbl_pedido_pos_detalle.model');
const { consultarStockPollo, crearTransferenciaPollo, crearEntregaArtesano } = require('../../integrations/sap/sapClient');
const { nivelPermisoDeMenu, nombreCortoDelUsuario } = require('../../services/permisosMenu.service');
const { parsearPaginacion, armarPaginacion } = require('../../services/paginacion.service');
const crypto = require('crypto');
const path = require('path');
const { generarPdfEnvios } = require('../../services/pedidoArtesanoPdf');
const { acortarNombre } = require('../../services/nombres.service');
const { enviarExcelPedidosArtesano, enviarExcelPorCliente, cantidadEnvio, redondear: redondearMonto } = require('../../services/pedidoArtesanoReportes');
const { armarViajes, enviarReporteDetalle, enviarReporteEnTransito } = require('../../services/pedidoArtesanoReportesRuta');
const { uploadBufferToS3, getPresignedUrl, deleteFromS3 } = require('../../integrations/aws/s3');
const { upload } = require('../../middlewares/upload');
// Pedidos especiales: viajan en el mismo documento del envío de la ruta.
const { especialesPorEnviar, marcarEspecialesEnviados, marcarErrorEspeciales } = require('../../services/pedidoEspecial.service');

// Menú (config.tbl_menu.nombre_menu) del pollo artesano. Cualquier nivel puede
// buscar pedidos; crear y modificar pedidos y clientes pide 'escritura'.
const MENU_ARTESANO = 'PedidosArtesanoView';

// Menú del rastro: carga (autorizando total o parcialmente), rechaza y entrega.
// 'lectura' consulta; cargar, rechazar y entregar piden 'escritura'.
const MENU_RASTRO = 'AvicolaPedidosArtesanoView';

// Bodega de la que sale el pollo artesano y donde se consulta el stock.
const WHS_STOCK_ARTESANO = 'RAS-002';

// Evidencia de entrega (foto o PDF de la hoja firmada) en el mismo bucket que usan las
// demás evidencias; en la base solo se guarda la llave y la URL se firma al pedirla.
const PREFIJO_EVIDENCIA = 'logistica/pedido_artesano/entrega';
const EXPIRA_URL_EVIDENCIA_SEG = 3600;
const LIMITE_EXPORTACION = 5000;

// Máximo de pedidos que se cargan o imprimen en una sola operación.
const MAX_PEDIDOS_LOTE = 100;

// El nombre y la unidad de los productos se consultan en SAP (muelle Central).
const WHS_CONSULTA_PRODUCTOS = 'RAS-002';
const TTL_PRODUCTOS_MS = 10 * 60 * 1000;

const LIMITE_LISTADO = 1000;
const MAX_COMENTARIO = 500;
// Descarga de firmas para el Excel por cliente.
const LOTE_FIRMAS = 8;
const ESPERA_FIRMA_MS = 10000;
const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZONA_HORARIA = 'America/Guatemala';
const MAX_MONTO_DEPOSITO = 99999999.99;
// Consulta aparte para que los depósitos no multipliquen las filas de las otras relaciones.
const INCLUIR_DEPOSITOS = { model: PedidoArtesanoDepositoModel, as: 'depositos', separate: true, order: [['fecha_deposito', 'ASC'], ['creado_en', 'ASC']] };

// Estados: CREADO, VALIDADO (stock asignado en Pedidos de Pollo), EN_TRANSITO, ENTREGADO, RECHAZADO (rastro) y CANCELADO (asistente).
const ESTADOS = ['CREADO', 'VALIDADO', 'RECHAZADO', 'CANCELADO', 'EN_TRANSITO', 'ENTREGADO'];

class ErrorPedidoArtesano extends Error {
    constructor(status, mensaje) {
        super(mensaje);
        this.status = status;
    }
}

function responderError(res, error, mensajeGenerico) {
    if (error instanceof ErrorPedidoArtesano) {
        return res.status(error.status).json({ error: error.message, success: false });
    }

    return res.status(500).json({ error: mensajeGenerico, details: error.message, success: false });
}

async function exigirNivel(req, nivelesPermitidos, mensaje) {
    const nivel = await nivelPermisoDeMenu(req, MENU_ARTESANO);

    if (!nivel || !nivelesPermitidos.includes(nivel)) {
        throw new ErrorPedidoArtesano(403, mensaje);
    }
}

const exigirLectura = (req) => exigirNivel(req, ['lectura', 'lectura_division', 'escritura'], 'No tienes permiso para ver pedidos de pollo artesano');
const exigirEscritura = (req) => exigirNivel(req, ['escritura'], 'No tienes permiso para crear pedidos de pollo artesano');

async function exigirNivelRastro(req, nivelesPermitidos, mensaje) {
    const nivel = await nivelPermisoDeMenu(req, MENU_RASTRO);

    if (!nivel || !nivelesPermitidos.includes(nivel)) {
        throw new ErrorPedidoArtesano(403, mensaje);
    }
}

// Ver pedidos y su constancia: sirve tener cualquiera de los dos menús (Pollo Artesano o el del rastro).
async function exigirLecturaPedidos(req) {
    const niveles = ['lectura', 'lectura_division', 'escritura'];
    const [artesano, rastro] = await Promise.all([nivelPermisoDeMenu(req, MENU_ARTESANO), nivelPermisoDeMenu(req, MENU_RASTRO)]);

    if (!niveles.includes(artesano) && !niveles.includes(rastro)) {
        throw new ErrorPedidoArtesano(403, 'No tienes permiso para ver pedidos de pollo artesano');
    }
}

const exigirLecturaRastro = (req) => exigirNivelRastro(req, ['lectura', 'lectura_division', 'escritura'], 'No tienes permiso para ver los pedidos del rastro');
const exigirEscrituraRastro = (req) => exigirNivelRastro(req, ['escritura'], 'No tienes permiso para cargar o rechazar pedidos de pollo artesano');

function fechaGuatemala(fecha) {
    return fecha ? new Date(fecha).toLocaleDateString('en-CA', { timeZone: ZONA_HORARIA }) : null;
}

function validarId(id) {
    if (!id || !REGEX_UUID.test(id)) throw new ErrorPedidoArtesano(400, 'id de pedido inválido');
}

function textoOpcional(valor, maximo, nombreCampo) {
    const texto = String(valor ?? '').trim();

    if (texto.length > maximo) throw new ErrorPedidoArtesano(400, `${nombreCampo} no puede pasar de ${maximo} caracteres`);

    return texto || null;
}

function textoObligatorio(valor, maximo, nombreCampo) {
    const texto = textoOpcional(valor, maximo, nombreCampo);

    if (!texto) throw new ErrorPedidoArtesano(400, `${nombreCampo} es obligatorio`);

    return texto;
}

// Nombre y unidad de los productos (SAP), con caché corta por código.
const cacheProductos = new Map();

async function detalleProductos(codigos) {
    const pendientes = codigos.filter((c) => {
        const guardado = cacheProductos.get(c);
        return !guardado || guardado.expira <= Date.now();
    });

    if (pendientes.length > 0) {
        try {
            const productosSap = await consultarStockPollo(pendientes, WHS_CONSULTA_PRODUCTOS);

            productosSap.forEach((p) => cacheProductos.set(p.codigo_articulo, {
                descripcion: p.nombre_articulo,
                unidad: p.unidad_venta,
                expira: Date.now() + TTL_PRODUCTOS_MS
            }));
        } catch (error) {
            // Sin SAP se sigue con el código como descripción; el pedido no depende de eso.
            console.error('[PedidoArtesano] No se pudo consultar el nombre de los productos en SAP:', error.message);
        }
    }

    return new Map(codigos.map((c) => {
        const info = cacheProductos.get(c);

        return [c, { descripcion: info ? info.descripcion : c, unidad: info ? info.unidad : null }];
    }));
}

// Productos activos del catálogo, en el orden en que se muestran.
function productosHabilitados() {
    return PedidoArtesanoProductoModel.findAll({
        where: { activo: true },
        attributes: ['codigo_producto', 'orden', 'factor_caja', 'factor_libras', 'unidades_sap'],
        order: [['orden', 'ASC'], ['codigo_producto', 'ASC']]
    });
}

async function codigosHabilitados() {
    const filas = await productosHabilitados();

    return filas.map(f => f.codigo_producto);
}

// Mapeos
function mapearCliente(c) {
    return { id: c.id, nombre: c.nombre, nit: c.nit, direccion: c.direccion, telefono: c.telefono, codigo_empleado: c.codigo_empleado, card_code: c.card_code };
}

function mapearHistorial(h) {
    return {
        estado_anterior: h.estado_anterior,
        estado_nuevo: h.estado_nuevo,
        usuario: h.usuario,
        comentario: h.comentario,
        fecha: new Date(h.fecha).toISOString()
    };
}

// Total a cobrar (null si falta algún precio), depósitos y saldo; depositos null si no se consultaron.
function resumenPago(p) {
    const lineas = (p.detalle || []).map(l => ({ precio: l.precio_unitario, cantidad: cantidadEnvio(l) }));
    const sinPrecio = l => l.precio === null || l.precio === undefined;
    const total = lineas.some(l => l.cantidad > 0 && sinPrecio(l))
        ? null
        : redondearMonto(lineas.reduce((suma, l) => suma + (sinPrecio(l) ? 0 : redondearMonto(Number(l.precio) * l.cantidad)), 0));

    const depositos = p.depositos
        ? p.depositos.map(d => ({ id: d.id, numero_boleta: d.numero_boleta, banco: d.banco, fecha_deposito: d.fecha_deposito, monto: Number(d.monto) }))
        : null;
    const depositado = depositos ? redondearMonto(depositos.reduce((suma, d) => suma + d.monto, 0)) : null;

    return {
        total,
        depositos,
        depositado,
        saldo: total === null || depositado === null ? null : redondearMonto(total - depositado)
    };
}

function mapearPedido(pedido) {
    const p = pedido.get({ plain: true });

    return {
        id: p.id,
        numero_pedido: p.numero_pedido,
        serie: p.serie,
        estado: p.estado,
        fecha_requerida: p.fecha_requerida,
        creado_en: fechaGuatemala(p.creado_en),
        creado_por: acortarNombre(p.creado_por_nombre),
        ruta_id: p.ruta_id,
        nombre_ruta: p.nombre_ruta,
        codigo_tienda_referencia: p.codigo_tienda_referencia,
        nombre_tienda_referencia: p.nombre_tienda_referencia,
        cliente_id: p.cliente_id,
        cliente_nombre: p.cliente_nombre,
        cliente_nit: p.cliente_nit,
        direccion_entrega: p.direccion_entrega,
        telefono_contacto: p.telefono_contacto,
        condicion_pago: p.condicion_pago,
        ...resumenPago(p),
        comentario: p.comentario,
        motivo_rechazo: p.motivo_rechazo,
        rechazado_por: p.rechazado_por_nombre ? acortarNombre(p.rechazado_por_nombre) : null,
        fecha_rechazo: fechaGuatemala(p.fecha_rechazo),
        motivo_cancelacion: p.motivo_cancelacion,
        cancelado_por: p.cancelado_por_nombre ? acortarNombre(p.cancelado_por_nombre) : null,
        fecha_cancelacion: fechaGuatemala(p.fecha_cancelacion),
        codigo_piloto: p.codigo_piloto ? Number(p.codigo_piloto) : null,
        nombre_piloto: p.nombre_piloto ? acortarNombre(p.nombre_piloto) : null,
        cargado_por: p.cargado_por_nombre ? acortarNombre(p.cargado_por_nombre) : null,
        fecha_carga: fechaGuatemala(p.fecha_carga),
        entregado_por: p.entregado_por_nombre ? acortarNombre(p.entregado_por_nombre) : null,
        fecha_entrega: fechaGuatemala(p.fecha_entrega),
        tiene_evidencia_entrega: !!p.evidencia_entrega_key,
        // Documentos de SAP.
        sap_traslado_docnum: p.sap_traslado_docnum,
        sap_entrega_docnum: p.sap_entrega_docnum,
        // Versión del pedido: el rastro la devuelve al cargar para detectar cambios hechos mientras tanto.
        actualizado_en: new Date(p.actualizado_en).toISOString(),
        items: [...(p.detalle || [])]
            .sort((a, b) => a.numero_linea - b.numero_linea)
            .map(d => ({
                codigo_producto: d.codigo_producto,
                descripcion_producto: d.descripcion_producto,
                unidad_medida: d.unidad_medida,
                cantidad: Number(d.cantidad),
                precio_unitario: d.precio_unitario === null || d.precio_unitario === undefined ? null : Number(d.precio_unitario),
                cantidad_autorizada: d.cantidad_autorizada === null || d.cantidad_autorizada === undefined ? null : Number(d.cantidad_autorizada)
            })),
        historial: [...(p.historial || [])]
            .sort((a, b) => new Date(a.fecha) - new Date(b.fecha))
            .map(mapearHistorial)
    };
}

function cargarPedido(id, transaction) {
    return PedidoArtesanoModel.findByPk(id, {
        include: [
            { model: PedidoArtesanoDetalleModel, as: 'detalle' },
            { model: PedidoArtesanoHistorialModel, as: 'historial' },
            INCLUIR_DEPOSITOS
        ],
        transaction
    });
}

function registrarHistorial(pedidoId, estadoAnterior, estadoNuevo, usuario, comentario, transaction) {
    return PedidoArtesanoHistorialModel.create({
        pedido_id: pedidoId,
        estado_anterior: estadoAnterior,
        estado_nuevo: estadoNuevo,
        usuario,
        comentario,
        fecha: new Date()
    }, { transaction });
}

// Depósitos

function validarDeposito(deposito) {
    if (!deposito || typeof deposito !== 'object') throw new ErrorPedidoArtesano(400, 'Faltan los datos del depósito');

    const numeroBoleta = textoObligatorio(deposito.numero_boleta, 50, 'El número de boleta');
    const fecha = String(deposito.fecha_deposito || '');
    const fechaValida = REGEX_FECHA.test(fecha) && !isNaN(Date.parse(fecha)) && new Date(fecha).toISOString().slice(0, 10) === fecha;

    if (!fechaValida) throw new ErrorPedidoArtesano(400, 'La fecha del depósito es obligatoria');
    if (fecha > fechaGuatemala(new Date())) throw new ErrorPedidoArtesano(400, 'La fecha del depósito no puede ser futura');

    const monto = redondearMonto(Number(deposito.monto));

    if (!Number.isFinite(monto) || monto <= 0 || monto > MAX_MONTO_DEPOSITO) {
        throw new ErrorPedidoArtesano(400, 'La cantidad depositada debe ser mayor a 0');
    }

    return { numero_boleta: numeroBoleta, banco: textoOpcional(deposito.banco, 100, 'El banco'), fecha_deposito: fecha, monto };
}

function guardarDeposito(pedidoId, deposito, req, usuario, transaction) {
    return PedidoArtesanoDepositoModel.create(
        { ...deposito, pedido_id: pedidoId, creado_por: req.user.id_usuario, creado_por_nombre: usuario },
        { transaction }
    );
}

function describirDeposito(d) {
    const [anio, mes, dia] = String(d.fecha_deposito).split('-');
    const monto = Number(d.monto).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    return `boleta ${d.numero_boleta}, Q${monto}, ${dia}/${mes}/${anio}${d.banco ? `, ${d.banco}` : ''}`;
}

// Datos del pedido: validación común de crear y modificar

// Precio por cliente: el propio y, si no tiene, el del producto como colaborador o tercero; null si no hay.
async function preciosDeCliente(cliente, codigos) {
    const [productos, propios] = await Promise.all([
        PedidoArtesanoProductoModel.findAll({ where: { codigo_producto: { [Op.in]: codigos } } }),
        ClienteAvicolaPrecioModel.findAll({ where: { cliente_id: cliente.id, codigo_producto: { [Op.in]: codigos } } })
    ]);

    const porCodigo = new Map(productos.map(p => [p.codigo_producto, p]));
    const especiales = new Map(propios.map(p => [p.codigo_producto, Number(p.precio)]));
    const esColaborador = !!cliente.codigo_empleado;

    return new Map(codigos.map((codigo) => {
        if (especiales.has(codigo)) return [codigo, especiales.get(codigo)];

        const producto = porCodigo.get(codigo);
        const precio = producto ? (esColaborador ? producto.precio_colaborador : producto.precio_tercero) : null;

        return [codigo, precio === null || precio === undefined ? null : Number(precio)];
    }));
}

// Precios con los que se guarda el pedido. Sin precio no se puede pedir.
async function resolverPrecios(cliente, codigos) {
    const precios = await preciosDeCliente(cliente, codigos);

    for (const [codigo, precio] of precios) {
        if (precio === null) {
            throw new ErrorPedidoArtesano(
                400,
                cliente.codigo_empleado ? `El producto ${codigo} no se vende a colaboradores` : `El producto ${codigo} no tiene precio configurado`
            );
        }
    }

    return precios;
}

// Valida el cuerpo y resuelve ruta, cliente y tienda de referencia.
async function validarDatosPedido(body) {
    // El artesano no tiene la regla de las 4 pm: solo no se acepta una fecha pasada.
    const hoy = fechaGuatemala(new Date());

    if (!REGEX_FECHA.test(String(body.fecha_requerida || ''))) {
        throw new ErrorPedidoArtesano(400, 'fecha_requerida debe tener el formato YYYY-MM-DD');
    }

    if (body.fecha_requerida < hoy) throw new ErrorPedidoArtesano(400, 'La fecha requerida no puede ser anterior a hoy');

    if (!['DEPOSITO', 'PLANILLA', 'PENDIENTE'].includes(body.condicion_pago)) {
        throw new ErrorPedidoArtesano(400, "condicion_pago debe ser 'DEPOSITO', 'PLANILLA' o 'PENDIENTE'");
    }

    // La dirección es obligatoria salvo para los empleados (se valida al tener el cliente).
    const direccion = textoOpcional(body.direccion, 250, 'La dirección de entrega');
    const telefono = textoOpcional(body.telefono_contacto, 30, 'El teléfono de contacto');
    const comentario = textoOpcional(body.comentario, MAX_COMENTARIO, 'El comentario');
    // undefined = no se envió el campo y se usa el NIT del cliente.
    const nit = body.nit === undefined ? undefined : textoOpcional(body.nit, 20, 'El NIT');


    if (!Array.isArray(body.items) || body.items.length === 0) {
        throw new ErrorPedidoArtesano(400, 'Se requiere al menos un producto');
    }

    const codigos = body.items.map(i => String(i.codigo_producto || '').trim());

    if (new Set(codigos).size !== codigos.length) throw new ErrorPedidoArtesano(400, 'Hay productos repetidos');

    const habilitados = new Set(await codigosHabilitados());

    body.items.forEach((item, i) => {
        const cantidad = Number(item.cantidad);

        if (!habilitados.has(codigos[i])) throw new ErrorPedidoArtesano(400, `El producto ${codigos[i]} no está habilitado para pollo artesano`);
        if (!Number.isFinite(cantidad) || cantidad <= 0) throw new ErrorPedidoArtesano(400, `Cantidad inválida para ${codigos[i]}`);
    });

    const ruta = await CatalogoRutaPolloModel.findByPk(body.ruta_id);

    if (!ruta || !ruta.activo) throw new ErrorPedidoArtesano(400, 'La ruta no existe o no está activa');

    const cliente = await ClienteAvicolaModel.findByPk(body.cliente_id);

    if (!cliente || !cliente.vigente) throw new ErrorPedidoArtesano(400, 'El cliente no existe o no está vigente');

    // Los empleados no tienen dirección de entrega; los demás clientes sí.
    if (!direccion && !cliente.codigo_empleado) throw new ErrorPedidoArtesano(400, 'La dirección de entrega es obligatoria');

    const precios = await resolverPrecios(cliente, codigos);

    // El descuento de planilla es solo para empleados: clientes con código de empleado.
    if (body.condicion_pago === 'PLANILLA' && !cliente.codigo_empleado) {
        throw new ErrorPedidoArtesano(400, 'El descuento de planilla es solo para clientes con código de empleado');
    }

    // La tienda de referencia debe estar asignada a la ruta (asignación vigente).
    let tiendaReferencia = null;

    if (body.id_tienda_simphony_referencia) {
        tiendaReferencia = await TiendaRutaPolloModel.findOne({
            where: {
                ruta_id: ruta.id,
                id_tienda_simphony: String(body.id_tienda_simphony_referencia),
                fecha_fin_asignacion: null
            }
        });

        if (!tiendaReferencia) throw new ErrorPedidoArtesano(400, 'La tienda de referencia no pertenece a la ruta seleccionada');
    }

    return {
        fechaRequerida: body.fecha_requerida,
        condicionPago: body.condicion_pago,
        direccion,
        telefono,
        nit: nit === undefined ? cliente.nit : nit,
        comentario,
        items: body.items,
        codigos,
        precios,
        ruta,
        cliente,
        tiendaReferencia
    };
}

// Columnas del encabezado que salen de los datos validados.
function camposEncabezado(d) {
    return {
        fecha_requerida: d.fechaRequerida,
        ruta_id: d.ruta.id,
        nombre_ruta: d.ruta.nombre_ruta,
        codigo_tienda_referencia: d.tiendaReferencia ? d.tiendaReferencia.id_tienda_simphony : null,
        // La columna es de 150 caracteres y el nombre en la asignación admite más.
        nombre_tienda_referencia: d.tiendaReferencia && d.tiendaReferencia.nombre_tienda
            ? d.tiendaReferencia.nombre_tienda.slice(0, 150)
            : null,
        cliente_id: d.cliente.id,
        cliente_nombre: d.cliente.nombre,
        cliente_nit: d.nit,
        direccion_entrega: d.direccion,
        telefono_contacto: d.telefono,
        condicion_pago: d.condicionPago,
        comentario: d.comentario
    };
}

function lineasPedido(pedidoId, d, detalles) {
    return d.items.map((item, i) => ({
        pedido_id: pedidoId,
        numero_linea: i + 1,
        codigo_producto: d.codigos[i],
        descripcion_producto: detalles.get(d.codigos[i]).descripcion,
        unidad_medida: detalles.get(d.codigos[i]).unidad,
        cantidad: Number(item.cantidad),
        precio_unitario: d.precios.get(d.codigos[i])
    }));
}

// La dirección, el teléfono y el NIT que se capturaron quedan guardados en el cliente.
// pedidoAnterior: al modificar, un NIT que no se tocó no pisa el que el cliente tenga ahora.
async function guardarDatosEntregaEnCliente(cliente, d, transaction, pedidoAnterior = null) {
    const cambios = {};

    if (d.direccion && cliente.direccion !== d.direccion) cambios.direccion = d.direccion;
    if (d.telefono && cliente.telefono !== d.telefono) cambios.telefono = d.telefono;

    const nitSinCambio = !!pedidoAnterior && pedidoAnterior.cliente_id === cliente.id && pedidoAnterior.cliente_nit === d.nit;

    if (d.nit && cliente.nit !== d.nit && !nitSinCambio) cambios.nit = d.nit;

    if (Object.keys(cambios).length > 0) {
        await cliente.update({ ...cambios, actualizado_en: new Date() }, { transaction });
    }
}

// Qué cambió al modificar un pedido, para dejarlo en el historial.
function resumenCambios(pedido, d, lineasAnteriores, lineasNuevas) {
    const nuevo = camposEncabezado(d);
    const etiquetas = [
        ['fecha_requerida', 'Fecha requerida'],
        ['nombre_ruta', 'Ruta'],
        ['nombre_tienda_referencia', 'Tienda de referencia'],
        ['cliente_nombre', 'Cliente'],
        ['cliente_nit', 'NIT'],
        ['direccion_entrega', 'Dirección de entrega'],
        ['telefono_contacto', 'Teléfono'],
        ['condicion_pago', 'Condición de pago'],
        ['comentario', 'Comentario']
    ];

    const cambios = etiquetas
        .filter(([campo]) => (pedido[campo] ?? null) !== (nuevo[campo] ?? null))
        .map(([campo, etiqueta]) => `${etiqueta}: ${pedido[campo] ?? '—'} → ${nuevo[campo] ?? '—'}`);

    const antes = new Map(lineasAnteriores.map(l => [l.codigo_producto, Number(l.cantidad)]));
    const despues = new Map(lineasNuevas.map(l => [l.codigo_producto, l.cantidad]));

    for (const [codigo, cantidad] of despues) {
        if (!antes.has(codigo)) cambios.push(`Producto agregado: ${codigo} (${cantidad})`);
        else if (antes.get(codigo) !== cantidad) cambios.push(`${codigo}: ${antes.get(codigo)} → ${cantidad}`);
    }

    for (const codigo of antes.keys()) {
        if (!despues.has(codigo)) cambios.push(`Producto quitado: ${codigo}`);
    }

    return cambios.length > 0 ? `Pedido modificado — ${cambios.join('; ')}` : 'Pedido modificado';
}

// Endpoints

// GET /pedidoArtesano/getProductos: productos habilitados para pedir.
async function getProductos(req, res) {
    try {
        await exigirLectura(req);

        const filas = await productosHabilitados();
        const detalles = await detalleProductos(filas.map(f => f.codigo_producto));

        const productos = filas
            .map(fila => ({
                codigo_producto: fila.codigo_producto,
                descripcion_producto: detalles.get(fila.codigo_producto).descripcion,
                unidad_medida: detalles.get(fila.codigo_producto).unidad || 'UND',
                orden: fila.orden,
                factor_caja: fila.factor_caja === null ? null : Number(fila.factor_caja),
                factor_libras: fila.factor_libras === null ? null : Number(fila.factor_libras),
                unidades_sap: Number(fila.unidades_sap) || 1
            }))
            .sort((a, b) => a.orden - b.orden || a.descripcion_producto.localeCompare(b.descripcion_producto));

        return res.json({ success: true, productos });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los productos');
    }
}

// GET /pedidoArtesano/getPrecios?cliente_id=: precio de cada producto para ese cliente, para el total del formulario.
async function getPrecios(req, res) {
    try {
        await exigirLectura(req);

        const { cliente_id } = req.query;

        if (!cliente_id || !REGEX_UUID.test(cliente_id)) throw new ErrorPedidoArtesano(400, 'cliente_id inválido');

        const cliente = await ClienteAvicolaModel.findByPk(cliente_id);

        if (!cliente) throw new ErrorPedidoArtesano(404, 'El cliente no existe');

        const precios = await preciosDeCliente(cliente, await codigosHabilitados());

        return res.json({ success: true, precios: Object.fromEntries(precios) });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los precios');
    }
}

// GET /pedidoArtesano/getClientesPedidos: clientes que tienen pedidos, para el filtro.
async function getClientesPedidos(req, res) {
    try {
        await exigirLectura(req);

        const filas = await PedidoArtesanoModel.findAll({
            attributes: ['cliente_id', 'cliente_nombre', 'cliente_nit', [fn('MAX', col('creado_en')), 'ultimo']],
            group: ['cliente_id', 'cliente_nombre', 'cliente_nit'],
            raw: true
        });

        const porCliente = new Map();

        // Si el nombre o NIT cambió entre pedidos se queda el más reciente.
        for (const f of filas) {
            const actual = porCliente.get(f.cliente_id);

            if (!actual || new Date(f.ultimo) > new Date(actual.ultimo)) {
                porCliente.set(f.cliente_id, { id: f.cliente_id, nombre: f.cliente_nombre, nit: f.cliente_nit, ultimo: f.ultimo });
            }
        }

        const clientes = [...porCliente.values()]
            .map(({ id, nombre, nit }) => ({ id, nombre, nit }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre));

        return res.json({ success: true, clientes });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los clientes');
    }
}

// Filtros de la búsqueda de pedidos: cliente, estado(s), número y fechas de entrega requerida.
function construirWhereBusqueda(query) {
    const { cliente_id, fecha_desde, fecha_hasta, estado, numero } = query;
    const where = {};

    if (cliente_id) {
        if (!REGEX_UUID.test(cliente_id)) throw new ErrorPedidoArtesano(400, 'cliente_id inválido');
        where.cliente_id = cliente_id;
    }

    if ((fecha_desde && !REGEX_FECHA.test(fecha_desde)) || (fecha_hasta && !REGEX_FECHA.test(fecha_hasta))) {
        throw new ErrorPedidoArtesano(400, 'Las fechas deben tener el formato YYYY-MM-DD');
    }

    if (fecha_desde && fecha_hasta && fecha_desde > fecha_hasta) {
        throw new ErrorPedidoArtesano(400, 'fecha_desde no puede ser mayor que fecha_hasta');
    }

    if (fecha_desde || fecha_hasta) {
        where.fecha_requerida = {};
        if (fecha_desde) where.fecha_requerida[Op.gte] = fecha_desde;
        if (fecha_hasta) where.fecha_requerida[Op.lte] = fecha_hasta;
    }

    if (estado) {
        const estados = String(estado).split(',').map(e => e.trim()).filter(Boolean);

        if (estados.length === 0 || estados.some(e => !ESTADOS.includes(e))) {
            throw new ErrorPedidoArtesano(400, `estado inválido; los valores válidos son ${ESTADOS.join(', ')}`);
        }

        where.estado = { [Op.in]: estados };
    }

    const textoNumero = String(numero || '').trim().replace(/[%_]/g, '');

    if (textoNumero) where.numero_pedido = { [Op.iLike]: `%${textoNumero}%` };

    return where;
}

// GET /pedidoArtesano/getPedidos?cliente_id=&fecha_desde=&fecha_hasta=&estado=A,B&numero=
async function getPedidos(req, res) {
    try {
        await exigirLectura(req);

        const where = construirWhereBusqueda(req.query);
        const solicitada = parsearPaginacion(req.query);
        const { page, pageSize, total, totalPages, offset } = armarPaginacion(
            await PedidoArtesanoModel.count({ where }),
            solicitada.page,
            solicitada.pageSize
        );

        const pedidos = await PedidoArtesanoModel.findAll({
            where,
            include: [
                { model: PedidoArtesanoDetalleModel, as: 'detalle' },
                { model: PedidoArtesanoHistorialModel, as: 'historial' },
                INCLUIR_DEPOSITOS
            ],
            // El último creado sale primero.
            order: [['numero_pedido', 'DESC']],
            limit: pageSize,
            offset
        });

        return res.json({
            success: true,
            pedidos: pedidos.map(mapearPedido),
            paginacion: { page, pageSize, total, totalPages }
        });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pedidos de pollo artesano');
    }
}

function describirFiltrosBusqueda(query, pedidos) {
    const partes = [];

    if (query.fecha_desde || query.fecha_hasta) {
        partes.push(`Entrega requerida: ${query.fecha_desde || '…'} a ${query.fecha_hasta || '…'}`);
    }

    if (query.estado) partes.push(`Estado: ${String(query.estado).split(',').map(e => e.trim()).join(', ')}`);
    if (query.numero) partes.push(`Número: ${String(query.numero).trim()}`);
    // Con filtro de cliente todos los pedidos son suyos.
    if (query.cliente_id && pedidos.length > 0) partes.push(`Cliente: ${pedidos[0].cliente_nombre}`);

    return partes.length > 0 ? `Filtros — ${partes.join(' · ')}` : 'Sin filtros';
}

// GET /pedidoArtesano/exportarPedidos?...mismos filtros que getPedidos
// Excel con una fila por línea de producto de cada pedido encontrado.
async function exportarPedidos(req, res) {
    try {
        await exigirLectura(req);

        const where = construirWhereBusqueda(req.query);
        const total = await PedidoArtesanoModel.count({ where });

        if (total === 0) throw new ErrorPedidoArtesano(404, 'No hay pedidos para los filtros seleccionados');

        const [pedidos, productos] = await Promise.all([
            PedidoArtesanoModel.findAll({
                where,
                include: [{ model: PedidoArtesanoDetalleModel, as: 'detalle' }, INCLUIR_DEPOSITOS],
                order: [['fecha_requerida', 'DESC'], ['numero_pedido', 'DESC']],
                limit: LIMITE_EXPORTACION
            }),
            PedidoArtesanoProductoModel.findAll()
        ]);

        const marcaDeTiempo = new Date().toISOString().slice(0, 10);

        return await enviarExcelPedidosArtesano(
            res,
            {
                pedidos: pedidos.map(p => p.get({ plain: true })),
                total,
                descripcionFiltros: describirFiltrosBusqueda(req.query, pedidos),
                productos: productos.map(p => p.get({ plain: true }))
            },
            `pollo_artesano_${marcaDeTiempo}.xlsx`
        );
    } catch (error) {
        if (res.headersSent) return res.end();

        return responderError(res, error, 'Error al exportar los pedidos de pollo artesano');
    }
}

// Descarga las firmas de los clientes; la que falle queda en null y el reporte se genera igual.
async function descargarFirmas(pedidos) {
    const conFirma = pedidos.filter(p => p.firma_entrega_key);
    const firmas = new Map();

    for (let i = 0; i < conFirma.length; i += LOTE_FIRMAS) {
        await Promise.all(conFirma.slice(i, i + LOTE_FIRMAS).map(async (p) => {
            try {
                const url = await getPresignedUrl({ bucket: process.env.AWS_BUCKET_NAME, key: p.firma_entrega_key, expiresInSec: 60 });
                const respuesta = await fetch(url, { signal: AbortSignal.timeout(ESPERA_FIRMA_MS) });

                if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);

                firmas.set(p.id, Buffer.from(await respuesta.arrayBuffer()));
            } catch (error) {
                console.error(`[PedidoArtesano] No se pudo descargar la firma de ${p.numero_pedido}:`, error.message);
                firmas.set(p.id, null);
            }
        }));
    }

    return firmas;
}

// GET /pedidoArtesano/exportarPorCliente?...mismos filtros que getPedidos
// Excel con una hoja por cliente, con el formato del control de contabilidad.
async function exportarPorCliente(req, res) {
    try {
        await exigirLectura(req);

        const where = construirWhereBusqueda(req.query);
        const total = await PedidoArtesanoModel.count({ where });

        if (total === 0) throw new ErrorPedidoArtesano(404, 'No hay pedidos para los filtros seleccionados');

        const [pedidos, productos] = await Promise.all([
            PedidoArtesanoModel.findAll({
                where,
                include: [{ model: PedidoArtesanoDetalleModel, as: 'detalle' }, INCLUIR_DEPOSITOS],
                order: [['fecha_requerida', 'ASC'], ['numero_pedido', 'ASC']],
                limit: LIMITE_EXPORTACION
            }),
            PedidoArtesanoProductoModel.findAll()
        ]);

        const idsClientes = [...new Set(pedidos.map(p => p.cliente_id))];
        const clientes = await ClienteAvicolaModel.findAll({ where: { id: { [Op.in]: idsClientes } }, attributes: ['id', 'codigo_empleado'] });
        const marcaDeTiempo = new Date().toISOString().slice(0, 10);
        const planos = pedidos.map(p => p.get({ plain: true }));
        const firmas = await descargarFirmas(planos);

        return await enviarExcelPorCliente(
            res,
            {
                pedidos: planos,
                firmas,
                clientes: new Map(clientes.map(c => [c.id, c.codigo_empleado])),
                productos: productos.map(p => p.get({ plain: true }))
            },
            `pollo_artesano_clientes_${marcaDeTiempo}.xlsx`
        );
    } catch (error) {
        if (res.headersSent) return res.end();

        return responderError(res, error, 'Error al exportar el reporte por cliente');
    }
}

// GET /pedidoArtesano/buscarClientes?texto=
async function buscarClientes(req, res) {
    try {
        await exigirLectura(req);

        const texto = String(req.query.texto || '').trim().replace(/[%_]/g, '');
        const where = { vigente: true };

        if (texto) {
            where[Op.or] = [
                { nombre: { [Op.iLike]: `%${texto}%` } },
                { nit: { [Op.iLike]: `%${texto}%` } }
            ];
        }

        const clientes = await ClienteAvicolaModel.findAll({ where, order: [['nombre', 'ASC']], limit: LIMITE_LISTADO });

        return res.json({ success: true, clientes: clientes.map(mapearCliente) });
    } catch (error) {
        return responderError(res, error, 'Error al buscar los clientes');
    }
}

// POST /pedidoArtesano/crearCliente  { nombre, nit, direccion, telefono, codigo_empleado? }
// La dirección es obligatoria salvo que se indique el código de empleado.
async function crearCliente(req, res) {
    try {
        await exigirEscritura(req);

        const codigoEmpleado = textoOpcional(req.body.codigo_empleado, 20, 'El código de empleado');
        const direccion = textoOpcional(req.body.direccion, 250, 'La dirección de entrega');

        if (!direccion && !codigoEmpleado) throw new ErrorPedidoArtesano(400, 'La dirección de entrega es obligatoria');

        const cliente = await ClienteAvicolaModel.create({
            nombre: textoObligatorio(req.body.nombre, 250, 'El nombre'),
            nit: textoOpcional(req.body.nit, 20, 'El NIT'),
            direccion,
            codigo_empleado: codigoEmpleado,
            card_code: textoOpcional(req.body.card_code, 20, 'El código de cliente SAP'),
            telefono: textoOpcional(req.body.telefono, 30, 'El teléfono'),
            creado_por: req.user.id_usuario
        });

        return res.status(201).json({ success: true, cliente: mapearCliente(cliente) });
    } catch (error) {
        return responderError(res, error, 'Error al crear el cliente');
    }
}

// POST /pedidoArtesano/crearPedido
// { fecha_requerida, ruta_id, id_tienda_simphony_referencia?, cliente_id, direccion?,
//   telefono_contacto?, condicion_pago, deposito (si paga por depósito), comentario?, items: [{ codigo_producto, cantidad }] }
async function crearPedido(req, res) {
    try {
        await exigirEscritura(req);

        const d = await validarDatosPedido(req.body);
        const deposito = d.condicionPago === 'DEPOSITO' ? validarDeposito(req.body.deposito) : null;

        const [usuario, detalles] = await Promise.all([nombreCortoDelUsuario(req), detalleProductos(d.codigos)]);
        const t = await sequelizeInit.sequelize.transaction();
        let idPedido;

        try {
            await guardarDatosEntregaEnCliente(d.cliente, d, t);

            const [{ nextval }] = await sequelizeInit.sequelize.query(
                "SELECT nextval('logistica.seq_pedido_artesano') AS nextval",
                { type: QueryTypes.SELECT, transaction: t }
            );

            const ahora = new Date();

            const pedido = await PedidoArtesanoModel.create({
                numero_pedido: `PA-${new Date().getFullYear()}-${String(nextval).padStart(6, '0')}`,
                ...camposEncabezado(d),
                estado: 'CREADO',
                creado_por: req.user.id_usuario,
                creado_por_nombre: usuario,
                creado_en: ahora,
                actualizado_en: ahora
            }, { transaction: t });

            await PedidoArtesanoDetalleModel.bulkCreate(lineasPedido(pedido.id, d, detalles), { transaction: t });
            await registrarHistorial(pedido.id, null, 'CREADO', usuario, 'Pedido creado', t);

            if (deposito) {
                await guardarDeposito(pedido.id, deposito, req, usuario, t);
                await registrarHistorial(pedido.id, 'CREADO', 'CREADO', usuario, `Depósito registrado — ${describirDeposito(deposito)}`, t);
            }

            await t.commit();
            idPedido = pedido.id;
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.status(201).json({ success: true, pedido: mapearPedido(await cargarPedido(idPedido)) });
    } catch (error) {
        return responderError(res, error, 'Error al crear el pedido de pollo artesano');
    }
}

// POST /pedidoArtesano/completarPago { id, condicion_pago, deposito? }
// Registra el pago de un pedido PENDIENTE sin tocar actualizado_en. Queda en el historial.
async function completarPago(req, res) {
    try {
        await exigirEscritura(req);

        const { id } = req.body;
        validarId(id);

        if (!['DEPOSITO', 'PLANILLA'].includes(req.body.condicion_pago)) {
            throw new ErrorPedidoArtesano(400, "condicion_pago debe ser 'DEPOSITO' o 'PLANILLA'");
        }

        const condicion = req.body.condicion_pago;
        const deposito = condicion === 'DEPOSITO' ? validarDeposito(req.body.deposito) : null;
        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');
            if (pedido.estado === 'RECHAZADO' || pedido.estado === 'CANCELADO') {
                throw new ErrorPedidoArtesano(409, 'Un pedido rechazado o cancelado no tiene pago que completar');
            }
            if (pedido.condicion_pago !== 'PENDIENTE') throw new ErrorPedidoArtesano(409, 'El pago de este pedido ya está registrado');

            if (condicion === 'PLANILLA') {
                const cliente = await ClienteAvicolaModel.findByPk(pedido.cliente_id, { transaction: t });

                if (!cliente || !cliente.codigo_empleado) {
                    throw new ErrorPedidoArtesano(400, 'El descuento de planilla es solo para clientes con código de empleado');
                }
            }

            await pedido.update({ condicion_pago: condicion }, { transaction: t });

            if (deposito) await guardarDeposito(id, deposito, req, usuario, t);

            const detalle = deposito ? `Depósito (${describirDeposito(deposito)})` : 'Descuento de planilla';

            await registrarHistorial(id, pedido.estado, pedido.estado, usuario, `Pago completado — ${detalle}`, t);
            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al completar el pago del pedido');
    }
}

// POST /pedidoArtesano/editarPedido { id, ...campos de crearPedido }
// Solo se modifica mientras el pedido está CREADO.
async function editarPedido(req, res) {
    try {
        await exigirEscritura(req);

        const { id } = req.body;
        validarId(id);

        const d = await validarDatosPedido(req.body);
        const [usuario, detalles] = await Promise.all([nombreCortoDelUsuario(req), detalleProductos(d.codigos)]);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');
            if (pedido.estado !== 'CREADO') throw new ErrorPedidoArtesano(409, 'Solo se puede modificar un pedido que está en estado CREADO');

            const depositos = await PedidoArtesanoDepositoModel.findAll({
                where: { pedido_id: id },
                order: INCLUIR_DEPOSITOS.order,
                transaction: t
            });

            if (depositos.length > 0 && d.condicionPago !== 'DEPOSITO') {
                throw new ErrorPedidoArtesano(409, 'Este pedido tiene depósitos registrados: quítalos antes de cambiar la condición de pago');
            }

            // El formulario solo pide el depósito cuando el pedido todavía no tiene ninguno.
            const nuevoDeposito = d.condicionPago === 'DEPOSITO' && depositos.length === 0 ? validarDeposito(req.body.deposito) : null;

            const lineasAnteriores = await PedidoArtesanoDetalleModel.findAll({ where: { pedido_id: id }, transaction: t });
            const lineasNuevas = lineasPedido(id, d, detalles);
            const comentarioHistorial = resumenCambios(pedido, d, lineasAnteriores, lineasNuevas);

            await guardarDatosEntregaEnCliente(d.cliente, d, t, pedido);

            const [actualizados] = await PedidoArtesanoModel.update(
                { ...camposEncabezado(d), actualizado_en: new Date() },
                { where: { id, estado: 'CREADO' }, transaction: t }
            );

            if (actualizados !== 1) throw new ErrorPedidoArtesano(409, 'El pedido cambió mientras lo modificabas, vuelve a cargarlo');

            await PedidoArtesanoDetalleModel.destroy({ where: { pedido_id: id }, transaction: t });
            await PedidoArtesanoDetalleModel.bulkCreate(lineasNuevas, { transaction: t });
            await registrarHistorial(id, 'CREADO', 'CREADO', usuario, comentarioHistorial, t);

            if (nuevoDeposito) {
                await guardarDeposito(id, nuevoDeposito, req, usuario, t);
                await registrarHistorial(id, 'CREADO', 'CREADO', usuario, `Depósito registrado — ${describirDeposito(nuevoDeposito)}`, t);
            }

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al modificar el pedido de pollo artesano');
    }
}

// Bloquea el pedido y comprueba que admita cambios en sus depósitos.
async function bloquearPedidoDeposito(id, transaction) {
    const pedido = await PedidoArtesanoModel.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });

    if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');
    if (pedido.estado === 'RECHAZADO' || pedido.estado === 'CANCELADO') {
        throw new ErrorPedidoArtesano(409, 'Un pedido rechazado o cancelado no admite cambios en sus depósitos');
    }
    if (pedido.condicion_pago !== 'DEPOSITO') throw new ErrorPedidoArtesano(409, 'El pedido no es de pago por depósito');

    return pedido;
}

// POST /pedidoArtesano/registrarDeposito { id, deposito: { numero_boleta, fecha_deposito, monto, banco? } }
// Agrega un depósito (por ejemplo, el faltante) sin tocar actualizado_en.
async function registrarDeposito(req, res) {
    try {
        await exigirEscritura(req);

        const { id } = req.body;
        validarId(id);

        const deposito = validarDeposito(req.body.deposito);
        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await bloquearPedidoDeposito(id, t);

            await guardarDeposito(id, deposito, req, usuario, t);
            await registrarHistorial(id, pedido.estado, pedido.estado, usuario, `Depósito registrado — ${describirDeposito(deposito)}`, t);
            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al registrar el depósito');
    }
}

// POST /pedidoArtesano/editarDeposito { id, id_deposito, deposito }: corrige un depósito y deja el antes y después.
async function editarDeposito(req, res) {
    try {
        await exigirEscritura(req);

        const { id, id_deposito } = req.body;
        validarId(id);

        if (!id_deposito || !REGEX_UUID.test(id_deposito)) throw new ErrorPedidoArtesano(400, 'id de depósito inválido');

        const cambios = validarDeposito(req.body.deposito);
        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await bloquearPedidoDeposito(id, t);
            const deposito = await PedidoArtesanoDepositoModel.findOne({ where: { id: id_deposito, pedido_id: id }, transaction: t });

            if (!deposito) throw new ErrorPedidoArtesano(404, 'El depósito ya no existe');

            const antes = describirDeposito(deposito);

            await deposito.update(cambios, { transaction: t });

            const despues = describirDeposito(cambios);

            if (antes !== despues) {
                await registrarHistorial(id, pedido.estado, pedido.estado, usuario, `Depósito modificado — ${antes} → ${despues}`, t);
            }

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al modificar el depósito');
    }
}

// POST /pedidoArtesano/eliminarDeposito { id, id_deposito }: para quitar un depósito que no corresponde.
async function eliminarDeposito(req, res) {
    try {
        await exigirEscritura(req);

        const { id, id_deposito } = req.body;
        validarId(id);

        if (!id_deposito || !REGEX_UUID.test(id_deposito)) throw new ErrorPedidoArtesano(400, 'id de depósito inválido');

        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await bloquearPedidoDeposito(id, t);
            const deposito = await PedidoArtesanoDepositoModel.findOne({ where: { id: id_deposito, pedido_id: id }, transaction: t });

            if (!deposito) throw new ErrorPedidoArtesano(404, 'El depósito ya no existe');

            await deposito.destroy({ transaction: t });

            await registrarHistorial(id, pedido.estado, pedido.estado, usuario, `Depósito quitado — ${describirDeposito(deposito)}`, t);
            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al quitar el depósito');
    }
}

// Rastro: rechazar

// Cambia el estado solo si nadie lo cambió antes y deja el rastro en el historial.
async function cambiarEstado(pedido, estadosPermitidos, estadoNuevo, campos, usuario, comentario, transaction) {
    if (!estadosPermitidos.includes(pedido.estado)) {
        throw new ErrorPedidoArtesano(409, 'El pedido ya no está en un estado que permita esta acción');
    }

    const ahora = new Date();

    const [actualizados] = await PedidoArtesanoModel.update(
        { ...campos, estado: estadoNuevo, actualizado_en: ahora },
        { where: { id: pedido.id, estado: pedido.estado }, transaction }
    );

    if (actualizados !== 1) {
        throw new ErrorPedidoArtesano(409, 'El pedido cambió mientras lo procesabas, vuelve a cargarlo');
    }

    await registrarHistorial(pedido.id, pedido.estado, estadoNuevo, usuario, comentario, transaction);
}

// POST /pedidoArtesano/cambiarFechaRequerida { id, fecha_requerida }
// Cambia el día de entrega de un cliente, siempre en la misma ruta. Solo CREADO o VALIDADO; si estaba validado se quita lo
// autorizado y vuelve a CREADO (hay que volver a validar). No toca SAP: todavía no hay documentos.
async function cambiarFechaRequerida(req, res) {
    try {
        await exigirEscrituraPedidosPollo(req);

        const { id } = req.body;
        const nuevaFecha = String(req.body.fecha_requerida || '');
        validarId(id);

        if (!REGEX_FECHA.test(nuevaFecha) || isNaN(Date.parse(nuevaFecha))) throw new ErrorPedidoArtesano(400, 'fecha_requerida debe tener el formato YYYY-MM-DD');
        if (nuevaFecha < fechaGuatemala(new Date())) throw new ErrorPedidoArtesano(400, 'La nueva fecha de entrega no puede ser anterior a hoy');

        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();
        let respuesta;

        try {
            const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');

            const fechaAnterior = String(pedido.fecha_requerida);
            const estadoAnterior = pedido.estado;

            if (!['CREADO', 'VALIDADO'].includes(estadoAnterior)) {
                throw new ErrorPedidoArtesano(409, `No se puede cambiar la fecha de un pedido en estado ${estadoAnterior}: ya fue enviado o cerrado`);
            }

            if (fechaAnterior === nuevaFecha) throw new ErrorPedidoArtesano(400, 'La nueva fecha es igual a la fecha actual del pedido');

            if (pedido.ruta_id) {
                const candadoAjeno = await BloqueoRutaPolloModel.findOne({
                    where: { ruta_id: pedido.ruta_id, fecha: { [Op.in]: [fechaAnterior, nuevaFecha] }, estado: 'ACTIVO', id_usuario: { [Op.ne]: req.user.id_usuario } },
                    transaction: t
                });

                if (candadoAjeno) {
                    throw new ErrorPedidoArtesano(409, `La ruta ${pedido.nombre_ruta || ''} está en proceso por otro usuario para el ${String(candadoAjeno.fecha).split('-').reverse().join('/')}. Debe liberarla antes de cambiar la fecha.`);
                }

                const [clienteDespachado, tiendaDespachada] = await Promise.all([
                    PedidoArtesanoModel.findOne({ where: { ruta_id: pedido.ruta_id, fecha_requerida: nuevaFecha, estado: { [Op.in]: ['EN_TRANSITO', 'ENTREGADO'] } }, attributes: ['id'], transaction: t }),
                    PedidoPosCabeceraModel.findOne({ where: { ruta_id: pedido.ruta_id, fecha_requerida: nuevaFecha, tipo_pedido: 'POLLO', estado: { [Op.in]: ['EN_TRANSITO', 'ENTREGADO', 'ENTREGADO_PARCIAL'] } }, attributes: ['id'], transaction: t })
                ]);

                if (clienteDespachado || tiendaDespachada) {
                    throw new ErrorPedidoArtesano(409, `La ruta ${pedido.nombre_ruta || ''} ya fue despachada para el ${nuevaFecha.split('-').reverse().join('/')}; elige otra fecha.`);
                }
            }

            const eraValidado = estadoAnterior === 'VALIDADO';
            const textoCambio = `Fecha de entrega cambiada de ${fechaAnterior.split('-').reverse().join('/')} a ${nuevaFecha.split('-').reverse().join('/')}`
                + (eraValidado ? ' (se quitó lo autorizado: el pedido vuelve a Creado)' : '');

            // El piloto asignado era del día anterior; se vuelve a asignar con el transporte de la fecha nueva.
            await cambiarEstado(
                pedido,
                ['CREADO', 'VALIDADO'],
                'CREADO',
                { fecha_requerida: nuevaFecha, codigo_piloto: null, nombre_piloto: null },
                usuario,
                textoCambio,
                t
            );

            // Lo autorizado era para el día anterior (también el "sin stock", que se reprograma justo así).
            await PedidoArtesanoDetalleModel.update({ cantidad_autorizada: null }, { where: { pedido_id: id }, transaction: t });

            await t.commit();
            respuesta = { success: true, pedido_id: id, numero_pedido: pedido.numero_pedido, fecha_anterior: fechaAnterior, fecha_requerida: nuevaFecha, estado: 'CREADO', asignacion_reiniciada: eraValidado };
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json(respuesta);
    } catch (error) {
        return responderError(res, error, 'Error al cambiar la fecha de entrega');
    }
}

// POST /pedidoArtesano/cancelar { id, motivo }
// La asistente cancela un pedido que sigue CREADO; no toca SAP porque aún no hay documentos.
async function cancelar(req, res) {
    try {
        await exigirEscritura(req);

        const { id } = req.body;
        validarId(id);

        const motivo = textoObligatorio(req.body.motivo, MAX_COMENTARIO, 'El motivo de la cancelación');

        if (motivo.length < 5) throw new ErrorPedidoArtesano(400, 'El motivo de la cancelación es obligatorio (mínimo 5 caracteres)');

        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');

            await cambiarEstado(
                pedido,
                ['CREADO'],
                'CANCELADO',
                { cancelado_por: req.user.id_usuario, cancelado_por_nombre: usuario, fecha_cancelacion: new Date(), motivo_cancelacion: motivo },
                usuario,
                `Cancelado: ${motivo}`,
                t
            );

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al cancelar el pedido');
    }
}

// POST /pedidoArtesano/rechazarPedidoRuta { id, motivo }
// Rechazo de Avícola desde Pedidos de Pollo: solo CREADO y sin candado de otro usuario.
async function rechazarPedidoRuta(req, res) {
    try {
        await exigirNivelPedidosPollo(req, ['escritura'], 'No tienes permiso para rechazar pedidos de la ruta');

        const { id } = req.body;
        validarId(id);

        const motivo = textoObligatorio(req.body.motivo, MAX_COMENTARIO, 'El motivo del rechazo');

        if (motivo.length < 5) throw new ErrorPedidoArtesano(400, 'El motivo del rechazo es obligatorio (mínimo 5 caracteres)');

        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');
            if (pedido.estado !== 'CREADO') throw new ErrorPedidoArtesano(409, `Solo se pueden rechazar pedidos en estado Recibido; este pedido está en estado ${pedido.estado}`);

            const candadoAjeno = await BloqueoRutaPolloModel.findOne({
                where: { ruta_id: pedido.ruta_id, fecha: pedido.fecha_requerida, estado: 'ACTIVO', id_usuario: { [Op.ne]: req.user.id_usuario } },
                transaction: t
            });

            if (candadoAjeno) {
                throw new ErrorPedidoArtesano(409, `La ruta ${pedido.nombre_ruta || ''} está en proceso por otro usuario para el ${String(candadoAjeno.fecha).split('-').reverse().join('/')}. Debe liberarla antes de rechazar el pedido.`);
            }

            await cambiarEstado(
                pedido,
                ['CREADO'],
                'RECHAZADO',
                { rechazado_por: req.user.id_usuario, rechazado_por_nombre: usuario, fecha_rechazo: new Date(), motivo_rechazo: motivo },
                usuario,
                `Rechazado: ${motivo}`,
                t
            );

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al rechazar el pedido');
    }
}

// GET /pedidoArtesano/getPendientes?estado=CREADO|EN_TRANSITO&fecha_desde=&fecha_hasta=
// Pedidos del rastro por estado (por defecto CREADO), los de entrega más próxima primero.
async function getPendientes(req, res) {
    try {
        await exigirLecturaRastro(req);

        const { fecha_desde, fecha_hasta } = req.query;
        const estado = req.query.estado || 'CREADO';

        if (!['CREADO', 'EN_TRANSITO'].includes(estado)) {
            throw new ErrorPedidoArtesano(400, 'estado debe ser CREADO o EN_TRANSITO');
        }

        if ((fecha_desde && !REGEX_FECHA.test(fecha_desde)) || (fecha_hasta && !REGEX_FECHA.test(fecha_hasta))) {
            throw new ErrorPedidoArtesano(400, 'Las fechas deben tener el formato YYYY-MM-DD');
        }

        if (fecha_desde && fecha_hasta && fecha_desde > fecha_hasta) {
            throw new ErrorPedidoArtesano(400, 'fecha_desde no puede ser mayor que fecha_hasta');
        }

        const where = { estado };

        if (fecha_desde || fecha_hasta) {
            where.fecha_requerida = {};
            if (fecha_desde) where.fecha_requerida[Op.gte] = fecha_desde;
            if (fecha_hasta) where.fecha_requerida[Op.lte] = fecha_hasta;
        }

        const pedidos = await PedidoArtesanoModel.findAll({
            where,
            include: [
                { model: PedidoArtesanoDetalleModel, as: 'detalle' },
                { model: PedidoArtesanoHistorialModel, as: 'historial' }
            ],
            order: [['fecha_requerida', 'ASC'], ['numero_pedido', 'ASC']],
            limit: LIMITE_LISTADO
        });

        return res.json({ success: true, pedidos: pedidos.map(mapearPedido) });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pedidos');
    }
}

// GET /pedidoArtesano/getStock
// Stock de la bodega del artesano por producto. Solo informativo.
async function getStock(req, res) {
    try {
        await exigirLecturaRastro(req);

        const codigos = await codigosHabilitados();

        let stockSap;

        try {
            stockSap = await consultarStockPollo(codigos, WHS_STOCK_ARTESANO);
        } catch (error) {
            console.error('[PedidoArtesano] No se pudo consultar el stock en SAP:', error.message);

            return res.status(502).json({ error: 'Error al consultar el stock en SAP', details: error.message, success: false });
        }

        const porCodigo = new Map(stockSap.map(s => [s.codigo_articulo, s]));

        const stock = codigos.map((codigo) => {
            const info = porCodigo.get(codigo);

            return {
                codigo_producto: codigo,
                // Misma unidad en que se pide (unidad de venta completa).
                stock_disponible: info ? Number(info.bolsas_completas ?? info.stock_disponible) : 0,
                encontrado_en_sap: !!info
            };
        });

        return res.json({ success: true, whs_code: WHS_STOCK_ARTESANO, stock });
    } catch (error) {
        return responderError(res, error, 'Error al consultar el stock');
    }
}

function textoCantidad(n) {
    return String(Number(n));
}

// POST /pedidoArtesano/rechazar  { id, motivo }
async function rechazar(req, res) {
    try {
        await exigirEscrituraRastro(req);

        const { id } = req.body;
        validarId(id);

        const motivo = textoObligatorio(req.body.motivo, MAX_COMENTARIO, 'El motivo del rechazo');

        if (motivo.length < 5) throw new ErrorPedidoArtesano(400, 'El motivo del rechazo es obligatorio (mínimo 5 caracteres)');

        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

            if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');

            await cambiarEstado(
                pedido,
                ['CREADO'],
                'RECHAZADO',
                { rechazado_por: req.user.id_usuario, rechazado_por_nombre: usuario, fecha_rechazo: new Date(), motivo_rechazo: motivo },
                usuario,
                `Rechazado: ${motivo}`,
                t
            );

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al rechazar el pedido');
    }
}

// Rastro: carga, piloto y PDF

// Los pilotos son los usuarios de PioApp con rol 1, igual que en los demás pedidos.
const ROL_PILOTO = 1;

async function consultarPilotos() {
    const usuarios = await UsersModel.findAll({ where: { id_rol: ROL_PILOTO }, attributes: ['id_users', 'first_name', 'first_last_name'], raw: true });
    const primera = (texto) => String(texto || '').trim().split(/\s+/)[0];

    return usuarios
        .map(u => ({ codigo: Number(u.id_users), nombre: `${primera(u.first_name)} ${primera(u.first_last_name)}`.trim() }))
        .filter(p => p.nombre !== '')
        .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

// El nombre del piloto lo pone el servidor a partir del código; no se confía en el del cliente.
async function resolverPiloto(codigo) {
    if (codigo === null || codigo === undefined || codigo === '') throw new ErrorPedidoArtesano(400, 'Debe seleccionar el piloto');

    const numero = Number(codigo);

    if (!Number.isInteger(numero) || numero <= 0) throw new ErrorPedidoArtesano(400, 'Piloto inválido');

    const piloto = (await consultarPilotos()).find(p => p.codigo === numero);

    if (!piloto) throw new ErrorPedidoArtesano(400, 'El piloto no existe');

    return piloto;
}

function validarIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) throw new ErrorPedidoArtesano(400, 'Se requiere al menos un pedido');
    if (ids.length > MAX_PEDIDOS_LOTE) throw new ErrorPedidoArtesano(400, `Máximo ${MAX_PEDIDOS_LOTE} pedidos por operación`);

    ids.forEach(validarId);

    if (new Set(ids).size !== ids.length) throw new ErrorPedidoArtesano(400, 'Hay pedidos repetidos');
}

// GET /pedidoArtesano/getPilotos: pilotos que se pueden asignar.
async function getPilotos(req, res) {
    try {
        await exigirLecturaRastro(req);

        return res.json({ success: true, pilotos: await consultarPilotos() });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pilotos');
    }
}

// Valida las cantidades a cargar de un pedido (pueden ser menores a lo solicitado) y las guarda en cada línea.
// Devuelve lo que se recortó, para el historial.
async function fijarCantidadesACargar(pedido, lineas, ajuste, transaction) {
    const enviadas = ajuste ? new Map(ajuste.map(i => [String(i.codigo_producto || '').trim(), i.cantidad])) : null;

    if (enviadas && (enviadas.size !== ajuste.length || enviadas.size !== lineas.length)) {
        throw new ErrorPedidoArtesano(400, `Las cantidades del pedido ${pedido.numero_pedido} deben cubrir cada producto, una sola vez`);
    }

    const diferencias = [];
    let hayCantidad = false;

    for (const linea of lineas) {
        const solicitada = Number(linea.cantidad);
        let aCargar = solicitada;

        if (enviadas) {
            if (!enviadas.has(linea.codigo_producto)) {
                throw new ErrorPedidoArtesano(400, `Falta la cantidad de ${linea.codigo_producto} en el pedido ${pedido.numero_pedido}`);
            }

            aCargar = Number(enviadas.get(linea.codigo_producto));

            if (!Number.isFinite(aCargar) || aCargar < 0) {
                throw new ErrorPedidoArtesano(400, `Cantidad inválida para ${linea.codigo_producto} en el pedido ${pedido.numero_pedido}`);
            }

            if (aCargar > solicitada) {
                throw new ErrorPedidoArtesano(400, `No se puede cargar más de lo solicitado en ${linea.codigo_producto} (${textoCantidad(solicitada)})`);
            }
        }

        if (aCargar > 0) hayCantidad = true;
        if (aCargar < solicitada) diferencias.push(`${linea.codigo_producto}: ${textoCantidad(solicitada)} → ${textoCantidad(aCargar)}`);

        await linea.update({ cantidad_autorizada: aCargar }, { transaction });
    }

    if (!hayCantidad) {
        throw new ErrorPedidoArtesano(400, `No hay nada que cargar en el pedido ${pedido.numero_pedido}: si no se puede enviar, recházalo con su motivo`);
    }

    return diferencias;
}

// SAP: transferencia al cargar y entrega al entregar

// Error de SAP: el usuario ve un mensaje genérico y el detalle se guarda en el pedido.
class ErrorSapArtesano extends ErrorPedidoArtesano {
    constructor(detalle) {
        super(502, 'No se pudo completar en SAP');
        this.detalle = detalle;
    }
}

// Los precios de Core incluyen IVA y las listas de AVIGUA no. Se manda el precio dividido entre 1.12.
const TASA_IVA = 0.12;

const redondear = (valor, decimales = 6) => Number(Number(valor).toFixed(decimales));

// Unidades de SAP por unidad del pedido: factor de SAP por unidades_sap del producto (con soloSap, solo el de SAP, que es
// el de los pedidos de tienda). Si SAP no tiene el artículo se corta.
async function factoresDeSap(codigos, whsCode, soloSap = false) {
    let info;

    try {
        info = await consultarStockPollo(codigos, whsCode);
    } catch (error) {
        throw new ErrorSapArtesano(`No se pudo consultar los artículos en SAP: ${error.message}`);
    }

    const porSap = new Map(info.map(i => [i.codigo_articulo, Number(i.sales_items_per_unit) || 1]));
    const faltantes = codigos.filter(c => !porSap.has(c));

    if (faltantes.length > 0) throw new ErrorSapArtesano(`SAP no tiene el artículo ${faltantes.join(', ')}`);

    if (soloSap) return porSap;

    const productos = await PedidoArtesanoProductoModel.findAll({ where: { codigo_producto: { [Op.in]: codigos } }, attributes: ['codigo_producto', 'unidades_sap'] });
    const unidades = new Map(productos.map(p => [p.codigo_producto, Number(p.unidades_sap) || 1]));

    return new Map(codigos.map(c => [c, porSap.get(c) * (unidades.get(c) || 1)]));
}

// Guarda el último error de SAP en los pedidos, sin tocar actualizado_en.
async function guardarErrorSap(ids, mensaje) {
    try {
        await PedidoArtesanoModel.update({ sap_error: mensaje, sap_error_en: new Date() }, { where: { id: { [Op.in]: ids } } });
    } catch (error) {
        console.error('[PedidoArtesano] No se pudo guardar el error de SAP:', error.message);
    }
}

// Respuesta de cargar o entregar: pedidos procesados y errores del resto.
async function responderLote(res, procesadosIds, errores) {
    if (procesadosIds.length === 0) {
        const primero = errores[0];
        const mensaje = errores.length === 1 ? primero.mensaje : errores.map(e => e.mensaje).join(' | ');

        return res.status(primero.status).json({ error: mensaje, errores, success: false });
    }

    const pedidos = await Promise.all(procesadosIds.map(id => cargarPedido(id)));

    return res.json({ success: true, pedidos: pedidos.map(mapearPedido), errores });
}

function errorDeLote(error, etiqueta) {
    const status = error instanceof ErrorPedidoArtesano ? error.status : 500;
    const detalle = error instanceof ErrorPedidoArtesano ? error.message : `Error inesperado: ${error.message}`;

    return { status, mensaje: `${etiqueta}: ${detalle}` };
}

// Pedidos de tienda de la ruta que aún no han salido, con lo asignado por artículo (en su unidad de venta, bolsas).
async function tiendasPorEnviar(ruta_id, fecha, t) {
    const cabeceras = await PedidoPosCabeceraModel.findAll({
        where: { tipo_pedido: 'POLLO', ruta_id, fecha_requerida: fecha, sap_docnum: null, estado: { [Op.in]: ['RECIBIDO', 'VALIDADO', 'ERROR_ENVIO_SAP'] } },
        transaction: t,
        lock: t.LOCK.UPDATE
    });
    const ids = cabeceras.map(c => c.id);
    const totales = new Map();

    if (ids.length === 0) return { cabeceras, ids, totales };

    const lineas = await PedidoPosDetalleModel.findAll({ where: { pedido_id: { [Op.in]: ids }, cantidad_asignada: { [Op.gt]: 0 } }, transaction: t });

    lineas.forEach((l) => totales.set(l.codigo_producto, (totales.get(l.codigo_producto) || 0) + Number(l.cantidad_asignada)));

    if (totales.size === 0) throw new ErrorPedidoArtesano(400, 'No hay artículos con cantidad asignada para las tiendas. Primero calcula el stock y guarda la asignación.');

    return { cabeceras, ids, totales };
}

// Carga los pedidos de una ruta con una sola transferencia de SAP.
// Si SAP la rechaza, ningún pedido cambia. Con envioRuta { fecha } (vista de Pedidos de Pollo), la misma transferencia lleva
// también los pedidos de tienda pendientes de la ruta y se libera el candado.
async function cargarGrupoRuta({ ids, ajustes, versiones, piloto, usuario, req, envioRuta = null }) {
    const t = await sequelizeInit.sequelize.transaction();

    try {
        const pedidos = await PedidoArtesanoModel.findAll({ where: { id: { [Op.in]: ids } }, transaction: t, lock: t.LOCK.UPDATE });

        if (pedidos.length !== ids.length) throw new ErrorPedidoArtesano(404, 'Alguno de los pedidos no existe');

        // La ruta pudo cambiar entre agrupar y bloquear.
        if (pedidos.some(p => p.ruta_id !== pedidos[0].ruta_id)) {
            throw new ErrorPedidoArtesano(409, 'La ruta de alguno de los pedidos cambió, actualiza la lista');
        }

        const ruta = await CatalogoRutaPolloModel.findByPk(pedidos[0].ruta_id, { transaction: t });

        if (!ruta) throw new ErrorPedidoArtesano(400, 'La ruta del pedido ya no existe');

        const preparados = [];
        const totales = new Map();

        for (const pedido of pedidos) {
            if (!['CREADO', 'VALIDADO'].includes(pedido.estado)) {
                throw new ErrorPedidoArtesano(409, `El pedido ${pedido.numero_pedido} ya no está pendiente de carga`);
            }

            if (versiones[pedido.id] && new Date(versiones[pedido.id]).getTime() !== new Date(pedido.actualizado_en).getTime()) {
                throw new ErrorPedidoArtesano(409, `El pedido ${pedido.numero_pedido} cambió mientras lo revisabas, actualiza la lista`);
            }

            const lineas = await PedidoArtesanoDetalleModel.findAll({ where: { pedido_id: pedido.id }, order: [['numero_linea', 'ASC']], transaction: t });
            // Un pedido validado ya trae sus cantidades asignadas; uno creado las fija aquí.
            const diferencias = pedido.estado === 'VALIDADO'
                ? lineas.filter(l => Number(l.cantidad_autorizada) < Number(l.cantidad)).map(l => `${l.codigo_producto}: ${textoCantidad(l.cantidad)} → ${textoCantidad(l.cantidad_autorizada)}`)
                : await fijarCantidadesACargar(pedido, lineas, Array.isArray(ajustes[pedido.id]) ? ajustes[pedido.id] : null, t);

            lineas.forEach((l) => totales.set(l.codigo_producto, (totales.get(l.codigo_producto) || 0) + Number(l.cantidad_autorizada)));
            preparados.push({ pedido, diferencias });
        }

        const codigos = [...totales.keys()].filter(c => totales.get(c) > 0);
        const factores = await factoresDeSap(codigos, ruta.whs_code_origen);
        const cantidadesSap = new Map(codigos.map(c => [c, totales.get(c) * factores.get(c)]));
        const tiendas = envioRuta ? await tiendasPorEnviar(ruta.id, envioRuta.fecha, t) : null;

        if (tiendas && tiendas.totales.size > 0) {
            const factoresTienda = await factoresDeSap([...tiendas.totales.keys()], ruta.whs_code_origen, true);

            tiendas.totales.forEach((cantidad, c) => cantidadesSap.set(c, (cantidadesSap.get(c) || 0) + cantidad * factoresTienda.get(c)));
        }

        // Pedidos especiales validados de la ruta: en bolsas, como las tiendas.
        const especiales = envioRuta ? await especialesPorEnviar(ruta.id, envioRuta.fecha, t) : null;

        if (especiales && especiales.totales.size > 0) {
            const factoresEspecial = await factoresDeSap([...especiales.totales.keys()], ruta.whs_code_origen, true);

            especiales.totales.forEach((cantidad, c) => cantidadesSap.set(c, (cantidadesSap.get(c) || 0) + cantidad * factoresEspecial.get(c)));
        }

        const lineasSap = [...cantidadesSap].map(([codigo_producto, cantidad]) => ({ codigo_producto, cantidad: redondear(cantidad) }));
        // SAP recorta los comentarios largos: las tiendas van primero porque son las más importantes.
        const numerosTienda = (tiendas ? tiendas.cabeceras : []).filter(c => c.numero_pedido)
            .map(c => (c.codigo_tienda ? `${c.numero_pedido} (${c.codigo_tienda})` : c.numero_pedido));
        const numerosCliente = pedidos.map(p => p.numero_pedido);
        const numerosEspecial = especiales ? especiales.numeros : [];
        // En el envío de la ruta van solo los números de pedido; la carga desde el rastro conserva su encabezado.
        const comentarios = envioRuta
            ? [...numerosTienda, ...numerosEspecial, ...numerosCliente].join(', ')
            : `Pollo Artesano ${ruta.nombre_ruta}: ${numerosCliente.join(', ')}`;

        let documento;

        try {
            documento = await crearTransferenciaPollo({
                fromWarehouse: ruta.whs_code_origen,
                toWarehouse: ruta.whs_code_destino,
                lineas: lineasSap,
                comentarios
            });
        } catch (error) {
            throw new ErrorSapArtesano(`SAP rechazó la transferencia: ${error.message}`);
        }

        for (const { pedido, diferencias } of preparados) {
            const autorizacion = diferencias.length > 0 ? `Autorizado parcialmente — ${diferencias.join('; ')}` : 'Autorizado completo';

            await cambiarEstado(
                pedido,
                ['CREADO', 'VALIDADO'],
                'EN_TRANSITO',
                {
                    cargado_por: req.user.id_usuario,
                    cargado_por_nombre: usuario,
                    fecha_carga: new Date(),
                    codigo_piloto: piloto.codigo,
                    nombre_piloto: piloto.nombre,
                    sap_traslado_docentry: documento.DocEntry,
                    sap_traslado_docnum: documento.DocNum,
                    sap_error: null,
                    sap_error_en: null
                },
                usuario,
                `Cargado. ${autorizacion}. Transferencia SAP ${documento.DocNum}. Piloto: ${piloto.nombre}`,
                t
            );
        }

        if (tiendas && tiendas.ids.length > 0) {
            await PedidoPosCabeceraModel.update(
                { estado: 'EN_TRANSITO', fecha_envio_sap: new Date(), sap_docentry: documento.DocEntry, sap_docnum: documento.DocNum, sap_error: null },
                { where: { id: { [Op.in]: tiendas.ids } }, transaction: t }
            );
            await PedidoPosDetalleModel.update(
                { estado_linea: 'DESPACHADA' },
                { where: { pedido_id: { [Op.in]: tiendas.ids }, cantidad_asignada: { [Op.gt]: 0 } }, transaction: t }
            );
        }

        if (especiales && especiales.pedidos.length > 0) {
            const despacho = await DespachoRutaModel.findOne({ where: { ruta_id: ruta.id, fecha: envioRuta.fecha }, transaction: t });

            await marcarEspecialesEnviados({ pedidos: especiales.pedidos, documento, despacho, usuario, transaction: t });
        }

        if (envioRuta) {
            await BloqueoRutaPolloModel.update(
                { estado: 'LIBERADO', fecha_liberacion: new Date() },
                { where: { ruta_id: ruta.id, fecha: envioRuta.fecha, estado: 'ACTIVO' }, transaction: t }
            );
        }

        await t.commit();

        documento.tiendasEnviadas = tiendas ? tiendas.ids.length : 0;

        return documento;
    } catch (error) {
        await t.rollback();
        throw error;
    }
}

// POST /pedidoArtesano/cargar { ids, codigo_piloto, ajustes?, versiones? }
// Pasa los pedidos CREADOS a EN_TRANSITO con una transferencia de SAP por ruta (cantidad autorizada).
// Si SAP rechaza una ruta, esos pedidos no se cargan y el error queda en el pedido; las demás rutas sí.
async function cargar(req, res) {
    try {
        await exigirEscrituraRastro(req);

        const { ids } = req.body;
        const ajustes = req.body.ajustes || {};
        const versiones = req.body.versiones || {};
        validarIds(ids);

        const piloto = await resolverPiloto(req.body.codigo_piloto);
        const usuario = await nombreCortoDelUsuario(req);

        const existentes = await PedidoArtesanoModel.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'numero_pedido', 'ruta_id', 'nombre_ruta', 'fecha_requerida'] });

        if (existentes.length !== ids.length) throw new ErrorPedidoArtesano(404, 'Alguno de los pedidos no existe');

        // Un solo piloto por ruta y día: se carga la ruta completa, no pedidos sueltos.
        const rutasIds = new Set(existentes.map(p => p.ruta_id));
        const fechas = new Set(existentes.map(p => String(p.fecha_requerida)));

        if (rutasIds.size > 1 || fechas.size > 1) throw new ErrorPedidoArtesano(400, 'La carga es de una sola ruta y una sola fecha');

        const pendientes = await PedidoArtesanoModel.findAll({
            where: { ruta_id: existentes[0].ruta_id, fecha_requerida: existentes[0].fecha_requerida, estado: 'CREADO' },
            attributes: ['id']
        });

        if (pendientes.some(p => !ids.includes(p.id))) {
            throw new ErrorPedidoArtesano(409, 'La carga es por ruta completa: hay pedidos pendientes de esa ruta y fecha. Actualiza la lista');
        }

        const grupos = new Map();

        existentes.forEach((p) => {
            if (!grupos.has(p.ruta_id)) grupos.set(p.ruta_id, { nombre_ruta: p.nombre_ruta, pedidos: [] });
            grupos.get(p.ruta_id).pedidos.push(p);
        });

        const procesados = [];
        const errores = [];

        for (const grupo of grupos.values()) {
            const idsGrupo = grupo.pedidos.map(p => p.id);
            const numeros = grupo.pedidos.map(p => p.numero_pedido);

            try {
                await cargarGrupoRuta({ ids: idsGrupo, ajustes, versiones, piloto, usuario, req });
                procesados.push(...idsGrupo);
            } catch (error) {
                const { status, mensaje } = errorDeLote(error, `Ruta ${grupo.nombre_ruta} (${numeros.join(', ')})`);

                if (error instanceof ErrorSapArtesano) await guardarErrorSap(idsGrupo, error.detalle);

                errores.push({ pedidos: numeros, status, mensaje });
            }
        }

        return await responderLote(res, ids.filter(id => procesados.includes(id)), errores);
    } catch (error) {
        return responderError(res, error, 'Error al cargar los pedidos');
    }
}

// ---------------------------------------------------------------------------
// Pedidos de Pollo: flujo por ruta (candado, stock, asignación y envío)
// Misma forma de respuesta que los pedidos de tienda; el cliente va donde iría la tienda.
// ---------------------------------------------------------------------------
const MENU_PEDIDOS_POLLO = 'PedidosPolloView';
const ESTADOS_EN_RUTA = ['CREADO', 'VALIDADO', 'EN_TRANSITO', 'ENTREGADO'];
const ESTADOS_POR_CARGAR = ['CREADO', 'VALIDADO'];

async function exigirNivelPedidosPollo(req, niveles, mensaje) {
    const nivel = await nivelPermisoDeMenu(req, MENU_PEDIDOS_POLLO);

    if (!nivel || !niveles.includes(nivel)) throw new ErrorPedidoArtesano(403, mensaje);
}

const exigirLecturaPedidosPollo = (req) => exigirNivelPedidosPollo(req, ['lectura', 'lectura_division', 'escritura'], 'No tienes permiso para ver los pedidos de la ruta');
const exigirEscrituraPedidosPollo = (req) => exigirNivelPedidosPollo(req, ['escritura'], 'No tienes permiso para validar o enviar pedidos de la ruta');

function validarRutaYFecha(ruta_id, fecha) {
    if (!ruta_id || !REGEX_UUID.test(ruta_id)) throw new ErrorPedidoArtesano(400, 'ruta_id inválido');
    if (!REGEX_FECHA.test(String(fecha || ''))) throw new ErrorPedidoArtesano(400, 'La fecha debe tener el formato YYYY-MM-DD');
}

// Solo quien tiene el candado activo de la ruta y fecha puede validar o enviar.
async function exigirCandadoDeRuta(req, ruta_id, fecha) {
    const candado = await BloqueoRutaPolloModel.findOne({ where: { ruta_id, fecha, estado: 'ACTIVO' } });

    if (!candado || String(candado.id_usuario) !== String(req.user.id_usuario)) {
        throw new ErrorPedidoArtesano(403, 'Debes tomar el candado de esta ruta primero');
    }
}

// unidades: Map codigo -> unidades de SAP por unidad del pedido (lasaña: 4); sirve para sumar con las tiendas en bolsas.
function mapearPedidoRuta(p, unidades = new Map()) {
    const creado = new Date(p.creado_en);
    const lineas = p.detalle || [];
    // Validado sin stock: sigue creado, con todas sus líneas en cero (se rechaza o se reprograma).
    const sinStock = p.estado === 'CREADO' && lineas.length > 0
        && lineas.every(d => d.cantidad_autorizada !== null && d.cantidad_autorizada !== undefined && Number(d.cantidad_autorizada) === 0);

    return {
        origen: 'CLIENTE',
        sin_stock: sinStock,
        cliente_nombre: p.cliente_nombre,
        nombre_tienda_referencia: p.nombre_tienda_referencia || null,
        telefono_contacto: p.telefono_contacto || null,
        pedido_id: p.id,
        codigo_tienda: p.codigo_tienda_referencia,
        nombre_tienda: p.cliente_nombre,
        codigo_empresa: null,
        codigo_bodega: null,
        numero_pedido: p.numero_pedido,
        fecha_pedido: fechaGuatemala(creado),
        hora_pedido: creado.toLocaleTimeString('en-GB', { timeZone: ZONA_HORARIA, hour12: false }),
        fecha_requerida: String(p.fecha_requerida),
        estado: p.estado,
        sap_docentry: p.sap_traslado_docentry,
        sap_docnum: p.sap_traslado_docnum,
        sap_error: null,
        serie: p.serie,
        direccion_entrega: p.direccion_entrega,
        condicion_pago: p.condicion_pago,
        items: [...(p.detalle || [])]
            .sort((a, b) => a.numero_linea - b.numero_linea)
            .map(d => ({
                id: d.id,
                codigo_producto: d.codigo_producto,
                descripcion_producto: d.descripcion_producto,
                unidad_medida: d.unidad_medida,
                unidades_sap: unidades.get(d.codigo_producto) || 1,
                fecha_requerida: String(p.fecha_requerida),
                cantidad_solicitada: String(d.cantidad),
                cantidad_asignada: String(d.cantidad_autorizada ?? 0),
                estado_linea: d.cantidad_autorizada === null || d.cantidad_autorizada === undefined
                    ? 'PENDIENTE'
                    : Number(d.cantidad_autorizada) <= 0 ? 'SIN_STOCK' : Number(d.cantidad_autorizada) >= Number(d.cantidad) ? 'VALIDADA' : 'PARCIAL'
            }))
    };
}

// GET /pedidoArtesano/getPedidosRuta?ruta_id=&fecha_requerida=
// Pedidos de una ruta y fecha, con la forma de getPedidosPos (clientes en lugar de tiendas).
async function getPedidosRuta(req, res) {
    try {
        await exigirLecturaPedidosPollo(req);

        const { ruta_id, fecha_requerida } = req.query;
        validarRutaYFecha(ruta_id, fecha_requerida);

        const [ruta, despacho, pedidos, catalogo] = await Promise.all([
            CatalogoRutaPolloModel.findByPk(ruta_id),
            DespachoRutaModel.findOne({ where: { ruta_id, fecha: fecha_requerida } }),
            PedidoArtesanoModel.findAll({
                where: { ruta_id, fecha_requerida, estado: { [Op.in]: ESTADOS_EN_RUTA } },
                include: [{ model: PedidoArtesanoDetalleModel, as: 'detalle' }],
                order: [['creado_en', 'ASC']]
            }),
            PedidoArtesanoProductoModel.findAll({ attributes: ['codigo_producto', 'unidades_sap'] })
        ]);
        const unidades = new Map(catalogo.map(c => [c.codigo_producto, Number(c.unidades_sap) || 1]));

        if (!ruta) throw new ErrorPedidoArtesano(404, 'La ruta no existe');

        if (pedidos.length === 0) return res.json({ success: true, tipo_pedido: 'POLLO_ARTESANO', fecha_requerida, rutas: [] });

        const clientes = pedidos.map(p => mapearPedidoRuta(p.get({ plain: true }), unidades));
        const estados = [...new Set(clientes.map(c => c.estado))];
        const conDocumento = clientes.find(c => c.sap_docnum);

        return res.json({
            success: true,
            tipo_pedido: 'POLLO_ARTESANO',
            fecha_requerida,
            rutas: [{
                ruta_id,
                nombre_ruta: ruta.nombre_ruta,
                camion_id: despacho ? despacho.camion_id : null,
                camion_placa: despacho ? despacho.camion_placa : null,
                piloto_id: despacho ? Number(despacho.piloto_id) : null,
                piloto_nombre: despacho ? despacho.piloto_nombre : null,
                estado_general: estados.length === 1 ? estados[0] : 'MIXTO',
                sap_docnum: conDocumento ? conDocumento.sap_docnum : null,
                sap_docentry: conDocumento ? conDocumento.sap_docentry : null,
                tiendas: clientes
            }]
        });
    } catch (error) {
        return responderError(res, error, 'Error al obtener los pedidos de la ruta');
    }
}

// GET /pedidoArtesano/getResumenRutas?fecha=
// Cuántos pedidos tiene cada ruta ese día, para el selector de ruta de Pedidos de Pollo.
async function getResumenRutas(req, res) {
    try {
        await exigirLecturaPedidosPollo(req);

        const { fecha } = req.query;

        if (!REGEX_FECHA.test(String(fecha || ''))) throw new ErrorPedidoArtesano(400, 'La fecha debe tener el formato YYYY-MM-DD');

        const filas = await PedidoArtesanoModel.findAll({
            attributes: ['ruta_id', 'estado', [fn('COUNT', col('id')), 'total']],
            where: { fecha_requerida: fecha, estado: { [Op.in]: ESTADOS_EN_RUTA } },
            group: ['ruta_id', 'estado'],
            raw: true
        });

        const rutas = new Map();

        filas.forEach((f) => {
            const actual = rutas.get(f.ruta_id) || { ruta_id: f.ruta_id, total: 0, por_validar: 0, validados: 0 };
            const cantidad = Number(f.total);

            actual.total += cantidad;
            if (f.estado === 'CREADO') actual.por_validar += cantidad;
            if (f.estado === 'VALIDADO') actual.validados += cantidad;
            rutas.set(f.ruta_id, actual);
        });

        return res.json({ success: true, fecha, rutas: [...rutas.values()] });
    } catch (error) {
        return responderError(res, error, 'Error al obtener el resumen de rutas');
    }
}

// Pedidos de la ruta y fecha que todavía se pueden validar o cargar, con sus líneas.
function pedidosPorCargarDeRuta(ruta_id, fecha, transaction) {
    return PedidoArtesanoModel.findAll({
        where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: ESTADOS_POR_CARGAR } },
        include: [{ model: PedidoArtesanoDetalleModel, as: 'detalle' }],
        order: [['creado_en', 'ASC']],
        transaction
    });
}

// GET /pedidoArtesano/getComparativoRuta?ruta_id=&fecha=
// Lo solicitado por todos los pedidos de la ruta contra el stock de SAP, en unidades del pedido.
async function getComparativoRuta(req, res) {
    try {
        await exigirLecturaPedidosPollo(req);

        const { ruta_id, fecha } = req.query;
        validarRutaYFecha(ruta_id, fecha);

        const ruta = await CatalogoRutaPolloModel.findByPk(ruta_id);

        if (!ruta) throw new ErrorPedidoArtesano(404, 'La ruta no existe');

        await exigirCandadoDeRuta(req, ruta_id, fecha);

        const pedidos = await pedidosPorCargarDeRuta(ruta_id, fecha);
        const totales = new Map();

        pedidos.forEach((p) => {
            p.detalle.forEach((d) => {
                const actual = totales.get(d.codigo_producto) || { descripcion: d.descripcion_producto, unidad: d.unidad_medida, cantidad: 0 };
                actual.cantidad += Number(d.cantidad);
                totales.set(d.codigo_producto, actual);
            });
        });

        const codigos = [...totales.keys()];
        let stockSap;

        try {
            stockSap = await consultarStockPollo(codigos, ruta.whs_code_origen);
        } catch (error) {
            throw new ErrorSapArtesano(`No se pudo consultar el stock en SAP: ${error.message}`);
        }

        const productos = await PedidoArtesanoProductoModel.findAll({ where: { codigo_producto: { [Op.in]: codigos } }, attributes: ['codigo_producto', 'unidades_sap'] });
        const unidades = new Map(productos.map(p => [p.codigo_producto, Number(p.unidades_sap) || 1]));
        const porCodigo = new Map(stockSap.map(s => [s.codigo_articulo, s]));

        const comparativo = codigos.map((codigo) => {
            const total = totales.get(codigo);
            const stock = porCodigo.get(codigo);
            // El stock de SAP está en su unidad de venta; se pasa a unidades del pedido (lasaña: paquete de 4).
            const disponible = stock ? Math.floor(Number(stock.bolsas_completas) / (unidades.get(codigo) || 1)) : 0;

            return {
                codigo_producto: codigo,
                descripcion_producto: total.descripcion,
                unidad_medida: total.unidad,
                unidades_sap: unidades.get(codigo) || 1,
                stock_bolsas: stock ? Number(stock.bolsas_completas) : 0,
                cantidad_solicitada_total: total.cantidad,
                stock_disponible: disponible,
                encontrado_en_sap: !!stock,
                diferencia: disponible - total.cantidad
            };
        });

        return res.json({ success: true, fecha, ruta_id, whs_code: ruta.whs_code_origen, comparativo });
    } catch (error) {
        return responderError(res, error, 'Error al obtener el comparativo de stock');
    }
}

// POST /pedidoArtesano/guardarAsignacionRuta { ruta_id, fecha, asignaciones: [{ detalle_id, cantidad_asignada, ajustado_manual }] }
// Guarda lo asignado por línea; los pedidos con algo asignado pasan a VALIDADO. No toca SAP.
async function guardarAsignacionRuta(req, res) {
    try {
        await exigirEscrituraPedidosPollo(req);

        const { ruta_id, fecha, asignaciones } = req.body;
        validarRutaYFecha(ruta_id, fecha);

        if (!Array.isArray(asignaciones) || asignaciones.length === 0) throw new ErrorPedidoArtesano(400, 'asignaciones es requerido');

        await exigirCandadoDeRuta(req, ruta_id, fecha);

        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();
        let validados = 0;
        let sinAsignar = 0;

        try {
            const pedidos = await pedidosPorCargarDeRuta(ruta_id, fecha, t);
            const asignadas = new Map(asignaciones.map(a => [String(a.detalle_id), Number(a.cantidad_asignada)]));
            const lineas = new Map();

            pedidos.forEach(p => p.detalle.forEach(d => lineas.set(String(d.id), d)));

            for (const [detalleId, cantidad] of asignadas) {
                const linea = lineas.get(detalleId);

                if (!linea) throw new ErrorPedidoArtesano(400, 'Una línea no pertenece a los pedidos pendientes de esta ruta');
                if (!Number.isFinite(cantidad) || cantidad < 0) throw new ErrorPedidoArtesano(400, `Cantidad inválida para ${linea.codigo_producto}`);
                if (cantidad > Number(linea.cantidad)) throw new ErrorPedidoArtesano(400, `No se puede asignar más de lo solicitado en ${linea.codigo_producto} (${textoCantidad(Number(linea.cantidad))})`);
            }

            for (const pedido of pedidos) {
                const propias = pedido.detalle.filter(d => asignadas.has(String(d.id)));

                if (propias.length === 0) continue;
                if (propias.length !== pedido.detalle.length) throw new ErrorPedidoArtesano(400, `Falta asignar alguna línea del pedido ${pedido.numero_pedido}`);

                const total = propias.reduce((suma, d) => suma + asignadas.get(String(d.id)), 0);

                if (total <= 0) {
                    // Sin stock para este pedido: queda creado, con cantidades en cero, para rechazarlo con su motivo.
                    for (const d of propias) await d.update({ cantidad_autorizada: 0 }, { transaction: t });

                    if (pedido.estado === 'VALIDADO') {
                        await cambiarEstado(pedido, ['VALIDADO'], 'CREADO', {}, usuario, 'Validación sin stock: vuelve a creado', t);
                    }

                    sinAsignar += 1;
                    continue;
                }

                const diferencias = [];

                for (const d of propias) {
                    const cantidad = asignadas.get(String(d.id));

                    await d.update({ cantidad_autorizada: cantidad }, { transaction: t });
                    if (cantidad < Number(d.cantidad)) diferencias.push(`${d.codigo_producto}: ${textoCantidad(Number(d.cantidad))} → ${textoCantidad(cantidad)}`);
                }

                await cambiarEstado(
                    pedido,
                    ESTADOS_POR_CARGAR,
                    'VALIDADO',
                    {},
                    usuario,
                    diferencias.length > 0 ? `Validado parcialmente — ${diferencias.join('; ')}` : 'Validado completo',
                    t
                );
                validados += 1;
            }

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedidos_validados: validados, pedidos_sin_asignar: sinAsignar, lineas_actualizadas: asignaciones.length });
    } catch (error) {
        return responderError(res, error, 'Error al guardar la asignación de cantidades');
    }
}

// POST /pedidoArtesano/enviarRuta { ruta_id, fecha }
// Envía la ruta con clientes: los pedidos VALIDADOS de clientes y los pedidos de tienda pendientes salen en una sola
// transferencia de SAP, con el piloto asignado a la ruta, y se libera el candado. Si SAP la rechaza, nada cambia.
async function enviarRuta(req, res) {
    try {
        await exigirEscrituraPedidosPollo(req);

        const { ruta_id, fecha } = req.body;
        validarRutaYFecha(ruta_id, fecha);

        await exigirCandadoDeRuta(req, ruta_id, fecha);

        const despacho = await DespachoRutaModel.findOne({ where: { ruta_id, fecha } });

        if (!despacho || !despacho.camion_id || !despacho.piloto_id) throw new ErrorPedidoArtesano(400, 'Asigna piloto y camión a esta ruta antes de enviarla');

        const piloto = await resolverPiloto(despacho.piloto_id);
        const usuario = await nombreCortoDelUsuario(req);
        const validados = await PedidoArtesanoModel.findAll({ where: { ruta_id, fecha_requerida: fecha, estado: 'VALIDADO' }, attributes: ['id'] });
        const ids = validados.map(p => p.id);

        if (ids.length === 0) throw new ErrorPedidoArtesano(400, 'No hay pedidos validados para enviar. Calcula el stock y guarda la asignación');

        let documento;

        try {
            documento = await cargarGrupoRuta({ ids, ajustes: {}, versiones: {}, piloto, usuario, req, envioRuta: { fecha } });
        } catch (error) {
            if (error instanceof ErrorSapArtesano) {
                await guardarErrorSap(ids, error.detalle);
                // En las tiendas solo queda el mensaje: siguen validadas para poder reintentar el envío completo.
                await PedidoPosCabeceraModel.update(
                    { sap_error: error.detalle },
                    { where: { tipo_pedido: 'POLLO', ruta_id, fecha_requerida: fecha, sap_docnum: null, estado: 'VALIDADO' } }
                ).catch(e => console.error('[PedidoArtesano] No se pudo guardar el error de SAP en las tiendas:', e.message));
                // Igual con los especiales: guardan el mensaje y siguen validados.
                await marcarErrorEspeciales(ruta_id, fecha, error.detalle, { cambiarEstado: false, usuario });
            }

            throw error;
        }

        const sinValidar = await PedidoArtesanoModel.count({ where: { ruta_id, fecha_requerida: fecha, estado: 'CREADO' } });

        return res.json({ success: true, sap_docnum: documento.DocNum, pedidos_cargados: ids.length, tiendas_enviadas: documento.tiendasEnviadas, pedidos_sin_validar: sinValidar });
    } catch (error) {
        return responderError(res, error, 'Error al enviar la ruta');
    }
}

// POST /pedidoArtesano/cambiarPiloto  { ids: [...], codigo_piloto }
// Cambia el piloto de pedidos EN_TRANSITO; queda en el historial.
async function cambiarPiloto(req, res) {
    try {
        await exigirEscrituraRastro(req);

        const { ids } = req.body;
        validarIds(ids);

        const piloto = await resolverPiloto(req.body.codigo_piloto);
        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            const pedidos = await PedidoArtesanoModel.findAll({ where: { id: { [Op.in]: ids } }, transaction: t, lock: t.LOCK.UPDATE });

            if (pedidos.length !== ids.length) throw new ErrorPedidoArtesano(404, 'Alguno de los pedidos no existe');

            for (const pedido of pedidos) {
                if (pedido.estado !== 'EN_TRANSITO') {
                    throw new ErrorPedidoArtesano(409, `El piloto solo se cambia en pedidos cargados (${pedido.numero_pedido})`);
                }

                const anterior = pedido.nombre_piloto || 'sin piloto';
                const nuevo = piloto.nombre;

                await pedido.update({
                    codigo_piloto: piloto.codigo,
                    nombre_piloto: piloto.nombre,
                    actualizado_en: new Date()
                }, { transaction: t });

                await registrarHistorial(pedido.id, 'EN_TRANSITO', 'EN_TRANSITO', usuario, `Piloto: ${anterior} → ${nuevo}`, t);
            }

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        const actualizados = await Promise.all(ids.map(id => cargarPedido(id)));

        return res.json({ success: true, pedidos: actualizados.map(mapearPedido) });
    } catch (error) {
        return responderError(res, error, 'Error al cambiar el piloto');
    }
}

// POST /pedidoArtesano/sincronizarPilotoRuta { ruta_id, fecha, solo_validar? }
// Después de trasladar el envío de una ruta (nuevo piloto en el transporte de la ruta y fecha), copia ese piloto a los
// pedidos de clientes que van en tránsito, para que le aparezcan al piloto nuevo en la PioApp.
// Igual que con las tiendas, no se permite si algún cliente ya confirmó la entrega. Con solo_validar solo revisa.
async function sincronizarPilotoRuta(req, res) {
    try {
        await exigirEscrituraPedidosPollo(req);

        const { ruta_id, fecha } = req.body;
        validarRutaYFecha(ruta_id, fecha);

        const pedidos = await PedidoArtesanoModel.findAll({ where: { ruta_id, fecha_requerida: fecha, estado: { [Op.in]: ['EN_TRANSITO', 'ENTREGADO'] } } });

        if (pedidos.some(p => p.estado === 'ENTREGADO')) {
            throw new ErrorPedidoArtesano(409, 'Solo se puede trasladar el piloto mientras el envío está en tránsito: ya hay clientes con la entrega confirmada');
        }

        if (req.body.solo_validar === true || pedidos.length === 0) return res.json({ success: true, pedidos_actualizados: 0 });

        const despacho = await DespachoRutaModel.findOne({ where: { ruta_id, fecha } });

        if (!despacho || !despacho.piloto_id) throw new ErrorPedidoArtesano(400, 'La ruta no tiene piloto asignado');

        const piloto = await resolverPiloto(despacho.piloto_id);
        const usuario = await nombreCortoDelUsuario(req);
        const t = await sequelizeInit.sequelize.transaction();

        try {
            for (const pedido of pedidos) {
                if (Number(pedido.codigo_piloto) === piloto.codigo) continue;

                const anterior = pedido.nombre_piloto || 'sin piloto';

                await pedido.update({ codigo_piloto: piloto.codigo, nombre_piloto: piloto.nombre, actualizado_en: new Date() }, { transaction: t });
                await registrarHistorial(pedido.id, 'EN_TRANSITO', 'EN_TRANSITO', usuario, `Piloto: ${anterior} → ${piloto.nombre}`, t);
            }

            await t.commit();
        } catch (error) {
            await t.rollback();
            throw error;
        }

        return res.json({ success: true, pedidos_actualizados: pedidos.length });
    } catch (error) {
        return responderError(res, error, 'Error al sincronizar el piloto de los clientes');
    }
}

// GET /pedidoArtesano/pdf?ids=a,b,c: constancia de envío de pedidos EN_TRANSITO
// (una página por pedido). Se puede reimprimir las veces que haga falta.
async function getPdf(req, res) {
    try {
        await exigirLecturaPedidos(req);

        const ids = String(req.query.ids || '').split(',').map(i => i.trim()).filter(Boolean);
        validarIds(ids);

        const pedidos = (await Promise.all(ids.map(id => cargarPedido(id)))).filter(Boolean);

        if (pedidos.length !== ids.length) throw new ErrorPedidoArtesano(404, 'Alguno de los pedidos no existe');

        const noCargado = pedidos.find(p => !['EN_TRANSITO', 'ENTREGADO'].includes(p.estado));

        if (noCargado) throw new ErrorPedidoArtesano(409, `El pedido ${noCargado.numero_pedido} todavía no se ha cargado`);

        const conCuadro = req.query.cuadro === '1';
        let mapeados = pedidos.map(mapearPedido);

        if (conCuadro) {
            // El cuadro lleva el código de empleado del cliente, que no viaja en el pedido.
            const clientes = await ClienteAvicolaModel.findAll({
                where: { id: { [Op.in]: [...new Set(mapeados.map(p => p.cliente_id))] } },
                attributes: ['id', 'codigo_empleado']
            });
            const codigos = new Map(clientes.map(c => [c.id, c.codigo_empleado]));

            mapeados = mapeados.map(p => ({ ...p, codigo_empleado: codigos.get(p.cliente_id) || null }));
        }

        return await generarPdfEnvios(res, mapeados, 'envio_pollo_artesano.pdf', { conCuadro });
    } catch (error) {
        return responderError(res, error, 'Error al generar el PDF del envío');
    }
}

// Rastro: entrega, evidencia y reporte

// Entrega un pedido EN_TRANSITO: crea la entrega en SAP y lo marca ENTREGADO. Si SAP la rechaza, sigue EN_TRANSITO.
async function entregarPedido(id, usuario, req) {
    const t = await sequelizeInit.sequelize.transaction();

    try {
        const pedido = await PedidoArtesanoModel.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

        if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');

        if (pedido.estado !== 'EN_TRANSITO') {
            throw new ErrorPedidoArtesano(409, `El pedido ${pedido.numero_pedido} no está cargado, no se puede marcar como entregado`);
        }

        const cliente = await ClienteAvicolaModel.findByPk(pedido.cliente_id, { transaction: t });

        if (!cliente || !cliente.card_code) {
            throw new ErrorPedidoArtesano(409, `El cliente ${pedido.cliente_nombre} no tiene cliente SAP (CardCode) asignado`);
        }

        const ruta = await CatalogoRutaPolloModel.findByPk(pedido.ruta_id, { transaction: t });

        if (!ruta) throw new ErrorPedidoArtesano(400, 'La ruta del pedido ya no existe');

        const lineas = await PedidoArtesanoDetalleModel.findAll({
            where: { pedido_id: pedido.id, cantidad_autorizada: { [Op.gt]: 0 } },
            order: [['numero_linea', 'ASC']],
            transaction: t
        });

        if (lineas.length === 0) throw new ErrorPedidoArtesano(409, 'El pedido no tiene cantidades autorizadas para entregar');

        const sinPrecio = lineas.find(l => l.precio_unitario === null || l.precio_unitario === undefined);

        if (sinPrecio) throw new ErrorPedidoArtesano(409, `El producto ${sinPrecio.codigo_producto} no tiene precio guardado en el pedido`);

        const factores = await factoresDeSap(lineas.map(l => l.codigo_producto), ruta.whs_code_destino);

        // Cantidad y precio sin IVA, en unidades de SAP.
        const lineasSap = lineas.map((l) => {
            const factor = factores.get(l.codigo_producto);

            return {
                codigo_producto: l.codigo_producto,
                cantidad: redondear(Number(l.cantidad_autorizada) * factor),
                precio: redondear(Number(l.precio_unitario) / factor / (1 + TASA_IVA))
            };
        });

        let documento;

        try {
            documento = await crearEntregaArtesano({
                cardCode: cliente.card_code,
                whsCode: ruta.whs_code_destino,
                lineas: lineasSap,
                comentarios: `Pollo Artesano ${pedido.numero_pedido} - ${pedido.cliente_nombre}`,
                numAtCard: pedido.numero_pedido
            });
        } catch (error) {
            throw new ErrorSapArtesano(`SAP rechazó la entrega: ${error.message}`);
        }

        await cambiarEstado(
            pedido,
            ['EN_TRANSITO'],
            'ENTREGADO',
            {
                entregado_por: req.user.id_usuario,
                entregado_por_nombre: usuario,
                fecha_entrega: new Date(),
                sap_entrega_docentry: documento.DocEntry,
                sap_entrega_docnum: documento.DocNum,
                sap_error: null,
                sap_error_en: null
            },
            usuario,
            `Entregado al cliente. Entrega SAP ${documento.DocNum}`,
            t
        );

        await t.commit();
    } catch (error) {
        await t.rollback();
        throw error;
    }
}

// POST /pedidoArtesano/entregar { ids }
// Cada pedido se procesa por separado: si SAP rechaza uno, los demás se entregan.
async function entregar(req, res) {
    try {
        await exigirEscrituraRastro(req);

        const { ids } = req.body;
        validarIds(ids);

        const usuario = await nombreCortoDelUsuario(req);
        const existentes = await PedidoArtesanoModel.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'numero_pedido'] });

        if (existentes.length !== ids.length) throw new ErrorPedidoArtesano(404, 'Alguno de los pedidos no existe');

        const numeros = new Map(existentes.map(p => [p.id, p.numero_pedido]));
        const procesados = [];
        const errores = [];

        for (const id of ids) {
            try {
                await entregarPedido(id, usuario, req);
                procesados.push(id);
            } catch (error) {
                const { status, mensaje } = errorDeLote(error, `Pedido ${numeros.get(id)}`);

                if (error instanceof ErrorSapArtesano) await guardarErrorSap([id], error.detalle);

                errores.push({ pedidos: [numeros.get(id)], status, mensaje });
            }
        }

        return await responderLote(res, procesados, errores);
    } catch (error) {
        return responderError(res, error, 'Error al entregar los pedidos');
    }
}

// Recibe la foto (campo "foto") y devuelve un error JSON si el archivo no sirve.
function recibirFoto(req, res, next) {
    upload.single('foto')(req, res, (error) => {
        if (!error) return next();

        const mensaje = error.code === 'LIMIT_FILE_SIZE' ? 'El archivo es demasiado grande' : error.message;

        return res.status(400).json({ error: mensaje || 'Archivo inválido', success: false });
    });
}

function llaveEvidencia(pedidoId, file) {
    const porNombre = path.extname(file.originalname || '').toLowerCase();
    const porTipo = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'application/pdf': '.pdf' }[file.mimetype] || '';

    return `${PREFIJO_EVIDENCIA}/${pedidoId}/${Date.now()}-${crypto.randomBytes(8).toString('hex')}${porNombre || porTipo}`;
}

// POST /pedidoArtesano/subirEvidencia  (multipart: id, foto)
// Adjunta o reemplaza la foto de la hoja firmada de un pedido EN_TRANSITO o ENTREGADO.
async function subirEvidencia(req, res) {
    try {
        await exigirEscrituraRastro(req);

        const { id } = req.body;
        validarId(id);

        if (!req.file) throw new ErrorPedidoArtesano(400, 'Adjunta la foto de la hoja firmada');

        const pedido = await PedidoArtesanoModel.findByPk(id);

        if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');

        if (!['EN_TRANSITO', 'ENTREGADO'].includes(pedido.estado)) {
            throw new ErrorPedidoArtesano(409, 'Solo se adjunta evidencia a pedidos cargados o entregados');
        }

        const bucket = process.env.AWS_BUCKET_NAME;
        const key = llaveEvidencia(id, req.file);
        const usuario = await nombreCortoDelUsuario(req);

        await uploadBufferToS3({ bucket, key, buffer: req.file.buffer, contentType: req.file.mimetype, originalName: req.file.originalname });

        const llaveAnterior = pedido.evidencia_entrega_key;
        const t = await sequelizeInit.sequelize.transaction();

        try {
            await pedido.update({ evidencia_entrega_key: key, actualizado_en: new Date() }, { transaction: t });
            await registrarHistorial(
                id,
                pedido.estado,
                pedido.estado,
                usuario,
                llaveAnterior ? 'Evidencia de entrega reemplazada' : 'Evidencia de entrega adjuntada',
                t
            );
            await t.commit();
        } catch (error) {
            await t.rollback();
            // El archivo ya se subió pero no quedó ligado: se quita para no dejar basura.
            deleteFromS3({ bucket, key }).catch(() => {});
            throw error;
        }

        if (llaveAnterior) deleteFromS3({ bucket, key: llaveAnterior }).catch(() => {});

        return res.json({ success: true, pedido: mapearPedido(await cargarPedido(id)) });
    } catch (error) {
        return responderError(res, error, 'Error al adjuntar la evidencia de entrega');
    }
}

// GET /pedidoArtesano/getEvidencia?id=: URL firmada (válida 1 hora) de la foto.
async function getEvidencia(req, res) {
    try {
        await exigirLecturaPedidos(req);

        const { id } = req.query;
        validarId(id);

        const pedido = await PedidoArtesanoModel.findByPk(id, { attributes: ['id', 'evidencia_entrega_key'] });

        if (!pedido) throw new ErrorPedidoArtesano(404, 'El pedido no existe');
        if (!pedido.evidencia_entrega_key) throw new ErrorPedidoArtesano(404, 'El pedido no tiene evidencia de entrega');

        const url = await getPresignedUrl({
            bucket: process.env.AWS_BUCKET_NAME,
            key: pedido.evidencia_entrega_key,
            expiresInSec: EXPIRA_URL_EVIDENCIA_SEG
        });

        return res.json({ success: true, url });
    } catch (error) {
        return responderError(res, error, 'Error al obtener la evidencia de entrega');
    }
}

// ---------------------------------------------------------------------------
// Reportes de Pedidos de Pollo: detalle por ruta y pedidos en tránsito (PDF o Excel)
// ---------------------------------------------------------------------------

const MAX_DIAS_REPORTE = 31;

function parsearFormatoReporte(valor) {
    const formato = String(valor || 'pdf').trim().toLowerCase();

    if (!['pdf', 'excel'].includes(formato)) throw new ErrorPedidoArtesano(400, "formato debe ser 'pdf' o 'excel'");

    return formato;
}

// "a,b,c" -> ['a','b','c']; vacío -> null (sin filtro). Cada valor debe pasar la validación.
function parsearLista(valor, validar, mensaje) {
    if (valor === undefined || valor === null || String(valor).trim() === '') return null;

    const lista = [...new Set(String(valor).split(',').map(v => v.trim()).filter(Boolean))];

    if (lista.length === 0 || !lista.every(validar)) throw new ErrorPedidoArtesano(400, mensaje);

    return lista;
}

async function viajesDeReporte(pedidos, productosFiltro) {
    let filtrados = pedidos.map(p => p.get({ plain: true }));

    if (productosFiltro) {
        filtrados = filtrados
            .map(p => ({ ...p, detalle: (p.detalle || []).filter(l => productosFiltro.includes(l.codigo_producto)) }))
            .filter(p => p.detalle.length > 0);
    }

    const rutaIds = [...new Set(filtrados.map(p => p.ruta_id).filter(Boolean))];
    const fechas = [...new Set(filtrados.map(p => String(p.fecha_requerida).slice(0, 10)))];

    const [catalogo, despachos] = await Promise.all([
        PedidoArtesanoProductoModel.findAll(),
        rutaIds.length === 0
            ? []
            : DespachoRutaModel.findAll({ where: { ruta_id: { [Op.in]: rutaIds }, fecha: { [Op.in]: fechas } } })
    ]);

    return armarViajes(
        filtrados,
        new Map(catalogo.map(c => [c.codigo_producto, c.get({ plain: true })])),
        new Map(despachos.map(d => [`${d.ruta_id}|${String(d.fecha).slice(0, 10)}`, d.get({ plain: true })]))
    );
}

// GET /pedidoArtesano/generarReporteDetalle?fecha=&fecha_hasta=&estados=&rutas=&productos=&formato=pdf|excel
// Detalle de los pedidos por ruta, de un día o de un rango de fechas requeridas, sin importar el estado salvo que se filtre.
async function generarReporteDetalle(req, res) {
    try {
        await exigirLecturaPedidosPollo(req);

        const { fecha, fecha_hasta: fechaHasta } = req.query;

        if (!REGEX_FECHA.test(String(fecha || ''))) throw new ErrorPedidoArtesano(400, 'La fecha debe tener el formato YYYY-MM-DD');

        const esRango = !!fechaHasta && String(fechaHasta) > fecha;

        if (fechaHasta && !REGEX_FECHA.test(String(fechaHasta))) throw new ErrorPedidoArtesano(400, 'fecha_hasta debe tener el formato YYYY-MM-DD');

        if (esRango && (Date.parse(fechaHasta) - Date.parse(fecha)) / 86400000 + 1 > MAX_DIAS_REPORTE) {
            throw new ErrorPedidoArtesano(400, `El rango no puede pasar de ${MAX_DIAS_REPORTE} días`);
        }

        const formato = parsearFormatoReporte(req.query.formato);
        const estados = parsearLista(req.query.estados, e => ESTADOS.includes(e), `estados debe ser una lista de: ${ESTADOS.join(', ')}`);
        const rutas = parsearLista(req.query.rutas, r => REGEX_UUID.test(r), 'rutas inválidas');
        const productos = parsearLista(req.query.productos, c => /^[A-Za-z0-9_-]{1,50}$/.test(c), 'productos inválidos');
        const muelles = parsearLista(req.query.muelles, m => /^[A-Za-z0-9-]{3,20}$/.test(m), 'muelles inválidos');

        const where = { fecha_requerida: esRango ? { [Op.between]: [fecha, fechaHasta] } : fecha };

        if (estados) where.estado = { [Op.in]: estados };

        // Muelle: las rutas que salen de ese muelle; junto con las rutas elegidas, quedan las que cumplan ambas.
        let rutasPermitidas = rutas;

        if (muelles) {
            const deMuelles = (await CatalogoRutaPolloModel.findAll({ where: { whs_code_origen: { [Op.in]: muelles } }, attributes: ['id'], raw: true })).map(r => r.id);

            rutasPermitidas = rutas ? rutas.filter(r => deMuelles.includes(r)) : deMuelles;
        }

        if (rutasPermitidas) where.ruta_id = { [Op.in]: rutasPermitidas };

        const pedidos = await PedidoArtesanoModel.findAll({
            where,
            include: [{ model: PedidoArtesanoDetalleModel, as: 'detalle' }, INCLUIR_DEPOSITOS],
            order: [['fecha_requerida', 'ASC'], ['nombre_ruta', 'ASC'], ['numero_pedido', 'ASC']],
            limit: LIMITE_EXPORTACION
        });

        const viajes = await viajesDeReporte(pedidos, productos);

        if (viajes.length === 0) throw new ErrorPedidoArtesano(404, 'No hay pedidos para los filtros seleccionados');

        const lineas = [
            esRango ? `Fecha requerida: ${fecha} al ${fechaHasta}` : `Fecha requerida: ${fecha}`,
            estados ? `Estados: ${estados.map(e => ({ CREADO: 'Creado', VALIDADO: 'Validado', EN_TRANSITO: 'En tránsito', ENTREGADO: 'Entregado', RECHAZADO: 'Rechazado', CANCELADO: 'Cancelado' }[e])).join(', ')}` : 'Todos los estados',
            rutas ? `Rutas: ${[...new Set(viajes.map(v => v.nombre_ruta))].join(', ')}` : 'Todas las rutas',
            productos ? `Productos: ${productos.length} seleccionado${productos.length !== 1 ? 's' : ''}` : null
        ];

        return await enviarReporteDetalle(res, {
            formato,
            viajes,
            lineas,
            agruparPorFecha: esRango,
            nombreBase: `pollo_artesano_detalle_${fecha}${esRango ? `_a_${fechaHasta}` : ''}`
        });
    } catch (error) {
        if (res.headersSent) return res.end();

        return responderError(res, error, 'Error al generar el reporte de pedidos');
    }
}

// GET /pedidoArtesano/generarReporteEnTransito?formato=pdf|excel
// Pedidos EN_TRANSITO (enviados a SAP, sin entregar) de cualquier fecha.
async function generarReporteEnTransito(req, res) {
    try {
        await exigirLecturaPedidosPollo(req);

        const formato = parsearFormatoReporte(req.query.formato);

        const pedidos = await PedidoArtesanoModel.findAll({
            where: { estado: 'EN_TRANSITO' },
            include: [{ model: PedidoArtesanoDetalleModel, as: 'detalle' }, INCLUIR_DEPOSITOS],
            order: [['fecha_requerida', 'ASC'], ['nombre_ruta', 'ASC'], ['numero_pedido', 'ASC']],
            limit: LIMITE_EXPORTACION
        });

        if (pedidos.length === 0) throw new ErrorPedidoArtesano(404, 'No hay pedidos en tránsito');

        return await enviarReporteEnTransito(res, { formato, viajes: await viajesDeReporte(pedidos, null) });
    } catch (error) {
        if (res.headersSent) return res.end();

        return responderError(res, error, 'Error al generar el reporte de pedidos en tránsito');
    }
}

module.exports = {
    getProductos,
    getClientesPedidos,
    getPrecios,
    getPedidos,
    buscarClientes,
    crearCliente,
    crearPedido,
    editarPedido,
    cambiarFechaRequerida,
    completarPago,
    registrarDeposito,
    editarDeposito,
    eliminarDeposito,
    getPendientes,
    getStock,
    rechazar,
    getPilotos,
    cargar,
    cambiarPiloto,
    getPdf,
    entregar,
    recibirFoto,
    subirEvidencia,
    getEvidencia,
    exportarPedidos,
    exportarPorCliente,
    cancelar,
    rechazarPedidoRuta,
    getPedidosRuta,
    getResumenRutas,
    getComparativoRuta,
    guardarAsignacionRuta,
    enviarRuta,
    generarReporteDetalle,
    generarReporteEnTransito,
    sincronizarPilotoRuta
};
