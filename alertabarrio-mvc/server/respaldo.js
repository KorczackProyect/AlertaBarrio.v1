'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const { createPool, validateDatabaseUrl } = require('./db');
const { configurarClave } = require('./configurar-mfa');
const magic = Buffer.from('ABENC001');

function keyBuffer(key) {
  if (!/^[a-f0-9]{64}$/i.test(key || '')) throw new Error('Configura BACKUP_ENCRYPTION_KEY con 32 bytes hexadecimales.');
  return Buffer.from(key, 'hex');
}

async function encryptStream(source, destination, key) {
  const iv = randomBytes(12);
  const header = Buffer.concat([magic, iv]);
  const cipher = createCipheriv('aes-256-gcm', keyBuffer(key), iv);
  cipher.setAAD(header);
  async function* encode() {
    yield header;
    for await (const chunk of source) yield cipher.update(chunk);
    yield cipher.final();
    yield cipher.getAuthTag();
  }
  await pipeline(encode(), destination);
}

async function decryptFile(source, destination, key) {
  const file = await fsp.open(source, 'r');
  try {
    const size = (await file.stat()).size;
    if (size < 36) throw new Error('El respaldo cifrado no es válido.');
    const header = Buffer.alloc(20), tag = Buffer.alloc(16);
    await file.read(header, 0, 20, 0);
    await file.read(tag, 0, 16, size - 16);
    if (!header.subarray(0, 8).equals(magic)) throw new Error('Formato de respaldo no reconocido.');
    const decipher = createDecipheriv('aes-256-gcm', keyBuffer(key), header.subarray(8));
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    // El stream es dueño de su descriptor. Dejarlo abierto bloquea FileHandle.close().
    await pipeline(file.createReadStream({ start: 20, end: size - 17 }), decipher, destination);
  } catch {
    throw new Error('No se pudo autenticar el respaldo; no se intentó restaurar.');
  } finally { await file.close(); }
}

async function withPgCredentials(connectionString, run) {
  const url = validateDatabaseUrl(connectionString);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ab-pgpass-'));
  try {
    const host = url.hostname.replace(/^\[|\]$/g, ''), port = url.port || '5432';
    const database = decodeURIComponent(url.pathname.slice(1)), user = decodeURIComponent(url.username);
    const passfile = path.join(dir, 'pgpass');
    await fsp.writeFile(passfile, [host, port, database, user, decodeURIComponent(url.password)]
      .map(s => s.replace(/\\/g, '\\\\').replace(/:/g, '\\:')).join(':') + '\n', { flag: 'wx', mode: 0o600 });
    const env = {};
    for (const name of ['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','HOME','LANG']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    Object.assign(env, { PGHOST: host, PGPORT: port, PGDATABASE: database, PGUSER: user,
      PGPASSFILE: passfile, PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'alertabarrio_respaldo',
      PGSSLMODE: url.searchParams.get('sslmode') || 'disable' });
    if (url.searchParams.get('sslrootcert') || process.env.PGSSLROOTCERT) env.PGSSLROOTCERT = url.searchParams.get('sslrootcert') || process.env.PGSSLROOTCERT;
    return await run(env);
  } finally {
    const target = path.resolve(dir);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ab-pgpass-')) {
      throw new Error('Ruta temporal inesperada; no se eliminó.');
    }
    await fsp.rm(target, { recursive: true, force: true });
  }
}

function pgProcess(name, args, env) {
  const executable = process.env.PG_BIN ? path.join(process.env.PG_BIN, name + (process.platform === 'win32' ? '.exe' : '')) : name;
  let child;
  try {
    child = spawn(executable, args, {
      env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    });
  } catch {
    throw new Error('No se pudo iniciar la herramienta PostgreSQL. Revisa PG_BIN.');
  }
  const complete = new Promise((resolve, reject) => {
    const deadline = setTimeout(() => {
      child.kill();
      reject(new Error('La herramienta PostgreSQL superó el tiempo máximo permitido.'));
    }, 15 * 60000);
    deadline.unref();
    child.once('error', () => {
      clearTimeout(deadline);
      reject(new Error('No se pudo iniciar la herramienta PostgreSQL. Revisa PG_BIN.'));
    });
    child.once('exit', code => {
      clearTimeout(deadline);
      return code === 0 ? resolve() : reject(new Error('La herramienta PostgreSQL terminó con error; no se muestra contenido sensible.'));
    });
  });
  return { child, complete };
}

async function createBackup(connectionString, destination, key) {
  keyBuffer(key);
  const file = await fsp.open(destination, 'wx', 0o600);
  let ok = false;
  try {
    await withPgCredentials(connectionString, async env => {
      const { child, complete } = pgProcess('pg_dump', [
        '--format=custom', '--no-owner', '--no-acl', '--no-password',
        '--exclude-table-data=public.sesiones', '--exclude-table-data=public.desafios_mfa'
      ], env);
      try {
        await Promise.all([complete, encryptStream(child.stdout, file.createWriteStream(), key)]);
      } finally { if (child.exitCode === null) child.kill(); }
    });
    ok = true;
  } finally {
    await file.close();
    if (!ok) await fsp.unlink(destination).catch(() => {});
  }
}

async function restoreBackup(connectionString, source, key, confirmedDatabase) {
  const url = validateDatabaseUrl(connectionString), database = decodeURIComponent(url.pathname.slice(1));
  if (!/^alertabarrio_restore_[a-z0-9_]+$/.test(database) || confirmedDatabase !== database) {
    throw new Error('Restaura solo en una base aislada alertabarrio_restore_... y confirma su nombre exacto con RESTORE_DATABASE_NAME.');
  }
  const pool = createPool(connectionString);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ab-restore-'));
  try {
    const { rows } = await pool.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m') LIMIT 1");
    if (rows.length) throw new Error('La base de recuperación debe estar vacía; no se sobrescribió.');
    const temporary = path.join(dir, 'respaldo.dump');
    // La autenticación AES debe completarse antes de ejecutar una sola sentencia.
    await decryptFile(source, fs.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), key);
    // --no-acl omite las revocaciones del dump. El mismo actor crea las funciones
    // restauradas: denegar su EXECUTE público por defecto evita una ventana al
    // confirmar la transacción de pg_restore, incluso con SECURITY DEFINER.
    await pool.query('ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
    await withPgCredentials(connectionString, async env => {
      const { child, complete } = pgProcess('pg_restore',
        ['--exit-on-error', '--single-transaction', '--no-owner', '--no-acl', '--no-password', '--dbname=' + database, temporary], env);
      child.stdout.resume();
      await complete;
    });
    // Una restauración de ensayo no conserva sesiones ni desafíos utilizables,
    // y las funciones quedan privadas hasta reaplicar permisos revisados.
    await pool.query('REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC; DELETE FROM sesiones; DELETE FROM desafios_mfa;');
  } finally {
    await pool.end();
    const target = path.resolve(dir);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ab-restore-')) {
      throw new Error('Ruta temporal inesperada; no se eliminó.');
    }
    await fsp.rm(target, { recursive: true, force: true });
  }
}

if (require.main === module) {
  (async () => {
    const mode = process.argv[2], artifact = process.argv[3];
    if (mode === 'key') {
      const root = path.resolve(__dirname, '..');
      const changed = configurarClave(path.join(root, '.env.backup'), path.join(root, '.env.backup.example'), 'BACKUP_ENCRYPTION_KEY');
      console.log(changed ? 'Clave de respaldo guardada sin mostrarla. Conserva copia separada.' : 'Se conservó la clave de respaldo existente.');
    } else if (mode === 'create' && artifact && process.env.BACKUP_DATABASE_URL) {
      await createBackup(process.env.BACKUP_DATABASE_URL, path.resolve(artifact), process.env.BACKUP_ENCRYPTION_KEY);
      console.log('Respaldo cifrado creado. Verifica una recuperación en una base aislada.');
    } else if (mode === 'restore' && artifact && process.env.RESTORE_DATABASE_URL) {
      await restoreBackup(process.env.RESTORE_DATABASE_URL, path.resolve(artifact), process.env.BACKUP_ENCRYPTION_KEY, process.env.RESTORE_DATABASE_NAME);
      console.log('Respaldo recuperado en la base de ensayo; sesiones y desafíos revocados.');
    } else throw new Error('Usa backup:key, backup:create -- archivo.abenc o backup:restore -- archivo.abenc con su configuración separada.');
  })().catch(error => {
    console.error(error.code ? 'Operación de respaldo no completada (' + error.code + ').' : error.message);
    process.exitCode = 1;
  });
}

module.exports = { encryptStream, decryptFile, createBackup, restoreBackup };
