import cl.alertabarrio.app.modelo.ApiCliente;
import cl.alertabarrio.app.modelo.Reporte;
import cl.alertabarrio.app.modelo.ResultadoEnvio;
import cl.alertabarrio.app.modelo.UbicacionGps;
import cl.alertabarrio.app.modelo.IntentoEnvio;

/** Pruebas JVM sin dependencias externas; ejecutar con -ea. */
public final class ModelosTest {
    private static void rechaza(Runnable accion) {
        try { accion.run(); }
        catch (IllegalArgumentException esperado) { return; }
        throw new AssertionError("Se esperaba un rechazo de validación.");
    }

    private static String repetir(char caracter, int cantidad) {
        char[] texto = new char[cantidad];
        java.util.Arrays.fill(texto, caracter);
        return new String(texto);
    }

    public static void main(String[] args) throws Exception {
        for (String tipo : new String[] {"robo", "asalto", "sospechosa", "vandalismo", "vif"}) {
            Reporte reporte = new Reporte(tipo, "  Referencia ficticia  ", "  Observación ficticia  ");
            assert tipo.equals(reporte.getTipo());
            assert "Referencia ficticia".equals(reporte.getDireccion());
            assert "Observación ficticia".equals(reporte.getObservacion());
        }
        rechaza(() -> new Reporte("otro", "Referencia", ""));
        rechaza(() -> new Reporte("vif", "  ", ""));
        rechaza(() -> new Reporte("vif", repetir('a', 301), ""));
        rechaza(() -> new Reporte("vif", "Referencia", repetir('a', 2001)));
        rechaza(() -> new Reporte("vif", "Referencia\u0000oculta", ""));
        rechaza(() -> new Reporte("vif", "Referencia", "Observación\u0000oculta"));
        assert new Reporte("vif", repetir('a', 300), repetir('b', 2000)).getObservacion().length() == 2000;
        assert new Reporte("vif", "Referencia", null).getObservacion().isEmpty();

        UbicacionGps gps = new UbicacionGps(-37.119, -72.019, 34.5);
        Reporte conGps = new Reporte("vif", "", "Observación", gps);
        assert conGps.getDireccion().isEmpty();
        assert conGps.getUbicacion().getPrecisionMetros() == 34.5;
        new UbicacionGps(-90, -180, 100000);
        new UbicacionGps(90, 180, .1);
        rechaza(() -> new UbicacionGps(Double.NaN, -72, 20));
        rechaza(() -> new UbicacionGps(-37, Double.POSITIVE_INFINITY, 20));
        rechaza(() -> new UbicacionGps(-37, -72, Double.NaN));
        rechaza(() -> new UbicacionGps(-90.01, -72, 20));
        rechaza(() -> new UbicacionGps(-37, 180.01, 20));
        rechaza(() -> new UbicacionGps(-37, -72, 0));
        rechaza(() -> new UbicacionGps(-37, -72, -1));
        rechaza(() -> new UbicacionGps(-37, -72, 100000.01));
        assert conGps.huella().equals(new Reporte("vif", "", "Observación", new UbicacionGps(-37.119, -72.019, 34.5)).huella());
        assert !conGps.huella().equals(new Reporte("vif", "", "Observación", new UbicacionGps(-37.119, -72.019, 35)).huella());
        assert !new Reporte("vif", "a", "bc").huella().equals(new Reporte("vif", "ab", "c").huella());
        assert new Reporte("robo", "", "", new UbicacionGps(0, -0.0, 1)).huella()
                .equals(new Reporte("robo", "", "", new UbicacionGps(-0.0, 0, 1)).huella());

        IntentoEnvio intento = new IntentoEnvio(conGps);
        assert intento.getReporte() == conGps;
        assert intento.getHuella().equals(conGps.huella());
        assert intento.getClave().equals(new IntentoEnvio(intento.getClave().toUpperCase(java.util.Locale.ROOT), conGps).getClave());
        rechaza(() -> new IntentoEnvio("11111111-1111-1111-8111-111111111111", conGps));
        rechaza(() -> new IntentoEnvio("11111111-1111-4111-7111-111111111111", conGps));
        rechaza(() -> new IntentoEnvio("11111111-1111-4111-8111-111111111111\n", conGps));
        rechaza(() -> new IntentoEnvio("", conGps));
        rechaza(() -> new IntentoEnvio((Reporte) null));

        rechaza(() -> new ApiCliente("http://example.test", false));
        rechaza(() -> new ApiCliente("https://usuario:clave@example.test", false));
        rechaza(() -> new ApiCliente("https://example.test/api?token=secreto", false));
        rechaza(() -> new ApiCliente("https://example.test/api#fragmento", false));
        rechaza(() -> new ApiCliente("https://example.test/otra-ruta", false));
        rechaza(() -> new ApiCliente("https://example.test/api\n", false));
        rechaza(() -> new ApiCliente("https://example.test/api\n\n", false));
        new ApiCliente("https://example.test", false);
        new ApiCliente("https://example.test/api/", false);

        Reporte reporte = new Reporte("vif", "Referencia ficticia", "");
        ApiCliente demo = new ApiCliente("", true);
        IntentoEnvio envio = new IntentoEnvio(reporte);
        ResultadoEnvio primero = demo.enviar(envio);
        ResultadoEnvio repetido = demo.enviar(envio.getReporte(), envio.getClave());
        ResultadoEnvio otraInstancia = new ApiCliente("", true).enviar(envio);
        ResultadoEnvio segundo = demo.enviar(new IntentoEnvio(reporte));
        assert primero.isDemo();
        assert primero.getFolio().startsWith("DEMO-");
        assert !primero.getFolio().equals(segundo.getFolio());
        assert primero.getFolio().equals(repetido.getFolio());
        assert primero.getRecibidoEn().equals(repetido.getRecibidoEn());
        assert primero.getRecibidoEn().equals(otraInstancia.getRecibidoEn());
        assert primero.getRecibidoEn().equals(envio.getCreadoEn());
        try {
            demo.enviar(new Reporte("vif", "Referencia modificada", ""), envio.getClave());
            throw new AssertionError("Una clave no puede aceptar otro contenido.");
        } catch (ApiCliente.ApiException esperado) {
            assert esperado.getStatusCode() == 409;
            assert !esperado.isIncierto();
        }
        IntentoEnvio envioGps = new IntentoEnvio(conGps);
        ResultadoEnvio reciboGps = demo.enviar(envioGps);
        assert reciboGps.getFolio().equals(demo.enviar(envioGps).getFolio());
        try {
            demo.enviar(new Reporte("vif", "", "Observación", new UbicacionGps(-37.119, -72.019, 35)), envioGps.getClave());
            throw new AssertionError("Una clave no puede aceptar otras coordenadas.");
        } catch (ApiCliente.ApiException esperado) { assert esperado.getStatusCode() == 409; }
        assert "Nuevo".equals(primero.getEstado());
        java.time.Instant.parse(primero.getRecibidoEn());
        rechaza(() -> new ResultadoEnvio("AB-TEST", "no-es-fecha", "Nuevo", false));
        rechaza(() -> new ResultadoEnvio("DEMO-TEST", java.time.Instant.now().toString(), "Nuevo", false));
        rechaza(() -> new ResultadoEnvio("AB-TEST", java.time.Instant.now().toString(), "Cerrado", false));

        System.out.println("GPS, validación, UUIDv4, snapshots, demostración idempotente, HTTPS y confirmaciones: correctos.");
    }
}
