/* Coordina búsqueda global, edición protegida y guardados que se pueden confirmar sin duplicar. */
(async function (app) {
  'use strict';
  if (!await app.AccesoController.listo) return;
  const cliente = app.Cliente, modelo = app.ReporteModel, vista = app.Vista;
  const operaciones = app.GestionPendienteModel;
  const identidad = document.querySelector('[data-usuario-sesion]').textContent;
  const tipo = document.getElementById('filtro-tipo');
  const estado = document.getElementById('filtro-estado');
  const busqueda = document.getElementById('buscar-reporte');
  const sector = document.getElementById('filtro-sector');
  const orden = document.getElementById('orden-reportes');
  const actualizar = document.getElementById('actualizar-reportes');
  const avisoNovedades = document.getElementById('aviso-novedades');
  const mostrarNovedades = document.getElementById('mostrar-novedades');
  const cargarMas = document.getElementById('cargar-mas-reportes');
  const limpiar = document.getElementById('limpiar-filtros');
  const reintentar = document.getElementById('reintentar-historial');
  const resolver = document.getElementById('resolver-gestion');
  const descartar = document.getElementById('descartar-gestion');
  const avisoEdicion = document.getElementById('estado-edicion');
  const lista = document.getElementById('lista-reportes');
  const gestion = document.getElementById('gestion-reporte');
  const guardar = gestion.querySelector('[type="submit"]');
  const editorEstado = document.getElementById('estado-reporte');
  const editorNota = document.getElementById('nota-interna');
  const editorSector = document.getElementById('sector-reporte');
  const editorMotivo = document.getElementById('motivo-no-concluido');
  const campoMotivo = document.getElementById('campo-motivo');
  const tarjetas = [...document.querySelectorAll('[data-filtrar-estado]')];
  let catalogo = app.IncidenciaModel, editables = catalogo.estadosEditables;
  let sectores = cliente.servidor ? null : modelo.sectores();
  let recibidos = null, siguiente = null, coincidencias = 0, resumenGlobal = null;
  let aplicado = { tipo: '', estado: '', busqueda: '', sector: '', orden: '' };
  let seleccionado = null, detalleMostrado, detalleActual = null, estadoEnEdicion = null, sectorEnEdicion = '';
  let versionLista = 0, versionDetalle = 0, estadoDetalle = 'vacio';
  let guardando = false, cargandoLista = false, comprobando = false;
  let pendiente = null, proteccion = null, temporizador = null;
  let salidaAutorizada = false;
  let comprobacionSalida;
  const avisos = cliente.servidor && app.AvisosReportes && avisoNovedades ? app.AvisosReportes.crear({
    consultar: signal => cliente.solicitar('reportes/novedades', { signal }),
    cambio({ nuevos, estado: estadoAviso, mensaje }) {
      avisoNovedades.hidden = nuevos === 0 && !['error', 'sesion', 'sinConexion'].includes(estadoAviso);
      document.getElementById('texto-novedades').textContent = nuevos > 0
        ? (nuevos === 1 ? 'Llegó 1 reporte nuevo.' : 'Llegaron ' + nuevos + ' reportes nuevos.')
        : 'Comprobación de nuevos reportes';
      document.getElementById('estado-novedades').textContent = mensaje || 'Actualiza la bandeja para consultarlos. Se conservarán tus filtros; algunos casos podrían quedar fuera de ellos.';
      document.getElementById('acceso-novedades').hidden = estadoAviso !== 'sesion';
      mostrarNovedades.hidden = nuevos === 0 || estadoAviso === 'sesion';
    }
  }) : null;
  editorNota.maxLength = 2000;
  busqueda.maxLength = 200;
  const camposFiltro = ['tipo', 'estado', 'busqueda', 'sector', 'orden'];
  const filtros = () => ({ tipo: tipo.value, estado: estado.value, busqueda: busqueda.value.trim(), sector: sector.value, orden: orden.value });
  const mismosFiltros = (a, b) => camposFiltro.every(campo => a[campo] === b[campo]);
  const pideMotivo = () => estadoEnEdicion !== 'No concluido' && editorEstado.value === 'No concluido';

  function hayCambios() {
    return Boolean(seleccionado && estadoDetalle === 'listo' &&
      (editorNota.value.trim() || editorEstado.value !== estadoEnEdicion || editorSector.value !== sectorEnEdicion));
  }
  function necesitaProteccion() { return hayCambios() || Boolean(pendiente) || guardando; }
  function disponibilidad() {
    const inicial = recibidos === null;
    [tipo, estado, busqueda, orden, limpiar, ...tarjetas].forEach(control => { control.disabled = guardando || inicial; });
    sector.disabled = guardando || inicial || sectores === null;
    if (actualizar) actualizar.disabled = guardando || cargandoLista;
    if (mostrarNovedades) mostrarNovedades.disabled = guardando || cargandoLista;
    cargarMas.disabled = guardando || cargandoLista || !mismosFiltros(filtros(), aplicado);
    lista.querySelectorAll('[data-reporte]').forEach(boton => { boton.disabled = guardando || cargandoLista; });
    editorNota.disabled = editorEstado.disabled = guardando || estadoDetalle !== 'listo' || Boolean(pendiente);
    editorSector.disabled = editorEstado.disabled || sectores === null;
    campoMotivo.hidden = !pideMotivo();
    editorMotivo.disabled = editorEstado.disabled || campoMotivo.hidden;
    editorMotivo.required = !campoMotivo.hidden;
    guardar.disabled = guardando || comprobando || estadoDetalle !== 'listo' || Boolean(pendiente && !pendiente.clave);
    guardar.textContent = guardando ? 'Guardando…' : pendiente ? 'Confirmar guardado anterior' : 'Guardar gestión';
    resolver.hidden = !pendiente;
    descartar.hidden = !pendiente;
    resolver.disabled = guardando || comprobando || Boolean(pendiente && !pendiente.clave);
    descartar.disabled = guardando || comprobando;
    reintentar.disabled = guardando;
    lista.setAttribute('aria-busy', String(cargandoLista));
    gestion.setAttribute('aria-busy', String(guardando || estadoDetalle === 'cargando' || comprobando));
    avisoEdicion.hidden = !pendiente && !hayCambios();
    avisoEdicion.textContent = pendiente
      ? pendiente.confirmado ? 'El guardado está confirmado. Falta limpiar su identificador de esta pestaña.'
        : pendiente.error || 'Hay un guardado pendiente de confirmar. No cambies su contenido; comprueba el resultado o reintenta el mismo guardado.'
      : hayCambios() ? 'Hay cambios sin guardar en este caso.' : '';
  }
  function mostrarProblema(error) {
    if (cliente.servidor && error.estado === 401) window.location.replace('login.html');
    else vista.avisar(error.message || 'No se pudo completar la acción.', true);
  }
  function restaurarFiltros() {
    tipo.value = aplicado.tipo; estado.value = aplicado.estado; busqueda.value = aplicado.busqueda;
    sector.value = aplicado.sector; orden.value = aplicado.orden;
  }
  function detenerBusqueda() {
    clearTimeout(temporizador);
    versionLista++;
    cargandoLista = false;
    restaurarFiltros();
    disponibilidad();
  }
  function opciones() {
    vista.opciones(tipo, catalogo.tipos, 'Todos');
    vista.opciones(estado, catalogo.estados, 'Todos');
    const variasComunas = new Set(sectores?.map(item => item.municipalidadId)).size > 1;
    vista.opciones(sector, sectores === null ? [] : [{ id: 'sin-sector', nombre: 'Por confirmar' }, ...sectores.map(item => ({
      id: item.id, nombre: item.nombre + (variasComunas ? ' · ' + item.municipalidad : '') + (item.activo ? '' : ' (inactivo)')
    }))], sectores === null ? 'Sectores no disponibles' : 'Todos');
    restaurarFiltros();
  }
  function reporteActual() {
    return cliente.servidor ? recibidos?.find(item => item.id === seleccionado) || detalleActual : modelo.obtener(seleccionado);
  }
  function leerPendiente(folio) {
    try {
      const registro = operaciones.obtener(identidad, folio);
      if (pendiente?.folio === folio && (!registro || pendiente.clave === registro.clave)) return pendiente;
      return registro ? { ...registro, cuerpo: null, confirmado: false } : null;
    } catch (error) {
      return { folio, clave: null, cuerpo: null, error: error.message };
    }
  }
  function dibujarLista() {
    const items = cliente.servidor ? recibidos || [] : modelo.listar(aplicado);
    vista.reportes(items, seleccionado);
    tarjetas.forEach(tarjeta => tarjeta.setAttribute('aria-pressed', String(tarjeta.dataset.filtrarEstado === aplicado.estado)));
    const resumen = cliente.servidor ? resumenGlobal : modelo.resumen();
    if (resumen) vista.resumen(resumen, {
      cargados: items.length, coincidencias, mas: siguiente !== null, global: true,
      busquedaGlobal: cliente.servidor
    });
    vista.estadoBandeja(items.length + ' de ' + coincidencias + ' coincidencias.' +
      (siguiente !== null ? ' Puedes cargar más resultados.' : ''));
    disponibilidad();
  }
  function prepararEdicion(reporte) {
    estadoEnEdicion = reporte.estado;
    sectorEnEdicion = reporte.sectorId || '';
    editorMotivo.value = '';
    const opcionesEstado = editables.includes(reporte.estado) ? editables : [reporte.estado, ...editables];
    vista.opciones(editorEstado, opcionesEstado);
    const disponibles = (sectores || []).filter(item => item.activo && (!cliente.servidor || item.municipalidadId === reporte.municipalidadId));
    if (sectorEnEdicion && !disponibles.some(item => item.id === sectorEnEdicion)) {
      disponibles.push({ id: sectorEnEdicion, nombre: reporte.sector + ' (actual)' });
    }
    vista.opciones(editorSector, disponibles, 'Por confirmar');
    editorSector.value = sectorEnEdicion;
    vista.detalle(reporte);
  }
  async function mostrarDetalle(reporte, forzar = false, { comprobar = true } = {}) {
    const folio = reporte?.id || null;
    if (!forzar && detalleMostrado === folio) return;
    const version = ++versionDetalle;
    detalleMostrado = folio;
    if (pendiente?.folio !== folio) pendiente = null;
    if (!reporte) {
      detalleActual = null; estadoDetalle = 'vacio'; pendiente = null;
      vista.detalle(null); vista.seguimiento(null, { estado: 'vacio' });
      disponibilidad();
      return;
    }
    estadoDetalle = 'cargando';
    prepararEdicion(reporte);
    vista.seguimiento(null, { estado: 'cargando' });
    disponibilidad();
    try {
      const detalle = cliente.servidor
        ? (await cliente.solicitar('reportes/' + encodeURIComponent(folio))).reporte
        : modelo.obtener(folio);
      if (version !== versionDetalle || seleccionado !== folio) return;
      if (!detalle || detalle.id !== folio) throw new Error('No se pudo obtener el seguimiento de este caso.');
      detalleActual = detalle;
      if (cliente.servidor) recibidos = recibidos.map(item => item.id === folio ? detalle : item);
      prepararEdicion(detalle);
      vista.seguimiento(detalle);
      estadoDetalle = 'listo';
      pendiente = leerPendiente(folio);
      if (pendiente?.cuerpo && !pendiente.confirmado) {
        editorNota.value = pendiente.notaVisible;
        editorEstado.value = pendiente.estadoEditor;
        if (typeof pendiente.sectorEditor === 'string') editorSector.value = pendiente.sectorEditor;
        editorMotivo.value = pendiente.cuerpo.motivo || '';
      }
      dibujarLista();
      if (comprobar && pendiente?.clave && !pendiente.cuerpo && !pendiente.confirmado) {
        const confirmada = await comprobarGestion({ silencioso: true, recargar: false });
        if (confirmada && version === versionDetalle) await mostrarDetalle(reporteActual(), true, { comprobar: false });
      }
    } catch (error) {
      if (version !== versionDetalle || seleccionado !== folio) return;
      estadoDetalle = 'error';
      vista.seguimiento(null, { estado: 'error', mensaje: 'No se pudo cargar el seguimiento. Vuelve a intentarlo.' });
      if (error.estado === 401) mostrarProblema(error);
    } finally { disponibilidad(); }
  }
  async function limpiarPendiente() {
    if (!pendiente) return true;
    try {
      if (operaciones.borrar(identidad, pendiente.folio, pendiente.clave || undefined) === false) {
        throw new Error('El identificador pendiente cambió. Comprueba el guardado antes de continuar.');
      }
      pendiente = null;
      return true;
    } catch (error) { mostrarProblema(error); disponibilidad(); return false; }
  }
  async function comprobarGestion({ silencioso = false, recargar = true } = {}) {
    if (!pendiente || !pendiente.clave || comprobando) return false;
    const intento = pendiente;
    comprobando = true; disponibilidad();
    try {
      if (!intento.confirmado) {
        if (!cliente.servidor) {
          if (!silencioso) vista.avisar('La demo se reinicia al recargar. Descarta el identificador pendiente para comenzar otra gestión.', true);
          return false;
        }
        await cliente.solicitar('reportes/' + encodeURIComponent(intento.folio) + '/gestiones/' + encodeURIComponent(intento.clave));
      }
      if (pendiente !== intento || seleccionado !== intento.folio) return false;
      intento.confirmado = true;
      if (!await limpiarPendiente()) return false;
      if (recargar) await mostrarDetalle(reporteActual(), true, { comprobar: false });
      if (!silencioso) vista.avisar('El guardado anterior está confirmado; no se agregó otra nota.');
      return true;
    } catch (error) {
      if (error.estado === 404) {
        if (!silencioso) vista.avisar('El guardado todavía no aparece confirmado. Reintenta el mismo guardado si su contenido sigue en esta pantalla.', true);
      } else if (!silencioso || error.estado === 401) mostrarProblema(error);
      return false;
    } finally { comprobando = false; disponibilidad(); }
  }
  async function guardarGestion({ refrescar = true } = {}) {
    if (guardando || estadoDetalle !== 'listo' || !seleccionado) return false;
    if (pendiente && (!pendiente.cuerpo || pendiente.confirmado)) return comprobarGestion();
    const folio = seleccionado;
    guardando = true; disponibilidad();
    try {
      if (!pendiente) {
        const cuerpo = {};
        if (editorEstado.value !== estadoEnEdicion) cuerpo.estado = editorEstado.value;
        if (editorSector.value !== sectorEnEdicion) cuerpo.sectorId = editorSector.value || null;
        if (pideMotivo()) {
          const motivo = editorMotivo.value.trim();
          if (!motivo || motivo.length > 200 || /[\x00-\x1f\x7f]/.test(motivo)) {
            vista.avisar('Indica por qué el caso queda No concluido en una sola línea de hasta 200 caracteres.', true);
            return false;
          }
          cuerpo.motivo = motivo;
        }
        if (editorNota.value.trim()) cuerpo.nota = editorNota.value.trim();
        if (!Object.keys(cuerpo).length) {
          vista.avisar('Cambia el estado o el sector, o escribe una nota interna.');
          return false;
        }
        const clave = operaciones.crearClave();
        operaciones.guardar(identidad, folio, clave);
        pendiente = { folio, clave, cuerpo: Object.freeze(cuerpo), notaVisible: editorNota.value,
          estadoEditor: editorEstado.value, sectorEditor: editorSector.value, confirmado: false };
      } else operaciones.guardar(identidad, folio, pendiente.clave);
      disponibilidad();
      let reporte;
      if (cliente.servidor) {
        ({ reporte } = await cliente.solicitar('reportes/' + encodeURIComponent(folio), {
          metodo: 'PATCH', cuerpo: pendiente.cuerpo, cabeceras: { 'Idempotency-Key': pendiente.clave }
        }));
      } else {
        reporte = modelo.actualizar(folio, { ...pendiente.cuerpo, estado: pendiente.cuerpo.estado || reporteActual().estado,
          actor: identidad });
      }
      pendiente.confirmado = true;
      if (cliente.servidor) recibidos = recibidos.map(item => item.id === folio ? reporte : item);
      detalleActual = reporte;
      editorNota.value = ''; editorMotivo.value = ''; estadoEnEdicion = reporte.estado; editorEstado.value = reporte.estado;
      const limpia = await limpiarPendiente();
      await mostrarDetalle(reporte, true, { comprobar: false });
      if (!limpia) {
        vista.avisar('El guardado está confirmado, pero no se pudo limpiar su identificador local. No vuelvas a escribir la nota.', true);
        return false;
      }
      if (refrescar) await cargar({ forzarDetalle: false, saltarProteccion: true, interno: true });
      vista.avisar(reporte.id + ' guardado' + (cliente.servidor ? '.' : ' en esta demostración.'));
      return true;
    } catch (error) {
      if (error.estado === 400) await limpiarPendiente();
      mostrarProblema(error);
      return false;
    } finally { guardando = false; disponibilidad(); }
  }
  async function protegerCambio({ descartarSolo = false } = {}) {
    if (!necesitaProteccion()) return { permitido: true, guardado: false };
    if (guardando) return { permitido: false };
    if (proteccion) return proteccion;
    proteccion = (async () => {
      const decision = await app.ConfirmarEdicion.preguntar({
        pendiente: Boolean(pendiente), guardarDisponible: !descartarSolo && (!pendiente || Boolean(pendiente.clave))
      });
      if (decision === 'cancelar') return { permitido: false };
      if (decision === 'guardar') {
        const ok = await guardarGestion({ refrescar: false });
        return { permitido: ok, guardado: ok };
      }
      if (!await limpiarPendiente()) return { permitido: false };
      editorNota.value = '';
      editorMotivo.value = '';
      editorSector.value = sectorEnEdicion;
      if (estadoEnEdicion !== null) editorEstado.value = estadoEnEdicion;
      disponibilidad();
      return { permitido: true, guardado: false };
    })();
    try { return await proteccion; }
    finally { proteccion = null; }
  }
  function rutaListado(consulta, offset = 0) {
    const parametros = new URLSearchParams();
    for (const campo of camposFiltro) if (consulta[campo]) parametros.set(campo, consulta[campo]);
    if (offset) parametros.set('offset', offset);
    const query = parametros.toString();
    return 'reportes' + (query ? '?' + query : '');
  }
  async function cargar({ agregar = false, consulta = filtros(), forzarDetalle = false,
    saltarProteccion = false, interno = false } = {}) {
    if (guardando && !interno) return false;
    clearTimeout(temporizador);
    const version = ++versionLista;
    const buscados = agregar ? { ...aplicado } : { ...consulta };
    const pagina = agregar ? siguiente : 0;
    if (agregar && pagina === null) return false;
    cargandoLista = true;
    disponibilidad();
    vista.estadoBandeja(agregar ? 'Cargando más resultados…' : 'Buscando en todos los reportes autorizados…');
    try {
      let bandeja, nuevoCatalogo = null, nuevosSectores = null;
      if (cliente.servidor) {
        if (recibidos === null || (forzarDetalle && sectores === null)) {
          [nuevoCatalogo, bandeja, nuevosSectores] = await Promise.all([
            recibidos === null ? cliente.solicitar('catalogo') : null,
            cliente.solicitar(rutaListado(buscados, pagina)),
            sectores === null ? cliente.solicitar('reportes/sectores').then(datos => datos.sectores).catch(() => null) : null
          ]);
        } else bandeja = await cliente.solicitar(rutaListado(buscados, pagina));
      } else {
        const items = modelo.listar(buscados);
        bandeja = { reportes: items, siguiente: null, coincidencias: items.length, resumen: modelo.resumen() };
      }
      if (version !== versionLista) return false;
      const nuevos = agregar
        ? [...new Map([...(recibidos || []), ...bandeja.reportes].map(item => [item.id, item])).values()]
        : bandeja.reportes;
      const destino = nuevos.some(item => item.id === seleccionado) ? seleccionado : nuevos[0]?.id || null;
      if (!saltarProteccion && (forzarDetalle || destino !== seleccionado) && necesitaProteccion()) {
        const permiso = await protegerCambio();
        if (version !== versionLista) return false;
        if (!permiso.permitido) { restaurarFiltros(); dibujarLista(); return false; }
        if (permiso.guardado) return cargar({ agregar: false, consulta: buscados, forzarDetalle: true, saltarProteccion: true, interno });
      }
      if (version !== versionLista) return false;
      if (nuevoCatalogo) { catalogo = nuevoCatalogo; editables = catalogo.estadosEditables; }
      if (Array.isArray(nuevosSectores)) sectores = nuevosSectores;
      recibidos = nuevos; aplicado = buscados;
      siguiente = bandeja.siguiente ?? null;
      coincidencias = bandeja.coincidencias ?? bandeja.resumen?.total ?? nuevos.length;
      resumenGlobal = bandeja.resumen;
      seleccionado = destino;
      if (!agregar) avisos?.confirmarTotal(bandeja.resumen?.total);
      if (nuevoCatalogo || Array.isArray(nuevosSectores) || !cliente.servidor) opciones();
      else restaurarFiltros();
      cargarMas.hidden = siguiente === null;
      document.getElementById('aviso-global').hidden = true;
      cargandoLista = false;
      dibujarLista();
      await mostrarDetalle(reporteActual(), forzarDetalle);
      return true;
    } catch (error) {
      if (version !== versionLista) return false;
      restaurarFiltros();
      vista.estadoBandeja('No se pudo completar la búsqueda. Se conservan los resultados anteriores; vuelve a intentar.', true);
      mostrarProblema(error);
      return false;
    } finally {
      if (version === versionLista) { cargandoLista = false; disponibilidad(); }
    }
  }
  function buscar({ inmediata = false } = {}) {
    if (guardando) return;
    clearTimeout(temporizador);
    // Invalida también una consulta anterior mientras se espera el debounce.
    versionLista++;
    disponibilidad();
    if (inmediata) cargar();
    else temporizador = setTimeout(() => cargar(), 300);
  }
  tipo.addEventListener('change', () => buscar({ inmediata: true }));
  estado.addEventListener('change', () => buscar({ inmediata: true }));
  sector.addEventListener('change', () => buscar({ inmediata: true }));
  orden.addEventListener('change', () => buscar({ inmediata: true }));
  busqueda.addEventListener('input', () => buscar());
  limpiar.addEventListener('click', () => {
    if (guardando) return;
    tipo.value = ''; estado.value = ''; busqueda.value = ''; sector.value = ''; orden.value = '';
    buscar({ inmediata: true });
  });
  tarjetas.forEach(tarjeta => tarjeta.addEventListener('click', () => {
    if (guardando) return;
    estado.value = tarjeta.dataset.filtrarEstado;
    buscar({ inmediata: true });
  }));
  actualizar?.addEventListener('click', () => cargar({ forzarDetalle: true }));
  mostrarNovedades?.addEventListener('click', () => cargar({ forzarDetalle: true }));
  cargarMas.addEventListener('click', () => cargar({ agregar: true }));
  reintentar.addEventListener('click', async () => {
    const permiso = await protegerCambio();
    if (permiso.permitido) mostrarDetalle(reporteActual(), true);
  });
  resolver.addEventListener('click', () => comprobarGestion());
  descartar.addEventListener('click', () => protegerCambio({ descartarSolo: true }));
  lista.addEventListener('click', async evento => {
    const boton = evento.target.closest('[data-reporte]');
    if (!boton || guardando || cargandoLista) return;
    const folio = boton.dataset.reporte;
    if (folio !== seleccionado) {
      detenerBusqueda();
      const permiso = await protegerCambio();
      if (!permiso.permitido) return;
      seleccionado = folio;
      dibujarLista();
      await mostrarDetalle(reporteActual());
      if (permiso.guardado) await cargar();
    }
    if (window.matchMedia('(max-width: 900px)').matches) {
      document.querySelector('#detalle-reporte [data-tipo]')?.focus({ preventScroll: true });
      document.getElementById('detalle-reporte').scrollIntoView({ block: 'start' });
    }
  });
  gestion.addEventListener('submit', evento => { evento.preventDefault(); guardarGestion(); });
  editorNota.addEventListener('input', disponibilidad);
  editorEstado.addEventListener('change', disponibilidad);
  editorSector.addEventListener('change', disponibilidad);
  document.addEventListener('click', async evento => {
    if (salidaAutorizada || !necesitaProteccion() || evento.defaultPrevented || evento.button !== 0 ||
      evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.altKey) return;
    const enlace = evento.target.closest('a[href]');
    const cerrar = evento.target.closest('[data-cerrar-sesion]');
    if (!cerrar && (!enlace || enlace.target === '_blank' || enlace.hasAttribute('download') || enlace.getAttribute('href').startsWith('#'))) return;
    evento.preventDefault(); evento.stopImmediatePropagation();
    detenerBusqueda();
    const permiso = await protegerCambio();
    if (!permiso.permitido) return;
    salidaAutorizada = true;
    if (cerrar) {
      cerrar.click();
      setTimeout(() => { salidaAutorizada = false; }, 1000);
    } else window.location.assign(enlace.href);
  }, true);
  // El guard de edición corre antes, en captura: cancelar la salida no pausa los avisos.
  document.addEventListener('click', evento => {
    const cerrar = evento.target.closest('[data-cerrar-sesion]');
    if (!cerrar || !avisos) return;
    avisos.suspender();
    clearTimeout(comprobacionSalida);
    const revisarSalida = () => {
      if (cerrar.disabled) comprobacionSalida = setTimeout(revisarSalida, 1000);
      else avisos.reanudar();
    };
    comprobacionSalida = setTimeout(revisarSalida, 1000);
  });
  window.addEventListener('pagehide', () => clearTimeout(comprobacionSalida));
  window.addEventListener('beforeunload', evento => {
    if (salidaAutorizada || !necesitaProteccion()) return;
    detenerBusqueda();
    evento.preventDefault(); evento.returnValue = '';
  });
  document.getElementById('exportar')?.addEventListener('click', () => {
    if (cliente.servidor) return;
    const contenido = ['Sector,Reportes', ...Object.entries(modelo.resumen().sectores).map(([sector, total]) => sector + ',' + total)].join('\r\n');
    const enlace = document.createElement('a');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + contenido], { type: 'text/csv;charset=utf-8' }));
    enlace.href = url; enlace.download = 'resumen-demo.csv'; enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    vista.avisar('Resumen de demostración exportado.');
  });
  if (!cliente.servidor) opciones();
  setInterval(() => { if (!document.hidden) vista.actualizarAntiguedad(); }, 60000);
  await cargar();
})(window.AlertaBarrio);
