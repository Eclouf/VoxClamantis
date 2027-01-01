# Vox Clamantis

Application web pour le chant grégorien : on saisit, ouvre ou importe une
pièce en **GABC**, la partition s'affiche en notation carrée (**TexSurge**),
et on l'écoute jouée à l'**orgue** (échantillons réels) et/ou chantée par un
**chœur de synthèse** interprétant selon la méthode de Solesmes.

Version du chœur : voir la pastille de l'en-tête (`js/version.js`).

**Licences, en bref** — chaque section ci-dessous indique la licence de ce
qu'elle utilise ; le tableau complet est en fin de document
([Licences](#licences)). Le code propre au projet n'a pas encore de licence
déclarée (pas de fichier `LICENSE`).

## Changements

Du plus récent au plus ancien.

### En cours (non commité)

- **Sauvegarde automatique** : le code GABC est gardé dans le navigateur
  (`localStorage`, clé `vc-gabc`) à chaque modification et en quittant la
  page, puis restauré au chargement suivant. Bouton **Enregistrer** (barre
  Fichier, et `.gabc` dans l'onglet Export) et **Ctrl+S** : téléchargement
  du fichier `.gabc` (Ctrl+S exportait le SVG).
- **Plus aucune requête vers Google (RGPD)** : EB Garamond et IM Fell
  English sont servies par le site (`vendor/fonts/`, woff2 latin et latin
  étendu, licence OFL). Les polices utilisées par les réglages sont
  chargées avant le premier rendu : une seule mise en page à l'ouverture
  au lieu de deux. Seule la fenêtre GregoBase contacte un site tiers
  (gregobase.net), et seulement quand on l'ouvre ; elle l'indique.
- **Export audio FLAC** (onglet Export) : sans perte, mêmes échantillons que
  le WAV, environ moitié moins lourd. Encodeur écrit pour le projet
  (`js/flac.js`, sans dépendance) exécuté dans un Worker ; titre de la pièce
  inscrit dans le fichier, MD5 vérifiable par `flac -t`.
- **Échantillons d'orgue en FLAC 24 bits** : les banques chargées par le site
  passent de 532 Mo de WAV à 187 Mo, à l'identique (chaque fichier vérifié).
  `tools/build-banks.py` produit désormais du FLAC ; `--flac [--delete-wav]`
  convertit une ancienne sortie WAV.
- `tools/learn/corpus.py` accepte les enregistrements `.flac`.
- Le jeu d'échantillons n'est plus nommé dans le dépôt (manifestes, script,
  docs, `.gitignore`) ; `build-banks.py` lit le premier fichier `*.organ`
  trouvé à la racine. Commentaires et docs mis à jour : les échantillons
  servis sont des FLAC.
- Version 0.23 : tempo des passages syllabiques et des versets mesuré sur
  le corpus (`tools/learn/tempo_context.py`, `tools/learn/tempo-context.mjs`)
  et repris par style (`tempoCtx`) ; « Ps. » (verset de psaume de l'introït)
  reconnu comme verset.
- Version 0.24 : banc d'essai objectif (`tools/learn/bench.py`,
  `tools/learn/bench-render.mjs`) — le moteur comparé aux vrais chœurs.
- Version 0.25 : les consonnes liées atteignent enfin le moteur (legato des
  consonnes, inactif depuis la 0.16) ; consonnes doubles tenues avec une
  seule explosion (« peccáta », « ecce ») ; première de deux occlusives sans
  explosion (« sanctus ») ; consonnes finales sur la voyelle qui précède ;
  s et x adoucis entre deux voyelles (Liber Usualis) ; fricatives voisées
  pulsées. Audit : `docs/12-audit-moteur-vocal.md`.
- Version 0.26 : voyelles des chœurs d'hommes selon la hauteur et le pupitre,
  apprises sur VocalSet (`tools/learn/vocalset_formants.py`, en boucle fermée
  sur des rendus à sec) : accord des formants à la hauteur chantée et écart
  entre basses, barytons et ténors propre à chaque voyelle. La couleur des
  voyelles à la dominante reste celle du moteur (celle des solistes lyriques
  assombrit le chœur : vérifié au banc d'essai) ; couleur par chœur
  (`vowelEq`) recalibrée. Chœurs de femmes inchangés.
- Version 0.27 : accord des voyelles à la hauteur lissé (tendance continue
  au lieu d'une courbe demi-ton par demi-ton qui faisait sauter les formants
  d'une note à l'autre et cassait le legato de la 0.26) ; « o » ouvert [ɔ],
  plus jamais fermé comme « ô » ; transitions de formants en S (ressort
  critique) d'une voyelle à l'autre, durée des transitions consonantiques
  selon le lieu (lèvres plus lentes que la pointe de la langue) ; voyelle
  légèrement nasalisée sur ses ~110 dernières ms devant m / n.
- Version 0.28 : consonnes chantées mesurées sur « Locus iste » (Choral
  Singing Dataset, CC BY-NC 4.0 : seules des mesures sont gardées) et sur
  des rendus à sec du moteur avec le même détecteur. Une sifflante ou la
  tenue d'une occlusive chantée dure ≈ 85 ms, que la note soit brève ou
  longue : s, p, t, k gardent donc une durée minimale même liés (le moteur
  les raccourcissait à 40–55 ms) ; place du bruit du s propre à chaque
  chanteur (pic de 3,4 à 7,6 kHz selon le chanteur), s 1,5 dB plus doux ;
  r battu avec une vraie micro-occlusion (la voix chute de 10–15 dB pendant
  ≈ 25 ms ; le r lié ne creusait que de 4 dB et tirait vers le l).
- Version 0.29 : source glottique LF (Fant 1995) pilotée par un seul
  paramètre, Rd (de la voix pressée à la voix soufflée), au lieu du trio
  quotient ouvert / phase de retour / filtre d'inclinaison ; voix un peu plus
  timbrée qu'avant (Rd ×0,8 chez les hommes, ×0,65 chez les femmes, choisis
  au banc d'essai). Pôles supérieurs du conduit vocal (≈ 5,5 et 6,6 kHz chez
  les hommes, +17 % chez les femmes) : la cascade de formants s'arrêtait à
  F6 et étouffait la voix (−10 dB vers 2,4–4 kHz, −15 à −20 dB au-delà, face
  aux chanteurs de « Locus iste »). Compression douce (2,5:1, attaque 30 ms)
  au lieu d'un limiteur dur à 12:1 qui saturait sur les notes fortes.
  Couleur par chœur (`vowelEq`) recalibrée.
- Version 0.30 (hommes) : voie parallèle qui remplit le creux entre F2 et
  F3 vers 1,5 kHz, plus marqué dans une cascade de formants que dans une
  vraie voix ; son gain suit la réponse de la cascade, pour relever ce creux
  de 5 dB (a, e, o) ou 3 dB (u) sans jamais le creuser. F2 du « a » monté de
  1150 à 1300 Hz. Couleur par chœur recalibrée. Le banc d'essai ne compte
  plus le spectre sous 150 Hz (bruit de fond des églises). Banc : 1,23 →
  1,15.
- Version 0.31 : brillance de la prise apprise par chœur — aigus de la voix
  au-dessus de 3 kHz (`hf`, +7 à +9 dB chez la plupart des chœurs d'hommes)
  et bruit des consonnes (`cons`), appris par `tools/learn/bright_loop.py`
  sur des pièces hors banc d'essai. Banc : 1,15 → 1,07.
- Version 0.32 : banc d'essai plus fiable — la couleur des voyelles compare
  leur forme seule (le niveau propre d'une voyelle, mesuré sur le vrai
  enregistrement, pouvait être faussé de 25 dB par des trames de silence),
  au moins 60 trames par voyelle, fins de phrase comptées à partir de 4.
  Avec cette mesure, la 0.31 n'apportait rien (0,96 → 0,97) : son
  relèvement des aigus, dès 3 kHz, éclaircissait aussi les voyelles. Il
  agit désormais au-dessus de 5 kHz (second ordre à 6 kHz), réappris par
  chœur. Banc : 0,96 (0.30) → 0,94.
- Version 0.33 : souffle rayonné relevé au-dessus de 6 kHz, appris par
  chœur hors banc d'essai (`style.air`, `bright_loop.py --air`) : dans un
  vrai chœur, les aigus au-delà de 4 kHz viennent surtout du souffle.
  Relever tout le souffle et l'aspiration éclaircissait les voyelles ; ainsi
  ciblé, il ne les touche pas. Banc : 0,94 → 0,88.
- Version 0.34 : grave de la prise relevé sous ~250 Hz, appris par chœur
  hors banc d'essai (`style.low`, `bright_loop.py --low`). Sur toutes les
  voyelles, le moteur manquait de 5 à 13 dB vers 150–250 Hz : une couleur
  de salle et de micros plus que de voix, qu'une voix moins pressée ne
  comble pas. Banc, moyenne par pièce : 0,98 → 0,94 ; couleur des voyelles
  3,92 → 3,67 dB, spectre moyen 3,92 → 3,34 dB.
- Version 0.35 : couleur des voyelles (`vowelEq`) apprise en boucle fermée
  sur des pièces hors banc d'essai (`tools/learn/vowel_loop.py`), avec la
  mesure de forme du banc ; seul l'écart de chaque voyelle à la voyelle
  moyenne est corrigé. Souffle et consonnes réappris par-dessus. Banc :
  médiane 0,91 → 0,85, moyenne par pièce 0,94 → 0,93 ; couleur des
  voyelles 3,67 → 3,48 dB.
- Version 0.36 : l'analyse des enregistrements corrige les hauteurs lues une
  octave trop bas (ou trop haut) : 20 pièces du corpus, surtout
  Fontgombault, étaient rendues une octave sous le chant réel. La hauteur
  médiane doit tomber dans la tessiture du chœur (hommes MIDI 47–67,
  femmes 55–79). Fontgombault réappris sur la bonne octave. Banc, sur la
  référence corrigée : moyenne par pièce 0,990 → 0,978, médiane
  0,88 → 0,87 ; Fontgombault 1,24 → 1,11.
- Version 0.37 : place des formants F1 et F2 de chaque voyelle apprise en
  boucle fermée hors banc d'essai, par chœur (`style.fmt`,
  `tools/learn/fmt_loop.py`). Seul l'écart de chaque voyelle à la voyelle
  moyenne est corrigé ; les décalages restent petits (1 à 4 % le plus
  souvent). Banc : moyenne par pièce 0,978 → 0,972 ; couleur des voyelles
  3,45 → 3,32 dB, spectre moyen 3,61 → 3,51 dB.

### GregoBase, onglet Export, repère de lecture (`f92469c`)

- **Import GregoBase** : recherche de pièces avec leurs sources, messe ou
  office entier d'un livre, recueil des pièces importées (voir
  [Partitions de GregoBase](#partitions-de-gregobase)).
- **Onglet Export** dans les réglages (à la suite de Son, Interprétation,
  Partition) : SVG, PNG, WAV, MP3, copie du GABC. Les boutons quittent la
  barre du haut.
- **Rendu toujours automatique** : le groupe « Édition » (Rendre / Aperçu)
  est retiré ; Ctrl+Entrée force un rendu immédiat.
- **Repère de lecture dans le GABC** : pendant la lecture, la syllabe en
  cours et la note qui sonne sont surlignées dans l'éditeur, qui suit la
  lecture — en mode mêlé comme en mode séparé (paroles et notes).
- **Barres de défilement discrètes** : fines, sans rail, visibles au survol.

### Version 0.22 (`bd08a8e`)

- Glissé d'une note à l'autre ralenti selon l'intervalle ; attaque après un
  silence apprise sur le corpus.
- Passages syllabiques plus allants et liés ; versets, Glória Patri et
  psaumes un peu plus allants.
- Pastille de version dans l'en-tête ; exemple *Kyrie VII « Splendor
  æterne »*.

### Transitions de note à note (`40b9d01`, 0.21)

- Conduite de la hauteur entre les notes mesurée sur ≈ 680 pièces
  (`tools/learn/transitions.py`). Les durées de glissé apprises ont ensuite
  été écartées en 0.22, à l'écoute.

### Données apprises : voyelles, timbre, ensemble, consonnes (`36056da`, 0.17–0.20)

- Couleur de chaque voyelle apprise sur le corpus ; timbre selon la hauteur
  (VocalSet) ; écarts entre choristes (Choral Singing Dataset) ; spectre des
  consonnes (LibriVox).

### Prise de son et acoustique (`789901b`, 0.16)

- Schola en arc de cercle captée par un couple de micros réaliste,
  premières réflexions de l'église, acoustique du lieu par style, source
  vocale plus naturelle.

### Chœur de synthèse (`be39112`)

- Chœurs d'hommes et de femmes chantant les paroles en latin ecclésiastique ;
  styles appris sur des enregistrements.

### Première version (`eee5b13`, `c395a5e`)

- GABC → partition TexSurge, lecture à l'orgue avec surlignage synchronisé,
  interprétation selon Solesmes, accompagnement `[alt:]`, export SVG / PNG.

## Lancer

Site statique, aucun build :

```bash
# depuis la racine du projet
python -m http.server 8000
# ou
npx serve .
```

Puis ouvrir `http://localhost:8000` (ou `http://localhost:3000` avec serve).

- Servir en HTTP, pas en `file://` : les échantillons et les manifestes sont
  chargés par `fetch`.
- L'audio démarre au premier clic (▶), politique des navigateurs.
- Les **échantillons d'orgue** ne sont pas dans le dépôt (`samples/processed/`
  est ignoré par git) : seuls les manifestes `samples/bank-*.json` sont
  versionnés. Un déploiement doit copier les fichiers FLAC de
  `samples/processed/`, sinon l'orgue reste muet (le chœur, calculé dans le
  navigateur, fonctionne sans eux).

## Utilisation

1. **Charger une pièce** : menu *Exemples…*, bouton **GregoBase**, **Ouvrir**
   (fichier `.gabc`) ou saisie directe. **Préambule** insère un en-tête type
   (`name:`, `book:`, `mode:`…).
2. **Rendu automatique** pendant la saisie (Ctrl+Entrée pour forcer) : SVG
   TexSurge. Jusqu'à deux `annotation:` sont empilées au-dessus de la
   lettrine, comme `\gregorioannotation` dans GregorioTeX.
3. **Réglages** (⚙ dans la barre de la partition), quatre onglets :
   - **Son** : orgue et/ou chœurs, style, jeu d'orgue, volumes, hauteur
     (dominante, note de départ ou demi-tons), accompagnement ;
   - **Interprétation** : tempo (108 BPM par défaut, celui de Dom Gajard),
     méthode de Solesmes, graine ;
   - **Partition** : paramètres de mise en page (Typo.json, repris de
     GABC-Tools-Web) ;
   - **Export** : **SVG**, **PNG** (partition), **WAV**, **FLAC**, **MP3**
     (rendu sonore), copie du **GABC**.
4. **Lecture** ▶ : notes en rouge, syllabe en vert (tant qu'elle dure,
   mélisme compris), accord `[alt:]` en bleu. Clic sur une note ou une
   syllabe = lecture depuis ce point. **Dans l'éditeur**, la syllabe en
   cours et la note qui sonne sont surlignées en bleu ; le code défile pour
   les garder visibles (pas pendant la frappe).
5. **Code Mêlé / Séparé** (en-tête du volet code) : en mode séparé, paroles
   en haut (« Hó-di-e Chri-stus », tiret = syllabe) et notes en bas
   (préambule puis une tranche « (…) » par syllabe ; « (f)(g) » collés =
   même syllabe). Chaque saisie est refondue dans le GABC normal, qui reste
   la seule source.
   - Un mot tapé sans tiret est coupé par
     [hyphen-la](https://github.com/gregorio-project/hyphen-la) (latin
     liturgique) ; les monosyllabes de la source ne sont pas recoupés ;
     « _ » = syllabe vide ; « * », « † », « <i>ij.</i> » vont sur les barres.
   - « Couper » réécrit les paroles avec les tirets réellement appliqués.
     Case **Syllabes** décochée : paroles en texte simple ; les mots
     inchangés gardent le découpage du GABC (« Chri-stus » du livre), seuls
     les mots nouveaux passent par hyphen-la.
   - Les lignes des paroles font face à celles des notes. Si le GABC
     contient du texte que ce mode ne sait pas reproduire à l'identique
     (texte sur une barre, commentaire dans un mot…), un avertissement
     s'affiche.

*Licences* : TexSurge — MIT (code) et OFL-1.1 (polices) ; CodeMirror 5
(éditeur) — MIT ; motifs hyphen-la — MIT.

## Partitions de GregoBase

Bouton **GregoBase** (groupe Fichier) : fenêtre d'import depuis
[gregobase.net](https://gregobase.net/) (≈ 20 000 pièces), par son API
publique (CORS ouvert, aucun serveur à installer).

- **Rechercher une pièce** : incipit (sans accents, mots dans le désordre),
  filtres type / mode / livre / langue. Le détail d'une pièce montre
  l'aperçu rendu par GregoBase, ses **sources** (livre, année, page), ses
  étiquettes et son transcripteur ; « Ouvrir dans l'éditeur » la charge.
- **Messe / office entier** : les pièces d'un livre (Liber Usualis,
  Graduale, Antiphonale…) dans l'ordre des pages, regroupées en blocs.
  GregoBase ne note pas les fêtes : les blocs sont **reconstitués** d'après
  l'ordre du livre — un introït ouvre une messe, une pièce de messe après la
  communion ouvre la suivante (Quatre-Temps sans introït imprimé), l'office
  suit la messe, l'antienne qui suit hymne + antienne du cantique ouvre une
  nouvelle heure, un ordinaire du Kyriale (« Kyrie IV », « Agnus XII »…)
  forme un bloc. Vérifier avant d'importer : on peut décocher des pièces
  puis « Importer le bloc ». Depuis le détail d'une pièce, « Messe /
  office » ouvre directement son bloc.
- **Recueil** : les pièces importées, gardées dans le navigateur
  (localStorage), modifications de l'éditeur comprises. Une bande
  « Recueil » sous la barre de la partition (liste, ◀ ▶) passe d'une pièce à
  l'autre.
- **Options d'import** (API GregoBase) : signes rythmiques de Solesmes tels
  quels, sans hauteurs d'épisème forcées ou retirés (édition vaticane),
  graphie i/j et æ/œ, sans neumes anciens (NABC, par défaut).

Le GABC est demandé à l'import (`/api/chants/{id}/gabc`) avec l'en-tête
généré par GregoBase ; `book:` est réduit au livre d'origine, la liste
complète des éditions restant en commentaire. L'index de recherche
(`/api/chants`, 21 requêtes) et les livres (`/api/sources/{id}`) sont gardés
une semaine dans le Cache Storage du navigateur (« Actualiser » pour
relire). Le dump nocturne `gregobase.json.gz` n'est pas utilisable depuis
une page (pas d'en-tête CORS sur GET).

*Licence* : partitions GregoBase dans le **domaine public (CC0-1.0)** ; rien
n'est copié dans le dépôt, les pièces sont lues à la demande. Quelques
pièces marquées « sous droits » par GregoBase ne sont pas diffusées par son
API : le bouton d'ouverture est alors désactivé.

## Interprétation (méthode de Solesmes)

Le rythme suit Dom Mocquereau (*Le Nombre musical grégorien*) et Dom Gajard
(*The Solesmes Method*, 1960) :

- **toujours** : ictus (épisème vertical, notes longues, neumes, pressus,
  quilisma, oriscus écrit), temps composés de 2 ou 3 temps premiers,
  hiérarchie des barres et repos « dans le rythme », mora vocis,
  enjambements, cadence finale (finale = 2 temps exacts) ; clivis et pes
  doublement pointés : `ed..` / `ef..` comme `e.d.` / `e.f.` ; torculus
  arrondi au sommet ;
- **option « Interprétation Solesmes »** (désactivée par défaut pour
  l'orgue, toujours appliquée au chœur) : ictus arsiques / thétiques, ligne
  dynamique et grand rythme, accent latin, épisèmes selon la position, tempo
  souple (élan, ritardando de phrase).

La variation humaine (±12 %) est volontaire et **à graine** (Interprétation →
graine / « Varier ») : même graine = même exécution.

*Licence et sources* : les ouvrages de référence (PDF) sont gardés en local
dans `docs/` et **non versionnés** (sous droits ou volumineux) ; seules les
règles qui en sont tirées sont dans le code. Modèle de durées « rythme
libre » inspiré de jgabc (Unlicense).

## Chœur de synthèse

Onglet Son → **Chant** : trois boutons combinables, **Orgue**, **Hommes**,
**Femmes** (au moins un actif). La mélodie est chantée en direct, paroles
comprises, par un ou deux chœurs à l'unisson calculés dans le navigateur
(aucun fichier à télécharger), seuls ou doublés par l'orgue ;
l'accompagnement reste à l'orgue. Même lecture, surlignage et export
qu'avec l'orgue. Hommes une octave sous l'orgue (dominante ≈ la3), femmes à
la hauteur de l'orgue (≈ la4). Plan : `docs/10-plans-chant-vocal.md`.

- **Prononciation** (`js/voice/latin-g2p.js`) : latin ecclésiastique à la
  romaine — c/g doux devant e, i, æ, œ ; ch = k ; gn mouillé ; sc + e/i =
  ch ; xc = k·ch ; cc = t·tch ; ti + voyelle = tsi ; qu = kw ; h muet
  (mihi = miki) ; æ, œ = e ; au diphtongue ; r battu, rr roulé.
- **Placement** (`js/voice/voice-plan.js`) : consonnes d'attaque prises
  avant le temps, voyelle sur la note et tenue sur tout le mélisme, syllabes
  d'un même mot liées, répercussion douce des notes répétées, consonnes
  finales en fin de syllabe, inspiration audible aux barres. Comme à
  Solesmes, la voix ne s'interrompt qu'aux barres.
- **Synthèse** (`js/voice/choir-worklet.js`, AudioWorklet) : par chanteur,
  source glottique KLGLOTT88 (jitter, shimmer, souffle, dérive de justesse,
  vibrato monastique tardif, attaque légèrement par-dessous après un
  silence), 5 formants en cascade + nasales, bruits d'articulation ;
  coarticulation par lissage des cibles ; hauteur conduite « en ressort »
  (glissé en S, erreur d'intonation corrigée à l'oreille).
- **Pupitres** : 8 chanteurs par chœur, chacun avec sa voix — hommes :
  3 basses, 2 barytons, 3 ténors ; femmes : 4 altos, 4 sopranos. Chacun a sa
  façon de former les voyelles, sa résonance, son grain, ses consonnes, sa
  puissance, son minutage (±20 ms), sa justesse et ses respirations.
- **Schola en arc de cercle et prise de son réaliste** : arc centré sur les
  micros, une ou deux rangées, couple ORTF par défaut (variantes : paire
  d'omnis espacés, ou paire + cardioïde central). Chaque chantre a ses
  trajets propres jusqu'aux micros et ses premières réflexions dans
  l'église ; la réverbération (abbatiale ≈ 3,8 s) n'apporte plus que la
  queue diffuse. Les annulations entre voix presque à l'unisson ne se
  perçoivent plus.
- **Calibrage sur Solesmes** : glissés, intonation, nuances, répercussions et
  clarté du timbre réglés par mesure sur le répons *Hodie nobis cælorum*
  dirigé par Dom Gajard (≈ 108 BPM dans Vox Clamantis).
- **Chant syllabique et versets** : sur au moins trois syllabes d'une seule
  note, mouvement plus allant et plus lié ; versets (de ℣ ou « Ps. » à la
  double barre ou au ℟), Glória Patri et psaumes (`office-part`) un peu plus
  allants ; cumul plafonné à −15 %. Avec un style, accélérations mesurées
  sur ses enregistrements (environ −3 % en moyenne ; Triors presse le
  syllabique, Solesmes les versets) ; sans style, −5 % et −4 %.
- Deux chœurs ensemble demandent environ deux fois plus de calcul.
- Limite : c'est une synthèse — intelligible et naturelle dans la conduite,
  mais le timbre reste celui d'un chœur synthétique.

*Licence* : moteur vocal écrit pour le projet ; il ne contient aucun audio,
seulement des nombres appris (section suivante).

### Styles appris sur des enregistrements (`tools/learn/`)

Le menu **Style** (onglet Son) applique un profil mesuré sur les
enregistrements d'un chœur réel (Solesmes — Dom Gajard par défaut,
Fontgombault, Triors, Institut du Christ-Roi, moniales d'Argentan…) : tempo,
repos par niveau de barre, legato, nuances, ralenti des cadences, vie du mot,
couleur de chaque voyelle, attaque après un silence, et **acoustique du
lieu** (durée de réverbération de 2,9 s à 5,2 s, couleur, taille de
l'église, estimées « en aveugle » puis calées sur des rendus du moteur).
« Moteur (sans profil) » revient aux valeurs par défaut.

D'autres jeux de données ont servi à régler le moteur lui-même :

- **Timbre selon la hauteur** — VocalSet (Wilkins et al. 2018 ; 20 chanteurs
  professionnels) : ouverture de la glotte, éclat et souffle demi-ton par
  demi-ton ; table `PITCH_TIMBRE` du worklet, correction à 70 % (seules les
  tendances sont reprises).
- **Écarts entre choristes** — Choral Singing Dataset (Cuesta et al. 2018 ;
  4 chanteurs par pupitre, un micro chacun) : justesse propre ≈ 5 cents,
  erreur par note ≈ 11 cents, minutage ≈ 35 ms ; repris à mi-chemin.
- **Spectre des consonnes** — trois chapitres de *De Imitatione Christi* lus
  pour LibriVox (prononciation ecclésiastique) : forme du spectre de s, ch,
  f et des respirations (`noise_fit.json`).
- **Transitions** — corpus entier (≈ 680 pièces) : attaque par-dessous après
  un silence (−50 à −90 cents), reprise à 60 %.
- **Tempo des passages syllabiques et des versets** — corpus entier
  (≈ 680 pièces) : syllabique / reste ≈ 0,97, verset / répons ≈ 0,97 ;
  par chœur, écart à la moyenne pondéré par le nombre de pièces
  (n/(n+10)) (`tempo_context.py`).

Chaîne de production (corpus local : dossiers = lieu, fichiers = pièce, en
`.mp3`, `.wav` ou `.flac`) :

```bash
python tools/learn/corpus.py      # inventaire + appariement GregoBase → data/learn/
node   tools/learn/timelines.mjs  # timeline de chaque GABC apparié
python tools/learn/analyze.py     # suivi de hauteur, alignement, mesures (reprenable)
python tools/learn/acoustics.py   # acoustique des lieux (reprenable)
python tools/learn/profile.py     # agrégation par chœur → js/voice/style-profiles.js
```

Outils complémentaires (voir l'en-tête de chaque script) :
`vowel_calib.py` (référence des voyelles du moteur),
`vocalset_formants.py` (formants des voyelles selon le pupitre et la
hauteur, table `VOWEL_TUNE`), `vocalset.py` +
`dry-render.mjs` + `vocalset_fit.py` (timbre selon la hauteur),
`ensemble.py` + `ensemble-render.mjs` (écarts entre choristes),
`consonants.py` + `consonant-render.mjs` (consonnes),
`csd_consonants.py` + `csd-render.mjs` (consonnes chantées, « Locus
iste »), `transitions.py`
(transitions), `tempo-context.mjs` + `tempo_context.py` (tempo syllabique /
versets). Requiert Python 3 + numpy et ffmpeg.

**Banc d'essai** (`bench.py` + `bench-render.mjs`, depuis la 0.24) : le moteur rend 24 pièces du corpus (4 par chœur), chacune au tempo et à la hauteur de son enregistrement et avec le style du chœur qui l'a chantée. Le rendu se fait hors navigateur, mais il est identique à l'export à moins de 1 dB près.

Les rendus passent ensuite dans les mêmes mesures que les enregistrements :
- couleur des voyelles et spectre moyen ;
- creux entre notes, syllabes et mots ;
- répercussions ;
- souffle aigu et sifflantes ;
- glissés.

Le score résume l'écart au réel : plus il est bas, plus le rendu est proche.

```bash
python tools/learn/bench.py --select              # choix des pièces (une fois)
python tools/learn/bench.py --run 0.25 [--wav]    # mesure de la version courante
git archive 36056da | tar -x -C /chemin/v020      # une ancienne version…
python tools/learn/bench.py --run 0.20 --root /chemin/v020
python tools/learn/bench.py --report 0.20 0.25    # comparaison chœur par chœur
```

*Licences des données* :

| Source | Licence | Ce qui est gardé |
|---|---|---|
| Enregistrements de chœurs (Solesmes, Fontgombault, Triors, Institut du Christ-Roi, Argentan…) | droits réservés, **non redistribuables** | rien de l'audio (ni dans le dépôt, ni sur le site) : seulement des mesures agrégées dans `js/voice/style-profiles.js` |
| VocalSet | CC BY 4.0 | quelques tendances numériques (`PITCH_TIMBRE`) ; citation : Wilkins et al., 2018 |
| Choral Singing Dataset | **CC BY-NC 4.0** (pas d'usage commercial) | quelques écarts-types ; citation : Cuesta et al., 2018 — à revoir si le projet devait devenir commercial |
| LibriVox (*De Imitatione Christi*) | domaine public | forme de spectres (`noise_fit.json`) |
| GregoBase (dump pour l'appariement) | CC0-1.0 | partitions appariées, dans `data/learn/` (non versionné) |

`data/learn/` n'est pas versionné ; les enregistrements de référence à la
racine (`*.mp3`) sont ignorés par git.

## Accompagnement (accords `[alt:…]`)

Option **Son → Accompagnement** : les accords notés au-dessus de la portée
sont joués par un second clavier (Bordone 8' par défaut, ou Principale 8' /
Flauto 8', volume séparé), accord complet entre **do4 et ré5**, et la
**pédale Subbasso 16'** joue la tonique de l'accord à l'octave inférieure
(option « Pédale 16' »). Chaque accord est tenu jusqu'au suivant.

- `sol⁶`, `Mib`, `ré⁶`… : **basse** de l'accord + chiffrage (rien = accord
  parfait, ⁶ = sixte, 4 = quarte et sixte, 2 = 7e au 3e renversement) ;
- `5`, `6`, `4`, `2` seuls : intervalle de la note chantée au-dessus de la
  basse.

Les noms sont souvent écrits dans une tonalité **transposée** par rapport à
la dominante du mode (ex. *Hodie nobis* : mode 5, dominante écrite do,
accords notés avec la dominante en si). Le décalage est détecté
automatiquement ou imposé (« Notés en »). Voir `js/accompaniment.js`.

## Export audio

Onglet **Export** : la pièce est rejouée hors ligne (`OfflineAudioContext`)
avec le chant, l'accompagnement s'il est activé, le même jeu, la même
transposition et la même interprétation qu'à la lecture ; 48 kHz stéréo,
niveau réduit seulement si la somme écrêterait.

| Format | Détail |
|---|---|
| WAV | PCM 16 bits, lisible partout |
| FLAC | 16 bits **sans perte** (mêmes échantillons que le WAV, ≈ moitié moins lourd) ; encodeur du projet `js/flac.js` (prédicteurs fixes, codage de Rice, MD5) dans un Worker |
| MP3 | 192 kb/s, lamejs dans un Worker |

*Licences* : lamejs — **LGPL-3.0**, fichier séparé (`vendor/lamejs.js`, non
modifié) chargé seulement pour l'export MP3 ; encodeur FLAC écrit pour le
projet.

## Orgue

Quatre jeux : **Principale 8'**, **Flauto 8'**, **Bordone 8'** (par défaut),
**Subbasso 16'** (pédale). Chaque note est jouée avec sa vraie attaque, sa
tenue bouclée et un relâchement réel choisi selon la durée d'appui.

- Fichiers servis : `samples/processed/<jeu>/mNNN/<prise>/attack.flac`,
  `hold.flac`, `release.flac` — **FLAC 24 bits stéréo 48 kHz**, décodés
  nativement par les navigateurs, chargés note par note à la lecture
  (≈ 190 Mo pour les quatre jeux).
- Manifestes : `samples/bank-*.json` (chemins, points de boucle, gains,
  durées d'appui des relâchements, `midiOffset`).
- Couverture : jeux de 8' du la 110 Hz au mi 659 Hz (midi 45–76 ; Flauto
  jusqu'à 65) ; Subbasso midi 36–65 (`midiOffset: +12`). Hors couverture :
  transposition depuis l'échantillon voisin (±6 demi-tons au plus) ou
  silence.
- Les banques sont produites par `python tools/build-banks.py` (voir
  l'en-tête du script).

*Licence* : les échantillons d'orgue relèvent de la licence de leur auteur ;
ils **ne sont pas dans le dépôt** et leurs conditions de diffusion sont à
vérifier avant toute mise en ligne publique. Le moteur d'échantillons
(`js/samplebank.js`, `js/engine.js`) est écrit pour le projet.

## Tests et outils

```bash
npm test                                # tous les tests headless (quelques secondes)
node tools/inspect.mjs re1.gabc         # tableau note par note (ictus, temps, durées)
node tools/inspect.mjs -e "(c4) a(f') b(g.) (::)" --expr --seed 3
```

`tools/test-flac.mjs` décode les FLAC produits avec ffmpeg quand il est
installé (sinon ce contrôle est ignoré).

## Structure

```
index.html            UI
css/style.css         styles, surlignage, repère de lecture
js/app.js             câblage UI
js/version.js         version du chœur (pastille de l'en-tête)
js/gabc-editor.js     éditeur GABC (CodeMirror), modes mêlé / séparé, repère de lecture
js/gabc-split.js      séparation paroles / notes, refonte, table des positions
js/hyphen-la.js       césure latine (Liang) avec les motifs hyphen-la
js/gabc-score.js      GABC → SVG TexSurge + timeline (durées, positions dans le source)
js/notation.js        lecture du modèle TexSurge (hauteurs, syllabes, accent latin)
js/rhythm.js          analyse rythmique Solesmes (ictus, temps composés, barres)
js/expression.js      interprétation (arsis/thésis, dynamique, accent, tempo souple)
js/modal.js           finale / dominante modales (transposition)
js/accompaniment.js   accords [alt:]
js/rng.js             aléa à graine
js/samplebank.js      banque d'échantillons (recherche, transposition bornée)
js/engine.js          moteur Web Audio de l'orgue (attaque / tenue / relâchement)
js/voice/             chœur : latin-g2p, voice-plan, choir-worklet, voice-engine,
                      multi-engine, style-profiles (généré)
js/playback.js        ordonnanceur, surlignage, clic pour lire
js/audio-export.js    rendu hors ligne et export WAV / FLAC / MP3
js/flac.js            encodeur FLAC sans perte
js/flac-worker.js     encodage FLAC hors du fil principal
js/mp3-worker.js      encodage MP3 (vendor/lamejs.js)
js/gregobase.js       GregoBase : API, index, ordre des pages, messes / offices
js/gregobase-ui.js    fenêtre GregoBase (recherche, livre, recueil)
vendor/               TexSurge, CodeMirror, lamejs, hyphen-la (+ notices de licence)
samples/              bank-*.json (versionnés) ; processed/ et audio/ (non versionnés)
tools/                tests (npm test), inspect.mjs, build-banks.py, learn/
docs/                 analyse, architecture, plans, audits (PDF de référence non versionnés)
```

## Licences

| Composant | Licence | Usage dans le projet |
|---|---|---|
| Code propre au projet | **non déclarée** (pas de fichier `LICENSE`) | moteur, UI, chœur, outils, encodeur FLAC |
| TexSurge (`vendor/texsurge.min.js`) | MIT (code) + OFL-1.1 (polices) | rendu de la partition, tel quel — notices `vendor/TEXSURGE-LICENSE*.txt` |
| EB Garamond, IM Fell English (`vendor/fonts/`) | OFL-1.1 | polices des paroles et de la lettrine, hébergées par le site — notices `vendor/fonts/OFL-*.txt` |
| CodeMirror 5.65 (`vendor/codemirror/`) | MIT | éditeur GABC, tel quel — **notice de licence à ajouter dans `vendor/codemirror/`** |
| hyphen-la (`vendor/hyphen-la/`) | MIT | césure du latin liturgique, tel quel — notice `vendor/hyphen-la/LICENSE.txt` |
| lamejs (`vendor/lamejs.js`, @breezystack/lamejs 1.2.7) | LGPL-3.0 | export MP3, fichier séparé non modifié — notice `vendor/LAMEJS-LICENSE.txt` |
| playback.js de Chant-Of-The-Day | MIT | adapté (surlignage, groupes SVG, clic pour lire) ; ordonnanceur réécrit |
| jgabc | Unlicense | inspiration du modèle de durées « rythme libre » |
| GregoBase | CC0-1.0 | partitions lues à la demande par l'API ; dump utilisé hors ligne par `tools/learn/` |
| VocalSet | CC BY 4.0 | mesures dérivées seulement (timbre selon la hauteur) |
| Choral Singing Dataset | CC BY-NC 4.0 | mesures dérivées seulement (écarts entre choristes) — usage non commercial |
| LibriVox | domaine public | mesures dérivées seulement (consonnes) |
| Enregistrements de chœurs | droits réservés | non redistribués ; mesures agrégées seulement (styles) |
| Échantillons d'orgue | licence de leur auteur | non versionnés ; diffusion à vérifier avant mise en ligne |
| Ouvrages de référence (`docs/*.pdf`) | droits variables | gardés en local, non versionnés |

Détails : `docs/01-analyse.md`.

## Limites connues

- Interprétation calibrée sur les sources mais pas encore validée à
  l'écoute par un chantre — voir `docs/11-audit-projet.md`.
- Messes et offices GregoBase reconstitués d'après l'ordre des pages :
  blocs parfois trop larges (Semaine sainte, matines de Noël) ; vérifier
  avant d'importer.
- Repère de lecture en mode séparé : une position dont le texte a été
  retouché et pas encore relu n'est pas marquée.
- Orgue : la jonction tenue → relâchement reste une approximation, à
  affiner à l'écoute. L'accompagnement joue legato (l'accord quitté se
  relâche 30 ms après l'attaque du suivant).
- Hauteur : la tessiture est recentrée automatiquement (la4 = 440 Hz), puis
  transposée selon l'onglet Son ; la note visée prend toujours l'octave la
  plus proche de la4 (de ré#4 à ré5).
- Annotations `[alt:…]` : texte simple, sans TeX — bémol écrit « b »
  (`Mib`), exposants Unicode (`sol⁶`) ; les annotations qui se chevauchent
  sont décalées automatiquement.
- Chœur : deux chœurs en direct demandent une machine pas trop lente.
