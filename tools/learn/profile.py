"""
Profils de style par chœur — agrégation des mesures de analyze.py.

Lit data/learn/analysis/*.json (une mesure par enregistrement aligné) et
produit, pour chaque chœur ayant assez de pièces exploitables :
  tempo, proportions, pauses et allongement final par niveau de barre,
  nuances, glissés, justesse des tenues, legato (creux de niveau),
  répercussions, hauteur chantée et formants des voyelles (LPC sur
  l'enveloppe spectrale moyenne).

Sorties :
  data/learn/profiles.json        (détail, avec dispersions)
  js/voice/style-profiles.js      (paramètres utilisés par le moteur)

Seules des mesures dérivées sont écrites — jamais d'audio.

  python tools/learn/profile.py [--min 8]
"""
import argparse
import glob
import json
import os

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LEARN = os.path.join(ROOT, "data", "learn")
OUT_JS = os.path.join(ROOT, "js", "voice", "style-profiles.js")

# chœurs de femmes (moniales) — les autres sont des chœurs d'hommes
WOMEN = {"Argentan"}
# nom affiché et ordre dans le menu
LABELS = {
    "Dom Gajard": "Solesmes — Dom Gajard",
    "Solesmes": "Solesmes (moines)",
    "Dom Claire": "Solesmes — Dom Claire",
    "Fontgombault": "Fontgombault",
    "Triors": "Triors",
    "ICRSS": "Institut du Christ-Roi",
    "Argentan": "Argentan (moniales)",
    "Randol": "Randol",
}
# mesures de notre propre moteur (même protocole, phrases de test à 108 BPM)
# — servent à convertir une mesure cible en facteur de réglage
OURS = {"dyn_range_db": 7.4, "dip_mot": 7.3, "dip_syllabe": 5.9}
# repos de référence du moteur (temps) : REST_BY_LEVEL pour 0–2 ; aux barres
# ≥ 3 la passe « repos dans le rythme » donne 2,0 (posé) / 1,0 (lever),
# soit 1,5 en moyenne (gabc-score.js)
REST_REF = {"0": 0.4, "1": 0.5, "2": 0.7, "3": 1.5, "4": 1.5}


# Le rapport note+silence (bar_ratio) sous-estime nettement les barres de
# phrase (Hodie, Dom Gajard : 4,4 temps attaque→attaque mesurés directement,
# contre ≈ 2 avec la somme note+silence). Désactivé tant que bar_total_beats
# (mesure directe, analyze.py) n'est pas disponible sur tout le corpus.
USE_BAR_RATIO = False


def bar_total_ratio(ok, lv):
    """Mesure directe : durée attaque→attaque autour de la barre / la nôtre."""
    rat = [r["bar_total_ratio"][lv] for r in ok if lv in r.get("bar_total_ratio", {})]
    # valeurs < 0,35 : la dernière note « écrasée » par l'alignement (quelques
    # trames) — aberrantes, écartées
    rat = [x for x in rat if 0.35 < x < 3]
    return (float(np.median(rat)), len(rat)) if len(rat) >= 8 else (None, len(rat))


def cadence_profile(ok):
    """Ralenti mesuré (rapport à notre modèle) des groupes 2 à 5 avant une barre / la finale."""
    out = {}
    for lv in ("2", "3", "4", "end"):
        d = {}
        for pos in "2345":
            v = [r["cadence"][lv][pos] for r in ok if pos in r.get("cadence", {}).get(lv, {})]
            if len(v) >= 10:
                d[pos] = round(float(np.clip(np.median(v), 0.8, 1.6)), 3)
        if d:
            out[lv] = d
    return out


def word_profile(ok):
    """Le mot : durée des syllabes selon l'accent, et ampleur de l'accent en intensité."""
    dur = {}
    for cls in ("pre", "acc", "post", "fin"):
        v = []
        for r in ok:
            if cls in r.get("word_dur", {}):
                v += [r["word_dur"][cls]] * max(1, r.get("word_n", {}).get(cls, 1))
        if len(v) >= 30:
            dur[cls] = round(float(np.clip(np.median(v), 0.75, 1.35)), 3)
    # contraste accent – finale, réel / modèle
    real = [r["word_level_db"]["acc"] - r["word_level_db"]["fin"] for r in ok
            if "acc" in r.get("word_level_db", {}) and "fin" in r["word_level_db"]]
    model = [r["word_model_db"]["acc"] - r["word_model_db"]["fin"] for r in ok
             if "acc" in r.get("word_model_db", {}) and "fin" in r["word_model_db"]]
    scale = None
    if len(real) >= 20 and np.median(model) > 0.3:
        scale = round(float(np.clip(np.median(real) / np.median(model), 0.2, 1.5)), 2)
    return dur, scale, (round(float(np.median(real)), 2) if real else None, round(float(np.median(model)), 2) if model else None)


def bar_shape(gb_id):
    """Par niveau de barre : (temps du dernier groupe, temps du repos) dans notre timeline."""
    f = os.path.join(LEARN, "timelines", f"{gb_id}.json")
    if not os.path.exists(f):
        return {}
    tl = json.load(open(f, encoding="utf-8"))
    nt, rs = tl["notes"], tl["rests"]
    starts = [n[0] for n in nt]
    out = {}
    for r in rs:
        k = int(np.searchsorted(starts, r[0] + r[1] - 1e-6))
        if not 0 < k < len(nt):
            continue
        j = k - 1; B = nt[j][1]
        while j > 0 and nt[j - 1][2] == nt[k - 1][2]:
            j -= 1; B += nt[j][1]
        out.setdefault(str(r[2]), []).append((B, r[1]))
    return {lv: (float(np.median([b for b, _ in v])), float(np.median([x for _, x in v]))) for lv, v in out.items()}


def bar_ratio(ok, lv):
    """
    Durée totale « dernière note + silence » mesurée / la nôtre, à un niveau
    de barre. Le partage note/silence mesuré est biaisé (la réverbération
    remplit le silence, les fins en diminuendo passent sous le seuil) mais
    leur somme — de l'attaque de la dernière note à la reprise — ne l'est pas.
    """
    rat = []
    for r in ok:
        fl = r.get("final_lengthening", {}).get(lv); pb = r.get("pause_beats", {}).get(lv)
        sh = bar_shape(r.get("gb_id")).get(lv)
        if fl is None or pb is None or not sh:
            continue
        B, R = sh
        rat.append((fl * B + pb) / (B + R))
    return (float(np.median(rat)), len(rat)) if len(rat) >= 5 else (None, len(rat))

SR_ENV = 8000.0        # enveloppes 0–4 kHz, 129 points


def med(vals):
    v = [x for x in vals if x is not None and np.isfinite(x)]
    return (float(np.median(v)), float(np.percentile(v, 75) - np.percentile(v, 25)), len(v)) if v else (None, None, 0)


def formants(env_db, order=10, nmax=4):
    """Formants (Hz) et largeurs de bande par LPC sur une enveloppe de puissance."""
    P = 10 ** (np.asarray(env_db) / 10)
    r = np.fft.irfft(P)[: order + 1]
    # Levinson-Durbin
    a = np.zeros(order + 1); a[0] = 1; e = r[0]
    for i in range(1, order + 1):
        k = -(r[i] + np.dot(a[1:i], r[i - 1:0:-1])) / e
        a[1:i + 1] = a[1:i + 1] + k * a[i - 1::-1][:i]
        e *= 1 - k * k
    roots = np.roots(a)
    roots = roots[np.imag(roots) > 0]
    F = np.angle(roots) * SR_ENV / (2 * np.pi)
    B = -np.log(np.abs(roots)) * SR_ENV / np.pi
    sel = (F > 180) & (F < 3800) & (B < 600)
    idx = np.argsort(F[sel])
    return [round(float(f)) for f in F[sel][idx][:nmax]], [round(float(b)) for b in B[sel][idx][:nmax]]


def peaks(env_db):
    """Contrôle : maxima locaux de l'enveloppe (Hz)."""
    e = np.asarray(env_db); hz = np.arange(len(e)) * SR_ENV / 2 / (len(e) - 1)
    return [round(float(hz[i])) for i in range(1, len(e) - 1) if e[i] > e[i - 1] and e[i] >= e[i + 1]][:5]


def vowel_targets(vow):
    """
    F2 et F3 seulement : en chœur à l'unisson, le bas du spectre est dominé
    par les premiers harmoniques et la salle (même bosse vers 400–470 Hz pour
    toutes les voyelles) → F1 n'est pas mesurable ainsi et reste celui du
    moteur. Poids w = netteté de la résonance (largeur de bande LPC).
    """
    out = {}
    for v, x in vow.items():
        F, B = x["F"], x["B"]
        if len(F) < 3:
            continue
        # F[0] = bosse basse ; F2 = premier pôle au-delà de 700 Hz
        cand = [(f, b) for f, b in zip(F, B) if f > 700]
        if len(cand) < 2:
            continue
        (f2, b2), (f3, b3) = cand[0], cand[1]
        ok2 = 700 < f2 < 2300; ok3 = 2100 < f3 < 3300
        w = lambda b: round(float(np.clip((650 - b) / 400, 0, 0.8)), 2)
        out[v] = {"F2": f2 if ok2 else None, "w2": w(b2) if ok2 else 0,
                  "F3": f3 if ok3 else None, "w3": w(b3) if ok3 else 0}
    return out


# correction de couleur des voyelles : 4 filtres en cloche (Hz, Q) appliqués
# par chantre selon la voyelle chantée (choir-worklet.js, VEQ_BANDS)
VEQ_BANDS = [(380, 1.2), (1000, 1.2), (2100, 1.0), (3400, 1.0)]
VEQ_WEIGHT = 0.7      # on ne corrige que 70 % de l'écart mesuré (pas d'excès)
VEQ_MAX = 5.0         # dB


def peak_db(f, f0, q, g=1.0):
    """réponse (dB) d'un filtre en cloche RBJ de gain g dB"""
    sr = 48000.0
    A = 10 ** (g / 40); w0 = 2 * np.pi * f0 / sr; al = np.sin(w0) / (2 * q)
    b = np.array([1 + al * A, -2 * np.cos(w0), 1 - al * A]); a = np.array([1 + al / A, -2 * np.cos(w0), 1 - al / A])
    z = np.exp(-1j * 2 * np.pi * f / sr)
    H = (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)
    return 20 * np.log10(np.abs(H))


def vowel_eq(real, ours, weight=VEQ_WEIGHT, vmax=VEQ_MAX):
    """Correction par voyelle : écart réel − nous de l'enveloppe, RELATIF à la
    voyelle moyenne (la couleur d'ensemble est réglée ailleurs), ajusté par
    moindres carrés sur 4 filtres en cloche entre 250 Hz et 4 kHz."""
    vs = [v for v in "aeiou" if v in real and v in ours]
    if len(vs) < 4:
        return None
    hz = np.arange(129) * 31.25
    m = (hz >= 250) & (hz <= 4000)
    R = {v: np.array(real[v]) for v in vs}; O = {v: np.array(ours[v]) for v in vs}
    Rm = np.mean([R[v] for v in vs], 0); Om = np.mean([O[v] for v in vs], 0)
    B = np.stack([peak_db(hz[m], f0, q) for f0, q in VEQ_BANDS], 1)       # réponse à +1 dB
    out = {}
    for v in vs:
        D = ((R[v] - Rm) - (O[v] - Om))[m]
        g = np.linalg.lstsq(B, D, rcond=None)[0] * weight
        out[v] = [round(float(np.clip(x, -vmax, vmax)), 2) for x in g]
    return out


ACOUSTIC_KEYS = ("slope_low", "slope_mid", "slope_high", "drop150", "tail_corr", "corr")
DEFAULT_RT = 3.8


def acoustics_by_choir():
    """médianes des mesures acoustiques (acoustics.py) par chœur"""
    by = {}
    for f in glob.glob(os.path.join(LEARN, "acoustics", "*.json")):
        r = json.load(open(f, encoding="utf-8"))
        if r.get("ok"):
            by.setdefault(r["choir"], []).append(r)
    return {c: dict({k: float(np.median([r[k] for r in rs])) for k in ACOUSTIC_KEYS}, n=len(rs))
            for c, rs in by.items() if len(rs) >= 8}


def acoustic_model():
    """Calage sur nos rendus (acoustics_calib.json) : modèles linéaires
    pente médium ~ (1/RT60, wet) et chute à 150 ms ~ (1/RT60, wet)."""
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), "acoustics_calib.json")
    if not os.path.exists(f):
        return None
    rows = [r for r in json.load(open(f, encoding="utf-8")) if r.get("ok")]
    if len(rows) < 3:
        return None
    A = np.array([[1, 1 / r["rt60"], r["wet"]] for r in rows])
    cs = np.linalg.lstsq(A, np.array([r["slope_mid"] for r in rows]), rcond=None)[0]
    cd = np.linalg.lstsq(A, np.array([r["drop150"] for r in rows]), rcond=None)[0]
    ref = min(rows, key=lambda r: abs(r["rt60"] - DEFAULT_RT) + abs(r["wet"] - 0.42))
    return {"slope": cs, "drop": cd, "ref": ref, "rows": len(rows)}


def acoustic_settings(m, M):
    """Réglages (rt60, wet, bandes, taille) reproduisant les mesures m du lieu.

    Pente et chute réagissent toutes deux à la durée ET à la quantité de
    réverbération, de façon voisine : les inverser séparément est instable.
    On cherche donc un seul curseur s de « réverbérance » le long d'une
    trajectoire physique — église plus grande : réverbération plus longue
    (RT60 = 3,8 s × s) et plus présente au micro (wet = 0,42 × √s) — qui
    reproduit au mieux les deux mesures (pondérées par leur bruit)."""
    def pred(rt, wet, c):
        return c[0] + c[1] / rt + c[2] * wet
    best = None
    for sc in np.exp(np.linspace(np.log(0.5), np.log(2.0), 301)):
        rt, wet = DEFAULT_RT * sc, 0.42 * np.sqrt(sc)
        e = ((pred(rt, wet, M["slope"]) - m["slope_mid"]) / 1.5) ** 2 +             ((pred(rt, wet, M["drop"]) - m["drop150"]) / 0.15) ** 2
        if best is None or e < best[0]:
            best = (e, sc, rt, wet)
    _, sc, rt, wet = best
    ref = M["ref"]
    # bandes : rapport des pentes grave/médium et aigu/médium, relatif au nôtre
    # (bornes étroites : la voix elle-même pèse sur ces rapports)
    low = ref["lowRatio"] * (m["slope_mid"] / m["slope_low"]) / (ref["slope_mid"] / ref["slope_low"])
    high = ref["highRatio"] * (m["slope_mid"] / m["slope_high"]) / (ref["slope_mid"] / ref["slope_high"])
    return {
        "rt60": round(float(rt), 2), "wet": round(float(wet), 2),
        "lowRatio": round(float(np.clip(low, 0.95, 1.3)), 2),
        "highRatio": round(float(np.clip(high, 0.35, 0.7)), 2),
        # taille de l'église : la durée de réverbération croît avec elle
        "room": round(float(np.clip(sc, 0.7, 1.4)), 2),
        "tailCorr": round(m["tail_corr"], 2),
    }


def transitions_of(choir):
    """glissés (ms, chœur entier) montant / descendant, dans le mélisme / à
    la syllabe ; attaque après un silence (cents, temps pour se poser) ; chute
    en fin de phrase (cents sur 200 ms) — data/learn/transitions/"""
    import sys as _s
    _s.path.insert(0, os.path.dirname(__file__))
    try:
        import transitions as TR
    except ImportError:
        return None
    if not os.path.isdir(TR.OUT):
        return None
    agg = TR.aggregate(choir)
    if agg["pieces"] < 10:
        return None
    out = {"glide": {}}
    for d, dn in (("up", "up"), ("down", "down")):
        for ctx, cn in (("mel", "Mel"), ("syl", "Syl")):
            L = [(v["p"], v["n"]) for c, v in agg["trans"].items() if c.startswith(d + "_") and c.endswith(ctx)]
            if sum(n for _, n in L) < 100:
                continue
            m = {"trans": {"x": {"n": 1, "p": TR.wmed([p for p, _ in L], [n for _, n in L])}}, "onset": None, "end": None}
            g = TR.features(m)["x"]["glide"]
            if np.isfinite(g):
                out["glide"][dn + cn] = float(g)
    f = TR.features(agg)
    if f.get("onset") and f["onset"]["n"] >= 10:
        out["onsetCents"] = round(f["onset"]["start"], 1)
        out["onsetSettleMs"] = f["onset"]["settle_ms"]
    if f.get("end") and f["end"]["n"] >= 30:
        out["endFall200"] = round(f["end"]["fall200"], 1)
    return out


def tempo_ctx_of(choir):
    """accélération des passages syllabiques et des versets (rapport de durée
    au reste de la pièce) — data/learn/tempo_ctx_res/ (tempo_context.py).
    Écart au chœur moyen rétréci selon le nombre de pièces : n/(n+10), soit
    moitié de l'écart mesuré pour une dizaine de pièces."""
    import sys as _s
    _s.path.insert(0, os.path.dirname(__file__))
    try:
        import tempo_context as TC
    except ImportError:
        return None
    if not os.path.isdir(TC.OUT):
        return None
    glob_, loc = TC.aggregate(None), TC.aggregate(choir)
    out = {}
    for k, key in (("syllabic", "syllabic"), ("verse", "verseAll")):
        g, l = glob_.get(key), loc.get(key)
        if not g:
            continue
        lg = np.log(g["ratio"])
        if l:
            w = l["pieces"] / (l["pieces"] + 10)
            lg += w * (np.log(l["ratio"]) - lg)
        out[k] = round(float(np.clip(np.exp(lg), 0.8, 1.05)), 3)
    return out or None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--min", type=int, default=8, help="pièces exploitables minimum par chœur")
    args = ap.parse_args()

    rows = [json.load(open(f, encoding="utf-8")) for f in glob.glob(os.path.join(LEARN, "analysis", "*.json"))]
    by = {}
    for r in rows:
        by.setdefault(r.get("choir", "?"), []).append(r)

    detail = {}
    styles = {}
    acm = acoustics_by_choir()
    model = acoustic_model()
    vcf = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vowel_calib.json")
    vcal = json.load(open(vcf, encoding="utf-8")) if os.path.exists(vcf) else {}
    # brillance de la prise par chœur (aigus de la voix, bruit des consonnes),
    # apprise en boucle hors banc d'essai par bright_loop.py (0.31)
    bf = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bright_loop.json")
    bright = json.load(open(bf, encoding="utf-8")).get("styles", {}) if os.path.exists(bf) else {}
    # couleur des voyelles apprise en boucle hors banc d'essai (vowel_loop.py, 0.35)
    vf = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vowel_loop.json")
    vloop = json.load(open(vf, encoding="utf-8")).get("styles", {}) if os.path.exists(vf) else {}
    # place de F1 / F2 par voyelle apprise en boucle hors banc (fmt_loop.py, 0.37)
    ff = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fmt_loop.json")
    floop = json.load(open(ff, encoding="utf-8")).get("styles", {}) if os.path.exists(ff) else {}
    print(f"{'chœur':<14}{'pièces':>7}{'ok':>5}  BPM   barres (total/nôtre) 1/2/3/4     nuances  creux syl/mot")
    for choir, rs in sorted(by.items(), key=lambda kv: -len(kv[1])):
        ok = [r for r in rs if r.get("ok")]
        if choir == "?" or len(ok) < args.min:
            print(f"{choir:<14}{len(rs):>7}{len(ok):>5}  (écarté)")
            continue
        d = {"n": len(rs), "ok": len(ok)}
        spb = med([r.get("s_per_beat") for r in ok])
        d["s_per_beat"] = spb
        d["bpm"] = round(60 / spb[0], 1)
        for key in ("prop_exp", "dyn_range_db", "dyn_slope_db_st", "glide_ms", "arrival_cents",
                    "held_cents", "center_cents", "repercussion_db", "sung_median_midi", "q_med"):
            d[key] = med([r.get(key) for r in ok])
        for key in ("pause_beats", "pause_s", "final_lengthening"):
            d[key] = {lv: med([r.get(key, {}).get(lv) for r in ok]) for lv in "01234"}
        d["dips_db"] = {k: med([r.get("dips_db", {}).get(k) for r in ok]) for k in ("note", "syllabe", "mot")}
        # voyelles : moyenne des enveloppes (dB) pondérée par le nombre de trames
        vow = {}
        for v in "aeiou":
            envs = [(r["vowels"][v]["n"], r["vowels"][v]["env_db"]) for r in ok if v in r.get("vowels", {})]
            if len(envs) < 5:
                continue
            w = np.array([n for n, _ in envs], float)
            E = np.array([e for _, e in envs])
            E = E - E.max(1, keepdims=True)                  # niveau relatif par pièce
            env = (w[:, None] * E).sum(0) / w.sum()
            F, B = formants(env)
            vow[v] = {"F": F, "B": B, "peaks": peaks(env), "pieces": len(envs), "frames": int(w.sum()),
                      "env_db": [round(float(x), 2) for x in env]}
        d["vowels"] = vow
        detail[choir] = d

        def val(x, default=None):
            return round(x[0], 3) if x and x[0] is not None else default

        rest = {}; fin = {}; d["bar_ratio"] = {}
        for lv in "01234":
            ratio, nr = bar_total_ratio(ok, lv)          # mesure directe si disponible
            direct = ratio is not None
            if not direct:
                ratio, nr = bar_ratio(ok, lv)
            d["bar_ratio"][lv] = (ratio, nr)
            if ratio is None:
                continue
            # borne basse prudente : le plus long silence peut être coupé par un
            # bruit (souffle, salle) → total sous-estimé ; cf. bar_total (analyze.py)
            # borne basse prudente : les chœurs réels reprennent plus vite après
            # la barre (≈ 0,6–0,8 de notre durée), mais on garde la respiration
            ratio = float(np.clip(ratio, 0.8, 1.6))
            if not direct and not USE_BAR_RATIO:
                continue
            rest[lv] = round(REST_REF[lv] * ratio, 2)
            # la note de cadence n'est jamais raccourcie (ralenti de Solesmes) :
            # la reprise plus rapide mesurée porte sur le silence seul
            fin[lv] = round(max(1.0, ratio), 2)
        d["cadence"] = cadence_profile(ok)
        wdur, ascale, wc = word_profile(ok)
        d["word"] = {"dur": wdur, "accentScale": ascale, "acc_minus_fin_db": wc}
        dm, ds = val(d["dips_db"]["mot"]), val(d["dips_db"]["syllabe"])
        legato = None
        if dm and ds:
            legato = round(float(np.clip(0.5 * (dm / OURS["dip_mot"] + ds / OURS["dip_syllabe"]), 0.4, 1.4)), 2)
        dyn = val(d["dyn_range_db"])
        styles[choir] = {
            "label": LABELS.get(choir, choir),
            "choir": "women" if choir in WOMEN else "men",
            "pieces": len(ok),
            "bpm": int(round(d["bpm"])),
            "restBeats": rest,                       # durée des repos (temps) par niveau de barre
            "finalLengthening": fin,                 # facteur sur la dernière note avant la barre
            "legatoDepth": legato,                   # facteur sur la profondeur des consonnes liées
            "dynScale": round(float(np.clip(dyn / OURS["dyn_range_db"], 0.5, 1.6)), 2) if dyn else None,
            "cadence": d["cadence"],                 # ralenti avant les barres / la finale
            "wordDur": wdur,                         # durée des syllabes selon l'accent
            "accentScale": ascale,                   # ampleur de l'accent en intensité
            "heldCents": val(d["held_cents"]),
            "glideMs": val(d["glide_ms"]),
            # chœurs de femmes : harmoniques espacés de 400 Hz et plus, l'enveloppe
            # ne résout plus F2 → pas de voyelles apprises
            "vowels": vowel_targets(vow) if choir not in WOMEN else {},
        }
        part = "women" if choir in WOMEN else "men"
        if part in vcal:
            real = {v: x["env_db"] for v, x in vow.items()}
            # femmes : harmoniques espacées de 400 Hz et plus, enveloppe mal
            # dessinée → correction prudente (cf. vowels : pas de formants appris)
            veq = vowel_eq(real, vcal[part]["env_db"], *((0.6, 4.0) if part == "women" else (VEQ_WEIGHT, VEQ_MAX)))
            # 0.35 : réglée en boucle fermée hors banc (vowel_loop.py), si disponible
            if choir in vloop:
                veq = vloop[choir]
            if veq:
                styles[choir]["vowelEq"] = veq          # couleur par voyelle (4 bandes, dB)
                print(f"{'':14}voyelles (dB à 380/1000/2100/3400 Hz) {veq}")
        if floop.get(choir):
            styles[choir]["fmt"] = floop[choir]      # F1, F2 par voyelle (log du facteur, 0.37)
            print(f"{'':14}formants (log F1/F2) {floop[choir]}")
        if choir in bright:
            styles[choir]["hf"] = round(bright[choir]["hf"], 1)        # aigus de la voix (dB)
            styles[choir]["cons"] = round(bright[choir]["cons"], 1)    # bruit des consonnes (dB)
            if "air" in bright[choir]:
                styles[choir]["air"] = round(bright[choir]["air"], 1)  # souffle (dB, 0.33)
            if "low" in bright[choir]:
                styles[choir]["low"] = round(bright[choir]["low"], 1)  # grave de la prise (dB, 0.34)
            print(f"{'':14}brillance : grave {styles[choir].get('low', 0):+.1f} dB, aigus {styles[choir]['hf']:+.1f} dB, "
                  f"souffle {styles[choir].get('air', 0):+.1f} dB, "
                  f"consonnes {styles[choir]['cons']:+.1f} dB")
        trn = transitions_of(choir)
        if trn:
            styles[choir]["transitions"] = trn          # conduite d'une note à l'autre (transitions.py)
            print(f"{'':14}transitions {trn}")
        tcx = tempo_ctx_of(choir)
        if tcx:
            styles[choir]["tempoCtx"] = tcx             # syllabique / versets plus allants (tempo_context.py)
            print(f"{'':14}tempo syllabique / verset {tcx}")
        if choir in acm:
            d["acoustics"] = acm[choir]
            ac = acoustic_settings(acm[choir], model) if model else None
            if ac:
                styles[choir]["acoustics"] = ac        # acoustique du lieu (réverbération, taille)
            print(f"{'':14}acoustique {acm[choir]['n']} pièces → {ac}")
        br = d["bar_ratio"]
        print(f"{choir:<14}{len(rs):>7}{len(ok):>5}  {d['bpm']:<5} "
              + " ".join(f"{(br[lv][0] or 0):4.2f}" for lv in "1234")
              + f"     {dyn or 0:5.1f}   {ds or 0:4.1f}/{dm or 0:4.1f}")
        print(f"{'':14}cadences {d['cadence']}")
        print(f"{'':14}mot {d['word']}")

    os.makedirs(LEARN, exist_ok=True)
    with open(os.path.join(LEARN, "profiles.json"), "w", encoding="utf-8") as f:
        json.dump(detail, f, ensure_ascii=False, indent=1)
    order = [c for c in LABELS if c in styles] + [c for c in styles if c not in LABELS]
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write("// Généré par tools/learn/profile.py — ne pas modifier à la main.\n"
                "// Profils de style mesurés sur les enregistrements du Liber Usualis\n"
                "// (mesures dérivées uniquement : tempo, repos, legato, nuances, formants,\n"
                "// acoustique du lieu).\n")
        f.write("export const STYLE_PROFILES = ")
        f.write(json.dumps({c: styles[c] for c in order}, ensure_ascii=False, indent=2))
        f.write(";\n")
    print(f"\n→ {os.path.relpath(OUT_JS, ROOT)}  ({len(styles)} profils)")
    for c in order:
        print(f"  {c:<14}", {v: (x["F2"], x["w2"], x["F3"], x["w3"]) for v, x in styles[c]["vowels"].items()})


if __name__ == "__main__":
    main()
