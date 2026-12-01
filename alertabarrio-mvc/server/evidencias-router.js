'use strict';

const { createEvidenciasModel } = require('./evidencias-model');
const { UUID_V4, TIPOS_MIME, claveHash, validarContenido, disposicionDescarga } = require('./evidencias-validacion');
const { createUploadGate, createDownloadGate, recibirBinario } = require('./evidencias-subida');
const { createReportLimit } = require('./reportes-limite');
const folioValido = value => /^AB-[A-Z0-9-]{1,40}$/i.test(value);

function registrarEvidencias(router, pool, { auth, gestion, alcance, audit, noEncontrado }) {
  const modelo = createEvidenciasModel(pool), entrar = createUploadGate();
  const descargar = createDownloadGate();
  const consultar = createReportLimit({ perOrigin: { capacity: 120, windowMs: 60000 }, global: { capacity: 600, windowMs: 60000 } });
  const anonimoNoEncontrado = res => res.status(404).json({ error: 'No se encontró el adjunto.' });
  const reserva = req => folioValido(req.params.folio) && UUID_V4.test(req.params.idCliente) && claveHash(req.get('Idempotency-Key'))
    ? modelo.reserva(req.params.folio, req.params.idCliente.toLowerCase(), req.get('Idempotency-Key')) : null;
  const cerrarSubida = (req, res, status, error) => {
    // No drenar cuerpos rechazados: cerrar esta conexión después de la respuesta.
    res.set('Connection', 'close');
    req.pause();
    res.once('finish', () => { if (!req.complete) req.destroy(); });
    return res.status(status).json({ error });
  };
  router.get('/reportes/:folio/evidencias/:idCliente/estado', auth.requireSameOrigin, async (req, res) => {
    const espera = consultar(req.ip);
    if (espera) return res.set('Retry-After', String(espera)).status(429).json({ error: 'Espera un momento antes de consultar nuevamente.' });
    const archivo = await reserva(req);
    return archivo ? res.json({ recibida: archivo.recibida }) : anonimoNoEncontrado(res);
  });
  router.put('/reportes/:folio/evidencias/:idCliente', auth.requireSameOrigin, async (req, res) => {
    const espera = consultar(req.ip);
    if (espera) {
      res.set('Retry-After', String(espera));
      return cerrarSubida(req, res, 429, 'Espera un momento antes de intentar nuevamente.');
    }
    // El secreto de envío permite completar únicamente un slot declarado; nunca leerlo.
    const archivo = await reserva(req);
    if (!archivo) return cerrarSubida(req, res, 404, 'No se encontró el adjunto.');
    const mime = req.get('Content-Type');
    if (!TIPOS_MIME.includes(mime) || mime !== archivo.tipo_mime || req.get('Content-Encoding')) {
      return cerrarSubida(req, res, 415, 'El formato del archivo no coincide con el declarado.');
    }
    const esperado = Number(archivo.tamano_bytes), longitud = req.get('Content-Length');
    if (longitud !== undefined && (!/^\d+$/.test(longitud) || Number(longitud) !== esperado)) {
      return cerrarSubida(req, res, Number(longitud) > esperado ? 413 : 422, 'El tamaño del archivo no coincide con el declarado.');
    }
    const cupo = entrar(req.ip, claveHash(req.get('Idempotency-Key')), esperado);
    if (cupo.status) {
      res.set('Retry-After', '60');
      return cerrarSubida(req, res, cupo.status, 'La recepción de archivos está ocupada. Intenta nuevamente en un momento.');
    }
    try {
      const contenido = await recibirBinario(req, esperado);
      if (!validarContenido(contenido, archivo)) return cerrarSubida(req, res, 422, 'El archivo no coincide con su tamaño, contenido o formato declarado.');
      const guardado = await modelo.guardar(archivo.id, contenido);
      return guardado ? res.json({ recibida: true }) : res.status(409).json({ error: 'El adjunto ya fue recibido con otro contenido.' });
    } catch (error) {
      if (error.status) return cerrarSubida(req, res, error.status, 'No se recibió el archivo completo dentro de los límites permitidos.');
      throw error;
    } finally { cupo.liberar(); }
  });
  router.get('/reportes/:folio/archivos/:id', gestion, alcance, async (req, res) => {
    if (!folioValido(req.params.folio) || !UUID_V4.test(req.params.id)) return noEncontrado(req, res);
    const archivo = await modelo.archivoAutorizado(req.municipio, req.params.folio, req.params.id);
    if (!archivo) return noEncontrado(req, res);
    const cupo = descargar(req.user.id, Number(archivo.tamano_bytes));
    if (cupo.status) return res.set('Retry-After', '60').status(cupo.status).json({ error: 'La descarga de archivos está ocupada. Intenta nuevamente en un momento.' });
    let plazo;
    const liberar = () => { clearTimeout(plazo); cupo.liberar(); };
    res.once('finish', liberar); res.once('close', liberar);
    try {
      // No se consulta la columna binaria si falla la auditoría o la autorización.
      await audit('lectura_reporte', { usuarioId: req.user.id, reporteFolio: req.params.folio });
      if (res.destroyed) { liberar(); return; }
      const contenido = await modelo.contenido(archivo.id);
      if (!contenido) { liberar(); return noEncontrado(req, res); }
      if (res.destroyed) { liberar(); return; }
      res.set({ 'Content-Type': archivo.tipo_mime, 'Content-Length': String(contenido.length),
        'Content-Disposition': disposicionDescarga(archivo.nombre_original), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
      // Un lector lento no puede retener uno de los cuatro buffers indefinidamente.
      plazo = setTimeout(() => res.destroy(), 60000); plazo.unref?.();
      return res.end(contenido);
    } catch (error) { liberar(); throw error; }
  });
}

module.exports = { registrarEvidencias };
