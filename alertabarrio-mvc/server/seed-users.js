'use strict';

const { hashPassword, normalizeUsername } = require('./auth');

function readSeedConfiguration(env) {
  if (!env.MIGRATION_DATABASE_URL) throw new Error('Define MIGRATION_DATABASE_URL en .env.admin antes de crear usuarios.');
  const admin = normalizeUsername(env.SEED_ADMIN_USERNAME ?? 'admin1');
  const muni = normalizeUsername(env.SEED_MUNI_USERNAME ?? 'testmuni');
  if (!admin || !muni || admin === muni) throw new Error('Los nombres de ambas cuentas deben ser válidos y distintos.');
  const adminPassword = env.SEED_ADMIN_PASSWORD;
  const muniPassword = env.SEED_MUNI_PASSWORD;
  if (![adminPassword, muniPassword].every(value => typeof value === 'string' &&
    Array.from(value).length >= 14 && Buffer.byteLength(value) <= 256 && value.trim().length > 0) ||
    adminPassword === muniPassword) {
    throw new Error('Define SEED_ADMIN_PASSWORD y SEED_MUNI_PASSWORD con claves diferentes de al menos 14 caracteres y hasta 256 bytes.');
  }
  return { admin, muni, adminPassword, muniPassword };
}

async function seedUsers(db, { admin, muni, adminPassword, muniPassword }) {
  const [adminHash, muniHash] = await Promise.all([hashPassword(adminPassword), hashPassword(muniPassword)]);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id FROM municipalidades WHERE codigo = $1 AND activa', ['yungay']);
    if (!rows[0]) throw new Error('No hay una municipalidad activa con código yungay. Ejecuta la semilla SQL primero.');
    const result = await client.query(`
      INSERT INTO usuarios (usuario, password_hash, rol, municipalidad_id)
      VALUES ($1, $2, 'admin', NULL), ($3, $4, 'muni', $5)
      ON CONFLICT (usuario) DO NOTHING`, [admin, adminHash, muni, muniHash, rows[0].id]);
    if (result.rowCount !== 2) throw new Error('Una de las cuentas ya existe; no se cambió ninguna cuenta.');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const settings = readSeedConfiguration(process.env);
  const { Pool } = require('pg');
  const db = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await seedUsers(db, settings);
    console.log(`Cuentas de prueba creadas: ${settings.admin} (Admin) y ${settings.muni} (Muni de Yungay).`);
  } finally {
    await db.end();
  }
}

if (require.main === module) main().catch(error => {
  console.error(error.code ? 'No se pudieron crear las cuentas. Revisa la conexión y las migraciones de PostgreSQL.' : error.message);
  process.exitCode = 1;
});

module.exports = { readSeedConfiguration, seedUsers };
