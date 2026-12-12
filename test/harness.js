// Banc d'essai : l'API réelle de Campagnes Pro sur une base PostgreSQL embarquée (PGlite, en mémoire),
// avec une synchronisation Salesforce dont l'appel au pont est remplaçable.
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createSalesforceSync } = require('../src/salesforceSync');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'secret-de-test-0123456789';

async function startApp({ fetchImpl, now, url = 'https://pont.test', key = 'cle-de-test-0123456789', log = () => {} } = {}) {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  const query = async (text, params) => {
    const r = await pg.query(text, params);
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  };
  // Schéma réel de l'application (sans le compte admin ni les données de démonstration).
  const dbSource = require('fs').readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  await pg.exec(dbSource.match(/const SCHEMA = `([\s\S]*?)`;/)[1]);

  const sync = createSalesforceSync({ query, url, key, intervalMs: 0, fetchImpl, now, log });
  await sync.init();

  // Les modules de l'application reçoivent cette base et cette synchro à la place des vraies.
  for (const p of ['../src/routes/api', '../src/auth', '../src/db', '../src/sync']) delete require.cache[require.resolve(p)];
  require.cache[require.resolve('../src/db')] = { exports: { query, pool: null, migrate: async () => {} } };
  require.cache[require.resolve('../src/sync')] = { exports: sync };
  const api = require('../src/routes/api');

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api', api);
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({ id: 1, email: 'admin@test', name: 'Admin' }, process.env.JWT_SECRET);

  let ip = 0; // une adresse différente par demande publique, pour ne pas déclencher la limite de 10/heure
  async function call(method, route, body, { auth = true } = {}) {
    const r = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ip % 250}`, ...(auth ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  // Les envois déclenchés par les routes partent après la réponse : on attend qu'ils soient en file.
  const settle = () => new Promise((r) => setTimeout(r, 50));

  return { sync, query, call, settle, close: async () => { server.close(); sync.stop(); await pg.close(); } };
}

module.exports = { startApp };
