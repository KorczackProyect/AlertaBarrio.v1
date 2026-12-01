/* Coordina funcionarios y auditoría sin conservar contraseñas ni secretos de acceso. */
(async function (app) {
  'use strict';
  if (!await app.AccesoController.listo) return;
  const modelo = app.AdminModel, vista = app.AdminVista;
  const porId = id => document.getElementById(id);
  const formulario = porId('formulario-funcionario'), dialogo = porId('nuevo-funcionario');
  const nombre = porId('nombre-funcionario'), municipio = porId('municipalidad-funcionario'), clave = porId('clave-funcionario');
  const buscar = porId('buscar-funcionario'), estado = porId('estado-funcionarios');
  const crear = porId('crear-funcionario'), cancelar = porId('cancelar-funcionario');
  const confirmacion = porId('desactivar-funcionario');
  let usuarios = [], eventos = [], municipalidades = [], siguienteUsuario = null, siguienteEvento = null;
  let filtrosUsuarios = { busqueda: '', estado: 'todos' }, filtrosEventos = {};
  let cargandoUsuarios = false, cargandoEventos = false, creando = false, desactivando = false, creacionIncierta = false;
  let estadoMunicipios = 'cargando';
  let versionUsuarios = 0, versionEventos = 0, peticionUsuarios, peticionEventos, objetivo = null;
  let salidaAutorizada = false, destruido = false, promesaDescarte, resolverDescarte;
  const leerUsuarios = () => ({ busqueda: buscar.value.trim(), estado: estado.value });
  const leerEventos = () => ({ evento: porId('evento-auditoria').value, resultado: porId('resultado-auditoria').value,
    usuario: porId('usuario-auditoria').value.trim().toLowerCase(), desde: porId('desde-auditoria').value, hasta: porId('hasta-auditoria').value });
  const iguales = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const formularioModificado = () => Boolean(nombre.value.trim() || municipio.value || clave.value);

  function disponibilidad() {
    const hayMunicipios = municipalidades.some(item => item.activa === true);
    porId('abrir-funcionario').disabled = !hayMunicipios || creando || desactivando;
    const alcance = porId('disponibilidad-funcionarios');
    alcance.hidden = hayMunicipios;
    alcance.textContent = estadoMunicipios === 'cargando' ? 'Consultando municipalidades disponibles…'
      : estadoMunicipios === 'error' ? 'No se pudo verificar el catálogo de municipalidades. Usa Actualizar para reintentar.'
      : 'No hay municipalidades activas disponibles para crear funcionarios.';
    porId('actualizar-funcionarios').disabled = cargandoUsuarios || creando || desactivando;
    porId('mas-funcionarios').hidden = siguienteUsuario === null;
    porId('mas-funcionarios').disabled = cargandoUsuarios || creando || desactivando || !iguales(leerUsuarios(), filtrosUsuarios);
    porId('mas-auditoria').hidden = siguienteEvento === null;
    porId('mas-auditoria').disabled = cargandoEventos || !iguales(leerEventos(), filtrosEventos);
    porId('actualizar-auditoria').disabled = cargandoEventos;
    porId('lista-funcionarios').setAttribute('aria-busy', String(cargandoUsuarios));
    porId('lista-auditoria').setAttribute('aria-busy', String(cargandoEventos));
    porId('lista-funcionarios').querySelectorAll('[data-desactivar]').forEach(boton => { boton.disabled = creando || desactivando; });
    nombre.disabled = municipio.disabled = clave.disabled = creando || creacionIncierta;
    porId('ver-clave-funcionario').disabled = creando || creacionIncierta;
    cancelar.disabled = creando;
    crear.disabled = creando || creacionIncierta;
    crear.textContent = creando ? 'Creando…' : 'Crear funcionario';
    porId('comprobar-funcionario').hidden = !creacionIncierta;
    porId('comprobar-funcionario').disabled = creando || cargandoUsuarios;
    porId('cancelar-desactivar').disabled = porId('confirmar-desactivar').disabled = desactivando;
    porId('confirmar-desactivar').textContent = desactivando ? 'Desactivando…' : 'Desactivar funcionario';
  }
  function problema(error, id) {
    if (error.estado === 401 || error.estado === 403) porId('admin-sesion').hidden = false;
    vista.estado(id, error.message || 'No se pudo completar la acción. Vuelve a intentar.', true);
  }
  function ocultarClave() {
    clave.value = ''; clave.type = 'password';
    porId('ver-clave-funcionario').textContent = 'Mostrar';
    porId('ver-clave-funcionario').setAttribute('aria-pressed', 'false');
  }
  function limpiarFormulario() {
    formulario.reset(); ocultarClave(); creacionIncierta = false;
    vista.estado('estado-crear-funcionario', ''); disponibilidad();
  }
  function cerrarFormulario() { limpiarFormulario(); if (dialogo.open) dialogo.close(); }
  function preguntarDescarte() {
    if (promesaDescarte) return promesaDescarte;
    const anterior = document.activeElement;
    promesaDescarte = new Promise(resolve => { resolverDescarte = decision => {
      porId('descartar-formulario-admin').close(); promesaDescarte = null; resolverDescarte = null;
      if (anterior?.isConnected) anterior.focus(); resolve(decision);
    }; });
    porId('descartar-formulario-admin').showModal(); porId('seguir-formulario-admin').focus();
    return promesaDescarte;
  }
  async function solicitarCierre() {
    if (creando) return;
    if (!formularioModificado() || await preguntarDescarte()) cerrarFormulario();
  }
  async function cargarMunicipalidades() {
    try {
      municipalidades = await modelo.municipalidades();
      if (destruido) return;
      estadoMunicipios = 'listo';
      vista.municipalidades(municipalidades);
    } catch (error) { estadoMunicipios = 'error'; if (!destruido) problema(error, 'estado-lista-funcionarios'); }
    finally { if (!destruido) disponibilidad(); }
  }
  async function cargarUsuarios({ agregar = false } = {}) {
    const aplicados = agregar ? { ...filtrosUsuarios } : leerUsuarios();
    const offset = agregar ? siguienteUsuario : 0;
    if (agregar && offset === null) return false;
    const version = ++versionUsuarios;
    peticionUsuarios?.abort(); peticionUsuarios = new AbortController();
    cargandoUsuarios = true; disponibilidad();
    vista.estado('estado-lista-funcionarios', agregar ? 'Cargando más funcionarios…' : 'Consultando funcionarios…');
    try {
      const datos = await modelo.funcionarios({ ...aplicados, offset }, { signal: peticionUsuarios.signal });
      if (destruido || version !== versionUsuarios) return false;
      usuarios = agregar ? [...new Map([...usuarios, ...datos.usuarios].map(item => [item.id, item])).values()] : datos.usuarios;
      filtrosUsuarios = aplicados; siguienteUsuario = datos.siguiente ?? null;
      vista.funcionarios(usuarios);
      vista.estado('estado-lista-funcionarios', usuarios.length ? usuarios.length + ' cuentas cargadas.' + (siguienteUsuario !== null ? ' Hay más resultados.' : '') : 'No hay cuentas que coincidan con estos filtros.');
      return true;
    } catch (error) { if (!destruido && version === versionUsuarios) problema(error, 'estado-lista-funcionarios'); return false; }
    finally { if (!destruido && version === versionUsuarios) { cargandoUsuarios = false; disponibilidad(); } }
  }
  async function cargarAuditoria({ agregar = false } = {}) {
    const aplicados = agregar ? { ...filtrosEventos } : leerEventos();
    if (aplicados.desde && aplicados.hasta && aplicados.desde > aplicados.hasta) {
      vista.estado('estado-lista-auditoria', 'La fecha de inicio debe ser anterior o igual a la fecha final.', true); return false;
    }
    const antes = agregar ? siguienteEvento : null;
    if (agregar && antes === null) return false;
    const version = ++versionEventos;
    peticionEventos?.abort(); peticionEventos = new AbortController();
    cargandoEventos = true; disponibilidad();
    vista.estado('estado-lista-auditoria', agregar ? 'Cargando más acciones…' : 'Consultando auditoría…');
    try {
      const datos = await modelo.auditoria({ ...aplicados, antes }, { signal: peticionEventos.signal });
      if (destruido || version !== versionEventos) return false;
      eventos = agregar ? [...new Map([...eventos, ...datos.eventos].map(item => [item.id, item])).values()] : datos.eventos;
      filtrosEventos = aplicados; siguienteEvento = datos.siguiente ?? null;
      vista.auditoria(eventos);
      vista.estado('estado-lista-auditoria', eventos.length ? eventos.length + ' acciones cargadas.' + (siguienteEvento !== null ? ' Hay más resultados.' : '') : 'No hay acciones que coincidan con estos filtros.');
      return true;
    } catch (error) { if (!destruido && version === versionEventos) problema(error, 'estado-lista-auditoria'); return false; }
    finally { if (!destruido && version === versionEventos) { cargandoEventos = false; disponibilidad(); } }
  }
  Object.entries(modelo.eventos).forEach(([valor, etiqueta]) => porId('evento-auditoria').add(new Option(etiqueta, valor)));
  porId('filtros-funcionarios').addEventListener('submit', evento => { evento.preventDefault(); cargarUsuarios(); });
  porId('actualizar-funcionarios').addEventListener('click', () => Promise.all([cargarUsuarios(), cargarMunicipalidades()]));
  porId('mas-funcionarios').addEventListener('click', () => cargarUsuarios({ agregar: true }));
  porId('limpiar-funcionarios').addEventListener('click', () => { porId('filtros-funcionarios').reset(); cargarUsuarios(); });
  porId('filtros-funcionarios').addEventListener('input', disponibilidad);
  porId('filtros-funcionarios').addEventListener('change', disponibilidad);
  porId('filtros-auditoria').addEventListener('submit', evento => { evento.preventDefault(); cargarAuditoria(); });
  porId('actualizar-auditoria').addEventListener('click', () => cargarAuditoria());
  porId('mas-auditoria').addEventListener('click', () => cargarAuditoria({ agregar: true }));
  porId('limpiar-auditoria').addEventListener('click', () => { porId('filtros-auditoria').reset(); cargarAuditoria(); });
  porId('filtros-auditoria').addEventListener('input', disponibilidad);
  porId('filtros-auditoria').addEventListener('change', disponibilidad);
  porId('abrir-funcionario').addEventListener('click', () => { limpiarFormulario(); dialogo.showModal(); nombre.focus(); });
  porId('ver-clave-funcionario').addEventListener('click', () => {
    const mostrar = clave.type === 'password'; clave.type = mostrar ? 'text' : 'password';
    porId('ver-clave-funcionario').textContent = mostrar ? 'Ocultar' : 'Mostrar';
    porId('ver-clave-funcionario').setAttribute('aria-pressed', String(mostrar));
  });
  cancelar.addEventListener('click', solicitarCierre);
  dialogo.addEventListener('cancel', evento => { evento.preventDefault(); solicitarCierre(); });
  dialogo.addEventListener('close', () => { if (!dialogo.open && !creando) limpiarFormulario(); });
  porId('seguir-formulario-admin').addEventListener('click', () => resolverDescarte?.(false));
  porId('confirmar-descartar-admin').addEventListener('click', () => resolverDescarte?.(true));
  porId('descartar-formulario-admin').addEventListener('cancel', evento => { evento.preventDefault(); resolverDescarte?.(false); });
  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (creando || creacionIncierta || !formulario.reportValidity()) return;
    let datos;
    try { datos = modelo.validarCreacion({ usuario: nombre.value, municipalidadId: municipio.value, password: clave.value }); }
    catch (error) { problema(error, 'estado-crear-funcionario'); return; }
    creando = true; ocultarClave(); disponibilidad();
    vista.estado('estado-crear-funcionario', 'Creando la cuenta municipal…');
    try {
      const { usuario } = await modelo.crear(datos);
      if (!usuario?.id || !usuario.usuario) throw new Error('El servidor no confirmó la cuenta creada.');
      if (destruido) return;
      cerrarFormulario(); buscar.value = usuario.usuario; estado.value = 'todos';
      app.Vista.avisar(usuario.usuario + (app.Cliente.demo ? ' creado en la demostración.' : ' creado. En su primer ingreso deberá vincular su segundo factor.'));
      await Promise.all([cargarUsuarios(), cargarAuditoria(), cargarMunicipalidades()]);
    } catch (error) {
      if (destruido) return;
      creacionIncierta = !error.estado || error.estado >= 500 || error.estado === 408 || error.estado === 409;
      if (creacionIncierta) vista.estado('estado-crear-funcionario', 'La cuenta podría existir. Comprueba el nombre de usuario antes de volver a crearla. La contraseña se retiró del formulario.', true);
      else problema(error, 'estado-crear-funcionario');
      if (error.estado === 401 || error.estado === 403) porId('admin-sesion').hidden = false;
    } finally { datos = null; creando = false; ocultarClave(); if (!destruido) disponibilidad(); }
  });
  porId('comprobar-funcionario').addEventListener('click', async () => {
    if (creando) return;
    creando = true; disponibilidad();
    const consultado = nombre.value.trim().toLowerCase();
    try {
      const datos = await modelo.funcionarios({ usuario: consultado, estado: 'todos', offset: 0 });
      if (destruido) return;
      const encontrado = datos.usuarios.find(item => item.usuario === consultado);
      if (encontrado) {
        creando = false; cerrarFormulario(); buscar.value = consultado; estado.value = 'todos';
        app.Vista.avisar('La cuenta ' + consultado + ' ya existe. Revisa su estado y municipalidad; no se cambió su contraseña.');
        await cargarUsuarios();
      } else {
        creacionIncierta = false;
        vista.estado('estado-crear-funcionario', 'El usuario no aparece en la consulta. Puedes reintentar con el mismo nombre y volver a escribir la contraseña.');
      }
    } catch (error) { if (!destruido) problema(error, 'estado-crear-funcionario'); }
    finally { creando = false; if (!destruido) disponibilidad(); }
  });
  porId('lista-funcionarios').addEventListener('click', evento => {
    const boton = evento.target.closest('[data-desactivar]');
    if (!boton || creando || desactivando) return;
    objetivo = usuarios.find(item => item.id === boton.dataset.desactivar && item.rol === 'muni' && item.activo);
    if (!objetivo) return;
    porId('detalle-desactivar').textContent = objetivo.usuario + ' · ' + objetivo.municipalidad;
    vista.estado('estado-desactivar', ''); confirmacion.showModal(); porId('cancelar-desactivar').focus();
  });
  porId('cancelar-desactivar').addEventListener('click', () => { if (!desactivando) confirmacion.close(); });
  confirmacion.addEventListener('cancel', evento => { if (desactivando) evento.preventDefault(); });
  porId('confirmar-desactivar').addEventListener('click', async () => {
    if (!objetivo || desactivando) return;
    desactivando = true; disponibilidad(); vista.estado('estado-desactivar', 'Desactivando el acceso…');
    try {
      const { usuario } = await modelo.desactivar(objetivo.id);
      if (!usuario || usuario.activo !== false) throw new Error('No se pudo confirmar la desactivación. Actualiza la lista para comprobar su estado.');
      if (destruido) return;
      confirmacion.close(); app.Vista.avisar(usuario.usuario + ' desactivado. Sus sesiones se cerraron y el historial se conserva.');
      await Promise.all([cargarUsuarios(), cargarAuditoria(), cargarMunicipalidades()]);
    } catch (error) { if (!destruido) problema(error, 'estado-desactivar'); }
    finally { desactivando = false; if (!destruido) disponibilidad(); }
  });
  document.addEventListener('click', async evento => {
    if (salidaAutorizada || evento.defaultPrevented || evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.altKey) return;
    const enlace = evento.target.closest('a[href]'), salir = evento.target.closest('[data-cerrar-sesion]');
    if (!salir && (!enlace || enlace.target === '_blank' || enlace.hasAttribute('download') || enlace.getAttribute('href').startsWith('#'))) return;
    if (!formularioModificado() && !creando && !desactivando) return;
    evento.preventDefault(); evento.stopImmediatePropagation();
    if (creando || desactivando) { app.Vista.avisar('Espera a que termine la operación para salir.', true); return; }
    if (!await preguntarDescarte()) return;
    cerrarFormulario(); salidaAutorizada = true;
    if (salir) { salir.click(); setTimeout(() => { salidaAutorizada = false; }, 1000); }
    else window.location.assign(enlace.href);
  }, true);
  window.addEventListener('beforeunload', evento => {
    if (salidaAutorizada || (!formularioModificado() && !creando && !desactivando)) return;
    evento.preventDefault(); evento.returnValue = '';
  });
  window.addEventListener('pagehide', () => { destruido = true; peticionUsuarios?.abort(); peticionEventos?.abort(); ocultarClave(); });
  // El acceso del servidor ya recarga una restauración del historial. La demo
  // también reconstruye el controlador para no reutilizar solicitudes canceladas.
  window.addEventListener('pageshow', evento => { if (evento.persisted && app.Cliente.demo) window.location.reload(); });
  if (app.Cliente.demo) {
    const municipal = porId('nueva-municipalidad'), formMunicipal = porId('formulario-municipalidad');
    porId('abrir-municipalidad').addEventListener('click', () => municipal.showModal());
    porId('cancelar-municipalidad').addEventListener('click', () => municipal.close());
    formMunicipal.addEventListener('submit', async evento => {
      evento.preventDefault();
      try {
        const nueva = app.MunicipalidadModel.crear({ nombre: formMunicipal.elements.nombre.value, correo: formMunicipal.elements.correo.value });
        await cargarMunicipalidades(); municipal.close(); formMunicipal.reset();
        app.Vista.avisar(nueva.nombre + ' creada en la demostración. No se enviaron invitaciones.');
      } catch (error) { app.Vista.avisar(error.message, true); }
    });
  }
  disponibilidad();
  await Promise.all([cargarMunicipalidades(), cargarUsuarios(), cargarAuditoria()]);
})(window.AlertaBarrio);
