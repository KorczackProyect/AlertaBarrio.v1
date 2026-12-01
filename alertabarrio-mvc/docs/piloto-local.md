# Levantar el piloto local de Yungay

Usa esta versión con datos ficticios. La [demo de GitHub Pages](https://korczackproyect.github.io/AlertaBarrio.v1/) sigue siendo estática y funciona por separado.

Necesitas Node.js 22 o superior y una base PostgreSQL propia de Alerta Barrio, vacía para la primera instalación. La cuenta propietaria prepara el esquema; la cuenta runtime del servidor tiene permisos limitados. No apuntes a la base de otra aplicación.

**Preparación nueva:** antes de los pasos siguientes, completa la [separación de roles y credenciales](operacion-segura.md). Los comandos `db:*` usan ahora `.env.admin`; el servidor usa `.env` con el rol runtime. Las claves `SEED_*` deben quedar en el archivo administrativo, no en el proceso web.

1. Desde la carpeta del proyecto instala dependencias con `npm ci`.
2. Copia `.env.example` a `.env` y ajusta `DATABASE_URL` con el rol runtime. Las variables `SEED_ADMIN_PASSWORD` y `SEED_MUNI_PASSWORD` (claves nuevas y distintas, al menos 14 caracteres) van exclusivamente en `.env.admin`, junto a la URL del propietario. Si incluyes caracteres especiales en una contraseña PostgreSQL dentro de la URL, usa la codificación de URL correspondiente. Ejecuta `npm run mfa:key` una vez: guarda la clave maestra en `.env` sin mostrarla y conserva una copia protegida aparte. Mantén todos los archivos con secretos fuera de Git y del directorio público.
3. Ejecuta `npm run db:demo`. Aplica el esquema y añade Yungay, sectores de ejemplo, catálogo y casos ficticios. Es seguro repetir el comando en esa base. Para actualizar una base sin agregar ejemplos, usa `npm run db:migrate`. La migración 002 elimina sesiones antiguas para exigir el segundo factor; la 004 protege los envíos ciudadanos, la 005 protege los guardados municipales frente a reintentos y la 006 incorpora los adjuntos privados. El proceso actualiza sus permisos.
4. Ejecuta `npm run db:users` una sola vez. Crea las cuentas con los nombres configurados en `.env.admin`; si no se indican, usa `admin1` y `testmuni`. Si alguna ya existe, no sobrescribe ninguna. Puedes retirar las variables SEED de ese archivo después.
5. Ejecuta `npm start` y abre [http://127.0.0.1:3000](http://127.0.0.1:3000/). En el primer acceso vincula una aplicación autenticadora y guarda los códigos de recuperación. De forma predeterminada el servidor escucha solo en tu equipo.

El [acceso municipal con segundo factor](acceso-municipal.md) explica la vinculación, los límites y la recuperación. Cada funcionario debe recibir una cuenta propia; los nombres predeterminados son solo para pruebas.

Para comprobar el flujo, envía un reporte sin sesión desde el formulario móvil. En una sesión distinta entra con `testmuni`, busca el folio en Reportes, guarda un estado o nota y recarga. En modo servidor, las cuentas del mockup no dan acceso.

## Alcance

- El ingreso anónimo recibe tipo, dirección de referencia o GPS y observación opcional. PostgreSQL asigna folio y fecha, y registra el ingreso como Nuevo. El sector puede quedar por confirmar. La app Android usa una clave estable para repetir la confirmación de un envío sin crear otro caso.
- Admin puede consultar todas las municipalidades; Muni, solo reportes de su municipalidad. Se guardan notas y cambios de estado con autor y fecha. El estado Nuevo se asigna al recibir; los estados gestionables son Abierto, En curso, Cerrado y No concluido. No se imponen transiciones adicionales en esta prueba.
- Admin puede [crear y desactivar funcionarios y consultar auditoría](admin-funcionarios.md). Las altas se asignan a una municipalidad activa y requieren configurar MFA al ingresar. Las bajas revocan sesiones y desafíos y conservan el historial. Aplicar la migración 007 para habilitar estas operaciones.
- Centro de gestión y Reportes muestran contadores de todo el alcance autorizado. La búsqueda y los filtros consultan toda esa base; los resultados se cargan por páginas con su total de coincidencias. Al seleccionar un caso se consultan sus notas e historial, y una nueva nota se agrega sin reemplazar las anteriores.
- Antes de cambiar de caso, actualizar o salir con una edición se puede guardar, descartar o cancelar el cambio. Una respuesta perdida de un guardado se puede confirmar con su misma clave, sin repetir notas ni revertir un estado posterior. Al navegador solo se guarda la identificación del intento, nunca el contenido de la nota.
- En **Gestionar caso** se puede asignar un sector activo de la municipalidad o volver a «Por confirmar». El historial registra quién hizo el cambio y los sectores anterior y nuevo. La bandeja permite filtrar por sector, incluidos los pendientes de confirmar. Al pasar a **No concluido**, se exige un motivo de hasta 200 caracteres y queda asociado al cambio de estado. Los casos anteriores conservan su historial.
- Cada tarjeta muestra cuánto tiempo pasó desde la recepción. **Casos nuevos más antiguos primero** coloca al frente los reportes en estado Nuevo, del más antiguo al más reciente, antes de paginar. VIF conserva su identificación visual. En una base ya instalada, vuelve a ejecutar `npm run db:migrate` con el rol propietario para actualizar el permiso de asignación de sector. Se usa el catálogo existente, que en la demo contiene sectores ficticios.
- La bandeja comprueba [casos nuevos automáticamente](avisos-bandeja.md) mientras permanece visible y conectada. Muestra un aviso con su cantidad; actualizar mantiene las confirmaciones de cambios pendientes. La comprobación utiliza el alcance completo de la cuenta, aunque haya filtros activos.
- En **Reportes → Informes por período**, selecciona un rango de hasta 366 días y agrupa por semana, mes o trimestre. Se incluyen ambos días en horario de Chile. Las semanas van de lunes a domingo y los trimestres empiezan en enero, abril, julio y octubre. Los totales agrupan casos por su fecha de recepción y muestran su estado actual. La primera consulta muestra el mes actual hasta hoy y los dos meses anteriores. [Conversión de zonas horarias en PostgreSQL](https://www.postgresql.org/docs/18/functions-datetime.html#FUNCTIONS-DATETIME-ZONECONVERT).
- **Descargar CSV** consulta todos los reportes autorizados del rango, aunque la bandeja solo tenga cargada una página. Cada fila contiene las fechas incluidas y los conteos del período. Muni obtiene los totales de su municipalidad y Admin el total global. El archivo contiene conteos agregados. La consulta y la descarga aparecen en la bitácora como consultas de bandeja o informe. Se utiliza el esquema actual de PostgreSQL.
- La app Android captura ubicación GPS opcional con permiso del teléfono y muestra la precisión obtenida; las coordenadas aparecen en el detalle municipal autorizado. También permite [varios adjuntos privados](adjuntos-privados.md), con reintentos para completar el mismo caso. El formulario web conserva la referencia escrita. Siguen pendientes los mensajes externos.
- Esta instalación no recibe casos reales. Para abrir un piloto externo quedan el alojamiento con HTTPS, respaldo y conservación, catálogo real de sectores y revisión con la municipalidad.

## Protección del envío anónimo

El servidor permite por defecto hasta **5 intentos de envío por origen de red y 30 en total en una ventana móvil de 60 segundos**. Son valores iniciales para probar el piloto, no una capacidad medida para Yungay. Para cambiarlos utiliza las variables opcionales de `.env.example`. Configurar cero, un valor negativo o fuera de rango impide iniciar el servidor.

Los cupos se reservan antes de consultar PostgreSQL; también se aplican si alguien envía una cookie. Las consultas de bandeja y el catálogo no consumen esos cupos. Un rechazo por formato, origen web o campos obligatorios ocurre antes de consumirlos. Un tipo desconocido con formato válido o una solicitud que falla en la base sí consume cupo, para protegerla. Al superar un cupo, se devuelve HTTP 429 y una espera en segundos; el formulario conserva lo escrito. Los rechazos no extienden la espera y los cupos vuelven gradualmente.

El origen usa la dirección de la conexión; por defecto se ignora `X-Forwarded-For`. IPv4 se agrupa por dirección e IPv6 por subred /64. Personas que comparten conexión pueden compartir cupo. No se guarda la IP en el reporte ni en PostgreSQL: el limitador conserva tiempos y una clave derivada con un secreto aleatorio en memoria. Los datos caducan y el mapa tiene capacidad limitada; al llenarse, se frenan nuevos orígenes hasta liberar espacio, sin borrar bloqueos activos.

El límite global es del **proceso de Node.js** y se reinicia con él. Antes de usar varias instancias debe centralizarse el control de cupos. Antes de colocarlo detrás de un proxy, hay que configurar expresamente cuáles proxies son de confianza; aceptar cabeceras de cualquier cliente permitiría falsear su dirección. El límite global puede dejar temporalmente sin cupo a usuarios legítimos durante una ráfaga; no sustituye la protección de tráfico del alojamiento ni verifica que un relato sea verdadero.

## Pruebas

Antes de habilitar el uso institucional, completar el [plan de adecuación y respuesta al CSIRT](ciberseguridad/README.md).

- `npm test`: pruebas de maqueta y autenticación.
- Para incluir la prueba HTTP con PostgreSQL, define `TEST_DATABASE_URL` para una **base de pruebas**, distinta de la de uso habitual, y vuelve a ejecutar `npm test`. La prueba usa y elimina su propio esquema temporal, con incidentes y credenciales generados para la prueba.
- Para verificar también el flujo visual, configura `TEST_PLAYWRIGHT_MODULE` con la ruta del módulo Playwright instalado y, si usas un navegador del equipo, `TEST_BROWSER_CHANNEL` con su canal (por ejemplo, `msedge`).
