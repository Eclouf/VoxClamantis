# Audit du site VoxClamantis (28/12/2026)

Périmètre : le site lui-même : `index.html`, `css/style.css`, `js/app.js`,
`js/gregobase-ui.js`, `js/gabc-editor.js`, `js/playback.js`,
`js/score-params.js`, et la façon de le servir. La logique musicale
(`docs/11`) et le moteur vocal (`docs/12`) ont leurs propres audits et ne
sont pas repris ici.

Méthode : lecture du code, `npm test` (9 fichiers, tout passe). **Rien n'a
été lancé dans un navigateur** : les points marqués *(à confirmer)* doivent
être vérifiés à l'exécution, en particulier sur mobile.

Niveaux : 🔴 perte de données ou blocage · 🟠 robustesse ou défaut visible ·
🟡 amélioration · ⚪ remarque.

---

## 1. Données et mise en ligne

### 🔴 S1 — Le GABC saisi n'est jamais sauvegardé
> ✅ **Corrigé** : brouillon dans `localStorage` (`vc-gabc`) à chaque modification, à chaque rendu et en quittant la page (`pagehide`) ; restauré au chargement. Bouton « Enregistrer » et Ctrl+S téléchargent le `.gabc`. Vérifié dans Edge : texte restauré après rechargement.
Les réglages sont gardés dans `localStorage`, le texte de l'éditeur non
(`gabc-editor.js` ne mémorise que la vue, les syllabes et la hauteur du
panneau). Au rechargement, `app.js:1442` charge le premier exemple : une
pièce tapée ou ouverte depuis un fichier est perdue si l'onglet est fermé,
rechargé ou planté. Seules les pièces du recueil GregoBase sont protégées.
Il n'y a pas non plus d'alerte `beforeunload`, ni de bouton pour enregistrer
le `.gabc` (Export › GABC ne fait que copier).

Proposition :
- sauvegarde automatique (`vc-gabc`, après 1 s sans frappe), restaurée au
  démarrage avant l'exemple ;
- bouton **Enregistrer .gabc** (téléchargement), et **Ctrl+S** pour cette
  action : c'est ce qu'on attend de Ctrl+S, qui exporte aujourd'hui le SVG
  (`app.js:1373`).

### 🔴 S2 — Rien ne permet encore une mise en ligne publique
- **Échantillons d'orgue** : la licence n'est toujours pas vérifiée
  (C5 de `docs/11`). Les servir sur un site public revient à les
  redistribuer.
- **Code** : pas de fichier `LICENSE` (le README le signale).
- **Déploiement** : les 654 FLAC de `samples/processed/` (≈ 187 Mo) sont
  hors git ; aucune procédure ni script ne décrit quoi copier où.

Proposition : trancher la licence des échantillons avant tout ; s'ils ne
sont pas redistribuables, prévoir un site public **chœur seul** (l'orgue
restant disponible en local). Ajouter une `LICENSE` et une section
« Déployer » au README (fichiers à copier, en-têtes de cache, gzip).

### 🟠 S3 — Gros travail non commité
7 fichiers modifiés et 7 nouveaux (versions 0.24 à 0.28 du moteur vocal,
banc d'essai, outils d'apprentissage). Un commit, même intermédiaire,
évite de perdre plusieurs jours de travail.

---

## 2. Robustesse

### 🟠 S4 — Les erreurs restent invisibles
- Les erreurs des moteurs (orgue, accompagnement, voix) sont ajoutées à
  `#diag` (`app.js:107`, `111`, `153`), dans « Détails techniques », replié
  par défaut. Ce texte grossit sans limite, et `renderDiag()` l'écrase au
  rendu suivant.
- Plusieurs promesses ne sont jamais attrapées : changement de registre
  (`app.js:1020`, échec de chargement de banque), `updateAccompaniment()`
  appelé sans `await` ni `catch` à cinq endroits.
- Aucun gestionnaire global `unhandledrejection` ou `error`.

Proposition : passer par `addLog({ kind: "warn" | "error" })`, déjà prévu
pour cela, et ajouter un gestionnaire global qui journalise toute promesse
rejetée.

### 🟠 S5 — Ancienne version gardée en cache après une mise à jour
Les modules ES (`js/*.js`), le CSS et le worklet sont chargés sans numéro
de version. Après une mise à jour, un navigateur peut mélanger un ancien
`index.html` et un nouveau `app.js` : le code a d'ailleurs déjà des gardes
pour ce cas (`app.js:973`). En local, avec `python -m http.server`, c'est
fréquent.

Proposition : ajouter `?v=<VERSION>` aux URL de `index.html` (script, CSS)
et au worklet ; à défaut, servir `index.html` et `js/` en `no-cache`.

### 🟠 S6 — Taper coupe la lecture
Chaque frappe relance, après 700 ms, un rendu complet qui arrête le
lecteur (`app.js:207`). On ne peut pas corriger une note en écoutant.

Proposition : pendant la lecture, mettre à jour la partition seule et
reconstruire la timeline au prochain ▶ (ou à l'arrêt), avec un petit
indicateur « modifié depuis la lecture ».

---

## 3. Polices, exports, confidentialité

### 🟠 S7 — Polices Google chargées à chaque visite, et double rendu
> ✅ **Corrigé** : polices dans `vendor/fonts/` (woff2 latin et latin étendu, OFL) ; `preloadFonts()` charge avant le premier rendu toutes celles qu'utilisent les réglages (la lettrine utilise IM Fell English). Vérifié dans Edge : seul le site lui-même est contacté, un seul rendu à l'ouverture. La fenêtre GregoBase indique qu'elle interroge gregobase.net.
Sans police choisie, `cssFontFamily()` demande **EB Garamond** à
`fonts.googleapis.com` (`score-params.js:265`). Deux conséquences :
- **chaque ouverture fait deux rendus complets** : la police arrive après
  le premier, et `setFontLoadedHandler` (`app.js:1166`) remet tout à zéro ;
- **l'adresse IP de chaque visiteur part chez Google**. En Europe, ce
  chargement sans consentement a déjà été jugé contraire au RGPD
  (LG München, janvier 2022).

Proposition : héberger EB Garamond et IM Fell English dans `vendor/fonts/`
(licence OFL, redistribution permise), les précharger
(`<link rel="preload">`), et attendre `document.fonts.load()` avant le
premier rendu. Cela règle les deux problèmes et permet l'usage hors ligne.

### 🟠 S8 — Exports SVG et PNG sans les polices des paroles *(à confirmer)*
Le SVG exporté référence la police par son nom sans l'incorporer : sur une
machine qui ne l'a pas, les paroles changent de police. Pour le PNG, le SVG
passe par une `<img>`, qui ne peut charger aucune police externe : les
paroles y sont probablement toujours en police de secours.

Proposition : incorporer les `@font-face` (en base64) dans un `<style>` du
SVG exporté ; le PNG en hérite. Pour vérifier : exporter un PNG et comparer
les paroles à l'écran.

---

## 4. Accessibilité et clavier

### 🟡 S9 — Onglets incomplets
Les onglets des Réglages et de GregoBase ont `role="tab"`, mais ni
`aria-controls` ni `role="tabpanel"`, et pas de navigation par flèches.
Les sous-onglets de Partition, eux, l'ont déjà (`app.js:1328`) : reprendre
le même code.

### 🟡 S10 — Raccourcis de lecture manquants
- Pas d'**Espace** pour lecture / pause (hors éditeur), ni d'**Échap** pour
  arrêter.
- Cliquer une note pour lancer la lecture marche à la souris seulement
  (groupes SVG sans `tabindex`).
- Aucune aide qui liste les raccourcis (Ctrl+Entrée, Ctrl+\`, Ctrl+S).

### 🟡 S11 — Divers
- Pas de `prefers-reduced-motion` (défilement doux entre pages, tiroirs
  mobiles).
- Le bouton « Varier » est à l'intérieur du `<label>` « Graine »
  (`index.html:290`) : à sortir du label.
- La barre de progression appelle `seek()` à chaque événement `input`
  (`app.js:813`) : pendant qu'on la fait glisser, cela fait des dizaines de
  repositionnements. Appliquer le `seek` au `change`, et n'afficher que le
  temps pendant le glissement.

---

## 5. Interface

### 🟡 S12 — Libellés dépassés
- Titre de la page « GABC · partition · orgue » et sous-titre « GABC ·
  orgue » (`index.html:6`, `45`) : le chœur n'y figure pas.
- Info-bulle de « Interprétation Solesmes » : « toujours appliquée au
  **futur** moteur vocal » (`index.html:289`). Le moteur vocal existe.

### 🟡 S13 — Petites gênes
- Réglages ouverts à chaque chargement, sans mémoriser le choix : ils
  prennent de la hauteur à la partition.
- Thème appliqué par le module, après le premier affichage : flash clair
  en mode sombre. Un script de trois lignes dans le `<head>` l'évite.
- Pas de favicon (requête 404 à chaque chargement) ni de
  `<meta name="description">`.
- `kyrie7.gabc` et `re1.gabc` à la racine : un dossier `examples/`
  rangerait le dépôt.

### ⚪ S14 — Mobile *(à confirmer)*
Le CSS prévoit des tiroirs sous 900 px, mais la barre des Réglages (4
onglets, nombreux contrôles) n'a pas de règle propre. À essayer sur un
téléphone avant toute mise en ligne.

---

## 6. Code et tests

### 🟡 S15 — `app.js` fait tout (1 452 lignes)
État, audio, rendu, exports, transposition, accompagnement, réglages de
partition, panneaux, thème. Découpage proposé, sans changer le
comportement : `exports.js` (SVG, PNG, audio), `transpose.js`,
`settings-ui.js` (onglets, paramètres de partition), `panels.js`
(panneaux, redimensionnement, thème). Pas urgent ; utile avant d'ajouter
S1, S6 et S10.

### 🟡 S16 — L'interface n'est pas testée
Les 9 tests couvrent le moteur, pas la page. Un test de fumée avec un
navigateur sans écran (ouvrir le site, rendre l'exemple, vérifier qu'il y a
des notes dans le SVG, lancer un export WAV) attraperait les régressions
de câblage. Le brancher sur `npm test` ou sur une CI.

### ⚪ S17 — Poids de la page : acceptable
≈ 1,1 Mo de JavaScript au chargement (TexSurge 529 Ko, CodeMirror 171 Ko,
code du projet 432 Ko non minifié) ; lamejs n'est chargé que par le worker
MP3. Avec gzip côté serveur, pas besoin d'outil de build.

---

## 7. Ordre proposé

1. **S1** : sauvegarde automatique du GABC, bouton et Ctrl+S
   « Enregistrer ». Petit travail, risque de perte réel.
2. **S3** : commiter le travail en cours.
3. **S4** : erreurs dans le journal, gestionnaire global.
4. **S7** : polices hébergées localement (supprime le double rendu et
   l'appel à Google), puis **S8** (exports).
5. **S5** : numéro de version dans les URL.
6. **S6, S10** : lecture et clavier.
7. **S9, S11, S12, S13** : finitions.
8. **S2** : avant toute mise en ligne publique (licences, procédure de
   déploiement, essai mobile S14).
