// The engine (src/scripts/engine.mjs) against an in-memory actor: leveled rows on features and
// classes, renames, row flags, create scripts, prerequisites, archetypes, level-down, class
// deletion, granted and modified spellbooks, and the pause until older data is converted. PF1's own part (granting a class's
// leveled rows, removing them on level-down, deleting children with their parent) is imitated.
//
// Run from the module root:  node tests/engine.test.mjs

import assert from "node:assert/strict";

const ID = "pf1-enhanced-links";

// ─── Foundry, as far as the engine needs it ─────────────────────────────────────

const DEL = Symbol("del");
class Replace { constructor(value) { this.value = value; } }
globalThis._del = DEL;
globalThis._replace = (v) => new Replace(v);
globalThis._loc = (key) => key;
Math.clamp ??= (n, a, b) => Math.min(Math.max(n, a), b);

const isPlain = (v) => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
const clone = (v) => (v instanceof Set ? [...v] : Array.isArray(v) ? v.map(clone) : isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
const getProperty = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
function setProperty(o, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  for (const k of keys) o = isPlain(o[k]) ? o[k] : (o[k] = {});
  o[last] = value;
}
const hasProperty = (o, path) => {
  for (const k of path.split(".")) {
    if (o === null || typeof o !== "object" || !(k in o)) return false;
    o = o[k];
  }
  return true;
};
const flattenObject = (o, pre = "") =>
  Object.entries(o).reduce((out, [k, v]) => (isPlain(v) && Object.keys(v).length ? { ...out, ...flattenObject(v, `${pre}${k}.`) } : { ...out, [pre + k]: v }), {});
function merge(target, key, value) {
  if (value === DEL) delete target[key];
  else if (value instanceof Replace) target[key] = clone(value.value);
  else if (isPlain(value)) {
    if (!isPlain(target[key])) target[key] = {};
    for (const [k, v] of Object.entries(value)) merge(target[key], k, v);
  } else target[key] = clone(value);
}

globalThis.foundry = {
  utils: {
    getProperty, setProperty, hasProperty, flattenObject, deepClone: clone,
    isEmpty: (o) => !o || Object.keys(o).length === 0,
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    escapeHTML: (s) => s,
    buildRelativeUuid: (doc) => `.Item.${doc.id}`,
  },
  applications: {
    api: { ApplicationV2: class {}, DialogV2: class {}, HandlebarsApplicationMixin: (C) => C },
    handlebars: { loadTemplates() {}, renderTemplate() {} }, instances: new Map(),
  },
};

const hooks = {};
const on = (name, fn) => (hooks[name] ??= []).push(fn);
const fire = (name, ...args) => (hooks[name] ?? []).map((fn) => fn(...args));
globalThis.Hooks = { on, once: on, callAll: fire };
const wraps = {};
globalThis.libWrapper = { register: (_id, path, fn) => (wraps[path] = fn) };

const settings = {};
const user = { id: "gm", isSelf: true, isGM: true, isActiveGM: true };
const sources = new Map();
globalThis.fromUuid = async (uuid) => sources.get(uuid) ?? null;
globalThis.fromUuidSync = (uuid) => sources.get(uuid) ?? null;
globalThis.ui = { notifications: { warn() {}, info() {}, error: console.error } };
globalThis.CONFIG = { Item: { dataModels: { feat: {}, class: {}, buff: {}, race: {}, spell: {}, skill: {}, spellcasting: {}, loot: { isPhysical: true } } } };
globalThis.CONST = { SORT_INTEGER_DENSITY: 100000 };
globalThis.game = {
  ready: true, user, users: { activeGM: user }, packs: [], items: { fromCompendium: (doc) => ({ ...clone(doc.data), _stats: { compendiumSource: doc.uuid } }) },
  i18n: { lang: "en" },
  settings: {
    register: (_id, key, { default: d }) => (settings[key] ??= d),
    registerMenu() {},
    get: (_id, key) => settings[key],
    set: async (_id, key, v) => (settings[key] = v),
  },
};
const ran = [];
class ScriptCall {
  constructor(data, { parent }) { Object.assign(this, { data, parent }); }
  async execute() { ran.push([this.data.name, this.parent.name]); }
}
globalThis.pf1 = {
  config: { sheetSections: { features: {} }, featTypes: {}, featTypesPlurals: {}, spellcasting: { type: { prepared: {}, spontaneous: {} }, scale: { low: {}, med: {}, high: {} }, kind: {} } },
  utils: { internal: { uniformUuid: (u) => u }, createTag: (s) => s.toLowerCase().replace(/\W+(\w)/g, (_, c) => c.toUpperCase()) },
  models: { components: { ScriptCall }, action: { ItemAction: class {} } },
  applications: { actor: { abstract: { ActorSheetPF: { DEFAULT_OPTIONS: { actions: { browse() {} } } } } }, item: { abstract: { ItemSheetPF: { DEFAULT_OPTIONS: { actions: { deleteLink() {} } }, TABS: { links: { tabs: [] } } } } } },
  registry: {},
};

// ─── Documents ─────────────────────────────────────────────────────────────────

let serial = 0;
const ops = { created: 0, deleted: 0, updated: 0 };

class Item {
  constructor(data, actor) {
    this._source = clone(data);
    this._source._id ??= `item${String(++serial).padStart(12, "0")}`;
    this.parent = this.actor = actor;
    this.prepare();
  }
  prepare() {
    const s = clone(this._source);
    s.flags ??= {};
    s.system ??= {};
    s.system.links ??= {};
    if (s.type === "class" || s.type === "feat") s.system.tag ||= pf1.utils.createTag(s.name);
    s.system.flags = { dictionary: {}, ...s.system.flags, boolean: new Set(s.system.flags?.boolean ?? []) };
    Object.assign(this, { name: s.name, type: s.type, flags: s.flags, system: s.system, img: "", sort: s.sort ?? 0, _stats: s._stats ?? {} });
  }
  get id() { return this._source._id; }
  get _id() { return this.id; }
  get uuid() { return `Actor.a.Item.${this.id}`; }
  get actions() { return new Map(); }
  get scriptCalls() {
    return Object.entries(this.system.scriptCalls ?? {}).map(([id, sc]) => ({ id, ...sc, toObject: () => sc }));
  }
  getFlag(scope, key) { return getProperty(this.flags[scope] ?? {}, key); }
  hasItemBooleanFlag(f) { return this.system.flags.boolean.has(f); }
  toObject() { return clone(this._source); }
  getRollData() { return {}; }
  async update(u, o) { return this.actor.updateEmbeddedDocuments("Item", [{ ...u, _id: this.id }], o); }
  async setFlag(s, k, v) { return this.update({ [`flags.${s}.${k}`]: v }); }
}
class Items extends Map {
  [Symbol.iterator]() { return this.values(); }
  filter(f) { return [...this].filter(f); }
  map(f) { return [...this].map(f); }
  find(f) { return [...this].find(f); }
  some(f) { return [...this].some(f); }
}
class Actor {
  constructor() { Object.assign(this, { id: `actor${++serial}`, name: "Tester", items: new Items(), flags: {}, isOwner: true, bab: 0 }); }
  get uuid() { return `Actor.${this.id}`; }
  get itemTypes() { return new Proxy({}, { get: (_t, type) => this.items.filter((i) => i.type === type) }); }
  get classes() { return Object.fromEntries(this.itemTypes.class.map((c) => [c.system.tag, { level: c.system.level, _id: c.id, name: c.name }])); }
  get system() { return { attributes: { hd: { total: 0 }, bab: { total: this.bab } } }; }
  getFlag(scope, key) { return getProperty(this.flags[scope] ?? {}, key); }
  render() {}
  async update(changes) {
    for (const [path, value] of Object.entries(changes)) {
      const data = {};
      setProperty(data, path, value);
      for (const [k, v] of Object.entries(data)) merge(this, k, v);
    }
  }
  async createEmbeddedDocuments(_t, list, options = {}) {
    await null;
    const made = list.map((d) => new Item(d, this));
    for (const item of made) {
      this.items.set(item.id, item);
      ops.created++;
    }
    for (const item of made) {
      if (item.type === "class") levelChange(this, item, 0, item.system.level);
      fire("createItem", item, options, user.id);
    }
    return made;
  }
  async updateEmbeddedDocuments(_t, list, options = {}) {
    await null;
    for (const { _id, ...changes } of list) {
      const item = this.items.get(_id);
      assert.ok(item, `update of a missing item ${_id}`);
      const was = item.system.level;
      const changed = {};
      for (const [path, value] of Object.entries(changes)) {
        setProperty(changed, path, value);
        const keys = path.split(".");
        const last = keys.pop();
        let at = item._source;
        for (const k of keys) at = isPlain(at[k]) ? at[k] : (at[k] = {});
        merge(at, last, value);
      }
      ops.updated++;
      item.prepare();
      const opts = { ...options, pf1: { item: { [_id]: { level: was } } } };
      if (item.type === "class" && changed.system?.level !== undefined) levelChange(this, item, was, item.system.level);
      fire("updateItem", item, changed, opts, user.id);
    }
  }
  async deleteEmbeddedDocuments(_t, ids, options = {}) {
    await null;
    const gone = [];
    for (const id of ids) {
      const item = this.items.get(id);
      assert.ok(item, `delete of a missing item ${id}`);
      this.items.delete(id);
      ops.deleted++;
      gone.push(item);
    }
    for (const item of gone) fire("deleteItem", item, options, user.id);
    // PF1 deletes a parent's children, and what a class granted.
    const next = new Set(
      gone.flatMap((item) => [
        ...(item.system.links.children ?? []).map((l) => l.uuid.split(".").pop()),
        ...(item.type === "class" ? Object.keys(item.getFlag("pf1", "links.classAssociations") ?? {}) : []),
      ])
    );
    const left = [...next].filter((id) => this.items.has(id));
    if (left.length) await this.deleteEmbeddedDocuments("Item", left, options);
  }
}
globalThis.Item = Item;
globalThis.Actor = Actor;

/** PF1's class level change, through this module's wrap. */
function levelChange(actor, cls, from, to) {
  const model = { parent: cls, links: cls.system.links };
  const pf1Own = async (cur, next) => {
    const assoc = cls.getFlag("pf1", "links.classAssociations") ?? {};
    if (next > cur) {
      const rows = (model.links.supplements ?? []).filter((r) => r.level > cur && r.level <= next);
      if (!rows.length) return;
      const data = rows.map((r) => {
        const d = game.items.fromCompendium(sources.get(r.uuid));
        setProperty(d, "system.class", cls.system.tag);
        return d;
      });
      const made = await actor.createEmbeddedDocuments("Item", data);
      await cls.update(Object.fromEntries(made.map((m, i) => [`flags.pf1.links.classAssociations.${m.id}`, rows[i].level])));
    } else {
      const ids = Object.entries(assoc).filter(([id, l]) => l > next && actor.items.has(id)).map(([id]) => id);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
      const keys = Object.entries(assoc).filter(([, l]) => l > next).map(([id]) => [`flags.pf1.links.classAssociations.${id}`, DEL]);
      if (keys.length) await cls.update(Object.fromEntries(keys));
    }
  };
  return wraps["pf1.models.item.ClassModel.prototype._onLevelChange"].call(model, pf1Own, from, to);
}

// ─── The module ────────────────────────────────────────────────────────────────

const load = (name) => import(new URL(`../src/scripts/${name}.mjs`, import.meta.url));
for (const name of ["enhanced-links", "engine", "supplements", "selections-picker"]) await load(name);
fire("init");
fire("setup");
settings.convertedV14 = true;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Let every queued write land. */
async function settle() {
  let seen;
  do {
    seen = JSON.stringify(ops);
    await tick(2);
    await tick(2);
  } while (JSON.stringify(ops) !== seen);
}

let n = 0;
function source(name, { system = {}, flags = {}, type = "feat" } = {}) {
  const uuid = `Compendium.t.p.Item.${String(++n).padStart(16, "0")}`;
  sources.set(uuid, {
    uuid, type, name, system,
    data: { name, type, system: { subType: "classFeat", ...system }, flags: { [ID]: flags } },
  });
  return uuid;
}
const row = (uuid, level) => ({ uuid, level });
const names = (actor) => actor.items.map((i) => i.name).sort();
const named = (actor, name) => actor.items.find((i) => i.name === name);
const add = async (actor, ...data) => {
  const made = await actor.createEmbeddedDocuments("Item", data);
  await settle();
  return made;
};
const setLevel = async (cls, level) => {
  await cls.update({ "system.level": level });
  await settle();
};
const sorcerer = (supplements = [], flags = {}, level = 1) => ({
  name: "Sorcerer", type: "class", system: { level, links: { supplements } }, flags: { [ID]: flags },
});
const feature = (name, supplements, flags = {}, system = {}) => ({
  name, type: "feat", system: { subType: "classFeat", class: "sorcerer", links: { supplements }, ...system }, flags: { [ID]: flags },
});

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
  } catch (err) {
    console.log(`FAILED - ${name}`);
    throw err;
  }
  passed++;
  console.log(`ok - ${name}`);
}

// ─── Tests ─────────────────────────────────────────────────────────────────────

const [claws, resist, wings] = [source("Claws"), source("Resistances"), source("Wings")];

await test("a feature's rows arrive and go with the class level, once", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer());
  await add(actor, feature("Bloodline", [row(claws, 1), row(resist, 3), row(wings, 15)]));
  assert.deepEqual(names(actor), ["Bloodline", "Claws", "Sorcerer"]);
  await setLevel(cls, 15);
  assert.deepEqual(names(actor), ["Bloodline", "Claws", "Resistances", "Sorcerer", "Wings"]);
  await setLevel(cls, 3);
  assert.deepEqual(names(actor), ["Bloodline", "Claws", "Resistances", "Sorcerer"]);
  assert.equal(named(actor, "Claws").system.class, "sorcerer");
});

await test("a feature added before its class gets its rows when the class comes", async () => {
  const actor = new Actor();
  await add(actor, feature("Bloodline", [row(claws, 1)]));
  assert.deepEqual(names(actor), ["Bloodline"]);
  await add(actor, sorcerer());
  assert.deepEqual(names(actor), ["Bloodline", "Claws", "Sorcerer"]);
});

await test("rename, flags and create script on a feature's leveled row", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer());
  ran.length = 0;
  await add(actor, feature("Bloodline", [row(resist, 3)], {
    renames: [{ tab: "supplements", uuid: resist, name: "Draconic Resistances" }],
    linkFlags: [{ tab: "supplements", uuid: resist, boolean: ["draconic"], dictionary: [["energy", "fire"]] }],
  }, { scriptCalls: { s1: { name: "hello", category: `pf1el:create:supplements:${resist}`, type: "script" } } }));
  assert.deepEqual(ran, []);
  await setLevel(cls, 3);
  const item = named(actor, "Draconic Resistances");
  assert.ok(item);
  assert.ok(item.system.flags.boolean.has("draconic"));
  assert.equal(item.system.flags.dictionary.energy, "fire");
  assert.equal(item.system.tag, "resistances");
  assert.deepEqual(ran, [["hello", "Draconic Resistances"]]);
});

await test("a class's plain rows stay PF1's; a customized one is the engine's, once", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer([row(claws, 1), row(resist, 3)], {
    renames: [{ tab: "supplements", uuid: resist, name: "Renamed" }],
  }));
  assert.deepEqual(names(actor), ["Claws", "Sorcerer"]);
  assert.equal(named(actor, "Claws").getFlag(ID, "grantParent"), undefined);
  await setLevel(cls, 3);
  assert.deepEqual(names(actor), ["Claws", "Renamed", "Sorcerer"]);
  assert.equal(named(actor, "Renamed").getFlag(ID, "grantParent"), cls.id);
  await setLevel(cls, 1);
  assert.deepEqual(names(actor), ["Claws", "Sorcerer"]);
});

await test("a prerequisite on a leveled row holds it back", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer());
  await add(actor, feature("Bloodline", [row(claws, 1)], { supplementPrereqs: [{ uuid: claws, bab: 2 }] }));
  assert.deepEqual(names(actor), ["Bloodline", "Sorcerer"]);
  actor.bab = 2;
  await setLevel(cls, 4);
  assert.deepEqual(names(actor), ["Bloodline", "Claws", "Sorcerer"]);
});

await test("an archetype: the replaced row never arrives, its own do; removed, the row returns", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer([row(claws, 1), row(resist, 5)]));
  const [arch] = await add(actor, feature("Archetype", [row(wings, 5)], { archetype: { replaces: true, excluded: [resist, claws] } }));
  assert.deepEqual(names(actor), ["Archetype", "Sorcerer"]);
  await setLevel(cls, 5);
  assert.deepEqual(names(actor), ["Archetype", "Sorcerer", "Wings"]);
  await actor.deleteEmbeddedDocuments("Item", [arch.id]);
  await settle();
  assert.deepEqual(names(actor), ["Claws", "Resistances", "Sorcerer"]);
  await setLevel(cls, 4);
  assert.deepEqual(names(actor), ["Claws", "Sorcerer"]);
});

await test("an archetype replaces a customized class row too, and it returns customized", async () => {
  const actor = new Actor();
  const renames = [{ tab: "supplements", uuid: claws, name: "Renamed" }];
  await add(actor, sorcerer([row(claws, 1)], { renames }));
  assert.deepEqual(names(actor), ["Renamed", "Sorcerer"]);
  const [arch] = await add(actor, feature("Archetype", [], { archetype: { replaces: true, excluded: [claws] } }));
  assert.deepEqual(names(actor), ["Archetype", "Sorcerer"]);
  await actor.deleteEmbeddedDocuments("Item", [arch.id]);
  await settle();
  assert.deepEqual(names(actor), ["Renamed", "Sorcerer"]);
});

await test("a row PF1 already granted is taken over when it is customized, not doubled", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer([row(claws, 1)]));
  const before = named(actor, "Claws").id;
  await cls.setFlag(ID, "linkFlags", [{ tab: "supplements", uuid: claws, boolean: ["x"], dictionary: [] }]);
  await settle();
  assert.deepEqual(names(actor), ["Claws", "Sorcerer"]);
  assert.equal(named(actor, "Claws").id, before);
});

await test("two features granting the same thing share it; it goes with the last", async () => {
  const actor = new Actor();
  await add(actor, sorcerer());
  const [one] = await add(actor, feature("One", [row(claws, 1)]));
  const [two] = await add(actor, feature("Two", [row(claws, 1)]));
  assert.deepEqual(names(actor), ["Claws", "One", "Sorcerer", "Two"]);
  await actor.deleteEmbeddedDocuments("Item", [one.id]);
  await settle();
  assert.deepEqual(names(actor), ["Claws", "Sorcerer", "Two"]);
  await actor.deleteEmbeddedDocuments("Item", [two.id]);
  await settle();
  assert.deepEqual(names(actor), ["Sorcerer"]);
});

await test("deleting the class takes its archetype and grants, and nothing else", async () => {
  const actor = new Actor();
  const [cls] = await add(actor, sorcerer([row(resist, 1)]));
  await add(actor, feature("Archetype", [row(wings, 1)], { archetype: { replaces: true, excluded: [resist] } }));
  await add(actor, { name: "Dodge", type: "feat", system: { subType: "feat" } });
  assert.deepEqual(names(actor), ["Archetype", "Dodge", "Sorcerer", "Wings"]);
  await actor.deleteEmbeddedDocuments("Item", [cls.id]);
  await settle();
  assert.deepEqual(names(actor), ["Dodge"]);
});

// ─── Spellbooks ────────────────────────────────────────────────────────────────

const book = (over = {}) => ({ spellcasting: { mode: "grant", book: { type: "spontaneous", progression: "high", ability: "cha", spells: "arcane", ...over } } });
const books = (actor) => actor.itemTypes.spellcasting;

await test("a feature's own spellbook comes and goes with it, and its spells are found again", async () => {
  const actor = new Actor();
  await add(actor, sorcerer());
  const [casting] = await add(actor, feature("Spells", [], book({ cantrips: false, listTag: "wizard" })));
  const [made] = books(actor);
  assert.equal(made.system.identifier, "spells");
  assert.equal(made.system.class, "sorcerer");
  assert.equal(made.system.cantrips.enabled, false);
  assert.equal(made.getFlag(ID, "listTag"), "wizard");
  await add(actor, { name: "Fireball", type: "spell", system: { profile: "spells", level: 3 } });
  await actor.deleteEmbeddedDocuments("Item", [casting.id]);
  await settle();
  assert.equal(books(actor).length, 0);
  await add(actor, feature("Spells", [], book()));
  assert.deepEqual(books(actor).map((b) => b.system.identifier), ["spells"]);
});

await test("a hand edit on the book stays until the feature's own setting changes", async () => {
  const actor = new Actor();
  await add(actor, sorcerer());
  const [casting] = await add(actor, feature("Spells", [], book()));
  await books(actor)[0].update({ name: "Mine" });
  await casting.update({ [`flags.${ID}.spellcasting.book.ability`]: "int" });
  await settle();
  assert.equal(books(actor)[0].name, "Mine");
  assert.equal(books(actor)[0].system.ability, "int");
});

await test("an archetype that swaps the casting feature takes over the book's spells, and back", async () => {
  const actor = new Actor();
  const base = source("Sorcerer Spells", { flags: book() });
  await add(actor, sorcerer([row(base, 1)]));
  await add(actor, { name: "Fireball", type: "spell", system: { profile: "sorcererSpells", level: 3 } });
  assert.deepEqual(books(actor).map((b) => b.system.identifier), ["sorcererSpells"]);
  const [arch] = await add(actor, feature("Wise Casting", [], { ...book({ ability: "wis" }), archetype: { replaces: true, excluded: [base] } }));
  assert.deepEqual(books(actor).map((b) => [b.name, b.system.identifier, b.system.ability]), [["Wise Casting", "sorcererSpells", "wis"]]);
  await actor.deleteEmbeddedDocuments("Item", [arch.id]);
  await settle();
  assert.deepEqual(books(actor).map((b) => [b.name, b.system.identifier, b.system.ability]), [["Sorcerer Spells", "sorcererSpells", "cha"]]);
});

await test("a feature that modifies the book: applied beside what is there, and taken back out", async () => {
  const actor = new Actor();
  await add(actor, sorcerer());
  await add(actor, feature("Spells", [], book()));
  await books(actor)[0].update({ "system.casts.formula": "2" });
  const [mod] = await add(actor, feature("Bloodline", [], { spellcasting: { mode: "modify", modify: { ability: "int", castsOffset: -1 } } }));
  assert.equal(books(actor)[0].system.ability, "int");
  assert.equal(books(actor)[0].system.casts.formula, "2 + -1");
  await actor.deleteEmbeddedDocuments("Item", [mod.id]);
  await settle();
  assert.equal(books(actor)[0].system.ability, "cha");
  assert.equal(books(actor)[0].system.casts.formula, "2");
});

await test("a settled actor is left alone", async () => {
  const actor = new Actor();
  await add(actor, sorcerer([row(claws, 1)]), feature("Bloodline", [row(resist, 1)], book()));
  assert.deepEqual(names(actor), ["Bloodline", "Bloodline", "Claws", "Resistances", "Sorcerer"]);
  const before = JSON.stringify(ops);
  await globalThis.pf1EnhancedLinks.reconcileActor(actor);
  await settle();
  assert.equal(JSON.stringify(ops), before);
});

await test("until older data is converted, nothing is granted or taken away, even when forced", async () => {
  settings.convertedV14 = false;
  const actor = new Actor();
  await add(actor, sorcerer());
  await add(actor, feature("Bloodline", [row(claws, 1)]));
  await globalThis.pf1EnhancedLinks.reconcileForced(actor);
  await settle();
  assert.deepEqual(names(actor), ["Bloodline", "Sorcerer"]);
  settings.convertedV14 = true;
});

console.log(`\n${passed} passed`);
process.exit(0); // the engine's own timers are still pending
