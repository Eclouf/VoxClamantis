# Analyse des projets de référence

Date : 2026-12-17. Analyse basée sur les dépôts locaux dans `C:\Users\msergent\Projets\`
(TexSurge, exsurge) et sur les dépôts GitHub (jgabc, Chant-Of-The-Day).

## 1. TexSurge (exsurge-ts)

- **Dépôt** : https://github.com/eclouf/TexSurge — copie locale dans
  `C:\Users\msergent\Projets\TexSurge` (et `exsurge`, la version JS d'origine
  non maintenue).
- **Rôle** : bibliothèque TypeScript qui rend une partition de chant grégorien
  en notation carrée (SVG, canvas ou DOM) à partir de code **GABC**. C'est le
  fork TypeScript d'`exsurge` (bbloomf/exsurge) auquel s'ajoute une API
  d'alignement sur GregorioTeX (`ctxt.gregorio`).
- **Licence** : **MIT** pour le code (copyright Fr. Matthew Spencer, OSJ /
  Benjamin Bloomfield). Les glyphes NABC (`src/nabc/`) et les polices
  `gregorioFonts` extraites des TTF GregorioTeX sont sous **OFL-1.1**
  (`LICENSE-OFL.txt`) — le `package.json` déclare `"MIT AND OFL-1.1"`.
  Aucune copyleft sur le code : réutilisation libre avec attribution.
- **Fonctionnalités pertinentes** :
  - `exsurge.Gabc.createMappingsFromSource(ctxt, gabc)` → mappings
    syllabe → `ChantNotationElement[]` ; `exsurge.Gabc.updateMappingsFromSource`
    pour la réédition à chaud.
  - `new exsurge.ChantScore(ctxt, mappings, true)` puis
    `score.performLayout(ctxt)` / `score.performLayoutAsync(ctxt, cb)` et
    `score.layoutChantLines(ctxt, largeur, cb)`.
  - `score.createSvgNode(ctxt)` (ou `score.createDrawable(ctxt)` → chaîne
    SVG) produit le rendu final.
  - `score.notations` : liste plate de `ChantNotationElement`, chacune avec
    `notes[]`, `isNeume`, `isClef`, `isDivider`, `isAccidental`, `hasNoWidth`,
    `sourceIndex`, `annotation` (le texte de la syllabe).
  - Chaque `Note` expose `pitch` (`Pitch{step,octave}` avec `toInt()` =
    demi-tons), `shape` (`NoteShape` : Default/Virga/Inclinatum/Quilisma/
    Stropha/Oriscus), `shapeModifiers`, `liquescent`, `morae[]`,
    `episemata[]` (HorizontalEpisema), `ictus`, `noteIndex`, `sourceIndex`,
    `sourceGabc`.
  - `score.getPlaybackPitches()` → `Map<Note, number>` : hauteur **chantée**
    en demi-tons, corrigée pour les changements de clef (do/fa) via les
    custodes. C'est exactement ce qu'il faut pour choisir l'échantillon.
  - Marqueurs de temps : `exsurge.Mora`, `exsurge.HorizontalEpisema`,
    `exsurge.NoteShape.Quilisma` sont exportés — utilisables pour calculer
    des durées relatives (rythme « libre » du grégorien).
- **Exsurge vs TexSurge** : `TexSurge` *est* le fork TypeScript d'exsurge.
  Le répertoire `exsurge/` local est l'original JavaScript (plus ancien,
  non maintenu). On utilise **TexSurge uniquement**, comme demandé — pas de
  mélange des deux.

## 2. jgabc

- **Dépôt** : https://github.com/bbloomf/jgabc — application web de
  consultation/copie de GABC (bbloomf.github.io/jgabc) + scripts JS.
- **Licence** : **Unlicense** (domaine public) — aucune contrainte.
- **Fonctionnalités pertinentes** :
  - Corpus GABC structurés (`gabc/`, `psalms/`, `aelf/`, etc.).
  - `js/util.js` et `js/tones.js` : règles de « rythme libre » du grégorien
    (note de base, mora ×2, élargissement avant quilisma, temps de respiration
    aux barres `*`/`:`) et voix Web Audio (`PeriodicWave` + enveloppe) —
    c'est la référence de rythme reprise par Chant-Of-The-Day.
- **Réutilisation** : on ne réutilise pas son code tel quel ; on reprend le
  *modèle de durée* (beats par note) et on s'inspire du corpus pour les
  exemples. L'Unlicense autoriserait une copie, mais le code est organisé
  autour de son propre player, pas d'un moteur d'échantillons.

## 3. Chant-Of-The-Day

- **Dépôt** : https://github.com/financeprofessormckee/Chant-Of-The-Day —
  page statique « chant du jour » avec partition en notation carrée, latin +
  traduction, et lecture **synthétisée** (oscillateur `PeriodicWave`, pas
  d'échantillons).
- **Licence** : **MIT**.
- **Fonctionnalités pertinentes — et confirmées dans le code**
  (`playback.js`, `chant-render.js`, `gabc-to-abc.js`) :
  - `playback.js` (`window.ChantPlayback`) fait tourner **le même objet
    `score` exsurge** pour le son ET le surlignage — audio et highlight ne
    peuvent pas diverger.
  - `notationGroups(svg)` : filtre les `<g class="ChantNotationElement">`
    pour retirer clefs et custodes automatiques ; les groupes restants
    s'alignent 1:1 avec `score.notations` (vérifié sur tout le corpus).
  - Highlight : une syllable = un groupe entier ; dans un neume
    multi-notes, les `<use>` enfants (têtes de notes) s'alignent avec les
    notes sonores → teinte « syllabe » + teinte « note » plus forte.
  - Clic-to-seek : chaque groupe cliquable cherche sa première étape.
  - Rythme : temps par défaut (noire), mora ×2, +0.9 avant épisceme
    horizontal, note avant quilisma ×1.8, respiration 1.3 temps aux barres.
  - API publique : `load/play/pause/toggle/stop/playFrom/setTempo/setVolume/
    buildTimeline/totalDuration/setHighlightAt/notationGroups`.
- **Ce qui ne nous convient pas** : la source sonore est un oscillateur
  périodique (timbre artificiel) — à remplacer par notre moteur
  d'échantillons. Le `setTimeout` par étape est remplacé par un ordonnanceur
  sur `AudioContext.currentTime`.

## 4. Synthèse : réutilisé / adapté / réécrit

| Élément | Statut |
|---|---|
| TexSurge (`dist/texsurge.min.js`, UMD) | **Réutilisé tel quel** (MIT ; polices OFL → conserver `LICENSE-OFT.txt`) |
| Parsing GABC, `score.notations`, `getPlaybackPitches()`, markings (Mora/Episema) | **Réutilisé** via l'API publique TexSurge |
| `playback.js` de Chant-Of-The-Day (highlight, groupes SVG, clic-to-seek, modèle de durées) | **Adapté** (MIT, attribution dans le code) : la source sonore est remplacée par des échantillons ; le scheduler devient un ordonnanceur Web Audio |
| Règles de rythme jgabc/Chant-Of-The-Day (beats, quilisma, barres) | **Réutilisé comme spécification** (domaine public) |
| Moteur audio attaque/tenue/release, banque d'échantillons, transposition bornée | **Réécrit** (nouveau, propre au projet) |
| UI (éditeur, contrôles, panneau d'échantillons) | **Réécrit** |

## 5. Contraintes et risques identifiés

- **Licence** : TexSurge = MIT + OFL-1.1 (fonts). Chant-Of-The-Day = MIT.
  jgabc = Unlicense. Aucune incompatibilité : tout est permissif, il faut
  juste garder les notices (MIT) et la licence OFL pour les polices.
- **Durées** : le GABC ne porte pas de durées chiffrées ; le « rythme libre »
  est déduit des signes (mora, épisceme, quilisma, barres). C'est une
  approximation assumée — la synchronisation audio/partition reste exacte
  par construction puisqu'un seul timeline sert aux deux.
- **Échantillons réels** : aucun n'existe dans les dépôts locaux ni sur
  GitHub (Chant-Of-The-Day synthétise). Il faudra des enregistrements
  d'orgue — voir `docs/03-schemas.md` pour le format de banque et
  `tools/make-placeholder-samples.mjs` pour des placeholders de
  développement clairement étiquetés.
- **Hautes notes / tessiture** : `getPlaybackPitches()` gère les changements
  de clef ; les échantillons doivent couvrir la tessiture réelle des chants
  (~do2–la4) sinon transposition bornée ou silence signalé.
- **Polyphonie** : le grégorien est monodique, mais le moteur doit supporter
  N voix simultanées (futur orgue d'accompagnement, accords).
