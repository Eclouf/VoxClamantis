"""acoustics.py — acoustique des lieux, apprise sur les enregistrements.

    python tools/learn/acoustics.py [--choir Triors] [--limit 40] [--force]
    python tools/learn/acoustics.py --file rendu.wav      (mesure d'un seul fichier)
    python tools/learn/acoustics.py --calib rendu.wav RT60 WET   (calage, cf. plus bas)

Sans réponse impulsionnelle, on écoute les extinctions libres : à la fin d'une
phrase suivie d'un silence, le chœur se tait et l'église continue seule. Pour
chaque extinction exploitable :
 - durée de réverbération (RT60) par bande — grave 125–500 Hz, médium
   500–2000 Hz, aigu 2–6 kHz — d'après la pente de décroissance après la
   disparition du son direct ;
 - « marche » à l'extinction (dB) : chute immédiate quand les voix se taisent,
   avant la décroissance de l'église. Plus elle est haute, plus le son direct
   domine (micros proches, église sèche) ;
 - corrélation gauche/droite de la queue (champ diffus, image stéréo).
Médianes par pièce, puis par chœur (lieu). Le même analyseur mesure nos rendus,
ce qui permet de caler le moteur en boucle fermée (profile.py).
Sortie : data/learn/acoustics/<clé>.json (mesures seulement — aucun son).

Calage : ces mesures sont brutes (le son direct s'y mêle). On mesure de la
même façon des rendus de notre moteur à réglages connus (RT60, part de
réverbération) : tools/learn/acoustics_calib.json. profile.py en tire, pour
chaque lieu, les réglages qui reproduisent ses mesures.
"""
import argparse, hashlib, json, os, subprocess, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "data", "learn")
OUT = os.path.join(DATA, "acoustics")
SR = 16000
HOP = 160                  # 10 ms
NFFT = 1024
BANDS = {"low": (125, 500), "mid": (500, 2000), "high": (2000, 6000)}


def decode(path, seconds=0):
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error"] + (["-t", str(seconds)] if seconds else []) + \
          ["-i", path, "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).astype(np.float64)


def band_levels(X):
    """niveaux (dB) par trame de 10 ms : large bande et par bande ; spectres G/D pour la corrélation"""
    n = (len(X) - NFFT) // HOP
    if n <= 0:
        return None
    win = np.hanning(NFFT)
    hz = np.fft.rfftfreq(NFFT, 1 / SR)
    out = {k: np.empty(n) for k in list(BANDS) + ["all"]}
    cross = np.empty(n); pl = np.empty(n); pr = np.empty(n)
    for a in range(0, n, 2000):
        b = min(n, a + 2000)
        idx = (np.arange(a, b) * HOP)[:, None] + np.arange(NFFT)[None, :]
        SL = np.fft.rfft(X[idx, 0] * win, axis=1); SR_ = np.fft.rfft(X[idx, 1] * win, axis=1)
        P = np.abs(SL) ** 2 + np.abs(SR_) ** 2
        sel = (hz > 125) & (hz < 6000)
        out["all"][a:b] = 10 * np.log10(P[:, sel].sum(1) + 1e-12)
        for k, (lo, hi) in BANDS.items():
            m = (hz >= lo) & (hz < hi)
            out[k][a:b] = 10 * np.log10(P[:, m].sum(1) + 1e-12)
        m = (hz > 200) & (hz < 4000)
        cross[a:b] = np.real(SL[:, m] * np.conj(SR_[:, m])).sum(1)
        pl[a:b] = (np.abs(SL[:, m]) ** 2).sum(1); pr[a:b] = (np.abs(SR_[:, m]) ** 2).sum(1)
    return out, (cross, pl, pr)


def smooth(v, k=3):
    return np.convolve(v, np.ones(k) / k, "same")


def steep_decays(B, floor):
    """pentes de décroissance (dB/s) des fenêtres de 250 ms qui descendent
    régulièrement, au-dessus du bruit de fond"""
    w = 25
    x = np.arange(w) / 100
    xm = x - x.mean()
    out = []
    for a in range(0, len(B) - w, 5):
        y = B[a:a + w]
        if y[0] < floor + 15 or y[-1] < floor + 8 or y[-1] > y[0] - 3:
            continue
        sl = float((xm * (y - y.mean())).sum() / (xm * xm).sum())
        res = y - y.mean() - sl * xm
        r2 = 1 - (res * res).sum() / (((y - y.mean()) ** 2).sum() + 1e-12)
        if sl < 0 and r2 > 0.9:
            out.append(sl)
    return np.array(out)


def offsets(L, loud):
    """fins de son tenu : (trame, niveau tenu, trame de reprise)"""
    n = len(L); t = 30; ev = []
    while t < n - 40:
        sus = np.median(L[t - 30:t])
        if sus < loud - 10 or L[t:t + 15].min() > L[t] - 6 or L[t] < sus - 2:
            t += 1
            continue
        t0 = t
        while t0 + 1 < n and L[t0 + 1] > sus - 3:
            t0 += 1
        j, mn = t0 + 1, L[t0]
        while j < min(n, t0 + 600):
            if L[j] < mn:
                mn = L[j]
            elif L[j] > mn + 6:
                break
            j += 1
        ev.append((t0, sus, j))
        t = j
    return ev


def measure(path):
    """mesures BRUTES (à caler sur nos rendus, cf. profile.py) :
    slope_<bande> : 10e centile des pentes (dB/s, les plus raides) ;
    drop150 : chute du niveau 150 ms après la fin d'un son tenu (dB) ;
    tail_corr : corrélation G/D juste après ces fins (queue) ; corr : globale."""
    X = decode(path)
    lc = band_levels(X)
    if lc is None:
        return {"ok": False}
    lv, (cr, pl, pr) = lc
    r = {"ok": True}
    for k in BANDS:
        B = smooth(lv[k], 5)
        sl = steep_decays(B, np.percentile(B, 3))
        if len(sl) < 15:
            return {"ok": False, "n_" + k: int(len(sl))}
        r["slope_" + k] = float(np.percentile(sl, 10)); r["n_" + k] = int(len(sl))
    L = smooth(lv["all"])
    ev = [e for e in offsets(L, np.percentile(L, 70)) if e[2] > e[0] + 17]
    if len(ev) < 4:
        return {"ok": False, "n_off": len(ev)}
    r["drop150"] = float(np.median([e[1] - np.median(L[e[0] + 13:e[0] + 18]) for e in ev]))
    seg = np.concatenate([np.arange(e[0] + 5, min(e[2], e[0] + 30)) for e in ev])
    r["tail_corr"] = float(cr[seg].sum() / np.sqrt(pl[seg].sum() * pr[seg].sum() + 1e-20))
    r["n_off"] = len(ev)
    r["corr"] = float(np.corrcoef(X[:, 0], X[:, 1])[0, 1]) if X[:, 0].std() > 0 and X[:, 1].std() > 0 else 1.0
    return r


def key_of(item):
    return hashlib.sha1(item["path"].encode("utf-8")).hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--choir"); ap.add_argument("--limit", type=int, default=40)
    ap.add_argument("--force", action="store_true"); ap.add_argument("--file")
    ap.add_argument("--calib", nargs=3, metavar=("WAV", "RT60", "WET"))
    a = ap.parse_args()
    if a.calib:
        f = os.path.join(os.path.dirname(os.path.abspath(__file__)), "acoustics_calib.json")
        rows = json.load(open(f, encoding="utf-8")) if os.path.exists(f) else []
        r = measure(a.calib[0])
        r.update({"rt60": float(a.calib[1]), "wet": float(a.calib[2]), "lowRatio": 1.12, "highRatio": 0.5})
        rows = [x for x in rows if (x["rt60"], x["wet"]) != (r["rt60"], r["wet"])] + [r]
        json.dump(rows, open(f, "w", encoding="utf-8"), indent=1)
        print(json.dumps(r))
        return
    if a.file:
        print(json.dumps(measure(a.file)))
        return
    corpus = json.load(open(os.path.join(DATA, "corpus.json"), encoding="utf-8"))
    os.makedirs(OUT, exist_ok=True)
    by = {}
    for e in corpus["items"]:
        if e.get("choir") not in (None, "", "?") and (not a.choir or e["choir"] == a.choir):
            by.setdefault(e["choir"], []).append(e)
    for choir, items in sorted(by.items()):
        items = sorted(items, key=key_of)                       # échantillon stable, toutes fêtes mêlées
        if a.limit:
            items = items[:a.limit]
        for e in items:
            f = os.path.join(OUT, key_of(e) + ".json")
            if os.path.exists(f) and not a.force:
                continue
            try:
                r = measure(os.path.join(corpus["base"], e["path"]))
            except Exception as ex:                             # fichier illisible : noté, on continue
                r = {"ok": False, "error": str(ex)[:200]}
            r.update({"path": e["path"], "choir": choir})
            json.dump(r, open(f, "w", encoding="utf-8"), ensure_ascii=False)
            print(f"{'OK ' if r.get('ok') else '-- '} {choir:12s} pente={r.get('slope_mid', 0):.0f} dB/s "
                  f"chute150={r.get('drop150', 0):.1f} dB  {e['path'][-50:]}", flush=True)


if __name__ == "__main__":
    main()
