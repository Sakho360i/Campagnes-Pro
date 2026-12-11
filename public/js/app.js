/* Campagnes Pro — espace de gestion (SPA sans framework) */
(() => {
  const root = document.getElementById('root');
  const state = { token: localStorage.getItem('cp_token'), user: null, meta: null, brands: [], charts: [] };

  // ---------- Libellés ----------
  const L = {
    status: { brouillon: 'Brouillon', planifiee: 'Planifiée', active: 'Active', en_pause: 'En pause', terminee: 'Terminée' },
    objective: { notoriete: 'Notoriété', conversion: 'Conversion', vente: 'Ventes', engagement: 'Engagement', fidelisation: 'Fidélisation' },
    channel: { facebook: 'Facebook', instagram: 'Instagram', whatsapp: 'WhatsApp', tiktok: 'TikTok', sms: 'SMS', email: 'E-mail', google: 'Google', affichage: 'Affichage' },
    content: { brouillon: 'Brouillon', valide: 'Validé', programme: 'Programmé', publie: 'Publié' },
    lead: { nouveau: 'Nouveau', contacte: 'Contacté', en_negociation: 'En négociation', gagne: 'Gagné', perdu: 'Perdu' },
    tone: { chaleureux: 'Chaleureux', dynamique: 'Dynamique', professionnel: 'Professionnel', festif: 'Festif' },
  };
  const GEN_CHANNELS = ['whatsapp', 'facebook', 'instagram', 'tiktok', 'sms', 'email'];

  // ---------- Utilitaires ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('fr-FR');
  const n = (v) => nf.format(Math.round(v || 0));
  const fcfa = (v) => `${n(v)} FCFA`;
  const pct = (a, b) => (b ? `${(100 * a / b).toFixed(1).replace('.', ',')} %` : '—');
  const ratio = (a, b) => (b ? fcfa(a / b) : '—');
  const fdate = (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  const today = () => new Date().toISOString().slice(0, 10);
  const pill = (val, map) => `<span class="pill ${esc(val)}">${esc(map[val] || val)}</span>`;
  const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const brandOpts = (sel, withAll) => (withAll ? '<option value="">Toutes les marques</option>' : '') +
    state.brands.map((b) => `<option value="${b.id}" ${String(b.id) === String(sel) ? 'selected' : ''}>${esc(b.name)}</option>`).join('');

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
  }

  async function api(path, options = {}) {
    const r = await fetch('/api' + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== '/auth/login') { logout(); throw new Error(data.error || 'Session expirée'); }
    if (!r.ok) throw new Error(data.error || 'Erreur');
    return data;
  }

  function destroyCharts() { state.charts.forEach((c) => c.destroy()); state.charts = []; }
  function chart(id, config) {
    if (!window.Chart) { const el = document.getElementById(id); if (el) el.parentElement.innerHTML = '<div class="empty">Graphique indisponible (hors ligne).</div>'; return; }
    const c = new Chart(document.getElementById(id), config);
    state.charts.push(c);
  }

  function modal(title, bodyHtml, onSubmit, submitLabel = 'Enregistrer') {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<form class="modal" novalidate><h2>${esc(title)}</h2>${bodyHtml}
      <div class="err" data-err></div>
      <div class="actions"><button type="button" class="btn" data-close>Annuler</button><button class="btn primary">${esc(submitLabel)}</button></div></form>`;
    document.body.appendChild(bg);
    const form = bg.querySelector('form');
    const close = () => bg.remove();
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.hasAttribute('data-close')) close(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      form.querySelectorAll('[data-multi]').forEach((el) => { data[el.dataset.multi] = fd.getAll(el.dataset.multi); });
      try { await onSubmit(data); close(); } catch (err) { form.querySelector('[data-err]').textContent = err.message; }
    });
    const first = form.querySelector('input,select,textarea'); if (first) first.focus();
  }

  // ---------- Authentification ----------
  function logout() { state.token = null; localStorage.removeItem('cp_token'); renderLogin(); }

  function renderLogin() {
    destroyCharts();
    root.innerHTML = `<div class="login-wrap"><form class="card" id="loginForm">
      <div class="logo" style="margin-bottom:1em">Campagnes<span>Pro</span></div>
      <h2>Connexion</h2>
      <div class="field"><label>E-mail</label><input name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label>Mot de passe</label><input name="password" type="password" autocomplete="current-password" required></div>
      <div class="err" id="loginErr"></div>
      <button class="btn primary" style="width:100%;justify-content:center">Se connecter</button>
      <p class="muted" style="font-size:.85em;margin-top:1em"><a href="/">← Retour au site</a></p></form></div>`;
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const d = await api('/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
        state.token = d.token; localStorage.setItem('cp_token', d.token);
        await boot();
      } catch (err) { document.getElementById('loginErr').textContent = err.message; }
    });
  }

  // ---------- Coquille ----------
  const NAV = [
    ['tableau-de-bord', '📊', 'Tableau de bord'],
    ['campagnes', '🎯', 'Campagnes'],
    ['calendrier', '🗓️', 'Calendrier'],
    ['contenus', '✍️', 'Contenus'],
    ['marques', '🏷️', 'Marques'],
    ['prospects', '📥', 'Prospects'],
    ['parametres', '⚙️', 'Paramètres'],
  ];

  async function renderShell() {
    let leads = 0;
    try { leads = (await api('/leads')).filter((l) => l.status === 'nouveau').length; } catch {}
    root.innerHTML = `<div class="app">
      <aside class="sidebar"><div class="logo">Campagnes<span>Pro</span></div>
        ${NAV.map(([k, i, t]) => `<a href="#/${k}" data-nav="${k}">${i} ${t}${k === 'prospects' && leads ? `<span class="badge">${leads}</span>` : ''}</a>`).join('')}
        <div class="bottom"><a href="/" target="_blank">🌐 Voir le site</a><a href="#" id="logoutBtn">↩️ Déconnexion</a></div>
      </aside><main class="content" id="view"></main></div>`;
    document.getElementById('logoutBtn').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  }

  async function route() {
    if (!state.token) return renderLogin();
    if (!document.getElementById('view')) await renderShell();
    destroyCharts();
    const [page, id] = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'tableau-de-bord').split('/');
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === page));
    const view = document.getElementById('view');
    view.innerHTML = '<div class="empty">Chargement…</div>';
    const pages = { 'tableau-de-bord': viewDashboard, campagnes: id ? (v) => viewCampaign(v, id) : viewCampaigns, calendrier: viewCalendar,
      contenus: viewContents, marques: viewBrands, prospects: viewLeads, parametres: viewSettings };
    try { await (pages[page] || viewDashboard)(view); } catch (err) { view.innerHTML = `<div class="card err">${esc(err.message)}</div>`; }
  }

  async function refreshBrands() { state.brands = await api('/brands'); }

  // ---------- Tableau de bord ----------
  async function viewDashboard(view) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const days = params.get('jours') || '30';
    const brand = params.get('marque') || '';
    const d = await api(`/dashboard?days=${days}${brand ? '&brand_id=' + brand : ''}`);
    const t = d.totals;
    view.innerHTML = `
      <div class="topbar"><h1>Tableau de bord</h1>
        <div class="toolbar">
          <select id="fBrand">${brandOpts(brand, true)}</select>
          <select id="fDays">${[7, 30, 90, 365].map((x) => `<option value="${x}" ${String(x) === days ? 'selected' : ''}>${x} derniers jours</option>`).join('')}</select>
        </div></div>
      <div class="grid g4">
        <div class="card kpi"><div class="label">Dépenses</div><div class="value">${fcfa(t.spend)}</div><div class="sub">Budget engagé : ${fcfa(d.counts.budget)}</div></div>
        <div class="card kpi"><div class="label">Impressions</div><div class="value">${n(t.impressions)}</div><div class="sub">CPM : ${ratio(t.spend * 1000, t.impressions)}</div></div>
        <div class="card kpi"><div class="label">Clics</div><div class="value">${n(t.clicks)}</div><div class="sub">Taux de clic : ${pct(t.clicks, t.impressions)}</div></div>
        <div class="card kpi"><div class="label">Conversions</div><div class="value">${n(t.conversions)}</div><div class="sub">Coût / conversion : ${ratio(t.spend, t.conversions)}</div></div>
      </div>
      <div class="grid g3" style="margin-top:1em">
        <div class="card kpi"><div class="label">Campagnes actives</div><div class="value">${d.counts.active}</div><div class="sub">${d.counts.planned} planifiée(s) · ${d.counts.total} au total</div></div>
        <div class="card kpi"><div class="label">Taux de conversion</div><div class="value">${pct(t.conversions, t.clicks)}</div><div class="sub">conversions / clics</div></div>
        <div class="card kpi"><div class="label">Nouveaux prospects</div><div class="value">${d.newLeads}</div><div class="sub"><a href="#/prospects">Voir les demandes →</a></div></div>
      </div>
      <div class="grid g2" style="margin-top:1em">
        <div class="card"><h3>Évolution</h3><div class="chart-box"><canvas id="cSeries"></canvas></div></div>
        <div class="card"><h3>Par canal</h3><div class="chart-box"><canvas id="cChannel"></canvas></div></div>
      </div>
      <div class="card" style="margin-top:1em"><h3>Par marque</h3><div class="table-wrap"><table>
        <thead><tr><th>Marque</th><th class="num">Dépenses</th><th class="num">Impressions</th><th class="num">Clics</th><th class="num">Conversions</th><th class="num">Coût / conv.</th></tr></thead>
        <tbody>${d.byBrand.map((b) => `<tr><td><span class="dot" style="background:${esc(b.color)}"></span>${esc(b.name)}</td>
          <td class="num">${fcfa(b.spend)}</td><td class="num">${n(b.impressions)}</td><td class="num">${n(b.clicks)}</td><td class="num">${n(b.conversions)}</td><td class="num">${ratio(b.spend, b.conversions)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Aucune donnée</td></tr>'}</tbody></table></div></div>`;

    const go = () => { location.hash = `#/tableau-de-bord?jours=${document.getElementById('fDays').value}&marque=${document.getElementById('fBrand').value}`; };
    document.getElementById('fDays').addEventListener('change', go);
    document.getElementById('fBrand').addEventListener('change', go);

    chart('cSeries', { type: 'line', data: {
      labels: d.series.map((s) => s.date.slice(5).split('-').reverse().join('/')),
      datasets: [
        { label: 'Dépenses (FCFA)', data: d.series.map((s) => s.spend), borderColor: '#e8590c', backgroundColor: 'rgba(232,89,12,.08)', fill: true, tension: .3, yAxisID: 'y' },
        { label: 'Conversions', data: d.series.map((s) => s.conversions), borderColor: '#1c5fd1', tension: .3, yAxisID: 'y1' },
      ] }, options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false } } } } });
    chart('cChannel', { type: 'bar', data: {
      labels: d.byChannel.map((c) => L.channel[c.channel] || c.channel),
      datasets: [{ label: 'Dépenses (FCFA)', data: d.byChannel.map((c) => c.spend), backgroundColor: '#e8590c', borderRadius: 6 },
        { label: 'Conversions', data: d.byChannel.map((c) => c.conversions), backgroundColor: '#1c5fd1', borderRadius: 6, yAxisID: 'y1' }] },
      options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false } } } } });
  }

  // ---------- Campagnes ----------
  function campaignForm(c = {}) {
    const ch = (c.channels || '').split(',');
    return `<div class="grid g2">
      <div class="field"><label>Marque *</label><select name="brand_id" required>${brandOpts(c.brand_id)}</select></div>
      <div class="field"><label>Nom de la campagne *</label><input name="name" value="${esc(c.name)}" required></div>
      <div class="field"><label>Objectif</label><select name="objective">${opts(L.objective, c.objective)}</select></div>
      <div class="field"><label>Statut</label><select name="status">${opts(L.status, c.status || 'brouillon')}</select></div>
      <div class="field"><label>Date de début</label><input type="date" name="start_date" value="${esc(c.start_date)}"></div>
      <div class="field"><label>Date de fin</label><input type="date" name="end_date" value="${esc(c.end_date)}"></div>
      <div class="field"><label>Budget (FCFA)</label><input type="number" min="0" step="1000" name="budget" value="${esc(c.budget ?? '')}"></div>
      <div class="field"><label>Public cible</label><input name="target_audience" value="${esc(c.target_audience)}"></div></div>
      <div class="field"><label>Canaux</label><div class="checks" data-multi="channels">${Object.entries(L.channel).map(([k, v]) =>
        `<label><input type="checkbox" name="channels" value="${k}" ${ch.includes(k) ? 'checked' : ''}> ${v}</label>`).join('')}</div></div>
      <div class="field"><label>Notes / brief</label><textarea name="notes">${esc(c.notes)}</textarea></div>`;
  }

  function openCampaignModal(c) {
    if (!state.brands.length) return toast('Créez d’abord une marque.');
    modal(c ? 'Modifier la campagne' : 'Nouvelle campagne', campaignForm(c), async (data) => {
      if (c) await api(`/campaigns/${c.id}`, { method: 'PUT', body: data });
      else await api('/campaigns', { method: 'POST', body: data });
      toast('Campagne enregistrée'); route();
    });
  }

  async function viewCampaigns(view) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const brand = params.get('marque') || ''; const status = params.get('statut') || '';
    const list = await api(`/campaigns?${brand ? 'brand_id=' + brand : ''}${status ? '&status=' + status : ''}`);
    view.innerHTML = `<div class="topbar"><h1>Campagnes</h1><div class="toolbar">
        <select id="fBrand">${brandOpts(brand, true)}</select>
        <select id="fStatus"><option value="">Tous les statuts</option>${opts(L.status, status)}</select>
        <button class="btn primary" id="newC">+ Nouvelle campagne</button></div></div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th>Campagne</th><th>Marque</th><th>Statut</th><th>Période</th><th>Canaux</th><th class="num">Budget consommé</th><th class="num">Conv.</th><th class="num">Coût / conv.</th></tr></thead>
        <tbody>${list.map((c) => `<tr>
          <td><a href="#/campagnes/${c.id}"><b>${esc(c.name)}</b></a><div class="muted" style="font-size:.85em">${esc(L.objective[c.objective])}</div></td>
          <td><span class="dot" style="background:${esc(c.brand_color)}"></span>${esc(c.brand_name)}</td>
          <td>${pill(c.status, L.status)}</td>
          <td style="white-space:nowrap">${fdate(c.start_date)}<br><span class="muted">→ ${fdate(c.end_date)}</span></td>
          <td>${(c.channels || '').split(',').filter(Boolean).map((x) => esc(L.channel[x] || x)).join(', ') || '—'}</td>
          <td class="num" style="min-width:150px">${fcfa(c.spend)} / ${fcfa(c.budget)}<div class="progress"><i style="width:${Math.min(100, c.budget ? 100 * c.spend / c.budget : 0)}%;${c.spend > c.budget && c.budget ? 'background:var(--bad)' : ''}"></i></div></td>
          <td class="num">${n(c.conversions)}</td><td class="num">${ratio(c.spend, c.conversions)}</td></tr>`).join('') ||
          '<tr><td colspan="8" class="empty">Aucune campagne. Créez la première !</td></tr>'}</tbody></table></div></div>`;
    const go = () => { location.hash = `#/campagnes?marque=${document.getElementById('fBrand').value}&statut=${document.getElementById('fStatus').value}`; };
    document.getElementById('fBrand').addEventListener('change', go);
    document.getElementById('fStatus').addEventListener('change', go);
    document.getElementById('newC').addEventListener('click', () => openCampaignModal());
  }

  async function viewCampaign(view, idArg) {
    const id = parseInt(idArg, 10);
    const [c, metrics] = await Promise.all([api(`/campaigns/${id}`), api(`/campaigns/${id}/metrics`)]);
    const channels = (c.channels || '').split(',').filter(Boolean);
    view.innerHTML = `<div class="topbar"><div><a href="#/campagnes" class="muted">← Campagnes</a>
        <h1><span class="dot" style="background:${esc(c.brand_color)}"></span>${esc(c.name)}</h1>
        <div class="muted">${esc(c.brand_name)} · ${esc(L.objective[c.objective])} · ${fdate(c.start_date)} → ${fdate(c.end_date)} · ${pill(c.status, L.status)}</div></div>
        <div class="toolbar"><a class="btn" href="#/contenus?campagne=${c.id}">✍️ Créer un contenu</a><button class="btn" id="editC">Modifier</button><button class="btn danger" id="delC">Supprimer</button></div></div>
      <div class="grid g4">
        <div class="card kpi"><div class="label">Dépensé</div><div class="value">${fcfa(c.spend)}</div><div class="sub">sur ${fcfa(c.budget)} (${pct(c.spend, c.budget)})</div>
          <div class="progress"><i style="width:${Math.min(100, c.budget ? 100 * c.spend / c.budget : 0)}%"></i></div></div>
        <div class="card kpi"><div class="label">Impressions</div><div class="value">${n(c.impressions)}</div></div>
        <div class="card kpi"><div class="label">Clics</div><div class="value">${n(c.clicks)}</div><div class="sub">Taux de clic : ${pct(c.clicks, c.impressions)}</div></div>
        <div class="card kpi"><div class="label">Conversions</div><div class="value">${n(c.conversions)}</div><div class="sub">Coût / conv. : ${ratio(c.spend, c.conversions)}</div></div>
      </div>
      ${c.target_audience || c.notes ? `<div class="card" style="margin-top:1em">${c.target_audience ? `<p><b>Public cible :</b> ${esc(c.target_audience)}</p>` : ''}${c.notes ? `<p style="white-space:pre-wrap;margin:0"><b>Brief :</b> ${esc(c.notes)}</p>` : ''}</div>` : ''}
      <div class="grid g2" style="margin-top:1em">
        <form class="card" id="mForm"><h3>Saisir des résultats</h3>
          <div class="grid g2">
            <div class="field"><label>Date</label><input type="date" name="date" value="${today()}" required></div>
            <div class="field"><label>Canal</label><select name="channel">${(channels.length ? channels : Object.keys(L.channel)).map((k) => `<option value="${k}">${L.channel[k]}</option>`).join('')}</select></div>
            <div class="field"><label>Impressions / portée</label><input type="number" min="0" name="impressions" value="0"></div>
            <div class="field"><label>Clics / réponses</label><input type="number" min="0" name="clicks" value="0"></div>
            <div class="field"><label>Conversions / ventes</label><input type="number" min="0" name="conversions" value="0"></div>
            <div class="field"><label>Dépense (FCFA)</label><input type="number" min="0" name="spend" value="0"></div>
          </div><div class="err" id="mErr"></div><button class="btn primary">Ajouter</button></form>
        <div class="card"><h3>Dépenses par jour</h3><div class="chart-box"><canvas id="cCamp"></canvas></div></div>
      </div>
      <div class="card" style="margin-top:1em"><h3>Historique des résultats</h3><div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Canal</th><th class="num">Impressions</th><th class="num">Clics</th><th class="num">Conversions</th><th class="num">Dépense</th><th></th></tr></thead>
        <tbody>${metrics.map((m) => `<tr><td>${fdate(m.date)}</td><td>${esc(L.channel[m.channel] || m.channel)}</td><td class="num">${n(m.impressions)}</td>
          <td class="num">${n(m.clicks)}</td><td class="num">${n(m.conversions)}</td><td class="num">${fcfa(m.spend)}</td>
          <td><button class="btn sm danger" data-delm="${m.id}">✕</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">Aucun résultat saisi.</td></tr>'}</tbody></table></div></div>`;

    document.getElementById('editC').addEventListener('click', () => openCampaignModal(c));
    document.getElementById('delC').addEventListener('click', async () => {
      if (!confirm('Supprimer cette campagne et tous ses résultats ?')) return;
      await api(`/campaigns/${c.id}`, { method: 'DELETE' }); toast('Campagne supprimée'); location.hash = '#/campagnes';
    });
    document.getElementById('mForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api(`/campaigns/${c.id}/metrics`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Résultats ajoutés'); route(); }
      catch (err) { document.getElementById('mErr').textContent = err.message; }
    });
    view.querySelectorAll('[data-delm]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette ligne ?')) return;
      await api(`/metrics/${b.dataset.delm}`, { method: 'DELETE' }); route();
    }));

    const byDay = {};
    metrics.forEach((m) => { byDay[m.date] = (byDay[m.date] || 0) + m.spend; });
    const days = Object.keys(byDay).sort();
    chart('cCamp', { type: 'bar', data: { labels: days.map((x) => x.slice(5).split('-').reverse().join('/')),
      datasets: [{ label: 'Dépense (FCFA)', data: days.map((x) => byDay[x]), backgroundColor: c.brand_color, borderRadius: 4 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } } });
  }

  // ---------- Calendrier ----------
  async function viewCalendar(view) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const now = new Date();
    const ym = params.get('mois') || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const [y, m] = ym.split('-').map(Number);
    const [campaigns, contents] = await Promise.all([api('/campaigns'), api('/contents')]);
    const first = new Date(y, m - 1, 1);
    const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // lundi
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const shift = (k) => { const d = new Date(y, m - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const ds = iso(d);
      const evs = campaigns.filter((c) => c.start_date && c.start_date <= ds && (c.end_date || c.start_date) >= ds && c.status !== 'brouillon')
        .map((c) => `<a class="ev" href="#/campagnes/${c.id}" style="background:${esc(c.brand_color)}" title="${esc(c.name)}">${esc(c.name)}</a>`).join('');
      const posts = contents.filter((ct) => ct.scheduled_at && iso(new Date(ct.scheduled_at)) === ds)
        .map((ct) => `<a class="ev post" href="#/contenus" style="border-color:${esc(ct.brand_color || '#999')}" title="${esc(ct.body.slice(0, 120))}">${esc(L.channel[ct.channel] || ct.channel)} · ${esc(ct.title || ct.brand_name || '')}</a>`).join('');
      cells += `<div class="d ${d.getMonth() !== m - 1 ? 'out' : ''} ${ds === today() ? 'today' : ''}"><span class="n">${d.getDate()}</span>${evs}${posts}</div>`;
    }
    view.innerHTML = `<div class="topbar"><h1>Calendrier — ${first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</h1>
      <div class="toolbar"><a class="btn" href="#/calendrier?mois=${shift(-1)}">←</a><a class="btn" href="#/calendrier">Aujourd’hui</a><a class="btn" href="#/calendrier?mois=${shift(1)}">→</a></div></div>
      <div class="card" style="padding:0;overflow:hidden"><div class="cal">${['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((x) => `<div class="h">${x}</div>`).join('')}${cells}</div></div>
      <p class="muted" style="font-size:.85em">Barres pleines : campagnes (hors brouillons). Barres blanches : contenus programmés.</p>`;
  }

  // ---------- Contenus ----------
  async function viewContents(view) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const [campaigns, contents] = await Promise.all([api('/campaigns'), api('/contents')]);
    const preC = campaigns.find((c) => String(c.id) === params.get('campagne'));
    const campOpts = (sel) => '<option value="">— Aucune —</option>' + campaigns.map((c) => `<option value="${c.id}" data-brand="${c.brand_id}" ${String(c.id) === String(sel) ? 'selected' : ''}>${esc(c.brand_name)} · ${esc(c.name)}</option>`).join('');

    view.innerHTML = `<div class="topbar"><h1>Création de contenus</h1></div>
      <div class="grid g2">
        <form class="card" id="genForm"><h3>Générateur</h3>
          <div class="grid g2">
            <div class="field"><label>Marque</label><select name="brand_id">${brandOpts(preC?.brand_id)}</select></div>
            <div class="field"><label>Campagne</label><select name="campaign_id">${campOpts(preC?.id)}</select></div>
            <div class="field"><label>Canal</label><select name="channel">${GEN_CHANNELS.map((k) => `<option value="${k}">${L.channel[k]}</option>`).join('')}</select></div>
            <div class="field"><label>Objectif</label><select name="objective">${opts(L.objective, preC?.objective)}</select></div>
            <div class="field"><label>Ton</label><select name="tone">${opts(L.tone, 'chaleureux')}</select></div>
            <div class="field"><label>Produit / sujet</label><input name="product" placeholder="ex. Pastilles Valda"></div>
            <div class="field"><label>Public cible</label><input name="audience" value="${esc(preC?.target_audience || '')}" placeholder="ex. les familles de Dakar"></div>
            <div class="field"><label>Bénéfice clé</label><input name="benefit" placeholder="ex. une gorge apaisée en quelques minutes"></div>
            <div class="field"><label>Offre / promotion</label><input name="offer" placeholder="ex. -20 % jusqu’à dimanche"></div>
            <div class="field"><label>Appel à l’action</label><input name="cta" placeholder="ex. Commandez sur WhatsApp au 77 000 00 00"></div>
          </div>
          <button class="btn primary">✨ Générer 3 propositions</button></form>
        <div class="card"><h3>Propositions</h3><div id="variants"><div class="empty">Remplissez le formulaire puis cliquez sur « Générer ».</div></div></div>
      </div>
      <div class="card" style="margin-top:1em"><h3>Bibliothèque de contenus</h3><div class="table-wrap"><table>
        <thead><tr><th>Marque / campagne</th><th>Canal</th><th>Contenu</th><th>Statut</th><th>Programmation</th><th></th></tr></thead>
        <tbody>${contents.map((ct) => `<tr>
          <td><span class="dot" style="background:${esc(ct.brand_color || '#999')}"></span>${esc(ct.brand_name || '—')}<div class="muted" style="font-size:.85em">${esc(ct.campaign_name || '')}</div></td>
          <td>${esc(L.channel[ct.channel] || ct.channel)}</td>
          <td style="max-width:420px"><div style="white-space:pre-wrap;max-height:6.5em;overflow:hidden">${esc(ct.body)}</div></td>
          <td>${pill(ct.status, L.content)}</td><td style="white-space:nowrap">${ct.scheduled_at ? new Date(ct.scheduled_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</td>
          <td style="white-space:nowrap"><button class="btn sm" data-copy="${ct.id}">Copier</button> <button class="btn sm" data-edit="${ct.id}">Modifier</button> <button class="btn sm danger" data-del="${ct.id}">✕</button></td></tr>`).join('') ||
          '<tr><td colspan="6" class="empty">Aucun contenu enregistré.</td></tr>'}</tbody></table></div></div>`;

    const form = document.getElementById('genForm');
    form.campaign_id.addEventListener('change', () => {
      const o = form.campaign_id.selectedOptions[0];
      if (o && o.dataset.brand) form.brand_id.value = o.dataset.brand;
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      data.brand = state.brands.find((b) => String(b.id) === data.brand_id)?.name || '';
      const box = document.getElementById('variants');
      box.innerHTML = '<div class="empty">Génération en cours…</div>';
      try {
        const r = await api('/contents/generate', { method: 'POST', body: data });
        box.innerHTML = `<p class="muted" style="font-size:.85em">Source : ${r.source === 'ia' ? 'IA (Claude)' : 'modèles intégrés'} — modifiez librement avant d’enregistrer.</p>` +
          r.variants.map((v, i) => `<div class="variant"><textarea data-v="${i}" rows="7">${esc(v)}</textarea>
            <div class="actions"><span class="muted" style="margin-right:auto;font-size:.8em" data-len="${i}">${v.length} caractères</span>
            <button type="button" class="btn sm" data-vcopy="${i}">Copier</button><button type="button" class="btn sm primary" data-vsave="${i}">Enregistrer</button></div></div>`).join('');
        box.querySelectorAll('textarea[data-v]').forEach((ta) => ta.addEventListener('input', () => { box.querySelector(`[data-len="${ta.dataset.v}"]`).textContent = ta.value.length + ' caractères'; }));
        box.querySelectorAll('[data-vcopy]').forEach((b) => b.addEventListener('click', () => copy(box.querySelector(`[data-v="${b.dataset.vcopy}"]`).value)));
        box.querySelectorAll('[data-vsave]').forEach((b) => b.addEventListener('click', async () => {
          await api('/contents', { method: 'POST', body: { brand_id: data.brand_id, campaign_id: data.campaign_id, channel: data.channel,
            title: data.product, body: box.querySelector(`[data-v="${b.dataset.vsave}"]`).value } });
          toast('Contenu enregistré dans la bibliothèque'); route();
        }));
      } catch (err) { box.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
    });

    const byId = (id) => contents.find((c) => String(c.id) === String(id));
    view.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(byId(b.dataset.copy).body)));
    view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Supprimer ce contenu ?')) return;
      await api(`/contents/${b.dataset.del}`, { method: 'DELETE' }); route();
    }));
    view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      const ct = byId(b.dataset.edit);
      const local = ct.scheduled_at ? new Date(new Date(ct.scheduled_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
      modal('Modifier le contenu', `<div class="grid g2">
          <div class="field"><label>Marque</label><select name="brand_id">${brandOpts(ct.brand_id)}</select></div>
          <div class="field"><label>Campagne</label><select name="campaign_id">${campOpts(ct.campaign_id)}</select></div>
          <div class="field"><label>Canal</label><select name="channel">${opts(L.channel, ct.channel)}</select></div>
          <div class="field"><label>Titre interne</label><input name="title" value="${esc(ct.title)}"></div>
          <div class="field"><label>Statut</label><select name="status">${opts(L.content, ct.status)}</select></div>
          <div class="field"><label>Date de publication</label><input type="datetime-local" name="scheduled_at" value="${local}"></div></div>
        <div class="field"><label>Texte</label><textarea name="body" rows="9">${esc(ct.body)}</textarea></div>`,
      async (data) => {
        if (data.scheduled_at) data.scheduled_at = new Date(data.scheduled_at).toISOString();
        await api(`/contents/${ct.id}`, { method: 'PUT', body: data }); toast('Contenu mis à jour'); route();
      });
    }));
  }

  function copy(text) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Copié dans le presse-papiers'),
      () => { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('Copié'); });
  }

  // ---------- Marques ----------
  function brandForm(b = {}) {
    return `<div class="grid g2">
      <div class="field"><label>Nom *</label><input name="name" value="${esc(b.name)}" required></div>
      <div class="field"><label>Secteur</label><input name="sector" value="${esc(b.sector)}"></div>
      <div class="field"><label>Couleur</label><input type="color" name="color" value="${esc(b.color || '#1f6feb')}" style="height:42px;padding:.2em"></div>
      <div class="field"><label>Site web</label><input name="website" value="${esc(b.website)}" placeholder="https://"></div></div>
      <div class="field"><label>Description / positionnement</label><textarea name="description">${esc(b.description)}</textarea></div>`;
  }

  async function viewBrands(view) {
    await refreshBrands();
    view.innerHTML = `<div class="topbar"><h1>Portefeuille de marques</h1><button class="btn primary" id="newB">+ Nouvelle marque</button></div>
      <div class="grid g3">${state.brands.map((b) => `<div class="card" style="border-top:4px solid ${esc(b.color)}">
        <h3>${esc(b.name)}</h3><div class="muted">${esc(b.sector || '')}</div>
        <p style="font-size:.92em">${esc(b.description || '')}</p>
        <p style="font-size:.9em"><b>${b.campaigns_count}</b> campagne(s) · budget total <b>${fcfa(b.total_budget)}</b></p>
        <div class="toolbar"><a class="btn sm" href="#/campagnes?marque=${b.id}">Campagnes</a><a class="btn sm" href="#/tableau-de-bord?jours=30&marque=${b.id}">Résultats</a>
        <button class="btn sm" data-edit="${b.id}">Modifier</button><button class="btn sm danger" data-del="${b.id}">Supprimer</button></div></div>`).join('') ||
        '<div class="card empty">Aucune marque pour le moment.</div>'}</div>`;
    document.getElementById('newB').addEventListener('click', () => modal('Nouvelle marque', brandForm(), async (d) => {
      await api('/brands', { method: 'POST', body: d }); toast('Marque créée'); route();
    }));
    view.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => {
      const b = state.brands.find((x) => String(x.id) === btn.dataset.edit);
      modal('Modifier la marque', brandForm(b), async (d) => { await api(`/brands/${b.id}`, { method: 'PUT', body: d }); toast('Marque mise à jour'); route(); });
    }));
    view.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirm('Supprimer cette marque, ses campagnes et ses contenus ?')) return;
      await api(`/brands/${btn.dataset.del}`, { method: 'DELETE' }); toast('Marque supprimée'); route();
    }));
  }

  // ---------- Prospects ----------
  async function viewLeads(view) {
    const leads = await api('/leads');
    view.innerHTML = `<div class="topbar"><h1>Prospects</h1><span class="muted">Demandes reçues via le formulaire du site</span></div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Contact</th><th>Service</th><th>Message</th><th>Statut</th><th></th></tr></thead>
        <tbody>${leads.map((l) => {
          const wa = (l.phone || '').replace(/[^\d]/g, '');
          return `<tr><td style="white-space:nowrap">${fdate(l.created_at)}</td>
          <td><b>${esc(l.name)}</b>${l.company ? `<div>${esc(l.company)}</div>` : ''}
            ${l.email ? `<div><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></div>` : ''}
            ${l.phone ? `<div>${esc(l.phone)} ${wa ? `· <a href="https://wa.me/${wa.length <= 9 ? '221' + wa : wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div>` : ''}</td>
          <td>${esc(l.service || '—')}</td><td style="max-width:360px;white-space:pre-wrap">${esc(l.message || '')}</td>
          <td><select data-status="${l.id}">${opts(L.lead, l.status)}</select></td>
          <td><button class="btn sm danger" data-del="${l.id}">✕</button></td></tr>`; }).join('') ||
          '<tr><td colspan="6" class="empty">Aucune demande pour le moment.</td></tr>'}</tbody></table></div></div>`;
    view.querySelectorAll('[data-status]').forEach((s) => s.addEventListener('change', async () => {
      await api(`/leads/${s.dataset.status}`, { method: 'PATCH', body: { status: s.value } }); toast('Statut mis à jour');
    }));
    view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette demande ?')) return;
      await api(`/leads/${b.dataset.del}`, { method: 'DELETE' }); route();
    }));
  }

  // ---------- Paramètres ----------
  async function viewSettings(view) {
    view.innerHTML = `<div class="topbar"><h1>Paramètres</h1></div>
      <form class="card" id="pwForm" style="max-width:460px"><h3>Changer le mot de passe</h3>
        <p class="muted">Connecté en tant que <b>${esc(state.user?.email)}</b></p>
        <div class="field"><label>Mot de passe actuel</label><input type="password" name="current" autocomplete="current-password" required></div>
        <div class="field"><label>Nouveau mot de passe (8 caractères min.)</label><input type="password" name="next" autocomplete="new-password" minlength="8" required></div>
        <div class="err" id="pwErr"></div><button class="btn primary">Mettre à jour</button></form>`;
    document.getElementById('pwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('/auth/password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); toast('Mot de passe mis à jour'); }
      catch (err) { document.getElementById('pwErr').textContent = err.message; }
    });
  }

  // ---------- Démarrage ----------
  async function boot() {
    if (!state.token) return renderLogin();
    try {
      state.user = (await api('/auth/me')).user;
      await refreshBrands();
      root.innerHTML = '';
      await route();
    } catch { renderLogin(); }
  }

  window.addEventListener('hashchange', route);
  boot();
})();
