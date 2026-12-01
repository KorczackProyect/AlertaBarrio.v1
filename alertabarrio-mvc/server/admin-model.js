'use strict';
const { transaction } = require('./db');
const { cursorCodificar } = require('./admin-validacion');
const columnas = `u.id, u.usuario, u.rol, u.municipalidad_id, u.activo, u.creado_en,
  u.mfa_activada_en IS NOT NULL AS mfa_activa, m.nombre AS municipalidad`;
const desde = ' FROM usuarios u LEFT JOIN municipalidades m ON m.id = u.municipalidad_id ';
const dto = row => ({ id: row.id, usuario: row.usuario, rol: row.rol,
  municipalidadId: row.municipalidad_id, municipalidad: row.municipalidad || null,
  activo: row.activo, mfaActiva: row.mfa_activa, creadoEn: row.creado_en.toISOString() });
const denegado = () => Object.assign(new Error('La cuenta ya no tiene acceso administrativo.'), { status: 403, adminDenied: true });

function createAdminModel(pool, audit) {
  async function actor(client, id) {
    const user = (await client.query('SELECT id, rol, activo FROM usuarios WHERE id = $1 FOR SHARE', [id])).rows[0];
    if (!user?.activo || user.rol !== 'admin') throw denegado();
  }
  async function obtener(client, id) {
    const { rows } = await client.query('SELECT ' + columnas + desde + ' WHERE u.id = $1', [id]);
    return rows[0] ? dto(rows[0]) : null;
  }
  return {
    async listar(actorId, { busqueda, estado, offset, usuario = null }) {
      return transaction(pool, async client => {
        await actor(client, actorId);
        await audit('listado_usuarios', { usuarioId: actorId }, client);
        const patron = '%' + busqueda.toLowerCase().replace(/[!%_]/g, '!$&') + '%';
        const { rows } = await client.query('SELECT ' + columnas + desde + `
          WHERE (lower(u.usuario) LIKE $1 ESCAPE '!' OR lower(coalesce(m.nombre,'')) LIKE $1 ESCAPE '!')
            AND ($2 = 'todos' OR u.activo = ($2 = 'activos'))
            AND ($4::text IS NULL OR u.usuario = $4)
          ORDER BY u.usuario, u.id LIMIT 51 OFFSET $3`, [patron, estado, offset, usuario]);
        return { usuarios: rows.slice(0, 50).map(dto), siguiente: rows.length > 50 ? offset + 50 : null };
      });
    },
    async crear(actorId, { usuario, municipalidadId }, passwordHash) {
      try {
        return await transaction(pool, async client => {
          await actor(client, actorId);
          const municipalidad = (await client.query('SELECT id FROM municipalidades WHERE id = $1 AND activa', [municipalidadId])).rows[0];
          if (!municipalidad) return { error: 'municipalidad' };
          const { rows } = await client.query(`INSERT INTO usuarios (usuario, password_hash, rol, municipalidad_id, activo)
            VALUES ($1,$2,'muni',$3,true) RETURNING id`, [usuario, passwordHash, municipalidadId]);
          const id = rows[0].id;
          await audit('funcionario_creado', { usuarioId: actorId, objetivoUsuarioId: id }, client);
          return { usuario: await obtener(client, id) };
        });
      } catch (error) {
        if (error.code === '23505') return { error: 'duplicado' };
        throw error;
      }
    },
    async desactivar(actorId, id) {
      return transaction(pool, async client => {
        await actor(client, actorId);
        // Rechazar administradores antes de tomar un bloqueo de destino evita
        // que dos solicitudes cruzadas de baja retengan el actor de la otra.
        const destino = (await client.query('SELECT rol FROM usuarios WHERE id = $1', [id])).rows[0];
        if (!destino) return { error: 'no_encontrado' };
        if (destino.rol !== 'muni') return { error: 'administrador' };
        const user = (await client.query("SELECT id, rol, activo FROM usuarios WHERE id = $1 AND rol = 'muni' FOR UPDATE", [id])).rows[0];
        if (!user) return { error: 'administrador' };
        if (user.activo) {
          await client.query('UPDATE usuarios SET activo = false WHERE id = $1', [id]);
          await audit('funcionario_desactivado', { usuarioId: actorId, objetivoUsuarioId: id }, client);
        }
        // Repetir la revocación es seguro y limpia incluso desafíos previos.
        await client.query('DELETE FROM sesiones WHERE usuario_id = $1', [id]);
        await client.query('DELETE FROM desafios_mfa WHERE usuario_id = $1', [id]);
        return { usuario: await obtener(client, id) };
      });
    },
    async auditoria(actorId, filtros) {
      return transaction(pool, async client => {
        await actor(client, actorId);
        await audit('consulta_auditoria', { usuarioId: actorId }, client);
        const { rows } = await client.query(`SELECT *, to_char(ocurrido_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_fecha
          FROM admin_auditoria($1::uuid,$2::text,$3::text,
          ($4::date::timestamp AT TIME ZONE 'America/Santiago'),
          (($5::date + 1)::timestamp AT TIME ZONE 'America/Santiago'),$6::text,$7::timestamptz,$8::uuid)`,
        [actorId, filtros.evento, filtros.resultado, filtros.desde, filtros.hasta, filtros.usuario, filtros.antesFecha, filtros.antesId]);
        return { eventos: rows.slice(0, 50).map(row => ({ id: row.id, creadoEn: row.ocurrido_en.toISOString(),
          evento: row.evento, resultado: row.resultado, usuario: row.usuario || null,
          usuarioObjetivo: row.usuario_objetivo || null, reporteFolio: row.reporte_folio || null })),
        siguiente: rows.length > 50 ? cursorCodificar(rows[49]) : null };
      });
    }
  };
}
module.exports = { createAdminModel };
