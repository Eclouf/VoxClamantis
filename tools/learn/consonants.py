"""consonants.py — spectre des consonnes du latin, appris sur des lectures
LibriVox (domaine public ; De Imitatione Christi lu par bedwere), comparé à
notre moteur et ajusté (table NOISE de choir-worklet.js).

Sans alignement phonème par phonème : on repère dans le signal
  - les FRICATIVES : trames sourdes à bruit aigu dominant, ≥ 30 ms ; classées
    par la position de leur pic spectral (s > 3,5 kHz ; ch 2,2–3,5 kHz à pic
    marqué ; f : spectre plat et faible) ;
  - les EXPLOSIONS (p, t, k) : remontée brusque après une tenue silencieuse
    de 40 ms au moins ; spectre des 6 premières ms, classé par sa forme
    (labiale : diffuse et grave ; alvéolaire : montante, aiguë ; vélaire :
    pic compact au milieu) ;
  - les RESPIRATIONS : bruit faible et sourd de 150–900 ms entre deux phrases.
Seule la FORME des spectres est reprise (parole et chant n'ont pas les mêmes
niveaux de consonnes) : position et largeur des bandes de bruit.

  python tools/learn/consonants.py --real data/learn/librivox/*.mp3
  python tools/learn/consonants.py --ours DIR      (rendus de consonant-render.mjs)
  python tools/learn/consonants.py --fit           → nouvelle table NOISE
"""
import argparse, glob, json, os, subprocess, sys
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import analyze as A

SR = 44100
N, HOP = 1024, 441
EDGES = 500 * 2 ** (np.arange(0, 27) / 6)          # 1/6 d'octave, 0,5–~11 kHz
CEN = np.sqrt(EDGES[:-1] * EDGES[1:])
OUT = os.path.join(os.path.dirname(__file__), "../../data/learn/librivox")
hz = np.fft.rfftfreq(N, 1 / SR)
BIN = [(hz >= a) & (hz < b) for a, b in zip(EDGES[:-1], EDGES[1:])]


def decode(path, sr=SR):
    r = subprocess.run(["ffmpeg", "-v", "quiet", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                       capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32).astype(np.float64)


def bands(P):
    return np.array([P[..., m].mean(-1) for m in BIN]).T


def shape(P):
    """forme spectrale en dB, normalisée à son maximum (lissée sur 3 bandes)"""
    d = 10 * np.log10(P + 1e-14)
    d = np.convolve(np.pad(d, 1, mode="edge"), [0.25, 0.5, 0.25], "valid")
    return d - d.max()


def classify_fric(sh):
    k = int(np.argmax(sh))
    prom = sh.max() - np.median(sh)
    f = CEN[k]
    # frontière mesurée sur la lecture : deux groupes de pics, 2,7–3,4 kHz
    # (ch : sci, ce, ci — signe de la prononciation ecclésiastique) et
    # 3,7–6 kHz (s), séparés par un creux vers 3,4 kHz
    if f >= 3500 and prom >= 5:
        return "s"
    if 2200 <= f < 3500 and prom >= 7:
        return "S"
    if prom < 6:
        return "f"
    return None


def classify_burst(sh):
    k = int(np.argmax(sh))
    f = CEN[k]
    lo = sh[CEN < 1500].mean(); mid = sh[(CEN >= 1500) & (CEN < 3500)].mean(); hi = sh[CEN >= 3500].mean()
    if hi > mid + 2 and f >= 3500:
        return "alv"
    if mid >= max(lo, hi) - 1 and 1300 <= f < 3500 and sh.max() - np.median(sh) >= 6:
        return "vel"
    if lo >= mid - 1 and lo >= hi:
        return "lab"
    return None


def events(x, windows=None):
    """fricatives, explosions et respirations repérées dans x.
    windows : [(a, b, étiquette)] — rendus du moteur : on ne garde que les
    événements dans ces fenêtres, avec leur étiquette connue."""
    nfr = (len(x) - N) // HOP
    idx = np.arange(nfr)[:, None] * HOP + np.arange(N)[None, :]
    P = np.empty((nfr, len(hz)))
    win = np.hanning(N)
    for b0 in range(0, nfr, 3000):
        P[b0:b0 + 3000] = np.abs(np.fft.rfft(x[idx[b0:b0 + 3000]] * win, axis=1)) ** 2
    lev = 10 * np.log10(P[:, (hz > 80) & (hz < 11000)].sum(1) + 1e-14)
    lf = P[:, (hz > 100) & (hz < 1000)].sum(1) + 1e-14
    hf = P[:, (hz > 2500) & (hz < 11000)].sum(1) + 1e-14
    x8 = decode_from(x, 8000)
    _, conf, _ = A.yin(x8.astype(np.float32))
    conf = np.interp(np.arange(nfr), np.arange(len(conf)), conf)
    floor = np.percentile(lev, 5)
    voiced = (conf > 0.75) & (lev > floor + 20)
    # niveau des voyelles voisines : maximum glissant des trames voisées (±300 ms)
    vl = np.where(voiced, lev, -200)
    vmax = np.array([vl[max(0, i - 30):i + 31].max() for i in range(nfr)])
    fric = (~voiced) & (10 * np.log10(hf / lf) > 3) & (lev > floor + 12) & (lev > vmax - 45)
    out = []

    def label(t0, t1):
        if windows is None:
            return True
        for a, b, lab in windows:
            if t0 >= a - 0.06 and t1 <= b + 0.06:      # minutage propre du chantre (±45 ms)
                return lab
        return None

    # fricatives
    i = 0
    while i < nfr:
        if not fric[i]:
            i += 1; continue
        j = i
        while j < nfr and fric[j]:
            j += 1
        if j - i >= 3:
            core = P[i + (j - i) // 4: j - (j - i) // 4 or j]
            sh = shape(bands(core.mean(0)[None, :])[0])
            t0, t1 = i * HOP / SR, j * HOP / SR
            lab = label(t0, t1)
            if lab:
                out.append({"k": "fric", "t": t0, "dur": t1 - t0, "rel": float(lev[i:j].mean() - vmax[i]),
                            "cls": lab if windows else classify_fric(sh), "sh": sh.round(2).tolist()})
        i = j
    # explosions : ≥ 40 ms à 30 dB sous les voyelles, puis remontée ≥ 20 dB en 20 ms
    quiet = lev < vmax - 30
    for i in range(4, nfr - 3):
        if quiet[i - 4:i].all() and lev[i + 1] - lev[i - 1] > 20 and lev[i + 1] > vmax[i] - 35:
            # instant précis de la remontée (enveloppe 1 ms)
            a = (i - 1) * HOP
            seg = x[a:a + 3 * HOP]
            e = np.convolve(seg ** 2, np.ones(44) / 44, "same")
            k0 = a + int(np.argmax(e > 0.1 * e.max()))
            b = x[k0:k0 + 256]
            if len(b) < 256:
                continue
            # vraie explosion : bruit apériodique (un début de voyelle après un
            # silence est périodique dès les premières millisecondes)
            q = x[k0:k0 + 660]
            q = q - q.mean()
            best = 0.0
            for lag in range(110, 400, 2):            # 2,5–9 ms : corrélation normalisée
                u, v = q[:-lag], q[lag:]
                den = np.sqrt((u @ u) * (v @ v))
                if den > 0:
                    best = max(best, (u @ v) / den)
            if best > 0.5:
                continue
            Pb = np.abs(np.fft.rfft(b * np.hanning(256), N)) ** 2
            sh = shape(bands(Pb[None, :])[0])
            t0 = k0 / SR
            lab = label(t0 - 0.05, t0)
            if lab:
                out.append({"k": "burst", "t": t0, "cls": lab if windows else classify_burst(sh), "sh": sh.round(2).tolist()})
    # respirations : 150–900 ms sourdes et faibles, entourées de silence ou de parole
    br = (~voiced) & (lev > floor + 6) & (lev < vmax - 25) & (10 * np.log10(hf / lf) > -6)
    i = 0
    while i < nfr:
        if not br[i]:
            i += 1; continue
        j = i
        while j < nfr and br[j]:
            j += 1
        if 15 <= j - i <= 90:
            sh = shape(bands(P[i:j].mean(0)[None, :])[0])
            t0, t1 = i * HOP / SR, j * HOP / SR
            lab = label(t0, t1)
            if lab:
                out.append({"k": "breath", "t": t0, "dur": t1 - t0, "cls": "breath" if not windows else lab, "sh": sh.round(2).tolist()})
        i = j
    return out


def decode_from(x, sr):
    r = subprocess.run(["ffmpeg", "-v", "quiet", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
                        "-ar", str(sr), "-f", "f32le", "-"], input=x.astype(np.float32).tobytes(), capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32).astype(np.float64)


def summarize(ev):
    res = {}
    for cls in ("s", "S", "f", "alv", "vel", "lab", "breath"):
        kind = "breath" if cls == "breath" else "burst" if cls in ("alv", "vel", "lab") else "fric"
        e = [v for v in ev if v["cls"] == cls and v["k"] == kind]
        if not e:
            continue
        sh = np.median(np.array([v["sh"] for v in e]), 0)
        res[cls] = {"n": len(e), "shape": (sh - sh.max()).round(2).tolist(),
                    "dur": float(np.median([v["dur"] for v in e])) if "dur" in e[0] else None,
                    "rel": float(np.median([v["rel"] for v in e])) if "rel" in e[0] else None}
    return res


def show(res, title):
    print(f"\n== {title}")
    print("bande (kHz)  " + " ".join(f"{c / 1000:4.1f}" for c in CEN[::2]))
    for cls, r in res.items():
        print(f"{cls:6s} n={r['n']:4d} " + " ".join(f"{v:4.0f}" for v in r["shape"][::2])
              + (f"   durée {1000 * r['dur']:.0f} ms" if r["dur"] else "") + (f"  niveau {r['rel']:.0f} dB" if r["rel"] else ""))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--real", nargs="+")
    ap.add_argument("--ours")
    ap.add_argument("--fit", action="store_true")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    if a.real:
        ev = []
        for f in a.real:
            e = events(decode(f))
            print(f"{os.path.basename(f)}: {len(e)} événements", flush=True)
            ev += e
        res = summarize(ev)
        json.dump(res, open(os.path.join(OUT, "real_consonants.json"), "w"))
        show(res, "lecture LibriVox")
    if a.ours:
        idx = json.load(open(os.path.join(a.ours, "index.json")))
        ev = []
        for it in idx:
            ev += events(decode(os.path.join(a.ours, it["file"])), [tuple(w) for w in it["windows"]])
        res = summarize(ev)
        json.dump(res, open(os.path.join(OUT, "ours_consonants.json"), "w"))
        show(res, "moteur")


# ------------------------------------------------------------ ajustement
def noise_table():
    """table NOISE actuelle, lue dans choir-worklet.js"""
    import re
    src = open(os.path.join(os.path.dirname(__file__), "../../js/voice/choir-worklet.js"), encoding="utf-8").read()
    block = src[src.index("const NOISE = {"):src.index("};", src.index("const NOISE = {"))]
    T = {}
    for m in re.finditer(r"(\w+):\s*\{ b1: \[([^\]]+)\], b2: \[([^\]]+)\], hp: ([\d.]+), g: ([\d.]+) \}", block):
        T[m.group(1)] = {"b1": [float(v) for v in m.group(2).split(",")], "b2": [float(v) for v in m.group(3).split(",")],
                         "hp": float(m.group(4)), "g": float(m.group(5))}
    return T


def response(n, f=hz, sr=48000):
    """puissance du bruit d'articulation du moteur (bruit blanc → deux
    passe-bande à gain unité au pic + différence première), cf. synth()"""
    z = np.exp(-1j * 2 * np.pi * f / sr)

    def bp(F, BW):
        w = 2 * np.pi * min(F, sr * 0.45) / sr
        q = max(0.3, F / BW)
        al = np.sin(w) / (2 * q)
        return (al * (1 - z ** 2)) / ((1 + al) - 2 * np.cos(w) * z + (1 - al) * z ** 2)
    H = n["b1"][2] * bp(n["b1"][0], n["b1"][1]) + n["b2"][2] * bp(n["b2"][0], n["b2"][1]) + 0.5 * n["hp"] * (1 - z)
    return np.abs(n["g"] * H) ** 2


def nelder_mead(fun, x0, step, iters=600):
    n = len(x0)
    S = [np.array(x0, float)] + [np.array(x0, float) + np.eye(n)[i] * step[i] for i in range(n)]
    F = [fun(x) for x in S]
    for _ in range(iters):
        o = np.argsort(F); S = [S[i] for i in o]; F = [F[i] for i in o]
        c = np.mean(S[:-1], 0)
        xr = c + (c - S[-1]); fr = fun(xr)
        if fr < F[0]:
            xe = c + 2 * (c - S[-1]); fe = fun(xe)
            S[-1], F[-1] = (xe, fe) if fe < fr else (xr, fr)
        elif fr < F[-2]:
            S[-1], F[-1] = xr, fr
        else:
            xc = c + 0.5 * (S[-1] - c); fc = fun(xc)
            if fc < F[-1]:
                S[-1], F[-1] = xc, fc
            else:
                S = [S[0]] + [S[0] + 0.5 * (s - S[0]) for s in S[1:]]
                F = [F[0]] + [fun(s) for s in S[1:]]
    i = int(np.argmin(F))
    return S[i], F[i]


def fit():
    real = json.load(open(os.path.join(OUT, "real_consonants.json")))
    ours = {g: json.load(open(os.path.join(OUT, f"ours_{g}.json"))) for g in ("men", "women")}
    T = noise_table()
    new = {}
    for cls in ("s", "S", "f", "breath"):
        n0 = T[cls]
        r = np.array(real[cls]["shape"])
        # écart dû à la mesure (voix qui bave dans la consonne, fenêtrage) :
        # mesuré − calculé, moyenne des deux pupitres
        calc0 = shape(bands(response(n0)[None, :])[0])
        bias = np.mean([np.array(ours[g][cls]["shape"]) - calc0 for g in ours], 0)
        lo = 1200 if cls != "breath" else 500
        m = CEN >= lo
        P0 = response(n0)[(hz > 500) & (hz < 11000)].sum()

        def unpack(x):
            return {"b1": [float(np.exp(x[0])), float(np.exp(x[1])), 1.0], "b2": [float(np.exp(x[2])), float(np.exp(x[3])), float(np.exp(x[4]))],
                    "hp": float(np.exp(x[5])), "g": 1.0}

        def cost(x):
            nn = unpack(x)
            # bandes de bruit larges (Q ≤ 3) : une résonance étroite donnerait un
            # sifflement sur une note, pas un bruit de consonne
            if not (800 < nn["b1"][0] < 10000 and 800 < nn["b2"][0] < 10000 and nn["b1"][0] / 3 < nn["b1"][1] < 8000
                    and nn["b2"][0] / 3 < nn["b2"][1] < 8000 and nn["b2"][2] < 3):
                return 1e9
            d = shape(bands(response(nn)[None, :])[0]) + bias
            d -= d[m].max()
            rr = r - r[m].max()
            return float(np.mean((d[m] - rr[m]) ** 2)) + 0.02 * (x[4] ** 2 + x[5] ** 2)
        x0 = [np.log(n0["b1"][0]), np.log(n0["b1"][1]), np.log(n0["b2"][0]), np.log(n0["b2"][1]),
              np.log(max(n0["b2"][2], 1e-3) / n0["b1"][2]), np.log(max(n0["hp"], 1e-3) / n0["b1"][2])]
        best = None
        for rep in range(6):
            xs = np.array(x0) + (np.random.default_rng(rep).normal(0, 0.3, 6) if rep else 0)
            x, c = nelder_mead(cost, xs, [0.2] * 6)
            if best is None or c < best[1]:
                best = (x, c)
        nn = unpack(best[0])
        nn["hp"] = nn["hp"] if nn["hp"] > 0.01 else 0
        # même puissance totale que l'ancien réglage (niveaux réglés à l'oreille)
        nn["g"] = float(np.sqrt(P0 / response(nn)[(hz > 500) & (hz < 11000)].sum()))
        new[cls] = nn
        print(f"{cls:6s} écart de forme {np.sqrt(cost(x0)):.1f} → {np.sqrt(best[1]):.1f} dB   "
              f"b1 {nn['b1'][0]:.0f}/{nn['b1'][1]:.0f}  b2 {nn['b2'][0]:.0f}/{nn['b2'][1]:.0f}×{nn['b2'][2]:.2f}  hp {nn['hp']:.2f}  g {nn['g']:.2f}")
    json.dump(new, open(os.path.join(os.path.dirname(__file__), "noise_fit.json"), "w"), indent=1)
    return new


if __name__ == "__main__" and "--fit" in sys.argv:
    fit()
