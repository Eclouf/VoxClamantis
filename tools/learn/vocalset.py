"""vocalset.py — comment le timbre d'une voix chantée change avec la hauteur,
et combien il varie d'un chanteur à l'autre : appris sur VocalSet (Wilkins
et al. 2018, CC BY 4.0, 20 chanteurs professionnels, zenodo.org/records/1193957),
comparé à notre moteur rendu à sec (dry-render.mjs).

Seules les voix droites (« straight » : sans vibrato appuyé, la plus proche
du chant grégorien) sont retenues. On ne garde que des TENDANCES RELATIVES
(écart à la hauteur de référence du pupitre, écart d'un chanteur à la
moyenne) : des solistes lyriques n'ont pas la couleur d'un chœur de moines,
la couleur absolue reste celle apprise sur le corpus grégorien.

Mesures par trame tenue (hauteur stable) :
  h1h2  H1−H2 (dB)            ouverture de la glotte (quotient ouvert)
  tilt  2–5 kHz / 0,1–1 kHz   éclat
  hnr   harmonicité 2–5 kHz   souffle dans les aigus
  bands enveloppe aux harmoniques en 7 bandes (relative)  couleur

  python tools/learn/vocalset.py --vocalset data/learn/vocalset/VocalSet.zip
  python tools/learn/vocalset.py --ours DIR_HOMMES DIR_FEMMES
  python tools/learn/vocalset.py --compare
Résultats : data/learn/vocalset/{vocalset,ours}.json ; --compare imprime
l'écart de tendance (VocalSet − moteur) et l'écrit dans
tools/learn/vocalset_trends.json (repris dans le moteur).
"""
import argparse, io, json, os, re, subprocess, sys, zipfile
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import analyze as A

SR = 16000
N, NFFT, HOP = 1024, 4096, 160          # 64 ms, zéro-padding ×4, 10 ms
BANDS = [(250, 500), (500, 800), (800, 1200), (1200, 1800), (1800, 2500), (2500, 3200), (3200, 4000)]
REF = {"men": 57, "women": 69}          # dominante (la3 / la4)
RANGE = {"men": (45, 66), "women": (57, 78)}
FEATS = ["h1h2", "tilt", "hnr"] + [f"b{i}" for i in range(len(BANDS))]
OUT = os.path.join(os.path.dirname(__file__), "../../data/learn/vocalset")


def decode_bytes(data, sr):
    r = subprocess.run(["ffmpeg", "-v", "quiet", "-i", "-", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                       input=data, capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32).astype(np.float64)


def frames(data):
    """[(midi, {feat: valeur})] sur les trames tenues d'un enregistrement."""
    x8 = decode_bytes(data, A.SR)
    f0, conf, db = A.yin(x8.astype(np.float32))
    x = decode_bytes(data, SR)
    if len(f0) < 10:
        return []
    midi = 69 + 12 * np.log2(np.maximum(f0, 1) / 440)
    # trame tenue : confiance, niveau, hauteur stable à ±30 cents sur ±30 ms
    ok = (conf > 0.85) & (db > db.max() - 25) & (f0 > 75) & (f0 < 1000)
    st = np.ones_like(ok)
    for k in (1, 2, 3):
        st[k:] &= np.abs(midi[k:] - midi[:-k]) < 0.3
        st[:-k] &= np.abs(midi[:-k] - midi[k:]) < 0.3
    ok &= st
    hz = np.fft.rfftfreq(NFFT, 1 / SR)
    win = np.hanning(N)
    res = []
    for i in np.nonzero(ok)[0]:
        # trame yin i : fenêtre [i·HOP_8k, +NWIN] à 8 kHz → centre en secondes
        c = (i * A.HOP + A.NWIN / 2) / A.SR
        a = int(c * SR) - N // 2
        if a < 0 or a + N > len(x):
            continue
        S = np.abs(np.fft.rfft(x[a:a + N] * win, NFFT)) ** 2 + 1e-14
        f = f0[i]

        def peak(fr):
            lo, hi = np.searchsorted(hz, [fr - 0.25 * f, fr + 0.25 * f])
            return S[lo:hi].max() if hi > lo else 1e-14
        h1, h2 = peak(f), peak(2 * f)
        hs = np.arange(1, int(4000 / f) + 1) * f
        env = np.array([peak(h) for h in hs])
        tilt = 10 * np.log10(S[(hz > 2000) & (hz < 5000)].sum() / S[(hz > 100) & (hz < 1000)].sum())
        hh = np.arange(np.ceil(2000 / f), np.floor(5000 / f)) * f
        if len(hh) < 2:
            continue
        on = np.array([peak(h) for h in hh])
        off = np.interp(hh + f / 2, hz, S)
        d = {"h1h2": 10 * np.log10(h1 / h2), "tilt": tilt, "hnr": 10 * np.log10(on.mean() / off.mean())}
        # enveloppe : puissance harmonique moyenne par bande, relative à leur moyenne
        bl = []
        for lo, hi in BANDS:
            m = (hs >= lo) & (hs < hi)
            bl.append(10 * np.log10(env[m].mean()) if m.any() else np.nan)
        bl = np.array(bl)
        bl -= np.nanmean(bl)
        for k, v in enumerate(bl):
            d[f"b{k}"] = v
        res.append((float(midi[i]), d))
    return res


def bin_frames(fr):
    """médiane par demi-ton : {midi: {feat: v}}"""
    out = {}
    by = {}
    for m, d in fr:
        by.setdefault(int(round(m)), []).append(d)
    for m, ds in by.items():
        if len(ds) < 5:
            continue
        out[m] = {k: float(np.nanmedian([d[k] for d in ds])) for k in FEATS}
        out[m]["n"] = len(ds)
    return out


def run_vocalset(zpath):
    z = zipfile.ZipFile(zpath)
    names = z.namelist()
    pat = re.compile(r"(?:^|/)([fm])(\d+)_(arpeggios|scales|long)[^/]*_straight_([aeiou])\.wav$", re.I)
    sel = [(n, pat.search(n)) for n in names if n.lower().endswith(".wav") and not n.startswith("__")]
    sel = [(n, m) for n, m in sel if m]
    print(f"{len(sel)} enregistrements « straight » retenus", flush=True)
    data = {}
    for k, (n, m) in enumerate(sel):
        g = "women" if m.group(1).lower() == "f" else "men"
        singer = f"{m.group(1).lower()}{int(m.group(2))}"
        v = m.group(4).lower()
        fr = frames(z.read(n))
        key = f"{g}|{singer}|{v}"
        data.setdefault(key, []).extend(fr)
        print(f"  {k + 1}/{len(sel)} {os.path.basename(n)}: {len(fr)} trames", flush=True)
    res = {key: bin_frames(fr) for key, fr in data.items()}
    json.dump(res, open(os.path.join(OUT, "vocalset.json"), "w"))


def _ours_one(a):
    d, e = a
    return f"{e['file'].split('-')[0]}|s{e['singer']}|{e['vowel']}", bin_frames(frames(open(os.path.join(d, e["file"]), "rb").read()))


def measure_dirs(dirs):
    from multiprocessing import Pool
    jobs = [(d, e) for d in dirs for e in json.load(open(os.path.join(d, "index.json")))]
    with Pool(min(8, os.cpu_count() or 4)) as p:
        return dict(p.map(_ours_one, jobs))


def run_ours(dirs, name="ours"):
    res = measure_dirs(dirs)
    json.dump(res, open(os.path.join(OUT, name + ".json"), "w"))
    print(f"{len(res)} rendus mesurés → {name}.json", flush=True)


# centre de tessiture de nos pupitres (TYPES.c, choir-worklet.js), par chantre (ROSTER)
OUR_C = {"men": [50, 60, 55, 50, 60, 55, 50, 60], "women": [62, 70, 62, 70, 70, 62, 70, 62]}
REL = list(range(-9, 10))               # demi-tons autour du centre du chanteur


def centers(res, g):
    """centre de tessiture de chaque chanteur : milieu de l'étendue chantée
    (5e–95e centile des trames tenues ; gammes et arpèges couvrent tout)"""
    c = {}
    for k, bins in res.items():
        if not k.startswith(g + "|"):
            continue
        sg = k.split("|")[1]
        if sg.startswith("s"):
            c[sg] = OUR_C[g][int(sg[1:])]
            continue
        c.setdefault(sg, []).extend([int(m)] * int(d["n"]) for m, d in bins.items())
    out = {}
    for sg, v in c.items():
        if isinstance(v, list):
            v = np.concatenate([np.array(x) for x in v])
            out[sg] = int(round((np.percentile(v, 5) + np.percentile(v, 95)) / 2))
        else:
            out[sg] = v
    return out


def model(res, g):
    """valeur = a[chanteur, voyelle] + f(demi-tons au-dessus du centre du
    chanteur), f(0) = 0, f lisse (moindres carrés) ; écart des chanteurs :
    écart-type de a moyen par chanteur."""
    ms = REL
    cen = centers(res, g)
    keys = [k for k in res if k.startswith(g + "|")]
    out = {}
    for ft in FEATS:
        rows, y, w = [], [], []
        for ki, k in enumerate(keys):
            c = cen[k.split("|")[1]]
            for m, d in res[k].items():
                m = int(m) - c
                if ms[0] <= m <= ms[-1] and np.isfinite(d[ft]):
                    rows.append((ki, m)); y.append(d[ft]); w.append(np.sqrt(min(d["n"], 40)))
        if not rows:
            continue
        # inconnues : a[clé] puis f[m] pour m ≠ 0 (f(0) = 0 fixé)
        nk = len(keys)
        fm = [m for m in ms if m != 0]
        col = {m: nk + j for j, m in enumerate(fm)}
        X = np.zeros((len(rows), nk + len(fm)))
        for r, (ki, m) in enumerate(rows):
            X[r, ki] = 1
            if m != 0:
                X[r, col[m]] = 1
        # douceur de f : pénalité sur la dérivée seconde (f(0) = 0 compris)
        D = []
        for j in range(1, len(ms) - 1):
            row = np.zeros(nk + len(fm))
            for mm, c in ((ms[j - 1], 1), (ms[j], -2), (ms[j + 1], 1)):
                if mm != 0:
                    row[col[mm]] = c * 3
            D.append(row)
        # moindres carrés robustes (quelques trames où une harmonique manque
        # donnent ±70 dB) : repondération de Cauchy, échelle 3 dB
        X0, y0, w0 = X, np.array(y), np.array(w)
        rw = np.ones(len(y0))
        for _ in range(6):
            ww = w0 * rw
            sol = np.linalg.lstsq(np.vstack([X0 * ww[:, None], np.array(D)]),
                                  np.concatenate([y0 * ww, np.zeros(len(D))]), rcond=None)[0]
            r = y0 - X0 @ sol
            rw = 1 / (1 + (r / 3.0) ** 2)
        f = np.array([0.0 if m == 0 else sol[col[m]] for m in ms])
        # couverture : nombre de chanteurs mesurés à chaque demi-ton
        cov = [len({keys[ki].split("|")[1] for ki, m in rows if m == mm}) for mm in ms]
        a = {}
        for ki, k in enumerate(keys):
            a.setdefault(k.split("|")[1], []).append(sol[ki])
        am = np.array([np.mean(v) for v in a.values()])
        out[ft] = {"f": [round(float(v), 2) for v in f], "cov": cov, "spread": round(float(am.std()), 2),
                   "mean": round(float(am.mean()), 2)}
    return {"midis": ms, "feats": out, "centers": cen}


def compare():
    V = json.load(open(os.path.join(OUT, "vocalset.json")))
    O = json.load(open(os.path.join(OUT, "ours.json")))
    trends = {}
    for g in ("men", "women"):
        mv, mo = model(V, g), model(O, g)
        ms = mv["midis"]
        print(f"\n=== {g} — selon les demi-tons au-dessus du centre de chaque chanteur, VocalSet | moteur")
        print("centres VocalSet :", {k: v for k, v in mv["centers"].items()})
        print("       " + " ".join(f"{m:5d}" for m in ms))
        trends[g] = {"midis": ms}
        for ft in FEATS:
            if ft not in mv["feats"] or ft not in mo["feats"]:
                continue
            fv, fo = mv["feats"][ft], mo["feats"][ft]
            print(f"{ft:5s} V " + " ".join(f"{v:5.1f}" for v in fv["f"]) + f"   écart chanteurs {fv['spread']:.1f}")
            print(f"{'':5s} M " + " ".join(f"{v:5.1f}" for v in fo["f"]) + f"   écart chanteurs {fo['spread']:.1f}")
            print(f"{'':5s} n " + " ".join(f"{v:5d}" for v in fv["cov"]))
            trends[g][ft] = {"vocalset": fv, "ours": fo}
    json.dump(trends, open(os.path.join(os.path.dirname(__file__), "vocalset_trends.json"), "w"), indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--vocalset")
    ap.add_argument("--ours", nargs="+")
    ap.add_argument("--compare", action="store_true")
    ap.add_argument("--name", default="ours")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    if a.vocalset:
        run_vocalset(a.vocalset)
    if a.ours:
        run_ours(a.ours, a.name)
    if a.compare:
        compare()
