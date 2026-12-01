-- ------------------------------------------------------------
-- Grupos de artículos de Core para el catálogo de Pedidos de Insumos
-- (FixedAssetsView). Ejecutar manualmente en la base de Core.
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS logistica.tbl_grupos_articulos_insumos (
    id             SERIAL PRIMARY KEY,
    nombre         VARCHAR(100) NOT NULL,
    activo         BOOLEAN NOT NULL DEFAULT TRUE,
    usuario_crea   VARCHAR(100),
    creado_en      TIMESTAMP NOT NULL DEFAULT NOW(),
    actualizado_en TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Nombre único sin distinguir mayúsculas/espacios ("Limpieza" = " LIMPIEZA ").
CREATE UNIQUE INDEX IF NOT EXISTS ux_grupos_articulos_insumos_nombre
    ON logistica.tbl_grupos_articulos_insumos (UPPER(TRIM(nombre)));

-- codigo_producto como PK: un artículo solo puede estar en un grupo.
CREATE TABLE IF NOT EXISTS logistica.tbl_grupos_articulos_insumos_detalle (
    codigo_producto VARCHAR(30) PRIMARY KEY,
    grupo_id        INTEGER NOT NULL
        REFERENCES logistica.tbl_grupos_articulos_insumos (id),
    descripcion     VARCHAR(200),
    usuario_asigna  VARCHAR(100),
    creado_en       TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_grupos_articulos_insumos_detalle_grupo
    ON logistica.tbl_grupos_articulos_insumos_detalle (grupo_id);

-- Menú de la vista nueva. El permiso por rol se asigna después desde
-- la vista de Permisos de Menú (config.tbl_menu_rol).
-- nombre = clave que HomeView traduce a la vista del frontend.
INSERT INTO config.tbl_menu (nombre, icono, nombre_menu, descripcion, visible, tipo)
VALUES (
    'GruposArticulosInsumosView',
    'Layers',
    'Grupos de Artículos',
    'Grupos adicionales de artículos para el catálogo de Pedidos de Insumos',
    TRUE,
    'WEB'
);
