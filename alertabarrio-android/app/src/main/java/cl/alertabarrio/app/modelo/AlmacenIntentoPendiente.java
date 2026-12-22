package cl.alertabarrio.app.modelo;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Iterator;
import java.util.Locale;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.ArrayList;
import java.util.List;

/** Un único envío pendiente cifrado. No guarda el resto de los borradores. */
public final class AlmacenIntentoPendiente {
    private static final String ALIAS = "alertabarrio.envio_pendiente.v1";
    private static final String DATOS = "datos_cifrados";
    private static final String AMBITO = "ambito_sha256";
    private final SharedPreferences preferencias;
    private final String ambito;
    private final String huellaAmbito;
    private final String ambitoAnterior;

    public AlmacenIntentoPendiente(Context contexto, String ambito) {
        this(contexto, ambito, null);
    }

    public AlmacenIntentoPendiente(Context contexto, String ambito, String ambitoAnterior) {
        if (contexto == null || ambito == null || ambito.trim().isEmpty() || ambito.length() > 2048) {
            throw new IllegalArgumentException("No se pudo preparar el almacenamiento del envío.");
        }
        for (int i = 0; i < ambito.length(); i++) {
            if (Character.isISOControl(ambito.charAt(i))) throw new IllegalArgumentException("Ámbito no válido.");
        }
        this.preferencias = contexto.getApplicationContext().getSharedPreferences("envio_pendiente_v1", Context.MODE_PRIVATE);
        this.ambito = ambito;
        this.ambitoAnterior = ambitoAnterior;
        this.huellaAmbito = huella(ambito);
    }

    /** Debe finalizar correctamente ANTES de iniciar el POST. */
    public synchronized void guardar(IntentoEnvio intento) throws PendienteException {
        if (intento == null) throw new PendienteException("No hay un reporte listo para enviar.");
        IntentoEnvio existente = cargar();
        if (existente != null) {
            if (!existente.getClave().equals(intento.getClave()) || !existente.getHuella().equals(intento.getHuella())) {
                throw new PendienteException("Hay un envío pendiente. Confírmalo o descártalo antes de crear otro.");
            }
            return;
        }
        try {
            String cifrado = CifradoPendiente.cifrar(serializar(intento).getBytes(StandardCharsets.UTF_8), llave(true), ambito);
            if (!preferencias.edit().clear().putString(AMBITO, huellaAmbito).putString(DATOS, cifrado).commit()) {
                throw new PendienteException("No se pudo proteger el envío en este teléfono. No se inició la conexión; vuelve a intentarlo.");
            }
        } catch (PendienteException error) { throw error; }
        catch (Exception error) {
            throw new PendienteException("No se pudo proteger el envío en este teléfono. No se inició la conexión; vuelve a intentarlo.");
        }
    }

    /** No realiza conexiones ni reenvíos. Un registro ilegible se conserva hasta descartarlo expresamente. */
    public synchronized IntentoEnvio cargar() throws PendienteException {
        try {
            if (!preferencias.contains(DATOS)) return null;
            String guardado = preferencias.getString(AMBITO, "");
            String origen = ambito;
            // Solo se admite el APK anterior con la dirección original incluida en la actualización.
            if (ambitoAnterior != null && huella(ambitoAnterior).equals(guardado)) {
                origen = ambitoAnterior;
            } else if (!huellaAmbito.equals(guardado)) {
                throw new PendienteException("La conexión de la aplicación cambió. El envío anterior no se reenvió; su copia local se conserva hasta que decidas descartarla.");
            }
            byte[] texto = CifradoPendiente.descifrar(preferencias.getString(DATOS, ""), llave(false), origen);
            return restaurar(new String(texto, StandardCharsets.UTF_8));
        } catch (PendienteException error) { throw error; }
        catch (Exception error) {
            throw new PendienteException("No se pudo recuperar el envío pendiente. Su copia local se conserva; no se reenvió automáticamente y podría haberse recibido antes.");
        }
    }

    public synchronized void borrar() throws PendienteException {
        if (!preferencias.edit().clear().commit()) {
            throw new PendienteException("No se pudo eliminar la copia local del envío pendiente.");
        }
    }

    private static synchronized SecretKey llave(boolean crear) throws Exception {
        KeyStore almacen = KeyStore.getInstance("AndroidKeyStore");
        almacen.load(null);
        if (almacen.containsAlias(ALIAS)) {
            KeyStore.Entry entrada = almacen.getEntry(ALIAS, null);
            if (!(entrada instanceof KeyStore.SecretKeyEntry)) throw new GeneralSecurityException("Clave no compatible.");
            return ((KeyStore.SecretKeyEntry) entrada).getSecretKey();
        }
        if (!crear) throw new GeneralSecurityException("La clave no está disponible.");
        KeyGenerator generador = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generador.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).setRandomizedEncryptionRequired(true).build());
        return generador.generateKey();
    }

    private static String serializar(IntentoEnvio intento) throws JSONException {
        Reporte reporte = intento.getReporte();
        JSONObject datos = new JSONObject();
        datos.put("version", 1);
        datos.put("clave", intento.getClave());
        datos.put("creadoEn", intento.getCreadoEn());
        datos.put("tipo", reporte.getTipo());
        datos.put("direccion", reporte.getDireccion());
        datos.put("observacion", reporte.getObservacion());
        if (!reporte.getAdjuntos().isEmpty()) {
            JSONArray adjuntos = new JSONArray();
            for (Adjunto adjunto : reporte.getAdjuntos()) {
                JSONObject archivo = new JSONObject();
                archivo.put("id", adjunto.getId());
                archivo.put("nombre", adjunto.getNombre());
                archivo.put("tipoMime", adjunto.getTipoMime());
                archivo.put("tamanoBytes", adjunto.getTamanoBytes());
                archivo.put("sha256", adjunto.getSha256());
                adjuntos.put(archivo);
            }
            datos.put("adjuntos", adjuntos);
        }
        if (reporte.getUbicacion() != null) {
            UbicacionGps punto = reporte.getUbicacion();
            JSONObject ubicacion = new JSONObject();
            ubicacion.put("latitud", punto.getLatitud());
            ubicacion.put("longitud", punto.getLongitud());
            ubicacion.put("precisionMetros", punto.getPrecisionMetros());
            datos.put("ubicacion", ubicacion);
        }
        return datos.toString();
    }

    private static IntentoEnvio restaurar(String texto) throws JSONException {
        JSONObject datos = new JSONObject(texto);
        validarCampos(datos, "version", "clave", "creadoEn", "tipo", "direccion", "observacion", "ubicacion", "adjuntos");
        if (!(datos.get("version") instanceof Number) || datos.getInt("version") != 1) throw new JSONException("Versión no compatible.");
        UbicacionGps ubicacion = null;
        if (datos.has("ubicacion")) {
            JSONObject punto = datos.getJSONObject("ubicacion");
            validarCampos(punto, "latitud", "longitud", "precisionMetros");
            ubicacion = new UbicacionGps(numero(punto, "latitud"), numero(punto, "longitud"), numero(punto, "precisionMetros"));
        }
        List<Adjunto> adjuntos = new ArrayList<>();
        if (datos.has("adjuntos")) {
            JSONArray archivos = datos.getJSONArray("adjuntos");
            if (archivos.length() > Adjunto.MAX_ARCHIVOS) throw new JSONException("Demasiados archivos.");
            for (int i = 0; i < archivos.length(); i++) {
                JSONObject archivo = archivos.getJSONObject(i);
                validarCampos(archivo, "id", "nombre", "tipoMime", "tamanoBytes", "sha256");
                Object tamano = archivo.get("tamanoBytes");
                if (!(tamano instanceof Integer) && !(tamano instanceof Long)) throw new JSONException("Tamaño no válido.");
                adjuntos.add(new Adjunto(cadena(archivo, "id"), cadena(archivo, "nombre"), cadena(archivo, "tipoMime"), ((Number)tamano).longValue(), cadena(archivo, "sha256")));
            }
        }
        return new IntentoEnvio(cadena(datos, "clave"), new Reporte(cadena(datos, "tipo"), cadena(datos, "direccion"), cadena(datos, "observacion"), ubicacion, adjuntos), cadena(datos, "creadoEn"));
    }

    private static String cadena(JSONObject datos, String campo) throws JSONException {
        Object valor = datos.get(campo);
        if (!(valor instanceof String)) throw new JSONException("Campo no válido.");
        return (String) valor;
    }

    private static double numero(JSONObject datos, String campo) throws JSONException {
        Object valor = datos.get(campo);
        if (!(valor instanceof Number)) throw new JSONException("Coordenada no válida.");
        return ((Number) valor).doubleValue();
    }

    private static void validarCampos(JSONObject datos, String... campos) throws JSONException {
        java.util.Set<String> permitidos = new java.util.HashSet<>(java.util.Arrays.asList(campos));
        Iterator<String> nombres = datos.keys();
        while (nombres.hasNext()) if (!permitidos.contains(nombres.next())) throw new JSONException("Campo no válido.");
    }

    private static String huella(String valor) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(valor.getBytes(StandardCharsets.UTF_8));
            StringBuilder salida = new StringBuilder(64);
            for (byte dato : hash) salida.append(String.format(Locale.ROOT, "%02x", dato & 0xff));
            return salida.toString();
        } catch (GeneralSecurityException imposible) { throw new IllegalStateException("No se pudo identificar la conexión."); }
    }

    public static final class PendienteException extends Exception {
        public PendienteException(String mensaje) { super(mensaje); }
    }
}
