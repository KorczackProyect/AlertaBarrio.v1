'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configurarClave } = require('../server/configurar-mfa');
const { createLoginLimiter } = require('../server/login-limite');
const { createApp } = require('../server/app');

test('la aplicación no permite omitir la clave de cifrado MFA', () => {
  assert.throws(() => createApp({ query() {} }), /MFA_ENCRYPTION_KEY/);
});

test('la clave maestra se guarda sin cambiar otros ajustes y no se regenera al repetir', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-config-test-'));
  t.after(() => {
    const target = path.resolve(dir);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ab-config-test-')) {
      throw new Error('La limpieza sale del directorio temporal de esta prueba.');
    }
    fs.rmSync(target, { recursive: true, force: true });
  });
  const example = path.join(dir, 'example');
  const env = path.join(dir, '.env');
  fs.writeFileSync(example, 'PORT=3000\nMFA_ENCRYPTION_KEY=\n');
  assert.equal(configurarClave(env, example), true);
  const content = fs.readFileSync(env, 'utf8');
  assert.match(content, /MFA_ENCRYPTION_KEY=[a-f0-9]{64}/);
  assert.match(content, /^PORT=3000\n/);
  assert.equal(configurarClave(env, example), false);
  assert.equal(fs.readFileSync(env, 'utf8'), content);
  fs.writeFileSync(env, 'PORT=4000\nMFA_ENCRYPTION_KEY=no-valida\n');
  assert.throws(() => configurarClave(env, example), /no válida/);
  assert.equal(fs.readFileSync(env, 'utf8'), 'PORT=4000\nMFA_ENCRYPTION_KEY=no-valida\n');
});

test('el acceso aplica límites independientes por cuenta y dirección sin bloqueo permanente', () => {
  let now = 0;
  const limit = createLoginLimiter({ perIp: 3, perAccount: 2, windowMs: 60000, now: () => now });
  assert.equal(limit('192.0.2.1', 'cuenta.una'), 0);
  assert.equal(limit('192.0.2.2', 'cuenta.una'), 0);
  assert.equal(limit('192.0.2.3', 'cuenta.una'), 60);
  assert.equal(limit('192.0.2.3', 'otra.cuenta'), 0);
  assert.equal(limit('192.0.2.3', 'tercera.cuenta'), 0);
  assert.equal(limit('192.0.2.3', 'cuarta.cuenta'), 0);
  assert.equal(limit('192.0.2.3', 'quinta.cuenta'), 60);
  now = 60000;
  assert.equal(limit('192.0.2.1', 'cuenta.una'), 0);
});

test('la rotación IPv6 y el límite de memoria no borran bloqueos de acceso activos', () => {
  const limit = createLoginLimiter({ perIp: 1, perAccount: 2, windowMs: 60000, maxEntries: 2, now: () => 0 });
  assert.equal(limit('2001:db8:1:1::1', 'cuenta.una'), 0);
  assert.equal(limit('2001:db8:1:1::2', 'cuenta.una'), 60);
  assert.equal(limit('2001:db8:1:2::1', 'cuenta.otra'), 60);
  assert.equal(limit('2001:db8:1:1::1', 'cuenta.una'), 60);
});
