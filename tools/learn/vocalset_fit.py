"""vocalset_fit.py — table de timbre selon la hauteur (PITCH_TIMBRE de
choir-worklet.js) : corrige notre moteur pour qu'il suive les tendances
mesurées sur VocalSet (vocalset.py).

Sensibilités mesurées en boucle fermée : rendus à sec du moteur avec une
correction connue (oq +0,08 ; fc ×e^0,3 ; souffle ×e^0,5 → sens_*.json),
comparés au rendu de base (ours.json), demi-ton par demi-ton. Pour chaque
demi-ton d autour du centre du pupitre, on résout (moindres carrés
régularisés) la correction qui amène nos tendances (H1−H2, éclat,
harmonicité 2–5 kHz) sur celles de VocalSet, appliquée à 70 % (prudence :
des solistes lyriques ne sont pas des moines), bornée et lissée.

  python tools/learn/vocalset_fit.py           → imprime la table JS
"""
import json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import vocalset as VS

OUT = VS.OUT
PERT = {"oq": 0.08, "fc": 0.3, "br": 0.5}
FT = ["h1h2", "tilt", "hnr"]
LIM = {"oq": 0.12, "fc": 0.45, "br": 0.7}
RIDGE = {"oq": 1 / 0.06 ** 2, "fc": 1 / 0.3 ** 2, "br": 1 / 0.5 ** 2}   # a priori : petites corrections
WEIGHT = 0.7


def load(n):
    return json.load(open(os.path.join(OUT, n + ".json")))


def jacobian(base, g):
    """J[d] (3 mesures × 3 paramètres), dB par unité de paramètre ;
    médiane sur chantres et voyelles, lissée sur ±2 demi-tons"""
    cen = VS.OUR_C[g]
    J = np.zeros((len(VS.REL), 3, 3))
    for pj, p in enumerate(PERT):
        P = load("sens_" + p)
        acc = {d: {f: [] for f in FT} for d in VS.REL}
        for k, bins in P.items():
            if not k.startswith(g + "|") or k not in base:
                continue
            c = cen[int(k.split("|")[1][1:])]
            for m, dv in bins.items():
                b = base[k].get(m)
                d = int(m) - c
                if b is None or d not in acc:
                    continue
                for f in FT:
                    acc[d][f].append((dv[f] - b[f]) / PERT[p])
        for di, d in enumerate(VS.REL):
            for fi, f in enumerate(FT):
                v = [x for dd in range(d - 2, d + 3) if dd in acc for x in acc[dd][f]]
                J[di, fi, pj] = np.median(v) if v else 0
    return J


def fit(g, mv, mo, J):
    x = np.zeros((len(VS.REL), 3))
    for di, d in enumerate(VS.REL):
        cov = mv["feats"]["h1h2"]["cov"][di]
        t = np.array([mv["feats"][f]["f"][di] - mo["feats"][f]["f"][di] for f in FT])
        # moins de 4 chanteurs mesurés à cette hauteur : on se fie moins
        conf = min(1, cov / 4)
        A = np.vstack([J[di] * conf, np.diag([np.sqrt(RIDGE[p]) for p in PERT])])
        y = np.concatenate([t * conf, np.zeros(3)])
        x[di] = np.linalg.lstsq(A, y, rcond=None)[0]
    x *= WEIGHT
    for pj, p in enumerate(PERT):
        v = np.clip(x[:, pj], -LIM[p], LIM[p])
        v = np.convolve(np.pad(v, 1, mode="edge"), [0.25, 0.5, 0.25], "valid")   # lissage
        v -= v[VS.REL.index(0)]                    # le centre reste tel quel
        x[:, pj] = v
    return x


def main():
    V, O = load("vocalset"), load("ours")
    table = {}
    for g in ("men", "women"):
        J = jacobian(O, g)
        print(f"{g} : sensibilités au centre (dB / unité)  [oq fc br]")
        for fi, f in enumerate(FT):
            print(f"   {f:5s} " + " ".join(f"{J[9, fi, pj]:7.1f}" for pj in range(3)))
        mv, mo = VS.model(V, g), VS.model(O, g)
        x = fit(g, mv, mo, J)
        table[g] = {p: [round(float(v), 3) for v in x[:, pj]] for pj, p in enumerate(PERT)}
        # tendance prévue après correction
        print(f"{g} : écart de tendance VocalSet − moteur, avant → prévu après")
        for fi, f in enumerate(FT):
            t = np.array([mv["feats"][f]["f"][di] - mo["feats"][f]["f"][di] for di in range(len(VS.REL))])
            pred = t - np.einsum("dp,dp->d", J[:, fi, :], x)
            print(f"   {f:5s} RMS {np.sqrt(np.mean(t ** 2)):4.1f} → {np.sqrt(np.mean(pred ** 2)):4.1f} dB")
    json.dump(table, open(os.path.join(os.path.dirname(__file__), "pitch_timbre.json"), "w"))
    print("\nconst PITCH_TIMBRE = {")
    for g in ("men", "women"):
        print(f"  {g}: {{")
        for p in PERT:
            print(f"    {p}: [{', '.join(f'{v:g}' for v in table[g][p])}],")
        print("  },")
    print("};")


if __name__ == "__main__":
    main()
