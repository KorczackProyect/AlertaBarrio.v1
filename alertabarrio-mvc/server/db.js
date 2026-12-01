'use strict';

const { Pool } = require('pg');

function validateDatabaseUrl(connectionString) {
  if (typeof connectionString !== 'string' || /[\x00-\x1f\x7f]/.test(connectionString)) {
    throw new Error('La URL PostgreSQL contiene caracteres no permitidos.');
  }
  let url;
  try { url = new URL(connectionString); } catch { throw new Error('La URL de PostgreSQL no es válida.'); }
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || !url.pathname.slice(1)) {
    throw new Error('La URL debe identificar una base PostgreSQL propia.');
  }
  const seen = new Set();
  for (const [name] of url.searchParams) {
    if (!['sslmode', 'sslrootcert'].includes(name) || seen.has(name)) {
      throw new Error('La URL PostgreSQL contiene parámetros no permitidos o repetidos.');
    }
    seen.add(name);
  }
  if (url.hash || [url.username, url.password, url.pathname].some(value => /[\x00-\x1f\x7f]/.test(decodeURIComponent(value))) ||
    [...url.searchParams.values()].some(value => /[\x00-\x1f\x7f]/.test(value))) {
    throw new Error('La URL PostgreSQL contiene caracteres no permitidos.');
  }
  if (url.searchParams.has('sslmode') && !['disable', 'verify-full'].includes(url.searchParams.get('sslmode'))) {
    throw new Error('Usa sslmode=verify-full para TLS o disable solo en loopback.');
  }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error('La conexión PostgreSQL remota requiere sslmode=verify-full y un certificado confiable.');
  }
  return url;
}

function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Configura DATABASE_URL para una base de datos de Alerta Barrio.');
  validateDatabaseUrl(connectionString);
  return new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
}

async function transaction(pool, run) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { broken = rollbackError; }
    throw error;
  } finally {
    client.release(broken);
  }
}

module.exports = { createPool, transaction, validateDatabaseUrl };
