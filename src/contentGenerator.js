// Générateur de contenus marketing en français.
// - Sans clé API : modèles intégrés (3 variantes par canal).
// - Avec ANTHROPIC_API_KEY : génération par IA (Claude), repli automatique sur les modèles en cas d'erreur.

const CHANNELS = {
  whatsapp: { label: 'WhatsApp', max: 700 },
  facebook: { label: 'Facebook', max: 1500 },
  instagram: { label: 'Instagram', max: 2200 },
  tiktok: { label: 'TikTok (script vidéo)', max: 1500 },
  sms: { label: 'SMS', max: 160 },
  email: { label: 'E-mail', max: 3000 },
};

const OBJECTIVE_HOOKS = {
  notoriete: ['Vous connaissez {p} ?', 'Découvrez {p} !', 'Avez-vous déjà essayé {p} ?'],
  conversion: ['Profitez dès maintenant de {p} !', 'Ne ratez pas {p} !', 'Et si vous craquiez pour {p} ?'],
  vente: ['Offre spéciale : {p} !', 'Petit prix, grand effet avec {p} !', 'Envie de vous faire plaisir avec {p} ?'],
  engagement: ['Que pensez-vous de {p} ?', 'Votre avis compte sur {p} !', 'Comment utilisez-vous {p} ?'],
  fidelisation: ['Merci de votre fidélité à {p} !', 'Rien que pour nos clients fidèles : {p} !', 'Toujours fan de {p} ?'],
};

const TONE_EMOJIS = {
  chaleureux: ['😊', '🤗', '❤️'],
  dynamique: ['🔥', '⚡', '🚀'],
  professionnel: ['✅', '📌', '👉'],
  festif: ['🎉', '🎁', '✨'],
};

const tag = (s) => '#' + String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]/g, '');

function templateVariants(p) {
  const brand = p.brand || 'notre marque';
  const product = p.product || brand;
  const offer = p.offer ? ` ${p.offer}` : '';
  const cta = p.cta || 'Écrivez-nous sur WhatsApp';
  const hooks = OBJECTIVE_HOOKS[p.objective] || OBJECTIVE_HOOKS.notoriete;
  const H = (i) => hooks[i].replace('{p}', product);
  const em = TONE_EMOJIS[p.tone] || TONE_EMOJIS.chaleureux;
  const audience = p.audience ? ` pour ${p.audience}` : '';
  const benefit = p.benefit || 'la qualité au quotidien';
  const tags = [tag(brand), tag(product), '#Senegal', '#Dakar'].filter((t, i, a) => t.length > 1 && a.indexOf(t) === i).join(' ');

  switch (p.channel) {
    case 'sms':
      return [
        `${brand}: ${H(0)}${offer} ${cta}.`,
        `${product} - ${benefit}.${offer} ${cta}.`,
        `Offre ${brand}:${offer || ' nouveautés en stock'}. ${cta}.`,
      ].map((s) => s.slice(0, CHANNELS.sms.max));
    case 'whatsapp':
      return [
        `${em[0]} *${H(0)}*\n\n${product}, c’est ${benefit}${audience}.${offer ? `\n\n🎯 *${p.offer.trim()}*` : ''}\n\n👉 ${cta}`,
        `Bonjour ${em[1]}\n\nChez *${brand}*, on a pensé à vous : ${product}${audience}.\n✔️ ${benefit}${offer ? `\n✔️ ${p.offer.trim()}` : ''}\n\nRépondez *OUI* pour en savoir plus !`,
        `${em[2]} *${brand}* ${em[2]}\n\n${H(1)}${offer}\nStock limité — ${cta.toLowerCase()} !`,
      ];
    case 'instagram':
      return [
        `${H(0)} ${em[0]}\n\n${benefit.charAt(0).toUpperCase() + benefit.slice(1)}${audience}.${offer}\n\n👉 ${cta} (lien en bio)\n.\n.\n${tags} #InstaSenegal`,
        `${em[1]} Le secret du jour : ${product}.\n\nOn adore pour ${benefit}.${offer}\n\nEnregistrez ce post 📌 et partagez-le à quelqu’un qui en a besoin !\n\n${tags}`,
        `${H(2)} ${em[2]}\n\nRacontez-nous en commentaire 👇${offer}\n\n${tags} #MadeForYou`,
      ];
    case 'facebook':
      return [
        `${em[0]} ${H(0)}\n\nChez ${brand}, nous croyons à ${benefit}${audience}. ${product} est là pour vous accompagner au quotidien.${offer ? `\n\n🎯 ${p.offer.trim()}` : ''}\n\n👉 ${cta}.\n\n${tags}`,
        `📣 ${H(1)}\n\nPourquoi nos clients l’adorent :\n✅ ${benefit}\n✅ Disponible près de chez vous\n✅ Un service client à l’écoute${offer ? `\n\n🎁 ${p.offer.trim()}` : ''}\n\n${cta} — on vous répond rapidement !`,
        `Question du jour ${em[1]} : comment utilisez-vous ${product} ?\n\nPartagez votre astuce en commentaire, les meilleures seront mises en avant sur notre page !${offer}\n\n${tags}`,
      ];
    case 'tiktok':
      return [
        `🎬 SCRIPT (15-20 s)\n[0-3 s] ACCROCHE face caméra : « ${H(0)} »\n[3-10 s] Démonstration : montrer le produit en situation réelle, texte à l’écran « ${benefit} »\n[10-15 s] Preuve : réaction d’un client / avant-après\n[15-20 s] CTA : « ${cta} »${offer ? ` + texte « ${p.offer.trim()} »` : ''}\nSon : tendance du moment\n${tags} #fyp #pourtoi`,
        `🎬 SCRIPT TENDANCE « POV »\nTexte écran : « POV : tu découvres ${product} ${em[0]} »\nPlans : 3 plans rapides (déballage, utilisation, sourire)\nLégende : ${benefit}${offer}\nCTA final : ${cta}\n${tags} #fyp`,
        `🎬 SCRIPT « 3 RAISONS »\n[Intro] « 3 raisons d’adopter ${product} 👇 »\n1. ${benefit}\n2. Pratique au quotidien\n3. Approuvé par nos clients\n[Fin] ${cta}${offer}\n${tags} #astuce`,
      ];
    case 'email':
    default:
      return [
        `Objet : ${H(0)}${offer ? ` ${p.offer.trim()}` : ''}\n\nBonjour,\n\nChez ${brand}, nous avons une bonne nouvelle${audience} : ${product}, pour ${benefit}.${offer ? `\n\nEn ce moment : ${p.offer.trim()}.` : ''}\n\n${cta}.\n\nÀ très bientôt,\nL’équipe ${brand}`,
        `Objet : ${em[2]} Rien que pour vous, ${product}\n\nBonjour,\n\nVous nous faites confiance, et nous voulons vous remercier.${offer ? ` ${p.offer.trim()}.` : ''}\n\nDécouvrez ${product} : ${benefit}.\n\n${cta}.\n\nCordialement,\nL’équipe ${brand}`,
        `Objet : Dernière chance — ${product}\n\nBonjour,\n\nIl ne reste que quelques jours pour profiter de ${product}${offer ? ` (${p.offer.trim()})` : ''}.\n\n${cta}.\n\nL’équipe ${brand}`,
      ];
  }
}

async function aiVariants(p) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const ch = CHANNELS[p.channel] || CHANNELS.facebook;
  const prompt = `Tu es un expert en marketing digital au Sénégal. Rédige 3 variantes distinctes de contenu en français pour le canal ${ch.label} (max ${ch.max} caractères chacune).
Marque : ${p.brand}
Produit : ${p.product || p.brand}
Objectif : ${p.objective}
Ton : ${p.tone}
Public cible : ${p.audience || 'grand public'}
Bénéfice clé : ${p.benefit || 'à déduire du produit'}
Offre : ${p.offer || 'aucune'}
Appel à l'action : ${p.cta || 'à proposer'}
Règles : emojis avec modération, hashtags pertinents si le canal s'y prête, pas d'allégations de santé non vérifiables.
Réponds UNIQUEMENT avec un tableau JSON de 3 chaînes.`;

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!resp.ok) throw new Error(`API IA : ${resp.status}`);
  const data = await resp.json();
  const text = (data.content || []).map((c) => c.text || '').join('');
  const match = text.match(/\[[\s\S]*\]/);
  const arr = JSON.parse(match ? match[0] : text);
  if (!Array.isArray(arr) || arr.length === 0) throw new Error('Réponse IA invalide');
  return arr.slice(0, 3).map(String);
}

async function generate(params) {
  const p = {
    channel: CHANNELS[params.channel] ? params.channel : 'facebook',
    objective: OBJECTIVE_HOOKS[params.objective] ? params.objective : 'notoriete',
    tone: TONE_EMOJIS[params.tone] ? params.tone : 'chaleureux',
    brand: String(params.brand || '').slice(0, 80),
    product: String(params.product || '').slice(0, 120),
    audience: String(params.audience || '').slice(0, 160),
    benefit: String(params.benefit || '').slice(0, 200),
    offer: String(params.offer || '').slice(0, 160),
    cta: String(params.cta || '').slice(0, 120),
  };
  try {
    const ai = await aiVariants(p);
    if (ai) return { source: 'ia', variants: ai };
  } catch (e) {
    console.warn('Génération IA indisponible, utilisation des modèles :', e.message);
  }
  return { source: 'modeles', variants: templateVariants(p) };
}

module.exports = { generate, CHANNELS };
