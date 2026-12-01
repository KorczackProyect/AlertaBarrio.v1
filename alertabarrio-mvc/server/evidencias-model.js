'use strict';

const { transaction } = require('./db');
const { claveHash } = require('./evidencias-validacion');

function createEvidenciasModel(pool) {
  return {
    async reserva(folio, idCliente, clave) {
      const hash = claveHash(clave);
      if (!hash) return null;
      const { rows } = await pool.query(`
        SELECT ev.id, ev.tipo_mime, ev.tamano_bytes, ev.sha256, a.evidencia_id IS NOT NULL AS recibida
        FROM reportes r JOIN evidencias ev ON ev.reporte_id = r.id
        LEFT JOIN archivos_evidencia a ON a.evidencia_id = ev.id
        WHERE r.folio = $1 AND r.clave_envio_hash = $2 AND ev.id_cliente = $3
      `, [folio, hash, idCliente]);
      return rows[0] || null;
    },
    async guardar(id, contenido) {
      return transaction(pool, async client => {
        const nuevo = await client.query(`
          INSERT INTO archivos_evidencia (evidencia_id, contenido) VALUES ($1, $2)
          ON CONFLICT (evidencia_id) DO NOTHING RETURNING evidencia_id
        `, [id, contenido]);
        if (nuevo.rows.length) return true;
        // No se actualiza un archivo recibido, aun ante reintentos simultáneos.
        const anterior = await client.query('SELECT contenido = $2::bytea AS coincide FROM archivos_evidencia WHERE evidencia_id = $1', [id, contenido]);
        return anterior.rows[0]?.coincide === true;
      });
    },
    async archivoAutorizado(municipio, folio, id) {
      const { rows } = await pool.query(`
        SELECT ev.id, ev.nombre_original, ev.tipo_mime, ev.tamano_bytes
        FROM reportes r JOIN evidencias ev ON ev.reporte_id = r.id
        JOIN archivos_evidencia a ON a.evidencia_id = ev.id
        WHERE ($1::uuid IS NULL OR r.municipalidad_id = $1::uuid) AND r.folio = $2 AND ev.id = $3
      `, [municipio, folio, id]);
      return rows[0] || null;
    },
    async contenido(id) {
      const { rows } = await pool.query('SELECT contenido FROM archivos_evidencia WHERE evidencia_id = $1', [id]);
      return rows[0]?.contenido || null;
    }
  };
}

module.exports = { createEvidenciasModel };
