# Preparación del alojamiento HTTPS y la red

Estas son plantillas del proyecto, no una configuración aplicada al equipo o a la municipalidad. No se instalaron Caddy ni certificados, no se abrieron puertos y no se modificó el PostgreSQL existente.

## Un servidor con Caddy y Node en la misma máquina

El [Caddyfile de ejemplo](Caddyfile.example) termina HTTPS y reenvía hacia Node en `127.0.0.1:3000`. El operador debe sustituir el dominio de ejemplo, acreditar su control, configurar DNS y permitir solo los puertos necesarios del proxy. La obtención y renovación automática de certificados depende de los requisitos de [HTTPS automático de Caddy](https://caddyserver.com/docs/automatic-https).

Configurar en la aplicación:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
PUBLIC_ORIGIN=https://DOMINIO-INSTITUCIONAL
TRUST_PROXY=loopback
```

El dominio es un marcador que se reemplaza, sin incluir ruta ni credenciales. `PUBLIC_ORIGIN` debe coincidir exactamente con la dirección publicada.

El proxy sobrescribe `X-Forwarded-For`, `X-Forwarded-Proto` y `X-Forwarded-Host`; no confía en valores enviados por cualquier cliente. Node solo debe aceptar conexiones locales y confiar en ese salto. Así los límites de envío no agrupan automáticamente a todos los visitantes como si fueran Caddy. El comportamiento de las cabeceras está descrito en la [documentación de reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).

Si el alojamiento usa otro proxy, balanceador, contenedor o varios nodos, este diseño no se aplica sin revisión. No cambiarlo por `trust proxy=true` ni exponer el puerto de Node a Internet.

Antes de habilitarlo: validar la configuración con el binario instalado de Caddy, comprobar certificado y redirección HTTP→HTTPS desde un equipo externo autorizado, comprobar que el puerto de Node no sea accesible desde Internet y probar cookies Secure y el origen correcto. Caddy no está instalado en este entorno, por lo que la plantilla no se ha validado con su ejecutable.

## PostgreSQL en red privada

Para la variante de una sola máquina, usar `listen_addresses='localhost'` y autenticación SCRAM. El [fragmento pg_hba.conf](pg_hba.conf.example) muestra restricciones por base y rol; no debe reemplazar un archivo de una instancia compartida ni quitar el acceso administrativo necesario. PostgreSQL usa la primera regla coincidente; revisar también las anteriores. Véanse [pg_hba.conf](https://www.postgresql.org/docs/current/auth-pg-hba-conf.html) y [listen_addresses](https://www.postgresql.org/docs/current/runtime-config-connection.html).

Si PostgreSQL está separado del servidor, usar IPs privadas, firewall con origen restringido y TLS con verificación de certificado. No publicar el puerto de la base. El cifrado HTTPS del sitio no cifra por sí mismo la conexión entre Node y una base remota.

La cuenta de la aplicación debe ser la de ejecución limitada; la de migraciones se reserva para instalar o actualizar el esquema. Las credenciales y la clave maestra MFA se protegen fuera del código y de los respaldos que vayan a compartirse. Estas plantillas no comprueban el firewall, DNS, certificados ni ACL del futuro alojamiento.
