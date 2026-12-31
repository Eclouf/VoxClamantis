"""Couleur des voyelles apprise en boucle fermée (0.35) : vowelEq par chœur,
réglée sur des pièces de chaque chœur HORS banc d'essai, avec la mesure de
forme du banc (0.32 : niveau propre de chaque voyelle ôté).

Chaque passe rend les pièces d'apprentissage avec la vowelEq courante
(VOX_VEQ, cf. bench-render.mjs), les passe par l'église et les analyse comme
le banc (alignement, enveloppe par voyelle 150 Hz – 4 kHz), puis compare au
vrai enregistrement : écart médian de forme par voyelle, ajusté par moindres
carrés sur les 4 cloches (VEQ_BANDS de profile.py), corrigé au pas STEP.
Seul l'écart de chaque voyelle à la voyelle moyenne du chœur est corrigé :
la couleur commune (grave, aigus, souffle) est réglée ailleurs (bright_loop),
et la laisser aux cloches les faisait dériver ensemble (jusqu'à ±4–6 dB sur
une bande, aigus et spectre moyen dégradés). Les moindres carrés sont
régularisés (RIDGE) pour que deux cloches voisines ne s'échangent pas leur
gain. Les réglages de départ sont ceux des profils actuels ; la meilleure passe
est gardée (y compris la passe 0, si rien ne fait mieux).

Résultat : tools/learn/vowel_loop.json { style: { a: [4 dB], … } } et écarts.
Usage : python tools/learn/vowel_loop.py [--n 6] [--passes 3] [--jobs 4]
"""
import argparse
import json
import os
import subprocess
import sys
from multiprocessing import Pool

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import analyze as A  # noqa: E402
import bench as B  # noqa: E402
import bright_loop as BL  # noqa: E402
from profile import VEQ_BANDS, peak_db  # noqa: E402

WORK = os.path.join(B.BENCH, "vowel_loop")
OUT = os.path.join(HERE, "vowel_loop.json")
STEP = 0.7
RIDGE = 4.0
LIM = {"men": 6.0, "women": 5.0}


def current_veq():
    """vowelEq des profils actuels (style-profiles.js, lu par node)"""
    js = ("import('./js/voice/style-profiles.js').then(m => { const o = {};"
          " for (const [k, v] of Object.entries(m.STYLE_PROFILES)) if (v && v.vowelEq) o[k] = v.vowelEq;"
          " console.log(JSON.stringify(o)); })")
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT,
                                     capture_output=True, text=True, check=True).stdout)


def measure(args):
    e, prefix = args
    k, r = B.measure_synth((e, prefix, False))
    return k, r.get("vowels") or {}


def one_pass(train, veq, label, jobs):
    d = os.path.join(WORK, label)
    os.makedirs(d, exist_ok=True)
    vf = os.path.join(d, "veq.json")
    json.dump(veq, open(vf, "w"))
    work = [{"gb_id": e["gb_id"], "style": e["choir"], "choir": "women" if e["choir"] in B.WOMEN else "men",
             "bpm": e["bpm"], "shift": e["shift"], "out": os.path.join(d, e["key"])} for e in train]
    procs = []
    for i in range(jobs):
        jp = os.path.join(d, f"jobs{i}.json")
        json.dump(work[i::jobs], open(jp, "w"))
        procs.append(subprocess.Popen(["node", os.path.join(HERE, "bench-render.mjs"), jp], cwd=ROOT,
                                      env={**os.environ, "VOX_VEQ": vf}, stdout=subprocess.DEVNULL))
    for p in procs:
        p.wait()
    with Pool(jobs) as pool:
        synth = dict(pool.map(measure, [(e, os.path.join(d, e["key"])) for e in train]))
    D, err = {}, {}
    for e in train:
        sv = synth.get(e["key"]) or {}
        rv = json.load(open(os.path.join(B.DATA, "analysis", e["key"] + ".json"), encoding="utf-8")).get("vowels", {})
        vs = [v for v in "aeiou" if v in sv and v in rv
              and sv[v].get("n", 0) >= B.VOWEL_MIN_N and rv[v].get("n", 0) >= B.VOWEL_MIN_N]
        if not vs:
            continue
        f = np.arange(len(sv[vs[0]]["env_db"])) * 2 * A.SR / 512
        band = (f >= 150) & (f <= 4000)
        rms = []
        for v in vs:
            x = np.array(sv[v]["env_db"])[band] - np.array(rv[v]["env_db"])[band]
            x -= x.mean()
            D.setdefault(e["choir"], {}).setdefault(v, []).append(x)
            rms.append(np.sqrt(np.mean(x ** 2)))
        err.setdefault(e["choir"], []).append(np.mean(rms))
    return f[band], {c: {v: np.median(np.array(L), 0) for v, L in dv.items()} for c, dv in D.items()}, \
        {c: float(np.median(v)) for c, v in err.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=6)
    ap.add_argument("--passes", type=int, default=3)
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    train = BL.train_set(a.n)
    print(f"{len(train)} pièces d'apprentissage", flush=True)
    veq = current_veq()
    hist = []
    for k in range(a.passes + 1):
        fb, D, err = one_pass(train, veq, f"v{k}", a.jobs)
        tot = float(np.mean(list(err.values())))
        hist.append({"pass": k, "veq": json.loads(json.dumps(veq)), "err": tot,
                     "err_choir": {c: round(v, 2) for c, v in err.items()}})
        print(f"passe {k} : forme des voyelles {tot:.2f} dB  " +
              "  ".join(f"{c[:8]} {v:.2f}" for c, v in err.items()), flush=True)
        if k == a.passes:
            break
        Bm = np.stack([peak_db(fb, f0, q) for f0, q in VEQ_BANDS], 1)
        Bm -= Bm.mean(0)                          # forme seule, comme la mesure
        solve = np.linalg.solve(Bm.T @ Bm + RIDGE * np.eye(Bm.shape[1]), Bm.T)
        for c, dv in D.items():
            lim = LIM["women" if c in B.WOMEN else "men"]
            cur = veq.setdefault(c, {})
            mean = np.mean(list(dv.values()), 0)     # couleur commune du chœur : ôtée
            for v, x in dv.items():
                g = solve @ (x - mean)
                old = np.array(cur.get(v, [0.0] * len(VEQ_BANDS)), float)
                cur[v] = [round(float(y), 2) for y in np.clip(old - STEP * g, -lim, lim)]
    best = min(hist, key=lambda h: h["err"])
    json.dump({"best_pass": best["pass"], "err_db": round(best["err"], 2), "styles": best["veq"], "history": hist},
              open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"meilleure passe {best['pass']} ({best['err']:.2f} dB) → {OUT}")


if __name__ == "__main__":
    main()
