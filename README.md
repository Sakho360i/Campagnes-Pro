# Campagnes Pro

Plateforme de campagnes digitales multi-marques, entièrement en français :

- **Site vitrine** (`/`) : présentation des services, de la méthode et des marques, avec un formulaire de contact qui crée des prospects.
- **Espace de gestion** (`/app`), protégé par mot de passe :
  - **Tableau de bord** : dépenses, impressions, clics, conversions, taux de clic, coût par conversion, avec des graphiques par jour et par canal et un filtre par marque et par période.
  - **Campagnes** : objectif, canaux, budget, dates, statut, public cible et brief. Une barre montre le budget consommé.
  - **Fiche campagne** : saisie des résultats quotidiens par canal, avec historique et graphique.
  - **Calendrier** : vue mensuelle des campagnes et des contenus programmés.
  - **Contenus** : générateur de 3 propositions par canal (WhatsApp, Facebook, Instagram, script TikTok, SMS, e-mail), avec une bibliothèque, des statuts et une programmation.
  - **Marques** : portefeuille de marques, chacune avec sa couleur, son secteur et sa description.
  - **Prospects** : demandes reçues du site, suivi des statuts et lien WhatsApp direct.
  - **Paramètres** : changement du mot de passe.

Technique : Node.js 18+, Express, PostgreSQL. Aucune étape de compilation n'est nécessaire.

---

## 1. Lancer en local (Windows / PowerShell)

Prérequis : [Node.js 18+](https://nodejs.org) et PostgreSQL. Vous pouvez aussi utiliser directement la base Render (voir plus bas).

```powershell
cd campagnes-pro
npm install
Copy-Item .env.example .env
notepad .env        # renseignez DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm start
```

Ouvrez ensuite :
- http://localhost:3000 pour le site vitrine
- http://localhost:3000/app pour l'espace de gestion (connectez-vous avec ADMIN_EMAIL et ADMIN_PASSWORD)

Les tables sont créées automatiquement au premier démarrage. Les données de démonstration (Valda, Yotox, Déco Maison) sont ajoutées si la base est vide. Pour ne pas les créer, mettez `SEED_DEMO=false` avant le premier lancement.

> Si vous utilisez la base Render depuis votre PC, prenez l'**External Database URL**. Le SSL est activé automatiquement.

## 2. Mettre sur GitHub

```powershell
git init
git add .
git commit -m "Campagnes Pro - version initiale"
git branch -M main
git remote add origin https://github.com/Sakho360i/campagnes-pro.git
git push -u origin main
```

(Créez d'abord le dépôt vide `campagnes-pro` sur GitHub.)

## 3. Déployer sur Render

**Option A — Blueprint (recommandée)** : dans Render, choisissez *New → Blueprint*, puis sélectionnez le dépôt. Le fichier `render.yaml` crée le service web et la base PostgreSQL gratuite. Render vous demandera `ADMIN_EMAIL`, `ADMIN_PASSWORD` et, si vous le souhaitez, `ANTHROPIC_API_KEY`.

**Option B — manuelle** :
1. *New → PostgreSQL* (offre gratuite) et copiez l'**Internal Database URL**.
2. *New → Web Service* et choisissez le dépôt. Build : `npm install`. Start : `npm start`.
3. Ajoutez les variables d'environnement `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL` et `ADMIN_PASSWORD`.

Notes sur l'offre gratuite de Render : le service se met en veille après une période d'inactivité, et le premier chargement prend alors 30 à 60 s. La base gratuite a une durée limitée, donc passez à une offre payante avant d'y mettre des données réelles.

## 4. Génération de contenus par IA (optionnel)

Sans configuration, le générateur utilise des modèles intégrés en français. Ajoutez `ANTHROPIC_API_KEY` pour que les propositions soient rédigées par l'IA Claude. En cas d'erreur de l'API, l'application revient automatiquement aux modèles intégrés.

## 5. Structure

```
src/server.js            serveur Express, sécurité (helmet), fichiers statiques
src/db.js                connexion PostgreSQL, création des tables, données de démo
src/auth.js              connexion (JWT), changement de mot de passe
src/routes/api.js        API : marques, campagnes, résultats, tableau de bord, contenus, prospects
src/contentGenerator.js  générateur de contenus (modèles + IA optionnelle)
public/index.html        site vitrine
public/app.html          espace de gestion
public/js/app.js         interface de gestion
public/css/style.css     styles
render.yaml              déploiement Render
```

## 6. Pistes pour la suite

- Comptes multiples avec des rôles (agence, client par marque)
- Import automatique des statistiques Meta Ads / TikTok Ads
- Envoi direct WhatsApp Business API / SMS depuis la bibliothèque
- Rapports PDF par campagne à envoyer aux clients

## Synchronisation Salesforce (facultative)
Les marques, les campagnes et les demandes du site vitrine partent dans Salesforce via le service
`salesforce-bridge`. Renseignez `SALESFORCE_BRIDGE_URL` (adresse du pont) et `SALESFORCE_BRIDGE_KEY` (la clé
`campagnes-pro` de son `BRIDGE_KEYS`). Sans ces deux variables, rien n'est envoyé.

| Ici | Dans Salesforce | Envoyé quand |
|---|---|---|
| Marque | Compte, type « Marque cliente » | création, modification |
| Campagne | Campagne liée à sa marque : statut, objectif, canaux, public, budget, dates, notes | création, modification |
| Performances | Totaux sur la campagne : impressions, clics, conversions ; dépenses → « Coût réel » | ajout ou suppression d'une ligne |
| Prospect | Lead | création, changement de statut |

- **Toujours la même fiche :** chaque donnée met à jour la même fiche Salesforce (clé : l'id Campagnes Pro).
- **Campagnes de démonstration :** marquées `demo` et jamais envoyées, car leurs performances sont aléatoires.
  Sur une base existante, les 3 campagnes du jeu de démonstration sont marquées une fois au démarrage. Pour en
  garder une comme réelle : `UPDATE campaigns SET demo = false WHERE id = <id>;`
- **Dépenses :** le « Coût réel » est la somme saisie ici, pas un montant rapproché du relevé bancaire ou mobile money.
- **Boîte d'envoi :** la table `salesforce_outbox` (elle remplace `salesforce_sync`, reprise automatiquement).
  Si le pont ou Salesforce est indisponible, l'envoi est réessayé (30 s, 1 min, 2 min… jusqu'à 6 h).
  Les marques partent avant leurs campagnes.
- **Suivi (connecté) :**
  - `GET /api/salesforce` : en attente, bloqués, dernières erreurs ;
  - `POST /api/salesforce/sync-all` : premier branchement, envoie marques, campagnes (hors démo) et prospects ;
  - `POST /api/salesforce/retry` : renvoie les éléments bloqués.
- Supprimer une donnée ici ne la supprime pas dans Salesforce.

## Tests
```bash
npm test
```
Les tests lancent l'API réelle sur une base PostgreSQL embarquée (PGlite, en mémoire) : aucune base à installer.
