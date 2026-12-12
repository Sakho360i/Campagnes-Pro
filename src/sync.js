// Instance unique de la synchronisation Salesforce, configurée par les variables d'environnement.
const { query } = require('./db');
const { createSalesforceSync } = require('./salesforceSync');

module.exports = createSalesforceSync({
  query,
  url: process.env.SALESFORCE_BRIDGE_URL,
  key: process.env.SALESFORCE_BRIDGE_KEY,
  intervalMs: Number(process.env.SALESFORCE_SYNC_INTERVAL_MS || 30_000),
});
