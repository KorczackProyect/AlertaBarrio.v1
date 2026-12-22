'use strict';

const assert = require('node:assert/strict');
const { generateKeyPairSync, verify } = require('node:crypto');
const { once } = require('node:events');
const test = require('node:test');
const { createApp } = require('../server/app');
const { createPilotProof } = require('../server/piloto-conexion');

const origin = 'https://primera-prueba.trycloudflare.com';
const reto = '8b'.repeat(32);
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });

async function local(t, pilotProof) {
  const db = { async query() { throw new Error('La comprobación no debe consultar la base.'); } };
  const app = createApp(db, { mfaKey: 'aa'.repeat(32), pilotProof });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port + '/api/piloto/conexion?reto=';
}

test('la prueba queda desactivada en el servidor normal', async t => {
  const url = await local(t);
  assert.equal((await fetch(url + reto)).status, 404);
  assert.throws(() => createPilotProof('https://otro.example', pem));
});

test('cada firma corresponde al reto y a la dirección configurada en el control', async t => {
  const url = await local(t, createPilotProof(origin, pem));
  const res = await fetch(url + reto, { headers: { 'X-Forwarded-Host': 'otro.example' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const signature = Buffer.from(await res.text(), 'base64');
  const valid = (host, nonce) => verify('sha256', Buffer.from('alertabarrio-piloto-v1\n' + host + '\n' + nonce), publicKey, signature);
  assert.ok(valid(origin, reto));
  assert.ok(!valid(origin, '9c'.repeat(32)));
  assert.ok(!valid('https://otro.trycloudflare.com', reto));
  for (const q of ['', 'x'.repeat(64), reto + '&reto=' + reto, reto + '&otro=1']) {
    assert.equal((await fetch(url + q)).status, 400);
  }
});
