"""corpus.py — inventaire des enregistrements et rattachement aux GABC de GregoBase.

    python tools/learn/corpus.py "X:/- Grégorien/Enregistrements/01 - Liber Usualis"

Entrées :
  - un dossier d'enregistrements rangés « .../<chœur>/<n> <Type> <Incipit>.mp3 » (ou .wav, .flac)
    (le chœur peut aussi être entre parenthèses dans le nom du fichier) ;
  - data/learn/gregobase.json.gz : copie nocturne de GregoBase (CC0),
    https://gregobase.net/downloads/gregobase.json.gz
Sorties (data/learn/, hors dépôt) :
  - corpus.json : une entrée par enregistrement (chœur, type, incipit, chant
    GregoBase retenu, score de confiance) ;
  - gabc/<id>.gabc : partitions GregoBase utilisées.
Aucun son n'est copié : seuls les chemins des enregistrements sont notés.
"""
import gzip, json, os, re, sys, unicodedata
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "data", "learn")

CHOIRS = ["Dom Gajard", "Dom Claire", "Solesmes", "Fontgombault", "Triors", "ICRSS", "Argentan", "Randol",
          "Le Barroux", "Kergonan", "Ligugé", "Wisques", "Clervaux", "Hautecombe"]
# type de pièce (début du nom de fichier) → usage GregoBase
TYPES = {
    "intr": "in", "introit": "in", "grad": "gr", "alleluia": "al", "all": "al", "offert": "of",
    "comm": "co", "tract": "tr", "resp": "re", "ant": "an", "hymn": "hy", "hymne": "hy", "seq": "se",
    "magnif": "an", "invit": "an", "kyrie": "ky", "gloria": "ky", "sanctus": "ky", "agnus": "ky",
    "credo": "ky", "ite": "ky", "benedicamus": "ky", "asperges": "an", "vidi": "an",
}
PREF_SOURCES = {3: 3, 2: 2, 1: 1}      # Liber Usualis 1961, Graduale 1961, Graduale 1908


def norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.replace("æ", "ae").replace("œ", "oe").replace("j", "i").replace("y", "i")
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return [t for t in s.split() if t]


def parse(path, base):
    rel = os.path.relpath(path, base).replace("\\", "/")
    parts = rel.split("/")
    name = os.path.splitext(parts[-1])[0]
    choir = None
    for p in reversed(parts[:-1]):
        for c in CHOIRS:
            if c.lower() in p.lower():
                choir = c
                break
        if choir:
            break
    m = re.search(r"\(([^)]*)\)\s*$", name)
    if m:
        inner = m.group(1)
        if not choir:
            choir = next((c for c in CHOIRS if c.lower() in inner.lower()), None)
        name = name[: m.start()].strip()
    if choir == "Solesmes" and "gajard" in rel.lower():
        choir = "Dom Gajard"
    name = re.sub(r"^\d+[a-z]?[\s._-]+", "", name)
    toks = name.split()
    typ = toks[0].lower().rstrip(".") if toks else ""
    usage = TYPES.get(typ)
    if usage == "ky":
        incipit = name                                   # « Kyrie IV », « Agnus Dei I »
    else:
        rest = toks[1:] if usage else toks
        while rest and re.fullmatch(r"\d+", rest[0]):         # « Ant 1 Rex pacificus »
            rest = rest[1:]
        incipit = " ".join(rest)
    return {
        "path": rel, "section": parts[0], "feast": parts[1] if len(parts) > 2 else "",
        "choir": choir or "?", "type": typ, "usage": usage, "incipit": incipit,
    }


def load_gregobase():
    d = json.load(gzip.open(os.path.join(DATA, "gregobase.json.gz")))
    chants = []
    for c in d["chants"]:
        if not c.get("gabc") or str(c.get("copyrighted")) == "True" or c.get("duplicate_of") not in (None, "None"):
            continue
        srcs = c["sources"] if isinstance(c["sources"], list) else []
        pref = max([PREF_SOURCES.get(s.get("id"), 0) for s in srcs] or [0])
        chants.append({"id": int(c["id"]), "incipit": c["incipit"] or "", "usage": c["usage"],
                       "mode": c.get("mode"), "pref": pref, "toks": norm(c["incipit"] or ""), "gabc": c["gabc"],
                       "version": c.get("version")})
    return chants


def kyriale_key(toks):
    out = []
    for t in toks:                                        # « xviia » → « xvii a »
        m = re.fullmatch(r"([ivxl]+)([abc])", t)
        out += [m.group(1), m.group(2)] if m else [t]
    toks = [t for t in out if t not in ("dei", "missa", "est", "eleison", "a")]
    return " ".join(toks)


def match(entry, chants):
    if not entry["usage"]:
        return None, 0
    ft = norm(entry["incipit"])
    if not ft:
        return None, 0
    best, bscore = None, 0
    for c in chants:
        if c["usage"] != entry["usage"] and not (entry["usage"] == "an" and c["usage"] in ("an", "ps", "ca")):
            continue
        if entry["usage"] == "ky":
            ok = kyriale_key(c["toks"]) == kyriale_key(ft)
            score = 10 if ok else 0
        else:
            g = c["toks"]
            n = 0
            while n < min(len(g), len(ft)) and g[n] == ft[n]:
                n += 1
            # préfixe complet de l'un dans l'autre ; au moins 2 mots (ou 1 mot long)
            full = n == len(ft) or n == len(g)
            if not full or n == 0 or (n == 1 and len(ft[0]) < 6 and len(ft) > 1):
                continue
            score = n + (0.5 if n == len(ft) else 0)
        if score <= 0:
            continue
        key = (score, c["pref"], c["version"] in ("Solesmes", "Vatican"))
        if not best or key > best[0]:
            best = (key, c)
    if not best:
        return None, 0
    return best[1], best[0][0]


def gabc_text(c):
    g = c["gabc"]
    if isinstance(g, str):
        try:
            g = json.loads(g)
        except ValueError:
            return g
    els = g.get("elements", []) if isinstance(g, dict) else []
    body = "\n".join(e["content"] for e in els if e.get("type") == "gabc")
    head = f"name: {c['incipit']};\nmode: {c['mode'] or ''};\ngregobase: {c['id']};\n%%\n"
    return head + body


def main():
    base = sys.argv[1]
    files = []
    for dp, _, fns in os.walk(base):
        for fn in fns:
            if fn.startswith("._") or not fn.lower().endswith((".mp3", ".wav", ".flac")):
                continue
            files.append(os.path.join(dp, fn))
    chants = load_gregobase()
    os.makedirs(os.path.join(DATA, "gabc"), exist_ok=True)
    out = []
    for f in sorted(files):
        e = parse(f, base)
        c, score = match(e, chants)
        if c:
            e.update(gb_id=c["id"], gb_incipit=c["incipit"], gb_mode=c["mode"], gb_pref=c["pref"], score=score)
            p = os.path.join(DATA, "gabc", f"{c['id']}.gabc")
            if not os.path.exists(p):
                with open(p, "w", encoding="utf-8") as fh:
                    fh.write(gabc_text(c))
        out.append(e)
    json.dump({"base": base, "items": out}, open(os.path.join(DATA, "corpus.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    n = len(out); ok = sum(1 for e in out if e.get("gb_id"))
    print(f"{n} enregistrements, {ok} rattachés à GregoBase ({ok * 100 // max(1, n)} %)")
    print("par chœur :", Counter(e["choir"] for e in out if e.get("gb_id")).most_common())
    print("non rattachés par type :", Counter(e["type"] for e in out if not e.get("gb_id")).most_common(15))


if __name__ == "__main__":
    main()
