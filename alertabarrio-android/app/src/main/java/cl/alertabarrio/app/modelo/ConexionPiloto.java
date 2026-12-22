package cl.alertabarrio.app.modelo;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** El código identifica la dirección temporal. La clave pública identifica al piloto. */
public final class ConexionPiloto {
    private static final Pattern DIRECCION = Pattern.compile(
            "(https://)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\\.trycloudflare\\.com(?:/|/api/?|/vistas/reportes-muni\\.html)?)?");
    private final String codigo;
    private final PublicKey clave;

    public ConexionPiloto(String entrada, String clavePublica) {
        String dato = entrada == null ? "" : entrada.trim();
        Matcher m = DIRECCION.matcher(dato.toLowerCase(Locale.ROOT));
        if (!dato.matches("[ -~]{1,160}") || !m.matches() || (m.group(1) != null && m.group(3) == null)) {
            throw new IllegalArgumentException("Escribe el código con guiones o pega el enlace HTTPS del piloto.");
        }
        codigo = m.group(2);
        try {
            byte[] der = Base64.getDecoder().decode(clavePublica);
            clave = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
        } catch (GeneralSecurityException | IllegalArgumentException error) {
            throw new IllegalArgumentException("La identidad del piloto no es válida.");
        }
    }

    public String codigo() { return codigo; }
    public String origen() { return "https://" + codigo + ".trycloudflare.com"; }

    boolean valida(String reto, String respuesta) {
        try {
            Signature verificador = Signature.getInstance("SHA256withECDSA");
            verificador.initVerify(clave);
            String mensaje = "alertabarrio-piloto-v1\n" + origen() + "\n" + reto;
            verificador.update(mensaje.getBytes(StandardCharsets.UTF_8));
            return verificador.verify(Base64.getDecoder().decode(respuesta));
        } catch (GeneralSecurityException | IllegalArgumentException error) {
            return false;
        }
    }

    /** Solo envía un reto aleatorio, sin datos del formulario ni del teléfono. */
    public void comprobar() throws IOException {
        byte[] azar = new byte[32];
        new SecureRandom().nextBytes(azar);
        StringBuilder hex = new StringBuilder(64);
        for (byte b : azar) hex.append(Character.forDigit((b & 255) >>> 4, 16)).append(Character.forDigit(b & 15, 16));
        String reto = hex.toString();
        URL endpoint = new URL(origen() + "/api/piloto/conexion?reto=" + reto);
        HttpsURLConnection conexion = (HttpsURLConnection) endpoint.openConnection();
        try {
            conexion.setConnectTimeout(6000);
            conexion.setReadTimeout(6000);
            conexion.setInstanceFollowRedirects(false);
            conexion.setUseCaches(false);
            conexion.setRequestProperty("Accept", "text/plain");
            if (conexion.getResponseCode() != 200) throw new IOException("Piloto no disponible.");
            try (InputStream datos = conexion.getInputStream()) {
                ByteArrayOutputStream salida = new ByteArrayOutputStream();
                byte[] buffer = new byte[128];
                int leidos;
                while ((leidos = datos.read(buffer)) != -1) {
                    if (salida.size() + leidos > 128) throw new IOException("Respuesta no válida.");
                    salida.write(buffer, 0, leidos);
                }
                if (!valida(reto, new String(salida.toByteArray(), StandardCharsets.US_ASCII))) {
                    throw new IOException("No se reconoció la identidad del piloto.");
                }
            }
        } finally { conexion.disconnect(); }
    }
}
