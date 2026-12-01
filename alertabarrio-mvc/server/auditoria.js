'use strict';

const { performance } = require('node:perf_hooks');

const eventos = new Set([
  'login', 'mfa', 'mfa_activada', 'logout', 'acceso_denegado',
  'listado_reportes', 'lectura_reporte', 'gestion_reporte',
  'funcionario_creado', 'funcionario_desactivado', 'listado_usuarios', 'consulta_auditoria'
]);
const resultados = new Set(['permitido', 'rechazado', 'limitado']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const folio = /^AB-[A-Z0-9-]{1,40}$/i;

function preparar(evento, meta = {}) {
  if (!eventos.has(evento) || !meta || typeof meta !== 'object' || Array.isArray(meta) ||
    Object.keys(meta).some(key => !['usuarioId', 'objetivoUsuarioId', 'reporteFolio', 'resultado'].includes(key))) {
    throw new TypeError('El evento de auditoría no es válido.');
  }
  const { usuarioId = null, objetivoUsuarioId = null, reporteFolio = null, resultado = 'permitido' } = meta;
  if (!resultados.has(resultado) || (usuarioId !== null && (typeof usuarioId !== 'string' || !uuid.test(usuarioId))) ||
    (objetivoUsuarioId !== null && (typeof objetivoUsuarioId !== 'string' || !uuid.test(objetivoUsuarioId))) ||
    (reporteFolio !== null && (typeof reporteFolio !== 'string' || !folio.test(reporteFolio)))) {
    throw new TypeError('Los metadatos de auditoría no son válidos.');
  }
  return [evento, usuarioId, reporteFolio, resultado, objetivoUsuarioId];
}

function createAudit(db, {
  now = () => performance.now(), maxBestEffort = 60, maxActive = 32,
  warn = () => console.error('No se pudo guardar un evento de seguridad.')
} = {}) {
  if (!db || typeof db.query !== 'function' || !Number.isInteger(maxBestEffort) ||
    maxBestEffort < 1 || maxBestEffort > 1000 || !Number.isInteger(maxActive) || maxActive < 1 || maxActive > 100) {
    throw new TypeError('La configuración de auditoría no es válida.');
  }
  let active = 0, attempts = 0, until = -Infinity, nextWarning = -Infinity;
  const unavailable = () => Object.assign(new Error('La auditoría de seguridad no está disponible.'), {
    code: 'AUDIT_UNAVAILABLE', status: 503
  });

  async function batch(entries, executor = db) {
    if (!Array.isArray(entries) || entries.length > 201) throw new TypeError('El lote de auditoría no es válido.');
    const rows = entries.map(entry => preparar(entry.evento, entry.meta));
    if (!rows.length) return;
    if (!executor || typeof executor.query !== 'function') throw new TypeError('El destino de auditoría no es válido.');
    if (active >= maxActive) throw unavailable();
    // Mantener la forma anterior de los eventos existentes y añadir el objetivo
    // solo cuando una acción administrativa necesita identificar otra cuenta.
    const conObjetivo = rows.some(row => row[4] !== null);
    const width = conObjetivo ? 5 : 4;
    const parameters = rows.flatMap(row => row.slice(0, width));
    const values = rows.map((_, i) => '(' + Array.from({ length: width }, (__, n) => '$' + (width * i + n + 1)).join(', ') + ')').join(', ');
    active++;
    try {
      // No se copian cuerpos HTTP, direcciones, criterios de búsqueda, contraseñas
      // ni identificadores de sesión. La fecha e ID los genera PostgreSQL.
      await executor.query(
        'INSERT INTO eventos_seguridad (evento, usuario_id, reporte_folio, resultado' + (conObjetivo ? ', objetivo_usuario_id' : '') + ') VALUES ' + values,
        parameters);
    } catch {
      throw unavailable();
    } finally {
      active--;
    }
  }
  const audit = (evento, meta, executor) => batch([{ evento, meta }], executor);
  audit.batch = batch;
  audit.bestEffort = async (evento, meta) => {
    const time = now();
    if (time >= until) { attempts = 0; until = time + 60000; }
    if (attempts >= maxBestEffort || active >= maxActive) return false;
    attempts++;
    try {
      await audit(evento, meta);
      return true;
    } catch {
      // Los fallos anónimos se limitan y no pueden amplificar el acceso a la base.
      // El aviso carece de excepción, credenciales o datos de la solicitud.
      if (time >= nextWarning) {
        nextWarning = time + 60000;
        try { warn(); } catch { /* La revocación o el rechazo no dependen de la consola. */ }
      }
      return false;
    }
  };
  return audit;
}

module.exports = { createAudit };
