"""vocalset_formants.py — formants des voyelles chantées selon la voyelle, le
pupitre et la hauteur : appris sur VocalSet (Wilkins et al. 2018, CC BY 4.0,
20 chanteurs professionnels, voix droite), et reportés sur notre moteur en
BOUCLE FERMÉE (même mesure sur nos rendus à sec, dry-render.mjs).

Mesure (identique pour VocalSet et pour le moteur) :
  1. trames tenues (YIN, hauteur stable) ; amplitude de chaque harmonique
     jusqu'à 4,5 kHz ;
  2. médiane par (chanteur, voyelle, demi-ton) ;
  3. ajustement, par moindres carrés, d'un modèle « source inclinée + 5
     résonances » aux amplitudes des harmoniques → F1, F2, F3.
  Sur une voix aiguë (harmoniques espacés de 400 Hz et plus), F1 ainsi
  mesuré dit où se place l'énergie : c'est l'accord du formant sur la
  fondamentale, ce que le moteur doit reproduire. Le biais de la mesure
  (harmoniques clairsemés, largeurs de bande fixées) est le même des deux
  côtés : seule la différence VocalSet − moteur est reportée.

Modèle, par sexe, voyelle et formant k (log Hz) :
  log Fk = α + β·(c − c_ref) + f(m) [+ écart propre du chanteur]
  c : centre de tessiture du chanteur (pupitre), m : hauteur chantée
  (MIDI), f(m) = γ·x + δ·x², x = (m − m_ref)/10 (tendance lisse). β : écart entre pupitres PROPRE à chaque
  voyelle et formant (V3) ; f : accord à la hauteur (V2) ; α : couleur (V1).

  python tools/learn/vocalset_formants.py --vocalset data/learn/vocalset/VocalSet.zip
  node tools/learn/dry-render.mjs men DIR_H - ; node tools/learn/dry-render.mjs women DIR_F -
  python tools/learn/vocalset_formants.py --ours DIR_H DIR_F
  python tools/learn/vocalset_formants.py --compare [--gain 1]
Sorties : data/learn/vocalset/{formants_vs,formants_ours}.json (mesures) ;
--compare écrit tools/learn/vowel_tables.json et --write-js le recopie dans
le moteur (VOWEL_TUNE de choir-worklet.js) ; imprime l'écart restant.
Boucle : rendu à sec → --ours → --compare --write-js, deux ou trois fois.
Repris (choix vérifié au banc d'essai, cf. ALPHA_PART / TUNE_PARTS) : accord
à la hauteur et écart entre pupitres des hommes ; pas la couleur α.
"""
import argparse, json, os, re, sys, zipfile
import numpy as np
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import analyze as A
from vocalset import decode_bytes, OUR_C

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(A.DATA, "vocalset")
TABLES = os.path.join(HERE, "vowel_tables.json")
SR = 16000
N, NFFT = 1024, 4096
FMAX = 4500
RANGE = {"men": (45, 66), "women": (57, 78)}      # = dry-render.mjs
REF = {"men": 57, "women": 69}                     # hauteur de référence (dominante)
CREF = {"men": 55, "women": 66}                    # centre de pupitre de référence
VOW = "aeiou"
# point de départ de l'ajustement (≈ tables du moteur) et largeurs fixées
INIT = {"men": {"a": [700, 1150, 2600], "e": [440, 1700, 2540], "i": [320, 2100, 2700],
                "o": [560, 900, 2550], "u": [340, 900, 2400]},
        "women": {"a": [880, 1300, 2850], "e": [500, 1950, 2900], "i": [350, 2500, 3050],
                  "o": [630, 1010, 2800], "u": [380, 1000, 2750]}}
BW = [90, 110, 160, 200, 250]
BETA_MAX = {"men": 0.015, "women": 0.0}
# couleur à la hauteur de référence : NON reportée. Vérifié au banc d'essai
# (bench.py, 24 pièces) : la couleur des solistes lyriques (F1 et F2 plus bas)
# assombrit tout le chœur — score 1,86 → 2,03 (F1+F2), 1,99 (F2 seul ou F1 à
# moitié) ; sans elle 1,81. Seuls l'accord à la hauteur (f) et l'écart entre
# pupitres (β) sont repris ; la couleur reste celle du moteur, accordée sur
# Solesmes, et celle de chaque chœur (vowelEq).
ALPHA_PART = [0, 0, 0]
# chœurs de femmes : non reportés. F1 y est tenu au-dessus de la fondamentale
# (f1Min, battements entre voix) et l'accord mesuré n'améliore pas Argentan au
# banc d'essai (1,38 → 1,55) : tables de la 0.25.
TUNE_PARTS = ("men",)
ALPHA_GAIN = 1.0                                  # part de la couleur α reportée (--alpha-gain)
HIGH = {"men": [3300, 3900], "women": [3900, 4700]}


# ------------------------------------------------------------------ mesure
def harmonics(data):
    """[(midi, f0, dB[k])] par trame tenue : amplitude des harmoniques k·f0."""
    x8 = decode_bytes(data, A.SR)
    f0, conf, db = A.yin(x8.astype(np.float32))
    if len(f0) < 10:
        return []
    x = decode_bytes(data, SR)
    midi = 69 + 12 * np.log2(np.maximum(f0, 1) / 440)
    ok = (conf > 0.85) & (db > db.max() - 25) & (f0 > 75) & (f0 < 1100)
    st = np.ones_like(ok)
    for k in (1, 2, 3):
        st[k:] &= np.abs(midi[k:] - midi[:-k]) < 0.3
        st[:-k] &= np.abs(midi[:-k] - midi[k:]) < 0.3
    ok &= st
    hz = np.fft.rfftfreq(NFFT, 1 / SR)
    win = np.hanning(N)
    res = []
    for i in np.nonzero(ok)[0][::2]:                  # une trame sur deux (20 ms)
        c = (i * A.HOP + A.NWIN / 2) / A.SR
        a = int(c * SR) - N // 2
        if a < 0 or a + N > len(x):
            continue
        S = np.abs(np.fft.rfft(x[a:a + N] * win, NFFT)) ** 2 + 1e-14
        f = float(f0[i])
        K = int(FMAX / f)
        amp = []
        for k in range(1, K + 1):
            lo, hi = np.searchsorted(hz, [(k - 0.25) * f, (k + 0.25) * f])
            amp.append(S[lo:hi].max() if hi > lo else 1e-14)
        res.append((float(midi[i]), f, 10 * np.log10(np.array(amp))))
    return res


def bin_harm(fr):
    """médiane par demi-ton : {midi: {f0, db[], n}} (au moins 6 trames)"""
    by = {}
    for m, f, d in fr:
        by.setdefault(int(round(m)), []).append((f, d))
    out = {}
    for m, xs in by.items():
        if len(xs) < 6:
            continue
        f0 = float(np.median([f for f, _ in xs]))
        K = min(len(d) for _, d in xs)
        D = np.stack([d[:K] for _, d in xs])
        out[m] = {"f0": f0, "db": np.median(D, 0), "n": len(xs)}
    return out


# ------------------------------------------------------------- ajustement
def res_db(f, F, B):
    return 10 * np.log10(F ** 4 / ((F * F - f * f) ** 2 + (B * f) ** 2))


def model_db(p, f, g):
    F1, F2, F3 = np.exp(p[:3])
    y = p[3] + p[4] * np.log2(f / 500)
    for F, B in zip((F1, F2, F3, *HIGH[g]), BW):
        y = y + res_db(f, F, B)
    return y


def fit_bin(f0, db, g, v):
    """F1, F2, F3 (Hz) et erreur RMS (dB) : modèle ajusté aux harmoniques"""
    K = len(db)
    f = f0 * np.arange(1, K + 1)
    w = np.clip((db - (db.max() - 45)) / 20, 0.15, 1.0)   # harmoniques faibles : moins de poids
    prior = np.log(INIT[g][v])

    def resid(p):
        r = (model_db(p, f, g) - db) * w
        # a priori faible (±35 %) vers la voyelle attendue, ordre F1 < F2 < F3
        pr = (p[:3] - prior) / 0.35
        o1 = max(0.0, np.log(np.exp(p[0]) + 150) - p[1]) * 30
        o2 = max(0.0, np.log(np.exp(p[1]) + 200) - p[2]) * 30
        return np.concatenate([r, pr, [o1, o2]])

    best = None
    for s1 in (0.8, 1.0, 1.25):
        for s2 in (0.85, 1.0, 1.18):
            F = np.array(INIT[g][v], float) * [s1, s2, 1.0]
            p = np.array([*np.log(F), 0.0, -6.0])
            p[3] = np.median(db - model_db(p, f, g))
            lam = 1e-2
            r = resid(p); c = r @ r
            for _ in range(40):
                J = np.empty((len(r), 5))
                for j in range(5):
                    dp = np.zeros(5); dp[j] = 1e-4
                    J[:, j] = (resid(p + dp) - r) / 1e-4
                H = J.T @ J; gr = J.T @ r
                step = -np.linalg.solve(H + lam * np.diag(np.diag(H) + 1e-9), gr)
                pn = p + step
                pn[:3] = np.clip(pn[:3], np.log(150), np.log(4200))
                rn = resid(pn); cn = rn @ rn
                if cn < c:
                    p, r, c = pn, rn, cn; lam = max(lam / 3, 1e-5)
                    if np.abs(step).max() < 1e-4:
                        break
                else:
                    lam *= 4
                    if lam > 1e4:
                        break
            if best is None or c < best[0]:
                best = (c, p)
    p = best[1]
    err = float(np.sqrt(np.mean(((model_db(p, f, g) - db) * w) ** 2)))
    return [float(x) for x in np.exp(p[:3])], err


def _fit_job(a):
    key, m, f0, db = a
    g, _, v = key.split("|")
    F, e = fit_bin(f0, np.asarray(db), g, v)
    return key, m, {"f0": f0, "F": [round(x, 1) for x in F], "err": round(e, 2)}


def fit_all(bins):
    jobs = [(k, m, d["f0"], list(map(float, d["db"]))) for k, bb in bins.items() for m, d in bb.items()]
    out = {}
    with Pool(min(8, os.cpu_count() or 4)) as p:
        for key, m, r in p.imap_unordered(_fit_job, jobs, chunksize=8):
            r["n"] = bins[key][m]["n"]
            out.setdefault(key, {})[str(m)] = r
    return out


def _vs_one(a):
    zpath, n, key = a
    z = zipfile.ZipFile(zpath)
    return key, harmonics(z.read(n))


def run_vocalset(zpath):
    z = zipfile.ZipFile(zpath)
    pat = re.compile(r"(?:^|/)([fm])(\d+)_(?:arpeggios|scales|long|straight)[^/]*?_([aeiou])\.wav$", re.I)
    sel = []
    for n in z.namelist():
        if "/straight/" not in n or n.startswith("__"):
            continue
        mt = pat.search(n)
        if mt:
            g = "women" if mt.group(1).lower() == "f" else "men"
            sel.append((zpath, n, f"{g}|{mt.group(1).lower()}{int(mt.group(2))}|{mt.group(3).lower()}"))
    print(f"{len(sel)} enregistrements « straight » (voyelles) retenus", flush=True)
    frames = {}
    with Pool(min(8, os.cpu_count() or 4)) as p:
        for k, (key, fr) in enumerate(p.imap_unordered(_vs_one, sel)):
            frames.setdefault(key, []).extend(fr)
            if (k + 1) % 25 == 0:
                print(f"  {k + 1}/{len(sel)}", flush=True)
    bins = {k: bin_harm(fr) for k, fr in frames.items()}
    res = fit_all(bins)
    json.dump(res, open(os.path.join(OUT, "formants_vs.json"), "w"))
    print(f"{sum(len(b) for b in res.values())} cases mesurées → formants_vs.json")


def _ours_one(a):
    d, e = a
    g = e["file"].split("-")[0]
    return f"{g}|s{e['singer']}|{e['vowel']}", harmonics(open(os.path.join(d, e["file"]), "rb").read())


def run_ours(dirs, name="formants_ours"):
    jobs = [(d, e) for d in dirs for e in json.load(open(os.path.join(d, "index.json")))]
    with Pool(min(8, os.cpu_count() or 4)) as p:
        frames = dict(p.map(_ours_one, jobs))
    bins = {k: bin_harm(fr) for k, fr in frames.items()}
    res = fit_all(bins)
    json.dump(res, open(os.path.join(OUT, name + ".json"), "w"))
    print(f"{sum(len(b) for b in res.values())} cases mesurées → {name}.json")


# --------------------------------------------------------------- modèle
def centers(res, g):
    """centre de tessiture : milieu (5e–95e centile) des hauteurs chantées ;
    nos chantres : centre de leur pupitre (OUR_C)"""
    c = {}
    for k, bins in res.items():
        gg, sg, _ = k.split("|")
        if gg != g:
            continue
        if sg.startswith("s"):
            c[sg] = OUR_C[g][int(sg[1:])]
            continue
        c.setdefault(sg, []).extend([int(m)] * int(d["n"]) for m, d in bins.items())
    out = {}
    for sg, v in c.items():
        if isinstance(v, list):
            v = np.concatenate([np.array(x) for x in v])
            out[sg] = float((np.percentile(v, 5) + np.percentile(v, 95)) / 2)
        else:
            out[sg] = float(v)
    return out


def fit_model(res, g, v, k, cen):
    """log Fk = α + β(c − c_ref) + u[chanteur] + γ·x + δ·x², x = (m − REF)/10.
    u : écart propre du chanteur (aléatoire, rétréci vers 0). L'accord à la
    hauteur est une TENDANCE lisse (droite + légère courbure) : demi-ton par
    demi-ton, VocalSet n'a souvent que 1 à 3 chanteurs (gammes, arpèges) et
    une courbe libre fait sauter les formants d'une note à l'autre (0.26 :
    legato cassé)."""
    lo, hi = RANGE[g]
    ms = np.arange(lo, hi + 1)
    singers = sorted({kk.split("|")[1] for kk in res if kk.startswith(g + "|") and kk.endswith("|" + v)})
    rows = []
    for si, sg in enumerate(singers):
        for m, d in res.get(f"{g}|{sg}|{v}", {}).items():
            m = int(m)
            if lo <= m <= hi and d["err"] < 6:
                rows.append((si, m, np.log(d["F"][k]), min(d["n"], 30) ** 0.5 / (1 + d["err"] / 3)))
    if len(rows) < 10:
        return None
    ns = len(singers)
    # inconnues : α, β, γ, δ, u[ns]
    P = 4 + ns
    X = np.zeros((len(rows), P)); y = np.zeros(len(rows)); w = np.zeros(len(rows))
    for r, (si, m, ly, ww) in enumerate(rows):
        x = (m - REF[g]) / 10
        X[r, :4] = [1, cen[singers[si]] - CREF[g], x, x * x]; X[r, 4 + si] = 1
        y[r] = ly; w[r] = ww
    reg = []
    for si in range(ns):                              # u rétréci vers 0
        e = np.zeros(P); e[4 + si] = 1.5; reg.append(e)
    e = np.zeros(P); e[1] = 0.5; reg.append(e)        # β : léger rappel vers 0
    e = np.zeros(P); e[3] = 3.0; reg.append(e)        # courbure : rappel vers 0
    Xa = np.vstack([X * w[:, None]] + reg)
    ya = np.concatenate([y * w, np.zeros(len(reg))])
    sol = np.linalg.lstsq(Xa, ya, rcond=None)[0]
    x = (ms - REF[g]) / 10
    resid = y - X @ sol
    return {"alpha": float(sol[0]), "beta": float(sol[1]), "gd": [float(sol[2]), float(sol[3])],
            "f": [float(v) for v in sol[2] * x + sol[3] * x * x],
            "rms": float(np.sqrt(np.average(resid ** 2, weights=w))), "n": len(rows)}


def models(res):
    out = {}
    for g in ("men", "women"):
        cen = centers(res, g)
        for v in VOW:
            for k in range(3):
                m = fit_model(res, g, v, k, cen)
                if m:
                    out[f"{g}|{v}|{k}"] = m
    return out


def compare(gain):
    vs = models(json.load(open(os.path.join(OUT, "formants_vs.json"))))
    ou = models(json.load(open(os.path.join(OUT, "formants_ours.json"))))
    old = json.load(open(TABLES)) if os.path.exists(TABLES) else {}
    # part de l'écart entre pupitres reportée : F1 et F2 en entier ; F3 à
    # moitié (des solistes lyriques groupent F3 vers le « formant du
    # chanteur », un chœur de moines beaucoup moins)
    PART = [1.0, 1.0, 0.5]
    # accord à la hauteur : F1 et F2 ; F3 reste celui du moteur
    FPART = [1.0, 1.0, 0.0]
    FMAX_K = [0.15, 0.08, 0.0]
    # vers le grave, F1 ne se ferme que de 6 % au plus : les solistes de
    # VocalSet ferment beaucoup « o » dans le grave (−15 %), ce qui rend le
    # « ô » fermé entendu en 0.26 ; le latin chanté garde un o ouvert
    FMIN_K = [0.06, 0.08, 0.0]
    tab = {"source": "VocalSet (CC BY 4.0) — vocalset_formants.py", "range": RANGE, "cref": CREF}
    print(f"{'':10}{'α (écart à la réf., %)':>26}{'β (%/demi-ton de pupitre)':>30}   accord f(m) VocalSet − moteur (%), du grave à l'aigu")
    for g in ("men", "women"):
        lo, hi = RANGE[g]
        if g not in TUNE_PARTS:
            tab[g] = None
        for v in VOW:
            rowA, rowB, curves, gds = [], [], [], []
            for k in range(3):
                key = f"{g}|{v}|{k}"
                a, b = vs.get(key), ou.get(key)
                prev = (old.get(g) or {}).get(v, {})
                pa = prev.get("a", [0, 0, 0])[k]; pb = prev.get("b", [0, 0, 0])[k]
                pf = prev.get("f", [[0] * (hi - lo + 1)] * 3)[k]
                if not a or not b:
                    rowA.append(pa); rowB.append(pb); curves.append(pf); gds.append(prev.get("gd", [[0, 0]] * 3)[k]); continue
                q = gain * PART[k]
                # couleur à la hauteur de référence, centre de référence
                da = (a["alpha"] - b["alpha"]) * q * ALPHA_GAIN
                db_ = (a["beta"] - b["beta"]) * q
                # accord : tendance (γ, δ) VocalSet − moteur, cumulée d'une passe
                # à l'autre ; bornée (F1 ±15 %, F2 ±8 % sur la tessiture)
                pg = prev.get("gd", [[0, 0]] * 3)[k]
                gd = [pg[0] + (a["gd"][0] - b["gd"][0]) * FPART[k] * gain,
                      pg[1] + (a["gd"][1] - b["gd"][1]) * FPART[k] * gain]
                gd = [float(np.clip(gd[0], -0.15, 0.15)), float(np.clip(gd[1], -0.08, 0.08))]
                xs = (np.arange(lo, hi + 1) - REF[g]) / 10
                fcur = np.clip(gd[0] * xs + gd[1] * xs * xs, -FMIN_K[k], FMAX_K[k])
                # couleur : F1 et F2 de VocalSet ; F3 reste celui du moteur (accordé
                # sur Solesmes) — celui des solistes (« formant du chanteur »)
                # éloigne la couleur des chœurs du corpus (vérifié : écart des
                # voyelles aux 5 chœurs d'hommes 2,9 → 2,0 dB sans, 2,9 avec)
                rowA.append(float(np.clip(pa + da, -0.4, 0.4)) if ALPHA_PART[k] else 0.0)
                # écart entre pupitres : les centres des chanteuses de VocalSet
                # sont presque tous les mêmes (66–68) → non mesurable, β = celui
                # du moteur ; hommes (56–66) : borné, nos basses (50) sont hors
                # de l'étendue mesurée
                rowB.append(float(np.clip(pb + db_, -BETA_MAX[g], BETA_MAX[g])))
                curves.append([float(x) for x in fcur]); gds.append(gd)
            if g in TUNE_PARTS:
                tab.setdefault(g, {})[v] = {"a": [round(x, 4) for x in rowA], "b": [round(x, 4) for x in rowB],
                                             "gd": [[round(x, 4) for x in c] for c in gds],
                                             "f": [[round(x, 4) for x in c] for c in curves]}
            fmt = lambda xs: " ".join(f"{100 * (np.exp(x) - 1):+5.1f}" for x in xs)
            dA = [(vs[f"{g}|{v}|{k}"]["alpha"] - ou[f"{g}|{v}|{k}"]["alpha"]) if f"{g}|{v}|{k}" in vs and f"{g}|{v}|{k}" in ou else 0 for k in range(3)]
            dB = [(vs[f"{g}|{v}|{k}"]["beta"] - ou[f"{g}|{v}|{k}"]["beta"]) if f"{g}|{v}|{k}" in vs and f"{g}|{v}|{k}" in ou else 0 for k in range(3)]
            print(f"{g:<6}{v:<4}{fmt(dA):>26}{fmt(dB):>30}")
            for k in range(3):
                key = f"{g}|{v}|{k}"
                if key in vs and key in ou:
                    d = np.array(vs[key]["f"]) - np.array(ou[key]["f"])
                    print(f"{'':10}F{k + 1}  " + " ".join(f"{100 * d[j]:+4.0f}" for j in range(0, len(d), 3)))
    # absolu VocalSet à la référence (pour le journal)
    print("\nformants VocalSet à la hauteur de référence (Hz), pupitre de référence :")
    for g in ("men", "women"):
        print(" ", g, {v: [round(float(np.exp(vs[f'{g}|{v}|{k}']['alpha']))) for k in range(3) if f'{g}|{v}|{k}' in vs] for v in VOW})
        print("  moteur", {v: [round(float(np.exp(ou[f'{g}|{v}|{k}']['alpha']))) for k in range(3) if f'{g}|{v}|{k}' in ou] for v in VOW})
    json.dump(tab, open(TABLES, "w", encoding="utf-8"), indent=1)
    print(f"→ {os.path.relpath(TABLES)}")


WORKLET = os.path.join(A.ROOT, "js", "voice", "choir-worklet.js")


def write_js():
    """recopie vowel_tables.json dans choir-worklet.js (VOWEL_TUNE)"""
    t = json.load(open(TABLES, encoding="utf-8"))
    lines = ["// VOWEL_TUNE:BEGIN",
             f"const VT_RANGE = {{ men: {t['range']['men']}, women: {t['range']['women']} }};",
             f"const VT_CREF = {{ men: {t['cref']['men']}, women: {t['cref']['women']} }};",
             "const VOWEL_TUNE = {"]
    for gi, g in enumerate(("men", "women")):
        if not t.get(g):
            lines.append(f"  {g}: null" + ("," if gi == 0 else ""))
            continue
        lines.append(f"  {g}: {{")
        for vi, v in enumerate(VOW):
            d = t[g][v]
            f = ", ".join("[" + ", ".join(f"{x:g}" for x in c) + "]" for c in d["f"])
            a = ", ".join(f"{x:g}" for x in d["a"]); b = ", ".join(f"{x:g}" for x in d["b"])
            lines.append(f"    {v}: {{ a: [{a}], b: [{b}],")
            lines.append(f"      f: [{f}] }}" + ("," if vi < 4 else ""))
        lines.append("  }" + ("," if gi == 0 else ""))
    lines += ["};", "// VOWEL_TUNE:END"]
    src = open(WORKLET, encoding="utf-8").read()
    a = src.index("// VOWEL_TUNE:BEGIN"); b = src.index("// VOWEL_TUNE:END") + len("// VOWEL_TUNE:END")
    open(WORKLET, "w", encoding="utf-8", newline="\n").write(src[:a] + "\n".join(lines) + src[b:])
    print("VOWEL_TUNE → choir-worklet.js")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vocalset"); ap.add_argument("--ours", nargs="+")
    ap.add_argument("--compare", action="store_true"); ap.add_argument("--gain", type=float, default=1.0)
    ap.add_argument("--name", default="formants_ours")
    ap.add_argument("--alpha-gain", type=float, default=1.0)
    ap.add_argument("--write-js", action="store_true")
    a = ap.parse_args()
    global ALPHA_GAIN
    ALPHA_GAIN = a.alpha_gain
    if a.vocalset:
        run_vocalset(a.vocalset)
    if a.ours:
        run_ours(a.ours, a.name)
    if a.compare:
        compare(a.gain)
    if a.write_js:
        write_js()


if __name__ == "__main__":
    main()
