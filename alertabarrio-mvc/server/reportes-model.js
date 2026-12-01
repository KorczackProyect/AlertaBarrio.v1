'use strict';

const { transaction } = require('./db');
const { hashesEnvio } = require('./envios-validacion');
const { hashesGestion, patronBusqueda } = require('./gestion-validacion');
const { randomUUID } = require('node:crypto');

const fechaChile = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago'
});
const aCodigoPublico = codigo => codigo === 'actividad_sospechosa' ? 'sospechosa' : codigo;
const aCodigoDB = codigo => codigo === 'sospechosa' ? 'actividad_sospechosa' : codigo;

const detalleBase = `
  SELECT r.id, r.folio, r.recibido_en, r.direccion_referencia, r.observaciones,
         r.latitud, r.longitud, r.precision_gps_m, r.municipalidad_id, r.sector_id,
         m.nombre AS municipalidad, s.nombre AS sector, t.codigo AS tipo,
         t.destacado_visual, e.nombre AS estado, r.estado_id, nota.texto AS nota,
         adjuntos.cantidad AS adjuntos_cantidad, adjuntos.disponibles AS adjuntos_disponibles
  FROM reportes r
  JOIN municipalidades m ON m.id = r.municipalidad_id
  LEFT JOIN sectores s ON s.id = r.sector_id
  JOIN tipos_incidencia t ON t.id = r.tipo_incidencia_id
  JOIN estados_reporte e ON e.id = r.estado_id
  LEFT JOIN LATERAL (
    SELECT texto FROM notas_internas WHERE reporte_id = r.id
    ORDER BY creada_en DESC, id DESC LIMIT 1
  ) nota ON TRUE
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS cantidad, count(a.evidencia_id)::integer AS disponibles
    FROM evidencias ev LEFT JOIN archivos_evidencia a ON a.evidencia_id = ev.id WHERE ev.reporte_id = r.id
  ) adjuntos ON TRUE
`;
const scope = '($1::uuid IS NULL OR r.municipalidad_id = $1::uuid)';
const desdeFiltros = `FROM reportes r
  JOIN municipalidades m ON m.id = r.municipalidad_id
  LEFT JOIN sectores s ON s.id = r.sector_id
  JOIN tipos_incidencia t ON t.id = r.tipo_incidencia_id
  JOIN estados_reporte e ON e.id = r.estado_id`;

function consultaFiltrada(municipio, offset, filtros) {
  const valores = [municipio, offset];
  const condiciones = [scope];
  if (filtros.tipo) {
    valores.push(aCodigoDB(filtros.tipo));
    condiciones.push('t.codigo = $' + valores.length);
  }
  if (filtros.estado) {
    valores.push(filtros.estado);
    condiciones.push('e.nombre = $' + valores.length);
  }
  if (filtros.sector === 'sin-sector') condiciones.push('r.sector_id IS NULL');
  else if (filtros.sector) {
    valores.push(filtros.sector);
    condiciones.push('r.sector_id = $' + valores.length + '::uuid');
  }
  if (filtros.busqueda) {
    valores.push(patronBusqueda(filtros.busqueda));
    // NFC incluye texto escrito con acentos combinados, sin extensión unaccent.
    condiciones.push(`translate(normalize(lower(concat_ws(' ', r.folio, t.nombre, s.nombre,
      r.direccion_referencia, m.nombre)), NFC),
      'áàäâãåéèëêíìïîóòöôõúùüûñÁÀÄÂÃÅÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑ', 'aaaaaaeeeeiiiiooooouuuunaaaaaaeeeeiiiiooooouuuun')
      LIKE $${valores.length} ESCAPE '!'`);
  }
  return { valores, donde: condiciones.join(' AND '), filtrada: condiciones.length > 1 };
}

function aReporte(row) {
  return {
    id: row.folio, tipo: aCodigoPublico(row.tipo), destacado: row.destacado_visual,
    municipalidad: row.municipalidad, municipalidadId: row.municipalidad_id,
    sector: row.sector || 'Por confirmar', sectorId: row.sector_id ?? null,
    direccion: row.direccion_referencia || '', descripcion: row.observaciones || '',
    recibidoEn: row.recibido_en.toISOString(), fechaTexto: fechaChile.format(row.recibido_en),
    estado: row.estado, nota: row.nota || '', prioridad: 'Por evaluar',
    evidencia: Number(row.adjuntos_cantidad) ? `${Number(row.adjuntos_disponibles)} disponibles · ${Number(row.adjuntos_cantidad) - Number(row.adjuntos_disponibles)} pendientes` : 'Sin evidencia adjunta', nombreOculto: true,
    ubicacion: row.latitud === null || row.latitud === undefined ? null : {
      latitud: row.latitud, longitud: row.longitud, precisionMetros: row.precision_gps_m ?? null
    }
  };
}

function createReportesModel(pool, pilotCode) {
  async function buscar(db, municipio, folio, bloquear = false) {
    if (bloquear) {
      // Bloquear solo la fila base evita que el cambio concurrente de estado
      // invalide un JOIN de la lectura anterior al bloqueo (EvalPlanQual).
      const bloqueo = await db.query('SELECT r.id FROM reportes r WHERE ' + scope +
        ' AND r.folio = $2 FOR UPDATE OF r', [municipio, folio]);
      if (!bloqueo.rows.length) return undefined;
    }
    const { rows } = await db.query(detalleBase + ' WHERE ' + scope +
      ' AND r.folio = $2', [municipio, folio]);
    return rows[0];
  }

  return {
    async catalogo() {
      const [tipos, estados] = await Promise.all([
        pool.query('SELECT codigo, nombre, destacado_visual FROM tipos_incidencia WHERE activo ORDER BY nombre'),
        pool.query('SELECT codigo, nombre FROM estados_reporte ORDER BY orden_visual')
      ]);
      return {
        tipos: tipos.rows.map(row => ({ id: aCodigoPublico(row.codigo), nombre: row.nombre, destacado: row.destacado_visual })),
        estados: estados.rows.map(row => row.nombre),
        estadosEditables: estados.rows.filter(row => row.codigo !== 'nuevo').map(row => row.nombre)
      };
    },
    async listar(municipio, offset, filtros = {}) {
      return transaction(pool, async client => {
      // La página y su total comparten snapshot. Un caso confirmado después se
      // avisará en el siguiente sondeo, aunque su transacción empezara antes.
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const consulta = consultaFiltrada(municipio, offset, filtros);
      const orden = filtros.orden === 'nuevos-antiguos'
        ? "(e.codigo = 'nuevo') DESC, CASE WHEN e.codigo = 'nuevo' THEN r.recibido_en END ASC, r.recibido_en DESC, r.folio DESC"
        : 'r.recibido_en DESC, r.folio DESC';
      const [bandeja, cantidades] = await Promise.all([
        client.query(detalleBase + ' WHERE ' + consulta.donde +
          ' ORDER BY ' + orden + ' LIMIT 201 OFFSET $2', consulta.valores),
        client.query(`
          SELECT e.nombre AS estado, s.nombre AS sector, count(r.id)::integer AS cantidad
          FROM estados_reporte e
          LEFT JOIN reportes r ON r.estado_id = e.id AND ${scope}
          LEFT JOIN sectores s ON s.id = r.sector_id
          GROUP BY e.nombre, e.orden_visual, s.nombre
          ORDER BY e.orden_visual, s.nombre
        `, [municipio])
      ]);
      const porEstado = new Map();
      const sectores = new Map();
      let total = 0;
      for (const fila of cantidades.rows) {
        const cantidad = Number(fila.cantidad);
        porEstado.set(fila.estado, (porEstado.get(fila.estado) || 0) + cantidad);
        total += cantidad;
        if (cantidad) {
          const sector = fila.sector || 'Por confirmar';
          sectores.set(sector, (sectores.get(sector) || 0) + cantidad);
        }
      }
      // Se mantiene $2 (offset) también en el conteo para reutilizar los filtros;
      // una referencia inocua evita que PostgreSQL desconozca su tipo.
      const coincidencias = consulta.filtrada ? Number((await client.query(
        'SELECT count(*)::integer AS cantidad ' + desdeFiltros + ' WHERE ' + consulta.donde + ' AND $2::integer >= 0',
        consulta.valores)).rows[0].cantidad) : total;
      return {
        reportes: bandeja.rows.slice(0, 200).map(aReporte),
        siguiente: bandeja.rows.length > 200 ? offset + 200 : null,
        coincidencias,
        resumen: {
          total,
          pendientes: ['Nuevo', 'Abierto', 'En curso'].reduce((suma, estado) => suma + (porEstado.get(estado) || 0), 0),
          porEstado: Object.fromEntries(porEstado),
          sectores: Object.fromEntries(sectores)
        }
      };
      });
    },
    async novedades(municipio) {
      const { rows } = await pool.query('SELECT count(*)::integer AS total FROM reportes r WHERE ' + scope, [municipio]);
      return { total: rows[0].total };
    },
    async sectores(municipio) {
      const { rows } = await pool.query(`
        SELECT s.id, s.nombre, s.activo, s.municipalidad_id AS "municipalidadId", m.nombre AS municipalidad
        FROM sectores s JOIN municipalidades m ON m.id = s.municipalidad_id
        WHERE ($1::uuid IS NULL OR s.municipalidad_id = $1::uuid)
        ORDER BY m.nombre, s.nombre, s.id
      `, [municipio]);
      return rows;
    },
    async detalle(municipio, folio) {
      const row = await buscar(pool, municipio, folio);
      if (!row) return null;
      const [historial, notas, evidencias] = await Promise.all([pool.query(`
        SELECT h.accion, h.creado_en, h.detalle, coalesce(u.usuario, h.actor_tipo) AS actor,
               a.nombre AS anterior, n.nombre AS nuevo
        FROM historial h LEFT JOIN usuarios u ON u.id = h.usuario_id
        LEFT JOIN estados_reporte a ON a.id = h.estado_anterior_id
        LEFT JOIN estados_reporte n ON n.id = h.estado_nuevo_id
        WHERE h.reporte_id = $1 ORDER BY h.creado_en, h.id
      `, [row.id]), pool.query(`
        SELECT n.texto, n.creada_en, u.usuario AS actor
        FROM notas_internas n JOIN usuarios u ON u.id = n.usuario_id
        WHERE n.reporte_id = $1 ORDER BY n.creada_en DESC, n.id DESC
      `, [row.id]), pool.query(`
        SELECT ev.id, ev.nombre_original, ev.tipo_mime, ev.tamano_bytes, a.evidencia_id IS NOT NULL AS disponible
        FROM evidencias ev LEFT JOIN archivos_evidencia a ON a.evidencia_id = ev.id
        WHERE ev.reporte_id = $1 ORDER BY ev.creada_en, ev.id
      `, [row.id])]);
      return {
        ...aReporte(row),
        evidencias: evidencias.rows.map(ev => ({ id: ev.id, nombre: ev.nombre_original,
          tipoMime: ev.tipo_mime, tamanoBytes: Number(ev.tamano_bytes), disponible: ev.disponible })),
        historial: historial.rows.map(evento => ({
          accion: evento.accion, fechaTexto: fechaChile.format(evento.creado_en), fecha: evento.creado_en.toISOString(),
          actor: evento.actor, estadoAnterior: evento.anterior, estadoNuevo: evento.nuevo,
          ...(evento.detalle && evento.accion === 'cambio_estado' && evento.nuevo === 'No concluido'
            ? { motivo: evento.detalle } : {}),
          ...(evento.detalle && evento.accion === 'sector_cambiado' ? { detalle: evento.detalle } : {})
        })),
        notas: notas.rows.map(nota => ({
          texto: nota.texto, actor: nota.actor,
          fechaTexto: fechaChile.format(nota.creada_en), fecha: nota.creada_en.toISOString()
        }))
      };
    },
    async crear({ tipo, direccion, observacion, ubicacion = null, claveEnvio = null, evidencias = [] }) {
      const { claveHash, huella } = hashesEnvio(pilotCode, { tipo, direccion, observacion, ubicacion, claveEnvio, evidencias });
      return transaction(pool, async client => {
        const { rows } = await client.query(`
          INSERT INTO reportes (municipalidad_id, tipo_incidencia_id, estado_id, direccion_referencia, observaciones,
                               latitud, longitud, precision_gps_m, clave_envio_hash, huella_envio)
          SELECT m.id, t.id, e.id, $3, $4, $5, $6, $7, $8, $9
          FROM municipalidades m, tipos_incidencia t, estados_reporte e
          WHERE m.codigo = $1 AND m.activa AND t.codigo = $2 AND t.activo AND e.codigo = 'nuevo'
          ON CONFLICT (clave_envio_hash) DO NOTHING
          RETURNING id, folio, recibido_en, estado_id
        `, [pilotCode, aCodigoDB(tipo), direccion || null, observacion || null,
          ubicacion?.latitud ?? null, ubicacion?.longitud ?? null, ubicacion?.precisionMetros ?? null, claveHash, huella]);
        const row = rows[0];
        if (!row) {
          if (claveHash) {
            // El INSERT espera la transacción concurrente. Este SELECT ve su
            // recibo confirmado, sin volver a insertar el caso ni su historial.
            const previo = (await client.query(`
              SELECT folio, recibido_en, huella_envio FROM reportes WHERE clave_envio_hash = $1
            `, [claveHash])).rows[0];
            if (previo) return previo.huella_envio === huella
              ? { reporte: { id: previo.folio, recibidoEn: previo.recibido_en.toISOString(), estado: 'Nuevo' } }
              : { error: 'conflicto_envio' };
          }
          const result = await client.query('SELECT 1 FROM municipalidades WHERE codigo = $1 AND activa', [pilotCode]);
          return { error: result.rowCount ? 'tipo' : 'municipalidad' };
        }
        await client.query(`
          INSERT INTO historial (reporte_id, actor_tipo, accion, estado_nuevo_id)
          VALUES ($1, 'envio_anonimo', 'recibido', $2)
        `, [row.id, row.estado_id]);
        for (const archivo of evidencias) {
          const id = randomUUID();
          await client.query(`
            INSERT INTO evidencias (id, reporte_id, nombre_original, referencia_almacenamiento, tipo_mime, tamano_bytes, id_cliente, sha256)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          `, [id, row.id, archivo.nombre, 'pg:' + id, archivo.tipoMime, archivo.tamanoBytes, archivo.idCliente, archivo.sha256]);
        }
        return { reporte: { id: row.folio, recibidoEn: row.recibido_en.toISOString(), estado: 'Nuevo' } };
      });
    },
    async gestionConfirmada(municipio, userId, folio, claveGestion) {
      const row = await buscar(pool, municipio, folio);
      if (!row) return null;
      const { claveHash } = hashesGestion(folio, { claveGestion });
      const { rows } = await pool.query(`
        SELECT creado_en FROM gestiones_idempotentes
        WHERE usuario_id = $1 AND clave_hash = $2 AND reporte_id = $3
      `, [userId, claveHash, row.id]);
      return rows[0] ? { confirmada: true, fecha: rows[0].creado_en.toISOString() } : null;
    },
    async actualizar(municipio, userId, folio, { estado, nota, sectorId, motivo, claveGestion = null }, registrarCambio, registrarRepeticion) {
      const { claveHash, huella } = hashesGestion(folio, { estado, nota, sectorId, motivo, claveGestion });
      return transaction(pool, async client => {
        const row = await buscar(client, municipio, folio, true);
        if (!row) return {};
        if (claveHash) {
          const existente = (await client.query(`
            SELECT reporte_id, huella_hash FROM gestiones_idempotentes WHERE usuario_id = $1 AND clave_hash = $2
          `, [userId, claveHash])).rows[0];
          if (existente) {
            if (existente.reporte_id !== row.id || existente.huella_hash !== huella) return { error: 'conflicto_gestion' };
            const reporte = aReporte(await buscar(client, municipio, folio));
            if (registrarRepeticion) await registrarRepeticion(client, reporte);
            return { reporte, repetido: true };
          }
        }
        let estadoId;
        if (estado && estado !== row.estado) {
          const { rows } = await client.query("SELECT id FROM estados_reporte WHERE nombre = $1 AND codigo <> 'nuevo'", [estado]);
          if (!rows.length) return { error: 'estado' };
          estadoId = rows[0].id;
        }
        const nuevoNoConcluido = estadoId && estado === 'No concluido';
        if (nuevoNoConcluido && !motivo) return { error: 'motivo' };
        if (motivo && !nuevoNoConcluido) return { error: 'motivo_estado' };
        const cambioSector = sectorId !== undefined && sectorId !== row.sector_id;
        let sectorNombre = 'Por confirmar';
        if (cambioSector && sectorId !== null) {
          const { rows } = await client.query('SELECT nombre FROM sectores WHERE id = $1 AND municipalidad_id = $2 AND activo',
            [sectorId, row.municipalidad_id]);
          if (!rows.length) return { error: 'sector' };
          sectorNombre = rows[0].nombre;
        }
        if (claveHash) {
          const reclamo = await client.query(`
            INSERT INTO gestiones_idempotentes (usuario_id, clave_hash, reporte_id, huella_hash)
            VALUES ($1, $2, $3, $4) ON CONFLICT (usuario_id, clave_hash) DO NOTHING RETURNING reporte_id
          `, [userId, claveHash, row.id, huella]);
          // El mismo usuario pudo usar la clave para otro reporte mientras se
          // esperaba el bloqueo. No se escribe ningún estado, nota ni historial.
          if (!reclamo.rows.length) return { error: 'conflicto_gestion' };
        }
        if (estadoId) {
          await client.query('UPDATE reportes SET estado_id = $2, actualizado_en = now() WHERE id = $1',
            [row.id, estadoId]);
          await client.query(`
            INSERT INTO historial (reporte_id, usuario_id, actor_tipo, accion, estado_anterior_id, estado_nuevo_id, detalle)
            VALUES ($1, $2, 'usuario', 'cambio_estado', $3, $4, $5)
          `, [row.id, userId, row.estado_id, estadoId, motivo || null]);
        }
        if (cambioSector) {
          await client.query('UPDATE reportes SET sector_id = $2, actualizado_en = now() WHERE id = $1', [row.id, sectorId]);
          await client.query(`
            INSERT INTO historial (reporte_id, usuario_id, actor_tipo, accion, detalle)
            VALUES ($1, $2, 'usuario', 'sector_cambiado', $3)
          `, [row.id, userId, (row.sector || 'Por confirmar') + ' → ' + sectorNombre]);
        }
        if (nota) {
          await client.query('INSERT INTO notas_internas (reporte_id, usuario_id, texto) VALUES ($1, $2, $3)',
            [row.id, userId, nota]);
          await client.query(`
            INSERT INTO historial (reporte_id, usuario_id, actor_tipo, accion)
            VALUES ($1, $2, 'usuario', 'nota_agregada')
          `, [row.id, userId]);
          if (!estadoId && !cambioSector) await client.query('UPDATE reportes SET actualizado_en = now() WHERE id = $1', [row.id]);
        }
        const actualizado = aReporte(await buscar(client, municipio, folio));
        if (registrarCambio) await registrarCambio(client, actualizado);
        return { reporte: actualizado };
      });
    },
    async municipalidades() {
      const { rows } = await pool.query(`
        SELECT m.id, m.nombre, m.activa, count(u.id)::integer AS usuarios,
               CASE WHEN m.activa THEN 'Activa' ELSE 'Inactiva' END AS estado
        FROM municipalidades m LEFT JOIN usuarios u ON u.municipalidad_id = m.id AND u.activo
        GROUP BY m.id ORDER BY m.nombre
      `);
      return rows;
    }
  };
}

module.exports = { createReportesModel };
