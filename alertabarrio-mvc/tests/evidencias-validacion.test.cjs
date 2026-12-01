'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { PassThrough } = require('node:stream');
const { validarManifiesto, mimeCoincide, validarContenido, sha256, disposicionDescarga,
  MAX_ARCHIVO_BYTES, MAX_TOTAL_BYTES } = require('../server/evidencias-validacion');
const { validarEnvio, hashesEnvio } = require('../server/envios-validacion');
const { createUploadGate, createDownloadGate, recibirBinario } = require('../server/evidencias-subida');
const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
const archivo = () => ({ idCliente: randomUUID(), nombre: 'Foto de prueba.png', tipoMime: 'image/png', tamanoBytes: png.length, sha256: sha256(png) });
const mp4 = brands => { const b = Buffer.alloc(12 + 4 * brands.length); b.writeUInt32BE(b.length); b.write('ftyp', 4); b.write(brands[0], 8); brands.slice(1).forEach((v, i) => b.write(v, 16 + i * 4)); return b; };

test('manifiesto opcional acota cantidad, suma, forma, identidad, nombre y formato antes de crear el caso', () => {
  assert.deepEqual(validarManifiesto(), { evidencias: [] });
  assert.deepEqual(validarManifiesto([]), { evidencias: [] });
  const base = archivo();
  assert.deepEqual(validarManifiesto([base]), { evidencias: [base] });
  const bad = [null, {}, [base, base], Array.from({ length: 6 }, archivo),
    [{ ...base, extra: true }], [{ ...base, tamanoBytes: 0 }], [{ ...base, tamanoBytes: 1.1 }],
    [{ ...base, tamanoBytes: MAX_ARCHIVO_BYTES + 1 }], [{ ...base, sha256: base.sha256.toUpperCase() }],
    [{ ...base, idCliente: '00000000-0000-1000-8000-000000000000' }],
    ...['../foto.png', 'ruta\\foto.png', 'control\n.png', 'vif\u202e.png', 'sin-extension', 'png', '.png', 'foto.exe', 'foto.svg', 'foto.html', ' foto.png', 'foto.png.']
      .map(nombre => [{ ...base, nombre }]), [{ ...base, tipoMime: 'image/svg+xml' }],
    Array.from({ length: 3 }, () => ({ ...archivo(), tamanoBytes: MAX_ARCHIVO_BYTES }))];
  for (const value of bad) assert.equal(typeof validarManifiesto(value).error, 'string', JSON.stringify(value));
  assert.equal(MAX_TOTAL_BYTES, 25 * 1024 * 1024);
  assert.ok(validarEnvio({ tipo: 'vif', direccion: 'Ficticia', evidencias: [base] }).error);
  assert.equal(validarEnvio({ tipo: 'vif', direccion: 'Ficticia', evidencias: [base] }, randomUUID()).datos.evidencias.length, 1);
});

test('la huella sin adjuntos conserva exactamente el algoritmo Android v0.2, incluso con []', () => {
  const clave = randomUUID(), body = { tipo: 'robo', direccion: 'Ficticia', observacion: 'Ejemplo' };
  const esperado = createHash('sha256').update(JSON.stringify(['yungay', 'robo', 'Ficticia', 'Ejemplo', null])).digest('hex');
  for (const datos of [validarEnvio(body, clave).datos, validarEnvio({ ...body, evidencias: [] }, clave).datos]) {
    assert.equal(hashesEnvio('yungay', datos).huella, esperado);
  }
  const datos = validarEnvio({ ...body, evidencias: [archivo()] }, clave).datos;
  assert.notEqual(hashesEnvio('yungay', datos).huella, esperado);
  const alterado = { ...datos, evidencias: [{ ...datos.evidencias[0], nombre: 'Otra.png' }] };
  assert.notEqual(hashesEnvio('yungay', datos).huella, hashesEnvio('yungay', alterado).huella);
});

test('cabeceras reales identifican los doce MIME admitidos y rechazan texto, contenedores ajenos o formatos cruzados', () => {
  const muestras = {
    'image/jpeg': Buffer.from('ffd8ffe000104a46494600', 'hex'), 'image/png': png,
    'image/webp': Buffer.from('RIFF0000WEBPVP8 '), 'image/heic': mp4(['heic', 'mif1']),
    'image/heif': mp4(['mif1', 'msf1']), 'video/mp4': mp4(['isom', 'mp42']),
    'video/webm': Buffer.from('1a45dfa38b4282847765626d', 'hex'), 'audio/mpeg': Buffer.from('ID3\x04\0\0\0\0\0\0'),
    'audio/mp4': mp4(['M4A ', 'isom']), 'audio/ogg': Buffer.concat([Buffer.from('OggS\0'), Buffer.alloc(22)]),
    'audio/wav': Buffer.from('RIFF0000WAVEfmt '), 'audio/amr': Buffer.from('#!AMR\n1234')
  };
  for (const [mime, bytes] of Object.entries(muestras)) {
    assert.equal(mimeCoincide(bytes, mime), true, mime);
    assert.equal(mimeCoincide(Buffer.from('<html>contenido falso</html>'), mime), false, mime);
  }
  assert.equal(mimeCoincide(mp4(['heic', 'mif1']), 'video/mp4'), false);
  assert.equal(mimeCoincide(mp4(['avif', 'mif1']), 'image/heif'), false);
  assert.equal(mimeCoincide(Buffer.from('1a45dfa38b6d6174726f736b61', 'hex'), 'video/webm'), false);
  assert.equal(validarContenido(png, archivo()), true);
  assert.equal(validarContenido(Buffer.concat([png, Buffer.from('x')]), archivo()), false);
  assert.equal(validarContenido(Buffer.alloc(png.length), archivo()), false);
  assert.equal(validarContenido(png, { ...archivo(), sha256: 'a'.repeat(64) }), false);
  assert.equal(validarContenido(png, { ...archivo(), tipoMime: 'video/mp4' }), false);
  assert.match(disposicionDescarga('foto ñ.png'), /^attachment; filename="foto _.png"; filename\*=UTF-8''foto%20%C3%B1.png$/);
});

test('receptor binario aplica tamaño real, plazo total y espera de datos sin reservar más de 10MiB', async () => {
  const recibir = async (bytes, size) => { const req = new PassThrough(); const p = recibirBinario(req, size); req.end(bytes); return p; };
  assert.deepEqual(await recibir(png, png.length), png);
  await assert.rejects(recibir(png, png.length - 1), e => e.status === 413);
  await assert.rejects(recibir(png, png.length + 1), e => e.status === 422);
  await assert.rejects(recibir(png, MAX_ARCHIVO_BYTES + 1), e => e.status === 413);
  const cancelada = new PassThrough(); cancelada.destroy();
  await assert.rejects(recibirBinario(cancelada, 10), e => e.status === 400);
  const stalled = new PassThrough();
  const keepAlive = setInterval(() => {}, 50);
  try {
    await assert.rejects(recibirBinario(stalled, 10, { plazoMs: 30, inactividadMs: 1000 }), e => e.status === 408);
    const idle = new PassThrough();
    await assert.rejects(recibirBinario(idle, 10, { plazoMs: 1000, inactividadMs: 30 }), e => e.status === 408);
    idle.destroy();
  } finally { clearInterval(keepAlive); stalled.destroy(); }
});

test('los cupos limitan subidas simultáneas, por envío, por origen y memoria del limitador', () => {
  let fecha = 0; const gate = createUploadGate({ now: () => fecha, maxIps: 2 });
  const a = gate('127.0.0.1', 'a', 10);
  assert.equal(gate('127.0.0.1', 'a', 10).status, 503);
  const b = gate('127.0.0.2', 'b', 10);
  assert.equal(gate('127.0.0.2', 'c', 10).status, 503);
  assert.equal(gate('127.0.0.3', 'c', 10).status, 503);
  a.liberar(); a.liberar(); b.liberar();
  const bytesGate = createUploadGate();
  for (let i = 0; i < 10; i++) bytesGate('127.0.0.2', 'x', MAX_ARCHIVO_BYTES).liberar();
  assert.equal(bytesGate('127.0.0.2', 'x', 1).status, 429);
  fecha = 3600001;
  gate('127.0.0.3', 'nuevo', 10).liberar();
  const attempts = createUploadGate();
  for (let i = 0; i < 30; i++) attempts('127.0.0.1', 'x', 1).liberar();
  assert.equal(attempts('127.0.0.1', 'x', 1).status, 429);
});

test('descargas acotan buffers globales, por usuario, frecuencia, bytes y memoria, liberando solo una vez', () => {
  let fecha = 0;
  const gate = createDownloadGate({ now: () => fecha, maxUsuarios: 2 });
  const a = gate('a', 1), b = gate('a', 1), c = gate('b', 1), d = gate('b', 1);
  assert.equal(gate('a', 1).status, 503);
  assert.equal(gate('c', 1).status, 503);
  a.liberar(); a.liberar(); b.liberar(); c.liberar(); d.liberar();
  for (let i = 0; i < 28; i++) gate('a', 1).liberar();
  assert.equal(gate('a', 1).status, 429);
  fecha = 60001; gate('a', 1).liberar();
  const bytes = createDownloadGate();
  for (let i = 0; i < 10; i++) bytes('a', MAX_ARCHIVO_BYTES).liberar();
  assert.equal(bytes('a', 1).status, 429);
  fecha = 3600001; gate('c', 1).liberar();
});
