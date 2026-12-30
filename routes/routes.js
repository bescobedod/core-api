const express = require('express');
const router = express.Router();
const login = require('../services/login');
const olvidePassword = require('../services/olvidePassword');
const sap = require('../integrations/sap/sapClient');
const menus = require('../controllers/core/menu.controller');
const tiendas = require('../controllers/pdv/tienda.controller');
const empleados = require('../controllers/nomina/empleado.controller');
const tiposPedidoEnvio = require('../controllers/core/pedido_envio.controller');
const cootragua = require('../controllers/nomina/empleadoCootragua.controller');
const pedidos = require('../controllers/core/pedido.controller');
const solicitudes = require('../controllers/core/solicitud_compra.controller.js');
const ordenes = require('../controllers/core/orden_compra.controller.js');
const estrategias = require('../controllers/core/estrategias.controller.js');
const usuarios = require('../controllers/core/usuario.controller.js');
const areas = require('../controllers/core/area.controller.js');
const departamentos = require('../controllers/core/departamento.controller.js');
const empresas = require('../controllers/core/empresa.controller.js');
const camiones = require('../controllers/core/camion.controller.js');
const rutasPollo = require('../controllers/core/ruta_pollo.controller.js');
const rutasInsumos = require('../controllers/core/ruta_insumo.controller.js');
const vales = require('../controllers/core/vales_combustible.controller.js');
const camionesRuta = require('../controllers/core/camion_ruta.controller.js');
const notificacionDestinatarios = require('../controllers/core/notificacion_destinatario.controller.js');
const notificacionContextos = require('../controllers/core/notificacion_contexto.controller.js');
const pilotoClienteSap = require('../controllers/core/piloto_cliente_sap.controller.js');
const roles = require('../controllers/core/rol.controller.js');
const usuarioMuellePollo = require('../controllers/core/usuario_muelle_pollo.controller.js');
const sedeTransporte = require('../controllers/core/sede_transporte.controller.js');
const visitas = require('../controllers/core/visita.controller.js');
const marcajes = require('../controllers/core/marcaje.controller.js');
const active = require('../controllers/core/active_directory.controller.js');
const cupones = require('../controllers/core/cupon.controller.js');
const cuponesSimphony = require('../controllers/core/cupon_symphony.controller.js');
const cuponesProductos = require('../controllers/core/cupon_producto.controller.js');

const pedidoEspecial = require('../controllers/core/pedido_especial.controller.js');
const pedidoArtesano = require('../controllers/core/pedido_artesano.controller.js');
const gruposArticulosInsumos = require('../controllers/core/grupo_articulos_insumos.controller.js');
const auth = require('../middlewares/auth.js');
const upload = require('../middlewares/upload.js');
const rateLimit = require('express-rate-limit');
const { fncBasicAuth } = require('../middlewares/basicAuth.js');
const  cuponMigration  = require('../controllers/core/cupon_migration.controller.js');
const { logApi } = require('../middlewares/log.js');



// Limita cuántas veces se puede llamar el procesamiento de archivo de pedidos
// POS en una ventana de tiempo, ya que es una operación costosa (I/O + varias
// consultas a PDV/Core por cada pedido del archivo).
const limitePedidosPos = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 minutos
    max: 30,                 // 30 archivos por IP en esa ventana
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiadas solicitudes de pedidos POS, intenta más tarde', success: false }
});

//TIENDAS
router.get('/tiendas/getAllTiendas', tiendas.getAllTiendas);
router.get('/tiendas/getTiendasBySupervisor/:codEmpleado', tiendas.getTiendasBySupervisor)

//EMPLEADOS
router.get('/empleados/getAllEmpleados', empleados.getAllEmpleados);
router.get('/empleados/getEmpleadoById/:codEmpleado', empleados.getEmpleadoById);

//EMPLEADOS COOTRAGUA
router.get('/cootragua/getAllEmpleadosCootragua', cootragua.getAllEmpleadosCootragua);

//MENUS
router.get('/menus/getAllMenus', auth, menus.getAllMenus);
router.get('/menus/getPermiso', auth, menus.getPermiso);
router.get('/menus/getAllMenusAdmin', auth, menus.getAllMenusAdmin);
router.post('/menus/crearMenu', auth, menus.crearMenu);
router.put('/menus/actualizarMenu/:id', auth, menus.actualizarMenu);
router.put('/menus/actualizarVisibilidad/:id', auth, menus.actualizarVisibilidadMenu);
router.get('/menus/getRolesDeMenu', auth, menus.getRolesDeMenu);
router.post('/menus/asignarRolAMenu', auth, menus.asignarRolAMenu);
router.put('/menus/actualizarNivelPermiso/:id', auth, menus.actualizarNivelPermiso);
router.delete('/menus/quitarRolDeMenu/:id', auth, menus.quitarRolDeMenu);
router.get('/roles/getAllRoles', auth, roles.getAllRoles);
router.get('/usuario-muelle-pollo/getUsuariosPorMuelle', auth, usuarioMuellePollo.getUsuariosPorMuelle);
router.get('/usuario-muelle-pollo/buscarUsuarios', auth, usuarioMuellePollo.buscarUsuarios);
router.post('/usuario-muelle-pollo/asignarMuelle', auth, usuarioMuellePollo.asignarMuelle);
router.delete('/usuario-muelle-pollo/quitarMuelle/:id_usuario', auth, usuarioMuellePollo.quitarMuelle);

//PEDIDOS ESPECIALES (vendor PE AVICOLA de Simphony)
router.get('/pedidoEspecial/getPedidos', auth, pedidoEspecial.getPedidos);
router.post('/pedidoEspecial/autorizar', auth, pedidoEspecial.autorizar);
router.post('/pedidoEspecial/rechazar', auth, pedidoEspecial.rechazar);
// Integración en la ruta de Pedidos de Pollo (el envío a SAP, el ticket, el
// resumen de ruta y los QRs van con los de Pollo)
router.get('/pedidoEspecial/getPedidosRuta', auth, pedidoEspecial.getPedidosRuta);
router.get('/pedidoEspecial/getPedidosPorDivision', auth, pedidoEspecial.getPedidosPorDivision);
router.get('/pedidoEspecial/getResumenRutas', auth, pedidoEspecial.getResumenRutas);
router.get('/pedidoEspecial/getComparativoRuta', auth, pedidoEspecial.getComparativoRuta);
router.post('/pedidoEspecial/guardarAsignacionRuta', auth, pedidoEspecial.guardarAsignacionRuta);
router.post('/pedidoEspecial/cambiarFecha', auth, pedidoEspecial.cambiarFecha);
router.post('/pedidoEspecial/cancelar', auth, pedidoEspecial.cancelar);
router.get('/pedidoEspecial/generarReporteDetalle', auth, pedidoEspecial.generarReporteDetalle);
router.get('/pedidoEspecial/generarReporteEnTransito', auth, pedidoEspecial.generarReporteEnTransito);

//POLLO ARTESANO
router.get('/pedidoArtesano/getProductos', auth, pedidoArtesano.getProductos);
router.get('/pedidoArtesano/getClientesPedidos', auth, pedidoArtesano.getClientesPedidos);
router.get('/pedidoArtesano/getPrecios', auth, pedidoArtesano.getPrecios);
router.get('/pedidoArtesano/getPedidos', auth, pedidoArtesano.getPedidos);
router.get('/pedidoArtesano/buscarClientes', auth, pedidoArtesano.buscarClientes);
router.post('/pedidoArtesano/crearCliente', auth, pedidoArtesano.crearCliente);
router.post('/pedidoArtesano/crearPedido', auth, pedidoArtesano.crearPedido);
router.post('/pedidoArtesano/editarPedido', auth, pedidoArtesano.editarPedido);
router.post('/pedidoArtesano/completarPago', auth, pedidoArtesano.completarPago);
router.post('/pedidoArtesano/registrarDeposito', auth, pedidoArtesano.registrarDeposito);
router.post('/pedidoArtesano/editarDeposito', auth, pedidoArtesano.editarDeposito);
router.post('/pedidoArtesano/eliminarDeposito', auth, pedidoArtesano.eliminarDeposito);
router.post('/pedidoArtesano/cancelar', auth, pedidoArtesano.cancelar);
router.post('/pedidoArtesano/rechazarPedidoRuta', auth, pedidoArtesano.rechazarPedidoRuta);
router.post('/pedidoArtesano/cambiarFechaRequerida', auth, pedidoArtesano.cambiarFechaRequerida);
router.get('/pedidoArtesano/getPedidosRuta', auth, pedidoArtesano.getPedidosRuta);
router.get('/pedidoArtesano/getResumenRutas', auth, pedidoArtesano.getResumenRutas);
router.get('/pedidoArtesano/getComparativoRuta', auth, pedidoArtesano.getComparativoRuta);
router.post('/pedidoArtesano/guardarAsignacionRuta', auth, pedidoArtesano.guardarAsignacionRuta);
router.post('/pedidoArtesano/enviarRuta', auth, pedidoArtesano.enviarRuta);
router.get('/pedidoArtesano/getPendientes', auth, pedidoArtesano.getPendientes);
router.get('/pedidoArtesano/getStock', auth, pedidoArtesano.getStock);
router.post('/pedidoArtesano/rechazar', auth, pedidoArtesano.rechazar);
router.get('/pedidoArtesano/getPilotos', auth, pedidoArtesano.getPilotos);
router.post('/pedidoArtesano/cargar', auth, pedidoArtesano.cargar);
router.post('/pedidoArtesano/cambiarPiloto', auth, pedidoArtesano.cambiarPiloto);
router.get('/pedidoArtesano/pdf', auth, pedidoArtesano.getPdf);
router.post('/pedidoArtesano/entregar', auth, pedidoArtesano.entregar);
router.post('/pedidoArtesano/subirEvidencia', auth, pedidoArtesano.recibirFoto, pedidoArtesano.subirEvidencia);
router.get('/pedidoArtesano/getEvidencia', auth, pedidoArtesano.getEvidencia);
router.get('/pedidoArtesano/exportarPedidos', auth, pedidoArtesano.exportarPedidos);
router.get('/pedidoArtesano/exportarPorCliente', auth, pedidoArtesano.exportarPorCliente);
router.post('/pedidoArtesano/sincronizarPilotoRuta', auth, pedidoArtesano.sincronizarPilotoRuta);
router.get('/pedidoArtesano/generarReporteDetalle', auth, pedidoArtesano.generarReporteDetalle);
router.get('/pedidoArtesano/generarReporteEnTransito', auth, pedidoArtesano.generarReporteEnTransito);

//SEDES DE PILOTOS Y CAMIONES (POLLO E INSUMOS)
router.get('/sedeTransporte/getAsignacionesSede', auth, sedeTransporte.getAsignacionesSede);
router.get('/sedeTransporte/getMapaSedes', auth, sedeTransporte.getMapaSedes);
router.post('/sedeTransporte/asignarPiloto', auth, sedeTransporte.asignarPiloto);
router.post('/sedeTransporte/quitarPiloto', auth, sedeTransporte.quitarPiloto);
router.post('/sedeTransporte/asignarCamion', auth, sedeTransporte.asignarCamion);
router.post('/sedeTransporte/quitarCamion', auth, sedeTransporte.quitarCamion);
router.post('/sedeTransporte/darDeBajaPiloto', auth, sedeTransporte.darDeBajaPiloto);

//VISITAS A AVICOLAS
router.get('/visita/getUsuarios', auth, visitas.getUsuariosConVisitas);
router.get('/visita/buscarVisitas', auth, visitas.buscarVisitas);
router.get('/visita/getVisita', auth, visitas.getVisita);
router.get('/visita/exportarVisitas', auth, visitas.exportarVisitas);

//MARCAJES
router.get('/marcaje/getUsuarios', auth, marcajes.getUsuariosConMarcajes);
router.get('/marcaje/getZonas', auth, marcajes.getZonas);
router.get('/marcaje/buscarMarcajes', auth, marcajes.buscarMarcajes);
router.get('/marcaje/getMarcaje', auth, marcajes.getMarcaje);
router.get('/marcaje/exportarMarcajes', auth, marcajes.exportarMarcajes);

//PEDIDOS-ENVIOS
router.get('/pedido/getAllTipoPedidoEnvio', tiposPedidoEnvio.getAllTipoPedidoEnvio);

//PEDIDOS
router.get('/pedido/getAllPedidosEncabezado', auth, pedidos.getAllPedidosEncabezado);
router.get('/pedido/getPedidoDetalleByEncabezado/:id_p', auth, pedidos.getPedidoDetalleByEncabezado);
router.get('/pedido/validarYObtenerPedido', auth, pedidos.validarYObtenerPedido)
router.post('/pedido/createPedido', auth, pedidos.createPedido)

//PEDIDOS POS (Oracle Simphony -> SFTP -> middleware -> Core)
// Acepta uno o más archivos .txt en la misma petición (form-data, campo repetible).
router.post('/pedido/subirArchivoPedidoPos', limitePedidosPos, upload.uploadPedidosPos.any(), pedidos.subirYProcesarArchivosPedidoPos)
router.post('/pedido/crearPedidoActivoFijo', auth, pedidos.crearPedidoActivoFijo)
router.post('/pedido/cambiarFechaRequerida', auth, pedidos.cambiarFechaRequeridaPedido)
router.post('/pedido/cancelarPedido', auth, pedidos.cancelarPedido)
router.get('/pedido/buscarPedidosActivoFijo', auth, pedidos.buscarPedidosActivoFijo)
router.get('/pedido/getPedidosPos', auth, pedidos.getPedidosPos)
router.get('/pedido/getPedidosPorDivision', auth, pedidos.getPedidosPorDivision)
router.get('/pedido/getComparativoStockPollo', auth, pedidos.getComparativoStockPollo)
router.get('/pedido/getComparativoStockInsumos', auth, pedidos.getComparativoStockInsumos)
router.post('/pedido/guardarAsignacionCantidades', auth, pedidos.guardarAsignacionCantidades)
router.post('/pedido/enviarTransferenciaPollo', auth, pedidos.enviarTransferenciaPollo)
router.post('/pedido/enviarTransferenciaInsumos', auth, pedidos.enviarTransferenciaInsumos)
router.get('/pedido/generarTicketPollo', auth, pedidos.generarTicketPollo)
router.get('/pedido/generarTicketInsumos', auth, pedidos.generarTicketInsumos)
router.get('/pedido/generarResumenRutaInsumos', auth, pedidos.generarResumenRutaInsumos)
router.get('/pedido/generarResumenRutaPollo', auth, pedidos.generarResumenRutaPollo)
router.get('/pedido/generarQrsRutaPollo', auth, pedidos.generarQrsRutaPollo)
router.get('/pedido/generarQrsRutaInsumos', auth, pedidos.generarQrsRutaInsumos)
router.get('/pedido/getProductosReporte', auth, pedidos.getProductosReporte)
router.get('/pedido/generarReporteDetallePollo', auth, pedidos.generarReporteDetallePollo)
router.get('/pedido/generarReporteDetalleInsumos', auth, pedidos.generarReporteDetalleInsumos)
router.get('/pedido/generarReporteEnTransitoPollo', auth, pedidos.generarReporteEnTransitoPollo)
router.get('/pedido/generarReporteEnTransitoInsumos', auth, pedidos.generarReporteEnTransitoInsumos)
router.get('/pedido/getAsignacionesTransporte', auth, pedidos.getAsignacionesTransporte)
router.post('/pedido/asignarTransporte', auth, pedidos.asignarTransporte)
router.post('/pedido/trasladarPiloto', auth, pedidos.trasladarPiloto)
router.post('/pedido/firmarTicketPollo', auth, pedidos.firmarTicketPollo)
router.post('/pedido/firmarTicketInsumos', auth, pedidos.firmarTicketInsumos)

//LOGIN
router.post('/login', login.login);
router.post('/validateLogin/:email', login.validateLogin);
router.post('/olvidePassword', olvidePassword.olvidePassword);

//SAP
// router.post('/loginSAP', sap.loginSAP);
// router.get('/sap/productosAgrupados', sap.productosAgrupados);
// router.get('/sap/obtenerGruposArticulos', sap.obtenerGruposArticulos);
// router.get('/sap/obtenerProductosPorGrupo', sap.obtenerProductosPorGrupo);
router.post('/sap/verificarArticulosSAP', auth, sap.verificarArticulosSAP);
router.get('/sap/buscarProductosPorNombre', auth, sap.buscarProductosPorNombre);
router.get('/sap/buscarActivosFijos', auth, sap.buscarActivosFijos);
router.get('/sap/listarActivosFijos', auth, sap.listarActivosFijos);
router.get('/sap/getProveedores', auth, sap.getProveedores);

//SOLICITUDES COMPRA
router.post('/solicitud/createSolicitudCompra',
    auth,
    upload.upload.any(),
    solicitudes.createSolicitudCompra);
router.get('/solicitud/getSolicitudCompraAF', auth, solicitudes.getSolicitudCompraAF);
router.get('/solicitud/getArticulosBySolicitud/:id_solicitud', auth, solicitudes.getArticulosBySolicitud);
router.post('/solicitud/updateArticulosCodes', auth, solicitudes.updateArticulosCodes);
router.get('/solicitud/getSolicitudesCompraByUser', auth, solicitudes.getSolicitudesCompraByUser);
router.get('/solicitud/getSolicitudesCompra', auth, solicitudes.getSolicitudesCompra);
router.get('/solicitud/getAprobacionSolicitud/:id_solicitud', auth, solicitudes.getAprobacionSolicitud);
router.get('/solicitud/getSolicitudCompra/:id_solicitud', auth, solicitudes.getSolicitudCompra);

//ORDENES COMPRA
router.post('/orden/createOrdenCompra',
    auth,
    upload.uploadDocumentos.any(),
    ordenes.createOrdenCompra);
router.get('/orden/getOrdenesCompraByUser', auth, ordenes.getOrdenesCompraByUser);
router.get('/orden/getOrdenesCompra', auth, ordenes.getOrdenesCompra);
router.get('/orden/getAprobacionOrden/:id_orden', auth, ordenes.getAprobacionOrden);
router.get('/orden/getOrdenCompraDetalle/:id_orden', auth, ordenes.getOrdenCompraDetalle);

//ESTRATEGIAS
router.get('/estrategia/getEstrategias', auth, estrategias.getEstrategias);
router.get('/estrategia/getMatrizAprobacion/:id_estrategia', auth, estrategias.getMatrizAprobacion);
router.put('/estrategia/deleteNivelMatrizSolicitud', auth, estrategias.deleteNivelMatrizSolicitud);
router.put('/estrategia/updateEstrategiaAdquisicion', auth, estrategias.updateEstrategiaAdquisicion);
router.post('/estrategia/createEstrategiaByArea/:area', auth, estrategias.createEstrategiaByArea);
router.post('/estrategia/createMatrizAprobacionSolicitud', auth, estrategias.createMatrizAprobacionSolicitud);
router.post('/estrategia/createMatrizAprobacionOrden', auth, estrategias.createMatrizAprobacionOrden);
router.get('/estrategia/getJefeInmediatoByEstrategia/:id_estrategia', auth, estrategias.getJefeInmediatoByEstrategia);

//USUARIOS
router.get('/usuario/getUsersByDepartamento/:id_matriz', auth, usuarios.getUsersByDepartamento);
router.get('/usuario/getUsersByDepartamento2/:departamento_id', auth, usuarios.getUsersByDepartamento2);
router.get('/usuario/searchUsers', auth, usuarios.searchUsers);
router.put('/usuario/updateUser', auth, usuarios.updateUser);
router.get('/usuario/getUsersByRol', auth, usuarios.getUsersByRol);
router.get('/usuario/getMiDivision', auth, usuarios.getMiDivision);

//DEPARTAMENTO
router.get('/departamento/getDepartamentos', auth, departamentos.getDepartamentos);
router.post('/departamento/createDepartamento', auth, departamentos.createDepartamento);
router.post('/departamento/updateDepartamento/:id_d', auth, departamentos.updateDepartamento);

//AREA
router.get('/area/getAreasByDepartamento', auth, areas.getAreasByDepartamento);
router.get('/area/getAreasYEmpleadosByDepartamento/:departamento_id', auth, areas.getAreasYEmpleadosByDepartamento);

//EMPRESA
router.get('/empresa/getEmpresasActivas', auth, empresas.getEmpresasActivas);

//CAMION
router.get('/camion/getInspecciones', auth, camiones.getInspecciones);
router.get('/camion/getAllCamiones', auth, camiones.getAllCamiones);
router.post('/camion/crearCamion', auth, camiones.crearCamion);
router.post('/camion/actualizarCamion', auth, camiones.actualizarCamion);

//RUTAS DE POLLO (maestro de rutas + asignación de tiendas)
router.get('/rutaPollo/getRutas', auth, rutasPollo.getRutasPollo);
router.post('/rutaPollo/crearRuta', auth, rutasPollo.crearRutaPollo);
router.put('/rutaPollo/actualizarRuta', auth, rutasPollo.actualizarRutaPollo);
router.get('/rutaPollo/buscarTiendasPdv', auth, rutasPollo.buscarTiendasPdv);
router.get('/rutaPollo/getTiendasDeRuta/:ruta_id', auth, rutasPollo.getTiendasDeRuta);
router.post('/rutaPollo/asignarTiendaRuta', auth, rutasPollo.asignarTiendaRutaPollo);
router.post('/rutaPollo/quitarTiendaDeRuta', auth, rutasPollo.quitarTiendaDeRutaPollo);
router.get('/rutaPollo/getMuelleUsuario', auth, rutasPollo.getMuelleUsuario);
router.get('/rutaPollo/getCandadoActivo', auth, rutasPollo.getCandadoActivo);
router.post('/rutaPollo/tomarCandado', auth, rutasPollo.tomarCandado);
router.post('/rutaPollo/liberarCandado', auth, rutasPollo.liberarCandado);

//RUTAS DE INSUMOS (maestro de rutas + asignación de tiendas + candado global)
router.get('/rutaInsumos/getRutas', auth, rutasInsumos.getRutasInsumos);
router.post('/rutaInsumos/crearRuta', auth, rutasInsumos.crearRutaInsumos);
router.put('/rutaInsumos/actualizarRuta', auth, rutasInsumos.actualizarRutaInsumos);
router.get('/rutaInsumos/buscarTiendasPdv', auth, rutasInsumos.buscarTiendasPdv);
router.get('/rutaInsumos/getTiendasDeRuta/:ruta_id', auth, rutasInsumos.getTiendasDeRuta);
router.post('/rutaInsumos/asignarTiendaRuta', auth, rutasInsumos.asignarTiendaRutaInsumos);
router.post('/rutaInsumos/quitarTiendaDeRuta', auth, rutasInsumos.quitarTiendaDeRutaInsumos);
router.get('/rutaInsumos/getCandadoActivo', auth, rutasInsumos.getCandadoActivoInsumos);
router.post('/rutaInsumos/tomarCandado', auth, rutasInsumos.tomarCandadoInsumos);
router.post('/rutaInsumos/liberarCandado', auth, rutasInsumos.liberarCandadoInsumos);

//VALES DE COMBUSTIBLE
router.get('/vale/getValesCombustible', auth, vales.getValesCombustible)

//CAMIONES EN RUTA
router.get('/camionesRuta/getRutasActivas', auth, camionesRuta.getRutasActivas);
router.get('/camionesRuta/getInventarioCamion', auth, camionesRuta.getInventarioCamion);
router.get('/camionesRuta/getDetalleTiendas', auth, camionesRuta.getDetalleTiendas);
router.get('/camionesRuta/getBodegasCuartoFrio', auth, camionesRuta.getBodegasCuartoFrio);
router.post('/camionesRuta/trasladarACuartoFrio', auth, camionesRuta.trasladarACuartoFrio);
router.get('/camionesRuta/getTrasladosCuartoFrio', auth, camionesRuta.getTrasladosCuartoFrio);
router.post('/camionesRuta/entregarProducto', auth, camionesRuta.entregarProducto);
router.get('/camionesRuta/getEntregasProducto', auth, camionesRuta.getEntregasProducto);

//DESTINATARIOS DE NOTIFICACIONES
router.get('/notificaciones/getDestinatarios', auth, notificacionDestinatarios.getDestinatarios);
router.post('/notificaciones/crearDestinatario', auth, notificacionDestinatarios.crearDestinatario);
router.put('/notificaciones/actualizarDestinatario/:id', auth, notificacionDestinatarios.actualizarDestinatario);
router.delete('/notificaciones/eliminarDestinatario/:id', auth, notificacionDestinatarios.eliminarDestinatario);

// Grupos de artículos de Core para el catálogo de Pedidos de Insumos
router.get('/gruposArticulosInsumos/getGrupos', auth, gruposArticulosInsumos.getGrupos);
router.post('/gruposArticulosInsumos/crearGrupo', auth, gruposArticulosInsumos.crearGrupo);
router.put('/gruposArticulosInsumos/actualizarGrupo/:id', auth, gruposArticulosInsumos.actualizarGrupo);
router.get('/gruposArticulosInsumos/buscarArticuloSap', auth, gruposArticulosInsumos.buscarArticuloSap);
router.post('/gruposArticulosInsumos/:id/articulos', auth, gruposArticulosInsumos.asignarArticulo);
router.delete('/gruposArticulosInsumos/:id/articulos/:codigo', auth, gruposArticulosInsumos.quitarArticulo);
router.get('/notificaciones/getContextos', auth, notificacionContextos.getContextos);
router.post('/notificaciones/crearContexto', auth, notificacionContextos.crearContexto);

//PILOTO - CLIENTE SAP
router.get('/pilotoClienteSap/getPilotos', auth, pilotoClienteSap.getPilotos);
router.post('/pilotoClienteSap/asignarClienteSap', auth, pilotoClienteSap.asignarClienteSap);
router.get('/pilotoClienteSap/buscarClientes', auth, pilotoClienteSap.buscarClientes);


//ACTIVE DIRECTORY
router.get('/actived/users',auth,active.getUsers)
router.get('/actived/manager',auth,active.getManager)
router.get('/actived/employees/:user',auth,active.getEmployees)
//Cupones genesis
router.get('/cupones/search',fncBasicAuth,logApi,cupones.getCuponesExternal);
router.get('/cupones/external/productos',fncBasicAuth,logApi,cuponesProductos.getCuponesProductos);
router.post('/cupones/external',fncBasicAuth,logApi,cupones.createExternalCupon);
router.put('/cupones/external/:id/api-token',fncBasicAuth,logApi,cupones.assignApiToken);

//CUPONES
router.get('/cupones',auth,cupones.getCupones);
router.post('/cupones',auth,cupones.createCupon);
router.put('/cupones/:id',auth, cupones.updateCupon);
router.get('/cupones/aprobador', auth,cupones.getJefeInmediato);
router.get('/cupones/area', auth,cupones.getAreaCupon);
router.get('/cupones/all',auth,cupones.getAllCupones);
router.get('/cupones/productos',auth,cuponesProductos.getCuponesProductos);
router.get('/cupones/productos/:id',auth,cuponesProductos.getCuponProductoById);
router.post('/cupones/productos',auth,cuponesProductos.createCuponProducto);
router.put('/cupones/productos/:id',auth,cuponesProductos.updateCuponProducto);
router.delete('/cupones/productos/:id',auth,cuponesProductos.deleteCuponProducto);
router.delete('/cupones/productos/:id/definitivo',auth,cuponesProductos.destroyCuponProducto);
router.get('/cupones/wallet/:id',auth, cupones.getRedirectUrl);
router.get('/cupones/wallet/:id/:verificador', cupones.getUrlWallet);
router.get('/cupones/:id/historial', auth,cupones.getHistorialCupon);
//CUPONES APP
router.post('/cupones/cumple',fncBasicAuth,cupones.createCuponBirthday);
router.get('/cupones/:id',fncBasicAuth, cupones.getCuponById);



//NOTIFICACIONES EMAIL
router.get('/cupones/aprobar/:token', cupones.revisarPorToken);
router.get('/cupones/denegar/:token', cupones.revisarPorToken);
router.get('/cupones/descargar/:token', cupones.descargarCsv);
router.get('/cupones/pdf/:token', cupones.descargarPdf);
//CUPONES SIMPHONY
router.post('/cupones/simphony',fncBasicAuth,logApi,cuponesSimphony.consultarCuponMonto);
router.put('/cupones/simphony/canjear',fncBasicAuth, logApi, cuponesSimphony.canjearCupon);
//Migracion
router.get('/vales-comida', cuponMigration.getVale);








module.exports = router