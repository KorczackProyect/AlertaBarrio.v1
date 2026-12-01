'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readDbBootstrapConfiguration, configureDatabase, applyRuntimePermissions } = require('../server/configurar-db');
const { assertRuntimeRole } = require('../server/entorno-seguro');

function configuration() {
  return {
    DB_BOOTSTRAP_URL: 'postgresql://administrador@127.0.0.1/alertabarrio_nueva',
    DB_BOOTSTRAP_NAME: 'alertabarrio_nueva',
    DB_OWNER_PASSWORD: randomBytes(24).toString('hex'),
    DB_RUNTIME_PASSWORD: randomBytes(24).toString('hex'),
    DB_BACKUP_PASSWORD: randomBytes(24).toString('hex')
  };
}

test('la preparación exige base confirmada y tres credenciales independientes sin nombres inyectables', () => {
  const env = configuration();
  assert.equal(readDbBootstrapConfiguration(env).database, 'alertabarrio_nueva');
  assert.throws(() => readDbBootstrapConfiguration({ ...env, DB_BOOTSTRAP_NAME: 'otra' }), /confirmar/);
  assert.throws(() => readDbBootstrapConfiguration({ ...env, DB_BOOTSTRAP_URL: 'postgresql://localhost/postgres', DB_BOOTSTRAP_NAME: 'postgres' }), /confirmar/);
  assert.throws(() => readDbBootstrapConfiguration({ ...env, DB_BACKUP_PASSWORD: env.DB_OWNER_PASSWORD }), /tres contraseñas/);
  assert.throws(() => readDbBootstrapConfiguration({ ...env, DB_RUNTIME_ROLE: 'runtime";DROP ROLE postgres' }), /nombres de roles/);
  assert.throws(() => readDbBootstrapConfiguration({ ...env, DB_BACKUP_ROLE: 'alertabarrio_runtime' }), /distintas/);
});

test('una base existente o distinta se rechaza antes de crear roles o cambiar permisos', async () => {
  const settings = readDbBootstrapConfiguration(configuration());
  for (const mismatch of [false, true]) {
    const statements = [];
    const client = {
      async query(sql) {
        statements.push(sql);
        if (/current_database\(\) AS database/.test(sql)) return { rows: [{
          database: mismatch ? 'otra_base' : settings.database, actor: 'administrador', administrador: true, datistemplate: false
        }] };
        if (/SELECT nspname/.test(sql)) return { rowCount: 1, rows: [{ nspname: 'public' }] };
        return { rows: [], rowCount: 0 };
      },
      release() {}
    };
    await assert.rejects(configureDatabase({ connect: async () => client }, settings));
    assert.equal(statements.some(sql => /CREATE ROLE|ALTER DATABASE|REVOKE/.test(sql)), false);
    assert.equal(statements.at(-1), 'ROLLBACK');
  }
});

test('PostgreSQL real separa migraciones, aplicación y respaldo sin permitir alterar auditoría', {
  skip: !process.env.TEST_DATABASE_URL && 'Define TEST_DATABASE_URL en un clúster temporal para verificar roles reales.',
  timeout: 45000
}, async () => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const suffix = randomBytes(8).toString('hex');
  const database = 'ab_test_' + suffix;
  const ownerRole = database + '_owner', runtimeRole = database + '_runtime', backupRole = database + '_backup';
  const adminUrl = new URL(process.env.TEST_DATABASE_URL);
  const targetUrl = new URL(adminUrl); targetUrl.pathname = '/' + database;
  const admin = new Pool({ connectionString: adminUrl.href, max: 1 });
  const settings = readDbBootstrapConfiguration({
    DB_BOOTSTRAP_URL: targetUrl.href, DB_BOOTSTRAP_NAME: database,
    DB_OWNER_ROLE: ownerRole, DB_RUNTIME_ROLE: runtimeRole, DB_BACKUP_ROLE: backupRole,
    DB_OWNER_PASSWORD: randomBytes(24).toString('hex'),
    DB_RUNTIME_PASSWORD: randomBytes(24).toString('hex'),
    DB_BACKUP_PASSWORD: randomBytes(24).toString('hex')
  });
  let created = false, rolesCreated = false;
  const pools = [];
  const login = (role, password) => {
    const url = new URL(targetUrl); url.username = role; url.password = password;
    const pool = new Pool({ connectionString: url.href, max: 1 });
    pools.push(pool); return pool;
  };
  try {
    await admin.query('CREATE DATABASE "' + database + '"');
    created = true;
    const bootstrap = new Pool({ connectionString: targetUrl.href, max: 1 });
    pools.push(bootstrap);
    await configureDatabase(bootstrap, settings);
    rolesCreated = true;
    await assert.rejects(configureDatabase(bootstrap, settings), /ya existe/);
    const owner = login(ownerRole, settings.ownerPassword);
    await migrate(owner, { demo: true, permissions: false });
    const client = await owner.connect();
    try {
      await client.query('BEGIN');
      await applyRuntimePermissions(client, { ownerRole, runtimeRole, backupRole });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
    const runtime = login(runtimeRole, settings.runtimePassword);
    const backup = login(backupRole, settings.backupPassword);
    await assertRuntimeRole(runtime, runtimeRole);
    await owner.query('GRANT UPDATE (contenido) ON archivos_evidencia TO "' + runtimeRole + '"');
    try { await assert.rejects(assertRuntimeRole(runtime, runtimeRole), /mínimos privilegios/); }
    finally { await owner.query('REVOKE UPDATE (contenido) ON archivos_evidencia FROM "' + runtimeRole + '"'); }
    await assertRuntimeRole(runtime, runtimeRole);
    await owner.query('GRANT UPDATE (huella_hash) ON gestiones_idempotentes TO "' + runtimeRole + '"');
    try { await assert.rejects(assertRuntimeRole(runtime, runtimeRole), /mínimos privilegios/); }
    finally { await owner.query('REVOKE UPDATE (huella_hash) ON gestiones_idempotentes FROM "' + runtimeRole + '"'); }
    await assertRuntimeRole(runtime, runtimeRole);
    await assert.rejects(assertRuntimeRole(owner, runtimeRole), /mínimos privilegios/);
    const permissionDenied = async (pool, sql) => {
      await assert.rejects(pool.query(sql), error => error.code === '42501');
    };
    assert.equal((await runtime.query('SELECT count(*) FROM reportes')).rows[0].count, '2');
    await runtime.query("INSERT INTO eventos_seguridad (evento, resultado) VALUES ('login', 'rechazado')");
    await permissionDenied(runtime, 'SELECT * FROM eventos_seguridad');
    await permissionDenied(runtime, 'DELETE FROM eventos_seguridad');
    await permissionDenied(runtime, "UPDATE eventos_seguridad SET resultado = 'permitido'");
    await permissionDenied(runtime, 'TRUNCATE eventos_seguridad');
    await permissionDenied(runtime, "UPDATE usuarios SET password_hash = 'alterado'");
    await permissionDenied(runtime, "UPDATE usuarios SET rol = 'admin'");
    await permissionDenied(runtime, 'DELETE FROM reportes');
    await permissionDenied(runtime, 'UPDATE reportes SET municipalidad_id = municipalidad_id');
    await permissionDenied(runtime, "UPDATE reportes SET clave_envio_hash = repeat('a', 64), huella_envio = repeat('b', 64)");
    await permissionDenied(runtime, 'UPDATE gestiones_idempotentes SET huella_hash = huella_hash');
    await permissionDenied(runtime, 'DELETE FROM gestiones_idempotentes');
    await permissionDenied(runtime, 'TRUNCATE gestiones_idempotentes');
    await permissionDenied(runtime, 'UPDATE evidencias SET sha256 = sha256');
    await permissionDenied(runtime, 'DELETE FROM evidencias');
    await permissionDenied(runtime, 'TRUNCATE evidencias');
    await permissionDenied(runtime, 'UPDATE archivos_evidencia SET contenido = contenido');
    await permissionDenied(runtime, 'DELETE FROM archivos_evidencia');
    await permissionDenied(runtime, 'TRUNCATE archivos_evidencia');
    await permissionDenied(runtime, 'SELECT * FROM alertabarrio_migraciones');
    await permissionDenied(runtime, 'CREATE TABLE public.no_permitida (id int)');
    await runtime.query('UPDATE usuarios SET mfa_ultimo_paso = mfa_ultimo_paso');
    await runtime.query('UPDATE reportes SET actualizado_en = now()');
    await runtime.query('UPDATE reportes SET sector_id = sector_id');
    assert.equal((await backup.query('SELECT count(*) FROM eventos_seguridad')).rows[0].count, '1');
    // La aplicación sigue sin SELECT de bitácora. Su función revisada devuelve
    // solo metadatos y comprueba el actor administrador dentro de PostgreSQL.
    const municipioId = (await owner.query("SELECT id FROM municipalidades WHERE codigo='yungay'")).rows[0].id;
    const actorAdmin = (await owner.query("INSERT INTO usuarios(usuario,password_hash,rol) VALUES ('admin.auditoria','ficticio','admin') RETURNING id")).rows[0].id;
    const actorInactivo = (await owner.query("INSERT INTO usuarios(usuario,password_hash,rol,activo) VALUES ('admin.inactivo','ficticio','admin',false) RETURNING id")).rows[0].id;
    const objetivo = (await runtime.query("INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id,activo) VALUES ('muni.nueva','ficticio','muni',$1,true) RETURNING id", [municipioId])).rows[0].id;
    await runtime.query('UPDATE usuarios SET activo=false WHERE id=$1', [objetivo]);
    assert.equal((await owner.query('SELECT activo FROM usuarios WHERE id=$1', [objetivo])).rows[0].activo, false);
    await permissionDenied(runtime, 'UPDATE usuarios SET municipalidad_id=municipalidad_id');
    await permissionDenied(runtime, 'UPDATE usuarios SET usuario=usuario');
    await permissionDenied(runtime, 'UPDATE usuarios SET creado_en=creado_en');
    await permissionDenied(runtime, 'INSERT INTO usuarios(id,usuario,password_hash,rol) VALUES (gen_random_uuid(),\'admin.no\',\'ficticio\',\'admin\')');
    const sqlFuncion = 'SELECT * FROM admin_auditoria($1,NULL,NULL,NULL,NULL,NULL,NULL,NULL)';
    for (const actor of [null, objetivo, actorInactivo, randomUUID()]) {
      await assert.rejects(runtime.query(sqlFuncion, [actor]), error => error.code === '42501');
    }
    await assert.rejects(backup.query(sqlFuncion, [actorAdmin]), error => error.code === '42501');
    await owner.query(`
      INSERT INTO eventos_seguridad(evento,usuario_id,objetivo_usuario_id,resultado,ocurrido_en)
      SELECT 'funcionario_creado',$1,$2,'permitido','2026-11-29 12:00:00+00' FROM generate_series(1,60)
    `, [actorAdmin, objetivo]);
    const primera = (await runtime.query("SELECT * FROM admin_auditoria($1,'funcionario_creado',NULL,NULL,NULL,NULL,NULL,NULL)", [actorAdmin])).rows;
    assert.equal(primera.length, 51);
    assert.deepEqual(Object.keys(primera[0]).sort(), ['id','ocurrido_en','evento','resultado','usuario','usuario_objetivo','reporte_folio'].sort());
    assert.equal(primera[0].usuario, 'admin.auditoria');
    assert.equal(primera[0].usuario_objetivo, 'muni.nueva');
    const corte = primera[49];
    const otraPagina = (await runtime.query("SELECT * FROM admin_auditoria($1,'funcionario_creado',NULL,NULL,NULL,NULL,$2,$3)", [actorAdmin,corte.ocurrido_en,corte.id])).rows;
    assert.equal(otraPagina.length, 10);
    assert.equal(otraPagina.some(row => primera.slice(0,50).some(previo => previo.id === row.id)), false);
    await assert.rejects(runtime.query("SELECT * FROM admin_auditoria($1,'secreto',NULL,NULL,NULL,NULL,NULL,NULL)", [actorAdmin]), error => error.code === '22023');
    await assert.rejects(runtime.query('SELECT * FROM admin_auditoria($1,NULL,NULL,NULL,NULL,NULL,now(),NULL)', [actorAdmin]), error => error.code === '22023');
    const definicion = (await owner.query(`
      SELECT p.prosecdef,p.proconfig, EXISTS (
        SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'
      ) AS publica FROM pg_proc p WHERE p.oid='admin_auditoria(uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid)'::regprocedure
    `)).rows[0];
    assert.equal(definicion.prosecdef, true);
    assert.deepEqual(definicion.proconfig, ['search_path=pg_catalog, pg_temp']);
    assert.equal(definicion.publica, false);
    await owner.query('GRANT UPDATE (usuario) ON usuarios TO "' + runtimeRole + '"');
    try { await assert.rejects(assertRuntimeRole(runtime, runtimeRole), /mínimos privilegios/); }
    finally { await owner.query('REVOKE UPDATE (usuario) ON usuarios FROM "' + runtimeRole + '"'); }
    await owner.query('GRANT SELECT (evento) ON eventos_seguridad TO "' + runtimeRole + '"');
    try { await assert.rejects(assertRuntimeRole(runtime, runtimeRole), /mínimos privilegios/); }
    finally { await owner.query('REVOKE SELECT (evento) ON eventos_seguridad FROM "' + runtimeRole + '"'); }
    await assertRuntimeRole(runtime, runtimeRole);
    // Aunque el usuario intente quitar el modo readonly, sus GRANT siguen sin permitir cambios.
    const backupClient = await backup.connect();
    try {
      await backupClient.query('SET default_transaction_read_only TO off');
      await permissionDenied(backupClient, "INSERT INTO eventos_seguridad (evento, resultado) VALUES ('login', 'rechazado')");
      await permissionDenied(backupClient, 'DELETE FROM reportes');
      await permissionDenied(backupClient, 'CREATE TABLE public.no_permitida (id int)');
    } finally { backupClient.release(); }
    await owner.query('SELECT * FROM alertabarrio_migraciones');
    await assert.rejects(configureDatabase(bootstrap, settings), /no está vacía/);

    // Los GRANT también deben permitir el flujo de la aplicación, no solamente
    // consultas aisladas. Este servidor usa realmente la credencial runtime.
    const { seedUsers } = require('../server/seed-users');
    const { createApp } = require('../server/app');
    const { totp } = require('../server/mfa');
    const adminPassword = randomBytes(20).toString('hex'), muniPassword = randomBytes(20).toString('hex');
    await seedUsers(owner, { admin: 'admin.personal', muni: 'muni.personal', adminPassword, muniPassword });
    const errors = [];
    const server = await new Promise((resolve, reject) => {
      const listener = createApp(runtime, {
        mfaKey: randomBytes(32).toString('hex'), logError: error => errors.push(error.code || error.name)
      }).listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    try {
      const base = 'http://127.0.0.1:' + server.address().port;
      const request = (route, body, cookie) => fetch(base + '/api/' + route, {
        method: body ? 'POST' : 'GET', headers: {
          origin: base, ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {})
        }, body: body ? JSON.stringify(body) : undefined
      });
      const ubicacion = { latitud: -37.12, longitud: -72.02, precisionMetros: 63.2 };
      const claveEnvio = randomUUID();
      const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
      const archivoCliente = randomUUID();
      const evidencias = [{ idCliente: archivoCliente, nombre: 'Ficticia.png', tipoMime: 'image/png', tamanoBytes: png.length,
        sha256: require('node:crypto').createHash('sha256').update(png).digest('hex') }];
      const enviarGps = () => fetch(base + '/api/reportes', {
        method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'Idempotency-Key': claveEnvio },
        body: JSON.stringify({ tipo: 'vif', direccion: '', observacion: 'GPS ficticio con rol limitado.', ubicacion, evidencias })
      });
      const primerEnvio = await enviarGps();
      assert.equal(primerEnvio.status, 201);
      const reciboGps = await primerEnvio.json();
      const segundoEnvio = await enviarGps();
      assert.equal(segundoEnvio.status, 201);
      assert.deepEqual(await segundoEnvio.json(), reciboGps);
      const subida = await fetch(base + '/api/reportes/' + reciboGps.reporte.id + '/evidencias/' + archivoCliente, {
        method: 'PUT', headers: { 'Content-Type': 'image/png', 'Idempotency-Key': claveEnvio }, body: png
      });
      assert.equal(subida.status, 200);
      assert.deepEqual(await subida.json(), { recibida: true });
      const loginResponse = await request('auth/login', { usuario: 'muni.personal', clave: muniPassword });
      assert.equal(loginResponse.status, 200);
      const challenge = loginResponse.headers.getSetCookie().find(c => c.startsWith('alertabarrio_desafio=')).split(';')[0];
      const setup = await request('auth/mfa/setup', {}, challenge);
      assert.equal(setup.status, 200);
      const activation = await request('auth/mfa/confirm', { codigo: totp((await setup.json()).secreto) }, challenge);
      assert.equal(activation.status, 200);
      const session = activation.headers.getSetCookie().find(c => c.startsWith('alertabarrio_session=')).split(';')[0];
      const list = await request('reportes', undefined, session);
      assert.equal(list.status, 200);
      const report = (await list.json()).reportes[0];
      assert.equal(report.id, reciboGps.reporte.id);
      assert.deepEqual(report.ubicacion, ubicacion);
      const detalle = await request('reportes/' + report.id, undefined, session);
      const archivoVisible = (await detalle.json()).reporte.evidencias[0];
      assert.equal(archivoVisible.disponible, true);
      const descargar = await request('reportes/' + report.id + '/archivos/' + archivoVisible.id, undefined, session);
      assert.equal(descargar.status, 200);
      assert.deepEqual(Buffer.from(await descargar.arrayBuffer()), png);
      const changed = await fetch(base + '/api/reportes/' + report.id, {
        method: 'PATCH', headers: { cookie: session, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ estado: 'En curso', nota: 'Gestión ficticia con privilegios mínimos.' })
      });
      assert.equal(changed.status, 200);
      assert.equal((await changed.json()).reporte.estado, 'En curso');
      const claveGestion = randomUUID();
      const guardarUnaVez = () => fetch(base + '/api/reportes/' + report.id, {
        method: 'PATCH', headers: { cookie: session, origin: base, 'content-type': 'application/json', 'Idempotency-Key': claveGestion },
        body: JSON.stringify({ nota: 'Nota idempotente con rol limitado.' })
      });
      assert.equal((await guardarUnaVez()).status, 200);
      const repetida = await guardarUnaVez();
      assert.equal(repetida.status, 200);
      assert.equal((await repetida.json()).repetido, true);
      const confirmacion = await request('reportes/' + report.id + '/gestiones/' + claveGestion, undefined, session);
      assert.equal(confirmacion.status, 200);
      assert.equal((await confirmacion.json()).confirmada, true);
      assert.deepEqual(errors, []);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  } finally {
    for (const pool of pools) await pool.end();
    // Solo se eliminan los nombres aleatorios propios de esta prueba.
    if (!/^ab_test_[a-f0-9]{16}$/.test(database)) throw new Error('Destino de limpieza fuera de la prueba.');
    if (created) await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
    if (rolesCreated) for (const role of [backupRole, runtimeRole, ownerRole]) {
      if (!role.startsWith(database + '_')) throw new Error('Rol ajeno a esta prueba.');
      await admin.query('DROP ROLE "' + role + '"');
    }
    await admin.end();
  }
});
