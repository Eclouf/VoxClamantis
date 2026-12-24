"""tempo_context.py — tempo et lié des passages syllabiques et des versets,
appris sur le corpus (hauteur du chœur entier alignée sur la partition par
analyze.py ; notes marquées par tempo-context.mjs avec la détection du
moteur) :

  - TEMPO : durée réelle de chaque groupe de notes rapportée à sa durée dans
    notre timeline neutre (sans l'accélération syllabique / verset), puis à
    la médiane de la pièce ; hors des 3 dernières notes avant une barre et
    de la 1re après. On compare, dans une même pièce :
      syllabique / non syllabique (hors versets, et dans les versets),
      verset / répons (notes non syllabiques, puis toutes) ;
  - LIÉ : creux de niveau (dB) à l'attaque d'une syllabe — entre deux mots
    d'un passage syllabique contre entre deux mots ailleurs.

Seules des statistiques par pièce sont gardées.

  python tools/learn/tempo_context.py --corpus [--choir "Dom Gajard"]
  python tools/learn/tempo_context.py --report ["Dom Gajard"]
"""
import argparse, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import analyze as A

DATA = os.path.join(os.path.dirname(__file__), "../../data/learn")
CTX = os.path.join(DATA, "tempo_ctx")
OUT = os.path.join(DATA, "tempo_ctx_res")


def measure(k, ctx, rests):
    groups, nt, db, voiced, occ = k["groups"], k["nt"], k["db"], k["voiced"], k["occ"]
    syl, verse, skip = ctx["syl"], ctx["verse"], ctx["skip"]
    starts = np.array([q[0] for q in nt])
    rest_after = set()
    for r in rests:
        j = int(np.searchsorted(starts, r[0] + r[1] - 1e-6))
        if 0 < j <= len(nt):
            rest_after.add(j - 1)
    near = set()
    for j in rest_after:
        near.update((j - 2, j - 1, j, j + 1))
    near.add(len(nt) - 1); near.add(len(nt) - 2); near.add(len(nt) - 3); near.add(0)
    ok = [g for g in groups if g["beats"] > 0.3 and 0.06 < g["dur"] < 6
          and not any(i in near or skip[i] for i in range(g["k0"], g["k1"] + 1))]
    if len(ok) < 15:
        return None
    S = float(np.median([g["dur"] / g["beats"] for g in ok]))
    L = {}
    for g in ok:
        ks = range(g["k0"], g["k1"] + 1)
        s = [syl[i] for i in ks]; v = [verse[i] for i in ks]
        if min(s) != max(s) or min(v) != max(v):
            continue                                  # groupe à cheval : écarté
        key = ("v" if v[0] else "r") + ("syl" if s[0] else "non")
        L.setdefault(key, []).append(float(np.log(g["dur"] / g["beats"] / S)))
    tempo = {c: {"n": len(x), "m": round(float(np.median(x)), 4)} for c, x in L.items()}

    # lié : creux de niveau à l'attaque des syllabes (début de la note dans
    # l'alignement, fenêtre ±100 ms : la consonne peut tomber un peu à côté)
    first = {}
    for (j, a, b) in occ:
        first.setdefault(j, (a, b))
    dips = {}
    n = len(db)
    for j in range(1, len(nt)):
        if not nt[j][10] or j - 1 in rest_after or skip[j] or j not in first or j - 1 not in first:
            continue
        a = first[j][0]
        if a < 30 or a + 30 >= n:
            continue
        pre = np.arange(a - 30, a - 10); post = np.arange(a + 10, a + 30)
        pre = pre[voiced[pre]]; post = post[voiced[post]]
        if len(pre) < 8 or len(post) < 8:
            continue
        ref = min(float(np.median(db[pre])), float(np.median(db[post])))
        dip = ref - float(db[a - 10:a + 10].min())
        same_word = nt[j][4] == nt[j - 1][4] and nt[j][4] >= 0
        ctxs = "syl" if syl[j] and syl[j - 1] else ("non" if not syl[j] and not syl[j - 1] else None)
        if ctxs is None:
            continue
        dips.setdefault(ctxs + ("_in" if same_word else "_word"), []).append(dip)
    legato = {c: {"n": len(x), "m": round(float(np.median(x)), 2)} for c, x in dips.items()}
    return {"tempo": tempo, "legato": legato, "spb": round(S, 4)}


def one(args):
    item, tlp, ctxp, path = args
    try:
        tl = json.load(open(tlp)); ctx = json.load(open(ctxp))
        if ctx["n"] != len(tl["notes"]):
            return None
        x = A.decode(path)
        keep = {}
        r = A.analyze_one(item, tl, x, keep)
        if not r.get("ok") or "occ" not in keep:
            return None
        out = measure(keep, ctx, tl["rests"])
        if out:
            out.update(choir=item.get("choir"), usage=item.get("usage"), gb_id=item.get("gb_id"))
        return out
    except Exception:                               # pièce illisible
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
        ctxp = os.path.join(CTX, f"{e['gb_id']}.json")
        if not (os.path.exists(an) and os.path.exists(tlp) and os.path.exists(ctxp)):
            continue
        if not json.load(open(an, encoding="utf-8")).get("ok"):
            continue
        out = os.path.join(OUT, A.key_of(e) + ".json")
        if os.path.exists(out):
            continue
        jobs.append((e, tlp, ctxp, os.path.join(base, e["path"]), out))
    os.makedirs(OUT, exist_ok=True)
    print(f"{len(jobs)} pièces à mesurer", flush=True)
    with Pool(8) as p:
        for i, res in enumerate(p.imap(one, [j[:4] for j in jobs])):
            json.dump(res or {"none": True}, open(jobs[i][4], "w"))
            if (i + 1) % 25 == 0:
                print(f"  {i + 1}/{len(jobs)}", flush=True)


def wmed(v, w):
    o = np.argsort(v); v = np.asarray(v)[o]; w = np.asarray(w, float)[o]
    c = np.cumsum(w)
    return float(v[np.searchsorted(c, c[-1] / 2)])


def aggregate(choir=None):
    """Rapports par chœur : médiane pondérée, sur les pièces, de l'écart
    (log) entre deux classes d'une même pièce."""
    R = []
    for f in os.listdir(OUT) if os.path.isdir(OUT) else []:
        d = json.load(open(os.path.join(OUT, f)))
        if d.get("none") or (choir and d.get("choir") != choir):
            continue
        R.append(d)

    def pair(a, b, src="tempo", nmin=5, log=True):
        v, w = [], []
        for d in R:
            x, y = d[src].get(a), d[src].get(b)
            if x and y and x["n"] >= nmin and y["n"] >= nmin:
                v.append(x["m"] - y["m"]); w.append(min(x["n"], y["n"]))
        if len(v) < 5:
            return None
        m = wmed(v, w)
        # dispersion entre pièces (MAD) → incertitude de la médiane
        mad = 1.4826 * float(np.median(np.abs(np.array(v) - m)))
        return {"pieces": len(v), "ratio" if log else "diff": round(float(np.exp(m)) if log else m, 3),
                "pm": round(mad / np.sqrt(len(v)), 3)}

    # verset contre répons : toutes notes (syllabiques ou non) regroupées
    for d in R:
        t = d["tempo"]
        for side in ("v", "r"):
            parts = [t[c] for c in (side + "syl", side + "non") if c in t]
            if parts:
                n = sum(p["n"] for p in parts)
                t[side + "all"] = {"n": n, "m": sum(p["m"] * p["n"] for p in parts) / n}
    return {
        "pieces": len(R),
        "syllabic": pair("rsyl", "rnon"),             # hors versets
        "syllabicInVerse": pair("vsyl", "vnon"),
        "verse": pair("vnon", "rnon"),                 # à nature égale (non syllabique)
        "verseAll": pair("vall", "rall", nmin=8),
        "legatoWord": pair("syl_word", "non_word", src="legato", log=False),   # dB (creux)
        "legatoIn": pair("syl_in", "non_in", src="legato", log=False),
    }


def show(choir):
    a = aggregate(choir)
    print(f"{choir or 'tous les chœurs'} : {a['pieces']} pièces")
    lab = {"syllabic": "syllabique / non syllabique (répons)", "syllabicInVerse": "syllabique / non syllabique (versets)",
           "verse": "verset / répons (notes non syllabiques)", "verseAll": "verset / répons (toutes notes)",
           "legatoWord": "creux entre mots : syllabique − ailleurs (dB)", "legatoIn": "creux dans le mot : syllabique − ailleurs (dB)"}
    for k, t in lab.items():
        v = a[k]
        if not v:
            print(f"  {t:48s} —")
        else:
            val = v.get("ratio", v.get("diff"))
            print(f"  {t:48s} {val:6.3f} ± {v['pm']:.3f}  ({v['pieces']} pièces)")
    return a


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", action="store_true"); ap.add_argument("--choir")
    ap.add_argument("--report", nargs="?", const="")
    a = ap.parse_args()
    if a.corpus:
        run_corpus(a.choir)
    if a.report is not None:
        if a.report:
            show(a.report)
        else:
            show(None)
            for c in sorted({json.load(open(os.path.join(OUT, f))).get("choir") for f in os.listdir(OUT)} - {None}):
                show(c)
