"""bench.py — banc d'essai objectif : le moteur vocal comparé aux vrais chœurs.

    python tools/learn/bench.py --select [--n 4]        # choix des pièces (fixe)
    python tools/learn/bench.py --run 0.24 [--root DIR] [--wav]
    python tools/learn/bench.py --report 0.23 0.24 [...]

Pour chaque pièce du banc (n par chœur, data/learn/bench/set.json) :
 1. rendu par le moteur (bench-render.mjs) avec le style du chœur qui l'a
    chantée, au tempo et à la hauteur mesurés sur l'enregistrement ;
 2. église : réponse du moteur (VoiceEngine) appliquée comme le navigateur
    (ConvolverNode normalisé, part sèche / réverbérée du style) ;
 3. MÊMES mesures que sur l'enregistrement : analyze.py (alignement,
    creux de legato, répercussions, glissés, tenues, couleur des voyelles)
    + mesures pleine bande (spectre moyen par tiers d'octave, sifflantes) ;
 4. écarts au réel, par pièce puis par chœur ; un score global (plus bas =
    plus proche du réel).
--root : arbre d'une autre version (git archive <commit> | tar -x -C DIR)
pour la mesurer avec le même banc. --wav : garde un .wav (16 bits) du rendu
pour l'écoute. Sortie : data/learn/bench/results/<label>.json (mesures
seulement).
"""
import argparse, json, os, subprocess, sys, time
import numpy as np
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import analyze as A
import transitions as TR

ROOT = A.ROOT
DATA = A.DATA
BENCH = os.path.join(DATA, "bench")
SET = os.path.join(BENCH, "set.json")
CHOIRS = ["Dom Gajard", "Triors", "Fontgombault", "Solesmes", "ICRSS", "Argentan"]
WOMEN = {"Argentan"}
FB_SR = 22050

# sous-scores : timbre (voyelles, spectre, souffle et sifflantes),
# articulation (creux de legato, répercussions), conduite (attaques, fins)
GROUPS = {"timbre": ["vowel_rms", "ltas_rms", "sib_med", "sib_p97"],
          "articulation": ["dip_note", "dip_syllabe", "dip_mot", "repercussion"],
          "conduite": ["onset_cents", "end_fall"]}
# échelles d'écart « acceptable » pour le score (unités de chaque mesure)
SCALE = {"vowel_rms": 3.0, "ltas_rms": 3.0, "dip_note": 2.0, "dip_syllabe": 2.0, "dip_mot": 2.0,
         "sib_med": 4.0, "sib_p97": 4.0, "repercussion": 2.0,
         "onset_cents": 25.0, "end_fall": 10.0}


# ------------------------------------------------------------- sélection
def select(n):
    best = {}
    for f in sorted(os.listdir(os.path.join(DATA, "analysis"))):
        d = json.load(open(os.path.join(DATA, "analysis", f), encoding="utf-8"))
        if not d.get("ok") or d.get("choir") not in CHOIRS or not d.get("vowels") or not d.get("dips_db"):
            continue
        if not (50 <= d["duration"] <= 200) or not d.get("s_per_beat"):
            continue
        best.setdefault(d["choir"], []).append((d["q_med"], -d["q_in"], f[:-5], d))
    out = []
    for c in CHOIRS:
        seen = set()
        for _, _, key, d in sorted(best.get(c, [])):
            if d["gb_id"] in seen:
                continue
            seen.add(d["gb_id"])
            out.append({"key": key, "choir": c, "gb_id": d["gb_id"], "incipit": d["incipit"], "path": d["path"],
                        "bpm": round(60 / d["s_per_beat"], 2), "shift": d["shift"], "duration": d["duration"]})
            if len(seen) >= n:
                break
    os.makedirs(BENCH, exist_ok=True)
    json.dump(out, open(SET, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for e in out:
        print(f"  {e['choir']:13s} {e['incipit'][:40]:40s} {e['duration']:6.1f} s")
    print(f"{len(out)} pièces → {SET}")


# ------------------------------------------------------------- signal
def resample(x, sr0, sr1):
    """rééchantillonnage par FFT (troncature du spectre)"""
    n1 = int(round(len(x) * sr1 / sr0))
    X = np.fft.rfft(x)
    m = n1 // 2 + 1
    Y = np.zeros(m, complex)
    k = min(m, len(X))
    Y[:k] = X[:k]
    return (np.fft.irfft(Y, n1) * (n1 / len(x))).astype(np.float32)


def church(prefix):
    """son du moteur dans l'église, comme dans le navigateur (mono)"""
    meta = json.load(open(prefix + ".json"))
    dry = np.fromfile(prefix + ".f32", np.float32).reshape(-1, 2).astype(np.float64)
    ir = np.fromfile(prefix + "-ir.f32", np.float32).reshape(-1, 2).astype(np.float64)
    # ConvolverNode.normalize (Chromium) : 1/√puissance, calibration −58 dB
    p = max(np.sqrt(np.sum(ir ** 2) / ir.size), 0.000125)
    scale = 10 ** (-58 / 20) / p * 44100 / meta["sr"]
    n = len(dry) + len(ir) - 1
    nf = 1 << int(np.ceil(np.log2(n)))
    wet = np.stack([np.fft.irfft(np.fft.rfft(dry[:, c], nf) * np.fft.rfft(ir[:, c], nf), nf)[:len(dry)] for c in (0, 1)], 1)
    w = meta["wet"]
    mix = dry * (1 - 0.45 * w) + wet * scale * w
    return mix, meta["sr"]


def fullband(x, sr):
    """spectre moyen par tiers d'octave (100 Hz – 8 kHz, normalisé) et
    sifflantes : rapport 4–8 kHz / 0,2–4 kHz (dB) par trame active"""
    N, H = 2048, 1024
    nfr = (len(x) - N) // H
    if nfr < 50:
        return None
    idx = np.arange(N)[None, :] + H * np.arange(nfr)[:, None]
    P = np.abs(np.fft.rfft(x[idx] * np.hanning(N), axis=1)) ** 2
    f = np.fft.rfftfreq(N, 1 / sr)
    tot = 10 * np.log10(P[:, (f > 100) & (f < 8000)].sum(1) + 1e-12)
    act = tot > np.percentile(tot, 30)
    Pm = P[act].mean(0)
    cents = 100 * 2 ** (np.arange(19) / 3)            # 100 Hz … 6,3 kHz (+ bande haute)
    ltas = []
    for c in cents:
        sel = (f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))
        ltas.append(10 * np.log10(Pm[sel].mean() + 1e-12))
    ltas = np.array(ltas)
    ref = ltas[(cents >= 200) & (cents <= 4000)].mean()
    hi = P[act][:, (f >= 4000) & (f < 8000)].sum(1)
    mid = P[act][:, (f >= 200) & (f < 4000)].sum(1)
    r = 10 * np.log10((hi + 1e-12) / (mid + 1e-12))
    return {"ltas": [round(float(v - ref), 2) for v in ltas],
            "sib_med": round(float(np.median(r)), 2), "sib_p97": round(float(np.percentile(r, 97)), 2)}


def decode_sr(path, sr):
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, dtype=np.float32)


def real_fullband(e):
    os.makedirs(os.path.join(BENCH, "real"), exist_ok=True)
    out = os.path.join(BENCH, "real", e["key"] + ".json")
    if os.path.exists(out):
        return json.load(open(out))
    base = json.load(open(os.path.join(DATA, "corpus.json"), encoding="utf-8"))["base"]
    fb = fullband(decode_sr(os.path.join(base, e["path"]), FB_SR), FB_SR)
    json.dump(fb, open(out, "w"))
    return fb


def write_wav(path, mix, sr):
    import wave
    y = mix / max(1e-9, np.max(np.abs(mix))) * 0.9
    with wave.open(path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((y * 32767).astype("<i2").tobytes())


# ------------------------------------------------------------- mesures
def measure_synth(args):
    e, prefix, keep_wav = args
    mix, sr = church(prefix)
    if keep_wav:
        write_wav(prefix + ".wav", mix, sr)
    mono = mix.mean(1).astype(np.float32)
    tl = json.load(open(os.path.join(DATA, "timelines", f"{e['gb_id']}.json")))
    keep = {}
    r = A.analyze_one(e, tl, resample(mono, sr, A.SR), keep)
    if "rel" in keep:                    # attaques, fins de phrase (transitions.py)
        keep["rests"] = tl["rests"]
        r["trans"] = TR.curves(keep)
    r["fullband"] = fullband(resample(mono, sr, FB_SR), FB_SR)
    for ext in (".f32", "-ir.f32"):
        os.remove(prefix + ext)
    return e["key"], r


# 0.32 : une pièce n'a souvent qu'une ou deux attaques après silence ou fins
# de phrase ; mesurées sur si peu, elles pesaient jusqu'à 10 points sur le
# score de la pièce → comptées à partir de 4 (les courbes mises en commun du
# rapport restent)
TRANS_MIN_N = 4
# 0.32 : voyelle comptée si mesurée sur au moins 60 trames de part et d'autre
VOWEL_MIN_N = 60


def trans_feats(c):
    if not c or c.get("skip"):
        return {}
    f = TR.features(TR.merge([c]))
    out = {}
    if f.get("onset") and f["onset"]["n"] >= TRANS_MIN_N:
        out["onset_cents"] = f["onset"]["start"]
        if np.isfinite(f["onset"]["settle_ms"]):
            out["onset_settle"] = f["onset"]["settle_ms"]
    if f.get("end") and f["end"]["n"] >= TRANS_MIN_N:
        out["end_fall"] = f["end"]["fall200"]
    return out


def compare(s, r, fs, fr, tr_real=None):
    """écarts moteur − réel d'une pièce"""
    out = {}
    if not s.get("ok"):
        out["fail"] = s.get("why") or f"alignement q={s.get('q_med')}"
        return out
    # couleur des voyelles : écart de FORME d'enveloppe 150–4000 Hz, le niveau
    # propre de chaque voyelle ôté (0.32). Ce niveau, mesuré sur le vrai
    # enregistrement, n'est pas fiable : des trames de silence ou de souffle
    # attribuées à une voyelle la font sortir jusqu'à 25 dB sous les autres
    # (Solesmes, Sanctus X), et l'écart entier comptait comme « couleur ».
    # Il reste en diagnostic (vowel_lvl), hors score.
    sv, rv = s.get("vowels", {}), r.get("vowels", {})
    vs = [v for v in "aeiou" if v in sv and v in rv
          and sv[v].get("n", 0) >= VOWEL_MIN_N and rv[v].get("n", 0) >= VOWEL_MIN_N]
    if vs:
        f = np.arange(len(sv[vs[0]]["env_db"])) * 2 * A.SR / 512
        band = (f >= 150) & (f <= 4000)
        D = {v: np.array(sv[v]["env_db"])[band] - np.array(rv[v]["env_db"])[band] for v in vs}
        off = np.mean([d.mean() for d in D.values()])
        out["vowel_lvl"] = {v: round(float(d.mean() - off), 1) for v, d in D.items()}
        D = {v: d - d.mean() for v, d in D.items()}
        out["vowel"] = {v: round(float(np.sqrt(np.mean(d ** 2))), 2) for v, d in D.items()}
        out["vowel_rms"] = round(float(np.mean(list(out["vowel"].values()))), 2)
        # où : écart moyen par bande (comme vowelEq), positif = moteur trop fort
        fb = f[band]
        out["vowel_bands"] = {v: [round(float(d[(fb >= lo) & (fb < hi)].mean()), 1)
                                  for lo, hi in ((150, 600), (600, 1400), (1400, 2600), (2600, 4000))] for v, d in D.items()}
    for k in ("note", "syllabe", "mot"):
        if k in s.get("dips_db", {}) and k in r.get("dips_db", {}):
            out["dip_" + k] = round(s["dips_db"][k] - r["dips_db"][k], 2)
    for k, kk in (("repercussion_db", "repercussion"), ("glide_ms", "glide_ms"), ("held_cents", "held_cents"),
                  ("dyn_range_db", "dyn_range"), ("center_cents", "center_cents")):
        if s.get(k) is not None and r.get(k) is not None:
            out[kk] = round(s[k] - r[k], 2)
    if s.get("s_per_beat") and r.get("s_per_beat"):
        out["tempo_ratio"] = round(s["s_per_beat"] / r["s_per_beat"], 3)
    if fs and fr:
        d = np.array(fs["ltas"]) - np.array(fr["ltas"])
        out["ltas"] = [round(float(v), 1) for v in d]
        out["ltas_rms"] = ltas_rms(d)
        out["sib_med"] = round(fs["sib_med"] - fr["sib_med"], 2)
        out["sib_p97"] = round(fs["sib_p97"] - fr["sib_p97"], 2)
    ts, tr = trans_feats(s.get("trans")), trans_feats(tr_real)
    for k in ("onset_cents", "onset_settle", "end_fall"):
        if k in ts and k in tr and np.isfinite(ts[k]) and np.isfinite(tr[k]):
            out[k] = round(float(ts[k] - tr[k]), 1)
    errs = [abs(out[k]) / sc for k, sc in SCALE.items() if k in out]
    out["score"] = round(float(np.mean(errs)), 3) if errs else None
    for name, keys in GROUPS.items():
        e = [abs(out[k]) / SCALE[k] for k in keys if k in out]
        out["score_" + name] = round(float(np.mean(e)), 3) if e else None
    return out


def run(label, root, keep_wav, jobs):
    bench = json.load(open(SET, encoding="utf-8"))
    rdir = os.path.join(BENCH, "render", label)
    os.makedirs(rdir, exist_ok=True)
    # 1) rendus (jobs processus node en parallèle)
    work = [{"gb_id": e["gb_id"], "style": e["choir"], "choir": "women" if e["choir"] in WOMEN else "men",
             "bpm": e["bpm"], "shift": e["shift"], "out": os.path.join(rdir, e["key"]), "_d": e["duration"]} for e in bench]
    work.sort(key=lambda w: -w["_d"])
    chunks = [work[i::jobs] for i in range(jobs)]
    procs = []
    t0 = time.time()
    for i, ch in enumerate(chunks):
        if not ch:
            continue
        jp = os.path.join(rdir, f"jobs{i}.json")
        json.dump([{k: v for k, v in w.items() if k != "_d"} for w in ch], open(jp, "w"))
        cmd = ["node", os.path.join(ROOT, "tools", "learn", "bench-render.mjs"), jp] + (["--root", root] if root else [])
        procs.append(subprocess.Popen(cmd, cwd=ROOT))
    if any(p.wait() for p in procs):
        sys.exit("échec d'un rendu")
    print(f"rendus : {time.time() - t0:.0f} s", flush=True)
    # 2) mesures (réel : en cache)
    real = {e["key"]: real_fullband(e) for e in bench}
    with Pool(jobs) as pool:
        synth = dict(pool.map(measure_synth, [(e, os.path.join(rdir, e["key"]), keep_wav) for e in bench]))
    res = {"label": label, "root": root, "pieces": []}
    for e in bench:
        r = json.load(open(os.path.join(DATA, "analysis", e["key"] + ".json"), encoding="utf-8"))
        s = synth[e["key"]]
        tp = os.path.join(TR.OUT, e["key"] + ".json")
        trr = json.load(open(tp)) if os.path.exists(tp) else None
        res["pieces"].append({**{k: e[k] for k in ("key", "choir", "gb_id", "incipit")},
                              "diff": compare(s, r, s.get("fullband"), real[e["key"]], trr),
                              "synth": {k: s.get(k) for k in ("q_med", "dips_db", "repercussion_db", "glide_ms", "s_per_beat", "trans", "vowels")}})
    os.makedirs(os.path.join(BENCH, "results"), exist_ok=True)
    json.dump(res, open(os.path.join(BENCH, "results", f"{label}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{time.time() - t0:.0f} s au total")
    report([label])


# ------------------------------------------------------------- rapport
ROWS = [("score", "score global (bas = proche du réel)", "{:6.2f}", True),
        ("score_timbre", "  dont timbre", "{:6.2f}", True),
        ("score_articulation", "  dont articulation (legato, répercussion)", "{:6.2f}", True),
        ("pool_onset", "attaque après silence, écart initial (cents)*", "{:+6.0f}", False),
        ("pool_onset50", "attaque : écart à 50 ms (cents)*", "{:+6.0f}", False),
        ("pool_end", "fin de phrase : chute sur 200 ms (cents)*", "{:+6.1f}", False),
        ("vowel_rms", "couleur des voyelles, écart (dB)", "{:6.2f}", True),
        ("ltas_rms", "spectre moyen, écart (dB)", "{:6.2f}", True),
        ("dip_note", "creux entre notes, moteur − réel (dB)", "{:+6.2f}", False),
        ("dip_syllabe", "creux entre syllabes, moteur − réel", "{:+6.2f}", False),
        ("dip_mot", "creux entre mots, moteur − réel", "{:+6.2f}", False),
        ("repercussion", "répercussion, moteur − réel (dB)", "{:+6.2f}", False),
        ("sib_med", "souffle aigu 4–8 kHz, moteur − réel", "{:+6.2f}", False),
        ("sib_p97", "pointes de sifflantes, moteur − réel", "{:+6.2f}", False),
        ("glide_ms", "glissé, moteur − réel (ms)", "{:+6.0f}", False),

        ("held_cents", "instabilité des tenues (cents)", "{:+6.1f}", False),
        ("tempo_ratio", "tempo, moteur / réel", "{:6.3f}", False)]


def ltas_rms(d):
    """écart quadratique du spectre moyen, bandes ≥ 150 Hz (0.30) : sous
    150 Hz, les prises réelles portent surtout leur bruit de fond (aussi fort
    dans les silences que dans le chant chez Dom Gajard et Solesmes)"""
    d = np.asarray(d, float)[LTAS_FROM:]
    return round(float(np.sqrt(np.mean(d ** 2))), 2)


LTAS_FROM = 2          # bandes de 100 et 126 Hz exclues


def summary(res, choir=None):
    P = [p["diff"] for p in res["pieces"] if (choir is None or p["choir"] == choir) and "fail" not in p["diff"]]
    out = {"n": len(P), "fail": sum(1 for p in res["pieces"] if (choir is None or p["choir"] == choir) and "fail" in p["diff"])}
    for p in P:                                   # sous-scores (résultats antérieurs : recalculés)
        if p.get("ltas"):
            p["ltas_rms"] = ltas_rms(p["ltas"])
            errs = [abs(p[k]) / sc for k, sc in SCALE.items() if p.get(k) is not None]
            p["score"] = float(np.mean(errs)) if errs else None
        for name, keys in GROUPS.items():
            e = [abs(p[k]) / SCALE[k] for k in keys if p.get(k) is not None]
            p["score_" + name] = float(np.mean(e)) if e else None
    for k, *_ in ROWS:
        v = [p[k] for p in P if p.get(k) is not None]
        if v:
            out[k] = float(np.median(v))
    vb = {}
    for p in P:
        for v, b in p.get("vowel_bands", {}).items():
            vb.setdefault(v, []).append(b)
    out["vowel_bands"] = {v: [round(float(x), 1) for x in np.median(np.array(b), 0)] for v, b in vb.items()}
    # attaques et fins de phrase : trop peu par pièce (0 à 2) → courbes mises
    # en commun sur toutes les pièces du groupe, moteur contre réel
    sel = [p for p in res["pieces"] if (choir is None or p["choir"] == choir) and (p.get("synth") or {}).get("trans")]
    if sel:
        rs = []
        for p in sel:
            tp = os.path.join(TR.OUT, p["key"] + ".json")
            c = json.load(open(tp)) if os.path.exists(tp) else None
            if c and not c.get("skip"):
                rs.append(c)
        fs = TR.features(TR.merge([p["synth"]["trans"] for p in sel]))
        fr = TR.features(TR.merge(rs)) if rs else {}
        if fs.get("onset") and fr.get("onset"):
            out["pool_onset"] = fs["onset"]["start"] - fr["onset"]["start"]
            out["pool_onset50"] = fs["onset"]["at50ms"] - fr["onset"]["at50ms"]
            out["pool_onset_n"] = (fs["onset"]["n"], fr["onset"]["n"])
        if fs.get("end") and fr.get("end"):
            out["pool_end"] = fs["end"]["fall200"] - fr["end"]["fall200"]
    return out


def report(labels):
    R = [json.load(open(os.path.join(BENCH, "results", f"{l}.json"), encoding="utf-8")) for l in labels]
    for choir in [None] + CHOIRS:
        S = [summary(r, choir) for r in R]
        if not any(s["n"] for s in S):
            continue
        counts = " / ".join(str(s["n"]) + (" +%d échec" % s["fail"] if s["fail"] else "") for s in S)
        print(f"\n== {choir or 'tous les chœurs'} ({counts} pièces)")
        print(f"  {'':46s}" + "".join(f"{l:>12s}" for l in labels))
        for k, lab, fmt, _ in ROWS:
            if all(k not in s for s in S):
                continue
            print(f"  {lab:46s}" + "".join(f"{fmt.format(s[k]):>12s}" if k in s else f"{'—':>12s}" for s in S))
        if choir is None:
            print("  * courbes mises en commun sur les pièces du groupe")
            for v in "aeiou":
                cells = ["/".join(f"{x:+.0f}" for x in s["vowel_bands"][v]) if v in s["vowel_bands"] else "—" for s in S]
                print(f"  voyelle {v} : bandes 150-600/-1400/-2600/-4000 Hz  " + "   ".join(cells))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--select", action="store_true"); ap.add_argument("--n", type=int, default=4)
    ap.add_argument("--run"); ap.add_argument("--root"); ap.add_argument("--wav", action="store_true")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--report", nargs="+")
    a = ap.parse_args()
    if a.select:
        select(a.n)
    if a.run:
        run(a.run, a.root, a.wav, a.jobs)
    if a.report:
        report(a.report)
