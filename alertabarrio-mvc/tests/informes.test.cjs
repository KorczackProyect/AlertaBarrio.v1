'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const Informe = require('../Modelos/informeModel');

test('el informe conserva semanas parciales, huecos y días válidos', () => {
  const filtros = { agrupacion: 'semana', desde: '2024-02-29', hasta: '2024-03-12' };
  assert.equal(Informe.validar(filtros), null);
  assert.ok(Informe.validar({ ...filtros, desde: '2023-02-29' }));
  assert.ok(Informe.validar({ ...filtros, desde: '2024-03-13' }));
  assert.ok(Informe.validar({ ...filtros, hasta: '2025-03-01' }));
  const resumen = Informe.resumir(filtros, [
    { dia: '2024-02-29', estado: 'no_concluido', cantidad: 2 },
    { dia: '2024-03-11', estado: 'cerrado', cantidad: 3 }
  ]);
  assert.deepEqual(resumen.periodos.map(({ desde, hasta, total }) => [desde, hasta, total]), [
    ['2024-02-29', '2024-03-03', 2], ['2024-03-04', '2024-03-10', 0], ['2024-03-11', '2024-03-12', 3]
  ]);
  assert.equal(resumen.total, 5);
  assert.equal(resumen.estados.no_concluido, 2);
  assert.deepEqual(Informe.inicial(new Date('2025-01-01T02:59:00Z')),
    { desde: '2024-10-01', hasta: '2024-12-31', agrupacion: 'mes' });
});

test('PostgreSQL sirve informes y CSV privados con límites de fecha chilenos', {
  skip: !process.env.TEST_DATABASE_URL && 'Define una base PostgreSQL de pruebas.', timeout: 50000
}, async t => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createApp } = require('../server/app');
  const { createAudit } = require('../server/auditoria');
  const schema = 'ab_informes_' + randomBytes(8).toString('hex');
  const propietario = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: '-c search_path=' + schema });
  let server, fallarAuditoria = false;
  let navegador;
  t.after(async () => {
    if (navegador) await navegador.close();
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.end();
    try { await propietario.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await propietario.end(); }
  });
  await propietario.query('CREATE SCHEMA ' + schema);
  await migrate(db, { demo: true, permissions: false });
  const muni = (await db.query("SELECT id FROM municipalidades WHERE codigo='yungay'")).rows[0].id;
  const otra = (await db.query("INSERT INTO municipalidades(codigo,nombre,comuna) VALUES ('otra','Otra prueba','Otra comuna') RETURNING id")).rows[0].id;
  async function sesion(rol, municipio, nombre) {
    const id = (await db.query(`INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id,mfa_secreto_cifrado,mfa_activada_en,mfa_ultimo_paso)
      VALUES ($1,'ficticio',$2,$3,'ficticio',now()-interval '1 second',0) RETURNING id`, [nombre, rol, municipio])).rows[0].id;
    const token = randomBytes(32).toString('hex');
    await db.query(`INSERT INTO sesiones(token_hash,usuario_id,expira_en,mfa_verificada_en)
      VALUES ($1,$2,now()+interval '1 hour',now())`, [createHash('sha256').update(token).digest('hex'), id]);
    return token;
  }
  const local = await sesion('muni', muni, 'muni.informes');
  const ajeno = await sesion('muni', otra, 'muni.otra');
  const admin = await sesion('admin', null, 'admin.informes');
  async function insertar(municipio, recibido, estado) {
    await db.query(`INSERT INTO reportes(municipalidad_id,tipo_incidencia_id,estado_id,direccion_referencia,observaciones,recibido_en)
      SELECT $1,t.id,e.id,'Referencia privada ficticia','Observación privada de prueba',$2
      FROM tipos_incidencia t, estados_reporte e WHERE t.codigo='vif' AND e.codigo=$3`, [municipio, recibido, estado]);
  }
  await insertar(muni, '2025-10-01T02:59:59.999Z', 'nuevo'); // 30 de septiembre en Chile.
  await insertar(muni, '2025-10-01T03:00:00Z', 'cerrado');
  await insertar(muni, '2025-10-31T23:59:59Z', 'no_concluido');
  await insertar(muni, '2025-11-01T03:00:00Z', 'en_curso');
  await insertar(otra, '2025-10-01T03:00:00Z', 'abierto');
  const registrar = createAudit(db);
  const audit = (evento, meta, executor) => {
    if (fallarAuditoria && evento === 'listado_reportes') throw Object.assign(new Error('Prueba'), { code: 'AUDIT_UNAVAILABLE' });
    return registrar(evento, meta, executor);
  };
  server = await new Promise(resolve => {
    const app = createApp(db, { mfaKey: randomBytes(32).toString('hex'), audit, logError: () => {} });
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (ruta, token) => fetch(base + '/api/reportes/' + ruta, {
    headers: token ? { Cookie: 'alertabarrio_session=' + token } : {}
  });
  const query = 'desde=2025-10-01&hasta=2025-10-31&agrupacion=mes';
  assert.equal((await get('informes?' + query)).status, 401);
  assert.equal((await get('informes.csv?' + query)).status, 401);
  assert.equal((await get('informes?' + query + '&municipio=' + otra, local)).status, 400);
  assert.equal((await get('informes?' + query + '&desde=2025-10-02', local)).status, 400);
  const resumen = await get('informes?' + query, local);
  assert.equal(resumen.status, 200);
  assert.equal(resumen.headers.get('cache-control'), 'no-store');
  const { informe } = await resumen.json();
  assert.equal(informe.total, 2);
  assert.deepEqual(Object.values(informe.estados), [0, 0, 0, 1, 1]);
  assert.equal((await (await get('informes?' + query, ajeno)).json()).informe.total, 1);
  assert.equal((await (await get('informes?' + query, admin)).json()).informe.total, 3);
  const trimestral = await get('informes?desde=2025-09-30&hasta=2025-10-01&agrupacion=trimestre', local);
  assert.deepEqual((await trimestral.json()).informe.periodos.map(fila => [fila.desde, fila.hasta, fila.total]),
    [['2025-09-30', '2025-09-30', 1], ['2025-10-01', '2025-10-01', 1]]);
  const archivo = await get('informes.csv?' + query, local);
  assert.equal(archivo.status, 200);
  assert.match(archivo.headers.get('content-type'), /^text\/csv/);
  assert.match(archivo.headers.get('content-disposition'), /^attachment; filename="alertabarrio-mes-2025-10-01-2025-10-31.csv"$/);
  const csv = Buffer.from(await archivo.arrayBuffer()).toString('utf8');
  assert.equal(csv, Informe.csv(informe));
  assert.doesNotMatch(csv, /AB-|privad[ao]|vif/i);
  fallarAuditoria = true;
  assert.equal((await get('informes.csv?' + query, local)).status, 503);
  fallarAuditoria = false;

  if (process.env.TEST_PLAYWRIGHT_MODULE) {
    const { chromium } = require(process.env.TEST_PLAYWRIGHT_MODULE);
    navegador = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || undefined });
    const contexto = await navegador.newContext({ viewport: { width: 320, height: 720 }, colorScheme: 'dark' });
    await contexto.addCookies([{ name: 'alertabarrio_session', value: local, url: base }]);
    const pagina = await contexto.newPage();
    const errores = [];
    pagina.on('pageerror', error => errores.push(error.message));
    await pagina.goto(base + '/Vistas/reportes-muni.html');
    await pagina.locator('#nota-interna:not(:disabled)').waitFor();
    await pagina.locator('#nota-interna').fill('Borrador sin guardar');
    await pagina.locator('#desde-informe').fill('2025-10-01');
    await pagina.locator('#hasta-informe').fill('2025-10-31');
    await pagina.locator('#agrupacion-informe').selectOption('mes');
    assert.equal(await pagina.locator('#exportar-informe').isDisabled(), true);
    const respuesta = pagina.waitForResponse(r => r.url().includes('informes?') && r.ok());
    await pagina.getByRole('button', { name: 'Generar informe' }).click();
    await respuesta;
    await pagina.waitForFunction(() => document.querySelector('#resultado-informe tfoot td').textContent === '2');
    assert.equal(await pagina.locator('#nota-interna').inputValue(), 'Borrador sin guardar');
    const descarga = pagina.waitForEvent('download');
    await pagina.getByRole('button', { name: 'Descargar CSV' }).click();
    const resultado = await descarga;
    assert.equal(resultado.suggestedFilename(), 'alertabarrio-mes-2025-10-01-2025-10-31.csv');
    assert.equal(await resultado.failure(), null);
    const { readFile } = require('node:fs/promises');
    assert.equal(await readFile(await resultado.path(), 'utf8'), csv);
    assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errores, []);
  }
});
