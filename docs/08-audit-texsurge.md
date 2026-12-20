# Phase 0 — Audit TexSurge : ce qui est exposé pour l'interprétation Solesmes

Vérifié par parsing réel de GABC dans Node (vendor/texsurge.min.js).

## 1. Structure exposée par `score.notations`

Chaque `notation` = **un neume** (groupe de notes d'une syllabe) :

- `notation.constructor.name` → type de neume : `Punctum`, `Clivis`,
  `Podatus`, `PesQuassus` (salicus !), `Distropha`, `Apostropha`,
  `Virga`, `Oriscus`, `Scandicus`, `Porrectus`, `Torculus`,
  `PunctaInclinata`, `FusedNeume`, etc.
- `notation.notes[]` → notes du neume, avec :
  - `note.pitch.toInt()` + `score.getPlaybackPitches()` (hauteurs chantées)
  - `note.sourceGabc` → token GABC brut (fallback universel)
  - `note.shape` → `NoteShape` : `0 Default, 1 Virga, 2 Inclinata,
    3 Quilisma, 4 Stropha, 5 Oriscus`
  - `note.shapeModifiers` → bitfield `{Ascending:1, Descending:2,
    Cavum:4, Stemmed:8, Linea:16, Reverse:32}`
  - `note.ictus` → objet `Ictus` **uniquement si `'` explicite**
  - `note.episemata[]` → `HorizontalEpisema` (l'épisème horizontal)
  - `note.morae[]` → `Mora` (le point rythmique)
  - `note.liquescent`, `note.fused`, `note.quadratum`,
    `note.quilismaQuadratum`
- `notation.firstOfSyllable`, `firstOfParentheses`
- Ponctuation : `(,)`→`QuarterBar`, `(;)`→`HalfBar`, `(:)`→`FullBar`,
  `(::)`→`DoubleBar` — **la hiérarchie des unités est directement
  disponible** pour les rests et la mora vocis.

## 2. Correspondance GABC → neumes (confirmée par tests)

| GABC | Résultat TexSurge | Neume Solesmes |
|------|-------------------|----------------|
| `w` / `W` | `shape=Quilisma` (3) | quilisma |
| `s` | `shape=Stropha` (4) | stropha (strophicus) ; `css` → neume `Distropha` |
| `v` / `V` | `shape=Virga` (1) | virga |
| `o` | `shape=Oriscus` (5), sm=0 | oriscus |
| **`O`** | `shape=Oriscus` (5), **sm=8 (Stemmed)** | **composant du pressus** |
| `ggOf` | Clivis `[g, gO(stemmed), f]` — gO à l'unisson de g | **pressus** : 2 notes à l'unisson, la 2ᵉ stemmed-oriscus |
| `fgoh` | neume **`PesQuassus`** `[f, go, h]` | **salicus** (pes brisé) |
| `.` | `Mora` | point rythmique / mora vocis |
| `_` | `HorizontalEpisema` | épisème horizontal (expression) |
| `'` | `Ictus` | **épisème vertical = ictus explicite** |
| `q` | `quadratum` | punctum quadratum |
| `=` | `linea` | linea plicata |
| `~` `<` `>` | `liquescent` | liquescent mineure/asc./desc. |
| `@` | `fused` | note fusionnée (rare : 2 fichiers du corpus) |
| `-` (préfixe) | `liquescent=InitioDebilis` | initio debilis |

## 3. Réponses aux questions de l'utilisateur

**Pressus** : vous avez raison — pas de lettre dédiée « pressus » en
GABC. Il se forme par **deux notes à l'unisson à la jonction de deux
neumes** : la 2ᵉ porte le suffixe `O` (oriscus **avec hampe** = la
virga de l'apostropha). `(ggOf)` = pressus sur sol. Côté TexSurge on le
détecte sans ambiguïté : `shape===Oriscus && shapeModifiers&8 &&
pitch === pitch note précédente`. Mocquereau T.I ch.VIII confirme :
fusion de 2 notes en 1 son de 2 temps, ictus sur la 1ʳᵉ.

**Salicus** : `fgoh` → TexSurge le reconnaît directement comme neume
`PesQuassus`. Ictus sur la 2ᵉ note (Mocquereau).

**Strophicus** : suffixe `s` → `shape=Stropha` ; `css` → neume
`Distropha` (2 notes), tristropha = 3 notes stropha.

**Oriscus simple** : `o` (sans hampe).

**Quilisma** : `w` — confirmé (`gw` = quilisma sur sol, comme vous le
disiez ; 34 occurrences dans votre corpus).

## 4. Ce qui N'EST PAS exposé → à implémenter dans `rhythm.js`

| Besoin | Solution |
|--------|----------|
| **Ictus automatique** | `'` explicite rare → appliquer les règles Mocquereau : épisème vertical (`n.ictus`) > note longue (mora, pressus, stropha) > 1ʳᵉ note de groupe, avec les exceptions (ictus glissé, podatus/clivis 2ᵉ note longue, oriscus jamais ictique, salicus→2ᵉ note) |
| **Mora vocis vs punctum** | Les deux sont `Mora` → distinguer par position : dernière note d'un groupe + niveau de ponctuation (`QuarterBar`=incise, `HalfBar`=membre, `FullBar`/`DoubleBar`=phrase/pièce) → ×2 / ×3 / nuance |
| **Épisème horizontal vs vertical** | Déjà séparés : `episemata[]` (horizontal) vs `ictus` (vertical) ✔ |
| **Cadences féminines/masculines** | Déduire de la place de l'accent… non disponible → heuristique : dernière syllabe du mot (texte entre groupes) ou terminaison du groupe |
| **Hauteur relative pour la dynamique** | `getPlaybackPitches()` donne les hauteurs chantées → calculer montées/descentes par unité |
| **Accent du mot latin** | Le texte syllabique est dans les notations (`annotation`/`lyrics`) → repérable, mais l'accent tonique exige une analyse du mot (règles : pénultière sauf exceptions) — faisable par heuristique sur la syllabe |

## 5. Contraintes / pièges

- `buildTimeline` actuel itère `score.notations` **à plat** ; pour la
  Phase 1 il faudra itérer **par neume** (`notation.notes`) puis par
  note — restructuration nécessaire mais compatible avec `push()`.
- Les `TextOnly`/`ChantLineBreak`/barres = `sounding:false` → rests
  (déjà géré).
- `getPlaybackPitches()` retourne une Map par objet Note — déjà utilisé.
- Le `sourceGabc` permet un fallback si un cas limite n'est pas exposé.

## 6. Verdict Phase 0

✅ **Tout le nécessaire est disponible** : types de neumes, formes de
notes (dont pressus via `O`+unisson et salicus via `PesQuassus`),
épisème horizontal/vertical, mora, ponctuation hiérarchisée,
firstOfSyllable. Seul l'**ictus automatique** et la **classification
mora vocis** restent à écrire — c'est exactement le cœur de
`rhythm.js` (Phase 1), conforme au plan.
