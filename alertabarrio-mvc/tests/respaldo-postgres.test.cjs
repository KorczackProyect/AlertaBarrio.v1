'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID, createHash } = require('node:crypto');

test('PostgreSQL: respaldo cifrado se autentica y restaura datos sin sesiones activas', {
  skip: !process.env.TEST_DATABASE_URL && 'Define TEST_DATABASE_URL para ensayar una recuperación aislada.',
  timeout: 60000
}, async () => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createBackup, restoreBackup } = require('../server/respaldo');
  const suffix = randomBytes(8).toString('hex');
  const sourceName = 'ab_backup_test_' + suffix;
  const restoredName = 'alertabarrio_restore_' + suffix;
  const adminUrl = new URL(process.env.TEST_DATABASE_URL);
  const sourceUrl = new URL(adminUrl); sourceUrl.pathname = '/' + sourceName;
  const restoreUrl = new URL(adminUrl); restoreUrl.pathname = '/' + restoredName;
  const admin = new Pool({ connectionString: adminUrl.href, max: 1 });
  const created = [];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ab-backup-test-'));
  const backup = path.join(dir, 'respaldo.abenc'), altered = path.join(dir, 'alterado.abenc');
  const key = randomBytes(32).toString('hex');
  const priorBin = process.env.PG_BIN;
  if (!priorBin && process.platform === 'win32') process.env.PG_BIN = 'C:/Program Files/PostgreSQL/18/bin';
  const pools = [];
  try {
    for (const name of [sourceName, restoredName]) {
      await admin.query('CREATE DATABASE "' + name + '"');
      created.push(name);
    }
    const source = new Pool({ connectionString: sourceUrl.href, max: 1 });
    const restored = new Pool({ connectionString: restoreUrl.href, max: 1 });
    pools.push(source, restored);
    await migrate(source, { demo: true, permissions: false });
    const user = (await source.query(`
      INSERT INTO usuarios (usuario, password_hash, rol)
      VALUES ('prueba.respaldo', 'hash-ficticio-exclusivo-de-prueba', 'admin') RETURNING id
    `)).rows[0].id;
    await source.query(`
      INSERT INTO sesiones (token_hash, usuario_id, expira_en, mfa_verificada_en)
      VALUES ($1, $2, now() + interval '1 hour', now())
    `, [randomBytes(32).toString('hex'), user]);
    await source.query(`
      INSERT INTO desafios_mfa (token_hash, usuario_id, proposito, expira_en)
      VALUES ($1, $2, 'alta', now() + interval '5 minutes')
    `, [randomBytes(32).toString('hex'), user]);
    await source.query("INSERT INTO eventos_seguridad (evento, usuario_id, resultado) VALUES ('login', $1, 'permitido')", [user]);
    const archivoId = randomUUID();
    const bytes = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    await source.query(`
      INSERT INTO evidencias (id, reporte_id, nombre_original, referencia_almacenamiento, tipo_mime, tamano_bytes, id_cliente, sha256)
      SELECT $1, id, 'imagen-ficticia.png', $2, 'image/png', $3, $4, $5 FROM reportes ORDER BY id LIMIT 1
    `, [archivoId, 'pg:' + archivoId, bytes.length, randomUUID(), createHash('sha256').update(bytes).digest('hex')]);
    await source.query('INSERT INTO archivos_evidencia (evidencia_id, contenido) VALUES ($1, $2)', [archivoId, bytes]);
    await createBackup(sourceUrl.href, backup, key);
    const encrypted = await fs.readFile(backup);
    assert.equal(encrypted.subarray(0, 8).toString(), 'ABENC001');
    encrypted[Math.floor(encrypted.length / 2)] ^= 1;
    await fs.writeFile(altered, encrypted, { flag: 'wx', mode: 0o600 });
    await assert.rejects(restoreBackup(restoreUrl.href, altered, key, restoredName), /autenticar/);
    assert.equal((await restored.query("SELECT to_regclass('public.reportes') AS tabla")).rows[0].tabla, null);
    await restoreBackup(restoreUrl.href, backup, key, restoredName);
    assert.equal((await restored.query('SELECT count(*) FROM reportes')).rows[0].count, '2');
    assert.equal((await restored.query(`
      SELECT count(*) FROM reportes r JOIN tipos_incidencia t ON t.id=r.tipo_incidencia_id WHERE t.codigo='vif'
    `)).rows[0].count, '1');
    assert.equal((await restored.query('SELECT count(*) FROM eventos_seguridad')).rows[0].count, '1');
    assert.equal((await restored.query('SELECT count(*) FROM sesiones')).rows[0].count, '0');
    assert.equal((await restored.query('SELECT count(*) FROM desafios_mfa')).rows[0].count, '0');
    assert.deepEqual((await restored.query('SELECT contenido FROM archivos_evidencia WHERE evidencia_id = $1', [archivoId])).rows[0].contenido, bytes);
    const functionState = (await restored.query(`
      SELECT p.prosecdef, EXISTS (
        SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
        WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'
      ) AS publica
      FROM pg_proc p WHERE p.oid=to_regprocedure('public.admin_auditoria(uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid)')
    `)).rows[0];
    assert.equal(functionState.prosecdef, true);
    assert.equal(functionState.publica, false);
  } finally {
    if (priorBin === undefined) delete process.env.PG_BIN; else process.env.PG_BIN = priorBin;
    for (const pool of pools) await pool.end();
    for (const name of created.reverse()) {
      if (![sourceName, restoredName].includes(name) || !name.endsWith(suffix)) throw new Error('Base fuera de la prueba.');
      await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
    }
    await admin.end();
    const target = path.resolve(dir);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ab-backup-test-')) {
      throw new Error('La limpieza sale de la carpeta temporal de la prueba.');
    }
    await fs.rm(target, { recursive: true, force: true });
  }
});
