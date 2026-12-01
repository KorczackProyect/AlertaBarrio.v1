'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { hashPassword, verifyPassword } = require('../server/auth');
const { readSeedConfiguration } = require('../server/seed-users');

test('el servidor verifica la contraseña y usa una sal independiente por cuenta', async () => {
  const password = randomBytes(18).toString('hex');
  const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(`${password}x`, second), false);
  assert.equal(await verifyPassword(password, 'hash-corrupto'), false);
  assert.equal(await verifyPassword(password, undefined), false);
});

test('la creación inicial requiere dos claves diferentes y no usa las de la maqueta', () => {
  const env = { MIGRATION_DATABASE_URL: 'postgresql://localhost/alertabarrio_pruebas' };
  assert.throws(() => readSeedConfiguration(env), /SEED_ADMIN_PASSWORD/);
  const secret = randomBytes(18).toString('hex');
  assert.throws(() => readSeedConfiguration({ ...env, SEED_ADMIN_PASSWORD: secret,
    SEED_MUNI_PASSWORD: secret }), /claves diferentes/);
  const settings = readSeedConfiguration({ ...env, SEED_ADMIN_PASSWORD: secret,
    SEED_MUNI_PASSWORD: randomBytes(18).toString('hex'), SEED_MUNI_USERNAME: ' Muni.YUNGAY ' });
  assert.equal(settings.admin, 'admin1');
  assert.equal(settings.muni, 'muni.yungay');
});
