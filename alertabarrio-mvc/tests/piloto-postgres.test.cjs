'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

test('Yungay: ingreso público, persistencia, historial y alcance territorial', {
  skip: !process.env.TEST_DATABASE_URL && 'Define TEST_DATABASE_URL para probar con PostgreSQL.',
  // Incluye verificaciones criptográficas, procesos de navegador y cierre de dos
  // servidores; admite equipos con CPU compartida sin ocultar esperas indefinidas.
  timeout: 120000
}, async t => {
  const { Pool } = require('pg');
  const { createApp } = require('../server/app');
  const { migrate } = require('../server/migrate');
  const { seedUsers } = require('../server/seed-users');
  const { hashPassword } = require('../server/auth');
  const connectionString = process.env.TEST_DATABASE_URL;
  const schema = 'ab_test_' + randomBytes(8).toString('hex');
  const management = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
  t.after(() => management.end());
  await management.query('CREATE SCHEMA ' + schema);
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema, connectionTimeoutMillis: 5000 });
  let server;
  // Cierra la app y elimina únicamente el esquema aleatorio creado por esta prueba.
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
    const cleanup = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
    try { await cleanup.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await cleanup.end(); }
  });

  // El aislamiento por esquema evita modificar roles/propiedad de la base de pruebas.
  const aplicados = await migrate(pool, { demo: true, permissions: false });
  assert.ok(aplicados.includes('migrations/001_esquema.sql'));
  assert.ok(aplicados.includes('migrations/007_admin_funcionarios.sql'));
  assert.ok(aplicados.includes('seeds/001_yungay_demo.sql'));
  assert.deepEqual(await migrate(pool, { demo: true, permissions: false }), []);
  const claves = { adminPassword: randomBytes(20).toString('hex'), muniPassword: randomBytes(20).toString('hex') };
  await seedUsers(pool, { admin: 'admin1', muni: 'testmuni', ...claves });
  await assert.rejects(seedUsers(pool, { admin: 'admin1', muni: 'testmuni', ...claves }), /ya existe/);
  const otraComuna = (await pool.query(`
    INSERT INTO municipalidades (codigo, nombre, comuna)
    VALUES ('otra_prueba', 'Comuna ficticia de control', 'Otra prueba') RETURNING id
  `)).rows[0].id;
  const otroFolio = (await pool.query(`
    INSERT INTO reportes (municipalidad_id,tipo_incidencia_id,estado_id,direccion_referencia)
    SELECT $1,t.id,e.id,'Referencia ficticia fuera de Yungay'
      FROM tipos_incidencia t, estados_reporte e WHERE t.codigo = 'vif' AND e.codigo = 'nuevo'
    RETURNING folio
  `, [otraComuna])).rows[0].folio;
  const otraClave = randomBytes(20).toString('hex');
  await pool.query(`
    INSERT INTO usuarios (usuario, password_hash, rol, municipalidad_id)
    VALUES ('otramuni', $1, 'muni', $2)
  `, [await hashPassword(otraClave), otraComuna]);

  const unexpectedErrors = [];
  const recovery = new Map();
  const mfaKey = randomBytes(32).toString('hex');
  server = await new Promise((resolve, reject) => {
    const listener = createApp(pool, { mfaKey, logError: error => unexpectedErrors.push(error) })
      .listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (path, { method = 'GET', cookie, body, origin } = {}) => fetch(base + path, {
    method, redirect: 'manual',
    headers: {
      ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}),
      ...(body ? { 'content-type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const login = async (usuario, clave, rol) => {
    const response = await req('/api/auth/login', { method: 'POST', origin: base, body: { usuario, clave } });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.usuario, undefined, 'La contraseña sola no crea una sesión de gestión.');
    const challenge = response.headers.getSetCookie().find(value => value.startsWith('alertabarrio_desafio=')).split(';')[0];
    assert.deepEqual(await (await req('/api/auth/session', { cookie: challenge })).json(), { usuario: null });
    assert.equal((await req('/api/reportes', { cookie: challenge })).status, 401);
    let verificacion;
    if (data.paso === 'configurar_mfa') {
      const setup = await req('/api/auth/mfa/setup', { method: 'POST', origin: base, cookie: challenge, body: {} });
      assert.equal(setup.status, 200);
      const { secreto } = await setup.json();
      const { totp } = require('../server/mfa');
      verificacion = await req('/api/auth/mfa/confirm', {
        method: 'POST', origin: base, cookie: challenge, body: { codigo: totp(secreto) }
      });
    } else {
      assert.equal(data.paso, 'verificar_mfa');
      verificacion = await req('/api/auth/mfa/verify', {
        method: 'POST', origin: base, cookie: challenge, body: { recuperacion: recovery.get(usuario).shift() }
      });
    }
    assert.equal(verificacion.status, 200);
    const sesion = await verificacion.json();
    assert.equal(sesion.usuario.rol, rol);
    assert.equal('password_hash' in sesion.usuario, false);
    if (sesion.codigosRecuperacion) recovery.set(usuario, sesion.codigosRecuperacion);
    const cookie = verificacion.headers.getSetCookie().find(value => value.startsWith('alertabarrio_session='));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    return cookie.split(';')[0];
  };
  assert.deepEqual(await (await req('/api/auth/session')).json(), { usuario: null });
  assert.equal((await req('/api/reportes')).status, 401);
  const modeloPendiente = await req('/Modelos/gestionPendienteModel.js');
  assert.equal(modeloPendiente.status, 200);
  assert.match(modeloPendiente.headers.get('content-type'), /javascript/);
  assert.equal((await req('/Vistas/admin.html')).headers.get('location'), '/Vistas/login.html');
  for (const archivo of ['/Modelos/usuarioModel.js', '/server/auth.js', '/.env', '/database/migrations/001_esquema.sql']) {
    assert.equal((await req(archivo)).status, 404);
  }
  const catalogo = await (await req('/api/catalogo')).json();
  assert.deepEqual(catalogo.estados, ['Nuevo', 'Abierto', 'En curso', 'Cerrado', 'No concluido']);
  assert.equal(catalogo.tipos.find(tipo => tipo.id === 'vif').destacado, true);

  const body = { tipo: 'vif', direccion: 'Referencia ficticia desde móvil', observacion: 'Caso de prueba.' };
  assert.equal((await req('/api/reportes', { method: 'POST', body: { ...body, nombre: 'Dato que no se debe recibir' } })).status, 400);
  assert.equal((await req('/api/reportes', { method: 'POST', origin: 'https://otro.example', body })).status, 403);
  const envio = await req('/api/reportes', { method: 'POST', origin: base, body });
  assert.equal(envio.status, 201);
  const { reporte } = await envio.json();
  assert.match(reporte.id, /^AB-/);
  assert.equal(reporte.estado, 'Nuevo');
  assert.equal('direccion' in reporte, false);
  assert.ok(Math.abs(Date.now() - Date.parse(reporte.recibidoEn)) < 60_000);
  const detalle = '/api/reportes/' + reporte.id;
  assert.equal((await req(detalle)).status, 401);

  const muni = await login('testmuni', claves.muniPassword, 'muni');
  assert.equal((await req('/Vistas/admin.html', { cookie: muni })).headers.get('location'), '/Vistas/usuario-muni.html');
  assert.equal((await req('/api/municipalidades', { cookie: muni })).status, 403);
  const bandejaMunicipal = await (await req('/api/reportes', { cookie: muni })).json();
  const bandeja = bandejaMunicipal.reportes;
  assert.equal(bandeja.some(r => r.id === reporte.id && r.destacado && r.direccion === body.direccion), true);
  assert.equal(bandeja.some(r => r.id === otroFolio), false);
  assert.deepEqual(bandejaMunicipal.resumen, {
    total: 3, pendientes: 3,
    porEstado: { Nuevo: 3, Abierto: 0, 'En curso': 0, Cerrado: 0, 'No concluido': 0 },
    sectores: { 'Sector de prueba A (ficticio)': 1, 'Sector de prueba B (ficticio)': 1, 'Por confirmar': 1 }
  });
  assert.equal((await req('/api/reportes/' + otroFolio, {
    method: 'PATCH', cookie: muni, body: { estado: 'Cerrado' }
  })).status, 404);
  const noAutorizado = await login('otramuni', otraClave, 'muni');
  assert.equal((await req(detalle, { cookie: noAutorizado })).status, 404);
  const bandejaOtraComuna = await (await req('/api/reportes', { cookie: noAutorizado })).json();
  assert.deepEqual(bandejaOtraComuna.reportes.map(item => item.id), [otroFolio]);
  assert.deepEqual(bandejaOtraComuna.resumen, {
    total: 1, pendientes: 1,
    porEstado: { Nuevo: 1, Abierto: 0, 'En curso': 0, Cerrado: 0, 'No concluido': 0 },
    sectores: { 'Por confirmar': 1 }
  });
  const editado = await req(detalle, {
    method: 'PATCH', cookie: muni, origin: base, body: { estado: 'En curso', nota: 'Nota ficticia del equipo.' }
  });
  assert.equal(editado.status, 200);
  const segundaNota = 'Segunda nota ficticia, incorporada al seguimiento.';
  assert.equal((await req(detalle, {
    method: 'PATCH', cookie: muni, origin: base, body: { nota: segundaNota }
  })).status, 200);

  const muniNuevaSesion = await login('testmuni', claves.muniPassword, 'muni');
  const guardado = (await (await req(detalle, { cookie: muniNuevaSesion })).json()).reporte;
  assert.equal(guardado.estado, 'En curso');
  assert.equal(guardado.nota, segundaNota);
  assert.deepEqual(guardado.notas.map(nota => nota.texto), [segundaNota, 'Nota ficticia del equipo.']);
  assert.equal(guardado.notas.every(nota => nota.actor === 'testmuni'), true);
  assert.equal(guardado.notas.every(nota => nota.fechaTexto && Number.isFinite(Date.parse(nota.fecha))), true);
  assert.ok(Date.parse(guardado.notas[0].fecha) >= Date.parse(guardado.notas[1].fecha));
  assert.equal(guardado.historial.some(h => h.accion === 'recibido' && h.estadoNuevo === 'Nuevo'), true);
  assert.equal(guardado.historial.some(h => h.actor === 'testmuni' && h.estadoAnterior === 'Nuevo' && h.estadoNuevo === 'En curso'), true);
  assert.equal(guardado.historial.filter(h => h.accion === 'nota_agregada').length, 2);
  assert.equal(guardado.historial.every(h => h.fechaTexto && Number.isFinite(Date.parse(h.fecha))), true);
  const lecturaAjena = await req(detalle, { cookie: noAutorizado });
  assert.equal(lecturaAjena.status, 404);
  assert.deepEqual(Object.keys(await lecturaAjena.json()), ['error']);
  const actualizadoMunicipal = await (await req('/api/reportes', { cookie: muniNuevaSesion })).json();
  assert.equal(actualizadoMunicipal.resumen.total, 3);
  assert.deepEqual(actualizadoMunicipal.resumen.porEstado,
    { Nuevo: 2, Abierto: 0, 'En curso': 1, Cerrado: 0, 'No concluido': 0 });
  assert.equal((await req(detalle, { method: 'PATCH', cookie: muni, body: { estado: 'Nuevo' } })).status, 400);

  const admin = await login('admin1', claves.adminPassword, 'admin');
  assert.equal((await req('/api/reportes/' + otroFolio, { cookie: admin })).status, 200);
  assert.equal((await req('/api/municipalidades', { cookie: admin })).status, 200);
  const bandejaAdmin = await (await req('/api/reportes', { cookie: admin })).json();
  assert.deepEqual(bandejaAdmin.resumen, {
    total: 4, pendientes: 4,
    porEstado: { Nuevo: 3, Abierto: 0, 'En curso': 1, Cerrado: 0, 'No concluido': 0 },
    sectores: { 'Sector de prueba A (ficticio)': 1, 'Sector de prueba B (ficticio)': 1, 'Por confirmar': 2 }
  });
  const detalleAdmin = (await (await req(detalle, { cookie: admin })).json()).reporte;
  assert.deepEqual(detalleAdmin.notas, guardado.notas);

  // La auditoría es obligatoria para leer o gestionar datos. Su caída no debe
  // entregar el caso, emitir un desafío de acceso ni dejar un cambio parcial.
  const sinAuditoria = await new Promise((resolve, reject) => {
    const listener = createApp(pool, {
      mfaKey, logError() {},
      audit: async () => { throw Object.assign(new Error('Fallo simulado'), { code: 'AUDIT_UNAVAILABLE' }); }
    }).listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  try {
    const isolatedBase = 'http://127.0.0.1:' + sinAuditoria.address().port;
    for (const route of ['/api/reportes', detalle]) {
      const response = await fetch(isolatedBase + route, { headers: { cookie: muniNuevaSesion } });
      assert.equal(response.status, 503);
      assert.deepEqual(Object.keys(await response.json()), ['error']);
    }
    const failedChange = await fetch(isolatedBase + detalle, {
      method: 'PATCH', headers: {
        cookie: muniNuevaSesion, origin: isolatedBase, 'content-type': 'application/json'
      }, body: JSON.stringify({ estado: 'Cerrado', nota: 'Nota que no debe guardarse.' })
    });
    assert.equal(failedChange.status, 503);
    const persisted = (await (await req(detalle, { cookie: muniNuevaSesion })).json()).reporte;
    assert.equal(persisted.estado, 'En curso');
    assert.equal(persisted.nota, segundaNota);
    assert.equal(persisted.notas.length, 2);
    const failedLogin = await fetch(isolatedBase + '/api/auth/login', {
      method: 'POST', headers: { origin: isolatedBase, 'content-type': 'application/json' },
      body: JSON.stringify({ usuario: 'testmuni', clave: claves.muniPassword })
    });
    assert.equal(failedLogin.status, 503);
    assert.equal(failedLogin.headers.get('set-cookie'), null);
  } finally {
    await new Promise(resolve => sinAuditoria.close(resolve));
  }
  const eventos = (await pool.query(
    "SELECT evento, usuario_id, reporte_folio FROM eventos_seguridad WHERE reporte_folio = $1", [reporte.id])).rows;
  assert.ok(eventos.some(evento => evento.evento === 'lectura_reporte' && evento.usuario_id));
  assert.ok(eventos.some(evento => evento.evento === 'gestion_reporte' && evento.usuario_id));
  assert.equal((await req('/api/auth/logout', { method: 'POST', cookie: muni })).status, 204);
  assert.equal((await req(detalle, { cookie: muni })).status, 401);
  assert.deepEqual(unexpectedErrors, []);

  if (process.env.TEST_PLAYWRIGHT_MODULE) {
    const { chromium } = require(process.env.TEST_PLAYWRIGHT_MODULE);
    const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || undefined, headless: true });
    try {
      const pageErrors = [];
      const movil = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true });
      const panel = await browser.newPage();
      for (const page of [movil, panel]) {
        page.setDefaultTimeout(10000);
        page.on('pageerror', error => pageErrors.push(error.message));
        page.on('console', message => {
          if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) pageErrors.push(message.text());
        });
      }
      await movil.goto(base + '/Vistas/app-movil.html');
      await movil.getByRole('button', { name: 'VIF — Violencia intrafamiliar', exact: true }).click();
      await movil.locator('#continuar').click();
      await movil.locator('#descripcion').fill('Observación ficticia desde teléfono.');
      await movil.locator('#continuar').click();
      await movil.locator('#direccion').fill('Referencia de prueba desde el formulario');
      await movil.locator('#continuar').click();
      const peticion = movil.waitForResponse(r => r.url() === base + '/api/reportes' && r.request().method() === 'POST');
      await movil.getByRole('button', { name: 'Enviar reporte', exact: true }).click();
      const resultado = await peticion;
      assert.equal(resultado.status(), 201);
      const folio = (await resultado.json()).reporte.id;
      await movil.getByRole('heading', { name: 'Reporte recibido.', exact: true }).waitFor();
      await movil.getByText(folio, { exact: false }).first().waitFor();

      await panel.goto(base);
      await panel.locator('#usuario-login').fill('testmuni');
      await panel.locator('#clave-login').fill(claves.muniPassword);
      await panel.getByRole('button', { name: 'Ingresar', exact: true }).click();
      await panel.locator('#usar-recuperacion').click();
      await panel.locator('#codigo-recuperacion').fill(recovery.get('testmuni').shift());
      await panel.locator('#verificar-mfa').click();
      await panel.waitForURL('**/Vistas/usuario-muni.html');
      await panel.goto(base + '/Vistas/reportes-muni.html');
      const fila = panel.locator('.reporte').filter({ hasText: folio });
      await fila.click();
      assert.match(await fila.innerText(), /VIF/);
      const guardarGestion = panel.getByRole('button', { name: 'Guardar gestión', exact: true });
      await panel.waitForFunction(() => {
        const boton = document.querySelector('#gestion-reporte [type="submit"]');
        return boton && !boton.disabled;
      });
      await panel.locator('#lista-historial [data-accion-historial]').first().waitFor();
      await panel.locator('#estado-reporte').selectOption({ label: 'Abierto' });
      await panel.locator('#nota-interna').fill('Nota de prueba escrita desde la bandeja.');
      const cambio = panel.waitForResponse(r => r.url().endsWith('/api/reportes/' + folio) && r.request().method() === 'PATCH');
      await guardarGestion.click();
      assert.equal((await cambio).status(), 200);
      await panel.reload();
      await fila.locator('[data-estado]').filter({ hasText: /^Abierto$/ }).waitFor();
      await fila.locator('time[data-tiempo]').filter({ hasText: /Recibido hace/ }).waitFor();
      const sector = (await pool.query("SELECT id, nombre FROM sectores WHERE activo ORDER BY nombre LIMIT 1")).rows[0];
      await panel.locator('#sector-reporte:not(:disabled)').waitFor();
      await panel.locator('#sector-reporte').selectOption(sector.id);
      await panel.locator('#estado-reporte').selectOption({ label: 'No concluido' });
      const motivo = panel.locator('#motivo-no-concluido');
      await motivo.waitFor();
      assert.equal(await motivo.evaluate(input => input.required), true);
      await motivo.fill('No se pudo verificar el hecho.');

      await panel.locator('#filtro-sector').selectOption(sector.id);
      await panel.getByRole('button', { name: 'Seguir editando', exact: true }).click();
      assert.equal(await panel.locator('#filtro-sector').inputValue(), '');
      assert.equal(await panel.locator('#sector-reporte').inputValue(), sector.id);
      assert.equal(await motivo.inputValue(), 'No se pudo verificar el hecho.');
      await guardarGestion.click();
      await panel.locator('[data-motivo-historial]').filter({ hasText: 'No se pudo verificar el hecho.' }).waitFor();
      await panel.locator('[data-cambio-historial]').filter({ hasText: 'Por confirmar → ' + sector.nombre }).waitFor();

      await panel.locator('#filtro-sector').selectOption(sector.id);
      await panel.waitForFunction(nombre => {
        const lista = document.querySelector('#lista-reportes');
        const fichas = [...lista.querySelectorAll('.reporte')];
        return lista.getAttribute('aria-busy') === 'false' && fichas.length > 0 &&
          fichas.every(ficha => ficha.querySelector('[data-lugar]').textContent.includes(nombre));
      }, sector.nombre);
      await panel.locator('#filtro-sector').selectOption('');
      const orden = panel.waitForResponse(r => r.url().includes('orden=nuevos-antiguos') && r.ok());
      await panel.locator('#orden-reportes').selectOption('nuevos-antiguos');
      await orden;
      await panel.waitForFunction(() => document.querySelector('#lista-reportes .reporte[data-reporte]')?.dataset.reporte.startsWith('AB-DEMO-'));
      await panel.setViewportSize({ width: 320, height: 800 });
      assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser.close();
    }
  }
});
