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
2. Rendu automatique pendant la saisie (ou Ctrl+Entrée) → SVG TexSurge + surlignage synchronisé :
   notes en rouge, syllabe en vert (tant qu'elle dure, mélisme compris),
   accord `[alt:]` en bleu (jusqu'à l'accord suivant).
3. Réglages (⚙) : **Son** (jeu d'orgue, volume, hauteur), **Interprétation**
   (tempo, méthode de Solesmes, graine), **Partition** (paramètres
   Typo.json repris de GABC-Tools-Web).
4. ▶ lecture : les notes sont jouées par les échantillons de
   `samples/bank-*.json`. Clic sur une note/syllabe = seek + lecture.
5. Export (onglet « Export » des réglages) : **SVG** / **PNG** (partition), **WAV** et **MP3** (rendu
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

## Partitions de GregoBase

Bouton **GregoBase** (groupe Fichier) : fenêtre d'import depuis
[gregobase.net](https://gregobase.net/) (≈ 20 000 pièces, domaine public
CC0), par son API publique (CORS ouvert, aucun serveur à installer).

- **Rechercher une pièce** : incipit (sans accents, mots dans le désordre),
  filtres type / mode / livre / langue. Une pièce choisie affiche l'aperçu
  rendu par GregoBase, ses **sources** (livre, année, page), ses étiquettes
  et son transcripteur ; « Ouvrir dans l'éditeur » la charge et la rend.
- **Messe / office entier** : les pièces d'un livre (Liber Usualis,
  Graduale, Antiphonale…) dans l'ordre des pages, regroupées en blocs.
  GregoBase ne note pas les fêtes : les blocs sont reconstitués d'après
  l'ordre du livre — un introït ouvre une messe, une pièce de messe après
  la communion ouvre la suivante (Quatre-Temps sans introït imprimé),
  l'office suit la messe, l'antienne qui suit hymne + antienne du cantique
  ouvre une nouvelle heure, un ordinaire du Kyriale (« Kyrie IV »,
  « Agnus XII »…) forme un bloc. On peut décocher des pièces avant
  « Importer le bloc ». Depuis le détail d'une pièce, « Messe / office »
  ouvre directement son bloc dans le livre choisi.
- **Recueil** : les pièces importées, gardées dans le navigateur
  (localStorage) ; les modifications faites dans l'éditeur y sont
  enregistrées. Liste et ◀ ▶ au-dessus de la partition pour passer d'une
  pièce à l'autre.
- **Options d'import** (API GregoBase) : signes rythmiques de Solesmes
  tels quels, sans hauteurs d'épisème forcées ou retirés (édition
  vaticane), graphie i/j et æ/œ, sans neumes anciens (NABC, par défaut).

Le GABC est demandé à l'import (`/api/chants/{id}/gabc`) avec l'en-tête
généré par GregoBase ; `book:` est réduit au livre d'origine, la liste
complète des éditions restant en commentaire. L'index de recherche
(`/api/chants`, 21 requêtes) et les livres (`/api/sources/{id}`) sont
gardés une semaine dans le Cache Storage du navigateur (« Actualiser » pour
relire). Le dump nocturne `gregobase.json.gz` n'est pas utilisable depuis
une page : il n'envoie pas d'en-tête CORS sur GET.

## Interprétation (méthode de Solesmes)

Le rythme suit Dom Mocquereau (*Le Nombre musical grégorien*) et Dom Gajard
(*The Solesmes Method*, 1960) — sources dans `docs/` :

- **toujours** : ictus (épisème vertical, notes longues, neumes, pressus,
  quilisma, oriscus écrit), temps composés de 2 ou 3 temps premiers,
  hiérarchie des barres et repos « dans le rythme », mora vocis,
  enjambements, cadence finale (finale = 2 temps exacts) ; clivis et pes
  doublement pointés : `ed..` / `ef..` comme `e.d.` / `e.f.` (un point sur
  chaque note) ;
  torculus arrondi au sommet (note haute ni accentuée ni frappée, voix
  conduite en douceur à la montée et à la descente) ;
- **option « Interprétation Solesmes »** (Réglages, désactivée par défaut pour
  l'orgue) : ictus arsiques/thétiques, ligne dynamique et grand rythme,
  accent latin, épisèmes selon la position, tempo souple (élan, ritardando
  de phrase)… Le futur moteur vocal l'applique **toujours**
  (`buildTimeline(…, { voice: true })`).

La variation humaine (±12 %) est volontaire : deux exécutions ne sont jamais
identiques. Elle est à **graine** (Réglages → graine / « Varier ») : même
graine = même exécution.

## Chant vocal (chœur de synthèse)

Onglet Son → **Chant** : trois boutons combinables, **Orgue**, **Hommes**,
**Femmes** (au moins un actif). La mélodie est alors chantée en direct,
paroles comprises, par un ou deux chœurs à l'unisson calculés dans le
navigateur (aucun fichier à télécharger), seuls ou doublés par l'orgue ;
l'accompagnement reste à l'orgue. Même lecture, surlignage et export WAV /
MP3 qu'avec l'orgue. Plan : `docs/10`. Tempo par défaut : 108 BPM (celui de Dom Gajard) ; jeu d'orgue par défaut : Bordone 8' ; volume des chœurs réglable à part.

- **Prononciation** (`js/voice/latin-g2p.js`) : latin ecclésiastique à la
  romaine — c/g doux devant e, i, æ, œ ; ch = k ; gn mouillé ; sc + e/i =
  ch ; xc = k·ch ; cc = t·tch ; ti + voyelle = tsi ; qu = kw ; h muet
  (mihi = miki) ; æ, œ = e ; au diphtongue ; r battu, rr roulé.
- **Placement** (`js/voice/voice-plan.js`) : consonnes d'attaque prises
  avant le temps, voyelle sur la note et tenue sur tout le mélisme
  (legato), syllabes d'un même mot liées (consonnes internes plus brèves,
  voix portée), répercussion douce des notes répétées, consonnes finales
  en fin de syllabe, inspiration audible aux barres selon la longueur du
  repos.
- **Synthèse** (`js/voice/choir-worklet.js`, AudioWorklet) : par chanteur,
  source glottique KLGLOTT88 avec phase de retour (jitter, shimmer,
  souffle, micro-instabilité, dérive de justesse, vibrato monastique
  tardif, attaque légèrement par-dessous et sur le souffle après un
  silence), 5 formants en cascade + nasales, bruits d'articulation
  (fricatives progressives, explosions nettes selon le lieu, brève
  aspiration après p/t/k, affriquées) ; coarticulation par lissage des
  cibles ; hauteur conduite « en ressort » (glissé en S, erreur
  d'intonation corrigée à l'oreille — pas de saut net façon correcteur de
  justesse) ; intensité des voyelles égalisée d'après la puissance
  mesurée de chaque chanteur.
- **Pupitres** : 8 chanteurs par chœur, tous sur la même note mais avec
  leur propre voix — hommes : 3 basses, 2 barytons, 3 ténors ; femmes :
  4 altos, 4 sopranos (longueur du conduit, formant du chanteur, rondeur,
  aisance selon la tessiture, justesse, retard, place stéréo).
- Réverbération d'abbatiale (~3,8 s) dense, sans écho isolé.
- **Calibrage sur Solesmes** : glissés, mouvement commun de la hauteur,
  intonation des notes, contraste des nuances, répercussions et clarté du
  timbre ont été réglés par mesure sur l'enregistrement du répons *Hodie
  nobis cælorum* dirigé par Dom Gajard (suivi de hauteur aligné note à note
  sur la partition). Le tempo de cet enregistrement correspond à environ
  108 BPM dans Vox Clamantis.
- **Legato de phrase** : comme à Solesmes, la voix ne s'interrompt qu'aux
  barres ; les consonnes entre deux mots d'une même phrase sont liées.
- **Couleur des voyelles** apprise sur ce même enregistrement : u = « ou »
  détendu, i moins pincé, e un peu plus ouvert.
- **Voix individuelles** : chaque chanteur a sa propre manière de former les
  voyelles, sa résonance, sa clarté, son grain (souffle pulsé à chaque
  ouverture de la glotte, irrégularités de période et d'amplitude qui ont
  une mémoire d'un cycle à l'autre ; réglé sur la netteté des harmoniques
  et le souffle aigu mesurés sur les vrais chœurs ; interaction source-
  conduit : le premier formant s'élargit et monte un peu à mesure que la
  glotte s'ouvre), sa propre façon de former chaque voyelle, la couleur et
  la force de ses consonnes, son r roulé — écarts modérés, ceux de chantres
  d'un même chœur —, parfois
  une pointe de nasalité, avec ou sans léger vibrato.
- **Schola en arc de cercle, prise de son d'après un protocole réel** :
  arc serré centré sur les micros (chaque voix à distance à peu près égale),
  une rangée jusqu'à 6 voix, deux rangées en quinconce au-delà, chanteurs
  espacés de ~0,9 m, voix les plus fortes au fond et sur les bords. Paire
  ORTF par défaut (2 cardioïdes à 17 cm, ouverts à 110°, à 2,3 m de haut,
  2 m devant le premier rang, inclinés de 35°) ; paire espacée d'omnis
  (`mics: "ab"`) ou paire + cardioïde central de renfort (`"abc"`) en
  option du moteur. Chaque chantre a ses trajets propres jusqu'aux micros
  (distance, directivité, réflexion du sol) et ses **premières réflexions
  dans l'église** (sources-images : murs latéraux, mur derrière le chœur,
  voûte, fond de nef derrière les micros), pondérées par la directivité de
  la voix (elle rayonne vers l'avant) et celle des micros (un cardioïde
  entend peu la nef derrière lui). La réverbération du moteur n'apporte
  plus que la densité et la queue diffuse. Des voix presque à l'unisson
  additionnées en un seul point s'annulaient par moments (battements :
  creux, « pff » de souffle) ; chaque micro entendant une autre combinaison,
  ces annulations ne se perçoivent plus. Chaque chantre a aussi sa
  puissance, son minutage (anticipe ou retient chaque note, ±20 ms environ),
sa justesse (petit écart propre, erreur à chaque note qu'il corrige peu à
peu), la
  longueur de ses consonnes et ses respirations (moment, ampleur, parfois
  sautée). En fin de phrase, chacun quitte la note à son moment et s'éteint
  à sa façon (70 à 140 ms) ; d'une note à l'autre, la nuance est conduite
  sur la phrase plutôt que marche à marche (pas de chute de niveau brusque
  au milieu des mélismes).
- Hommes une octave sous la hauteur de l'orgue (dominante ≈ la3), femmes à
  la hauteur de l'orgue (≈ la4). L'interprétation Solesmes est toujours
  appliquée à la voix. Deux chœurs ensemble demandent environ deux fois
  plus de calcul (lecture en direct : prévoir une machine pas trop lente).
- Limite : c'est une synthèse — intelligible et naturelle dans la
  conduite, mais le timbre reste celui d'un chœur synthétique, pas d'un
  enregistrement.

### Styles appris sur des enregistrements (`tools/learn/`)

Le menu **Style** (onglet Son) applique un profil mesuré sur les
enregistrements d'un chœur réel (Solesmes — Dom Gajard par défaut,
Fontgombault, Triors, Institut du Christ-Roi…) : tempo, durée des repos par
niveau de barre, profondeur du legato, ampleur des nuances, F2/F3 des
voyelles, **ralenti des cadences** (notes qui précèdent une barre ou la
finale, mesuré position par position) et **vie du mot** (le mot existe par
la durée de ses syllabes — accent un peu élargi, finales plus brèves — plus
que par l'intensité). « Moteur (sans profil) » revient aux valeurs par
défaut.

Timbre des chœurs calé sur le spectre moyen d'enregistrements réels :
hommes avec « formant du chanteur » (Dom Gajard, Triors, Fontgombault),
femmes plus douces et plus soufflées (moniales d'Argentan).

**Couleur de chaque voyelle** : pour chaque chœur, l'enveloppe spectrale de
chaque voyelle (relative à la moyenne des cinq) est comparée à celle que
produit le moteur sur la même pièce ; l'écart est ajusté sur 4 filtres en
cloche (380, 1000, 2100, 3400 Hz) que chaque chantre suit d'une voyelle à
l'autre. Correction volontairement partielle (70 %, ±5 dB pour les hommes ;
60 %, ±4 dB pour les femmes, dont les harmoniques espacées rendent la
mesure moins sûre). La référence « moteur » (`tools/learn/vowel_calib.json`)
se mesure sur des rendus **sans** cette correction
(`python tools/learn/vowel_calib.py --men H.wav --women F.wav`), à refaire
après tout changement du timbre du moteur.

**Timbre selon la hauteur, appris sur des voix seules (VocalSet)** : une
voix ne garde pas la même couleur du grave à l'aigu. Sur VocalSet
(Wilkins et al. 2018, CC BY 4.0 : 20 chanteurs professionnels, voix droite,
gammes, arpèges et sons tenus sur les cinq voyelles), on mesure, demi-ton par
demi-ton autour du centre de la tessiture de chaque chanteur, l'ouverture de
la glotte (H1−H2), l'éclat (2–5 kHz / 0,1–1 kHz) et le souffle dans les
aigus (harmonicité 2–5 kHz). Le moteur, rendu à sec chantre par chantre
(`tools/learn/dry-render.mjs`), est mesuré de la même façon ; une table par
pupitre (`PITCH_TIMBRE` dans le worklet : quotient ouvert, éclat, souffle de
−9 à +9 demi-tons) corrige ses tendances : dans l'aigu, la voix des hommes
ne s'éclaircit plus sans fin et garde un peu de souffle, celle des femmes
laisse dominer la fondamentale (glotte plus ouverte) ; dans le grave, la
voix des femmes est moins soufflée. Sensibilités mesurées en boucle fermée,
correction appliquée à 70 % (des solistes lyriques ne sont pas des moines :
seules les tendances sont reprises, la couleur absolue reste celle des chœurs
grégoriens). Les écarts entre chantres (quotient ouvert, clarté) ont été
élargis à mi-chemin de ceux de VocalSet.

**Écarts entre choristes, mesurés sur un vrai chœur** : le Choral Singing
Dataset (Cuesta et al. 2018, CC BY-NC 4.0 : 4 chanteurs par pupitre
enregistrés ensemble, un micro chacun, hauteur corrigée à la main) donne,
entre choristes d'un même pupitre, un écart de justesse propre de ≈ 5 cents,
une erreur à chaque note de ≈ 11 cents, ≈ 35 ms d'écart de minutage à
chaque changement de note et un glissé de 65 à 85 ms (`tools/learn/ensemble.py`).
Le moteur, mesuré de la même façon sur les mêmes mélodies
(`tools/learn/ensemble-render.mjs`, hauteur relevée dans le moteur), était
trop parfait note à note (3 cents, 11 ms) et glissait trop lentement
(113 ms) : erreurs reprises à mi-chemin (≈ 6 cents, ≈ 20 ms), glissé à
≈ 85 ms. Seuls ces quelques écarts-types sont repris (aucun audio), et pas
jusqu'au bout : ce sont des choristes amateurs guidés au casque, dans un
répertoire avec vibrato.

**Spectre des consonnes, appris sur une lecture latine** : trois chapitres de
*De Imitatione Christi* lus pour LibriVox (domaine public, un seul lecteur ;
prononciation ecclésiastique — le « ch » de *sci*, *ce*, *ci* forme un groupe
net vers 2,7–3,4 kHz, distinct du « s » vers 3,7–6 kHz). Sans alignement
phonème par phonème, on repère dans le signal les fricatives (≈ 3300 s,
1200 ch, 160 f) et les respirations, et on compare la FORME de leur spectre à
celle du moteur (`tools/learn/consonants.py`, rendus
`tools/learn/consonant-render.mjs`) ; le bruit du moteur se calcule
exactement, ses bandes sont donc ajustées directement (`noise_fit.json`),
puissance inchangée : s centré vers 5,5 kHz et retombant au-delà (moins
sifflant), ch vers 3,4 kHz sans médium, f plat, respiration sombre. Écart de
forme au réel : s 5,4 → 3,5 dB, ch 6,2 → 4,1, f 4,3 → 1,5, respiration
11,8 → 6,9. Les explosions (p, t, k) ne se laissent pas isoler ainsi (la
voyelle suivante domine la fenêtre) : inchangées.

**Conduite d'une note à l'autre** : le glissé ralentit avec l'écart — seconde
inchangée, puis +12 % par demi-ton à la montée (au plus +70 %), +6 % à la
descente (au plus +35 %) —, et un passage plus lent part d'autant plus tôt
pour que son milieu tombe sur la note. L'attaque après un silence suit le
chœur du style : mesurée sur le corpus (`tools/learn/transitions.py`,
≈ 680 pièces : par-dessous, −50 à −90 cents, posée en 140–280 ms), reprise à
60 %, d'ampleur propre à chaque chantre. Les durées de glissé et la fin de
phrase mesurées par le même outil ne sont pas appliquées : à l'écoute, la
conduite du moteur rendait mieux les mélismes et les fins de phrase.

**Chant syllabique et versets** : sur une suite d'au moins trois syllabes
d'une seule note, le mouvement est plus allant (−10 %) et plus lié — voix
portée d'un mot à l'autre comme dans un mot, consonnes plus brèves, même note
à peine ré-articulée. Versets (de la marque ℣ à la double barre ou au ℟),
Glória Patri (reconnu à son texte) et psaumes (`office-part` de l'en-tête
GABC) sont un peu plus allants (−7 %) ; le cumul est plafonné à −15 %.

**Acoustique du lieu** : chaque profil porte aussi l'église où le chœur a
été enregistré — durée de réverbération (de 2,9 s pour l'Institut du
Christ-Roi à 5,2 s pour Triors), part de réverbération, couleur grave /
aiguë et taille de l'église (premières réflexions). Faute de réponse
impulsionnelle, elle est estimée « en aveugle » : pentes de décroissance
les plus raides du signal (l'église ne s'éteint pas plus vite que sa
réverbération) et chute du niveau 150 ms après la fin des sons tenus. Ces
mesures brutes sont calées en boucle fermée sur des rendus du moteur à
réglages connus (`tools/learn/acoustics_calib.json`), le long d'un curseur
unique de « réverbérance » (église plus grande : réverbération plus longue
et plus présente).

Les profils sont produits hors ligne à partir d'un corpus local
(dossiers = lieu, fichiers = nom de la pièce) :

```bash
python tools/learn/corpus.py      # inventaire + appariement GregoBase (dump CC0) → data/learn/
node   tools/learn/timelines.mjs  # timeline de chaque GABC apparié
python tools/learn/analyze.py     # suivi de hauteur, alignement sur la partition, mesures (reprenable)
python tools/learn/acoustics.py   # acoustique des lieux (extinctions, décroissances) (reprenable)
python tools/learn/profile.py     # agrégation par chœur → js/voice/style-profiles.js
```

Timbre selon la hauteur (VocalSet, à télécharger dans `data/learn/vocalset/`) :

```bash
python tools/learn/vocalset.py --vocalset data/learn/vocalset/VocalSet.zip   # voix réelles
node   tools/learn/dry-render.mjs men D/men ; node tools/learn/dry-render.mjs women D/women
python tools/learn/vocalset.py --ours D/men D/women                          # notre moteur
# sensibilités : mêmes rendus avec une correction connue (VOX_VOWELS=aiu, 4e argument
# '{"oq":0.08}', '{"fc":0.3}', '{"br":0.5}'), mesurés avec --name sens_oq / sens_fc / sens_br
python tools/learn/vocalset_fit.py   # → table PITCH_TIMBRE (à reporter dans choir-worklet.js)
```

Écarts entre choristes (Choral Singing Dataset, dans `data/learn/csd/`) :

```bash
python tools/learn/ensemble.py --csd data/learn/csd/ChoralSingingDataset.zip
node   tools/learn/ensemble-render.mjs men CSD_LI_bass_notes.lab D/LI_bass.json   # idem par pupitre
python tools/learn/ensemble.py --ours D
```

Consonnes (lectures LibriVox dans `data/learn/librivox/`) :

```bash
python tools/learn/consonants.py --real data/learn/librivox/*.mp3
node   tools/learn/consonant-render.mjs men D/men     # idem women
python tools/learn/consonants.py --ours D/men          # → ours_consonants.json (copier en ours_men.json / ours_women.json)
python tools/learn/consonants.py --fit                 # → noise_fit.json (à reporter dans NOISE)
```

Transitions (après analyze.py ; l'attaque après un silence est reprise par profile.py) :

```bash
python tools/learn/transitions.py --corpus                         # (reprenable)
python tools/learn/transitions.py --ours rendu.wav --gb 3139 --name x
python tools/learn/transitions.py --report "Dom Gajard" --vs x
```

Requiert Python 3 + numpy et ffmpeg. Seules des **mesures dérivées** sont
conservées (`data/learn/` n'est pas versionné ; `style-profiles.js` ne
contient que des nombres) : aucun audio n'est copié. Un chœur à l'unisson
donne une couleur moyenne, pas des voix individuelles ; le premier formant
n'est pas mesurable ainsi (dominé par les harmoniques graves et la salle),
seuls F2 et F3 sont appris.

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
js/voice/           chœur de synthèse : latin-g2p, voice-plan, choir-worklet, voice-engine, multi-engine, style-profiles (généré)
js/playback.js      ordonnanceur + synchronisation + clic-to-seek
js/audio-export.js  export WAV / MP3 du rendu sonore (OfflineAudioContext)
js/mp3-worker.js    encodage MP3 (vendor/lamejs.js, LGPL, non modifié)
js/gregobase.js     GregoBase : API, index, ordre des pages, messes / offices
js/gregobase-ui.js  fenêtre GregoBase (recherche, livre, recueil)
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
| GregoBase (partitions importées à la demande) | CC0-1.0 | données lues par l'API publique, rien n'est copié dans le dépôt |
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
