-- Las bajas conservan las cuentas y sus referencias históricas.
-- El objetivo tampoco tiene FK: la bitácora sobrevive a una eventual operación
-- administrativa de conservación fuera de la aplicación.
ALTER TABLE eventos_seguridad ADD COLUMN objetivo_usuario_id uuid;
ALTER TABLE eventos_seguridad DROP CONSTRAINT eventos_seguridad_evento_check;
ALTER TABLE eventos_seguridad ADD CONSTRAINT eventos_seguridad_evento_check CHECK (evento IN (
    'login', 'mfa', 'mfa_activada', 'logout', 'acceso_denegado',
    'listado_reportes', 'lectura_reporte', 'gestion_reporte',
    'funcionario_creado', 'funcionario_desactivado', 'listado_usuarios', 'consulta_auditoria'
));
CREATE INDEX eventos_seguridad_por_objetivo ON eventos_seguridad (objetivo_usuario_id, ocurrido_en DESC);

-- Se fija el esquema real en las referencias, compatible con los esquemas
-- aislados de prueba. pg_temp no puede sustituir usuarios ni eventos dentro
-- de la función SECURITY DEFINER; el path solo contiene esquemas de sistema.
DO $migracion$
DECLARE
    esquema name := current_schema();
BEGIN
    IF esquema IS NULL OR esquema = 'information_schema' OR esquema LIKE 'pg\_%' ESCAPE '\' THEN
        RAISE EXCEPTION 'Esquema de aplicación no válido para preparar la auditoría.';
    END IF;
    EXECUTE format($definicion$
        CREATE FUNCTION %1$I.admin_auditoria(
            p_actor uuid, p_evento text, p_resultado text,
            p_desde timestamptz, p_hasta timestamptz, p_usuario text,
            p_antes_fecha timestamptz, p_antes_id uuid
        ) RETURNS TABLE (
            id uuid, ocurrido_en timestamptz, evento text, resultado text,
            usuario text, usuario_objetivo text, reporte_folio text
        ) LANGUAGE plpgsql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $funcion$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM %1$I.usuarios u
                WHERE u.id = p_actor AND u.activo AND u.rol = 'admin'
            ) THEN
                RAISE EXCEPTION 'Acceso no autorizado a la auditoría.' USING ERRCODE = '42501';
            END IF;
            IF (p_evento IS NOT NULL AND p_evento NOT IN (
                'login', 'mfa', 'mfa_activada', 'logout', 'acceso_denegado',
                'listado_reportes', 'lectura_reporte', 'gestion_reporte',
                'funcionario_creado', 'funcionario_desactivado', 'listado_usuarios', 'consulta_auditoria'
            )) OR (p_resultado IS NOT NULL AND p_resultado NOT IN ('permitido', 'rechazado', 'limitado'))
            OR (p_usuario IS NOT NULL AND p_usuario !~ '^[a-z0-9][a-z0-9._-]{2,63}$')
            OR (p_desde IS NOT NULL AND NOT isfinite(p_desde))
            OR (p_hasta IS NOT NULL AND NOT isfinite(p_hasta))
            OR (p_desde IS NOT NULL AND p_hasta IS NOT NULL AND p_desde >= p_hasta)
            OR ((p_antes_fecha IS NULL) <> (p_antes_id IS NULL))
            OR (p_antes_fecha IS NOT NULL AND NOT isfinite(p_antes_fecha)) THEN
                RAISE EXCEPTION 'Filtros de auditoría no válidos.' USING ERRCODE = '22023';
            END IF;
            RETURN QUERY
                SELECT e.id, e.ocurrido_en, e.evento, e.resultado,
                       actor.usuario, objetivo.usuario, e.reporte_folio
                FROM %1$I.eventos_seguridad e
                LEFT JOIN %1$I.usuarios actor ON actor.id = e.usuario_id
                LEFT JOIN %1$I.usuarios objetivo ON objetivo.id = e.objetivo_usuario_id
                WHERE (p_evento IS NULL OR e.evento = p_evento)
                  AND (p_resultado IS NULL OR e.resultado = p_resultado)
                  AND (p_desde IS NULL OR e.ocurrido_en >= p_desde)
                  AND (p_hasta IS NULL OR e.ocurrido_en < p_hasta)
                  AND (p_usuario IS NULL OR actor.usuario = p_usuario)
                  AND (p_antes_fecha IS NULL OR (e.ocurrido_en, e.id) < (p_antes_fecha, p_antes_id))
                ORDER BY e.ocurrido_en DESC, e.id DESC LIMIT 51;
        END;
        $funcion$;
    $definicion$, esquema);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.admin_auditoria(uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid) FROM PUBLIC', esquema);
END;
$migracion$;
