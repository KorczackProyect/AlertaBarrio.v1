# Plan de adecuación de Alerta Barrio

Fecha de revisión: 18-11-2026. Estado: **preparación; cumplimiento no acreditado**.

La obligación institucional es mantener medidas de prevención, reporte y resolución, conforme al artículo 7 de la [Ley 21.663](https://www.bcn.cl/leychile/navegar?idNorma=1202434). Este plan organiza evidencias del proyecto; no convierte cada recomendación técnica en una exigencia textual de esa ley.

## Decisiones previas al uso real

| Decisión | Estado | Evidencia para cerrarla |
|---|---|---|
| Entidad operadora y responsable del servicio | Por definir por el usuario | Identificación institucional y acuerdo de operación |
| Alcance como prestador esencial y posible OIV | Por evaluar con la entidad | Análisis de actividad y verificación de resoluciones vigentes |
| Encargado titular y reemplazo para reportar | Pendiente de nombramiento | Designación, contactos y acceso al Portal ANCI acreditado |
| Responsabilidades municipalidad/proveedor/alojamiento | Pendientes | Contrato o acuerdo que incluya escalamiento e intercambio de información |
| Normas sectoriales y protección de datos aplicables | Pendientes de revisión especializada | Matriz normativa aprobada por la entidad |

Para una entidad obligada, revisar la [Instrucción General 1/2025](https://www.diariooficial.interior.gob.cl/publicaciones/2025/06/04/44165/01/2653447.pdf): inscripción, casilla institucional, designación acreditada y autenticación con segundo factor. La [Instrucción General 2/2025](https://www.diariooficial.interior.gob.cl/publicaciones/2025/12/26/44333-B/01/2747330.pdf) prevé una vía excepcional de autenticación gestionada por la ANCI para quienes no puedan acceder a ClaveÚnica. No crear cuentas a nombre de la municipalidad sin su designación.

## Evidencia técnica disponible

Los estados describen solo lo observado en el código y las pruebas locales con datos ficticios. No demuestran la configuración del futuro alojamiento ni constituyen una certificación. El [estado del paso 3](../estado-paso3-2026-11-18.md) conserva la evidencia de verificación.

| Control | Estado en el proyecto | Evidencia | Trabajo pendiente |
|---|---|---|---|
| Contraseñas y sesiones | MFA verificado en entorno aislado con PostgreSQL y Edge | [auth.js](../../server/auth.js), [guía de acceso](../acceso-municipal.md) | Alta individual controlada y recuperación institucional |
| Permisos Admin/Muni | Implementado localmente | [rutas](../../server/reportes-router.js), [modelo](../../server/reportes-model.js), [prueba territorial](../../tests/piloto-postgres.test.cjs) | Revisar permisos en cada función nueva |
| Límite de ingreso anónimo | Implementado por proceso | [limitador](../../server/reportes-limite.js), [pruebas](../../tests/reportes-limite.test.cjs) | Ajustar capacidad y centralizar si hay varios procesos |
| Integridad de cambios | Gestión y evento de seguridad en una transacción | [transacciones](../../server/db.js), [historial](../../server/reportes-model.js) | Copia externa y protección frente al administrador del motor |
| Auditoría de seguridad | Implementada con metadatos mínimos; runtime solo inserta | [logger](../../server/auditoria.js), [operación](../operacion-segura.md) | Responsable, conservación, monitoreo y alertas; los rechazos anónimos se muestrean de forma acotada |
| HTTPS y red | Pendiente de despliegue | [arranque local](../../server/index.js) exige origen HTTPS en producción | Configurar y probar TLS, firewall, proxy y acceso privado a PostgreSQL |
| Secretos y base de datos | Roles separados y arranque con mínimos privilegios | [preparación](../../server/configurar-db.js), [arranque](../../server/entorno-seguro.js) | Permisos de archivos y custodia/rotación de secretos en el alojamiento |
| Respaldos y continuidad | Cifrado y restauración ensayados con datos ficticios | [herramienta](../../server/respaldo.js), [ensayo](../../tests/respaldo-postgres.test.cjs) | Frecuencia, conservación, copia externa, objetivos de recuperación y automatización aprobada |
| Detección y respuesta | Procedimiento en borrador | [procedimiento](procedimiento-csirt.md) | Monitoreo, alertas, cobertura, responsables y ejercicio interno |
| Dependencias y cambios | Parcial | [lockfile](../../package-lock.json) | Análisis actualizado de vulnerabilidades, correcciones y revisión de cada entrega |
| Evidencias y datos VIF | Captura de archivos no habilitada | [guía del piloto](../piloto-local.md) | Almacenamiento privado, límites, análisis de archivos y conservación aprobada |

## Orden de ejecución propuesto

1. **Gobernanza y reporte.** Resolver quién opera, designar titular y reemplazo, acreditar acceso al portal y aprobar el procedimiento. Cierre: una simulación interna local produce un borrador y una línea de tiempo sin enviarlos a la ANCI.
2. **Detección y trazabilidad.** Incorporar auditoría de seguridad y alertas por indisponibilidad o acceso anómalo. Cierre: un evento ficticio genera aviso verificable sin exponer la dirección de una víctima o el contenido de un reporte.
3. **Recuperación e infraestructura.** Configurar HTTPS y mínimos privilegios; respaldar y restaurar en ambiente aislado. La entidad debe fijar el tiempo de recuperación y la pérdida máxima de datos tolerables. Cierre: evidencia de restauración y responsables.
4. **Acceso y operación.** Habilitar segundo factor para funcionarios, gestionar altas/bajas y rotación de secretos; revisar dependencias. Cierre: pruebas del acceso y de la revocación.
5. **Revisión previa al piloto.** Evaluar riesgos residuales, privacidad, contrato, controles del alojamiento y normativa vigente. La jefatura responsable decide la habilitación con evidencias, no solo con la maqueta funcionando.

## Revisión regulatoria pendiente

Si la entidad está calificada como OIV, deben evaluarse específicamente sus deberes reforzados y las instrucciones aplicables; no se declaran cumplidos aquí. La [ANCI explica las medidas de la Instrucción General 4](https://anci.gob.cl/noticias/obligaciones-instruccion-general-n4/), incluida la contención y protección de evidencias.

La ANCI publicó en 2026 una [consulta sobre estándares básicos](https://anci.gob.cl/noticias/consulta-publica-normativa-estandares-basicos-2026/). Esa noticia es una consulta, no prueba por sí sola de la aprobación final de cada control. Antes de operar, comprobar el texto definitivo, su vigencia y eventuales instrucciones particulares de la entidad en el [índice oficial](https://anci.gob.cl/normativa/instrucciones/).

No se ha verificado en esta revisión la condición OIV concreta de la Municipalidad de Yungay ni la de un proveedor aún no identificado. La falta de esa verificación no permite tratar a la entidad como exenta.
