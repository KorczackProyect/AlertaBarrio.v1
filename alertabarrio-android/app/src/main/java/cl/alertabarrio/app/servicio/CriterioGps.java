package cl.alertabarrio.app.servicio;

/** Reglas puras de vigencia y precisión para no presentar una ubicación antigua como actual. */
public final class CriterioGps {
    public static final long MAX_EDAD_MS = 120000;
    public static final double PRECISION_OBJETIVO_M = 20;
    private CriterioGps() { }

    public static boolean utilizable(double latitud, double longitud, double precision, long edadMs) {
        return Double.isFinite(latitud) && Double.isFinite(longitud) && Double.isFinite(precision)
                && latitud >= -90 && latitud <= 90 && longitud >= -180 && longitud <= 180
                && precision > 0 && precision <= 100000 && edadMs >= 0 && edadMs <= MAX_EDAD_MS;
    }

    public static boolean cumpleObjetivo(double precision) {
        return Double.isFinite(precision) && precision > 0 && precision <= PRECISION_OBJETIVO_M;
    }
}
