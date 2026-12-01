-- Bitácora separada del historial de gestión de casos ciudadanos.
-- Runtime recibe solo INSERT mediante los permisos de operación.
CREATE TABLE eventos_seguridad (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ocurrido_en timestamptz NOT NULL DEFAULT now(),
    evento text NOT NULL CHECK (evento IN (
        'login', 'mfa', 'mfa_activada', 'logout', 'acceso_denegado',
        'listado_reportes', 'lectura_reporte', 'gestion_reporte'
    )),
    usuario_id uuid,
    reporte_folio text CHECK (reporte_folio IS NULL OR reporte_folio ~* '^AB-[A-Z0-9-]{1,40}$'),
    resultado text NOT NULL CHECK (resultado IN ('permitido', 'rechazado', 'limitado'))
);

-- Sin FK hacia usuarios/casos: la bitácora no se modifica al dar de baja una
-- cuenta. No se almacenan relatos, nombres, direcciones ni contenido ciudadano.
CREATE INDEX eventos_seguridad_por_fecha ON eventos_seguridad (ocurrido_en DESC, id);
CREATE INDEX eventos_seguridad_por_usuario ON eventos_seguridad (usuario_id, ocurrido_en DESC);
CREATE INDEX eventos_seguridad_por_reporte ON eventos_seguridad (reporte_folio, ocurrido_en DESC);
REVOKE ALL ON TABLE eventos_seguridad FROM PUBLIC;
