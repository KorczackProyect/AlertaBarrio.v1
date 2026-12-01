package cl.alertabarrio.app.modelo;

import java.time.Instant;
import java.time.format.DateTimeParseException;

/** Confirmación del servidor o comprobante explícito de demostración. */
public final class ResultadoEnvio {
    private final String folio;
    private final String recibidoEn;
    private final String estado;
    private final boolean demo;

    public ResultadoEnvio(String folio, String recibidoEn, String estado, boolean demo) {
        String patron = demo ? "DEMO-[A-Z0-9-]{1,40}" : "AB-[A-Z0-9-]{1,40}";
        if (folio == null || !folio.matches(patron) || !"Nuevo".equals(estado)) {
            throw new IllegalArgumentException("La confirmación del reporte no es válida.");
        }
        try {
            Instant.parse(recibidoEn);
        } catch (DateTimeParseException | NullPointerException error) {
            throw new IllegalArgumentException("La fecha de confirmación no es válida.");
        }
        this.folio = folio;
        this.recibidoEn = recibidoEn;
        this.estado = estado;
        this.demo = demo;
    }

    public String getFolio() { return folio; }
    public String getRecibidoEn() { return recibidoEn; }
    public String getEstado() { return estado; }
    public boolean isDemo() { return demo; }
}
