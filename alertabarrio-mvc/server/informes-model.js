'use strict';

const { resumir } = require('../Modelos/informeModel');

async function consultarInforme(pool, municipio, filtros) {
  const { rows } = await pool.query(`
    SELECT to_char(r.recibido_en AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS dia,
           e.codigo AS estado, count(*)::integer AS cantidad
    FROM reportes r JOIN estados_reporte e ON e.id = r.estado_id
    WHERE ($1::uuid IS NULL OR r.municipalidad_id = $1::uuid)
      AND r.recibido_en >= ($2::date::timestamp AT TIME ZONE 'America/Santiago')
      AND r.recibido_en < (($3::date + 1)::timestamp AT TIME ZONE 'America/Santiago')
    GROUP BY 1, 2
  `, [municipio, filtros.desde, filtros.hasta]);
  return resumir(filtros, rows);
}

module.exports = { consultarInforme };
