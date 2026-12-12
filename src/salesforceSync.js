// Synchronisation des prospects vers Salesforce, via le pont Salesforce (dépôt salesforce-bridge).
//
// Principe « boîte d'envoi » : quand un prospect est créé ou change de statut, on note seulement son id dans
// la table salesforce_sync. Une boucle lit le prospect à jour au moment de l'envoi et le poste au pont.
// Si le pont ou Salesforce est indisponible, l'envoi est réessayé plus tard : aucun prospect n'est perdu.
//
// Désactivée tant que SALESFORCE_BRIDGE_URL et SALESFORCE_BRIDGE_KEY ne sont pas renseignées.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS salesforce_sync (
  lead_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','blocked')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt BIGINT NOT NULL DEFAULT 0,
  last_error TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;
const MAX_DELAY_MS = 6 * 3600_000;

const disabled = {
  enabled: false,
  async init() {}, async enqueue() {}, kick() {}, async enqueueAll() { return 0; }, async retryBlocked() { return 0; },
  async status() { return { enabled: false }; }, async flush() { return { sent: 0, deferred: 0, blocked: 0 }; }, stop() {},
};

/**
 * @param opts { query, url, key, intervalMs?, timeoutMs?, fetchImpl?, now?, log? }
 *   query: (text, params) => Promise<{ rows, rowCount }>  (pool.query de pg)
 */
function createSalesforceSync(opts = {}) {
  if (!opts.url || !opts.key) return disabled;
  const { query } = opts;
  const url = opts.url.replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl || fetch;
  const now = opts.now || (() => Date.now());
  const log = opts.log || ((o) => console.log(JSON.stringify({ salesforce_sync: o })));
  let timer = null;
  let running = false;

  async function init() {
    await query(SCHEMA);
    if (opts.intervalMs !== 0) {
      timer = setInterval(() => { flush().catch((e) => log({ error: e.message })); }, opts.intervalMs || 30_000);
      timer.unref();
    }
  }

  /** Met un prospect en file. Ne lève jamais d'erreur : un souci de synchro ne doit pas faire échouer la demande. */
  async function enqueue(leadId) {
    if (!Number.isInteger(leadId)) return;
    try {
      await query(`INSERT INTO salesforce_sync (lead_id) VALUES ($1)
        ON CONFLICT (lead_id) DO UPDATE SET status = 'pending', attempts = 0, next_attempt = 0, last_error = NULL,
          version = salesforce_sync.version + 1, updated_at = now()`, [leadId]);
    } catch (e) {
      log({ lead: leadId, error: `mise en file impossible : ${e.message}` });
    }
  }

  /** Lance un envoi tout de suite, sans attendre la boucle (le prospect arrive dans Salesforce en quelques secondes). */
  function kick() {
    flush().catch((e) => log({ error: e.message }));
  }

  async function enqueueAll() {
    const r = await query(`INSERT INTO salesforce_sync (lead_id) SELECT id FROM leads
      ON CONFLICT (lead_id) DO UPDATE SET status = 'pending', attempts = 0, next_attempt = 0, last_error = NULL,
        version = salesforce_sync.version + 1, updated_at = now()`);
    return r.rowCount;
  }

  async function retryBlocked() {
    const r = await query(`UPDATE salesforce_sync SET status = 'pending', attempts = 0, next_attempt = 0,
      version = version + 1, updated_at = now() WHERE status = 'blocked'`);
    return r.rowCount;
  }

  async function status() {
    const counts = (await query(`SELECT status, COUNT(*)::int AS n FROM salesforce_sync GROUP BY status`)).rows;
    const n = (s) => counts.find((c) => c.status === s)?.n || 0;
    const errors = (await query(`SELECT lead_id, status, attempts, last_error, updated_at FROM salesforce_sync
      WHERE last_error IS NOT NULL ORDER BY updated_at DESC LIMIT 20`)).rows;
    return { enabled: true, pending: n('pending'), blocked: n('blocked'), errors };
  }

  async function flush(limit = 50) {
    const tally = { sent: 0, deferred: 0, blocked: 0 };
    if (running) return tally;
    running = true;
    try {
      const due = (await query(`SELECT s.lead_id, s.attempts, s.version,
          l.id, l.name, l.company, l.email, l.phone, l.service, l.message, l.status
        FROM salesforce_sync s LEFT JOIN leads l ON l.id = s.lead_id
        WHERE s.status = 'pending' AND s.next_attempt <= $1 ORDER BY s.updated_at LIMIT $2`, [now(), limit])).rows;

      for (const row of due) {
        // `version` change à chaque remise en file : si le prospect a changé pendant l'envoi, la nouvelle
        // version n'est ni effacée ni bloquée, elle repartira au passage suivant.
        const where = 'lead_id = $1 AND version = $2';
        if (row.id == null) { // prospect supprimé entre-temps
          await query(`DELETE FROM salesforce_sync WHERE ${where}`, [row.lead_id, row.version]);
          continue;
        }
        const body = { id: row.id, name: row.name, company: row.company, email: row.email, phone: row.phone,
          service: row.service, message: row.message, status: row.status };
        let code = 0, out = {};
        try {
          const r = await fetchImpl(`${url}/v1/leads`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(opts.timeoutMs || 90_000),
          });
          code = r.status;
          out = await r.json().catch(() => ({}));
        } catch (e) {
          out = { error: `pont injoignable : ${e.message}` };
        }

        if (code === 200 || code === 201) {
          await query(`DELETE FROM salesforce_sync WHERE ${where}`, [row.lead_id, row.version]);
          tally.sent++;
          continue;
        }
        const attempts = row.attempts + 1;
        const error = `${code || 'réseau'} ${out.code || ''} ${out.error || ''}`.replace(/\s+/g, ' ').trim().slice(0, 300);
        // Réessayer : réseau, pont ou Salesforce indisponible, ou clé refusée (corrigeable sans toucher aux données).
        const retry = code === 0 || code >= 500 || code === 401 || code === 403 || out.retryable === true;
        if (retry) {
          const next = now() + Math.min(30_000 * 2 ** (attempts - 1), MAX_DELAY_MS);
          await query(`UPDATE salesforce_sync SET attempts = $3, next_attempt = $4, last_error = $5 WHERE ${where}`,
            [row.lead_id, row.version, attempts, next, error]);
          tally.deferred++;
        } else {
          await query(`UPDATE salesforce_sync SET status = 'blocked', attempts = $3, last_error = $4 WHERE ${where}`,
            [row.lead_id, row.version, attempts, error]);
          tally.blocked++;
        }
        log({ lead: row.lead_id, http: code || 'réseau', code: out.code || null, retry });
      }
    } finally {
      running = false;
    }
    return tally;
  }

  return { enabled: true, init, enqueue, kick, enqueueAll, retryBlocked, status, flush, stop: () => clearInterval(timer) };
}

module.exports = { createSalesforceSync };
