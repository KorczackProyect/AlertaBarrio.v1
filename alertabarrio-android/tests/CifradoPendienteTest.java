package cl.alertabarrio.app.modelo;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Verifica el formato y la autenticación AES-GCM sin sustituir AndroidKeyStore. */
public final class CifradoPendienteTest {
    private interface Accion { void ejecutar() throws Exception; }

    private static void rechaza(Accion accion) throws Exception {
        try { accion.ejecutar(); }
        catch (GeneralSecurityException esperado) { return; }
        throw new AssertionError("Se esperaba un fallo de autenticación o formato.");
    }

    public static void main(String[] args) throws Exception {
        KeyGenerator generador = KeyGenerator.getInstance("AES");
        generador.init(256);
        SecretKey clave = generador.generateKey();
        String ambito = "servidor|https://piloto.example/api";
        byte[] texto = "VIF: dirección privada y observación de ejemplo".getBytes(StandardCharsets.UTF_8);
        String primero = CifradoPendiente.cifrar(texto, clave, ambito);
        String segundo = CifradoPendiente.cifrar(texto, clave, ambito);
        assert !primero.equals(segundo) : "Cada cifrado debe usar un IV aleatorio.";
        assert Arrays.equals(texto, CifradoPendiente.descifrar(primero, clave, ambito));
        assert !primero.contains("dirección") && !primero.contains("VIF");
        rechaza(() -> CifradoPendiente.descifrar(primero, clave, "demo|https://piloto.example/api"));
        rechaza(() -> CifradoPendiente.descifrar(primero, clave, "servidor|https://otro.example/api"));
        rechaza(() -> CifradoPendiente.descifrar(primero, generador.generateKey(), ambito));
        byte[] alterado = Base64.getDecoder().decode(primero);
        alterado[alterado.length - 1] ^= 1;
        rechaza(() -> CifradoPendiente.descifrar(Base64.getEncoder().encodeToString(alterado), clave, ambito));
        alterado[0] = 2;
        rechaza(() -> CifradoPendiente.descifrar(Base64.getEncoder().encodeToString(alterado), clave, ambito));
        rechaza(() -> CifradoPendiente.descifrar("no es base64", clave, ambito));
        rechaza(() -> CifradoPendiente.descifrar(Base64.getEncoder().encodeToString(new byte[12]), clave, ambito));
        rechaza(() -> CifradoPendiente.cifrar(new byte[0], clave, ambito));
        rechaza(() -> CifradoPendiente.cifrar(new byte[24 * 1024 + 1], clave, ambito));
        System.out.println("AES-GCM: autenticación, nonce, ámbito, clave, alteraciones y límites correctos.");
    }
}
