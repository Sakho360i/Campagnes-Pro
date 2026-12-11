document.getElementById('year').textContent = new Date().getFullYear();

fetch('/api/public/brands').then((r) => r.json()).then((brands) => {
  const box = document.getElementById('brands');
  brands.forEach((b) => {
    const el = document.createElement('span');
    el.className = 'brand-chip';
    el.style.color = b.color;
    el.textContent = b.name;
    box.appendChild(el);
  });
}).catch(() => {});

document.getElementById('leadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const msg = document.getElementById('formMsg');
  const data = Object.fromEntries(new FormData(form));
  if (!data.name.trim() || (!data.email.trim() && !data.phone.trim())) {
    msg.style.color = 'var(--bad)';
    msg.textContent = 'Merci d’indiquer votre nom et un e-mail ou un téléphone.';
    return;
  }
  const btn = form.querySelector('button');
  btn.disabled = true;
  try {
    const r = await fetch('/api/public/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Erreur');
    form.reset();
    msg.style.color = 'var(--ok)';
    msg.textContent = 'Merci ! Votre demande a bien été envoyée. Nous vous recontactons très vite.';
  } catch (err) {
    msg.style.color = 'var(--bad)';
    msg.textContent = err.message || 'Envoi impossible, réessayez.';
  } finally {
    btn.disabled = false;
  }
});
