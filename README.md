# Site des ateliers M&Ms — installation pas à pas

Site statique (GitHub Pages) + script Google (Apps Script) qui :

1. lit les onglets **Accueil MMS**, **Liste des Séances à Venir et Passées** et **Ressources Générales** du Google Doc → onglets *Infos pratiques*, *Séances* et *Matériel complémentaire* du site (délai ≤ 10 min) ;
2. affiche en tête de page le **dernier message du canal Slack des annonces** (prochain atelier) ;
3. fournit la version **anglaise** par traduction automatique (titre et description traduits à la main) ;
4. poste les propositions du formulaire **Proposer** dans Slack.

Durée : 30 à 45 min. Il faut : le compte Google qui possède le Google Doc, un compte GitHub, être administrateur (ou avoir le droit d'installer des applications) du Slack `atelierdchang-qqu9387`.
Aucune adresse e-mail à créer.

```
index.html             page du site
config.js              réglages (seul fichier à modifier)
snapshot.js            copie de secours du Doc (affichée si le Doc est injoignable)
logo-mms.jpg, logo-mms-192.png, favicon.png   logo
apps-script/Code.gs    code à coller dans Apps Script
```

---

## Étape 1 — Préparer le Google Doc

1. Le script lit les onglets **« Accueil MMS »**, **« Liste des Séances à Venir et Passées »** et **« Ressources Générales »**. Si l'un d'eux est renommé, le script prend le premier onglet dont le titre contient « accueil », « séances » ou « ressources » ; pour un autre nom, indiquer le titre exact à l'étape 3 (`ONGLET_ACCUEIL`, `ONGLET_SEANCES`, `ONGLET_MATERIEL`).
2. **Tout le contenu de ces trois onglets devient public.** Pour masquer :
   - une ligne, un élément de liste ou une ligne de tableau : y écrire `#privé` ;
   - un bloc : une ligne `#début-privé` avant, une ligne `#fin-privé` après.
   À masquer au minimum : lien visio, numéro de téléphone, réservation de salle, budget des intervenants, notes internes.
3. Mise en forme reprise par le site : titres (Titre 1 → section repliable, Titre 2, Titre 3), gras, italique, barré, liens, listes, tableaux (1re ligne en gras = en-tête), couleur de fond des cellules.

## Étape 2 — Créer l'application Slack (un seul jeton pour tout)

1. <https://api.slack.com/apps> → **Create New App** → **From scratch** → nom « Site M&Ms » → espace de travail `atelierdchang-qqu9387` → **Create App**.
2. Menu **OAuth & Permissions** → section **Scopes** → **Bot Token Scopes** → **Add an OAuth Scope**, ajouter :
   - `channels:history` (lire le canal des annonces s'il est public)
   - `groups:history` (idem s'il est privé)
   - `chat:write` (poster les propositions)
   - `users:read` (afficher le nom des personnes mentionnées dans une annonce)
3. En haut de la même page : **Install to Workspace** → **Autoriser**.
4. Copier le **Bot User OAuth Token** (commence par `xoxb-`). Il ne va jamais dans le site, seulement dans le script.
5. Dans Slack, dans le canal des annonces (`C05V9936Q8N`) : taper `/invite @Site M&Ms` et valider. Faire de même dans le canal des propositions s'il est différent.

Compte Slack gratuit : l'application compte pour 1 sur les 10 applications autorisées ; seuls les messages des 90 derniers jours sont visibles, ce qui suffit pour une annonce.

## Étape 3 — Installer le script Google

Connecté avec le **compte Google qui possède le Google Doc** (ou qui y a accès) :

1. <https://script.google.com> → **Nouveau projet** → renommer « Site M&Ms ».
2. Effacer le contenu de `Code.gs`, coller celui de `apps-script/Code.gs`, enregistrer.
3. ⚙ **Paramètres du projet** → **Propriétés du script** → ajouter :

| Propriété | Valeur |
|---|---|
| `SLACK_BOT_TOKEN` | le jeton `xoxb-…` de l'étape 2 (obligatoire) |
| `SLACK_CANAL_ANNONCES` | facultatif, défaut `C05V9936Q8N` |
| `SLACK_CANAL_PROPOSITIONS` | facultatif : ID d'un autre canal pour les propositions (défaut : canal des annonces) |
| `SLACK_MARQUEUR` | facultatif : si le canal sert aussi à discuter, ne retenir que les messages contenant ce marqueur, ex. `[annonce]` |
| `SLACK_AUTEURS` | facultatif : IDs Slack autorisés à publier (profil → ⋮ → Copier l'ID du membre), séparés par des virgules |
| `ONGLET_ACCUEIL`, `ONGLET_SEANCES`, `ONGLET_MATERIEL` | facultatif : seulement si les onglets changent de nom |

4. Dans l'éditeur, choisir la fonction **`tester`** → **Exécuter** → **Examiner les autorisations** → choisir le compte → « Google n'a pas validé cette application » → **Paramètres avancés** → **Accéder à Site M&Ms** → **Autoriser**.
5. Lire le **Journal d'exécution** : il doit lister les onglets du Doc, l'annonce lue dans Slack et la taille du contenu « Séances » et « Matériel ». Une erreur s'y affiche sinon (`not_in_channel` = l'application n'a pas été invitée dans le canal ; `missing_scope` = un droit manque à l'étape 2.2, réinstaller l'application après l'avoir ajouté).

## Étape 4 — Publier le script comme application web

1. **Déployer** → **Nouveau déploiement** → ⚙ type **Application Web**.
2. Exécuter en tant que : **Moi** ; Qui a accès : **Tout le monde** → **Déployer**.
3. Copier l'**URL de l'application Web** (se termine par `/exec`).
4. Vérifier : ouvrir cette URL dans un navigateur → un texte JSON commençant par `{"ok":true` s'affiche.

Après toute modification du code : **Déployer** → **Gérer les déploiements** → ✎ → Version : **Nouvelle version** → **Déployer** (l'URL ne change pas).

## Étape 5 — Mettre le site en ligne (GitHub Pages)

1. Sur GitHub : **New repository** → nom `ateliers-mms` → **Public** → **Create**.
2. **Add file** → **Upload files** → déposer tous les fichiers sauf le dossier `apps-script` (facultatif) → **Commit**.
3. Ouvrir `config.js` → ✎ → coller l'URL `/exec` dans `ENDPOINT` → **Commit**.
4. **Settings** → **Pages** → Source : **Deploy from a branch** → Branche **main**, dossier **/ (root)** → **Save**.
5. Après 1 à 2 min, le site est à l'adresse `https://<compte>.github.io/ateliers-mms/`.

Alternative institutionnelle : Huma-Num GitLab Pages, mêmes fichiers.

## Étape 6 — Tester

1. **Annonce** : poster dans le canal des annonces, par exemple :

   ```
   *Atelier IA et science — jeudi 17/12*
   Salle : F223, 12h45
   Visio : https://…
   • lire l'article avant la séance
   ```

   La **1re ligne devient le titre**, le reste le texte. Repris par le site : gras, italique, liens, listes à puces ; les lignes `Mot : valeur` ont le mot en gras. Les messages des robots (dont les propositions du site) et les réponses en fil sont ignorés. Un message modifié dans Slack est mis à jour sur le site.
   Délai : ≤ 10 min, ou immédiat en exécutant **`viderCache`** dans l'éditeur.
   Pour vider le bandeau : poster `retirer` (ou supprimer le message : l'annonce précédente réapparaît).
2. **Doc** : modifier une ligne de l'onglet Séances → visible en ≤ 10 min (`viderCache` pour forcer). Version anglaise : ≤ 6 h.
3. **Proposer** : envoyer une proposition test depuis le site → message dans le canal Slack.

## Au quotidien

- Programme et ressources : on modifie **uniquement le Google Doc**.
- Annonce du prochain atelier : **un message dans le canal Slack** des annonces.
- Propositions : arrivent dans **Slack**.

## Limites connues

- Quotas Google (compte gratuit) : largement suffisants pour quelques centaines de visites par jour grâce au cache.
- Traduction anglaise automatique : qualité variable sur les titres d'articles et les noms propres.
- Formulaire : protégé par un champ piège, un délai minimal et 20 envois/heure max ; pas de captcha. Si Slack est indisponible, la proposition part par e-mail au compte Google du script.

Licence : MIT (voir `LICENSE`).
