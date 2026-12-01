/* Coordina el resumen y su descarga sin modificar la bandeja de casos. */
(async function (app) {
  'use strict';
  if (!await app.AccesoController.listo) return;

  const modelo = app.InformeModel;
  const cliente = app.Cliente;
  const formulario = document.getElementById('filtros-informe');
  const exportar = document.getElementById('exportar-informe');
  const estado = document.getElementById('estado-informe');
  const resultado = document.getElementById('resultado-informe');
  const plantilla = document.getElementById('fila-informe');
  const cuerpo = document.getElementById('filas-informe');
  const grupos = { semana: 'semanal', mes: 'mensual', trimestre: 'trimestral' };
  const numeros = new Intl.NumberFormat('es-CL');
  let aplicado = null;
  let consulta;
  let descarga;

  const filtrosActuales = () => Object.fromEntries(new FormData(formulario));
  const iguales = (a, b) => a && b && ['desde', 'hasta', 'agrupacion'].every(campo => a[campo] === b[campo]);
  const disponible = () => { exportar.disabled = Boolean(consulta || descarga) || !iguales(aplicado, filtrosActuales()); };
  const fecha = dia => dia.split('-').reverse().join('/');

  function avisar(texto, error = false) {
    estado.textContent = texto;
    estado.dataset.error = String(error);
  }

  function mostrar(informe) {
    const valores = fila => [fila.total, ...modelo.estados.map(codigo => fila.estados[codigo])];
    cuerpo.replaceChildren(...informe.periodos.map(fila => {
      const nodo = plantilla.content.firstElementChild.cloneNode(true);
      const inicio = fecha(fila.desde), fin = fecha(fila.hasta);
      nodo.cells[0].textContent = inicio === fin ? inicio : inicio + ' al ' + fin;
      valores(fila).forEach((valor, indice) => { nodo.cells[indice + 1].textContent = numeros.format(valor); });
      return nodo;
    }));
    const celdas = resultado.querySelector('tfoot tr').cells;
    valores(informe).forEach((valor, indice) => { celdas[indice + 1].textContent = numeros.format(valor); });
    resultado.hidden = false;
    avisar(informe.total ? `Informe ${grupos[informe.agrupacion]} del ${fecha(informe.desde)} al ${fecha(informe.hasta)}.`
      : `Sin reportes del ${fecha(informe.desde)} al ${fecha(informe.hasta)}.`);
  }

  function informeDemo(filtros) {
    return modelo.resumir(filtros, app.ReporteModel.listar().map(reporte => ({
      dia: modelo.fechaChile(new Date(reporte.recibidoEn)),
      estado: reporte.estado.toLowerCase().replaceAll(' ', '_'), cantidad: 1
    })));
  }

  async function generar() {
    const filtros = filtrosActuales();
    const error = modelo.validar(filtros);
    if (error) { avisar(error, true); return; }
    consulta?.abort();
    const control = new AbortController();
    consulta = control;
    disponible();
    resultado.setAttribute('aria-busy', 'true');
    avisar('Generando informe…');
    try {
      const informe = cliente.servidor
        ? (await cliente.solicitar('reportes/informes?' + new URLSearchParams(filtros), { signal: control.signal })).informe
        : informeDemo(filtros);
      if (consulta !== control) return;
      mostrar(informe);
      aplicado = filtros;
    } catch (error) {
      if (consulta === control) avisar(error.message || 'No se pudo generar el informe.', true);
    } finally {
      if (consulta === control) { consulta = null; resultado.setAttribute('aria-busy', 'false'); disponible(); }
    }
  }

  exportar.addEventListener('click', async () => {
    if (exportar.disabled) return;
    const filtros = aplicado;
    const control = new AbortController();
    descarga = control;
    disponible();
    avisar('Preparando el CSV…');
    try {
      const archivo = cliente.servidor
        ? await cliente.solicitar('reportes/informes.csv?' + new URLSearchParams(filtros), { formato: 'csv', signal: control.signal })
        : new Blob([modelo.csv(informeDemo(filtros))], { type: 'text/csv;charset=utf-8' });
      if (descarga !== control) return;
      const url = URL.createObjectURL(archivo);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `${cliente.demo ? 'demo-' : ''}alertabarrio-${filtros.agrupacion}-${filtros.desde}-${filtros.hasta}.csv`;
      document.body.append(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      avisar('CSV preparado para descargar.');
    } catch (error) {
      if (descarga === control) avisar(error.message || 'No se pudo descargar el CSV.', true);
    } finally {
      if (descarga === control) { descarga = null; disponible(); }
    }
  });

  const cancelar = () => {
    consulta?.abort();
    descarga?.abort();
    consulta = descarga = null;
    resultado.setAttribute('aria-busy', 'false');
    disponible();
  };
  formulario.addEventListener('input', () => {
    cancelar();
    avisar(iguales(aplicado, filtrosActuales()) ? 'El informe mostrado corresponde a estas fechas.' : 'Genera el informe para aplicar estas fechas y agrupación.');
  });
  formulario.addEventListener('submit', evento => { evento.preventDefault(); generar(); });
  window.addEventListener('pagehide', cancelar);
  Object.entries(modelo.inicial()).forEach(([campo, valor]) => { formulario.elements[campo].value = valor; });
  generar();
})(window.AlertaBarrio);
