"""Place des formants F1 / F2 par voyelle apprise en boucle fermée (0.37) :
style.fmt par chœur, réglé sur des pièces de chaque chœur HORS banc d'essai,
avec la mesure de forme du banc (comme vowel_loop.py).

Les cloches de vowelEq (0.35) changent le niveau d'une bande, pas la place
d'un pic : chez les hommes, « o » et « u » gardaient trop d'énergie vers
550–850 Hz et trop peu vers 1200 Hz, « a » manquait de grave, plusieurs
cloches en butée. Ici, F1 et F2 de chaque voyelle sont décalés (log du
facteur, ±LIM). Seul l'écart de chaque voyelle à la voyelle moyenne du chœur
est corrigé (comme vowel_loop.py).

L'effet d'un décalage sur la forme mesurée n'a pas de formule simple : il
est mesuré. Passe 0 : rendu avec les réglages courants, puis F1 de toutes
les voyelles décalé de DELTA, puis F2 de même (chaque voyelle étant mesurée
à part, un seul rendu suffit par formant). Écart médian de forme par voyelle
→ jacobienne (bandes × 2) ; moindres carrés régularisés (RIDGE, relatif) →
pas STEP. Jacobienne gardée pour les passes suivantes ; la meilleure passe
est retenue (y compris la passe 0). vowelEq reste celle des profils (VOX_STY
ne touche que fmt) ; elle est réapprise ensuite par vowel_loop.py.

Résultat : tools/learn/fmt_loop.json { style: { a: [lnF1, lnF2], … } }.
Usage : python tools/learn/fmt_loop.py [--n 6] [--passes 3] [--jobs 4]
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

WORK = os.path.join(B.BENCH, "fmt_loop")
OUT = os.path.join(HERE, "fmt_loop.json")
DELTA = 0.06
STEP = 0.7
RIDGE = 0.15
LIM = 0.12


def current_fmt():
    js = ("import('./js/voice/style-profiles.js').then(m => { const o = {};"
          " for (const [k, v] of Object.entries(m.STYLE_PROFILES)) if (v) o[k] = v.fmt || {};"
          " console.log(JSON.stringify(o)); })")
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT,
                                     capture_output=True, text=True, check=True).stdout)


def measure(args):
    e, prefix = args
    k, r = B.measure_synth((e, prefix, False))
    return k, r.get("vowels") or {}


def full(fmt, choir):
    return {v: list(fmt.get(choir, {}).get(v, [0.0, 0.0])) for v in "aeiou"}


def one_pass(train, fmt, label, jobs):
    """rend avec style.fmt = fmt ; écart de forme médian {chœur: {v: x}}, erreur par chœur"""
    d = os.path.join(WORK, label)
    os.makedirs(d, exist_ok=True)
    sf = os.path.join(d, "sty.json")
    json.dump({c: {"fmt": f} for c, f in fmt.items()}, open(sf, "w"))
    work = [{"gb_id": e["gb_id"], "style": e["choir"], "choir": "women" if e["choir"] in B.WOMEN else "men",
             "bpm": e["bpm"], "shift": e["shift"], "out": os.path.join(d, e["key"])} for e in train]
    procs = []
    for i in range(jobs):
        jp = os.path.join(d, f"jobs{i}.json")
        json.dump(work[i::jobs], open(jp, "w"))
        procs.append(subprocess.Popen(["node", os.path.join(HERE, "bench-render.mjs"), jp], cwd=ROOT,
                                      env={**os.environ, "VOX_STY": sf}, stdout=subprocess.DEVNULL))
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
    return {c: {v: np.median(np.array(L), 0) for v, L in dv.items()} for c, dv in D.items()}, \
        {c: float(np.median(v)) for c, v in err.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=6)
    ap.add_argument("--passes", type=int, default=3)
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    train = BL.train_set(a.n)
    choirs = sorted({e["choir"] for e in train})
    print(f"{len(train)} pièces d'apprentissage", flush=True)
    fmt = {c: full(current_fmt(), c) for c in choirs}
    D0, err0 = one_pass(train, fmt, "f0", a.jobs)
    J = {}
    for i, lab in [(0, "dF1"), (1, "dF2")]:
        pert = {c: {v: [k[j] + (DELTA if j == i else 0) for j in range(2)] for v, k in fv.items()} for c, fv in fmt.items()}
        Dp, _ = one_pass(train, pert, lab, a.jobs)
        for c, dv in D0.items():
            for v, x in dv.items():
                if v in Dp.get(c, {}):
                    J.setdefault(c, {}).setdefault(v, [None, None])[i] = (Dp[c][v] - x) / DELTA
    hist = [{"pass": 0, "fmt": json.loads(json.dumps(fmt)), "err": float(np.mean(list(err0.values()))),
             "err_choir": {c: round(v, 2) for c, v in err0.items()}}]
    print(f"passe 0 : forme des voyelles {hist[0]['err']:.2f} dB  " +
          "  ".join(f"{c[:8]} {v:.2f}" for c, v in err0.items()), flush=True)
    D = D0
    for k in range(1, a.passes + 1):
        for c, dv in D.items():
            # seul l'écart de chaque voyelle à la voyelle moyenne du chœur :
            # la couleur commune est réglée ailleurs (low, hf, air) ; laissée
            # libre (0.37a), la boucle abaissait F1 de toutes les voyelles de
            # Fontgombault jusqu'à la butée, et les creux entre notes suivaient
            vj = [v for v in dv if v in J.get(c, {}) and all(j is not None for j in J[c][v])]
            if not vj:
                continue
            xm = np.mean([dv[v] for v in vj], 0)
            Jm = [np.mean([J[c][v][i] for v in vj], 0) for i in range(2)]
            for v in vj:
                x = dv[v] - xm
                M = np.stack([J[c][v][i] - Jm[i] for i in range(2)], 1)
                G = M.T @ M
                lam = RIDGE * np.trace(G) / 2
                step = np.linalg.solve(G + lam * np.eye(2), M.T @ x)
                fmt[c][v] = [round(float(np.clip(fmt[c][v][j] - STEP * step[j], -LIM, LIM)), 3) for j in range(2)]
        D, err = one_pass(train, fmt, f"f{k}", a.jobs)
        tot = float(np.mean(list(err.values())))
        hist.append({"pass": k, "fmt": json.loads(json.dumps(fmt)), "err": tot,
                     "err_choir": {c: round(v, 2) for c, v in err.items()}})
        print(f"passe {k} : forme des voyelles {tot:.2f} dB  " +
              "  ".join(f"{c[:8]} {v:.2f}" for c, v in err.items()), flush=True)
        print("   " + "  ".join(f"{c[:8]} " + " ".join(f"{v}{fv[0]:+.2f}/{fv[1]:+.2f}" for v, fv in f.items())
                                for c, f in fmt.items()), flush=True)
    # par chœur, meilleure passe pour ce chœur (les chœurs sont indépendants)
    best = {}
    for c in choirs:
        h = min((h for h in hist if c in h["err_choir"]), key=lambda h: h["err_choir"][c])
        best[c] = {"pass": h["pass"], "err": h["err_choir"][c], "fmt": h["fmt"][c]}
    json.dump({"best": {c: {"pass": b["pass"], "err_db": b["err"]} for c, b in best.items()},
               "styles": {c: b["fmt"] for c, b in best.items() if b["pass"] > 0},
               "history": hist}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("meilleures passes : " + "  ".join(f"{c[:8]} {b['pass']} ({b['err']:.2f})" for c, b in best.items()))


if __name__ == "__main__":
    main()
