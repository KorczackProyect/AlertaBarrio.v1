/* Datos de demostración en memoria, separados de los datos del servidor. */
(function (app) {
  'use strict';

  let siguienteFolio = 1043;
  const sectores = ['Centro', 'Norte', 'Sur'].map((nombre, indice) => ({ id: 'demo-' + indice, nombre, activo: true }));
  const reportes = [
    {
      id: 'AB-1042', tipo: 'robo', sector: 'Centro', direccion: 'Av. Central 420',
      fechaTexto: 'Hace 8 min', prioridad: 'Alta', estado: 'Nuevo', nota: '',
      descripcion: 'Se informa el robo de una bicicleta frente a un local.',
      evidencia: 'Fotografía de ejemplo', nombreOculto: true
    },
    {
      id: 'AB-1041', tipo: 'vandalismo', sector: 'Norte', direccion: 'Plaza Los Aromos',
      fechaTexto: 'Hace 24 min', prioridad: 'Media', estado: 'Abierto', nota: '',
      descripcion: 'Reporte ciudadano de daños en mobiliario de la plaza.',
      evidencia: 'Sin evidencia adjunta', nombreOculto: true
    },
    {
      id: 'AB-1040', tipo: 'sospechosa', sector: 'Sur', direccion: 'Pasaje Las Flores',
      fechaTexto: 'Hace 36 min', prioridad: 'Por evaluar', estado: 'En curso', nota: '',
      descripcion: 'Antecedentes enviados al equipo municipal para su revisión.',
      evidencia: 'Sin evidencia adjunta', nombreOculto: true
    },
    {
      id: 'AB-1039', tipo: 'vif', sector: 'Por confirmar', direccion: 'Referencia de ejemplo',
      fechaTexto: 'Hace 50 min', prioridad: 'Alta', estado: 'No concluido', nota: '',
      descripcion: 'Caso ficticio de VIF con antecedentes pendientes de revisión municipal.',
      evidencia: 'Sin evidencia adjunta', nombreOculto: true
    }
  ];

  const fechaChile = new Intl.DateTimeFormat('es-CL', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago'
  });
  const evento = (accion, actor, fecha, anterior = null, nuevo = null) => ({
    accion, actor, fecha: fecha.toISOString(), fechaTexto: fechaChile.format(fecha),
    estadoAnterior: anterior, estadoNuevo: nuevo
  });
  reportes.forEach((reporte, indice) => {
    const fecha = new Date(Date.now() - [8, 24, 36, 50][indice] * 60000);
    reporte.recibidoEn = fecha.toISOString();
    reporte.sectorId = sectores.find(sector => sector.nombre === reporte.sector)?.id ?? null;
    reporte.historial = [evento('recibido', 'envio_anonimo', fecha, null, 'Nuevo')];
    if (reporte.estado !== 'Nuevo') {
      reporte.historial.push(evento('cambio_estado', 'testmuni', new Date(fecha.getTime() + 120000), 'Nuevo', reporte.estado));
    }
    reporte.notas = [];
  });

  const normalizar = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const copiar = reporte => reporte ? {
    ...reporte, historial: reporte.historial.map(item => ({ ...item })), notas: reporte.notas.map(item => ({ ...item }))
  } : null;

  app.ReporteModel = Object.freeze({
    sectores() { return sectores.map(sector => ({ ...sector })); },
    listar({ tipo = '', estado = '', busqueda = '', sector = '', orden = '' } = {}) {
      const texto = normalizar(busqueda);
      const encontrados = reportes.filter(reporte =>
        (!tipo || reporte.tipo === tipo) &&
        (!estado || reporte.estado === estado) &&
        (!sector || (sector === 'sin-sector' ? reporte.sectorId === null : reporte.sectorId === sector)) &&
        normalizar([reporte.id, app.IncidenciaModel.nombre(reporte.tipo), reporte.sector, reporte.direccion].join(' ')).includes(texto)
      );
      if (orden === 'nuevos-antiguos') encontrados.sort((a, b) => {
        const aNuevo = a.estado === 'Nuevo', bNuevo = b.estado === 'Nuevo';
        if (aNuevo !== bNuevo) return aNuevo ? -1 : 1;
        const diferencia = a.recibidoEn.localeCompare(b.recibidoEn);
        return (aNuevo ? diferencia : -diferencia) || b.id.localeCompare(a.id);
      });
      return encontrados.map(copiar);
    },
    obtener(id) {
      return copiar(reportes.find(reporte => reporte.id === id));
    },
    actualizar(id, { estado, nota, sectorId, motivo = '', actor = 'Usuario de demostración' }) {
      const reporte = reportes.find(item => item.id === id);
      if (!reporte) throw new Error('El reporte no existe.');
      if (!app.IncidenciaModel.estados.includes(estado) ||
          (estado !== reporte.estado && !app.IncidenciaModel.estadosEditables.includes(estado))) {
        throw new Error('Selecciona un estado válido.');
      }
      const cambioEstado = estado !== reporte.estado;
      const nuevoNoConcluido = cambioEstado && estado === 'No concluido';
      if (nuevoNoConcluido && (!motivo.trim() || motivo.length > 200 || /[\x00-\x1f\x7f]/.test(motivo))) {
        throw new Error('Escribe por qué el caso queda No concluido en una sola línea de hasta 200 caracteres.');
      }
      const cambioSector = sectorId !== undefined && sectorId !== reporte.sectorId;
      const sectorElegido = sectores.find(sector => sector.id === sectorId);
      if (cambioSector && sectorId !== null && !sectorElegido) throw new Error('Selecciona un sector válido.');
      const fecha = new Date();
      if (cambioEstado) {
        const registro = evento('cambio_estado', actor, fecha, reporte.estado, estado);
        if (nuevoNoConcluido) registro.motivo = motivo.trim();
        reporte.historial.push(registro);
        reporte.estado = estado;
      }
      if (cambioSector) {
        const nombre = sectorElegido?.nombre || 'Por confirmar';
        reporte.historial.push({ ...evento('sector_cambiado', actor, fecha), detalle: reporte.sector + ' → ' + nombre });
        reporte.sector = nombre;
        reporte.sectorId = sectorId;
      }
      const nuevaNota = String(nota || '').trim();
      if (nuevaNota) {
        reporte.nota = nuevaNota;
        reporte.notas.unshift({ texto: nuevaNota, actor, fecha: fecha.toISOString(), fechaTexto: fechaChile.format(fecha) });
        reporte.historial.push(evento('nota_agregada', actor, fecha));
      }
      return copiar(reporte);
    },
    crear(datos) {
      if (!app.IncidenciaModel.existe(datos.tipo)) throw new Error('Selecciona un tipo de incidencia válido.');
      if (!String(datos.direccion || '').trim()) throw new Error('Indica la dirección del incidente.');
      const fecha = new Date();
      const reporte = {
        id: 'AB-' + siguienteFolio++, tipo: datos.tipo, sector: 'Por confirmar', sectorId: null,
        direccion: String(datos.direccion).trim(), descripcion: String(datos.descripcion || '').trim(),
        evidencia: String(datos.evidencia || 'Sin evidencia adjunta'), nombreOculto: Boolean(datos.nombreOculto),
        fechaTexto: 'Ahora', recibidoEn: fecha.toISOString(), prioridad: 'Por evaluar', estado: 'Nuevo', nota: '',
        historial: [evento('recibido', 'envio_anonimo', fecha, null, 'Nuevo')], notas: []
      };
      reportes.unshift(reporte);
      return copiar(reporte);
    },
    resumen() {
      const sectores = {};
      const porEstado = Object.fromEntries(app.IncidenciaModel.estados.map(estado => [estado, 0]));
      reportes.forEach(reporte => { sectores[reporte.sector] = (sectores[reporte.sector] || 0) + 1; });
      reportes.forEach(reporte => { porEstado[reporte.estado]++; });
      return {
        total: reportes.length,
        pendientes: porEstado.Nuevo + porEstado.Abierto + porEstado['En curso'],
        porEstado, sectores
      };
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
