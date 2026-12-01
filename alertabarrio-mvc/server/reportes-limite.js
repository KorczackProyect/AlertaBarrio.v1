'use strict';

const { createHmac, randomBytes } = require('node:crypto');
const { isIP } = require('node:net');
const { performance } = require('node:perf_hooks');
const ipaddr = require('ipaddr.js');

const defaults = { perOrigin: 5, global: 30, windowMs: 60000 };
const maxWindowMs = 3600000;
const maxCapacity = 10000;

function source(address) {
  if (typeof address !== 'string' || !isIP(address)) return 'desconocido';
  const ip = ipaddr.process(address);
  return ip.kind() === 'ipv6' ? 'ipv6:' + ip.parts.slice(0, 4).join(':') : 'ipv4:' + ip.toString();
}

function validateWindow(limit) {
  if (!limit || !Number.isInteger(limit.capacity) || limit.capacity < 1 || limit.capacity > maxCapacity ||
    !Number.isInteger(limit.windowMs) || limit.windowMs < 1000 || limit.windowMs > maxWindowMs) {
    throw new TypeError('El límite de reportes necesita entre 1 y 10000 envíos y una ventana entre 1 y 3600 segundos.');
  }
}

function fromEnvironment(env) {
  const count = (name, fallback, max) => {
    const value = env[name];
    if (value === undefined || value === '') return fallback;
    if (!/^[1-9][0-9]*$/.test(value) || Number(value) > max) {
      throw new Error(name + ' debe ser un entero entre 1 y ' + max + '.');
    }
    return Number(value);
  };
  const windowMs = count('REPORT_LIMIT_WINDOW_SECONDS', defaults.windowMs / 1000, maxWindowMs / 1000) * 1000;
  return {
    perOrigin: { capacity: count('REPORT_LIMIT_IP', defaults.perOrigin, maxCapacity), windowMs },
    global: { capacity: count('REPORT_LIMIT_TOTAL', defaults.global, maxCapacity), windowMs }
  };
}

function purge(timestamps, cutoff) {
  let i = 0;
  while (i < timestamps.length && timestamps[i] <= cutoff) ++i;
  if (i) timestamps.splice(0, i);
}

function createReportLimit({
  perOrigin = { capacity: defaults.perOrigin, windowMs: defaults.windowMs },
  global = { capacity: defaults.global, windowMs: defaults.windowMs },
  now = () => performance.now(),
  maxOrigins = 4096
} = {}) {
  validateWindow(perOrigin);
  validateWindow(global);
  if (!Number.isInteger(maxOrigins) || maxOrigins < 1 || maxOrigins > 10000) {
    throw new TypeError('La capacidad de orígenes del limitador no es válida.');
  }
  // Las direcciones nunca se guardan: solo se conserva en memoria una clave temporal,
  // derivada con un secreto nuevo por instancia, y los tiempos de los envíos admitidos.
  const secret = randomBytes(32);
  const origins = new Map();
  const total = [];
  let nextCleanupAt = -Infinity;
  return address => {
    const t = now();
    const cutoff = t - perOrigin.windowMs;
    if (t >= nextCleanupAt) {
      for (const [key, times] of origins) {
        if (times.at(-1) <= cutoff) origins.delete(key);
      }
      nextCleanupAt = t + Math.min(perOrigin.windowMs, 60000);
    }
    purge(total, t - global.windowMs);
    const key = createHmac('sha256', secret).update(source(address)).digest('hex');
    const times = origins.get(key) || [];
    purge(times, cutoff);

    let waitMs = 0;
    if (total.length >= global.capacity) waitMs = total[0] + global.windowMs - t;
    if (times.length >= perOrigin.capacity) waitMs = Math.max(waitMs, times[0] + perOrigin.windowMs - t);
    if (waitMs > 0) return Math.ceil(waitMs / 1000);
    if (!origins.has(key) && origins.size >= maxOrigins) {
      return Math.max(1, Math.ceil((nextCleanupAt - t) / 1000));
    }

    origins.set(key, times);
    // Se reservan ambos cupos sin esperar a la base y los rechazos no los consumen.
    times.push(t);
    total.push(t);
    return 0;
  };
}

module.exports = { createReportLimit, fromEnvironment };
