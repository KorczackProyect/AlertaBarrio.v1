'use strict';
const { Router } = require('express');
const { hashPassword } = require('./auth');
const { createAdminModel } = require('./admin-model');
const { createAdminLimit } = require('./admin-limite');
const validar = require('./admin-validacion');

function createAdminRouter(pool, auth, audit) {
  const router = Router(), modelo = createAdminModel(pool, audit), cupos = createAdminLimit();
  router.use(auth.loadSession, auth.requireRole('admin'));
  router.use((req, res, next) => {
    const cupo = cupos(req.user.id);
    if (cupo.status) return res.set('Retry-After', String(cupo.espera)).status(cupo.status).json({ error: 'Se alcanzó el límite temporal de administración. Intenta más tarde.' });
    next();
  });
  const json = (req, res, next) => req.is('application/json') ? next() : res.status(415).json({ error: 'Envía los datos en formato JSON.' });
  router.get('/usuarios', async (req, res) => {
    const consulta = validar.usuarios(req.query);
    if (consulta.error) return res.status(400).json({ error: consulta.error });
    res.json(await modelo.listar(req.user.id, consulta.datos));
  });
  router.post('/usuarios', auth.requireSameOrigin, json, async (req, res) => {
    const validacion = validar.alta(req.body);
    if (validacion.error) return res.status(400).json({ error: validacion.error });
    const cupo = cupos(req.user.id, true);
    if (cupo.status) return res.set('Retry-After', String(cupo.espera)).status(cupo.status).json({ error: 'La creación de funcionarios está ocupada. Intenta nuevamente más tarde.' });
    try {
      const { password, ...datos } = validacion.datos;
      const result = await modelo.crear(req.user.id, datos, await hashPassword(password));
      if (result.error === 'municipalidad') return res.status(400).json({ error: 'Selecciona una municipalidad activa.' });
      if (result.error === 'duplicado') return res.status(409).json({ error: 'Ese nombre de usuario ya existe. Búscalo antes de intentar crear otra cuenta.' });
      return res.status(201).json(result);
    } finally { cupo.liberar(); }
  });
  router.patch('/usuarios/:id', auth.requireSameOrigin, json, async (req, res) => {
    const validacion = validar.baja(req.params.id, req.body);
    if (validacion.error) return res.status(400).json({ error: validacion.error });
    const result = await modelo.desactivar(req.user.id, validacion.datos.id);
    if (result.error === 'no_encontrado') return res.status(404).json({ error: 'No se encontró el funcionario.' });
    if (result.error === 'administrador') return res.status(409).json({ error: 'Las cuentas administradoras no se desactivan desde esta pantalla.' });
    return res.json(result);
  });
  router.get('/auditoria', async (req, res) => {
    const consulta = validar.auditoria(req.query);
    if (consulta.error) return res.status(400).json({ error: consulta.error });
    res.json(await modelo.auditoria(req.user.id, consulta.datos));
  });
  router.use((error, req, res, next) => error.adminDenied
    ? res.status(403).json({ error: 'La cuenta ya no tiene acceso administrativo.' }) : next(error));
  return router;
}
module.exports = { createAdminRouter };
