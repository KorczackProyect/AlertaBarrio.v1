'use strict';

const express = require('express');
const path = require('node:path');
const { createAuth } = require('./auth');
const { createReportLimit } = require('./reportes-limite');
const { createReportesRouter } = require('./reportes-router');
const { createAudit } = require('./auditoria');
const { createAdminRouter } = require('./admin-router');

const project = path.resolve(__dirname, '..');
const vista = name => '/Vistas/' + name + '.html';
const portal = usuario => vista(usuario?.rol === 'admin' ? 'admin' : usuario?.rol === 'muni' ? 'usuario-muni' : 'login');

function createApp(pool, {
  pilotCode = 'yungay', secureCookies = false, publicOrigin = undefined, reportLimit, mfaKey,
  audit = createAudit(pool), trustedLocalProxy = false, pilotProof,
  logError = error => console.error('Error interno de Alerta Barrio:', error.code || error.name)
} = {}) {
  const app = express();
  const auth = createAuth(pool, { secureCookies, publicOrigin, mfaKey, audit });
  if (trustedLocalProxy) app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (secureCookies && publicOrigin?.startsWith('https://')) {
      res.set('Strict-Transport-Security', 'max-age=31536000');
    }
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    });
    next();
  });
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  if (pilotProof) app.get('/api/piloto/conexion', pilotProof);
  const parseJson = express.json({ limit: '16kb' });
  // PUT se reserva para binarios: ni un Content-Type malicioso debe hacer que
  // el parser lea el cuerpo antes de comprobar la capacidad y el slot.
  app.use('/api', (req, res, next) => req.method === 'PUT' ? next() : parseJson(req, res, next));
  app.use('/api/auth', auth.loadSession, auth.router);
  app.use('/api/admin', createAdminRouter(pool, auth, audit));
  app.use('/api', createReportesRouter(pool, auth, pilotCode, createReportLimit(reportLimit), audit));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no disponible.' }));

  app.get('/app-config.js', (req, res) => res.set('Cache-Control', 'no-store')
    .type('js').send("window.AlertaBarrioConfig = Object.freeze({ modo: 'servidor' });"));
  const assets = { index: false, dotfiles: 'ignore', redirect: false };
  for (const dir of ['Vistas/css', 'Vistas/js', 'controlador']) {
    app.use('/' + dir, express.static(path.join(project, dir), assets));
  }
  for (const model of ['sesion', 'incidencia', 'reporte', 'municipalidad', 'borrador', 'gestionPendiente', 'admin', 'informe']) {
    const asset = '/Modelos/' + model + 'Model.js';
    app.get(asset, (req, res) => res.sendFile(asset.slice(1), { root: project }));
  }

  app.get(['/', '/index.html', vista('index')], auth.loadSession, (req, res) =>
    res.set('Cache-Control', 'no-store').redirect(portal(req.user)));
  for (const page of ['login', 'admin', 'usuario-muni', 'reportes-muni', 'app-movil']) {
    const canonical = vista(page);
    app.get('/' + page + '.html', (req, res) => res.redirect(canonical));
    app.get(canonical, auth.loadSession, (req, res) => {
      res.set('Cache-Control', 'no-store');
      const role = req.user?.rol;
      if (page === 'login' && role) return res.redirect(portal(req.user));
      if (page === 'admin' && role !== 'admin') return res.redirect(portal(req.user));
      if (['usuario-muni', 'reportes-muni'].includes(page) && role !== 'muni' && role !== 'admin') {
        return res.redirect(vista('login'));
      }
      if (page === 'app-movil' && role === 'muni') return res.redirect(portal(req.user));
      res.sendFile(canonical.slice(1), { root: project, cacheControl: false });
    });
  }

  app.use((req, res) => res.status(404).type('text').send('Página no disponible.'));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'El JSON enviado no es válido.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'El envío supera el límite permitido.' });
    if (error.status === 415) return res.status(415).json({ error: 'El formato de envío no es compatible.' });
    if (error.code === 'AUDIT_UNAVAILABLE') {
      logError(error);
      return res.status(503).json({ error: 'La operación de gestión no está disponible temporalmente. Intenta nuevamente.' });
    }
    if (error instanceof URIError || error.status === 400) return res.status(400).json({ error: 'La solicitud no es válida.' });
    logError(error);
    return res.status(500).json({ error: 'No pudimos completar la solicitud. Intenta nuevamente.' });
  });
  return app;
}

module.exports = { createApp };
