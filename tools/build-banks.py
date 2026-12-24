# build-banks.py — prépare les banques d'échantillons pour le moteur
# VoxClamantis à partir des prises GrandOrgue du jeu d'échantillons, SANS perte :
# sortie FLAC 24 bits stéréo 48 kHz (ffmpeg), mêmes données que la source.
#
# Sémantique GrandOrgue (d'après le fichier .organ du jeu) :
#   A0/NNN.wav  = corps principal : attaque + tenue stable (bouclable)
#   R0..R3/NNN  = relâchements réels (décroissance vers silence), round-robin
#   TA0/TR0     = prises AVEC TRÉMOLO (IsTremulant=1 dans le fichier .organ) :
#                 écartées, le moteur joue sans trémolo
#   R1..R3 ont un MaxKeyPressTime (ms) propre à chaque tuyau : relâchement
#   enregistré après un appui COURT ; R0 (-1) = notes longues. Le manifeste
#   le garde par variante (« maxPress », s) et le moteur choisit le
#   relâchement selon la durée réelle de la note, comme GrandOrgue.
#   A1          = couche d'attaque séparée (absente ici : A0 inclut l'attaque)
#
# Découpage :
#   attack.flac  = début réel de A0 (chiff + établissement), ~0,9 s
#   hold.flac    = corps stable de A0 jusqu'à ~5 s (boucle rarement utile)
#   release.flac = fichier R* complet (queue réelle), allégé des zéros finaux
#
# Usage : python tools/build-banks.py
#         python tools/build-banks.py --annotate   (sans retraiter l'audio :
#           retire les variantes à trémolo et ajoute maxPress aux manifestes)
#         python tools/build-banks.py --loops      (sans tout retraiter :
#           reprend les VRAIES boucles GrandOrgue du chunk « smpl » des
#           prises brutes, au sample près, et rallonge hold si besoin)
#         python tools/build-banks.py --flac [--delete-wav]  (convertit une
#           ancienne sortie WAV en FLAC, vérifiée fichier par fichier)
#         (puis incrémenter CACHE_BUSTER/BANK_VERSION côté JS si besoin)

import io
import json
import math
import os
import re
import struct
import subprocess
import sys
import time
import wave

import numpy as np

ROOT = os.path.join(os.path.dirname(__file__), "..")
SRC = os.path.join(ROOT, "samples", "audio")
DST = os.path.join(ROOT, "samples", "processed")
SR = 48000

STOPS = {
    "principale-8": "Principale 8",
    "flauto-8": "Flauto 8",
    "bordone-8": "Bordone 8",
    "subbasso-16": "Subbasso 16",
}
# dossier des prises dans le fichier .organ (pour MaxKeyPressTime / trémolo)
ORGAN_FOLDER = {
    "principale-8": "GO Principale 8",
    "flauto-8": "P Flauto 8",
    "bordone-8": "PT Bordone 8",
    "subbasso-16": "P Subbasso 16",
}
TREMULANT_TAKES = {"ta0", "tr0"}
# définition GrandOrgue du jeu : premier fichier *.organ à la racine (non versionné)
ORGAN_FILE = next((os.path.join(ROOT, f) for f in sorted(os.listdir(ROOT))
                   if f.lower().endswith(".organ")), os.path.join(ROOT, "jeu.organ"))


def organ_press_times():
    """{(dossier, midi, prise): s | None} d'après les Pipe…Release… de l'orgue."""
    out = {}
    if not os.path.isfile(ORGAN_FILE):
        return out
    kv = {}
    with open(ORGAN_FILE, encoding="latin-1") as fh:
        for line in fh:
            line = line.strip()
            if line.startswith("["):
                kv = {}
            elif "=" in line:
                k, v = line.split("=", 1)
                kv[k] = v
                m = re.fullmatch(r"(Pipe\d+Release\d+)MaxKeyPressTime", k)
                if m and m.group(1) in kv:
                    parts = kv[m.group(1)].replace(chr(92), "/").split("/")
                    try:
                        midi = int(parts[-1].split("-")[0])
                    except ValueError:
                        continue
                    ms = int(v)
                    out[(parts[-3], midi, parts[-2].lower())] = None if ms < 0 else ms / 1000
    return out


def annotate(bank, slug, press):
    """Retire les variantes à trémolo, ajoute maxPress (s, None = notes longues)."""
    folder = ORGAN_FOLDER.get(slug)
    for key, note in bank["notes"].items():
        kept = []
        for v in note["variants"]:
            body_take = v["hold"].split("/")[-2]
            rel_take = v["release"].split("/")[-2] if v.get("release") else None
            if body_take in TREMULANT_TAKES or rel_take in TREMULANT_TAKES:
                continue
            v["maxPress"] = press.get((folder, int(key), rel_take)) if rel_take else None
            kept.append(v)
        note["variants"] = kept or note["variants"]
    return bank


if "--annotate" in sys.argv:
    press = organ_press_times()
    for slug in STOPS:
        path = os.path.join(ROOT, "samples", f"bank-{slug}.json")
        if not os.path.isfile(path):
            continue
        with open(path, encoding="utf-8") as fh:
            bank = json.load(fh)
        annotate(bank, slug, press)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(bank, fh, indent=1, ensure_ascii=False)
        nv = sum(len(n["variants"]) for n in bank["notes"].values())
        print(f"{slug:14s} : {len(bank['notes'])} notes, {nv} variantes (annotées)")
    sys.exit(0)

# Subbasso 16' : le nom de fichier est la note ÉCRITE, le son est une octave
# plus bas -> on cherche l'échantillon +12 (à vérifier à l'écoute)
BANK_MIDI_OFFSET = {"subbasso-16": 12}

ATTACK_DUR = 0.3       # fine couche de « chiff » joué PAR-DESSUS la tenue
HOLD_LEAD = 0.0        # hold = A0 complet depuis 0 : sa propre attaque est
                       # dedans (modèle GrandOrgue : corps continu + couche)
HOLD_MAX = 5.5         # quasi toute la prise : les notes de chant ne bouclent
                       # presque jamais (garde-fou pour les très longues)
HOLD_TAIL_GUARD = 0.2
LOOP_START, LOOP_END = 2.0, 4.0   # zone stable pour la boucle de secours
MAX_TAKES = 8          # toutes les prises par note si possible
RELEASE_MIN_GAIN = 0.5
RELEASE_MAX_GAIN = 2.5
TARGET_RMS = 0.06      # normalisation douce (les prises varient peu)

NAMES = ["do", "do#", "ré", "ré#", "mi", "fa", "fa#", "sol", "sol#", "la", "la#", "si"]


def midi_name(m):
    return f"{NAMES[m % 12]}{math.floor(m / 12) - 1}"


def read_wav_24stereo(path):
    """WAV PCM 24-bit stéréo -> float64 stéréo [-1,1], sans rééchantillonnage."""
    w = wave.open(path, "rb")
    assert w.getsampwidth() == 3 and w.getnchannels() == 2, path
    raw = w.readframes(w.getnframes())
    w.close()
    a = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 6)
    out = np.empty((a.shape[0], 2), dtype=np.float64)
    for c in range(2):
        b = a[:, c * 3:(c + 1) * 3]
        v = (b[:, 0].astype(np.int32)
             | (b[:, 1].astype(np.int32) << 8)
             | (b[:, 2].astype(np.int32) << 16))
        v = np.where(v >= 1 << 23, v - (1 << 24), v)
        out[:, c] = v / float(1 << 23)
    return out


def write_sample(path, x):
    """float64 stéréo [-1,1] -> FLAC 24 bits stéréo (sans perte : mêmes
    échantillons que le WAV 24 bits, ~45 % de sa taille). Encodé par ffmpeg
    depuis un WAV en mémoire."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    buf = io.BytesIO()
    write_wav_24stereo(buf, x)
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "wav", "-i", "-",
                        "-c:a", "flac", "-compression_level", "8", path],
                       input=buf.getvalue(), capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg FLAC {path}: {r.stderr.decode(errors='replace')}")


def sample_frames(path):
    """Nombre d'échantillons d'un fichier audio (WAV ou FLAC)."""
    if path.lower().endswith(".wav"):
        with wave.open(path, "rb") as w:
            return w.getnframes()
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                        "stream=duration_ts", "-of", "csv=p=0", path], capture_output=True, text=True)
    return int(r.stdout.strip())


def pcm_digest(path):
    """MD5 des échantillons décodés (entiers 32 bits) : identité WAV ↔ FLAC."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-map", "0:a", "-c:a", "pcm_s32le",
                        "-f", "md5", "-"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else None


def write_wav_24stereo(path, x):
    """float64 stéréo [-1,1] -> WAV PCM 24-bit stéréo (qualité identique).
    path : chemin ou fichier ouvert en binaire."""
    if isinstance(path, str):
        os.makedirs(os.path.dirname(path), exist_ok=True)
    x = np.clip(x, -1.0, 1.0)
    n = x.shape[0]
    u = (x * float(1 << 23)).astype(np.int32)
    u = np.where(u < 0, u + (1 << 24), u)
    b = np.empty((n, 6), dtype=np.uint8)
    for c in range(2):
        v = u[:, c]
        b[:, c * 3] = v & 0xFF
        b[:, c * 3 + 1] = (v >> 8) & 0xFF
        b[:, c * 3 + 2] = (v >> 16) & 0xFF
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(SR)
        w.writeframes(b.tobytes())


def rms_db(x):
    m = x.mean(axis=1) if x.ndim == 2 else x
    return float(np.sqrt(np.mean(m ** 2))) + 1e-12


def classify_take(x):
    """'release' si la fin est quasi silencieuse, sinon 'sustain'."""
    n = len(x)
    head = rms_db(x[: n // 10])
    tail = rms_db(x[-n // 10:])
    peak = max(rms_db(x[i:i + n // 20]) for i in range(0, n - n // 20, n // 20))
    return "release" if tail < 0.3 * peak else "sustain"


def trim_trailing_silence(x, thresh=0.0008, pad=0.1):
    """Coupe les zéros finaux d'un relâchement (+ marge)."""
    m = np.abs(x).max(axis=1)
    idx = np.nonzero(m > thresh)[0]
    if len(idx) == 0:
        return x
    end = min(len(x), idx[-1] + int(pad * SR))
    return x[:end]


def read_smpl_loop(path):
    """Première boucle du chunk RIFF « smpl » : (début, fin INCLUSE) en
    échantillons, ou None. Ce sont les boucles de l'organier, faites pour
    un raccord sans couture — bien meilleures qu'un point recalculé."""
    with open(path, "rb") as fh:
        d = fh.read()
    i = 12
    while i + 8 <= len(d):
        cid = d[i:i + 4]
        sz = struct.unpack("<I", d[i + 4:i + 8])[0]
        if cid == b"smpl":
            if sz >= 60 and struct.unpack("<I", d[i + 36:i + 40])[0] >= 1:
                _, _, s0, e0, _, _ = struct.unpack("<6I", d[i + 44:i + 68])
                if e0 > s0:
                    return s0, e0
            return None
        i += 8 + sz + (sz & 1)
    return None


def exact_loop(s0, e0):
    """Boucle Web Audio (secondes, loopEnd exclusif) depuis la boucle smpl.
    Pas d'arrondi à la ms : 1 ms = 48 échantillons, le raccord claquerait."""
    return {"start": round(s0 / SR, 7), "end": round((e0 + 1) / SR, 7)}


def loop_point(x, target, search=0.08):
    """Seconde du passage à zéro le plus proche de `target` (secondes).

    Une boucle Web Audio (loopStart/loopEnd) coupant hors passage à zéro
    produit un clic à chaque itération : on cherche le minimum d'amplitude
    dans une fenêtre autour de la cible.
    """
    c = int(target * SR)
    w = int(search * SR)
    lo, hi = max(1, c - w), min(len(x) - 1, c + w)
    seg = np.abs(x[lo:hi]).max(axis=1)
    return (lo + int(np.argmin(seg))) / SR


def process_sustain(x, outdir, slug, smpl=None):
    """A0/TA0 -> attack.flac + hold.flac. Retourne chemins + RMS tenue.
    smpl = boucle (début, fin incluse) du fichier source, s'il y en a une."""
    n = len(x)
    a_end = min(int(ATTACK_DUR * SR), n)
    h_start = min(int(HOLD_LEAD * SR), n - 1)
    h_end = min(n - int(HOLD_TAIL_GUARD * SR), h_start + int(HOLD_MAX * SR))
    if smpl and smpl[1] < n:
        h_end = max(h_end, smpl[1] + 1)   # la tenue doit contenir la boucle
    if h_end <= h_start:
        return None
    attack = x[:a_end]
    hold = x[h_start:h_end]  # h_start = 0 : la tenue inclut la vraie attaque
    hd = len(hold) / SR
    ls = min(LOOP_START, hd * 0.4)
    le = min(LOOP_END, hd - 0.15)
    loop = None
    if smpl and h_start == 0 and smpl[1] < len(hold):
        loop = exact_loop(*smpl)
    elif le - ls >= 0.6:
        snapped = {"start": round(loop_point(hold, ls), 3),
                   "end": round(loop_point(hold, le), 3)}
        # garde-fou : le snapping ne doit pas écraser la zone de boucle
        if snapped["end"] - snapped["start"] >= 0.6:
            loop = snapped

    base = os.path.join(outdir, f"m{cur_midi:03d}", slug)
    write_sample(os.path.join(base, "attack.flac"), attack)
    write_sample(os.path.join(base, "hold.flac"), hold)
    return {
        "attack": f"{base_rel}/m{cur_midi:03d}/{slug}/attack.flac",
        "hold": f"{base_rel}/m{cur_midi:03d}/{slug}/hold.flac",
        "holdLoop": loop,
        "_rms": rms_db(hold),
    }


def process_release(x, outdir, slug):
    """R*/TR0 -> release.flac allégé des zéros finaux."""
    x = trim_trailing_silence(x)
    base = os.path.join(outdir, f"m{cur_midi:03d}", slug)
    write_sample(os.path.join(base, "release.flac"), x)
    return f"{base_rel}/m{cur_midi:03d}/{slug}/release.flac"


cur_midi = 0
def raw_take_file(folder, take, midi):
    """Prise brute samples/audio/<jeu>/<prise>/<midi>-*.wav, ou None."""
    stop_dir = os.path.join(SRC, folder)
    if not os.path.isdir(stop_dir):
        return None
    for d in os.listdir(stop_dir):
        if d.lower() == take.lower():
            for f in os.listdir(os.path.join(stop_dir, d)):
                if f.lower().endswith(".wav") and f.startswith(f"{midi:03d}-"):
                    return os.path.join(stop_dir, d, f)
    return None


if "--flac" in sys.argv:
    # Convertit les échantillons WAV déjà générés en FLAC 24 bits, sans
    # retraiter l'audio : chaque fichier est vérifié (mêmes échantillons
    # décodés) avant de remplacer son chemin dans le manifeste.
    # --delete-wav : supprime ensuite les WAV convertis (régénérables par
    # un build complet depuis samples/audio).
    delete = "--delete-wav" in sys.argv
    for slug in STOPS:
        path = os.path.join(ROOT, "samples", f"bank-{slug}.json")
        if not os.path.isfile(path):
            continue
        with open(path, encoding="utf-8") as fh:
            bank = json.load(fh)
        rels = sorted({v[k] for note in bank["notes"].values() for v in note["variants"]
                       for k in ("attack", "hold", "release") if v.get(k, "").endswith(".wav")})
        before = after = 0
        ok = {}
        for i, rel in enumerate(rels, 1):
            src = os.path.join(ROOT, *rel.split("/"))
            dst = src[:-4] + ".flac"
            if not os.path.isfile(src):
                if os.path.isfile(dst):
                    ok[rel] = rel[:-4] + ".flac"   # déjà converti
                else:
                    print(f"  !! manquant : {rel}")
                continue
            r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-c:a", "flac",
                                "-compression_level", "8", dst], capture_output=True, text=True)
            d1, d2 = pcm_digest(src), pcm_digest(dst)
            if r.returncode != 0 or not d1 or d1 != d2:
                print(f"  !! échec ou différence : {rel} {r.stderr.strip()}")
                if os.path.isfile(dst):
                    os.remove(dst)
                continue
            before += os.path.getsize(src)
            after += os.path.getsize(dst)
            ok[rel] = rel[:-4] + ".flac"
            if i % 50 == 0:
                print(f"  {slug} : {i}/{len(rels)}")
        for note in bank["notes"].values():
            for v in note["variants"]:
                for k in ("attack", "hold", "release"):
                    if v.get(k) in ok:
                        v[k] = ok[v[k]]
        if ok:   # manifeste réécrit seulement s'il change
            bank["build"] = time.strftime("%Y%m%d%H%M%S")   # nouvelle clé de cache côté site
            with open(path, "w", encoding="utf-8") as fh:
                json.dump(bank, fh, indent=1, ensure_ascii=False)
        if delete:
            # WAV jumeau de chaque FLAC référencé (conversion de ce passage
            # ou d'un précédent) : supprimé seulement si identique au FLAC
            flacs = {v[k] for note in bank["notes"].values() for v in note["variants"]
                     for k in ("attack", "hold", "release") if v.get(k, "").endswith(".flac")}
            removed = kept = 0
            for rel in sorted(flacs):
                dst = os.path.join(ROOT, *rel.split("/"))
                src = dst[:-5] + ".wav"
                if not os.path.isfile(src):
                    continue
                d = pcm_digest(dst)
                if d and d == pcm_digest(src):
                    os.remove(src)
                    removed += 1
                else:
                    kept += 1
                    print(f"  !! gardé (différent du FLAC) : {rel[:-5]}.wav")
            print(f"{slug:14s} : {removed} WAV supprimés" + (f", {kept} gardés" if kept else ""))
        mb = 1024 * 1024
        if rels:
            print(f"{slug:14s} : {len(ok)}/{len(rels)} en FLAC, {before / mb:.0f} Mo -> {after / mb:.0f} Mo")
    sys.exit(0)


if "--loops" in sys.argv:
    for slug, folder in STOPS.items():
        path = os.path.join(ROOT, "samples", f"bank-{slug}.json")
        if not os.path.isfile(path):
            continue
        with open(path, encoding="utf-8") as fh:
            bank = json.load(fh)
        done, exact, grown, none = {}, 0, 0, 0
        for note in bank["notes"].values():
            for v in note["variants"]:
                hold_rel = v["hold"]
                if hold_rel not in done:
                    parts = hold_rel.split("/")
                    midi, take = int(parts[-3][1:]), parts[-2]
                    raw = raw_take_file(folder, take, midi)
                    smpl = read_smpl_loop(raw) if raw else None
                    loop = None
                    if smpl:
                        hold_path = os.path.join(ROOT, *parts)
                        cur = sample_frames(hold_path)
                        if smpl[1] + 1 > cur:
                            x = read_wav_24stereo(raw)
                            if smpl[1] < len(x):
                                if hold_path.lower().endswith(".flac"):
                                    write_sample(hold_path, x[:smpl[1] + 1])
                                else:
                                    write_wav_24stereo(hold_path, x[:smpl[1] + 1])
                                grown += 1
                                cur = smpl[1] + 1
                        if smpl[1] < cur:
                            loop = exact_loop(*smpl)
                    done[hold_rel] = loop
                    if loop:
                        exact += 1
                    else:
                        none += 1
                # sans boucle smpl : pas de boucle approximative (elle
                # claquerait) ; le moteur reboucle le buffer en dernier recours
                v["holdLoop"] = done[hold_rel]
        bank["build"] = time.strftime("%Y%m%d%H%M%S")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(bank, fh, indent=1, ensure_ascii=False)
        print(f"{slug:14s} : {exact} boucles exactes, {grown} tenues rallongées, {none} sans boucle")
    sys.exit(0)


base_rel = "samples/processed"
stats = {}

PRESS = organ_press_times()
for slug, folder in STOPS.items():
    base_rel = f"samples/processed/{slug}"  # lu par process_* (global)
    stop_dir = os.path.join(SRC, folder)
    if not os.path.isdir(stop_dir):
        print(f"!! jeu absent : {folder}")
        continue
    takes = sorted(d for d in os.listdir(stop_dir)
                   if os.path.isdir(os.path.join(stop_dir, d)))[:MAX_TAKES]

    # midi -> {take: path}
    notes = {}
    for take in takes:
        tdir = os.path.join(stop_dir, take)
        for f in os.listdir(tdir):
            if not f.lower().endswith(".wav"):
                continue
            try:
                midi = int(f.split("-")[0])
            except ValueError:
                continue
            notes.setdefault(midi, {})[take] = os.path.join(tdir, f)

    bank = {
        "version": 2,
        # identifiant de génération : sert de clé de cache aux échantillons côté
        # navigateur (samplebank.js) — plus de numéro à incrémenter à la main
        "build": time.strftime("%Y%m%d%H%M%S"),
        "name": f"{folder} — prises réelles (FLAC 24 bits stéréo)",
        "license": "Échantillons d'orgue sous licence de leur auteur — vérifier les conditions avant toute diffusion",
        "sampleRate": SR,
        "settings": {
            "maxTransposeSemitones": 6,
            "defaultRank": slug,
            "midiOffset": BANK_MIDI_OFFSET.get(slug, 0),
        },
        "notes": {},
    }
    outdir = os.path.join(DST, slug)
    n_notes = n_vars = 0
    for midi in sorted(notes):
        cur_midi = midi
        bodies, releases = [], []
        for take in sorted(notes[midi]):
            path = notes[midi][take]
            try:
                x = read_wav_24stereo(path)
            except Exception as e:
                print(f"  !! lecture {path}: {e}")
                continue
            kind = classify_take(x)
            tslug = take.lower()
            if kind == "release":
                rel = process_release(x, outdir, tslug)
                releases.append(rel)
            else:
                v = process_sustain(x, outdir, tslug, read_smpl_loop(path))
                if v:
                    bodies.append(v)
        if not bodies or not releases:
            continue
        # variantes = chaque corps × chaque relâchement (chemins partagés)
        variants = []
        for b in bodies:
            for rel in releases[:4]:
                variants.append({
                    "attack": b["attack"],
                    "hold": b["hold"],
                    "release": rel,
                    "holdLoop": b["holdLoop"],
                    "holdLoopFade": 0.02,
                    "releaseLead": 0.12,
                    "releaseFade": 0.02,
                    "attackFade": 0.008,
                    "_rms": b["_rms"],
                })
        # normalisation douce sur la tenue
        for v in variants:
            v["gain"] = round(min(RELEASE_MAX_GAIN,
                                 max(RELEASE_MIN_GAIN,
                                     TARGET_RMS / max(v.pop("_rms"), 1e-6))), 3)
        bank["notes"][str(midi)] = {
            "midi": midi,
            "frequency": round(440 * 2 ** ((midi - 69) / 12), 2),
            "name": midi_name(midi),
            "variants": variants[:8],
        }
        n_notes += 1
        n_vars += len(bank["notes"][str(midi)]["variants"])
    annotate(bank, slug, PRESS)
    bank_path = os.path.join(ROOT, "samples", f"bank-{slug}.json")
    with open(bank_path, "w", encoding="utf-8") as fh:
        json.dump(bank, fh, indent=1, ensure_ascii=False)
    stats[slug] = (n_notes, n_vars)
    print(f"{slug:14s} : {n_notes} notes, {n_vars} variantes -> {bank_path}")

print("termine.", stats)
