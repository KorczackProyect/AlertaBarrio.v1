'use strict';
const { createHmac, randomBytes } = require('node:crypto');

function createAdminLimit({ now = Date.now, maxEntries = 10000 } = {}) {
  const secreto = randomBytes(32), cuentas = new Map();
  let hashesActivos = 0;
  return (usuario, crear = false) => {
    const fecha = now();
    for (const [id, cupo] of cuentas) if (fecha >= cupo.fin) cuentas.delete(id);
    const id = createHmac('sha256', secreto).update(usuario).digest('hex');
    let cupo = cuentas.get(id);
    if (!cupo) {
      if (cuentas.size >= maxEntries) return { status: 503, espera: 60 };
      cupo = { fin: fecha + 60000, lecturas: 0, altas: 0 }; cuentas.set(id, cupo);
    }
    if ((crear ? cupo.altas >= 5 : cupo.lecturas >= 60)) return { status: 429, espera: Math.max(1, Math.ceil((cupo.fin - fecha) / 1000)) };
    if (crear && hashesActivos >= 2) return { status: 503, espera: 2 };
    if (crear) { cupo.altas++; hashesActivos++; } else cupo.lecturas++;
    let liberado = false;
    return { liberar() { if (crear && !liberado) { hashesActivos--; liberado = true; } } };
  };
}
module.exports = { createAdminLimit };
