# Piloto conectado de Alerta Barrio

El piloto funciona en este PC con PostgreSQL separado y una dirección pública HTTPS temporal. Usa únicamente casos y archivos ficticios. Mantén el PC encendido y conectado durante la prueba.

## Preparar otro equipo Windows

1. Conserva las tres carpetas del repositorio una junto a la otra. Instala PowerShell 7.4 o posterior, Node.js 22 o posterior y PostgreSQL 18. El control busca las herramientas de PostgreSQL en `C:\Program Files\PostgreSQL\18\bin`.
2. Ejecuta `npm ci` en `alertabarrio-mvc`. Configura `JAVA_HOME` y `ANDROID_HOME` según la [guía de Android](../alertabarrio-android/README.md) para generar el APK la primera vez.
3. Descarga [cloudflared para Windows](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) y coloca el ejecutable en `piloto-alertabarrio\herramientas\cloudflared.exe`. El control usa los puertos locales 48382 y 48383.
4. Al encender, el control genera una base de prueba, cuentas, una identidad propia en `.local` y un APK vinculado a ese piloto. Cada instalación independiente tiene su propia identidad. El repositorio incluye los fuentes y excluye las claves, las bases, los ejecutables y los APK generados.

## Encender y apagar

1. Haz doble clic en `Control-piloto.cmd`. Pulsa **E** para encender, **V** para ver el estado o **A** para apagar. Espera a que aparezca «Piloto activo».
2. El control muestra la dirección de la bandeja y el **código para el teléfono**. Comparte el código con los participantes. Puedes volver a verlo con **V**. Si el piloto ya está activo, **E** mantiene esa misma sesión.
3. Cuando terminen las pruebas, vuelve a `Control-piloto.cmd` y pulsa **A**. El enlace HTTPS deja de funcionar y los casos ficticios siguen guardados en el PC para el siguiente encendido.

Desde PowerShell 7.4 o posterior, dentro de esta carpeta, los comandos equivalentes son:

```powershell
.\Piloto.ps1 Encender
.\Piloto.ps1 Estado
.\Piloto.ps1 Apagar
```

El control deja el piloto en segundo plano. Puedes cerrar Codex y la ventana del control después del encendido. Mantén abierta tu sesión de Windows y el PC sin suspender. Para terminar ordenadamente, pulsa **A**.

## Conectar el teléfono sin reinstalar

1. **Una sola vez**, instala `AlertaBarrio-piloto.apk` versión 0.4.0-prueba o posterior en Android 8 o superior. Si ya tienes la edición anterior de este PC, elige **Actualizar** y conserva sus datos. La edición reutilizable muestra **Cambiar conexión** debajo del nombre de la app.
2. **Cada vez que cambie la dirección**, abre **Cambiar conexión** y pega el código que aparece en el PC, incluidos los guiones. También se acepta el enlace HTTPS completo del piloto o de la bandeja. El código es la parte que va antes de `.trycloudflare.com`.
3. Pulsa **Conectar** y espera «Piloto conectado». La app recuerda la última conexión verificada. Cambiar de conexión no envía el formulario. Si hay un envío pendiente, vuelve a confirmarlo o toca **Completar adjuntos**.

Si aparece un error, revisa el código con **V**, comprueba Internet en ambos equipos y vuelve a probar. La app conserva la conexión anterior si no puede verificar la nueva. La dirección temporal debe comunicarse manualmente al abrir un túnel nuevo. Durante la misma sesión puedes cerrar y abrir la app sin repetir el paso.

**Guarda en privado la carpeta `.local`**. Contiene los datos, las credenciales y la identidad del piloto. Conserva también la clave de firma de Android del equipo para futuras actualizaciones. A los participantes solo se les entrega el APK una vez y el código de cada nueva sesión.

## Revisar un envío

1. Conecta la app como se indica arriba. Para comprobar el acceso externo, haz la prueba con datos móviles.
2. Crea un caso ficticio con una referencia inventada y dos archivos de prueba. Anota el folio. En un segundo envío puedes cortar la conexión durante la subida, restaurarla y tocar **Completar adjuntos** si la app ya recibió el folio.
3. Abre la dirección de la bandeja que muestra el control. Las credenciales de ensayo están en `.local/Acceso-municipal.txt`. Ingresa como `muni.piloto` y vincula tu aplicación autenticadora la primera vez. Busca el folio y verifica que haya un solo caso con los dos archivos.

Comparte el APK con los participantes. Guarda las credenciales para quienes deban revisar la bandeja.

## Si el encendido se interrumpe

El control deja los registros del servidor y del túnel en `.local`. Si detectas una sesión parcial con **V**, usa **A** y luego **E**. El túnel necesita que la red del PC permita la conexión saliente de Cloudflare. La [guía de Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) detalla el alcance y las limitaciones de esa dirección temporal.
