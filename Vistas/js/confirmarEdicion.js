/* Presenta la decisión antes de abandonar cambios; no lee ni guarda el texto de la nota. */
(function (app) {
  'use strict';

  let abierta = null;

  app.ConfirmarEdicion = Object.freeze({
    preguntar({ pendiente = false, guardarDisponible = true, mensaje } = {}) {
      if (abierta) return abierta;
      const dialogo = document.getElementById('confirmar-edicion');
      if (!dialogo || typeof dialogo.showModal !== 'function') {
        app.Vista?.avisar('No se pudo abrir la confirmación. Se conservaron los cambios en el editor.', true);
        return Promise.resolve('cancelar');
      }
      const origen = document.activeElement;
      const cancelar = document.getElementById('cancelar-edicion');
      const descartar = document.getElementById('descartar-edicion');
      const guardar = document.getElementById('guardar-continuar-edicion');
      document.getElementById('titulo-confirmar-edicion').textContent = pendiente
        ? 'Guardado pendiente de confirmar' : 'Hay cambios sin guardar';
      document.getElementById('mensaje-confirmar-edicion').textContent = typeof mensaje === 'string' && mensaje
        ? mensaje : pendiente
          ? 'El servidor podría haber recibido el guardado. Confirmarlo usa la misma identificación. Descartar el intento de esta pestaña no borra una nota que ya esté guardada en el servidor.'
          : 'Si continúas sin guardar, se descartarán la nota y el cambio de estado en preparación. Puedes guardar antes de continuar o seguir editando.';
      guardar.textContent = pendiente ? 'Confirmar guardado' : 'Guardar y continuar';
      guardar.disabled = !guardarDisponible;
      descartar.textContent = pendiente ? 'Descartar intento de la pestaña' : 'Descartar cambios';
      let resolver;
      const resultado = new Promise(resolve => { resolver = resolve; });
      abierta = resultado;
      let terminada = false;

      const cerrar = decision => {
        if (terminada) return;
        terminada = true;
        cancelar.removeEventListener('click', conservar);
        descartar.removeEventListener('click', abandonar);
        guardar.removeEventListener('click', confirmar);
        dialogo.removeEventListener('cancel', escapar);
        dialogo.removeEventListener('close', cierreExterno);
        if (dialogo.open) dialogo.close(decision);
        abierta = null;
        if (origen && origen.isConnected && typeof origen.focus === 'function') origen.focus();
        resolver(decision);
      };
      const conservar = () => cerrar('cancelar');
      const abandonar = () => cerrar('descartar');
      const confirmar = () => { if (!guardar.disabled) cerrar('guardar'); };
      const escapar = evento => { evento.preventDefault(); cerrar('cancelar'); };
      const cierreExterno = () => cerrar(['cancelar', 'descartar', 'guardar'].includes(dialogo.returnValue) &&
        !(dialogo.returnValue === 'guardar' && guardar.disabled) ? dialogo.returnValue : 'cancelar');
      cancelar.addEventListener('click', conservar);
      descartar.addEventListener('click', abandonar);
      guardar.addEventListener('click', confirmar);
      dialogo.addEventListener('cancel', escapar);
      dialogo.addEventListener('close', cierreExterno);
      try {
        dialogo.returnValue = '';
        dialogo.showModal();
        cancelar.focus();
      } catch (error) {
        cerrar('cancelar');
        app.Vista?.avisar('No se pudo abrir la confirmación. Se conservaron los cambios en el editor.', true);
      }
      return resultado;
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
