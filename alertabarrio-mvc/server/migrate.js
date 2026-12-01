'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createPool, transaction } = require('./db');
const { applyRuntimePermissions, defaults } = require('./configurar-db');

const database = path.resolve(__dirname, '..', 'database');

async function migrate(pool, { demo = false, permissions = defaults } = {}) {
  const grupos = demo ? ['migrations', 'seeds'] : ['migrations'];
  return transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock(1774530101)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS alertabarrio_migraciones (
        archivo text PRIMARY KEY, sha256 text NOT NULL, aplicada_en timestamptz NOT NULL DEFAULT now()
      )
    `);
    const aplicados = [];
    for (const grupo of grupos) {
      const directorio = path.join(database, grupo);
      const archivos = (await fs.readdir(directorio)).filter(name => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort();
      if (!archivos.length) throw new Error('No hay archivos SQL en ' + grupo + '.');
      for (const name of archivos) {
        const archivo = grupo + '/' + name;
        const sql = (await fs.readFile(path.join(directorio, name), 'utf8')).replace(/\r\n/g, '\n');
        const sha256 = createHash('sha256').update(sql).digest('hex');
        const { rows } = await client.query('SELECT sha256 FROM alertabarrio_migraciones WHERE archivo = $1', [archivo]);
        if (rows.length) {
          if (rows[0].sha256 !== sha256) throw new Error('El archivo ya aplicado fue modificado: ' + archivo);
          continue;
        }
        await client.query(sql);
        await client.query('INSERT INTO alertabarrio_migraciones (archivo, sha256) VALUES ($1, $2)', [archivo, sha256]);
        aplicados.push(archivo);
      }
    }
    if (permissions !== false) await applyRuntimePermissions(client, permissions);
    return aplicados;
  });
}

if (require.main === module) {
  (async () => {
    if (!process.env.MIGRATION_DATABASE_URL) throw new Error('Configura MIGRATION_DATABASE_URL en .env.admin.');
    const pool = createPool(process.env.MIGRATION_DATABASE_URL);
    try {
      const aplicados = await migrate(pool, { demo: process.argv.includes('--demo'), permissions: {
        ownerRole: process.env.DB_OWNER_ROLE || defaults.ownerRole,
        runtimeRole: process.env.DB_RUNTIME_ROLE || defaults.runtimeRole,
        backupRole: process.env.DB_BACKUP_ROLE || defaults.backupRole
      } });
      console.log(aplicados.length ? 'SQL aplicado: ' + aplicados.join(', ') : 'La base de datos ya está al día.');
    } finally {
      await pool.end();
    }
  })().catch(error => {
    console.error(error.code ? 'No se pudo aplicar el SQL (código ' + error.code + '). Revisa la conexión y el esquema.' : error.message);
    process.exitCode = 1;
  });
}

module.exports = { migrate };
