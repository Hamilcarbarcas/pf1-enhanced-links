/* PF1 Enhanced Links: reading a feature's spellcasting config. DESIGN.md § Feature 6.
 *
 * On the item, `flags[MODULE_ID].spellcasting`:
 *   { mode, book: {...}, modify: {...}, advance: [{ id, kind, when, levels }] }
 */

import { MODULE_ID } from "./enhanced-links.mjs";

export const CAST_FLAG = "spellcasting";

export const KINDS = ["arcane", "divine", "psychic", "alchemy", "any", "psionic"];
export const WHENS = ["all", "except", "only"];
export const SPELL_KINDS = ["arcane", "divine", "psychic", "alchemy"];
// A Grant may also make a psionic manifester.
export const GRANT_KINDS = [...SPELL_KINDS, "psionic"];

/** Preparation types and spell progressions, as PF1 lists them. */
export const bookTypes = () => Object.keys(pf1.config.spellcasting.type);
export const progressions = () => Object.keys(pf1.config.spellcasting.scale);

/**
 * Whether pf1-psionics can be written to. It has no version for this PF1 yet, so psionic
 * rows and Grants keep their settings and do nothing. The code that wrote its manifesters
 * is on the `main` branch, in spellcasting.mjs.
 */
export const psionicsActive = () => false;

// ─── Config ─────────────────────────────────────────────────────────────────────

/** Class levels from a list or a "1, 5, 9" string: unique, ascending. */
export function parseLevels(value) {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(/[\s,;]+/);
  const levels = new Set();
  for (const v of raw) {
    const n = Math.floor(Number(v));
    if (n >= 1 && n <= 40) levels.add(n);
  }
  return [...levels].sort((a, b) => a - b);
}

/** Whether the item type can be tied to a class. Others grant by Hit Dice only. */
export const canClassTie = (item) => item.type === "feat";

/** Whether the item type gets a Spellcasting section. */
export const hostsSpellcasting = (item) => item.type === "feat" || item.type === "race";

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

/** A spell level cap from config: 0-9, or null for none (blank, unset, or not a number). */
const levelCap = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.clamp(n, 0, 9) : null;
};

/** Spellcasting config on an item, normalized. */
export function getSpellcasting(item) {
  const raw = item.getFlag(MODULE_ID, CAST_FLAG) ?? {};
  const b = raw.book ?? {};
  const book = {
    name: String(b.name ?? "").trim(),
    levelSource: b.levelSource === "hd" || !canClassTie(item) ? "hd" : "class",
    listTag: String(b.listTag ?? "").trim(),
    maxLevel: levelCap(b.maxLevel),
    type: pick(b.type, bookTypes(), "prepared"),
    progression: pick(b.progression, progressions(), "high"),
    ability: typeof b.ability === "string" && b.ability ? b.ability : "int",
    spells: pick(b.spells, GRANT_KINDS, "arcane"),
    cantrips: b.cantrips !== false,
    domain: Math.max(0, Math.floor(Number(b.domain) || 0)),
    clOffset: Math.floor(Number(b.clOffset) || 0),
  };
  // Advance needs a class to take levels from.
  const advance = (canClassTie(item) && Array.isArray(raw.advance) ? raw.advance : [])
    .filter((r) => typeof r?.id === "string" && r.id.length)
    .map((r) => ({
      id: r.id,
      kind: pick(r.kind, KINDS, "arcane"),
      when: pick(r.when, WHENS, "all"),
      levels: parseLevels(r.levels),
    }));
  // Modify: a setting left unset (null, 0 or blank) is not touched.
  const m = raw.modify ?? {};
  const int = (v) => Math.floor(Number(v) || 0);
  const modify = {
    type: pick(m.type, bookTypes(), null),
    progression: pick(m.progression, progressions(), null),
    ability: typeof m.ability === "string" && m.ability ? m.ability : null,
    spells: pick(m.spells, SPELL_KINDS, null),
    cantrips: typeof m.cantrips === "boolean" ? m.cantrips : null,
    domain: m.domain === null || m.domain === undefined || m.domain === "" ? null : Math.max(0, int(m.domain)),
    listTag: String(m.listTag ?? "").trim(),
    maxLevel: levelCap(m.maxLevel),
    clOffset: int(m.clOffset),
    castsOffset: int(m.castsOffset),
    preparedOffset: int(m.preparedOffset),
  };

  // Modify changes a class's book, so it needs a class-tied item.
  const mode = raw.mode === "grant" ? "grant" : raw.mode === "modify" && canClassTie(item) ? "modify" : null;
  return { mode, book, modify, advance };
}

export const grants = (item) => item.getFlag(MODULE_ID, CAST_FLAG)?.mode === "grant" && hostsSpellcasting(item);
export const modifies = (item) => item.getFlag(MODULE_ID, CAST_FLAG)?.mode === "modify" && canClassTie(item);

export function hasAdvance(item) {
  const advance = item.getFlag(MODULE_ID, CAST_FLAG)?.advance;
  return Array.isArray(advance) && advance.length > 0;
}

export const hasSpellcasting = (item) => grants(item) || modifies(item) || hasAdvance(item);

/** The system a Grant config makes its book in. */
export const grantSystemOf = (book) => (book.spells === "psionic" ? "psionic" : "spell");

/** Display name of a row's or profile's kind. */
export function kindLabel(kind) {
  const label = pf1.config.spellcasting.kind[kind]?.label;
  return _loc(label ?? `PF1EL.Cast.Kind.${kind}`);
}

/** Display name of the actor's class with this tag. */
export function className(actor, tag) {
  return actor.items.get(actor.classes?.[tag]?._id)?.name ?? tag ?? "";
}
