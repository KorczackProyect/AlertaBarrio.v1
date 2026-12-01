'use strict';

const { createHmac, randomBytes } = require('node:crypto');

// El sondeo normal usa cuatro consultas por minuto. La clave efímera evita
// conservar identidades de cuentas en el mapa y nunca se escribe en la base.
function createNovedadesLimit({ now = Date.now, capacity = 60, windowMs = 60000, maxEntries = 10000 } = {}) {
  const secret = randomBytes(32), cuentas = new Map();
  return usuario => {
    const fecha = now();
    for (const [key, entrada] of cuentas) if (fecha >= entrada.fin) cuentas.delete(key);
    const key = createHmac('sha256', secret).update(usuario).digest('hex');
    let entrada = cuentas.get(key);
    if (!entrada) {
      if (cuentas.size >= maxEntries) return Math.ceil(windowMs / 1000);
      entrada = { fin: fecha + windowMs, cantidad: 0 };
      cuentas.set(key, entrada);
    }
    if (entrada.cantidad >= capacity) return Math.max(1, Math.ceil((entrada.fin - fecha) / 1000));
    entrada.cantidad++;
    return 0;
  };
}

module.exports = { createNovedadesLimit };
