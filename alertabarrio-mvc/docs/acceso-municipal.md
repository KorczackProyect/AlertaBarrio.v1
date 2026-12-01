# Acceso municipal reforzado

Esta protección pertenece al servidor local de Alerta Barrio. La demo de HTML y la publicada en GitHub Pages conservan su acceso de maqueta.

## Preparación y actualización

1. Conserva la configuración de PostgreSQL y crea la clave maestra con `npm run mfa:key`. Se guarda en `.env` sin imprimirse. Si la clave ya existe, el comando la conserva. No la reemplaces para resolver un fallo de login.
2. Aplica `npm run db:migrate` sobre la base exclusiva de Alerta Barrio. La migración 002 añade el almacenamiento de MFA y revoca las sesiones anteriores; no cambia las contraseñas ni elimina reportes. No edites migraciones ya aplicadas.
3. Protege `.env` mediante permisos del sistema operativo y conserva la clave maestra en otro respaldo cifrado. El bloqueo de Git no protege por sí solo el archivo. El servidor no inicia sin una clave de 32 bytes en hexadecimal.
4. Para las dos primeras cuentas, `npm run db:users` admite `SEED_ADMIN_USERNAME` y `SEED_MUNI_USERNAME` en `.env.admin`, junto a sus claves SEED y la conexión del propietario. Esos secretos no deben cargarse en el servidor web. Usa nombres personales internos y entrega una contraseña nueva a cada titular por un canal seguro; no compartas la cuenta entre funcionarios.

La clave maestra cifra los secretos TOTP en PostgreSQL. Es distinta de la contraseña del funcionario. Perderla o cambiarla sin un procedimiento de recifrado impedirá usar los autenticadores existentes; no hay rotación automática implementada.

## Primer acceso de cada titular

Después de la contraseña correcta, aparece la configuración del segundo factor, sin acceso a datos de gestión. Introduce la clave manual en una aplicación autenticadora compatible con TOTP: seis dígitos y períodos de treinta segundos. Escribe el código actual para confirmar la vinculación.

La clave solo se muestra durante ese desafío de alta y no vuelve a entregarse a cuentas ya vinculadas. La activación genera diez códigos de recuperación que se muestran una sola vez. Guárdalos en un lugar privado separado del teléfono y confirma antes de continuar. Ni la clave ni los códigos se guardan en el almacenamiento del navegador; si recargas, la lista deja de estar disponible.

La primera vinculación exige una entrega institucional controlada: quien conozca la contraseña de una cuenta aún sin vincular podría registrar su propio autenticador. Verificar la identidad del funcionario y completar la vinculación juntos antes de habilitar uso real. Esta primera alta no es un mecanismo de recuperación de identidad.

## Accesos posteriores

El servidor exige contraseña y después un código TOTP no utilizado. El código solo es aceptado una vez por cuenta, incluso si se intenta en otro desafío. Se admite una tolerancia temporal acotada; mantener sincronizada la hora del servidor y del teléfono.

El desafío vence a los cinco minutos y permite hasta cinco fallos. Cancelarlo revoca ese paso. Iniciar un login nuevo reemplaza el desafío anterior del mismo usuario y, cuando se presenta su cookie, revoca la sesión anterior del navegador. La sesión de gestión solo se emite al completar el segundo factor y vence como máximo a las ocho horas. Cerrar sesión la revoca en el servidor.

## Recuperación y bajas

Si conservas la contraseña pero no tienes el autenticador, el botón de recuperación acepta uno de los diez códigos. Cada código sirve una sola vez y en PostgreSQL solo se almacena su hash. El código de recuperación sustituye al TOTP para ese acceso, no a la contraseña y no cambia el autenticador vinculado.

No hay un restablecimiento público de contraseña o de MFA. Si pierdes ambos factores, interviene el responsable institucional con verificación de identidad; debe acordarse un procedimiento antes del piloto real. No desactivar MFA ni entregar accesos mediante una llamada o correo sin esa verificación. No se ha añadido un endpoint que permita omitir el segundo factor.

La baja de un funcionario desactiva su cuenta y revoca sesiones y desafíos; no basta ocultar su menú. El servidor comprueba que la cuenta siga activa al consultar una sesión. El [panel Admin](admin-funcionarios.md) incorpora altas y bajas municipales desde la migración 007. La sustitución del autenticador y el restablecimiento de contraseñas mantienen pendiente su procedimiento institucional y su implementación.

## Límites temporales

Hay dos contadores independientes para contraseña: hasta 12 intentos por origen de red y 6 por cuenta en quince minutos. Se cuentan también los accesos correctos para acotar la generación de desafíos. En MFA se limita a 12 intentos por origen y 5 por cuenta en cinco minutos, además de los fallos máximos persistidos en cada desafío. Los rechazos indican cuánto esperar; no hay un bloqueo permanente de la cuenta.

Los contadores están en memoria por proceso, con claves HMAC y capacidad acotada. Son independientes por dirección y por cuenta, por lo que rotar direcciones no permite multiplicar los intentos de una cuenta dentro del mismo proceso. IPv6 se agrupa por /64 y una conexión compartida puede compartir cupo. Para varias instancias hay que centralizar esos contadores y configurar correctamente el proxy antes del despliegue.

## Verificación y límites de alcance

Las pruebas incluyen vectores TOTP de [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238), cifrado autenticado, códigos de recuperación y límites independientes. Las pruebas HTTP con almacén simulado verifican el flujo, pero no sustituyen la validación de SQL, bloqueos y concurrencia en PostgreSQL real. La integración completa requiere `TEST_DATABASE_URL` y, para comprobar las pantallas con navegador, Playwright.

La verificación inicial tuvo 40 pruebas satisfactorias y quedó sin PostgreSQL/navegador por los límites de uso y del entorno. Al retomar el paso 3 se ejecutó satisfactoriamente la integración con PostgreSQL real y Edge, incluyendo el acceso MFA y los permisos municipales. El [estado de verificación del paso 3](estado-paso3-2026-11-18.md) registra el resultado completo más reciente. Son pruebas con datos ficticios; no acreditan la configuración del futuro alojamiento.

Esta implementación sigue la separación entre contraseña y segundo factor y la recuperación de un solo uso descritas en [OWASP MFA](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html). TOTP puede ser robado mediante phishing; no ofrece la resistencia al phishing de una passkey. El segundo factor de esta aplicación es independiente del acceso al Portal ANCI y no acredita por sí mismo cumplimiento de la Ley 21.663.
