'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const v = require('../server/admin-validacion');
const { createAdminLimit } = require('../server/admin-limite');
const id = '00000000-0000-4000-8000-000000000001';
const valido = { usuario: 'Funcionario.1', municipalidadId: id, password: 'ClaveInicialSoloPrueba42' };

test('Admin: creación normaliza cuenta, fuerza campos y limita contraseñas antes de hash', () => {
  assert.equal(v.alta(valido).datos.usuario, 'funcionario.1');
  for (const datos of [{ ...valido, rol: 'admin' }, { ...valido, password: 'corta' },
    { ...valido, password: 'a'.repeat(257) }, { ...valido, password: '\n' + valido.password },
    { ...valido, municipalidadId: 'otra' }, { ...valido, usuario: ['admin'] }]) assert.ok(v.alta(datos).error);
  assert.ok(v.alta({ ...valido, password: '😀'.repeat(7) }).error);
  assert.ok(v.baja(id, { activo: false }).datos);
  assert.ok(v.baja(id, { activo: true }).error);
  assert.ok(v.baja(id, { activo: false, rol: 'muni' }).error);
});
test('Admin: filtros y páginas rechazan campos, fechas y cursores alterados', () => {
  assert.equal(v.usuarios({ estado: 'activos', offset: '50' }).datos.offset, 50);
  assert.equal(v.usuarios({ usuario: ' Funcionario.1 ' }).datos.usuario, 'funcionario.1');
  for (const usuario of ['', ['valid.1'], "' OR 1=1", 'nombre con espacios']) assert.ok(v.usuarios({ usuario }).error);
  for (const query of [{ estado: 'otro' }, { offset: '-1' }, { busqueda: ['x'] }, { offset: '01' }, { rol: 'admin' }]) assert.ok(v.usuarios(query).error);
  assert.ok(v.auditoria({ desde: '2026-02-29' }).error);
  assert.ok(v.auditoria({ desde: '2026-11-29', hasta: '2026-11-28' }).error);
  assert.ok(v.auditoria({ evento: 'secreto' }).error);
  assert.ok(v.auditoria({ usuario: "'or1=1" }).error);
  assert.ok(v.auditoria({ resultado: ['permitido'] }).error);
  const antes = v.cursorCodificar({ id, cursor_fecha: '2026-11-29T12:34:56.123456Z' });
  assert.equal(v.auditoria({ antes }).datos.antesFecha, '2026-11-29T12:34:56.123456Z');
  for (const cursor of ['%%%', 'x'.repeat(221), Buffer.from(JSON.stringify({ fecha: '2026-11-29T12:34:56.123Z', id })).toString('base64url')]) assert.ok(v.auditoria({ antes: cursor }).error);
  assert.ok(v.auditoria({ antes: Buffer.from(JSON.stringify({ fecha: '0000-11-29T12:34:56.123456Z', id })).toString('base64url') }).error);
});
test('Admin: cupos de hash se liberan una sola vez, limitan cuenta y vencen', () => {
  let now = 0;
  const limite = createAdminLimit({ now: () => now, maxEntries: 2 });
  const a = limite('a', true), b = limite('b', true);
  assert.equal(limite('a', true).status, 503);
  a.liberar(); a.liberar();
  const c = limite('a', true); assert.equal(limite('a', true).status, 503);
  c.liberar(); b.liberar();
  for (let i = 0; i < 3; i++) limite('a', true).liberar();
  assert.equal(limite('a', true).status, 429);
  assert.equal(limite('c').status, 503);
  now = 60000; assert.ok(limite('c').liberar);
});
