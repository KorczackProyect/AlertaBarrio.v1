package cl.alertabarrio.app.modelo;

import java.util.Locale;

/** Descriptor inmutable de una copia privada. Nunca contiene una URI ni una ruta. */
public final class Adjunto {
    public static final int MAX_ARCHIVOS = 5;
    public static final long MAX_BYTES = 10L * 1024 * 1024;
    public static final long MAX_TOTAL_BYTES = 25L * 1024 * 1024;
    private final String id;
    private final String nombre;
    private final String tipoMime;
    private final long tamanoBytes;
    private final String sha256;

    public Adjunto(String id, String nombre, String tipoMime, long tamanoBytes, String sha256) {
        if (id == null || !id.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}")) {
            throw new IllegalArgumentException("El identificador del archivo no es válido.");
        }
        if (nombre == null || nombre.trim().isEmpty() || nombre.length() > 180
                || !nombre.equals(nombre.trim()) || nombre.equals(".") || nombre.equals("..")) {
            throw new IllegalArgumentException("El nombre del archivo no es válido.");
        }
        for (int i = 0; i < nombre.length(); i++) {
            char letra = nombre.charAt(i);
            if ("/\\<>:\"|?*".indexOf(letra) >= 0 || Character.isISOControl(letra)
                    || Character.getType(letra) == Character.FORMAT || Character.isSurrogate(letra)) {
                throw new IllegalArgumentException("El nombre del archivo no es válido.");
            }
        }
        if (!FormatosAdjuntos.esPermitido(tipoMime)) throw new IllegalArgumentException("Selecciona una foto, un video o un audio admitido.");
        if (!FormatosAdjuntos.extensionValida(nombre, tipoMime)) throw new IllegalArgumentException("La extensión del archivo no corresponde a su formato.");
        if (tamanoBytes <= 0 || tamanoBytes > MAX_BYTES) throw new IllegalArgumentException("Cada archivo debe tener contenido y pesar como máximo 10 MiB.");
        if (sha256 == null || !sha256.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("La comprobación del archivo no es válida.");
        this.id = id.toLowerCase(Locale.ROOT);
        this.nombre = nombre;
        this.tipoMime = tipoMime;
        this.tamanoBytes = tamanoBytes;
        this.sha256 = sha256;
    }

    public String getId() { return id; }
    public String getNombre() { return nombre; }
    public String getTipoMime() { return tipoMime; }
    public long getTamanoBytes() { return tamanoBytes; }
    public String getSha256() { return sha256; }
}
