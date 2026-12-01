'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { createAuth, hashPassword } = require('../server/auth');
const { totp } = require('../server/mfa');

// Doble de almacenamiento para probar el contrato HTTP del router. No ejecuta
// SQL ni demuestra restricciones, aislamiento o bloqueos reales de PostgreSQL.
function memoryPool(initialUser, clock) {
  let state = { user: structuredClone(initialUser), sessions: new Map(), challenges: new Map(), recovery: new Set() };
  const copy = value => structuredClone(value);
  const result = rows => ({ rows, rowCount: rows.length });
  async function query(raw, args = []) {
    const sql = raw.replace(/\s+/g, ' ').trim();
    if (sql === 'SELECT id, password_hash FROM usuarios WHERE usuario = $1 AND activo') {
      return result(state.user.activo && state.user.usuario === args[0]
        ? [{ id: state.user.id, password_hash: state.user.password_hash }] : []);
    }
    if (sql.startsWith('SELECT * FROM usuarios WHERE id = $1 FOR UPDATE')) {
      return result(args[0] === state.user.id ? [copy(state.user)] : []);
    }
    if (sql === 'DELETE FROM desafios_mfa WHERE expira_en <= now()') {
      for (const [key, row] of state.challenges) if (row.expira_en <= clock()) state.challenges.delete(key);
      return result([]);
    }
    if (sql === 'DELETE FROM sesiones WHERE expira_en <= now()') {
      for (const [key, row] of state.sessions) if (row.expira_en <= clock()) state.sessions.delete(key);
      return result([]);
    }
    if (sql === 'DELETE FROM desafios_mfa WHERE usuario_id = $1') {
      for (const [key, row] of state.challenges) if (row.usuario_id === args[0]) state.challenges.delete(key);
      return result([]);
    }
    if (sql === 'DELETE FROM desafios_mfa WHERE token_hash = $1') {
      return { rows: [], rowCount: Number(state.challenges.delete(args[0])) };
    }
    if (sql === 'DELETE FROM sesiones WHERE token_hash = $1') {
      return { rows: [], rowCount: Number(state.sessions.delete(args[0])) };
    }
    if (sql === 'DELETE FROM sesiones WHERE usuario_id = $1') {
      for (const [key, row] of state.sessions) if (row.usuario_id === args[0]) state.sessions.delete(key);
      return result([]);
    }
    if (sql.startsWith('INSERT INTO desafios_mfa ')) {
      state.challenges.set(args[0], {
        token_hash: args[0], usuario_id: args[1], proposito: args[2], expira_en: clock() + 300000,
        intentos: 0, secreto_cifrado: null
      });
      return result([]);
    }
    if (sql === 'SELECT usuario_id FROM desafios_mfa WHERE token_hash = $1') {
      const row = state.challenges.get(args[0]);
      return result(row ? [{ usuario_id: row.usuario_id }] : []);
    }
    if (sql.startsWith('SELECT * FROM desafios_mfa WHERE token_hash = $1 AND usuario_id = $2')) {
      const row = state.challenges.get(args[0]);
      return result(row && row.usuario_id === args[1] && row.expira_en > clock() && row.intentos < 5 ? [copy(row)] : []);
    }
    if (sql === 'UPDATE desafios_mfa SET secreto_cifrado = $2 WHERE token_hash = $1') {
      state.challenges.get(args[0]).secreto_cifrado = args[1];
      return result([]);
    }
    if (sql === 'UPDATE desafios_mfa SET intentos = intentos + 1 WHERE token_hash = $1') {
      state.challenges.get(args[0]).intentos++;
      return result([]);
    }
    if (sql.startsWith('SELECT d.proposito FROM desafios_mfa d JOIN usuarios u ')) {
      const row = state.challenges.get(args[0]);
      const compatible = row && ((row.proposito === 'alta' && !state.user.mfa_activada_en) ||
        (row.proposito === 'verificacion' && state.user.mfa_activada_en));
      return result(compatible && row.expira_en > clock() && row.intentos < 5 && state.user.activo
        ? [{ proposito: row.proposito }] : []);
    }
    if (sql.startsWith('UPDATE usuarios SET mfa_secreto_cifrado = $2')) {
      Object.assign(state.user, { mfa_secreto_cifrado: args[1], mfa_activada_en: clock(), mfa_ultimo_paso: args[2] });
      return result([]);
    }
    if (sql === 'UPDATE usuarios SET mfa_ultimo_paso = $2 WHERE id = $1') {
      state.user.mfa_ultimo_paso = args[1];
      return result([]);
    }
    if (sql === 'DELETE FROM mfa_recuperacion WHERE usuario_id = $1') {
      state.recovery.clear();
      return result([]);
    }
    if (sql === 'INSERT INTO mfa_recuperacion (usuario_id, codigo_hash) VALUES ($1, $2)') {
      state.recovery.add(args[1]);
      return result([]);
    }
    if (sql === 'DELETE FROM mfa_recuperacion WHERE usuario_id = $1 AND codigo_hash = $2') {
      return { rows: [], rowCount: Number(args[0] === state.user.id && state.recovery.delete(args[1])) };
    }
    if (sql.startsWith('INSERT INTO sesiones ')) {
      state.sessions.set(args[0], { usuario_id: args[1], expira_en: clock() + args[2] * 1000, mfa_verificada_en: clock() });
      return result([]);
    }
    if (sql.startsWith('SELECT u.id, u.usuario, u.rol, u.municipalidad_id FROM sesiones s ')) {
      const session = state.sessions.get(args[0]);
      return result(session && session.expira_en > clock() && state.user.activo && state.user.mfa_activada_en &&
        session.mfa_verificada_en >= state.user.mfa_activada_en ? [copy(state.user)] : []);
    }
    throw new Error('SQL no representado por el doble de almacenamiento: ' + sql);
  }
  return {
    query,
    async connect() {
      let snapshot;
      return {
        async query(sql, args) {
          if (sql === 'BEGIN') { snapshot = copy(state); return result([]); }
          if (sql === 'COMMIT') { snapshot = null; return result([]); }
          if (sql === 'ROLLBACK') { state = snapshot; snapshot = null; return result([]); }
          return query(sql, args);
        },
        release() {}
      };
    }
  };
}

async function harness(t, { simulatedProxy = false } = {}) {
  let time = 1780000000000;
  const password = randomBytes(20).toString('hex');
  const user = {
    id: '11111111-1111-4111-8111-111111111111', usuario: 'muni.prueba', activo: true, rol: 'muni',
    municipalidad_id: '22222222-2222-4222-8222-222222222222', password_hash: await hashPassword(password),
    mfa_secreto_cifrado: null, mfa_activada_en: null, mfa_ultimo_paso: -1
  };
  const db = memoryPool(user, () => time);
  const auth = createAuth(db, { mfaKey: randomBytes(32).toString('hex'), secureCookies: false, now: () => time,
    audit: async () => {} }); // La auditoría real tiene su propia cobertura con PostgreSQL.
  const app = express();
  // Solo el harness de prueba puede simular orígenes distintos por cabecera.
  if (simulatedProxy) app.set('trust proxy', 'loopback');
  app.use(express.json({ limit: '16kb' }), auth.loadSession);
  app.use('/api/auth', auth.router);
  app.get('/privado', auth.requireAuth, (req, res) => res.json({ usuario: req.user }));
  const errors = [];
  app.use((error, req, res, next) => { errors.push(error); res.status(500).json({ error: 'Error de prueba' }); });
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(errors, []);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const cookies = new Map();
  async function request(route, { body, method = body ? 'POST' : 'GET', ip } = {}) {
    const response = await fetch(base + route, {
      method, headers: { origin: base, cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; '),
        ...(ip ? { 'X-Forwarded-For': ip } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [key, value] = cookie.split(';')[0].split('=');
      if (value) cookies.set(key, value); else cookies.delete(key);
    }
    return { status: response.status, headers: response.headers, data: response.status === 204 ? null : await response.json() };
  }
  const api = (route, body) => request('/api/auth/' + route, body === undefined ? {} : { body });
  const login = () => api('login', { usuario: user.usuario, clave: password });
  return { request, api, login, now: () => time, advance: ms => { time += ms; } };
}

async function enroll(h) {
  const login = await h.login();
  assert.deepEqual(login.data, { paso: 'configurar_mfa' });
  assert.equal(login.status, 200);
  assert.match(login.headers.getSetCookie().join(';'), /HttpOnly/i);
  assert.equal((await h.request('/privado')).status, 401);
  assert.deepEqual((await h.api('session')).data, { usuario: null });
  const setup = await h.api('mfa/setup', {});
  assert.equal(setup.status, 200);
  assert.equal((await h.api('mfa/setup', {})).data.secreto, setup.data.secreto);
  const confirm = await h.api('mfa/confirm', { codigo: totp(setup.data.secreto, h.now()) });
  assert.equal(confirm.status, 200);
  assert.equal(confirm.data.usuario.rol, 'muni');
  assert.equal(confirm.data.codigosRecuperacion.length, 10);
  assert.equal((await h.request('/privado')).status, 200);
  return { secreto: setup.data.secreto, recovery: confirm.data.codigosRecuperacion };
}

test('HTTP exige MFA, evita reusar TOTP y consume los códigos de recuperación una sola vez', async t => {
  const h = await harness(t);
  const { secreto, recovery } = await enroll(h);
  assert.equal((await h.api('logout', {})).status, 204);
  assert.equal((await h.request('/privado')).status, 401);
  h.advance(30000);
  assert.deepEqual((await h.login()).data, { paso: 'verificar_mfa' });
  assert.equal((await h.api('mfa/setup', {})).status, 401);
  await h.login(); // El intento de reabrir la configuración cancela el desafío anterior.
  const code = totp(secreto, h.now());
  assert.equal((await h.api('mfa/verify', { codigo: code })).status, 200);
  assert.equal((await h.api('mfa/verify', { codigo: code })).status, 401);
  assert.equal((await h.api('logout', {})).status, 204);
  await h.login();
  assert.equal((await h.api('mfa/verify', { codigo: code })).status, 401);
  assert.equal((await h.request('/privado')).status, 401);
  assert.equal((await h.api('mfa/verify', { recuperacion: recovery[0] })).status, 200);
  assert.equal((await h.request('/privado')).status, 200);
  await h.api('logout', {});
  await h.login();
  assert.equal((await h.api('mfa/verify', { recuperacion: recovery[0] })).status, 401);
  assert.equal((await h.request('/privado')).status, 401);
});

test('HTTP permite cancelar el alta y rechaza un desafío caducado', async t => {
  const h = await harness(t);
  await h.login();
  const setup = await h.api('mfa/setup', {});
  assert.equal(setup.status, 200);
  h.advance(300001);
  assert.deepEqual((await h.api('mfa/status')).data, { paso: 'credenciales' });
  assert.equal((await h.api('mfa/confirm', { codigo: totp(setup.data.secreto, h.now()) })).status, 401);
  await h.login();
  assert.deepEqual((await h.api('mfa/status')).data, { paso: 'configurar_mfa' });
  await h.api('logout', {});
  assert.deepEqual((await h.api('mfa/status')).data, { paso: 'credenciales' });
  assert.equal((await h.api('mfa/setup', {})).status, 401);
  assert.equal((await h.request('/privado')).status, 401);
});

test('HTTP invalida el desafío después de cinco códigos incorrectos', async t => {
  const h = await harness(t);
  const { secreto } = await enroll(h);
  await h.api('logout', {});
  h.advance(300001);
  await h.login();
  const valid = new Set([-30000, 0, 30000].map(delta => totp(secreto, h.now() + delta)));
  const invalid = valid.has('000000') ? '999999' : '000000';
  assert.equal(valid.has(invalid), false);
  for (let i = 0; i < 5; i++) assert.equal((await h.api('mfa/verify', { codigo: invalid })).status, 401);
  assert.deepEqual((await h.api('mfa/status')).data, { paso: 'credenciales' });
  assert.equal((await h.api('mfa/verify', { codigo: totp(secreto, h.now()) })).status, 401);
  assert.equal((await h.request('/privado')).status, 401);
});

test('HTTP limita intentos de contraseña contra una cuenta aunque cambie el origen', async t => {
  const h = await harness(t, { simulatedProxy: true });
  let first;
  for (let i = 1; i <= 6; i++) {
    const response = await h.request('/api/auth/login', {
      body: { usuario: 'muni.prueba', clave: 'intento-ficticio-incorrecto' }, ip: '192.0.2.' + i
    });
    assert.equal(response.status, 401);
    if (!first) first = response.data;
    else assert.deepEqual(response.data, first);
  }
  const limited = await h.request('/api/auth/login', {
    body: { usuario: 'muni.prueba', clave: 'intento-ficticio-incorrecto' }, ip: '192.0.2.7'
  });
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get('retry-after'), /^[1-9]\d*$/);
  assert.equal((await h.request('/privado')).status, 401);
  h.advance(15 * 60000 + 1);
  assert.equal((await h.login()).status, 200);
  assert.equal((await h.request('/privado')).status, 401);
});
