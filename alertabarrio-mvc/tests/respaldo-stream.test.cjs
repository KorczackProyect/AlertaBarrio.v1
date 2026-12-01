'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Readable } = require('node:stream');
const { randomBytes } = require('node:crypto');
const { encryptStream, decryptFile, createBackup } = require('../server/respaldo');

test('el respaldo cifra, descifra y cierra sus archivos sin quedar esperando', { timeout: 5000 }, async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ab-stream-test-'));
  t.after(async () => {
    const target = path.resolve(dir);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ab-stream-test-')) {
      throw new Error('Ruta de limpieza inesperada.');
    }
    await fsp.rm(target, { recursive: true, force: true });
  });
  const key = randomBytes(32).toString('hex'), encryptedPath = path.join(dir, 'prueba.abenc');
  const plainPath = path.join(dir, 'recuperado.dump'), wrongPath = path.join(dir, 'no-autenticado.dump');
  const message = Buffer.from('Contenido ficticio del respaldo, sin información real.');
  const file = await fsp.open(encryptedPath, 'wx', 0o600);
  try {
    await encryptStream(Readable.from([message]), file.createWriteStream(), key);
  } finally {
    // Antes del arreglo, este cierre se quedaba pendiente con autoClose:false.
    await file.close();
  }
  assert.equal((await fsp.readFile(encryptedPath)).includes(message), false);
  await decryptFile(encryptedPath, fs.createWriteStream(plainPath, { flags: 'wx', mode: 0o600 }), key);
  assert.deepEqual(await fsp.readFile(plainPath), message);
  const altered = await fsp.readFile(encryptedPath);
  altered[altered.length - 1] ^= 1;
  const alteredPath = path.join(dir, 'alterado.abenc');
  await fsp.writeFile(alteredPath, altered, { flag: 'wx', mode: 0o600 });
  await assert.rejects(decryptFile(alteredPath, fs.createWriteStream(wrongPath, { flags: 'wx', mode: 0o600 }), key), /autenticar/);
});

test('una herramienta PostgreSQL ausente no deja un respaldo incompleto ni sobrescribe otro', { timeout: 5000 }, async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ab-stream-test-'));
  const priorBin = process.env.PG_BIN, file = path.join(dir, 'prueba.abenc');
  t.after(async () => {
    if (priorBin === undefined) delete process.env.PG_BIN; else process.env.PG_BIN = priorBin;
    const target = path.resolve(dir);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ab-stream-test-')) {
      throw new Error('Ruta de limpieza inesperada.');
    }
    await fsp.rm(target, { recursive: true, force: true });
  });
  process.env.PG_BIN = path.join(dir, 'no-existe');
  const url = 'postgresql://cuenta:clave-ficticia@127.0.0.1/alertabarrio_prueba';
  const key = randomBytes(32).toString('hex');
  await assert.rejects(createBackup(url, file, key), /herramienta PostgreSQL/);
  await assert.rejects(fsp.stat(file), { code: 'ENOENT' });
  await fsp.writeFile(file, 'contenido que no se debe reemplazar', { flag: 'wx', mode: 0o600 });
  await assert.rejects(createBackup(url, file, key), { code: 'EEXIST' });
  assert.equal(await fsp.readFile(file, 'utf8'), 'contenido que no se debe reemplazar');
});
