'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');

test('PostgreSQL: reintentos concurrentes conservan un solo caso y su GPS privado tras reiniciar el servicio', {
  skip: !process.env.TEST_DATABASE_URL && 'Define TEST_DATABASE_URL para comprobar idempotencia y GPS con PostgreSQL real.',
  timeout: 60000
}, async t => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createApp } = require('../server/app');
  const { createReportesModel } = require('../server/reportes-model');
  const connectionString = process.env.TEST_DATABASE_URL;
  const schema = 'ab_envios_' + randomBytes(8).toString('hex');
  const management = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema, connectionTimeoutMillis: 5000 });
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
    try { await management.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await management.end(); }
  });
  await management.query('CREATE SCHEMA ' + schema);
  const cambios = await migrate(pool, { demo: true, permissions: false });
  assert.ok(cambios.includes('migrations/004_envios_idempotentes.sql'));
  assert.deepEqual(await migrate(pool, { demo: true, permissions: false }), []);
  const errores = [];
  const iniciar = async () => {
    server = await new Promise((resolve, reject) => {
      const listener = createApp(pool, { mfaKey: randomBytes(32).toString('hex'), logError: error => errores.push(error) })
        .listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    return 'http://127.0.0.1:' + server.address().port;
  };
  let base = await iniciar();
  const enviar = async (cuerpo, clave, headers = {}) => {
    const response = await fetch(base + '/api/reportes', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(clave ? { 'Idempotency-Key': clave } : {}), ...headers },
      body: JSON.stringify(cuerpo)
    });
    return { status: response.status, datos: await response.json() };
  };
  const clave = randomUUID();
  const gps = { latitud: -37.12101, longitud: -72.02002, precisionMetros: 78.5 };
  const body = { tipo: 'vif', direccion: '', observacion: 'Caso ficticio, GPS de prueba.', ubicacion: gps };
  const respuestas = await Promise.all(Array.from({ length: 4 }, () => enviar(body, clave)));
  const recibo = respuestas[0].datos;
  for (const respuesta of respuestas) {
    assert.equal(respuesta.status, 201);
    assert.deepEqual(respuesta.datos, recibo);
  }
  assert.deepEqual(Object.keys(recibo), ['reporte']);
  assert.deepEqual(Object.keys(recibo.reporte).sort(), ['estado', 'id', 'recibidoEn']);
  assert.equal(recibo.reporte.estado, 'Nuevo');
  const claveHash = createHash('sha256').update(clave).digest('hex');
  const guardados = (await pool.query(`
    SELECT id, folio, municipalidad_id, latitud, longitud, precision_gps_m, clave_envio_hash, huella_envio
    FROM reportes WHERE clave_envio_hash = $1
  `, [claveHash])).rows;
  assert.equal(guardados.length, 1);
  const guardado = guardados[0];
  assert.equal(guardado.latitud, gps.latitud);
  assert.equal(guardado.longitud, gps.longitud);
  assert.equal(guardado.precision_gps_m, gps.precisionMetros);
  assert.equal(guardado.clave_envio_hash.includes(clave), false);
  assert.match(guardado.huella_envio, /^[a-f0-9]{64}$/);
  const contarHistorial = async () => Number((await pool.query(
    "SELECT count(*) FROM historial WHERE reporte_id = $1 AND accion = 'recibido'", [guardado.id])).rows[0].count);
  assert.equal(await contarHistorial(), 1);
  await pool.query("UPDATE reportes SET estado_id = (SELECT id FROM estados_reporte WHERE codigo = 'cerrado') WHERE id = $1", [guardado.id]);
  await new Promise(resolve => server.close(resolve));
  server = null;
  base = await iniciar();
  const reanudado = await enviar(body, clave.toUpperCase());
  assert.equal(reanudado.status, 201);
  assert.deepEqual(reanudado.datos, recibo, 'La respuesta original no adopta el estado cambiado del caso.');
  assert.equal(await contarHistorial(), 1);
  const conflicto = await enviar({ ...body, observacion: 'Contenido distinto.' }, clave);
  assert.equal(conflicto.status, 409);
  assert.deepEqual(Object.keys(conflicto.datos), ['error']);
  assert.equal((await pool.query('SELECT count(*) FROM reportes WHERE clave_envio_hash = $1', [claveHash])).rows[0].count, '1');

  const modelo = createReportesModel(pool, 'yungay');
  const autorizado = await modelo.detalle(guardado.municipalidad_id, recibo.reporte.id);
  assert.deepEqual(autorizado.ubicacion, gps);
  assert.equal(Object.keys(autorizado).some(key => /hash|huella|clave/i.test(key)), false);
  assert.equal(await modelo.detalle(randomUUID(), recibo.reporte.id), null);
  const publico = await fetch(base + '/api/reportes/' + recibo.reporte.id);
  assert.equal(publico.status, 401);
  assert.deepEqual(Object.keys(await publico.json()), ['error']);

  const nuevo = await enviar({ ...body, direccion: 'Referencia manual adicional.' }, randomUUID());
  assert.equal(nuevo.status, 201);
  assert.notEqual(nuevo.datos.reporte.id, recibo.reporte.id);
  const legado = await enviar({ tipo: 'robo', direccion: 'Referencia ficticia sin GPS' });
  assert.equal(legado.status, 201);
  const filaLegado = (await pool.query('SELECT clave_envio_hash, huella_envio FROM reportes WHERE folio = $1', [legado.datos.reporte.id])).rows[0];
  assert.deepEqual(filaLegado, { clave_envio_hash: null, huella_envio: null });
  for (const ubicacion of [null, { ...gps, latitud: 91 }, { ...gps, precisionMetros: 0 }, { ...gps, extra: 1 }]) {
    assert.equal((await enviar({ ...body, ubicacion }, randomUUID())).status, 400);
  }
  assert.equal((await enviar(body, 'clave-no-valida')).status, 400);
  assert.equal((await enviar(body, randomUUID(), { origin: 'https://otro.example' })).status, 403);
  assert.deepEqual(errores, []);
});
