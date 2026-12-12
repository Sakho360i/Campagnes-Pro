require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { migrate } = require('./db');
const api = require('./routes/api');

const app = express();
app.set('trust proxy', 1); // derrière le proxy Render

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: '200kb' }));

app.get('/sante', (req, res) => res.json({ ok: true }));
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Route introuvable.' }));

app.get('/vendor/chart.umd.js', (req, res) => res.sendFile(path.join(path.dirname(require.resolve('chart.js')), 'chart.umd.min.js')));
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
app.get('/app*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'app.html')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Erreur serveur. Réessayez dans un instant.' });
});

const PORT = process.env.PORT || 3000;
if (process.env.SALESFORCE_BRIDGE_URL && (process.env.SALESFORCE_BRIDGE_KEY || '').length < 16) {
  console.error('❌ SALESFORCE_BRIDGE_KEY (16 caractères minimum) est obligatoire quand SALESFORCE_BRIDGE_URL est renseignée.');
  process.exit(1);
}
const salesforce = require('./sync');

migrate()
  .then(() => salesforce.init())
  .then(() => app.listen(PORT, () => console.log(`🚀 Campagnes Pro en ligne sur http://localhost:${PORT} (Salesforce : ${salesforce.enabled ? 'synchro active' : 'désactivée'})`)))
  .catch((e) => { console.error('Échec de l’initialisation de la base :', e); process.exit(1); });
