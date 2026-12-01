'use strict';

const { createHmac, randomBytes } = require('node:crypto');
const ipaddr = require('ipaddr.js');
const { isIP } = require('node:net');

function createLoginLimiter({ perIp = 12, perAccount = 6, windowMs = 15 * 60000, now = Date.now, maxEntries = 10000 } = {}) {
  if (![perIp, perAccount, windowMs, maxEntries].every(Number.isSafeInteger) ||
    perIp < 1 || perAccount < 1 || perIp > 1000 || perAccount > 1000 ||
    windowMs < 1000 || windowMs > 86400000 || maxEntries < 2 || maxEntries > 100000) {
    throw new TypeError('Configuración del límite de acceso inválida.');
  }
  const secret = randomBytes(32);
  const entries = new Map();
  let nextCleanup = -Infinity;
  const key = value => createHmac('sha256', secret).update(value).digest('hex');
  function address(ip) {
    if (typeof ip !== 'string' || !isIP(ip)) return 'desconocido';
    const parsed = ipaddr.process(ip);
    return parsed.kind() === 'ipv6' ? parsed.parts.slice(0, 4).join(':') : parsed.toString();
  }
  return (ip, username) => {
    const time = now(), cutoff = time - windowMs;
    if (time >= nextCleanup) {
      for (const [entry, times] of entries) if (times.at(-1) <= cutoff) entries.delete(entry);
      nextCleanup = time + Math.min(60000, windowMs);
    }
    const pairs = [[key('ip:' + address(ip)), perIp], [key('cuenta:' + (username || 'formato-invalido')), perAccount]];
    const buckets = pairs.map(([id, max]) => {
      const times = entries.get(id) || [];
      while (times.length && times[0] <= cutoff) times.shift();
      return { id, times, max };
    });
    let wait = 0;
    for (const bucket of buckets) {
      if (bucket.times.length >= bucket.max) wait = Math.max(wait, bucket.times[0] + windowMs - time);
    }
    if (wait > 0) return Math.ceil(wait / 1000);
    const missing = buckets.filter(bucket => !entries.has(bucket.id)).length;
    if (entries.size + missing > maxEntries) return Math.max(1, Math.ceil((nextCleanup - time) / 1000));
    for (const bucket of buckets) { bucket.times.push(time); entries.set(bucket.id, bucket.times); }
    return 0;
  };
}

module.exports = { createLoginLimiter };
