package cl.alertabarrio.app.modelo;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Formato privado autenticado, con lectura y escritura acotadas. No crea archivos. */
public final class CifradoAdjunto {
    public static final long MAX_CIFRADO_BYTES = Adjunto.MAX_BYTES + 33;
    private static final byte[] CABECERA = { 'A', 'B', 'A', 'D', 1 };
    private CifradoAdjunto() { }

    public static Resumen cifrar(InputStream entrada, OutputStream salida, SecretKey llave, String id) throws IOException {
        try {
            Cipher cifrador = Cipher.getInstance("AES/GCM/NoPadding");
            // AndroidKeyStore requiere que el propio proveedor genere el IV aleatorio.
            cifrador.init(Cipher.ENCRYPT_MODE, llave);
            byte[] iv = cifrador.getIV();
            if (iv == null || iv.length != 12) throw new IOException("No se pudo proteger el archivo.");
            cifrador.updateAAD(aad(id));
            salida.write(CABECERA); salida.write(iv);
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            long total = 0;
            byte[] buffer = new byte[32768];
            int leidos;
            while ((leidos = entrada.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("Se interrumpió la copia del archivo.");
                if (leidos == 0) continue;
                total += leidos;
                if (total > Adjunto.MAX_BYTES) throw new IOException("Cada archivo puede pesar como máximo 10 MiB.");
                hash.update(buffer, 0, leidos);
                byte[] bloque = cifrador.update(buffer, 0, leidos);
                if (bloque != null) salida.write(bloque);
            }
            if (total == 0) throw new IOException("El archivo está vacío.");
            salida.write(cifrador.doFinal());
            return new Resumen(total, hexadecimal(hash.digest()));
        } catch (GeneralSecurityException error) { throw new IOException("No se pudo proteger el archivo.", error); }
    }

    /** La autenticidad se confirma al llegar a EOF. El consumidor debe leer hasta el final. */
    public static InputStream descifrar(InputStream entrada, SecretKey llave, Adjunto adjunto) throws IOException {
        try {
            byte[] cabecera = new byte[CABECERA.length];
            leerCompleto(entrada, cabecera);
            if (!Arrays.equals(cabecera, CABECERA)) throw new IOException("La copia del archivo no es válida.");
            byte[] iv = new byte[12]; leerCompleto(entrada, iv);
            Cipher cifrador = Cipher.getInstance("AES/GCM/NoPadding");
            cifrador.init(Cipher.DECRYPT_MODE, llave, new GCMParameterSpec(128, iv));
            cifrador.updateAAD(aad(adjunto.getId()));
            return new EntradaAutenticada(entrada, cifrador, adjunto);
        } catch (GeneralSecurityException error) { throw new IOException("No se pudo abrir la copia protegida del archivo.", error); }
    }

    private static byte[] aad(String id) { return ("alertabarrio:adjunto:v1:" + id).getBytes(StandardCharsets.UTF_8); }
    private static void leerCompleto(InputStream entrada, byte[] bytes) throws IOException {
        int posicion = 0;
        while (posicion < bytes.length) {
            int n = entrada.read(bytes, posicion, bytes.length - posicion);
            if (n < 0) throw new IOException("La copia del archivo está incompleta.");
            if (n > 0) posicion += n;
        }
    }
    public static String hexadecimal(byte[] bytes) {
        char[] letras = "0123456789abcdef".toCharArray();
        char[] texto = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) { texto[i*2] = letras[(bytes[i]&255)>>>4]; texto[i*2+1] = letras[bytes[i]&15]; }
        return new String(texto);
    }
    public static final class Resumen {
        public final long tamanoBytes;
        public final String sha256;
        Resumen(long tamanoBytes, String sha256) { this.tamanoBytes = tamanoBytes; this.sha256 = sha256; }
    }

    private static final class EntradaAutenticada extends InputStream {
        private final InputStream entrada;
        private final Cipher cifrador;
        private final Adjunto adjunto;
        private final MessageDigest hash;
        private final byte[] cifrados = new byte[32768];
        private final byte[] prefijo = new byte[FormatosAdjuntos.BYTES_CABECERA];
        private byte[] bloque = new byte[0];
        private int posicion;
        private int nPrefijo;
        private long totalCifrado;
        private long total;
        private boolean finalizado;
        private boolean cerrado;
        EntradaAutenticada(InputStream entrada, Cipher cifrador, Adjunto adjunto) throws GeneralSecurityException {
            this.entrada = entrada; this.cifrador = cifrador; this.adjunto = adjunto;
            hash = MessageDigest.getInstance("SHA-256");
        }
        @Override public int read() throws IOException {
            byte[] uno = new byte[1]; int n = read(uno,0,1); return n == -1 ? -1 : uno[0]&255;
        }
        @Override public int read(byte[] destino, int inicio, int longitud) throws IOException {
            if (cerrado) throw new IOException("La lectura ya está cerrada.");
            if (destino == null) throw new NullPointerException();
            if (inicio < 0 || longitud < 0 || inicio > destino.length - longitud) throw new IndexOutOfBoundsException();
            if (longitud == 0) return 0;
            while (posicion == bloque.length) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("Se interrumpió la lectura del archivo.");
                if (finalizado) return -1;
                int n = entrada.read(cifrados);
                try {
                    if (n == -1) { bloque = cifrador.doFinal(); finalizado = true; }
                    else {
                        if (n == 0) continue;
                        totalCifrado += n;
                        if (totalCifrado > Adjunto.MAX_BYTES + 16) throw new IOException("La copia del archivo supera el límite.");
                        bloque = cifrador.update(cifrados,0,n);
                    }
                } catch (GeneralSecurityException error) { throw new IOException("La copia protegida del archivo está dañada.", error); }
                if (bloque == null) bloque = new byte[0];
                posicion = 0;
                if (bloque.length > 0) {
                    total += bloque.length;
                    if (total > adjunto.getTamanoBytes() || total > Adjunto.MAX_BYTES) throw new IOException("El tamaño del archivo cambió.");
                    hash.update(bloque);
                    int copiar = Math.min(prefijo.length - nPrefijo, bloque.length);
                    System.arraycopy(bloque,0,prefijo,nPrefijo,copiar); nPrefijo += copiar;
                }
                if (finalizado && (total != adjunto.getTamanoBytes()
                        || !hexadecimal(hash.digest()).equals(adjunto.getSha256())
                        || !FormatosAdjuntos.coincide(adjunto.getTipoMime(), prefijo, nPrefijo))) {
                    throw new IOException("La copia del archivo no coincide con el reporte pendiente.");
                }
            }
            int n = Math.min(longitud, bloque.length - posicion);
            System.arraycopy(bloque,posicion,destino,inicio,n); posicion += n;
            return n;
        }
        @Override public void close() throws IOException { cerrado = true; entrada.close(); }
    }
}
