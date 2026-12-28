"""csd_consonants.py — consonnes CHANTÉES, mesurées sur « Locus iste »
(Choral Singing Dataset, Bruckner, en latin : 16 chanteurs, chacun avec son
micro, sans réverbération ; CC BY-NC 4.0, seules des mesures sont gardées)
et sur des rendus à sec du moteur (tools/learn/csd-render.mjs), avec le
MÊME détecteur.

Le jeu n'a pas d'annotation de phonèmes : on ne cherche donc pas quelle
consonne est chantée, mais sa CLASSE, que le signal dit seul :
  - SIB  : sifflante (s, x = ks, sc…) : sourde, bruit aigu dominant ;
  - STOP : occlusive sourde (p, t, k, c) : tenue presque muette puis
           explosion (durée de tenue, explosion, VOT) ;
  - VDIP : consonne voisée (m, n, l, r, d, b, g…) : la voix continue mais
           creuse (durée et profondeur du creux) ; brève (< 45 ms) : r battu ;
  - UNV  : autre passage sourd (f, h, souffle).
Le détecteur est validé sur le moteur, où la vérité est connue (liste des
segments du plan vocal) : matrice de confusion et durées détectées.

  python tools/learn/csd_consonants.py --csd data/learn/csd/LI
  python tools/learn/csd_consonants.py --ours DIR      (sorties csd-render.mjs)
  python tools/learn/csd_consonants.py --compare       → tableau CSD / moteur
"""
import argparse, glob, json, os, sys, wave
import numpy as np

SR = 44100
HOP = 0.005
N = 1024
OUT = os.path.join(os.path.dirname(__file__), "../../data/learn/csd")
MAX_EVT = 0.35          # au-delà : silence, respiration ou pause, pas une consonne
VOWEL_MIN = 0.05        # noyaux voisés de part et d'autre (s)
VOWEL_DB = 6.0          # trame de voyelle : à moins de 6 dB du niveau local
DIP_DB = 6.0            # creux minimal d'une consonne voisée
SIL_DB = 22.0           # tenue muette d'une occlusive
CONS = set("pbtdkgfvszSJmnlrRjw") | {"tS", "dZ", "ts", "dz"}
CLASS_OF = {"s": "SIB", "S": "SIB", "z": "SIB", "ts": "SIB", "tS": "SIB", "dz": "SIB", "dZ": "SIB",
            "p": "STOP", "t": "STOP", "k": "STOP",
            "b": "VDIP", "d": "VDIP", "g": "VDIP", "m": "VDIP", "n": "VDIP", "J": "VDIP",
            "l": "VDIP", "r": "VDIP", "R": "VDIP", "v": "VDIP", "j": "VDIP", "w": "VDIP", "f": "UNV"}


def read_wav(path):
    w = wave.open(path)
    sw, nc, n = w.getsampwidth(), w.getnchannels(), w.getnframes()
    raw = w.readframes(n)
    if sw == 4:
        try:
            x = np.frombuffer(raw, np.float32).astype(np.float64)
            if not np.isfinite(x).all() or np.abs(x).max() > 50:
                raise ValueError
        except ValueError:
            x = np.frombuffer(raw, np.int32) / 2 ** 31
    else:
        x = np.frombuffer(raw, np.int16) / 32768
    return x.reshape(-1, nc).mean(1), w.getframerate()


_w = np.abs(np.fft.rfft(np.hanning(N), 2 * N)) ** 2
WAC = np.maximum(np.fft.irfft(_w, 2 * N)[:N] / np.fft.irfft(_w, 2 * N)[0], 0.05)


def features(x, sr):
    """trames de 5 ms : énergie (dB), part > 3,5 kHz (dB), centroïde, voisement."""
    H = int(sr * HOP)
    nfr = len(x) // H
    xp = np.pad(x, (N // 2, N))
    fr = np.lib.stride_tricks.sliding_window_view(xp, N)[::H][:nfr] * np.hanning(N)
    S = np.abs(np.fft.rfft(fr, 2 * N)) ** 2
    hz = np.fft.rfftfreq(2 * N, 1 / sr)
    # bruit de fond de la prise (souffle, autres chanteurs lointains) :
    # spectre des 5 % de trames les plus faibles, soustrait
    e = S.sum(1)
    floor = np.median(S[e <= np.percentile(e, 5)], 0)
    S = np.maximum(S - 1.5 * floor, 1e-3 * floor + 1e-14)
    # bande 60 Hz–8 kHz : les prises du CSD portent un fort bruit > 10 kHz
    band = (hz > 60) & (hz < 8000)
    tot = 10 * np.log10(S[:, band].sum(1) + 1e-12)
    hf = 10 * np.log10(S[:, (hz > 3500) & (hz < 8000)].sum(1) + 1e-12) - tot
    cen = (S[:, band] * hz[band]).sum(1) / (S[:, band].sum(1) + 1e-12)
    # voisement : pic d'autocorrélation normalisée entre 70 et 700 Hz,
    # sur le signal passe-bas (< 1,5 kHz) pour ne pas voir le bruit
    Sl = S * (hz < 1500)
    ac = np.fft.irfft(Sl, 2 * N)[:, :N]
    ac /= ac[:, :1] + 1e-12
    ac /= WAC          # corrigé de l'autocorrélation de la fenêtre (Boersma)
    lo, hi = int(sr / 700), int(sr / 70)
    vstr = ac[:, lo:hi].max(1)
    return tot, hf, cen, vstr


def events(x, sr, f0=None):
    """passages consonantiques entre deux noyaux voisés."""
    tot, hf, cen, vstr = features(x, sr)
    n = len(tot)
    k1 = int(1 / HOP)
    # premier passage : niveau des trames franchement voisées, puis voisement
    # relatif à ce niveau local (une nasale chantée est 10–20 dB sous la
    # voyelle, mais reste voisée)
    v0 = np.where(vstr > 0.6, tot, np.nan)
    lvl = np.empty(n)
    for i in range(0, n, 20):
        seg = v0[max(0, i - k1):i + k1]
        lvl[i:i + 20] = np.nanpercentile(seg, 80) if np.isfinite(seg).sum() > 10 else np.nanmax(tot)
    loud = tot > lvl - 35
    voiced = (vstr > 0.45) & loud
    if f0 is not None:   # CSD : voisement annoté (TONY, corrigé à la main)
        t = np.arange(n) * HOP
        voiced = np.interp(t, f0[:, 0], (f0[:, 1] > 0).astype(float)) > 0.5
    # médiane sur 5 trames : pas de décrochage de voisement de 10 ms
    vp = np.pad(voiced.astype(float), 2, mode="edge")
    voiced = np.median(np.lib.stride_tricks.sliding_window_view(vp, 5), 1) > 0.5
    # niveau de voyelle local : 80e centile des trames voisées sur ±0,4 s
    # (le niveau du chant varie d'une note à l'autre : accents, nuances)
    vv = np.where(voiced, tot, np.nan)
    ref = np.empty(n)
    k1 = int(0.4 / HOP)
    for i in range(0, n, 10):
        seg = vv[max(0, i - k1):i + k1]
        ref[i:i + 10] = np.nanpercentile(seg, 80) if np.isfinite(seg).sum() > 10 else np.nan
    dip = ref - tot
    vowel = voiced & (dip < VOWEL_DB)
    out = []
    i = 0
    vmin = int(VOWEL_MIN / HOP)
    while i < n:
        # fin d'un noyau voyelle d'au moins VOWEL_MIN
        if not vowel[i]:
            i += 1
            continue
        j = i
        while j < n and vowel[j]:
            j += 1
        if j - i < vmin or j >= n:
            i = j
            continue
        a = j
        b = a
        while b < n and not vowel[b]:
            b += 1
        c = b
        while c < n and vowel[c]:
            c += 1
        i = b
        if c - b < vmin or (b - a) * HOP > MAX_EVT or b - a < 2:
            continue
        sl = slice(a, b)
        d = dip[sl]
        unv = ~voiced[sl]
        if np.nanmax(d) < DIP_DB and unv.sum() * HOP < 0.03:
            continue        # ni creux ni passage sourd : simple changement de note
        sil = unv & (d > SIL_DB)
        e = {"t": a * HOP, "dur": (b - a) * HOP, "depth": float(np.nanmax(d)),
             "unv": float(unv.sum() * HOP), "sil": float(sil.sum() * HOP),
             "hf": float(np.median(hf[sl][unv])) if unv.any() else None,
             "cen": float(np.median(cen[sl][unv])) if unv.any() else None,
             "vdip_cen": float(np.median(cen[sl])),
             "vowel_cen": float(np.median(cen[max(0, a - 10):a]))}
        # explosion : plus forte remontée d'énergie après la tenue muette
        if sil.any():
            ls = a + int(np.where(sil)[0][-1])
            jump = np.diff(tot[ls:b + 1])
            e["burst"] = float(jump.max()) if len(jump) else 0.0
            e["vot"] = float((b - ls - 1) * HOP)
            e["burst_cen"] = float(cen[min(n - 1, ls + 1 + int(np.argmax(jump)) if len(jump) else ls)])
        if e["unv"] >= 0.03 and e["hf"] is not None and e["hf"] > -9 and e["sil"] < 0.4 * e["unv"]:
            e["cls"] = "SIB"
        elif e["sil"] >= 0.02:
            e["cls"] = "STOP"
        elif e["unv"] < 0.015:
            e["cls"] = "VDIP"
        else:
            e["cls"] = "UNV"
        out.append(e)
    return out


def sibilants(x, sr):
    """sifflantes, repérées dans la bande 4–8 kHz, où les voyelles (et la
    voix des voisins captée par le micro) sont faibles : montée d'au moins
    12 dB au-dessus du niveau de cette bande pendant les voyelles, ≥ 30 ms."""
    H = int(sr * HOP)
    nfr = len(x) // H
    xp = np.pad(x, (N // 2, N))
    fr = np.lib.stride_tricks.sliding_window_view(xp, N)[::H][:nfr] * np.hanning(N)
    S = np.abs(np.fft.rfft(fr)) ** 2
    hz = np.fft.rfftfreq(N, 1 / sr)
    e = S.sum(1)
    floor = np.median(S[e <= np.percentile(e, 5)], 0)
    S = np.maximum(S - 1.5 * floor, 1e-3 * floor + 1e-14)
    hb = (hz >= 4000) & (hz < 8000)
    vb = (hz >= 80) & (hz < 3000)
    H4 = 10 * np.log10(S[:, hb].sum(1) + 1e-12)
    V = 10 * np.log10(S[:, vb].sum(1) + 1e-12)
    k = int(0.6 / HOP)
    out = []
    # niveau de la bande aiguë pendant le chant : médiane locale des trames
    # où la voix domine
    base = np.empty(nfr)
    for i in range(0, nfr, 20):
        sl = slice(max(0, i - k), i + k)
        m = V[sl] > np.percentile(V[sl], 50)
        base[i:i + 20] = np.median(H4[sl][m]) if m.any() else np.nan
        vref = np.percentile(V[sl], 90)
        base[i:i + 20] = np.median(H4[sl][m]) if m.any() else np.nan
    up = (H4 - base) > 12
    i = 0
    while i < nfr:
        if not up[i]:
            i += 1
            continue
        j = i
        while j < nfr and up[j]:
            j += 1
        if 0.03 <= (j - i) * HOP <= 0.4:
            sl = slice(i, j)
            vref = np.percentile(V[max(0, i - k):i + k], 90)
            spec = S[sl].mean(0)
            pk = hz[(hz > 2000) & (hz < 10000)][np.argmax(spec[(hz > 2000) & (hz < 10000)])]
            out.append({"t": i * HOP, "dur": (j - i) * HOP, "rise": float(np.max(H4[sl] - base[sl])),
                        "lvl": float(10 * np.log10(S[sl].sum(1).mean() + 1e-12) - vref),
                        "peak": float(pk)})
        i = j
    return out


def bursts(x, sr):
    """explosions d'occlusives sourdes, repérées en 2–8 kHz : chute d'au
    moins 10 dB (tenue) pendant ≥ 25 ms, puis remontée de ≥ 10 dB en 10 ms
    (explosion) ; spectre des 10 ms de l'explosion."""
    H = int(sr * HOP)
    nfr = len(x) // H
    Nb = 512
    xp = np.pad(x, (Nb // 2, Nb))
    fr = np.lib.stride_tricks.sliding_window_view(xp, Nb)[::H][:nfr] * np.hanning(Nb)
    S = np.abs(np.fft.rfft(fr)) ** 2
    hz = np.fft.rfftfreq(Nb, 1 / sr)
    e = S.sum(1)
    floor = np.median(S[e <= np.percentile(e, 5)], 0)
    S = np.maximum(S - 1.5 * floor, 1e-3 * floor + 1e-14)
    hb = (hz >= 2000) & (hz < 8000)
    Hb = 10 * np.log10(S[:, hb].sum(1) + 1e-12)
    V = 10 * np.log10(S[:, (hz >= 80) & (hz < 8000)].sum(1) + 1e-12)
    k = int(0.6 / HOP)
    base = np.array([np.percentile(Hb[max(0, i - k):i + k], 70) for i in range(0, nfr, 20)]).repeat(20)[:nfr]
    low = (Hb - base) < -10
    out = []
    i = 0
    while i < nfr:
        if not low[i]:
            i += 1
            continue
        j = i
        while j < nfr and low[j]:
            j += 1
        dur = (j - i) * HOP
        if 0.025 <= dur <= 0.25 and j + 2 < nfr:
            rise = Hb[j + 1] - Hb[j - 1]
            if rise >= 10:
                sp = S[j:j + 2].mean(0)
                band = (hz > 500) & (hz < 8000)
                vref = np.percentile(V[max(0, i - k):i + k], 90)
                cen = float((sp[band] * hz[band]).sum() / sp[band].sum())
                out.append({"t": i * HOP, "clo": dur, "rise": float(rise), "cen": cen,
                            "lvl": float(10 * np.log10(sp[band].sum() + 1e-12) - vref)})
        i = j
    return out


def run_bursts(csd_dir, ours_dir):
    R = {"csd": [], "ours": []}
    for p in sorted(glob.glob(os.path.join(csd_dir, "CSD_LI_*_[1-4].wav"))):
        x, sr = read_wav(p)
        R["csd"] += bursts(x, sr)
    ntrue = 0
    for p in sorted(glob.glob(os.path.join(ours_dir, "*.wav"))):
        x, sr = read_wav(p)
        ev = bursts(x, sr)
        segs = json.load(open(p[:-4] + ".json"))["segs"]
        st = [s for s in segs if s["ph"] in ("p", "t", "k")]
        ntrue += len(st)
        sb = np.array([s["b"] for s in st])
        for e in ev:
            if len(sb):
                ii = int(np.argmin(np.abs(sb - (e["t"] + e["clo"]))))
                if abs(sb[ii] - (e["t"] + e["clo"])) < 0.2:
                    e["ph"] = st[ii]["ph"]
        R["ours"] += ev
    for kk in ("csd", "ours"):
        v = [e for e in R[kk] if kk == "csd" or "ph" in e]
        q = lambda key, f=1: np.percentile([e[key] * f for e in v], [25, 50, 75]).round(1).tolist()
        print(f"{kk:5s} n={len(R[kk])} retenues {len(v)} tenue ms {q('clo', 1000)} explosion +dB {q('rise')} "
              f"niveau/voyelle dB {q('lvl')} centroïde Hz {q('cen')}")
    print("occlusives sourdes du plan (moteur) :", ntrue)
    for ph in "ptk":
        v = [e for e in R["ours"] if e.get("ph") == ph]
        if v:
            print(f"  moteur {ph} n={len(v)} centroïde {np.median([e['cen'] for e in v]):.0f} Hz  tenue {1000*np.median([e['clo'] for e in v]):.0f} ms")
    json.dump(R, open(os.path.join(OUT, "bursts.json"), "w"))


def run_sib(csd_dir, ours_dir):
    R = {"csd": [], "ours": [], "ours_true": []}
    for p in sorted(glob.glob(os.path.join(csd_dir, "CSD_LI_*_[1-4].wav"))):
        x, sr = read_wav(p)
        R["csd"] += sibilants(x, sr)
    for p in sorted(glob.glob(os.path.join(ours_dir, "*.wav"))):
        x, sr = read_wav(p)
        ev = sibilants(x, sr)
        segs = json.load(open(p[:-4] + ".json"))["segs"]
        sa = np.array([s["a"] for s in segs if s["ph"] in ("s", "S", "ts", "tS", "z")])
        for e in ev:
            d = np.abs(sa - e["t"]).min() if len(sa) else 9
            e["hit"] = bool(d < 0.25)
        R["ours"] += ev
        R["ours_true"].append(len(sa))
    for k in ("csd", "ours"):
        v = R[k]
        hits = [e for e in v if e.get("hit", True)]
        q = lambda key, f=1: np.percentile([e[key] * f for e in hits], [25, 50, 75]).round(1).tolist() if hits else None
        print(f"{k:5s} n={len(v)} (sur une sifflante du plan : {len(hits)}) durée ms {q('dur', 1000)}  "
              f"montée dB {q('rise')}  niveau / voyelle dB {q('lvl')}  pic Hz {q('peak')}")
    print("sifflantes du plan (moteur) :", sum(R["ours_true"]))
    json.dump(R, open(os.path.join(OUT, "sib.json"), "w"))


def run_csd(d):
    res = {}
    for p in sorted(glob.glob(os.path.join(d, "CSD_LI_*_[1-4].wav"))):
        x, sr = read_wav(p)
        # (le voisement annoté du CSD est tracé à travers les consonnes
        # brèves : on garde le même détecteur des deux côtés)
        ev = events(x, sr)
        res[os.path.basename(p)[7:-4]] = ev
        print(f"{os.path.basename(p)} : {len(ev)} consonnes", file=sys.stderr)
    json.dump(res, open(os.path.join(OUT, "csd_cons.json"), "w"))
    return res


def run_ours(d):
    res, truth = {}, []
    for p in sorted(glob.glob(os.path.join(d, "*.wav"))):
        x, sr = read_wav(p)
        ev = events(x, sr)
        meta = json.load(open(p[:-4] + ".json"))
        segs = meta["segs"]
        # le son du moteur suit le plan avec un retard (lissages, décalage
        # des chantres) : on l'estime d'abord, consonne la plus proche
        ca = np.array([s["a"] for s in segs if s["ph"] in CONS])
        lag = np.median([e["t"] - ca[np.argmin(np.abs(ca - e["t"]))] for e in ev if len(ca)
                         and np.abs(ca - e["t"]).min() < 0.25]) if len(ca) else 0.0
        for e in ev:
            a, b = e["t"] - lag, e["t"] - lag + e["dur"]
            ph = [s for s in segs if s["ph"] in CONS and s["b"] > a - 0.03 and s["a"] < b + 0.03]
            e["ph"] = [s["ph"] for s in ph]
            e["plan"] = round(sum(s["b"] - s["a"] for s in ph), 4)
            e["w"] = max([s["w"] for s in ph], default=0)
            e["true"] = (CLASS_OF.get(ph[0]["ph"], "?") if len(ph) == 1 else
                         ("MIX" if ph else "NONE"))
        res[os.path.basename(p)[:-4]] = ev
        print(f"{os.path.basename(p)} : {len(ev)} consonnes, retard {1000*lag:.0f} ms", file=sys.stderr)
    json.dump(res, open(os.path.join(OUT, "ours_cons.json"), "w"))
    return res


def stats(evs, cls, key):
    v = np.array([e[key] for e in evs if e["cls"] == cls and e.get(key) is not None])
    if not len(v):
        return "—"
    q = np.percentile(v, [25, 50, 75])
    return f"{q[1]*1000 if key in ('dur','unv','sil','vot') else q[1]:7.1f} [{q[0]*1000 if key in ('dur','unv','sil','vot') else q[0]:.0f}–{q[2]*1000 if key in ('dur','unv','sil','vot') else q[2]:.0f}]"


def compare():
    csd = json.load(open(os.path.join(OUT, "csd_cons.json")))
    ours = json.load(open(os.path.join(OUT, "ours_cons.json")))
    C = [e for v in csd.values() for e in v]
    O = [e for v in ours.values() for e in v]
    print("validation du détecteur sur le moteur (classe vraie → détectée) :")
    for t in ("SIB", "STOP", "VDIP", "UNV", "MIX", "NONE"):
        row = [e for e in O if e.get("true") == t]
        if row:
            cnt = {c: sum(e["cls"] == c for e in row) for c in ("SIB", "STOP", "VDIP", "UNV")}
            print(f"  {t:5s} n={len(row):4d} " + " ".join(f"{c}={cnt[c]:3d}" for c in cnt))
    print("\n                    CSD (Locus iste)        moteur")
    for cls in ("SIB", "STOP", "VDIP", "UNV"):
        nc, no = sum(e["cls"] == cls for e in C), sum(e["cls"] == cls for e in O)
        print(f"{cls}  n               {nc:5d}                  {no:5d}")
        for key in ("dur", "depth", "unv", "sil", "vot", "burst", "cen", "hf", "vdip_cen"):
            print(f"     {key:10s}  {stats(C, cls, key):22s}  {stats(O, cls, key)}")
    # VDIP courts (r battu) / longs
    for nm, f in (("VDIP<45ms", lambda e: e["dur"] < 0.045), ("VDIP≥45ms", lambda e: e["dur"] >= 0.045)):
        c = [e for e in C if e["cls"] == "VDIP" and f(e)]
        o = [e for e in O if e["cls"] == "VDIP" and f(e)]
        print(f"{nm}  n={len(c)}/{len(o)}  creux {stats(c, 'VDIP', 'depth')} / {stats(o, 'VDIP', 'depth')}")
    # par phonème (moteur) : durée détectée vs durée du plan
    print("\nmoteur, par phonème seul : durée détectée / durée du plan (ms, médianes)")
    by = {}
    for e in O:
        if len(e.get("ph", [])) == 1:
            by.setdefault(e["ph"][0], []).append(e)
    for ph, v in sorted(by.items(), key=lambda kv: -len(kv[1])):
        if len(v) >= 5:
            print(f"  {ph:3s} n={len(v):4d}  détecté {1000*np.median([e['dur'] for e in v]):5.0f}  plan {1000*np.median([e['plan'] for e in v]):5.0f}"
                  f"  creux {np.median([e['depth'] for e in v]):5.1f} dB  classes " +
                  ",".join(f"{c}:{sum(e['cls']==c for e in v)}" for c in ("SIB", "STOP", "VDIP", "UNV")))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--csd")
    ap.add_argument("--ours")
    ap.add_argument("--compare", action="store_true")
    ap.add_argument("--sib", nargs=2, metavar=("CSD", "OURS"))
    ap.add_argument("--bursts", nargs=2, metavar=("CSD", "OURS"))
    a = ap.parse_args()
    if a.csd:
        run_csd(a.csd)
    if a.ours:
        run_ours(a.ours)
    if a.compare:
        compare()
    if a.sib:
        run_sib(*a.sib)
    if a.bursts:
        run_bursts(*a.bursts)
