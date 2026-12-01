# Preparación para la Ley 21.663 y el reporte al CSIRT

Revisión documental: **18 de noviembre de 2026**, horario de referencia America/Santiago.

Estado acordado: no hay un incidente real declarado por el usuario; la entidad que operará Alerta Barrio sigue por definir. Este paquete prepara el trabajo, no acredita cumplimiento legal ni representa una notificación presentada.

## Documentos de trabajo

- [Plan de adecuación y brechas](plan-adecuacion-21663.md): alcance por definir, controles comprobables y tareas para habilitar el piloto.
- [Procedimiento de respuesta y reporte](procedimiento-csirt.md): preparación, clasificación, responsables, tiempos y constancia del envío.
- [Borrador de reporte](plantilla-reporte-csirt.md): plantilla vacía para completar ante un hecho real; contempla alerta, actualización e informe de cierre o situación.
- [Registro de ciberincidentes](registro-ciberincidentes.csv): solo cabecera, sin casos ni datos personales.
- [Fuentes oficiales consultadas](fuentes.md): normativa y canales que se deben volver a comprobar antes de operar.

## Alcance institucional

La ley incluye a las municipalidades dentro de la Administración del Estado y a sus servicios dentro de los esenciales. También contempla servicios digitales y TI gestionados por terceros. La clasificación de un proveedor concreto requiere conocer su actividad y las decisiones de la ANCI; no se presume por crear esta maqueta. La calidad de operador de importancia vital (OIV) requiere calificación formal. Referencia: artículos 1, 4 y 5 de la [Ley 21.663](https://www.bcn.cl/leychile/navegar?idNorma=1202434).

Antes del piloto se debe identificar la institución responsable, comprobar su inscripción y las resoluciones que le correspondan, y acordar con la municipalidad el intercambio de información del proveedor. Un encargado de reportar de un prestador esencial y el delegado exigido a un OIV son funciones distintas; pueden coincidir si se cumplen los requisitos. Referencia: [explicación ANCI sobre ambos roles](https://anci.gob.cl/noticias/el-rol-del-delegado-de-ciberseguridad/).

## Uso del paquete

Las incidencias vecinales, incluida VIF, se gestionan en Alerta Barrio. Una intrusión, filtración o alteración del propio sistema se evalúa por el procedimiento de ciberseguridad. Un reporte vecinal no se remite automáticamente al CSIRT.

Las plantillas vacías pueden permanecer en el repositorio. Sus copias cumplimentadas y evidencias deben ir al repositorio institucional protegido, separado del código. La ruta local `ciberseguridad-privado/` está excluida de Git como ayuda adicional, pero ello no cifra ni controla el acceso a los archivos. No publicar reportes completados en GitHub, en Pages o en exportaciones del mockup.

El responsable institucional debe aprobar este procedimiento, completar contactos y verificar acceso al canal oficial antes de recibir datos reales. La revisión jurídica y de seguridad debe considerar también contratos, normas sectoriales y protección de datos; este paquete no pretende cubrirlas de forma exhaustiva.
