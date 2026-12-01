package cl.alertabarrio.app.modelo;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.ArrayList;
import java.util.List;

/** Datos que admite el ingreso anónimo del servidor. No guarda información en disco. */
public final class Reporte {
    private static final Set<String> TIPOS = Collections.unmodifiableSet(new HashSet<>(
            Arrays.asList("robo", "asalto", "sospechosa", "vandalismo", "vif")));

    private final String tipo;
    private final String direccion;
    private final String observacion;
    private final UbicacionGps ubicacion;
    private final List<Adjunto> adjuntos;

    public Reporte(String tipo, String direccion, String observacion) {
        this(tipo, direccion, observacion, null);
    }

    public Reporte(String tipo, String direccion, String observacion, UbicacionGps ubicacion) {
        this(tipo, direccion, observacion, ubicacion, Collections.<Adjunto>emptyList());
    }

    public Reporte(String tipo, String direccion, String observacion, UbicacionGps ubicacion, List<Adjunto> adjuntos) {
        if (tipo == null || !TIPOS.contains(tipo)) {
            throw new IllegalArgumentException("Selecciona un tipo de incidencia válido.");
        }
        String lugar = direccion == null ? "" : direccion.trim();
        String detalle = observacion == null ? "" : observacion.trim();
        if ((lugar.isEmpty() && ubicacion == null) || lugar.length() > 300 || lugar.indexOf('\u0000') >= 0) {
            throw new IllegalArgumentException("Indica una dirección o referencia de hasta 300 caracteres, o confirma una ubicación GPS.");
        }
        if (detalle.length() > 2000 || detalle.indexOf('\u0000') >= 0) {
            throw new IllegalArgumentException("La observación admite hasta 2000 caracteres.");
        }
        this.tipo = tipo;
        this.direccion = lugar;
        this.observacion = detalle;
        this.ubicacion = ubicacion;
        if (adjuntos == null || adjuntos.size() > Adjunto.MAX_ARCHIVOS) throw new IllegalArgumentException("Puedes adjuntar como máximo cinco archivos.");
        List<Adjunto> copia = new ArrayList<>(adjuntos);
        Set<String> ids = new HashSet<>();
        long total = 0;
        for (Adjunto adjunto : copia) {
            if (adjunto == null || !ids.add(adjunto.getId())) throw new IllegalArgumentException("Hay un archivo duplicado o no válido.");
            total += adjunto.getTamanoBytes();
        }
        if (total > Adjunto.MAX_TOTAL_BYTES) throw new IllegalArgumentException("Los archivos juntos pueden pesar como máximo 25 MiB.");
        this.adjuntos = Collections.unmodifiableList(copia);
    }

    public String getTipo() { return tipo; }
    public String getDireccion() { return direccion; }
    public String getObservacion() { return observacion; }
    public UbicacionGps getUbicacion() { return ubicacion; }
    public List<Adjunto> getAdjuntos() { return adjuntos; }

    /** Huella local determinista: compara snapshots sin confundir límites entre campos. */
    public String huella() {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream datos = new DataOutputStream(bytes);
            for (String campo : new String[] { tipo, direccion, observacion }) {
                byte[] texto = campo.getBytes(StandardCharsets.UTF_8);
                datos.writeInt(texto.length);
                datos.write(texto);
            }
            datos.writeBoolean(ubicacion != null);
            if (ubicacion != null) {
                datos.writeDouble(ubicacion.getLatitud());
                datos.writeDouble(ubicacion.getLongitud());
                datos.writeDouble(ubicacion.getPrecisionMetros());
            }
            if (!adjuntos.isEmpty()) {
                datos.writeInt(adjuntos.size());
                for (Adjunto adjunto : adjuntos) {
                    for (String campo : new String[] { adjunto.getId(), adjunto.getNombre(), adjunto.getTipoMime(), adjunto.getSha256() }) {
                        byte[] texto = campo.getBytes(StandardCharsets.UTF_8);
                        datos.writeInt(texto.length);
                        datos.write(texto);
                    }
                    datos.writeLong(adjunto.getTamanoBytes());
                }
            }
            datos.flush();
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray());
            StringBuilder salida = new StringBuilder(64);
            for (byte valor : hash) salida.append(String.format(java.util.Locale.ROOT, "%02x", valor & 0xff));
            return salida.toString();
        } catch (IOException | NoSuchAlgorithmException imposible) {
            throw new IllegalStateException("No se pudo preparar el identificador del reporte.");
        }
    }
}
