package cl.alertabarrio.app.controlador;

import android.app.Activity;
import android.app.AlertDialog;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.View;
import android.view.ViewParent;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.content.Context;
import android.content.Intent;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.net.Uri;
import android.os.Build;
import android.os.PersistableBundle;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import cl.alertabarrio.app.R;
import cl.alertabarrio.app.modelo.ApiCliente;
import cl.alertabarrio.app.modelo.ConexionPiloto;
import cl.alertabarrio.app.modelo.Reporte;
import cl.alertabarrio.app.modelo.ResultadoEnvio;
import cl.alertabarrio.app.modelo.UbicacionGps;
import cl.alertabarrio.app.modelo.IntentoEnvio;
import cl.alertabarrio.app.modelo.AlmacenIntentoPendiente;
import cl.alertabarrio.app.modelo.Adjunto;
import cl.alertabarrio.app.servicio.AlmacenAdjuntos;
import cl.alertabarrio.app.servicio.UbicacionActual;

/** Coordina las vistas, GPS opcional y la confirmación idempotente de un envío. */
public final class MainActivity extends Activity {
    private static final int ELEGIR_ADJUNTOS = 42;
    private static final int MAX_ARCHIVOS = 5;
    private static final long MAX_TOTAL = 25L * 1024 * 1024;
    private static final String[] TIPOS = {"robo", "asalto", "sospechosa", "vandalismo", "vif"};
    private static final String[] NOMBRES = {"Robo", "Asalto", "Actividad sospechosa", "Vandalismo", "VIF — Violencia intrafamiliar"};
    private static final int[] BOTONES_TIPO = {R.id.tipo_robo, R.id.tipo_asalto, R.id.tipo_sospechosa, R.id.tipo_vandalismo, R.id.tipo_vif};
    private static final int[] PANTALLAS = {R.layout.paso_tipo, R.layout.paso_detalles, R.layout.paso_lugar, R.layout.paso_revision, R.layout.paso_recibido};
    private static final String[] TITULOS = {"¿Qué está pasando?", "Cuéntanos qué pasó", "Indica el lugar", "Revisa tu reporte", "Envío finalizado"};
    // Toda operación persistente del proceso comparte el mismo orden, también al recrear la Activity.
    private static final ExecutorService trabajo = Executors.newSingleThreadExecutor();
    private static final AtomicLong generaciones = new AtomicLong();
    private final long generacion = generaciones.incrementAndGet();
    private FrameLayout contenido;
    private TextView titulo, progreso, error;
    private Button continuar, volver;
    private ApiCliente api;
    private ConexionPiloto piloto;
    private AlertDialog dialogoConexion;
    private AlmacenIntentoPendiente almacen;
    private AlmacenAdjuntos archivos;
    private final List<Adjunto> adjuntos = new ArrayList<>();
    private boolean conservarCopias;
    private IntentoEnvio intento;
    private UbicacionActual sensor;
    private UbicacionGps ubicacion;
    private int paso = 0;
    private String tipo = "", direccion = "", observacion = "";
    private boolean demo, ocupado, incierto, buscandoUbicacion;
    private volatile boolean destruido;
    private String mensajeUbicacion = "Puedes usar el GPS o escribir una dirección de referencia.";
    private ResultadoEnvio resultado;
    private ResultadoEnvio reciboParcial;

    @Override public void onCreate(Bundle estadoAnterior) {
        super.onCreate(null);
        demo = getResources().getBoolean(R.bool.modo_demo);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.activity_main);
        contenido = findViewById(R.id.contenido_paso);
        titulo = findViewById(R.id.titulo_paso);
        progreso = findViewById(R.id.progreso_pasos);
        error = findViewById(R.id.aviso_error);
        continuar = findViewById(R.id.boton_continuar);
        volver = findViewById(R.id.boton_volver);
        TextView modo = findViewById(R.id.etiqueta_modo);
        modo.setText(demo ? "DEMOSTRACIÓN" : "ENTORNO DE PRUEBA");
        archivos = new AlmacenAdjuntos(this);
        String base = getString(R.string.api_base_url);
        String clave = getString(R.string.clave_piloto);
        String ambito = (demo ? "demo:" : "servidor:") + base;
        try {
            if (clave.isEmpty()) {
                api = new ApiCliente(base, demo, archivos);
            } else {
                String guardado = getSharedPreferences("piloto", MODE_PRIVATE).getString(clave, base);
                try { piloto = new ConexionPiloto(guardado, clave); }
                catch (IllegalArgumentException invalida) { piloto = new ConexionPiloto(base, clave); }
                api = new ApiCliente(piloto, archivos);
                modo.setText("PILOTO");
                Button cambiar = findViewById(R.id.cambiar_conexion);
                cambiar.setVisibility(View.VISIBLE);
                cambiar.setOnClickListener(v -> cambiarConexion());
            }
        }
        catch (IllegalArgumentException configuracion) { api = null; }
        sensor = new UbicacionActual(this);
        almacen = clave.isEmpty() ? new AlmacenIntentoPendiente(this, ambito)
                : new AlmacenIntentoPendiente(this, "piloto:" + clave, ambito);
        ocupado = true;
        continuar.setOnClickListener(v -> continuar());
        volver.setOnClickListener(v -> retroceder());
        mostrarPaso();
        progreso.setText("Preparando el almacenamiento del reporte…");
        if (api == null) avisar("La conexión de esta aplicación no está configurada. Solicita una versión con la dirección del servidor.");
        recuperarPendiente();
    }

    private boolean activa() { return !destruido && generacion == generaciones.get() && !isFinishing() && !isDestroyed(); }

    private void cambiarConexion() {
        if (!activa() || piloto == null || dialogoConexion != null) return;
        if (ocupado || buscandoUbicacion) {
            Toast.makeText(this, "Espera a que termine la operación.", Toast.LENGTH_SHORT).show();
            return;
        }
        View vista = getLayoutInflater().inflate(R.layout.conexion_piloto, null);
        TextView ayuda = vista.findViewById(R.id.ayuda_conexion);
        TextView estado = vista.findViewById(R.id.estado_conexion);
        EditText campo = vista.findViewById(R.id.codigo_piloto);
        ayuda.setText(getString(R.string.ayuda_conexion, piloto.codigo()));
        AlertDialog dialogo = new AlertDialog.Builder(this).setTitle(R.string.cambiar_conexion)
                .setView(vista).setNegativeButton("Cancelar", null).setPositiveButton("Conectar", null).create();
        dialogoConexion = dialogo;
        dialogo.setOnDismissListener(d -> dialogoConexion = null);
        dialogo.show();
        Button conectar = dialogo.getButton(AlertDialog.BUTTON_POSITIVE);
        conectar.setOnClickListener(v -> {
            String clave = getString(R.string.clave_piloto);
            final ConexionPiloto nueva;
            estado.setVisibility(View.VISIBLE);
            try { nueva = new ConexionPiloto(campo.getText().toString(), clave); }
            catch (IllegalArgumentException invalida) { estado.setText(invalida.getMessage()); return; }
            campo.setEnabled(false);
            conectar.setEnabled(false);
            estado.setText("Verificando la conexión con tu piloto…");
            trabajo.execute(() -> {
                boolean verificada;
                try { nueva.comprobar(); verificada = true; }
                catch (java.io.IOException | RuntimeException fallo) { verificada = false; }
                final boolean aceptar = verificada;
                runOnUiThread(() -> {
                    if (!activa() || !dialogo.isShowing()) return;
                    if (!aceptar) {
                        estado.setText(R.string.fallo_conexion);
                        conectar.setEnabled(true);
                        campo.setEnabled(true);
                        return;
                    }
                    piloto = nueva;
                    api = new ApiCliente(piloto, archivos);
                    getSharedPreferences("piloto", MODE_PRIVATE).edit().putString(clave, piloto.codigo()).apply();
                    dialogo.dismiss();
                    if (intento != null && paso == 3) avisar("Piloto conectado. Puedes reintentar el envío pendiente.");
                    Toast.makeText(this, "Piloto conectado", Toast.LENGTH_SHORT).show();
                });
            });
        });
    }

    /** Carga y decide la limpieza dentro de la cola, después de cualquier envío anterior. */
    private void recuperarPendiente() {
        trabajo.execute(() -> {
            if (!activa()) return;
            IntentoEnvio recuperado = null;
            String problema = null;
            try {
                recuperado = almacen.cargar();
                Set<String> conservar = new HashSet<>();
                if (recuperado != null) for (Adjunto adjunto : recuperado.getReporte().getAdjuntos()) conservar.add(adjunto.getId());
                archivos.limpiarExcepto(conservar);
            } catch (AlmacenIntentoPendiente.PendienteException fallo) { problema = fallo.getMessage(); }
            catch (java.io.IOException limpieza) { /* Las copias huérfanas se vuelven a limpiar al abrir. */ }
            final IntentoEnvio anterior = recuperado;
            final String aviso = problema;
            runOnUiThread(() -> {
                if (!activa()) return;
                ocupado = false;
                intento = anterior;
                if (anterior != null) {
                    Reporte reporte = anterior.getReporte();
                    tipo = reporte.getTipo(); direccion = reporte.getDireccion(); observacion = reporte.getObservacion();
                    ubicacion = reporte.getUbicacion();
                    adjuntos.addAll(reporte.getAdjuntos());
                    paso = 3; incierto = true;
                }
                conservarCopias = aviso != null;
                mostrarPaso();
                if (aviso != null) mostrarProblemaPendiente(aviso);
                else if (api == null) avisar("La conexión de esta aplicación no está configurada. Solicita una versión con la dirección del servidor.");
                else if (intento != null) avisar("Hay un envío pendiente de confirmar. Reintentar usa la misma clave y no crea otro caso.");
            });
        });
    }

    private void mostrarProblemaPendiente(String problemaPendiente) {
        if (!activa()) return;
            continuar.setEnabled(false);
            new AlertDialog.Builder(this).setTitle("No se pudo recuperar el envío pendiente")
                    .setMessage(problemaPendiente + " Un envío anterior podría haberse recibido. No se reenviará nada automáticamente.")
                    .setNegativeButton("Cerrar", (dialogo, cual) -> finish())
                    .setPositiveButton("Descartar copia y comenzar otro", (dialogo, cual) -> {
                        if (!activa() || ocupado) return;
                        ocupado = true;
                        trabajo.execute(() -> {
                            if (!activa()) return;
                            String problema = null;
                            try { almacen.borrar(); archivos.limpiarExcepto(new HashSet<>()); }
                            catch (AlmacenIntentoPendiente.PendienteException | java.io.IOException fallo) { problema = fallo.getMessage(); }
                            final String aviso = problema;
                            runOnUiThread(() -> {
                                if (!activa()) return;
                                ocupado = false;
                                if (aviso != null) { avisar(aviso); mostrarProblemaPendiente(aviso); return; }
                                conservarCopias = false;
                                mostrarPaso();
                            });
                        });
                    }).setCancelable(false).show();
    }

    private String nombreTipo() {
        for (int i = 0; i < TIPOS.length; i++) if (TIPOS[i].equals(tipo)) return NOMBRES[i];
        return "Sin seleccionar";
    }

    private void capturar() {
        if (paso == 1) observacion = ((EditText) findViewById(R.id.observacion)).getText().toString();
        if (paso == 2) direccion = ((EditText) findViewById(R.id.direccion)).getText().toString();
    }

    private void mostrarPaso() {
        detenerUbicacion();
        contenido.removeAllViews();
        getLayoutInflater().inflate(PANTALLAS[paso], contenido, true);
        titulo.setText(TITULOS[paso]);
        titulo.setFocusableInTouchMode(true);
        titulo.requestFocus();
        progreso.setText(paso < 4 ? "Paso " + (paso + 1) + " de 4 · Reporte anónimo" : "Conserva tu folio como referencia");
        error.setText("");
        error.setVisibility(View.GONE);
        volver.setVisibility(paso > 0 && paso < 4 ? View.VISIBLE : View.GONE);
        volver.setText("Volver");
        continuar.setText(paso < 3 ? "Continuar" : paso == 3 ? "Enviar reporte" : "Hacer otro reporte");
        continuar.setEnabled(!ocupado && api != null);
        volver.setEnabled(!ocupado);
        if (paso == 0) prepararTipos();
        if (paso == 1) {
            EditText campo = findViewById(R.id.observacion);
            campo.setSaveEnabled(false);
            campo.setText(observacion);
            findViewById(R.id.seleccionar_adjuntos).setOnClickListener(v -> elegirAdjuntos());
            mostrarAdjuntos();
        }
        if (paso == 2) {
            EditText campo = findViewById(R.id.direccion);
            campo.setSaveEnabled(false);
            campo.setText(direccion);
            findViewById(R.id.obtener_ubicacion).setOnClickListener(v -> solicitarUbicacion());
            findViewById(R.id.quitar_ubicacion).setOnClickListener(v -> {
                detenerUbicacion(); ubicacion = null;
                mensajeUbicacion = "Ubicación GPS quitada. Puedes indicar una dirección o referencia.";
                mostrarUbicacion();
            });
            mostrarUbicacion();
        }
        if (paso == 3) {
            texto(R.id.revision_tipo, nombreTipo());
            texto(R.id.revision_direccion, direccion.trim());
            texto(R.id.revision_observacion, observacion.trim().isEmpty() ? "Sin observaciones adicionales." : observacion.trim());
            texto(R.id.revision_privacidad, "Reporte anónimo · No se solicita nombre ni cuenta.");
            texto(R.id.revision_direccion, direccion.trim().isEmpty() ? "Ubicación indicada mediante GPS." : direccion.trim());
            texto(R.id.revision_ubicacion, ubicacion == null ? "Sin GPS; se enviará la referencia escrita." : descripcionUbicacion(ubicacion));
            texto(R.id.revision_adjuntos, resumenAdjuntos());
            if (intento != null) {
                continuar.setText(reciboParcial == null ? R.string.confirmar_mismo_envio : R.string.completar_adjuntos);
                volver.setText("Revisar / descartar");
            } else volver.setText("Volver");
            mostrarReciboParcial();
        }
        if (paso == 4 && resultado != null) {
            texto(R.id.recibido_folio, resultado.getFolio());
            texto(R.id.recibido_fecha, fechaChile(resultado.getRecibidoEn()));
            texto(R.id.recibido_estado, resultado.getEstado());
            titulo.setText(resultado.isDemo() ? "Prueba completada" : getString(R.string.reporte_recibido));
            final ResultadoEnvio recibo = resultado;
            findViewById(R.id.copiar_folio_recibido).setOnClickListener(v -> copiarFolio(recibo));
            texto(R.id.recibido_mensaje, resultado.isDemo()
                    ? "Este folio es de demostración. No se envió ningún reporte ni se notificó a la municipalidad."
                    : "El servidor confirmó la recepción. Guarda el folio; este canal de prueba no atiende emergencias ni envía notificaciones externas.");
        }
        ocultarTeclado();
        contenido.post(() -> {
            ViewParent padre = contenido.getParent();
            while (padre instanceof View) {
                if (padre instanceof ScrollView) { ((ScrollView) padre).fullScroll(View.FOCUS_UP); break; }
                padre = padre.getParent();
            }
        });
    }

    private void prepararTipos() {
        for (int i = 0; i < TIPOS.length; i++) {
            final String codigo = TIPOS[i];
            Button boton = findViewById(BOTONES_TIPO[i]);
            boton.setSelected(codigo.equals(tipo));
            boton.setEnabled(!ocupado);
            boton.setText((codigo.equals(tipo) ? "✓ " : "") + NOMBRES[i]);
            boton.setOnClickListener(v -> {
                if (!activa() || ocupado) return;
                tipo = codigo;
                prepararTipos();
                error.setVisibility(View.GONE);
            });
        }
    }

    private void continuar() {
        if (!activa() || ocupado || api == null) return;
        capturar();
        try {
            if (paso == 0 && tipo.isEmpty()) throw new IllegalArgumentException("Elige el tipo de incidencia para continuar.");
            if (paso == 1 && observacion.length() > 2000) throw new IllegalArgumentException("La observación admite hasta 2000 caracteres.");
            if (paso == 2) new Reporte(tipo, direccion, observacion, ubicacion, adjuntos);
            if (paso < 3) { paso++; mostrarPaso(); }
            else if (paso == 3) confirmarEnvio();
            else comenzarOtro();
        } catch (IllegalArgumentException invalido) { avisar(invalido.getMessage()); }
    }

    private void comenzarOtro() {
        ocupado = true;
        continuar.setEnabled(false);
        final List<Adjunto> copias = new ArrayList<>(adjuntos);
        trabajo.execute(() -> {
            if (!activa()) return;
            String problema = null;
            try { almacen.borrar(); eliminarCopias(copias); }
            catch (AlmacenIntentoPendiente.PendienteException fallo) { problema = fallo.getMessage(); }
            final String aviso = problema;
            runOnUiThread(() -> {
                if (!activa()) return;
                ocupado = false;
                if (aviso != null) { continuar.setEnabled(api != null); avisar(aviso); return; }
                intento = null; adjuntos.clear(); conservarCopias = false;
                tipo = ""; direccion = ""; observacion = ""; resultado = null; reciboParcial = null; incierto = false;
                ubicacion = null;
                mensajeUbicacion = "Puedes usar el GPS o escribir una dirección de referencia.";
                paso = 0; mostrarPaso();
            });
        });
    }

    private void confirmarEnvio() {
        enviar();
    }

    private String tamano(long bytes) {
        return String.format(new Locale("es", "CL"), "%.1f MB", bytes / (1024d * 1024d));
    }

    private String resumenAdjuntos() {
        if (adjuntos.isEmpty()) return "Sin archivos adjuntos.";
        StringBuilder resumen = new StringBuilder();
        for (Adjunto adjunto : adjuntos) {
            if (resumen.length() > 0) resumen.append('\n');
            resumen.append(adjunto.getNombre()).append(" · ").append(tamano(adjunto.getTamanoBytes()));
        }
        return resumen.toString();
    }

    private void mostrarAdjuntos() {
        if (paso != 1) return;
        LinearLayout lista = findViewById(R.id.lista_adjuntos);
        lista.removeAllViews();
        long total = 0;
        for (Adjunto adjunto : adjuntos) {
            total += adjunto.getTamanoBytes();
            View fila = getLayoutInflater().inflate(R.layout.fila_adjunto, lista, false);
            ((TextView) fila.findViewById(R.id.nombre_adjunto)).setText(adjunto.getNombre());
            ((TextView) fila.findViewById(R.id.tamano_adjunto)).setText(tamano(adjunto.getTamanoBytes()));
            Button quitar = fila.findViewById(R.id.quitar_adjunto);
            quitar.setContentDescription("Quitar " + adjunto.getNombre());
            quitar.setEnabled(!ocupado);
            quitar.setOnClickListener(v -> {
                if (!activa() || ocupado || intento != null) return;
                adjuntos.remove(adjunto);
                trabajo.execute(() -> eliminarCopias(java.util.Collections.singletonList(adjunto)));
                mostrarAdjuntos();
            });
            lista.addView(fila);
        }
        texto(R.id.estado_adjuntos, adjuntos.isEmpty() ? "No has agregado archivos. Son opcionales."
                : adjuntos.size() + " de 5 archivos · " + tamano(total) + " de 25 MB");
        findViewById(R.id.seleccionar_adjuntos).setEnabled(!ocupado && adjuntos.size() < MAX_ARCHIVOS);
    }

    private void elegirAdjuntos() {
        if (!activa() || ocupado || intento != null || adjuntos.size() >= MAX_ARCHIVOS) return;
        capturar();
        Intent elegir = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        elegir.addCategory(Intent.CATEGORY_OPENABLE);
        elegir.setType("*/*");
        elegir.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/*", "video/*", "audio/*"});
        elegir.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        elegir.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivityForResult(elegir, ELEGIR_ADJUNTOS); }
        catch (android.content.ActivityNotFoundException fallo) { avisar("No hay un selector de archivos disponible en este teléfono."); }
    }

    @Override protected void onActivityResult(int solicitud, int resultadoSeleccion, Intent datos) {
        super.onActivityResult(solicitud, resultadoSeleccion, datos);
        if (solicitud != ELEGIR_ADJUNTOS || resultadoSeleccion != RESULT_OK || datos == null || !activa() || ocupado || intento != null || paso != 1) return;
        List<Uri> seleccion = new ArrayList<>();
        ClipData varios = datos.getClipData();
        if (varios != null) {
            // No abrimos siquiera un lote que exceda el límite del reporte.
            if (varios.getItemCount() > MAX_ARCHIVOS - adjuntos.size()) { avisar("Puedes adjuntar hasta 5 archivos en total. Selecciona menos archivos."); return; }
            for (int i = 0; i < varios.getItemCount(); i++) {
                Uri uri = varios.getItemAt(i).getUri();
                if (uri != null && !seleccion.contains(uri)) seleccion.add(uri);
            }
        } else if (datos.getData() != null) seleccion.add(datos.getData());
        if (seleccion.isEmpty()) return;
        for (Uri uri : seleccion) {
            if (!"content".equals(uri.getScheme())) { avisar("Selecciona un archivo desde el selector del teléfono."); return; }
        }
        final List<Adjunto> anteriores = new ArrayList<>(adjuntos);
        ocupado = true;
        continuar.setEnabled(false); volver.setEnabled(false);
        mostrarAdjuntos();
        texto(R.id.estado_adjuntos, "Preparando archivos…");
        error.setVisibility(View.GONE);
        trabajo.execute(() -> {
            List<Adjunto> nuevos = new ArrayList<>();
            String problema = null;
            try {
                long total = 0;
                for (Adjunto previo : anteriores) total += previo.getTamanoBytes();
                for (Uri uri : seleccion) {
                    if (!activa()) throw new java.io.IOException("Selección cancelada.");
                    Adjunto copia = archivos.importar(uri);
                    nuevos.add(copia);
                    total += copia.getTamanoBytes();
                    if (total > MAX_TOTAL) throw new java.io.IOException("Los archivos juntos superan los 25 MB. Selecciona un lote más pequeño.");
                }
            } catch (Exception fallo) {
                problema = fallo instanceof java.io.IOException ? fallo.getMessage() : "No se pudieron preparar los archivos. Selecciona otros e inténtalo de nuevo.";
                eliminarCopias(nuevos); nuevos.clear();
            }
            if (!activa()) { eliminarCopias(nuevos); eliminarCopias(anteriores); return; }
            final String aviso = problema;
            runOnUiThread(() -> {
                if (!activa()) {
                    trabajo.execute(() -> { eliminarCopias(nuevos); eliminarCopias(anteriores); });
                    return;
                }
                ocupado = false;
                adjuntos.addAll(nuevos);
                mostrarAdjuntos();
                continuar.setEnabled(api != null); volver.setEnabled(true);
                if (aviso != null) avisar(aviso);
            });
        });
    }

    private void eliminarCopias(List<Adjunto> copias) {
        for (Adjunto copia : copias) {
            try { archivos.eliminar(copia); }
            catch (Exception fallo) { /* El siguiente inicio limpia las copias que ya no pertenecen a un envío. */ }
        }
    }

    private void copiarFolio(ResultadoEnvio recibo) {
        ClipboardManager portapapeles = getSystemService(ClipboardManager.class);
        if (portapapeles == null) { avisar(getString(R.string.error_copiar_folio)); return; }
        ClipData copia = ClipData.newPlainText(getString(R.string.etiqueta_folio), recibo.getFolio());
        PersistableBundle privacidad = new PersistableBundle();
        privacidad.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
        copia.getDescription().setExtras(privacidad);
        try { portapapeles.setPrimaryClip(copia); }
        catch (SecurityException fallo) { avisar(getString(R.string.error_copiar_folio)); return; }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            Toast.makeText(this, R.string.folio_copiado, Toast.LENGTH_SHORT).show();
        }
    }

    private void mostrarReciboParcial() {
        View tarjeta = findViewById(R.id.recibo_parcial);
        ResultadoEnvio recibo = reciboParcial;
        tarjeta.setVisibility(recibo == null ? View.GONE : View.VISIBLE);
        if (recibo == null) return;
        texto(R.id.folio_parcial, getString(R.string.folio_parcial, recibo.getFolio()));
        findViewById(R.id.copiar_folio_parcial).setOnClickListener(v -> copiarFolio(recibo));
    }

    private void mostrarEstadoEnvio(String mensaje) {
        TextView vista = findViewById(R.id.estado_envio);
        vista.setText(mensaje);
        vista.setVisibility(mensaje == null ? View.GONE : View.VISIBLE);
    }

    private void actualizarProgresoEnvio(ApiCliente.EtapaEnvio etapa, int numero, int total) {
        runOnUiThread(() -> {
            if (!activa() || !ocupado || paso != 3) return;
            switch (etapa) {
                case PREPARANDO_ARCHIVO: mostrarEstadoEnvio(getString(R.string.preparando_archivo, numero, total)); break;
                case ENVIANDO_REPORTE: mostrarEstadoEnvio(getString(R.string.enviando_reporte)); break;
                case COMPROBANDO_ARCHIVO: mostrarEstadoEnvio(getString(R.string.comprobando_archivo, numero, total)); break;
                case ENVIANDO_ARCHIVO: mostrarEstadoEnvio(getString(R.string.enviando_archivo, numero, total)); break;
            }
        });
    }

    private void recuperarControlesEnvio(String estadoPaso, int accion) {
        ocupado = false;
        mostrarEstadoEnvio(null);
        mostrarReciboParcial();
        continuar.setEnabled(true);
        volver.setEnabled(true);
        volver.setText("Revisar / descartar");
        continuar.setText(reciboParcial == null ? accion : R.string.completar_adjuntos);
        progreso.setText(reciboParcial == null ? estadoPaso : "Paso 4 de 4 · Adjuntos pendientes");
    }

    private void enviar() {
        final IntentoEnvio envio;
        try {
            if (intento == null) intento = new IntentoEnvio(new Reporte(tipo, direccion, observacion, ubicacion, adjuntos));
            envio = intento;
        }
        catch (IllegalArgumentException invalido) { avisar(invalido.getMessage()); return; }
        ocupado = true;
        continuar.setEnabled(false);
        volver.setEnabled(false);
        continuar.setText("Enviando…");
        progreso.setText("Paso 4 de 4 · Reporte anónimo");
        mostrarEstadoEnvio(getString(R.string.preparando_envio));
        error.setVisibility(View.GONE);
        trabajo.execute(() -> {
            try {
                // El cifrado y la escritura terminan antes de abrir la conexión,
                // sin bloquear el teclado ni el hilo principal de Android.
                almacen.guardar(envio);
                final ResultadoEnvio recibido = api.enviar(envio, this::actualizarProgresoEnvio);
                String problema = null;
                try { almacen.borrar(); eliminarCopias(envio.getReporte().getAdjuntos()); }
                catch (AlmacenIntentoPendiente.PendienteException fallo) { problema = fallo.getMessage(); }
                final String problemaLimpieza = problema;
                runOnUiThread(() -> {
                    if (!activa()) return;
                    resultado = recibido; reciboParcial = null; ocupado = false; incierto = false; paso = 4;
                    if (problemaLimpieza == null) intento = null;
                    mostrarPaso();
                    if (problemaLimpieza != null) avisar("El reporte fue confirmado, pero no se pudo limpiar la copia pendiente del teléfono. " + problemaLimpieza);
                });
            } catch (AlmacenIntentoPendiente.PendienteException fallo) {
                runOnUiThread(() -> {
                    if (!activa()) return;
                    recuperarControlesEnvio("Paso 4 de 4 · Conexión no iniciada", R.string.reintentar_envio);
                    avisar("No se inició la conexión: " + fallo.getMessage());
                });
            } catch (ApiCliente.ApiException fallo) {
                runOnUiThread(() -> {
                    if (!activa()) return;
                    if (fallo.getReciboParcial() != null) reciboParcial = fallo.getReciboParcial();
                    incierto = fallo.isIncierto();
                    recuperarControlesEnvio("Paso 4 de 4 · Envío sin confirmar", R.string.confirmar_mismo_envio);
                    String espera = fallo.getRetryAfterSeconds() > 0
                            ? getString(R.string.adjuntos_espera, fallo.getRetryAfterSeconds()) : "";
                    if (fallo.getReciboParcial() == null) {
                        avisar((fallo.getMessage() + " " + espera).trim());
                    } else if (!espera.isEmpty()) avisar(espera);
                    else {
                        error.setVisibility(View.GONE);
                        findViewById(R.id.recibo_parcial).announceForAccessibility(
                                getString(R.string.reporte_recibido) + ". " + getString(R.string.adjuntos_pendientes));
                    }
                });
            } catch (RuntimeException fallo) {
                runOnUiThread(() -> {
                    if (!activa()) return;
                    incierto = true;
                    recuperarControlesEnvio("Paso 4 de 4 · Envío sin confirmar", R.string.confirmar_mismo_envio);
                    avisar(reciboParcial == null
                            ? "No se pudo confirmar la recepción. El envío queda protegido en este teléfono; reintenta para recuperar el mismo folio."
                            : "Se interrumpió la confirmación de los archivos. Intenta completarlos de nuevo.");
                });
            }
        });
    }

    private void retroceder() {
        if (!activa()) { finish(); return; }
        if (ocupado) { avisar("Espera a que termine la operación."); return; }
        if (intento != null && paso == 3) { descartarPendiente(); return; }
        capturar();
        if (paso > 0 && paso < 4) { paso--; mostrarPaso(); }
    }

    @Override public void onBackPressed() {
        if (!activa()) { finish(); return; }
        if (ocupado) { avisar("Espera a que termine la operación."); return; }
        if (intento != null && paso == 3) {
            new AlertDialog.Builder(this).setTitle("¿Confirmar el envío después?")
                    .setMessage("El intento quedará cifrado en este teléfono. Al abrir la app podrás recuperar el mismo folio; no se reenviará automáticamente.")
                    .setNegativeButton("Continuar aquí", (dialogo, cual) -> {})
                    .setPositiveButton("Salir", (dialogo, cual) -> finish()).show();
            return;
        }
        if (paso > 0 && paso < 4) { retroceder(); return; }
        if (paso == 4 || tipo.isEmpty()) { finish(); return; }
        new AlertDialog.Builder(this).setTitle("¿Salir del reporte?")
                .setMessage("El borrador se borrará de este teléfono.")
                .setNegativeButton("Continuar reportando", (dialogo, cual) -> {})
                .setPositiveButton("Salir", (dialogo, cual) -> finish()).show();
    }

    private void texto(int id, String valor) { ((TextView) findViewById(id)).setText(valor); }

    private void descartarPendiente() {
        new AlertDialog.Builder(this).setTitle("¿Descartar el intento del teléfono?")
                .setMessage("El servidor podría haber recibido el reporte. Descartarlo no borra ese caso. Si después envías otro, podría quedar duplicado.")
                .setNegativeButton("Conservar", (dialogo, cual) -> {})
                .setPositiveButton("Descartar y revisar", (dialogo, cual) -> {
                    if (!activa() || ocupado) return;
                    ocupado = true;
                    continuar.setEnabled(false); volver.setEnabled(false);
                    trabajo.execute(() -> {
                        if (!activa()) return;
                        String problema = null;
                        try { almacen.borrar(); }
                        catch (AlmacenIntentoPendiente.PendienteException fallo) { problema = fallo.getMessage(); }
                        final String aviso = problema;
                        runOnUiThread(() -> {
                            if (!activa()) return;
                            ocupado = false;
                            if (aviso != null) { continuar.setEnabled(api != null); volver.setEnabled(true); avisar(aviso); return; }
                            intento = null; reciboParcial = null; incierto = false; paso = 2; mostrarPaso();
                        });
                    });
                }).show();
    }

    private String descripcionUbicacion(UbicacionGps dato) {
        return String.format(new Locale("es", "CL"), "Latitud %.6f · Longitud %.6f\nPrecisión aproximada: ±%.0f m.",
                dato.getLatitud(), dato.getLongitud(), Math.ceil(dato.getPrecisionMetros()))
                + " Comprueba que corresponda al lugar del incidente; puedes quitarla y usar una referencia escrita.";
    }

    private void mostrarUbicacion() {
        if (paso != 2) return;
        texto(R.id.estado_ubicacion, ubicacion == null ? mensajeUbicacion
                : (mensajeUbicacion.isEmpty() ? "" : mensajeUbicacion + "\n") + descripcionUbicacion(ubicacion));
        findViewById(R.id.quitar_ubicacion).setVisibility(ubicacion == null ? View.GONE : View.VISIBLE);
        findViewById(R.id.obtener_ubicacion).setEnabled(!buscandoUbicacion);
        continuar.setEnabled(!buscandoUbicacion && api != null);
    }

    private void solicitarUbicacion() {
        if (paso != 2 || buscandoUbicacion) return;
        boolean permiso = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!permiso) {
            requestPermissions(new String[] {Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, 41);
            return;
        }
        buscandoUbicacion = true;
        mensajeUbicacion = "Buscando una ubicación reciente… Puedes tardar hasta 20 segundos.";
        mostrarUbicacion();
        sensor.obtener(new UbicacionActual.Respuesta() {
            @Override public void obtenida(UbicacionGps dato) {
                if (!activa() || paso != 2) return;
                buscandoUbicacion = false; ubicacion = dato;
                mensajeUbicacion = "";
                mostrarUbicacion();
            }
            @Override public void fallo(String mensaje) {
                if (!activa() || paso != 2) return;
                buscandoUbicacion = false;
                mensajeUbicacion = mensaje;
                mostrarUbicacion();
            }
        });
    }

    @Override public void onRequestPermissionsResult(int codigo, String[] permisos, int[] resultados) {
        super.onRequestPermissionsResult(codigo, permisos, resultados);
        if (codigo != 41 || paso != 2) return;
        boolean concedido = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (concedido) solicitarUbicacion();
        else { mensajeUbicacion = "Permiso no concedido. Puedes continuar con una dirección escrita."; mostrarUbicacion(); }
    }

    private void detenerUbicacion() {
        if (sensor != null) sensor.cancelar();
        if (buscandoUbicacion) mensajeUbicacion = "Búsqueda cancelada. Puedes volver a obtener la ubicación o escribir una referencia.";
        buscandoUbicacion = false;
    }

    @Override protected void onStop() {
        detenerUbicacion();
        if (paso == 2) mostrarUbicacion();
        super.onStop();
    }

    @Override protected void onResume() {
        super.onResume();
        // Una instancia sustituida no vuelve a mostrar un borrador ni un pendiente obsoletos.
        if (generacion != generaciones.get()) finish();
    }

    private void avisar(String mensaje) {
        error.setText(mensaje == null ? "No se pudo completar la acción." : mensaje);
        error.setVisibility(View.VISIBLE);
        error.announceForAccessibility(error.getText());
    }

    private void ocultarTeclado() {
        InputMethodManager teclado = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (teclado != null) teclado.hideSoftInputFromWindow(contenido.getWindowToken(), 0);
    }

    private String fechaChile(String fecha) {
        try {
            return DateTimeFormatter.ofPattern("dd MMM yyyy · HH:mm", new Locale("es", "CL"))
                    .withZone(ZoneId.of("America/Santiago")).format(Instant.parse(fecha)) + " · Chile";
        } catch (RuntimeException invalida) { return fecha; }
    }

    // El estado de vistas no guarda el borrador; solo el intento pendiente se cifra por separado.
    @Override protected void onSaveInstanceState(Bundle estado) {
        super.onSaveInstanceState(estado);
        estado.clear();
    }

    @Override protected void onDestroy() {
        destruido = true;
        if (dialogoConexion != null) dialogoConexion.dismiss();
        detenerUbicacion();
        if (intento == null && !conservarCopias && !ocupado) {
            final List<Adjunto> copias = new ArrayList<>(adjuntos);
            trabajo.execute(() -> eliminarCopias(copias));
        }
        // La cola pertenece al proceso: una pantalla nueva espera al envío/importación anteriores.
        super.onDestroy();
    }
}
