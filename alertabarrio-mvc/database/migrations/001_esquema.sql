CREATE TABLE municipalidades (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo text NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]+$'),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    comuna text NOT NULL CHECK (btrim(comuna) <> ''),
    activa boolean NOT NULL DEFAULT true,
    creada_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sectores (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    municipalidad_id uuid NOT NULL REFERENCES municipalidades(id),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    activo boolean NOT NULL DEFAULT true,
    UNIQUE (municipalidad_id, id)
);

CREATE UNIQUE INDEX sectores_nombre_en_municipalidad_unico
    ON sectores (municipalidad_id, lower(btrim(nombre)));

CREATE TABLE usuarios (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario text NOT NULL UNIQUE CHECK (
        usuario <> '' AND usuario = lower(btrim(usuario))
    ),
    password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
    rol text NOT NULL,
    municipalidad_id uuid REFERENCES municipalidades(id),
    activo boolean NOT NULL DEFAULT true,
    creado_en timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT usuarios_rol_y_municipalidad CHECK (
        (rol = 'admin' AND municipalidad_id IS NULL)
        OR (rol = 'muni' AND municipalidad_id IS NOT NULL)
    )
);

CREATE INDEX usuarios_por_municipalidad ON usuarios (municipalidad_id);

CREATE TABLE sesiones (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    creada_en timestamptz NOT NULL DEFAULT now(),
    expira_en timestamptz NOT NULL CHECK (expira_en > creada_en)
);

CREATE INDEX sesiones_por_usuario ON sesiones (usuario_id);
CREATE INDEX sesiones_por_expiracion ON sesiones (expira_en);

CREATE TABLE tipos_incidencia (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo text NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]+$'),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    destacado_visual boolean NOT NULL DEFAULT false,
    activo boolean NOT NULL DEFAULT true
);

CREATE TABLE estados_reporte (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo text NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]+$'),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    orden_visual integer NOT NULL UNIQUE CHECK (orden_visual > 0)
);

INSERT INTO tipos_incidencia (codigo, nombre, destacado_visual)
VALUES
    ('robo', 'Robo', false),
    ('asalto', 'Asalto', false),
    ('actividad_sospechosa', 'Actividad sospechosa', false),
    ('vandalismo', 'Vandalismo', false),
    ('vif', 'VIF — Violencia intrafamiliar', true);

INSERT INTO estados_reporte (codigo, nombre, orden_visual)
VALUES
    ('nuevo', 'Nuevo', 1),
    ('abierto', 'Abierto', 2),
    ('en_curso', 'En curso', 3),
    ('cerrado', 'Cerrado', 4),
    ('no_concluido', 'No concluido', 5);

CREATE TABLE reportes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    folio text NOT NULL UNIQUE DEFAULT (
        'AB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
    ) CHECK (btrim(folio) <> ''),
    municipalidad_id uuid NOT NULL REFERENCES municipalidades(id),
    sector_id uuid,
    tipo_incidencia_id uuid NOT NULL REFERENCES tipos_incidencia(id),
    estado_id uuid NOT NULL REFERENCES estados_reporte(id),
    direccion_referencia text,
    observaciones text,
    latitud double precision,
    longitud double precision,
    precision_gps_m double precision,
    recibido_en timestamptz NOT NULL DEFAULT now(),
    actualizado_en timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT reporte_sector_misma_municipalidad
        FOREIGN KEY (municipalidad_id, sector_id) REFERENCES sectores (municipalidad_id, id),
    CONSTRAINT reporte_coordenadas_validas CHECK (
        (latitud IS NULL AND longitud IS NULL)
        OR (latitud IS NOT NULL AND longitud IS NOT NULL
            AND latitud BETWEEN -90 AND 90 AND longitud BETWEEN -180 AND 180)
    ),
    CONSTRAINT reporte_precision_valida CHECK (
        precision_gps_m IS NULL OR (latitud IS NOT NULL
            AND precision_gps_m > 0 AND precision_gps_m < 'Infinity'::double precision)
    ),
    CONSTRAINT reporte_tiene_ubicacion CHECK (
        nullif(btrim(direccion_referencia), '') IS NOT NULL OR latitud IS NOT NULL
    ),
    CONSTRAINT reporte_fechas_coherentes CHECK (actualizado_en >= recibido_en)
);

CREATE INDEX reportes_por_municipalidad_y_fecha ON reportes (municipalidad_id, recibido_en DESC, id);
CREATE INDEX reportes_por_sector ON reportes (municipalidad_id, sector_id);

CREATE TABLE evidencias (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporte_id uuid NOT NULL REFERENCES reportes(id),
    nombre_original text NOT NULL CHECK (btrim(nombre_original) <> ''),
    referencia_almacenamiento text NOT NULL UNIQUE CHECK (btrim(referencia_almacenamiento) <> ''),
    tipo_mime text NOT NULL CHECK (btrim(tipo_mime) <> ''),
    tamano_bytes bigint NOT NULL CHECK (tamano_bytes > 0),
    creada_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX evidencias_por_reporte ON evidencias (reporte_id);

CREATE TABLE notas_internas (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporte_id uuid NOT NULL REFERENCES reportes(id),
    usuario_id uuid NOT NULL REFERENCES usuarios(id),
    texto text NOT NULL CHECK (btrim(texto) <> ''),
    creada_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notas_por_reporte_y_fecha ON notas_internas (reporte_id, creada_en, id);

CREATE TABLE historial (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporte_id uuid NOT NULL REFERENCES reportes(id),
    usuario_id uuid REFERENCES usuarios(id),
    actor_tipo text NOT NULL,
    accion text NOT NULL CHECK (btrim(accion) <> ''),
    estado_anterior_id uuid REFERENCES estados_reporte(id),
    estado_nuevo_id uuid REFERENCES estados_reporte(id),
    detalle text,
    creado_en timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT historial_autoria_valida CHECK (
        (actor_tipo = 'usuario' AND usuario_id IS NOT NULL)
        OR (actor_tipo IN ('envio_anonimo', 'sistema') AND usuario_id IS NULL)
    )
);

CREATE INDEX historial_por_reporte_y_fecha ON historial (reporte_id, creado_en, id);
