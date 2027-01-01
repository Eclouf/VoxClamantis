// version.js — version du chœur synthétique, affichée dans la pastille de
// l'en-tête (sert aussi à recharger le moteur quand elle change).
//
// 0.16.0  avant les données apprises (commit 789901b)
// 0.17.0  couleur des voyelles apprise
// 0.18.0  + timbre selon la hauteur (VocalSet)
// 0.19.0  + écarts entre chantres (Choral Singing Dataset), moins de souffle
// 0.20.0  + spectre des consonnes (LibriVox) — commit 36056da
// 0.21.0  + attaques et transitions de note à note — commit 40b9d01
// 0.22.0  0.20 + glissé ralenti selon l'écart + attaque après silence de la 0.21
//         + passages syllabiques plus allants et liés, versets / Gloria Patri /
//         psaumes un peu plus allants
// 0.23.0  accélérations syllabique / verset mesurées sur le corpus, par style
//         (≈ −3 % au lieu de −10 % / −7 %)
// 0.24.0  banc d'essai objectif (tools/learn/bench.py) — son identique à la 0.23
// 0.25.0  consonnes liées enfin transmises au moteur (legato des consonnes),
//         consonnes doubles tenues (une explosion), occlusives groupées,
//         consonnes finales sur la voyelle qui précède, s adouci entre
//         voyelles, fricatives voisées pulsées
// 0.26.0  hommes : voyelles selon la hauteur (accord des formants) et le
//         pupitre, apprises sur VocalSet ; couleur par chœur recalibrée
// 0.27.0  accord à la hauteur lissé (plus de sauts de formants d'une note à
//         l'autre : legato), o ouvert, transitions en S entre voyelles,
//         transitions consonantiques selon le lieu, nasalisation anticipée
// 0.28.0  consonnes chantées mesurées sur « Locus iste » (CSD) : s et
//         p, t, k gardent leur durée même liés, s propre à chaque chanteur,
//         r battu avec une vraie micro-occlusion
// 0.29.0  source glottique LF pilotée par Rd ; pôles supérieurs du conduit
//         (la voix n'est plus étouffée au-dessus de 2,5 kHz) ; compression
//         douce au lieu d'un limiteur dur (plus de saturation)
// 0.30.0  hommes : voie parallèle qui remplit le creux entre F2 et F3
//         (≈ 1,5 kHz), F2 du a plus haut (1300 Hz) ; couleur recalibrée
// 0.31.0  brillance de la prise par chœur (aigus de la voix, bruit des
//         consonnes), apprise hors banc d'essai
// 0.32.0  aigus par chœur sur le souffle seul (au-dessus de 5 kHz) : les
//         voyelles ne sont plus éclaircies ; banc d'essai plus fiable
// 0.33.0  souffle rayonné relevé au-dessus de 6 kHz, appris par chœur
// 0.34.0  grave de la prise (sous ~250 Hz) relevé, appris par chœur
// 0.35.0  couleur des voyelles apprise en boucle fermée, hors banc d'essai
// 0.36.0  hauteur des enregistrements corrigée d'une octave (analyse) ;
//         Fontgombault réappris sur la bonne octave
// 0.37.0  place de F1 / F2 par voyelle apprise en boucle fermée, par chœur
export const VERSION = "0.37.0";
