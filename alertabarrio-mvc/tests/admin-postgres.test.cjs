'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');

test('PostgreSQL: Admin crea/desactiva funcionarios y consulta auditoría privada sin perder historial', {
  skip: !process.env.TEST_DATABASE_URL && 'Define una base de pruebas.', timeout: 60000
}, async t => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createApp } = require('../server/app');
  const { createAudit } = require('../server/auditoria');
  const { verifyPassword } = require('../server/auth');
  const schema = 'ab_admin_' + randomBytes(8).toString('hex');
  const owner = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: '-c search_path=' + schema });
  let server, falloAudit = false;
  t.after(async () => {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.end();
    try { await owner.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await owner.end(); }
  });
  await owner.query('CREATE SCHEMA ' + schema);
  await migrate(db, { demo: true, permissions: false });
  const municipio = (await db.query("SELECT id FROM municipalidades WHERE codigo='yungay'")).rows[0].id;
  const inactiva = (await db.query("INSERT INTO municipalidades(codigo,nombre,comuna,activa) VALUES('inactiva','Inactiva','Prueba',false) RETURNING id")).rows[0].id;
  const sesiones = new Map();
  const cuenta = async (rol, nombre) => {
    const id = (await db.query(`INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id,mfa_secreto_cifrado,mfa_activada_en,mfa_ultimo_paso)
      VALUES($1,'ficticio',$2,$3,'ficticio',now()-interval '1 second',0) RETURNING id`, [nombre, rol, rol === 'muni' ? municipio : null])).rows[0].id;
    const token = randomBytes(32).toString('hex');
    await db.query("INSERT INTO sesiones(token_hash,usuario_id,expira_en,mfa_verificada_en) VALUES($1,$2,now()+interval '1 hour',now())", [createHash('sha256').update(token).digest('hex'), id]);
    const cookie = 'alertabarrio_session=' + token; sesiones.set(id, cookie);
    return { id, cookie };
  };
  const administrador = await cuenta('admin', 'admin.prueba');
  const muni = await cuenta('muni', 'muni.prueba');
  const realAudit = createAudit(db);
  const audit = async (evento, meta, client) => {
    if (falloAudit && ['funcionario_creado', 'funcionario_desactivado', 'consulta_auditoria'].includes(evento)) {
      throw Object.assign(new Error('Prueba'), { code: 'AUDIT_UNAVAILABLE' });
    }
    return realAudit(evento, meta, client);
  };
  server = await new Promise(resolve => {
    const s = createApp(db, { mfaKey: randomBytes(32).toString('hex'), audit, logError() {} }).listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (ruta, { cookie = administrador.cookie, method = 'GET', body, origin } = {}) => fetch(base + '/api/' + ruta, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(origin ? { Origin: origin } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  assert.equal((await request('admin/usuarios', { cookie: null })).status, 401);
  assert.equal((await request('admin/auditoria', { cookie: muni.cookie })).status, 403);
  assert.equal((await request('admin/usuarios', { cookie: muni.cookie })).status, 403);
  const cursorInvalido = Buffer.from(JSON.stringify({ fecha: '0000-11-29T12:34:56.123456Z', id: administrador.id })).toString('base64url');
  assert.equal((await request('admin/auditoria?antes=' + cursorInvalido)).status, 400);
  const password = 'InicialDePruebaConMfa42';
  const alta = { usuario: 'nuevo.funcionario', municipalidadId: municipio, password };
  assert.equal((await request('admin/usuarios', { method: 'POST', body: alta, origin: 'https://ajeno.example' })).status, 403);
  assert.equal((await request('admin/usuarios', { method: 'POST', body: { ...alta, rol: 'admin' } })).status, 400);
  assert.equal((await request('admin/usuarios', { method: 'POST', body: { ...alta, municipalidadId: inactiva } })).status, 400);
  const created = await request('admin/usuarios', { method: 'POST', body: alta });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const nuevo = (await created.json()).usuario;
  assert.equal(nuevo.rol, 'muni'); assert.equal(nuevo.activo, true); assert.equal(nuevo.mfaActiva, false);
  assert.deepEqual(Object.keys(nuevo).sort(), ['id','usuario','rol','municipalidadId','municipalidad','activo','mfaActiva','creadoEn'].sort());
  const stored = (await db.query('SELECT password_hash FROM usuarios WHERE id=$1', [nuevo.id])).rows[0].password_hash;
  assert.ok(await verifyPassword(password, stored)); assert.notEqual(stored, password);
  assert.equal((await request('admin/usuarios', { method: 'POST', body: alta })).status, 409);
  const listado = await (await request('admin/usuarios?busqueda=nuevo&estado=activos')).json();
  assert.deepEqual(listado.usuarios.map(u => u.id), [nuevo.id]);
  assert.ok(!JSON.stringify(listado).includes(password)); assert.ok(!JSON.stringify(listado).includes('password_hash'));
  // Un alta incierta se recupera por coincidencia exacta, incluso si una
  // búsqueda parcial llenaría la primera página con otros 51 nombres.
  await db.query(`INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id)
    SELECT 'a.exacto.'||g,'ficticio','muni',$1 FROM generate_series(1,51) g`, [municipio]);
  const exactoId = (await db.query("INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id) VALUES('exacto','ficticio','muni',$1) RETURNING id", [municipio])).rows[0].id;
  const parcial = await (await request('admin/usuarios?busqueda=exacto')).json();
  assert.equal(parcial.usuarios.length, 50);
  assert.ok(!parcial.usuarios.some(u => u.id === exactoId));
  const exacta = await (await request('admin/usuarios?usuario=EXACTO&estado=todos&offset=0')).json();
  assert.deepEqual(exacta.usuarios.map(u => u.id), [exactoId]);
  assert.equal(exacta.siguiente, null);
  assert.equal((await request('admin/usuarios?usuario=nombre%20invalido')).status, 400);
  const municipios = await (await request('municipalidades')).json();
  assert.ok(municipios.municipalidades.some(m => m.id === municipio && m.activa === true));
  const primeroLogin = await request('auth/login', { cookie: null, method: 'POST', body: { usuario: alta.usuario, password } });
  assert.equal(primeroLogin.status, 200); assert.equal((await primeroLogin.json()).paso, 'configurar_mfa');
  assert.equal((await request('admin/usuarios/' + administrador.id, { method: 'PATCH', body: { activo: false } })).status, 409);
  const otroAdmin = await cuenta('admin', 'admin.segundo');
  const cruzadas = await Promise.all([
    request('admin/usuarios/' + otroAdmin.id, { method: 'PATCH', body: { activo: false } }),
    request('admin/usuarios/' + administrador.id, { cookie: otroAdmin.cookie, method: 'PATCH', body: { activo: false } })
  ]);
  assert.deepEqual(cruzadas.map(r => r.status), [409,409]);
  falloAudit = true;
  assert.equal((await request('admin/usuarios', { method: 'POST', body: { ...alta, usuario: 'rollback.funcionario' } })).status, 503);
  assert.equal(Number((await db.query("SELECT count(*) FROM usuarios WHERE usuario='rollback.funcionario'")).rows[0].count), 0);
  assert.equal((await request('admin/usuarios/' + muni.id, { method: 'PATCH', body: { activo: false } })).status, 503);
  assert.equal((await db.query('SELECT activo FROM usuarios WHERE id=$1', [muni.id])).rows[0].activo, true);
  falloAudit = false;
  const baja = await request('admin/usuarios/' + nuevo.id, { method: 'PATCH', body: { activo: false } });
  assert.equal(baja.status, 200); assert.equal((await baja.json()).usuario.activo, false);
  assert.equal(Number((await db.query('SELECT count(*) FROM desafios_mfa WHERE usuario_id=$1', [nuevo.id])).rows[0].count), 0);
  assert.equal((await request('auth/login', { cookie: null, method: 'POST', body: { usuario: alta.usuario, password } })).status, 401);
  assert.equal((await request('admin/usuarios/' + muni.id, { method: 'PATCH', body: { activo: false } })).status, 200);
  assert.equal((await request('reportes', { cookie: muni.cookie })).status, 401);
  assert.equal(Number((await db.query('SELECT count(*) FROM sesiones WHERE usuario_id=$1', [muni.id])).rows[0].count), 0);
  // MFA y baja toman el mismo bloqueo: una sesión que termina de emitirse antes
  // de la baja queda revocada por ella, junto con el desafío pendiente.
  const carrera = await cuenta('muni', 'muni.carrera');
  const mfa = await db.connect();
  try {
    await mfa.query('BEGIN');
    await mfa.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE', [carrera.id]);
    let finalizada = false;
    const apagar = request('admin/usuarios/' + carrera.id, { method: 'PATCH', body: { activo: false } }).then(r => { finalizada = true; return r; });
    await new Promise(resolve => setTimeout(resolve, 75));
    assert.equal(finalizada, false);
    await mfa.query("INSERT INTO desafios_mfa(token_hash,usuario_id,proposito,expira_en) VALUES($1,$2,'verificacion',now()+interval '5 minutes')", [randomBytes(32).toString('hex'), carrera.id]);
    await mfa.query("INSERT INTO sesiones(token_hash,usuario_id,expira_en,mfa_verificada_en) VALUES($1,$2,now()+interval '1 hour',now())", [randomBytes(32).toString('hex'), carrera.id]);
    await mfa.query('COMMIT');
    assert.equal((await apagar).status, 200);
    assert.equal(Number((await db.query('SELECT count(*) FROM sesiones WHERE usuario_id=$1', [carrera.id])).rows[0].count), 0);
    assert.equal(Number((await db.query('SELECT count(*) FROM desafios_mfa WHERE usuario_id=$1', [carrera.id])).rows[0].count), 0);
  } finally { await mfa.query('ROLLBACK'); mfa.release(); }
  assert.equal((await request('admin/usuarios/' + nuevo.id, { method: 'PATCH', body: { activo: false } })).status, 200);
  assert.equal(Number((await db.query("SELECT count(*) FROM eventos_seguridad WHERE evento='funcionario_desactivado' AND objetivo_usuario_id=$1", [nuevo.id])).rows[0].count), 1);
  const historial = await (await request('admin/auditoria?evento=funcionario_creado&usuario=admin.prueba')).json();
  assert.ok(historial.eventos.some(e => e.usuarioObjetivo === alta.usuario));
  assert.ok(historial.eventos.every(e => e.evento === 'funcionario_creado' && e.usuario === 'admin.prueba'));
  assert.ok(!JSON.stringify(historial).includes(password));
  falloAudit = true;
  assert.equal((await request('admin/auditoria')).status, 503);
  falloAudit = false;
  // Una página no debe perder eventos que comparten milisegundo, pero no microsegundo.
  await db.query(`INSERT INTO eventos_seguridad(evento,usuario_id,resultado,ocurrido_en)
    SELECT 'login',$1,'permitido','2026-11-29 12:34:56.123000+00'::timestamptz+(g*interval '1 microsecond') FROM generate_series(1,55) g`, [administrador.id]);
  const page1 = await (await request('admin/auditoria?evento=login&usuario=admin.prueba')).json();
  assert.equal(page1.eventos.length, 50); assert.ok(page1.siguiente);
  const page2 = await (await request('admin/auditoria?evento=login&usuario=admin.prueba&antes=' + page1.siguiente)).json();
  assert.equal(page2.eventos.length, 5);
  assert.equal(new Set([...page1.eventos, ...page2.eventos].map(e => e.id)).size, page1.eventos.length + page2.eventos.length);
});
