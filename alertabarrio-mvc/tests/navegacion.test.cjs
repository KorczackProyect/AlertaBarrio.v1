'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = () => fs.readFileSync(path.join(__dirname, '../controlador/accesoController.js'), 'utf8');

// Ejecuta el controlador real con un DOM mínimo y eventos. Los estilos y la
// disposición final se verifican por separado en el navegador.
async function abrir({ rol = 'muni', pagina = 'muni', movil = false, servidor = false, apiUsuario, errorApi } = {}) {
  const all = [], requests = [], redirects = [];
  const document = { activeElement: null };
  const target = () => {
    const events = new Map();
    return {
      addEventListener(type, fn) { const list = events.get(type) || []; list.push(fn); events.set(type, list); },
      removeEventListener(type, fn) { events.set(type, (events.get(type) || []).filter(x => x !== fn)); },
      async emitir(type, extra = {}) {
        const event = { target: this, preventDefault() {}, ...extra };
        for (const fn of events.get(type) || []) await fn(event);
      }
    };
  };
  function node(tag, attributes = {}) {
    const classes = new Set();
    const n = Object.assign(target(), {
      tagName: tag.toUpperCase(), dataset: {}, attributes: { ...attributes },
      hidden: Object.hasOwn(attributes, 'hidden'), disabled: false, textContent: '', children: [],
      setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value);
      },
      getAttribute(name) {
        if (name === 'hidden') return this.hidden ? '' : null;
        if (name.startsWith('data-')) return this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] ?? null;
        return this.attributes[name] ?? null;
      },
      removeAttribute(name) {
        delete this.attributes[name];
        if (name === 'hidden') this.hidden = false;
        if (name.startsWith('data-')) delete this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())];
      },
      focus() { document.activeElement = this; },
      append(...nodes) { for (const child of nodes) { child.parentElement = this; this.children.push(child); } },
      contains(child) { return child === this || this.children.some(n => n.contains(child)); },
      closest(selector) { return matches(this, selector) ? this : this.parentElement?.closest(selector) || null; },
      querySelectorAll(selector) { return all.filter(child => child !== this && this.contains(child) && matches(child, selector)); },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
      classList: { add(value) { classes.add(value); }, remove(value) { classes.delete(value); },
        toggle(value, force) { const next = force ?? !classes.has(value); next ? classes.add(value) : classes.delete(value); return next; },
        contains(value) { return classes.has(value); } }
    });
    for (const [name, value] of Object.entries(attributes)) n.setAttribute(name, value);
    all.push(n);
    return n;
  }
  function matches(n, selector) {
    if (selector.includes(',')) return selector.split(',').some(part => matches(n, part.trim()));
    const notHidden = selector.includes(':not([hidden])');
    const simple = selector.replace(':not([hidden])', '').split(/\s+/).at(-1);
    if (notHidden && n.hidden) return false;
    const tag = /^[a-z]+/i.exec(simple)?.[0];
    if (tag && n.tagName !== tag.toUpperCase()) return false;
    const id = /#([\w-]+)/.exec(simple)?.[1];
    if (id && n.getAttribute('id') !== id) return false;
    for (const [, name, , , value] of simple.matchAll(/\[([^=\]]+)(=(["']?)([^\]"']+)\3)?\]/g)) {
      if (n.getAttribute(name) === null) return false;
      // Los selectores del controlador son principalmente de presencia.
      if (value && n.getAttribute(name) !== value) return false;
    }
    return true;
  }
  Object.assign(document, target(), {
    querySelectorAll: selector => all.filter(n => matches(n, selector)),
    querySelector: selector => all.find(n => matches(n, selector)) || null,
    getElementById: id => all.find(n => n.getAttribute('id') === id) || null,
    createElement: tag => node(tag)
  });
  document.documentElement = node('html', { 'data-vista': pagina });
  document.body = node('body');
  const button = node('button', { 'data-alternar-menu': '', 'aria-controls': 'menu-principal', 'aria-expanded': 'false', hidden: '' });
  const menu = node('nav', { id: 'menu-principal', 'data-menu-navegacion': '', 'data-contenedor-menu': '', hidden: '' });
  const container = menu;
  const links = [
    ['admin.html', 'admin'], ['usuario-muni.html', 'admin muni'],
    ['reportes-muni.html', 'admin muni'], ['app-movil.html', 'admin']
  ].map(([href, roles]) => node('a', { href, 'data-roles': roles, hidden: '' }));
  menu.append(...links);
  const publicLink = node('a', { 'data-publico': '', href: pagina === 'login' ? 'app-movil.html' : 'login.html', hidden: '' });
  const account = node('span', { 'data-con-sesion': '', hidden: '' });
  const username = node('span', { 'data-usuario-sesion': '' });
  const roleLabel = node('span', { 'data-rol-sesion': '' });
  const initials = node('span', { 'data-iniciales-sesion': '' });
  account.append(username, roleLabel, initials);
  const logout = node('button', { 'data-cerrar-sesion': '', 'data-con-sesion': '', hidden: '' });
  node('div', { id: 'aviso-global', hidden: '' });
  let session = rol ? { usuario: 'cuenta.personal', rol } : null, closed = 0;
  const media = Object.assign(target(), { matches: movil, media: '(max-width: 720px)',
    addListener(fn) { this.addEventListener('change', fn); } });
  const app = {
    Cliente: { servidor, demo: !servidor, async solicitar(route) {
      requests.push(route);
      if (errorApi) throw errorApi;
      return route === 'auth/session' ? { usuario: apiUsuario === undefined ? session : apiUsuario } : {};
    } },
    SesionModel: { obtener: () => session, cerrar() { closed++; session = null; } }
  };
  const window = Object.assign(target(), {
    AlertaBarrio: app,
    location: { href: 'http://localhost/Vistas/' + (pagina === 'muni' ? 'usuario-muni' : pagina) + '.html',
      pathname: '/Vistas/' + (pagina === 'muni' ? 'usuario-muni' : pagina) + '.html',
      replace(url) { redirects.push(url); }, reload() { redirects.push('reload'); } },
    matchMedia(query) { assert.match(query, /720/); return media; }
  });
  vm.runInNewContext(source(), { window, document, URL, console });
  await app.AccesoController.listo;
  return { app, window, document, links, button, container, menu, publicLink, account, username, roleLabel, initials, logout, requests, redirects,
    get closed() { return closed; },
    async anchoMovil(matches) { media.matches = matches; await media.emitir('change', { matches }); }
  };
}

test('el menú muestra cuatro destinos a Admin y solo gestión/reportes a Muni', async () => {
  for (const [rol, pagina, expected] of [
    ['admin', 'admin', ['admin.html', 'usuario-muni.html', 'reportes-muni.html', 'app-movil.html']],
    ['muni', 'muni', ['usuario-muni.html', 'reportes-muni.html']]
  ]) {
    const ui = await abrir({ rol, pagina });
    assert.deepEqual(ui.links.filter(n => !n.hidden).map(n => n.getAttribute('href')), expected);
    assert.equal(ui.username.textContent, 'cuenta.personal');
    assert.equal(ui.initials.textContent, 'CU');
    assert.equal(ui.roleLabel.textContent, rol === 'admin' ? 'Administrador' : 'Usuario municipal');
    assert.equal(ui.logout.hidden, false);
    assert.equal(ui.menu.hidden, false);
    assert.equal(ui.button.hidden, true);
    assert.equal(ui.button.getAttribute('aria-expanded'), 'true');
    assert.equal(ui.app.AccesoController.autorizado, true);
  }
});

test('el menú móvil abre, cierra con Escape y devuelve el foco al botón', async () => {
  const ui = await abrir({ movil: true });
  assert.equal(ui.button.hidden, false);
  assert.equal(ui.menu.hidden, true);
  assert.equal(ui.button.getAttribute('aria-expanded'), 'false');
  await ui.button.emitir('click');
  assert.equal(ui.button.getAttribute('aria-expanded'), 'true');
  assert.equal(ui.menu.hidden, false);
  await ui.document.emitir('keydown', { key: 'Escape' });
  assert.equal(ui.button.getAttribute('aria-expanded'), 'false');
  assert.equal(ui.menu.hidden, true);
  assert.equal(ui.document.activeElement, ui.button);
});

test('elegir un destino y pasar a escritorio limpia el estado del menú móvil', async () => {
  const ui = await abrir({ movil: true });
  await ui.button.emitir('click');
  await ui.menu.emitir('click', { target: ui.links[1] });
  assert.equal(ui.button.getAttribute('aria-expanded'), 'false');
  await ui.button.emitir('click');
  await ui.anchoMovil(false);
  assert.equal(ui.button.getAttribute('aria-expanded'), 'true');
  assert.equal(ui.button.hidden, true);
  assert.equal(ui.menu.hidden, false);
  await ui.anchoMovil(true);
  assert.equal(ui.button.getAttribute('aria-expanded'), 'false');
  assert.equal(ui.button.hidden, false);
  assert.equal(ui.menu.hidden, true);
});

test('los controles del menú no autorizan rutas privadas ni sustituyen la sesión del servidor', async () => {
  for (const pagina of ['admin', 'mobile']) {
    const ui = await abrir({ rol: 'muni', pagina });
    assert.equal(ui.app.AccesoController.autorizado, false);
    assert.deepEqual(ui.redirects, ['usuario-muni.html']);
    await ui.button.emitir('click');
    assert.equal(ui.menu.hidden, true);
  }
  const anonymous = await abrir({ rol: null, pagina: 'muni' });
  assert.equal(anonymous.app.AccesoController.autorizado, false);
  assert.deepEqual(anonymous.redirects, ['login.html']);
  const server = await abrir({ rol: 'admin', pagina: 'admin', servidor: true, apiUsuario: null });
  assert.equal(server.app.AccesoController.autorizado, false);
  assert.deepEqual(server.redirects, ['login.html']);
  assert.deepEqual(server.requests, ['auth/session']);
});

test('el formulario público mantiene un acceso alternativo y el cierre de sesión revoca la identidad', async () => {
  for (const pagina of ['mobile', 'login']) {
    const publicUi = await abrir({ rol: null, pagina, movil: true });
    assert.equal(publicUi.menu.hidden, true);
    assert.equal(publicUi.button.hidden, true);
    assert.equal(publicUi.publicLink.hidden, false);
    assert.equal(publicUi.account.hidden, true);
    await publicUi.button.emitir('click');
    assert.equal(publicUi.menu.hidden, true);
  }
  const ui = await abrir();
  await ui.logout.emitir('click');
  assert.equal(ui.closed, 1);
  assert.equal(ui.app.AccesoController.autorizado, false);
  assert.deepEqual(ui.redirects, ['login.html']);
  await ui.window.emitir('pageshow', { persisted: true });
  assert.equal(ui.app.AccesoController.autorizado, false);
  const server = await abrir({ servidor: true });
  await server.window.emitir('pageshow', { persisted: true });
  assert.deepEqual(server.redirects, ['reload']);
});

test('salir y volver a una pantalla restablece la autorización y mantiene cerrado el menú móvil', async () => {
  const ui = await abrir({ movil: true });
  await ui.button.emitir('click');
  await ui.window.emitir('pagehide');
  assert.equal(ui.app.AccesoController.autorizado, false);
  assert.equal(ui.document.documentElement.dataset.autorizado, undefined);
  assert.equal(ui.menu.hidden, true);
  await ui.window.emitir('pageshow', { persisted: true });
  assert.equal(ui.app.AccesoController.autorizado, true);
  assert.equal(ui.menu.hidden, true);
});
