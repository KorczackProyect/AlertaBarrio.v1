# Procedimiento de respuesta y reporte al CSIRT

Versión de trabajo: 18-11-2026. No hay incidente real reportado por el usuario. Pendiente de aprobación y responsables institucionales.

## 1. Preparación

Completar antes del piloto una ficha protegida con institución operadora, encargado titular, reemplazo, autoridad responsable, contacto de la municipalidad y soporte del alojamiento. Acordar cobertura fuera de horario y un canal alternativo cuando el correo o el sistema estén afectados.

El [Portal ANCI](https://portal.anci.gob.cl/) es el canal oficial de comunicación. El alta y la designación deben cumplir las [instrucciones de registro](https://www.diariooficial.interior.gob.cl/publicaciones/2025/06/04/44165/01/2653447.pdf), sin compartir ClaveÚnica, passkeys ni códigos del segundo factor. El encargado debe comprobar su acceso antes de necesitarlo.

El [anuncio oficial sobre reporte](https://anci.gob.cl/noticias/obligacion-de-reportar/) identifica el portal como canal de ingreso y el teléfono **1510** como alternativa de contingencia. Si el portal no está disponible, contactar por el canal alternativo vigente, registrar hora e instrucciones y conservar la constancia. No asumir que una llamada sin seguimiento acredita el ingreso.

## 2. Detección y evaluación

Abrir una ficha de ciberseguridad separada de los casos vecinales. Asignar un identificador interno CYB y registrar tanto la hora estimada del hecho como la hora en que la institución tomó conocimiento. No sustituir esta última por la hora de confirmación técnica, aprobación o envío.

Evaluar afectación de servicio, acceso indebido, información, autenticación y personas. En Alerta Barrio merecen atención inmediata una posible exposición de datos VIF, uso indebido de una cuenta municipal, cambios no autorizados o pérdida de disponibilidad. Una respuesta HTTP 429 aislada no demuestra por sí sola un incidente significativo; tampoco permite descartar una campaña de abuso sin evaluarla.

La [taxonomía oficial, Resolución 7/2025](https://www.diariooficial.interior.gob.cl/publicaciones/2025/03/01/44088/01/2617388.pdf), clasifica según efectos observables. Seleccionar la opción vigente del portal y separar hechos de hipótesis; no inventar autor, malware o causa raíz.

Escalar inmediatamente al titular o reemplazo. Si la entidad tiene deber de reporte y el hecho puede ser significativo, preparar el ingreso con lo disponible. La evaluación interna no debe utilizarse para posponer el cómputo de plazos.

## 3. Contención y evidencia

El equipo técnico registra quién hizo cada cambio y cuándo. Según el caso, restringe cuentas comprometidas, aísla el componente afectado y protege los respaldos. Conservar evidencia antes de acciones destructivas cuando sea viable, sin retrasar la contención necesaria. Estas son acciones propuestas del proyecto; no autorizan borrar sistemas o publicar datos.

Guardar evidencia original con acceso restringido y una copia saneada para comunicación. Registrar identificador, origen técnico, fecha, custodio y hash cuando corresponda. No adjuntar volcados de base, contraseñas, cookies, tokens, archivos de víctimas ni capturas sin revisar.

## 4. Hitos máximos cuando exista deber de reporte

| Entrega | Referencia para el cálculo | Contenido de trabajo |
|---|---|---|
| Alerta temprana | Hasta 3 horas desde conocimiento | Institución/contacto, tiempos, efectos y activos conocidos |
| Segundo reporte | Hasta 72 horas desde conocimiento | Ampliación, impacto e indicadores disponibles |
| Segundo reporte OIV con servicio esencial afectado | Hasta 24 horas desde conocimiento | Sustituye el plazo general anterior |
| Informe final | Hasta 15 días corridos desde la alerta enviada | Evaluación y mitigación; si sigue abierto, informe de situación |
| Situación prolongada | Actualizaciones cada 15 días desde el último envío | Novedades o constancia de que no las hay |
| Final tras gestión de un incidente prolongado | Hasta 15 días corridos desde su gestión | Cierre sustentado; no basta cerrar un ticket interno |
| Plan de acción OIV | Adoptar, implementar e informar dentro de 7 días corridos desde conocimiento; informar tan pronto se adopte | Recuperación y responsabilidades |

Fuentes: [artículo 9 de la Ley 21.663](https://www.bcn.cl/leychile/navegar?idNorma=1202434) y [artículos 9 a 13 del Decreto 295/2024](https://www.diariooficial.interior.gob.cl/publicaciones/2025/03/01/44088/01/2617387.pdf). Son máximos; reportar tan pronto sea posible. La gestión del incidente tiene el sentido reglamentario vinculado a su cierre por la Agencia. Atender también sus requerimientos de actualización.

Registrar horas con zona o desplazamiento UTC y referencia America/Santiago. Los días corridos incluyen fines de semana y feriados; comprobar los cambios de horario al calcularlos. Conservar el T0 original y la razón de cualquier corrección. Este documento no calcula vencimientos ni genera recordatorios.

## 5. Preparación del envío

Usar la [plantilla](plantilla-reporte-csirt.md). Marcar los datos que aún se desconocen; la [ANCI explica](https://anci.gob.cl/noticias/obligacion-de-reportar/) que la alerta inicial recoge lo observable y las entregas posteriores amplían la información. No esperar una investigación terminada para preparar la alerta.

Revisar la información a remitir: los contactos institucionales se completan en los campos exigidos del portal; el relato técnico y sus adjuntos no deben contener datos de víctimas, domicilios del caso VIF ni contenido ciudadano identificable. La información de personas afectadas se describe de forma agregada. La [regla de datos del Decreto 295, artículo 6](https://www.diariooficial.interior.gob.cl/publicaciones/2025/03/01/44088/01/2617387.pdf) debe aplicarse junto con los campos de identificación institucional del formulario.

El encargado designado efectúa el ingreso, conserva su número/acuse, hora, etapa y copia exacta de lo enviado. **Un borrador local no equivale a un reporte presentado.** Si se requiere aprobación interna, prever un reemplazo y escalamiento para no vencer los plazos.

## 6. Seguimiento y cierre

Actualizar la [bitácora vacía](registro-ciberincidentes.csv) en almacenamiento institucional protegido. Mantener en ella solo metadatos; la evidencia reside en otro repositorio restringido. Registrar las solicitudes de la ANCI y sus respuestas.

Recuperar en un ambiente confiable, verificar permisos y datos, documentar causa confirmada o desconocida y controlar recurrencia. Conservar por separado cierre técnico interno y estado ante la Agencia. Registrar lecciones, tareas, responsables y conservación de evidencia, sin borrados automáticos mientras existan obligaciones de preservación.

Un proveedor informa además por el canal acordado a la institución afectada; ese aviso no reemplaza el reporte que corresponda a cada sujeto obligado.

## 7. Ejercicio previo

Simular internamente una exposición ficticia y una caída ficticia con datos de prueba. Completar un borrador, calcular hitos y comprobar el reemplazo del encargado. No ingresar un simulacro como incidente real al portal. Si se acuerda un ejercicio con la ANCI, seguir sus instrucciones específicas.
