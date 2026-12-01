/* Coordina la contraseña, el segundo factor y la recuperación sin guardar secretos en el navegador. */
(async function (app) {
  'use strict';
  if (!await app.AccesoController.listo) return;

  const cliente = app.Cliente;
  const formulario = document.getElementById('formulario-login');
  const usuario = document.getElementById('usuario-login');
  const clave = document.getElementById('clave-login');
  const error = document.getElementById('error-login');
  const mostrar = document.getElementById('mostrar-clave');
  const ingresar = formulario.querySelector('[type="submit"]');
  const titulo = document.getElementById('titulo-login');
  const ayuda = document.getElementById('ayuda-login');
  const panel = document.getElementById('panel-mfa');
  const configuracion = document.getElementById('configuracion-mfa');
  const secreto = document.getElementById('secreto-mfa');
  const cuenta = document.getElementById('cuenta-mfa');
  const formMfa = document.getElementById('formulario-mfa');
  const codigo = document.getElementById('codigo-mfa');
  const codigoRecuperacion = document.getElementById('codigo-recuperacion');
  const verificar = document.getElementById('verificar-mfa');
  const usarRecuperacion = document.getElementById('usar-recuperacion');
  const cancelar = document.getElementById('cancelar-mfa');
  const reintentar = document.getElementById('reintentar-mfa');
  const panelCodigos = document.getElementById('codigos-recuperacion');
  const listaCodigos = document.getElementById('lista-recuperacion');
  const guardada = document.getElementById('recuperacion-guardada');
  const continuar = document.getElementById('continuar-mfa');
  let fase = 'credenciales';
  let recuperacion = false;
  let configurada = false;
  let ocupado = false;
  let identidadPendiente = null;

  function avisar(problema) {
    error.textContent = problema.message;
    error.hidden = false;
  }

  function limpiarSecretos() {
    clave.value = '';
    codigo.value = '';
    codigoRecuperacion.value = '';
    secreto.textContent = '';
    cuenta.textContent = '';
    listaCodigos.value = '';
    guardada.checked = false;
    identidadPendiente = null;
    configurada = false;
  }

  function bloquear(valor) {
    ocupado = valor;
    [ingresar, cancelar, usarRecuperacion, reintentar].forEach(boton => { boton.disabled = valor; });
    verificar.disabled = valor || (fase === 'configurar_mfa' && !configurada);
    continuar.disabled = valor || !guardada.checked || !identidadPendiente;
  }

  function elegirRecuperacion(valor) {
    recuperacion = valor;
    codigo.value = '';
    codigoRecuperacion.value = '';
    document.getElementById('campo-codigo-mfa').hidden = valor;
    document.getElementById('campo-recuperacion').hidden = !valor;
    codigo.required = !valor;
    codigoRecuperacion.required = valor;
    usarRecuperacion.textContent = valor ? 'Usar la aplicación autenticadora' : 'Usar un código de recuperación';
  }

  function cambiarFase(nueva) {
    if (!['credenciales', 'configurar_mfa', 'verificar_mfa', 'recuperacion'].includes(nueva)) {
      throw new Error('No se pudo reconocer el paso de acceso. Vuelve a iniciar sesión.');
    }
    limpiarSecretos();
    fase = nueva;
    elegirRecuperacion(false);
    error.hidden = true;
    formulario.hidden = fase !== 'credenciales';
    panel.hidden = !['configurar_mfa', 'verificar_mfa'].includes(fase);
    configuracion.hidden = fase !== 'configurar_mfa';
    reintentar.hidden = true;
    panelCodigos.hidden = fase !== 'recuperacion';
    usarRecuperacion.hidden = fase !== 'verificar_mfa';
    titulo.textContent = fase === 'credenciales' ? 'Iniciar sesión'
      : fase === 'configurar_mfa' ? 'Configura tu segundo factor'
      : fase === 'verificar_mfa' ? 'Confirma tu identidad' : 'Segundo factor activado';
    ayuda.textContent = fase === 'credenciales' ? 'Ingresa con tu cuenta para acceder a tu espacio de trabajo.'
      : fase === 'configurar_mfa' ? 'Vincula tu cuenta personal a una aplicación autenticadora.'
      : fase === 'verificar_mfa' ? 'Completa la verificación para entrar a la gestión municipal.'
      : 'Antes de continuar, guarda una copia privada de tus códigos de recuperación.';
    verificar.textContent = fase === 'configurar_mfa' ? 'Activar segundo factor' : 'Verificar y entrar';
    bloquear(ocupado);
  }

  async function cargarConfiguracion() {
    configurada = false;
    secreto.textContent = '';
    cuenta.textContent = '';
    reintentar.hidden = true;
    try {
      const datos = await cliente.solicitar('auth/mfa/setup', { metodo: 'POST', cuerpo: {} });
      if (typeof datos.secreto !== 'string' || !/^[A-Z2-7]{16,256}$/.test(datos.secreto)) {
        throw new Error('La configuración del autenticador no está disponible. Vuelve a intentarlo.');
      }
      secreto.textContent = datos.secreto;
      cuenta.textContent = [datos.emisor, datos.cuenta].filter(valor => typeof valor === 'string').join(' · ');
      configurada = true;
      codigo.focus();
    } catch (problema) {
      reintentar.hidden = false;
      throw problema;
    }
  }

  async function reanudar() {
    const { paso } = await cliente.solicitar('auth/mfa/status');
    cambiarFase(paso);
    if (fase === 'configurar_mfa') await cargarConfiguracion();
    else if (fase === 'verificar_mfa') codigo.focus();
  }

  async function errorMfa(problema) {
    codigo.value = '';
    codigoRecuperacion.value = '';
    if ([401, 409, 429].includes(problema.estado)) {
      try {
        const { paso } = await cliente.solicitar('auth/mfa/status');
        if (paso !== fase) {
          cambiarFase(paso);
          if (fase === 'configurar_mfa') await cargarConfiguracion();
        }
      } catch {
        // El error original permite reintentar sin revelar datos de la cuenta.
      }
    }
    avisar(problema);
    (fase === 'credenciales' ? clave : recuperacion ? codigoRecuperacion : codigo).focus();
  }

  function entrar(identidad) {
    if (!identidad || !['admin', 'muni'].includes(identidad.rol)) throw new Error('No se pudo confirmar el acceso.');
    limpiarSecretos();
    window.location.replace(app.AccesoController.inicio(identidad.rol));
  }

  mostrar.addEventListener('click', () => {
    const visible = clave.type === 'password';
    clave.type = visible ? 'text' : 'password';
    mostrar.textContent = visible ? 'Ocultar' : 'Mostrar';
    mostrar.setAttribute('aria-pressed', String(visible));
  });
  [formulario, formMfa].forEach(form => form.addEventListener('input', () => { error.hidden = true; }));
  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (ocupado) return;
    bloquear(true);
    error.hidden = true;
    const datos = { usuario: usuario.value, clave: clave.value };
    try {
      if (cliente.servidor) {
        const { paso } = await cliente.solicitar('auth/login', { metodo: 'POST', cuerpo: datos });
        cambiarFase(paso);
        if (fase === 'configurar_mfa') await cargarConfiguracion();
        else if (fase === 'verificar_mfa') codigo.focus();
      } else {
        const modelo = await cliente.cargarCredencialesDemo();
        const identidad = modelo.autenticar(datos.usuario, datos.clave);
        if (!identidad) throw new Error('Usuario o contraseña incorrectos.');
        app.SesionModel.iniciar(identidad);
        entrar(identidad);
      }
    } catch (problema) {
      if (fase === 'credenciales') {
        avisar(problema);
        clave.focus();
      } else await errorMfa(problema);
    } finally {
      clave.value = '';
      bloquear(false);
    }
  });
  formMfa.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (ocupado || (fase === 'configurar_mfa' && !configurada)) return;
    bloquear(true);
    error.hidden = true;
    try {
      const esAlta = fase === 'configurar_mfa';
      const cuerpo = recuperacion ? { recuperacion: codigoRecuperacion.value.trim() } : { codigo: codigo.value.trim() };
      const datos = await cliente.solicitar(esAlta ? 'auth/mfa/confirm' : 'auth/mfa/verify', { metodo: 'POST', cuerpo });
      if (!esAlta) entrar(datos.usuario);
      else {
        if (!datos.usuario || !Array.isArray(datos.codigosRecuperacion) || !datos.codigosRecuperacion.length ||
          datos.codigosRecuperacion.some(valor => typeof valor !== 'string')) {
          throw new Error('No pudimos mostrar los códigos de recuperación. Conserva el acceso a tu autenticador y contacta al encargado.');
        }
        cambiarFase('recuperacion');
        identidadPendiente = datos.usuario;
        listaCodigos.value = datos.codigosRecuperacion.join('\n');
        listaCodigos.focus();
      }
    } catch (problema) {
      await errorMfa(problema);
    } finally {
      codigo.value = '';
      codigoRecuperacion.value = '';
      bloquear(false);
    }
  });
  usarRecuperacion.addEventListener('click', () => {
    if (ocupado) return;
    elegirRecuperacion(!recuperacion);
    error.hidden = true;
    (recuperacion ? codigoRecuperacion : codigo).focus();
  });
  cancelar.addEventListener('click', async () => {
    if (ocupado) return;
    bloquear(true);
    try {
      await cliente.solicitar('auth/logout', { metodo: 'POST', cuerpo: {} });
      cambiarFase('credenciales');
      clave.focus();
    } catch (problema) {
      avisar(problema);
    } finally {
      bloquear(false);
    }
  });
  reintentar.addEventListener('click', async () => {
    if (ocupado) return;
    bloquear(true);
    error.hidden = true;
    try { await cargarConfiguracion(); } catch (problema) { await errorMfa(problema); }
    finally { bloquear(false); }
  });
  document.getElementById('seleccionar-recuperacion').addEventListener('click', () => {
    listaCodigos.focus();
    listaCodigos.select();
  });
  guardada.addEventListener('change', () => { continuar.disabled = ocupado || !guardada.checked || !identidadPendiente; });
  continuar.addEventListener('click', () => {
    if (!ocupado && guardada.checked && identidadPendiente) entrar(identidadPendiente);
  });
  window.addEventListener('pagehide', limpiarSecretos);

  if (cliente.servidor) {
    bloquear(true);
    try { await reanudar(); } catch (problema) { avisar(problema); }
    finally { bloquear(false); }
  }
})(window.AlertaBarrio);
