'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const raiz = path.join(__dirname, '..');
function cargar(servidor = false, solicitar = async () => { throw new Error('La demo no debe consultar el servidor.'); }) {
  const contexto = vm.createContext({ window: { AlertaBarrio: { Cliente: { servidor, demo: !servidor, solicitar } } }, TextEncoder, URLSearchParams, Intl, Date });
  for (const archivo of ['municipalidadModel.js', 'adminModel.js']) vm.runInContext(fs.readFileSync(path.join(raiz, 'Modelos', archivo), 'utf8'), contexto);
  return contexto.window.AlertaBarrio.AdminModel;
}
test('Modelo Admin: creación de demo no retiene claves ni modifica administradores', async () => {
  const modelo = cargar();
  const password = 'SoloParaEstaPrueba-723';
  const { usuario } = await modelo.crear({ usuario: 'Nueva.Oficina', municipalidadId: '1', password, rol: 'admin' });
  assert.equal(usuario.usuario, 'nueva.oficina');
  assert.equal(usuario.rol, 'muni');
  assert.equal(usuario.mfaActiva, false);
  const listados = await modelo.funcionarios();
  const audit = await modelo.auditoria();
  assert.equal(JSON.stringify({ listados, audit }).includes(password), false);
  assert.equal(Object.keys(usuario).some(clave => /password|hash|secreto|recuperacion/i.test(clave)), false);
  await assert.rejects(modelo.crear({ usuario: 'nueva.oficina', municipalidadId: '1', password }), error => error.estado === 409);
  const exacto = await modelo.funcionarios({ usuario: 'NUEVA.OFICINA' });
  assert.equal(exacto.usuarios.length, 1);
  assert.equal(exacto.usuarios[0].id, usuario.id);
  assert.equal((await modelo.funcionarios({ usuario: 'oficina' })).usuarios.length, 0);
  await assert.rejects(modelo.desactivar('demo-admin'));
  await modelo.desactivar(usuario.id);
  await modelo.desactivar(usuario.id);
  const desactivaciones = (await modelo.auditoria()).eventos.filter(evento => evento.evento === 'funcionario_desactivado' && evento.usuarioObjetivo === usuario.usuario);
  assert.equal(desactivaciones.length, 1);
});
test('Modelo Admin: contraseña mide caracteres Unicode y tamaño UTF-8 real', () => {
  const modelo = cargar();
  const datos = { usuario: 'oficina.test', municipalidadId: '1' };
  assert.throws(() => modelo.validarCreacion({ ...datos, password: '🙂'.repeat(7) }));
  assert.throws(() => modelo.validarCreacion({ ...datos, password: 'a'.repeat(257) }));
  assert.equal(modelo.validarCreacion({ ...datos, password: '🙂'.repeat(14) }).password.length, 28);
});
test('Modelo Admin: parámetros de consulta se codifican y la baja envía solo activo false', async () => {
  const llamadas = [];
  const modelo = cargar(true, async (ruta, opciones) => { llamadas.push({ ruta, opciones }); return { usuarios: [], eventos: [], siguiente: null }; });
  await modelo.funcionarios({ busqueda: 'a&estado=activos', estado: 'todos', offset: 0 });
  const query = new URLSearchParams(llamadas[0].ruta.split('?')[1]);
  assert.equal(query.get('busqueda'), 'a&estado=activos');
  assert.equal(query.get('estado'), 'todos');
  await modelo.desactivar('id/con espacios');
  assert.equal(llamadas[1].ruta, 'admin/usuarios/id%2Fcon%20espacios');
  assert.equal(JSON.stringify(llamadas[1].opciones.cuerpo), '{"activo":false}');
});
