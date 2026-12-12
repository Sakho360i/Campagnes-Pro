const express = require('express');
const rateLimit = require('express-rate-limit');
const { query } = require('../db');
const { login, changePassword, requireAuth } = require('../auth');
const { generate } = require('../contentGenerator');
const salesforce = require('../sync');
// Met des données en file pour Salesforce après la réponse (sans effet si la synchro est désactivée).
const toSalesforce = (...items) => {
  if (!salesforce.enabled) return;
  Promise.all(items.filter(([, id]) => Number.isInteger(id)).map(([kind, id]) => salesforce.enqueue(kind, id)))
    .then(() => salesforce.kick());
};

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const STATUSES = ['brouillon', 'planifiee', 'active', 'en_pause', 'terminee'];
const OBJECTIVES = ['notoriete', 'conversion', 'vente', 'engagement', 'fidelisation'];
const CHANNELS = ['facebook', 'instagram', 'whatsapp', 'tiktok', 'sms', 'email', 'google', 'affichage'];

const toInt = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
const toNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const toDate = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const str = (v, max = 500) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);

// ---------- Public ----------
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives, réessayez dans 15 minutes.' } });
const leadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de demandes, réessayez plus tard.' } });

router.post('/auth/login', loginLimiter, wrap(login));

router.post('/public/leads', leadLimiter, wrap(async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // champ piège anti-robots
  const name = str(b.name, 120);
  if (!name || (!str(b.email) && !str(b.phone))) {
    return res.status(400).json({ error: 'Merci d’indiquer votre nom et un e-mail ou un téléphone.' });
  }
  const { rows } = await query('INSERT INTO leads (name, company, email, phone, service, message) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [name, str(b.company, 120), str(b.email, 160), str(b.phone, 40), str(b.service, 80), str(b.message, 2000)]);
  res.status(201).json({ ok: true });
  toSalesforce(['lead', rows[0].id]);
}));

router.get('/public/brands', wrap(async (req, res) => {
  const { rows } = await query('SELECT name, sector, color FROM brands ORDER BY name');
  res.json(rows);
}));

// ---------- Privé ----------
router.use(requireAuth);

router.get('/auth/me', (req, res) => res.json({ user: req.user }));
router.post('/auth/password', wrap(changePassword));

router.get('/meta', (req, res) => res.json({ statuses: STATUSES, objectives: OBJECTIVES, channels: CHANNELS }));

// Marques
router.get('/brands', wrap(async (req, res) => {
  const { rows } = await query(`
    SELECT b.*, COUNT(c.id)::int AS campaigns_count,
      COALESCE(SUM(c.budget),0)::float AS total_budget
    FROM brands b LEFT JOIN campaigns c ON c.brand_id=b.id
    GROUP BY b.id ORDER BY b.name`);
  res.json(rows);
}));
router.post('/brands', wrap(async (req, res) => {
  const b = req.body || {};
  if (!str(b.name)) return res.status(400).json({ error: 'Le nom de la marque est requis.' });
  const { rows } = await query(
    'INSERT INTO brands (name, sector, color, description, website) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [str(b.name, 120), str(b.sector, 120), /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#1f6feb', str(b.description, 1000), str(b.website, 300)]);
  res.status(201).json(rows[0]);
  toSalesforce(['brand', rows[0].id]);
}));
router.put('/brands/:id', wrap(async (req, res) => {
  const b = req.body || {};
  if (!str(b.name)) return res.status(400).json({ error: 'Le nom de la marque est requis.' });
  const { rows } = await query(
    'UPDATE brands SET name=$1, sector=$2, color=$3, description=$4, website=$5 WHERE id=$6 RETURNING *',
    [str(b.name, 120), str(b.sector, 120), /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#1f6feb', str(b.description, 1000), str(b.website, 300), toInt(req.params.id)]);
  if (!rows[0]) return res.status(404).json({ error: 'Marque introuvable.' });
  res.json(rows[0]);
  toSalesforce(['brand', rows[0].id]);
}));
router.delete('/brands/:id', wrap(async (req, res) => {
  await query('DELETE FROM brands WHERE id=$1', [toInt(req.params.id)]);
  res.json({ ok: true });
}));

// Campagnes
function campaignFields(b) {
  const channels = (Array.isArray(b.channels) ? b.channels : String(b.channels || '').split(','))
    .map((c) => String(c).trim()).filter((c) => CHANNELS.includes(c));
  return [
    toInt(b.brand_id), str(b.name, 160),
    OBJECTIVES.includes(b.objective) ? b.objective : 'notoriete',
    channels.join(','), str(b.target_audience, 500), toNum(b.budget),
    toDate(b.start_date), toDate(b.end_date),
    STATUSES.includes(b.status) ? b.status : 'brouillon', str(b.notes, 4000),
  ];
}
const CAMPAIGN_SELECT = `
  SELECT c.*, c.budget::float AS budget, to_char(c.start_date,'YYYY-MM-DD') AS start_date, to_char(c.end_date,'YYYY-MM-DD') AS end_date,
    b.name AS brand_name, b.color AS brand_color,
    COALESCE(m.spend,0)::float AS spend, COALESCE(m.impressions,0)::int AS impressions,
    COALESCE(m.clicks,0)::int AS clicks, COALESCE(m.conversions,0)::int AS conversions
  FROM campaigns c JOIN brands b ON b.id=c.brand_id
  LEFT JOIN (SELECT campaign_id, SUM(spend) spend, SUM(impressions) impressions, SUM(clicks) clicks, SUM(conversions) conversions
             FROM metrics GROUP BY campaign_id) m ON m.campaign_id=c.id`;

router.get('/campaigns', wrap(async (req, res) => {
  const where = []; const params = [];
  if (toInt(req.query.brand_id)) { params.push(toInt(req.query.brand_id)); where.push(`c.brand_id=$${params.length}`); }
  if (STATUSES.includes(req.query.status)) { params.push(req.query.status); where.push(`c.status=$${params.length}`); }
  const { rows } = await query(`${CAMPAIGN_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.start_date NULLS LAST, c.id`, params);
  res.json(rows);
}));
router.get('/campaigns/:id', wrap(async (req, res) => {
  const { rows } = await query(`${CAMPAIGN_SELECT} WHERE c.id=$1`, [toInt(req.params.id)]);
  if (!rows[0]) return res.status(404).json({ error: 'Campagne introuvable.' });
  res.json(rows[0]);
}));
router.post('/campaigns', wrap(async (req, res) => {
  const f = campaignFields(req.body || {});
  if (!f[0] || !f[1]) return res.status(400).json({ error: 'Marque et nom de campagne requis.' });
  if (f[6] && f[7] && f[7] < f[6]) return res.status(400).json({ error: 'La date de fin doit suivre la date de début.' });
  const { rows } = await query(
    `INSERT INTO campaigns (brand_id, name, objective, channels, target_audience, budget, start_date, end_date, status, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, f);
  res.status(201).json(rows[0]);
  toSalesforce(['brand', f[0]], ['campaign', rows[0].id]);
}));
router.put('/campaigns/:id', wrap(async (req, res) => {
  const f = campaignFields(req.body || {});
  if (!f[0] || !f[1]) return res.status(400).json({ error: 'Marque et nom de campagne requis.' });
  if (f[6] && f[7] && f[7] < f[6]) return res.status(400).json({ error: 'La date de fin doit suivre la date de début.' });
  const { rowCount } = await query(
    `UPDATE campaigns SET brand_id=$1, name=$2, objective=$3, channels=$4, target_audience=$5, budget=$6,
     start_date=$7, end_date=$8, status=$9, notes=$10 WHERE id=$11`, [...f, toInt(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'Campagne introuvable.' });
  res.json({ ok: true });
  toSalesforce(['brand', f[0]], ['campaign', toInt(req.params.id)]);
}));
router.delete('/campaigns/:id', wrap(async (req, res) => {
  await query('DELETE FROM campaigns WHERE id=$1', [toInt(req.params.id)]);
  res.json({ ok: true });
}));

// Performances
router.get('/campaigns/:id/metrics', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT id, to_char(date,'YYYY-MM-DD') AS date, channel, impressions, clicks, conversions, spend::float AS spend
     FROM metrics WHERE campaign_id=$1 ORDER BY date DESC, channel`, [toInt(req.params.id)]);
  res.json(rows);
}));
router.post('/campaigns/:id/metrics', wrap(async (req, res) => {
  const b = req.body || {};
  const date = toDate(b.date);
  if (!date || !CHANNELS.includes(b.channel)) return res.status(400).json({ error: 'Date et canal valides requis.' });
  const vals = [b.impressions, b.clicks, b.conversions].map((v) => Math.max(0, toInt(v) || 0));
  const { rows } = await query(
    `INSERT INTO metrics (campaign_id, date, channel, impressions, clicks, conversions, spend)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [toInt(req.params.id), date, b.channel, ...vals, Math.max(0, toNum(b.spend))]);
  res.status(201).json(rows[0]);
  toSalesforce(['campaign', toInt(req.params.id)]);
}));
router.delete('/metrics/:id', wrap(async (req, res) => {
  const { rows } = await query('DELETE FROM metrics WHERE id=$1 RETURNING campaign_id', [toInt(req.params.id)]);
  res.json({ ok: true });
  if (rows[0]) toSalesforce(['campaign', rows[0].campaign_id]);
}));

// Tableau de bord
router.get('/dashboard', wrap(async (req, res) => {
  const days = Math.min(365, Math.max(7, toInt(req.query.days) || 30));
  const brandId = toInt(req.query.brand_id);
  const bf = brandId ? 'AND c.brand_id=$2' : '';
  const params = brandId ? [days, brandId] : [days];

  const totals = (await query(`
    SELECT COALESCE(SUM(m.impressions),0)::int impressions, COALESCE(SUM(m.clicks),0)::int clicks,
      COALESCE(SUM(m.conversions),0)::int conversions, COALESCE(SUM(m.spend),0)::float spend
    FROM metrics m JOIN campaigns c ON c.id=m.campaign_id
    WHERE m.date >= CURRENT_DATE - ($1::int - 1) ${bf}`, params)).rows[0];

  const series = (await query(`
    SELECT to_char(d::date,'YYYY-MM-DD') AS date,
      COALESCE(SUM(m.impressions),0)::int impressions, COALESCE(SUM(m.clicks),0)::int clicks,
      COALESCE(SUM(m.conversions),0)::int conversions, COALESCE(SUM(m.spend),0)::float spend
    FROM generate_series(CURRENT_DATE - ($1::int - 1), CURRENT_DATE, '1 day') d
    LEFT JOIN (metrics m JOIN campaigns c ON c.id=m.campaign_id ${bf}) ON m.date=d::date
    GROUP BY d ORDER BY d`, params)).rows;

  const byChannel = (await query(`
    SELECT m.channel, SUM(m.impressions)::int impressions, SUM(m.clicks)::int clicks,
      SUM(m.conversions)::int conversions, SUM(m.spend)::float spend
    FROM metrics m JOIN campaigns c ON c.id=m.campaign_id
    WHERE m.date >= CURRENT_DATE - ($1::int - 1) ${bf}
    GROUP BY m.channel ORDER BY spend DESC`, params)).rows;

  const byBrand = (await query(`
    SELECT b.id, b.name, b.color, COALESCE(SUM(m.spend),0)::float spend, COALESCE(SUM(m.conversions),0)::int conversions,
      COALESCE(SUM(m.clicks),0)::int clicks, COALESCE(SUM(m.impressions),0)::int impressions
    FROM brands b LEFT JOIN campaigns c ON c.brand_id=b.id
    LEFT JOIN metrics m ON m.campaign_id=c.id AND m.date >= CURRENT_DATE - ($1::int - 1)
    ${brandId ? 'WHERE b.id=$2' : ''}
    GROUP BY b.id ORDER BY spend DESC`, params)).rows;

  const counts = (await query(`
    SELECT COUNT(*) FILTER (WHERE status='active')::int active, COUNT(*) FILTER (WHERE status='planifiee')::int planned,
      COUNT(*)::int total, COALESCE(SUM(budget) FILTER (WHERE status IN ('active','planifiee')),0)::float budget
    FROM campaigns c WHERE TRUE ${brandId ? 'AND c.brand_id=$1' : ''}`, brandId ? [brandId] : [])).rows[0];

  const newLeads = (await query(`SELECT COUNT(*)::int n FROM leads WHERE status='nouveau'`)).rows[0].n;

  res.json({ days, totals, series, byChannel, byBrand, counts, newLeads });
}));

// Contenus
router.post('/contents/generate', wrap(async (req, res) => {
  res.json(await generate(req.body || {}));
}));
router.get('/contents', wrap(async (req, res) => {
  const { rows } = await query(`
    SELECT ct.*, b.name AS brand_name, b.color AS brand_color, c.name AS campaign_name
    FROM contents ct LEFT JOIN brands b ON b.id=ct.brand_id LEFT JOIN campaigns c ON c.id=ct.campaign_id
    ORDER BY COALESCE(ct.scheduled_at, ct.created_at) DESC LIMIT 300`);
  res.json(rows);
}));
const CONTENT_STATUSES = ['brouillon', 'valide', 'programme', 'publie'];
function contentFields(b) {
  return [toInt(b.brand_id), toInt(b.campaign_id), CHANNELS.includes(b.channel) ? b.channel : 'facebook',
    str(b.title, 200), str(b.body, 5000), CONTENT_STATUSES.includes(b.status) ? b.status : 'brouillon',
    b.scheduled_at ? new Date(b.scheduled_at) : null];
}
router.post('/contents', wrap(async (req, res) => {
  const f = contentFields(req.body || {});
  if (!f[4]) return res.status(400).json({ error: 'Le texte du contenu est requis.' });
  if (f[6] && isNaN(f[6])) f[6] = null;
  const { rows } = await query(
    'INSERT INTO contents (brand_id, campaign_id, channel, title, body, status, scheduled_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', f);
  res.status(201).json(rows[0]);
}));
router.put('/contents/:id', wrap(async (req, res) => {
  const f = contentFields(req.body || {});
  if (!f[4]) return res.status(400).json({ error: 'Le texte du contenu est requis.' });
  if (f[6] && isNaN(f[6])) f[6] = null;
  await query('UPDATE contents SET brand_id=$1, campaign_id=$2, channel=$3, title=$4, body=$5, status=$6, scheduled_at=$7 WHERE id=$8',
    [...f, toInt(req.params.id)]);
  res.json({ ok: true });
}));
router.delete('/contents/:id', wrap(async (req, res) => {
  await query('DELETE FROM contents WHERE id=$1', [toInt(req.params.id)]);
  res.json({ ok: true });
}));

// Prospects (demandes du site vitrine)
router.get('/leads', wrap(async (req, res) => {
  const { rows } = await query('SELECT * FROM leads ORDER BY created_at DESC LIMIT 500');
  res.json(rows);
}));
router.patch('/leads/:id', wrap(async (req, res) => {
  const status = ['nouveau', 'contacte', 'en_negociation', 'gagne', 'perdu'].includes(req.body?.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Statut invalide.' });
  const r = await query('UPDATE leads SET status=$1 WHERE id=$2', [status, toInt(req.params.id)]);
  res.json({ ok: true });
  if (r.rowCount) toSalesforce(['lead', toInt(req.params.id)]);
}));
router.delete('/leads/:id', wrap(async (req, res) => {
  await query('DELETE FROM leads WHERE id=$1', [toInt(req.params.id)]);
  res.json({ ok: true });
}));

// Synchronisation Salesforce : état de la file, premier envoi (marques, campagnes hors démo, prospects), relance des bloqués.
router.get('/salesforce', wrap(async (req, res) => res.json(await salesforce.status())));
router.post('/salesforce/sync-all', wrap(async (req, res) => {
  if (!salesforce.enabled) return res.status(409).json({ error: 'Synchronisation Salesforce désactivée (SALESFORCE_BRIDGE_URL manquant).' });
  res.json({ queued: await salesforce.enqueueAll() });
}));
router.post('/salesforce/retry', wrap(async (req, res) => {
  if (!salesforce.enabled) return res.status(409).json({ error: 'Synchronisation Salesforce désactivée (SALESFORCE_BRIDGE_URL manquant).' });
  res.json({ retried: await salesforce.retryBlocked() });
}));

module.exports = router;
