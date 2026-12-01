/* Comprueba solo un contador autorizado; no recarga casos ni conserva sus datos. */
(function (app) {
  'use strict';

  function crear({ consultar, cambio }) {
    const intervalo = 15000;
    let base = null, observado = null, errores = 0, proximaConsulta = 0;
    let version = 0, temporizador, cancelacion;
    let detenido = false, suspendido = false, fueraDePagina = false, sesionVencida = false;
    let estado = 'normal', mensaje = '', ultimoEstado = '';
    const disponible = () => !detenido && !suspendido && !fueraDePagina && !sesionVencida && base !== null
      && document.visibilityState !== 'hidden' && navigator.onLine !== false;

    function publicar() {
      const datos = { nuevos: detenido ? 0 : Math.max(0, (observado ?? base ?? 0) - (base ?? 0)),
        estado: detenido ? 'inactivo' : estado, mensaje };
      const firma = JSON.stringify(datos);
      if (firma !== ultimoEstado) { ultimoEstado = firma; cambio(datos); }
    }
    function cancelar() {
      version++;
      clearTimeout(temporizador);
      cancelacion?.abort();
      cancelacion = undefined;
    }
    function planificar(espera = intervalo) {
      clearTimeout(temporizador);
      if (!disponible()) return;
      temporizador = setTimeout(comprobar, Math.max(espera, proximaConsulta - Date.now(), 0));
    }
    async function comprobar() {
      if (!disponible() || cancelacion) return;
      const turno = version;
      const control = new AbortController();
      cancelacion = control;
      let espera = intervalo;
      try {
        const datos = await consultar(control.signal);
        if (turno !== version || !disponible()) return;
        if (!Number.isSafeInteger(datos?.total) || datos.total < 0) throw new Error('Contador no válido.');
        observado = datos.total;
        errores = 0; proximaConsulta = 0; estado = 'normal'; mensaje = '';
        publicar();
      } catch (error) {
        if (turno !== version || control.signal.aborted) return;
        if (error.estado === 401 || error.estado === 403) {
          sesionVencida = true; estado = 'sesion';
          mensaje = 'Tu sesión ya no permite comprobar nuevos reportes. Conserva lo que escribiste e inicia sesión nuevamente.';
        } else {
          errores++;
          espera = Math.min(120000, intervalo * Math.pow(2, Math.min(errores, 3)));
          if (Number.isInteger(error.reintentarEn) && error.reintentarEn > 0 && error.reintentarEn <= 3600) {
            espera = Math.max(espera, error.reintentarEn * 1000);
          }
          proximaConsulta = Date.now() + espera;
          estado = 'error'; mensaje = 'No se pudo comprobar si llegaron reportes. Se volverá a intentar automáticamente; tu edición se conserva.';
        }
        publicar();
      } finally {
        if (turno === version) { cancelacion = undefined; planificar(espera); }
      }
    }
    function cambioEntorno() {
      cancelar();
      if (navigator.onLine === false) {
        if (!sesionVencida) { estado = 'sinConexion'; mensaje = 'Sin conexión. La comprobación se reanudará al recuperarla; tu edición se conserva.'; }
        publicar();
      } else {
        if (estado === 'sinConexion') { estado = 'normal'; mensaje = ''; publicar(); }
        planificar(0);
      }
    }
    const ocultar = () => { fueraDePagina = true; cancelar(); };
    const volver = () => { fueraDePagina = false; cambioEntorno(); };
    document.addEventListener('visibilitychange', cambioEntorno);
    window.addEventListener('online', cambioEntorno);
    window.addEventListener('offline', cambioEntorno);
    window.addEventListener('pagehide', ocultar);
    window.addEventListener('pageshow', volver);

    return Object.freeze({
      confirmarTotal(total) {
        if (detenido || !Number.isSafeInteger(total) || total < 0) return;
        cancelar();
        base = total;
        observado = Math.max(observado ?? total, total);
        errores = 0; sesionVencida = false; estado = 'normal'; mensaje = '';
        publicar(); planificar();
      },
      suspender() { suspendido = true; cancelar(); },
      reanudar() { if (!detenido) { suspendido = false; cambioEntorno(); } },
      detener() {
        detenido = true; cancelar();
        document.removeEventListener('visibilitychange', cambioEntorno);
        window.removeEventListener('online', cambioEntorno);
        window.removeEventListener('offline', cambioEntorno);
        window.removeEventListener('pagehide', ocultar);
        window.removeEventListener('pageshow', volver);
        publicar();
      }
    });
  }

  app.AvisosReportes = Object.freeze({ crear });
})(window.AlertaBarrio = window.AlertaBarrio || {});
