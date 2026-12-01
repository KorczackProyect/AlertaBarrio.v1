/* Catálogo común a las vistas municipales y al formulario móvil. */
(function (app) {
  'use strict';

  const tipos = Object.freeze([
    Object.freeze({ id: 'robo', nombre: 'Robo' }),
    Object.freeze({ id: 'asalto', nombre: 'Asalto' }),
    Object.freeze({ id: 'sospechosa', nombre: 'Actividad sospechosa' }),
    Object.freeze({ id: 'vandalismo', nombre: 'Vandalismo' }),
    Object.freeze({ id: 'vif', nombre: 'VIF — Violencia intrafamiliar' })
  ]);
  const estados = Object.freeze(['Nuevo', 'Abierto', 'En curso', 'Cerrado', 'No concluido']);

  app.IncidenciaModel = Object.freeze({
    tipos,
    estados,
    estadosEditables: Object.freeze(estados.filter(estado => estado !== 'Nuevo')),
    nombre(id) {
      return tipos.find(tipo => tipo.id === id)?.nombre || id;
    },
    existe(id) {
      return tipos.some(tipo => tipo.id === id);
    }
  });
})(window.AlertaBarrio = window.AlertaBarrio || {});
