// test-timeline.mjs — invariants de la timeline (repris des anciens
// scripts d'affichage, désormais vérifiés par assertions).
//   node tools/test-timeline.mjs
import assert from "node:assert/strict";
import { test, timeline, notes, finish } from "./harness.mjs";

const VENI = `(cb4)VE(d)ni,(f') ve(h)ni,(h) Em(h)má(gih)nu(g)el,(f_) (,)
Cap(g)tí(h')vum(f) sol(d)ve(f) Is(gvED)ra(c)el,(d.) (;)
Qui(g) ge(g')mit(d) in(d) ex(e)sí(f_e)li(d)o(c_) (,)
Pri(f)vá(g')tus(h) De(h)i(h) Fí(gih)li(g)o.(f.) (:)

 Gau(j)de,(j_) gau(h)de,(h_) Em(h)má(gih)nu(g)el(f_) (,)
Na(g)scé(h')tur(f) pro(d) te,(f) Is(gvED)ra(c)el.(d.) (::)`;

await test("aucun chevauchement, avec ou sans expression, sur 5 graines", async () => {
  for (let seed = 1; seed <= 5; seed++) {
    for (const expression of [false, true]) {
      const evs = await timeline(VENI, { seed, expression });
      for (let k = 1; k < evs.length; k++) {
        assert.ok(evs[k].start >= evs[k - 1].start + evs[k - 1].duration - 1e-9,
          `graine ${seed}, expr ${expression} : chevauchement à ${k}`);
      }
    }
  }
});

await test("variation humaine bornée à ±12 % (choix délibéré, audit M5)", async () => {
  const ns = notes(await timeline(VENI, { seed: 3 }));
  for (const n of ns) assert.ok(n.jitter >= 0.88 - 1e-9 && n.jitter <= 1.12 + 1e-9, `jitter ${n.jitter}`);
});

await test("cadence finale : la dernière note dure au moins 2 temps", async () => {
  for (let seed = 1; seed <= 5; seed++) {
    const ns = notes(await timeline(VENI, { seed }));
    assert.ok(ns.at(-1).beats >= 2, `graine ${seed} : ${ns.at(-1).beats}`);
  }
});

await test("repos hiérarchisés : barre de phrase/pièce > incise non enjambée", async () => {
  const evs = await timeline(`(c4) a(f') b(g')(,) c(f') d(g')(:) e(f') f(g'.) (::)`);
  const rests = evs.filter((e) => e.kind === "rest");
  const lvl = (n) => rests.find((r) => r.barLevel === n);
  assert.ok(lvl(3).beats > lvl(1).beats, `${lvl(3).beats} vs ${lvl(1).beats}`);
});

await test("repos de phrase : ~2 temps si la suite part au posé, ~1 au lever", async () => {
  const down = (await timeline(`(c4) a(f') b(g.)(:) c(f') d(g.) (::)`)).find((e) => e.barLevel === 3);
  const up = (await timeline(`(c4) a(f') b(g.)(:) c(f) d(g') e(f.) (::)`)).find((e) => e.barLevel === 3);
  assert.ok(down.beats > 1.7 && down.beats < 2.3, `posé ${down.beats}`);
  assert.ok(up.beats > 0.8 && up.beats < 1.2, `lever ${up.beats}`);
});

await test("pressus (ggOf) : un seul ictus, sur la 1re note de la paire", async () => {
  const ns = notes(await timeline(`(c4) a(f) b(ggOf) c(g.)`));
  const p = ns.findIndex((e) => e.rhythm.isPressus);
  assert.ok(p > 0);
  assert.ok(ns[p - 1].rhythm.ictic && !ns[p].rhythm.ictic);
});

await test("quilisma : jamais ictique ; la note précédente est ictique et allongée", async () => {
  const ns = notes(await timeline(`(c4) a(f) b(gwj) c(h.)`));
  const q = ns.findIndex((e) => e.marks.quilisma);
  assert.ok(q > 0 && !ns[q].rhythm.ictic);
  assert.ok(ns[q - 1].rhythm.ictic);
  assert.ok(ns[q - 1].beats >= 1.5, `note avant quilisma : ${ns[q - 1].beats}`);
});

await test("barres consécutives et neumes sans texte : la timeline reste valide", async () => {
  const evs = await timeline(`(cb4)A(c)(,) (de) B(fgh)(;) (ij) C(kl)(:) (mn) D(op)(::)`);
  assert.ok(evs.every((e) => Number.isFinite(e.start) && e.duration >= 0));
  assert.equal(evs.filter((e) => e.kind === "rest").length, 4);
});

finish();
