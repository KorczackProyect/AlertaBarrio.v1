-- Solo conserva metadatos de la operación, nunca el texto de una nota duplicado.
CREATE TABLE gestiones_idempotentes (
    usuario_id uuid NOT NULL REFERENCES usuarios(id),
    clave_hash text NOT NULL CHECK (clave_hash ~ '^[a-f0-9]{64}$'),
    reporte_id uuid NOT NULL REFERENCES reportes(id),
    huella_hash text NOT NULL CHECK (huella_hash ~ '^[a-f0-9]{64}$'),
    creado_en timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, clave_hash)
);

CREATE INDEX gestiones_idempotentes_por_reporte ON gestiones_idempotentes (reporte_id);
