'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createApp } = require('../server/app');

const ventana = 60_000;
const reporte = {
  tipo: 'vif', direccion: 'Referencia ficticia para pruebas', observacion: ''
};

function crearPoolDePrueba() {
  const uso = { conexiones: 0, consultasDirectas: 0, reportes: 0, historial: 0 };
  return {
    uso,
    async query(sql) {
      uso.consultasDirectas++;
      if (/FROM tipos_incidencia/.test(sql)) {
        return { rows: [{ codigo: 'vif', nombre: 'Violencia intrafamiliar', destacado_visual: true }] };
      }
      if (/FROM estados_reporte/.test(sql)) return { rows: [{ codigo: 'nuevo', nombre: 'Nuevo' }] };
      if (/FROM sesiones/.test(sql)) return { rows: [] };
      assert.fail('Consulta directa inesperada durante la prueba');
    },
    async connect() {
      uso.conexiones++;
      return {
        async query(sql) {
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return {};
          if (/INSERT INTO reportes/.test(sql)) {
            const id = ++uso.reportes;
            return { rows: [{ id, folio: 'AB-T' + id, recibido_en: new Date(0), estado_id: 1 }] };
          }
          if (/INSERT INTO historial/.test(sql)) {
            uso.historial++;
            return {};
          }
          assert.fail('Consulta de transacción inesperada durante la prueba');
        },
        release() {}
      };
    }
  };
}

async function arrancar(t, { porOrigen = 2, global = 3, proxyDePrueba = false } = {}) {
  const pool = crearPoolDePrueba();
  const errores = [];
  let reloj = 100_000;
  const app = createApp(pool, {
    mfaKey: randomBytes(32).toString('hex'),
    // Este harness prueba cupos sin una base de auditoría; el logger tiene pruebas propias.
    audit: async () => {},
    logError: error => errores.push(error),
    reportLimit: {
      perOrigin: { capacity: porOrigen, windowMs: ventana },
      global: { capacity: global, windowMs: ventana },
      now: () => reloj
    }
  });
  // Sólo para representar orígenes distintos con el mismo servidor local.
  if (proxyDePrueba) app.set('trust proxy', 'loopback');
  const server = await new Promise((resolve, reject) => {
    const enPrueba = app.listen(0, '127.0.0.1', () => resolve(enPrueba));
    enPrueba.once('error', reject);
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    assert.deepEqual(errores, []);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  async function pedir(path, options = {}) {
    const response = await fetch(base + path, options);
    return { status: response.status, headers: response.headers, body: await response.json() };
  }
  function enviar({ ip, headers = {}, cuerpo = JSON.stringify(reporte) } = {}) {
    return pedir('/api/reportes', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(ip ? { 'x-forwarded-for': ip } : {}),
        ...headers
      },
      body: cuerpo
    });
  }
  return { enviar, pedir, pool, avanzar: ms => { reloj += ms; } };
}

function comprobarBloqueo(respuesta) {
  assert.equal(respuesta.status, 429);
  const espera = respuesta.headers.get('retry-after');
  assert.match(espera || '', /^[1-9]\d*$/);
  assert.ok(Number(espera) <= ventana / 1000);
  assert.deepEqual(Object.keys(respuesta.body), ['error']);
  assert.equal(typeof respuesta.body.error, 'string');
  assert.equal(respuesta.headers.get('cache-control'), 'no-store');
}

test('los reportes anónimos normales entran y el límite por origen se aplica antes de PostgreSQL', async t => {
  const { enviar, pedir, pool, avanzar } = await arrancar(t, { global: 4 });

  assert.equal((await enviar({ headers: { origin: 'https://ejemplo.invalid' } })).status, 403);
  assert.equal((await enviar({ headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await enviar({ cuerpo: '{' })).status, 400);
  assert.equal((await enviar({ cuerpo: '{}' })).status, 400);
  assert.deepEqual(pool.uso, { conexiones: 0, consultasDirectas: 0, reportes: 0, historial: 0 });

  assert.equal((await pedir('/api/catalogo')).status, 200);
  assert.equal((await pedir('/api/reportes')).status, 401);
  const primero = await enviar({ ip: '192.0.2.1' });
  const segundo = await enviar({ ip: '192.0.2.2' });
  assert.equal(primero.status, 201);
  assert.equal(primero.body.reporte.id, 'AB-T1');
  assert.equal(segundo.status, 201);
  const antes = { ...pool.uso };
  const tercero = await enviar({
    ip: '192.0.2.3',
    headers: { cookie: 'alertabarrio_session=' + 'a'.repeat(64) }
  });
  comprobarBloqueo(tercero);
  assert.deepEqual(pool.uso, antes);
  assert.equal(pool.uso.reportes, 2);
  assert.equal(pool.uso.historial, 2);

  avanzar(ventana + 1);
  assert.equal((await enviar()).status, 201);
  assert.equal(pool.uso.reportes, 3);
});

test('el tope global protege la bandeja aun con orígenes distintos', async t => {
  const { enviar, pedir, pool } = await arrancar(t, { proxyDePrueba: true });
  const a = '192.0.2.1';
  const b = '192.0.2.2';
  const c = '192.0.2.3';
  const d = '192.0.2.4';
  assert.equal((await enviar({ ip: a })).status, 201);
  assert.equal((await enviar({ ip: a })).status, 201);
  const local = await enviar({ ip: a });
  comprobarBloqueo(local);
  assert.equal(pool.uso.reportes, 2);

  // Un rechazo por origen no debe gastar el último cupo global. Dos solicitudes
  // simultáneas de orígenes distintos compiten por él, pero sólo una entra.
  const ultimos = await Promise.all([enviar({ ip: b }), enviar({ ip: c })]);
  assert.deepEqual(ultimos.map(respuesta => respuesta.status).sort(), [201, 429]);
  const antes = { ...pool.uso };
  const rechazoGlobal = await enviar({ ip: d });
  comprobarBloqueo(rechazoGlobal);
  assert.deepEqual(rechazoGlobal.body, local.body);
  assert.deepEqual(pool.uso, antes);
  assert.equal(pool.uso.reportes, 3);
  assert.equal(pool.uso.historial, 3);
  assert.equal((await pedir('/api/catalogo')).status, 200);
});

test('los cupos se recuperan de forma gradual sin que los rechazos prolonguen el bloqueo', async t => {
  const { enviar, pool, avanzar } = await arrancar(t, { global: 10 });
  assert.equal((await enviar()).status, 201);
  avanzar(30_000);
  assert.equal((await enviar()).status, 201);
  const lleno = await enviar();
  comprobarBloqueo(lleno);
  assert.equal(lleno.headers.get('retry-after'), '30');

  avanzar(30_001);
  assert.equal((await enviar()).status, 201);
  const aunLleno = await enviar();
  comprobarBloqueo(aunLleno);
  assert.equal(aunLleno.headers.get('retry-after'), '30');
  assert.equal(pool.uso.reportes, 3);

  avanzar(30_000);
  assert.equal((await enviar()).status, 201);
  assert.equal(pool.uso.reportes, 4);
});
