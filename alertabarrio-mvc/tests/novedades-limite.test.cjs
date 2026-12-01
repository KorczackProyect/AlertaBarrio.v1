'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createNovedadesLimit } = require('../server/novedades-limite');

test('el sondeo limita por cuenta, no extiende rechazos y libera entradas caducadas', () => {
  let ahora = 0;
  const consumir = createNovedadesLimit({ now: () => ahora, capacity: 2, windowMs: 60000, maxEntries: 2 });
  assert.equal(consumir('cuenta-a'), 0);
  assert.equal(consumir('cuenta-a'), 0);
  assert.equal(consumir('cuenta-a'), 60);
  assert.equal(consumir('cuenta-b'), 0);
  assert.equal(consumir('cuenta-c'), 60);
  ahora = 59000;
  assert.equal(consumir('cuenta-a'), 1);
  ahora = 60000;
  assert.equal(consumir('cuenta-c'), 0);
  assert.equal(consumir('cuenta-a'), 0);
});
