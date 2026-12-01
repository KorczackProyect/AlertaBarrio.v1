/* Presenta la administración desde plantillas HTML; nunca interpreta datos como HTML. */
(function (app) {
  'use strict';
  const porId = id => document.getElementById(id);
  const fecha = valor => {
    try { return new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(valor)) + ' · Chile'; }
    catch { return 'Fecha no disponible'; }
  };
  function estado(id, mensaje, error = false) {
    const elemento = porId(id);
    elemento.textContent = mensaje;
    elemento.hidden = !mensaje;
    elemento.classList.toggle('error', error);
    elemento.setAttribute('role', error ? 'alert' : 'status');
  }
  app.AdminVista = Object.freeze({ estado,
    municipalidades(datos) {
      app.Vista.municipalidades(datos);
      const select = porId('municipalidad-funcionario');
      const elegida = select.value;
      select.replaceChildren(new Option('Selecciona una municipalidad', ''));
      datos.filter(item => item.activa === true).forEach(item => select.add(new Option(item.nombre, String(item.id))));
      select.value = elegida;
    },
    funcionarios(datos) {
      const lista = porId('lista-funcionarios');
      lista.replaceChildren();
      datos.forEach(usuario => {
        const fila = porId('plantilla-funcionario').content.firstElementChild.cloneNode(true);
        fila.dataset.usuarioId = usuario.id;
        fila.querySelector('[data-usuario]').textContent = usuario.usuario;
        const estado = fila.querySelector('[data-activo]');
        estado.textContent = usuario.activo ? 'Activo' : 'Inactivo';
        estado.classList.toggle('estado-inactivo', !usuario.activo);
        fila.querySelector('[data-municipalidad]').textContent = usuario.rol === 'admin' ? 'Administración de la plataforma' : usuario.municipalidad || 'Municipalidad no disponible';
        fila.querySelector('[data-segundo-factor]').textContent = usuario.mfaActiva ? 'Segundo factor vinculado' : 'Segundo factor pendiente de vincular';
        fila.querySelector('[data-fecha-alta]').textContent = 'Creado: ' + fecha(usuario.creadoEn);
        fila.querySelector('[data-accion-protegida]').hidden = usuario.rol !== 'admin';
        const desactivar = fila.querySelector('[data-desactivar]');
        desactivar.hidden = usuario.rol !== 'muni' || !usuario.activo;
        desactivar.dataset.desactivar = usuario.id;
        desactivar.setAttribute('aria-label', 'Desactivar a ' + usuario.usuario);
        lista.append(fila);
      });
    },
    auditoria(datos) {
      const lista = porId('lista-auditoria');
      lista.replaceChildren();
      datos.forEach(item => {
        const fila = porId('plantilla-evento-admin').content.firstElementChild.cloneNode(true);
        fila.querySelector('[data-evento]').textContent = app.AdminModel.eventos[item.evento] || 'Acción registrada';
        const resultado = fila.querySelector('[data-resultado]');
        resultado.textContent = ({ permitido: 'Permitido', rechazado: 'Rechazado', limitado: 'Limitado' })[item.resultado] || 'Registrado';
        resultado.classList.toggle('alta', item.resultado === 'rechazado');
        resultado.classList.toggle('advertencia', item.resultado === 'limitado');
        const tiempo = fila.querySelector('[data-fecha]');
        tiempo.textContent = fecha(item.creadoEn);
        tiempo.dateTime = item.creadoEn;
        fila.querySelector('[data-actor]').textContent = 'Responsable: ' + (item.usuario || 'Sin cuenta identificada');
        const objetivo = fila.querySelector('[data-objetivo]');
        objetivo.hidden = !item.usuarioObjetivo;
        objetivo.textContent = item.usuarioObjetivo ? 'Cuenta involucrada: ' + item.usuarioObjetivo : '';
        const folio = fila.querySelector('[data-folio]');
        folio.hidden = !item.reporteFolio;
        folio.textContent = item.reporteFolio ? 'Caso: ' + item.reporteFolio : '';
        lista.append(fila);
      });
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
