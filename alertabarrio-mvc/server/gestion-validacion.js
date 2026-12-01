'use strict';

const { createHash } = require('node:crypto');
const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const claveValida = clave => typeof clave === 'string' && uuidV4.test(clave);
const sectorValido = valor => typeof valor === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(valor);
const hash = valor => createHash('sha256').update(valor).digest('hex');
const normalizar = valor => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function hashesGestion(folio, { estado, nota, sectorId, motivo, claveGestion }) {
  if (!claveGestion) return { claveHash: null, huella: null };
  if (!claveValida(claveGestion)) throw new TypeError('Identificación de gestión inválida.');
  const contenido = [folio, estado || '', nota || ''];
  // Conserva la huella de las operaciones pendientes de versiones anteriores.
  if (sectorId !== undefined || motivo) contenido.push({ sectorId, motivo: motivo || '' });
  return {
    claveHash: hash(claveGestion.toLowerCase()),
    huella: hash(JSON.stringify(contenido))
  };
}

function validarConsulta(query) {
  if (!query || Object.keys(query).some(nombre => !['offset', 'tipo', 'estado', 'busqueda', 'sector', 'orden'].includes(nombre))) {
    return { error: 'Los filtros solicitados no son válidos.' };
  }
  const filtros = {};
  if (query.sector !== undefined) {
    if (query.sector !== 'sin-sector' && !sectorValido(query.sector)) return { error: 'El filtro de sector no es válido.' };
    filtros.sector = query.sector.toLowerCase();
  }
  if (query.orden !== undefined) {
    if (query.orden !== 'nuevos-antiguos') return { error: 'El orden de la bandeja no es válido.' };
    filtros.orden = query.orden;
  }
  for (const [campo, maximo] of [['tipo', 40], ['estado', 40], ['busqueda', 200]]) {
    const valor = query[campo] === undefined ? '' : query[campo];
    if (typeof valor !== 'string' || valor.length > maximo || /[\x00-\x1f\x7f]/.test(valor)) {
      return { error: 'Los filtros solicitados no son válidos.' };
    }
    filtros[campo] = valor.trim();
  }
  if (query.offset !== undefined && (typeof query.offset !== 'string' || !/^(0|[1-9][0-9]{0,7})$/.test(query.offset))) {
    return { error: 'La página solicitada no es válida.' };
  }
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isSafeInteger(offset) || offset > 10000000) return { error: 'La página solicitada no es válida.' };
  return { datos: { offset, filtros } };
}

function patronBusqueda(valor) {
  return '%' + normalizar(valor).replace(/[!%_]/g, '!$&') + '%';
}

module.exports = { claveValida, sectorValido, hashesGestion, validarConsulta, patronBusqueda };
