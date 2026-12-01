'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');

test('PostgreSQL: avisos privados, total estable y snapshot coherente ante commits tardíos', {
  skip: !process.env.TEST_DATABASE_URL && 'Define una base PostgreSQL de pruebas.', timeout: 45000
}, async t => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createApp } = require('../server/app');
  const schema = 'ab_novedades_' + randomBytes(8).toString('hex');
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: '-c search_path=' + schema });
  let server, hook = null;
  const errors = [];
  const pool = { query: (sql, values) => db.query(sql, values), async connect() {
    const client = await db.connect();
    const query = client.query.bind(client);
    return { release: error => client.release(error), async query(sql, values) {
      const active = hook;
      if (active && /LIMIT 201 OFFSET/.test(sql)) {
        const resultado = await query(sql, values);
        await active.insertar();
        active.terminar();
        return resultado;
      }
      if (active && /SELECT e.nombre AS estado/.test(sql)) await active.espera;
      return query(sql, values);
    } };
  } };
  t.after(async () => {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.end();
    try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await admin.end(); }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  await migrate(db, { demo: true, permissions: false });
  const municipio = (await db.query("SELECT id FROM municipalidades WHERE codigo='yungay'")).rows[0].id;
  const otro = (await db.query("INSERT INTO municipalidades(codigo,nombre,comuna) VALUES ('otra','Otra prueba','Otra comuna') RETURNING id")).rows[0].id;
  const session = async (rol, alcance, nombre) => {
    const id = (await db.query(`INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id,mfa_secreto_cifrado,mfa_activada_en,mfa_ultimo_paso)
      VALUES($1,'ficticio',$2,$3,'ficticio',now()-interval '1 second',0) RETURNING id`, [nombre, rol, alcance])).rows[0].id;
    const token = randomBytes(32).toString('hex');
    await db.query("INSERT INTO sesiones(token_hash,usuario_id,expira_en,mfa_verificada_en) VALUES($1,$2,now()+interval '1 hour',now())",
      [createHash('sha256').update(token).digest('hex'), id]);
    return 'alertabarrio_session=' + token;
  };
  const muni = await session('muni', municipio, 'muni.avisos');
  const ajeno = await session('muni', otro, 'muni.otra');
  const global = await session('admin', null, 'admin.avisos');
  const insertar = (cliente, alcance, referencia) => cliente.query(`INSERT INTO reportes(municipalidad_id,tipo_incidencia_id,estado_id,direccion_referencia)
    SELECT $1,t.id,e.id,$2 FROM tipos_incidencia t,estados_reporte e WHERE t.codigo='robo' AND e.codigo='nuevo' RETURNING folio`, [alcance, referencia]);
  server = await new Promise(resolve => {
    const s = createApp(pool, { mfaKey: randomBytes(32).toString('hex'), logError: e => errors.push(e.code || e.name) })
      .listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (ruta, cookie) => fetch(base + '/api/' + ruta, { headers: cookie ? { Cookie: cookie } : {} });
  const total = async cookie => {
    const response = await get('reportes/novedades', cookie);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const dto = await response.json();
    assert.deepEqual(Object.keys(dto), ['total']);
    assert.ok(Number.isSafeInteger(dto.total));
    return dto.total;
  };
  assert.equal((await get('reportes/novedades')).status, 401);
  const inicial = await total(muni);
  assert.equal(await total(ajeno), 0);
  assert.equal(await total(global), inicial);
  await insertar(db, otro, 'Referencia ajena ficticia');
  assert.equal(await total(muni), inicial);
  assert.equal(await total(ajeno), 1);
  assert.equal(await total(global), inicial + 1);
  await db.query("UPDATE reportes SET estado_id=(SELECT id FROM estados_reporte WHERE codigo='cerrado') WHERE municipalidad_id=$1", [municipio]);
  assert.equal(await total(muni), inicial, 'Un cambio de estado no es un nuevo ingreso.');

  // Una inserción confirmada entre página y agregado queda fuera de ambos
  // resultados del snapshot, y el sondeo posterior la cuenta exactamente una vez.
  let terminar;
  hook = { espera: new Promise(resolve => { terminar = resolve; }), terminar: () => terminar(),
    insertar: () => insertar(db, municipio, 'Entre página y total') };
  const listado = await (await get('reportes', muni)).json();
  hook = null;
  assert.equal(listado.resumen.total, inicial);
  assert.equal(listado.reportes.length, inicial);
  assert.equal(await total(muni), inicial + 1);

  // La transacción antigua recibe folio/fecha primero y confirma al final.
  const tardia = await db.connect();
  try {
    await tardia.query('BEGIN');
    await insertar(tardia, municipio, 'Transacción de ingreso tardía');
    await insertar(db, municipio, 'Ingreso confirmado primero');
    assert.equal(await total(muni), inicial + 2);
    await tardia.query('COMMIT');
  } finally { await tardia.query('ROLLBACK'); tardia.release(); }
  assert.equal(await total(muni), inicial + 3);
  const sondeos = await Promise.all(Array.from({ length: 60 }, () => get('reportes/novedades', muni)));
  assert.ok(sondeos.some(r => r.status === 429));
  for (const response of sondeos.filter(r => r.status === 429)) assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.deepEqual(errors, []);
});
