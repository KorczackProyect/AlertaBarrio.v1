'use strict';

const express = require('express');
const { createReportesModel } = require('./reportes-model');
const { createAudit } = require('./auditoria');
const { validarEnvio } = require('./envios-validacion');
const { validarConsulta, claveValida, sectorValido } = require('./gestion-validacion');
const { registrarEvidencias } = require('./evidencias-router');
const { createNovedadesLimit } = require('./novedades-limite');
const { consultarInforme } = require('./informes-model');
const Informe = require('../Modelos/informeModel');

const camposValidos = (body, campos) => body && typeof body === 'object' && !Array.isArray(body) &&
  Object.keys(body).every(key => campos.includes(key));
const texto = (body, campo, max) => typeof body[campo] === 'string' && body[campo].length <= max &&
  !body[campo].includes('\u0000') ? body[campo].trim() : null;
const json = (req, res, next) => req.is('application/json')
  ? next() : res.status(415).json({ error: 'Envía los datos en formato JSON.' });
const folioValido = folio => /^AB-[A-Z0-9-]{1,40}$/i.test(folio);

function createReportesRouter(pool, auth, pilotCode, consumeReportQuota, audit = createAudit(pool)) {
  const router = express.Router();
  const modelo = createReportesModel(pool, pilotCode);
  const cupoNovedades = createNovedadesLimit();
  const cupoInformes = createNovedadesLimit({ capacity: 20 });
  const softAudit = (evento, meta) => typeof audit.bestEffort === 'function'
    ? audit.bestEffort(evento, meta)
    : Promise.resolve().then(() => audit(evento, meta)).catch(() => false);
  const batchAudit = entries => typeof audit.batch === 'function' ? audit.batch(entries) :
    Promise.all(entries.map(entry => audit(entry.evento, entry.meta)));
  const gestion = [auth.loadSession, auth.requireRole('admin', 'muni')];
  const alcance = async (req, res, next) => {
    const user = req.user;
    if (user.rol === 'admin') req.municipio = null;
    else if (user.rol === 'muni' && typeof user.municipalidadId === 'string' && user.municipalidadId) {
      req.municipio = user.municipalidadId;
    } else {
      await softAudit('acceso_denegado', { usuarioId: user.id, resultado: 'rechazado' });
      return res.status(403).json({ error: 'No hay una municipalidad autorizada para esta cuenta.' });
    }
    next();
  };
  const noEncontrado = async (req, res) => {
    // No se guarda el folio pedido: podría ser ajeno a la municipalidad.
    await softAudit('acceso_denegado', { usuarioId: req.user.id, resultado: 'rechazado' });
    return res.status(404).json({ error: 'No se encontró el reporte.' });
  };
  registrarEvidencias(router, pool, { auth, gestion, alcance, audit, noEncontrado });

  router.get('/catalogo', async (req, res) => res.json(await modelo.catalogo()));
  router.get('/municipalidades', auth.loadSession, auth.requireRole('admin'), async (req, res) =>
    res.json({ municipalidades: await modelo.municipalidades() }));

  router.get('/reportes', gestion, alcance, async (req, res) => {
    const consulta = validarConsulta(req.query);
    if (consulta.error) return res.status(400).json({ error: consulta.error });
    const { offset, filtros } = consulta.datos;
    const bandeja = await modelo.listar(req.municipio, offset, filtros);
    await batchAudit([
      { evento: 'listado_reportes', meta: { usuarioId: req.user.id } },
      ...bandeja.reportes.filter(reporte => reporte.tipo === 'vif').map(reporte => ({
        evento: 'lectura_reporte', meta: { usuarioId: req.user.id, reporteFolio: reporte.id }
      }))
    ]);
    res.json(bandeja);
  });
  router.get('/reportes/novedades', gestion, alcance, async (req, res) => {
    const espera = cupoNovedades(req.user.id);
    if (espera) return res.set('Retry-After', String(espera)).status(429)
      .json({ error: 'La comprobación de nuevos reportes está ocupada. Espera un momento para reintentar.' });
    // Solo un agregado del alcance autorizado: no obtiene casos, VIF, ubicaciones
    // ni adjuntos y no genera una lectura de expediente por cada sondeo.
    res.json(await modelo.novedades(req.municipio));
  });
  router.get('/reportes/sectores', gestion, alcance, async (req, res) => {
    res.json({ sectores: await modelo.sectores(req.municipio) });
  });
  router.get(['/reportes/informes', '/reportes/informes.csv'], gestion, alcance, auth.requireSameOrigin, async (req, res) => {
    const { desde, hasta, agrupacion } = req.query;
    const filtros = { desde, hasta, agrupacion };
    const error = Informe.validar(filtros);
    if (error || Object.keys(req.query).some(key => !Object.hasOwn(filtros, key))) {
      return res.status(400).json({ error: error || 'Los filtros del informe no son válidos.' });
    }
    const espera = cupoInformes(req.user.id);
    if (espera) return res.set('Retry-After', String(espera)).status(429)
      .json({ error: 'Se alcanzó el límite temporal de informes.' });
    const informe = await consultarInforme(pool, req.municipio, filtros);
    await audit('listado_reportes', { usuarioId: req.user.id });
    if (!/\.csv\/?$/i.test(req.path)) return res.json({ informe });
    const archivo = `alertabarrio-${agrupacion}-${desde}-${hasta}.csv`;
    return res.set('Content-Disposition', `attachment; filename="${archivo}"`)
      .type('text/csv; charset=utf-8').send(Informe.csv(informe));
  });
  router.get('/reportes/:folio/gestiones/:clave', gestion, alcance, async (req, res) => {
    if (!folioValido(req.params.folio) || !claveValida(req.params.clave)) return noEncontrado(req, res);
    const confirmacion = await modelo.gestionConfirmada(req.municipio, req.user.id, req.params.folio, req.params.clave);
    if (!confirmacion) return noEncontrado(req, res);
    await audit('lectura_reporte', { usuarioId: req.user.id, reporteFolio: req.params.folio });
    return res.json(confirmacion);
  });
  router.get('/reportes/:folio', gestion, alcance, async (req, res) => {
    if (!folioValido(req.params.folio)) return noEncontrado(req, res);
    const reporte = await modelo.detalle(req.municipio, req.params.folio);
    if (!reporte) return noEncontrado(req, res);
    await audit('lectura_reporte', { usuarioId: req.user.id, reporteFolio: reporte.id });
    return res.json({ reporte });
  });
  router.post('/reportes', auth.requireSameOrigin, json, async (req, res) => {
    const validacion = validarEnvio(req.body, req.get('Idempotency-Key'));
    if (validacion.error) return res.status(400).json({ error: validacion.error });
    const retryAfter = consumeReportQuota(req.ip);
    if (retryAfter) {
      return res.set('Retry-After', String(retryAfter)).status(429).json({
        error: 'Se alcanzó el límite temporal de envíos. Espera un momento y vuelve a intentarlo.'
      });
    }
    const result = await modelo.crear(validacion.datos);
    if (result.error === 'conflicto_envio') {
      return res.status(409).json({ error: 'La identificación del envío ya corresponde a otro contenido. Revisa el intento pendiente antes de iniciar uno nuevo.' });
    }
    if (result.error === 'tipo') return res.status(400).json({ error: 'Selecciona un tipo de incidencia válido.' });
    if (result.error) return res.status(503).json({ error: 'El formulario piloto aún no está disponible.' });
    return res.status(201).json(result);
  });
  router.patch('/reportes/:folio', gestion, alcance, auth.requireSameOrigin, json, async (req, res) => {
    if (!folioValido(req.params.folio)) return noEncontrado(req, res);
    const body = req.body;
    if (!camposValidos(body, ['estado', 'nota', 'sectorId', 'motivo'])) {
      return res.status(400).json({ error: 'La actualización contiene campos no válidos.' });
    }
    const estado = Object.hasOwn(body, 'estado') ? texto(body, 'estado', 40) : '';
    const nota = Object.hasOwn(body, 'nota') ? texto(body, 'nota', 2000) : '';
    const motivo = Object.hasOwn(body, 'motivo') ? texto(body, 'motivo', 200) : '';
    let sectorId = body.sectorId;
    if (sectorId !== undefined && sectorId !== null) {
      if (!sectorValido(sectorId)) return res.status(400).json({ error: 'Selecciona un sector válido.' });
      sectorId = sectorId.toLowerCase();
    }
    const claveGestion = req.get('Idempotency-Key');
    if (claveGestion !== undefined && !claveValida(claveGestion)) {
      return res.status(400).json({ error: 'La identificación del guardado no es válida.' });
    }
    if (motivo === null || /[\x00-\x1f\x7f]/.test(motivo)) return res.status(400).json({ error: 'Escribe un motivo de hasta 200 caracteres en una sola línea.' });
    if (estado === null || nota === null || (!estado && !nota && sectorId === undefined)) {
      return res.status(400).json({ error: 'Selecciona un estado o un sector, o agrega una nota de hasta 2000 caracteres.' });
    }
    const result = await modelo.actualizar(req.municipio, req.user.id, req.params.folio, { estado, nota, sectorId, motivo, claveGestion },
      (client, reporte) => audit('gestion_reporte', { usuarioId: req.user.id, reporteFolio: reporte.id }, client),
      (client, reporte) => audit('lectura_reporte', { usuarioId: req.user.id, reporteFolio: reporte.id }, client));
    if (result.error === 'conflicto_gestion') return res.status(409).json({ error: 'La identificación del guardado ya corresponde a otra operación. Comprueba el guardado pendiente antes de editar.' });
    if (result.error === 'sector') return res.status(400).json({ error: 'El sector debe estar activo y pertenecer a la municipalidad del caso.' });
    if (result.error === 'motivo') return res.status(400).json({ error: 'Indica por qué el caso queda No concluido.' });
    if (result.error === 'motivo_estado') return res.status(400).json({ error: 'El motivo corresponde a un cambio a No concluido. Actualiza el caso para revisar su estado.' });
    if (result.error) return res.status(400).json({ error: 'Selecciona un estado editable válido.' });
    return result.reporte ? res.json(result) : noEncontrado(req, res);
  });
  return router;
}

module.exports = { createReportesRouter };
