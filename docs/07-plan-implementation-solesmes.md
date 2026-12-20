# Plan de travail — Mise en œuvre de la rythmique Solesmes

Objectif : faire jouer l'orgue selon la *Méthode de Solesmes*
(Gajard 1960 + Mocquereau, *Nombre Musical* t. I–II). Références :
`docs/05-interpretation-solesmes.md`, `docs/06-nombre-musical.md`.

## État des lieux

| Couche | Aujourd'hui | Manquant |
|---|---|---|
| **Durées** | beat égal ±12 %, mora ×2, épiscème +0.4, note avant quilisma 1.8, cadence finale, rests fixes 1.3 | Repos hiérarchisés, mora ×2/×3, distinction épisème horizontal/vertical, valeurs propres aux neumes (pressus, strophicus, oriscus, salicus) |
| **Structure rythmique** | aucune | Temps composés (groupes 2/3), ictus, groupes-rythmes vs groupes-temps, incises/membres/phrases |
| **Expression** | aucune (velocities constantes) | Accent latin (montée douce + crescendo modéré + arche arrondie), ligne dynamique suivant la mélodie, tempo flexible, notes aiguës « légères » |
| **Moteur** | noteOn/noteOff par événement, crossfade, queues réelles | vélocité par note, nuances d'attaque, legato déjà OK |

> État au 18/12/2026 : phases 0 à 3 faites (voir `docs/11-audit-projet.md`) ;
> reste la vélocité dans `extend()` (M10, voix), le timbre, la validation à l'écoute.

## Phase 0 — Audit des données TexSurge (prérequis)

Vérifier ce que `score.notations` expose réellement pour chaque note :

- [x] `n.episemata` : distinguer **épisème horizontal** (expression) vs
      **vertical** (ictus) — classes `exsurge.HorizontalEpisema` /
      `VerticalEpisema` ?
- [x] `n.morae` : types de mora (punctum vs mora vocis ?)
- [x] `n.shape` : enum `NoteShape` complet — pressus, strophicus
      (distropha/tristropha), oriscus, salicus, quilisma, liquescent
- [x] Ponctuation GABC : `,` `;` `:` `::` = quelles notations
      (barres, fins de phrase) ?
- [x] `getPlaybackPitches()` : hauteurs par note (déjà utilisé)

**Livrable** : tableau `note → features` fiable. *Tout le reste dépend
de ça.* Risque : certaines features (pressus/strophicus) peuvent ne pas
être exposées → fallback sur le GABC brut ou les glyphes SVG.

## Phase 1 — Analyseur rythmique (`js/rhythm.js`, nouveau)

Transformer la timeline plate d'`events` en structure rythmique :

- [x] **Segmentation en temps composés** : regrouper les notes par
      syllabe puis par 2/3 (temps binaire/ternaire) — règle « 1-2 / 1-2-3 »
- [x] **Placement des ictus** (règles Mocquereau §III) :
  épisème vertical > note longue (point, pressus) > 1ʳᵉ note de groupe ;
  exceptions (2 ictus impossibles, glissement sur 2ᵉ note, podatus/clivis
  à 2ᵉ note longue, salicus → ictus sur 2ᵉ note)
- [x] **Groupes-rythmes vs groupes-temps** : un groupe est « rythme »
      s'il porte l'ictus final, « temps » sinon
- [x] **Hiérarchie textuelle** : incise (virgule) < membre (point-virgule)
      < phrase (deux-points) < pièce (`::`) — via les notations de
      ponctuation GABC
- [x] **Cadençage** : détection des finales d'unité pour repos et
      cadence

**Livrable** : chaque `MusicalEvent` enrichi de
`{ ictus, compoundBeat:{index,pos,size}, groupKind, unitLevel }`.

## Phase 2 — Durées selon la méthode

- [x] **Repos hiérarchisés** : `REST_BEATS` variable selon
      `unitLevel` (incise ~1.2, membre ~1.5, phrase ~2.0) au lieu de 1.3
      fixe — « la durée du repos est en raison de l'importance du rythme »
- [x] **Mora vocis à 3 niveaux** : ×2 fin d'incise/membre, ×3 fin de
      phrase/pièce, simple nuance (sans point) en cadence féminine —
      nécessite de savoir si la mora porte sur une unité majeure
- [x] **Épisème horizontal vs vertical** : horizontal = +0.4 expressif ;
      vertical = marque d'ictus (traiter comme note longue, ictus)
- [x] **Neumes particuliers** (selon dispo Phase 0) :
  pressus = tenue unique ~2 temps ; strophicus = 2–3 temps avec
  répercussion légère ; oriscus/salicus = notes légères court terme

## Phase 3 — Expression (couche dynamique)

- [x] **Vélocité par événement** : `ev.velocity` calculé dans
      `buildTimeline` (couche pure, testable) puis passé à
      `engine.noteOn`
- [x] **Accent latin** : pour chaque groupe verbal, montée douce vers
      la syllabe accentuée — crescendo modéré ∝ nb de syllabes
      antétoniques ; sommet = arche arrondie (pas d'attaque dure) ;
      retombée douce sur la finale
- [x] **Ligne dynamique = ligne mélodique** : crescendo sur montée,
      decrescendo sur descente, par petites unités (Gajard §A7)
- [x] **Notes aiguës** : sommet de phrase abordé en crescendo puis
      émis retenu (velocité slightly lower maisAttack douce) — « ni fort
      ni faible »
- [x] **Tempo flexible** : léger ralentissement avant les cadences
      majeures, micro-variation continue (±3-5 %) corrélée à la pente
      mélodique — *optionnel, phase tardive*

## Phase 4 — Moteur (`js/engine.js`)

- [x] `noteOn(midi, when, dur, velocity)` : gain d'attaque proportionnel
      à la vélocité (attack + chiff)
- [ ] Légère variation de timbre avec la vélocité (equalizer léger ou
      gain du chiff) pour « humaniser »
- [ ] Vérifier que legato/extend respecte la vélocité de la note
      prolongante

## Phase 5 — Validation

- [x] `tools/test-timeline.mjs` étendu : assertions sur ictus, hiérarchie
      des rests, vélocités (bornes, monotonie des crescendi)
- [ ] Tests headless des 3 exemples + un Gloria complet avec les
      ponctuations `, ; : ::`
- [ ] Comparaison chiffrée : répartition des durées par unité,
      vélocité moyenne par classe (ictique fort/faible)
- [ ] Validation à l'écoute par l'utilisateur (orgue réel)

## Ordre recommandé et dépendances

```
Phase 0 (audit TexSurge)
   └─→ Phase 1 (analyseur)  ──→ Phase 2 (durées)
                              └─→ Phase 3 (expression)
                                     └─→ Phase 4 (moteur)
                                            └─→ Phase 5 (validation)
```

- **Phases 2 et 3** peuvent se faire en parallèle après Phase 1.
- **Phase 4** est petite (quelques lignes) — à faire en fin de Phase 3.
- **Phase 5** en continu : tests headless à chaque phase.

## Risques / points d'attention

- **Complexité de l'ictus** : les règles d'exception sont nombreuses ;
  implémenter d'abord le cas nominal (épisème vertical > note longue >
  1ʳᵉ note), affiner ensuite.
- **TexSurge** peut ne pas exposer pressus/strophicus → vérifier en
  Phase 0 avant de promettre ces durées.
- **Aléatoire vs structure** : le jitter ±12 % reste, mais ne doit pas
  masquer les durées structurelles (mora, cadence) — jitter seulement
  sur le temps simple de base.
- **Performance** : l'analyse est O(n), négligeable ; la vélocité est
  pré-calculée dans la timeline, pas au moment du scheduling.
