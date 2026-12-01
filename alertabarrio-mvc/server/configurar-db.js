'use strict';

const { randomBytes, pbkdf2Sync, createHmac, createHash } = require('node:crypto');
const { validateDatabaseUrl } = require('./db');

const defaults = Object.freeze({
  ownerRole: 'alertabarrio_owner', runtimeRole: 'alertabarrio_runtime',
  backupRole: 'alertabarrio_backup', schema: 'public'
});
const applicationTables = Object.freeze([
  'municipalidades', 'sectores', 'usuarios', 'sesiones', 'tipos_incidencia',
  'estados_reporte', 'reportes', 'evidencias', 'archivos_evidencia', 'notas_internas', 'historial',
  'desafios_mfa', 'mfa_recuperacion', 'eventos_seguridad', 'gestiones_idempotentes', 'alertabarrio_migraciones'
]);
const identifier = value => '"' + value.replace(/"/g, '""') + '"';

function roleName(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{2,62}$/.test(value) ||
    value.startsWith('pg_') || ['postgres', 'public'].includes(value)) {
    throw new Error('Los nombres de roles deben ser identificadores propios de Alerta Barrio, en minúsculas.');
  }
  return value;
}

function permissionSettings(settings = {}) {
  const result = { ...defaults, ...settings };
  for (const key of ['ownerRole', 'runtimeRole', 'backupRole']) result[key] = roleName(result[key]);
  if (new Set([result.ownerRole, result.runtimeRole, result.backupRole]).size !== 3) {
    throw new Error('Las cuentas de migración, aplicación y respaldo deben ser distintas.');
  }
  // Esta preparación es exclusivamente para el esquema public de una base dedicada.
  if (result.schema !== 'public') throw new Error('La configuración de operación utiliza el esquema public de una base exclusiva.');
  return result;
}

function readDbBootstrapConfiguration(env) {
  validateDatabaseUrl(env.DB_BOOTSTRAP_URL);
  const settings = permissionSettings({
    ownerRole: env.DB_OWNER_ROLE || defaults.ownerRole,
    runtimeRole: env.DB_RUNTIME_ROLE || defaults.runtimeRole,
    backupRole: env.DB_BACKUP_ROLE || defaults.backupRole
  });
  let url;
  try { url = new URL(env.DB_BOOTSTRAP_URL); } catch { throw new Error('Define DB_BOOTSTRAP_URL para la base nueva y exclusiva.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DB_BOOTSTRAP_URL debe ser una conexión PostgreSQL.');
  let database;
  try { database = decodeURIComponent(url.pathname.slice(1)); } catch { throw new Error('El nombre de base no es válido.'); }
  if (!/^[a-z][a-z0-9_]{2,62}$/.test(database) ||
    ['postgres', 'template0', 'template1'].includes(database) || env.DB_BOOTSTRAP_NAME !== database) {
    throw new Error('DB_BOOTSTRAP_NAME debe confirmar exactamente una base propia de Alerta Barrio, no una base del sistema.');
  }
  const passwords = [env.DB_OWNER_PASSWORD, env.DB_RUNTIME_PASSWORD, env.DB_BACKUP_PASSWORD];
  if (!passwords.every(value => typeof value === 'string' && /^[\x21-\x7e]{20,256}$/.test(value)) ||
    new Set(passwords).size !== 3) {
    throw new Error('Define tres contraseñas de base distintas, de 20 a 256 caracteres ASCII sin espacios; se recomiendan claves aleatorias.');
  }
  return { ...settings, database, connectionString: env.DB_BOOTSTRAP_URL,
    ownerPassword: passwords[0], runtimePassword: passwords[1], backupPassword: passwords[2] };
}

// PostgreSQL acepta un verificador SCRAM ya derivado. Así las sentencias DDL
// no llevan la contraseña original ni dependen de escape de literales de usuario.
function scramVerifier(password) {
  const salt = randomBytes(16), iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest('base64');
  const serverKey = createHmac('sha256', salted).update('Server Key').digest('base64');
  return 'SCRAM-SHA-256$' + iterations + ':' + salt.toString('base64') + '$' + storedKey + ':' + serverKey;
}

async function configureDatabase(pool, settings) {
  const checked = permissionSettings(settings);
  if (!settings.database || !/^[a-z][a-z0-9_]{2,62}$/.test(settings.database) ||
    ['postgres', 'template0', 'template1'].includes(settings.database)) throw new Error('La base destino no es válida.');
  // También valida al invocar programáticamente, sin depender de la CLI.
  for (const field of ['ownerPassword', 'runtimePassword', 'backupPassword']) {
    if (typeof settings[field] !== 'string' || !/^[\x21-\x7e]{20,256}$/.test(settings[field])) {
      throw new Error('Faltan las contraseñas independientes de operación.');
    }
  }
  if (new Set([settings.ownerPassword, settings.runtimePassword, settings.backupPassword]).size !== 3) {
    throw new Error('Las contraseñas de operación deben ser distintas.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(1774530102)');
    const state = (await client.query(`
      SELECT current_database() AS database, current_user AS actor,
             r.rolsuper AS administrador, d.datistemplate
      FROM pg_roles r JOIN pg_database d ON d.datname = current_database()
      WHERE r.rolname = current_user
    `)).rows[0];
    if (!state || state.database !== settings.database || state.datistemplate || !state.administrador) {
      throw new Error('Se requiere una conexión administrativa a la base exacta confirmada; no se cambió ninguna cuenta.');
    }
    const objects = await client.query(`
      SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema', 'public')
      UNION ALL
      SELECT n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f')
      UNION ALL
      SELECT n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
      UNION ALL
      SELECT n.nspname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public'
    `);
    if (objects.rowCount) throw new Error('La base no está vacía. Este asistente no modifica bases ni roles existentes.');
    const roles = [checked.ownerRole, checked.runtimeRole, checked.backupRole];
    if (roles.includes(state.actor)) throw new Error('La conexión administrativa debe ser distinta de las tres cuentas nuevas.');
    const existing = await client.query('SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])', [roles]);
    if (existing.rowCount) throw new Error('Uno de los roles ya existe en el clúster; no se sobrescribió ni modificó.');

    for (const [role, password, connections] of [
      [checked.ownerRole, settings.ownerPassword, 5],
      [checked.runtimeRole, settings.runtimePassword, 10],
      [checked.backupRole, settings.backupPassword, 2]
    ]) {
      await client.query('CREATE ROLE ' + identifier(role) +
        " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT " +
        connections + " PASSWORD '" + scramVerifier(password) + "'");
    }
    const db = identifier(settings.database), owner = identifier(checked.ownerRole);
    const runtime = identifier(checked.runtimeRole), backup = identifier(checked.backupRole);
    await client.query('ALTER DATABASE ' + db + ' OWNER TO ' + owner);
    await client.query('ALTER SCHEMA public OWNER TO ' + owner);
    await client.query('REVOKE ALL PRIVILEGES ON DATABASE ' + db + ' FROM PUBLIC');
    await client.query('GRANT CONNECT ON DATABASE ' + db + ' TO ' + runtime + ', ' + backup);
    await client.query('REVOKE ALL PRIVILEGES ON SCHEMA public FROM PUBLIC');
    await client.query('GRANT USAGE ON SCHEMA public TO ' + runtime + ', ' + backup);
    await client.query('ALTER ROLE ' + owner + ' IN DATABASE ' + db + ' SET search_path TO public');
    for (const role of [runtime, backup]) {
      await client.query('ALTER ROLE ' + role + ' IN DATABASE ' + db + ' SET search_path TO pg_catalog, public');
      await client.query("ALTER ROLE " + role + " IN DATABASE " + db + " SET statement_timeout TO '10s'");
    }
    await client.query('ALTER ROLE ' + backup + ' IN DATABASE ' + db + ' SET default_transaction_read_only TO on');
    await client.query('COMMIT');
    return { database: settings.database, ownerRole: checked.ownerRole, runtimeRole: checked.runtimeRole, backupRole: checked.backupRole };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function applyRuntimePermissions(client, settings = {}) {
  const { ownerRole, runtimeRole, backupRole, schema } = permissionSettings(settings);
  const state = (await client.query(`
    SELECT current_database() AS database, current_user AS actor,
           pg_get_userbyid(d.datdba) AS database_owner, pg_get_userbyid(n.nspowner) AS schema_owner
    FROM pg_database d CROSS JOIN pg_namespace n
    WHERE d.datname = current_database() AND n.nspname = $1
  `, [schema])).rows[0];
  if (!state || state.actor !== ownerRole || state.database_owner !== ownerRole || state.schema_owner !== ownerRole) {
    throw new Error('Los permisos solo se aplican con el propietario de la base exclusiva y del esquema.');
  }
  const roles = (await client.query(`
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit, rolcanlogin
    FROM pg_roles WHERE rolname = ANY($1::text[])
  `, [[ownerRole, runtimeRole, backupRole]])).rows;
  if (roles.length !== 3 || roles.some(role =>
    role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolreplication || role.rolbypassrls ||
    role.rolinherit || !role.rolcanlogin)) {
    throw new Error('Las cuentas de operación no cumplen la separación de privilegios.');
  }
  const membership = await client.query(`
    SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
    WHERE r.rolname = ANY($1::text[])
  `, [[ownerRole, runtimeRole, backupRole]]);
  if (membership.rowCount) throw new Error('Las cuentas de operación no deben heredar ni asumir otros roles.');
  const definitions = (await client.query(`
    SELECT tablename, tableowner FROM pg_tables WHERE schemaname = $1
  `, [schema])).rows;
  const tables = definitions.map(row => row.tablename);
  if (applicationTables.some(table => !tables.includes(table)) || tables.some(table => !applicationTables.includes(table))) {
    throw new Error('El esquema no coincide con las tablas revisadas. Revisa las migraciones y sus permisos.');
  }
  if (definitions.some(row => row.tableowner !== ownerRole)) {
    throw new Error('Todas las tablas de la aplicación deben pertenecer al rol de migración.');
  }
  const columns = (await client.query(`
    SELECT c.relname AS tabla, a.attname AS columna
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum
  `, [schema])).rows;
  const s = identifier(schema), owner = identifier(ownerRole), runtime = identifier(runtimeRole), backup = identifier(backupRole);
  const db = identifier(state.database);
  await client.query('REVOKE ALL PRIVILEGES ON DATABASE ' + db + ' FROM PUBLIC, ' + runtime + ', ' + backup);
  await client.query('GRANT CONNECT ON DATABASE ' + db + ' TO ' + runtime + ', ' + backup);
  await client.query('REVOKE ALL PRIVILEGES ON SCHEMA ' + s + ' FROM PUBLIC, ' + runtime + ', ' + backup);
  await client.query('GRANT USAGE ON SCHEMA ' + s + ' TO ' + runtime + ', ' + backup);
  for (const group of ['TABLES', 'SEQUENCES', 'FUNCTIONS']) {
    await client.query('REVOKE ALL PRIVILEGES ON ALL ' + group + ' IN SCHEMA ' + s + ' FROM PUBLIC, ' + runtime + ', ' + backup);
  }
  // Mantener también una revocación explícita por columna antes de conceder
  // únicamente el conjunto de escritura revisado.
  for (const name of applicationTables) {
    const fields = columns.filter(row => row.tabla === name).map(row => identifier(row.columna));
    if (!fields.length) throw new Error('No se pudo revisar la lista de columnas de ' + name + '.');
    await client.query('REVOKE ALL PRIVILEGES (' + fields.join(', ') + ') ON TABLE ' + s + '.' + identifier(name) +
      ' FROM PUBLIC, ' + runtime + ', ' + backup);
  }
  // Nuevas tablas no reciben permisos de aplicación por defecto: cada migración
  // debe mantener esta lista explícita. El rol de respaldo se vuelve a autorizar.
  for (const group of ['TABLES', 'SEQUENCES']) {
    await client.query('ALTER DEFAULT PRIVILEGES FOR ROLE ' + owner + ' IN SCHEMA ' + s +
      ' REVOKE ALL PRIVILEGES ON ' + group + ' FROM PUBLIC, ' + runtime + ', ' + backup);
  }
  await client.query('ALTER DEFAULT PRIVILEGES FOR ROLE ' + owner + ' REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
  const table = name => s + '.' + identifier(name);
  const grant = (privileges, names) => client.query('GRANT ' + privileges + ' ON TABLE ' +
    names.map(table).join(', ') + ' TO ' + runtime);
  await grant('SELECT', ['municipalidades', 'sectores', 'tipos_incidencia', 'estados_reporte', 'usuarios', 'reportes', 'notas_internas', 'historial']);
  await grant('SELECT, INSERT, DELETE', ['sesiones', 'desafios_mfa', 'mfa_recuperacion']);
  await grant('UPDATE (mfa_secreto_cifrado, mfa_activada_en, mfa_ultimo_paso)', ['usuarios']);
  await grant('INSERT (usuario, password_hash, rol, municipalidad_id, activo)', ['usuarios']);
  await grant('UPDATE (activo)', ['usuarios']);
  await grant('UPDATE (intentos, secreto_cifrado)', ['desafios_mfa']);
  await grant('INSERT (municipalidad_id, tipo_incidencia_id, estado_id, direccion_referencia, observaciones, latitud, longitud, precision_gps_m, clave_envio_hash, huella_envio)', ['reportes']);
  await grant('UPDATE (estado_id, sector_id, actualizado_en)', ['reportes']);
  await grant('INSERT (reporte_id, usuario_id, texto)', ['notas_internas']);
  await grant('INSERT (reporte_id, usuario_id, actor_tipo, accion, estado_anterior_id, estado_nuevo_id, detalle)', ['historial']);
  await grant('INSERT (evento, usuario_id, reporte_folio, resultado, objetivo_usuario_id)', ['eventos_seguridad']);
  await grant('SELECT, INSERT', ['gestiones_idempotentes']);
  await grant('SELECT, INSERT', ['evidencias', 'archivos_evidencia']);
  await client.query('GRANT EXECUTE ON FUNCTION ' + s + '.admin_auditoria(uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid) TO ' + runtime);
  await client.query('GRANT SELECT ON ALL TABLES IN SCHEMA ' + s + ' TO ' + backup);
  await client.query('GRANT SELECT ON ALL SEQUENCES IN SCHEMA ' + s + ' TO ' + backup);
}

if (require.main === module) {
  (async () => {
    const settings = readDbBootstrapConfiguration(process.env);
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: settings.connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000, max: 1 });
    try {
      const result = await configureDatabase(pool, settings);
      console.log('Base preparada: ' + result.database + '. Roles: ' +
        [result.ownerRole, result.runtimeRole, result.backupRole].join(', ') + '.');
      console.log('Retira la credencial administrativa y configura conexiones separadas para migraciones, aplicación y respaldos.');
    } finally { await pool.end(); }
  })().catch(error => {
    // No imprimir consultas DDL, URL, contraseñas ni verificadores SCRAM.
    console.error(error.code ? 'No se pudo configurar la base (código ' + error.code + ').' : error.message);
    process.exitCode = 1;
  });
}

module.exports = { defaults, readDbBootstrapConfiguration, configureDatabase, applyRuntimePermissions };
