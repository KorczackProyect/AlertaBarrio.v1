'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDatabaseUrl } = require('../server/db');
const { validateRuntimeEnvironment, assertRuntimeRole } = require('../server/entorno-seguro');

test('las conexiones locales se aceptan y las remotas exigen verificación TLS', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(validateDatabaseUrl('postgresql://runtime@' + host + '/alertabarrio').pathname, '/alertabarrio');
    assert.doesNotThrow(() => validateDatabaseUrl('postgresql://runtime@' + host + '/alertabarrio?sslmode=disable'));
  }
  for (const host of ['192.0.2.1', '10.0.0.2', 'db.example.invalid']) {
    assert.throws(() => validateDatabaseUrl('postgresql://runtime@' + host + '/alertabarrio'), /verify-full/);
    assert.throws(() => validateDatabaseUrl('postgresql://runtime@' + host + '/alertabarrio?sslmode=disable'), /verify-full/);
    assert.doesNotThrow(() => validateDatabaseUrl('postgresql://runtime@' + host + '/alertabarrio?sslmode=verify-full'));
  }
  for (const value of ['require', 'prefer', 'allow', 'no-verify', '']) {
    assert.throws(() => validateDatabaseUrl('postgresql://runtime@localhost/alertabarrio?sslmode=' + value));
  }
});

test('las opciones de URL no pueden reemplazar el destino, la identidad o el modo TLS validado', () => {
  const base = 'postgresql://runtime@127.0.0.1/alertabarrio?';
  for (const name of ['host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'database', 'options', 'ssl', 'sslMode']) {
    assert.throws(() => validateDatabaseUrl(base + name + '=dato'), /parámetros no permitidos/);
  }
  for (const query of [
    'sslmode=verify-full&sslmode=disable',
    'sslmode=disable&sslmode=verify-full',
    'sslrootcert=uno&sslrootcert=dos'
  ]) assert.throws(() => validateDatabaseUrl(base + query), /repetidos/);
});

test('se rechazan controles de pgpass y se conserva una ruta de certificado con porcentaje literal', () => {
  for (const control of ['%0a', '%0d', '%00']) {
    for (const url of [
      'postgresql://cuenta' + control + '@localhost/alertabarrio',
      'postgresql://runtime:clave' + control + '@localhost/alertabarrio',
      'postgresql://runtime@localhost/base' + control,
      'postgresql://runtime@localhost/alertabarrio?sslrootcert=ruta' + control
    ]) assert.throws(() => validateDatabaseUrl(url));
  }
  for (const control of ['\n', '\r', '\0', '\t']) {
    assert.throws(() => validateDatabaseUrl('postgresql://runtime@local' + control + 'host/alertabarrio'));
  }
  const certificate = 'C:/certificados/100%propio.pem';
  const parsed = validateDatabaseUrl('postgresql://runtime@db.example.invalid/alertabarrio?sslmode=verify-full&sslrootcert=' + encodeURIComponent(certificate));
  assert.equal(parsed.searchParams.get('sslrootcert'), certificate);
});

test('una conexión debe identificar PostgreSQL y una base explícita sin fragmentos', () => {
  for (const url of [undefined, '', 'https://localhost/alertabarrio', 'postgresql://localhost',
    'postgresql:///alertabarrio', 'postgresql://localhost/alertabarrio#otro', 'postgresql://runtime:%zz@localhost/alertabarrio']) {
    assert.throws(() => validateDatabaseUrl(url));
  }
});

test('el entorno web rechaza credenciales administrativas, de semilla y de respaldo', () => {
  const names = [
    'MIGRATION_DATABASE_URL', 'DB_BOOTSTRAP_URL', 'DB_OWNER_PASSWORD', 'DB_RUNTIME_PASSWORD',
    'DB_BACKUP_PASSWORD', 'BACKUP_DATABASE_URL', 'RESTORE_DATABASE_URL', 'BACKUP_ENCRYPTION_KEY',
    'SEED_ADMIN_PASSWORD', 'SEED_MUNI_PASSWORD'
  ];
  for (const name of names) {
    assert.throws(() => validateRuntimeEnvironment({ [name]: 'solo-prueba' }), /configuración separados/);
  }
  assert.deepEqual(validateRuntimeEnvironment({ DATABASE_URL: 'postgresql://runtime@localhost/alertabarrio' }), { trustedLocalProxy: false });
});

test('solo se confía en el proxy de loopback con escucha local y un origen HTTPS completo', () => {
  assert.deepEqual(validateRuntimeEnvironment({
    HOST: '127.0.0.1', TRUST_PROXY: 'loopback', PUBLIC_ORIGIN: 'https://barrio.example.invalid'
  }), { trustedLocalProxy: true });
  assert.deepEqual(validateRuntimeEnvironment({
    HOST: '::1', TRUST_PROXY: 'loopback', PUBLIC_ORIGIN: 'https://barrio.example.invalid/'
  }), { trustedLocalProxy: true });
  for (const env of [
    { TRUST_PROXY: 'true' }, { TRUST_PROXY: '1' }, { TRUST_PROXY: '*' },
    { TRUST_PROXY: 'loopback' },
    { HOST: '0.0.0.0', TRUST_PROXY: 'loopback', PUBLIC_ORIGIN: 'https://barrio.example.invalid' },
    { HOST: 'localhost', TRUST_PROXY: 'loopback', PUBLIC_ORIGIN: 'https://barrio.example.invalid' },
    { TRUST_PROXY: 'loopback', PUBLIC_ORIGIN: 'http://barrio.example.invalid' },
    { PUBLIC_ORIGIN: 'https://barrio.example.invalid/ruta' },
    { PUBLIC_ORIGIN: 'https://barrio.example.invalid/?dato=1' },
    { PUBLIC_ORIGIN: 'https://barrio.example.invalid/#fragmento' },
    { PUBLIC_ORIGIN: 'https://cuenta:clave@barrio.example.invalid/' },
    { PUBLIC_ORIGIN: 'ftp://barrio.example.invalid' }
  ]) assert.throws(() => validateRuntimeEnvironment(env));
});

const safeRole = {
  nombre: 'alertabarrio_runtime', rolsuper: false, rolcreatedb: false, rolcreaterole: false,
  rolbypassrls: false, crea: false, borra: false, lee_audit: false, altera_audit: false,
  borra_audit: false, cambia_clave: false, miembro: false, inserta_audit: true, inserta_envio: true, asigna_sector: true,
  altera_gestiones: false, usa_gestiones: true, altera_evidencias: false, usa_evidencias: true,
  altera_cuentas: false, administra_funcionarios: true, consulta_audit: true
};

test('el arranque acepta solamente el rol runtime con permisos mínimos y escritura de auditoría', async () => {
  await assertRuntimeRole({ query: async () => ({ rows: [{ ...safeRole }] }) });
  await assertRuntimeRole({ query: async () => ({ rows: [{ ...safeRole, nombre: 'ab_runtime_propio' }] }) }, 'ab_runtime_propio');
  for (const privilege of ['rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolbypassrls', 'crea', 'borra',
    'lee_audit', 'altera_audit', 'borra_audit', 'cambia_clave', 'miembro', 'altera_gestiones', 'altera_evidencias', 'altera_cuentas']) {
    await assert.rejects(assertRuntimeRole({ query: async () => ({ rows: [{ ...safeRole, [privilege]: true }] }) }), /mínimos privilegios/);
  }
  for (const rows of [[], [{ ...safeRole, nombre: 'alertabarrio_owner' }], [{ ...safeRole, inserta_audit: false }],
    [{ ...safeRole, inserta_envio: false }], [{ ...safeRole, asigna_sector: false }], [{ ...safeRole, usa_gestiones: false }], [{ ...safeRole, usa_evidencias: false }],
    [{ ...safeRole, administra_funcionarios: false }], [{ ...safeRole, consulta_audit: false }]]) {
    await assert.rejects(assertRuntimeRole({ query: async () => ({ rows }) }), /mínimos privilegios/);
  }
});
