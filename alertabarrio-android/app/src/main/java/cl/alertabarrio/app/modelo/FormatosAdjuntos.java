package cl.alertabarrio.app.modelo;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** Lista cerrada y comprobación inicial de contenedores; el servidor vuelve a validarlos. */
public final class FormatosAdjuntos {
    public static final int BYTES_CABECERA = 4096;
    private static final Map<String, String> EXTENSIONES;
    static {
        Map<String, String> tipos = new LinkedHashMap<>();
        tipos.put("image/jpeg", ".jpg"); tipos.put("image/png", ".png");
        tipos.put("image/webp", ".webp"); tipos.put("image/heic", ".heic");
        tipos.put("image/heif", ".heif"); tipos.put("video/mp4", ".mp4");
        tipos.put("video/webm", ".webm"); tipos.put("audio/mpeg", ".mp3");
        tipos.put("audio/mp4", ".m4a"); tipos.put("audio/ogg", ".ogg");
        tipos.put("audio/wav", ".wav"); tipos.put("audio/amr", ".amr");
        EXTENSIONES = Collections.unmodifiableMap(tipos);
    }
    private FormatosAdjuntos() { }
    public static boolean esPermitido(String mime) { return EXTENSIONES.containsKey(mime); }
    public static boolean extensionValida(String nombre, String mime) {
        if (nombre == null || !esPermitido(mime)) return false;
        int punto = nombre.lastIndexOf('.');
        if (punto < 1) return false;
        String extension = punto >= 0 ? nombre.substring(punto).toLowerCase(Locale.ROOT) : "";
        if (extension.equals(EXTENSIONES.get(mime))) return true;
        return (mime.equals("image/jpeg") && extension.equals(".jpeg"))
                || (mime.equals("video/mp4") && extension.equals(".m4v"))
                || (mime.equals("audio/mp4") && extension.equals(".mp4"))
                || (mime.equals("audio/ogg") && (extension.equals(".oga") || extension.equals(".opus")));
    }

    public static String detectar(String declarado, byte[] bytes, int longitud) {
        String mime = declarado == null ? "" : declarado.toLowerCase(Locale.ROOT).trim();
        if (mime.equals("audio/x-wav") || mime.equals("audio/wave")) mime = "audio/wav";
        if (mime.equals("image/jpg")) mime = "image/jpeg";
        if (esPermitido(mime) && coincide(mime, bytes, longitud)) return mime;
        // Un proveedor puede no informar el tipo. Una discrepancia expresa se rechaza.
        if (!mime.isEmpty() && !mime.equals("application/octet-stream")) return null;
        for (String candidato : EXTENSIONES.keySet()) {
            if (coincide(candidato, bytes, longitud)) return candidato;
        }
        return null;
    }

    public static boolean coincide(String mime, byte[] b, int n) {
        if (b == null || n < 6 || n > b.length) return false;
        if (marca(b,n,"avif","avis")) return false;
        switch (mime == null ? "" : mime) {
            case "image/jpeg": return n >= 3 && (b[0] & 255) == 255 && (b[1] & 255) == 216 && (b[2] & 255) == 255;
            case "image/png": return n >= 8 && (b[0] & 255) == 137 && texto(b,n,1,"PNG\r\n\u001a\n");
            case "image/webp": return n >= 16 && texto(b,n,0,"RIFF") && texto(b,n,8,"WEBP");
            case "audio/wav": return n >= 16 && texto(b,n,0,"RIFF") && texto(b,n,8,"WAVE");
            case "audio/amr": return texto(b,n,0,"#!AMR\n") || texto(b,n,0,"#!AMR-WB\n");
            case "audio/ogg": return n >= 27 && texto(b,n,0,"OggS") && b[4] == 0;
            case "audio/mpeg": return texto(b,n,0,"ID3") || ((b[0] & 255) == 255 && (b[1] & 224) == 224 && (b[1] & 24) != 8 && (b[1] & 6) != 0 && (b[2] & 240) != 240 && (b[2] & 240) != 0);
            case "video/webm": return n >= 4 && (b[0] & 255) == 26 && (b[1] & 255) == 69 && (b[2] & 255) == 223 && (b[3] & 255) == 163 && contiene(b,n,new byte[] { 0x42, (byte)0x82, (byte)0x84, 'w', 'e', 'b', 'm' });
            case "image/heic": return marca(b,n,"heic","heix","hevc","hevx");
            case "image/heif": return marca(b,n,"heic","heix","hevc","hevx","mif1","msf1");
            case "video/mp4":
            case "audio/mp4": return texto(b,n,4,"ftyp") && !marca(b,n,"heic","heix","hevc","hevx","mif1","msf1","avif","avis")
                    && marca(b,n,"isom","iso2","iso3","iso4","iso5","iso6","mp41","mp42","avc1","dash","M4V ","M4A ","M4B ","M4P ","MSNV");
            default: return false;
        }
    }
    private static boolean contiene(byte[] b, int n, byte[] patron) {
        for (int i = 0; i <= n - patron.length; i++) {
            int j = 0; while (j < patron.length && b[i+j] == patron[j]) j++;
            if (j == patron.length) return true;
        }
        return false;
    }

    private static boolean marca(byte[] b, int n, String... marcas) {
        if (!texto(b,n,4,"ftyp") || n < 16) return false;
        long longitud = ((long)(b[0]&255)<<24) | ((long)(b[1]&255)<<16) | ((long)(b[2]&255)<<8) | (b[3]&255);
        if (longitud < 16 || longitud > n || longitud > 4096 || longitud % 4 != 0) return false;
        int limite = (int)longitud;
        for (int i = 8; i + 4 <= limite; i += 4) {
            if (i == 12) continue;
            for (String marca : marcas) if (texto(b,n,i,marca)) return true;
        }
        return false;
    }
    private static boolean texto(byte[] b, int n, int inicio, String texto) {
        byte[] esperado = texto.getBytes(StandardCharsets.ISO_8859_1);
        if (inicio + esperado.length > n) return false;
        for (int i = 0; i < esperado.length; i++) if (b[inicio+i] != esperado[i]) return false;
        return true;
    }

    public static String sanearNombre(String original, String mime) {
        if (!esPermitido(mime)) throw new IllegalArgumentException("Formato de archivo no admitido.");
        String valor = original == null ? "archivo" : original;
        int separador = Math.max(valor.lastIndexOf('/'), valor.lastIndexOf('\\'));
        if (separador >= 0) valor = valor.substring(separador + 1);
        int punto = valor.lastIndexOf('.');
        if (punto > 0) valor = valor.substring(0, punto);
        StringBuilder seguro = new StringBuilder();
        for (int i = 0; i < valor.length() && seguro.length() < 130; i++) {
            char c = valor.charAt(i);
            if (Character.isLetterOrDigit(c) || c == ' ' || c == '-' || c == '_') seguro.append(c);
        }
        String base = seguro.toString().trim();
        if (base.isEmpty()) base = "archivo";
        return base + EXTENSIONES.get(mime);
    }
}
