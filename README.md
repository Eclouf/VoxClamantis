# Vox Clamantis

Application web : importe ou saisit un chant grégorien en **GABC**, affiche
la partition en notation carrée via **TexSurge** (exsurge-ts), et la joue avec
des **échantillons d'orgue** découpés en attaque / tenue / relâchement.

## Lancer le prototype

Aucun build nécessaire — site statique :

```bash
# depuis la racine du projet
npx serve .
# ou
python -m http.server 8000
```

Puis ouvrir `http://localhost:3000` (serve) ou `http://localhost:8000`.

> L'audio nécessite un geste utilisateur (clic sur ▶) — politique autoplay
> des navigateurs. Aucun serveur requis pour GABC → SVG, mais les
> échantillons sont chargés en `fetch`, donc servir en HTTP (pas `file://`).

## Essayer

1. Choisir l'exemple (*Hodie nobis caelorum*, Liber Usualis p. 375) ou
   coller / ouvrir du GABC.
2. « Rendre » (Ctrl+Entrée) → SVG TexSurge + surlignage synchronisé :
   notes en rouge, syllabe en vert (tant qu'elle dure, mélisme compris),
   accord `[alt:]` en bleu (jusqu'à l'accord suivant).
3. Réglages (⚙) : **Son** (jeu d'orgue, volume, hauteur), **Interprétation**
   (tempo, méthode de Solesmes, graine), **Partition** (paramètres
   Typo.json repris de GABC-Tools-Web).
4. ▶ lecture : les notes sont jouées par les échantillons de
   `samples/bank-*.json`. Clic sur une note/syllabe = seek + lecture.
5. Export : **SVG** / **PNG** (partition), **WAV** et **MP3** (rendu
   sonore : chant + accompagnement s'il est activé, même jeu,
   transposition et interprétation qu'à la lecture ; calculé hors ligne,
   48 kHz stéréo, WAV 16 bits ou MP3 192 kb/s encodé par lamejs dans un
   Worker ; niveau réduit seulement si la somme écrêterait).
6. Code **Mêlé / Séparé** (en-tête du volet code) : en mode séparé, les
   paroles sont en haut (« Hó-di-e Chri-stus », tiret = syllabe) et les
   notes en bas (préambule puis une tranche « (…) » par syllabe ; « (f)(g) »
   collés = même syllabe). Chaque saisie est refondue dans le GABC normal,
   qui reste la seule source. Un mot tapé sans tiret est coupé par
   [hyphen-la](https://github.com/gregorio-project/hyphen-la) (latin
   liturgique, réglage « chant ») ; les monosyllabes de la source ne sont
   pas recoupés ; « _ » = syllabe vide ; « * », « † », « <i>ij.</i> » vont
   sur les barres. « Couper » réécrit les paroles avec les tirets réellement
   appliqués. Case **Syllabes** décochée : paroles en texte simple
   (« Hódie nobis ») ; les mots inchangés gardent le découpage du GABC
   (« Chri-stus » du livre, pas « Chris-tus »), seuls les mots nouveaux ou
   modifiés passent par hyphen-la. Les lignes des paroles font face à
   celles des notes. Si le
   GABC contient du texte que ce mode ne sait pas reproduire à l'identique
   (texte sur une barre, commentaire dans un mot…), un avertissement
   s'affiche.

Préambule : jusqu'à deux `annotation:` sont empilées au-dessus de la
lettrine (1re ligne en haut), comme `\gregorioannotation` dans GregorioTeX,
via l'annotation native de TexSurge.

## Interprétation (méthode de Solesmes)

Le rythme suit Dom Mocquereau (*Le Nombre musical grégorien*) et Dom Gajard
(*The Solesmes Method*, 1960) — sources dans `docs/` :

- **toujours** : ictus (épisème vertical, notes longues, neumes, pressus,
  quilisma, oriscus écrit), temps composés de 2 ou 3 temps premiers,
  hiérarchie des barres et repos « dans le rythme », mora vocis,
  enjambements, cadence finale (finale = 2 temps exacts) ;
- **option « Interprétation Solesmes »** (Réglages, désactivée par défaut pour
  l'orgue) : ictus arsiques/thétiques, ligne dynamique et grand rythme,
  accent latin, épisèmes selon la position, tempo souple (élan, ritardando
  de phrase)… Le futur moteur vocal l'applique **toujours**
  (`buildTimeline(…, { voice: true })`).

La variation humaine (±12 %) est volontaire : deux exécutions ne sont jamais
identiques. Elle est à **graine** (Réglages → graine / « Varier ») : même
graine = même exécution.

## Accompagnement (accords `[alt:…]`)

Option **Son → Accompagnement** : les accords notés au-dessus de la portée
sont joués par un second clavier (**Bordone 8'** par défaut, volume séparé),
ou Principale 8' / Flauto 8', accord complet entre **do4 et ré5** (du do
sous le la 440 au ré au-dessus),
et la **pédale Subbasso 16'** joue la tonique nommée de l'accord à l'octave
inférieure (option « Pédale 16' »). Chaque accord est tenu jusqu'au suivant,
le dernier jusqu'à la fin.

- `sol⁶`, `Mib`, `ré⁶`… : **basse** (tonique) de l'accord + chiffrage
  (`sol⁶` = sol si mi) (rien = accord
  parfait, ⁶ = sixte, 4 = quarte et sixte, 2 = 7e au 3e renversement) ;
- `5`, `6`, `4`, `2` seuls : intervalle de la note chantée au-dessus de la
  basse.

Les noms sont souvent écrits dans une tonalité **transposée** par rapport à
la dominante du mode (ex. *Hodie nobis* : mode 5, dominante écrite do,
accords notés avec la dominante en si). Le décalage est détecté
automatiquement ou imposé (« Notés en ») ; les altérations viennent de
l'échelle écrite du mode. Voir `js/accompaniment.js`.

## Tests et outils

```bash
npm test                                # tous les tests headless (~2 s)
node tools/inspect.mjs re1.gabc         # tableau note par note (ictus, temps, durées)
node tools/inspect.mjs -e "(c4) a(f') b(g.) (::)" --expr --seed 3
```

## Échantillons d'orgue

`samples/audio/` contient les **prises réelles** (WAV 24 bits stéréo 48 kHz)
organisées par jeu puis par prise :

```
samples/audio/<Jeu>/<Prise>/NNN-nom.wav   NNN = note MIDI
  Principale 8/   A0, R0, R1, R2, R3      (32 notes, midi 45–76)
  Flauto 8/       A0, R0, R1, R2, R3      (21 notes, midi 45–65)
  Bordone 8/      A0, R0, R1, R2          (32 notes, midi 45–76 ; prises à trémolo TA0/TR0 retirées)
  Subbasso 16/    A0, R0, R1, R2, R3      (30 notes, midi 36–65)
  Noises/         ambiances (blower, tremulant…) — non utilisées pour l'instant
```

`samples/processed/` + `samples/bank-*.json` sont **générés** par :

```bash
python tools/build-banks.py
```

`Giubiasco.organ` (définition GrandOrgue du jeu, non versionnée : même
restriction de redistribution que les WAV) doit être placé à la racine avant
de lancer le script : il y lit les `MaxKeyPressTime` des relâchements et
repère les prises à trémolo. Sans lui, le script tourne quand même mais les
`maxPress` des banques sont perdus.

Ce que fait le script (sémantique GrandOrgue, d'après `Giubiasco.organ`) :

- **`A0`/`TA0`** = corps principal → `attack.wav` (vraie tête ~0,9 s) +
  `hold.wav` (corps stable jusqu'à ~5 s, rallongé si besoin pour contenir
  la boucle) ; la boucle est **celle de l'organier**, lue au sample près
  dans le chunk `smpl` des prises brutes (`python tools/build-banks.py
  --loops` la met à jour sans tout retraiter) ;
- **`R0–R3`/`TR0`** = **relâchements réels** (décroissance enregistrée) →
  `release.wav`, utilisés en round-robin — aucun relâchement synthétisé ;
- la classification tenue/relâchement se fait par enveloppe (fin quasi
  silencieuse = relâchement), donc `TA0`/`TR0` sont triés automatiquement ;
- **sortie 24 bits stéréo 48 kHz — aucune perte** par rapport aux sources ;
- variantes = chaque corps × chaque relâchement (max 8 par note) ;
- gain normalisé doucement vers RMS 0,06 (plage 0,5–2,5) ;
- Subbasso 16' : `midiOffset: +12` dans la banque (une octave d'écart entre
  note écrite et son réel — **à vérifier à l'écoute**, mettre 0 si c'est
  déjà la hauteur sonore).

Poids : ~900 Mo de WAV traités — chargement paresseux par note à la lecture.
Pour alléger plus tard : choisir 1 corps + 2 relâchements par note, ou
convertir en OGG/MP3 pour le web.

## Structure

```
index.html          UI
css/style.css       styles + surlignage
js/gabc-editor.js   éditeur GABC (CodeMirror), modes mêlé / séparé
js/gabc-split.js    séparation paroles / notes du GABC et refonte
js/hyphen-la.js     césure latine (Liang) avec les motifs hyphen-la
js/gabc-score.js    GABC → TexSurge SVG + timeline MusicalEvent (durées)
js/notation.js      lecture du modèle TexSurge (hauteurs, syllabes, accent latin)
js/rhythm.js        analyse rythmique Solesmes (ictus, temps composés, barres)
js/expression.js    interprétation (arsis/thésis, dynamique, accent, tempo souple)
js/modal.js         finale / dominante modales (transposition)
js/rng.js           aléa à graine (déterminisme)
js/samplebank.js    banque d'échantillons (lookup, transposition bornée)
js/engine.js        moteur Web Audio (voix attaque/tenue/release)
js/playback.js      ordonnanceur + synchronisation + clic-to-seek
js/audio-export.js  export WAV / MP3 du rendu sonore (OfflineAudioContext)
js/mp3-worker.js    encodage MP3 (vendor/lamejs.js, LGPL, non modifié)
js/app.js           câblage UI
vendor/texsurge.min.js   TexSurge (UMD) — MIT + OFL, voir vendor/TEXSURGE-LICENSE*
samples/            bank-*.json + audio/ (prises réelles) + processed/ (découpes générées)
tools/              build-banks.py, tests (npm test), inspect.mjs
docs/               analyse, architecture, schémas, plan
```

## Licences des composants réutilisés

| Composant | Licence | Usage |
|---|---|---|
| TexSurge (`vendor/texsurge.min.js`) | MIT (code) + OFL-1.1 (polices) | réutilisé tel quel — notices dans `vendor/` |
| playback.js de Chant-Of-The-Day | MIT | adapté (highlight, groupes SVG, clic-to-seek, durées) — logique de scheduler réécrite |
| lamejs (`vendor/lamejs.js`, @breezystack/lamejs 1.2.7, portage JS de LAME) | LGPL-3.0 | réutilisé tel quel, fichier séparé chargé seulement pour l'export MP3 — notice `vendor/LAMEJS-LICENSE.txt` |
| hyphen-la (`vendor/hyphen-la/hyph.la.liturgical.txt`, motifs de césure du latin liturgique) | MIT | réutilisé tel quel — notice `vendor/hyphen-la/LICENSE.txt` |
| jgabc | Unlicense | inspiration du modèle de durées « rythme libre » |
| Code propre au projet | — | moteur d'échantillons, banque, UI |

Détails : `docs/01-analyse.md`.

## Limites connues du prototype

- Interprétation calibrée sur les sources mais pas encore validée à
  l'écoute par un chantre — voir `docs/11-audit-projet.md`.
- Licence des échantillons (`Giubiasco.organ`) à vérifier avant diffusion.
- Attaque et relâchement sont les **prises réelles** ; la tenue est le corps
  stable de A0 — mais la jonction tenue→relâchement reste une approximation
  (GrandOrgue superpose les couches différemment, à affiner à l'écoute).
- Relâchement choisi selon la **durée réelle d'appui**, comme GrandOrgue :
  R1–R3 ont un `MaxKeyPressTime` par tuyau (appuis courts, 0,1–1 s), R0
  sert aux notes longues (`maxPress` dans les manifestes, ajouté par
  `python tools/build-banks.py --annotate`). Les prises à trémolo
  (TA0/TR0 du Bordone) sont écartées, et la couche `attack.wav` n'est plus
  superposée (même prise que la tenue : elle doublait l'attaque).
- Lecture live : l'AudioContext est créé à 48 kHz (fréquence des banques,
  aucun rééchantillonnage par voix) avec `latencyHint: "playback"`, et la
  tenue de chaque note s'arrête dès la fin de son fondu. Mesuré
  (`playoutStats`) : 25 décrochages en 40 s avant, 0 après.
- Anti-clics vérifiés par rendu hors ligne (`OfflineAudioContext`) : la
  boucle de tenue est toujours armée (une tenue ne bute jamais sur la fin
  du fichier), les gains partent de 0 et les départs sont posés sur la
  grille d'échantillons. L'accompagnement joue **legato** : l'accord
  quitté se relâche 30 ms après l'attaque du suivant (`ACC_RELEASE_LEAD`
  dans `app.js`), au lieu de 120 ms avant pour la mélodie.
- Hauteur : la tessiture du chant est recentrée automatiquement (la4 = 440 Hz,
  dans la couverture du jeu), puis transposée selon l'onglet **Son**
  (dominante, note de départ ou demi-tons). La note visée est un nom de
  note : l'octave retenue est toujours la plus proche de la4 = 440 Hz
  (de ré#4 à ré5 ; ex. dominante → do = do5, → sol = sol4). `midiOffset` des banques
  (Subbasso +12) gère l'octave du 16'.
- Annotations `[alt:…]` (chiffrages d'accompagnement) : texte simple, sans
  TeX — bémol écrit « b » (`Mib`), exposants en caractères Unicode (`sol⁶`).
  Les annotations qui se chevauchent sont décalées automatiquement.
- Couverture : les jeux de 8' ont été élagués à la tessiture réellement
  chantée par des hommes, du la 110 Hz au mi 659 Hz (midi 45–76 ; Flauto
  jusqu'à 65), pour gagner de la place. Les notes hors couverture sont
  transposées depuis l'échantillon voisin (max ±6) ou muettes. Subbasso
  (pédale) garde ses 30 notes.
