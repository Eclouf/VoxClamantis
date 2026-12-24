# Schémas de données

## 1. `MusicalEvent` — événement musical interne

Produit par `gabc-score.js#buildTimeline(score, svg, opts)`. Un tableau plat,
dans l'ordre d'exécution. Sert simultanément au moteur audio et au
surlignage.

```jsonc
{
  "id": 42,                    // index dans le tableau
  "kind": "note",              // "note" | "rest"
  "pitch": 21,                 // demi-tons chantés (getPlaybackPitches) ; null si rest
  "midi": 57,                  // pitch + transpose globale + offset banque ; null si rest
  "beats": 1.0,                // durée en temps (rythme libre)
  "duration": 0.36,            // beats * quarterSec ; secondes
  "start": 12.34,              // secondes depuis le début du chant
  "syllable": "pa-",           // texte de la syllabe (notation.annotation)
  "notationIndex": 17,         // index dans score.notations
  "groupIndex": 15,            // index du <g class="ChantNotationElement"> filtré
  "noteIndex": 0,              // index de la note dans la notation (null si neume 1 note)
  "marks": {
    "mora": false,
    "episema": false,
    "quilisma": false,
    "liquescent": 0            // LiquescentType flags
  },
  "ornament": false,           // oriscus/virga/etc. (info, pas de durée)
  "sounding": true
}
```

### Règles de durée (rythme libre, adapté de jgabc/Chant-Of-The-Day)

| Signe | Effet sur `beats` |
|---|---|
| défaut | 1.0 |
| mora (point) | `max(beats, 2.0)` |
| épisceme horizontal | `+0.9` |
| note précédant un quilisma | `max(beats, 1.8)` (le quilisma lui-même reste rapide) |
| barre `*`/`:`/directive | `rest`, `beats = 1.3`, silencieux |
| tempo | `quarterSec = 60 / bpm` (BPM réglable, défaut 96–120 pour orgue ; 165 pour voix) |

> Le chant grégorien n'a pas de métrique : ces durées sont une convention de
> lecture. Le choix BPM orgue est plus lent que la référence vocale.

### Rattachement visuel

- `notationGroups(svg)` filtre les `<g class="ChantNotationElement">` :
  on exclut ceux contenant `<use>` vers `Clef*` ou `Custod*`. Le reste
  s'aligne 1:1 avec `score.notations` (heuristique vérifiée par
  Chant-Of-The-Day sur tout son corpus).
- Si `groups.length !== score.notations.length` → `groupIndex = null` :
  l'audio continue, le surlignage est désactivé (repli documenté).
- Dans un neume multi-notes, les `<use>` enfants du groupe correspondent
  aux notes sonores dans l'ordre → `noteEl` pour la teinte fine ;
  repli sur la teinte du groupe entier si le compte diffère.

## 2. Banque d'échantillons — `samples/bank.json`

```jsonc
{
  "version": 1,
  "name": "Orgues de église — Principal 8'",
  "license": "À renseigner : enregistrements © …",
  "sampleRate": 44100,          // informatif ; chaque buffer garde le sien
  "notes": {
    // clé = hauteur de référence en demi-tons MIDI (60 = do4 central)
    "48": {                     // mi3
      "midi": 48,
      "frequency": 164.81,      // informatif
      "name": "E3",
      "variants": [             // variantes d'interprétation (choix aléatoire/round-robin)
        {
          "attack": "samples/e3/attack_v1.flac",
          "hold":   "samples/e3/hold_v1.flac",
          "release":"samples/e3/release_v1.flac",
          "holdLoop": { "start": 0.42, "end": 1.30 },  // secondes, dans hold.flac
          "holdLoopFade": 0.02,                       // crossfade de boucle (s)
          "gain": 0.9,                                // niveau relatif de la note
          "releaseLead": 0.05                          // le release commence 50 ms AVANT la fin
                                                            // de la tenue (chevauchement legato)
        }
      ]
    }
  },
  "settings": {
    "maxTransposeSemitones": 6,  // au-delà : échantillon manquant
    "defaultRank": "principal",
    "ranks": {
      "principal": { "name": "Principal 8'", "transpose": 0 },
      "positif":   { "name": "Positif 8'",   "transpose": -12 }
    }
  }
}
```

### Sémantique des trois fichiers

- **attack** (`attack*.flac`) : début réel de la note — souffle/attaque de
  l'anche, stabilisation. Le moteur le joue depuis `t0`.
- **hold** (`hold*.flac`) : corps stable de la note. Contient au moins la
  zone `[holdLoop.start, holdLoop.end]` bouclable. Si la note est courte,
  on ne joue que le début du fichier ; si elle est longue, on boucle la zone
  avec crossfade `holdLoopFade`.
- **release** (`release*.flac`) : queue réelle après relâchement de la
  touche. Déclenché à `noteEnd - releaseLead`, pendant que la tenue est
  estompée (crossfade `releaseFade`, ~15–30 ms).

### Stratégie anti-clic (résumé, détails dans docs/02)

1. Crossfade attaque→tenue sur ~15 ms autour de la fin de l'attaque.
2. Boucle de tenue avec crossfade interne `holdLoopFade`.
3. Relâchement : `releaseLead` > 0 pour chevaucher la fin de tenue et
   l'attaque de la note suivante (legato d'orgue) ; crossfade
   tenue→release ~20 ms.
4. Toutes les sources passent par un `GainNode` par voix avec rampes
   `setTargetAtTime` (pas de sauts de gain).

## 3. Propriétaire des fichiers — échantillons réels à fournir

Prises sources : WAV 24 bits stéréo ou mono (le site sert ensuite des FLAC
24 bits 48 kHz produits sans perte par `tools/build-banks.py`). Une prise par
note et par variante, dans un local neutre, orgue étuvé. Le script
`tools/measure-sample.mjs` (à écrire) peut aider à détecter les points de
boucle (analyse de similarité de forme d'onde / corrélation croisée sur la
partie stable).
