package cl.alertabarrio.app.servicio;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.List;
import cl.alertabarrio.app.modelo.UbicacionGps;

/** Una captura en primer plano, cancelable; no almacena ni registra coordenadas. */
public final class UbicacionActual {
    public interface Respuesta {
        void obtenida(UbicacionGps ubicacion);
        void fallo(String mensaje);
    }

    private final Context contexto;
    private final LocationManager administrador;
    private final Handler principal = new Handler(Looper.getMainLooper());
    private final List<CancellationSignal> cancelaciones = new ArrayList<>();
    private Respuesta respuesta;
    private UbicacionGps mejor;
    private LocationListener escucha;
    private Runnable vencimiento;
    private boolean activa;
    private int pendientes;
    private int generacion;

    public UbicacionActual(Context contexto) {
        this.contexto = contexto.getApplicationContext();
        administrador = (LocationManager) contexto.getSystemService(Context.LOCATION_SERVICE);
    }

    public void obtener(Respuesta respuesta) {
        cancelar();
        this.respuesta = respuesta;
        final int solicitud = generacion;
        boolean precisa = contexto.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean aproximada = contexto.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!precisa && !aproximada) {
            respuesta.fallo("No se concedió permiso de ubicación. Puedes indicar el lugar por escrito.");
            return;
        }
        List<String> proveedores = new ArrayList<>();
        try {
            if (administrador != null) {
                if (precisa && administrador.isProviderEnabled(LocationManager.GPS_PROVIDER)) proveedores.add(LocationManager.GPS_PROVIDER);
                if (administrador.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) proveedores.add(LocationManager.NETWORK_PROVIDER);
            }
        } catch (RuntimeException error) {
            respuesta.fallo("No se pudo consultar la ubicación. Puedes indicar el lugar por escrito.");
            return;
        }
        if (proveedores.isEmpty()) {
            respuesta.fallo("Activa la ubicación del teléfono o escribe una dirección de referencia.");
            return;
        }
        activa = true;
        pendientes = proveedores.size();
        vencimiento = () -> terminar(solicitud);
        principal.postDelayed(vencimiento, 20000);
        if (Build.VERSION.SDK_INT >= 30) {
            for (String proveedor : proveedores) {
                CancellationSignal cancelacion = new CancellationSignal();
                cancelaciones.add(cancelacion);
                try {
                    administrador.getCurrentLocation(proveedor, cancelacion, comando -> principal.post(comando), posicion -> {
                        if (!activa || solicitud != generacion) return;
                        pendientes--;
                        recibir(posicion, solicitud);
                        if (activa && pendientes == 0) terminar(solicitud);
                    });
                } catch (RuntimeException error) {
                    pendientes--;
                    if (pendientes == 0) terminar(solicitud);
                }
            }
        } else {
            escucha = new LocationListener() {
                @Override public void onLocationChanged(Location posicion) { recibir(posicion, solicitud); }
                @Override public void onProviderEnabled(String proveedor) { }
                @Override public void onProviderDisabled(String proveedor) { }
                @Override public void onStatusChanged(String proveedor, int estado, Bundle extras) { }
            };
            boolean iniciada = false;
            for (String proveedor : proveedores) {
                try {
                    administrador.requestLocationUpdates(proveedor, 0L, 0f, escucha, Looper.getMainLooper());
                    iniciada = true;
                } catch (RuntimeException error) { /* La referencia escrita sigue disponible. */ }
            }
            if (!iniciada) terminar(solicitud);
        }
    }

    private void recibir(Location posicion, int solicitud) {
        if (!activa || solicitud != generacion || posicion == null || !posicion.hasAccuracy()) return;
        long edad = (SystemClock.elapsedRealtimeNanos() - posicion.getElapsedRealtimeNanos()) / 1000000L;
        if (!CriterioGps.utilizable(posicion.getLatitude(), posicion.getLongitude(), posicion.getAccuracy(), edad)) return;
        UbicacionGps candidata = new UbicacionGps(posicion.getLatitude(), posicion.getLongitude(), posicion.getAccuracy());
        if (mejor == null || candidata.getPrecisionMetros() < mejor.getPrecisionMetros()) mejor = candidata;
        if (CriterioGps.cumpleObjetivo(mejor.getPrecisionMetros())) terminar(solicitud);
    }

    private void terminar(int solicitud) {
        if (!activa || solicitud != generacion) return;
        UbicacionGps resultado = mejor;
        Respuesta callback = respuesta;
        cancelar();
        if (resultado != null) callback.obtenida(resultado);
        else callback.fallo("No se obtuvo una ubicación reciente. Puedes reintentar o indicar una dirección por escrito.");
    }

    public void cancelar() {
        activa = false;
        generacion++;
        if (vencimiento != null) principal.removeCallbacks(vencimiento);
        for (CancellationSignal cancelacion : cancelaciones) cancelacion.cancel();
        cancelaciones.clear();
        if (administrador != null && escucha != null) {
            try { administrador.removeUpdates(escucha); }
            catch (RuntimeException error) { /* No se conserva el listener. */ }
        }
        escucha = null;
        mejor = null;
        respuesta = null;
    }
}
