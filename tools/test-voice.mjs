// test-voice.mjs — moteur vocal : prononciation du latin ecclésiastique et
// placement temporel des phonèmes.   node tools/test-voice.mjs
import assert from "node:assert/strict";
import { test, finish, timeline } from "./harness.mjs";
import { g2pWord } from "../js/voice/latin-g2p.js";
import { buildVoicePlan } from "../js/voice/voice-plan.js";

const ph = (w) => g2pWord(w.split("-"))
  .map((s) => s.onset.join(".") + "[" + (s.nuc || []).join("") + "]" + s.coda.join(".")).join(" | ");

await test("G2P : règles de la prononciation romaine", () => {
  assert.equal(ph("Hó-di-e"), "[o] | d[i] | [e]", "h muet");
  assert.equal(ph("Chri-stus"), "k.r[i] | s.t[u]s", "ch = k");
  assert.equal(ph("cæ-ló-rum"), "tS[e] | l[o] | r[u]m", "c + æ = tch, æ = e");
  assert.equal(ph("Vír-gi-ne"), "v[i]r | dZ[i] | n[e]", "g + i = dj");
  assert.equal(ph("na-sci"), "n[a] | S[i]", "sc + i = ch");
  assert.equal(ph("di-gná-tus"), "d[i] | J[a] | t[u]s", "gn = gn mouillé");
  assert.equal(ph("ex-cél-sis"), "[e]k | S[e]l | s[i]s", "xc + e = k·ch");
  assert.equal(ph("grá-ti-a"), "g.r[a] | ts[i] | [a]", "ti + voyelle = tsi");
  assert.equal(ph("ho-stí-a"), "[o] | s.t[i] | [a]", "pas après s");
  assert.equal(ph("qui-a"), "k.w[i] | [a]", "qu = kw");
  assert.equal(ph("mi-hi"), "m[i] | k[i]", "mihi = miki");
  assert.equal(ph("Ec-ce"), "[e]t | tS[e]", "cc + e = t·tch");
  assert.equal(ph("lau-dá-te"), "l[aw] | d[a] | t[e]", "au diphtongue");
  assert.equal(ph("Al-le-lú-ia"), "[a]l | l[e] | l[u] | j[a]", "i initial devant voyelle = glide");
  assert.equal(ph("e-lé-i-son"), "[e] | l[e] | [i] | s[o]n", "e-le-i-son en 4 syllabes");
});

await test("plan : attaque avant le temps, voyelle sur la note, coda en fin de syllabe", async () => {
  const evs = await timeline("(c4) Chri(g)stus(hg) est.(g) (::)", { voice: true });
  const notes = evs.filter((e) => e.kind === "note");
  const plan = buildVoicePlan(evs);
  const chri = plan.get(notes[0]).segs;
  assert.deepEqual(chri.map((s) => s.ph), ["k", "r", "i"]);
  assert.ok(chri[0].a < 0 && chri[1].b === 0, "k, r avant le temps");
  assert.equal(chri[2].a, 0, "voyelle sur la note");
  const stus1 = plan.get(notes[1]).segs.map((s) => s.ph);
  assert.deepEqual(stus1, ["s", "t", "u"], "attaque s, t de « stus »");
  const stus2 = plan.get(notes[2]);
  assert.deepEqual(stus2.segs.map((s) => s.ph), ["u", "s"], "mélisme : voyelle tenue, coda à la fin");
  const est = plan.get(notes[3]);
  assert.deepEqual(est.segs.map((s) => s.ph), ["e", "s", "t"]);
  assert.ok(est.segs[2].b > notes[3].duration, "« est. » : la coda déborde dans le repos");
  assert.ok(est.release);
});

await test("plan : répercussion des notes répétées, respiration aux barres", async () => {
  const evs = await timeline("(c4) Al(g)le(hhh)lú(g) (::) ia(g)", { voice: true });
  const notes = evs.filter((e) => e.kind === "note");
  const plan = buildVoicePlan(evs);
  const le = notes.filter((e) => e.syllable === "le");
  assert.equal(plan.get(le[0]).rep, 0);
  assert.equal(plan.get(le[1]).rep, 1, "2e h répété : ré-articulation");
  const ia = plan.get(notes[notes.length - 1]).segs;
  assert.equal(ia[0].ph, "breath", "inspiration après la double barre");
  assert.ok(ia[0].b < 0);
});

await test("plan : syllabes liées dans le mot et dans la phrase, détachées aux barres", async () => {
  // syllabes à deux notes : pas de passage syllabique (cf. test suivant)
  const evs = await timeline("(c4) Do(gh)mi(h)nus(g) me(hg)us.(g) (::)", { voice: true });
  const notes = evs.filter((e) => e.kind === "note");
  const plan = buildVoicePlan(evs);
  const seg = (k) => plan.get(notes[k]).segs;
  const mi = seg(2).find((s) => s.ph === "m");
  const me = seg(4).find((s) => s.ph === "m");
  assert.equal(mi.w, 1, "m de « mi » : consonne interne, voix portée");
  assert.equal(me.w, 2, "m de « me » : début de mot, mais lié dans la phrase");
  assert.equal(seg(3).find((s) => s.ph === "s").w, 2, "coda « nus » suivie d'un mot : liée");
  const us = seg(6).find((s) => s.ph === "s");
  assert.equal(us.w, undefined, "coda devant la barre : détachée");
});

await test("plan : passage syllabique lié d'un mot à l'autre, même note à peine ré-articulée", async () => {
  const evs = await timeline("(c4) Do(g)mi(g)nus(g) me(h)us(h) e(h)st.(g) (::)", { voice: true });
  const notes = evs.filter((e) => e.kind === "note");
  const plan = buildVoicePlan(evs);
  assert.ok(notes.every((e) => e.syllabic), "passage syllabique");
  assert.equal(plan.get(notes[3]).segs.find((s) => s.ph === "m").w, 1, "m de « me » : voix portée comme dans un mot");
  assert.ok(plan.get(notes[5]).rep < 0.5, "« e » sur la même note : répercussion légère");
});

await test("style appris : repos aux barres et retenue finale du profil", async () => {
  const gabc = "(c4) Do(g)mi(h)nus(g) (,) me(h)us(g) (;) Al(h)le(g)lu(h)ia.(g) (::)";
  const restAt = (evs, lvl) => evs.filter((e) => e.kind === "rest" && e.barLevel === lvl);
  const base = await timeline(gabc, { voice: true, seed: 3 });
  const long = await timeline(gabc, { voice: true, seed: 3,
    style: { restBeats: { 0: 1.2, 1: 1.2, 2: 1.2, 3: 2.5, 4: 2.5 }, finalLengthening: { 1: 1.4, 2: 1.4 } } });
  const lv = [...new Set(restAt(base, 1).concat(restAt(base, 2)).map((e) => e.barLevel))];
  assert.ok(lv.length > 0, "la pièce test a des barres de niveau 1 ou 2");
  for (const l of lv) {
    const b = restAt(base, l), s = restAt(long, l);
    assert.equal(b.length, s.length);
    // une barre enjambée (temps composé coupé) reste quasi nulle : voulu
    b.forEach((r, k) => assert.ok(r.beats < 0.1 ? s[k].beats < 0.1 : s[k].beats > r.beats,
      `repos de niveau ${l} allongé par le profil`));
  }
  const total = (evs) => evs.reduce((x, e) => x + e.duration, 0);
  assert.ok(total(long) > total(base), "pièce plus longue avec le profil");
});

await test("neumes : clivis et pes doublement pointés (ed.. = e.d.), sommet du torculus arrondi", async () => {
  const notesOf = async (g) => (await timeline(g, { voice: true, seed: 1 })).filter((e) => e.kind === "note");
  const a = await notesOf("(c4) A(ed..) (::)"), b = await notesOf("(c4) A(e.d.) (::)");
  const one = await notesOf("(c4) A(ed.) (::)");
  assert.ok(a[0].beats > one[0].beats * 1.5, "ed.. : la 1re note de la clivis est pointée aussi");
  assert.ok(Math.abs(a[0].beats - b[0].beats) < 0.15 && Math.abs(a[1].beats - b[1].beats) < 0.15,
    "ed.. et e.d. donnent les mêmes valeurs");
  const p = await notesOf("(c4) A(ef..) (::)"), q = await notesOf("(c4) A(e.f.) (::)");
  assert.ok(Math.abs(p[0].beats - q[0].beats) < 0.15 && Math.abs(p[1].beats - q[1].beats) < 0.15,
    "pes : ef.. et e.f. donnent les mêmes valeurs");
  const t = await notesOf("(c4) Do(dfe)mi(gh)nus(g) (::)");
  const top = t[1];
  assert.ok(top.round, "sommet du torculus marqué arrondi");
  assert.ok(top.velocity <= Math.max(t[0].velocity, t[2].velocity) + 1e-9, "sommet pas plus fort que ses voisines");
  assert.ok(!t[0].round && !t[2].round);
});

await test("plan : consonnes doubles, occlusives groupées, s adouci entre voyelles (Liber Usualis)", async () => {
  const cons = async (g) => {
    const evs = await timeline(g, { voice: true });
    const p = buildVoicePlan(evs);
    return evs.filter((e) => p.get(e)).map((e) => p.get(e).segs.filter((s) => !"aeiou".includes(s.ph) && s.ph !== "breath"));
  };
  // « pec-cá-ta » : un seul k, long (coda + attaque), une seule explosion
  const pk = await cons("(c4) Pec(g)cá(h)ta(g) (::)");
  assert.deepEqual(pk.map((n) => n.map((s) => s.ph)), [["p"], ["k"], ["t"]]);
  assert.ok(pk[1][0].gem && pk[1][0].b - pk[1][0].a > 0.06, "k double tenu");
  // « ec-ce » = t·tʃ : tenue puis affriquée, sans explosion du t
  const ec = await cons("(c4) Ec(g)ce(h) (::)");
  assert.deepEqual(ec.map((n) => n.map((s) => s.ph)), [[], ["tS"]]);
  assert.ok(ec[1][0].hold > 0.02);
  // « sanc-tus » : le k n'explose pas devant le t ; consonnes finales marquées
  const sc = await cons("(c4) Sanc(g)tus(h) (::)");
  assert.ok(sc[0].find((s) => s.ph === "k").nob && sc[0].every((s) => s.ph === "s" || s.cd));
  // « mi-se-ri », « e-xér-ci-tus » : s adouci ; « Sanc-tus » initial : non
  assert.ok((await cons("(c4) mi(g)se(h)ri(g) (::)"))[1][0].soft);
  assert.ok((await cons("(c4) e(g)xér(h)ci(g)tus(h) (::)"))[1].find((s) => s.ph === "s").soft);
  assert.ok(!sc[0][0].soft);
});

finish();
