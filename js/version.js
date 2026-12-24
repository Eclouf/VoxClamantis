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
export const VERSION = "0.23.0";
