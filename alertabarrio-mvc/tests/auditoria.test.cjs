'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAudit } = require('../server/auditoria');
const user = '11111111-1111-4111-8111-111111111111';

test('la bitácora solo admite metadatos enumerados y no acepta contenido ciudadano', async () => {
  const writes = [];
  const audit = createAudit({ query: async (sql, args) => writes.push({ sql, args }) });
  await audit('lectura_reporte', { usuarioId: user, reporteFolio: 'AB-ABC123' });
  assert.deepEqual(writes[0].args, ['lectura_reporte', user, 'AB-ABC123', 'permitido']);
  assert.match(writes[0].sql, /^INSERT INTO eventos_seguridad /);
  assert.doesNotMatch(writes[0].sql, /RETURNING/);
  for (const meta of [{ descripcion: 'texto no admitido' }, { ip: '192.0.2.1' }, { usuarioId: 'nombre' },
    { resultado: 'otro' }, { reporteFolio: 'texto con dirección' }, { cookie: 'secreto' }]) {
    await assert.rejects(audit('lectura_reporte', meta), TypeError);
  }
  await assert.rejects(audit('evento-no-admitido'), TypeError);
  assert.equal(writes.length, 1);
});

test('el lote queda acotado y usa el mismo executor de una transacción', async () => {
  const calls = [];
  const audit = createAudit({ query: async () => assert.fail('No se debe salir de la transacción') });
  const executor = { query: async (sql, args) => calls.push({ sql, args }) };
  await audit.batch([
    { evento: 'listado_reportes', meta: { usuarioId: user } },
    { evento: 'lectura_reporte', meta: { usuarioId: user, reporteFolio: 'AB-UNO' } }
  ], executor);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.length, 8);
  await assert.rejects(audit.batch(Array.from({ length: 202 }, () => ({ evento: 'login' }))), TypeError);
});

test('las acciones administrativas identifican actor y objetivo sin admitir secretos', async () => {
  const writes = [];
  const objetivo = '22222222-2222-4222-8222-222222222222';
  const audit = createAudit({ query: async (sql, args) => writes.push({ sql, args }) });
  await audit('funcionario_creado', { usuarioId: user, objetivoUsuarioId: objetivo });
  assert.deepEqual(writes[0].args, ['funcionario_creado', user, null, 'permitido', objetivo]);
  assert.match(writes[0].sql, /objetivo_usuario_id/);
  for (const meta of [{ objetivoUsuarioId: 'nombre' }, { password: 'secreto' }, { mfa: 'secreto' }]) {
    await assert.rejects(audit('funcionario_desactivado', meta), TypeError);
  }
  assert.equal(writes.length, 1);
});

test('los fallos de base se reducen sin exponer consultas o secretos', async () => {
  const audit = createAudit({ query: async () => { throw new Error('Contenido que no se debe comunicar'); } });
  await assert.rejects(audit('mfa', { usuarioId: user }), error => {
    assert.equal(error.code, 'AUDIT_UNAVAILABLE');
    assert.equal(error.status, 503);
    assert.doesNotMatch(error.message, /Contenido/);
    return true;
  });
});

test('los rechazos anónimos tienen un cupo acotado y un aviso sin datos de entrada', async () => {
  let time = 0, calls = 0, warnings = 0;
  const audit = createAudit({ query: async () => { calls++; throw new Error('error externo'); } }, {
    now: () => time, maxBestEffort: 2, warn: (...args) => { assert.deepEqual(args, []); warnings++; }
  });
  assert.equal(await audit.bestEffort('login', { resultado: 'rechazado' }), false);
  assert.equal(await audit.bestEffort('login', { resultado: 'rechazado' }), false);
  assert.equal(await audit.bestEffort('login', { resultado: 'rechazado' }), false);
  assert.equal(calls, 2);
  assert.equal(warnings, 1);
  time = 60000;
  await audit.bestEffort('login', { resultado: 'rechazado' });
  assert.equal(calls, 3);
  assert.equal(warnings, 2);
});
