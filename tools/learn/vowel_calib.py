"""vowel_calib.py — couleur des voyelles de NOTRE moteur, mesurée comme le corpus.

    python tools/learn/vowel_calib.py --men rendu-hommes.wav --women rendu-femmes.wav [--gb 3139]

Les rendus doivent être faits SANS correction de voyelles (profil sans
`vowelEq`), sur la pièce dont la timeline GregoBase est donnée (Hodie nobis :
3139). Même chaîne que le corpus (analyze.py) : alignement sur la partition,
spectre moyen au cœur des syllabes, enveloppe cepstrale 0–4 kHz.
Sortie : tools/learn/vowel_calib.json — profile.py en tire, pour chaque
style, une correction par voyelle (écart au réel, relatif à la voyelle
moyenne). Seules des mesures de nos propres rendus y figurent.
"""
import argparse, json, os
import numpy as np
import analyze as A

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--men"); ap.add_argument("--women"); ap.add_argument("--gb", type=int, default=3139)
    a = ap.parse_args()
    tl = json.load(open(os.path.join(A.DATA, "timelines", f"{a.gb}.json")))
    f = os.path.join(HERE, "vowel_calib.json")
    out = json.load(open(f, encoding="utf-8")) if os.path.exists(f) else {}
    for part, path in (("men", a.men), ("women", a.women)):
        if not path:
            continue
        r = A.analyze_one({"path": path, "choir": "moteur"}, tl, A.decode(path))
        if not r.get("ok"):
            raise SystemExit(f"{part} : alignement impossible ({r.get('why')})")
        env = {}
        for v, d in r["vowels"].items():
            e = np.array(d["env_db"]); env[v] = [round(float(x), 2) for x in e - e.max()]
        out[part] = {"gb": a.gb, "frames": {v: d["n"] for v, d in r["vowels"].items()}, "env_db": env}
        print(part, out[part]["frames"])
    json.dump(out, open(f, "w", encoding="utf-8"), indent=1)


if __name__ == "__main__":
    main()
