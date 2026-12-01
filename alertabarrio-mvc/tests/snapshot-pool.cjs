'use strict';
// Adapta los dobles de consulta al contrato transaccional del listado.
module.exports = function snapshotPool(pool) {
  if (pool.connect) return pool;
  return { ...pool, async connect() {
    return { query(sql, params) {
      return /^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)/.test(sql)
        ? Promise.resolve({ rows: [] }) : pool.query(sql, params);
    }, release() {} };
  } };
};
