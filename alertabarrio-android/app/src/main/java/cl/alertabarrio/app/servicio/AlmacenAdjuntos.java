package cl.alertabarrio.app.servicio;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import cl.alertabarrio.app.modelo.Adjunto;
import cl.alertabarrio.app.modelo.CifradoAdjunto;
import cl.alertabarrio.app.modelo.FormatosAdjuntos;
import cl.alertabarrio.app.modelo.FuenteAdjuntos;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Copias cifradas en almacenamiento privado excluido del respaldo del teléfono. */
public final class AlmacenAdjuntos implements FuenteAdjuntos {
    private static final String ALIAS = "alertabarrio.adjuntos.v1";
    private static final String NOMBRE = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.abenc";
    private final Context contexto;

    public AlmacenAdjuntos(Context contexto) {
        if (contexto == null) throw new IllegalArgumentException("No se pudo preparar el almacenamiento de archivos.");
        this.contexto = contexto.getApplicationContext();
    }

    /** Debe ejecutarse en un worker. La URI solo vive durante esta copia. */
    public synchronized Adjunto importar(Uri uri) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("Selecciona el archivo desde el teléfono.");
        ContentResolver proveedor = contexto.getContentResolver();
        String nombre;
        String declarado;
        try {
            nombre = consultarNombre(proveedor, uri);
            declarado = proveedor.getType(uri);
        } catch (RuntimeException error) { throw new IOException("No se pudo consultar el archivo seleccionado.", error); }
        String id = UUID.randomUUID().toString();
        File destino = archivo(id);
        if (!destino.createNewFile()) throw new IOException("No se pudo reservar la copia del archivo.");
        boolean completo = false;
        try {
            InputStream origen;
            try { origen = proveedor.openInputStream(uri); }
            catch (RuntimeException error) { throw new IOException("No se pudo abrir el archivo seleccionado.", error); }
            if (origen == null) throw new IOException("El archivo seleccionado no está disponible.");
            try (BufferedInputStream entrada = new BufferedInputStream(origen, 32768)) {
                byte[] cabecera = new byte[FormatosAdjuntos.BYTES_CABECERA];
                entrada.mark(cabecera.length);
                int n = 0;
                while (n < cabecera.length) {
                    if (Thread.currentThread().isInterrupted()) throw new IOException("Se interrumpió la copia del archivo.");
                    int leidos = entrada.read(cabecera,n,cabecera.length-n);
                    if (leidos < 0) break;
                    if (leidos > 0) n += leidos;
                }
                entrada.reset();
                String mime = FormatosAdjuntos.detectar(declarado, cabecera, n);
                if (mime == null) throw new IOException("Elige una foto JPG, PNG, WebP o HEIF; video MP4 o WebM; o audio MP3, M4A, OGG, WAV o AMR válido.");
                CifradoAdjunto.Resumen resumen;
                try (FileOutputStream salida = new FileOutputStream(destino)) {
                    resumen = CifradoAdjunto.cifrar(entrada, salida, llave(true), id);
                    salida.getFD().sync();
                }
                Adjunto adjunto = new Adjunto(id, FormatosAdjuntos.sanearNombre(nombre, mime), mime, resumen.tamanoBytes, resumen.sha256);
                completo = true;
                return adjunto;
            }
        } catch (GeneralSecurityException error) { throw new IOException("No se pudo proteger el archivo en este teléfono.", error); }
        finally {
            if (!completo && destino.exists() && !borrarSeguro(destino)) throw new IOException("No se pudo limpiar una copia incompleta. Vuelve a abrir la aplicación antes de continuar.");
        }
    }

    @Override public synchronized InputStream abrir(Adjunto adjunto) throws IOException {
        if (adjunto == null) throw new IOException("No hay un archivo para abrir.");
        File origen = archivo(adjunto.getId());
        if (!origen.isFile() || origen.length() != adjunto.getTamanoBytes() + 33) {
            throw new IOException("Falta una copia completa del archivo pendiente.");
        }
        FileInputStream entrada = new FileInputStream(origen);
        try { return CifradoAdjunto.descifrar(entrada, llave(false), adjunto); }
        catch (GeneralSecurityException | IOException error) {
            entrada.close();
            throw new IOException("No se pudo abrir la copia protegida del archivo pendiente.", error);
        }
    }

    public synchronized void eliminar(Adjunto adjunto) throws IOException {
        if (adjunto == null) return;
        File destino = archivo(adjunto.getId());
        if (destino.exists() && !borrarSeguro(destino)) throw new IOException("No se pudo eliminar la copia local del archivo.");
    }

    /** El llamante conserva todos los IDs del borrador y del intento pendiente. */
    public synchronized void limpiarExcepto(Set<String> ids) throws IOException {
        if (ids == null) throw new IOException("No se pudo comprobar qué archivos conservar.");
        Set<String> conservar = new HashSet<>(ids);
        for (String id : conservar) validarId(id);
        File[] archivos = directorio().listFiles();
        if (archivos == null) throw new IOException("No se pudo revisar el almacenamiento de archivos.");
        for (File archivo : archivos) {
            String nombre = archivo.getName();
            if (!nombre.matches(NOMBRE)) continue;
            String id = nombre.substring(0,36);
            if (!conservar.contains(id) && !borrarSeguro(archivo)) throw new IOException("No se pudieron limpiar todas las copias locales.");
        }
    }

    private File directorio() throws IOException {
        File base = contexto.getNoBackupFilesDir().getCanonicalFile();
        File esperado = new File(base, "adjuntos").getAbsoluteFile();
        if (!esperado.equals(esperado.getCanonicalFile())) throw new IOException("El almacenamiento privado no es válido.");
        if ((!esperado.isDirectory() && !esperado.mkdirs()) || !esperado.isDirectory()) throw new IOException("No se pudo preparar el almacenamiento privado.");
        return esperado;
    }
    private File archivo(String id) throws IOException {
        validarId(id);
        File esperado = new File(directorio(), id + ".abenc").getAbsoluteFile();
        if (!esperado.equals(esperado.getCanonicalFile())) throw new IOException("La copia local no es válida.");
        return esperado;
    }
    private boolean borrarSeguro(File candidato) throws IOException {
        if (!candidato.getName().matches(NOMBRE)) throw new IOException("La copia local no es válida.");
        File seguro = archivo(candidato.getName().substring(0,36));
        if (!seguro.equals(candidato.getAbsoluteFile()) || seguro.isDirectory()) throw new IOException("La copia local no es válida.");
        return !seguro.exists() || seguro.delete();
    }
    private static void validarId(String id) throws IOException {
        if (id == null || !(id + ".abenc").matches(NOMBRE)) throw new IOException("El identificador de la copia no es válido.");
    }
    private static String consultarNombre(ContentResolver proveedor, Uri uri) {
        try (Cursor cursor = proveedor.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int columna = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (columna >= 0 && !cursor.isNull(columna)) return cursor.getString(columna);
            }
        }
        return "archivo";
    }
    private static synchronized SecretKey llave(boolean crear) throws GeneralSecurityException, IOException {
        KeyStore almacen = KeyStore.getInstance("AndroidKeyStore");
        try { almacen.load(null); }
        catch (java.security.cert.CertificateException error) { throw new GeneralSecurityException(error); }
        if (almacen.containsAlias(ALIAS)) {
            KeyStore.Entry entrada = almacen.getEntry(ALIAS, null);
            if (!(entrada instanceof KeyStore.SecretKeyEntry)) throw new GeneralSecurityException("Clave no disponible.");
            return ((KeyStore.SecretKeyEntry)entrada).getSecretKey();
        }
        if (!crear) throw new GeneralSecurityException("Clave no disponible.");
        KeyGenerator generador = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generador.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).build());
        return generador.generateKey();
    }
}
