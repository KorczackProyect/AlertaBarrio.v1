-- Sólo para una base de desarrollo. No contiene datos de incidencias reales ni cuentas.
INSERT INTO municipalidades (codigo, nombre, comuna)
VALUES ('yungay', 'Municipalidad de Yungay', 'Yungay')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sectores (municipalidad_id, nombre)
SELECT m.id, ejemplo.nombre
FROM municipalidades m
CROSS JOIN (VALUES ('Sector de prueba A (ficticio)'), ('Sector de prueba B (ficticio)')) AS ejemplo(nombre)
WHERE m.codigo = 'yungay'
ON CONFLICT (municipalidad_id, (lower(btrim(nombre)))) DO NOTHING;

-- Sólo los reportes insertados en esta ejecución reciben un evento de historial.
WITH reportes_insertados AS (
    INSERT INTO reportes (
        folio, municipalidad_id, sector_id, tipo_incidencia_id, estado_id, direccion_referencia, observaciones
    )
    SELECT ejemplo.folio, m.id, sec.id, tipo.id, estado.id,
           ejemplo.direccion, 'Datos ficticios para validar Alerta Barrio; no corresponde a una incidencia real.'
    FROM (VALUES
        ('AB-DEMO-001', 'Sector de prueba A (ficticio)', 'robo', 'Referencia de prueba A (ficticia)'),
        ('AB-DEMO-002', 'Sector de prueba B (ficticio)', 'vif', 'Referencia de prueba B (ficticia)')
    ) AS ejemplo(folio, sector, codigo_tipo, direccion)
    JOIN municipalidades m ON m.codigo = 'yungay'
    JOIN sectores sec ON sec.municipalidad_id = m.id AND sec.nombre = ejemplo.sector
    JOIN tipos_incidencia tipo ON tipo.codigo = ejemplo.codigo_tipo
    JOIN estados_reporte estado ON estado.codigo = 'nuevo'
    ON CONFLICT (folio) DO NOTHING
    RETURNING id, estado_id, recibido_en
)
INSERT INTO historial (reporte_id, actor_tipo, accion, estado_nuevo_id, creado_en)
SELECT id, 'envio_anonimo', 'recibido', estado_id, recibido_en
FROM reportes_insertados;
