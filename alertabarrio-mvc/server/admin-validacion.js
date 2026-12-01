'use strict';

const { normalizeUsername } = require('./auth');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const eventos = Object.freeze(['login', 'mfa', 'mfa_activada', 'logout', 'acceso_denegado',
  'listado_reportes', 'lectura_reporte', 'gestion_reporte', 'funcionario_creado',
  'funcionario_desactivado', 'listado_usuarios', 'consulta_auditoria']);
const resultados = ['permitido', 'rechazado', 'limitado'];
const objeto = value => value && typeof value === 'object' && !Array.isArray(value);
const exacto = (value, campos) => objeto(value) && Object.keys(value).length === campos.length && campos.every(c => Object.hasOwn(value, c));
const error = mensaje => ({ error: mensaje });

function alta(body) {
  if (!exacto(body, ['usuario', 'municipalidadId', 'password'])) return error('Los datos del funcionario no son válidos.');
  const usuario = normalizeUsername(body.usuario);
  if (!usuario || typeof body.municipalidadId !== 'string' || !uuid.test(body.municipalidadId)) return error('Indica un usuario válido y una municipalidad.');
  if (typeof body.password !== 'string' || Array.from(body.password).length < 14 || Buffer.byteLength(body.password) > 256 || /[\x00-\x1f\x7f]/.test(body.password)) {
    return error('La contraseña inicial debe tener al menos 14 caracteres y hasta 256 bytes, sin caracteres de control.');
  }
  return { datos: { usuario, municipalidadId: body.municipalidadId.toLowerCase(), password: body.password } };
}
function baja(id, body) {
  return typeof id === 'string' && uuid.test(id) && exacto(body, ['activo']) && body.activo === false
    ? { datos: { id: id.toLowerCase() } } : error('Solo se admite desactivar una cuenta municipal válida.');
}
function usuarios(query) {
  if (!objeto(query) || Object.keys(query).some(c => !['busqueda', 'estado', 'offset', 'usuario'].includes(c))) return error('Los filtros de funcionarios no son válidos.');
  const busqueda = query.busqueda ?? '', estado = query.estado || 'todos', offset = query.offset ?? '0';
  const usuario = query.usuario === undefined ? null : normalizeUsername(query.usuario);
  if (typeof busqueda !== 'string' || busqueda.length > 100 || /[\x00-\x1f\x7f]/.test(busqueda) ||
      !['todos', 'activos', 'inactivos'].includes(estado) || typeof offset !== 'string' || !/^(0|[1-9][0-9]{0,6})$/.test(offset) ||
      (query.usuario !== undefined && usuario === null)) return error('Los filtros de funcionarios no son válidos.');
  return { datos: { busqueda: busqueda.trim(), estado, offset: Number(offset), usuario } };
}
function fecha(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const parsed = new Date(valor + 'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === valor && valor >= '2000-01-01' && valor <= '2199-12-31';
}
function cursorCodificar(row) {
  return Buffer.from(JSON.stringify({ fecha: row.cursor_fecha, id: row.id })).toString('base64url');
}
function auditoria(query) {
  if (!objeto(query) || Object.keys(query).some(c => !['evento', 'resultado', 'usuario', 'desde', 'hasta', 'antes'].includes(c))) return error('Los filtros de auditoría no son válidos.');
  const filtros = {};
  for (const campo of ['evento', 'resultado', 'usuario', 'desde', 'hasta']) {
    const valor = query[campo] ?? '';
    if (typeof valor !== 'string' || valor.length > 100 || /[\x00-\x1f\x7f]/.test(valor)) return error('Los filtros de auditoría no son válidos.');
    filtros[campo] = valor.trim() || null;
  }
  if ((filtros.evento && !eventos.includes(filtros.evento)) || (filtros.resultado && !resultados.includes(filtros.resultado)) ||
      (filtros.usuario && !normalizeUsername(filtros.usuario)) || (filtros.desde && !fecha(filtros.desde)) ||
      (filtros.hasta && !fecha(filtros.hasta)) || (filtros.desde && filtros.hasta && filtros.desde > filtros.hasta)) return error('Indica filtros y un rango de fechas válidos.');
  if (filtros.usuario) filtros.usuario = normalizeUsername(filtros.usuario);
  filtros.antesFecha = null; filtros.antesId = null;
  if (query.antes !== undefined) {
    if (typeof query.antes !== 'string' || query.antes.length > 220 || !/^[A-Za-z0-9_-]+$/.test(query.antes)) return error('La página de auditoría no es válida.');
    try {
      const cursor = JSON.parse(Buffer.from(query.antes, 'base64url').toString('utf8'));
      if (!exacto(cursor, ['fecha', 'id']) || typeof cursor.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.fecha) || Number(cursor.fecha.slice(0,4)) < 1 ||
          !Number.isFinite(Date.parse(cursor.fecha)) || new Date(cursor.fecha).toISOString().slice(0,23) !== cursor.fecha.slice(0,23) || typeof cursor.id !== 'string' || !uuid.test(cursor.id)) return error('La página de auditoría no es válida.');
      filtros.antesFecha = cursor.fecha; filtros.antesId = cursor.id.toLowerCase();
    } catch { return error('La página de auditoría no es válida.'); }
  }
  return { datos: filtros };
}
module.exports = { alta, baja, usuarios, auditoria, cursorCodificar, uuid, eventos };
