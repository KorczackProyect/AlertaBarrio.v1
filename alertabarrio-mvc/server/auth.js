'use strict';

const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { transaction } = require('./db');
const { createLoginLimiter } = require('./login-limite');
const { createAudit } = require('./auditoria');
const {
  validateKey, base32Encode, verifyTotp, encryptSecret, decryptSecret,
  createRecoveryCodes, hashRecoveryCode
} = require('./mfa');

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const hashFormat = /^scrypt1\$([0-9a-f]{32})\$([0-9a-f]{64})$/;
const sessionTokenFormat = /^[0-9a-f]{64}$/;
const dummyHash = `scrypt1$${randomBytes(16).toString('hex')}$${randomBytes(32).toString('hex')}`;

function normalizeUsername(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,63}$/.test(normalized) ? normalized : null;
}

function validPassword(value) {
  return typeof value === 'string' && Buffer.byteLength(value) > 0 && Buffer.byteLength(value) <= 256;
}

async function hashPassword(password) {
  if (!validPassword(password)) throw new TypeError('Contraseña fuera del rango admitido.');
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 32, scryptOptions);
  return `scrypt1$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, encodedHash) {
  if (!validPassword(password)) return false;
  const supplied = typeof encodedHash === 'string' ? hashFormat.exec(encodedHash) : null;
  const [, salt, expected] = supplied || hashFormat.exec(dummyHash);
  const key = await deriveKey(password, Buffer.from(salt, 'hex'), 32, scryptOptions);
  return timingSafeEqual(key, Buffer.from(expected, 'hex')) && Boolean(supplied);
}

function cookieToken(cookieHeader, name) {
  if (typeof cookieHeader !== 'string') return null;
  const tokens = cookieHeader.split(';').map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  if (tokens.length !== 1) return null;
  const token = tokens[0].slice(name.length + 1);
  return sessionTokenFormat.test(token) ? token : null;
}

function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }
function publicUser(row) { return { id: row.id, usuario: row.usuario, rol: row.rol, municipalidadId: row.municipalidad_id }; }

function createAuth(db, {
  secureCookies = process.env.NODE_ENV === 'production', publicOrigin, mfaKey,
  sessionSeconds = 8 * 60 * 60, maxAttempts = 12, maxAccountAttempts = 6,
  attemptWindowMs = 15 * 60 * 1000, now = Date.now, audit = createAudit(db)
} = {}) {
  validateKey(mfaKey);
  const router = require('express').Router();
  const cookieName = secureCookies ? '__Host-alertabarrio' : 'alertabarrio_session';
  const challengeCookie = secureCookies ? '__Host-alertabarrio_desafio' : 'alertabarrio_desafio';
  const cookieOptions = { httpOnly: true, secure: secureCookies, sameSite: 'lax', path: '/' };
  const origin = publicOrigin ? new URL(publicOrigin) : null;
  if (origin && (!['https:', 'http:'].includes(origin.protocol) || origin.username || origin.password)) {
    throw new TypeError('PUBLIC_ORIGIN debe ser un origen HTTP o HTTPS.');
  }
  if (!Number.isInteger(sessionSeconds) || sessionSeconds < 1 || sessionSeconds > 7 * 24 * 60 * 60) {
    throw new TypeError('Duración de sesión inválida.');
  }
  const loginLimit = createLoginLimiter({ perIp: maxAttempts, perAccount: maxAccountAttempts, windowMs: attemptWindowMs, now });
  const factorLimit = createLoginLimiter({ perIp: 12, perAccount: 5, windowMs: 5 * 60000, now });
  let activeChecks = 0, nextCleanup = 0;
  const asyncHandler = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const loginError = { error: 'Usuario o contraseña incorrectos.' };
  const challengeError = { error: 'El código o el desafío no es válido. Vuelve a iniciar sesión si es necesario.' };
  const paso = challenge => challenge.proposito === 'alta' ? 'configurar_mfa' : 'verificar_mfa';
  const tokenFrom = req => cookieToken(req.get('cookie'), challengeCookie);
  const clearChallenge = res => res.clearCookie(challengeCookie, cookieOptions);
  const json = (req, res, next) => req.is('application/json') ? next() : res.status(415).json({ error: 'Usa el formato JSON.' });
  const softAudit = (evento, meta) => typeof audit.bestEffort === 'function'
    ? audit.bestEffort(evento, meta)
    : Promise.resolve().then(() => audit(evento, meta)).catch(() => false);

  function requireSameOrigin(req, res, next) {
    const requestOrigin = req.get('origin');
    const expected = origin?.origin || `${req.protocol}://${req.get('host')}`;
    if (req.get('sec-fetch-site') === 'cross-site' || (requestOrigin && requestOrigin !== expected)) {
      return res.status(403).json({ error: 'Origen no permitido.' });
    }
    return next();
  }

  const loadSession = asyncHandler(async (req, res, next) => {
    req.user = null;
    const token = cookieToken(req.get('cookie'), cookieName);
    if (token) {
      const { rows } = await db.query(`
        SELECT u.id, u.usuario, u.rol, u.municipalidad_id
        FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token_hash = $1 AND s.expira_en > now() AND u.activo
          AND u.mfa_activada_en IS NOT NULL AND s.mfa_verificada_en >= u.mfa_activada_en`, [tokenHash(token)]);
      if (rows[0]) req.user = publicUser(rows[0]);
    }
    next();
  });
  const requireAuth = asyncHandler(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.user) {
      await softAudit('acceso_denegado', { resultado: 'rechazado' });
      return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    }
    return next();
  });
  function requireRole(...roles) {
    return asyncHandler(async (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      if (!req.user) {
        await softAudit('acceso_denegado', { resultado: 'rechazado' });
        return res.status(401).json({ error: 'Inicia sesión para continuar.' });
      }
      if (!roles.includes(req.user.rol)) {
        await softAudit('acceso_denegado', { usuarioId: req.user.id, resultado: 'rechazado' });
        return res.status(403).json({ error: 'Acceso no autorizado.' });
      }
      return next();
    });
  }

  // Todas las operaciones de MFA toman primero el bloqueo del usuario. La segunda
  // consulta vuelve a comprobar el reto para impedir carreras con un nuevo login.
  async function lockedChallenge(client, hash) {
    const first = await client.query('SELECT usuario_id FROM desafios_mfa WHERE token_hash = $1', [hash]);
    if (!first.rows[0]) return null;
    const user = (await client.query('SELECT * FROM usuarios WHERE id = $1 FOR UPDATE', [first.rows[0].usuario_id])).rows[0];
    if (!user?.activo) return null;
    const challenge = (await client.query(`
      SELECT * FROM desafios_mfa WHERE token_hash = $1 AND usuario_id = $2
      AND expira_en > now() AND intentos < 5 FOR UPDATE`, [hash, user.id])).rows[0];
    return challenge ? { user, challenge } : null;
  }
  async function issueSession(client, user, old) {
    const token = randomBytes(32).toString('hex');
    if (old) await client.query('DELETE FROM sesiones WHERE token_hash = $1', [tokenHash(old)]);
    await client.query(`INSERT INTO sesiones (token_hash, usuario_id, expira_en, mfa_verificada_en)
      VALUES ($1, $2, now() + ($3::integer * interval '1 second'), now())`, [tokenHash(token), user.id, sessionSeconds]);
    return token;
  }
  function complete(res, result) {
    clearChallenge(res);
    res.cookie(cookieName, result.token, { ...cookieOptions, maxAge: sessionSeconds * 1000 });
    return res.json({ usuario: publicUser(result.user), ...(result.codigos ? { codigosRecuperacion: result.codigos } : {}) });
  }
  async function invalidAttempt(client, challenge) {
    if (challenge.intentos >= 4) {
      await client.query('DELETE FROM desafios_mfa WHERE token_hash = $1', [challenge.token_hash]);
    } else await client.query('UPDATE desafios_mfa SET intentos = intentos + 1 WHERE token_hash = $1', [challenge.token_hash]);
    return { invalid: true, clear: challenge.intentos >= 4, usuarioId: challenge.usuario_id };
  }
  async function failure(res, result) {
    if (result.clear) clearChallenge(res);
    if (result.retry) return res.set('Retry-After', String(result.retry)).status(429).json({ error: 'Demasiados intentos. Intenta más tarde.' });
    await softAudit('mfa', { usuarioId: result.usuarioId || null, resultado: 'rechazado' });
    return res.status(401).json(challengeError);
  }

  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.post('/login', requireSameOrigin, json, asyncHandler(async (req, res) => {
    const usuario = normalizeUsername(req.body?.usuario);
    const password = req.body?.password ?? req.body?.clave;
    const retry = loginLimit(req.ip, usuario);
    if (retry) return res.set('Retry-After', String(retry)).status(429).json({ error: 'Demasiados intentos. Intenta más tarde.' });
    if (!usuario || !validPassword(password)) {
      await softAudit('login', { resultado: 'rechazado' });
      return res.status(401).json(loginError);
    }
    if (activeChecks >= 6) return res.set('Retry-After', '2').status(503).json({ error: 'Servicio ocupado. Intenta nuevamente.' });
    let row, matches;
    activeChecks++;
    try {
      row = (await db.query('SELECT id, password_hash FROM usuarios WHERE usuario = $1 AND activo', [usuario])).rows[0];
      matches = await verifyPassword(password, row?.password_hash);
    } finally { activeChecks--; }
    if (!matches) {
      await softAudit('login', { resultado: 'rechazado' });
      return res.status(401).json(loginError);
    }
    const result = await transaction(db, async client => {
      const user = (await client.query('SELECT * FROM usuarios WHERE id = $1 FOR UPDATE', [row.id])).rows[0];
      if (!user?.activo || user.password_hash !== row.password_hash) return null;
      if (now() >= nextCleanup) {
        await client.query('DELETE FROM desafios_mfa WHERE expira_en <= now()');
        await client.query('DELETE FROM sesiones WHERE expira_en <= now()');
        nextCleanup = now() + 15 * 60000;
      }
      const old = cookieToken(req.get('cookie'), cookieName);
      if (old) await client.query('DELETE FROM sesiones WHERE token_hash = $1', [tokenHash(old)]);
      await client.query('DELETE FROM desafios_mfa WHERE usuario_id = $1', [user.id]);
      const token = randomBytes(32).toString('hex');
      const proposito = user.mfa_activada_en ? 'verificacion' : 'alta';
      await client.query(`INSERT INTO desafios_mfa (token_hash, usuario_id, proposito, expira_en)
        VALUES ($1, $2, $3, now() + interval '5 minutes')`, [tokenHash(token), user.id, proposito]);
      await audit('login', { usuarioId: user.id }, client);
      return { token, proposito };
    });
    if (!result) {
      await softAudit('login', { resultado: 'rechazado' });
      return res.status(401).json(loginError);
    }
    res.clearCookie(cookieName, cookieOptions);
    res.cookie(challengeCookie, result.token, { ...cookieOptions, maxAge: 5 * 60000 });
    return res.json({ paso: paso(result) });
  }));

  router.get('/mfa/status', asyncHandler(async (req, res) => {
    const token = tokenFrom(req);
    if (!token) return res.json({ paso: 'credenciales' });
    const { rows } = await db.query(`
      SELECT d.proposito FROM desafios_mfa d JOIN usuarios u ON u.id = d.usuario_id
      WHERE d.token_hash = $1 AND d.expira_en > now() AND d.intentos < 5 AND u.activo
        AND ((d.proposito = 'alta' AND u.mfa_activada_en IS NULL)
          OR (d.proposito = 'verificacion' AND u.mfa_activada_en IS NOT NULL))`, [tokenHash(token)]);
    if (!rows[0]) clearChallenge(res);
    return res.json({ paso: rows[0] ? paso(rows[0]) : 'credenciales' });
  }));

  router.post('/mfa/setup', requireSameOrigin, json, asyncHandler(async (req, res) => {
    const token = tokenFrom(req);
    if (!token) return failure(res, { invalid: true });
    const result = await transaction(db, async client => {
      const state = await lockedChallenge(client, tokenHash(token));
      if (!state || state.user.mfa_activada_en || state.challenge.proposito !== 'alta') return null;
      let encrypted = state.challenge.secreto_cifrado;
      if (!encrypted) {
        encrypted = encryptSecret(base32Encode(randomBytes(20)), state.user.id, mfaKey);
        await client.query('UPDATE desafios_mfa SET secreto_cifrado = $2 WHERE token_hash = $1', [tokenHash(token), encrypted]);
      }
      return { secreto: decryptSecret(encrypted, state.user.id, mfaKey), cuenta: state.user.usuario };
    });
    if (!result) return failure(res, { invalid: true, clear: true });
    const emisor = 'Alerta Barrio';
    const params = new URLSearchParams({ secret: result.secreto, issuer: emisor, algorithm: 'SHA1', digits: '6', period: '30' });
    return res.json({ ...result, emisor, uri: 'otpauth://totp/' + encodeURIComponent(emisor + ':' + result.cuenta) + '?' + params });
  }));

  router.post('/mfa/confirm', requireSameOrigin, json, asyncHandler(async (req, res) => {
    const token = tokenFrom(req);
    if (!token) return failure(res, { invalid: true });
    const result = await transaction(db, async client => {
      const state = await lockedChallenge(client, tokenHash(token));
      if (!state || state.user.mfa_activada_en || state.challenge.proposito !== 'alta') return { invalid: true, clear: true };
      const retry = factorLimit(req.ip, state.user.usuario);
      if (retry) return { retry };
      const { user, challenge } = state;
      const step = challenge.secreto_cifrado
        ? verifyTotp(decryptSecret(challenge.secreto_cifrado, user.id, mfaKey), req.body?.codigo, { now: now() }) : null;
      if (step === null) return invalidAttempt(client, challenge);
      const recovery = createRecoveryCodes(user.id);
      await client.query(`UPDATE usuarios SET mfa_secreto_cifrado = $2, mfa_activada_en = now(), mfa_ultimo_paso = $3
        WHERE id = $1`, [user.id, challenge.secreto_cifrado, step]);
      await client.query('DELETE FROM desafios_mfa WHERE usuario_id = $1', [user.id]);
      await client.query('DELETE FROM sesiones WHERE usuario_id = $1', [user.id]);
      await client.query('DELETE FROM mfa_recuperacion WHERE usuario_id = $1', [user.id]);
      for (const hash of recovery.hashes) {
        await client.query('INSERT INTO mfa_recuperacion (usuario_id, codigo_hash) VALUES ($1, $2)', [user.id, hash]);
      }
      await audit('mfa_activada', { usuarioId: user.id }, client);
      return { user, token: await issueSession(client, user, null), codigos: recovery.codigos };
    });
    return result.invalid || result.retry ? failure(res, result) : complete(res, result);
  }));

  router.post('/mfa/verify', requireSameOrigin, json, asyncHandler(async (req, res) => {
    const token = tokenFrom(req);
    if (!token) return failure(res, { invalid: true });
    const result = await transaction(db, async client => {
      const state = await lockedChallenge(client, tokenHash(token));
      if (!state || !state.user.mfa_activada_en || state.challenge.proposito !== 'verificacion') return { invalid: true, clear: true };
      const retry = factorLimit(req.ip, state.user.usuario);
      if (retry) return { retry };
      const { user, challenge } = state;
      let accepted = false;
      if (req.body?.codigo !== undefined && req.body?.recuperacion === undefined) {
        const step = verifyTotp(decryptSecret(user.mfa_secreto_cifrado, user.id, mfaKey), req.body.codigo,
          { now: now(), lastStep: user.mfa_ultimo_paso });
        if (step !== null) {
          await client.query('UPDATE usuarios SET mfa_ultimo_paso = $2 WHERE id = $1', [user.id, step]);
          accepted = true;
        }
      } else if (req.body?.recuperacion !== undefined && req.body?.codigo === undefined) {
        const hash = hashRecoveryCode(req.body.recuperacion, user.id);
        if (hash) accepted = (await client.query('DELETE FROM mfa_recuperacion WHERE usuario_id = $1 AND codigo_hash = $2', [user.id, hash])).rowCount === 1;
      }
      if (!accepted) return invalidAttempt(client, challenge);
      await client.query('DELETE FROM desafios_mfa WHERE usuario_id = $1', [user.id]);
      const old = cookieToken(req.get('cookie'), cookieName);
      await audit('mfa', { usuarioId: user.id }, client);
      return { user, token: await issueSession(client, user, old) };
    });
    return result.invalid || result.retry ? failure(res, result) : complete(res, result);
  }));

  router.get('/session', (req, res) => res.json({ usuario: req.user }));
  router.post('/logout', requireSameOrigin, asyncHandler(async (req, res) => {
    const session = cookieToken(req.get('cookie'), cookieName);
    const challenge = tokenFrom(req);
    if (session) await db.query('DELETE FROM sesiones WHERE token_hash = $1', [tokenHash(session)]);
    if (challenge) await db.query('DELETE FROM desafios_mfa WHERE token_hash = $1', [tokenHash(challenge)]);
    // La revocación prevalece si el almacén de auditoría está caído.
    await softAudit('logout', { usuarioId: req.user?.id || null });
    res.clearCookie(cookieName, cookieOptions);
    clearChallenge(res);
    return res.status(204).end();
  }));

  return { router, loadSession, requireAuth, requireRole, requireSameOrigin };
}

module.exports = { createAuth, hashPassword, normalizeUsername, verifyPassword };
