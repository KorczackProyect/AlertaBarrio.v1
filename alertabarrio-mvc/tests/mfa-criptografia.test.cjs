'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const {
  base32Encode, totp, verifyTotp, encryptSecret, decryptSecret,
  createRecoveryCodes, hashRecoveryCode, validateKey
} = require('../server/mfa');

const rfcSecret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

test('TOTP coincide con los seis vectores SHA1 de RFC 6238', () => {
  const vectors = [
    [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
    [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']
  ];
  for (const [seconds, expected] of vectors) {
    assert.equal(totp(rfcSecret, seconds * 1000, { digits: 8 }), expected);
    assert.equal(totp(rfcSecret, seconds * 1000), expected.slice(-6));
  }
});

test('TOTP admite un margen acotado y rechaza códigos ya consumidos', () => {
  const now = 1234567890 * 1000;
  const step = Math.floor(now / 30000);
  const actual = totp(rfcSecret, now);
  const previous = totp(rfcSecret, now - 30000);
  const next = totp(rfcSecret, now + 30000);
  assert.equal(verifyTotp(rfcSecret, actual, { now }), step);
  assert.equal(verifyTotp(rfcSecret, previous, { now }), step - 1);
  assert.equal(verifyTotp(rfcSecret, next, { now }), step + 1);
  assert.equal(verifyTotp(rfcSecret, actual, { now, lastStep: step }), null);
  assert.equal(verifyTotp(rfcSecret, previous, { now, lastStep: step }), null);
  assert.equal(verifyTotp(rfcSecret, actual, { now, lastStep: step + 1 }), null);
  assert.equal(verifyTotp(rfcSecret, totp(rfcSecret, now - 90000), { now }), null);
  for (const value of ['', '12345', '1234567', 'abcdef', null, { codigo: actual }]) {
    assert.equal(verifyTotp(rfcSecret, value, { now }), null);
  }
});

test('el secreto MFA se cifra con nonce independiente y se vincula a la cuenta', () => {
  const key = randomBytes(32).toString('hex');
  const otherKey = randomBytes(32).toString('hex');
  const user = '11111111-1111-4111-8111-111111111111';
  const encrypted = encryptSecret(rfcSecret, user, key);
  const second = encryptSecret(rfcSecret, user, key);
  assert.notEqual(encrypted, second);
  assert.equal(String(encrypted).includes(rfcSecret), false);
  assert.equal(decryptSecret(encrypted, user, key), rfcSecret);
  assert.throws(() => decryptSecret(encrypted, '22222222-2222-4222-8222-222222222222', key));
  assert.throws(() => decryptSecret(encrypted, user, otherKey));
  const text = String(encrypted);
  const at = Math.floor(text.length / 2);
  const altered = text.slice(0, at) + (text[at] === 'a' ? 'b' : 'a') + text.slice(at + 1);
  assert.throws(() => decryptSecret(altered, user, key));
});

test('el servidor rechaza una clave MFA ausente o de longitud incorrecta', () => {
  for (const key of [undefined, '', 'x'.repeat(64), 'a'.repeat(32), 'a'.repeat(66)]) {
    assert.throws(() => validateKey(key));
  }
  assert.doesNotThrow(() => validateKey(randomBytes(32).toString('hex')));
});

test('los códigos de recuperación son distintos, de alta entropía y vinculados al usuario', () => {
  const user = '11111111-1111-4111-8111-111111111111';
  const { codigos, hashes } = createRecoveryCodes(user);
  assert.equal(codigos.length, 10);
  assert.equal(hashes.length, 10);
  assert.equal(new Set(codigos).size, 10);
  assert.equal(new Set(hashes).size, 10);
  for (let i = 0; i < codigos.length; i++) {
    assert.match(codigos[i], /^[a-f0-9]{8}(?:-[a-f0-9]{8}){3}$/i);
    assert.match(hashes[i], /^[a-f0-9]{64}$/);
    assert.equal(hashRecoveryCode(codigos[i], user), hashes[i]);
    assert.equal(hashRecoveryCode(codigos[i].toLowerCase().replaceAll('-', ''), user), hashes[i]);
    assert.notEqual(hashRecoveryCode(codigos[i], 'otro-usuario'), hashes[i]);
    assert.equal(codigos.includes(hashes[i]), false);
  }
  assert.notDeepEqual(createRecoveryCodes(user).codigos, codigos);
  assert.equal(hashRecoveryCode('no-es-un-codigo', user), null);
});
