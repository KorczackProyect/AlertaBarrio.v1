# Alerta Barrio para Android

Aplicación Android nativa en Java para enviar reportes ciudadanos anónimos. No incluye cuentas ni pantallas de gestión municipal.

## Compilar en este equipo

Desde PowerShell, dentro de esta carpeta:

```powershell
.\compilar.ps1
```

Genera `app/build/outputs/apk/debug/AlertaBarrio-prueba.apk` en modo demostración. La demostración no envía reportes a un servidor. También genera el archivo SHA256 y verifica firma, alineación y datos del paquete.

El script usa el JDK 21 de `JAVA_HOME` y Android SDK 34 con build-tools 34.0.0 de `ANDROID_HOME`. Puedes indicar ambas carpetas con `-Jdk` y `-AndroidSdk`. El script usa las herramientas instaladas y restaura las variables de entorno al terminar.

## Conectar con el servidor

```powershell
.\compilar.ps1 -ApiBaseUrl 'https://servidor.example/api'
```

Sustituye el dominio de ejemplo por la dirección HTTPS real de Alerta Barrio, accesible desde el teléfono. Si indicas solo el origen, el script añade `/api`. No acepta HTTP, credenciales en la dirección, consultas ni fragmentos. La configuración se genera al compilar y no guarda contraseñas ni cuentas municipales.

El servidor debe ofrecer los endpoints anónimos de reportes del proyecto `alertabarrio-mvc`. Una dirección `127.0.0.1` del computador no equivale al computador desde el teléfono. La demo de GitHub Pages no es el servidor de reportes.

## Piloto con dirección temporal

Usa el control de `../piloto-alertabarrio` para generar la edición reutilizable. El control pasa a `compilar.ps1` la dirección inicial y la clave pública del piloto. Solo esta edición muestra **Cambiar conexión**. En ella, el usuario puede escribir el código o pegar la dirección HTTPS de la sesión y pulsar **Conectar**.

Se verifica la firma de un reto aleatorio vinculado al origen HTTPS al cambiar de dirección y antes de cada envío. La app conserva el último código verificado y vincula los pendientes cifrados a la identidad del piloto. Admite recuperar un pendiente de la versión anterior si su dirección coincide con la inicial de esta actualización. Cambiar la conexión no confirma ni reenvía reportes.

## Estructura

```text
app/src/main/
├── AndroidManifest.xml
├── java/cl/alertabarrio/app/
│   ├── controlador/MainActivity.java
│   ├── modelo/
│   └── servicio/
└── res/
    ├── layout/
    ├── drawable/
    └── values/
```

Las vistas se declaran en XML, los modelos contienen datos y acceso al servicio, y la actividad coordina el formulario. `modo_demo` y `api_base_url` se generan en una carpeta de compilación a partir del parámetro; no se editan en el código.

## Alcance de esta entrega

- Flujo anónimo en cuatro pasos: incidencia, observación, lugar y revisión. Incluye VIF destacado y confirmación con folio y fecha.
- GPS opcional al tocar «Usar mi ubicación»: solicita permiso mientras se usa la app, acepta ubicación aproximada, muestra coordenadas y precisión obtenida y permite quitarla. La referencia escrita sigue disponible; no se garantiza una precisión de 20 metros. No hay seguimiento en segundo plano.
- Cada envío usa un UUIDv4 y una copia inmutable de sus datos. Reintentar conserva la clave y recupera el mismo recibo del servidor; cambiar el contenido con esa clave se rechaza. La demo también conserva el folio y la fecha del mismo intento.
- El borrador habitual queda en memoria. Justo antes de enviar, el intento pendiente se guarda cifrado con AES-GCM y AndroidKeyStore en almacenamiento privado, sin copias automáticas ni datos en los registros. Esto permite recuperar la confirmación después de cerrar la app. Se elimina tras la confirmación o al descartarlo expresamente. No se reenvía automáticamente al abrir la app.
- Adjuntos opcionales seleccionados desde el selector de documentos de Android: hasta 5 archivos, 10 MiB por archivo y 25 MiB por reporte. Admite JPEG, PNG, WebP, HEIC/HEIF, MP4/WebM, MP3, M4A, Ogg, WAV y AMR según su contenido y extensión. Se pueden quitar antes de enviar y se muestran en la revisión. El sistema no abre la cámara ni graba audio.
- Las copias de los adjuntos quedan cifradas en el almacenamiento privado del teléfono, excluidas de copias automáticas. No se conservan las direcciones de los archivos originales. Un borrador sin enviar se limpia al salir; si Android termina el proceso, las copias sin intento pendiente se limpian en el siguiente inicio. Los originales seleccionados permanecen en su ubicación.
- Al reintentar, primero se recupera el mismo folio y se comprueba qué archivos faltan. El recibo final se muestra después de confirmar todos los adjuntos. Si el reporte llegó pero algún archivo falló, se informa el folio recibido y se conserva el mismo intento para completarlo. Un archivo recibido no se reemplaza.
- La pantalla indica qué archivo se prepara, comprueba o envía, con su posición en el lote. En modo demostración solo muestra la preparación local. Si el servidor confirmó el caso y quedan adjuntos, la pantalla distingue ambos estados y permite continuar con «Completar adjuntos».
- «Copiar folio» está disponible en la confirmación final y cuando se confirma el reporte con archivos pendientes. El botón copia el folio sin añadir observaciones, ubicación ni datos de los adjuntos al portapapeles. [Protección del contenido copiado en Android](https://developer.android.com/develop/ui/views/touch-and-input/copy-paste#sensitive-content).
- Capturas y aplicaciones recientes ocultan el contenido tanto en demostración como en modo servidor.
- Android8.0/API26 o superior; SDK objetivo34.
- Permisos de Internet y ubicación opcional (aproximada y precisa). No solicita cámara, micrófono, archivos ni ubicación en segundo plano.
- HTTPS obligatorio, copias automáticas deshabilitadas y sin claves de acceso municipales.
- APK de prueba firmado con una clave local de demostración. Su contraseña pública es `androiddebug`; no es una firma para producción ni una entrega en Google Play.

Los artefactos, la clave de prueba y los intermedios se guardan dentro de `app/build`, excluido de Git. Para publicar una versión institucional faltan el alojamiento real, la firma de producción y las validaciones de distribución correspondientes.

## Revisar en un teléfono

Transfiere `AlertaBarrio-prueba.apk` al Android y ábrelo para instalar la prueba. El teléfono puede pedir autorización para instalar desde esa aplicación de archivos. Esta entrega no se instaló ni ejecutó en un teléfono o emulador desde este equipo; se comprobó la compilación, los recursos, la firma y los modelos. Prueba los cuatro pasos con datos ficticios, avanza y vuelve, y comprueba que la confirmación muestra un folio `DEMO-`.

Si se corta la respuesta, «Confirmar el mismo envío» repite el intento con la misma clave y datos; el servidor devuelve su recibo original sin crear un segundo caso. Para editar un intento pendiente es necesario descartarlo expresamente del teléfono; eso no borra un caso que el servidor ya haya recibido. No borres los datos de la app ni la reinstales para resolver una confirmación pendiente, porque perderías su clave local.

## Preparación del servidor, sin decidir aún el alojamiento

El backend de `alertabarrio-mvc` incorpora las migraciones 004 (envíos idempotentes) y 006 (`006_evidencias_privadas.sql`, metadatos y archivos privados). Cuando se habilite el servidor, aplicar `npm run db:migrate` con su configuración administrativa antes de conectar esta versión de la app. Las claves de envío no son cuentas ni claves de acceso municipales.

El ingreso admite `Idempotency-Key` UUIDv4 y `ubicacion` opcional con `latitud`, `longitud` y `precisionMetros`. La clave es obligatoria al declarar adjuntos. Las coordenadas y los archivos solo se consultan desde la gestión web autorizada; el recibo anónimo no los incluye. El formulario web anterior y los pendientes sin archivos de la versión 0.2 siguen siendo compatibles. Sin clave de envío, un cliente antiguo no obtiene protección de reintentos. El [contrato y los límites de adjuntos](../alertabarrio-mvc/docs/adjuntos-privados.md) describen la parte del servidor.

## Pruebas adicionales en Android

Además de recorrer el formulario, comprobar en un teléfono: selección de varios formatos, cancelación del selector, quitar archivos, límites de tamaño y lote, denegación del proveedor y salida durante una selección. Probar con un servidor de pruebas HTTPS: interrumpir un archivo después de recibir el folio, cerrar y volver a abrir la app, confirmar el mismo envío y verificar que hay un solo caso y una copia de cada archivo. Comprobar el visor con las cuentas municipales autorizadas. AndroidKeyStore, proveedores de documentos y reproducción multimedia necesitan esta prueba física; la compilación y las pruebas JVM no la sustituyen.

Referencias de las herramientas oficiales: [AAPT2](https://developer.android.com/tools/aapt2), [firma y verificación de APK](https://developer.android.com/tools/apksigner) y [protección de conexiones](https://developer.android.com/privacy-and-security/security-config).
