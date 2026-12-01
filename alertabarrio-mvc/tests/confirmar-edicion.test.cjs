'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function entorno({ ausente = false, falloModal = false } = {}) {
  const elementos = new Map(), avisos = [];
  const document = { activeElement: null, getElementById: id => elementos.get(id) || null };
  function elemento(id) {
    const eventos = new Map();
    const node = {
      isConnected: true, textContent: '', disabled: false,
      focus() { document.activeElement = node; },
      addEventListener(tipo, fn) { if (!eventos.has(tipo)) eventos.set(tipo, new Set()); eventos.get(tipo).add(fn); },
      removeEventListener(tipo, fn) { eventos.get(tipo)?.delete(fn); },
      emitir(tipo, props = {}) { for (const fn of [...eventos.get(tipo) || []]) fn({ preventDefault() {}, ...props }); },
      click() { if (!node.disabled) node.emitir('click'); }
    };
    elementos.set(id, node);
    return node;
  }
  const dialogo = elemento('confirmar-edicion');
  Object.assign(dialogo, {
    open: false, returnValue: '',
    showModal() { if (falloModal) throw new Error('modal no disponible'); this.open = true; },
    close(valor) { this.open = false; this.returnValue = valor; this.emitir('close'); }
  });
  for (const id of ['titulo-confirmar-edicion', 'mensaje-confirmar-edicion', 'cancelar-edicion', 'descartar-edicion', 'guardar-continuar-edicion']) elemento(id);
  const origen = elemento('origen');
  origen.focus();
  if (ausente) elementos.delete('confirmar-edicion');
  const window = { AlertaBarrio: { Vista: { avisar: mensaje => avisos.push(mensaje) } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../Vistas/js/confirmarEdicion.js'), 'utf8'), { window, document });
  return { helper: window.AlertaBarrio.ConfirmarEdicion, elementos, dialogo, document, origen, avisos };
}

test('abre una decisión accesible y reutiliza la promesa mientras está abierta', async () => {
  const ui = entorno();
  const promesa = ui.helper.preguntar();
  assert.equal(ui.dialogo.open, true);
  assert.equal(ui.elementos.get('titulo-confirmar-edicion').textContent, 'Hay cambios sin guardar');
  assert.equal(ui.document.activeElement, ui.elementos.get('cancelar-edicion'));
  assert.equal(ui.helper.preguntar({ pendiente: true }), promesa);
  ui.elementos.get('guardar-continuar-edicion').click();
  assert.equal(await promesa, 'guardar');
  assert.equal(ui.dialogo.open, false);
  assert.equal(ui.document.activeElement, ui.origen);
});

test('Escape conserva los cambios y una nueva apertura no hereda eventos anteriores', async () => {
  const ui = entorno();
  const primera = ui.helper.preguntar();
  let prevenido = false;
  ui.dialogo.emitir('cancel', { preventDefault() { prevenido = true; } });
  assert.equal(await primera, 'cancelar');
  assert.equal(prevenido, true);
  const segunda = ui.helper.preguntar({ pendiente: true });
  assert.notEqual(primera, segunda);
  assert.match(ui.elementos.get('mensaje-confirmar-edicion').textContent, /no borra una nota/);
  assert.equal(ui.elementos.get('guardar-continuar-edicion').textContent, 'Confirmar guardado');
  ui.elementos.get('descartar-edicion').click();
  assert.equal(await segunda, 'descartar');
});

test('deshabilitar Guardar impide devolver esa decisión y el cierre desconocido cancela', async () => {
  const ui = entorno();
  const promesa = ui.helper.preguntar({ guardarDisponible: false, mensaje: 'Conservar esta nota.' });
  assert.equal(ui.elementos.get('mensaje-confirmar-edicion').textContent, 'Conservar esta nota.');
  ui.elementos.get('guardar-continuar-edicion').click();
  assert.equal(ui.dialogo.open, true);
  ui.dialogo.close('guardar');
  assert.equal(await promesa, 'cancelar');
});

test('si no puede mostrar la confirmación, falla conservando la edición', async () => {
  for (const opciones of [{ ausente: true }, { falloModal: true }]) {
    const ui = entorno(opciones);
    assert.equal(await ui.helper.preguntar(), 'cancelar');
    assert.match(ui.avisos[0], /conservaron los cambios/);
    assert.equal(ui.dialogo.open, false);
  }
});
