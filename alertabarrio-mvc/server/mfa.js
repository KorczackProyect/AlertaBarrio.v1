'use strict';

const { createHmac, createHash, randomBytes, timingSafeEqual, createCipheriv, createDecipheriv } = require('node:crypto');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function validateKey(key) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key)) {
    throw new TypeError('Configura MFA_ENCRYPTION_KEY con una clave aleatoria de 32 bytes en hexadecimal.');
  }
  return Buffer.from(key, 'hex');
}

function base32Encode(buffer) {
  let bits = 0, value = 0, result = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { bits -= 5; result += alphabet[(value >>> bits) & 31]; }
  }
  if (bits) result += alphabet[(value << (5 - bits)) & 31];
  return result;
}

function decode(secret) {
  if (typeof secret !== 'string' || !/^[A-Z2-7]{16,128}$/.test(secret)) throw new TypeError('Secreto TOTP inválido.');
  let bits = 0, value = 0;
  const bytes = [];
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  return Buffer.from(bytes);
}

function codeForStep(secret, step, digits) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % (10 ** digits)).padStart(digits, '0');
}

function totp(secret, timeMs = Date.now(), { digits = 6 } = {}) {
  if (![6, 8].includes(digits) || !Number.isFinite(timeMs) || timeMs < 0) throw new TypeError('Parámetro TOTP inválido.');
  return codeForStep(secret, Math.floor(timeMs / 30000), digits);
}

function verifyTotp(secret, code, { now = Date.now(), lastStep = -1 } = {}) {
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code) || !Number.isFinite(now) || now < 0) return null;
  const current = Math.floor(now / 30000);
  let match = null;
  for (const step of [current - 1, current, current + 1]) {
    if (step < 0) continue;
    const equal = timingSafeEqual(Buffer.from(codeForStep(secret, step, 6)), Buffer.from(code));
    if (equal && step > Number(lastStep)) match = step;
  }
  return match;
}

function encryptSecret(secret, userId, keyHex) {
  decode(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', validateKey(keyHex), iv);
  cipher.setAAD(Buffer.from('alertabarrio-mfa-v1:' + userId));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join('.');
}

function decryptSecret(value, userId, keyHex) {
  const key = validateKey(keyHex);
  if (typeof value !== 'string' || !/^v1\.[a-f0-9]{24}\.[a-f0-9]{32}\.[a-f0-9]{32,256}$/.test(value)) {
    throw new Error('No se pudo leer la configuración del segundo factor.');
  }
  const [, iv, tag, encrypted] = value.split('.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
  decipher.setAAD(Buffer.from('alertabarrio-mfa-v1:' + userId));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  const secret = Buffer.concat([decipher.update(Buffer.from(encrypted, 'hex')), decipher.final()]).toString('utf8');
  decode(secret);
  return secret;
}

function hashRecoveryCode(code, userId) {
  if (typeof code !== 'string' || code.length > 64) return null;
  const normalized = code.trim().replace(/-/g, '').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalized)) return null;
  return createHash('sha256').update(userId + ':' + normalized).digest('hex');
}

function createRecoveryCodes(userId) {
  const codigos = Array.from({ length: 10 }, () => randomBytes(16).toString('hex').match(/.{8}/g).join('-'));
  return { codigos, hashes: codigos.map(code => hashRecoveryCode(code, userId)) };
}

module.exports = { validateKey, base32Encode, totp, verifyTotp, encryptSecret, decryptSecret, createRecoveryCodes, hashRecoveryCode };
