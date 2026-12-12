const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('❌ DATABASE_URL manquant. Copiez .env.example vers .env et renseignez-le.');
  process.exit(1);
}

// SSL : obligatoire pour les connexions externes (ex. URL externe Render),
// inutile en local ou via l'URL interne Render (hôte sans point, ex. dpg-xxxx-a).
function needsSSL(url) {
  if (process.env.PGSSL === 'true') return true;
  if (process.env.PGSSL === 'false') return false;
  try {
    const host = new URL(url).hostname;
    return !(host === 'localhost' || host === '127.0.0.1' || !host.includes('.'));
  } catch { return false; }
}
const useSSL = needsSSL(connectionString);

// Schéma PostgreSQL dédié (permet de partager une base avec un autre projet sans conflit de tables)
const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/.test(process.env.PG_SCHEMA || '') ? process.env.PG_SCHEMA : null;

const pool = new Pool({
  connectionString,
  ssl: useSSL ? { rejectUnauthorized: false } : false,
  ...(SCHEMA_NAME ? { options: `-c search_path=${SCHEMA_NAME}` } : {}),
});

const query = (text, params) => pool.query(text, params);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Administrateur',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS brands (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  sector TEXT,
  color TEXT NOT NULL DEFAULT '#1f6feb',
  description TEXT,
  website TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id SERIAL PRIMARY KEY,
  brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective TEXT NOT NULL DEFAULT 'notoriete',
  channels TEXT NOT NULL DEFAULT '',
  target_audience TEXT,
  budget NUMERIC(14,2) NOT NULL DEFAULT 0,
  start_date DATE,
  end_date DATE,
  status TEXT NOT NULL DEFAULT 'brouillon',
  notes TEXT,
  demo BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS metrics (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  channel TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  conversions INTEGER NOT NULL DEFAULT 0,
  spend NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_metrics_campaign_date ON metrics(campaign_id, date);

CREATE TABLE IF NOT EXISTS contents (
  id SERIAL PRIMARY KEY,
  brand_id INTEGER REFERENCES brands(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  channel TEXT NOT NULL,
  title TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'brouillon',
  scheduled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  company TEXT,
  email TEXT,
  phone TEXT,
  service TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'nouveau',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

async function seedDemo() {
  const { rows } = await query('SELECT COUNT(*)::int AS n FROM brands');
  if (rows[0].n > 0) return;

  const brands = [
    ['Valda', 'Santé / Pharmacie', '#0f8a4b', 'Pastilles Valda — gamme Valdafrique', 'https://valdafrique.com'],
    ['Yotox', 'Santé / Pharmacie', '#d9480f', 'Produit Valdafrique', 'https://valdafrique.com'],
    ['Déco Maison', 'Décoration', '#7048e8', 'Marchandises de décoration intérieure', null],
  ];
  const ids = [];
  for (const b of brands) {
    const r = await query(
      'INSERT INTO brands (name, sector, color, description, website) VALUES ($1,$2,$3,$4,$5) RETURNING id', b);
    ids.push(r.rows[0].id);
  }

  const today = new Date();
  const d = (offset) => { const x = new Date(today); x.setDate(x.getDate() + offset); return x.toISOString().slice(0, 10); };

  const campaigns = [
    [ids[0], 'Saison froide — Valda', 'notoriete', 'facebook,instagram,whatsapp', 'Adultes 25-55 ans, Dakar et régions', 500000, d(-20), d(25), 'active'],
    [ids[1], 'Lancement Yotox', 'conversion', 'whatsapp,tiktok,sms', 'Pharmacies et revendeurs', 350000, d(-10), d(35), 'active'],
    [ids[2], 'Fêtes de fin d’année — Déco', 'vente', 'instagram,facebook,whatsapp', 'Familles, jeunes couples', 250000, d(5), d(30), 'planifiee'],
  ];
  const cids = [];
  for (const c of campaigns) {
    const r = await query(
      `INSERT INTO campaigns (brand_id, name, objective, channels, target_audience, budget, start_date, end_date, status, demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true) RETURNING id`, c);
    cids.push(r.rows[0].id);
  }

  // Données de démonstration : 20 jours de performances pour les 2 campagnes actives
  const rand = (min, max) => Math.floor(min + Math.random() * (max - min));
  for (let i = 19; i >= 0; i--) {
    for (const [cid, channels] of [[cids[0], ['facebook', 'instagram', 'whatsapp']], [cids[1], ['whatsapp', 'tiktok']]]) {
      if (cid === cids[1] && i > 9) continue;
      for (const ch of channels) {
        const imp = rand(2000, 9000);
        const clk = Math.floor(imp * (rand(8, 40) / 1000));
        const conv = Math.floor(clk * (rand(3, 12) / 100));
        await query(
          'INSERT INTO metrics (campaign_id, date, channel, impressions, clicks, conversions, spend) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [cid, d(-i), ch, imp, clk, conv, rand(3000, 12000)]);
      }
    }
  }
  console.log('🌱 Données de démonstration créées (Valda, Yotox, Déco Maison).');
}

// Campagnes de démonstration (performances aléatoires) : marquées `demo` pour ne jamais partir dans Salesforce.
// Bases créées avant cette colonne : on marque une seule fois les 3 campagnes du jeu de démonstration, reconnues
// à leur nom et à leur date (créées dans la minute qui suit les premières marques). Pour en garder une comme réelle :
//   UPDATE campaigns SET demo = false WHERE id = <id>;
const DEMO_CAMPAIGNS = ['Saison froide — Valda', 'Lancement Yotox', 'Fêtes de fin d’année — Déco'];
async function markDemoCampaigns() {
  const has = await query(`SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'campaigns' AND column_name = 'demo'`);
  if (has.rowCount) return;
  await query('ALTER TABLE campaigns ADD COLUMN demo BOOLEAN NOT NULL DEFAULT false');
  const r = await query(`UPDATE campaigns SET demo = true WHERE name = ANY($1)
    AND created_at <= (SELECT MIN(created_at) FROM brands) + interval '1 minute'`, [DEMO_CAMPAIGNS]);
  if (r.rowCount) console.log(`🏷️  ${r.rowCount} campagne(s) de démonstration marquée(s) : elles ne partiront pas dans Salesforce.`);
}

async function migrate() {
  if (SCHEMA_NAME) await query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA_NAME}`);
  await query(SCHEMA);
  await markDemoCampaigns();

  const email = (process.env.ADMIN_EMAIL || 'admin@campagnes.local').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'ChangezMoi123!';
  const existing = await query('SELECT id FROM users WHERE email=$1', [email]);
  if (existing.rowCount === 0) {
    const hash = await bcrypt.hash(password, 10);
    await query('INSERT INTO users (email, password_hash) VALUES ($1,$2)', [email, hash]);
    console.log(`👤 Compte administrateur créé : ${email}`);
    if (!process.env.ADMIN_PASSWORD) console.warn('⚠️  Mot de passe par défaut utilisé — définissez ADMIN_PASSWORD.');
  }

  if (process.env.SEED_DEMO !== 'false') await seedDemo();
}

module.exports = { pool, query, migrate };
