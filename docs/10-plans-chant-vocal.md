# Plans — Chant vocal (latin ecclésiastique, méthode de Solesmes)

Deux plans : (1) synthèse d'un chœur générique, (2) voix réelles des moines
de Solesmes sous Dom Gajard. Chacun propose trois modes de rendu vocal,
dont un « réel ». Annexe : statut juridique de l'enregistrement Decca/Omega
173.859 trouvé sur archive.org.

---

# Plan 1 — Chant grégorien chanté par synthèse

## 1. Socle commun (réutilise l'existant)
- Garder `gabc-score.js` (timeline), `rhythm.js` (ictus, temps composés,
  arsis/thèse) et `expression.js` (ligne dynamique).
- Le moteur vocal remplace l'orgue sans changer le contrat : un `VoiceEngine`
  avec la même interface que `OrganEngine` (`noteOn`/`noteOff`). Ainsi
  `playback.js`, la synchronisation et le clic-pour-se-placer restent tels quels.
- Ajouter le texte syllabique à chaque `MusicalEvent` : syllabe, position
  dans le mot, accent tonique, liquescence (✅ fait, audit C2).
- **Prérequis** (audit `docs/11`) : paroles extraites (C2 ✅), timeline
  déterministe à graine (C3 ✅), réattaque des notes répétées dans le
  moteur vocal (M10 — à faire dans `VoiceEngine`). L'interprétation
  Solesmes est toujours active pour la voix : `buildTimeline(…, { voice: true })`.

## 2. Phonétique latine ecclésiastique (`js/voice/latin-g2p.js`)
- Règles graphème → phonème à la romaine :
  - c/g + e, i, ae, oe → [tʃ]/[dʒ] ; ch → [k] ; ph → [f] ; th → [t] ;
  - gn → [ɲ] ; sc + e/i → [ʃ] ; xc + e/i → [kʃ] ;
  - ti + voyelle → [tsi] (sauf après s, t, x) ;
  - h muet (mihi et nihil → [k]) ; j → [j] ; qu/ngu → [kw]/[gw] ;
    z → [dz] ; x → [ks] ;
  - ae/oe → [e] ; y → [i] ; au/eu en diphtongue ;
  - voyelles pures, jamais réduites ; r roulé battu ; s non voisé.
- Dictionnaire d'exceptions (Jesu, eleison [e.lé.i.son], alleluia, Kyrie…).
- Placement temporel :
  - les consonnes d'attaque sont prises **avant** le temps, la voyelle
    tombe sur la note ;
  - sur un mélisme, on tient la voyelle sur toutes les notes et on
    articule la consonne finale à la dernière note ;
  - les liquescentes reçoivent un temps de consonne voisée (m, n, l) sur
    la note liquescente.

## 3. Chœur : hommes **ou** femmes, jamais mélangés
- Option exclusive dans l'interface : `Chœur d'hommes` / `Chœur de femmes`.
  Aucun mode mixte n'existe dans le code.
- Tessiture : hommes à la hauteur écrite (do de référence ≈ ré3 à ré4) ;
  femmes à l'octave supérieure. Transposition automatique pour centrer
  l'ambitus de la pièce dans la tessiture choisie.
- Effet de chœur à l'unisson :
  - N voix (de 6 à 30), chacune avec un désaccord de ±5 à 8 cents et un
    décalage d'attaque de 10 à 30 ms ;
  - vibrato quasi nul (style monastique) et léger souffle ;
  - acoustique d'abbatiale par réverbération à convolution.

## 4. Interprétation Solesmes (Gajard / Mocquereau) en paramètres vocaux
- **A1/A2** : temps premier égal et indivisible ; temps composés de 2 ou 3 ;
  mora ×2 ; épisème horizontal ; pressus, strophicus et oriscus selon `docs/07`.
- **A3** : l'ictus est un appui de contact, sans accent d'intensité, avec
  seulement un micro-renforcement variable (0 à 1,5 dB).
- **A4** : accent latin léger et arsique, rendu par un petit gain de
  brillance plutôt que d'intensité, lancé vers la finale ; on n'écourte
  jamais la pénultième d'un dactyle.
- **A5/A6/A7** : arsis avec léger crescendo et élan ; thèse avec
  decrescendo et léger ralenti ; le sommet forme une arche (crescendo
  d'approche, puis émission douce et arrondie).
- **B1** : legato vocal total, glissement des formants entre voyelles,
  aucune coupure aux petites barres.
- **B3** : respirations hiérarchisées (quart de barre, demi-barre, barre,
  double barre), avec de vraies inspirations audibles d'une durée
  proportionnelle.
- **B4** : tempo souple par incise, ralenti avant les grandes cadences.
- **B5 à B9** :
  - l'épisème adoucit ; la clivis n'est jamais pressée ;
  - les grands intervalles descendants sont arrondis ;
  - les notes tenues restent vivantes ;
  - la cadence finale est élargie et la finale dure 2 temps.
- Préréglages « Gajard » et « Mocquereau strict » : ils règlent ensemble
  l'intensité de l'expression et la souplesse du tempo.

## 5. Trois modes de rendu vocal
1. **Synthèse formantique temps réel** (Web Audio + AudioWorklet)
   - Source glottique (modèle de type LF), puis 5 formants par voyelle,
     avec des tables distinctes pour les hommes et pour les femmes.
   - Consonnes par bruit filtré et occlusions.
   - Rendu immédiat, hors ligne, sans dépendance ; résultat stylisé.
2. **Synthèse neuronale de chant** (rendu en différé, Python)
   - Modèle acoustique de chant (type DiffSinger/NNSVS) avec vocodeur
     neuronal.
   - Deux modèles, un masculin et un féminin, entraînés sur des chantres
     en latin ecclésiastique.
   - Le navigateur exporte une partition intermédiaire (phonèmes, durées,
     F0, dynamique). Le rendu WAV se fait par chœur, puis la lecture est
     synchronisée dans l'application.
3. **Mode réel : échantillons de vraies voix enregistrées**
   - Enregistrer un chœur d'hommes et un chœur de femmes, en séances
     séparées, sur toute la tessiture, demi-ton par demi-ton :
     - voyelles a, e, i, o, u tenues ;
     - diphones consonne + voyelle et voyelle + consonne du latin
       ecclésiastique ;
     - respirations.
   - Découper en attaque / tenue / relâchement avec plusieurs prises, sur
     le modèle de `build-banks.py` et des banques `samples/bank-*.json` :
     `samples/voice/<chœur>/<phonème>/<midi>.wav`.
   - Lecture concaténative : enchaînement de diphones avec fondu enchaîné
     sur la voyelle, prises alternées (round-robin), petites variations de
     hauteur et de temps pour le naturel.

## 6. Étapes
1. Enrichir la timeline (texte, phonèmes) ; tester le G2P sur le
   répertoire du Graduale.
2. Écrire `VoiceEngine` (interface commune) et le mode 1 ; valider sur
   `re1.gabc`.
3. Brancher l'expression Solesmes sur les paramètres vocaux ; ajouter les
   respirations hiérarchisées.
4. Ajouter le sélecteur hommes/femmes avec transposition, l'effet de chœur
   et la réverbération.
5. Mode 3 : protocole d'enregistrement, script de banques vocales, moteur
   concaténatif.
6. Mode 2 : constituer et annoter le corpus, entraîner les deux modèles,
   mettre en place le pipeline d'export et de rendu.
7. Validation :
   - écoute par des chantres, sur une grille reprenant les règles A1 à B9 ;
   - tests automatiques sur les durées, les ictus et les phonèmes
     (`tools/test-*.mjs`).

---

# Plan 2 — Vraies voix des moines de Solesmes sous Dom Gajard

## 1. Préalable : droits et corpus
- Inventorier les enregistrements de la Schola de Solesmes dirigée par
  Gajard : Gramophone/HMV (années 1930), Decca (années 1950-1960),
  rééditions Accord. Voir l'annexe pour Decca/Omega 173.859.
- Obtenir l'accord de l'Abbaye Saint-Pierre de Solesmes et des ayants
  droit des labels pour l'analyse, l'entraînement et la diffusion. Sans
  accord écrit, les modes 2 et 3 restent un usage de recherche interne.
- Côté femmes (aucun mélange) : utiliser les enregistrements des moniales
  de Sainte-Cécile de Solesmes (même école), avec la même démarche de
  droits. On ne convertit jamais une voix de moine en voix féminine.

## 2. Préparation du corpus
- Numériser à partir de la meilleure source possible.
- Restaurer (bruit de surface du 78 tours, souffle, clics) sans écraser
  l'acoustique.
- Transcrire en GABC chaque pièce enregistrée, selon l'édition de
  l'époque (Liber Usualis, Graduale de 1908).
- Aligner de force les phonèmes sur les notes (type Montreal Forced
  Aligner), avec un dictionnaire latin **tel que prononcé à Solesmes** :
  - mesurer sur le corpus la couleur des voyelles (u, e ouverts ou fermés,
    influence française) ;
  - en tirer un profil « Solesmes-Gajard » qui s'ajoute au G2P du Plan 1.
- Extraire : F0, durées par note, enveloppe dynamique, respirations,
  réponse acoustique de l'abbatiale.

## 3. Interprétation : calibrer sur le réel
- Comparer les prédictions de `rhythm.js` et `expression.js` aux mesures
  faites sur Gajard : ictus, temps composés, mora, épisème, cadences,
  arsis/thèse.
- Ajuster les rapports de durée, la souplesse du tempo, la profondeur des
  crescendos, les respirations et la retenue cadentielle.
- En tirer le préréglage « Gajard mesuré », distinct du préréglage
  « théorique » du Plan 1 (Gajard 1960, Mocquereau).

## 4. Chœur : moines **ou** moniales, jamais mélangés
- Même sélecteur exclusif que dans le Plan 1.
- Timbre, effectif apparent et dispersion de l'unisson sont mesurés : sur
  la Schola de Gajard pour les hommes, sur Sainte-Cécile pour les femmes.
- Diapason d'origine respecté ; transposition en option.

## 5. Trois modes de rendu vocal
1. **Synthèse paramétrique calibrée**
   - Moteur formantique du Plan 1, avec les formants, la source glottique,
     le souffle et la dispersion de chœur extraits du corpus Gajard.
   - Réverbération à convolution estimée à partir des enregistrements.
   - Temps réel dans le navigateur ; timbre « à la manière de ».
2. **Modèle neuronal entraîné sur les voix de Solesmes**
   - Modèle de chant choral (type DiffSinger) avec vocodeur, appris sur le
     corpus aligné : un modèle moines, un modèle moniales.
   - Conditionné par les phonèmes, la F0 et la dynamique issus du
     préréglage « Gajard mesuré ».
   - Il chante n'importe quel GABC avec le timbre et le style de la Schola.
   - Rendu en différé, puis lecture synchronisée dans l'application.
3. **Mode réel : les enregistrements eux-mêmes**
   - (a) Pièces enregistrées : lecture de l'original de Gajard, aligné note
     par note sur la partition, avec surlignage synchronisé et
     clic-pour-se-placer.
   - (b) Pièces non enregistrées : synthèse par sélection d'unités.
     - Choisir dans le corpus des segments réels (diphones ou syllabes, à
       la bonne hauteur, dans le même contexte d'ictus et de dynamique).
     - Les recoller avec un léger ajustement de hauteur et de durée.
     - Préférer les unités issues du même mode et du même type de neume.

## 6. Étapes
1. Droits et inventaire ; numérisation et restauration.
2. Transcription GABC et alignement forcé ; profil phonétique Solesmes.
3. Mesures d'interprétation ; calibrage de `rhythm.js` et `expression.js` ;
   préréglage « Gajard mesuré ».
4. Mode 3a (lecture alignée des originaux), puis mode 1 (paramétrique
   calibré).
5. Mode 3b (sélection d'unités), avec une base d'unités indexée par
   phonème, hauteur, ictus et dynamique.
6. Mode 2 : entraînement des modèles moines et moniales ; pipeline
   d'export et de rendu.
7. Validation :
   - écoute comparative à l'aveugle (original contre modes 1, 2 et 3b) sur
     des pièces enregistrées gardées hors de l'entraînement ;
   - mesures objectives : écarts de durées et de F0, placement des ictus ;
   - avis de chantres et, si possible, de l'Abbaye.

---

# Annexe — Statut juridique de l'item archive.org

> Analyse indicative, pas un avis juridique. À faire valider (juriste en
> propriété intellectuelle, ou l'Abbaye et Universal Music France, qui
> détient aujourd'hui le catalogue Decca France).

## Ce que dit l'item

| Champ | Valeur |
|---|---|
| URL | https://archive.org/details/2-abbaye-st-pierre-de-solesmes-les-complets |
| Titre | Abbaye St. Pierre de Solesmes - Chant Grégorien (Decca Omega 173.859) |
| Contenu | 1. Les Vêpres du dimanche (20:58) · 2. Les Complies (20:52, fichier nommé « Les Complets ») |
| Interprètes | Chœur des moines de l'Abbaye Saint-Pierre de Solesmes, dir. Dom Joseph Gajard |
| Enregistrement | 1959, LP mono Decca/Omega 173.859 ; date de publication non indiquée |
| Mise en ligne | 26/01/2023, par un collectionneur (« Satyr-78rpm », collection *Satyr classical LPs*) |
| Licence | **Aucune** : pas de champ `licenseurl` ni `rights`, pas de mention Creative Commons ni domaine public |
| Fichiers | FLAC (numérisation du vinyle), MP3, pochettes JPEG |

**Être en ligne sur archive.org ne vaut pas licence.** L'item n'accorde
aucun droit. Le statut dépend uniquement de la loi du pays où l'on utilise
l'enregistrement.

## Analyse

| Élément | France / UE | États-Unis |
|---|---|---|
| **Œuvre musicale** (plain-chant) | Domaine public | Domaine public |
| **Phonogramme** (producteur Decca) | Durée : 50 ans après la publication. Si le disque est sorti en 1959-1962, les droits ont expiré entre fin 2009 et fin 2012, donc **avant le 1ᵉʳ nov. 2013**. La prolongation à 70 ans (directive 2011/77) ne fait pas revivre des droits déjà éteints. → **Probablement dans le domaine public.** Si le disque est sorti en 1963 ou après, la prolongation s'applique et les droits courent **jusqu'à 2033 ou au-delà**. | Les enregistrements antérieurs à 1972 publiés entre 1957 et 1972 sont **protégés jusqu'au 15/02/2067** (Music Modernization Act). → **Non libre.** |
| **Droits patrimoniaux des interprètes** (moines, Gajard) | Même calcul que pour le phonogramme. → Probablement expirés si sortie en 1959-1962. | Couverts par la protection ci-dessus. |
| **Droit moral des interprètes** (art. L212-2 CPI) | **Perpétuel**, transmis aux ayants droit (l'Abbaye pour la Schola). Il protège le nom et l'intégrité de l'interprétation. Il est directement en jeu pour un modèle qui ferait « chanter » les moines de Gajard dans des pièces qu'ils n'ont pas chantées. | — |
| **Pochettes et notes de pochette** | Droit d'auteur : vie de l'auteur + 70 ans. → **Ne pas les redistribuer.** | Protégées. |
| **La numérisation** (transfert du vinyle) | Aucun droit nouveau en principe : c'est une simple copie technique. | Idem. |

## Conclusion pratique

- **Ce n'est pas « libre » au sens d'une licence.** En France, le son est
  probablement dans le domaine public, sous réserve que le disque soit
  sorti avant 1963. Aux États-Unis, il est protégé jusqu'en 2067.
- **Déjà permis en France :**
  - écouter l'enregistrement, l'analyser et le mesurer ;
  - l'aligner sur le GABC et calibrer le préréglage « Gajard mesuré ».

  L'exception de fouille de textes et de données (art. L122-5-3 CPI)
  couvre de toute façon l'analyse d'une source accessible légalement.
- **À vérifier avant toute diffusion** (mode 3a public, modèle neuronal
  publié, audio de synthèse présenté comme « les moines de Solesmes ») :
  1. la date exacte de première publication de Decca/Omega 173.859
     (Discogs, BnF, catalogue Decca) ;
  2. l'accord de l'Abbaye, au titre du droit moral et de la loyauté
     envers la communauté ;
  3. un blocage géographique ou l'absence de diffusion aux États-Unis
     tant que l'enregistrement y est protégé ;
  4. l'absence de pochettes et de notes de pochette dans les fichiers
     publiés.
- Si l'application ou le modèle est diffusé publiquement, présenter le
  rendu comme une **synthèse inspirée de**, et non comme les moines
  eux-mêmes, sauf accord explicite de l'Abbaye.
