/* Coordina los cuatro pasos y el envío del reporte. */
(async function (app) {
  'use strict';
  if (!await app.AccesoController.listo) return;

  let paso = 0;
  let folio = '';
  const borrador = app.BorradorModel;
  const vista = app.Vista;
  const cliente = app.Cliente;
  const evidencia = document.getElementById('evidencia');
  const direccion = document.getElementById('direccion');
  const descripcion = document.getElementById('descripcion');
  const continuar = document.getElementById('continuar');
  const volver = document.getElementById('volver');
  const reintentar = document.getElementById('reintentar-catalogo');
  let tipos = app.IncidenciaModel.tipos;
  let enviando = false;

  function inicializarBorrador() {
    borrador.reiniciar();
    if (cliente.servidor) borrador.actualizar({ tipo: '', direccion: '' });
  }

  if (cliente.servidor) {
    tipos = [];
    inicializarBorrador();
    evidencia.disabled = true;
    direccion.placeholder = 'Ej. Calle de prueba 123';
    direccion.maxLength = 300;
    descripcion.maxLength = 2000;
  }

  function guardarPaso() {
    if (paso === 1) borrador.actualizar({
      descripcion: descripcion.value,
      evidencia: cliente.servidor ? '' : Array.from(evidencia.files).map(archivo => archivo.name).join(', ')
    });
    if (paso === 2) borrador.actualizar({
      direccion: direccion.value.trim(),
      nombreOculto: document.getElementById('nombre-oculto').checked
    });
  }

  function actualizarVista() {
    vista.seleccionarTipo(borrador.obtener().tipo);
    vista.paso(paso, borrador.obtener(), folio);
  }

  async function cargarTipos() {
    continuar.disabled = true;
    reintentar.hidden = true;
    try {
      ({ tipos } = await cliente.solicitar('catalogo'));
      if (!tipos.length) throw new Error('No hay tipos disponibles para recibir reportes.');
      inicializarBorrador();
      vista.tipos(tipos);
      actualizarVista();
      document.getElementById('aviso-global').hidden = true;
      continuar.disabled = false;
    } catch (error) {
      vista.avisar(error.message, true);
      reintentar.hidden = false;
    }
  }

  reintentar.addEventListener('click', cargarTipos);
  vista.tipos(tipos);
  document.getElementById('lista-tipos').addEventListener('click', evento => {
    const boton = evento.target.closest('[data-tipo]');
    if (!boton) return;
    borrador.actualizar({ tipo: boton.dataset.tipo });
    vista.seleccionarTipo(boton.dataset.tipo);
  });
  continuar.addEventListener('click', async () => {
    if (enviando) return;
    guardarPaso();
    if (paso === 0 && !borrador.obtener().tipo) {
      vista.avisar('Selecciona un tipo de incidencia antes de continuar.', true);
      return;
    }
    if (paso === 2 && !borrador.obtener().direccion) {
      vista.avisar('Indica la dirección del incidente antes de continuar.', true);
      direccion.focus();
      return;
    }
    if (paso === 3) {
      enviando = continuar.disabled = volver.disabled = true;
      try {
        const datos = borrador.obtener();
        if (cliente.servidor) {
          const { reporte } = await cliente.solicitar('reportes', {
            metodo: 'POST', cuerpo: { tipo: datos.tipo, direccion: datos.direccion, observacion: datos.descripcion.trim() }
          });
          if (typeof reporte?.id !== 'string' || !reporte.id) throw new Error('No se recibió el folio.');
          folio = reporte.id;
        } else folio = app.ReporteModel.crear(datos).id;
      } catch (error) {
        vista.avisar(!error.estado && cliente.servidor ? 'No pudimos confirmar si se guardó el reporte de prueba. Revisa la bandeja antes de volver a enviarlo.' : error.message, true);
        return;
      } finally {
        enviando = continuar.disabled = volver.disabled = false;
      }
    }
    if (paso === 4) {
      document.getElementById('formulario-reporte').reset();
      inicializarBorrador();
      folio = '';
      paso = 0;
    } else {
      paso++;
    }
    document.getElementById('aviso-global').hidden = true;
    actualizarVista();
  });
  volver.addEventListener('click', () => {
    guardarPaso();
    paso = Math.max(0, paso - 1);
    document.getElementById('aviso-global').hidden = true;
    actualizarVista();
  });
  document.getElementById('formulario-reporte').addEventListener('submit', evento => evento.preventDefault());

  actualizarVista();
  if (cliente.servidor) await cargarTipos();
})(window.AlertaBarrio);
