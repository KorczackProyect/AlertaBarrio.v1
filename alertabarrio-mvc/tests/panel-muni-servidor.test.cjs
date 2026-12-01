'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createReportesModel } = require('../server/reportes-model');
const snapshotPool = require('./snapshot-pool.cjs');

const municipio = '11111111-1111-4111-8111-111111111111';
const estados = ['Nuevo', 'Abierto', 'En curso', 'Cerrado', 'No concluido'];
const scope = /\(\$1::uuid IS NULL OR r\.municipalidad_id = \$1::uuid\)/;
const fecha = new Date('2026-11-19T15:20:00.000Z');
function reporte(numero = 1) {
  return {
    id: 'reporte-interno-' + numero, folio: 'AB-' + numero, recibido_en: fecha,
    direccion_referencia: 'Referencia ficticia', observaciones: 'Observación ficticia',
    municipalidad: 'Yungay', sector: 'Centro', tipo: 'vif', destacado_visual: true,
    estado: 'Nuevo', estado_id: 'estado-interno', nota: 'Última nota ficticia'
  };
}

test('el resumen municipal cuenta todo el alcance aunque la bandeja se consulte por páginas', async () => {
  const grupos = [
    ['Nuevo', 'Centro', 240], ['Nuevo', null, 5], ['Abierto', 'Centro', 50],
    ['En curso', 'Norte', 30], ['Cerrado', 'Centro', 100], ['No concluido', 'Sur', 25]
  ].map(([estado, sector, cantidad]) => ({ estado, sector, cantidad }));
  const rows = Array.from({ length: 450 }, (_, numero) => reporte(numero + 1));
  let agregadas = 0;
  const pool = { async query(sql, params) {
    assert.match(sql, scope, 'Las dos consultas deben conservar el mismo filtro municipal.');
    assert.equal(params[0], municipio);
    if (/count\(r\.id\)/i.test(sql)) {
      agregadas++;
      assert.deepEqual(params, [municipio]);
      assert.match(sql, /FROM estados_reporte e\s+LEFT JOIN reportes r ON r\.estado_id = e\.id AND/);
      assert.doesNotMatch(sql, /\bLIMIT\b|\bOFFSET\b|r\.folio|r\.observaciones|direccion_referencia|notas_internas/i);
      return { rows: grupos };
    }
    assert.match(sql, /LIMIT 201 OFFSET \$2/);
    return { rows: rows.slice(params[1], params[1] + 201) };
  } };
  const modelo = createReportesModel(snapshotPool(pool), 'yungay');
  const esperado = {
    total: 450, pendientes: 325,
    porEstado: { Nuevo: 245, Abierto: 50, 'En curso': 30, Cerrado: 100, 'No concluido': 25 },
    sectores: { Centro: 390, 'Por confirmar': 5, Norte: 30, Sur: 25 }
  };
  const primera = await modelo.listar(municipio, 0);
  const segunda = await modelo.listar(municipio, 200);
  const ultima = await modelo.listar(municipio, 400);
  assert.deepEqual(primera.resumen, esperado);
  assert.deepEqual(segunda.resumen, esperado);
  assert.deepEqual(ultima.resumen, esperado);
  assert.deepEqual([primera.reportes.length, segunda.reportes.length, ultima.reportes.length], [200, 200, 50]);
  assert.deepEqual([primera.siguiente, segunda.siguiente, ultima.siguiente], [200, 400, null]);
  assert.equal(agregadas, 3);
  assert.deepEqual(Object.keys(primera.resumen), ['total', 'pendientes', 'porEstado', 'sectores']);
});

test('una comuna sin casos conserva todos los estados en cero y no inventa sectores', async () => {
  const pool = { async query(sql, params) {
    assert.match(sql, scope);
    assert.equal(params[0], municipio);
    return { rows: /count\(r\.id\)/i.test(sql)
      ? estados.map(estado => ({ estado, sector: null, cantidad: 0 })) : [] };
  } };
  const resultado = await createReportesModel(snapshotPool(pool), 'yungay').listar(municipio, 0);
  assert.deepEqual(resultado, {
    reportes: [], siguiente: null, coincidencias: 0,
    resumen: { total: 0, pendientes: 0, porEstado: Object.fromEntries(estados.map(estado => [estado, 0])), sectores: {} }
  });
});

test('el alcance global de administración usa null también en la consulta de contadores', async () => {
  const calls = [];
  const pool = { async query(sql, params) {
    calls.push({ sql, params });
    assert.match(sql, scope);
    assert.equal(params[0], null);
    return { rows: /count\(r\.id\)/i.test(sql)
      ? estados.map(estado => ({ estado, sector: estado === 'Cerrado' ? '__proto__' : null, cantidad: estado === 'Cerrado' ? 2 : 0 })) : [] };
  } };
  const { resumen } = await createReportesModel(snapshotPool(pool), 'yungay').listar(null, 0);
  assert.equal(calls.length, 2);
  assert.equal(resumen.total, 2);
  assert.equal(resumen.pendientes, 0);
  assert.equal(resumen.porEstado.Cerrado, 2);
  assert.equal(Object.hasOwn(resumen.sectores, '__proto__'), true);
  assert.equal(resumen.sectores.__proto__, 2);
  assert.equal(Object.getPrototypeOf(resumen.sectores), Object.prototype);
});

test('un folio fuera del alcance no consulta historial ni notas', async () => {
  const calls = [];
  const folio = 'AB-AJENO';
  const pool = { async query(sql, params) {
    calls.push({ sql, params });
    assert.match(sql, scope);
    assert.match(sql, /r\.folio = \$2/);
    assert.deepEqual(params, [municipio, folio]);
    return { rows: [] };
  } };
  assert.equal(await createReportesModel(snapshotPool(pool), 'yungay').detalle(municipio, folio), null);
  assert.equal(calls.length, 1);
});

test('el detalle autorizado entrega notas recientes y fechas del historial sin identificadores internos', async () => {
  const original = reporte();
  const reciente = new Date('2026-11-19T17:00:00.000Z');
  const anterior = new Date('2026-11-19T16:00:00.000Z');
  const calls = [];
  const pool = { async query(sql, params) {
    calls.push({ sql, params });
    if (/FROM reportes r/.test(sql)) {
      assert.match(sql, scope);
      assert.deepEqual(params, [municipio, original.folio]);
      return { rows: [original] };
    }
    assert.deepEqual(params, [original.id], 'Solo se consultan hijos del reporte previamente autorizado.');
    if (/FROM historial h/.test(sql)) {
      assert.match(sql, /WHERE h\.reporte_id = \$1 ORDER BY h\.creado_en, h\.id/);
      return { rows: [{ accion: 'recibido', creado_en: fecha, actor: 'envio_anonimo',
        anterior: null, nuevo: 'Nuevo', id: 'no-publicar' }] };
    }
    if (/FROM evidencias ev/.test(sql)) return { rows: [] };
    assert.match(sql, /FROM notas_internas n JOIN usuarios u ON u\.id = n\.usuario_id/);
    assert.match(sql, /WHERE n\.reporte_id = \$1 ORDER BY n\.creada_en DESC, n\.id DESC/);
    return { rows: [
      { texto: 'Nota más reciente', actor: 'funcionario1', creada_en: reciente, id: 'privado-1' },
      { texto: 'Primera nota', actor: 'funcionario2', creada_en: anterior, id: 'privado-2' }
    ] };
  } };
  const detalle = await createReportesModel(snapshotPool(pool), 'yungay').detalle(municipio, original.folio);
  assert.equal(calls.length, 4);
  assert.equal(detalle.destacado, true);
  assert.deepEqual(detalle.notas.map(nota => nota.texto), ['Nota más reciente', 'Primera nota']);
  assert.deepEqual(detalle.notas.map(nota => nota.fecha), [reciente.toISOString(), anterior.toISOString()]);
  assert.deepEqual(detalle.notas.map(nota => nota.actor), ['funcionario1', 'funcionario2']);
  assert.ok(detalle.notas.every(nota => typeof nota.fechaTexto === 'string' && nota.fechaTexto.length > 0));
  assert.deepEqual(Object.keys(detalle.notas[0]), ['texto', 'actor', 'fechaTexto', 'fecha']);
  assert.deepEqual(detalle.historial[0], {
    accion: 'recibido', fechaTexto: detalle.historial[0].fechaTexto, fecha: fecha.toISOString(),
    actor: 'envio_anonimo', estadoAnterior: null, estadoNuevo: 'Nuevo'
  });
  assert.ok(detalle.historial[0].fechaTexto.length > 0);
  assert.equal(JSON.stringify(detalle).includes('no-publicar'), false);
  assert.equal(JSON.stringify(detalle.notas).includes('privado-'), false);
});
