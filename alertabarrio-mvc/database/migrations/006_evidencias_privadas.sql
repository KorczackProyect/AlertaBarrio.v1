-- Los metadatos reservan hasta cinco archivos por envío. No se guardan rutas públicas.
ALTER TABLE evidencias ADD COLUMN id_cliente uuid;
ALTER TABLE evidencias ADD COLUMN sha256 text;
ALTER TABLE evidencias ADD CONSTRAINT evidencia_manifiesto_completo CHECK (
  (id_cliente IS NULL AND sha256 IS NULL) OR
  (id_cliente IS NOT NULL AND sha256 IS NOT NULL AND sha256 ~ '^[a-f0-9]{64}$' AND tamano_bytes <= 10485760)
);
CREATE UNIQUE INDEX evidencia_cliente_reporte_idx ON evidencias (reporte_id, id_cliente);

-- Los bytes forman parte del respaldo cifrado de PostgreSQL. Son inmutables para runtime.
CREATE TABLE archivos_evidencia (
  evidencia_id uuid PRIMARY KEY REFERENCES evidencias(id),
  contenido bytea NOT NULL CHECK (octet_length(contenido) > 0 AND octet_length(contenido) <= 10485760),
  creado_en timestamptz NOT NULL DEFAULT now()
);
