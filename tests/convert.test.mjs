// Converting older data (src/scripts/convert-rules.mjs): Class Features rows into leveled
// Supplements rows with everything keyed to them, moved compendium ids, skill ids, and the
// actor's spellbook records onto its profiles.
//
// Run from the module root:  node tests/convert.test.mjs

import assert from "node:assert/strict";

const C = await import(new URL("../src/scripts/convert-rules.mjs", import.meta.url));

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const id = (c) => `Compendium.pf1.class-abilities.Item.${c.repeat(16)}`;
const [A, B, OLD, MOVED] = ["a", "b", "o", "m"].map(id);
const canon = (u) => (u === OLD ? MOVED : u);

/** Apply a result to its input, as the update would. */
function applied(item, out) {
  const flags = { ...item.flags };
  for (const [k, v] of Object.entries(out?.flags ?? {})) v === undefined ? delete flags[k] : (flags[k] = v);
  return {
    flags,
    rows: out?.rows ?? item.rows,
    scripts: item.scripts.map((s) => ({ ...s, category: out?.scripts[s.id] ?? s.category })),
  };
}

const full = {
  flags: {
    classFeatures: [{ level: 1, uuid: A }, { level: 6, uuid: OLD }, { level: 0, uuid: B }],
    renames: [{ tab: "classFeatures", uuid: A, name: "New" }, { tab: "spellSupplements", uuid: B, name: "S" }],
    linkFlags: [{ tab: "classFeatures", uuid: OLD, boolean: ["x"], dictionary: [["k", "v"]] }],
    supplementPrereqs: [{ uuid: OLD, skills: [{ skill: "crf", sub: "Alchemy", ranks: 5 }, { skill: "knowledge", ranks: 3 }] }],
    granted: { itemid: { source: OLD, also: [A], kind: "classFeature" } },
    selections: [{ id: "r", list: [OLD, A] }],
  },
  rows: [{ uuid: B, name: "Plain" }],
  scripts: [
    { id: "s1", category: `pf1el:create:classFeatures:${OLD}` },
    { id: "s2", category: `pf1el:create:spellSupplements:${A}` },
    { id: "s3", category: "use" },
  ],
};

test("class features become leveled rows; a plain row takes the level", () => {
  const out = C.convertItem(full, canon);
  assert.deepEqual(out.rows, [{ uuid: B, name: "Plain", level: 1 }, { uuid: A, level: 1 }, { uuid: MOVED, level: 6 }]);
  assert.ok("classFeatures" in out.flags && out.flags.classFeatures === undefined);
});

test("renames, flags and scripts follow their row", () => {
  const out = C.convertItem(full, canon);
  assert.deepEqual(out.flags.renames.map((r) => [r.tab, r.uuid]), [["supplements", A], ["spellSupplements", B]]);
  assert.deepEqual(out.flags.linkFlags, [{ tab: "supplements", uuid: MOVED, boolean: ["x"], dictionary: [["k", "v"]] }]);
  assert.deepEqual(out.scripts, { s1: `pf1el:create:supplements:${MOVED}` });
});

test("the ledger and picks move with their source, or the engine would replace the item", () => {
  const out = C.convertItem(full, canon);
  assert.deepEqual(out.flags.granted, { itemid: { source: MOVED, also: [A], kind: "classFeature" } });
  assert.deepEqual(out.flags.selections, [{ id: "r", list: [MOVED, A] }]);
});

test("prerequisite skills take their new ids", () => {
  const out = C.convertItem(full, canon);
  assert.deepEqual(out.flags.supplementPrereqs[0].skills, [
    { skill: "craft", sub: "Alchemy", ranks: 5 },
    { skill: "knowledge", ranks: 3 },
  ]);
});

test("a second run changes nothing, and neither does data with nothing old in it", () => {
  assert.equal(C.convertItem(applied(full, C.convertItem(full, canon)), canon), null);
  assert.equal(C.convertItem({}), null);
  assert.equal(C.convertItem({ flags: { renames: [] }, rows: [{ uuid: A }] }, canon), null);
});

test("an empty class features list is just deleted", () => {
  assert.deepEqual(C.convertItem({ flags: { classFeatures: [] }, rows: [] }), {
    flags: { classFeatures: undefined },
    rows: null,
    scripts: {},
  });
});

// ─── Spellbooks ────────────────────────────────────────────────────────────────

const addends = (f) => String(f ?? "").split("+").map((s) => s.trim()).filter((s) => s && s !== "0");
const profile = (over = {}) => ({
  id: "P1", identifier: "primary", classOffset: "", clFormula: "", cantrips: true, asf: false, ...over,
});
const stamp = {
  ability: "int", asf: false, cantrips: false, class: "alchemist", domain: 0, kind: "alchemy", name: "Alchemist",
  progression: "med", psychic: false, type: "prepared",
};

test("a granted book: owner and stamp on the profile, offset term out, cantrips back off", () => {
  const { updates } = C.convertBooks(
    { spellcastingBooks: { F1: { book: "primary", stamp: { ...stamp, clTerm: "-3" } } } },
    [profile({ clFormula: "2 + -3" })],
    addends
  );
  const { psychic, ...kept } = stamp;
  assert.deepEqual(updates, {
    P1: {
      flags: { grantedBy: "F1", stamp: kept },
      fields: { "system.cantrips.enabled": false, "system.cl.formula": "2" },
    },
  });
});

test("a Modify over a Grant: its cantrips value wins", () => {
  const { updates } = C.convertBooks(
    {
      spellcastingBooks: { F1: { book: "primary", stamp } },
      spellcastingMods: { F2: { book: "primary", replaced: { cantrips: { prev: false, applied: true } }, terms: { preparedOffset: "-1" } } },
    },
    [profile()],
    addends
  );
  assert.deepEqual(updates.P1.fields, {});
  assert.deepEqual(updates.P1.flags.modified, {
    replaced: { cantrips: { prev: false, applied: true } },
    terms: { preparedOffset: ["-1"] },
  });
});

test("prestige terms leave the class offset; a hand-written one is reported and kept", () => {
  const ledger = (rec) => ({ spellcastingLedger: { F: { r: { system: "spell", book: "primary", ...rec } } } });
  const p = [profile({ classOffset: "1 + @classes.loremaster.level" })];
  const auto = C.convertBooks(ledger({ term: "@classes.loremaster.level", manual: false }), p, addends);
  assert.deepEqual(auto.updates.P1.fields, { "system.classOffset": "1" });
  const manual = C.convertBooks(ledger({ term: "@classes.loremaster.level", manual: true }), p, addends);
  assert.deepEqual(manual, { updates: {}, manual: ["primary"] });
  // PF1's migration can lose the formula: nothing to take out then.
  assert.deepEqual(C.convertBooks(ledger({ term: "x" }), [profile()], addends).updates, {});
});

test("spell list and level cap; records of a book that no longer exists are dropped", () => {
  const flags = { bookLists: { primary: "cleric", gone: "druid" }, bookMaxLevels: { primary: 6 }, spellcastingMods: {} };
  assert.deepEqual(C.convertBooks(flags, [profile()], addends).updates, {
    P1: { flags: { listTag: "cleric", maxLevel: 6 }, fields: {} },
  });
  assert.deepEqual(C.convertBooks({ spellcastingBooks: { F: { book: "gone", stamp } } }, [profile()], addends).updates, {});
});

console.log(`\n${passed} passed`);
