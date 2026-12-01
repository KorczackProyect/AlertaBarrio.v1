'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validarEnvio, hashesEnvio } = require('../server/envios-validacion');
const clave = '501e0984-1a26-4d90-93c0-1878c1cb96ec';
const body = { tipo: 'vif', direccion: ' Referencia ficticia ', observacion: ' Ejemplo ' };

test('las claves de reintento admiten UUIDv4 completos y normalizan el contenido antes de identificarlo', () => {
  const { datos } = validarEnvio(body, clave.toUpperCase());
  assert.equal(datos.claveEnvio, clave);
  assert.equal(datos.direccion, 'Referencia ficticia');
  const primero = hashesEnvio('yungay', datos);
  assert.match(primero.claveHash, /^[a-f0-9]{64}$/);
  assert.notEqual(primero.claveHash, clave);
  assert.deepEqual(primero, hashesEnvio('yungay', validarEnvio({ ...body, direccion: datos.direccion }, clave).datos));
  assert.notEqual(primero.huella, hashesEnvio('otra_comuna', datos).huella);
  assert.notEqual(primero.huella, hashesEnvio('yungay', { ...datos, observacion: 'Otro contenido' }).huella);
  for (const key of ['', 'x'.repeat(100), clave + ' ', clave + ',' + clave, clave.replace('-4d90-', '-1d90-')]) {
    assert.equal(typeof validarEnvio(body, key).error, 'string');
  }
  assert.deepEqual(hashesEnvio('yungay', validarEnvio(body).datos), { claveHash: null, huella: null });
});

test('GPS admite referencia vacía y conserva precisión real, sin imponer un radio de veinte metros', () => {
  const ubicacion = { latitud: -37.121, longitud: -72.02, precisionMetros: 84.5 };
  const { datos } = validarEnvio({ tipo: 'robo', direccion: '', ubicacion }, clave);
  assert.deepEqual(datos.ubicacion, ubicacion);
  assert.equal(datos.direccion, '');
  assert.equal(validarEnvio({ tipo: 'robo', ubicacion }, clave).datos.direccion, '');
  assert.equal(typeof validarEnvio({ tipo: 'robo', direccion: '' }, clave).error, 'string');
});

test('GPS rechaza valores no finitos, coerciones, campos extra y precisión inválida antes de consultar la base', () => {
  const ubicacion = { latitud: -37, longitud: -72, precisionMetros: 20 };
  const invalidos = [null, [], {}, { ...ubicacion, extra: 1 },
    { ...ubicacion, latitud: '1' }, { ...ubicacion, latitud: NaN },
    { ...ubicacion, latitud: 91 }, { ...ubicacion, longitud: -181 },
    { ...ubicacion, precisionMetros: 0 }, { ...ubicacion, precisionMetros: Infinity },
    { ...ubicacion, precisionMetros: 100001 }];
  for (const gps of invalidos) assert.equal(typeof validarEnvio({ ...body, ubicacion: gps }, clave).error, 'string');
  for (const extra of [{ ...body, nombre: 'No permitido' }, { ...body, observacion: null },
    { ...body, direccion: '\0' }, { ...body, observacion: 'a'.repeat(2001) }]) {
    assert.equal(typeof validarEnvio(extra, clave).error, 'string');
  }
});
