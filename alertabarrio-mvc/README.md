# AlertaBarrio — archivos separados por responsabilidad

Hay dos modos. Abre `index.html` con doble clic para revisar la maqueta sin instalar dependencias. Para guardar reportes ficticios en PostgreSQL y probar el acceso por rol en el servidor, sigue la [guía del piloto local](docs/piloto-local.md).

El servidor incluye límites temporales para el ingreso anónimo, por origen de red y globales por proceso. Los valores y el alcance están explicados en esa guía.

La [operación segura](docs/operacion-segura.md) separa credenciales runtime, migraciones y respaldo; documenta la bitácora y el ensayo de recuperación cifrada.

Los [adjuntos privados de Android](docs/adjuntos-privados.md) permiten recibir varios archivos opcionales y consultarlos desde las vistas municipales autorizadas. Requieren la migración 006; la demo estática no almacena ni publica estos archivos.

Los [avisos automáticos de casos nuevos](docs/avisos-bandeja.md) comprueban la llegada de reportes en Centro de gestión y Reportes. El aviso permite actualizar la bandeja conservando la protección de notas y guardados pendientes.

El [panel Admin de funcionarios y auditoría](docs/admin-funcionarios.md) permite crear cuentas municipales, desactivarlas con revocación de sesiones y consultar las acciones registradas. Requiere la migración 007. Las cuentas administradoras mantienen su gestión operativa separada.

El acceso del servidor exige [contraseña y segundo factor](docs/acceso-municipal.md), con códigos de recuperación y límites por cuenta y dirección. Para actualizar una instalación, aplica la migración 002 y conserva la clave maestra indicada en la guía.

La [preparación para la Ley 21.663 y el CSIRT](docs/ciberseguridad/README.md) incluye brechas, procedimiento y borrador vacío. El operador sigue por definir; no se ha declarado cumplimiento ni presentado una notificación.

```text
alertabarrio-mvc/
├── index.html                       Acceso al login y al panel según la sesión
├── login.html                       Acceso directo al login
├── admin.html                       Acceso directo a administración
├── usuario-muni.html                Acceso directo al centro de gestión
├── reportes-muni.html               Acceso directo a reportes
├── app-movil.html                   Acceso directo al formulario móvil
├── Vistas/
│   ├── admin.html                   Estructura y plantillas de administración
│   ├── usuario-muni.html            Estructura del centro de gestión
│   ├── reportes-muni.html           Estructura y filtros de reportes
│   ├── app-movil.html               Estructura de los pasos del reporte
│   ├── index.html                   Acceso al login
│   ├── login.html                   Formulario de inicio de sesión
│   ├── css/estilos.css              Todos los estilos compartidos
│   ├── css/login.css                Estilos exclusivos del login
│   ├── css/municipal.css            Bandeja, contadores y seguimiento municipal
│   ├── css/admin.css                Funcionarios, auditoría y formularios de Admin
│   ├── js/adminVista.js             Presentación de plantillas de administración
│   └── js/vista.js                  Presentación del DOM a partir de plantillas HTML
├── Modelos/
│   ├── incidenciaModel.js           Tipos de incidencia y estados válidos
│   ├── reporteModel.js              Consulta, creación y actualización de reportes
│   ├── municipalidadModel.js        Consulta y creación de municipalidades
│   ├── borradorModel.js             Datos del formulario durante sus pasos
│   ├── usuarioModel.js              Credenciales de las cuentas de demostración
│   ├── adminModel.js                Administración real y datos ficticios aislados
│   ├── gestionPendienteModel.js     Identificación de guardados pendientes, sin notas
│   └── sesionModel.js               Identidad de sesión por pestaña
├── controlador/
│   ├── adminController.js           Acciones de administración
│   ├── reportesController.js        Búsqueda, filtros, selección y gestión
│   ├── formularioController.js      Avanzar, volver y enviar un reporte
│   ├── accesoController.js          Navegación por rol, sesión y menú móvil
│   └── loginController.js           Inicio de sesión y formulario de acceso
└── tests/                           Pruebas de modelos y autenticación de demostración
```

## Referencias entre los archivos

Las vistas cargan el CSS mediante `<link rel="stylesheet" href="css/estilos.css">`.

El JavaScript se carga desde archivos externos con `<script src="..." defer></script>`, en este orden: modelos necesarios, presentación de la vista y controlador correspondiente. Se usan scripts clásicos para que también funcione al abrir los HTML mediante doble clic.

El catálogo está centralizado en `Modelos/incidenciaModel.js` e incluye Robo, Asalto, Actividad sospechosa, Vandalismo y VIF — Violencia intrafamiliar. Cambiar ese catálogo actualiza las opciones de los filtros y el formulario móvil.

Los controladores llaman a los modelos y coordinan las acciones. `Vistas/js/vista.js` actualiza los elementos visibles y clona las plantillas declaradas en los HTML. Los modelos no dependen del DOM. No hay CSS ni bloques de JavaScript incrustados en las vistas, ni pantallas escritas como cadenas HTML dentro de los controladores.

## Qué funciona en la maqueta

- Login con las dos cuentas de prueba y cierre de sesión.
- Menús por rol y redirecciones al abrir una página sin sesión o fuera del rol permitido.
- Un solo menú en la cabecera, con la sección actual, la cuenta y el cierre de sesión. En pantallas de hasta 720 px, el botón «Menú» abre las secciones; Escape lo cierra y devuelve el foco al botón.
- Navegación entre Admin, centro de gestión, reportes municipales y formulario móvil.
- Creación simulada de municipalidades.
- Búsqueda de reportes por folio, tipo o lugar y filtros por tipo y estado.
- Contadores de Nuevos, Abiertos, En curso y No concluidos que permiten filtrar la bandeja; los cerrados aparecen en el resumen y en el filtro de estados.
- Cambio de estado, notas internas y exportación del resumen de demostración.
- Confirmación antes de abandonar una edición, con opciones de guardar, descartar o seguir editando. El navegador también avisa antes de recargar o cerrar con cambios pendientes.
- Historial del caso con fecha, autor y cambios de estado; notas internas acumuladas, separadas del editor de una nueva nota. VIF aparece destacado en la bandeja y en el detalle.
- Reporte móvil en cuatro pasos, incluyendo VIF, evidencia opcional, dirección y revisión.
- Conservación del borrador al avanzar o volver entre pasos.

## Cuentas y permisos de demostración

- `admin1`: entra a Admin y puede abrir Admin, Centro de gestión, Reportes y el formulario móvil.
- `testmuni`: entra al Centro de gestión y puede abrir únicamente ese panel y Reportes. El menú muestra esas dos secciones; acceder directamente a las otras páginas devuelve al panel municipal.
- Sin sesión: se puede usar el formulario móvil de reportes y abrir el login. Las vistas de gestión redirigen al login.

En esta copia pública, las contraseñas de la maqueta son `demo-admin` y `demo-muni`. Están definidas en `Modelos/usuarioModel.js`. El formulario obtiene el rol de la cuenta autenticada.

`Modelos/sesionModel.js` guarda únicamente el nombre de usuario y el rol en `sessionStorage`; no guarda la contraseña. La sesión se conserva durante la navegación y las recargas dentro de la pestaña. El cierre de sesión la elimina y las páginas revalidan el acceso al usar Atrás o Adelante.

## Límite del prototipo

Al abrir el HTML directamente, los modelos usan datos de demostración en memoria. Los cambios se reinician al recargar o cambiar de página; la identidad de sesión se conserva por separado. La evidencia de la maqueta se representa por el nombre del archivo y el GPS es simulado. El piloto con servidor guarda reportes y sesiones en PostgreSQL; recibe GPS y adjuntos privados desde Android.

El login de la maqueta solo sirve para probar el flujo; el navegador controla su identidad. En el piloto local, Express valida la identidad y los permisos, y PostgreSQL guarda sesiones y hashes de contraseñas. Usa cuentas nuevas para el servidor. La web con servidor muestra avisos de casos nuevos; no envía mensajes externos.

En el servidor, los contadores incluyen todos los reportes autorizados para la cuenta: su municipalidad para Muni y todas para Admin. La búsqueda por folio, tipo o lugar y los filtros por tipo y estado consultan toda esa base autorizada, aunque sus resultados se entregan en páginas de hasta 200 casos. El resumen distingue las coincidencias totales de las cargadas y «Cargar más reportes» conserva los criterios. Una respuesta tardía no sustituye una consulta más reciente.

El guardado municipal usa una clave UUIDv4 estable. Si se pierde su respuesta, reintentar confirma la misma operación sin volver a agregar la nota ni aplicar el estado antiguo. La identificación se conserva por cuenta y folio en `sessionStorage`; no contiene el texto de la nota, estados ni coordenadas. Al recargar se puede comprobar una operación confirmada sin repetir el PATCH. El texto de una edición sin guardar permanece en memoria: si aceptas abandonar la página sin guardarlo, no se conserva una copia del borrador.

Para actualizar una instalación existente, aplica `npm run db:migrate` con la configuración administrativa. La migración `005_gestiones_idempotentes.sql` añade la tabla de confirmaciones y sus permisos de lectura e inserción; la cuenta de la aplicación no puede modificar ni borrar esos registros. La auditoría participa en la misma transacción que el guardado.

La demo usa los mismos estados que el servidor: Nuevo, Abierto, En curso, Cerrado y No concluido. «Nuevo» es el estado de recepción; la gestión puede pasar a los otros cuatro. Los ejemplos y sus notas se reinician al recargar.

La app Android de reportes está en la carpeta hermana `alertabarrio-android`. Su versión 0.3 incorpora GPS opcional, intentos con clave estable y varios adjuntos privados. El servidor necesita las migraciones hasta la 006, aplicadas mediante `npm run db:migrate` con la configuración administrativa, antes de conectarla. La ubicación y los archivos se consultan únicamente desde las vistas municipales autorizadas. El alojamiento continúa pendiente.

## Pruebas

Con Node.js instalado, desde esta carpeta: `npm test`. Las pruebas incluyen modelos, acceso, segundo factor, navegación y protección de la edición. Las verificaciones de PostgreSQL requieren `TEST_DATABASE_URL` con una base temporal; sin ella se omiten.

## Carpetas de trabajo y entrega

La definición de la prioridad 1 está en [database/diseno-datos-permisos.md](database/diseno-datos-permisos.md). El diccionario y el modelo de relaciones describen el diseño. Las tablas que se aplican al piloto están en [database/migrations](database/migrations/).

Al entregar o copiar la maqueta, conserva juntas `Vistas`, `Modelos` y `controlador`. Los HTML de la raíz solo dirigen a los HTML reales de `Vistas`.
