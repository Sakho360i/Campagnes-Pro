const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./harness');
const { createSalesforceSync } = require('../src/salesforceSync');

// Faux pont : répond `answer` (statut HTTP, ou 'network'), 201 par défaut, et garde les envois.
function fakeBridge() {
  const b = { sent: [], answer: 201, async fetch(url, init) {
    b.sent.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) });
    if (b.answer === 'network') throw new Error('fetch failed');
    const ok = b.answer < 300;
    return new Response(JSON.stringify(ok ? { ok: true, id: '00Q1' } : { ok: false, code: 'X', error: 'refus', retryable: b.answer === 503 }), { status: b.answer });
  } };
  return b;
}

async function setup() {
  const bridge = fakeBridge();
  const clock = { t: 1_000_000 };
  // La synchro est déclenchée automatiquement par les routes ; on bloque le pont pendant la mise en place.
  const app = await startApp({ fetchImpl: (u, i) => bridge.fetch(u, i), now: () => clock.t });
  return { bridge, clock, app };
}
const lead = { name: 'Awa Ndiaye', company: 'Déco Maison', email: 'awa@example.com', phone: '77 000 00 01', service: 'Campagne Facebook', message: 'Bonjour' };

test('un prospect du site part vers le pont dès sa création, avec sa clé', async () => {
  const { bridge, app } = await setup();
  try {
    const r = await app.call('POST', '/api/public/leads', lead, { auth: false });
    assert.equal(r.status, 201);
    await app.settle();
    assert.equal(bridge.sent.length, 1);
    const s = bridge.sent[0];
    assert.equal(s.url, 'https://pont.test/v1/leads');
    assert.equal(s.auth, 'Bearer cle-de-test-0123456789');
    assert.equal(s.body.name, 'Awa Ndiaye');
    assert.equal(s.body.status, 'nouveau');
    assert.equal(typeof s.body.id, 'number');
    assert.equal((await app.sync.status()).pending, 0);
  } finally { await app.close(); }
});

test('un changement de statut renvoie le prospect ; un id inconnu ne met rien en file', async () => {
  const { bridge, app } = await setup();
  try {
    await app.call('POST', '/api/public/leads', lead, { auth: false });
    await app.settle();
    const id = bridge.sent[0].body.id;
    await app.call('PATCH', `/api/leads/${id}`, { status: 'contacte' });
    await app.settle();
    assert.equal(bridge.sent.length, 2);
    assert.equal(bridge.sent[1].body.status, 'contacte');
    await app.call('PATCH', '/api/leads/99999', { status: 'perdu' });
    await app.settle();
    assert.equal(bridge.sent.length, 2);
  } finally { await app.close(); }
});

test('le piège anti-robots et les demandes invalides ne partent pas', async () => {
  const { bridge, app } = await setup();
  try {
    await app.call('POST', '/api/public/leads', { ...lead, website: 'http://spam' }, { auth: false });
    await app.call('POST', '/api/public/leads', { name: 'Sans contact' }, { auth: false });
    await app.settle();
    assert.equal(bridge.sent.length, 0);
  } finally { await app.close(); }
});

test('pont injoignable : le prospect est enregistré, reste en file et repart après le délai', async () => {
  const { bridge, clock, app } = await setup();
  try {
    bridge.answer = 'network';
    const r = await app.call('POST', '/api/public/leads', lead, { auth: false });
    assert.equal(r.status, 201, 'le visiteur ne voit pas la panne');
    await app.settle();
    assert.equal((await app.query('SELECT COUNT(*)::int n FROM leads')).rows[0].n, 1);
    let st = await app.sync.status();
    assert.equal(st.pending, 1);
    assert.match(st.errors[0].last_error, /réseau/);

    bridge.answer = 201;
    assert.equal((await app.sync.flush()).sent, 0, 'pas avant le délai');
    clock.t += 30_000;
    assert.equal((await app.sync.flush()).sent, 1);
    st = await app.sync.status();
    assert.equal(st.pending, 0);
  } finally { await app.close(); }
});

test('délai croissant : 30 s, 1 min, 2 min…', async () => {
  const { bridge, clock, app } = await setup();
  try {
    bridge.answer = 503;
    await app.call('POST', '/api/public/leads', lead, { auth: false });
    await app.settle();
    clock.t += 30_000; await app.sync.flush();
    const r = (await app.query('SELECT attempts, next_attempt FROM salesforce_outbox')).rows[0];
    assert.equal(r.attempts, 2);
    assert.equal(Number(r.next_attempt), clock.t + 60_000);
  } finally { await app.close(); }
});

test('prospect refusé (400, 409) : bloqué, visible, relançable par l’admin', async () => {
  const { bridge, app } = await setup();
  try {
    bridge.answer = 409;
    await app.call('POST', '/api/public/leads', lead, { auth: false });
    await app.settle();
    const st = (await app.call('GET', '/api/salesforce')).body;
    assert.equal(st.blocked, 1);
    assert.match(st.errors[0].last_error, /^409/);

    bridge.answer = 201;
    assert.equal((await app.call('POST', '/api/salesforce/retry')).body.retried, 1);
    assert.equal((await app.sync.flush()).sent, 1);
  } finally { await app.close(); }
});

test('clé refusée par le pont (401) : réessayée, pas bloquée', async () => {
  const { bridge, app } = await setup();
  try {
    bridge.answer = 401;
    await app.call('POST', '/api/public/leads', lead, { auth: false });
    await app.settle();
    const st = await app.sync.status();
    assert.equal(st.pending, 1);
    assert.equal(st.blocked, 0);
  } finally { await app.close(); }
});

test('prospect supprimé avant l’envoi : retiré de la file sans appel', async () => {
  const { bridge, clock, app } = await setup();
  try {
    bridge.answer = 'network';
    await app.call('POST', '/api/public/leads', lead, { auth: false });
    await app.settle();
    const id = bridge.sent[0].body.id;
    await app.call('DELETE', `/api/leads/${id}`);
    bridge.sent.length = 0;
    clock.t += 60_000;
    await app.sync.flush();
    assert.equal(bridge.sent.length, 0);
    assert.equal((await app.sync.status()).pending, 0);
  } finally { await app.close(); }
});

test('un prospect modifié pendant son envoi n’est pas effacé de la file', async () => {
  const { app } = await setup();
  try {
    await app.query("INSERT INTO leads (id, name) VALUES (500, 'Moussa')");
    let reenqueued = false;
    const slow = createSalesforceSync({ query: app.query, url: 'https://pont.test', key: 'cle-de-test-0123456789', intervalMs: 0, log: () => {},
      fetchImpl: async () => { if (!reenqueued) { reenqueued = true; await slow.enqueue('lead', 500); } return new Response('{"ok":true}', { status: 201 }); } });
    await slow.enqueue('lead', 500);
    await slow.flush();
    assert.equal((await slow.status()).pending, 1);
  } finally { await app.close(); }
});

test('premier branchement : tous les prospects existants partent', async () => {
  const { bridge, app } = await setup();
  try {
    await app.query("INSERT INTO leads (name, phone) VALUES ('A', '770000001'), ('B', '770000002'), ('C', '770000003')");
    assert.equal((await app.call('POST', '/api/salesforce/sync-all')).body.queued, 3);
    assert.equal((await app.sync.flush()).sent, 3);
    assert.equal(bridge.sent.length, 3);
  } finally { await app.close(); }
});

test('les routes de suivi exigent une connexion', async () => {
  const { app } = await setup();
  try {
    assert.equal((await app.call('GET', '/api/salesforce', null, { auth: false })).status, 401);
  } finally { await app.close(); }
});

test('sans adresse de pont, la synchro est désactivée', async () => {
  const s = createSalesforceSync({ query: async () => { throw new Error('ne doit pas toucher la base'); }, url: '', key: '' });
  assert.equal(s.enabled, false);
  await s.init();
  await s.enqueue('lead', 1);
  assert.deepEqual(await s.status(), { enabled: false });
});

// ---------- marques et campagnes ----------

async function brandAndCampaign(app, extra = {}) {
  const brand = (await app.call('POST', '/api/brands', { name: 'Yotox', sector: 'Santé / Pharmacie' })).body;
  const camp = (await app.call('POST', '/api/campaigns', { brand_id: brand.id, name: 'Lancement Yotox 2027', objective: 'conversion',
    channels: ['whatsapp', 'tiktok'], budget: 350000, start_date: '2027-01-05', end_date: '2027-02-10', status: 'active', ...extra })).body;
  await app.settle();
  return { brand, camp };
}

test('une campagne part après sa marque, avec ses totaux de performances', async () => {
  const { bridge, app } = await setup();
  try {
    const { brand, camp } = await brandAndCampaign(app);
    await app.call('POST', `/api/campaigns/${camp.id}/metrics`, { date: '2027-01-06', channel: 'whatsapp', impressions: 1000, clicks: 30, conversions: 2, spend: 12000 });
    await app.call('POST', `/api/campaigns/${camp.id}/metrics`, { date: '2027-01-07', channel: 'tiktok', impressions: 500, clicks: 10, conversions: 1, spend: 3000 });
    await app.settle();
    await app.sync.flush();

    const routes = bridge.sent.map((e) => e.url.replace('https://pont.test', ''));
    assert.equal(routes[0], '/v1/marques');
    assert.ok(routes.includes('/v1/campagnes'));
    assert.equal(bridge.sent[0].body.id, brand.id);
    const last = bridge.sent.filter((e) => e.url.endsWith('/v1/campagnes')).at(-1).body;
    assert.equal(last.id, camp.id);
    assert.equal(last.brand_id, brand.id);
    assert.equal(last.channels, 'whatsapp,tiktok');
    assert.equal(last.budget, 350000);
    assert.equal(last.start_date, '2027-01-05');
    assert.deepEqual([last.impressions, last.clicks, last.conversions, last.spend], [1500, 40, 3, 15000]);
    assert.equal((await app.sync.status()).pending, 0);
  } finally { await app.close(); }
});

test('supprimer une ligne de performances renvoie les totaux à jour', async () => {
  const { bridge, app } = await setup();
  try {
    const { camp } = await brandAndCampaign(app);
    const m = (await app.call('POST', `/api/campaigns/${camp.id}/metrics`, { date: '2027-01-06', channel: 'sms', impressions: 100, clicks: 5, conversions: 1, spend: 500 })).body;
    await app.settle();
    bridge.sent.length = 0;
    await app.call('DELETE', `/api/metrics/${m.id}`);
    await app.settle();
    const c = bridge.sent.find((e) => e.url.endsWith('/v1/campagnes')).body;
    assert.deepEqual([c.impressions, c.spend], [0, 0]);
  } finally { await app.close(); }
});

test('les campagnes de démonstration ne partent jamais, même au premier branchement', async () => {
  const { bridge, app } = await setup();
  try {
    const { camp } = await brandAndCampaign(app);
    await app.query('UPDATE campaigns SET demo = true WHERE id = $1', [camp.id]);
    bridge.sent.length = 0;
    await app.call('PUT', `/api/campaigns/${camp.id}`, { brand_id: 1, name: 'Démo modifiée', status: 'active' });
    await app.settle();
    assert.equal(bridge.sent.filter((e) => e.url.endsWith('/v1/campagnes')).length, 0);

    const q = (await app.call('POST', '/api/salesforce/sync-all')).body.queued;
    assert.equal(q, 1, 'la marque seulement');
  } finally { await app.close(); }
});

test('campagne arrivée avant sa marque (422) : réessayée, pas bloquée tout de suite', async () => {
  const { bridge, app } = await setup();
  try {
    bridge.answer = 422;
    await brandAndCampaign(app);
    const st = await app.sync.status();
    assert.equal(st.blocked, 1, 'la marque refusée est bloquée');
    assert.equal(st.pending, 1, 'la campagne attend');
  } finally { await app.close(); }
});

test("la file de la première version (prospects) est reprise puis supprimée", async () => {
  const { app } = await setup();
  try {
    await app.query("INSERT INTO leads (id, name) VALUES (700, 'Ancien')");
    await app.query('CREATE TABLE salesforce_sync (lead_id INTEGER PRIMARY KEY)');
    await app.query('INSERT INTO salesforce_sync VALUES (700)');
    const again = createSalesforceSync({ query: app.query, url: 'https://pont.test', key: 'cle-de-test-0123456789', intervalMs: 0 });
    await again.init();
    const r = (await app.query("SELECT kind, ref FROM salesforce_outbox WHERE ref = 700")).rows;
    assert.deepEqual(r, [{ kind: 'lead', ref: 700 }]);
    assert.equal((await app.query("SELECT to_regclass('salesforce_sync') AS t")).rows[0].t, null);
  } finally { await app.close(); }
});
