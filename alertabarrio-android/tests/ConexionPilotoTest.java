package cl.alertabarrio.app.modelo;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

public final class ConexionPilotoTest {
    private static String publica(KeyPair par) {
        return Base64.getEncoder().encodeToString(par.getPublic().getEncoded());
    }

    private static String firmar(KeyPair par, ConexionPiloto conexion, String reto) throws Exception {
        Signature firma = Signature.getInstance("SHA256withECDSA");
        firma.initSign(par.getPrivate());
        firma.update(("alertabarrio-piloto-v1\n" + conexion.origen() + "\n" + reto).getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(firma.sign());
    }

    public static void main(String[] args) throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair par = gen.generateKeyPair();
        String clave = publica(par);
        String url = "https://primera-prueba.trycloudflare.com";
        for (String valido : new String[]{" Primera-Prueba ", url, url + "/", url + "/api", url + "/Vistas/reportes-muni.html"}) {
            assert new ConexionPiloto(valido, clave).origen().equals(url);
        }
        for (String dato : new String[]{null, "", "-codigo", "abc-", "abc.def", "https://corto", "http://otro.trycloudflare.com",
                url + ".example", url + ":443", url + "/otra", url + "#link", url + "?q=1", url + "@example.org",
                "https://usuario@prueba.trycloudflare.com", "https://a.b.trycloudflare.com", "abc\ndef", "áé"}) {
            try {
                new ConexionPiloto(dato, clave);
                throw new AssertionError("No debe aceptar " + dato);
            } catch (IllegalArgumentException esperado) { /* válido */ }
        }
        ConexionPiloto primera = new ConexionPiloto(url, clave);
        ConexionPiloto segunda = new ConexionPiloto("segunda-prueba", clave);
        String reto = String.format("%064x", 85);
        String respuesta = firmar(par, primera, reto);
        assert primera.valida(reto, respuesta);
        assert !primera.valida(reto + "2", respuesta);
        assert !primera.valida(reto, "malformada");
        assert !segunda.valida(reto, respuesta);
        assert !segunda.valida(reto, firmar(gen.generateKeyPair(), segunda, reto));
        assert segunda.valida(reto, firmar(par, segunda, reto));
        if (args.length == 2) {
            new ConexionPiloto(args[0], args[1]).comprobar();
            System.out.println("El cliente Java reconoció al piloto por HTTPS.");
        }
        System.out.println("Conexión del piloto verificada con dos direcciones y rechazo de firmas ajenas.");
    }
}
