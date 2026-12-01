/* Presentación del DOM. Las plantillas están declaradas en los archivos HTML. */
(function (app) {
  'use strict';

  function texto(raiz, selector, valor) {
    const elemento = raiz.querySelector(selector);
    if (elemento) elemento.textContent = valor;
  }

  function plantilla(id) {
    return document.getElementById(id).content.firstElementChild.cloneNode(true);
  }

  function lugar(reporte) {
    return [reporte.municipalidad, 'Sector ' + reporte.sector, reporte.direccion].filter(Boolean).join(' · ');
  }

  function destacar(nodo, reporte) {
    const destacado = reporte.destacado === true || reporte.tipo === 'vif';
    nodo.dataset.destacado = String(destacado);
    const etiqueta = nodo.querySelector('[data-marca-vif]');
    if (etiqueta) etiqueta.hidden = !destacado;
  }

  function mostrarEstado(raiz, estado) {
    const etiqueta = raiz.querySelector('[data-estado]');
    if (!etiqueta) return;
    etiqueta.textContent = estado;
    etiqueta.dataset.estadoValor = estado;
  }

  const actorTexto = actor => actor === 'envio_anonimo' ? 'Envío anónimo' : actor || 'Sistema';

  function actualizarTiempo(nodo, ahora) {
    const recibido = Date.parse(nodo.dateTime);
    if (!Number.isFinite(recibido)) return;
    const minutos = Math.max(0, Math.floor((ahora - recibido) / 60000));
    let antiguedad = 'hace menos de 1 min';
    if (minutos >= 1440) antiguedad = 'hace ' + Math.floor(minutos / 1440) + (minutos < 2880 ? ' día' : ' días');
    else if (minutos >= 60) antiguedad = 'hace ' + Math.floor(minutos / 60) + ' h';
    else if (minutos >= 1) antiguedad = 'hace ' + minutos + ' min';
    const etiqueta = 'Recibido ' + antiguedad;
    if (nodo.textContent !== etiqueta) nodo.textContent = etiqueta;
  }

  app.Vista = Object.freeze({
    avisar(mensaje, error = false) {
      const aviso = document.getElementById('aviso-global');
      aviso.hidden = false;
      aviso.textContent = mensaje;
      aviso.classList.toggle('error', error);
      aviso.setAttribute('role', error ? 'alert' : 'status');
    },
    opciones(elemento, opciones, inicial) {
      elemento.replaceChildren();
      if (inicial) elemento.add(new Option(inicial, ''));
      opciones.forEach(opcion => {
        elemento.add(new Option(opcion.nombre || opcion, opcion.id || opcion));
      });
    },
    reportes(reportes, seleccionado) {
      const lista = document.getElementById('lista-reportes');
      const ahora = Date.now();
      lista.replaceChildren();
      reportes.forEach(reporte => {
        const nodo = plantilla('plantilla-reporte');
        nodo.dataset.reporte = reporte.id;
        nodo.classList.toggle('seleccionado', reporte.id === seleccionado);
        nodo.setAttribute('aria-pressed', String(reporte.id === seleccionado));
        destacar(nodo, reporte);
        texto(nodo, '[data-prioridad]', reporte.prioridad);
        nodo.querySelector('[data-prioridad]').classList.add(reporte.prioridad === 'Alta' ? 'alta' : 'advertencia');
        texto(nodo, '[data-titulo]', app.IncidenciaModel.nombre(reporte.tipo) + ' · ' + reporte.id);
        texto(nodo, '[data-lugar]', lugar(reporte));
        const tiempo = nodo.querySelector('[data-tiempo]');
        tiempo.textContent = reporte.fechaTexto;
        tiempo.title = reporte.fechaTexto || '';
        if (reporte.recibidoEn) { tiempo.dateTime = reporte.recibidoEn; actualizarTiempo(tiempo, ahora); }
        mostrarEstado(nodo, reporte.estado);
        lista.append(nodo);
      });
      document.getElementById('lista-vacia').hidden = reportes.length !== 0;
      texto(document, '#cantidad-reportes', reportes.length);
    },
    actualizarAntiguedad() {
      const ahora = Date.now();
      document.querySelectorAll('#lista-reportes time[data-tiempo]').forEach(nodo => actualizarTiempo(nodo, ahora));
    },
    detalle(reporte) {
      document.getElementById('detalle-vacio').hidden = Boolean(reporte);
      document.getElementById('detalle-reporte').hidden = !reporte;
      app.EvidenciasVista?.mostrar(reporte);
      if (!reporte) return;
      const raiz = document.getElementById('detalle-reporte');
      destacar(raiz, reporte);
      mostrarEstado(raiz, reporte.estado);
      texto(raiz, '[data-folio]', reporte.id + ' · ' + reporte.fechaTexto);
      texto(raiz, '[data-tipo]', app.IncidenciaModel.nombre(reporte.tipo));
      texto(raiz, '[data-prioridad]', 'Prioridad ' + reporte.prioridad.toLowerCase());
      raiz.querySelector('[data-prioridad]').classList.toggle('alta', reporte.prioridad === 'Alta');
      texto(raiz, '[data-lugar]', lugar(reporte));
      texto(raiz, '[data-descripcion]', reporte.descripcion || 'Sin observaciones adicionales.');
      const ubicacion = raiz.querySelector('[data-ubicacion]');
      if (ubicacion) {
        const gps = reporte.ubicacion;
        ubicacion.hidden = !gps || !Number.isFinite(gps.latitud) || !Number.isFinite(gps.longitud);
        texto(ubicacion, '[data-coordenadas]', ubicacion.hidden ? '' : 'Latitud ' + gps.latitud.toFixed(6) + ' · Longitud ' + gps.longitud.toFixed(6));
        texto(ubicacion, '[data-precision]', ubicacion.hidden ? '' : Number.isFinite(gps.precisionMetros)
          ? 'Precisión aproximada informada: ±' + Math.ceil(gps.precisionMetros) + ' m.' : 'Precisión no disponible para este registro.');
      }
      texto(raiz, '[data-evidencia]', reporte.evidencia);
      document.getElementById('estado-reporte').value = reporte.estado;
      const nota = document.getElementById('nota-interna');
      const ultima = raiz.querySelector('[data-ultima-nota]');
      if (ultima) { ultima.hidden = true; ultima.textContent = ''; }
      nota.value = '';
      nota.placeholder = 'Escribir una nueva nota para el equipo';
    },
    seguimiento(reporte, { estado = 'listo', mensaje = '' } = {}) {
      const historial = document.getElementById('lista-historial');
      const notas = document.getElementById('lista-notas');
      if (!historial || !notas) return;
      historial.replaceChildren();
      notas.replaceChildren();
      historial.setAttribute('aria-busy', String(estado === 'cargando'));
      notas.setAttribute('aria-busy', String(estado === 'cargando'));
      document.getElementById('reintentar-historial').hidden = estado !== 'error';
      const avisoHistorial = document.getElementById('estado-historial');
      const avisoNotas = document.getElementById('estado-notas');
      if (estado !== 'listo') {
        const aviso = estado === 'cargando' ? 'Cargando seguimiento del caso…' : mensaje || 'Selecciona un reporte para ver su seguimiento.';
        avisoHistorial.textContent = aviso;
        avisoNotas.textContent = estado === 'error' ? 'Las notas no están disponibles. Vuelve a intentar la carga.' : '';
        avisoHistorial.hidden = false;
        avisoNotas.hidden = !avisoNotas.textContent;
        return;
      }
      const eventos = reporte?.historial || [];
      const entradas = reporte?.notas || [];
      avisoHistorial.textContent = 'Sin movimientos registrados.';
      avisoHistorial.hidden = eventos.length > 0;
      avisoNotas.textContent = 'Todavía no hay notas internas.';
      avisoNotas.hidden = entradas.length > 0;
      [...eventos].reverse().forEach(evento => {
        const nodo = plantilla('plantilla-historial');
        const acciones = { recibido: 'Reporte recibido', cambio_estado: 'Cambio de estado', nota_agregada: 'Nota interna agregada', sector_cambiado: 'Cambio de sector' };
        texto(nodo, '[data-accion-historial]', acciones[evento.accion] || 'Movimiento del caso');
        texto(nodo, '[data-cambio-historial]', evento.detalle || (evento.estadoAnterior && evento.estadoNuevo
          ? evento.estadoAnterior + ' → ' + evento.estadoNuevo
          : evento.estadoNuevo ? 'Estado inicial: ' + evento.estadoNuevo : 'Registro de seguimiento municipal.'));
        const motivo = nodo.querySelector('[data-motivo-historial]');
        motivo.hidden = !evento.motivo;
        if (evento.motivo) motivo.textContent = 'Motivo: ' + evento.motivo;
        texto(nodo, '[data-actor-historial]', actorTexto(evento.actor));
        const fecha = nodo.querySelector('[data-fecha-historial]');
        fecha.textContent = evento.fechaTexto || '';
        if (evento.fecha) fecha.dateTime = evento.fecha;
        historial.append(nodo);
      });
      entradas.forEach(entrada => {
        const nodo = plantilla('plantilla-nota');
        texto(nodo, '[data-texto-nota]', entrada.texto);
        texto(nodo, '[data-actor-nota]', actorTexto(entrada.actor));
        const fecha = nodo.querySelector('[data-fecha-nota]');
        fecha.textContent = entrada.fechaTexto || '';
        if (entrada.fecha) fecha.dateTime = entrada.fecha;
        notas.append(nodo);
      });
    },
    estadoBandeja(mensaje, error = false) {
      const estado = document.getElementById('estado-bandeja');
      if (!estado) return;
      estado.textContent = mensaje;
      estado.classList.toggle('error', error);
    },
    resumen(resumen, { cargados = resumen.total, coincidencias = cargados, mas = false, global = true, busquedaGlobal = false } = {}) {
      texto(document, '#total-reportes', resumen.total);
      texto(document, '#pendientes-reportes', resumen.pendientes + ' pendientes de revisión');
      texto(document, '#resumen-sectores', Object.entries(resumen.sectores).map(([sector, cantidad]) => sector + ' ' + cantidad).join(' / '));
      document.querySelectorAll('[data-contador-estado]').forEach(elemento => {
        elemento.textContent = resumen.porEstado?.[elemento.dataset.contadorEstado] ?? 0;
      });
      texto(document, '#resumen-alcance', busquedaGlobal
        ? resumen.total + ' reportes en total · ' + cargados + ' de ' + coincidencias + ' coincidencias cargadas · ' + (resumen.porEstado?.Cerrado || 0) + ' cerrados.'
        : global
        ? resumen.total + ' reportes en total · ' + cargados + ' cargados · ' + (resumen.porEstado?.Cerrado || 0) + ' cerrados.' +
          (mas ? ' Hay más reportes por cargar; los filtros se aplican a los cargados.' : '')
        : cargados + ' reportes cargados. Los contadores corresponden a los casos cargados.');
    },
    municipalidades(items) {
      const lista = document.getElementById('lista-municipalidades');
      lista.replaceChildren();
      items.forEach(item => {
        const nodo = plantilla('plantilla-municipalidad');
        texto(nodo, '[data-nombre]', item.nombre);
        texto(nodo, '[data-usuarios]', item.usuarios + (item.usuarios === 1 ? ' usuario' : ' usuarios'));
        texto(nodo, '[data-estado]', item.estado);
        lista.append(nodo);
      });
      texto(document, '#total-municipalidades', items.length);
    },
    tipos(items) {
      const lista = document.getElementById('lista-tipos');
      lista.replaceChildren();
      items.forEach(item => {
        const boton = plantilla('plantilla-tipo');
        boton.dataset.tipo = item.id;
        boton.textContent = item.nombre;
        lista.append(boton);
      });
    },
    seleccionarTipo(id) {
      document.querySelectorAll('[data-tipo]').forEach(boton => {
        boton.setAttribute('aria-pressed', String(boton.dataset.tipo === id));
      });
    },
    paso(numero, borrador, folio) {
      document.querySelectorAll('[data-paso]').forEach(seccion => { seccion.hidden = Number(seccion.dataset.paso) !== numero; });
      document.querySelectorAll('[data-progreso]').forEach(barra => { barra.classList.toggle('activo', Number(barra.dataset.progreso) <= numero); });
      texto(document, '#tipo-evidencia', 'Paso 2 de 4 · ' + app.IncidenciaModel.nombre(borrador.tipo));
      texto(document, '#resumen-tipo', app.IncidenciaModel.nombre(borrador.tipo));
      texto(document, '#resumen-direccion', borrador.direccion);
      texto(document, '#resumen-descripcion', borrador.descripcion || 'Sin descripción adicional');
      texto(document, '#resumen-evidencia', borrador.evidencia || 'Sin evidencia adjunta');
      texto(document, '#resumen-privacidad', app.Cliente.servidor ? 'Reporte anónimo' : borrador.nombreOculto ? 'Nombre oculto al público' : 'Nombre visible en el seguimiento');
      texto(document, '#folio-enviado', folio || '');
      document.getElementById('descripcion').value = borrador.descripcion;
      document.getElementById('direccion').value = borrador.direccion;
      document.getElementById('nombre-oculto').checked = borrador.nombreOculto;
      document.getElementById('volver').hidden = numero === 0 || numero === 4;
      texto(document, '#continuar', numero < 3 ? 'Continuar' : numero === 3 ? 'Enviar reporte' : 'Hacer otro reporte');
      const encabezado = document.querySelector('[data-paso="' + numero + '"] h1');
      if (encabezado) encabezado.focus({ preventScroll: true });
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
