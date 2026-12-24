# Audit du projet VoxClamantis (18/12/2026)

Périmètre : `js/*` (environ 2 470 lignes), `tools/*`, `docs/*`, `samples/`,
`index.html`. Méthode : lecture complète du code et exécution des 8 scripts
`tools/test-*.mjs`. Rien n'a été lancé dans un navigateur : les points
marqués *(à confirmer)* doivent être vérifiés à l'exécution.

Niveaux de gravité :
- 🔴 bloquant ou faux ;
- 🟠 logique contestable ou incohérence ;
- 🟡 dette technique ;
- ⚪ remarque.

---

## 1. Problèmes bloquants

### 🔴 C1 — Le rendu échoue tant que l'audio n'est pas initialisé
> ✅ **Corrigé** : `initAudio()` crée le contexte (suspendu) et le moteur dès le rendu ; `ensureAudio()` ne fait plus que les démarrer.

`render()` ([app.js:134-135](../js/app.js#L134-L135)) appelle `loadBank()` puis
`state.engine.bank = bank`. Or `state.audioCtx` et `state.engine` ne sont
créés que par `ensureAudio()`, et seuls ▶, ■ et « Test » l'appellent. Le
bouton « Rendre la partition » et l'aperçu en direct ne l'appellent pas.

Ce qui se passe au premier rendu :
- `new SampleBank(null)` est créée **et mise en cache** dans `state.banks` ;
- `state.engine.bank` lève alors une `TypeError` : « Échec du rendu », et
  aucun player n'est créé ;
- les rendus suivants réutilisent la banque en cache avec `ctx = null`. Le
  décodage `decodeAudioData` échoue, donc toutes les notes peuvent être
  considérées comme manquantes.

Correctif : créer l'`AudioContext` et le moteur dans `render()` (un contexte
suspendu est autorisé sans geste de l'utilisateur), ou passer le contexte à
la banque au moment de la lecture. *(À confirmer en navigateur.)*

### 🔴 C2 — Le texte des syllabes est toujours vide
> ✅ **Corrigé** : `js/notation.js` (`syllableMap`) lit `lyrics[]` avec la lettrine et propage la syllabe sur les mélismes. Chaque événement porte `syllable`, `syllableStart`, `wordPos`, `wordIndex` et `syllableIndex`.

`syllableText()` ([gabc-score.js:238](../js/gabc-score.js#L238)) et
`syllableOf()` ([rhythm.js:18](../js/rhythm.js#L18)) lisent `notation.annotation`.
C'est l'annotation placée au-dessus de la portée. Les paroles sont dans
`notation.lyrics[]`.

Les tests le confirment : toutes les notes affichent `''`.

Conséquences :
- **la synthèse vocale est impossible en l'état** (aucun phonème) ;
- l'accent tonique latin (Gajard A4) ne peut pas être calculé.

C'est le prérequis n° 1 du plan vocal (`docs/10`).

### 🔴 C3 — La timeline n'est pas déterministe
> ✅ **Corrigé** : `js/rng.js` (mulberry32). `buildTimeline({ seed })` et `applyExpression(events, rand)` l'utilisent. Dans l'interface, la graine est réglable (Réglages › Interprétation, bouton « Varier »).

Les fonctions suivantes utilisent `Math.random()` sans graine :
- jitter ±12 % ;
- repos ;
- mora vocis ;
- enjambements ;
- vélocités.

Conséquences :
- les tests ne peuvent rien affirmer : `test-timeline` donne 41,7 s, puis
  42,9 s, puis 42,2 s pour la même pièce ;
- `render()` construit la timeline **deux fois** (recentrage du registre,
  [app.js:138-154](../js/app.js#L138-L154)) et obtient deux interprétations
  différentes ;
- un futur export `.ds` vers DiffSinger ne serait pas reproductible.

Correctif : un PRNG à graine (de type mulberry32), avec la graine dans
`opts`, affichée et réglable.

### 🔴 C4 — Préchargement incomplet : des notes partent en retard
> ✅ **Corrigé** : `SampleBank.preload()` décode toutes les variantes. `prepare()` l'utilise, et il est relancé quand la transposition ou le registre change. `_noteOn` recale les départs tardifs : la fin de la note est conservée, et une note entièrement passée est sautée (`engine.late`).

- `prepare()` ([engine.js:48](../js/engine.js#L48)) appelle `bank.resolve(m)`, qui
  tire **une** variante au hasard et ne décode que celle-là.
- À la lecture, `noteOn` en tire **une autre**
  ([samplebank.js:640](../js/samplebank.js#L640)), soit jusqu'à 8 variantes par
  note : le fetch et le décodage d'un échantillon 24 bits se font pendant la lecture.
- `_noteOn` attend (`await`) puis programme à `when`, sans le recaler
  après l'attente. Si `when` est déjà passé, la note démarre en retard et les
  rampes de gain sont planifiées dans le passé (clics, notes tronquées).

Correctif :
- `prepare()` précharge toutes les variantes, ou bien la variante est tirée
  une fois et mémorisée sur l'événement ;
- `when = max(when, ctx.currentTime + ε)` après l'`await`.

### 🔴 C5 — Licences et dépôt
> 🟡 **En partie corrigé.**
> - `.gitignore` ajouté : `samples/audio/`, `samples/processed/`, `__pycache__/`. L'audio reste à héberger hors git (LFS ou stockage externe).
> - Exemples : seul *Hodie nobis caelorum* (Liber Usualis p. 375, `re1.gabc`) est proposé ; les trois exemples inventés sont retirés. `hodie.gabc`, doublon fautif (« hómimen », `\_` échappés), a été supprimé.
> - ⚠️ **Reste à faire par vous** : vérifier la licence des échantillons d'orgue avant toute publication, puis faire le premier commit.

- **Échantillons d'orgue** : jeu gratuit d'un auteur tiers, en général
  gratuit pour un usage personnel avec **redistribution restreinte**.
  Héberger les échantillons sur un
  site web revient à les redistribuer : vérifier la licence exacte avant
  toute publication.
- **Aucun `.gitignore`** et aucun commit : `samples/audio` (1,2 Go) et
  `samples/processed` (886 Mo, généré) seraient versionnés au premier
  `git add .`.
  - Ignorer `samples/processed/`, `tools/__pycache__/`, les WAV sources.
  - Utiliser Git LFS ou un stockage externe pour l'audio.
- **Exemples intégrés** ([app.js:8-18](../js/app.js#L8-L18)) :
  - « Veni Emmanuel » n'est pas un chant grégorien du répertoire (c'est une
    hymne processionnelle tardive) ;
  - le « Gloria (extrait) » est inventé : un Gloria ne contient ni
    *alleluia* ni *Euouae*.

  Pour un outil Solesmes, ces exemples sont trompeurs. Il faut les remplacer
  par des pièces authentiques transcrites du Liber ou du Graduale (domaine
  public), à l'image de `re1.gabc`.

---

## 2. Logique musicale (méthode de Solesmes)

### 🟠 M1 — Les temps composés comptent des notes, pas des temps premiers
> ✅ **Corrigé** (`rhythm.js` : `temps`, `splitRun`, `compoundBeats`).
> - Les temps composés se comptent en temps premiers : un point vaut +1.
> - Une suite de plus de 3 temps est découpée en 2 et 3 par programmation dynamique ; les ictus ainsi déduits portent la marque `ictusInferred`.
> - Préférence de Gajard (p. 43, n. 3) : en chant syllabique, l'ictus va sur les syllabes finales des mots et sur l'accent des dactyles ; en chant orné, sur la 1re note d'un neume. En chant syllabique, il n'y a donc plus d'ictus mécanique sur chaque syllabe.
> - En début de phrase, le découpage choisit entre une levée et un ictus d'emblée.
> - Seul cas restant au-delà de 3 temps : une note à double point (3 temps) suivie d'une levée après une barre.

`compoundBeats()` ([rhythm.js:231](../js/rhythm.js#L231)) classe un groupe en
`binary` ou `ternary` selon le **nombre de notes**. Or une note pointée vaut
2 temps premiers.

Exemple : `(d.)` suivi d'un *Qui(g)* non ictique est classé « binaire »,
alors qu'il fait 3 temps.

De plus, les groupes de plus de 3 notes sans ictus (`oversized`) ne sont
**jamais subdivisés**. La règle de base « 1-2 / 1-2-3 » (Gajard A2,
Mocquereau) n'est donc pas garantie : 4 punctums donnent un seul temps
composé de 4.

### 🟠 M2 — Mora vocis et enjambement se contredisent
> ✅ **Corrigé** : `rhythm.js` calcule `enjambedAfter` une seule fois. La mora vocis et la pause de barre utilisent toutes deux ce critère : une barre enjambée n'a ni mora vocis ni pause.

La dernière note avant une barre reçoit la mora vocis : ×1,8 à ×2,6
([gabc-score.js:340](../js/gabc-score.js#L340)). Ensuite, la passe d'enjambement
([gabc-score.js:410](../js/gabc-score.js#L410)) déclare la même barre « au milieu
d'un temps composé » et réduit le repos à 0,03 temps.

Une même barre est donc traitée à la fois comme une **fin d'unité**
(allongement) et comme une **liaison** (aucune pause). Il faut décider de
l'enjambement **avant** d'appliquer la mora vocis.

### 🟠 M3 — Arsis et thèse inversés par rapport à la documentation
> ✅ **Corrigé** d'après Gajard, pp. 53-55.
> - Ictus arsique : plus d'élan, un peu plus de force, léger élan du tempo.
> - Ictus thétique : plus retenu, moins de force, léger ralenti.
> - Décision : d'abord la mélodie (direction du temps composé et de l'ictus suivant), si sa ligne est nette ; sinon le texte (accent tonique → arsique, syllabe finale → thétique). La thésis clôt toujours l'unité.
> - Chaque ictus reçoit `ev.ictusKind`. La ligne de `docs/05` était juste ; c'est le code qui avait inversé arsis et thèse.

`expression.js` donne plus d'accent à l'ictus thétique (`ICTUS_THESE = 0.13`)
qu'à l'ictus arsique (`ICTUS_ARSIS = 0.07`).

Or `docs/05` (Gajard A5) dit l'inverse :
- ictus arsique : « plus d'élan… parfois un peu plus de force » ;
- ictus thétique : « retenu… moins de force ».

Un des deux est faux : trancher en citant la source (Gajard ou Mocquereau,
avec la page).

Par ailleurs, l'arsis et la thèse sont déduites du seul intervalle avec la
note précédente. La règle A5 demande une lecture au niveau de la phrase
(montée ou descente générale, accent du mot).

### 🟠 M4 — La ligne dynamique n'est pas proportionnelle
> ✅ **Corrigé** d'après Gajard, pp. 56-58.
> - La nuance suit l'intervalle en demi-tons : « la plus légère montée, un crescendo aussi léger ».
> - L'arche monte vers le sommet de l'unité puis redescend ; son ampleur dépend de l'ambitus (pleine à partir d'une quinte).
> - Le sommet est émis avec retenue.
> - Les nuances s'accompagnent d'un léger élan ou ralenti du tempo.

La vélocité est normalisée **par segment** ([expression.js:367](../js/expression.js#L367)).
Une incise qui n'a qu'une seconde d'ambitus reçoit donc la même amplitude
(±0,13) qu'une phrase d'une octave. A7 demande des nuances « proportionnées à
la pente ».

En outre, la courbe associe une hauteur à un niveau : ce n'est pas un
crescendo dans le temps. L'« approche en crescendo » du sommet (B2) n'est pas
modélisée.

### 🟠 M5 — Jitter de ±12 % appliqué partout
> ⚪ **Choix délibéré, conservé** : le but est un rendu naturel, jamais identique deux fois. En grégorien, l'égalité du temps premier n'est pas mathématique. L'exécution reste reproductible grâce à la graine (C3).

Le jitter multiplie la valeur nominale **y compris** la mora, l'épisème et
la mora vocis (avec un aléa supplémentaire). C'est contraire à :
- A1 (égalité du temps premier) ;
- `docs/07` (« jitter seulement sur le temps simple de base »).

12 % est aussi beaucoup pour un chœur monastique. Recommandation : ±3 à 5 %,
sur le temps simple uniquement.

### 🟠 M6 — Ictus des neumes : règles à vérifier
> ✅ **Corrigé**.
> - Scandicus : règle générale, ictus sur la 1re note.
> - Pes quassus : 1re note appuyée, ictique et allongée ×1,5 (Mocquereau, NM I §73-75, §513). Le salicus GABC `(gioj)` en hérite.
> - Pas d'ictus par défaut juste avant un ictus obligatoire (« preceded or followed », Gajard p. 43).
> - Une strophe écrite en notations séparées ne reçoit qu'un ictus.
> - Note avant un quilisma ou un oriscus placé en tête de neume : ictique.
> - Chaque ictus a une force (3 obligatoire, 2 règle de neume, 1 par défaut) ; une passe finale supprime les ictus consécutifs en gardant le plus fort.
> - Dans `re1.gabc`, il reste un seul cas d'ictus consécutifs (contre 27 avant), entre deux marques fortes de même niveau.

- La regex `/Salicus|PesQuassus|Scandicus/` ([rhythm.js:154](../js/rhythm.js#L154))
  met l'ictus sur la 2ᵉ note. C'est juste pour le salicus, **faux pour le
  scandicus**, dont l'ictus par défaut est sur la 1ʳᵉ note.
- Pour le pes quassus, l'ictus est actuellement sur la 2ᵉ note et l'oriscus
  est rendu non ictique : à vérifier dans *Le Nombre musical*.
- Les ictus successifs internes ne sont vérifiés qu'en tête de groupe.

### 🟠 M7 — Oriscus « implicite » inventé
> ✅ **Corrigé.** L'heuristique est désactivée par défaut (`analyzeRhythm(score, { implicitOriscus })`, option expérimentale). Seul l'oriscus écrit (`o`) est reconnu.

L'heuristique `isOriscusLike` ([rhythm.js:113](../js/rhythm.js#L113)) crée des
oriscus absents de la source. Ils sont alors raccourcis (×0,9) et privés
d'ictus.

C'est une correction éditoriale silencieuse. Il faut la rendre optionnelle
et désactivée par défaut, ou la supprimer.

### 🟠 M8 — Strophae raccourcies
> ✅ **Corrigé.** `STROPHA_BEATS = 1.0` : distropha = 2 temps, tristropha = 3, répercussion légère, jamais prolongée au-delà.

`STROPHA_BEATS = 0.9` est contraire à A1 : chaque répercussion vaut un temps
plein, et une distropha vaut 2 temps.

### 🟠 M9 — Dominantes fausses dans la transposition
> ✅ **Corrigé** (`js/modal.js`).
> - Table des teneurs : 1 +7, 2 +3, 3 +8, 4 +5, 5 +7, 6 +4, 7 +7, 8 +5.
> - La finale est la dernière note de la pièce, sans la terminaison « E u o u a e ».
> - `mode-differentia` n'est plus pris pour la finale.

Dans `computeRefs()` ([app.js:604](../js/app.js#L604)), l'intervalle entre finale
et dominante est faux pour :
- **mode 3** : la dominante est do, soit +8 (et non +7) ;
- **mode 4** : la dominante est la, soit +5 (et non +3) ;
- **mode 8** : la dominante est do, soit +5 (et non +4).

Par ailleurs, la 1ʳᵉ lettre de `mode-differentia` est prise pour la
**finale** : c'est faux. La differentia désigne la terminaison du ton
psalmodique (par exemple 1.f, 1.g, 1.a), pas la finale du mode.

### 🟠 M10 — Le moteur fusionne les notes répétées
> ⚪ **Normal pour l'orgue, conservé.** À traiter dans le futur moteur vocal (réattaque des répercussions et des syllabes).

Deux notes consécutives de même hauteur sont prolongées sans réattaque
([engine.js:77-81](../js/engine.js#L77-L81)), même sur deux syllabes
différentes.

C'est acceptable à l'orgue. C'est faux pour les strophae et les
répercussions, et **incompatible avec la voix** : la syllabe suivante serait
perdue.

Autre défaut : `extend()` garde le gain de la première note et ignore la
vélocité de la note qui prolonge. La case correspondante de `docs/07`
(Phase 4) n'est toujours pas cochée.

### ⚪ M11 — Non implémenté (déjà connu, rappel)
> ✅ **Implémenté** dans `expression.js`. Orgue : seulement avec l'option « Interprétation Solesmes ». Voix : toujours (`buildTimeline(…, { voice: true })`).
> - **A4** accent latin : élan des antétoniques, accent léger (moitié s'il tombe sur un ictus thétique), décroissance des post-toniques, finale du mot douce. Les monosyllabes sont neutres. La pénultième d'un dactyle n'est pas abrégée.
> - **B4/A5** tempo souple : élan vers le sommet, détente après ; ritardando sur les 3 dernières notes avant une barre de phrase ou de pièce (×1,02 / 1,04 / 1,07), en plus de l'élan arsique et de la retenue thétique.
> - **A6** grand rythme : l'unité au sommet le plus haut porte une arche ×1,25 ; les autres sont subordonnées (×0,85) ; petites arches d'incise et de membre à l'intérieur.
> - **B5** épisème : ≈ +0,15 temps au lever, ≈ +0,6 au posé ; épisèmes consécutifs larges ; léger adoucissement.
> - **B7** : note simple avant un pressus (nouvelle syllabe) un peu amplifiée, pressus plus doux ; clivis jamais pressée ; liquescentes un peu amplifiées.
> - **B8** : note isolée entre deux longues élargie ; note haute d'une quarte ou quinte descendante élargie ; pas d'abrègement avant une descente sur note longue ; notes répétées au lever ni brèves ni lourdes.
> - **B9** : léger crescendo de liaison sur la note de mora vocis (`ev.swell`, lu par le futur moteur vocal).
> - Tests : `tools/test-interpretation.mjs`.

- accent tonique latin (A4), qui dépend de C2 ;
- tempo souple (B4) et ralenti thétique (A5) ;
- grand rythme et hiérarchie des sommets (A6) ;
- épisème selon sa position (B5) ;
- cas particuliers du pressus et de la clivis (B7) ;
- élargissements de B8.

### ⚪ M12 — Cadence finale
> ✅ **Corrigé.** La finale vaut exactement 2 temps (`finalNote`), sans aléa ni mora vocis. C'est la dernière **note** précédente qui est retenue, même si une barre s'intercale. La suite est recalée (`relayout`) et la timeline reste contiguë.

`events[lastIdx - 1]` peut être un repos, qui serait alors allongé à la
place de la note. La finale conserve aussi son jitter quand celui-ci dépasse
2 temps.

---

## 3. Dette technique

| # | Constat | État |
|---|---|---|
| T1 | Les « tests » se contentaient d'afficher des valeurs (pas d'assertion, pas de code de sortie). Le même mock DOM était copié dans 8 fichiers. Pas de `package.json`. | ✅ **Corrigé.** <br>• `npm test` (`tools/run-tests.mjs`) lance `test-core`, `test-solesmes` et `test-timeline` : 36 vérifications, code de sortie ≠ 0 en cas d'échec, environ 2 s. <br>• Un seul harnais (`tools/harness.mjs`), avec une mise en page synchrone : l'asynchrone attendait 3 s une police inexistante. <br>• Les 7 scripts d'affichage sont remplacés par `tools/inspect.mjs` (`npm run inspect -- re1.gabc --expr`). Leurs vérifications utiles sont devenues des assertions dans `test-timeline.mjs`. <br>• `package.json` (`type: module`) ; `vendor/package.json` garde TexSurge en CommonJS. <br>• Ce travail a révélé un défaut, corrigé dans `rhythm.js` : une levée après « : » était rattachée au temps précédent, et la barre de phrase devenait « enjambée ». |
| T2 | Code dupliqué : `syllableText`/`syllableOf`, `pitchOf`. | ✅ **Corrigé** (avec C2) : `js/notation.js` est partagé. |
| T3 | `some(instanceof) \|\| length > 0` redondant ; `ev.transposeSemitones` toujours à 0. | ✅ **Corrigé** : tests simplifiés ; option et champ supprimés. La transposition reste celle du moteur (`engine.transpose`). |
| T4 | `LIQUESCENT_EXTRA` dépendait de la présence de l'analyse rythmique. | ✅ **Corrigé** : s'applique à toute liquescente. |
| T5 | Pas de limiteur ; vélocité bornée à 1,3 dans le moteur et à 1,05 dans l'expression. | ✅ **Corrigé** : limiteur de sécurité (`DynamicsCompressor`, −3 dB, ratio 20, attaque 3 ms) ; vélocité bornée à 1,05 partout. |
| T6 | Un `setInterval` de nettoyage par voix ; les erreurs de `noteOn` sont seulement journalisées. | ✅ **Corrigé** : un seul ramasse-voix, qui s'arrête quand il n'y a plus de voix. ⚪ **Erreurs de `noteOn` : pas besoin de corriger.** L'ordonnanceur ne doit pas attendre (`await`) les notes ; les erreurs sont comptées et affichées dans le diagnostic via `onError`. |
| T7 | Deux numéros de cache tenus à la main (`CACHE_BUSTER`, `BANK_VERSION`). | ✅ **Corrigé** : `build-banks.py` écrit `build` (date de génération) ; à défaut, la banque prend une empreinte du manifeste. Le manifeste est revalidé (`cache: "no-cache"`). Plus rien à incrémenter. |
| T8 | Le recentrage du registre vise la4 = 440 Hz : bon pour l'orgue, pas pour des voix. | ⚪ **Pas besoin de corriger maintenant.** C'est correct pour le seul moteur existant (orgue). À reprendre avec le moteur vocal : tessiture par chœur (hommes environ do3 à ré4, femmes une octave au-dessus). |
| T9 | Environ 900 Mo de WAV 24 bits : trop lourd pour le web. | 🟡 **En partie corrigé** : échantillons passés en FLAC 24 bits, sans perte (≈ 190 Mo pour les quatre jeux) ; le préchargement (C4) ne charge que les hauteurs du chant. Avant une mise en ligne, qui dépend de toute façon de la licence des échantillons (C5) : éventuellement 2 ou 3 variantes par note. |
| T10 | Classes TexSurge reconnues par `constructor.name`, fragile face à une autre minification. | ✅ **Corrigé** : `kindOf()` (`js/notation.js`) compare le constructeur aux classes exportées par TexSurge, sans dépendre du nom. |

---

## 4. Documentation

> ✅ **D1-D5 corrigés.** Mises à jour :
> - README : structure, interprétation, tests, outils ;
> - `docs/05` : tableau de correspondance ;
> - `docs/04` : note sur `bank-*.json` ;
> - `docs/07` : cases cochées ;
> - `docs/10` : prérequis.
>
> Interface :
> - case « voix chantée » renommée en « **Interprétation Solesmes** » ;
> - info-bulle de l'aperçu en direct corrigée (« arrête la lecture ») ;
> - l'initialisation passe par `initAudio()`, qui n'est plus dupliqué.


- **D1** — Le `README.md` n'est plus à jour. Il ne mentionne pas
  `rhythm.js`, `expression.js`, `gabc-editor.js`, CodeMirror ni l'option
  « Interprétation chant ».
- **D2** — `docs/05`, tableau « Correspondance » : encore `REST_BEATS = 1.3`
  et « A5/B7 non implémentés », alors que les repos sont hiérarchisés et
  l'expression existe.
- **D3** — `docs/04`, Étape 1 : décrit `samples/bank.json` et une
  normalisation à −1 dBFS crête, alors que le code produit
  `bank-*.json` avec une normalisation RMS à 0,06.
- **D4** — `docs/07` : les cases à cocher ne reflètent pas l'avancement
  réel. Les Phases 1 à 3 sont en grande partie faites et ne sont pas cochées.
- **D5** — `docs/10` (plans vocaux) dépend de C2, C3 et M10 : il faut le
  mentionner comme prérequis.

---

## 5. Ordre recommandé avant de démarrer la voix

1. **C1** : initialiser l'audio dans le rendu.
2. **C2** : extraire les paroles (`lyrics`), avec un test.
3. **C3** : PRNG à graine, puis transformer les scripts de `tools/` en vrais
   tests avec assertions (T1).
4. **C4** : préchargement complet et recalage de `when`.
5. **C5** : `.gitignore`, vérification de la licence des échantillons, exemples
   authentiques ; premier commit.
6. **M1, M2, M5, M8** : cohérence rythmique (temps premiers, enjambement,
   jitter, strophae).
7. **M3, M4** : trancher arsis/thèse avec la source ; dynamique
   proportionnelle.
8. **M9** : table des dominantes, et ne plus confondre differentia et finale.
9. **M10** : réattaque des notes répétées (indispensable pour la voix) et
   vélocité dans `extend()`.
10. Mettre à jour la documentation (D1 à D5), puis lancer le G2P latin et
    l'export `.ds` (plan vocal).
