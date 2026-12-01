package cl.alertabarrio.app.modelo;

import java.io.IOException;
import java.io.InputStream;

/** Abre la copia congelada del adjunto; cada llamada debe empezar en el byte cero. */
public interface FuenteAdjuntos {
    InputStream abrir(Adjunto adjunto) throws IOException;
}
