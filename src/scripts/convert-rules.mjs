/* PF1 Enhanced Links: converting data stored before Foundry v14 / PF1 v12, the rules.
 * DESIGN.md § Converting older data.
 *
 * Pure: no Foundry globals, so it tests in Node. convert.mjs reads the documents and
 * writes the results. Every rule leaves converted data alone, so a second run changes
 * nothing.
 */

/** Skill ids before PF1 v12 -> after. */
export const SKILL_IDS = {
  acr: "acrobatics", apr: "appraise", art: "artistry", blf: "bluff", clm: "climb", crf: "craft",
  dip: "diplomacy", dev: "disableDevice", dis: "disguise", esc: "escapeArtist", fly: "fly",
  han: "handleAnimal", hea: "heal", int: "intimidate", kar: "knowledge.arcana",
  kdu: "knowledge.dungeoneering", ken: "knowledge.engineering", kge: "knowledge.geography",
  khi: "knowledge.history", klo: "knowledge.local", kna: "knowledge.nature", kno: "knowledge.nobility",
  kpl: "knowledge.planes", kre: "knowledge.religion", lin: "linguistics", lor: "lore",
  per: "perception", prf: "perform", pro: "profession", rid: "ride", sen: "senseMotive",
  slt: "sleightOfHand", spl: "spellcraft", ste: "stealth", sur: "survival", swm: "swim",
  umd: "useMagicDevice",
  // Not PF1's own.
  ahp: "autohypnosis", psi: "psicraft", kps: "knowledge.psionics",
};

const OLD_TAB = "classFeatures";
const NEW_TAB = "supplements";
const OLD_CATEGORY = `pf1el:create:${OLD_TAB}:`;
const CATEGORY = "pf1el:create:";

const COMPENDIUM_UUID = /^Compendium\.[\w-]+\.[\w-]+\.(?:\w+\.)?\w{16}$/;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A copy with every compendium uuid passed through `canon`. */
function canonDeep(value, canon) {
  if (typeof value === "string") return COMPENDIUM_UUID.test(value) ? canon(value) : value;
  if (Array.isArray(value)) return value.map((v) => canonDeep(v, canon));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, canonDeep(v, canon)]));
  }
  return value;
}

/** Class Features rows as leveled supplement rows, merged into the ones already there. */
function mergeRows(rows, features, canon) {
  const out = rows.map((row) => ({ ...row }));
  for (const { uuid, level } of features) {
    if (!uuid) continue;
    const key = canon(uuid);
    const at = Math.max(1, Math.floor(Number(level)) || 1);
    const have = out.find((row) => row.uuid && canon(row.uuid) === key);
    if (have) have.level = have.level > 0 ? Math.min(have.level, at) : at;
    else out.push({ uuid: key, level: at });
  }
  return out;
}

/** Row records under the old tab moved to Supplements. One already there wins. */
function retab(list) {
  const taken = new Set(list.filter((r) => r?.tab === NEW_TAB).map((r) => r.uuid));
  const out = [];
  for (const rec of list) {
    if (rec?.tab !== OLD_TAB) out.push(rec);
    else if (!taken.has(rec.uuid)) {
      taken.add(rec.uuid);
      out.push({ ...rec, tab: NEW_TAB });
    }
  }
  return out;
}

const convertPrereq = (entry) =>
  Array.isArray(entry?.skills)
    ? { ...entry, skills: entry.skills.map((s) => (s?.skill in SKILL_IDS ? { ...s, skill: SKILL_IDS[s.skill] } : s)) }
    : entry;

/**
 * One item's changes, or null when there are none.
 *
 * @param {object} item
 * @param {object} item.flags     This module's flags on it.
 * @param {object[]} item.rows    Its `system.links.supplements`.
 * @param {object[]} item.scripts Its script calls, [{ id, category }].
 * @param {(uuid: string) => string} [canon]  A compendium uuid as PF1's migration leaves it.
 * @returns {{ flags: Record<string, any>, rows: object[]|null, scripts: Record<string, string> }|null}
 *   `flags` holds changed keys only; `undefined` means delete.
 */
export function convertItem({ flags = {}, rows = [], scripts = [] }, canon = (u) => u) {
  const out = { flags: {}, rows: null, scripts: {} };

  for (const [key, value] of Object.entries(flags)) {
    if (key === OLD_TAB) continue;
    let next = canonDeep(value, canon);
    if ((key === "renames" || key === "linkFlags") && Array.isArray(next)) next = retab(next);
    if (key === "supplementPrereqs" && Array.isArray(next)) next = next.map(convertPrereq);
    if (!same(next, value)) out.flags[key] = next;
  }

  if (OLD_TAB in flags) {
    out.flags[OLD_TAB] = undefined;
    const features = Array.isArray(flags[OLD_TAB]) ? flags[OLD_TAB] : Object.values(flags[OLD_TAB] ?? {});
    const next = mergeRows(rows, features, canon);
    if (!same(next, rows)) out.rows = next;
  }

  for (const { id, category } of scripts) {
    if (typeof category !== "string" || !category.startsWith(CATEGORY)) continue;
    const old = category.startsWith(OLD_CATEGORY);
    const tab = old ? NEW_TAB : category.slice(CATEGORY.length).split(":")[0];
    const uuid = category.slice(old ? OLD_CATEGORY.length : CATEGORY.length + tab.length + 1);
    const next = `${CATEGORY}${tab}:${COMPENDIUM_UUID.test(uuid) ? canon(uuid) : uuid}`;
    if (next !== category) out.scripts[id] = next;
  }

  return Object.keys(out.flags).length || out.rows || Object.keys(out.scripts).length ? out : null;
}

// ─── Spellbooks ─────────────────────────────────────────────────────────────────

/** This module's records on the actor, before spellbooks were items. */
export const ACTOR_KEYS = ["spellcastingLedger", "spellcastingBooks", "spellcastingMods", "bookLists", "bookMaxLevels"];

// Switches PF1's migration drops when off, which turns them back on: record key -> path.
const SWITCHES = { cantrips: "system.cantrips.enabled", asf: "system.asf.enabled" };

/** Take one `term` out of a list of addends. True when it was there. */
function takeOut(list, term) {
  const index = term ? list.indexOf(String(term)) : -1;
  if (index >= 0) list.splice(index, 1);
  return index >= 0;
}

/**
 * The actor's records as changes to its profiles.
 *
 * @param {object} flags  This module's flags on the actor.
 * @param {object[]} profiles  [{ id, identifier, classOffset, clFormula, cantrips, asf }]
 * @param {(formula: string) => string[]} addends  Splits a formula at its top-level `+`.
 * @returns {{ updates: Record<string, object>, manual: string[] }}  Flat updates by profile id,
 *   and the identifiers of profiles whose hand-written offset already counted a prestige class.
 */
export function convertBooks(flags, profiles, addends) {
  const byId = new Map(profiles.map((p) => [p.identifier, p]));
  const updates = {};
  const manual = new Set();
  const touch = (p) => (updates[p.id] ??= { flags: {}, fields: {} });

  const formulas = new Map();
  const formula = (p, path, stored) => {
    const key = `${p.id}|${path}`;
    if (!formulas.has(key)) formulas.set(key, { p, path, list: addends(stored), dirty: false });
    return formulas.get(key);
  };
  const strip = (p, path, stored, term) => {
    const f = formula(p, path, stored);
    if (takeOut(f.list, term)) f.dirty = true;
  };
  const switchedOff = (p, key, value) => {
    if (key in SWITCHES && value === false && p[key] !== false) touch(p).fields[SWITCHES[key]] = false;
  };

  // Prestige levels: a computed change now, so the stored terms go.
  for (const rows of Object.values(flags.spellcastingLedger ?? {})) {
    for (const rec of Object.values(rows ?? {})) {
      const p = rec?.system === "psionic" ? null : byId.get(rec?.book);
      if (!p) continue;
      if (rec.manual) manual.add(p.identifier);
      else strip(p, "system.classOffset", p.classOffset, rec.term);
    }
  }

  for (const [itemId, rec] of Object.entries(flags.spellcastingBooks ?? {})) {
    const p = byId.get(rec?.book);
    if (!p) continue;
    const { clTerm, clFormula, psychic, ...stamp } = rec.stamp ?? {};
    strip(p, "system.cl.formula", p.clFormula, clTerm ?? clFormula);
    Object.assign(touch(p).flags, { grantedBy: itemId, stamp });
    for (const key of Object.keys(SWITCHES)) switchedOff(p, key, stamp[key]);
  }

  for (const rec of Object.values(flags.spellcastingMods ?? {})) {
    const p = byId.get(rec?.book);
    if (!p) continue;
    const { clOffset, ...terms } = rec.terms ?? {};
    strip(p, "system.cl.formula", p.clFormula, clOffset);
    const { psychic, ...replaced } = rec.replaced ?? {};
    if (!Object.keys(terms).length && !Object.keys(replaced).length) continue;
    const modified = (touch(p).flags.modified ??= { replaced: {}, terms: {} });
    for (const [key, r] of Object.entries(replaced)) {
      modified.replaced[key] = { prev: modified.replaced[key]?.prev ?? r.prev ?? null, applied: r.applied };
      // A Modify over a Grant: its value is the one showing.
      if (key in SWITCHES) {
        delete touch(p).fields[SWITCHES[key]];
        switchedOff(p, key, r.applied);
      }
    }
    for (const [key, term] of Object.entries(terms)) (modified.terms[key] ??= []).push(String(term));
  }

  for (const [id, tag] of Object.entries(flags.bookLists ?? {})) {
    if (tag && byId.has(id)) touch(byId.get(id)).flags.listTag = tag;
  }
  for (const [id, max] of Object.entries(flags.bookMaxLevels ?? {})) {
    if (Number.isFinite(max) && byId.has(id)) touch(byId.get(id)).flags.maxLevel = max;
  }

  for (const { p, path, list, dirty } of formulas.values()) if (dirty) touch(p).fields[path] = list.join(" + ");
  return { updates, manual: [...manual] };
}
