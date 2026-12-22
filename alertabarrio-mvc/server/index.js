'use strict';

const { createPool } = require('./db');
const { createApp } = require('./app');
const { fromEnvironment } = require('./reportes-limite');
const { validateRuntimeEnvironment, assertRuntimeRole } = require('./entorno-seguro');
const { readFileSync } = require('node:fs');
const { createPilotProof } = require('./piloto-conexion');

async function start() {
  const production = process.env.NODE_ENV === 'production';
  const { trustedLocalProxy } = validateRuntimeEnvironment(process.env);
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  if (!/^[a-f0-9]{64}$/i.test(mfaKey || '')) {
    throw new Error('Falta una MFA_ENCRYPTION_KEY válida. Ejecuta npm run mfa:key antes de iniciar.');
  }
  const publicOrigin = process.env.PUBLIC_ORIGIN || undefined;
  const pilotProof = process.env.PILOT_SIGNING_KEY_PATH
    ? createPilotProof(publicOrigin, readFileSync(process.env.PILOT_SIGNING_KEY_PATH))
    : undefined;
  if (production && !publicOrigin?.startsWith('https://')) {
    throw new Error('En producción se requiere PUBLIC_ORIGIN con HTTPS.');
  }
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT no es un puerto válido.');
  const pilotCode = process.env.PILOT_MUNICIPALITY || 'yungay';
  const reportLimit = fromEnvironment(process.env);
  const pool = createPool();
  pool.on('error', error => console.error('Conexión de base de datos interrumpida:', error.code || error.name));
  let server;
  try {
    const { rows } = await pool.query(`
      SELECT (SELECT 1 FROM municipalidades WHERE codigo = $1 AND activa) AS municipio,
             to_regclass('sesiones') AS sesiones, to_regclass('alertabarrio_migraciones') AS migraciones,
             to_regclass('desafios_mfa') AS desafios, to_regclass('eventos_seguridad') AS auditoria
    `, [pilotCode]);
    if (!rows[0].municipio || !rows[0].sesiones || !rows[0].migraciones || !rows[0].desafios || !rows[0].auditoria) {
      throw new Error('Falta preparar la base y activar la municipalidad del piloto.');
    }
    await assertRuntimeRole(pool, process.env.DB_RUNTIME_ROLE || 'alertabarrio_runtime');
    const app = createApp(pool, {
      pilotCode, pilotProof, secureCookies: production || publicOrigin?.startsWith('https://'), publicOrigin, reportLimit, mfaKey, trustedLocalProxy
    });
    server = await new Promise((resolve, reject) => {
      const listener = app.listen(port, host, () => resolve(listener));
      listener.once('error', reject);
    });
  } catch (error) {
    await pool.end();
    throw error;
  }
  console.log('Alerta Barrio disponible en ' + (publicOrigin || 'http://' + host + ':' + port));
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    server.close(() => pool.end().catch(() => { process.exitCode = 1; }));
  };
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
}

start().catch(error => {
  const details = error.code === '42P01' ? 'Aplica el esquema con npm run db:demo.'
    : error.code ? 'Revisa DATABASE_URL y que PostgreSQL esté disponible (código ' + error.code + ').' : error.message;
  console.error(details);
  process.exitCode = 1;
});
