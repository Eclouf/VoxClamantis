"""analyze.py — apprentissage du style vocal à partir d'enregistrements réels.

    python tools/learn/analyze.py [--choir "Dom Gajard"] [--limit N] [--force]

Pour chaque enregistrement rattaché à une partition (data/learn/corpus.json) :
 1. décodage (ffmpeg, mono 8 kHz) et suivi de la hauteur (YIN vectorisé) ;
 2. tonalité chantée : décalage entre l'histogramme des hauteurs chantées et
    celui de la partition (plusieurs candidats, départagés par l'alignement) ;
 3. alignement note à note sur la timeline Vox Clamantis (Viterbi : rester,
    avancer, et aux barres reprendre ou sauter une section — antienne reprise
    après le psaume, Kyrie iij., etc.) ;
 4. contrôle de qualité (écart de hauteur médian) ;
 5. mesures : tempo, pauses aux barres, allongements avant les barres,
    nuances, glissés, justesse, legato (creux entre mots / syllabes / notes),
    répercussions, couleur des voyelles, hauteur chantée.
Sortie : data/learn/analysis/<clé>.json (mesures seulement — aucun son).
Reprise possible : les pièces déjà analysées sont sautées.
"""
import argparse, hashlib, json, os, subprocess, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "data", "learn")
SR = 8000
HOP = 80            # 10 ms
NWIN = 320          # 40 ms
FMIN, FMAX = 70, 620
STEP = 2            # alignement sur des trames de 20 ms


# ---------------------------------------------------------------- audio
def decode(path):
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def yin(x):
    """f0 (Hz), confiance (0–1), niveau (dB) par trame de 10 ms."""
    tmin, tmax = int(SR / FMAX), int(SR / FMIN)
    L = NWIN + tmax
    nfr = max(0, (len(x) - L) // HOP)
    f0 = np.zeros(nfr, np.float32); conf = np.zeros(nfr, np.float32); db = np.full(nfr, -120, np.float32)
    nfft = 1 << int(np.ceil(np.log2(L + NWIN)))
    idx = np.arange(L)[None, :] + HOP * np.arange(nfr)[:, None]
    taus = np.arange(tmax + 1)
    for b0 in range(0, nfr, 4000):
        b1 = min(nfr, b0 + 4000)
        X = x[idx[b0:b1]].astype(np.float64)
        W = X[:, :NWIN]
        db[b0:b1] = 10 * np.log10(np.mean(W ** 2, 1) + 1e-12)
        e0 = np.sum(W ** 2, 1)
        cs = np.concatenate([np.zeros((len(X), 1)), np.cumsum(X ** 2, 1)], 1)
        et = cs[:, taus + NWIN] - cs[:, taus]
        corr = np.fft.irfft(np.fft.rfft(X, nfft) * np.conj(np.fft.rfft(W, nfft)), nfft)[:, : tmax + 1]
        d = e0[:, None] + et - 2 * corr
        d[:, 0] = 0
        cm = np.cumsum(d[:, 1:], 1)
        cmn = d[:, 1:] * np.arange(1, tmax + 1) / np.maximum(cm, 1e-12)
        c = cmn[:, tmin - 1:]
        below = c < 0.2
        has = below.any(1)
        k = np.where(has, below.argmax(1), c.argmin(1))
        for _ in range(12):                      # descente jusqu'au minimum local
            nxt = np.minimum(k + 1, c.shape[1] - 1)
            go = has & (c[np.arange(len(c)), nxt] < c[np.arange(len(c)), k])
            if not go.any():
                break
            k = np.where(go, nxt, k)
        r = np.arange(len(c))
        km = np.clip(k, 1, c.shape[1] - 2)
        a, bb, cc = c[r, km - 1], c[r, km], c[r, km + 1]
        den = a - 2 * bb + cc
        with np.errstate(divide="ignore", invalid="ignore"):
            off = np.where(np.abs(den) > 1e-9, 0.5 * (a - cc) / den, 0)
        tau = km + tmin + np.clip(off, -1, 1)
        f0[b0:b1] = SR / tau
        conf[b0:b1] = 1 - c[r, k]
    return f0, conf, db


# ---------------------------------------------------------------- tonalité
def key_candidates(midi_f, voiced, notes, n=3):
    """Décalages (demi-tons, fractionnaires) partition → enregistrement."""
    m = midi_f[voiced]
    if len(m) < 200:
        return []
    hr, _ = np.histogram((m * 100) % 1200, bins=120, range=(0, 1200))
    hs = np.zeros(120)
    for st, du, mi, *_ in notes:
        hs[int((mi % 12) * 10) % 120] += du
    hs = np.convolve(np.concatenate([hs[-2:], hs, hs[:2]]), [0.25, 0.5, 1, 0.5, 0.25], "valid")
    hr = hr / hr.sum(); hs = hs / hs.sum()
    xc = np.array([np.dot(np.roll(hs, s), hr) for s in range(120)])
    cands = []
    for s in np.argsort(-xc):
        if all(min(abs(s - c), 120 - abs(s - c)) > 6 for c in cands):
            cands.append(int(s))
        if len(cands) == n:
            break
    rec_med = np.median(m)
    sc_med = np.median(np.repeat([nt[2] for nt in notes], np.maximum(1, (np.array([nt[1] for nt in notes]) * 10).astype(int))))
    out = []
    for s in cands:
        base = s / 10.0
        k = np.round((rec_med - sc_med - base) / 12)
        out.append(base + 12 * k)
    return out


# ---------------------------------------------------------------- alignement
def align(rel_f, voiced, notes, rests, jump_pen=25.0):
    """Viterbi frames × notes ; renvoie l'indice de note de chaque trame."""
    n = len(notes)
    starts = notes[:, 0]
    # sections : coupées aux barres (niveau ≥ 3)
    cuts = sorted(set([0] + [int(np.searchsorted(starts, r[0] + r[1] - 1e-6)) for r in rests if r[2] >= 3] + [n]))
    sec_start = [c for c in cuts[:-1] if c < n]
    sec_end = [cuts[i + 1] - 1 for i in range(len(cuts) - 1) if cuts[i] < n]
    is_start = np.zeros(n, bool); is_start[sec_start] = True
    is_end = np.zeros(n, bool); is_end[sec_end] = True
    target = notes[:, 2]
    F = len(rel_f)
    INF = 1e12
    D = np.full(n, INF); D[is_start] = 0.0
    choice = np.zeros((F, n), np.int8)        # 0 rester, 1 avancer, 2 saut
    jfrom = np.zeros(F, np.int32)
    for i in range(F):
        if voiced[i]:
            dd = np.abs(rel_f[i] - target)
            dd = np.minimum(dd, np.abs(dd - 12))
            c = np.minimum(dd, 2.5) ** 1.5
        else:
            c = np.full(n, 0.5)
        adv = np.empty(n); adv[0] = INF; adv[1:] = D[:-1]
        ends = np.where(is_end, D, INF)
        je = int(np.argmin(ends)); jv = ends[je] + jump_pen
        jump = np.where(is_start, jv, INF)
        best = np.minimum(np.minimum(D, adv), jump)
        ch = np.where(best == D, 0, np.where(best == adv, 1, 2)).astype(np.int8)
        choice[i] = ch; jfrom[i] = je
        D = best + c
    ends = np.where(is_end, D, INF)
    j = int(np.argmin(ends)); total = ends[j]
    path = np.zeros(F, np.int32)
    for i in range(F - 1, -1, -1):
        path[i] = j
        ch = choice[i, j]
        if ch == 1:
            j -= 1
        elif ch == 2:
            j = jfrom[i]
    return path, total / max(1, F)


def occurrences(path):
    """Segments contigus [note, trame début, trame fin) dans l'ordre chanté."""
    segs = []
    i0 = 0
    for i in range(1, len(path) + 1):
        if i == len(path) or path[i] != path[i0]:
            segs.append((int(path[i0]), i0, i))
            i0 = i
    return segs


# erreur d'octave (0.36) : YIN prend parfois la sous-octave sur une prise
# réverbérée — 15 pièces de Fontgombault sur 115, 3 d'ICRSS, 1 de Dom Gajard,
# chantées d'après lui vers MIDI 42–46 (sol2) quand leur chœur chante vers
# 56–58. Vérifié à 16 kHz sur les 4 pièces du banc : les harmoniques impairs
# de la hauteur mesurée ne dépassent pas le fond, les pairs le dominent de
# 4 à 9 dB → la vraie fondamentale est une octave plus haut. Le banc faisait
# chanter le moteur une octave trop bas sur ces pièces. Règle : hauteur
# médiane hors de la tessiture plausible du chœur → les trames de l'octave
# fautive sont ramenées d'une octave. Chœurs inconnus : rien.
WOMEN = {"Argentan"}
SUNG_RANGE = {"men": (47, 67), "women": (55, 79)}


def octave_fix(midi, voiced, choir):
    if not choir or choir in ("?", "moteur"):
        return midi, 0
    lo, hi = SUNG_RANGE["women" if choir in WOMEN else "men"]
    med = float(np.median(midi[voiced])) if voiced.any() else 0
    if med and med < lo:
        return np.where(midi < med + 6, midi + 12, midi), 12
    if med > hi:
        return np.where(midi > med - 6, midi - 12, midi), -12
    return midi, 0


# ---------------------------------------------------------------- mesures
def analyze_one(item, tl, x, keep=None):
    """keep : dict facultatif, reçoit la hauteur alignée (rel, voiced, db,
    groups, nt) pour d'autres mesures (transitions.py)."""
    f0, conf, db = yin(x)
    if len(f0) < 300:
        return {"ok": False, "why": "trop court"}
    midi = 69 + 12 * np.log2(np.maximum(f0, 1) / 440)
    thr = np.percentile(db, 25)
    voiced = (conf > 0.75) & (db > thr)
    midi, oct_fix = octave_fix(midi, voiced, item.get("choir"))
    notes = np.array([[n[0], n[1], n[2]] for n in tl["notes"]], float)
    rests = tl["rests"]
    cands = key_candidates(midi, voiced, tl["notes"])
    if not cands:
        return {"ok": False, "why": "pas assez de voix"}
    # alignement sur trames de 20 ms
    sl = slice(0, None, STEP)
    best = None
    for sh in cands:
        rel = midi - sh
        path, cost = align(rel[sl], voiced[sl], notes, rests)
        if best is None or cost < best[1]:
            best = (sh, cost, path, rel)
    shift, cost, path2, rel = best
    path = np.repeat(path2, STEP)[: len(rel)]
    if len(path) < len(rel):
        path = np.concatenate([path, np.full(len(rel) - len(path), path[-1])])
    # dérive lente de justesse (le chœur baisse ou monte) : corrigée
    dev = rel - notes[path, 2]
    dev = np.where(np.abs(dev) > 6, dev - 12 * np.round(dev / 12), dev)
    drift = np.zeros_like(rel)
    vv = np.where(voiced & (np.abs(dev) < 0.7))[0]
    for i in range(0, len(rel), 100):
        sel = vv[(vv > i - 1500) & (vv < i + 1500)]
        drift[i:i + 100] = np.median(dev[sel]) if len(sel) > 50 else 0
    rel = rel - drift
    err = np.abs(rel - notes[path, 2])
    err = np.minimum(err, np.abs(err - 12))
    q_med = float(np.median(err[voiced])) if voiced.any() else 9
    q_in = float(np.mean(err[voiced] < 0.5)) if voiced.any() else 0
    res = {"ok": q_med < 0.35 and q_in > 0.6, "q_med": round(q_med, 3), "q_in": round(q_in, 3),
           "shift": round(float(shift), 2), "cost": round(float(cost), 3),
           "drift_range": round(float(drift.max() - drift.min()), 3),
           "duration": round(len(x) / SR, 1), "octave_fix": oct_fix}
    if not res["ok"]:
        return res
    # hauteur chantée : médiane absolue (MIDI) et dominante probable
    res["sung_median_midi"] = round(float(np.median(midi[voiced])), 2)
    occ = occurrences(path)
    nt = tl["notes"]
    # groupes : notes consécutives de même hauteur (indiscernables à l'oreille)
    groups = []
    for (k, a, b) in occ:
        if groups and nt[k][2] == nt[groups[-1]["k1"]][2] and k == groups[-1]["k1"] + 1:
            g = groups[-1]; g["k1"] = k; g["b"] = b; g["beats"] += nt[k][1]
        else:
            groups.append({"k0": k, "k1": k, "a": a, "b": b, "beats": nt[k][1]})
    for g in groups:
        g["dur"] = (g["b"] - g["a"]) / 100
        fr = np.arange(g["a"], g["b"]); fv = fr[voiced[fr]]
        g["lev"] = float(np.median(db[fv])) if len(fv) > 5 else None
        g["midi"] = nt[g["k0"]][2]
    if keep is not None:
        keep.update(rel=rel, voiced=voiced, db=db, groups=groups, nt=nt, occ=occ)
    # rests : début de chaque repos dans la timeline → indice de la note suivante
    starts = notes[:, 0]
    rest_after = {}
    for r in rests:
        k = int(np.searchsorted(starts, r[0] + r[1] - 1e-6))
        if 0 < k <= len(nt):
            rest_after[k - 1] = r       # repos après la note k-1
    # 1) tempo : s / temps des groupes qui ne précèdent pas un repos
    spb = [g["dur"] / g["beats"] for g in groups if g["beats"] > 0.3 and g["k1"] not in rest_after and 0.05 < g["dur"] < 6]
    res["s_per_beat"] = round(float(np.median(spb)), 4) if spb else None
    # proportions : log(durée) contre log(temps)
    ok_g = [g for g in groups if g["beats"] > 0.3 and g["k1"] not in rest_after and 0.08 < g["dur"] < 6]
    if len(ok_g) > 20:
        A = np.vstack([np.log([g["beats"] for g in ok_g]), np.ones(len(ok_g))]).T
        res["prop_exp"] = round(float(np.linalg.lstsq(A, np.log([g["dur"] for g in ok_g]), rcond=None)[0][0]), 3)
    # 2) avant les barres : allongement de la dernière note et pause
    S = res["s_per_beat"] or 0.5
    fin = {}; pause = {}; total = {}; tratio = {}
    floor = np.percentile(db, 15) + 6
    for gi, g in enumerate(groups[:-1]):
        r = rest_after.get(g["k1"])
        if not r:
            continue
        lvl = str(r[2])
        nxt = groups[gi + 1]
        # l'alignement n'a pas d'état « silence » : la pause est absorbée par la
        # dernière note → on prend la fin réellement sonore de la note et le
        # début sonore de la suivante
        prev_a = groups[gi - 1]["a"] if gi > 0 else g["a"]
        lo, hi = (prev_a + g["a"]) // 2, min(len(db), nxt["a"] + 30)
        if hi - lo < 20:
            continue
        # total attaque → attaque (indépendant du seuil de silence), et rapport
        # à notre timeline (en temps : timeline à 60 BPM)
        ours = notes[nxt["k0"], 0] - notes[g["k0"], 0]
        total.setdefault(lvl, []).append((nxt["a"] - g["a"]) / 100 / S)
        if ours > 0.2:
            tratio.setdefault(lvl, []).append((nxt["a"] - g["a"]) / 100 / S / ours)
        quiet = np.concatenate([[False], db[lo:hi] < floor, [False]]).astype(np.int8)
        d = np.diff(quiet); s0 = np.where(d == 1)[0]; s1 = np.where(d == -1)[0]
        if len(s0) == 0:
            pause.setdefault(lvl, []).append(0.0)
            continue
        j = int(np.argmax(s1 - s0)); q0 = lo + s0[j]; q1 = lo + s1[j]
        pause.setdefault(lvl, []).append((q1 - q0) / 100)
        if q0 - g["a"] >= 10:                          # la note sonne avant le silence
            fin.setdefault(lvl, []).append((q0 - g["a"]) / 100 / (g["beats"] * S))
    res["final_lengthening"] = {k: round(float(np.median(v)), 3) for k, v in fin.items() if len(v) >= 2}
    res["pause_s"] = {k: round(float(np.median(v)), 3) for k, v in pause.items() if len(v) >= 2}
    res["pause_beats"] = {k: round(v / S, 3) for k, v in res["pause_s"].items()}
    res["bar_total_beats"] = {k: round(float(np.median(v)), 3) for k, v in total.items() if len(v) >= 2}
    res["bar_total_ratio"] = {k: round(float(np.median(v)), 3) for k, v in tratio.items() if len(v) >= 2}
    # 2b) cadences : durée attaque→attaque des groupes qui précèdent une barre
    # (positions 2 à 5 ; la 1re est dans bar_total) et la fin de la pièce,
    # rapportée à notre timeline puis au rapport médian hors cadence
    def oo(gi):
        g, n_ = groups[gi], groups[gi + 1]
        if n_["k0"] != g["k1"] + 1 or g["k1"] in rest_after:
            return None
        ours = notes[n_["k0"], 0] - notes[g["k0"], 0]
        return (n_["a"] - g["a"]) / 100 / S / ours if ours > 0.15 else None
    near = set()
    bars = [(gi, str(rest_after[g["k1"]][2])) for gi, g in enumerate(groups[:-1]) if g["k1"] in rest_after]
    bars.append((len(groups) - 1, "end"))
    for gi, _ in bars:
        near.update(range(gi - 5, gi + 1))
    base = [v for v in (oo(gi) for gi in range(len(groups) - 1) if gi not in near) if v and 0.2 < v < 5]
    if len(base) >= 15:
        b0 = float(np.median(base))
        cad = {}
        for gi, lvl in bars:
            if lvl not in ("2", "3", "4", "end"):
                continue
            for pos in range(2, 6):
                j = gi - pos + 1
                if j < 0 or any(groups[m]["k1"] in rest_after for m in range(j, gi)):
                    break
                rr = oo(j)
                if rr and 0.2 < rr < 5:
                    cad.setdefault(lvl, {}).setdefault(str(pos), []).append(rr / b0)
        res["cadence"] = {l: {p: round(float(np.median(v)), 3) for p, v in d_.items() if len(v) >= (1 if l == "end" else 2)}
                          for l, d_ in cad.items()}
    # 2c) le mot : niveau et durée des syllabes selon la place de l'accent,
    # mesurés et prévus par notre modèle (vélocités de la timeline)
    first = {}
    for (k, a, b) in occ:
        if k not in first:
            first[k] = (a, b)
    syl = {}
    for k, (a, b) in first.items():
        n = nt[k]
        if len(n) < 11:
            break
        e = syl.setdefault(n[3], {"fr": [], "beats": 0.0, "dur": 0.0, "mdb": [], "pos": n[6], "len": n[7], "acc": n[8], "w": n[4],
                                  "k0": k, "k1": k})
        e["k0"] = min(e["k0"], k); e["k1"] = max(e["k1"], k)
        e["fr"].extend(range(a, b)); e["beats"] += n[1]; e["dur"] += (b - a) / 100
        e["mdb"].append(20 * np.log10(max(0.3, n[9]) / 0.8) * 4.8)
    words = {}
    for si, e in syl.items():
        fr = np.array(e["fr"]); fr = fr[voiced[fr]] if len(fr) else fr
        if e["len"] < 2 or e["acc"] is None or e["acc"] < 0 or len(fr) < 5 or e["beats"] <= 0:
            continue
        e["lev"] = float(np.median(db[fr])); e["model"] = float(np.mean(e["mdb"]))
        e["dr"] = e["dur"] / (e["beats"] * S)
        # durée fiable seulement si la syllabe est encadrée par des changements
        # de note (sinon la frontière, sur une même hauteur, est arbitraire)
        k0, k1 = e["k0"], e["k1"]
        e["clean"] = (k0 > 0 and nt[k0 - 1][2] != nt[k0][2] and k1 + 1 < len(nt) and nt[k1 + 1][2] != nt[k1][2]
                      and (k1 - k0 + 1) == sum(1 for kk in range(k0, k1 + 1) if kk in first))
        words.setdefault(e["w"], []).append(e)
    wc = {"pre": [], "acc": [], "post": [], "fin": []}; wm = {k: [] for k in wc}; wd = {k: [] for k in wc}
    for ws in words.values():
        if len(ws) < 2:
            continue
        L0 = np.mean([e["lev"] for e in ws]); M0 = np.mean([e["model"] for e in ws]); D0 = np.exp(np.mean([np.log(e["dr"]) for e in ws]))
        for e in ws:
            p, A_ = e["pos"], e["acc"]
            cls = "pre" if p < A_ else "acc" if p == A_ else ("fin" if p == e["len"] - 1 else "post")
            wc[cls].append(e["lev"] - L0); wm[cls].append(e["model"] - M0)
            if e["clean"]:
                wd[cls].append(e["dr"] / D0)
    if sum(len(v) for v in wc.values()) >= 20:
        res["word_level_db"] = {k: round(float(np.median(v)), 2) for k, v in wc.items() if len(v) >= 3}
        res["word_model_db"] = {k: round(float(np.median(v)), 2) for k, v in wm.items() if len(v) >= 3}
        res["word_dur"] = {k: round(float(np.median(v)), 3) for k, v in wd.items() if len(v) >= 3}
        res["word_n"] = {k: len(v) for k, v in wd.items()}
    # 3) nuances
    L = np.array([g["lev"] for g in groups if g["lev"] is not None]); M = np.array([g["midi"] for g in groups if g["lev"] is not None])
    if len(L) > 20:
        res["dyn_range_db"] = round(float(np.percentile(L, 90) - np.percentile(L, 10)), 2)
        res["dyn_slope_db_st"] = round(float(np.polyfit(M, L, 1)[0]), 3)
    # 4) glissés et arrivée sur la note
    gl = []; arr = []
    for g1, g2 in zip(groups, groups[1:]):
        iv = g2["midi"] - g1["midi"]
        if abs(iv) < 1.5 or g2["a"] != g1["b"]:
            continue
        t = g2["a"]; seg = np.arange(t - 25, t + 25)
        if seg[0] < 0 or seg[-1] >= len(rel) or not voiced[seg].all():
            continue
        p = np.convolve((rel[seg] - g1["midi"]) / iv, np.ones(3) / 3, "same")
        w20 = np.where(p > 0.2)[0]; w80 = np.where(p > 0.8)[0]
        if len(w20) and len(w80) and w80[0] > w20[0]:
            gl.append((w80[0] - w20[0]) * 10)
        if g2["dur"] > 0.45:
            a1 = np.arange(t + 8, t + 14); a2 = np.arange(t + 20, t + 35)
            if a2[-1] < len(rel) and voiced[a1].all() and voiced[a2].all():
                arr.append((np.median(rel[a1]) - np.median(rel[a2])) * np.sign(iv) * 100)
    if len(gl) >= 3:
        res["glide_ms"] = round(float(np.median(gl)), 1)
    if len(arr) >= 3:
        res["arrival_cents"] = round(float(np.median(arr)), 1)
    # 5) tenues : instabilité et centre des notes
    mads = []; offs = []
    for g in groups:
        if g["dur"] < 0.9:
            continue
        fr = np.arange(g["a"] + 15, g["b"] - 10)
        fr = fr[voiced[fr]] if len(fr) else fr
        if len(fr) < 40:
            continue
        mm = rel[fr]; mm = mm[np.abs(mm - g["midi"]) < 0.7]
        if len(mm) < 30:
            continue
        xx = np.arange(len(mm)); rr = mm - np.polyval(np.polyfit(xx, mm, 1), xx)
        mads.append(1.4826 * np.median(np.abs(rr - np.median(rr))) * 100)
        offs.append((np.median(mm) - g["midi"]) * 100)
    if len(mads) >= 3:
        res["held_cents"] = round(float(np.median(mads)), 2)
        res["center_cents"] = round(float(np.median(np.abs(offs))), 2)
    # 6) legato : creux de niveau aux frontières (note / syllabe / mot)
    dbs = np.convolve(db, np.ones(3) / 3, "same")
    dips = {"note": [], "syllabe": [], "mot": []}
    for (k1, a1, b1), (k2, a2, b2) in zip(occ, occ[1:]):
        if k2 != k1 + 1 or (k1 in rest_after) or b1 - a1 < 15 or b2 - a2 < 15:
            continue
        kind = "note" if nt[k1][3] == nt[k2][3] else ("syllabe" if nt[k1][4] == nt[k2][4] else "mot")
        t = a2
        if t < 30 or t + 25 >= len(dbs):
            continue
        around = max(np.median(dbs[t - 25:t - 8]), np.median(dbs[t + 8:t + 25]))
        dips[kind].append(float(around - dbs[t - 12:t + 12].min()))
    res["dips_db"] = {k: round(float(np.median(v)), 2) for k, v in dips.items() if len(v) >= 3}
    # répercussion : creux dans les groupes de notes répétées
    rp = []
    for g in groups:
        if g["k1"] == g["k0"]:
            continue
        fr = np.arange(g["a"], g["b"]); e = np.convolve(db[fr], np.ones(5) / 5, "same")
        if len(e) >= 20:
            rp.append(float(np.max(e[5:-5]) - np.min(e[5:-5])))
    if len(rp) >= 3:
        res["repercussion_db"] = round(float(np.median(rp)), 2)
    # 7) couleur des voyelles : spectre moyen (log) au cœur des syllabes
    N = 512; win = np.hanning(N)
    acc = {}
    syl_span = {}
    for (k, a, b) in occ:
        key = (nt[k][3], a // 100000)
        si = nt[k][3]
        if si in syl_span and abs(syl_span[si][1] - a) <= 2:
            syl_span[si][1] = b
        elif si not in syl_span:
            syl_span[si] = [a, b, nt[k][5]]
    for si, (a, b, v) in syl_span.items():
        if not v or b - a < 35:
            continue
        c0, c1 = a + int(0.3 * (b - a)), b - int(0.25 * (b - a))
        for t in range(c0, c1 - N * 100 // SR, 2):
            s0 = t * HOP
            fr = x[s0:s0 + N]
            if len(fr) < N:
                break
            acc.setdefault(v, []).append(np.log(np.abs(np.fft.rfft(fr * win)) ** 2 + 1e-12))
    vow = {}
    for v, Ls in acc.items():
        if len(Ls) < 20:
            continue
        logS = np.mean(Ls, 0)
        cep = np.fft.irfft(logS); lift = int(SR / 600); cep[lift:-lift] = 0
        env = 10 / np.log(10) * np.fft.rfft(cep).real
        vow[v] = {"n": len(Ls), "env_db": [round(float(e), 2) for e in env[::2]]}   # 0–4 kHz, pas de 31 Hz
    res["vowels"] = vow
    return res


def key_of(item):
    return hashlib.sha1(item["path"].encode("utf-8")).hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--choir"); ap.add_argument("--limit", type=int, default=0); ap.add_argument("--force", action="store_true")
    ap.add_argument("--keys", help="fichier : une clé d'analyse par ligne (réanalyse ciblée, implique --force)")
    a = ap.parse_args()
    only = set(open(a.keys).read().split()) if a.keys else None
    if only:
        a.force = True
    corpus = json.load(open(os.path.join(DATA, "corpus.json"), encoding="utf-8"))
    base = corpus["base"]
    items = [e for e in corpus["items"] if e.get("gb_id") and (not a.choir or e["choir"] == a.choir)]
    os.makedirs(os.path.join(DATA, "analysis"), exist_ok=True)
    done = 0
    for e in items:
        out = os.path.join(DATA, "analysis", key_of(e) + ".json")
        if only is not None and key_of(e) not in only:
            continue
        if os.path.exists(out) and not a.force:
            continue
        tlp = os.path.join(DATA, "timelines", f"{e['gb_id']}.json")
        if not os.path.exists(tlp):
            continue
        try:
            x = decode(os.path.join(base, e["path"]))
            r = analyze_one(e, json.load(open(tlp)), x)
        except Exception as ex:                      # pièce illisible : on note et on continue
            r = {"ok": False, "why": f"{type(ex).__name__}: {ex}"}
        r.update({"path": e["path"], "choir": e["choir"], "usage": e["usage"], "gb_id": e["gb_id"], "incipit": e["incipit"]})
        json.dump(r, open(out, "w", encoding="utf-8"), ensure_ascii=False)
        done += 1
        print(f"[{done}] {'OK ' if r.get('ok') else '-- '} {e['choir']:12s} {e['incipit'][:32]:32s} q={r.get('q_med')} in={r.get('q_in')} "
              f"spb={r.get('s_per_beat')} {r.get('why', '')}", flush=True)
        if a.limit and done >= a.limit:
            break


if __name__ == "__main__":
    main()
