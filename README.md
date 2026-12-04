# Site des ateliers MMS — installation pas à pas

Site statique (GitHub Pages) + script Google (Apps Script) qui :

1. lit les onglets **Séances** et **Matériel complémentaire** du Google Doc → le site suit le Doc (délai ≤ 10 min) ;
2. affiche en tête de page le **dernier e-mail reçu avec `[MMS]` dans l'objet** (annonce du prochain atelier) ;
3. fournit la version **anglaise** par traduction automatique (titre et description traduits à la main) ;
4. envoie le formulaire **Proposer** dans un canal **Slack**.

Durée : 30 à 45 min. Il faut : un compte Google dédié, un compte GitHub, le droit d'ajouter une application au Slack.

```
index.html        page du site
config.js         réglages (seul fichier à modifier)
snapshot.js       copie de secours du Doc (affichée si le Doc est injoignable)
apps-script/Code.gs   code à coller dans Apps Script
```

---

## Étape 1 — Créer l'adresse des annonces

1. Créer un compte Gmail dédié, par exemple `ateliers.mms.clle@gmail.com` (disponibilité non vérifiée : prendre un nom proche si besoin).
2. Depuis le compte propriétaire du Google Doc : **Partager** le Doc avec cette adresse, rôle **Lecteur**.

Pourquoi Gmail et pas l'adresse de l'université : Apps Script ne peut lire que la boîte Gmail du compte qui l'exécute. Option : une règle de transfert depuis l'adresse universitaire, ou abonner cette adresse Gmail à la liste de diffusion des ateliers (chaque annonce envoyée à la liste met alors le site à jour ; régler `ETIQUETTE_SUJET` sur le préfixe de la liste, ex. `[mms]`).

## Étape 2 — Préparer le Google Doc

1. Vérifier le nom des deux onglets : il doit contenir « Séances » (ou « Programme ») et « Matériel » (ou « Ressources »). Sinon, indiquer les titres exacts à l'étape 4 (`ONGLET_SEANCES`, `ONGLET_MATERIEL`).
2. **Tout le contenu de ces deux onglets devient public.** Pour masquer :
   - une ligne, un élément de liste ou une ligne de tableau : y écrire `#privé` ;
   - un bloc : une ligne `#début-privé` avant, une ligne `#fin-privé` après.
   À masquer au minimum : lien visio, réservation de salle, notes internes.
3. Mise en forme reprise par le site : titres (Titre 1 → section repliable, Titre 2, Titre 3), gras, italique, barré, liens, listes, tableaux (1re ligne en gras = en-tête), couleur de fond des cellules.

## Étape 3 — Créer le webhook Slack

1. Aller sur <https://api.slack.com/apps> → **Create New App** → **From scratch** → nom « Site MMS », choisir l'espace de travail.
2. Menu **Incoming Webhooks** → activer → **Add New Webhook to Workspace** → choisir le canal (ex. `#mms-propositions`) → **Autoriser**.
3. Copier l'URL (`https://hooks.slack.com/services/…`). Ne jamais la mettre dans le site : elle reste dans le script.

## Étape 4 — Installer le script Google

Connecté avec le **compte Gmail dédié** :

1. <https://script.google.com> → **Nouveau projet** → renommer « Site MMS ».
2. Effacer le contenu de `Code.gs`, coller celui de `apps-script/Code.gs`, enregistrer.
3. ⚙ **Paramètres du projet** → **Propriétés du script** → ajouter :

| Propriété | Valeur |
|---|---|
| `EXPEDITEURS_AUTORISES` | adresses des organisateurs, séparées par des virgules (obligatoire : seules elles peuvent publier une annonce) |
| `SLACK_WEBHOOK_URL` | l'URL de l'étape 3 (sans elle, les propositions arrivent par e-mail sur le compte dédié) |
| `ETIQUETTE_SUJET` | facultatif, défaut `[MMS]` |
| `ONGLET_SEANCES`, `ONGLET_MATERIEL` | facultatif, titres exacts des onglets |

4. Dans l'éditeur, choisir la fonction **`tester`** → **Exécuter** → **Examiner les autorisations** → choisir le compte → « Google n'a pas validé cette application » → **Paramètres avancés** → **Accéder à Site MMS** → **Autoriser**.
5. Lire le **Journal d'exécution** : il doit lister les onglets du Doc et la taille du contenu « Séances » et « Matériel ». Une erreur s'y affiche sinon.

## Étape 5 — Publier le script comme application web

1. **Déployer** → **Nouveau déploiement** → ⚙ type **Application Web**.
2. Exécuter en tant que : **Moi** ; Qui a accès : **Tout le monde** → **Déployer**.
3. Copier l'**URL de l'application Web** (se termine par `/exec`).
4. Vérifier : ouvrir cette URL dans un navigateur → un texte JSON commençant par `{"ok":true` s'affiche.

Après toute modification du code : **Déployer** → **Gérer les déploiements** → ✎ → Version : **Nouvelle version** → **Déployer** (l'URL ne change pas).

## Étape 6 — Mettre le site en ligne (GitHub Pages)

1. Sur GitHub : **New repository** → nom `ateliers-mms` → **Public** → **Create**.
2. **Add file** → **Upload files** → déposer `index.html`, `config.js`, `snapshot.js`, `LICENSE`, `README.md` → **Commit**.
3. Ouvrir `config.js` → ✎ → coller l'URL `/exec` dans `ENDPOINT`, mettre l'adresse de l'étape 1 dans `ANNONCE_EMAIL` → **Commit**.
4. **Settings** → **Pages** → Source : **Deploy from a branch** → Branche **main**, dossier **/ (root)** → **Save**.
5. Après 1 à 2 min, le site est à l'adresse `https://<compte>.github.io/ateliers-mms/` (affichée en haut de la page Pages).

Alternative institutionnelle : Huma-Num GitLab Pages (comme le site RFRR), mêmes fichiers.

## Étape 7 — Tester

1. **Annonce** : depuis une adresse autorisée, écrire à l'adresse des annonces avec l'objet `[MMS] Atelier IA et science — jeudi 17/12`. Le corps devient le texte du bandeau ; les lignes du type `Salle : F223` sont mises en gras, les liens sont cliquables, les lignes commençant par `- ` forment une liste. La signature (après `-- `) et l'historique de réponse sont retirés.
   Délai : ≤ 10 min, ou immédiat en exécutant la fonction **`viderCache`** dans l'éditeur.
   Pour vider le bandeau : objet `[MMS] retirer`.
2. **Doc** : modifier une ligne de l'onglet Séances → visible sur le site en ≤ 10 min (`viderCache` pour forcer). Version anglaise : ≤ 6 h.
3. **Proposer** : envoyer une proposition test depuis le site → message dans le canal Slack.

## Au quotidien

- Programme et ressources : on modifie **uniquement le Google Doc**.
- Annonce du prochain atelier : **un e-mail** à l'adresse des annonces, objet avec `[MMS]`.
- Propositions : arrivent dans **Slack**.

## Limites connues

- Quotas Google (compte gratuit) : largement suffisants pour quelques centaines de visites par jour grâce au cache.
- Traduction anglaise automatique : qualité variable sur les titres d'articles et les noms propres.
- Formulaire : protégé par un champ piège, un délai minimal et 20 envois/heure max ; pas de captcha.

Licence : MIT (voir `LICENSE`).
