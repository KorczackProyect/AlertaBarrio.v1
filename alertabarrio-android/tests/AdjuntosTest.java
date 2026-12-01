package cl.alertabarrio.app.modelo;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Límites reales, snapshots y autenticación del archivo, sin simular AndroidKeyStore. */
public final class AdjuntosTest {
    private interface Accion { void ejecutar() throws Exception; }
    private static final byte[] JPEG = { (byte)255, (byte)216, (byte)255, 1, 2, 3, 4, 5, 6 };
    private static final String HASH;
    static {
        try { HASH = CifradoAdjunto.hexadecimal(MessageDigest.getInstance("SHA-256").digest(JPEG)); }
        catch (Exception error) { throw new ExceptionInInitializerError(error); }
    }
    private static void rechaza(Accion accion, Class<? extends Exception> tipo) throws Exception {
        try { accion.ejecutar(); }
        catch (Exception error) { if (tipo.isInstance(error)) return; throw error; }
        throw new AssertionError("Se esperaba el rechazo: " + tipo.getSimpleName());
    }
    private static Adjunto nuevo(long tamano) { return new Adjunto(UUID.randomUUID().toString(),"foto.jpg","image/jpeg",tamano,HASH); }
    private static byte[] consumir(InputStream entrada) throws IOException {
        try (InputStream fuente = entrada; ByteArrayOutputStream salida = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[733]; int n;
            while ((n = fuente.read(buffer)) != -1) salida.write(buffer,0,n);
            return salida.toByteArray();
        }
    }
    private static byte[] caja(String... marcas) {
        byte[] b = new byte[16 + Math.max(0,marcas.length-1)*4];
        b[3] = (byte)b.length;
        System.arraycopy("ftyp".getBytes(StandardCharsets.US_ASCII),0,b,4,4);
        System.arraycopy(marcas[0].getBytes(StandardCharsets.US_ASCII),0,b,8,4);
        for (int i = 1; i < marcas.length; i++) System.arraycopy(marcas[i].getBytes(StandardCharsets.US_ASCII),0,b,12+i*4,4);
        return b;
    }
    private static void formatos() {
        assert FormatosAdjuntos.coincide("image/jpeg",JPEG,JPEG.length);
        assert !FormatosAdjuntos.coincide("image/jpeg",JPEG,3);
        assert !FormatosAdjuntos.coincide("image/png",JPEG,JPEG.length);
        assert FormatosAdjuntos.detectar("image/png",JPEG,JPEG.length) == null;
        assert "image/jpeg".equals(FormatosAdjuntos.detectar(null,JPEG,JPEG.length));
        byte[] png = { (byte)137,80,78,71,13,10,26,10 };
        assert FormatosAdjuntos.coincide("image/png",png,png.length);
        byte[] webp = "RIFF1234WEBP1234".getBytes(StandardCharsets.US_ASCII);
        assert FormatosAdjuntos.coincide("image/webp",webp,webp.length);
        assert !FormatosAdjuntos.coincide("image/webp",webp,12);
        byte[] wav = "RIFF1234WAVE1234".getBytes(StandardCharsets.US_ASCII);
        assert FormatosAdjuntos.coincide("audio/wav",wav,wav.length);
        byte[] ogg = new byte[27]; System.arraycopy("OggS".getBytes(StandardCharsets.US_ASCII),0,ogg,0,4);
        assert FormatosAdjuntos.coincide("audio/ogg",ogg,ogg.length);
        ogg[4] = 1; assert !FormatosAdjuntos.coincide("audio/ogg",ogg,ogg.length);
        byte[] mp3 = { (byte)255,(byte)251,(byte)144,0,0,0 };
        assert FormatosAdjuntos.coincide("audio/mpeg",mp3,mp3.length);
        mp3[1] = (byte)241; assert !FormatosAdjuntos.coincide("audio/mpeg",mp3,mp3.length);
        assert FormatosAdjuntos.coincide("audio/amr","#!AMR\n".getBytes(StandardCharsets.US_ASCII),6);
        byte[] webm = {26,69,(byte)223,(byte)163,66,(byte)130,(byte)132,119,101,98,109};
        assert FormatosAdjuntos.coincide("video/webm",webm,webm.length);
        webm[6] = 1; assert !FormatosAdjuntos.coincide("video/webm",webm,webm.length);
        byte[] mp4 = caja("isom","mp42");
        assert FormatosAdjuntos.coincide("video/mp4",mp4,mp4.length);
        assert FormatosAdjuntos.coincide("audio/mp4",mp4,mp4.length);
        assert !FormatosAdjuntos.coincide("video/mp4",mp4,mp4.length-1);
        byte[] heic = caja("heic","mif1");
        assert FormatosAdjuntos.coincide("image/heic",heic,heic.length);
        assert FormatosAdjuntos.coincide("image/heif",heic,heic.length);
        assert !FormatosAdjuntos.coincide("video/mp4",heic,heic.length);
        byte[] avif = caja("avif","isom");
        assert !FormatosAdjuntos.coincide("video/mp4",avif,avif.length);
        byte[] mezcla = caja("heic","avif");
        assert !FormatosAdjuntos.coincide("image/heic",mezcla,mezcla.length);
        assert "secreto.jpg".equals(FormatosAdjuntos.sanearNombre("../secreto.html","image/jpeg"));
        assert "archivo.mp3".equals(FormatosAdjuntos.sanearNombre("\u202e<>.exe","audio/mpeg"));
    }
    public static void main(String[] args) throws Exception {
        formatos();
        Adjunto foto = nuevo(JPEG.length);
        String id = foto.getId();
        rechaza(() -> new Adjunto("../fuera","foto.jpg","image/jpeg",9,HASH),IllegalArgumentException.class);
        rechaza(() -> new Adjunto(id,"../foto.jpg","image/jpeg",9,HASH),IllegalArgumentException.class);
        rechaza(() -> new Adjunto(id,"foto\u202e.jpg","image/jpeg",9,HASH),IllegalArgumentException.class);
        rechaza(() -> new Adjunto(id,"foto.html","image/jpeg",9,HASH),IllegalArgumentException.class);
        rechaza(() -> new Adjunto(id,".jpg","image/jpeg",9,HASH),IllegalArgumentException.class);
        rechaza(() -> new Adjunto(id,"foto.jpg","text/html",9,HASH),IllegalArgumentException.class);
        rechaza(() -> nuevo(0),IllegalArgumentException.class);
        rechaza(() -> nuevo(Adjunto.MAX_BYTES+1),IllegalArgumentException.class);
        List<Adjunto> seleccion = new ArrayList<>(); seleccion.add(foto);
        Reporte reporte = new Reporte("vif","Referencia ficticia","",null,seleccion);
        seleccion.clear(); assert reporte.getAdjuntos().size() == 1;
        rechaza(() -> reporte.getAdjuntos().clear(),UnsupportedOperationException.class);
        rechaza(() -> new Reporte("vif","Referencia","",null,Arrays.asList(foto,foto)),IllegalArgumentException.class);
        rechaza(() -> new Reporte("vif","Referencia","",null,Arrays.asList(nuevo(Adjunto.MAX_BYTES),nuevo(Adjunto.MAX_BYTES),nuevo(Adjunto.MAX_BYTES))),IllegalArgumentException.class);
        List<Adjunto> seis = new ArrayList<>(); for (int i=0;i<6;i++) seis.add(nuevo(1));
        rechaza(() -> new Reporte("vif","Referencia","",null,seis),IllegalArgumentException.class);
        new Reporte("vif","Referencia","",null,Arrays.asList(nuevo(Adjunto.MAX_BYTES),nuevo(Adjunto.MAX_BYTES),nuevo(5*1024*1024)));
        Reporte legado = new Reporte("vif","Referencia ficticia","");
        assert "812c32c1594c8f0953d49adb2ad582a8968d2f3e3d68331ccfcb03dbffe47066".equals(legado.huella());
        assert legado.huella().equals(new Reporte("vif","Referencia ficticia","",null,Collections.<Adjunto>emptyList()).huella());
        assert !legado.huella().equals(reporte.huella());
        assert reporte.huella().equals(new Reporte("vif","Referencia ficticia","",null,Collections.singletonList(foto)).huella());
        ApiCliente demo = new ApiCliente("",true,adjunto -> new ByteArrayInputStream(JPEG));
        IntentoEnvio intento = new IntentoEnvio(reporte);
        ResultadoEnvio resultado = demo.enviar(intento);
        assert resultado.isDemo();
        assert resultado.getFolio().equals(demo.enviar(intento).getFolio());
        Reporte conDosArchivos = new Reporte("vif", "Referencia ficticia", "", null,
                Arrays.asList(foto, nuevo(JPEG.length)));
        List<String> etapas = new ArrayList<>();
        ResultadoEnvio pruebaConProgreso = demo.enviar(new IntentoEnvio(conDosArchivos),
                (etapa, numero, total) -> etapas.add(etapa.name() + " " + numero + "/" + total));
        assert pruebaConProgreso.isDemo();
        assert etapas.equals(Arrays.asList("PREPARANDO_ARCHIVO 1/2", "PREPARANDO_ARCHIVO 2/2"));
        try { demo.enviar(new IntentoEnvio(intento.getClave(),legado)); throw new AssertionError(); }
        catch (ApiCliente.ApiException esperado) { assert esperado.getStatusCode() == 409; }
        try { new ApiCliente("",true,adjunto -> new ByteArrayInputStream(new byte[] { 1 })).enviar(intento); throw new AssertionError(); }
        catch (ApiCliente.ApiException esperado) { assert esperado.isIncierto(); }
        ResultadoEnvio parcial = new ResultadoEnvio("AB-TEST","2026-01-01T00:00:00Z","Nuevo",false);
        assert new ApiCliente.ApiException("pendiente",true,503,5,parcial).getReciboParcial() == parcial;

        KeyGenerator generador = KeyGenerator.getInstance("AES"); generador.init(256);
        SecretKey llave = generador.generateKey();
        ByteArrayOutputStream protegido = new ByteArrayOutputStream();
        CifradoAdjunto.Resumen resumen = CifradoAdjunto.cifrar(new ByteArrayInputStream(JPEG),protegido,llave,id);
        assert resumen.tamanoBytes == JPEG.length && HASH.equals(resumen.sha256);
        byte[] bytes = protegido.toByteArray(); assert bytes.length == JPEG.length+33;
        assert Arrays.equals(JPEG,consumir(CifradoAdjunto.descifrar(new ByteArrayInputStream(bytes),llave,foto)));
        assert Arrays.equals(JPEG,consumir(CifradoAdjunto.descifrar(new ByteArrayInputStream(bytes),llave,foto)));
        ByteArrayOutputStream otro = new ByteArrayOutputStream();
        CifradoAdjunto.cifrar(new ByteArrayInputStream(JPEG),otro,llave,id);
        assert !Arrays.equals(bytes,otro.toByteArray());
        byte[] alterados = bytes.clone(); alterados[alterados.length-1] ^= 1;
        rechaza(() -> consumir(CifradoAdjunto.descifrar(new ByteArrayInputStream(alterados),llave,foto)),IOException.class);
        rechaza(() -> consumir(CifradoAdjunto.descifrar(new ByteArrayInputStream(Arrays.copyOf(bytes,bytes.length-1)),llave,foto)),IOException.class);
        rechaza(() -> consumir(CifradoAdjunto.descifrar(new ByteArrayInputStream(bytes),llave,nuevo(JPEG.length))),IOException.class);
        Adjunto hashDistinto = new Adjunto(id,"foto.jpg","image/jpeg",JPEG.length,String.join("",Collections.nCopies(64,"0")));
        rechaza(() -> consumir(CifradoAdjunto.descifrar(new ByteArrayInputStream(bytes),llave,hashDistinto)),IOException.class);
        rechaza(() -> CifradoAdjunto.cifrar(new ByteArrayInputStream(new byte[0]),new ByteArrayOutputStream(),llave,id),IOException.class);
        InputStream demasiado = new InputStream() {
            long restantes = Adjunto.MAX_BYTES+1;
            @Override public int read() { return restantes-- > 0 ? 1 : -1; }
            @Override public int read(byte[] b,int off,int len) { if (restantes<=0) return -1; int n=(int)Math.min(len,restantes); Arrays.fill(b,off,off+n,(byte)1); restantes-=n; return n; }
        };
        rechaza(() -> CifradoAdjunto.cifrar(demasiado,new OutputStream() { public void write(int b) { } public void write(byte[] b,int o,int n) { } },llave,id),IOException.class);
        System.out.println("Adjuntos: límites, formatos, snapshots, reintentos, cifrado autenticado y copias inmutables correctos.");
    }
}
