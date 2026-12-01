'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createReportLimit, fromEnvironment } = require('../server/reportes-limite');

test('la configuración de cupos es acotada y rechaza valores que desactivarían la protección', () => {
  const config = fromEnvironment({});
  assert.equal(config.perOrigin.capacity, 5);
  assert.equal(config.global.capacity, 30);
  assert.equal(config.perOrigin.windowMs, 60000);
  assert.equal(fromEnvironment({ REPORT_LIMIT_IP: '8' }).perOrigin.capacity, 8);
  assert.equal(fromEnvironment({ REPORT_LIMIT_WINDOW_SECONDS: '90' }).global.windowMs, 90000);
  for (const value of ['0', '-1', '1.2', 'Infinity', 'NaN', '5000000', 'true', ' 5']) {
    assert.throws(() => fromEnvironment({ REPORT_LIMIT_IP: value }));
  }
  assert.throws(() => fromEnvironment({ REPORT_LIMIT_WINDOW_SECONDS: '3601' }));
  assert.throws(() => createReportLimit({ perOrigin: { capacity: 0, windowMs: 60000 } }));
});

test('rotar la dirección IPv6 dentro de una subred no permite saltar el cupo', () => {
  const consume = createReportLimit({
    perOrigin: { capacity: 1, windowMs: 60000 }, global: { capacity: 10, windowMs: 60000 }, now: () => 0
  });
  assert.equal(consume('2001:db8:1234:1::1'), 0);
  assert.equal(consume('2001:db8:1234:1::2'), 60);
  assert.equal(consume('2001:db8:1234:2::1'), 0);
  assert.equal(consume('::ffff:192.0.2.1'), 0);
  assert.equal(consume('192.0.2.1'), 60);
});

test('el límite de memoria no elimina un bloqueo activo y recupera espacio al expirar', () => {
  let time = 0;
  const consume = createReportLimit({
    perOrigin: { capacity: 1, windowMs: 60000 }, global: { capacity: 10, windowMs: 60000 },
    now: () => time, maxOrigins: 2
  });
  assert.equal(consume('192.0.2.1'), 0);
  assert.equal(consume('192.0.2.2'), 0);
  assert.ok(consume('192.0.2.3') > 0);
  assert.equal(consume('192.0.2.1'), 60);
  time = 60000;
  assert.equal(consume('192.0.2.3'), 0);
});
