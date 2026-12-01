'use strict';

const { createHash } = require('node:crypto');
const { validarManifiesto } = require('./evidencias-validacion');
const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const objeto = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const texto = (value, max) => typeof value === 'string' && value.length <= max && !value.includes('\0')
  ? value.trim() : null;

function validarEnvio(body, clave) {
  if (!objeto(body) || Object.keys(body).some(key => !['tipo', 'direccion', 'observacion', 'ubicacion', 'evidencias'].includes(key))) {
    return { error: 'Los campos del reporte no son válidos.' };
  }
  if (clave !== undefined && (typeof clave !== 'string' || !uuidV4.test(clave))) {
    return { error: 'La identificación del envío no es válida.' };
  }
  const manifiesto = validarManifiesto(body.evidencias);
  if (manifiesto.error) return manifiesto;
  if (manifiesto.evidencias.length && !clave) return { error: 'Los adjuntos necesitan una identificación de envío válida.' };
  const tipo = texto(body.tipo, 40);
  const direccion = Object.hasOwn(body, 'direccion') ? texto(body.direccion, 300) : '';
  const observacion = Object.hasOwn(body, 'observacion') ? texto(body.observacion, 2000) : '';
  let ubicacion = null;
  if (Object.hasOwn(body, 'ubicacion')) {
    const gps = body.ubicacion;
    if (!objeto(gps) || Object.keys(gps).length !== 3 ||
      !['latitud', 'longitud', 'precisionMetros'].every(key => Object.hasOwn(gps, key)) ||
      ![gps.latitud, gps.longitud, gps.precisionMetros].every(value => typeof value === 'number' && Number.isFinite(value)) ||
      gps.latitud < -90 || gps.latitud > 90 || gps.longitud < -180 || gps.longitud > 180 ||
      gps.precisionMetros <= 0 || gps.precisionMetros > 100000) {
      return { error: 'La ubicación debe incluir coordenadas válidas y una precisión mayor que cero, de hasta 100.000 metros.' };
    }
    ubicacion = { latitud: gps.latitud, longitud: gps.longitud, precisionMetros: gps.precisionMetros };
  }
  if (!tipo || direccion === null || observacion === null || (!direccion && !ubicacion)) {
    return { error: 'Indica el tipo y una dirección o ubicación válida; la observación admite hasta 2000 caracteres.' };
  }
  return { datos: { tipo, direccion, observacion, ubicacion, claveEnvio: clave?.toLowerCase() || null,
    evidencias: manifiesto.evidencias } };
}

function hashesEnvio(pilotCode, { tipo, direccion, observacion, ubicacion, claveEnvio, evidencias = [] }) {
  if (!claveEnvio) return { claveHash: null, huella: null };
  if (!uuidV4.test(claveEnvio)) throw new TypeError('Identificación de envío inválida.');
  const hash = value => createHash('sha256').update(value).digest('hex');
  const contenido = [pilotCode, tipo, direccion, observacion || '', ubicacion || null];
  // Los envíos de Android v0.2 deben poder repetir exactamente su huella anterior.
  if (evidencias.length) contenido.push(evidencias);
  return {
    claveHash: hash(claveEnvio.toLowerCase()),
    huella: hash(JSON.stringify(contenido))
  };
}

module.exports = { validarEnvio, hashesEnvio };
