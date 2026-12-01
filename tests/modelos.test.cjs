const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function cargarModelos() {
  const contexto = vm.createContext({ window: {} });
  for (const file of ['incidenciaModel.js', 'reporteModel.js', 'municipalidadModel.js', 'borradorModel.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Modelos', file), 'utf8'), contexto);
  }
  return contexto.window.AlertaBarrio;
}

test('VIF está disponible y permite crear reportes', () => {
  const app = cargarModelos();
  assert.equal(app.IncidenciaModel.nombre('vif'), 'VIF — Violencia intrafamiliar');
  const anteriores = app.ReporteModel.listar({ tipo: 'vif' }).length;
  const reporte = app.ReporteModel.crear({ tipo: 'vif', direccion: 'Dirección de ejemplo', nombreOculto: true });
  assert.equal(reporte.estado, 'Nuevo');
  assert.equal(app.ReporteModel.listar({ tipo: 'vif' }).length, anteriores + 1);
});

test('los filtros se combinan y buscan por tipo o lugar', () => {
  const app = cargarModelos();
  assert.equal(app.ReporteModel.listar({ tipo: 'vandalismo', estado: 'Abierto', busqueda: 'aromos' })[0].id, 'AB-1041');
  assert.equal(app.ReporteModel.listar({ tipo: 'robo', estado: 'Cerrado' }).length, 0);
  assert.equal(app.ReporteModel.listar({ busqueda: 'actividad' })[0].id, 'AB-1040');
});

test('guardar estado y nota rechaza estados inválidos y protege los datos de cambios por referencia', () => {
  const app = cargarModelos();
  const copia = app.ReporteModel.obtener('AB-1041');
  copia.estado = 'Cerrado';
  assert.equal(app.ReporteModel.obtener('AB-1041').estado, 'Abierto');
  app.ReporteModel.actualizar('AB-1041', { estado: 'Cerrado', nota: ' Nota interna ' });
  assert.equal(app.ReporteModel.obtener('AB-1041').nota, 'Nota interna');
  assert.throws(() => app.ReporteModel.actualizar('AB-1041', { estado: 'Desconocido', nota: '' }));
  assert.equal(app.ReporteModel.obtener('AB-1041').estado, 'Cerrado');
});

test('las notas se agregan sin borrar las anteriores ni duplicarse al cambiar solo el estado', () => {
  const app = cargarModelos();
  app.ReporteModel.actualizar('AB-1042', { estado: 'Abierto', nota: 'Primera <b>nota</b>', actor: 'testmuni' });
  app.ReporteModel.actualizar('AB-1042', { estado: 'En curso', nota: 'Segunda nota', actor: 'testmuni' });
  app.ReporteModel.actualizar('AB-1042', { estado: 'Cerrado', nota: '', actor: 'testmuni' });
  const reporte = app.ReporteModel.obtener('AB-1042');
  assert.deepEqual(Array.from(reporte.notas, nota => nota.texto), ['Segunda nota', 'Primera <b>nota</b>']);
  assert.equal(reporte.nota, 'Segunda nota');
  assert.equal(reporte.historial.filter(evento => evento.accion === 'nota_agregada').length, 2);
  assert.equal(reporte.historial.at(-1).estadoNuevo, 'Cerrado');
  assert.equal(reporte.historial.at(-1).actor, 'testmuni');
  assert.ok(Number.isFinite(Date.parse(reporte.historial.at(-1).fecha)));
  reporte.notas[0].texto = 'Alterada';
  reporte.historial[0].actor = 'Alterado';
  assert.equal(app.ReporteModel.obtener('AB-1042').notas[0].texto, 'Segunda nota');
  assert.equal(app.ReporteModel.obtener('AB-1042').historial[0].actor, 'envio_anonimo');
  assert.throws(() => app.ReporteModel.actualizar('AB-1042', { estado: 'Nuevo', nota: '' }));
});

test('los contadores representan los estados actuales y no cambian con un filtro de la bandeja', () => {
  const app = cargarModelos();
  const inicial = app.ReporteModel.resumen();
  assert.equal(inicial.total, app.ReporteModel.listar().length);
  assert.equal(inicial.porEstado.Nuevo, 1);
  assert.equal(inicial.porEstado.Abierto, 1);
  assert.equal(inicial.porEstado['En curso'], 1);
  assert.equal(inicial.porEstado['No concluido'], 1);
  assert.equal(inicial.porEstado.Cerrado, 0);
  app.ReporteModel.listar({ estado: 'Nuevo' });
  assert.equal(app.ReporteModel.resumen().total, inicial.total);
  app.ReporteModel.actualizar('AB-1041', { estado: 'Cerrado', nota: '' });
  const actualizado = app.ReporteModel.resumen();
  assert.equal(actualizado.total, inicial.total);
  assert.equal(actualizado.porEstado.Abierto, 0);
  assert.equal(actualizado.porEstado.Cerrado, 1);
  assert.equal(actualizado.pendientes, inicial.pendientes - 1);
});

test('crear exige tipo y dirección válidos, respeta la privacidad y genera folios únicos', () => {
  const app = cargarModelos();
  assert.throws(() => app.ReporteModel.crear({ tipo: 'vif', direccion: ' ' }));
  assert.throws(() => app.ReporteModel.crear({ tipo: 'inexistente', direccion: 'Ejemplo' }));
  const primero = app.ReporteModel.crear({ tipo: 'robo', direccion: 'Ejemplo', nombreOculto: false });
  const segundo = app.ReporteModel.crear({ tipo: 'asalto', direccion: 'Ejemplo 2', nombreOculto: true });
  assert.equal(primero.nombreOculto, false);
  assert.notEqual(primero.id, segundo.id);
});

test('el borrador conserva lo escrito y se puede reiniciar', () => {
  const app = cargarModelos();
  app.BorradorModel.actualizar({ tipo: 'vif', descripcion: 'Texto de ejemplo', nombreOculto: false, campoNoPermitido: 'x' });
  assert.equal(app.BorradorModel.obtener().descripcion, 'Texto de ejemplo');
  assert.equal(app.BorradorModel.obtener().nombreOculto, false);
  assert.equal(app.BorradorModel.obtener().campoNoPermitido, undefined);
  app.BorradorModel.reiniciar();
  assert.equal(app.BorradorModel.obtener().tipo, 'robo');
  assert.equal(app.BorradorModel.obtener().descripcion, '');
});

test('crear una municipalidad valida los datos antes de modificar la lista', () => {
  const app = cargarModelos();
  assert.throws(() => app.MunicipalidadModel.crear({ nombre: '', correo: 'sin-correo' }));
  assert.equal(app.MunicipalidadModel.listar().length, 3);
  const item = app.MunicipalidadModel.crear({ nombre: 'Comuna de ejemplo', correo: 'demo@example.com' });
  assert.equal(item.estado, 'Piloto creado');
  assert.equal(app.MunicipalidadModel.listar().length, 4);
});
