'use strict';

function validateRuntimeEnvironment(env) {
  if (['MIGRATION_DATABASE_URL', 'DB_BOOTSTRAP_URL', 'DB_OWNER_PASSWORD', 'DB_RUNTIME_PASSWORD',
    'DB_BACKUP_PASSWORD', 'BACKUP_DATABASE_URL', 'RESTORE_DATABASE_URL', 'BACKUP_ENCRYPTION_KEY',
    'SEED_ADMIN_PASSWORD', 'SEED_MUNI_PASSWORD']
    .some(name => Boolean(env[name]))) {
    throw new Error('No cargues credenciales administrativas o de respaldo en el servidor. Usa archivos de configuración separados.');
  }
  const host = env.HOST || '127.0.0.1';
  const trustedLocalProxy = env.TRUST_PROXY === 'loopback';
  if (env.TRUST_PROXY && !trustedLocalProxy) throw new Error('TRUST_PROXY solo admite loopback en esta configuración.');
  let origin;
  if (env.PUBLIC_ORIGIN) {
    try { origin = new URL(env.PUBLIC_ORIGIN); } catch { throw new Error('PUBLIC_ORIGIN no es una URL válida.'); }
    if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password ||
      origin.search || origin.hash || origin.pathname !== '/') throw new Error('PUBLIC_ORIGIN debe ser solo un origen HTTP o HTTPS.');
  }
  if (trustedLocalProxy && (!['127.0.0.1', '::1'].includes(host) || origin?.protocol !== 'https:')) {
    throw new Error('El proxy local requiere HOST de loopback y PUBLIC_ORIGIN HTTPS.');
  }
  return { trustedLocalProxy };
}

async function assertRuntimeRole(pool, expectedRole = 'alertabarrio_runtime') {
  const { rows } = await pool.query(`
    SELECT current_user AS nombre, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolbypassrls, r.rolreplication,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member = r.oid) AS miembro,
      has_schema_privilege(current_user, 'public', 'CREATE') AS crea,
      has_table_privilege(current_user, 'reportes', 'DELETE') AS borra,
      has_any_column_privilege(current_user, 'eventos_seguridad', 'SELECT') AS lee_audit,
      has_any_column_privilege(current_user, 'eventos_seguridad', 'UPDATE') AS altera_audit,
      has_table_privilege(current_user, 'eventos_seguridad', 'DELETE,TRUNCATE') AS borra_audit,
      (has_any_column_privilege(current_user, 'gestiones_idempotentes', 'UPDATE')
       OR has_table_privilege(current_user, 'gestiones_idempotentes', 'DELETE')
       OR has_table_privilege(current_user, 'gestiones_idempotentes', 'TRUNCATE')) AS altera_gestiones,
      (has_table_privilege(current_user, 'gestiones_idempotentes', 'SELECT')
       AND has_table_privilege(current_user, 'gestiones_idempotentes', 'INSERT')) AS usa_gestiones,
      (has_any_column_privilege(current_user, 'evidencias', 'UPDATE')
       OR has_any_column_privilege(current_user, 'archivos_evidencia', 'UPDATE')
       OR has_table_privilege(current_user, 'evidencias', 'DELETE,TRUNCATE')
       OR has_table_privilege(current_user, 'archivos_evidencia', 'DELETE,TRUNCATE')) AS altera_evidencias,
      (has_table_privilege(current_user, 'evidencias', 'SELECT')
       AND has_table_privilege(current_user, 'evidencias', 'INSERT')
       AND has_table_privilege(current_user, 'archivos_evidencia', 'SELECT')
       AND has_table_privilege(current_user, 'archivos_evidencia', 'INSERT')) AS usa_evidencias,
      (has_column_privilege(current_user, 'eventos_seguridad', 'evento', 'INSERT')
       AND has_column_privilege(current_user, 'eventos_seguridad', 'usuario_id', 'INSERT')
       AND has_column_privilege(current_user, 'eventos_seguridad', 'reporte_folio', 'INSERT')
       AND has_column_privilege(current_user, 'eventos_seguridad', 'resultado', 'INSERT')
       AND has_column_privilege(current_user, 'eventos_seguridad', 'objetivo_usuario_id', 'INSERT')) AS inserta_audit,
      (has_column_privilege(current_user, 'usuarios', 'usuario', 'INSERT')
       AND has_column_privilege(current_user, 'usuarios', 'password_hash', 'INSERT')
       AND has_column_privilege(current_user, 'usuarios', 'rol', 'INSERT')
       AND has_column_privilege(current_user, 'usuarios', 'municipalidad_id', 'INSERT')
       AND has_column_privilege(current_user, 'usuarios', 'activo', 'INSERT')
       AND has_column_privilege(current_user, 'usuarios', 'activo', 'UPDATE')) AS administra_funcionarios,
      (EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid = 'usuarios'::regclass AND a.attnum > 0 AND NOT a.attisdropped
           AND ((a.attname NOT IN ('activo','mfa_secreto_cifrado','mfa_activada_en','mfa_ultimo_paso')
                 AND has_column_privilege(current_user, a.attrelid, a.attname, 'UPDATE'))
             OR (a.attname NOT IN ('usuario','password_hash','rol','municipalidad_id','activo')
                 AND has_column_privilege(current_user, a.attrelid, a.attname, 'INSERT')))
       ) OR has_table_privilege(current_user, 'usuarios', 'DELETE,TRUNCATE')) AS altera_cuentas,
      EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'admin_auditoria'
          AND p.oid = to_regprocedure('public.admin_auditoria(uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid)')
          AND p.prosecdef AND p.proowner = (SELECT datdba FROM pg_database WHERE datname = current_database())
          AND NOT EXISTS (
            SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
            WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
          )
          AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
          AND has_function_privilege(current_user, p.oid, 'EXECUTE')
      ) AS consulta_audit,
      (has_column_privilege(current_user, 'reportes', 'latitud', 'INSERT')
       AND has_column_privilege(current_user, 'reportes', 'longitud', 'INSERT')
       AND has_column_privilege(current_user, 'reportes', 'precision_gps_m', 'INSERT')
       AND has_column_privilege(current_user, 'reportes', 'clave_envio_hash', 'INSERT')
       AND has_column_privilege(current_user, 'reportes', 'huella_envio', 'INSERT')) AS inserta_envio,
      has_column_privilege(current_user, 'reportes', 'sector_id', 'UPDATE') AS asigna_sector,
      has_column_privilege(current_user, 'usuarios', 'password_hash', 'UPDATE') AS cambia_clave
    FROM pg_roles r WHERE r.rolname = current_user
  `);
  const role = rows[0];
  if (!role || role.nombre !== expectedRole || ['rolsuper','rolcreatedb','rolcreaterole','rolbypassrls','rolreplication','miembro','crea','borra',
    'lee_audit','altera_audit','borra_audit','cambia_clave','altera_gestiones','altera_evidencias','altera_cuentas'].some(key => role[key]) || !role.inserta_audit || !role.inserta_envio || !role.asigna_sector || !role.usa_gestiones || !role.usa_evidencias || !role.administra_funcionarios || !role.consulta_audit) {
    throw new Error('El servidor necesita el rol runtime de mínimos privilegios. No uses la cuenta propietaria o administrativa.');
  }
}

module.exports = { validateRuntimeEnvironment, assertRuntimeRole };
