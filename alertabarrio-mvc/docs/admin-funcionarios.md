# Admin: funcionarios y auditoría

Entrega web/servidor 0.5. Admin incorpora altas y bajas de funcionarios municipales y consulta de la bitácora. Las cuentas ciudadanas no existen; Android continúa dedicado al reporte anónimo.

## Crear un funcionario

En Administración, indicar un nombre de usuario único, una municipalidad activa y una contraseña inicial de al menos 14 caracteres, con un máximo de 256 bytes. Los nombres admiten de 3 a 64 caracteres: letras sin tildes, números, punto, guion y guion bajo; se normalizan en minúsculas. La cuenta creada siempre tiene rol Muni. El formulario no permite otorgar permisos de Admin.

El primer ingreso requiere contraseña y vinculación de una aplicación autenticadora. La contraseña inicial no tiene un cambio obligatorio implementado, por lo que no se presenta como una contraseña temporal. Se almacena su hash con el mecanismo existente del servidor. No se devuelve en la respuesta, no se muestra en los listados y no se guarda en el almacenamiento del navegador.

La entrega de las credenciales queda a cargo del responsable por un canal acordado. La aplicación no manda invitaciones ni correos. Usar datos y claves ficticios en la demostración.

Si se pierde la respuesta al crear, el servidor podría haber guardado la cuenta. Antes de repetir, buscar su mismo nombre. La restricción de nombre único impide crear dos cuentas iguales. El formulario limpia la contraseña después del intento.

El botón «Comprobar usuario» hace una consulta exacta, independiente del límite de la búsqueda parcial del listado. Comprueba incluso nombres que quedarían fuera de las primeras 50 coincidencias. Descartar el formulario no elimina una cuenta que ya se haya creado.

## Desactivar

El listado muestra usuario, municipalidad, rol, actividad y si tiene MFA configurado. Permite buscar y filtrar cuentas activas o inactivas. Las cuentas administradoras aparecen como protegidas y no se desactivan desde este panel.

Desactivar requiere confirmar la cuenta. El servidor bloquea su fila, cambia su actividad y revoca todas sus sesiones y desafíos MFA en una sola transacción. Una baja repetida deja el mismo estado. Las nuevas solicitudes autenticadas quedan rechazadas; la baja no borra información que la persona ya haya consultado o descargado.

La cuenta permanece para conservar sus notas y referencias históricas. El evento registra quién hizo la baja y qué cuenta recibió la acción. Si la auditoría falla, la operación se revierte. La reactivación, el restablecimiento de contraseñas, la sustitución del autenticador y la creación de administradores no se habilitan mediante este formulario.

## Auditoría

Solo Admin puede consultar eventos. Se muestran fecha y hora de Chile, acción, resultado, usuario responsable, cuenta objetivo cuando corresponde y folio relacionado. Se puede filtrar por acción, resultado, usuario responsable exacto y fechas; la fecha final incluye el día completo en Chile.

Cada página contiene hasta 50 eventos. «Cargar más» usa un cursor de fecha e identificador, conservando la precisión de PostgreSQL. Así, los eventos nuevos —incluida la propia consulta de auditoría— no desplazan la página siguiente. Cambiar filtros o actualizar inicia una consulta nueva.

La bitácora no ofrece edición, borrado ni exportación desde este panel. No muestra contraseñas, hashes, secretos MFA, códigos de recuperación, cookies, relatos, direcciones o adjuntos. No sustituye al historial de cada caso ni a un sistema externo de vigilancia de seguridad.

## Permisos y límites

Los endpoints bajo `/api/admin` comprueban una sesión con MFA y rol Admin. Las mutaciones validan el origen y sus campos. El rol administrativo se vuelve a comprobar dentro de las transacciones. La cuenta runtime conserva prohibido leer directamente o modificar/borrar la tabla de auditoría; solo ejecuta una función que entrega las columnas autorizadas y comprueba que el actor sea un administrador activo.

La creación tiene un límite inicial de 5 intentos por minuto y cuenta y hasta 2 derivaciones de contraseña simultáneas por proceso. El acceso administrativo tiene un cupo de 60 solicitudes por minuto y cuenta. Los mapas tienen capacidad y vencimiento. Para varias instancias se debe centralizar el control; estos límites no son una capacidad medida del alojamiento.

La función de lectura tiene sus tablas cualificadas, una ruta de resolución restringida y ejecución pública revocada dentro de la migración. Se siguen las precauciones documentadas de [PostgreSQL para funciones con privilegios del propietario](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY) y la comprobación de permisos por operación de [OWASP Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## Activar la actualización

Antes de iniciar esta versión contra una base existente, ensayar el respaldo y aplicar `npm run db:migrate` con la configuración administrativa. La migración `007_admin_funcionarios.sql` amplía los eventos y prepara la función de consulta. El proceso actualiza los permisos mínimos de la cuenta runtime; no usa las credenciales del propietario en el servidor web.

La maqueta con doble clic usa datos ficticios en memoria y no crea accesos reales. El alojamiento externo y la publicación institucional continúan pendientes. Esta entrega actualiza la copia editable local; no publica ni modifica GitHub Pages ni el APK Android.

## Referencias de implementación

| Operación | Endpoint |
|---|---|
| Listar y buscar cuentas | `GET /api/admin/usuarios` |
| Comprobar un nombre exacto | `GET /api/admin/usuarios?usuario=nombre` |
| Crear una cuenta Muni | `POST /api/admin/usuarios` |
| Desactivar una cuenta Muni | `PATCH /api/admin/usuarios/:id` con `{ "activo": false }` |
| Consultar eventos | `GET /api/admin/auditoria` |

Las vistas están en `Vistas/admin.html` y `Vistas/css/admin.css`; `Vistas/js/adminVista.js` presenta las plantillas. `Modelos/adminModel.js` accede al servicio o a datos ficticios. `controlador/adminController.js` coordina el formulario. En el servidor, `server/admin-model.js` gestiona las transacciones y `server/admin-router.js` aplica los controles HTTP. Ninguna contraseña de una cuenta creada se añade a estos archivos.

## Verificación — 29 de noviembre de 2026

- Suite general de Node aprobada sin fallos con `node --test --test-isolation=none --test-reporter=dot`. Las integraciones PostgreSQL se ejecutaron aparte en una base temporal.
- Pruebas PostgreSQL: alta con hash y primer ingreso MFA, nombres duplicados, búsqueda exacta entre más de 50 nombres similares, Admin protegido, bloqueo de sesiones y desafíos, carreras con MFA, reversión si falla la auditoría, filtros y cursor sin pérdida de microsegundos. La suite de permisos y recuperación verificó también la función privada y su restauración con `--no-acl`. Las instancias temporales se detuvieron y eliminaron.
- Edge: 13 comprobaciones aprobadas con datos ficticios y sin errores JavaScript, incluyendo alta ambigua, cancelación y error de baja, filtros y páginas, respuesta tardía, sesión vencida, demostración y diseño de 320 px oscuro y 1280 px claro. Informe y capturas en `../../output/admin/` dentro del espacio de trabajo local.
- No se aplicaron cambios sobre una base institucional ni se publicaron archivos. La conexión con el alojamiento definitivo sigue pendiente.
