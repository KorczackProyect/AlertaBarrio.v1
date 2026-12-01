# Avisos de nuevos casos en la web municipal

Centro de gestión y Reportes comprueban automáticamente si llegaron reportes desde la última carga de la bandeja. Muni ve el total de su municipalidad y Admin el total de su alcance global. Esta función pertenece a la web; la app Android continúa dedicada al envío anónimo de reportes.

## Uso

La comprobación se realiza cada 15 segundos mientras la pestaña está visible y conectada. Un aviso muestra cuántos reportes llegaron y permite actualizar la bandeja. No reemplaza automáticamente el caso seleccionado, una nota o el estado que se está editando. Si hay cambios pendientes, se conserva el diálogo para guardar, descartar o cancelar.

El conteo considera todos los casos autorizados, aunque los filtros actuales los oculten. Un cambio de estado no cuenta como un caso nuevo. Cargar otra página de resultados no reconoce el aviso; una carga completa correcta establece la nueva referencia. Si se cancela o falla una actualización, las novedades siguen pendientes.

Al ocultar la pestaña, cerrar sesión, salir de la página o perder la conexión, las consultas se detienen. Al volver a una pestaña conectada se retoman. Una respuesta antigua no debe sobrescribir el resultado de una carga posterior. Ante fallos de conexión se espacian los reintentos; si el servidor indica una espera, se respeta. La sesión vencida detiene la comprobación y presenta un aviso sin sacar automáticamente a la persona del editor.

El aviso aparece dentro de la web. No usa sonido, notificaciones del sistema, correo, SMS ni permisos adicionales. En la maqueta abierta por doble clic y la demo estática no consulta un servidor ni simula llegadas reales.

## Servidor

`GET /api/reportes/novedades` exige la misma sesión, rol y municipalidad autorizada que el listado. Devuelve únicamente `{ "total": 123 }`, con `Cache-Control: no-store`. No acepta que el cliente cambie el alcance municipal ni devuelve folios, tipos de incidente, direcciones, notas o archivos.

El límite inicial es de 60 comprobaciones por minuto y cuenta, compartido entre sus pestañas en el mismo proceso del servidor. Las claves del limitador se derivan con HMAC y el mapa tiene capacidad y vencimiento. Al agotar el cupo se devuelve una espera. Para varias instancias se debe centralizar este control.

El listado obtiene su página y los contadores en una misma transacción de lectura con una instantánea consistente. El aviso compara el total acumulado con esa referencia; así detecta también una transacción de ingreso que se confirme después de otra iniciada más tarde. Se basa en que la aplicación no permite eliminar reportes. Si se incorpora eliminación o se cambia el alcance de una cuenta durante la sesión, habrá que revisar el mecanismo de referencia.

La comprobación agregada no añade una lectura de datos personales a la bitácora cada 15 segundos. La carga de bandeja, la consulta de detalle y la descarga mantienen sus controles y registros existentes. Consultar novedades no renueva el vencimiento fijo de la sesión.

No se necesita una migración adicional para esta función. Requiere ejecutar la versión actualizada del servidor y usar las dos vistas municipales actualizadas. El alojamiento externo continúa pendiente.

## Verificación — 28 de noviembre de 2026

La entrega web/servidor 0.4 pasó la suite general sin fallos y una prueba integral con PostgreSQL real: sesión, alcance Admin/Muni, respuesta agregada privada, cupos y coherencia del listado ante ingresos concurrentes y confirmaciones fuera de orden. El clúster temporal fue detenido y eliminado. En Edge pasaron 13 verificaciones, incluyendo guardar/descartar/cancelar, conservación de notas y filtros, desconexión, sesión vencida, respuestas tardías y vista de 320 px. El informe y las capturas están en `../../output/avisos/`. Android conserva su APK 0.3; esta entrega corresponde a la web y al servidor.
