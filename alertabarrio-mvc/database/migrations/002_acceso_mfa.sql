ALTER TABLE usuarios
    ADD COLUMN mfa_secreto_cifrado text,
    ADD COLUMN mfa_activada_en timestamptz,
    ADD COLUMN mfa_ultimo_paso bigint NOT NULL DEFAULT -1,
    ADD CONSTRAINT usuarios_mfa_coherente CHECK (
        (mfa_secreto_cifrado IS NULL AND mfa_activada_en IS NULL AND mfa_ultimo_paso = -1)
        OR (mfa_secreto_cifrado IS NOT NULL AND mfa_activada_en IS NOT NULL AND mfa_ultimo_paso >= 0)
    );

-- Las sesiones emitidas antes de exigir MFA no son válidas tras esta migración.
DELETE FROM sesiones;
-- Sin valor por defecto: un emisor antiguo de sesiones no puede marcar MFA
-- involuntariamente al insertar solo los campos de la versión anterior.
ALTER TABLE sesiones ADD COLUMN mfa_verificada_en timestamptz NOT NULL;

CREATE TABLE desafios_mfa (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    usuario_id uuid NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
    proposito text NOT NULL CHECK (proposito IN ('alta', 'verificacion')),
    secreto_cifrado text,
    intentos integer NOT NULL DEFAULT 0 CHECK (intentos >= 0 AND intentos <= 5),
    creada_en timestamptz NOT NULL DEFAULT now(),
    expira_en timestamptz NOT NULL CHECK (expira_en > creada_en),
    CHECK (proposito = 'alta' OR secreto_cifrado IS NULL)
);
CREATE INDEX desafios_mfa_expiracion ON desafios_mfa(expira_en);

CREATE TABLE mfa_recuperacion (
    usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    codigo_hash text NOT NULL CHECK (codigo_hash ~ '^[a-f0-9]{64}$'),
    creado_en timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, codigo_hash)
);
