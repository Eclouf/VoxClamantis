"""transitions.py — conduite de la voix d'une note à l'autre, apprise sur le
corpus (hauteur du chœur entier, alignée sur la partition par analyze.py) :

  - PASSAGE d'une note à la suivante : trajectoire normalisée (0 = note de
    départ, 1 = note d'arrivée) de −300 à +300 ms autour de la frontière,
    par classe : montant / descendant, seconde / saut, syllabe nouvelle /
    dans le mélisme ;
  - ATTAQUE après un silence : écart à la note (cents) sur les 400 premières
    ms sonores ;
  - FIN DE PHRASE : écart à la note (cents) sur les 400 dernières ms sonores.

Mesuré de la même façon sur nos rendus (même partition) pour corriger le
moteur en boucle fermée. Seules des courbes moyennes sont conservées.

  python tools/learn/transitions.py --corpus [--choir "Dom Gajard"]
  python tools/learn/transitions.py --ours rendu.wav --gb 3139 [--name x]
  python tools/learn/transitions.py --report "Dom Gajard" [--vs x]
"""
import argparse, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import analyze as A

DATA = os.path.join(os.path.dirname(__file__), "../../data/learn")
OUT = os.path.join(DATA, "transitions")
T = np.arange(-30, 31)            # ±300 ms, trames de 10 ms
TO = np.arange(0, 41)             # 400 ms


def curves(k):
    rel, voiced, groups, nt = k["rel"], k["voiced"], k["groups"], k["nt"]
    n = len(rel)
    rests = k.get("rests", [])
    starts = np.array([q[0] for q in nt])
    rest_after = set()
    for r in rests:
        j = int(np.searchsorted(starts, r[0] + r[1] - 1e-6))
        if 0 < j <= len(nt):
            rest_after.add(j - 1)
    trans, onset, end = {}, [], []
    for g1, g2 in zip(groups, groups[1:]):
        iv = g2["midi"] - g1["midi"]
        b = g2["a"]
        if g1["k1"] in rest_after or g2["a"] != g1["b"] or abs(iv) < 1 or g1["dur"] < 0.25 or g2["dur"] < 0.25:
            continue
        fr = b + T
        if fr[0] < 0 or fr[-1] >= n or voiced[fr].mean() < 0.9:
            continue
        p = (rel[fr] - g1["midi"]) / iv
        p[~voiced[fr]] = np.nan
        cls = ("up" if iv > 0 else "down") + ("_step" if abs(iv) <= 2 else "_leap") + ("_syl" if nt[g2["k0"]][10] else "_mel")
        trans.setdefault(cls, []).append(p)
    for gi, g in enumerate(groups):
        # attaque : 1re note de la pièce ou après un repos
        if (gi == 0 or groups[gi - 1]["k1"] in rest_after) and g["dur"] >= 0.45:
            lo, hi = max(0, g["a"] - 20), min(n, g["a"] + 30)
            v = np.nonzero(voiced[lo:hi])[0]
            if len(v):
                f0 = lo + v[0]
                fr = f0 + TO
                if fr[-1] < n and voiced[fr].mean() > 0.85:
                    c = (rel[fr] - g["midi"]) * 100
                    c[~voiced[fr]] = np.nan
                    if np.nanmax(np.abs(c)) < 150:
                        onset.append(c)
        # fin de phrase : dernière note avant un repos (son réel : la pause
        # est absorbée par la note dans l'alignement → dernière trame voisée)
        if g["k1"] in rest_after and g["dur"] >= 0.45:
            lo, hi = g["a"] + 20, min(n, g["b"] + 60)
            v = np.nonzero(voiced[lo:hi])[0]
            if len(v):
                # fin de la première plage voisée continue
                run_end = lo + v[0]
                while run_end + 1 < hi and voiced[run_end + 1]:
                    run_end += 1
                fr = run_end - TO[::-1]
                if fr[0] >= g["a"] and voiced[fr].mean() > 0.85:
                    c = (rel[fr] - g["midi"]) * 100
                    c[~voiced[fr]] = np.nan
                    if np.nanmax(np.abs(c)) < 150:
                        end.append(c)
    med = lambda L: np.nanmedian(np.array(L), 0).round(3).tolist() if L else None
    return {"trans": {c: {"n": len(v), "p": med(v)} for c, v in trans.items()},
            "onset": {"n": len(onset), "c": med(onset)}, "end": {"n": len(end), "c": med(end)}}


def one(args):
    item, tlp, path = args
    try:
        tl = json.load(open(tlp))
        x = A.decode(path)
        keep = {}
        r = A.analyze_one(item, tl, x, keep)
        if not r.get("ok") or "rel" not in keep:
            return None
        keep["rests"] = tl["rests"]
        out = curves(keep)
        out["choir"] = item.get("choir")
        return out
    except Exception as ex:                       # pièce illisible
        return None


def run_corpus(choir):
    from multiprocessing import Pool
    corpus = json.load(open(os.path.join(DATA, "corpus.json"), encoding="utf-8"))
    base = corpus["base"]
    jobs = []
    for e in corpus["items"]:
        if not e.get("gb_id") or (choir and e["choir"] != choir) or e["choir"] == "?":
            continue
        an = os.path.join(DATA, "analysis", A.key_of(e) + ".json")
        tlp = os.path.join(DATA, "timelines", f"{e['gb_id']}.json")
        if not (os.path.exists(an) and os.path.exists(tlp)) or not json.load(open(an, encoding="utf-8")).get("ok"):
            continue
        out = os.path.join(OUT, A.key_of(e) + ".json")
        if os.path.exists(out):
            continue
        jobs.append((e, tlp, os.path.join(base, e["path"]), out))
    print(f"{len(jobs)} pièces à mesurer", flush=True)
    with Pool(min(8, os.cpu_count() or 4)) as p:
        for k, (r, j) in enumerate(zip(p.imap(one, [j[:3] for j in jobs]), jobs)):
            json.dump(r or {"skip": True}, open(j[3], "w"))
            if k % 25 == 0:
                print(f"  {k + 1}/{len(jobs)}", flush=True)


def aggregate(choir):
    rs = []
    for f in os.listdir(OUT):
        if not f.endswith(".json") or f.startswith("ours_"):
            continue
        r = json.load(open(os.path.join(OUT, f)))
        if r.get("choir") == choir:
            rs.append(r)
    return merge(rs)


def merge(rs):
    agg = {"trans": {}, "onset": None, "end": None, "pieces": len(rs)}
    cls = sorted({c for r in rs for c in r["trans"]})
    for c in cls:
        L = [(r["trans"][c]["p"], r["trans"][c]["n"]) for r in rs if c in r["trans"] and r["trans"][c]["p"]]
        if L:
            agg["trans"][c] = {"n": sum(n for _, n in L), "p": wmed([p for p, _ in L], [n for _, n in L])}
    for key, fld in (("onset", "c"), ("end", "c")):
        L = [(r[key][fld], r[key]["n"]) for r in rs if r[key]["c"]]
        if L:
            agg[key] = {"n": sum(n for _, n in L), "c": wmed([p for p, _ in L], [n for _, n in L])}
    return agg


def wmed(curves, w):
    """médiane pondérée point par point"""
    C = np.array(curves, float); w = np.array(w, float)
    out = []
    for j in range(C.shape[1]):
        v = C[:, j]; m = np.isfinite(v)
        if not m.any():
            out.append(None); continue
        o = np.argsort(v[m]); cw = np.cumsum(w[m][o])
        out.append(round(float(v[m][o][np.searchsorted(cw, cw[-1] / 2)]), 3))
    return out


def features(agg):
    """grandeurs lisibles : glissé 20→80 % (ms), anticipation (part du
    chemin faite 100 ms avant la frontière), dépassement après l'arrivée,
    attaque (écart initial, temps pour se poser à 15 cents), fin (chute sur
    les 200 dernières ms)"""
    f = {}
    for c, d in agg["trans"].items():
        p = np.array([np.nan if v is None else v for v in d["p"]])
        t = T * 10
        def cross(th):
            k = np.nonzero(p >= th)[0]
            return t[k[0]] if len(k) else np.nan
        f[c] = {"n": d["n"], "glide": cross(0.8) - cross(0.2), "mid": cross(0.5),
                "pre100": float(p[T == -10][0]), "over": float(np.nanmax(p[T >= 0]) - 1), "post300": float(p[-1])}
    if agg.get("onset"):
        c = np.array([np.nan if v is None else v for v in agg["onset"]["c"]])
        k = np.nonzero(np.abs(c) <= 15)[0]
        f["onset"] = {"n": agg["onset"]["n"], "start": float(c[0]), "at50ms": float(c[5]), "settle_ms": float(k[0] * 10) if len(k) else np.nan}
    if agg.get("end"):
        c = np.array([np.nan if v is None else v for v in agg["end"]["c"]])
        f["end"] = {"n": agg["end"]["n"], "fall200": float(c[-1] - c[-21]), "last": float(c[-1]), "at400": float(c[0])}
    return f


def show(fa, fb=None, la="corpus", lb="moteur"):
    for c in sorted(fa):
        a = fa[c]; b = fb.get(c) if fb else None
        keys = [k for k in a if k != "n"]
        s = f"{c:15s} n={a['n']:5d}  " + "  ".join(f"{k} {a[k]:6.1f}" for k in keys)
        print(s)
        if b:
            print(f"{'  ' + lb:15s} n={b['n']:5d}  " + "  ".join(f"{k} {b[k]:6.1f}" for k in keys))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", action="store_true")
    ap.add_argument("--choir")
    ap.add_argument("--ours")
    ap.add_argument("--gb", default="3139")
    ap.add_argument("--name", default="ours")
    ap.add_argument("--report")
    ap.add_argument("--vs")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    if a.corpus:
        run_corpus(a.choir)
    if a.ours:
        r = one(({"path": a.ours, "choir": "ours"}, os.path.join(DATA, "timelines", f"{a.gb}.json"), a.ours))
        json.dump(r, open(os.path.join(OUT, f"ours_{a.name}.json"), "w"))
        print(json.dumps(features(merge([r])), indent=0, default=float)[:2000])
    if a.report:
        fa = features(aggregate(a.report))
        fb = features(merge([json.load(open(os.path.join(OUT, f"ours_{a.vs}.json")))])) if a.vs else None
        show(fa, fb)
