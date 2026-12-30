const { Op } = require('sequelize');
const CuponesProductos = require('../../models/pioapp/tbl_cupones_productos.model.js');

// GET - Listar productos (page, limit, search, status)
async function getCuponesProductos(req, res) {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
        const { search, status } = req.query;

        const where = {};

        if (search?.trim()) {
            const filtro = { [Op.iLike]: `%${search.trim()}%` };
            where[Op.or] = [{ item_code: filtro }, { item_name: filtro }];
        }

        if (status) where.status = status === 'true';

        const { rows, count } = await CuponesProductos.findAndCountAll({
            where,
            order: [['item_name', 'ASC'], ['id', 'ASC']],
            limit,
            offset: (page - 1) * limit
        });

        return res.status(200).json({
            success: true,
            total: count,
            page,
            limit,
            totalPages: Math.ceil(count / limit),
            data: rows
        });
    } catch (err) {
        console.error('Error al buscar productos de cupones:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// GET - Obtener un producto por ID
async function getCuponProductoById(req, res) {
    try {
        const producto = await CuponesProductos.findByPk(req.params.id);

        if (!producto) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado' });
        }

        return res.status(200).json({ success: true, data: producto });
    } catch (err) {
        console.error('Error al buscar producto de cupones:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// POST - Crear un producto
async function createCuponProducto(req, res) {
    try {
        const { item_code, item_name, description, price, image, status } = req.body ?? {};

        if (!item_code || !item_name || price == null || price === '') {
            return res.status(400).json({
                success: false,
                message: 'item_code, item_name y price son obligatorios'
            });
        }

        if (!(Number(price) >= 0)) {
            return res.status(400).json({
                success: false,
                message: 'El precio debe ser un número mayor o igual a 0'
            });
        }

        // El modelo tiene timestamps: false, así que las fechas se asignan aquí
        const ahora = new Date();
        const producto = await CuponesProductos.create({
            item_code,
            item_name,
            description,
            price,
            image,
            status,
            created_at: ahora,
            updated_at: ahora
        });

        return res.status(201).json({
            success: true,
            message: 'Producto creado correctamente',
            data: producto
        });
    } catch (err) {
        if (err.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ success: false, message: 'Ya existe un producto con ese item_code' });
        }

        console.error('Error al crear producto de cupones:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// PUT - Actualizar un producto (los campos no enviados conservan su valor)
async function updateCuponProducto(req, res) {
    try {
        const producto = await CuponesProductos.findByPk(req.params.id);

        if (!producto) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado' });
        }

        const {
            item_code = producto.item_code,
            item_name = producto.item_name,
            description = producto.description,
            price = producto.price,
            image = producto.image,
            status = producto.status
        } = req.body ?? {};

        if (!item_code || !item_name || price === null || price === '') {
            return res.status(400).json({
                success: false,
                message: 'item_code, item_name y price no pueden estar vacíos'
            });
        }

        if (!(Number(price) >= 0)) {
            return res.status(400).json({
                success: false,
                message: 'El precio debe ser un número mayor o igual a 0'
            });
        }

        await producto.update({
            item_code,
            item_name,
            description,
            price,
            image,
            status,
            updated_at: new Date()
        });

        return res.status(200).json({
            success: true,
            message: 'Producto actualizado correctamente',
            data: producto
        });
    } catch (err) {
        if (err.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ success: false, message: 'Ya existe un producto con ese item_code' });
        }

        console.error('Error al actualizar producto de cupones:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// DELETE - Desactivar un producto (borrado lógico: status = false)
async function deleteCuponProducto(req, res) {
    try {
        const producto = await CuponesProductos.findByPk(req.params.id);

        if (!producto) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado' });
        }

        await producto.update({ status: false, updated_at: new Date() });

        return res.status(200).json({
            success: true,
            message: 'Producto desactivado correctamente'
        });
    } catch (err) {
        console.error('Error al desactivar producto de cupones:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

// DELETE - Eliminar un producto definitivamente (borra la fila)
async function destroyCuponProducto(req, res) {
    try {
        const eliminados = await CuponesProductos.destroy({ where: { id: req.params.id } });

        if (!eliminados) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado' });
        }

        return res.status(200).json({
            success: true,
            message: 'Producto eliminado correctamente'
        });
    } catch (err) {
        if (err.name === 'SequelizeForeignKeyConstraintError') {
            return res.status(409).json({
                success: false,
                message: 'No se puede eliminar el producto porque está en uso'
            });
        }

        console.error('Error al eliminar producto de cupones:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

module.exports = {
    destroyCuponProducto,
    getCuponesProductos,
    getCuponProductoById,
    createCuponProducto,
    updateCuponProducto,
    deleteCuponProducto
};
