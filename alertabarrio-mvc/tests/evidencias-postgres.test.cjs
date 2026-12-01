'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomBytes, randomUUID } = require('node:crypto');
const { sha256 } = require('../server/evidencias-validacion');

test('PostgreSQL: archivos privados, reintentos y permisos conservan un caso y un binario sin publicar secretos', {
  skip: !process.env.TEST_DATABASE_URL && 'Define TEST_DATABASE_URL para verificar adjuntos privados reales.', timeout: 60000
}, async t => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createApp } = require('../server/app');
  const { createAudit } = require('../server/auditoria');
  const { createEvidenciasModel } = require('../server/evidencias-model');
  const schema = 'ab_evidencias_' + randomBytes(8).toString('hex');
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: '-c search_path=' + schema });
  let server, lecturasBinarias = 0, fallaAudit = false, bloqueoLectura = null;
  const errors = [];
  const pool = { connect: () => db.connect(), query(sql, params) {
    if (/SELECT contenido FROM archivos_evidencia/.test(sql)) lecturasBinarias++;
    return db.query(sql, params);
  } };
  t.after(async () => {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.end();
    try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await admin.end(); }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  assert.ok((await migrate(db, { demo: true, permissions: false })).includes('migrations/006_evidencias_privadas.sql'));
  assert.deepEqual(await migrate(db, { demo: true, permissions: false }), []);
  const municipalidad = (await db.query("SELECT id FROM municipalidades WHERE codigo='yungay'")).rows[0].id;
  const otraMunicipalidad = (await db.query("INSERT INTO municipalidades (codigo,nombre,comuna) VALUES ('otra','Otra municipalidad ficticia','Otra comuna ficticia') RETURNING id")).rows[0].id;
  const session = async (rol, municipio, username) => {
    const user = (await db.query(`INSERT INTO usuarios (usuario,password_hash,rol,municipalidad_id,mfa_secreto_cifrado,mfa_activada_en,mfa_ultimo_paso)
      VALUES ($1,'ficticio-no-login',$2,$3,'ficticio',now()-interval '1 second',0) RETURNING id`, [username, rol, municipio])).rows[0].id;
    const token = randomBytes(32).toString('hex');
    await db.query("INSERT INTO sesiones (token_hash,usuario_id,expira_en,mfa_verificada_en) VALUES ($1,$2,now()+interval '1 hour',now())", [sha256(token), user]);
    return 'alertabarrio_session=' + token;
  };
  const muni = await session('muni', municipalidad, 'muni.adjuntos');
  const ajeno = await session('muni', otraMunicipalidad, 'muni.ajeno');
  const administrador = await session('admin', null, 'admin.adjuntos');
  const realAudit = createAudit(pool);
  const audit = async (evento, meta, client) => {
    if (fallaAudit && evento === 'lectura_reporte') throw Object.assign(new Error('Auditoría de prueba no disponible.'), { code: 'AUDIT_UNAVAILABLE' });
    if (bloqueoLectura && evento === 'lectura_reporte') {
      const bloqueo = bloqueoLectura;
      if (++bloqueo.reservadas === 2) bloqueo.listas();
      await bloqueo.espera;
    }
    return realAudit(evento, meta, client);
  };
  server = await new Promise((resolve, reject) => {
    const s = createApp(pool, { mfaKey: randomBytes(32).toString('hex'), audit,
      reportLimit: { perOrigin: { capacity: 100, windowMs: 60000 }, global: { capacity: 100, windowMs: 60000 } },
      logError: e => errors.push(e.code || e.name) }).listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
  const amr = Buffer.from('#!AMR\n1234');
  const file = (nombre, tipoMime, bytes) => ({ idCliente: randomUUID(), nombre, tipoMime, tamanoBytes: bytes.length, sha256: sha256(bytes) });
  const evidencias = [file('Foto ficticia ñ.png', 'image/png', png), file('Audio ficticio.amr', 'audio/amr', amr)];
  const key = randomUUID(), body = { tipo: 'vif', direccion: 'Referencia ficticia para adjuntos', evidencias };
  const post = (cuerpo, clave = key) => fetch(base + '/api/reportes', { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(clave ? { 'Idempotency-Key': clave } : {}) }, body: JSON.stringify(cuerpo) });
  const responses = await Promise.all(Array.from({ length: 4 }, () => post(body)));
  for (const response of responses) assert.equal(response.status, 201);
  const recibos = await Promise.all(responses.map(r => r.json()));
  for (const recibo of recibos) assert.deepEqual(recibo, recibos[0]);
  const folio = recibos[0].reporte.id;
  assert.deepEqual(Object.keys(recibos[0].reporte).sort(), ['estado', 'id', 'recibidoEn']);
  assert.equal((await db.query('SELECT count(*) FROM reportes WHERE folio=$1', [folio])).rows[0].count, '1');
  assert.equal((await db.query('SELECT count(*) FROM evidencias ev JOIN reportes r ON r.id=ev.reporte_id WHERE r.folio=$1', [folio])).rows[0].count, '2');
  const path = index => '/api/reportes/' + folio + '/evidencias/' + evidencias[index].idCliente;
  const status = (index, clave = key) => fetch(base + path(index) + '/estado', { headers: clave ? { 'Idempotency-Key': clave } : {} });
  const put = (index, bytes, clave = key, tipo = evidencias[index].tipoMime) => fetch(base + path(index), { method: 'PUT', headers: { 'Idempotency-Key': clave, 'Content-Type': tipo }, body: bytes });
  assert.deepEqual(await (await status(0)).json(), { recibida: false });
  assert.equal((await status(0, randomUUID())).status, 404);
  assert.equal((await status(0, null)).status, 404);
  assert.equal((await put(0, png, randomUUID())).status, 404);
  assert.equal((await put(0, png, key, 'image/jpeg')).status, 415);
  assert.equal((await put(0, Buffer.alloc(png.length))).status, 422);
  assert.equal((await put(0, png.subarray(0, png.length - 1))).status, 422);
  assert.equal((await put(0, Buffer.concat([png, Buffer.from('x')]))).status, 413);
  assert.equal((await put(0, png)).status, 200);
  assert.deepEqual(await (await status(0)).json(), { recibida: true });
  assert.deepEqual(await (await put(0, png)).json(), { recibida: true });
  const datosArchivo = (await db.query('SELECT ev.* FROM evidencias ev JOIN reportes r ON r.id=ev.reporte_id WHERE r.folio=$1 AND ev.id_cliente=$2', [folio, evidencias[0].idCliente])).rows[0];
  await assert.rejects(db.query(`INSERT INTO evidencias (reporte_id,nombre_original,referencia_almacenamiento,tipo_mime,tamano_bytes,id_cliente,sha256)
    VALUES ($1,'falso.png',$2,'image/png',12,$3,NULL)`, [datosArchivo.reporte_id, 'pg:' + randomUUID(), randomUUID()]), e => e.code === '23514');
  const modelo = createEvidenciasModel(db);
  assert.deepEqual(await Promise.all([modelo.guardar(datosArchivo.id, png), modelo.guardar(datosArchivo.id, png)]), [true, true]);
  assert.equal(await modelo.guardar(datosArchivo.id, Buffer.alloc(png.length)), false);
  assert.equal((await db.query('SELECT count(*) FROM archivos_evidencia WHERE evidencia_id=$1', [datosArchivo.id])).rows[0].count, '1');
  assert.equal((await post({ ...body, evidencias: [{ ...evidencias[0], nombre: 'Cambio.png' }, evidencias[1]] })).status, 409);
  assert.equal((await post({ ...body, evidencias: [{ ...evidencias[0], nombre: 'peligro.html' }] }, randomUUID())).status, 400);
  assert.equal((await post(body, null)).status, 400);
  const detail = async cookie => fetch(base + '/api/reportes/' + folio, { headers: cookie ? { cookie } : {} });
  const publicDetail = await detail(); assert.equal(publicDetail.status, 401);
  assert.equal((await detail(ajeno)).status, 404);
  const detalle = (await (await detail(muni)).json()).reporte;
  assert.deepEqual(detalle.evidencias.map(e => e.disponible).sort(), [false, true]);
  const visible = detalle.evidencias.find(e => e.disponible);
  assert.deepEqual(Object.keys(visible).sort(), ['disponible', 'id', 'nombre', 'tamanoBytes', 'tipoMime']);
  const str = JSON.stringify(detalle);
  for (const secreto of [key, evidencias[0].idCliente, evidencias[0].sha256, datosArchivo.referencia_almacenamiento]) assert.equal(str.includes(secreto), false);
  assert.match(detalle.evidencia, /1 disponibles.*1 pendientes/);
  const download = (cookie, id = visible.id) => fetch(base + '/api/reportes/' + folio + '/archivos/' + id,
    { headers: cookie ? { cookie } : {} });
  assert.equal((await download()).status, 401);
  assert.equal((await fetch(base + '/api/reportes/' + folio + '/archivos/' + visible.id, { headers: { 'Idempotency-Key': key } })).status, 401);
  assert.equal((await download(ajeno)).status, 404);
  const pending = detalle.evidencias.find(e => !e.disponible);
  assert.equal((await download(muni, pending.id)).status, 404);
  assert.equal(lecturasBinarias, 0);
  fallaAudit = true;
  assert.equal((await download(muni)).status, 503);
  assert.equal(lecturasBinarias, 0, 'Una auditoría fallida no llega a leer el bytea.');
  fallaAudit = false;
  const downloaded = await download(muni);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get('cache-control'), 'no-store');
  assert.equal(downloaded.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(downloaded.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.match(downloaded.headers.get('content-disposition'), /^attachment;/);
  assert.match(downloaded.headers.get('content-disposition'), /filename\*=UTF-8''/);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), png);
  assert.equal((await download(administrador)).status, 200);
  // La auditoría retenida mantiene dos leases sin consultar todavía los bytes.
  let soltar, listas;
  const espera = new Promise(resolve => { soltar = resolve; });
  const reservadas = new Promise(resolve => { listas = resolve; });
  bloqueoLectura = { espera, listas, reservadas: 0 };
  const lecturasAntes = lecturasBinarias;
  const simultaneas = [download(muni), download(muni)];
  await reservadas;
  assert.equal((await download(muni)).status, 503);
  assert.equal(lecturasBinarias, lecturasAntes);
  bloqueoLectura = null; soltar();
  for (const r of await Promise.all(simultaneas)) { assert.equal(r.status, 200); await r.arrayBuffer(); }
  const liberada = await download(muni); assert.equal(liberada.status, 200); await liberada.arrayBuffer();
  let bloqueada;
  for (let i = 0; i < 30; i++) {
    const antes = lecturasBinarias;
    const r = await download(muni);
    if (r.status === 429) { bloqueada = r; assert.equal(lecturasBinarias, antes); break; }
    assert.equal(r.status, 200); await r.arrayBuffer();
  }
  assert.equal(bloqueada?.status, 429, 'La cuota corta las lecturas antes de cargar otro bytea.');
  assert.equal((await fetch(base + '/evidencias/' + visible.id)).status, 404);
  const deniedBeforeBody = await new Promise((resolve, reject) => {
    const request = http.request(base + path(0), { method: 'PUT', headers: { 'Content-Type': 'application/json',
      'Content-Length': '999999999', 'Idempotency-Key': randomUUID() } }, response => {
      response.resume(); response.once('end', () => { request.destroy(); resolve(response.statusCode); });
    });
    request.once('error', reject); request.setTimeout(3000, () => { request.destroy(); reject(new Error('El servidor esperaba un cuerpo no autorizado.')); });
    request.flushHeaders();
  });
  assert.equal(deniedBeforeBody, 404);
  const legacyKey = randomUUID(), legacyBody = { tipo: 'robo', direccion: 'Legacy ficticio' };
  const legacyResponse = await post(legacyBody, legacyKey); assert.equal(legacyResponse.status, 201);
  assert.deepEqual(await (await post({ ...legacyBody, evidencias: [] }, legacyKey)).json(), await legacyResponse.json());
  const brokenKey = randomUUID(), broken = { ...body, evidencias: [{ ...file('forzar-rollback.png', 'image/png', png) }] };
  await db.query("ALTER TABLE evidencias ADD CONSTRAINT prueba_falla_manifiesto CHECK (nombre_original <> 'forzar-rollback.png')");
  try {
    assert.equal((await post(broken, brokenKey)).status, 500);
    assert.equal((await db.query('SELECT count(*) FROM reportes WHERE clave_envio_hash=$1', [sha256(brokenKey)])).rows[0].count, '0');
  } finally { await db.query('ALTER TABLE evidencias DROP CONSTRAINT prueba_falla_manifiesto'); }
  assert.deepEqual(errors.sort(), ['23514', 'AUDIT_UNAVAILABLE']);
});
