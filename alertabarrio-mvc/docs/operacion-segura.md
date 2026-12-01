# Operación segura: base de datos, auditoría y respaldos

Preparación del paso 3. Trabajar con datos ficticios hasta completar la habilitación institucional. Las plantillas no modifican el PostgreSQL instalado, el firewall ni un alojamiento.

## Instalación nueva en una base exclusiva

1. El administrador crea una base nueva y vacía llamada, por ejemplo, `alertabarrio`. No usar `postgres`, una plantilla ni la base de otra aplicación.
2. Copiar `.env.admin.example` a `.env.admin`. Configurar la conexión administrativa a esa base, confirmar su nombre exacto y establecer tres claves distintas. `npm run db:configure` crea roles nuevos para propietario/migraciones, servidor y respaldo; se niega a reutilizar roles existentes o a modificar una base con datos. El bootstrap necesita un administrador de PostgreSQL solo para este momento.
3. Configurar `MIGRATION_DATABASE_URL` en `.env.admin` con el propietario y ejecutar `npm run db:demo`. Se aplican migraciones y permisos mínimos. Crear las cuentas iniciales con `npm run db:users` y sus claves personales desde el mismo archivo administrativo.
4. Configurar en `.env` únicamente la URL runtime, la clave MFA y las opciones del servidor. Generar la clave MFA con `npm run mfa:key` si aún no existe. El arranque rechaza credenciales administrativas o de respaldo en ese entorno y comprueba el rol de mínimos privilegios.
5. Arrancar `npm start`. Usar el [acceso con segundo factor](acceso-municipal.md).

La cuenta runtime puede gestionar reportes pero no borrar casos, modificar contraseñas/roles existentes ni crear tablas. Desde la migración 007 puede insertar cuentas y actualizar su indicador de actividad mediante las operaciones de Admin. Puede insertar eventos de seguridad, pero conserva prohibido su SELECT directo, cambio y borrado. Una función restringida entrega al panel Admin las columnas autorizadas de auditoría. El propietario puede administrar la base; sus credenciales requieren protección aparte. El rol de respaldo solo lee. Esta separación usa los [privilegios de PostgreSQL](https://www.postgresql.org/docs/current/ddl-priv.html); no es una protección frente a un administrador malicioso del motor.

En el alojamiento, ejecutar Node con una cuenta de sistema operativo sin permisos de administrador. Esa cuenta solo debe poder leer su configuración runtime; los archivos administrativos, de respaldo y de restauración deben quedar fuera de su alcance mediante ACL/permisos. Pueden guardarse fuera del proyecto y cargarse como variables del proceso administrativo. Tener varios archivos `.env` en una misma carpeta no acredita ese aislamiento por sí solo. En desarrollo local los comandos se prueban desde el perfil del operador; la separación de cuentas del sistema operativo sigue pendiente del despliegue.

Si ya hay una base con información, **no ejecutar el bootstrap sobre ella**. Respaldar y ensayar antes una transición supervisada de propiedad y permisos. No se ha automatizado esa conversión. Las migraciones nuevas no deben editarse después de aplicarlas.

## Eventos de seguridad

La tabla `eventos_seguridad` registra fecha, evento, identificador interno de cuenta si existe, cuenta objetivo en altas/bajas, folio autorizado cuando corresponde y resultado. No almacena relatos VIF, direcciones, búsquedas, contraseña, OTP, tokens ni cuerpos HTTP. El evento login permitido representa el primer factor; el evento MFA permitido representa el acceso completo.

Los listados dejan constancia de cada VIF mostrado; abrir un detalle registra el acceso después de verificar el alcance municipal. Guardar gestión y su evento comparten transacción. Las lecturas y los éxitos de autenticación no se completan si falla su auditoría; se devuelve un error temporal. El cierre de sesión prevalece aunque no pueda escribirse su evento. Los rechazos anónimos se registran hasta 60 por minuto/proceso para evitar llenar la base; las respuestas 429 no producen una escritura por petición.

La bitácora no tiene consulta pública ni pantalla de exportación. El [panel Admin](admin-funcionarios.md) permite revisarla con filtros y páginas de solo lectura; el servidor comprueba el rol administrativo y registra la consulta. La función de PostgreSQL tiene sus tablas cualificadas, ruta de resolución restringida y ejecución pública revocada. Falta aprobar responsable, conservación, alertas y copia externa de auditoría. No se activan borrados automáticos. El historial de estados/notas es distinto de esta bitácora. Criterios de minimización: [OWASP Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).

## Respaldo cifrado y ensayo de recuperación

1. Copiar `.env.backup.example` a `.env.backup`, ajustar la conexión del rol backup y `PG_BIN` (directorio de `pg_dump`/`pg_restore` de la misma versión o compatible). Ejecutar `npm run backup:key` una vez.
2. Crear un archivo nuevo con `npm run backup:create -- RUTA_ABSOLUTA/fecha.abenc`. El directorio debe existir, estar protegido y fuera de la carpeta pública. No sobrescribe archivos existentes. La salida de `pg_dump` se cifra durante la escritura con AES-256-GCM; las tablas de sesiones y desafíos se incluyen sin datos. Cada proceso PostgreSQL tiene un máximo de quince minutos para evitar esperas sin límite; para una base grande se debe revisar la estrategia antes de operar.
3. Guardar la clave del respaldo por separado de los archivos y de la clave MFA. Un respaldo contiene hashes, secretos MFA cifrados y casos; conservarlo como información sensible. El volcado no incluye roles/contraseñas de PostgreSQL ni la clave MFA externa.
4. Para ensayar, un administrador crea una base nueva cuyo nombre comience por `alertabarrio_restore_`. Configurar `.env.restore` desde su ejemplo con ese destino, su confirmación exacta y la clave del respaldo. Ejecutar `npm run backup:restore -- RUTA_ABSOLUTA/fecha.abenc`.
5. La herramienta autentica el cifrado antes de ejecutar SQL, se niega a restaurar sobre tablas existentes y revoca sesiones/desafíos recuperados. Antes de restaurar funciones, retira su ejecución pública por defecto para el actor de recuperación; al terminar la revoca explícitamente. Así, `--no-acl` no convierte la función de auditoría en un acceso público. Verificar datos, propiedad y permisos en ese entorno antes de planificar una recuperación real. No promueve automáticamente la base de ensayo a producción.

Durante la recuperación hay un archivo temporal descifrado en el perfil del operador, eliminado al finalizar; en Windows, `mode:0600` no configura por sí solo las ACL. Antes del uso real, verificar ACL del perfil/directorio temporal, permisos del repositorio de respaldos y cifrado del dispositivo. La contraseña de conexión usa un archivo pgpass temporal, nunca argumentos del proceso; tampoco se imprime la salida de error que pudiera contener datos.

Un volcado lógico no reemplaza un plan de continuidad: faltan frecuencia, retención, copia externa, objetivos de recuperación y tareas programadas aprobados. No se crearon automatizaciones de respaldo ni se eliminan respaldos antiguos. Consultar [pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html) y [pg_restore](https://www.postgresql.org/docs/current/app-pgrestore.html).

## Red y HTTPS

Consultar las [plantillas de despliegue](despliegue/README.md). PostgreSQL debe quedar en loopback o una red privada con reglas explícitas; no basta ocultar su puerto en la interfaz. Los roles son globales al clúster: aislar conexiones con pg_hba/firewall sin cambiar reglas de otras bases.

El servidor solo acepta `TRUST_PROXY=loopback` cuando escucha en loopback y tiene un origen HTTPS configurado. Las conexiones PostgreSQL remotas requieren `sslmode=verify-full` y confianza en el certificado; se rechazan parámetros de URL que permitan cambiar host/usuario o duplicar opciones. Falta aplicar y validar estas plantillas en el alojamiento real.
