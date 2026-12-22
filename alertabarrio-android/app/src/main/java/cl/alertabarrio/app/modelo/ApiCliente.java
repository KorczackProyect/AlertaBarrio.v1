package cl.alertabarrio.app.modelo;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Locale;
import java.util.LinkedHashMap;
import java.util.Map;
import java.security.MessageDigest;
import java.security.GeneralSecurityException;

import javax.net.ssl.HttpsURLConnection;

/** Transporte nativo del formulario anónimo. No registra ni conserva sus datos. */
public final class ApiCliente {
    private static final int ESPERA_MS = 15000;
    private static final int MAX_RESPUESTA = 64 * 1024;
    private final URL destino;
    private final ConexionPiloto piloto;
    private final boolean demo;
    private final FuenteAdjuntos fuenteAdjuntos;
    private static final Map<String, DemoEnvio> DEMOSTRACIONES = new LinkedHashMap<String, DemoEnvio>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, DemoEnvio> entrada) { return size() > 512; }
    };

    public enum EtapaEnvio { PREPARANDO_ARCHIVO, ENVIANDO_REPORTE, COMPROBANDO_ARCHIVO, ENVIANDO_ARCHIVO }

    @FunctionalInterface
    public interface ProgresoEnvio {
        /** Se ejecuta en el hilo de envío. El número de archivo comienza en uno. */
        void actualizar(EtapaEnvio etapa, int numero, int total);
    }

    public ApiCliente(String apiBase, boolean demo) {
        this(apiBase, demo, null);
    }

    public ApiCliente(String apiBase, boolean demo, FuenteAdjuntos fuenteAdjuntos) {
        this(apiBase, demo, fuenteAdjuntos, null);
    }

    public ApiCliente(ConexionPiloto piloto, FuenteAdjuntos fuenteAdjuntos) {
        this(piloto.origen(), false, fuenteAdjuntos, piloto);
    }

    private ApiCliente(String apiBase, boolean demo, FuenteAdjuntos fuenteAdjuntos, ConexionPiloto piloto) {
        this.piloto = piloto;
        this.demo = demo;
        this.destino = demo ? null : crearDestino(apiBase);
        this.fuenteAdjuntos = fuenteAdjuntos;
    }

    private static URL crearDestino(String apiBase) {
        if (apiBase == null) {
            throw new IllegalArgumentException("Configura una dirección HTTPS válida del servidor.");
        }
        for (int i = 0; i < apiBase.length(); i++) {
            if (Character.isISOControl(apiBase.charAt(i))) {
                throw new IllegalArgumentException("Configura una dirección HTTPS válida del servidor.");
            }
        }
        try {
            URL base = new URL(apiBase.trim());
            String ruta = base.getPath();
            if (!"https".equalsIgnoreCase(base.getProtocol()) || base.getHost().isEmpty()
                    || base.getUserInfo() != null || base.getQuery() != null || base.getRef() != null
                    || (base.getPort() != -1 && (base.getPort() < 1 || base.getPort() > 65535))
                    || !(ruta.isEmpty() || "/".equals(ruta) || "/api".equals(ruta) || "/api/".equals(ruta))) {
                throw new IllegalArgumentException("Usa el origen HTTPS del servidor o su ruta /api/, sin claves ni parámetros.");
            }
            return new URL("https", base.getHost(), base.getPort(), "/api/reportes");
        } catch (MalformedURLException error) {
            throw new IllegalArgumentException("Configura una dirección HTTPS válida del servidor.");
        }
    }

    /** Ejecutar fuera del hilo de interfaz. Nunca reintenta un envío automáticamente. */
    public ResultadoEnvio enviar(Reporte reporte, String claveEnvio) throws ApiException {
        return enviar(new IntentoEnvio(claveEnvio, reporte));
    }

    /** Usa el mismo intento recuperado para conservar también la fecha de la demo. */
    public ResultadoEnvio enviar(IntentoEnvio intento) throws ApiException {
        return enviar(intento, (etapa, numero, total) -> {});
    }

    public ResultadoEnvio enviar(IntentoEnvio intento, ProgresoEnvio progreso) throws ApiException {
        if (intento == null) throw new IllegalArgumentException("Completa el reporte antes de enviarlo.");
        Reporte reporte = intento.getReporte();
        String claveEnvio = intento.getClave();
        if (reporte == null) throw new IllegalArgumentException("Completa el reporte antes de enviarlo.");
        comprobarAdjuntos(reporte, progreso);
        if (demo) {
            synchronized (DEMOSTRACIONES) {
                DemoEnvio previo = DEMOSTRACIONES.get(claveEnvio);
                if (previo != null) {
                    if (!previo.huella.equals(reporte.huella())) {
                        throw new ApiException("Este identificador ya corresponde a otro contenido. No se creó un segundo reporte.", false, 409, 0);
                    }
                    return previo.resultado;
                }
                String folio = "DEMO-" + claveEnvio.replace("-", "").toUpperCase(Locale.ROOT);
                ResultadoEnvio resultado = new ResultadoEnvio(folio, intento.getCreadoEn(), "Nuevo", true);
                DEMOSTRACIONES.put(claveEnvio, new DemoEnvio(reporte.huella(), resultado));
                return resultado;
            }
        }

        int total = reporte.getAdjuntos().size();
        progreso.actualizar(EtapaEnvio.ENVIANDO_REPORTE, 0, total);
        if (piloto != null) {
            try { piloto.comprobar(); }
            catch (IOException fallo) {
                throw new ApiException("No se pudo verificar el piloto. Revisa Internet y usa «Cambiar conexión» si cambió el código. Tu envío sigue pendiente.", true, 0, 0);
            }
        }
        ResultadoEnvio recibo = registrar(intento);
        for (int i = 0; i < total; i++) {
            Adjunto adjunto = reporte.getAdjuntos().get(i);
            try {
                progreso.actualizar(EtapaEnvio.COMPROBANDO_ARCHIVO, i + 1, total);
                if (!consultarRecibido(recibo, adjunto, claveEnvio)) {
                    progreso.actualizar(EtapaEnvio.ENVIANDO_ARCHIVO, i + 1, total);
                    subir(recibo, adjunto, claveEnvio);
                }
            } catch (ApiException error) {
                throw new ApiException("El reporte " + recibo.getFolio() + " ya fue recibido. Quedan archivos pendientes; conserva este envío y vuelve a confirmarlo para completarlos.",
                        true, error.getStatusCode(), error.getRetryAfterSeconds(), recibo);
            } catch (IOException | JSONException error) {
                throw new ApiException("El reporte " + recibo.getFolio() + " ya fue recibido. No se pudieron confirmar todos sus archivos; conserva este envío y vuelve a intentarlo.", true, 0, 0, recibo);
            }
        }
        return recibo;
    }

    private ResultadoEnvio registrar(IntentoEnvio intento) throws ApiException {
        Reporte reporte = intento.getReporte();
        String claveEnvio = intento.getClave();
        HttpsURLConnection conexion = null;
        boolean cuerpoEnviado = false;
        int estadoHttp = 0;
        try {
            JSONObject datos = new JSONObject();
            datos.put("tipo", reporte.getTipo());
            datos.put("direccion", reporte.getDireccion());
            datos.put("observacion", reporte.getObservacion());
            if (!reporte.getAdjuntos().isEmpty()) {
                JSONArray evidencias = new JSONArray();
                for (Adjunto adjunto : reporte.getAdjuntos()) {
                    JSONObject archivo = new JSONObject();
                    archivo.put("idCliente", adjunto.getId());
                    archivo.put("nombre", adjunto.getNombre());
                    archivo.put("tipoMime", adjunto.getTipoMime());
                    archivo.put("tamanoBytes", adjunto.getTamanoBytes());
                    archivo.put("sha256", adjunto.getSha256());
                    evidencias.put(archivo);
                }
                datos.put("evidencias", evidencias);
            }
            if (reporte.getUbicacion() != null) {
                UbicacionGps punto = reporte.getUbicacion();
                JSONObject ubicacion = new JSONObject();
                ubicacion.put("latitud", punto.getLatitud());
                ubicacion.put("longitud", punto.getLongitud());
                ubicacion.put("precisionMetros", punto.getPrecisionMetros());
                datos.put("ubicacion", ubicacion);
            }
            byte[] cuerpo = datos.toString().getBytes(StandardCharsets.UTF_8);
            conexion = conectar(destino, "POST", claveEnvio);
            conexion.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conexion.setRequestProperty("Accept", "application/json");
            conexion.setRequestProperty("Idempotency-Key", claveEnvio);
            conexion.setDoOutput(true);
            conexion.setFixedLengthStreamingMode(cuerpo.length);
            try (OutputStream salida = conexion.getOutputStream()) {
                // Desde aquí una interrupción puede ocurrir después de guardar el caso.
                cuerpoEnviado = true;
                salida.write(cuerpo);
                salida.flush();
            }
            estadoHttp = conexion.getResponseCode();
            if (estadoHttp != 201) {
                int espera = leerEspera(conexion.getHeaderField("Retry-After"));
                boolean incierto = estadoHttp >= 500 || (estadoHttp >= 200 && estadoHttp < 300);
                throw new ApiException(mensajeHttp(estadoHttp), incierto, estadoHttp, espera);
            }
            String respuesta;
            try (InputStream entrada = conexion.getInputStream()) {
                respuesta = leerAcotado(entrada);
            }
            JSONObject recibido = new JSONObject(respuesta).getJSONObject("reporte");
            String folio = cadena(recibido, "id");
            String fecha = cadena(recibido, "recibidoEn");
            String estado = cadena(recibido, "estado");
            try {
                return new ResultadoEnvio(folio, fecha, estado, false);
            } catch (IllegalArgumentException error) {
                throw new ApiException("No se pudo confirmar el folio y la fecha. El reporte podría haberse guardado; evita repetirlo sin comprobarlo.", true, estadoHttp, 0);
            }
        } catch (ApiException error) {
            throw error;
        } catch (JSONException error) {
            throw new ApiException(cuerpoEnviado
                    ? "La respuesta no permitió confirmar el reporte. Podría haberse guardado; evita repetirlo sin comprobarlo."
                    : "No se pudo preparar el reporte. Revisa los datos e inténtalo nuevamente.",
                    cuerpoEnviado, estadoHttp, 0);
        } catch (IOException error) {
            throw new ApiException(cuerpoEnviado
                    ? "Se interrumpió la confirmación. El reporte podría haberse guardado; evita repetirlo sin comprobarlo."
                    : "No se pudo conectar con el servidor. Revisa la conexión e inténtalo nuevamente.",
                    cuerpoEnviado, estadoHttp, 0);
        } finally {
            if (conexion != null) conexion.disconnect();
        }
    }

    private void comprobarAdjuntos(Reporte reporte, ProgresoEnvio progreso) throws ApiException {
        if (reporte.getAdjuntos().isEmpty()) return;
        if (fuenteAdjuntos == null) throw new ApiException("No está disponible el almacenamiento de los archivos. Conserva el envío pendiente y vuelve a abrir la aplicación.", true, 0, 0);
        try {
            int total = reporte.getAdjuntos().size();
            for (int i = 0; i < total; i++) {
                progreso.actualizar(EtapaEnvio.PREPARANDO_ARCHIVO, i + 1, total);
                Adjunto adjunto = reporte.getAdjuntos().get(i);
                try (InputStream entrada = fuenteAdjuntos.abrir(adjunto)) { transferirComprobado(entrada, null, adjunto); }
            }
        } catch (IOException error) {
            throw new ApiException("No se pudo comprobar una copia local de los archivos. Conserva el envío pendiente: si ya se había enviado, el reporte podría estar recibido.", true, 0, 0);
        }
    }

    private boolean consultarRecibido(ResultadoEnvio recibo, Adjunto adjunto, String clave) throws IOException, JSONException, ApiException {
        HttpsURLConnection conexion = conectar(rutaArchivo(recibo, adjunto, true), "GET", clave);
        try {
            int codigo = conexion.getResponseCode();
            if (codigo != 200) throw new ApiException("No se pudo comprobar el archivo.", true, codigo, leerEspera(conexion.getHeaderField("Retry-After")));
            try (InputStream entrada = conexion.getInputStream()) {
                Object valor = new JSONObject(leerAcotado(entrada)).get("recibida");
                if (!(valor instanceof Boolean)) throw new JSONException("Confirmación no válida.");
                return (Boolean)valor;
            }
        } finally { conexion.disconnect(); }
    }

    private void subir(ResultadoEnvio recibo, Adjunto adjunto, String clave) throws IOException, JSONException, ApiException {
        HttpsURLConnection conexion = conectar(rutaArchivo(recibo, adjunto, false), "PUT", clave);
        try {
            conexion.setReadTimeout(60000);
            conexion.setRequestProperty("Content-Type", adjunto.getTipoMime());
            conexion.setDoOutput(true);
            conexion.setFixedLengthStreamingMode(adjunto.getTamanoBytes());
            try (InputStream entrada = fuenteAdjuntos.abrir(adjunto); OutputStream salida = conexion.getOutputStream()) {
                transferirComprobado(entrada, salida, adjunto);
                salida.flush();
            }
            int codigo = conexion.getResponseCode();
            if (codigo != 200) throw new ApiException("No se pudo confirmar el archivo.", true, codigo, leerEspera(conexion.getHeaderField("Retry-After")));
            try (InputStream entrada = conexion.getInputStream()) {
                Object valor = new JSONObject(leerAcotado(entrada)).get("recibida");
                if (!Boolean.TRUE.equals(valor)) throw new JSONException("Confirmación no válida.");
            }
        } finally { conexion.disconnect(); }
    }

    private URL rutaArchivo(ResultadoEnvio recibo, Adjunto adjunto, boolean estado) throws MalformedURLException {
        return new URL(destino.toString() + "/" + recibo.getFolio() + "/evidencias/" + adjunto.getId() + (estado ? "/estado" : ""));
    }

    private static HttpsURLConnection conectar(URL url, String metodo, String clave) throws IOException {
        HttpsURLConnection conexion = (HttpsURLConnection)url.openConnection();
        conexion.setRequestMethod(metodo);
        conexion.setConnectTimeout(ESPERA_MS);
        conexion.setReadTimeout(ESPERA_MS);
        conexion.setInstanceFollowRedirects(false);
        conexion.setUseCaches(false);
        conexion.setRequestProperty("Accept", "application/json");
        conexion.setRequestProperty("Idempotency-Key", clave);
        // El ingreso anónimo no utiliza la sesión del navegador ni cookies.
        conexion.setRequestProperty("Cookie", "");
        return conexion;
    }

    /** Comprueba bytes reales incluso para fuentes de prueba, sin cargar el archivo en memoria. */
    private static void transferirComprobado(InputStream entrada, OutputStream salida, Adjunto adjunto) throws IOException {
        if (entrada == null) throw new IOException("La copia local no está disponible.");
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[32768];
            byte[] cabecera = new byte[FormatosAdjuntos.BYTES_CABECERA];
            int nCabecera = 0;
            long total = 0;
            int n;
            while ((n = entrada.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("Lectura interrumpida.");
                if (n == 0) continue;
                total += n;
                if (total > adjunto.getTamanoBytes() || total > Adjunto.MAX_BYTES) throw new IOException("Tamaño de copia distinto.");
                hash.update(buffer,0,n);
                int copiar = Math.min(cabecera.length - nCabecera,n);
                System.arraycopy(buffer,0,cabecera,nCabecera,copiar); nCabecera += copiar;
                if (salida != null) salida.write(buffer,0,n);
            }
            if (total != adjunto.getTamanoBytes() || !CifradoAdjunto.hexadecimal(hash.digest()).equals(adjunto.getSha256())
                    || !FormatosAdjuntos.coincide(adjunto.getTipoMime(),cabecera,nCabecera)) throw new IOException("La copia local no coincide con el envío.");
        } catch (GeneralSecurityException error) { throw new IOException("No se pudo comprobar el archivo.", error); }
    }

    private static String cadena(JSONObject datos, String clave) throws JSONException {
        Object valor = datos.get(clave);
        if (!(valor instanceof String)) throw new JSONException("Campo de confirmación inválido.");
        return (String) valor;
    }

    private static String leerAcotado(InputStream entrada) throws IOException {
        ByteArrayOutputStream salida = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int longitud;
        while ((longitud = entrada.read(buffer)) != -1) {
            if (salida.size() + longitud > MAX_RESPUESTA) throw new IOException("Respuesta demasiado grande.");
            salida.write(buffer, 0, longitud);
        }
        return new String(salida.toByteArray(), StandardCharsets.UTF_8);
    }

    private static int leerEspera(String valor) {
        if (valor == null || !valor.matches("[0-9]{1,4}")) return 0;
        int segundos = Integer.parseInt(valor);
        return segundos >= 1 && segundos <= 3600 ? segundos : 0;
    }

    private static String mensajeHttp(int codigo) {
        switch (codigo) {
            case 400: return "El servidor rechazó los datos. Revisa el tipo, la dirección y la observación.";
            case 401:
            case 403: return "El servidor no autorizó este envío. Revisa la configuración de la aplicación.";
            case 404: return "No se encontró el servicio de reportes. Revisa la dirección configurada.";
            case 409: return "El identificador del envío ya corresponde a otro contenido. No se creó un segundo reporte; resuelve el intento pendiente antes de continuar.";
            case 413: return "El reporte supera el tamaño permitido. Reduce la observación.";
            case 415: return "El servidor no admite este formato de reporte.";
            case 429: return "Se alcanzó el límite temporal de envíos. Espera antes de volver a intentar.";
            default:
                if (codigo >= 300 && codigo < 400) return "El servicio cambió de dirección. Revisa la configuración antes de enviar nuevamente.";
                return "El servidor no confirmó el reporte. Podría haberse guardado; evita repetirlo sin comprobarlo.";
        }
    }

    private static final class DemoEnvio {
        final String huella;
        final ResultadoEnvio resultado;
        DemoEnvio(String huella, ResultadoEnvio resultado) { this.huella = huella; this.resultado = resultado; }
    }

    public static final class ApiException extends Exception {
        private final boolean incierto;
        private final int statusCode;
        private final int retryAfterSeconds;
        private final ResultadoEnvio reciboParcial;

        public ApiException(String mensaje, boolean incierto, int statusCode, int retryAfterSeconds) {
            this(mensaje, incierto, statusCode, retryAfterSeconds, null);
        }
        public ApiException(String mensaje, boolean incierto, int statusCode, int retryAfterSeconds, ResultadoEnvio reciboParcial) {
            super(mensaje);
            this.incierto = incierto;
            this.statusCode = statusCode;
            this.retryAfterSeconds = retryAfterSeconds;
            this.reciboParcial = reciboParcial;
        }

        public boolean isIncierto() { return incierto; }
        public int getStatusCode() { return statusCode; }
        public int getRetryAfterSeconds() { return retryAfterSeconds; }
        public ResultadoEnvio getReciboParcial() { return reciboParcial; }
    }
}
