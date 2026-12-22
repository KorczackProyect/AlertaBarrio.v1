# Alerta Barrio

Alerta Barrio permite enviar reportes ciudadanos anónimos desde Android y gestionarlos desde un navegador con los roles Admin y Muni. El piloto está orientado a Yungay y sus sectores.

| Proyecto | Contenido |
| --- | --- |
| [Web MVC](alertabarrio-mvc/) | Vistas HTML y CSS, modelos, controladores, servidor Express y migraciones PostgreSQL. |
| [Android](alertabarrio-android/) | Formulario anónimo en Java con ubicación y archivos opcionales, confirmación y copia de folio. |
| [Piloto para Windows](piloto-alertabarrio/LEEME.md) | Control de encendido y apagado, conexión HTTPS temporal y [guía rápida](piloto-alertabarrio/GUIA-RAPIDA.txt). |

En Android **0.4.0-prueba**, el botón **Cambiar conexión** permite reutilizar la instalación al reiniciar el piloto. Introduce el código de la sesión o pega el enlace que muestra el control del PC. El teléfono verifica la identidad del servidor antes de enviar el reporte.

Para probar el flujo web con datos ficticios, abre la [demostración de GitHub Pages](https://korczackproyect.github.io/AlertaBarrio.v1/). Sus cuentas públicas son `admin1` / `demo-admin` y `testmuni` / `demo-muni`.

Para guardar casos ficticios localmente, sigue la [guía del piloto con PostgreSQL](alertabarrio-mvc/docs/piloto-local.md). Para recibir reportes del teléfono, sigue la [guía de despliegue HTTPS](alertabarrio-mvc/docs/despliegue/README.md) y las [instrucciones de compilación de Android](alertabarrio-android/README.md). Crea cuentas nuevas para el servidor y guarda sus credenciales en tus archivos de entorno locales.
