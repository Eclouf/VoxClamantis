"""ensemble.py — écarts réels entre choristes d'un même pupitre : justesse
(écart propre de chaque chanteur, erreur à chaque note, dérive dans la note),
minutage des changements de note et durée du glissé.

Appris sur le Choral Singing Dataset (Cuesta et al. 2018, CC BY-NC 4.0 —
zenodo.org/records/2649950) : 4 chanteurs par pupitre enregistrés ensemble,
un micro chacun, courbes de hauteur corrigées à la main. Seuls des
écarts-types agrégés (quelques nombres) sont conservés : aucun audio.
Comparé à notre moteur avec la même mesure (ensemble-render.mjs : hauteur
de chaque chantre relevée dans le moteur, sur les mêmes mélodies).

  python tools/learn/ensemble.py --csd data/learn/csd/ChoralSingingDataset.zip
  python tools/learn/ensemble.py --ours DIR      (sorties d'ensemble-render.mjs)
"""
import argparse, io, json, os, re, sys, zipfile
import numpy as np

OUT = os.path.join(os.path.dirname(__file__), "../../data/learn/csd")


def cents(f):
    return 1200 * np.log2(np.maximum(f, 1e-6) / 440)


def analyze_section(tracks, notes):
    """tracks : [(t, f0 Hz)] par chanteur (même horloge) ; notes : [(début,
    durée)] du pupitre. Renvoie les échantillons bruts des mesures."""
    S = len(tracks)
    # hauteur médiane de chaque chanteur sur le milieu (25–75 %) de chaque note
    med = np.full((len(notes), S), np.nan)
    wn = []                                   # écart dans la note (cents), par trame
    for ni, (a, d) in enumerate(notes):
        if d < 0.25:
            continue
        for si, (t, f) in enumerate(tracks):
            m = (t >= a + 0.25 * d) & (t <= a + 0.75 * d) & (f > 0)
            if m.sum() < 8:
                continue
            c = cents(f[m])
            med[ni, si] = np.median(c)
            if d >= 0.6:
                # dérive / frémissement dans la note : écart à la droite de la note
                tt = t[m]
                p = np.polyfit(tt - tt.mean(), c, 1)
                wn.append(np.std(c - np.polyval(p, tt - tt.mean())))
    ok = np.isfinite(med).all(1)
    M = med[ok]
    # écart à la moyenne du pupitre, note par note
    dev = M - M.mean(1, keepdims=True)
    singer = dev.mean(0)                      # écart propre (constant) de chaque chanteur
    resid = dev - singer[None, :]             # erreur propre à chaque note
    # pupitre entier : la note juste ? (écart au tempérament de la moyenne,
    # moins sa propre moyenne) — dérive commune d'une note à l'autre
    common = M.mean(1)
    common = (common - np.round(common / 100) * 100)
    # minutage : passage de chaque chanteur à mi-chemin entre deux notes tenues
    # (écart ≥ 80 cents), et durée du glissé 20→80 %
    tdev, glide = [], []
    for ni in range(len(notes) - 1):
        (a0, d0), (a1, d1) = notes[ni], notes[ni + 1]
        if not (np.isfinite(med[ni]).all() and np.isfinite(med[ni + 1]).all()):
            continue
        if a1 - (a0 + d0) > 0.08 or d0 < 0.25 or d1 < 0.25:
            continue                          # silence entre les deux : pas un legato
        p0, p1 = np.median(med[ni]), np.median(med[ni + 1])
        if abs(p1 - p0) < 80:
            continue
        cross = []
        for si, (t, f) in enumerate(tracks):
            m = (t >= a1 - 0.35) & (t <= a1 + 0.35) & (f > 0)
            if m.sum() < 20:
                break
            x = (cents(f[m]) - p0) / (p1 - p0)       # 0 → 1
            tt = t[m]
            k50 = np.nonzero(x >= 0.5)[0]
            k20 = np.nonzero(x >= 0.2)[0]
            k80 = np.nonzero(x >= 0.8)[0]
            if not len(k50) or not len(k20) or not len(k80):
                break
            cross.append(tt[k50[0]])
            g = tt[k80[0]] - tt[k20[0]]
            if 0 < g < 0.5:
                glide.append(g)
        if len(cross) == S:
            c = np.array(cross)
            tdev.append(c - c.mean())
    tdev = np.array(tdev) if tdev else np.zeros((0, S))
    tsinger = tdev.mean(0) if len(tdev) else np.zeros(S)
    return {
        "pitch_singer": singer.tolist(), "pitch_note": resid.ravel().tolist(),
        "pitch_within": wn, "pitch_common": (common - common.mean()).tolist(),
        "time_singer": tsinger.tolist(), "time_note": (tdev - tsinger[None, :]).ravel().tolist(),
        "time_all": tdev.ravel().tolist(), "glide": glide, "n_notes": int(ok.sum()), "n_trans": len(tdev),
    }


def summarize(secs):
    def sd(k):
        # écart-type robuste (1,4826 × médiane des écarts absolus) : quelques
        # transitions mal repérées ne doivent pas gonfler la mesure
        v = np.concatenate([np.array(s[k], float) for s in secs]) if secs else np.zeros(0)
        return float(1.4826 * np.median(np.abs(v))) if len(v) else float("nan")
    g = np.concatenate([np.array(s["glide"]) for s in secs]) if secs else np.zeros(0)
    return {
        "justesse : écart propre du chanteur (cents)": sd("pitch_singer"),
        "justesse : erreur à chaque note (cents)": sd("pitch_note"),
        "justesse : pupitre, d'une note à l'autre (cents)": sd("pitch_common"),
        "dans la note : écart autour de la tendance (cents)": float(np.median(np.concatenate([s["pitch_within"] for s in secs]))),
        "minutage : tendance propre (ms)": 1000 * sd("time_singer"),
        "minutage : écart à chaque note (ms)": 1000 * sd("time_note"),
        "minutage : total (ms)": 1000 * sd("time_all"),
        "glissé 20→80 % (ms, médiane)": 1000 * float(np.median(g)) if len(g) else float("nan"),
        "notes / transitions": [sum(s["n_notes"] for s in secs), sum(s["n_trans"] for s in secs)],
    }


def run_csd(zpath):
    z = zipfile.ZipFile(zpath)
    names = z.namelist()
    res = {}
    for lab in sorted(n for n in names if n.endswith("_notes.lab")):
        piece, sec = re.search(r"CSD_(\w+?)_(\w+?)_notes\.lab", lab).groups()
        notes = [tuple(map(float, l.split()[::2][:2])) for l in z.read(lab).decode().splitlines() if l.strip()]
        notes = [(float(l.split()[0]), float(l.split()[2])) for l in z.read(lab).decode().splitlines() if len(l.split()) == 3]
        tracks = []
        for i in range(1, 5):
            f = f"ChoralSingingDataset/CSD_{piece}_{sec}_{i}.f0"
            if f not in names:
                continue
            a = np.loadtxt(io.BytesIO(z.read(f)))
            tracks.append((a[:, 0], a[:, 1]))
        r = analyze_section(tracks, notes)
        res[f"{piece}_{sec}"] = r
        print(f"{piece} {sec:8s}: {r['n_notes']} notes, {r['n_trans']} transitions", flush=True)
    json.dump(res, open(os.path.join(OUT, "csd_ensemble.json"), "w"))
    report(res)


def run_ours(d):
    res = {}
    for f in sorted(os.listdir(d)):
        if not f.endswith(".json") or f == "index.json":
            continue
        j = json.load(open(os.path.join(d, f)))
        t = np.array(j["t"])
        tracks = [(t, np.array(v)) for v in j["f0"]]
        res[f[:-5]] = analyze_section(tracks, [tuple(n) for n in j["notes"]])
    json.dump(res, open(os.path.join(OUT, "ours_ensemble.json"), "w"))
    report(res)


def report(res):
    for grp, keys in (("hommes (ténors, basses)", ("tenor", "bass", "men")), ("femmes (sopranos, altos)", ("soprano", "alto", "women"))):
        secs = [v for k, v in res.items() if k.split("_")[-1] in keys]
        if not secs:
            continue
        print(f"\n== {grp}")
        for k, v in summarize(secs).items():
            print(f"  {k:50s} {v if isinstance(v, list) else round(v, 1)}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--csd")
    ap.add_argument("--ours")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    if a.csd:
        run_csd(a.csd)
    if a.ours:
        run_ours(a.ours)
