# Règles de placement de l'ictus — Mocquereau, *Le Nombre Musical* (T.I, ch. VI §3)

Référence : texte intégral vérifié (extraction OCR du PDF, pages 244–249
et index p. 804). Implémentation : `js/rhythm.js` → `placeIctus()`.

## Principe fondateur

L'ictus rythmique tombe **sur la note de repos (thèse)**, pas sur
l'élan. Deux ictus successifs sont **impossibles**. L'épisème —signe
comme indication— **remporte toujours** en cas de conflit.

## I. Notes toujours ictiques (sans exception, §261–262, 265)

| # | Note | Source GABC / détection TexSurge | Code |
|---|------|--------------------------------|------|
| 1 | **Épisème vertical** (`'`) | `note.ictus` | `ictusExplicit` |
| 2 | **Notes à point** (noires) | `note.morae[]` | `hasMora` |
| 3 | **Pressus** (les 2 notes fusionnées → 1 ictus sur la 1ʳᵉ) | oriscus stemmed `O` à l'unisson | `isPressusNote` + transfert |
| 4 | **Notes allongées par l'oriscus** = la note **qui précède** l'oriscus | oriscus explicite (`o`/`O`) ou implicite (pic local sur punctum final) | `isOriscus*` du note suivant |
| 5 | **1ʳᵉ apostropha du strophicus** | `shape === Stropha`, pos 0 | `isStropha` |
| 6 | **Virgas culminantes** (centre ou fin de groupe, note la plus haute) | `shape === Virga` + pitch max du groupe | `shape === Virga` |
| 7 | **Note avant quilisma** | `shape === Quilisma` (`w`) | `isQuilisma` du note suivant |

## II. Règle par défaut : la 1ʳᵉ note de chaque groupe (§263)

*« La première note de tous les groupes, quelle que soit sa forme, à
moins qu'elle ne soit précédée ou suivie d'une note épisématique »*

## III. Exceptions (§264)

| Exception | Condition | Effet |
|-----------|-----------|-------|
| **a)** | La note **finale du groupe précédent** porte un ictus **ou un épisème** (horizontal `_` ou vertical `'`) | La 1ʳᵉ note du groupe **perd son ictus** ; il glisse sur la 2ᵉ note si disponible, sinon la note rejoint le temps composé précédent. **Ne s'applique pas après une barre de phrase/pièce** (`:`/`::`) — seules celles-ci réinitialisent le rythme ; `(,)` et `(;)` sont enjambables |
| **b)** | La **2ᵉ note** du groupe est épisématique | L'ictus glisse sur la 2ᵉ note |
| **c)** | La 2ᵉ note du **podatus/clivis** est longue (pressus, oriscus, point) | La 1ʳᵉ note perd l'ictus (généralisation : toute 2ᵉ note marquée bloque) |
| **d)** | **Salicus** | Ictus sur la **2ᵉ note** (le pes quassus, lui, porte l'appui sur sa 1ʳᵉ note : NM I §73-75) |

## IV. Jamais ictiques

- **Quilisma** : note légère, « jamais ictique » — l'ictus vit sur la
  note précédente (§262, « effet rétroactif sans exception ») ;
- **Oriscus** : note légère de transition, « jamais d'ictus propre » —
  sauf le **pressus** (fusion : ictus sur la 1ʳᵉ note de la paire).

## V. Conséquences sur les temps composés

- Chaque note ictique **ouvre** un temps composé ; les notes
  non-ictiques suivantes jusqu'à l'ictus prochain en font partie.
  La taille se compte en **temps premiers** (point = +1) : binaire = 2,
  ternaire = 3. Une suite de plus de 3 temps est subdivisée
  (`splitRun`, ictus déduits `ictusInferred`).
- **Force des ictus** : 3 obligatoire (épisème vertical, point, pressus,
  pes quassus), 2 règle de neume, 1,5 glissement, 1 défaut. Passe finale :
  deux ictus de suite → le plus faible cède.
- **Enjambement** : un temps composé peut chevaucher `(,)` et `(;)` —
  la barre au milieu d'un beat → repos quasi nul (~0,03 temps).
- **Repos de phrase** (`:`/`::`) : « dans le rythme » — ~2 temps si la
  note suivante est ictique (départ *au posé*), ~1 si non (*au lever*).

## VI. Correspondance avec `rhythm.js`

| Règle du livre | Implémentation | État |
|----------------|----------------|------|
| §261 épisème vertical | `n.ictus` → `ictusExplicit` | ✔ |
| §262a point | `hasMora` | ✔ |
| §262b pressus | `isPressusNote` + transfert d'ictus sur la 1ʳᵉ note (§VIII) | ✔ |
| §262c oriscus-allongé | note précédant oriscus/quilisma marquée, sauf si exception (a) | ✔ |
| §263 1ʳᵉ note de groupe | `firstEligible` | ✔ |
| §264a note précédente marquée | `blockedByPrev` = `ictic.has(prev) \|\| prev.hasEpisema`, levé seulement si `unitLevelBefore ≥ 3` | ✔ |
| §264b 2ᵉ épisématique | `secondMarked/secondEligible` → glissement | ✔ |
| §264c podatus/clivis 2ᵉ longue | couvert par `secondMarked` (mora/pressus/oriscus) | ✔ |
| §264d salicus | classe `Salicus` → ictus `ns[1]` ; scandicus = règle générale (1re note) | ✔ |
| NM I §73-75, §513 pes quassus | 1re note (forme d'oriscus) appuyée : ictus (force 3) + `QUASSUS_BEATS = 1.5` ; le salicus GABC `(gioj)` = Punctum + PesQuassus en hérite | ✔ |
| Gajard p. 43 n. 3 « preceded or followed » | note isolée suivie d'un ictus obligatoire → pas d'ictus par défaut | ✔ |
| Gajard p. 43 n. 3, syllabique | pas d'ictus mécanique par syllabe : découpage `splitRun` avec préférence syllabe finale / accent de dactyle | ✔ |
| §265 virga culminante | `shape === Virga` && pitch max du groupe | ✔ |
| Quilisma/oriscus jamais ictiques | `unmark` final, pressus excepté | ✔ |
| Oriscus implicite (non noté `o`) | heuristique : pic local sur **punctum** final de groupe | ⚠ partiel — les oriscus non écrits dans les neumes composés ne sont pas détectés |
| « Groupe-rythme vs groupe-temps » (ictus final) | déductible : `beatPos === beatSize-1 && ictic` | ✔ (pour Phase 3) |

## VII. Effet sonore (rappel)

L'ictus est **dynamique, pas rythmique** : il n'allonge jamais la note
(`'` ne touche pas `beats`). Son rendu = accent vocal léger et variable
sur la note ictique — Phase 3 (vélocité).
