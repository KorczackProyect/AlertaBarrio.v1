'use strict';

const { MAX_ARCHIVO_BYTES } = require('./evidencias-validacion');
const { createHmac, randomBytes } = require('node:crypto');
const { isIP } = require('node:net');
const ipaddr = require('ipaddr.js');

// Dos buffers de como máximo 10 MiB y una subida por envío. Los cupos se aplican
// antes de reservar memoria; los mapas tienen tamaño máximo y vencimiento.
function createUploadGate({ now = Date.now, maxActivas = 2, maxIps = 10000 } = {}) {
  const ips = new Map(), claves = new Set();
  const secreto = randomBytes(32);
  let activas = 0;
  return function entrar(ip, clave, bytes) {
    if (typeof ip === 'string' && isIP(ip)) {
      const address = ipaddr.process(ip);
      ip = address.kind() === 'ipv6' ? address.parts.slice(0, 4).join(':') : address.toString();
    } else ip = 'desconocido';
    ip = createHmac('sha256', secreto).update(ip).digest('hex');
    const fecha = now();
    for (const [id, cupo] of ips) if (fecha - cupo.desde >= 3600000) ips.delete(id);
    if (!ips.has(ip)) {
      if (ips.size >= maxIps) return { status: 503 };
      ips.set(ip, { desde: fecha, minuto: fecha, intentos: 0, bytes: 0 });
    }
    const cupo = ips.get(ip);
    if (fecha - cupo.minuto >= 60000) { cupo.minuto = fecha; cupo.intentos = 0; }
    if (cupo.intentos >= 30 || cupo.bytes + bytes > 100 * 1024 * 1024) return { status: 429 };
    cupo.intentos++;
    if (activas >= maxActivas || claves.has(clave)) return { status: 503 };
    cupo.bytes += bytes;
    activas++; claves.add(clave);
    let liberado = false;
    return { liberar() { if (!liberado) { liberado = true; activas--; claves.delete(clave); } } };
  };
}

function createDownloadGate({ now = Date.now, maxActivas = 4, maxUsuarios = 10000,
  porUsuario = 2, porMinuto = 30, bytesPorHora = 100 * 1024 * 1024 } = {}) {
  const usuarios = new Map();
  let activas = 0;
  return function entrar(usuario, bytes) {
    const fecha = now();
    for (const [id, cupo] of usuarios) if (!cupo.activas && fecha - cupo.desde >= 3600000) usuarios.delete(id);
    if (!usuarios.has(usuario)) {
      if (usuarios.size >= maxUsuarios) return { status: 503 };
      usuarios.set(usuario, { desde: fecha, minuto: fecha, intentos: 0, bytes: 0, activas: 0 });
    }
    const cupo = usuarios.get(usuario);
    if (fecha - cupo.desde >= 3600000) { cupo.desde = fecha; cupo.bytes = 0; }
    if (fecha - cupo.minuto >= 60000) { cupo.minuto = fecha; cupo.intentos = 0; }
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_ARCHIVO_BYTES) return { status: 503 };
    if (cupo.intentos >= porMinuto || cupo.bytes + bytes > bytesPorHora) return { status: 429 };
    if (activas >= maxActivas || cupo.activas >= porUsuario) return { status: 503 };
    cupo.intentos++; cupo.bytes += bytes; cupo.activas++; activas++;
    let liberado = false;
    return { liberar() { if (!liberado) { liberado = true; cupo.activas--; activas--; } } };
  };
}

function recibirBinario(req, esperado, { plazoMs = 60000, inactividadMs = 15000 } = {}) {
  if (!Number.isSafeInteger(esperado) || esperado < 1 || esperado > MAX_ARCHIVO_BYTES) return Promise.reject(Object.assign(new Error('Límite de archivo.'), { status: 413 }));
  if (req.destroyed || req.aborted) return Promise.reject(Object.assign(new Error('Subida interrumpida.'), { status: 400 }));
  return new Promise((resolve, reject) => {
    const contenido = Buffer.alloc(esperado);
    let cantidad = 0, finalizado = false, inactividad;
    const plazo = setTimeout(() => terminar(Object.assign(new Error('Tiempo de subida.'), { status: 408 })), plazoMs);
    plazo.unref?.();
    const reiniciar = () => {
      clearTimeout(inactividad);
      inactividad = setTimeout(() => terminar(Object.assign(new Error('Subida interrumpida.'), { status: 408 })), inactividadMs);
      inactividad.unref?.();
    };
    const limpiar = () => {
      clearTimeout(plazo); clearTimeout(inactividad);
      req.off('data', datos); req.off('end', fin); req.off('error', error); req.off('aborted', abortado);
    };
    const terminar = fallo => {
      if (finalizado) return;
      finalizado = true; limpiar();
      if (fallo) { req.pause(); reject(fallo); } else resolve(contenido);
    };
    const datos = chunk => {
      if (!Buffer.isBuffer(chunk) || cantidad + chunk.length > esperado) return terminar(Object.assign(new Error('Límite de archivo.'), { status: 413 }));
      chunk.copy(contenido, cantidad); cantidad += chunk.length; reiniciar();
    };
    const fin = () => terminar(cantidad === esperado ? null : Object.assign(new Error('Archivo incompleto.'), { status: 422 }));
    const error = () => terminar(Object.assign(new Error('Subida interrumpida.'), { status: 400 }));
    const abortado = error;
    req.on('data', datos); req.once('end', fin); req.once('error', error); req.once('aborted', abortado);
    reiniciar();
  });
}

module.exports = { createUploadGate, createDownloadGate, recibirBinario };
