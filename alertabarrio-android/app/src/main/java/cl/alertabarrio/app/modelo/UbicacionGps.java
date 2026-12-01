package cl.alertabarrio.app.modelo;

/** Coordenadas del incidente y precisión medida; no representa una precisión garantizada. */
public final class UbicacionGps {
    private final double latitud;
    private final double longitud;
    private final double precisionMetros;

    public UbicacionGps(double latitud, double longitud, double precisionMetros) {
        if (!Double.isFinite(latitud) || !Double.isFinite(longitud)
                || !Double.isFinite(precisionMetros) || latitud < -90 || latitud > 90
                || longitud < -180 || longitud > 180 || precisionMetros <= 0 || precisionMetros > 100000) {
            throw new IllegalArgumentException("La ubicación o su precisión no son válidas. Puedes indicar el lugar por escrito.");
        }
        this.latitud = latitud == 0 ? 0 : latitud;
        this.longitud = longitud == 0 ? 0 : longitud;
        this.precisionMetros = precisionMetros;
    }

    public double getLatitud() { return latitud; }
    public double getLongitud() { return longitud; }
    public double getPrecisionMetros() { return precisionMetros; }
}
