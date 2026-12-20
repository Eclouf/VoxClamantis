# Plan de développement par étapes

## Étape 0 — Fondations (fait dans ce dépôt)

- [x] Analyse des dépôts et licences (`docs/01-analyse.md`)
- [x] Architecture et schémas (`docs/02`, `docs/03`)
- [x] Prototype minimal : GABC → TexSurge SVG + timeline + lecture par
      échantillons (placeholders) + highlight synchronisé

## Étape 1 — Banque d'échantillons réelle

1. Enregistrer un jeu d'orgue (ex. Principal 8') : pour chaque note de la
   tessiture, 3 prises (attaque / tenue ≥ 3 s / relâchement) en WAV.
2. Mesurer les points de boucle de tenue (corrélation croisée sur segment
   stable) et les niveaux (normalisation à -1 dBFS crête par note).
3. Remplir `samples/bank.json` ; ajouter un second registre.

> *Réalisé autrement* : `tools/build-banks.py` produit un `samples/bank-<jeu>.json`
> par jeu (4 jeux Giubiasco), normalisé en RMS (~0,06), avec `build` horodaté.
4. Critère d'acceptation : aucune note du corpus de test ne sort du
   domaine `±maxTransposeSemitones`.

## Étape 2 — Moteur audio complet

- [ ] Scheduler précis (`currentTime` + lookahead) — fait au prototype,
      à durcir (annulation des voix à la seek, fin de voix propres).
- [ ] Variantes round-robin / aléatoires par note.
- [ ] Crossfades attaque/tenue/release paramétrables par note.
- [ ] Métronomie optionnelle : clic d'orgue (sample) ou pulse doux.
- [ ] Mode « chant à l'unisson » : transposition globale ±12.
- [ ] Tests : ordre des événements, minutage à ±25 ms, polyphonie 8 voix,
      seek/pause/reprise exacts.

## Étape 3 — Synchronisation avancée

- [ ] Surlignage note-par-note dans les neumes (teinte fine).
- [ ] Auto-scroll par ligne avec marge de lecture (`block:'center'`).
- [ ] Surlignage de la syllabe en cours dans le texte (si séparé de la
      partition).
- [ ] Test : pause/reprise/seek → highlight toujours aligné (±1 événement).

## Étape 4 — UI & réglages

- [ ] Choix du registre/jeu, volume, tempo, transposition.
- [ ] Panneau couverture échantillons (notes jouées, manquantes,
      transposées).
- [ ] Import de fichier `.gabc` + bibliothèque locale (IndexedDB ou
      `File System Access API`).
- [ ] Responsive mobile complet.

## Étape 5 — Qualité & vérification « réalisme »

- **Méthode d'écoute comparative** :
  1. Enregistrer une même phrase d'orgue réelle (même jeu, même pièce).
  2. La rejouer via le moteur et comparer en aveugle (A/B) à l'enregistrement
     source, même tempo approximatif.
  3. Critères mesurables :
     - spectrogramme : profil harmonique des 500 ms après attaque vs.
       référence (écart < 3 dB sur les 6 premiers partiels) ;
     - enveloppe : temps de montée 10→90 % dans ±20 ms de la référence ;
     - absence de clic : dérivée de l'enveloppe < seuil aux jonctions
       (mesurable par détection de discontinuité sur le buffer mixé) ;
     - tenue longue : variance du niveau RMS par fenêtre de 100 ms < 1 dB
       après stabilisation.
  4. Validation humaine : ≥ 8 auditeurs sur 10 ne distinguent pas
     l'échantillon de la prise réelle en lecture courante.
- [ ] Tests de régression : golden GABC→timeline, golden SVG (snapshot
      TexSurge), non-régression des durées.
- [ ] Performance : chant de 5 min, polyphonie 8 voix → < 5 % CPU
      sur machine moyenne ; premier rendu < 2 s.

## Ordre recommandé des prochaines actions

1. Obtenir/enregistrer les échantillons réels (goulot principal).
2. Durcir le moteur (crossfades, boucles) sur les placeholders.
3. Ajouter le panneau de couverture et le second registre.
