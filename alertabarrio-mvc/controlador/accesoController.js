/* Navegación según la sesión. El servidor valida el acceso a los datos. */
(function (app) {
  'use strict';

  const raiz = document.documentElement;
  const pagina = raiz.dataset.vista;
  let autorizado = false;
  const cliente = app.Cliente;
  const inicio = rol => rol === 'admin' ? 'admin.html' : 'usuario-muni.html';
  const menu = document.querySelector('[data-contenedor-menu]');
  const alternarMenu = document.querySelector('[data-alternar-menu]');
  const compacto = window.matchMedia('(max-width: 720px)');
  let conSesion = false;
  let menuAbierto = false;

  function actualizarMenu() {
    if (!menu || !alternarMenu) return;
    menu.hidden = !conSesion || (compacto.matches && !menuAbierto);
    alternarMenu.hidden = !conSesion || !compacto.matches;
    alternarMenu.setAttribute('aria-expanded', String(!menu.hidden));
  }

  function cerrarMenu(devolverFoco = false) {
    menuAbierto = false;
    actualizarMenu();
    if (devolverFoco && alternarMenu && !alternarMenu.hidden) alternarMenu.focus();
  }

  alternarMenu?.addEventListener('click', () => {
    if (!conSesion || !compacto.matches) return;
    menuAbierto = !menuAbierto;
    actualizarMenu();
  });
  menu?.addEventListener('click', evento => {
    if (evento.target.closest('a[href]') && compacto.matches) cerrarMenu();
  });
  document.addEventListener('keydown', evento => {
    if (evento.key === 'Escape' && compacto.matches && menuAbierto) {
      evento.preventDefault();
      cerrarMenu(true);
    }
  });
  compacto.addEventListener('change', () => cerrarMenu());

  function redirigir(ruta) {
    conSesion = false;
    cerrarMenu();
    autorizado = false;
    delete raiz.dataset.autorizado;
    window.location.replace(ruta);
  }

  function verificar(sesion) {
    if (!['login', 'admin', 'muni', 'mobile'].includes(pagina)) {
      redirigir('login.html');
      return false;
    }
    if (pagina === 'login' && sesion) {
      redirigir(inicio(sesion.rol));
      return false;
    }
    if (['admin', 'muni'].includes(pagina) && !sesion) {
      redirigir('login.html');
      return false;
    }
    if (sesion?.rol === 'muni' && ['admin', 'mobile'].includes(pagina)) {
      redirigir(inicio(sesion.rol));
      return false;
    }

    document.querySelectorAll('[data-roles]').forEach(enlace => {
      enlace.hidden = !sesion || !enlace.dataset.roles.split(' ').includes(sesion.rol);
    });
    document.querySelectorAll('[data-publico]').forEach(elemento => { elemento.hidden = Boolean(sesion); });
    document.querySelectorAll('[data-con-sesion]').forEach(elemento => { elemento.hidden = !sesion; });
    document.querySelectorAll('[data-usuario-sesion]').forEach(elemento => { elemento.textContent = sesion?.usuario || ''; });
    document.querySelectorAll('[data-rol-sesion]').forEach(elemento => {
      elemento.textContent = sesion?.rol === 'admin' ? 'Administrador' : 'Usuario municipal';
    });
    document.querySelectorAll('[data-iniciales-sesion]').forEach(elemento => {
      elemento.textContent = sesion?.usuario?.slice(0, 2).toUpperCase() || '';
    });
    conSesion = Boolean(sesion);
    cerrarMenu();
    autorizado = true;
    raiz.dataset.autorizado = 'true';
    return true;
  }

  function avisar(mensaje) {
    const aviso = document.getElementById('aviso-global');
    aviso.hidden = false;
    aviso.textContent = mensaje;
    aviso.classList.add('error');
    aviso.setAttribute('role', 'alert');
  }

  function falloAcceso(error) {
    const panel = document.createElement('section');
    panel.className = 'error-acceso-servidor panel';
    panel.setAttribute('role', 'alert');
    const titulo = document.createElement('h1');
    titulo.textContent = 'No se pudo abrir esta pantalla';
    const detalle = document.createElement('p');
    detalle.textContent = error.message;
    const reintentar = document.createElement('button');
    reintentar.type = 'button';
    reintentar.textContent = 'Volver a cargar';
    reintentar.addEventListener('click', () => window.location.reload());
    panel.append(titulo, detalle, reintentar);
    document.body.append(panel);
    return false;
  }

  const listo = cliente.servidor
    ? cliente.solicitar('auth/session').then(({ usuario }) => verificar(usuario), falloAcceso)
    : Promise.resolve(cliente.demo ? verificar(app.SesionModel.obtener()) : falloAcceso(new Error('La configuración de Alerta Barrio no está disponible.')));
  app.AccesoController = Object.freeze({
    get autorizado() { return autorizado; },
    listo,
    inicio
  });

  document.querySelectorAll('[data-cerrar-sesion]').forEach(boton => {
    boton.addEventListener('click', async () => {
      boton.disabled = true;
      try {
        if (cliente.servidor) await cliente.solicitar('auth/logout', { metodo: 'POST', cuerpo: {} });
        else app.SesionModel.cerrar();
        redirigir('login.html');
      } catch (error) {
        if (error.estado === 401) redirigir('login.html');
        else avisar(error.message);
      } finally {
        boton.disabled = false;
      }
    });
  });
  window.addEventListener('pageshow', evento => {
    if (cliente.demo) verificar(app.SesionModel.obtener());
    else if (cliente.servidor && evento.persisted) window.location.reload();
  });
  window.addEventListener('pagehide', () => {
    cerrarMenu();
    autorizado = false;
    delete raiz.dataset.autorizado;
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
