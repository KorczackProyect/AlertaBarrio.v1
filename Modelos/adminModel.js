/* Acceso a administración y datos ficticios aislados de las cuentas reales. */
(function (app) {
  'use strict';
  const eventos = Object.freeze({ login: 'Inicio de sesión', mfa: 'Verificación del segundo factor',
    mfa_activada: 'Segundo factor vinculado', logout: 'Cierre de sesión', acceso_denegado: 'Acceso denegado',
    listado_reportes: 'Consulta de bandeja o informe', lectura_reporte: 'Consulta de un caso o archivo', gestion_reporte: 'Gestión de un caso',
    funcionario_creado: 'Funcionario creado', funcionario_desactivado: 'Funcionario desactivado',
    listado_usuarios: 'Consulta de funcionarios', consulta_auditoria: 'Consulta de auditoría' });
  const fechaDemo = minutos => new Date(Date.now() - minutos * 60000).toISOString();
  const usuariosDemo = [
    { id: 'demo-admin', usuario: 'admin.demo', rol: 'admin', municipalidadId: null, municipalidad: null, activo: true, mfaActiva: true, creadoEn: fechaDemo(8000) },
    { id: 'demo-muni', usuario: 'municipal.demo', rol: 'muni', municipalidadId: '1', municipalidad: 'Comuna Demo', activo: true, mfaActiva: true, creadoEn: fechaDemo(6000) },
    { id: 'demo-inactivo', usuario: 'turno.anterior', rol: 'muni', municipalidadId: '2', municipalidad: 'Villa Norte', activo: false, mfaActiva: true, creadoEn: fechaDemo(9000) }
  ];
  const auditoriaDemo = [
    { id: 'demo-evento-3', creadoEn: fechaDemo(8), evento: 'funcionario_desactivado', resultado: 'permitido', usuario: 'admin.demo', usuarioObjetivo: 'turno.anterior', reporteFolio: null },
    { id: 'demo-evento-2', creadoEn: fechaDemo(22), evento: 'gestion_reporte', resultado: 'permitido', usuario: 'municipal.demo', usuarioObjetivo: null, reporteFolio: 'AB-1042' },
    { id: 'demo-evento-1', creadoEn: fechaDemo(31), evento: 'acceso_denegado', resultado: 'rechazado', usuario: null, usuarioObjetivo: null, reporteFolio: null }
  ];
  let siguienteDemo = 4;
  const solicitar = (ruta, opciones) => app.Cliente.solicitar(ruta, opciones);
  const consulta = (ruta, filtros) => {
    const parametros = new URLSearchParams();
    Object.entries(filtros).forEach(([clave, valor]) => { if (valor !== '' && valor !== null && valor !== undefined) parametros.set(clave, String(valor)); });
    return ruta + (parametros.size ? '?' + parametros.toString() : '');
  };
  const copia = valor => ({ ...valor });
  const diaChile = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  function registrarDemo(evento, objetivo) {
    auditoriaDemo.unshift({ id: 'demo-evento-' + siguienteDemo++, creadoEn: new Date().toISOString(), evento,
      resultado: 'permitido', usuario: 'admin.demo', usuarioObjetivo: objetivo, reporteFolio: null });
  }
  function validarCreacion({ usuario, municipalidadId, password }) {
    if (typeof usuario !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,63}$/.test(usuario.trim().toLowerCase())) throw new Error('Usa un nombre de 3 a 64 caracteres con letras sin tildes, números, punto o guion.');
    if (!municipalidadId) throw new Error('Selecciona una municipalidad activa.');
    if (typeof password !== 'string' || Array.from(password).length < 14 || new TextEncoder().encode(password).length > 256) throw new Error('La contraseña requiere al menos 14 caracteres y debe tener una longitud admitida.');
    return { usuario: usuario.trim().toLowerCase(), municipalidadId: String(municipalidadId), password };
  }
  app.AdminModel = Object.freeze({ eventos, validarCreacion,
    async municipalidades(opciones) {
      if (app.Cliente.servidor) return (await solicitar('municipalidades', opciones)).municipalidades;
      return app.MunicipalidadModel.listar().map(item => ({ ...item, id: String(item.id), activa: true }));
    },
    async funcionarios(filtros = {}, opciones) {
      if (app.Cliente.servidor) return solicitar(consulta('admin/usuarios', filtros), opciones);
      const texto = String(filtros.busqueda || '').trim().toLowerCase();
      const exacto = String(filtros.usuario || '').trim().toLowerCase();
      const encontrados = usuariosDemo.filter(item => (!texto || item.usuario.includes(texto)) && (!exacto || item.usuario === exacto)
        && (filtros.estado !== 'activos' || item.activo) && (filtros.estado !== 'inactivos' || !item.activo));
      const offset = Number(filtros.offset) || 0;
      return { usuarios: encontrados.slice(offset, offset + 50).map(copia), siguiente: encontrados.length > offset + 50 ? offset + 50 : null };
    },
    async crear(datos) {
      const validados = validarCreacion(datos);
      if (app.Cliente.servidor) return solicitar('admin/usuarios', { metodo: 'POST', cuerpo: validados });
      if (usuariosDemo.some(item => item.usuario === validados.usuario)) throw Object.assign(new Error('Ya existe una cuenta con ese nombre de usuario.'), { estado: 409 });
      const municipio = (await this.municipalidades()).find(item => String(item.id) === validados.municipalidadId && item.activa);
      if (!municipio) throw new Error('Selecciona una municipalidad activa.');
      const nuevo = { id: 'demo-usuario-' + siguienteDemo++, usuario: validados.usuario, rol: 'muni', municipalidadId: validados.municipalidadId,
        municipalidad: municipio.nombre, activo: true, mfaActiva: false, creadoEn: new Date().toISOString() };
      usuariosDemo.unshift(nuevo); registrarDemo('funcionario_creado', nuevo.usuario);
      return { usuario: copia(nuevo) };
    },
    async desactivar(id) {
      if (app.Cliente.servidor) return solicitar('admin/usuarios/' + encodeURIComponent(id), { metodo: 'PATCH', cuerpo: { activo: false } });
      const usuario = usuariosDemo.find(item => item.id === id);
      if (!usuario || usuario.rol !== 'muni') throw new Error('Esta cuenta no puede desactivarse desde este panel.');
      if (usuario.activo) { usuario.activo = false; registrarDemo('funcionario_desactivado', usuario.usuario); }
      return { usuario: copia(usuario) };
    },
    async auditoria(filtros = {}, opciones) {
      if (app.Cliente.servidor) return solicitar(consulta('admin/auditoria', filtros), opciones);
      const encontrados = auditoriaDemo.filter(item => (!filtros.evento || item.evento === filtros.evento)
        && (!filtros.resultado || item.resultado === filtros.resultado) && (!filtros.usuario || item.usuario === filtros.usuario.trim().toLowerCase())
        && (!filtros.desde || diaChile(item.creadoEn) >= filtros.desde) && (!filtros.hasta || diaChile(item.creadoEn) <= filtros.hasta));
      const offset = Number(filtros.antes) || 0;
      return { eventos: encontrados.slice(offset, offset + 50).map(copia), siguiente: encontrados.length > offset + 50 ? String(offset + 50) : null };
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
