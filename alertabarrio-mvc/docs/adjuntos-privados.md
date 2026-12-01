# Adjuntos privados del reporte Android

Entrega de prueba 0.3. La app permite seleccionar archivos existentes sin cuenta ciudadana. El servidor almacena los archivos en PostgreSQL y permite su consulta desde Centro de gestión y Reportes con una sesión municipal autorizada. No se publican rutas de almacenamiento ni enlaces anónimos de lectura.

## Límites y formatos

- Opcionales; un reporte puede enviarse sin archivos.
- Hasta 5 archivos, cada uno de 10 MiB como máximo y 25 MiB sumados por reporte.
- Fotos JPEG, PNG, WebP, HEIC y HEIF; videos MP4 y WebM; audios MP3, M4A, Ogg, WAV y AMR. Se exige que extensión, tipo declarado y firma del contenido correspondan a los formatos admitidos.
- No se admiten documentos, HTML, SVG ni ejecutables. Se comprueban tamaño y SHA-256 reales, y se limita la duración y concurrencia de las subidas. La detección de firmas no es un análisis antivirus ni valida por completo todos los códecs.

Android utiliza el [selector de documentos del sistema](https://developer.android.com/training/data-storage/shared/documents-files), con acceso solo a los archivos elegidos. Se copian cifrados en el espacio privado de la app; no se pide acceso general a los archivos, cámara ni micrófono. El borrador mantiene sus metadatos en memoria y el intento pendiente los conserva cifrados. Los archivos originales no se modifican ni eliminan.

El reporte no solicita identidad ni cuenta ciudadana, pero los archivos pueden incluir rostros, voces o metadatos de ubicación. La app recuerda revisarlos antes de adjuntar. Se conserva el contenido seleccionado, sin prometer anonimización ni eliminación de metadatos.

## Recepción y reintentos

1. `POST /api/reportes` recibe el JSON habitual y, opcionalmente, `evidencias`. Cada entrada contiene `idCliente` UUIDv4, `nombre`, `tipoMime`, `tamanoBytes` y `sha256`. Si hay archivos, se exige el encabezado `Idempotency-Key` del reporte. El caso y su manifiesto se crean juntos.
2. El recibo conserva su forma: `{ "reporte": { "id": "AB-…", "recibidoEn": "…", "estado": "Nuevo" } }`. No incluye ubicaciones, archivos ni la clave del envío.
3. Antes de cada archivo, la app consulta `GET /api/reportes/:folio/evidencias/:idCliente/estado` con la misma clave. Devuelve solamente `{ "recibida": true|false }` si la clave y el archivo corresponden a ese caso.
4. Si falta, envía `PUT /api/reportes/:folio/evidencias/:idCliente` con bytes, el `Content-Type` declarado y la misma clave. El servidor autoriza el espacio reservado antes de leer el cuerpo. Verifica contenido y confirma `{ "recibida": true }`.
5. Un reintento utiliza la misma clave y manifiesto; los archivos confirmados se omiten. Un archivo recibido no se modifica. Si la conexión falla, se conserva el intento del teléfono. La pantalla indica cuando el caso ya tiene folio pero aún faltan adjuntos.

La clave permite completar los archivos declarados; no permite descargar, agregar más archivos al manifiesto ni consultar datos del caso. Debe tratarse como un dato privado del intento. La app no la muestra ni la registra. Los clientes anteriores sin archivos conservan su huella original, incluso con una lista vacía, para recuperar pendientes de la versión 0.2.

## Consulta desde la web

El detalle autorizado incluye únicamente el identificador del archivo del servidor, nombre, tipo, tamaño y disponibilidad. Los espacios declarados todavía sin subir aparecen pendientes. No se exponen la clave del intento, huellas ni identificadores privados del teléfono.

`GET /api/reportes/:folio/archivos/:id` exige sesión, rol y alcance municipal. Admin mantiene su alcance global; Muni accede solo a su municipalidad. La lectura se registra antes de consultar los bytes; si falla la bitácora, no se entrega el archivo. Las respuestas llevan `no-store`, `nosniff`, disposición de descarga y una política restrictiva de contenido.

Los cupos iniciales de descarga son 4 simultáneas por proceso y 2 por cuenta, con 30 intentos por minuto y 100 MiB reservados por hora y cuenta. Se reservan antes de consultar los bytes y se mantienen hasta terminar o cerrar la respuesta. Una descarga tiene un plazo total de 60 segundos. Un cupo agotado exige esperar y reintentar. Son límites de prueba, sujetos a medición con el operador; al usar varias instancias deben centralizarse.

El visor carga el archivo bajo demanda con la sesión actual. Muestra fotos o controles de reproducción sin inicio automático. Las direcciones temporales del navegador se revocan al cerrar, cambiar de caso o salir; no se guardan archivos en el almacenamiento del navegador. Si el formato no se reproduce, queda disponible la descarga autorizada. HEIC/HEIF pueden requerir una aplicación compatible en el equipo.

## Preparar una instalación

Aplicar `npm run db:migrate` con el rol administrativo antes de iniciar el servidor actualizado. La migración `006_evidencias_privadas.sql` amplía `evidencias` y crea `archivos_evidencia` para los bytes. El proceso actualiza los permisos runtime, que permiten insertar y consultar, sin reemplazar ni borrar archivos recibidos. No copiar archivos dentro de `Vistas`, directorios estáticos ni GitHub Pages.

Al guardar los bytes en la base, los respaldos completos cifrados existentes incluyen los adjuntos. Aumentan el tamaño de la base y los tiempos de respaldo y recuperación: medirlos con datos ficticios antes del piloto. Quedan por definir la conservación, eliminación administrativa, capacidad y vigilancia de espacio junto al operador. No hay eliminación automática de casos o archivos.

El servidor aún no tiene alojamiento externo definido. El APK compilado sin dirección HTTPS sigue en demostración: permite preparar el flujo, pero no envía ni publica los archivos. La activación institucional y las pruebas de proveedores de documentos, AndroidKeyStore y cortes de red en un teléfono siguen pendientes.

## Verificación de esta entrega — 28 de noviembre de 2026

- Backend: 91 pruebas generales aprobadas y 0 fallos; las 6 dependientes de PostgreSQL se omiten sin una base de pruebas configurada. En clústeres temporales separados se comprobaron el flujo integral de adjuntos, alcance municipal, auditoría cerrada ante fallos, permisos runtime, límites de descarga, compatibilidad de pendientes antiguos y respaldo/restauración de bytes. Las bases temporales se detuvieron y eliminaron.
- Web: 12 verificaciones en Edge con datos ficticios, incluyendo 320 px oscuro y 1280 px claro, respuestas tardías, errores de sesión, descarga privada y conservación de notas sin guardar. El resultado y las capturas están en `../../output/adjuntos/` dentro del espacio de trabajo local.
- Android: 4 suites JVM aprobadas para modelos, cifrado, GPS y adjuntos. Compilación completa de `0.3.0-prueba` con SDK34, firma APK v2/v3 y únicamente permisos Internet/GPS. Selector de documentos, AndroidKeyStore y envío HTTPS completo requieren todavía comprobación en Android.
- La recuperación, envío e importación de Android comparten una cola por proceso para que una pantalla recreada espere a las operaciones anteriores antes de limpiar copias. Si un pendiente no se puede leer, se conserva hasta que la persona lo descarte expresamente; no se reenvía automáticamente.

APK de demostración: `../../alertabarrio-android/app/build/outputs/apk/debug/AlertaBarrio-prueba.apk`. Tamaño: 71.084 bytes. SHA-256: `274c4863453962e01d5ece3ab6957bcc54020283459a09c718a121e7a90df245`.

Referencia de controles de subida: [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).
