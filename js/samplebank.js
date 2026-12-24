// samplebank.js — chargement et résolution des échantillons d'orgue.
// Format de banque : docs/03-schemas.md §2.
// Un registre = une instance de SampleBank (un manifest + ses FLAC).
// Chaque noteOn tire une variante au hasard parmi celles de la hauteur
// (comme un orgue qui change de prise à chaque attaque) ; les buffers
// restent dédupliqués par URL, donc seules les releases varient à coût
// quasi nul — les hold/attack sont partagés entre variantes d'une même
// hauteur.

// Version de cache des échantillons : `build` écrit par build-banks.py à chaque
// régénération, sinon une empreinte du manifeste (gains, boucles et
// chemins changent avec les échantillons). Plus de numéro à incrémenter
// à la main.
function fingerprint(text) {
  let h = 0x811c9dc5;                       // FNV-1a 32 bits
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export class SampleBank {
  constructor(audioCtx) {
    this.ctx = audioCtx;
    this.manifest = null;
    this.buffers = new Map();   // url -> Promise<AudioBuffer>
    this.resolved = new Map();  // midi -> entrée { midiRef, semis, rate, variants } | null
    this.stats = { hits: 0, transposed: 0, missing: 0 };
    this.cacheKey = "";
  }

  async load(manifestUrl) {
    // no-cache : le navigateur revalide le manifeste (304 s'il n'a pas
    // changé) — une banque régénérée est vue tout de suite
    const res = await fetch(manifestUrl, { cache: "no-cache" });
    if (!res.ok) throw new Error(`banque introuvable : ${manifestUrl} (${res.status})`);
    const text = await res.text();
    this.manifest = JSON.parse(text);
    this.cacheKey = String(this.manifest.build || fingerprint(text));
    return this.manifest;
  }

  /** buffers décodés et mis en cache (lazy par fichier) */
  async buffer(url) {
    let p = this.buffers.get(url);
    if (!p) {
      p = fetch(this.cacheKey ? `${url}?v=${this.cacheKey}` : url)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} : ${url}`);
          return r.arrayBuffer();
        })
        .then((ab) => this.ctx.decodeAudioData(ab))
        .catch((e) => { this.lastError = `${url} → ${e && e.message}`; throw e; });
      p.catch(() => this.buffers.delete(url));
      this.buffers.set(url, p);
    }
    return p;
  }

  /**
   * Résout la hauteur `midi` en une entrée de variantes (sans buffers).
   * Ordre : exact → plus proche dans ±maxTransposeSemitones → null.
   */
  async _entry(midi) {
    if (this.resolved.has(midi)) return this.resolved.get(midi);
    if (!this.manifest) { this.resolved.set(midi, null); return null; }

    const maxT = (this.manifest.settings && this.manifest.settings.maxTransposeSemitones) ?? 6;
    // décalage propre à la banque (ex. Subbasso 16' : échantillons une octave
    // au-dessus de la hauteur jouée)
    const bankOffset = (this.manifest.settings && this.manifest.settings.midiOffset) || 0;
    const target = midi + bankOffset;
    const notes = this.manifest.notes || {};

    // 1. exact
    let midiRef = null, note = null;
    if (notes[String(target)]) { midiRef = target; note = notes[String(target)]; }
    // 2. plus proche dans la limite
    if (!note) {
      let best = null;
      for (const k of Object.keys(notes)) {
        const d = Math.abs(parseInt(k, 10) - target);
        if (d <= maxT && (best === null || d < best.d)) best = { d, k: parseInt(k, 10) };
      }
      if (best) { midiRef = best.k; note = notes[String(best.k)]; }
    }
    if (!note) { this.stats.missing++; this.resolved.set(midi, null); return null; }

    const semis = target - midiRef;
    const entry = {
      midiRef,
      semitones: semis,
      rate: Math.pow(2, semis / 12),
      variants: note.variants
    };
    this.resolved.set(midi, entry);
    return entry;
  }

  /**
   * Précharge et décode TOUTES les variantes de la hauteur `midi`.
   * resolve() tire une variante au hasard à chaque note : sans ce
   * préchargement complet, une variante jamais décodée serait téléchargée
   * pendant la lecture et la note partirait en retard.
   * Retourne true si la hauteur est couverte.
   */
  async preload(midi) {
    const entry = await this._entry(midi);
    if (!entry) return false;
    const urls = new Set();
    for (const v of entry.variants) {
      urls.add(v.attack);
      urls.add(v.hold);
      if (v.release) urls.add(v.release);
    }
    const results = await Promise.allSettled([...urls].map((u) => this.buffer(u)));
    return results.some((r) => r.status === "fulfilled");
  }

  /**
   * Résout un SampleRef pour `midi` : une variante tirée au hasard parmi
   * celles disponibles, buffers décodés (cache par URL). `rate` =
   * playbackRate pour retomber sur `midi`.
   */
  async resolve(midi) {
    const entry = await this._entry(midi);
    if (!entry) return null;
    const variant = entry.variants[Math.floor(Math.random() * entry.variants.length)];
    // relâchements de la hauteur, avec leur durée d'appui maximale
    // (maxPress, s ; null = notes longues) : le moteur choisit au moment
    // du relâchement selon la durée réelle de la note (pickRelease)
    if (!entry.releaseSet) {
      const seen = new Map();
      for (const v of entry.variants) {
        if (v.release && !seen.has(v.release)) seen.set(v.release, v.maxPress ?? null);
      }
      entry.releaseSet = [...seen].map(([url, maxPress]) => ({ url, maxPress }));
    }
    try {
      const [attack, hold, release, ...relBufs] = await Promise.all([
        this.buffer(variant.attack),
        this.buffer(variant.hold),
        variant.release ? this.buffer(variant.release) : Promise.resolve(null),
        ...entry.releaseSet.map((r) => this.buffer(r.url).catch(() => null))
      ]);
      const releases = entry.releaseSet
        .map((r, i) => ({ buffer: relBufs[i], maxPress: r.maxPress }))
        .filter((r) => r.buffer);
      if (entry.semitones !== 0) this.stats.transposed++; else this.stats.hits++;
      return {
        midiRef: entry.midiRef,
        semitones: entry.semitones,
        rate: entry.rate,
        attack, hold, release,
        releases,
        /**
         * Relâchement adapté à une note tenue `press` secondes (règle
         * GrandOrgue MaxKeyPressTime) : le plus court maxPress ≥ press,
         * sinon celui des notes longues (maxPress null). Sans annotation
         * (ancien manifeste) : la variante tirée.
         */
        pickRelease(press) {
          if (!releases.some((r) => r.maxPress !== null)) return release;
          let best = null;
          for (const r of releases) {
            if (r.maxPress !== null && r.maxPress >= press && (!best || r.maxPress < best.maxPress)) best = r;
          }
          if (!best) best = releases.find((r) => r.maxPress === null) || null;
          return best ? best.buffer : release;
        },
        holdLoop: variant.holdLoop || null,
        holdLoopFade: variant.holdLoopFade ?? 0.02,
        releaseLead: variant.releaseLead ?? 0.05,
        releaseFade: variant.releaseFade ?? 0.02,
        attackFade: variant.attackFade ?? 0.008,
        gain: variant.gain ?? 0.8,
        variant
      };
    } catch (e) {
      this.stats.missing++;
      return null;
    }
  }

  availableNotes() {
    return this.manifest ? Object.keys(this.manifest.notes).map(Number).sort((a, b) => a - b) : [];
  }
}
