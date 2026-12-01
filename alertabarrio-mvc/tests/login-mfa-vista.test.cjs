'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const controller = fs.readFileSync(path.join(__dirname, '../controlador/loginController.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../Vistas/login.html'), 'utf8');
const identidad = { usuario: 'funcionario.prueba', rol: 'muni' };
const secreto = 'JBSWY3DPEHPK3PXP'; // Dato ficticio, no pertenece a una cuenta.
const recuperaciones = ['SOLO-PRUEBA-UNO', 'SOLO-PRUEBA-DOS'];

// Adaptador de DOM y API para ejecutar el controlador real sin navegador.
// Verifica estados y acciones; no sustituye la comprobación visual de HTML/CSS.
async function abrir({ demo = false, inscrito = false, pendiente = false } = {}) {
  const elementos = new Map();
  const eventosVentana = new Map();
  const llamadas = [];
  const guardadasDemo = [];
  let destino = '';
  let falloCodigo = false;
  let caducado = false;
  let controles;
  const document = {
    activeElement: null,
    getElementById(id) {
      assert.ok(elementos.has(id), 'El HTML debe incluir #' + id);
      return elementos.get(id);
    }
  };
  for (const match of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const listeners = new Map();
    const nodo = {
      id: match[1], value: '', textContent: '', checked: false,
      disabled: /\bdisabled\b/.test(match[0]),
      hidden: /\bhidden\b/.test(match[0]),
      required: /\brequired\b/.test(match[0]),
      type: /\btype="([^"]+)"/.exec(match[0])?.[1] || '',
      addEventListener(tipo, callback) {
        const lista = listeners.get(tipo) || [];
        lista.push(callback);
        listeners.set(tipo, lista);
      },
      async emitir(tipo) {
        if (tipo === 'click' && this.disabled) return;
        for (const callback of listeners.get(tipo) || []) await callback({ preventDefault() {} });
      },
      focus() { document.activeElement = this; },
      select() { this.seleccionado = true; },
      setAttribute(nombre, valor) { this[nombre] = valor; }
    };
    elementos.set(nodo.id, nodo);
  }
  const ingresar = { disabled: false };
  elementos.get('formulario-login').querySelector = selector => {
    assert.equal(selector, '[type="submit"]');
    return ingresar;
  };
  const errorApi = (mensaje, estado) => Object.assign(new Error(mensaje), { estado });
  async function solicitar(ruta, options = {}) {
    llamadas.push({ ruta, ...JSON.parse(JSON.stringify(options)) });
    switch (ruta) {
      case 'auth/mfa/status':
        return { paso: pendiente ? (inscrito ? 'verificar_mfa' : 'configurar_mfa') : 'credenciales' };
      case 'auth/login':
        pendiente = true;
        return { paso: inscrito ? 'verificar_mfa' : 'configurar_mfa' };
      case 'auth/mfa/setup':
        return { secreto, emisor: 'Alerta Barrio', cuenta: identidad.usuario };
      case 'auth/mfa/confirm':
        inscrito = true;
        pendiente = false;
        return { usuario: identidad, codigosRecuperacion: recuperaciones };
      case 'auth/mfa/verify':
        if (falloCodigo) {
          if (caducado) pendiente = false;
          throw errorApi('No se pudo verificar el código.', 401);
        }
        pendiente = false;
        return { usuario: identidad };
      case 'auth/logout':
        pendiente = false;
        return {};
      default:
        throw new Error('Ruta inesperada: ' + ruta);
    }
  }
  const window = {
    AlertaBarrio: {
      Cliente: {
        servidor: !demo, demo, solicitar,
        async cargarCredencialesDemo() {
          assert.equal(demo, true);
          return {
            autenticar(usuario, clave) {
              return usuario === identidad.usuario && clave === 'Clave ficticia' ? identidad : null;
            }
          };
        }
      },
      AccesoController: { listo: Promise.resolve(true), inicio: () => 'usuario-muni.html' },
      SesionModel: {
        iniciar(usuario) {
          assert.equal(demo, true, 'El modo servidor no debe guardar una sesión en el cliente');
          guardadasDemo.push(usuario);
        }
      }
    },
    location: { replace(url) { destino = url; } },
    addEventListener(tipo, callback) { eventosVentana.set(tipo, callback); }
  };
  for (const storage of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(window, storage, {
      get() { assert.fail('El acceso MFA no debe usar ' + storage); }
    });
  }
  controles = { window, document, console: { log() { assert.fail('No registrar secretos en consola'); } } };
  await vm.runInNewContext(controller, controles);
  const nodo = id => document.getElementById(id);
  return {
    nodo, llamadas, guardadasDemo,
    get destino() { return destino; },
    async credenciales(clave = 'Clave ficticia') {
      nodo('usuario-login').value = identidad.usuario;
      nodo('clave-login').value = clave;
      await nodo('formulario-login').emitir('submit');
    },
    async enviarCodigo(codigo = '123456') {
      nodo('codigo-mfa').value = codigo;
      await nodo('formulario-mfa').emitir('submit');
    },
    rechazarCodigo({ expirar = false } = {}) { falloCodigo = true; caducado = expirar; },
    aceptarCodigo() { falloCodigo = false; },
    salir() { eventosVentana.get('pagehide')(); }
  };
}

test('el alta MFA muestra la clave y exige resguardar los códigos antes de entrar', async () => {
  const vista = await abrir();
  await vista.credenciales();
  assert.equal(vista.nodo('formulario-login').hidden, true);
  assert.equal(vista.nodo('panel-mfa').hidden, false);
  assert.equal(vista.nodo('configuracion-mfa').hidden, false);
  assert.equal(vista.nodo('secreto-mfa').textContent, secreto);
  assert.equal(vista.nodo('clave-login').value, '');
  assert.equal(vista.destino, '');

  await vista.enviarCodigo();
  assert.equal(vista.nodo('panel-mfa').hidden, true);
  assert.equal(vista.nodo('codigos-recuperacion').hidden, false);
  assert.equal(vista.nodo('secreto-mfa').textContent, '');
  assert.equal(vista.nodo('lista-recuperacion').value, recuperaciones.join('\n'));
  assert.equal(vista.nodo('continuar-mfa').disabled, true);
  await vista.nodo('continuar-mfa').emitir('click');
  assert.equal(vista.destino, '');

  vista.nodo('recuperacion-guardada').checked = true;
  await vista.nodo('recuperacion-guardada').emitir('change');
  await vista.nodo('continuar-mfa').emitir('click');
  assert.equal(vista.destino, 'usuario-muni.html');
  assert.equal(vista.nodo('lista-recuperacion').value, '');
  assert.equal(vista.nodo('codigo-mfa').value, '');
  assert.equal(vista.guardadasDemo.length, 0);
});

test('la recuperación permite corregir un código rechazado sin volver a mostrar la clave MFA', async () => {
  const vista = await abrir({ inscrito: true });
  await vista.credenciales();
  assert.equal(vista.nodo('configuracion-mfa').hidden, true);
  assert.equal(vista.nodo('secreto-mfa').textContent, '');
  await vista.nodo('usar-recuperacion').emitir('click');
  assert.equal(vista.nodo('campo-recuperacion').hidden, false);
  assert.equal(vista.nodo('codigo-mfa').required, false);
  assert.equal(vista.nodo('codigo-recuperacion').required, true);

  vista.rechazarCodigo();
  vista.nodo('codigo-recuperacion').value = 'incorrecto';
  await vista.nodo('formulario-mfa').emitir('submit');
  assert.equal(vista.nodo('error-login').hidden, false);
  assert.equal(vista.nodo('campo-recuperacion').hidden, false);
  assert.equal(vista.nodo('codigo-recuperacion').value, '');
  assert.equal(vista.destino, '');
  vista.aceptarCodigo();
  vista.nodo('codigo-recuperacion').value = recuperaciones[0];
  await vista.nodo('formulario-mfa').emitir('submit');
  assert.equal(vista.destino, 'usuario-muni.html');
  assert.deepEqual(vista.llamadas.findLast(item => item.ruta === 'auth/mfa/verify').cuerpo,
    { recuperacion: recuperaciones[0] });
});

test('un desafío reanudado se puede cancelar y los secretos se limpian al abandonar la página', async () => {
  const vista = await abrir({ pendiente: true });
  assert.equal(vista.nodo('secreto-mfa').textContent, secreto);
  assert.equal(vista.llamadas.some(item => item.ruta === 'auth/login'), false);
  vista.salir();
  assert.equal(vista.nodo('secreto-mfa').textContent, '');
  await vista.nodo('cancelar-mfa').emitir('click');
  assert.equal(vista.nodo('formulario-login').hidden, false);
  assert.equal(vista.nodo('panel-mfa').hidden, true);
  assert.deepEqual(vista.llamadas.findLast(item => item.ruta === 'auth/logout'),
    { ruta: 'auth/logout', metodo: 'POST', cuerpo: {} });
});

test('si el desafío vence, el acceso vuelve a credenciales sin dar acceso al panel', async () => {
  const vista = await abrir({ inscrito: true });
  await vista.credenciales();
  vista.rechazarCodigo({ expirar: true });
  await vista.enviarCodigo();
  assert.equal(vista.nodo('formulario-login').hidden, false);
  assert.equal(vista.nodo('panel-mfa').hidden, true);
  assert.equal(vista.nodo('error-login').hidden, false);
  assert.equal(vista.nodo('codigo-mfa').value, '');
  assert.equal(vista.destino, '');
});

test('el modo demo conserva su acceso y no consulta las rutas MFA del servidor', async () => {
  const vista = await abrir({ demo: true });
  await vista.credenciales('incorrecta');
  assert.equal(vista.nodo('error-login').hidden, false);
  assert.equal(vista.nodo('clave-login').value, '');
  assert.equal(vista.destino, '');
  await vista.credenciales();
  assert.equal(vista.destino, 'usuario-muni.html');
  assert.equal(vista.guardadasDemo.length, 1);
  assert.equal(vista.nodo('panel-mfa').hidden, true);
  assert.equal(vista.llamadas.length, 0);
});
