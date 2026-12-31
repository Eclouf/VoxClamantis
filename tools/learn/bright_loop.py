"""Brillance de la prise par chœur (0.31) : aigus de la voix (style.hf, dB)
et bruit des consonnes (style.cons, dB), appris sur des pièces de chaque
chœur HORS banc d'essai, en boucle fermée.

Chaque passe rend les pièces d'apprentissage avec les réglages courants
(VOX_STY, cf. bench-render.mjs), les passe par l'église comme le banc, et
compare au vrai enregistrement :
  - souffle aigu (médiane du rapport 4–8 kHz / 0,2–4 kHz)  → hf
  - pointes de sifflantes (97e centile du même rapport)     → cons, une fois
    la part due à hf ôtée
Le réglage est corrigé de l'écart médian du chœur (pas 0,8), sur 3 passes.

--air (0.33) : les aigus de la voix (hf) restent ceux du fichier existant et
le souffle aigu règle le souffle rayonné et l'aspiration (style.air) : dans
un vrai chœur, les aigus au-delà de 4 kHz viennent surtout de là.

--low (0.34) : aigus, souffle et consonnes restent ceux du fichier existant ;
le grave de la prise (style.low) est réglé sur le spectre moyen : écart des
bandes de 160 à 250 Hz, moins celui des bandes de 320 à 800 Hz.

Résultat : tools/learn/bright_loop.json { style: { hf, cons } } et écarts.
Usage : python tools/learn/bright_loop.py [--n 6] [--passes 3] [--jobs 4]
"""
import argparse
import json
import os
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import bench as B  # noqa: E402

WORK = os.path.join(B.BENCH, "bright_loop")
OUT = os.path.join(HERE, "bright_loop.json")
STEP, LIM = 0.8, 9.0


def train_set(n):
    """n pièces par chœur, mêmes critères que le banc, hors pièces du banc"""
    bench = json.load(open(B.SET, encoding="utf-8"))
    taken = {e["gb_id"] for e in bench} | {e["key"] for e in bench}
    cand = {}
    for f in sorted(os.listdir(os.path.join(B.DATA, "analysis"))):
        d = json.load(open(os.path.join(B.DATA, "analysis", f), encoding="utf-8"))
        if not d.get("ok") or d.get("choir") not in B.CHOIRS or not d.get("s_per_beat"):
            continue
        if not (40 <= d["duration"] <= 200) or f[:-5] in taken or d["gb_id"] in taken:
            continue
        cand.setdefault(d["choir"], []).append((d["q_med"], -d["q_in"], f[:-5], d))
    out = []
    for c in B.CHOIRS:
        seen = set()
        for _, _, key, d in sorted(cand.get(c, [])):
            if d["gb_id"] in seen:
                continue
            seen.add(d["gb_id"])
            out.append({"key": key, "choir": c, "gb_id": d["gb_id"], "path": d["path"],
                        "bpm": round(60 / d["s_per_beat"], 2), "shift": d["shift"]})
            if len(seen) >= n:
                break
    return out


def measure(args):
    e, prefix = args
    mix, sr = B.church(prefix)
    fb = B.fullband(B.resample(mix.mean(1).astype(np.float32), sr, B.FB_SR), B.FB_SR)
    for ext in (".f32", "-ir.f32"):
        if os.path.exists(prefix + ext):
            os.remove(prefix + ext)
    return e["key"], fb


def one_pass(train, sty, label, jobs):
    d = os.path.join(WORK, label)
    os.makedirs(d, exist_ok=True)
    sf = os.path.join(d, "sty.json")
    json.dump(sty, open(sf, "w"))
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
    with ProcessPoolExecutor(jobs) as ex:
        res = dict(ex.map(measure, [(e, os.path.join(d, e["key"])) for e in train]))
    diff = {}
    for e in train:
        s, r = res.get(e["key"]), B.real_fullband(e)
        if s and r:
            dl = np.array(s["ltas"]) - np.array(r["ltas"])
            diff.setdefault(e["choir"], []).append((s["sib_med"] - r["sib_med"], s["sib_p97"] - r["sib_p97"],
                                                    dl[2:5].mean() - dl[5:10].mean()))
    return {c: np.median(np.array(v), 0) for c, v in diff.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=6)
    ap.add_argument("--passes", type=int, default=3)
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--air", action="store_true")
    ap.add_argument("--low", action="store_true")
    a = ap.parse_args()
    prev = json.load(open(OUT, encoding="utf-8"))["styles"] if (a.air or a.low) and os.path.exists(OUT) else {}
    train = train_set(a.n)
    print(f"{len(train)} pièces d'apprentissage : " + ", ".join(f"{c} {sum(e['choir'] == c for e in train)}" for c in B.CHOIRS))
    if a.low:
        return low_loop(a, prev, train)
    sty = {c: ({**prev.get(c, {}), "hf": prev.get(c, {}).get("hf", 0.0), "air": 0.0, "cons": prev.get(c, {}).get("cons", 0.0)}
               if a.air else {"hf": 0.0, "cons": 0.0}) for c in B.CHOIRS}
    knob = "air" if a.air else "hf"
    hist = []
    for k in range(a.passes + 1):
        d = one_pass(train, sty, f"p{k}", a.jobs)
        err = float(np.mean([abs(v[0]) + abs(v[1]) for v in d.values()]) / 2)
        hist.append({"pass": k, "sty": json.loads(json.dumps(sty)), "err": err,
                     "diff": {c: [round(float(x), 2) for x in v] for c, v in d.items()}})
        print(f"passe {k} : écart moyen {err:.2f} dB  " +
              "  ".join(f"{c[:8]} med {v[0]:+.1f} p97 {v[1]:+.1f} ({knob} {sty[c][knob]:+.1f} cons {sty[c]['cons']:+.1f})"
                        for c, v in d.items()), flush=True)
        if k == a.passes:
            break
        for c, (dm, dp, *_) in d.items():
            k = float(np.clip(sty[c][knob] - STEP * dm, -12.0 if a.air else -LIM, 12.0 if a.air else LIM))
            # les pointes suivent les aigus (≈ moitié de leur part)
            cons = float(np.clip(sty[c]["cons"] - STEP * (dp - 0.5 * dm), -LIM, LIM))
            sty[c] = {**sty[c], knob: round(k, 2), "cons": round(cons, 2)}
    best = min(hist, key=lambda h: h["err"])
    json.dump({"best_pass": best["pass"], "err_db": round(best["err"], 2), "styles": best["sty"], "history": hist},
              open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"meilleure passe {best['pass']} ({best['err']:.2f} dB) → {OUT}")


def low_loop(a, prev, train):
    """grave de la prise (0.34) : style.low seul, les autres réglages fixes"""
    sty = {c: {**prev.get(c, {}), "low": 0.0} for c in B.CHOIRS}
    hist = []
    for k in range(a.passes + 1):
        d = one_pass(train, sty, f"l{k}", a.jobs)
        err = float(np.mean([abs(v[2]) for v in d.values()]))
        hist.append({"pass": k, "sty": json.loads(json.dumps(sty)), "err": err,
                     "diff": {c: [round(float(x), 2) for x in v] for c, v in d.items()}})
        print(f"passe {k} : écart moyen du grave {err:.2f} dB  " +
              "  ".join(f"{c[:8]} {v[2]:+.1f} (low {sty[c]['low']:+.1f})" for c, v in d.items()), flush=True)
        if k == a.passes:
            break
        for c, v in d.items():
            sty[c] = {**sty[c], "low": round(float(np.clip(sty[c]["low"] - v[2], -LIM, LIM)), 2)}
    best = min(hist, key=lambda h: h["err"])
    json.dump({"best_pass": best["pass"], "err_db": round(best["err"], 2), "styles": best["sty"], "history": hist},
              open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"meilleure passe {best['pass']} ({best['err']:.2f} dB) → {OUT}")


if __name__ == "__main__":
    main()
