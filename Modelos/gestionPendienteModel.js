/* Solo guarda la identificación de un guardado; las notas permanecen en memoria. */
(function (app) {
  'use strict';

  const prefijo = 'alertabarrio.gestion.pendiente.v1:';
  const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

  function identidad(usuario, folio) {
    if (typeof usuario !== 'string' || !usuario || usuario !== usuario.trim() || usuario.length > 128 || /[\x00-\x1f\x7f]/.test(usuario) ||
        typeof folio !== 'string' || !/^AB-[A-Z0-9-]{1,40}$/i.test(folio)) {
      throw new Error('No se pudo identificar la cuenta y el reporte para proteger el guardado.');
    }
    return { usuario, folio: folio.toUpperCase() };
  }

  function claveValida(clave) {
    if (typeof clave !== 'string' || !uuidV4.test(clave)) throw new Error('La identificación del guardado no es válida.');
    return clave.toLowerCase();
  }

  function claveAlmacenamiento(datos) {
    return prefijo + encodeURIComponent(datos.usuario) + ':' + encodeURIComponent(datos.folio);
  }

  function leer(datos) {
    let texto;
    try { texto = window.sessionStorage.getItem(claveAlmacenamiento(datos)); }
    catch (error) {
      throw new Error('No se pudo consultar el guardado pendiente. Habilita el almacenamiento de sesión del navegador antes de guardar.');
    }
    if (texto === null) return null;
    try {
      if (texto.length > 1024) throw new Error('Registro demasiado grande.');
      const registro = JSON.parse(texto);
      if (!registro || typeof registro !== 'object' || Array.isArray(registro) ||
          Object.keys(registro).length !== 3 || !Object.keys(registro).every(nombre => ['usuario', 'folio', 'clave'].includes(nombre)) ||
          registro.usuario !== datos.usuario || registro.folio !== datos.folio) throw new Error('Registro ajeno o no válido.');
      const clave = claveValida(registro.clave);
      if (registro.clave !== clave) throw new Error('Clave no normalizada.');
      return { clave, folio: datos.folio };
    } catch (error) {
      throw new Error('No se pudo recuperar la identificación del guardado pendiente. Revisa ese intento antes de iniciar otro.');
    }
  }

  app.GestionPendienteModel = Object.freeze({
    crearClave() {
      const crypto = window.crypto;
      if (!crypto || typeof crypto.getRandomValues !== 'function') {
        throw new Error('El navegador no permite crear una identificación segura para el guardado.');
      }
      if (typeof crypto.randomUUID === 'function') return claveValida(crypto.randomUUID());
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, valor => valor.toString(16).padStart(2, '0')).join('');
      return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    },
    obtener(usuario, folio) {
      return leer(identidad(usuario, folio));
    },
    guardar(usuario, folio, clave) {
      const datos = identidad(usuario, folio);
      const normalizada = claveValida(clave);
      const anterior = leer(datos);
      if (anterior) {
        if (anterior.clave !== normalizada) throw new Error('Hay otro guardado pendiente de confirmar para este reporte.');
        return { ...anterior };
      }
      const registro = JSON.stringify({ usuario: datos.usuario, folio: datos.folio, clave: normalizada });
      try {
        const storage = window.sessionStorage;
        const nombre = claveAlmacenamiento(datos);
        storage.setItem(nombre, registro);
        if (storage.getItem(nombre) !== registro) throw new Error('El navegador no conservó el registro.');
      } catch (error) {
        throw new Error('No se inició el guardado: no se pudo conservar su identificación. Habilita el almacenamiento de sesión e inténtalo nuevamente; tu nota sigue en el editor.');
      }
      return { clave: normalizada, folio: datos.folio };
    },
    borrar(usuario, folio, clave) {
      const datos = identidad(usuario, folio);
      if (clave !== undefined) {
        const anterior = leer(datos);
        if (!anterior || anterior.clave !== claveValida(clave)) return false;
      }
      try {
        const storage = window.sessionStorage;
        const nombre = claveAlmacenamiento(datos);
        storage.removeItem(nombre);
        if (storage.getItem(nombre) !== null) throw new Error('El registro no se eliminó.');
      } catch (error) {
        throw new Error('No se pudo limpiar la identificación del guardado pendiente en esta pestaña.');
      }
      return true;
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
