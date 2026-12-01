package cl.alertabarrio.app.servicio;

/** Reglas de captura verificables en JVM; no sustituye probar el sensor Android. */
public final class GpsPolicyTest {
    public static void main(String[] args) {
        assert CriterioGps.utilizable(-37.119, -72.019, 8.5, 0);
        assert CriterioGps.utilizable(-90, -180, .1, 0);
        assert CriterioGps.utilizable(90, 180, 100000, 120000);
        assert CriterioGps.utilizable(0, -0.0, 2000, 60000);
        assert !CriterioGps.utilizable(-90.000001, -72, 20, 0);
        assert !CriterioGps.utilizable(90.000001, -72, 20, 0);
        assert !CriterioGps.utilizable(-37, -180.000001, 20, 0);
        assert !CriterioGps.utilizable(-37, 180.000001, 20, 0);
        assert !CriterioGps.utilizable(-37, -72, 0, 0);
        assert !CriterioGps.utilizable(-37, -72, -.1, 0);
        assert !CriterioGps.utilizable(-37, -72, 100000.001, 0);
        assert !CriterioGps.utilizable(-37, -72, 20, -1);
        assert !CriterioGps.utilizable(-37, -72, 20, 120001);
        assert !CriterioGps.utilizable(-37, -72, 20, Long.MIN_VALUE);
        assert !CriterioGps.utilizable(-37, -72, 20, Long.MAX_VALUE);
        for (double invalido : new double[] {Double.NaN, Double.NEGATIVE_INFINITY, Double.POSITIVE_INFINITY}) {
            assert !CriterioGps.utilizable(invalido, -72, 20, 0);
            assert !CriterioGps.utilizable(-37, invalido, 20, 0);
            assert !CriterioGps.utilizable(-37, -72, invalido, 0);
            assert !CriterioGps.cumpleObjetivo(invalido);
        }
        assert CriterioGps.cumpleObjetivo(.1);
        assert CriterioGps.cumpleObjetivo(20);
        assert !CriterioGps.cumpleObjetivo(20.001);
        assert !CriterioGps.cumpleObjetivo(0);
        assert !CriterioGps.cumpleObjetivo(-1);
        // Una captura aproximada sigue siendo válida, pero no afirma cumplir 20 m.
        assert CriterioGps.utilizable(-37.119, -72.019, 5000, 1000);
        assert !CriterioGps.cumpleObjetivo(5000);
        System.out.println("Política GPS: coordenadas, vigencia, límites y precisión aproximada correctos.");
    }
}
