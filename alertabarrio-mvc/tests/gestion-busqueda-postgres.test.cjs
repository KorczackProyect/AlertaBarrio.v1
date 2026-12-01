'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');

test('PostgreSQL: búsqueda global por comuna y guardado municipal idempotente, persistente y atómico', {
  skip: !process.env.TEST_DATABASE_URL && 'Define TEST_DATABASE_URL para probar gestión y búsqueda con PostgreSQL real.',
  timeout: 90000
}, async t => {
  const { Pool } = require('pg');
  const { migrate } = require('../server/migrate');
  const { createApp } = require('../server/app');
  const schema = 'ab_gestion_' + randomBytes(8).toString('hex');
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: '-c search_path=' + schema, connectionTimeoutMillis: 5000 });
  const errores = [];
  let server, fallido;
  t.after(async () => {
    if (fallido) await new Promise(resolve => fallido.close(resolve));
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
    try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await admin.end(); }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  const aplicadas = await migrate(pool, { demo: true, permissions: false });
  assert.ok(aplicadas.includes('migrations/005_gestiones_idempotentes.sql'));
  assert.deepEqual(await migrate(pool, { demo: true, permissions: false }), []);
  const yungay = (await pool.query("SELECT id FROM municipalidades WHERE codigo = 'yungay'")).rows[0].id;
  const totalInicial = Number((await pool.query('SELECT count(*) FROM reportes WHERE municipalidad_id=$1', [yungay])).rows[0].count);
  const otra = (await pool.query("INSERT INTO municipalidades(codigo,nombre,comuna) VALUES('gestion_control','Control','Control') RETURNING id")).rows[0].id;
  await pool.query(`
    INSERT INTO reportes(folio,municipalidad_id,tipo_incidencia_id,estado_id,direccion_referencia,recibido_en)
    SELECT 'AB-TABLERO-' || lpad(i::text,3,'0'),$1,t.id,e.id,
      CASE WHEN i=260 THEN 'Núñez Álamo 100%_!' ELSE 'Referencia tablero ' || i END,
      now()-i*interval '1 minute'
    FROM generate_series(1,260) i
    JOIN tipos_incidencia t ON t.codigo=CASE WHEN i%2=0 THEN 'vif' ELSE 'robo' END
    JOIN estados_reporte e ON e.codigo=CASE WHEN i=260 THEN 'en_curso' ELSE 'nuevo' END
  `, [yungay]);
  await pool.query(`INSERT INTO reportes(folio,municipalidad_id,tipo_incidencia_id,estado_id,direccion_referencia)
    SELECT 'AB-TABLERO-AJENO',$1,t.id,e.id,'Núñez Álamo 100%_!' FROM tipos_incidencia t,estados_reporte e
    WHERE t.codigo='vif' AND e.codigo='en_curso'`, [otra]);
  const usuarios = {};
  for (const [nombre, rol, municipio] of [['muni_gestion', 'muni', yungay], ['admin_gestion', 'admin', null], ['otra_gestion', 'muni', otra]]) {
    const user = (await pool.query(`INSERT INTO usuarios(usuario,password_hash,rol,municipalidad_id,mfa_secreto_cifrado,mfa_activada_en,mfa_ultimo_paso)
      VALUES($1,'sesion-verificada-de-prueba',$2,$3,'no-se-usa-en-esta-prueba',now()-interval '1 minute',0) RETURNING id`, [nombre, rol, municipio])).rows[0].id;
    const token = randomBytes(32).toString('hex');
    await pool.query(`INSERT INTO sesiones(token_hash,usuario_id,expira_en,mfa_verificada_en)
      VALUES($1,$2,now()+interval '1 hour',now())`, [createHash('sha256').update(token).digest('hex'), user]);
    usuarios[nombre] = { id: user, cookie: 'alertabarrio_session=' + token };
  }
  const iniciar = async () => {
    server = await new Promise((resolve, reject) => {
      const listener = createApp(pool, { mfaKey: randomBytes(32).toString('hex'), logError: error => errores.push(error) })
        .listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    return 'http://127.0.0.1:' + server.address().port;
  };
  let base = await iniciar();
  const req = async (ruta, usuario = 'muni_gestion', { cuerpo, clave, destino = base } = {}) => {
    const respuesta = await fetch(destino + '/api/' + ruta, {
      method: cuerpo ? 'PATCH' : 'GET', headers: {
        cookie: usuarios[usuario].cookie, origin: destino,
        ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(clave ? { 'Idempotency-Key': clave } : {})
      }, body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });
    return { status: respuesta.status, datos: await respuesta.json() };
  };
  const primera = await req('reportes');
  assert.equal(primera.status, 200);
  assert.equal(primera.datos.reportes.length, 200);
  assert.equal(primera.datos.reportes.some(caso => caso.id === 'AB-TABLERO-260'), false);
  const buscar = await req('reportes?' + new URLSearchParams({ tipo: 'vif', estado: 'En curso', busqueda: 'NU\u0301N\u0303EZ a\u0301lamo 100%_!' }));
  assert.equal(buscar.status, 200);
  assert.deepEqual(buscar.datos.reportes.map(caso => caso.id), ['AB-TABLERO-260']);
  assert.equal(buscar.datos.coincidencias, 1);
  assert.equal(buscar.datos.resumen.total, totalInicial + 260);
  const segundaPagina = await req('reportes?busqueda=TABLERO&offset=200');
  assert.equal(segundaPagina.status, 200);
  assert.equal(segundaPagina.datos.coincidencias, 260);
  assert.equal(segundaPagina.datos.reportes.length, 60);
  assert.equal(segundaPagina.datos.siguiente, null);
  const todas = await req('reportes?busqueda=TABLERO', 'admin_gestion');
  assert.equal(todas.datos.coincidencias, 261);
  const ajena = await req('reportes?busqueda=TABLERO', 'otra_gestion');
  assert.deepEqual(ajena.datos.reportes.map(caso => caso.id), ['AB-TABLERO-AJENO']);
  for (const ruta of ['reportes?busqueda=uno&busqueda=dos', 'reportes?offset=-1', 'reportes?busqueda=%00', 'reportes?otro=1']) {
    assert.equal((await req(ruta)).status, 400);
  }

  const ruta = 'reportes/AB-TABLERO-260';
  const clave = randomUUID();
  const cuerpo = { estado: 'Abierto', nota: 'Nota única ficticia <b>literal</b>.' };
  const guardados = await Promise.all(Array.from({ length: 4 }, () => req(ruta, 'muni_gestion', { cuerpo, clave })));
  assert.ok(guardados.every(resultado => resultado.status === 200), JSON.stringify({ guardados, errores: errores.map(error => ({ code: error.code, message: error.message })) }));
  assert.equal(guardados.filter(resultado => resultado.datos.repetido === true).length, 3);
  const reporteId = (await pool.query("SELECT id FROM reportes WHERE folio='AB-TABLERO-260'")).rows[0].id;
  const conteos = async () => (await pool.query(`SELECT
    (SELECT count(*)::integer FROM notas_internas WHERE reporte_id=$1) AS notas,
    (SELECT count(*)::integer FROM historial WHERE reporte_id=$1 AND accion='nota_agregada') AS eventos_nota,
    (SELECT count(*)::integer FROM historial WHERE reporte_id=$1 AND accion='cambio_estado') AS cambios`, [reporteId])).rows[0];
  assert.deepEqual(await conteos(), { notas: 1, eventos_nota: 1, cambios: 1 });
  assert.equal((await pool.query('SELECT count(*) FROM gestiones_idempotentes')).rows[0].count, '1');
  const confirmacion = await req(ruta + '/gestiones/' + clave);
  assert.equal(confirmacion.status, 200);
  assert.deepEqual(Object.keys(confirmacion.datos).sort(), ['confirmada', 'fecha']);
  assert.equal(confirmacion.datos.confirmada, true);
  assert.ok(Number.isFinite(Date.parse(confirmacion.datos.fecha)));
  assert.equal((await req(ruta + '/gestiones/' + clave, 'admin_gestion')).status, 404);
  assert.equal((await req(ruta + '/gestiones/' + clave, 'otra_gestion')).status, 404);
  assert.equal((await req('reportes/AB-TABLERO-259/gestiones/' + clave)).status, 404);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { ...cuerpo, nota: 'Otro contenido' }, clave })).status, 409);
  assert.equal((await req('reportes/AB-TABLERO-259', 'muni_gestion', { cuerpo, clave })).status, 409);
  const cerrar = await req(ruta, 'admin_gestion', { cuerpo: { estado: 'Cerrado' } });
  assert.equal(cerrar.status, 200);
  await new Promise(resolve => server.close(resolve)); server = null;
  base = await iniciar();
  const replay = await req(ruta, 'muni_gestion', { cuerpo, clave });
  assert.equal(replay.status, 200);
  assert.equal(replay.datos.reporte.estado, 'Cerrado', 'El reintento no revierte un cambio posterior.');
  assert.equal(replay.datos.repetido, true);
  assert.deepEqual(await conteos(), { notas: 1, eventos_nota: 1, cambios: 2 });
  const claveInvalidaEstado = randomUUID();
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { estado: 'Inventado' }, clave: claveInvalidaEstado })).status, 400);
  assert.equal((await req(ruta + '/gestiones/' + claveInvalidaEstado)).status, 404);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo, clave: 'no-es-uuid' })).status, 400);

  fallido = await new Promise((resolve, reject) => {
    const listener = createApp(pool, { mfaKey: randomBytes(32).toString('hex'), logError() {},
      audit: async () => { throw Object.assign(new Error('Auditoría de prueba caída'), { code: 'AUDIT_UNAVAILABLE' }); }
    }).listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  const destino = 'http://127.0.0.1:' + fallido.address().port;
  const claveRollback = randomUUID(), cuerpoRollback = { estado: 'En curso', nota: 'Solo una nota después del rollback.' };
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: cuerpoRollback, clave: claveRollback, destino })).status, 503);
  assert.equal((await req(ruta + '/gestiones/' + claveRollback)).status, 404);
  assert.deepEqual(await conteos(), { notas: 1, eventos_nota: 1, cambios: 2 });
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: cuerpoRollback, clave: claveRollback })).status, 200);
  assert.deepEqual(await conteos(), { notas: 2, eventos_nota: 2, cambios: 3 });
  const auditoria = (await pool.query("SELECT count(*) FROM eventos_seguridad WHERE evento='gestion_reporte' AND usuario_id=$1 AND reporte_folio='AB-TABLERO-260'", [usuarios.muni_gestion.id])).rows[0].count;
  assert.equal(auditoria, '2', 'Solo las dos operaciones distintas se registran como gestión.');

  const sectorAjeno = (await pool.query("INSERT INTO sectores(municipalidad_id,nombre) VALUES ($1,'Sector de control') RETURNING id", [otra])).rows[0].id;
  const inactivo = (await pool.query("INSERT INTO sectores(municipalidad_id,nombre,activo) VALUES ($1,'Sector inactivo',false) RETURNING id", [yungay])).rows[0].id;
  assert.equal((await fetch(base + '/api/reportes/sectores')).status, 401);
  const sectores = (await req('reportes/sectores')).datos.sectores;
  const sector = sectores.find(item => item.activo);
  assert.ok(sector);
  assert.ok(sectores.every(item => item.municipalidadId === yungay));
  assert.ok((await req('reportes/sectores', 'admin_gestion')).datos.sectores.some(item => item.id === sectorAjeno));
  for (const sectorId of [sectorAjeno, inactivo]) {
    assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { sectorId } })).status, 400);
    assert.equal((await req(ruta, 'admin_gestion', { cuerpo: { sectorId } })).status, 400);
  }
  assert.equal((await req(ruta, 'otra_gestion', { cuerpo: { sectorId: sector.id } })).status, 404);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { estado: 'No concluido' } })).status, 400);
  const clasificacion = { sectorId: sector.id, estado: 'No concluido', motivo: 'No se pudo verificar el hecho.' };
  const claveClasificacion = randomUUID();
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: clasificacion, clave: claveClasificacion, destino })).status, 503);
  const anterior = (await req(ruta)).datos.reporte;
  assert.equal(anterior.sectorId, null);
  assert.equal(anterior.estado, 'En curso');
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: clasificacion, clave: claveClasificacion })).status, 200);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: clasificacion, clave: claveClasificacion })).datos.repetido, true);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { ...clasificacion, motivo: 'Otro motivo' }, clave: claveClasificacion })).status, 409);
  const clasificado = (await req(ruta)).datos.reporte;
  assert.equal(clasificado.sectorId, sector.id);
  assert.equal(clasificado.estado, 'No concluido');
  assert.deepEqual(clasificado.historial.filter(evento => evento.motivo).map(evento => evento.motivo), [clasificacion.motivo]);
  assert.deepEqual(clasificado.historial.filter(evento => evento.accion === 'sector_cambiado').map(evento => evento.detalle),
    ['Por confirmar → ' + sector.nombre]);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { nota: 'Seguimiento de un caso ya No concluido.' } })).status, 200);
  const filtrados = (await req('reportes?sector=' + sector.id + '&busqueda=TABLERO')).datos;
  assert.deepEqual(filtrados.reportes.map(reporte => reporte.id), ['AB-TABLERO-260']);
  assert.equal(filtrados.coincidencias, 1);
  assert.equal(filtrados.resumen.total, totalInicial + 260);
  assert.equal((await req('reportes?sector=' + sector.id, 'otra_gestion')).datos.coincidencias, 0);
  assert.equal((await req('reportes?sector=sin-sector&busqueda=TABLERO')).datos.coincidencias, 259);
  assert.equal((await req(ruta, 'muni_gestion', { cuerpo: { sectorId: null } })).datos.reporte.sector, 'Por confirmar');
  const antiguos = await req('reportes?orden=nuevos-antiguos&busqueda=TABLERO');
  assert.deepEqual(antiguos.datos.reportes.slice(0, 3).map(reporte => reporte.id), ['AB-TABLERO-259', 'AB-TABLERO-258', 'AB-TABLERO-257']);
  assert.equal(antiguos.datos.reportes[1].destacado, true);
  assert.equal(antiguos.datos.siguiente, 200);
  assert.equal((await req('reportes?orden=nuevos-antiguos&busqueda=TABLERO&offset=200')).datos.reportes.at(-1).id, 'AB-TABLERO-260');
  assert.deepEqual(errores, []);
});
