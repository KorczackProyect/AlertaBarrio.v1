/* Calendario y formato del informe, compartidos por el servidor y la demostración. */
(function () {
  'use strict';

  const agrupaciones = ['semana', 'mes', 'trimestre'];
  const estados = ['nuevo', 'abierto', 'en_curso', 'cerrado', 'no_concluido'];
  const nombres = ['Nuevos', 'Abiertos', 'En curso', 'Cerrados', 'No concluidos'];
  const diaMs = 86400000;
  const calendarioChile = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const iso = fecha => fecha.toISOString().slice(0, 10);
  const aFecha = valor => new Date(valor + 'T00:00:00.000Z');
  const fechaChile = fecha => calendarioChile.format(fecha);

  function fechaValida(valor) {
    if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor) || valor < '2000-01-01' || valor > '2199-12-31') return false;
    const fecha = aFecha(valor);
    return Number.isFinite(fecha.getTime()) && iso(fecha) === valor;
  }

  function validar({ desde, hasta, agrupacion } = {}) {
    if (!agrupaciones.includes(agrupacion)) return 'Selecciona semana, mes o trimestre.';
    if (!fechaValida(desde) || !fechaValida(hasta)) return 'Indica dos fechas válidas entre los años 2000 y 2199.';
    if (desde > hasta) return 'La fecha inicial debe ser anterior o igual a la final.';
    if (aFecha(hasta) - aFecha(desde) >= 366 * diaMs) return 'Selecciona un rango de hasta 366 días, contando ambas fechas.';
    return null;
  }

  function inicial(hoy = new Date()) {
    const hasta = fechaChile(hoy);
    const fecha = aFecha(hasta);
    fecha.setUTCDate(1);
    fecha.setUTCMonth(fecha.getUTCMonth() - 2);
    return { desde: iso(fecha), hasta, agrupacion: 'mes' };
  }

  function inicioPeriodo(dia, agrupacion) {
    const fecha = aFecha(dia);
    if (agrupacion === 'semana') {
      fecha.setUTCDate(fecha.getUTCDate() - (fecha.getUTCDay() + 6) % 7);
    } else {
      fecha.setUTCDate(1);
      if (agrupacion === 'trimestre') fecha.setUTCMonth(fecha.getUTCMonth() - fecha.getUTCMonth() % 3);
    }
    return fecha;
  }

  function siguientePeriodo(inicio, agrupacion) {
    const fecha = new Date(inicio);
    if (agrupacion === 'semana') fecha.setUTCDate(fecha.getUTCDate() + 7);
    else fecha.setUTCMonth(fecha.getUTCMonth() + (agrupacion === 'mes' ? 1 : 3));
    return fecha;
  }

  function resumir(filtros, cantidades) {
    const { desde, hasta, agrupacion } = filtros;
    const totales = Object.fromEntries(estados.map(estado => [estado, 0]));
    let total = 0;
    const periodos = new Map();
    for (let inicio = inicioPeriodo(desde, agrupacion); iso(inicio) <= hasta;) {
      const siguiente = siguientePeriodo(inicio, agrupacion);
      const primerDia = iso(inicio);
      const ultimoDia = iso(new Date(siguiente.getTime() - diaMs));
      periodos.set(primerDia, {
        desde: primerDia < desde ? desde : primerDia,
        hasta: ultimoDia > hasta ? hasta : ultimoDia,
        total: 0, estados: { ...totales }
      });
      inicio = siguiente;
    }
    for (const { dia, estado, cantidad } of cantidades) {
      if (dia < desde || dia > hasta || !estados.includes(estado)) continue;
      const fila = periodos.get(iso(inicioPeriodo(dia, agrupacion)));
      fila.estados[estado] += cantidad;
      fila.total += cantidad;
      totales[estado] += cantidad;
      total += cantidad;
    }
    return { ...filtros, total, estados: totales, periodos: [...periodos.values()] };
  }

  function csv(informe) {
    const columnas = ['Agrupación', 'Desde', 'Hasta', 'Total', ...nombres];
    // Las celdas solo contienen etiquetas fijas, fechas ISO y conteos calculados.
    const filas = informe.periodos.map(fila => [informe.agrupacion, fila.desde, fila.hasta, fila.total,
      ...estados.map(estado => fila.estados[estado])]);
    return '\uFEFF' + [columnas, ...filas].map(fila => fila.join(',')).join('\r\n') + '\r\n';
  }

  const modelo = Object.freeze({ estados: Object.freeze(estados), nombres: Object.freeze(nombres), validar, inicial, resumir, csv, fechaChile });
  if (typeof module === 'object' && module.exports) module.exports = modelo;
  else (window.AlertaBarrio = window.AlertaBarrio || {}).InformeModel = modelo;
})();
