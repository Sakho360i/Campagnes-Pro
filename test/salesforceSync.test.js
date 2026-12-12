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
    const r = (await app.query('SELECT attempts, next_attempt FROM salesforce_sync')).rows[0];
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
      fetchImpl: async () => { if (!reenqueued) { reenqueued = true; await slow.enqueue(500); } return new Response('{"ok":true}', { status: 201 }); } });
    await slow.enqueue(500);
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
  await s.enqueue(1);
  assert.deepEqual(await s.status(), { enabled: false });
});
