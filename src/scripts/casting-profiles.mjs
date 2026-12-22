/* PF1 Enhanced Links: features that grant or modify a spellcasting profile.
 * DESIGN.md § Feature 6.
 *
 * Grant: the feature gives the actor a profile of its own, deleted when the feature goes.
 * Modify: the feature changes settings on its class's profile, put back when it goes.
 *
 * Everything recorded sits on the profile itself:
 *   grantedBy, stamp     the granting feature, and the settings last written for it
 *   modified             { replaced: { key: { prev, applied } }, terms: { key: [term] } }
 *   listTag, maxLevel    see profiles.mjs
 * and on the actor:
 *   leftBooks            { [class tag]: identifier } of the last granted profile that went
 */

import { MODULE_ID, getAssociatedClass } from "./enhanced-links.mjs";
import { getSpellcasting, grantSystemOf, grants, modifies, psionicsActive } from "./casting-config.mjs";
import {
  GRANTED_BY,
  HD_CLASS,
  LIST_TAG,
  MAX_LEVEL,
  SPELLLIKE_IDS,
  classProfile,
  grantedBy,
  listTagOf,
  maxLevelOf,
  profileIds,
  profileOf,
  profilesOf,
} from "./profiles.mjs";

export const STAMP = "stamp";
export const MODIFIED = "modified";
const LEFT_BOOKS = "leftBooks";

const flag = (key) => `flags.${MODULE_ID}.${key}`;

/** The identifier of the profile an item's Grant made on this actor, or null. */
export const grantedBookOf = (actor, itemId) =>
  profilesOf(actor).find((p) => grantedBy(p) === itemId)?.system.identifier ?? null;

/** The profile an item's Modify applies to, or null: its class's, never the spell-like one. */
function modifyTarget(actor, item) {
  const tag = getAssociatedClass(item);
  return tag && actor.classes?.[tag] ? classProfile(actor, tag) : null;
}

/** The identifier of the profile an item's Modify applies to on this actor, or null. */
export function modifiedBookOf(actor, item) {
  return modifies(item) ? (modifyTarget(actor, item)?.system.identifier ?? null) : null;
}

/**
 * Grants first: a granted profile can be what another feature modifies. Each step
 * writes before the next reads. Returns true if anything changed.
 */
export async function reconcileProfiles(actor) {
  const granted = await runGrants(actor);
  const modified = await runModify(actor);
  // A Modify's list and cap win over the Grant that made the profile.
  const listed = await syncLists(actor, new Map([...granted.lists, ...modified.lists]));
  return granted.changed || modified.changed || listed;
}

/** Bring each profile's spell list and level cap in line with what Grant and Modify want. */
async function syncLists(actor, want) {
  const updates = [];
  for (const profile of profilesOf(actor)) {
    const { listTag = null, maxLevel = null } = want.get(profile.id) ?? {};
    const update = {};
    const sync = (key, value) => {
      if ((profile.getFlag(MODULE_ID, key) ?? null) !== value) update[flag(key)] = value ?? _del;
    };
    sync(LIST_TAG, listTag);
    sync(MAX_LEVEL, maxLevel);
    if (!foundry.utils.isEmpty(update)) updates.push({ _id: profile.id, ...update });
  }
  if (!updates.length) return false;
  await actor.updateEmbeddedDocuments("Item", updates, { render: false });
  return true;
}

/** Merge one item's list and cap into the wanted map; unset ones don't override. */
function wantList(lists, profile, cfg, ownClass) {
  const entry = { ...(lists.get(profile.id) ?? {}) };
  if (cfg.listTag && cfg.listTag !== ownClass) entry.listTag = cfg.listTag;
  if (cfg.maxLevel !== null) entry.maxLevel = cfg.maxLevel;
  if (!foundry.utils.isEmpty(entry)) lists.set(profile.id, entry);
}

// ─── Grant ──────────────────────────────────────────────────────────────────────

/** Fields a Grant sets: stamp key -> [path, value]. */
function grantFields(cfg, item, levelClass) {
  return {
    name: ["name", cfg.name || item.name],
    class: ["system.class", levelClass],
    kind: ["system.kind", cfg.spells],
    type: ["system.type", cfg.type],
    progression: ["system.scale", cfg.progression],
    ability: ["system.ability", cfg.ability],
    cantrips: ["system.cantrips.enabled", cfg.cantrips],
    asf: ["system.asf.enabled", cfg.spells === "arcane"],
    domain: ["system.slots.domain.value", cfg.domain],
  };
}

/**
 * An identifier for an item's profile. Spells stay on the actor when their profile goes, so
 * one that follows another on the same class (an archetype swap) takes its identifier, and
 * the spells with it. Otherwise it is made from the item's name, so a feature removed and
 * added again finds the spells it left behind.
 */
function newIdentifier(actor, item, levelClass) {
  const taken = new Set([...profileIds(actor), ...SPELLLIKE_IDS]);
  const left = actor.flags?.[MODULE_ID]?.[LEFT_BOOKS]?.[levelClass];
  if (left && !taken.has(left) && actor.itemTypes.spell.some((s) => s.system.profile === left)) return left;
  const base = pf1.utils.createTag(item.name) || "casting";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
  return id;
}

// Said once per item per session, not on every pass: a Grant whose class still has its
// own casting set up, and a psionic Grant.
const warned = new Set();
function warnOnce(actor, item, key, data) {
  const id = `${actor.uuid}:${item.id}:${key}`;
  if (warned.has(id)) return;
  warned.add(id);
  ui.notifications.warn(_loc(key, data));
}

/**
 * Create, update and retire the profiles Grant items make.
 *
 * A field is written when the profile is made, and afterwards only when the config value
 * changes, so an edit made on the profile's own sheet stays.
 */
async function runGrants(actor) {
  const lists = new Map();
  const granters = actor.items.filter(grants);
  const made = new Map(profilesOf(actor).filter(grantedBy).map((p) => [grantedBy(p), p]));
  if (!granters.length && !made.size) return { changed: false, lists };

  const plans = [];
  for (const item of granters) {
    const cfg = getSpellcasting(item).book;
    if (grantSystemOf(cfg) === "psionic") {
      if (!psionicsActive()) warnOnce(actor, item, "PF1EL.Cast.Warn.NoPsionics", { item: item.name });
      continue;
    }
    const tag = getAssociatedClass(item);
    const levelClass = cfg.levelSource === "hd" ? HD_CLASS : tag;
    // A class-level profile needs its class on the actor.
    if (levelClass !== HD_CLASS && !(tag && actor.classes?.[tag])) continue;

    const cls = levelClass === HD_CLASS ? null : actor.itemTypes.class.find((c) => c.system.tag === levelClass);
    if (cls?.system.casting?.type) {
      warnOnce(actor, item, "PF1EL.Cast.Warn.ClassCasts", { item: item.name, class: cls.name });
    }

    plans.push({ item, cfg, levelClass });
  }

  // The profile of an item that left, lost its class, or no longer grants. First, so one
  // that replaces it can take its place.
  const staying = new Set(plans.map((p) => p.item.id));
  const gone = [...made].filter(([itemId]) => !staying.has(itemId)).map(([, p]) => p);
  if (gone.length) {
    const left = gone.filter((p) => p.system.class && p.system.class !== HD_CLASS);
    if (left.length) {
      const update = Object.fromEntries(left.map((p) => [flag(`${LEFT_BOOKS}.${p.system.class}`), p.system.identifier]));
      await actor.update(update, { render: false });
    }
    await actor.deleteEmbeddedDocuments("Item", gone.map((p) => p.id), { render: false });
  }

  let changed = gone.length > 0;
  const updates = [];
  for (const { item, cfg, levelClass } of plans) {
    const fields = grantFields(cfg, item, levelClass);
    const stamp = Object.fromEntries(Object.entries(fields).map(([key, [, value]]) => [key, value]));
    let profile = made.get(item.id);
    if (!profile) {
      profile = await createProfile(actor, item, levelClass, fields, stamp);
      if (!profile) continue;
      changed = true;
    } else {
      const old = profile.getFlag(MODULE_ID, STAMP) ?? {};
      const update = {};
      for (const [key, [path, value]] of Object.entries(fields)) if (old[key] !== value) update[path] = value;
      if (!foundry.utils.isEmpty(update)) updates.push({ _id: profile.id, ...update, [flag(STAMP)]: stamp });
    }
    wantList(lists, profile, cfg, levelClass);
  }

  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
  return { changed: changed || updates.length > 0, lists };
}

async function createProfile(actor, item, levelClass, fields, stamp) {
  const data = {
    type: "spellcasting",
    img: item.img,
    system: { identifier: newIdentifier(actor, item, levelClass) },
    flags: { [MODULE_ID]: { [GRANTED_BY]: item.id, [STAMP]: stamp } },
  };
  for (const [path, value] of Object.values(fields)) foundry.utils.setProperty(data, path, value);
  const [profile] = await actor.createEmbeddedDocuments("Item", [data], { render: false });
  if (!profile) return null;

  // PF1 drops switched-off settings from new data, which turns them back on. Write those again.
  const fix = {};
  for (const [path, value] of Object.values(fields)) {
    if (foundry.utils.getProperty(profile._source, path) !== value) fix[path] = value;
  }
  if (!foundry.utils.isEmpty(fix)) await profile.update(fix, { render: false });
  return profile;
}

// ─── Modify ─────────────────────────────────────────────────────────────────────

// Settings a Modify replaces: config key -> path.
const MOD_FIELDS = {
  type: "system.type",
  progression: "system.scale",
  ability: "system.ability",
  kind: "system.kind",
  asf: "system.asf.enabled",
  cantrips: "system.cantrips.enabled",
  domain: "system.slots.domain.value",
};

// Formulas a Modify adds an addend to: config key -> path. The caster level offset is a
// computed change instead (casting-advance.mjs).
const MOD_TERMS = {
  castsOffset: "system.casts.formula",
  preparedOffset: "system.preparation.formula",
};

/** The settings a Modify config replaces, by MOD_FIELDS key. Unset ones are left out. */
function modifyFields(m) {
  const out = {};
  for (const key of ["type", "progression", "ability", "cantrips", "domain"]) if (m[key] !== null) out[key] = m[key];
  if (m.spells) {
    out.kind = m.spells;
    out.asf = m.spells === "arcane";
  }
  return out;
}

/** Top-level `+` addends of a formula. A lone "0" counts as empty. */
export function addends(formula) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of String(formula ?? "")) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "+" && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter((s) => s && s !== "0");
}

/**
 * Apply and undo Modify items' changes to their class's profile.
 *
 * A replaced setting remembers what was there. It is rewritten only when the wanted value
 * changes, and put back only if it still holds what was applied, so an edit made on the
 * profile's own sheet stays. When two features set the same thing the later one counts,
 * and the earlier one's value shows once it goes.
 */
async function runModify(actor) {
  const lists = new Map();
  const modifiers = actor.items.filter(modifies);
  const targets = profilesOf(actor);
  if (!modifiers.length && !targets.some((p) => p.getFlag(MODULE_ID, MODIFIED))) return { changed: false, lists };

  /** profile id -> { fields: { key: value }, terms: { key: [term] } } */
  const want = new Map();
  for (const item of modifiers) {
    const profile = modifyTarget(actor, item);
    if (!profile) continue;
    const m = getSpellcasting(item).modify;
    if (!want.has(profile.id)) want.set(profile.id, { fields: {}, terms: {} });
    const { fields, terms } = want.get(profile.id);
    for (const [key, value] of Object.entries(modifyFields(m))) {
      if (key in fields && fields[key] !== value) warnOnce(actor, item, "PF1EL.Cast.Warn.Clash", { item: item.name });
      fields[key] = value;
    }
    for (const key of Object.keys(MOD_TERMS)) if (m[key]) (terms[key] ??= []).push(String(m[key]));
    wantList(lists, profile, m, getAssociatedClass(item));
  }

  const updates = [];
  for (const profile of targets) {
    const update = modifyUpdate(profile, want.get(profile.id) ?? { fields: {}, terms: {} });
    if (update) updates.push({ _id: profile.id, ...update });
  }
  if (!updates.length) return { changed: false, lists };
  await actor.updateEmbeddedDocuments("Item", updates, { render: false });
  return { changed: true, lists };
}

/** One profile's update, record included, or null when it is already as wanted. */
function modifyUpdate(profile, { fields, terms }) {
  const record = profile.getFlag(MODULE_ID, MODIFIED) ?? {};
  const replaced = foundry.utils.deepClone(record.replaced ?? {});
  const added = foundry.utils.deepClone(record.terms ?? {});
  const stored = (path) => foundry.utils.getProperty(profile._source, path);
  const update = {};
  let changed = false;

  for (const [key, path] of Object.entries(MOD_FIELDS)) {
    const was = replaced[key];
    if (key in fields) {
      if (was?.applied === fields[key]) continue;
      update[path] = fields[key];
      replaced[key] = { prev: was ? was.prev : (stored(path) ?? null), applied: fields[key] };
    } else if (was) {
      if (stored(path) === was.applied) update[path] = was.prev ?? _del;
      delete replaced[key];
    } else continue;
    changed = true;
  }

  for (const [key, path] of Object.entries(MOD_TERMS)) {
    const next = terms[key] ?? [];
    const prev = added[key] ?? [];
    if (foundry.utils.equals([...next].sort(), [...prev].sort())) continue;
    const list = addends(stored(path));
    for (const term of prev) {
      const index = list.indexOf(term);
      if (index >= 0) list.splice(index, 1);
    }
    update[path] = [...list, ...next].join(" + ");
    if (next.length) added[key] = next;
    else delete added[key];
    changed = true;
  }

  if (!changed) return null;
  const empty = foundry.utils.isEmpty(replaced) && foundry.utils.isEmpty(added);
  update[flag(MODIFIED)] = empty ? _del : _replace({ replaced, terms: added });
  return update;
}

// ─── Spell list ─────────────────────────────────────────────────────────────────

/**
 * Run `fn` with a profile's class swapped for its spell-list tag. PF1 reads the class as
 * the list key; this is in memory only and restored afterwards.
 */
function withListTag(actor, id, fn) {
  const tag = listTagOf(actor, id);
  const system = tag ? profileOf(actor, id)?.system : null;
  if (!system) return fn();
  const original = system.class;
  system.class = tag;
  try {
    return fn();
  } finally {
    system.class = original;
  }
}

Hooks.once("init", () => {
  // The class filter the spell browse button pre-selects. Each sheet copies this table when
  // it opens, so replacing the entry here reaches all of them; wrapping the method doesn't.
  const { actions } = pf1.applications.actor.abstract.ActorSheetPF.DEFAULT_OPTIONS;
  const browse = actions.browse;
  actions.browse = function (event, target) {
    const id = target?.closest?.("[data-group][data-tab]")?.dataset.tab;
    return withListTag(this.actor, id, () => browse.call(this, event, target));
  };
});

Hooks.once("setup", () => {
  // The level given to a spell added to the profile.
  libWrapper.register(
    MODULE_ID,
    "pf1.models.item.SpellModel._adjustNewItem",
    (wrapped, item, ...args) => withListTag(item?.actor, item?.system?.profile, () => wrapped(item, ...args)),
    "WRAPPER"
  );
});

// A spell added above a capped profile's highest level stays (it may be what the player
// wants: a scroll, a borrowed spell), with a warning. A feature's own grants say nothing.
Hooks.on("createItem", (item, _options, userId) => {
  if (userId !== game.user.id || item.type !== "spell" || !item.actor || item.getFlag(MODULE_ID, "grantSource")) return;
  const id = item.system.profile;
  const max = maxLevelOf(item.actor, id);
  const { level } = item.system;
  if (max === null || !Number.isFinite(level) || level <= max) return;
  const book = profileOf(item.actor, id)?.name ?? id;
  ui.notifications.warn(_loc("PF1EL.Cast.Warn.AboveMax", { spell: item.name, level, book, max }));
});
