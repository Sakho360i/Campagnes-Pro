// Synchronisation vers Salesforce, via le pont Salesforce (dépôt salesforce-bridge).
//
// Principe « boîte d'envoi » : quand une marque, une campagne ou un prospect change, on note seulement
// (type, id) dans la table salesforce_outbox. Une boucle relit la donnée à jour au moment de l'envoi et la
// poste au pont. Si le pont ou Salesforce est indisponible, l'envoi est réessayé plus tard : rien n'est perdu.
//
// Ce qui part : les marques (compte « Marque cliente »), les campagnes avec leurs totaux de performances
// (hors campagnes de démonstration) et les prospects du site.
// Désactivée tant que SALESFORCE_BRIDGE_URL et SALESFORCE_BRIDGE_KEY ne sont pas renseignées.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS salesforce_outbox (
  kind TEXT NOT NULL,
  ref INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','blocked')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt BIGINT NOT NULL DEFAULT 0,
  last_error TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);
`;
const MAX_DELAY_MS = 6 * 3600_000;
// Une campagne refusée faute de marque dans Salesforce (422) est réessayée quelques fois : la marque est
// peut-être encore dans la file.
const PARENT_MISSING_RETRIES = 5;

// Les parents partent avant les enfants : une campagne a besoin de sa marque.
const KINDS = {
  brand: {
    order: 1, route: '/v1/marques',
    load: 'SELECT id, name, sector, website, description FROM brands WHERE id = $1',
  },
  campaign: {
    order: 2, route: '/v1/campagnes',
    load: `SELECT c.id, c.brand_id, c.name, c.objective, c.channels, c.target_audience, c.budget::float AS budget,
        to_char(c.start_date, 'YYYY-MM-DD') AS start_date, to_char(c.end_date, 'YYYY-MM-DD') AS end_date,
        c.status, c.notes, c.demo,
        COALESCE(SUM(m.impressions), 0)::int AS impressions, COALESCE(SUM(m.clicks), 0)::int AS clicks,
        COALESCE(SUM(m.conversions), 0)::int AS conversions, COALESCE(SUM(m.spend), 0)::float AS spend
      FROM campaigns c LEFT JOIN metrics m ON m.campaign_id = c.id WHERE c.id = $1 GROUP BY c.id`,
    skip: (row) => row.demo === true,
  },
  lead: {
    order: 3, route: '/v1/leads',
    load: 'SELECT id, name, company, email, phone, service, message, status FROM leads WHERE id = $1',
  },
};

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
    // File de la première version (prospects seulement) : reprise puis suppression.
    const old = await query("SELECT to_regclass('salesforce_sync') AS t");
    if (old.rows[0]?.t) {
      await query(`INSERT INTO salesforce_outbox (kind, ref) SELECT 'lead', lead_id FROM salesforce_sync ON CONFLICT DO NOTHING`);
      await query('DROP TABLE salesforce_sync');
    }
    if (opts.intervalMs !== 0) {
      timer = setInterval(() => { flush().catch((e) => log({ error: e.message })); }, opts.intervalMs || 30_000);
      timer.unref();
    }
  }

  const UPSERT = `ON CONFLICT (kind, ref) DO UPDATE SET status = 'pending', attempts = 0, next_attempt = 0, last_error = NULL,
    version = salesforce_outbox.version + 1, updated_at = now()`;

  /** Met en file (type, id). Ne lève jamais d'erreur : un souci de synchro ne doit pas faire échouer la demande. */
  async function enqueue(kind, ref) {
    if (!KINDS[kind] || !Number.isInteger(ref)) return;
    try {
      await query(`INSERT INTO salesforce_outbox (kind, ref) VALUES ($1, $2) ${UPSERT}`, [kind, ref]);
    } catch (e) {
      log({ kind, ref, error: `mise en file impossible : ${e.message}` });
    }
  }

  /** Lance un envoi tout de suite, sans attendre la boucle. */
  function kick() {
    flush().catch((e) => log({ error: e.message }));
  }

  /** Premier branchement : met en file toutes les marques, campagnes (hors démo) et prospects. */
  async function enqueueAll() {
    const r = await query(`INSERT INTO salesforce_outbox (kind, ref)
      SELECT 'brand', id FROM brands
      UNION ALL SELECT 'campaign', id FROM campaigns WHERE NOT demo
      UNION ALL SELECT 'lead', id FROM leads
      ${UPSERT}`);
    return r.rowCount;
  }

  async function retryBlocked() {
    const r = await query(`UPDATE salesforce_outbox SET status = 'pending', attempts = 0, next_attempt = 0,
      version = version + 1, updated_at = now() WHERE status = 'blocked'`);
    return r.rowCount;
  }

  async function status() {
    const counts = (await query('SELECT status, COUNT(*)::int AS n FROM salesforce_outbox GROUP BY status')).rows;
    const n = (s) => counts.find((c) => c.status === s)?.n || 0;
    const errors = (await query(`SELECT kind, ref, status, attempts, last_error, updated_at FROM salesforce_outbox
      WHERE last_error IS NOT NULL ORDER BY updated_at DESC LIMIT 20`)).rows;
    return { enabled: true, pending: n('pending'), blocked: n('blocked'), errors };
  }

  async function flush(limit = 50) {
    const tally = { sent: 0, deferred: 0, blocked: 0 };
    if (running) return tally;
    running = true;
    try {
      const due = (await query(`SELECT kind, ref, attempts, version, updated_at FROM salesforce_outbox
        WHERE status = 'pending' AND next_attempt <= $1`, [now()])).rows
        .filter((e) => KINDS[e.kind])
        .sort((a, b) => KINDS[a.kind].order - KINDS[b.kind].order || new Date(a.updated_at) - new Date(b.updated_at))
        .slice(0, limit);

      for (const e of due) {
        // `version` change à chaque remise en file : si la donnée a changé pendant l'envoi, la nouvelle
        // version n'est ni effacée ni bloquée, elle repartira au passage suivant.
        const where = 'kind = $1 AND ref = $2 AND version = $3';
        const key = [e.kind, e.ref, e.version];
        const kind = KINDS[e.kind];
        const row = (await query(kind.load, [e.ref])).rows[0];
        if (!row || kind.skip?.(row)) { // supprimée entre-temps, ou donnée de démonstration
          await query(`DELETE FROM salesforce_outbox WHERE ${where}`, key);
          continue;
        }
        let code = 0, out = {};
        try {
          const r = await fetchImpl(`${url}${kind.route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
            body: JSON.stringify(row),
            signal: AbortSignal.timeout(opts.timeoutMs || 90_000),
          });
          code = r.status;
          out = await r.json().catch(() => ({}));
        } catch (err) {
          out = { error: `pont injoignable : ${err.message}` };
        }

        if (code === 200 || code === 201) {
          await query(`DELETE FROM salesforce_outbox WHERE ${where}`, key);
          tally.sent++;
          continue;
        }
        const attempts = e.attempts + 1;
        const error = `${code || 'réseau'} ${out.code || ''} ${out.error || ''}`.replace(/\s+/g, ' ').trim().slice(0, 300);
        // Réessayer : réseau, pont ou Salesforce indisponible, clé refusée (corrigeable sans toucher aux données),
        // ou campagne arrivée avant sa marque.
        const retry = code === 0 || code >= 500 || code === 401 || code === 403 || out.retryable === true
          || (code === 422 && e.kind === 'campaign' && attempts < PARENT_MISSING_RETRIES);
        if (retry) {
          const next = now() + Math.min(30_000 * 2 ** (attempts - 1), MAX_DELAY_MS);
          await query(`UPDATE salesforce_outbox SET attempts = $4, next_attempt = $5, last_error = $6 WHERE ${where}`,
            [...key, attempts, next, error]);
          tally.deferred++;
        } else {
          await query(`UPDATE salesforce_outbox SET status = 'blocked', attempts = $4, last_error = $5 WHERE ${where}`,
            [...key, attempts, error]);
          tally.blocked++;
        }
        log({ kind: e.kind, ref: e.ref, http: code || 'réseau', code: out.code || null, retry });
      }
    } finally {
      running = false;
    }
    return tally;
  }

  return { enabled: true, init, enqueue, kick, enqueueAll, retryBlocked, status, flush, stop: () => clearInterval(timer) };
}

module.exports = { createSalesforceSync };
