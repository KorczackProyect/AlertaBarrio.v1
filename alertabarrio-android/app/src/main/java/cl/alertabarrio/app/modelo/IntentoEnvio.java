package cl.alertabarrio.app.modelo;

import java.util.Locale;
import java.util.UUID;
import java.time.Instant;

/** Una solicitud lógica: clave aleatoria estable y snapshot inmutable del reporte. */
public final class IntentoEnvio {
    private final String clave;
    private final Reporte reporte;
    private final String creadoEn;

    public IntentoEnvio(Reporte reporte) { this(UUID.randomUUID().toString(), reporte); }

    public IntentoEnvio(String clave, Reporte reporte) { this(clave, reporte, Instant.now().toString()); }

    public IntentoEnvio(String clave, Reporte reporte, String creadoEn) {
        if (reporte == null) throw new IllegalArgumentException("Completa el reporte antes de enviarlo.");
        this.clave = validarClave(clave);
        this.reporte = reporte;
        try { Instant.parse(creadoEn); }
        catch (RuntimeException error) { throw new IllegalArgumentException("La fecha del intento no es válida."); }
        this.creadoEn = creadoEn;
    }

    public static String validarClave(String clave) {
        if (clave == null || !clave.matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")) {
            throw new IllegalArgumentException("El identificador de envío no es válido.");
        }
        return clave.toLowerCase(Locale.ROOT);
    }

    public String getClave() { return clave; }
    public Reporte getReporte() { return reporte; }
    public String getHuella() { return reporte.huella(); }
    public String getCreadoEn() { return creadoEn; }
}
