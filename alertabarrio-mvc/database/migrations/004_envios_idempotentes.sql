-- Claves anónimas de alta entropía: solo se almacenan sus hashes.
-- Los reportes antiguos conservan ambos campos en NULL.
ALTER TABLE reportes
    ADD COLUMN clave_envio_hash text,
    ADD COLUMN huella_envio text,
    ADD CONSTRAINT reportes_clave_envio_unica UNIQUE (clave_envio_hash),
    ADD CONSTRAINT reportes_huellas_validas CHECK (
        (clave_envio_hash IS NULL AND huella_envio IS NULL)
        OR (clave_envio_hash IS NOT NULL AND huella_envio IS NOT NULL
            AND clave_envio_hash ~ '^[a-f0-9]{64}$'
            AND huella_envio ~ '^[a-f0-9]{64}$')
    );
