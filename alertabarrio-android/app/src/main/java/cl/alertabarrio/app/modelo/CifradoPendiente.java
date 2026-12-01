package cl.alertabarrio.app.modelo;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Formato autenticado versionado; la clave se suministra desde AndroidKeyStore. */
final class CifradoPendiente {
    private static final int MAX_TEXTO = 24 * 1024;
    private static final int IV_BYTES = 12;

    private CifradoPendiente() { }

    static String cifrar(byte[] texto, SecretKey clave, String ambito) throws GeneralSecurityException {
        if (texto == null || texto.length == 0 || texto.length > MAX_TEXTO) throw new GeneralSecurityException("Tamaño inválido.");
        Cipher cifrador = Cipher.getInstance("AES/GCM/NoPadding");
        cifrador.init(Cipher.ENCRYPT_MODE, clave);
        cifrador.updateAAD(aad(ambito));
        byte[] iv = cifrador.getIV();
        if (iv.length != IV_BYTES) throw new GeneralSecurityException("IV no compatible.");
        byte[] cifrado = cifrador.doFinal(texto);
        return Base64.getEncoder().encodeToString(ByteBuffer.allocate(1 + IV_BYTES + cifrado.length)
                .put((byte) 1).put(iv).put(cifrado).array());
    }

    static byte[] descifrar(String registro, SecretKey clave, String ambito) throws GeneralSecurityException {
        if (registro == null || registro.length() > 36 * 1024) throw new GeneralSecurityException("Registro inválido.");
        final byte[] bytes;
        try { bytes = Base64.getDecoder().decode(registro); }
        catch (IllegalArgumentException invalido) { throw new GeneralSecurityException("Registro inválido."); }
        if (bytes.length < 1 + IV_BYTES + 16 || bytes[0] != 1) throw new GeneralSecurityException("Registro inválido.");
        ByteBuffer entrada = ByteBuffer.wrap(bytes);
        entrada.get();
        byte[] iv = new byte[IV_BYTES];
        entrada.get(iv);
        byte[] cifrado = new byte[entrada.remaining()];
        entrada.get(cifrado);
        Cipher descifrador = Cipher.getInstance("AES/GCM/NoPadding");
        descifrador.init(Cipher.DECRYPT_MODE, clave, new GCMParameterSpec(128, iv));
        descifrador.updateAAD(aad(ambito));
        byte[] texto = descifrador.doFinal(cifrado);
        if (texto.length == 0 || texto.length > MAX_TEXTO) throw new GeneralSecurityException("Tamaño inválido.");
        return texto;
    }

    private static byte[] aad(String ambito) {
        return ("alertabarrio:pendiente:v1:" + ambito).getBytes(StandardCharsets.UTF_8);
    }
}
