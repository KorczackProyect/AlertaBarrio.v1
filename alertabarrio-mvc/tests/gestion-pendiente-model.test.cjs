'use strict';
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const claveA = '78c969fe-bb14-441e-b16d-e94e6346fb0b';
const claveB = '21114af6-ee62-4a55-bd40-4d191f0b5074';
const prefijo = 'alertabarrio.gestion.pendiente.v1:';
const plano = valor => JSON.parse(JSON.stringify(valor));

function entorno({ storage, crypto = webcrypto } = {}) {
  const registros = new Map();
  storage ||= {
    getItem: key => registros.get(key) ?? null,
    setItem: (key, value) => registros.set(key, String(value)),
    removeItem: key => registros.delete(key)
  };
  const window = { sessionStorage: storage, crypto };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../Modelos/gestionPendienteModel.js'), 'utf8'), { window });
  return { model: window.AlertaBarrio.GestionPendienteModel, registros, storage, window };
}

test('genera UUIDv4 aleatorios y tiene alternativa segura sin randomUUID', () => {
  for (const crypto of [webcrypto, { getRandomValues: bytes => webcrypto.getRandomValues(bytes) }]) {
    const { model } = entorno({ crypto });
    const claves = new Set(Array.from({ length: 64 }, () => model.crearClave()));
    assert.equal(claves.size, 64);
    for (const clave of claves) assert.match(clave, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  }
  assert.throws(() => entorno({ crypto: {} }).model.crearClave(), /identificación segura/);
});

test('solo persiste usuario, folio y clave; separa cuentas y devuelve copias', () => {
  const { model, registros, storage } = entorno();
  assert.equal(model.obtener('testmuni', 'AB-1042'), null);
  model.guardar('testmuni', 'ab-1042', claveA, { nota: 'Texto privado que no debe guardarse', estado: 'Cerrado' });
  const key = prefijo + 'testmuni:AB-1042';
  assert.deepEqual(JSON.parse(registros.get(key)), { usuario: 'testmuni', folio: 'AB-1042', clave: claveA });
  assert.equal([...registros.values()].join('').includes('Texto privado'), false);
  assert.equal(model.obtener('admin1', 'AB-1042'), null);
  const lectura = model.obtener('testmuni', 'AB-1042');
  lectura.clave = claveB;
  assert.equal(model.obtener('testmuni', 'AB-1042').clave, claveA);
  const recargado = entorno({ storage }).model;
  assert.deepEqual(plano(recargado.obtener('testmuni', 'AB-1042')), { clave: claveA, folio: 'AB-1042' });
});

test('no reemplaza un intento pendiente ni borra una clave diferente', () => {
  const { model, storage } = entorno();
  storage.setItem('otra.clave', 'conservar');
  model.guardar('testmuni', 'AB-1042', claveA.toUpperCase());
  assert.equal(model.guardar('testmuni', 'AB-1042', claveA).clave, claveA);
  assert.throws(() => model.guardar('testmuni', 'AB-1042', claveB), /otro guardado pendiente/);
  assert.equal(model.borrar('testmuni', 'AB-1042', claveB), false);
  assert.equal(model.obtener('testmuni', 'AB-1042').clave, claveA);
  assert.equal(model.borrar('testmuni', 'AB-1042', claveA), true);
  assert.equal(model.obtener('testmuni', 'AB-1042'), null);
  assert.equal(storage.getItem('otra.clave'), 'conservar');
});

test('rechaza identificaciones inválidas antes de modificar el almacenamiento', () => {
  const { model, registros } = entorno();
  for (const usuario of ['', ' testmuni', 'testmuni\n', null, {}, 'a'.repeat(129)]) {
    assert.throws(() => model.guardar(usuario, 'AB-1042', claveA));
  }
  for (const folio of ['1042', 'AB-', 'AB-1042\n', '../AB-1042', null]) {
    assert.throws(() => model.guardar('testmuni', folio, claveA));
  }
  for (const clave of ['', null, claveA.replace('-441e-', '-141e-'), ' '+claveA]) {
    assert.throws(() => model.guardar('testmuni', 'AB-1042', clave));
  }
  assert.equal(registros.size, 0);
});

test('un registro corrupto o ajeno falla cerrado y requiere descarte explícito', () => {
  const { model, storage } = entorno();
  const key = prefijo + 'testmuni:AB-1042';
  const base = { usuario: 'testmuni', folio: 'AB-1042', clave: claveA };
  for (const contenido of ['{', 'null', '[]', 'true', JSON.stringify({ ...base, nota: 'No admitir' }),
    JSON.stringify({ ...base, usuario: 'admin1' }), JSON.stringify({ ...base, folio: 'AB-1043' }), JSON.stringify({ ...base, clave: 'no-es-uuid' })]) {
    storage.setItem(key, contenido);
    assert.throws(() => model.obtener('testmuni', 'AB-1042'), /recuperar la identificación/);
    assert.throws(() => model.guardar('testmuni', 'AB-1042', claveB), /recuperar la identificación/);
    assert.equal(storage.getItem(key), contenido);
  }
  model.borrar('testmuni', 'AB-1042');
  assert.equal(model.obtener('testmuni', 'AB-1042'), null);
});

test('un almacenamiento bloqueado o que no conserva la escritura impide iniciar el guardado', () => {
  const bloquear = () => { throw new Error('denegado'); };
  const fallido = entorno({ storage: { getItem: () => null, setItem: bloquear, removeItem: bloquear } }).model;
  assert.throws(() => fallido.guardar('testmuni', 'AB-1042', claveA), /No se inició el guardado/);
  assert.throws(() => fallido.borrar('testmuni', 'AB-1042'), /No se pudo limpiar/);
  const ignorado = entorno({ storage: { getItem: () => null, setItem() {}, removeItem() {} } }).model;
  assert.throws(() => ignorado.guardar('testmuni', 'AB-1042', claveA), /No se inició el guardado/);
  const acceso = entorno();
  Object.defineProperty(acceso.window, 'sessionStorage', { get: bloquear });
  assert.throws(() => acceso.model.obtener('testmuni', 'AB-1042'), /No se pudo consultar/);
  assert.throws(() => acceso.model.guardar('testmuni', 'AB-1042', claveA), /No se pudo consultar/);
});
