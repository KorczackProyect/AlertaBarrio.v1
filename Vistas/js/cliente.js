/* Conexión al servidor y selección del modo de la interfaz. */
(function (app) {
  'use strict';

  const modo = window.AlertaBarrioConfig?.modo;
  const servidor = modo === 'servidor';
  const demo = modo === 'demo';
  document.documentElement.dataset.modo = servidor ? 'servidor' : demo ? 'demo' : 'indefinido';
  let credencialesDemo;

  async function solicitar(ruta, { metodo = 'GET', cuerpo, cabeceras = {}, signal, formato = 'json' } = {}) {
    let respuesta;
    const cancelacion = new AbortController();
    const cancelarExterno = () => cancelacion.abort();
    if (signal?.aborted) cancelarExterno();
    else signal?.addEventListener('abort', cancelarExterno, { once: true });
    const espera = setTimeout(() => cancelacion.abort(), 15000);
    try {
      const Accept = formato === 'csv' ? 'text/csv' : 'application/json';
      respuesta = await fetch(new URL('../api/' + ruta, window.location.href), {
        method: metodo,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: cuerpo === undefined ? { ...cabeceras, Accept } : {
          ...cabeceras, Accept, 'Content-Type': 'application/json'
        },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: cancelacion.signal
      });
      if (respuesta.ok && formato === 'csv') {
        if (respuesta.headers.get('Content-Type')?.split(';')[0] !== 'text/csv') throw new Error('Archivo no válido.');
        return await respuesta.blob();
      }
      const datos = respuesta.status === 204 ? {} : await respuesta.json();
      if (respuesta.ok) return datos;
      const error = new Error(typeof datos?.error === 'string' ? datos.error : 'La solicitud no pudo completarse.');
      error.estado = respuesta.status;
      const esperaEnvios = Number(respuesta.headers.get('Retry-After'));
      if (Number.isInteger(esperaEnvios) && esperaEnvios > 0 && esperaEnvios <= 3600) error.reintentarEn = esperaEnvios;
      if (respuesta.status === 429 && Number.isInteger(esperaEnvios) && esperaEnvios > 0 && esperaEnvios <= 3600) {
        error.message += ' Puedes volver a intentar en ' + esperaEnvios + ' segundos.';
      }
      throw error;
    } catch (error) {
      if (error.estado) throw error;
      const problema = new Error('No se pudo obtener una respuesta del servidor. Comprueba la conexión e inténtalo nuevamente.');
      problema.estado = respuesta?.ok ? undefined : respuesta?.status;
      throw problema;
    } finally {
      clearTimeout(espera);
      signal?.removeEventListener('abort', cancelarExterno);
    }
  }

  function cargarCredencialesDemo() {
    if (!demo) return Promise.reject(new Error('El acceso de demostración está deshabilitado.'));
    if (app.UsuarioModel) return Promise.resolve(app.UsuarioModel);
    credencialesDemo ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '../Modelos/usuarioModel.js';
      script.onload = () => resolve(app.UsuarioModel);
      script.onerror = () => {
        credencialesDemo = undefined;
        script.remove();
        reject(new Error('No se pudo cargar el acceso de demostración.'));
      };
      document.head.append(script);
    });
    return credencialesDemo;
  }

  app.Cliente = Object.freeze({ servidor, demo, solicitar, cargarCredencialesDemo });
})(window.AlertaBarrio = window.AlertaBarrio || {});
