'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { validarConsulta, hashesGestion, patronBusqueda, claveValida } = require('../server/gestion-validacion');
const { createReportesModel } = require('../server/reportes-model');
const snapshotPool = require('./snapshot-pool.cjs');

test('los filtros admiten texto y paginación acotados, sin objetos, controles ni criterios desconocidos', () => {
  assert.deepEqual(validarConsulta({ offset: '200', tipo: 'vif', estado: 'En curso', busqueda: '  Ñuble  ' }), {
    datos: { offset: 200, filtros: { tipo: 'vif', estado: 'En curso', busqueda: 'Ñuble' } }
  });
  assert.equal(validarConsulta({}).datos.offset, 0);
  const sector = randomUUID();
  assert.deepEqual(validarConsulta({ sector: sector.toUpperCase(), orden: 'nuevos-antiguos' }).datos.filtros,
    { tipo: '', estado: '', busqueda: '', sector, orden: 'nuevos-antiguos' });
  assert.equal(validarConsulta({ sector: 'sin-sector' }).datos.filtros.sector, 'sin-sector');
  for (const consulta of [
    { offset: ['0', '200'] }, { offset: '-1' }, { offset: '1e2' }, { offset: '10000001' },
    { busqueda: ['uno', 'dos'] }, { estado: {} }, { tipo: 'a'.repeat(41) },
    { busqueda: 'a'.repeat(201) }, { busqueda: 'uno\n' }, { q: 'no-admitido' }, { sector: 'otro' },
    { sector: [sector] }, { orden: 'sin-orden' }
  ]) assert.ok(validarConsulta(consulta).error, JSON.stringify(consulta));
});

test('la huella de gestión liga actor externo, caso y contenido sin conservar la clave en claro', () => {
  const clave = randomUUID();
  assert.equal(claveValida(clave), true);
  for (const invalida of [undefined, '', randomUUID() + '\n', 'clave']) assert.equal(claveValida(invalida), false);
  const datos = { estado: 'En curso', nota: 'Nota ficticia', claveGestion: clave };
  const original = hashesGestion('AB-CASO', datos);
  assert.deepEqual(hashesGestion('AB-CASO', { ...datos, claveGestion: clave.toUpperCase() }), original);
  assert.notEqual(hashesGestion('AB-OTRO', datos).huella, original.huella);
  assert.notEqual(hashesGestion('AB-CASO', { ...datos, nota: 'Otra' }).huella, original.huella);
  assert.match(original.claveHash, /^[a-f0-9]{64}$/);
  assert.match(original.huella, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(original).includes(clave), false);
  assert.deepEqual(hashesGestion('AB-CASO', { nota: 'Legado' }), { claveHash: null, huella: null });
});

test('los comodines de búsqueda se tratan como texto y los acentos se normalizan', () => {
  assert.equal(patronBusqueda('ÑÚBLE 100%_!'), '%nuble 100!%!_!!%');
  assert.equal(patronBusqueda('N\u0303u\u0301ble'), '%nuble%');
});

test('el listado filtrado cuenta todas las coincidencias antes de paginar y conserva el alcance', async () => {
  const municipio = randomUUID();
  const fecha = new Date();
  const filas = Array.from({ length: 201 }, (_, numero) => ({
    folio: 'AB-' + numero, tipo: 'vif', destacado_visual: true, municipio: 'Yungay', sector: 'Centro',
    direccion_referencia: 'Prueba', observaciones: '', recibido_en: fecha, estado: 'Nuevo'
  }));
  const calls = [];
  const pool = { async query(sql, params) {
    calls.push({ sql, params });
    assert.match(sql, /\(\$1::uuid IS NULL OR r\.municipalidad_id = \$1::uuid\)/);
    assert.equal(params[0], municipio);
    if (/count\(r\.id\)/.test(sql)) return { rows: [{ estado: 'Nuevo', sector: 'Centro', cantidad: 500 }] };
    assert.deepEqual(params, [municipio, 200, 'vif', 'Nuevo', '%100!%!_%']);
    assert.match(sql, /t\.codigo = \$3/);
    assert.match(sql, /e\.nombre = \$4/);
    assert.match(sql, /LIKE \$5 ESCAPE '!'/);
    assert.equal(sql.includes('100%_'), false);
    return { rows: /^SELECT count\(\*\)/.test(sql) ? [{ cantidad: 260 }] : filas };
  } };
  const bandeja = await createReportesModel(snapshotPool(pool), 'yungay').listar(municipio, 200, { tipo: 'vif', estado: 'Nuevo', busqueda: '100%_' });
  assert.equal(calls.length, 3);
  assert.equal(bandeja.reportes.length, 200);
  assert.equal(bandeja.siguiente, 400);
  assert.equal(bandeja.coincidencias, 260);
  assert.equal(bandeja.resumen.total, 500);
});
