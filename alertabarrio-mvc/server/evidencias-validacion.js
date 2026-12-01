'use strict';

const { createHash } = require('node:crypto');
const MAX_ARCHIVOS = 5;
const MAX_ARCHIVO_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const TIPOS_MIME = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
  'video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/amr']);
const EXTENSIONES = Object.freeze({ 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'],
  'image/heic': ['heic'], 'image/heif': ['heif'], 'video/mp4': ['mp4', 'm4v'], 'video/webm': ['webm'],
  'audio/mpeg': ['mp3'], 'audio/mp4': ['m4a', 'mp4'], 'audio/ogg': ['ogg', 'oga', 'opus'], 'audio/wav': ['wav'], 'audio/amr': ['amr'] });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const claveHash = clave => typeof clave === 'string' && UUID_V4.test(clave) ? sha256(clave.toLowerCase()) : null;
const nombreValido = nombre => typeof nombre === 'string' && nombre.length >= 1 && nombre.length <= 180 &&
  nombre === nombre.trim() && nombre !== '.' && nombre !== '..' &&
  !/[\x00-\x1f\x7f-\x9f/\\<>:"|?*\u202a-\u202e\u2066-\u2069]/u.test(nombre) && !/[. ]$/.test(nombre);

function validarManifiesto(value) {
  if (value === undefined) return { evidencias: [] };
  if (!Array.isArray(value) || value.length > MAX_ARCHIVOS) return { error: 'Adjunta hasta cinco archivos.' };
  const evidencias = [], ids = new Set();
  let total = 0;
  const campos = ['idCliente', 'nombre', 'tipoMime', 'tamanoBytes', 'sha256'];
  for (const archivo of value) {
    if (!archivo || typeof archivo !== 'object' || Array.isArray(archivo) ||
      Object.keys(archivo).length !== campos.length || !campos.every(c => Object.hasOwn(archivo, c)) ||
      !UUID_V4.test(archivo.idCliente || '') || typeof archivo.idCliente !== 'string' ||
      !nombreValido(archivo.nombre) || !TIPOS_MIME.includes(archivo.tipoMime) ||
      archivo.nombre.lastIndexOf('.') < 1 ||
      !EXTENSIONES[archivo.tipoMime].includes(archivo.nombre.split('.').at(-1).toLowerCase()) ||
      !Number.isSafeInteger(archivo.tamanoBytes) || archivo.tamanoBytes <= 0 || archivo.tamanoBytes > MAX_ARCHIVO_BYTES ||
      typeof archivo.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(archivo.sha256)) {
      return { error: 'Los adjuntos deben ser fotos, videos o audios válidos, de hasta 10 MiB cada uno.' };
    }
    const idCliente = archivo.idCliente.toLowerCase();
    if (ids.has(idCliente)) return { error: 'Hay una identificación de adjunto repetida.' };
    ids.add(idCliente);
    total += archivo.tamanoBytes;
    if (total > MAX_TOTAL_BYTES) return { error: 'Los adjuntos no pueden superar 25 MiB en total.' };
    // Propiedades en orden estable, sin conservar campos del objeto de entrada.
    evidencias.push({ idCliente, nombre: archivo.nombre, tipoMime: archivo.tipoMime,
      tamanoBytes: archivo.tamanoBytes, sha256: archivo.sha256 });
  }
  return { evidencias };
}

function mimeCoincide(bytes, mime) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 6) return false;
  const starts = value => bytes.subarray(0, value.length).equals(Buffer.from(value));
  if (mime === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === 'image/png') return starts([137, 80, 78, 71, 13, 10, 26, 10]);
  if (mime === 'image/webp') return bytes.length >= 16 && starts('RIFF') && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (mime === 'audio/wav') return bytes.length >= 16 && starts('RIFF') && bytes.toString('ascii', 8, 12) === 'WAVE';
  if (mime === 'audio/ogg') return bytes.length >= 27 && starts('OggS') && bytes[4] === 0;
  if (mime === 'audio/amr') return starts('#!AMR\n') || starts('#!AMR-WB\n');
  if (mime === 'audio/mpeg') return starts('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224 &&
    (bytes[1] & 24) !== 8 && (bytes[1] & 6) !== 0 && (bytes[2] & 240) !== 240 && (bytes[2] & 240) !== 0);
  if (mime === 'video/webm') {
    // Un EBML cualquiera (p. ej. Matroska) no basta: se exige el DocType webm.
    return starts([26, 69, 223, 163]) && bytes.subarray(4, Math.min(bytes.length, 4096)).includes(Buffer.from([66, 130, 132, 119, 101, 98, 109]));
  }
  if (!['video/mp4', 'audio/mp4', 'image/heic', 'image/heif'].includes(mime) || bytes.length < 16 ||
    bytes.toString('ascii', 4, 8) !== 'ftyp') return false;
  const boxSize = bytes.readUInt32BE(0);
  if (boxSize < 16 || boxSize > bytes.length || boxSize > 4096 || boxSize % 4) return false;
  const brands = [bytes.toString('ascii', 8, 12)];
  for (let offset = 16; offset < boxSize; offset += 4) brands.push(bytes.toString('ascii', offset, offset + 4));
  const heic = ['heic', 'heix', 'hevc', 'hevx'];
  const heif = ['mif1', 'msf1'];
  if (brands.some(b => ['avif', 'avis'].includes(b))) return false;
  if (mime === 'image/heic') return brands.some(b => heic.includes(b));
  if (mime === 'image/heif') return brands.some(b => [...heic, ...heif].includes(b));
  if (brands.some(b => [...heic, ...heif, 'avif', 'avis'].includes(b))) return false;
  return brands.some(b => ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash',
    'M4V ', 'M4A ', 'M4B ', 'M4P ', 'MSNV'].includes(b));
}

function validarContenido(bytes, archivo) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== Number(archivo.tamano_bytes ?? archivo.tamanoBytes)) return false;
  return sha256(bytes) === archivo.sha256 && mimeCoincide(bytes, archivo.tipo_mime ?? archivo.tipoMime);
}

function disposicionDescarga(nombre) {
  const ascii = nombre.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const utf8 = encodeURIComponent(nombre).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + utf8;
}

module.exports = { MAX_ARCHIVOS, MAX_ARCHIVO_BYTES, MAX_TOTAL_BYTES, UUID_V4, TIPOS_MIME,
  nombreValido, validarManifiesto, mimeCoincide, validarContenido, sha256, claveHash, disposicionDescarga };
