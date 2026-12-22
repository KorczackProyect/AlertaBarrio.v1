'use strict';

const { createPrivateKey, sign } = require('node:crypto');

// El origen lo fija el control local. No se toma de Host ni de datos del cliente.
function createPilotProof(origin, pem) {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1' ||
      !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/.test(origin)) {
    throw new Error('Revisa la identidad y la dirección temporal del piloto.');
  }
  return (req, res) => {
    const { reto } = req.query;
    if (typeof reto !== 'string' || !/^[a-f0-9]{64}$/.test(reto) || Object.keys(req.query).length !== 1) {
      return res.sendStatus(400);
    }
    const message = Buffer.from('alertabarrio-piloto-v1\n' + origin + '\n' + reto, 'utf8');
    res.type('text/plain').send(sign('sha256', message, key).toString('base64'));
  };
}

module.exports = { createPilotProof };
