# Audit du moteur vocal : voyelles et consonnes (24/12/2026)

Version auditée : 0.23.0.

**Périmètre**
- [js/voice/choir-worklet.js](../js/voice/choir-worklet.js) : synthèse.
- [js/voice/voice-plan.js](../js/voice/voice-plan.js) : placement des phonèmes.
- [js/voice/latin-g2p.js](../js/voice/latin-g2p.js) : prononciation.
- Les profils appris ([js/voice/style-profiles.js](../js/voice/style-profiles.js)) et les outils de `tools/learn/`.

**Méthode**
- Lecture complète du code.
- Examen des corrections apprises par style.
- Examen des jeux de données déjà présents dans `data/learn/`.

**Objectif** : rapprocher du réel la voyelle chantée et la consonne, dans un chœur à l'unisson pris dans une église.

Gravité :
- 🔴 écart audible important ou défaut de fond ;
- 🟠 approximation qui limite le réalisme ;
- 🟡 détail ;
- ⚪ remarque.

---

## 1. Ce qui est solide (à garder)

- **Architecture source-filtre complète.** Cascade de 6 formants, paire nasale, bruit d'articulation en parallèle, interaction source-conduit (F1 suit le débit glottique). C'est le bon modèle pour une voix chantée intelligible.
- **Individualité des chantres.** Conduit, quotient ouvert, minutage, longueur des consonnes, respirations, place dans la schola et prise de son réaliste.
- **Conduite de la hauteur.** Le ressort amorti et le glissé selon l'écart (0.22) sont validés à l'écoute.
- **Placement temporel Solesmes.** Consonnes d'attaque avant le temps, codas en fin de syllabe, legato dans le mot et dans la phrase.
- **Chaîne d'apprentissage reproductible.** Corpus de 680 pièces, alignement Viterbi, agrégation robuste par chœur, et apprentissage prudent (moyenne pondérée par le nombre de pièces, n/(n+10)).

---

## 2. Constats : voyelles

### 🔴 V1 — La table des formants est fausse de façon systématique, et la correction appliquée après le filtre la masque

Les corrections de couleur apprises (`vowelEq`, 4 bandes à 380, 1000, 2100 et 3400 Hz) sont **presque identiques pour les cinq chœurs d'hommes** :

| Voyelle | 380 Hz | 1000 Hz | 2100 Hz | 3400 Hz |
|---|---|---|---|---|
| a | +2,2 à +3,0 dB | **−4,1 à −5,0** | +2,0 à +3,0 | −1,3 à −3,0 |
| i | −0,9 à −1,5 | **+0,6 à +4,5** | −0,6 à −2,9 | ≈ 0 |
| o | ≈ 0 | −1,9 à +0,3 | **+1,8 à +2,5** | **+1,3 à +2,8** |

Une correction commune à tous les chœurs ne décrit pas un style. Elle révèle une erreur de la table `VOWELS` ([choir-worklet.js:48-63](../js/voice/choir-worklet.js#L48-L63)). Pour « a » :
- le moteur met trop d'énergie vers 1 kHz, ce qui place F1 et F2 trop près l'un de l'autre ;
- il en met trop peu vers 400 Hz et vers 2 kHz.

Les cloches de correction ([choir-worklet.js:1101-1109](../js/voice/choir-worklet.js#L1101-L1109)) rattrapent le niveau moyen, mais pas la forme des résonances : largeur, position fine, mouvement dans les transitions. Une voyelle « corrigée en égaliseur » ne sonne pas comme une voyelle bien formée.

Par ailleurs, F2 et F3 appris sont incohérents d'un chœur à l'autre. F2 de « a » vaut 1357 Hz chez Dom Gajard (poids 0,2) et 973 Hz chez Triors. C'est la limite d'une mesure de formants sur un chœur à l'unisson réverbéré.

> ⚠️ **0.26** : diagnostic nuancé. Les voyelles de solistes (VocalSet) ont bien F1 et F2 plus bas que notre table, comme le suggérait `vowelEq`, mais les reprendre **assombrit tout le chœur** : score du banc d'essai 1,86 → 2,03, souffle aigu −14,0 → −14,7 dB. La couleur des moines est plus claire que celle des solistes lyriques. La table `VOWELS`, accordée sur Solesmes, est gardée ; la recalibration de `vowelEq` réduit les corrections au-delà de ±1,5 dB de 10–11 à 7–8 sur 20 chez les hommes (Fontgombault : 11 → 10).

### 🔴 V2 — Aucun ajustement de la voyelle à la hauteur (accord des formants)

- Le seul garde-fou est `F1 ≥ f0 × f1Min` ([choir-worklet.js:962](../js/voice/choir-worklet.js#L962)).
- Les chanteurs réels modifient leurs voyelles avec la hauteur. Dans l'aigu, F1 monte vers la fondamentale ou vers son double, la voyelle s'ouvre, et F2 se rapproche d'une harmonique.
- C'est décisif pour les **voix de femmes** : au-delà de 500 Hz environ, la voyelle ne se reconnaît plus par F1. Le README note d'ailleurs que les formants des femmes ne sont pas appris ([profile.py:453](../tools/learn/profile.py#L453)).
- La correction actuelle selon la hauteur (VocalSet) porte sur la source (quotient ouvert, éclat, souffle), pas sur les formants.

> ✅ **0.26 (hommes), corrigé en 0.27** : accord des formants à la hauteur chantée, appris sur VocalSet en boucle fermée (`VOWEL_TUNE`, `tools/learn/vocalset_formants.py`). Femmes : non repris. F1 y est tenu au-dessus de 1,18 × la fondamentale (battements entre voix), et l'accord mesuré n'améliore pas Argentan au banc d'essai (1,38 → 1,47 à 1,55 selon la variante).

> ⚠️ **0.27** : en 0.26 la courbe d'accord était libre demi-ton par demi-ton. VocalSet n'a souvent que 1 à 3 chanteurs par note (gammes, arpèges) : la courbe faisait des dents de scie (F1 de « i » 0 / −15 / −38 / −45 / 0 % d'une note à l'autre), les formants sautaient à chaque changement de note, et le legato se cassait (entendu). C'est remplacé par une tendance lisse (droite + légère courbure), bornée (F1 −6 / +15 %, F2 ±8 %). Vers le grave, F1 ne se ferme que de 6 % : VocalSet fermait le « o » de 15 %.

### 🟠 V3 — Pupitres : tous les formants d'une voyelle sont mis à l'échelle d'un même facteur

- `fs` multiplie F1 et F2, et `hi` multiplie F3 à F5 ([choir-worklet.js:737](../js/voice/choir-worklet.js#L737)).
- Dans la réalité, l'écart entre une basse et un ténor dépend de la voyelle : il est plus grand sur F2 de « i » que sur F2 de « u ».
- L'écart individuel `vOff` est tiré au hasard, sans la structure réelle de ces écarts.

> ✅ **0.26 (hommes)** : écart entre pupitres propre à chaque voyelle et formant (borné à ±1,5 %/demi-ton de centre ; nos basses sont hors de l'étendue de VocalSet). Femmes : non mesurable, les chanteuses de VocalSet ont presque toutes le même centre de tessiture (66–68).

### 🟠 V4 — Transitions de formants exponentielles, d'une seule constante

- Le lissage se fait par un filtre du premier ordre ([choir-worklet.js:877-878](../js/voice/choir-worklet.js#L877-L878)), avec τ = 40 ms entre voyelles et 18 à 28 ms vers une consonne.
- Les trajectoires réelles sont en S (lentes au départ, rapides au milieu), comme la hauteur, que le moteur conduit déjà par un ressort critique.
- Leur durée dépend du lieu d'articulation : les lèvres sont plus lentes que la pointe de la langue.
- La voyelle tenue ne bouge que par une petite variation aléatoire (`fw`). Une voyelle chantée réelle garde une légère dérive propre : elle se pose au début, puis s'ouvre ou se ferme selon la nuance.

> ✅ **0.27** : ressort critique sur F1–F5 d'une voyelle à l'autre (mi-course au même moment qu'avant) ; durée des transitions consonantiques selon le lieu (lèvres ×1,3, pointe ×0,85, voile ×1,1). Le ressort vers et depuis les consonnes a été essayé puis retiré : lent à repartir après la consonne, il creusait les liaisons entre mots (+0,47 → +1,18 dB au banc d'essai).

### 🟠 V5 — Nasalisation anticipée absente

- `nas` n'est poussé vers 1 que pendant la consonne nasale, avec τ = 15 ms ([choir-worklet.js:888](../js/voice/choir-worklet.js#L888)).
- En latin chanté, la voyelle qui précède m ou n se nasalise sur 80 à 150 ms. C'est très audible dans « Dóminus », « sanctus » ou « Amen ».

> ✅ **0.27** : nasalisation progressive (jusqu'à 25 %) sur les 110 dernières ms de la voyelle devant m / n. À 45 %, les liaisons entre mots se creusaient : beaucoup de mots latins finissent en m. Durée et degré fixés a priori ; ils seront mesurés sur « Locus iste » (0.28).

### 🟡 V6 — Les formants ne changent pas avec la nuance

- Le forte ouvre la mâchoire : F1 monte légèrement et le formant du chanteur se renforce.
- Seule la source réagit à l'effort, par le quotient ouvert, la phase de retour et l'inclinaison spectrale.

---

## 3. Constats : consonnes

> ❌ **0.27, essayé puis retiré** : ouverture de F1 avec la nuance (±4 %). Dans les mélismes, la nuance change d'une note à l'autre et le niveau ondule : creux entre notes −0,03 → +0,23 dB au banc d'essai, legato moins bon.

### 🔴 C1 — Consonnes doubles articulées deux fois (« peccáta », « mitte », « ecce »)

> ✅ **0.25** : une seule consonne longue ; « ec-ce » = tenue puis tʃ ; première de deux occlusives sans explosion (« sanc-tus »).

- Une consonne double coupée entre deux syllabes devient deux segments : coda k + attaque k ([latin-g2p.js:92](../js/voice/latin-g2p.js#L92), [voice-plan.js:130-148](../js/voice/voice-plan.js#L130-L148)).
- Chaque segment d'occlusive comporte sa tenue puis son explosion ([choir-worklet.js:794-816](../js/voice/choir-worklet.js#L794-L816)). On entend donc **deux explosions** (« pek-ka »).
- Une géminée latine se prononce comme une seule tenue longue, suivie d'une seule explosion.
- C'est fréquent : « peccáta », « ecce », « Allelúia » (deux l à la suite), « terra », « mittere ».

### 🔴 C2 — Les consonnes ne sont pas apprises sur du chant

> ✅ **0.28** (en partie) : durées et bruit du s, tenue des p, t, k mesurés sur « Locus iste » (voir l'étape 0.28). Les consonnes voisées (m, n, l, d…) n'y sont pas mesurables : chaque micro capte aussi les trois voisins du pupitre, qui remplissent le creux.

- `PH_DUR` est réglé à la main ([voice-plan.js:19-26](../js/voice/voice-plan.js#L19-L26)).
- Les niveaux d'explosion et de voisement sont réglés à l'oreille.
- La seule chose apprise est la forme du spectre de s, ch, f et de la respiration, sur une **lecture parlée** LibriVox ([choir-worklet.js:65-80](../js/voice/choir-worklet.js#L65-L80)). En chant lent, une consonne n'a ni la même durée ni la même force qu'en lecture.
- Le jeu de données qui manque est déjà là : `data/learn/csd/` contient **« Locus iste » (Bruckner, en latin)**. Il est chanté par 4 chanteurs par pupitre, chacun avec son propre micro, sans réverbération, avec les notes annotées. On peut y mesurer la durée, le spectre et le voisement de chaque consonne latine chantée. Licence CC BY-NC 4.0 : on ne garde que des mesures.

### 🟠 C3 — Le r battu n'a pas de vraie occlusion

> ✅ **0.28** : micro-occlusion (voix à 0,3 dans le mot, 0,2 entre deux mots ; durée ≥ 24 ms même lié). Creux du r lié : 4 → 10 dB ; entre deux mots : 11 → 15 dB.

- Le `tap` ne fait que creuser la voix (avT = 0,32 à 0,6) et déplacer les formants ([choir-worklet.js:851-855](../js/voice/choir-worklet.js#L851-L855)).
- Un r battu réel est une occlusion de 20 à 30 ms, presque silencieuse, suivie d'une petite reprise. Sans elle, le r tend vers le l ou le w. On le perd dans « Kýrie », « glória » ou « terra ».

### 🟠 C4 — Coarticulation des codas tournée vers la voyelle suivante

> ✅ **0.25** : les consonnes finales (`cd`) prennent les cibles de la voyelle qui précède.

- `vowelNear` cherche toujours la voyelle **suivante** ([choir-worklet.js:683-691](../js/voice/choir-worklet.js#L683-L691)). Même une consonne finale (le s de « Deus », le t de « et ») prend les cibles de formants de la syllabe suivante.
- Une coda prolonge surtout la voyelle **qui précède**. Les transitions voyelle → coda sont donc orientées à l'envers dans la phrase liée.

### 🟠 C5 — Le bruit des fricatives voisées n'est pas pulsé par la glotte

> ✅ **0.25** : bruit modulé par le débit glottique.

- Pour v, z, dʒ et dz, le bruit est continu et s'ajoute à la voix ([choir-worklet.js:1110-1120](../js/voice/choir-worklet.js#L1110-L1120)).
- Dans la réalité, la turbulence d'une fricative voisée est modulée à chaque cycle par le débit glottique, comme le souffle pulsé de la source. Le moteur le fait déjà pour le souffle, avec `flow`.
- Sans cette modulation, le v sonne comme un « f + voix » juxtaposés.

### 🟡 C6 — Explosions : spectres et loci fixes

> ⚠️ **0.28** : la tenue des occlusives est mesurée (≈ 85 ms) ; le spectre de l'explosion et le VOT ne le sont pas (la voix des voisins se mêle à l'explosion dans chaque micro).

- Les loci F2 et F3 sont fixes ([choir-worklet.js:158](../js/voice/choir-worklet.js#L158)), et le vélaire est réglé par une règle empirique.
- L'explosion dure 18 ms au plus et s'éteint selon une exponentielle fixe.
- Pas de délai de voisement (VOT) mesuré.
- Tout est plausible, mais rien n'est appris.

### 🟡 C7 — Prononciation : règles du Liber Usualis

Vérifié dans le Liber Usualis (1961), section IX « The reading and pronunciation of liturgical latin », pp. xxxv–xxxix :
- **x** : « X is pronounced ks, slightly softened when coming between two vowels » (exércitus). Il n'y a **pas de « egz »** : la première version de cet audit se trompait.
- **s** : « S is hard … but is slightly softened when coming between two vowels » (misericórdia). Le moteur le rendait toujours dur.
- **Consonnes doubles** : « Double Consonants must be clearly sounded » (bel-lo, terra). Voir C1 : une seule consonne, longue et nette.

> ✅ **0.25** : s (et x = ks) adouci entre deux voyelles d'un mot ; consonnes doubles tenues.

---

## 4. Constats : source et méthode

### 🟠 S1 — La source glottique compte trois réglages là où un seul paramètre suffirait

> ✅ **0.29** : source LF tabulée (49 valeurs de Rd, 0,3 à 2,7), Rd = Rd du pupitre × quotient ouvert du chantre × effort × timbre selon la hauteur (PITCH_TIMBRE). Le souffle (`asp`, `breath`, `air`) n'a pas été repris : il garde ses réglages et le filtre d'inclinaison ne colore plus que lui.

- Quotient ouvert `oq`, phase de retour `ta` et inclinaison spectrale `fc` sont réglés séparément ([choir-worklet.js:978-985](../js/voice/choir-worklet.js#L978-L985)), en partie à l'oreille.
- Le modèle LF piloté par un seul paramètre, Rd, relie ces grandeurs comme dans une vraie voix : de la voix pressée à la voix soufflée.
- Rd s'apprend à partir de mesures directes, comme H1−H2 et H1−A3, sur VocalSet, sur « Locus iste », et même sur le corpus pour la pente moyenne.

### 🔴 M1 — Pas de mesure objective de ressemblance : tout se juge à l'oreille

> ✅ **0.24** : `tools/learn/bench.py` + `bench-render.mjs` (voir README).

- Chaque version se compare par l'écoute (0.20, 0.21, 0.22…). C'est indispensable, mais lent, et cela ne dit pas *où* le rendu s'écarte du réel.
- Le projet sait déjà analyser une pièce réelle : `analyze.py` (hauteur, alignement), `vowel_calib.py` (enveloppe par voyelle) et `tempo_context.py`.
- Il manque l'étape symétrique : **rendre la même pièce que l'enregistrement, avec le style du chœur, puis la passer dans les mêmes analyses**. On obtiendrait un écart chiffré par voyelle, par consonne et par chœur.
- Sans ce banc d'essai, les étapes suivantes ne peuvent pas être vérifiées.

### 🔴 C8 — Le legato des consonnes n'atteignait pas le moteur (trouvé en 0.25)

`voice-plan.js` marque les consonnes liées (`w` : 1 dans le mot, 2 dans la phrase), mais `addNote` du worklet ne recopiait pas ce champ, et ce depuis la 0.16. Tout ce qui en dépend restait inactif :
- voix portée sous les consonnes ;
- transitions plus douces ;
- explosions atténuées ;
- profondeur des creux apprise (`legatoDepth`).

Les consonnes étaient donc toujours rendues comme en début de phrase.

> ✅ **0.25** : champ transmis. Effet mesuré au banc d'essai.

---

## 5. Plan d'amélioration

Chaque étape suit la même démarche :
1. mesurer sur des données réelles ;
2. changer le moteur ;
3. vérifier l'écart chiffré au réel ;
4. comparer à l'écoute avec la version précédente.

L'interface ne change pas, et l'on ne garde que des mesures, jamais d'audio.

### Étape 0.24 — Banc d'essai objectif (M1) — *préalable*

- **Rendu.** Rendre en sec et en prise d'église un échantillon fixe de 20 à 30 pièces du corpus, choisies par chœur, avec leur style. Point de départ : `tools/learn/dry-render.mjs` et le rendu sans tête déjà utilisé pour les écoutes.
- **Analyse.** Passer ces rendus dans `analyze.py` et `vowel_calib.py`, plus une nouvelle mesure des consonnes (creux, durée, énergie de bruit par bande).
- **Score par chœur.** Les écarts suivants, rapportés dans `tools/learn/compare.py --report` :
  - écart d'enveloppe par voyelle (dB, 4 à 8 bandes) ;
  - profondeur et durée des creux consonantiques ;
  - énergie des sifflantes ;
  - spectre moyen à long terme ;
  - rapport harmoniques / bruit.
- **Bénéfice immédiat.** Classer objectivement les versions 0.20, 0.22 et 0.23 entre elles.
- **Réussite.** Le score est reproductible (même graine, même résultat) et il départage 0.20 de 0.21 dans le même sens que ton écoute.

### Étape 0.25 — Corrections rapides de l'articulation (C1, C4, C5, C7)

- **Géminées (C1).** Une seule tenue longue et une seule explosion. La prononciation marque la consonne double, et le plan fusionne coda et attaque identiques.
- **Codas (C4).** Leurs cibles viennent de la voyelle précédente.
- **Fricatives voisées (C5).** Bruit modulé par `flow`.
- **Prononciation (C7).** s et x adoucis entre deux voyelles (Liber Usualis).
- **Coût.** Faible. Les tests unitaires s'étendent : prononciation et plan.
- **Réussite.** « peccáta » n'a qu'une explosion, et le score des creux consonantiques ne se dégrade pas.

### Étape 0.26 — Voyelles apprises sur des voix chantées seules (V1, V2, V3)

- **Données.** VocalSet (déjà présent, CC BY 4.0 : 20 chanteurs et chanteuses, voyelles a, e, i, o, u en voix droite, sur toute la tessiture).
- **Mesure.** Suivre F1 à F3 par voyelle, par sexe et par hauteur. Le suivi est fiable sur une voix seule, contrairement au chœur.
- **Tables par pupitre.** Remplacer la table `VOWELS` par des tables par pupitre (basse, baryton, ténor ; alto, soprano), en fonction de la hauteur. Elles intègrent l'**accord des formants dans l'aigu** : F1 suit la fondamentale chez les femmes.
- **Couleur propre au chœur.** Elle reste apprise sur le corpus, mais devient un *petit* écart à ces tables.
- **Réussite.**
  - Les corrections `vowelEq` des chœurs d'hommes **retombent sous ±1,5 dB**. Aujourd'hui « a » est à −4,5 dB vers 1 kHz.
  - L'écart d'enveloppe du banc d'essai baisse.
  - À l'écoute, les voix de femmes gagnent nettement en clarté des voyelles.

> **Résultat (0.26).** Banc d'essai, 24 pièces, plus bas = mieux :
>
> | Variante | Score | Timbre | Articulation |
> |---|---|---|---|
> | 0.25 | 1,86 | 2,68 | 0,67 |
> | VocalSet complet (couleur F1 + F2, accord, pupitres) | 2,03 | 2,92 | 0,66 |
> | F2 seul / F1 à moitié | 1,99 / 1,99 | 3,07 / 3,01 | 0,61 / 0,66 |
> | **Retenue : accord + pupitres, couleur du moteur, hommes seuls** | **1,81** | 2,78 | **0,58** |
>
> Couleur des voyelles des chœurs d'hommes : Dom Gajard 5,4 → 4,9 dB, Triors 7,7 → 6,9, Fontgombault 8,6 → 7,9, Solesmes 7,4 → 6,6, ICRSS 8,0 → 7,9. Spectre moyen 6,27 → 6,07 dB. Argentan inchangé.
> Le critère « `vowelEq` sous ±1,5 dB » n'est pas atteint : il reste « a » ≈ +3 dB vers 2,1 kHz chez tous les chœurs d'hommes. C'est une question de couleur d'ensemble (source, 0.29) plus que de formants : abaisser F3 de « a » déplace seulement l'écart vers 3,4 kHz.

### Étape 0.27 — Transitions et nasalité (V4, V5, V6)

- **Trajectoires.** Formants conduits en S, par un ressort critique comme la hauteur, avec une durée selon le lieu (lèvres, pointe, dos de la langue).
- **Nasalisation anticipée.** Sur la voyelle qui précède m ou n, avec la durée mesurée sur « Locus iste ».
- **Nuance.** Légère ouverture de F1 au forte.
- **Réussite.** Écart des trajectoires de F2 autour des consonnes, mesuré sur « Locus iste » contre un rendu de « Locus iste ».

> **Résultat (0.27).** Demandé à l'écoute : retrouver le legato (perdu en 0.26) et ouvrir le « o ». Banc d'essai, 24 pièces :
>
> | | 0.25 | 0.26 | 0.27 |
> |---|---|---|---|
> | creux entre notes, moteur − réel | +0,33 dB | +0,22 | **−0,04** |
> | creux entre syllabes | −0,17 | −0,12 | +0,43 |
> | creux entre mots | +0,65 | +1,27 | **+0,60** |
> | répercussion | +0,43 | +0,21 | +0,20 |
> | couleur des voyelles | 6,01 dB | 6,18 | 6,17 |
>
> « o » : l'excès de grave (150–600 Hz) par rapport au réel passe de +5 à +3 dB (o moins sombre, moins « ô ») ; le reste de sa bande est inchangé. Le score global (1,86 / 1,81 / 1,94) est faussé en 0.27 par **une** attaque après silence, désormais détectée chez Solesmes (+140 cents, erreur de suivi de hauteur) : la mesure des attaques reste à revoir.

### Étape 0.28 — Consonnes chantées apprises sur « Locus iste » (C2, C3, C6)

- **Données.** CSD « Locus iste », chanté en latin par chaque chanteur avec son propre micro.
- **Alignement des phonèmes.** Le texte passe par `latin-g2p.js`, et les notes annotées servent d'appui.
- **Mesures par consonne.**
  - durée en chant, selon sa place : attaque, dans le mot, entre deux mots ;
  - profondeur du creux de voix ;
  - spectre et durée de l'explosion ;
  - VOT ;
  - occlusion du r ;
  - niveau du murmure nasal.
- **Moteur.**
  - `PH_DUR`, les niveaux d'explosion et de voisement, et les spectres de bruit sont appris ;
  - le r battu reçoit une vraie micro-occlusion ;
  - LibriVox reste en appoint pour les sifflantes.
- **Réussite.** Les creux et les durées des consonnes du banc d'essai rejoignent ceux du corpus, chœur par chœur.

**Résultat 0.28.**
- **Méthode.** Sans annotation de phonèmes, `csd_consonants.py` repère les sifflantes dans la bande 4–8 kHz et les explosions dans la bande 2–8 kHz, où les voyelles des voisins sont faibles. Validé sur 24 rendus à sec du moteur, un chantre chacun (`csd-render.mjs`) : 261 sifflantes retrouvées sur 263. Sur « Locus iste », ≈ 23 sifflantes par chanteur, ce que le texte prévoit.
- **Mesures (médianes).** Sifflante : 85 ms en réel, 65 ms dans le moteur ; niveau par rapport à la voyelle −13,5 dB contre −11,9. Tenue d'occlusive : 85 ms contre 50 ms. Pic du s : de 3,4 à 7,6 kHz selon le chanteur, contre 5,6 kHz pour tous dans le moteur.
- **Indépendance du tempo.** Corrélation nulle (|r| < 0,07) entre la durée d'une consonne et celle des notes voisines : une consonne chantée garde sa durée propre. Les mesures valent donc pour le grégorien.
- **Moteur.** Durée minimale même liée : s 70 ms, p et t 65 ms, k 70 ms, r 24 ms ; place du bruit du s propre à chaque chanteur ; s −1,5 dB ; r battu avec micro-occlusion.
- **Banc d'essai.**

| | 0.27 | 0.28a (sans les durées) | 0.28 |
|---|---|---|---|
| score global | 1,94 | 1,99 | **1,87** |
| creux entre notes, moteur − réel | −0,04 dB | −0,04 | −0,01 |
| creux entre syllabes | +0,43 | −0,23 | −0,33 |
| creux entre mots | +0,60 | +0,23 | +0,87 |

- **Limites.** Le banc d'essai varie de ±0,1 à ±0,3 par chœur pour des changements minimes (tempo et attaques mesurés autrement d'un rendu à l'autre) : les petits écarts ne sont pas significatifs. Les « pointes de sifflantes » restent ≈ 12 dB sous le réel : ce n'est pas le niveau du s, juste au micro proche, mais le manque d'aigus de la voix (souffle aigu −14 dB), qui relève de la source (0.29).

### Étape 0.29 — Source LF à un seul paramètre (S1)

- **Moteur.** Remplacer le trio `oq`, `ta`, `fc` par Rd.
- **Apprentissage.** Rd est appris par chœur (pente spectrale du corpus) et selon la hauteur (VocalSet). L'écart entre chantres vient de « Locus iste ».
- **Réussite.**
  - le rapport harmoniques / bruit et la pente du banc d'essai se rapprochent du réel ;
  - le souffle n'a plus besoin de corrections ad hoc (`asp`, `breath`, `air` réglés à l'oreille).

**Résultat 0.29.**
- **Saturation (à l'écoute de la 0.28).** Le chœur passait par un limiteur à 12:1, avec une attaque de 4 ms. Les notes fortes enflent de 4 à 6 dB pendant 100 à 200 ms : le limiteur les rabotait jusqu'à 6,7 dB, en changeant le gain à l'intérieur de la période de la voix. Remplacé par une compression douce (seuil −12 dB, 2,5:1, attaque 30 ms) ; résidu non linéaire −3,5 dB sur les passages forts, volume −1,2 dB. L'export normalise toujours la crête.
- **Source LF.** Au réglage neutre (même timbre qu'avant : Rd ≈ 0,7 hommes, 1,25 femmes), score 1,87 → 1,81. Rd ×0,8 (hommes) et ×0,65 (femmes) : 1,71.
- **Cause du manque d'aigus.** Ce n'était ni la source ni l'église simulée (elle ne retire que 0,5 à 1,5 dB). La voix d'un chantre à sec manquait de 10 dB vers 2,4–4 kHz et de 15 à 20 dB au-dessus de 4 kHz face aux chanteurs de « Locus iste » : la cascade de formants s'arrêtait à F6 (4,1 kHz chez les hommes). Deux pôles supérieurs fixes (5,5 et 6,6 kHz, +17 % chez les femmes) corrigent la cascade, comme le prévoit Klatt.

| | 0.28 | 0.29 sans pôles | 0.29 |
|---|---|---|---|
| score global | 1,87 | 1,71 | **1,34** |
| dont timbre | 2,76 | 2,59 | **1,71** |
| souffle aigu 4–8 kHz, moteur − réel | −14,0 dB | −13,7 | **−5,6** |
| pointes de sifflantes | −11,9 | −9,0 | **−1,6** |
| creux entre mots | +0,87 | +1,02 | +0,87 |

- Chaque chœur progresse (Solesmes 1,69 → 0,90 ; Argentan 1,44 → 1,04). Restent : les aigus des hommes, encore 6 à 8 dB sous le réel ; chez les femmes, des sifflantes désormais un peu trop fortes (+2,8 dB) ; la couleur des voyelles, à peine changée (6,1 → 6,8 dB).

### Étape 0.30 — Spectre des voyelles : voie parallèle F2–F3 et F2 du « a »

Le but était de réduire l'écart de couleur des voyelles (6,8 dB à la fin de la 0.29). Les premiers essais (corrections apprises, formants) ont échoué ; c'est le creux des voix d'hommes vers 1,5 kHz, traité dans le moteur, qui a fait progresser le banc.

**Mesure corrigée.** Le spectre moyen ne compte plus les bandes de 100 et 126 Hz. Dans les vraies prises (Dom Gajard, Solesmes), elles portent surtout le bruit de fond de l'église, et le banc reprochait au moteur de ne pas l'imiter. Avec cette mesure, la 0.29 est à **1,23** (1,34 avant) et la 0.28 à 1,82.

**Variantes essayées (banc complet, 24 pièces ; 0.29 = 1,23, couleur des voyelles 6,81 dB)**

| Variante | Score | Couleur des voyelles | Constat |
|---|---|---|---|
| correction de la couleur d'ensemble de chaque chœur dans la `vowelEq` | 1,29 | — | les cloches butent sur leurs limites |
| `vowelEq` apprise en boucle fermée (6 pièces par chœur hors banc), 4 bandes | 1,31 | 6,46 | aigus −7,4 dB |
| même chose, 3 premières bandes seulement | 1,17–1,18 | 6,70–7,39 | gain global dans le bruit du banc ; couleur pire chez Solesmes (8,4) |
| F6 et pôles supérieurs relevés (6,0 / 7,2 kHz) | 1,68 | — | aigus −13,4 dB |
| F2/F3 plus dispersés entre chantres, F2 plus large (hommes) | — | — | le creux vers 1,5 kHz ne bouge pas |
| F1 de i et u abaissés (i 330 → 285 Hz chez les hommes) | — | — | « i » de Solesmes pire (3,7 → 5,9 dB) ; femmes inchangées (F1 tenu par `f1Min`) |
| gain propre : i −3 dB, o +1 dB | 1,24 | 7,28 | défait la correction par voyelle ; sifflantes et creux entre mots pires |

**Diagnostic**
- **Part systématique.** Sur la couleur des voyelles, environ 3,8 dB sont communs à toutes les pièces d'un chœur. Le reste varie d'une pièce à l'autre (prise, acoustique, hauteur) : aucune correction fixe ne peut le suivre. L'apprentissage en boucle ne fait baisser l'erreur d'entraînement que de 4,27 à 4,21 dB.
- **Hommes, a, e, o.** Un creux de −5 à −9 dB vers 1,5 kHz, et un excès de +3 à +4 dB vers 3–3,75 kHz. Ni la dispersion ni la largeur des formants ne comblent ce creux : il tient sans doute à la cascade elle-même (le creux entre F2 et F3 y est plus profond que dans une voix réelle).
- **« i ».** Trop fort entre 500 et 1250 Hz (+5 à +11 dB) et trop faible sur F1 (−2 à −6 dB vers 200 Hz), chez les hommes comme chez les femmes.
- **Piste restante :** le F1 du « i » chez les femmes, aujourd'hui tenu par la protection contre les battements entre voix.

**Ce qui est retenu (hommes seulement)**
- **Voie parallèle F2–F3.** Un passe-bande à 1,5 kHz (largeur 700 Hz), nourri par la même source que la cascade, lui est ajouté. Son gain est recalculé à chaque bloc d'après la réponse complexe de la cascade à 1,5 kHz, pour relever le spectre d'exactement 5 dB (a, e, o) ou 3 dB (u), quelle que soit la phase. Ajoutée sans ce calcul, la branche creuserait certaines voyelles au lieu de les remplir.
- **F2 du « a » : 1150 → 1300 Hz.** Le creux du « a » collait à son F2 (trop d'énergie à 1 kHz, trop peu à 1,25–1,5 kHz). Monter le F2 du « o » (900 → 1050 Hz) ou descendre celui du « e » n'a pas aidé.
- La couleur des voyelles de chaque chœur a été recalibrée sur ce moteur.

| | 0.29 | voie parallèle seule | 0.30 (voie + F2 du a) |
|---|---|---|---|
| score global | 1,23 | 1,22 | **1,15** |
| dont timbre | 1,57 | 1,45 | **1,35** |
| dont articulation | 0,54 | 0,53 | **0,49** |
| spectre moyen, écart | 5,14 dB | 4,87 | **4,76** |
| couleur des voyelles, écart | 6,81 dB | 6,82 | 7,02 |
| souffle aigu 4–8 kHz, moteur − réel | −5,6 dB | −5,3 | **−3,8** |
| creux entre mots, moteur − réel | +0,87 dB | +1,38 | +1,38 |

- Les chœurs d'hommes progressent ou restent stables (Fontgombault 1,27 → 1,15, ICRSS 1,95 → 1,84, Dom Gajard 1,37 → 1,29 ; Solesmes 0,84 → 0,86, dans le bruit du banc). Argentan est inchangé.
- La couleur des voyelles ne s'améliore pas en moyenne (pire chez Solesmes, 5,2 → 6,7 dB ; meilleure chez Fontgombault, 9,3 → 8,5) : le gain vient du spectre d'ensemble et des aigus.
- Le creux entre mots se creuse un peu (+0,5 dB) : à vérifier à l'oreille.

### Étape 0.31 — Brillance de la prise, apprise par chœur

Chaque enregistrement a sa propre brillance (micros, distance, époque), et le moteur la ratait toujours dans le même sens : aigus des hommes 4 à 7 dB trop faibles, sifflantes de −2 à −11 dB.

- **Deux réglages par chœur** dans le moteur : `hf`, relèvement des aigus de la voix au-dessus de ~3 kHz (plateau du premier ordre, en dB), et `cons`, gain du bruit des consonnes (dB).
- **Appris hors banc d'essai** par `tools/learn/bright_loop.py` : 6 pièces par chœur qui ne sont pas au banc, rendues, passées par l'église et comparées au vrai enregistrement (souffle aigu → `hf`, pointes de sifflantes → `cons`), en boucle fermée sur 3 passes (écart 3,58 → 0,92 dB). `profile.py` les reporte dans les profils.

| Chœur | Aigus (`hf`) | Consonnes (`cons`) |
|---|---|---|
| Dom Gajard | +9,0 dB | −1,3 dB |
| Triors | +8,2 | −2,8 |
| Fontgombault | +1,2 | +7,3 |
| Solesmes | +9,0 | −2,8 |
| ICRSS | +6,9 | −4,0 |
| Argentan | +0,6 | −0,3 |

**Banc d'essai (24 pièces, jamais vues par l'apprentissage)**

| | 0.30 | 0.31 |
|---|---|---|
| score global | 1,15 | **1,07** |
| dont timbre | 1,35 | **1,29** |
| couleur des voyelles, écart | 7,02 dB | **6,41** |
| spectre moyen, écart | 4,76 dB | **4,43** |
| souffle aigu 4–8 kHz, moteur − réel | −3,83 dB | **+0,45** |
| pointes de sifflantes, moteur − réel | −1,98 dB | +2,25 |
| creux entre mots, moteur − réel | +1,38 dB | +1,66 |

- Progrès nets chez Triors (1,36 → 1,14), ICRSS (1,84 → 1,64) et Dom Gajard (1,29 → 1,26) ; Solesmes stable (0,84), avec un creux entre mots enfin proche du réel (+0,25 dB).
- **Fontgombault recule** (1,15 → 1,31) : ses pièces d'apprentissage ont appris des consonnes plus fortes (+7,3 dB) que celles du banc. Les sifflantes dépassent maintenant le réel en moyenne (+2,3 dB ; Solesmes +4) : la part « consonnes » de l'apprentissage est la moins sûre.

### Étape 0.32 — Banc d'essai fiabilisé ; aigus sur le souffle seul

**Mesure de la couleur des voyelles.** Quelques pièces dominaient l'écart (Solesmes Sanctus X, « i » 18 dB ; Fontgombault Sanctus I, « a » 15 dB). Les enveloppes réelles y étaient normales ; c'est le **niveau** propre de la voyelle, mesuré sur le vrai enregistrement, qui était faux : le « i » du Sanctus X sortait 25 dB sous les autres voyelles, sans doute à cause de trames de silence ou de souffle attribuées à la voyelle. Le banc n'ôtait qu'un décalage commun, si bien que ce niveau faux comptait entièrement comme « couleur ». Désormais :
- la couleur compare la **forme** de chaque voyelle, son niveau propre ôté (gardé en diagnostic, `vowel_lvl`) ;
- une voyelle n'est comptée qu'avec au moins 60 trames de part et d'autre ;
- attaques après silence et fins de phrase n'entrent dans le score d'une pièce qu'à partir de 4 événements (elles pesaient jusqu'à 10 points sur une pièce, pour une ou deux fins mesurées).

**Effet sur les versions précédentes (nouvelle mesure)** : 0.29 = 1,05 ; 0.30 = 0,96 ; 0.31 = 0,97. La 0.31 n'apportait donc rien : son relèvement des aigus (premier ordre dès 3 kHz, jusqu'à +9 dB) éclaircissait aussi les voyelles (+2 à +4 dB à 2,6–4 kHz ; forme des voyelles 3,96 → 4,63 dB).

**Correction.** Le relèvement est un passe-haut du second ordre à 6 kHz, ajouté à la voix : il touche le souffle et les sifflantes, presque plus les voyelles. Réappris par chœur hors banc (`bright_loop.py`).

| | 0.30 | 0.31 | 0.32 (6 kHz) | essai 4,5 kHz, ±12 dB |
|---|---|---|---|---|
| score global | 0,96 | 0,97 | **0,94** | 0,96 |
| couleur des voyelles (forme) | 3,96 dB | 4,63 | **3,92** | 4,68 |
| spectre moyen | 4,76 dB | 4,43 | 4,02 | **3,63** |
| souffle aigu 4–8 kHz, moteur − réel | −3,83 dB | +0,45 | −3,08 | **+0,44** |
| pointes de sifflantes | −1,98 dB | +2,25 | **−1,71** | +2,03 |
| creux entre mots, moteur − réel | +1,38 dB | +1,66 | **+0,75** | +1,21 |

- À 6 kHz, l'apprentissage bute sur la limite (+9 dB) pour quatre chœurs d'hommes et les aigus restent 3 dB sous le réel. À 4,5 kHz, il les rattrape, mais les voyelles s'éclaircissent de nouveau : relever les aigus de la voix ne peut pas corriger à la fois le souffle et les voyelles. Dans un vrai chœur, ces aigus viennent surtout du souffle et des consonnes ; c'est là qu'il faudra les chercher.
- Fontgombault reste en retrait (0,88 en 0.30 → 1,03) : ses pièces d'apprentissage réclament des consonnes plus fortes (+7 dB) que celles du banc.

### Étape 0.33 — Les aigus par le souffle

La 0.32 laissait les aigus des hommes 3 dB sous le réel : relever la voix elle-même éclaircissait les voyelles. Dans un vrai chœur, les aigus au-delà de 4 kHz viennent surtout du souffle. Un troisième réglage par chœur, `style.air` (dB), relève le souffle ; il est appris hors banc par `bright_loop.py --air`, les aigus de la voix (`hf`) de la 0.32 restant fixes.

| | 0.32 | 0.33a : souffle et aspiration entiers | 0.33 : souffle rayonné au-dessus de 6 kHz |
|---|---|---|---|
| score global | 0,94 | 0,94 | **0,88** |
| couleur des voyelles (forme) | **3,92 dB** | 4,30 | **3,92** |
| spectre moyen | 4,02 dB | **3,59** | 3,92 |
| souffle aigu 4–8 kHz, moteur − réel | −3,08 dB | **+0,22** | −1,52 |
| pointes de sifflantes | −1,71 dB | +0,85 | **−0,62** |
| creux entre mots, moteur − réel | **+0,75 dB** | +1,23 | **+0,75** |

- Relever tout le souffle et l'aspiration (0.33a) rattrapait les aigus mais débordait sur les voyelles : le souffle rayonné monte progressivement avec la fréquence, et l'aspiration passe par les formants. Retenu : le souffle rayonné seul, au-dessus de 6 kHz (passe-haut du second ordre).
- Réglages appris (souffle) : Dom Gajard et Solesmes +12 dB (la limite), Triors +9,6, ICRSS +8,8, Fontgombault +1,8, Argentan +1,2. Solesmes passe à 0,63, Dom Gajard à 0,88 ; ICRSS reste le plus éloigné (1,61 : sifflantes −11 dB).

### Étape 0.34 — Le grave de la prise

Une fois le souffle et les aigus réglés, le plus gros écart restant tenait dans le grave. Forme des voyelles des chœurs d'hommes, moteur − réel, au banc (0.33) : −5 à −13 dB à 150 Hz et −1 à −6 dB à 250 Hz, sur **toutes** les voyelles. Le spectre moyen montre le même manque (−2 à −6 dB de 160 à 250 Hz), dans tous les chœurs sauf ICRSS sur le banc ; sur les pièces d'apprentissage, ICRSS en manque aussi.

- **Source moins pressée (Rd × 1,25) : rejetée.** Elle ne relève le grave que de 1 à 2 dB, affaiblit les sifflantes et dégrade la couleur des voyelles (4,34 dB ; score 0,93).
- **Retenu : grave de la prise par chœur**, `style.low` (dB, ±9) : passe-bas du second ordre ajouté à la voix (200 Hz chez les hommes, 300 Hz chez les femmes), soit un plateau grave. Appris hors banc par `bright_loop.py --low`, sur l'écart du spectre moyen de 160–250 Hz moins celui de 320–800 Hz (6,2 → 0,3 dB en 3 passes). Réglages : Dom Gajard, Fontgombault et Argentan +9 dB (la limite), Solesmes +8,8, ICRSS +8,3, Triors +7,5.

| | 0.33 | essai Rd × 1,25 | **0.34** |
|---|---|---|---|
| score, moyenne par pièce | 0,976 | — | **0,940** |
| score, médiane (rapport) | **0,88** | 0,93 | 0,91 |
| dont timbre (moyenne) | 1,18 | — | **1,10** |
| couleur des voyelles (forme) | 3,92 dB | 4,34 | **3,67** |
| spectre moyen | 3,92 dB | 3,75 | **3,34** |
| souffle aigu 4–8 kHz, moteur − réel | −1,52 dB | −1,34 | **−0,86** |
| pointes de sifflantes | −0,62 dB | −1,54 | **−0,17** |
| creux entre mots, moteur − réel | +0,75 dB | +0,19 | **−0,18** |

- 17 pièces sur 24 se rapprochent du réel. Le recul de la médiane vient de quelques pièces dont les creux et la répercussion bougent, dans les deux sens (Fontgombault Sanctus I : répercussion +2,4 dB) : le grave, plus réverbéré dans l'église, remplit un peu les creux.
- Il reste chez les hommes un manque de grave sur « a » et « i » (−6 à −8 dB à 150 Hz, −2 à −3 dB jusqu'à 550 Hz) ; chez les femmes, « e », « o » et « u » le dépassent maintenant légèrement à 150 Hz.

### Étape 0.35 — La couleur des voyelles apprise en boucle

Après la 0.34, la couleur des voyelles (3,67 dB) restait l'écart le plus lourd du score.

**Formants hauts des hommes : rejetés.** Tous les chœurs d'hommes montraient −1,5 à −4 dB vers 2,4–2,8 kHz et +1 à +7 dB vers 3–4 kHz, sur toutes les voyelles : un « formant du chanteur » trop haut. F4 et F5 abaissés (3,3 / 3,9 → 3,0 / 3,55 kHz) inversent l'écart et éteignent les aigus (sifflantes −4,2 dB) ; F4 seul (3,15 kHz) remet cette zone en place sans que le score suive.

**Retenu : `vowelEq` apprise en boucle fermée** (`tools/learn/vowel_loop.py`). Comme `bright_loop.py` : 6 pièces par chœur hors banc, rendues avec la correction courante (`VOX_VEQ`), passées par l'église et analysées comme le banc (forme de chaque voyelle, niveau propre ôté) ; l'écart médian est ajusté sur les 4 cloches, en 3 passes. En 0.30, le même essai avait échoué (apprentissage 4,27 → 4,21 dB) sur une mesure faussée par le niveau des voyelles.
- Laissée libre, la boucle fait mieux à l'apprentissage (3,77 → 3,21 dB), mais les cloches dérivent ensemble (jusqu'à ±4–6 dB sur une bande, commun à toutes les voyelles) : elles reprennent la couleur d'ensemble, que `low`, `hf` et `air` règlent déjà, et les aigus tombent (−2,0 dB).
- Retenu : seul l'écart de chaque voyelle **à la voyelle moyenne** du chœur est corrigé, moindres carrés régularisés pour que deux cloches voisines ne s'échangent pas leur gain (apprentissage 3,77 → 3,54 dB). Souffle et consonnes sont ensuite réappris par-dessus (`bright_loop.py --air`). `profile.py` prend la `vowelEq` de `vowel_loop.json` quand il existe.

| | 0.34 | F4/F5 abaissés | F4 seul | boucle libre | boucle relative | **0.35** (+ souffle et consonnes réappris) |
|---|---|---|---|---|---|---|
| score, médiane (rapport) | 0,91 | 0,99 | 0,88 | 0,87 | 0,87 | **0,85** |
| score, moyenne par pièce | 0,940 | 1,080 | 0,962 | 0,968 | 0,945 | **0,929** |
| couleur des voyelles (forme) | 3,67 dB | 4,37 | 3,75 | **3,46** | 3,48 | 3,48 |
| spectre moyen | **3,34 dB** | 4,02 | 3,55 | 3,67 | 3,71 | 3,61 |
| souffle aigu 4–8 kHz, moteur − réel | **−0,86 dB** | −3,02 | −1,46 | −2,02 | −0,89 | −1,29 |
| pointes de sifflantes | **−0,17 dB** | −4,21 | −1,55 | −1,27 | −1,48 | −1,21 |

- Gain modeste, dans le même sens sur la médiane et la moyenne ; l'articulation progresse aussi (0,667 → 0,640 en moyenne). Le spectre moyen et les sifflantes reculent un peu : les cloches agissent aussi sur la voix pendant les consonnes.
- Il reste chez les hommes le manque de grave de « a » et « i » (−6 dB à 150 Hz), l'excès de « o » vers 550–850 Hz (+4 dB) et le creux vers 2,4 kHz (−2 à −3 dB), que les cloches à 380 Hz et 2,1 kHz atteignent mal.
- Corrigé au passage dans `bright_loop.py --air` : depuis la 0.34, ce mode perdait le grave (`low`) et plantait sur la mesure du grave.

### Étape 0.36 — La bonne octave

**Écarté d'abord, sans effet ou nuisible :**
- profondeur de la répercussion réglable (`style.rep`, de 0,2× à 3×) : l'écart d'apprentissage ne bouge pas ;
- `dynScale` appris en boucle fermée : il converge à l'apprentissage mais le banc recule (moyenne 0,929 → 0,957, voyelles 3,48 → 4,12 dB) ;
- 6 cloches de voyelles au lieu de 4 : apprentissage 3,55 → 3,54 dB, rien.

**Trouvé : des hauteurs lues une octave trop bas.** Fontgombault et ICRSS restaient les pires chœurs du banc, avec un « a » et un « i » auxquels manquait le grave. Leurs pièces sortaient de l'analyse vers MIDI 41–45 (fa–la grave), sous la tessiture d'un chœur d'hommes. Un test des harmoniques à 16 kHz sur les 4 pièces du banc concernées le confirme : les harmoniques impairs de la hauteur lue sont au niveau du bruit, les pairs 4 à 9 dB au-dessus. La vraie fondamentale est donc l'octave au-dessus ; YIN à 8 kHz prenait la sous-octave. Le moteur rendait donc ces pièces une octave trop bas, et `hf`, `cons`, `air`, `low` et `vowelEq` avaient été appris sur ces rendus faux.

**Correction (`tools/learn/analyze.py`).** Si la hauteur médiane chantée sort de la tessiture du chœur (hommes MIDI 47–67, femmes 55–79), les trames de l'octave fautive sont décalées de 12 demi-tons ; l'analyse note `octave_fix`. Un détecteur par saillance des harmoniques, essayé d'abord, n'était pas fiable à 8 kHz : il signalait le Magnificat d'ICRSS à tort et en manquait d'autres. Nouvelle option `--keys FICHIER` pour réanalyser des pièces choisies. Ont été réanalysées 20 pièces : Fontgombault 15, ICRSS 4 (dont une lue trop haut, *Regis superni*), Dom Gajard 1 (*Ite missa est* IX). Toutes tombent maintenant entre MIDI 50,6 et 56,7. Sur le banc, 4 pièces changent de transposition : Fontgombault *Dirigatur*, *Sanctus* I et *Agnus Dei* XII, ICRSS *Dixit*.

**Réapprentissage.** Avec la référence corrigée, le moteur 0.35 recule (moyenne 0,929 → 0,990), mais seulement sur Fontgombault (1,03 → 1,24) et ICRSS (1,52 → 1,66) : leurs réglages étaient faits pour les rendus faux. `hf`/`cons`, `air`, `low` puis `vowelEq` ont été réappris pour ces deux chœurs.
- Fontgombault y gagne (1,24 → 1,11) : spectre moyen 4,38 → 3,71 dB, sifflantes −2,9 → −1,0. Il réclame toujours des consonnes et un grave en butée (9).
- ICRSS y perd (1,66 → 1,77) : il garde ses réglages 0.35. Ses écarts (spectre 7,7 dB, sifflantes −14,6) tiennent sans doute à la prise et ne se règlent pas ainsi.

| | 0.35 (référence fausse) | 0.35 sur référence corrigée | les deux réappris | **0.36** (Fontgombault réappris) |
|---|---|---|---|---|
| score, médiane (rapport) | 0,85 | 0,88 | 0,87 | **0,87** |
| score, moyenne par pièce | 0,929 | 0,990 | 0,983 | **0,978** |
| Fontgombault | 1,03 | 1,24 | 1,11 | **1,11** |
| ICRSS | 1,52 | 1,66 | 1,77 | 1,73 |
| couleur des voyelles (forme) | 3,48 dB | 3,44 | 3,48 | 3,45 |
| spectre moyen | 3,61 dB | 3,79 | 3,61 | 3,61 |
| souffle aigu 4–8 kHz, moteur − réel | −1,29 dB | −1,62 | −1,80 | −1,65 |
| pointes de sifflantes | −1,21 dB | −1,82 | −1,82 | −1,82 |

- La première colonne ne se compare pas aux autres : elle mesure Fontgombault et ICRSS contre des enregistrements analysés à la mauvaise octave.
- ICRSS bouge un peu (1,66 → 1,73) alors que ses réglages appris sont ceux de la 0.35. Les petits changements de tenues et de durées dus à l'analyse corrigée suffisent à faire varier sa mesure de répercussion (*Magnificat* −0,1 → +1,2 dB). Cela montre la sensibilité de cette mesure.
- Les autres profils bougent à peine (durées, tenues, formants à 1–4 Hz près) : 20 analyses ont changé dans les moyennes du corpus.

### Étape 0.37 — La place des formants apprise en boucle

Après la 0.36, chez les hommes, « o » et « u » gardaient trop d'énergie vers 550–850 Hz et trop peu vers 1200 Hz. « a » manquait de grave et avait un léger excès vers 700–1000 Hz. Plusieurs cloches de `vowelEq` étaient en butée (±6 dB) : une cloche change le niveau d'une bande, pas la place d'un pic.

**Nouveau réglage `style.fmt`** : pour chaque voyelle, F1 et F2 sont décalés d'un facteur (log, ±0,2 dans le moteur), appliqué après les F2 / F3 mesurés sur le corpus.

**`tools/learn/fmt_loop.py`.** Mêmes pièces hors banc et même mesure de forme que `vowel_loop.py`. L'effet d'un décalage sur la forme n'a pas de formule simple, il est donc mesuré : un rendu avec F1 de toutes les voyelles décalé de 6 %, un autre pour F2. Comme chaque voyelle est mesurée à part, un rendu par formant suffit. On obtient une jacobienne par voyelle (bandes × 2), puis des moindres carrés régularisés, en 3 passes. Pour chaque chœur, la meilleure passe est gardée.
- **Laissée libre (0.37a)**, la boucle fait mieux à l'apprentissage (3,58 → 3,36 dB). Mais elle abaisse F1 de toutes les voyelles de Fontgombault jusqu'à la butée (−18 %), et reprend ainsi le grave d'ensemble que `low` (déjà à +9 dB) ne donne plus. Avec F1 si près des harmoniques, les creux entre notes et la répercussion se creusent, et même la hauteur mesurée sur le rendu se décale (attaque, glissé). Fontgombault passe de 1,11 à 1,28. C'est la même dérive commune qu'en 0.35.
- **Retenu (0.37b)** : comme pour `vowelEq`, seul l'écart de chaque voyelle à la voyelle moyenne du chœur est corrigé (jacobienne et écart moyens ôtés), avec une butée à ±0,12. Les décalages restent petits, 1 à 4 % le plus souvent (ICRSS : « e » F1 +10 %, « o » F1 −7 %). Dom Gajard garde ses formants : aucune passe ne fait mieux.
- `vowelEq` réappris ensuite par-dessus (0.37c) : rien de plus (apprentissage 3,52 → 3,50 dB, banc 0,973). Les cloches de la 0.36 sont gardées.

| | 0.36 | F1/F2 libres | **0.37** (relatifs) | + cloches réapprises |
|---|---|---|---|---|
| score, médiane (rapport) | 0,87 | 0,88 | **0,87** | 0,87 |
| score, moyenne par pièce | 0,978 | 1,015 | **0,972** | 0,973 |
| dont timbre (rapport) | 0,92 | **0,88** | 0,89 | 0,89 |
| dont articulation (rapport) | **0,51** | 0,62 | 0,54 | 0,55 |
| couleur des voyelles (forme) | 3,45 dB | 3,44 | **3,32** | 3,34 |
| spectre moyen | 3,61 dB | 3,55 | **3,51** | 3,53 |
| souffle aigu 4–8 kHz, moteur − réel | −1,65 dB | −1,64 | **−1,28** | −1,58 |
| pointes de sifflantes | −1,82 dB | −1,81 | **−1,62** | −1,66 |

- Le gain est petit mais va dans le même sens sur le timbre. L'articulation recule un peu, surtout chez Solesmes (0,47 → 0,61) : bouger un formant change le niveau des harmoniques d'une note à l'autre, et les mesures de creux y sont sensibles.
- L'essentiel de l'écart de forme ne tient donc pas à la place de F1 et F2. Restent le creux commun vers 2,4 kHz chez les hommes (−2 à −3 dB, toutes voyelles) et le grave de « a » et « i » (−6 dB à 150 Hz).

### Ordre et dépendances

```
0.24 banc d'essai ──┬─► 0.25 corrections rapides (indépendantes, peu coûteuses)
                    ├─► 0.26 voyelles (VocalSet) ──► 0.27 transitions / nasalité
                    └─► 0.28 consonnes (Locus iste) ──► 0.29 source LF
```

- **0.25** peut se faire tout de suite, si tu préfères entendre un progrès avant de construire le banc d'essai.
- **Gains les plus nets attendus :**
  - **0.26** pour les voyelles, surtout chez les femmes ;
  - **0.28** pour les consonnes.

### Licences des données envisagées

| Source | Licence | Ce qui serait gardé |
|---|---|---|
| VocalSet | CC BY 4.0 | formants par voyelle et par hauteur (tables) |
| Choral Singing Dataset (« Locus iste ») | CC BY-NC 4.0 (non commercial) | durées, spectres et niveaux des consonnes ; Rd |
| LibriVox | domaine public | forme du spectre des sifflantes (déjà utilisé) |
| Corpus Liber Usualis | non redistribuable | mesures agrégées par chœur (comme aujourd'hui) |
