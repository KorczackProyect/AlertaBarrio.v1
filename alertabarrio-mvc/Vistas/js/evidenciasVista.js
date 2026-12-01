/* Consulta de archivos privados del caso. No conserva archivos ni enlaces públicos. */
(function (app) {
  'use strict';

  const limiteBytes = 10 * 1024 * 1024;
  const tipos = Object.freeze({
    'image/jpeg': 'Imagen JPEG', 'image/png': 'Imagen PNG', 'image/webp': 'Imagen WebP',
    'image/heic': 'Imagen HEIC', 'image/heif': 'Imagen HEIF',
    'video/mp4': 'Video MP4', 'video/webm': 'Video WebM',
    'audio/mpeg': 'Audio MP3', 'audio/mp4': 'Audio MP4', 'audio/ogg': 'Audio OGG',
    'audio/wav': 'Audio WAV', 'audio/amr': 'Audio AMR'
  });
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const folioSeguro = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
  let version = 0;
  let cancelacion;
  let espera;
  let objetoUrl;
  let actual;
  let inicializado = false;

  const elemento = id => document.getElementById(id);
  const mime = valor => typeof valor === 'string' ? valor.split(';')[0].trim().toLowerCase() : '';
  const peso = bytes => bytes < 1024 * 1024
    ? Math.max(1, Math.ceil(bytes / 1024)) + ' KB'
    : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024)) + ' MB';

  function liberar() {
    version++;
    cancelacion?.abort();
    cancelacion = undefined;
    clearTimeout(espera);
    const contenido = elemento('contenido-adjunto');
    contenido?.querySelectorAll('video, audio').forEach(medio => {
      medio.pause();
      medio.removeAttribute('src');
      medio.load();
    });
    contenido?.replaceChildren();
    if (objetoUrl) URL.revokeObjectURL(objetoUrl);
    objetoUrl = undefined;
  }

  function limpiar() {
    liberar();
    actual = undefined;
    const dialogo = elemento('visor-adjunto');
    if (dialogo?.open) dialogo.close();
  }

  function ruta(folio, id) {
    if (!folioSeguro.test(folio) || !uuid.test(id)) return undefined;
    const url = new URL('../api/reportes/' + encodeURIComponent(folio) + '/archivos/' + encodeURIComponent(id), window.location.href);
    return url.origin === window.location.origin && !url.search && !url.hash ? url.href : undefined;
  }

  function aviso(mensaje, error = false) {
    const estado = elemento('estado-adjunto');
    estado.textContent = mensaje;
    estado.setAttribute('role', error ? 'alert' : 'status');
    estado.classList.toggle('error-adjunto', error);
  }

  function fallo(mensaje, turno) {
    if (turno !== version || !elemento('visor-adjunto').open) return;
    liberar();
    elemento('contenido-adjunto').setAttribute('aria-busy', 'false');
    aviso(mensaje, true);
    elemento('reintentar-adjunto').hidden = false;
  }

  async function leerLimitado(respuesta, signal) {
    const declarado = respuesta.headers.get('Content-Length');
    if (declarado !== null && (!/^\d+$/.test(declarado) || Number(declarado) > limiteBytes)) {
      throw new Error('El archivo supera el límite de visualización de 10 MB.');
    }
    if (!respuesta.body) throw new Error('El archivo no está disponible. Vuelve a intentarlo.');
    const lector = respuesta.body.getReader();
    const partes = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await lector.read();
        if (signal.aborted) throw new DOMException('Solicitud cancelada', 'AbortError');
        if (done) break;
        total += value.byteLength;
        if (total > limiteBytes) {
          await lector.cancel();
          throw new Error('El archivo supera el límite de visualización de 10 MB.');
        }
        partes.push(value);
      }
    } finally {
      lector.releaseLock();
    }
    if (!total) throw new Error('El archivo está vacío o todavía no está disponible.');
    return new Blob(partes, { type: mime(respuesta.headers.get('Content-Type')) });
  }

  async function cargar() {
    if (!actual) return;
    liberar();
    const archivo = actual;
    const turno = version;
    const control = new AbortController();
    cancelacion = control;
    espera = setTimeout(() => control.abort(), 30000);
    elemento('reintentar-adjunto').hidden = true;
    elemento('contenido-adjunto').setAttribute('aria-busy', 'true');
    aviso('Cargando archivo de forma privada…');
    try {
      const respuesta = await fetch(archivo.url, {
        credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { Accept: archivo.tipoMime }, signal: control.signal
      });
      if (turno !== version) return;
      if (!respuesta.ok) {
        const mensaje = respuesta.status === 401 || respuesta.status === 403
          ? 'Tu sesión no permite consultar este archivo. Vuelve a iniciar sesión o consulta con la administración.'
          : respuesta.status === 404 ? 'Este archivo ya no está disponible para este caso.'
          : 'No se pudo cargar el archivo. Comprueba la conexión y vuelve a intentarlo.';
        throw new Error(mensaje);
      }
      if (mime(respuesta.headers.get('Content-Type')) !== archivo.tipoMime || !tipos[archivo.tipoMime]) {
        throw new Error('Este formato no se puede visualizar de forma segura. Puedes descargar el archivo para revisarlo.');
      }
      const blob = await leerLimitado(respuesta, control.signal);
      if (turno !== version || !elemento('visor-adjunto').open) return;
      objetoUrl = URL.createObjectURL(blob);
      const medio = document.createElement(archivo.tipoMime.startsWith('image/') ? 'img' : archivo.tipoMime.startsWith('video/') ? 'video' : 'audio');
      if (medio.tagName === 'IMG') medio.alt = 'Archivo adjunto: ' + archivo.nombre;
      else { medio.controls = true; medio.preload = 'metadata'; medio.setAttribute('aria-label', archivo.nombre); }
      medio.addEventListener('error', () => fallo('El navegador no puede mostrar este formato. Puedes descargarlo para abrirlo con una aplicación compatible.', turno), { once: true });
      medio.src = objetoUrl;
      elemento('contenido-adjunto').replaceChildren(medio);
      elemento('contenido-adjunto').setAttribute('aria-busy', 'false');
      aviso('Archivo listo para consultar.');
    } catch (error) {
      if (turno === version) fallo(control.signal.aborted
        ? 'La carga tardó demasiado. Comprueba la conexión y vuelve a intentarlo.'
        : error.message || 'No se pudo cargar el archivo. Vuelve a intentarlo.', turno);
    } finally {
      if (turno === version) { clearTimeout(espera); cancelacion = undefined; }
    }
  }

  function abrir(archivo) {
    limpiar();
    actual = archivo;
    elemento('titulo-adjunto').textContent = archivo.nombre;
    elemento('datos-adjunto').textContent = tipos[archivo.tipoMime] + ' · ' + peso(archivo.tamanoBytes);
    elemento('descargar-adjunto').href = archivo.url;
    elemento('visor-adjunto').showModal();
    void cargar();
  }

  function iniciar() {
    if (inicializado) return;
    inicializado = true;
    elemento('cerrar-adjunto').addEventListener('click', limpiar);
    elemento('visor-adjunto').addEventListener('close', () => {
      if (!elemento('visor-adjunto').open) { liberar(); actual = undefined; }
    });
    elemento('visor-adjunto').addEventListener('cancel', evento => { evento.preventDefault(); limpiar(); });
    elemento('reintentar-adjunto').addEventListener('click', () => void cargar());
    window.addEventListener('pagehide', limpiar);
    document.addEventListener('click', evento => {
      if (evento.target.closest('[data-cerrar-sesion]')) limpiar();
    }, true);
  }

  function mostrar(reporte) {
    const seccion = elemento('archivos-caso');
    if (!seccion || !elemento('visor-adjunto')) return;
    iniciar();
    limpiar();
    const lista = elemento('lista-adjuntos');
    lista.replaceChildren();
    const tieneLista = Array.isArray(reporte?.evidencias);
    seccion.hidden = !reporte || !tieneLista;
    const resumenDemo = document.querySelector('[data-evidencia]');
    if (resumenDemo) resumenDemo.hidden = !reporte || tieneLista;
    if (!reporte || !tieneLista) return;
    elemento('sin-adjuntos').hidden = reporte.evidencias.length !== 0;
    reporte.evidencias.forEach(datos => {
      const nodo = elemento('plantilla-adjunto').content.firstElementChild.cloneNode(true);
      const nombre = typeof datos?.nombre === 'string' && datos.nombre ? datos.nombre : 'Archivo adjunto';
      const tipoMime = mime(datos?.tipoMime);
      const tamanoBytes = datos?.tamanoBytes;
      const url = ruta(String(reporte.id || ''), typeof datos?.id === 'string' ? datos.id : '');
      const disponible = datos?.disponible === true && Boolean(url) && Boolean(tipos[tipoMime]) && Number.isSafeInteger(tamanoBytes) && tamanoBytes > 0 && tamanoBytes <= limiteBytes;
      nodo.querySelector('[data-nombre-adjunto]').textContent = nombre;
      nodo.querySelector('[data-meta-adjunto]').textContent = (tipos[tipoMime] || 'Formato no disponible') + (Number.isSafeInteger(tamanoBytes) && tamanoBytes > 0 ? ' · ' + peso(tamanoBytes) : '');
      const estado = nodo.querySelector('[data-estado-adjunto]');
      estado.textContent = disponible ? 'Disponible' : datos?.disponible === false ? 'Pendiente de recepción' : 'No disponible para consulta';
      estado.dataset.disponible = String(disponible);
      const acciones = nodo.querySelector('[data-acciones-adjunto]');
      acciones.hidden = !disponible;
      if (disponible) {
        const archivo = { nombre, tipoMime, tamanoBytes, url };
        const ver = nodo.querySelector('[data-ver-adjunto]');
        ver.setAttribute('aria-label', 'Ver ' + nombre);
        ver.addEventListener('click', () => abrir(archivo));
        const descargar = nodo.querySelector('[data-descargar-adjunto]');
        descargar.href = url;
        descargar.setAttribute('aria-label', 'Descargar ' + nombre);
      }
      lista.append(nodo);
    });
  }

  app.EvidenciasVista = Object.freeze({ mostrar, limpiar });
})(window.AlertaBarrio = window.AlertaBarrio || {});
