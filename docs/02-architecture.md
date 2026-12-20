# Architecture proposée — VoxClamantis

Application web statique (pas de build obligatoire) découpée en modules ES.
Le prototype livré ici est 100 % client-side ; les modules sont découpés pour
pouvoir migrer vers un bundler (Vite) ou du TypeScript plus tard.

## Vue d'ensemble

```
┌─────────────┐   GABC    ┌──────────────────┐   score TexSurge  ┌──────────────┐
│ UI (app.js) │ ────────► │ gabc-score.js    │ ────────────────► │ SVG + groupes│
│ textarea,   │           │ rendu + timeline │                   │ DOM (sync)   │
│ contrôles   │           └──────────────────┘                   └──────┬───────┘
└──────┬──────┘                                                        │
       │                                        ┌───────────────────────┘
       │ événements musicaux                   │ requêtes d'échantillons
       ▼                                        ▼
┌─────────────┐   buffers     ┌──────────────────┐
│ playback.js │ ◄──────────── │ samplebank.js    │ ◄── samples/bank.json
│ ordonnanceur│               │ lookup + cache   │     + WAV (attaque/tenue/release)
│ + highlight │ ────────────► │                  │
└──────┬──────┘   voix Web Audio
       ▼
   AudioContext → destination (volume, pan optionnel)
```

## Modules

### `js/gabc-score.js` — import / analyse / timeline

- `renderScore(ctxt, gabcSource, container)` : `Gabc.createMappingsFromSource`
  → `ChantScore` → `performLayoutAsync` → `layoutChantLines(largeur)` →
  `score.createSvgNode(ctxt)` inséré dans le DOM. Réutilise
  `Gabc.updateMappingsFromSource` pour la réédition à chaud.
- `buildTimeline(score, svg, opts)` : produit un tableau `MusicalEvent[]`
  (voir `docs/03-schemas.md`). Source unique de vérité pour le son **et** le
  surlignage. Basé sur `score.notations`, `getPlaybackPitches()`,
  `Mora`/`HorizontalEpisema`/`NoteShape.Quilisma` — logique de durées
  adaptée de Chant-Of-The-Day (MIT).
- `notationGroups(svg)` : alignement groupes SVG ↔ notations (clefs et
  custodes filtrés), adaptée de `playback.js`.

### `js/samplebank.js` — banque d'échantillons

- Charge `samples/bank.json` (schéma : `docs/03-schemas.md` §2).
- Pour chaque `(midi, rank)` : lazy-load des 3 buffers (attaque, tenue,
  relâchement) via `fetch` + `decodeAudioData`, cache `Map`.
- `resolve(midi, rank)` → `{ note, buffers, transposeSemitones }` :
  1. échantillon exact ;
  2. sinon échantillon le plus proche dans la même octave puis octave
     voisine, si `|Δ| ≤ maxTransposeSemitones` (défaut 6, configurable) ;
  3. sinon `null` → l'événement est signalé « échantillon manquant » et
     ignoré (ou joué transposé si `allowMissingTranspose` et écart plus
     grand, avec avertissement).
- Transposition par `AudioBufferSourceNode.playbackRate = 2^(Δ/12)` —
  dégrade au-delà de ~3 demi-tons ; la banque doit donc couvrir la tessiture.

### `js/engine.js` — moteur audio par échantillons

Web Audio API. Une **voix** = triplet attaque/tenue/release.

- `noteOn(ev, when)` : programme la voix pour la durée `ev.duration`.
- `noteOff` implicite : la durée de la note déclenche le relâchement.
- Attack/tenue/release : voir §3 du plan pour le traitement anti-clic.
- Polyphonie : N voix simultanées (une par note) ; un pool n'est pas
  nécessaire tant que les buffers sont décodés — chaque source est un
  nœud léger. Limite pratique : ~32 voix, largement suffisant.
- Volume global + gain par voix ; panoramique par note possible (non
  utilisé : grégorien monodique centré).
- `suspend()/resume()` pour pause ; `seek(t)` recalcule l'origine du
  scheduler et coupe les voix futures.

### `js/playback.js` — ordonnanceur + synchronisation

- Pré-calcule `step.startTime` (secondes, depuis `AudioContext.currentTime`
  à l'origine) pour chaque événement.
- `setInterval` de lookahead (ex. 25 ms) : tout événement dont
  `origin + start ≤ currentTime + horizon` est passé à `engine.noteOn`.
- Highlight : classe CSS sur le `<g class="ChantNotationElement">` actif +
  teinte de note pour les neumes multi-notes ; auto-scroll doux
  (`scrollIntoView({behavior:'smooth', block:'center'})` à la ligne).
- Seek : clic sur un groupe → `playFrom(stepIndex)` ; barre de progression
  → `seek(seconds)`.

### `js/app.js` + `index.html` + `css/style.css` — UI

- Textarea GABC + bouton « Rendre » ; liste de chants d'exemple.
- Contrôles : lecture/pause/stop, barre de progression, tempo (BPM),
  volume, choix du **registre/jeu** (ex. `Principal`, `Positif`),
  transposition ±12.
- Panneau « Échantillons » : couverture par note, liste des notes
  manquantes et des transpositions utilisées.
- AudioContext créé au premier geste utilisateur (politique autoplay) ;
  `resume()` dans le handler du clic Lecture.
- Mobile : layout flex, SVG `width:100%`, contrôles tactiles ≥44 px.

## Format des événements internes

Voir `docs/03-schemas.md` §1 (`MusicalEvent`). Points clés :

- `pitch` en demi-tons chantés (`getPlaybackPitches()`), pas la hauteur
  écrite — indispensable pour les changements de clef.
- `duration` en secondes dérivée des beats (rythme libre) — une seule valeur
  sert au moteur audio et à la timeline du highlight.
- `groupIndex` / `noteIndex` / `notationIndex` : triplet pour retrouver le
  `<g>` SVG et la `<use>` de note exacts.
- `sounding=false` pour les temps de respiration (barres, `*`).

## Risques techniques principaux

1. **Alignement groupes ↔ notations** : heuristique éprouvée par
   Chant-Of-The-Day mais non garantie par TexSurge → repli : surlignage par
   groupe seulement, puis désactivé si le compte diffère ; jamais de crash.
2. **Clics aux jonctions** : l'attaque réelle d'orgue a une montée en
   ~50–150 ms ; le recouvrement attaque/tenue doit être crossfadé. Le
   relâchement doit chevaucher le début de la note suivante (orgue réel :
   les touches se chevauchent en legato).
3. **Boucle de tenue discrète** : points de boucle fournis dans la banque ;
   crossfade interne de boucle (~10–30 ms) pour éviter le « pompage ».
4. **Tessiture** : au-delà de ±6 demi-tons la qualité chute ; la banque
   réelle doit couvrir do2–la4 par registre.
5. **Timing** : `setTimeout` par étape (comme Chant-Of-The-Day) dérive ;
   l'ordonnanceur sur `currentTime` est précis à ~25 ms.
