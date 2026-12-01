'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

function configurarClave(envPath, examplePath, keyName = 'MFA_ENCRYPTION_KEY') {
  if (!['MFA_ENCRYPTION_KEY', 'BACKUP_ENCRYPTION_KEY'].includes(keyName)) throw new Error('Nombre de clave no permitido.');
  try { fs.copyFileSync(examplePath, envPath, fs.constants.COPYFILE_EXCL); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (fs.lstatSync(envPath).isSymbolicLink()) throw new Error('La configuración debe ser un archivo local, no un enlace.');
  const contenido = fs.readFileSync(envPath, 'utf8');
  const patron = new RegExp('^\\s*(?:export\\s+)?' + keyName + '\\s*=[^\\r\\n]*$', 'gm');
  const campos = [...contenido.matchAll(patron)];
  if (campos.length > 1) throw new Error('La configuración contiene más de una ' + keyName + '; revísala manualmente.');
  const valor = campos[0]?.[0].split('=').slice(1).join('=').trim().replace(/^(["'])(.*)\1$/, '$2');
  if (valor) {
    if (!/^[0-9a-f]{64}$/i.test(valor)) throw new Error('Ya existe una clave de cifrado no válida; no se reemplazó.');
    return false;
  }
  const linea = keyName + '=' + randomBytes(32).toString('hex');
  const eol = contenido.includes('\r\n') ? '\r\n' : '\n';
  const actualizado = campos.length ? contenido.replace(patron, linea) :
    contenido + (contenido.endsWith('\n') ? '' : eol) + linea + eol;
  const temporal = path.join(path.dirname(envPath), '.env.mfa-' + randomBytes(8).toString('hex'));
  try {
    fs.writeFileSync(temporal, actualizado, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporal, envPath);
  } finally {
    if (fs.existsSync(temporal)) fs.unlinkSync(temporal);
  }
  return true;
}

if (require.main === module) {
  const project = path.resolve(__dirname, '..');
  try {
    const creada = configurarClave(path.join(project, '.env'), path.join(project, '.env.example'));
    console.log(creada ? 'Clave MFA guardada en .env sin mostrarla. Protege el archivo y respalda la clave por separado.'
      : 'La clave MFA ya está configurada; se conservó sin cambios.');
  } catch (error) {
    console.error(error.code ? 'No se pudo guardar la configuración local (' + error.code + ').' : error.message);
    process.exitCode = 1;
  }
}

module.exports = { configurarClave };
