/* PF1 Enhanced Links: finding spellcasting profiles
 *
 * A spellbook is a `spellcasting` item (PF1 calls it a profile), named everywhere by
 * its `system.identifier`. Our own facts about one are flags on that item:
 *   grantedBy   id of the feature that granted it (casting-profiles.mjs)
 *   listTag     class whose spell list it reads, when that isn't its own class
 *   maxLevel    highest spell level it can cast, when its list stops short
 */

import { MODULE_ID } from "./enhanced-links.mjs";

export const GRANTED_BY = "grantedBy";
export const LIST_TAG = "listTag";
export const MAX_LEVEL = "maxLevel";

/** The class value of a profile that casts off Hit Dice. */
export const HD_CLASS = "_hd";

/** A migrated profile keeps its old book key; one made on v12 is called `sl`. */
export const SPELLLIKE_IDS = ["spelllike", "sl"];

export const profilesOf = (actor) => actor?.itemTypes?.spellcasting ?? [];

export const profileOf = (actor, id) => (id ? profilesOf(actor).find((p) => p.system.identifier === id) : null) ?? null;

export const grantedBy = (profile) => profile?.getFlag(MODULE_ID, GRANTED_BY) ?? null;

/** The profile a class's own spells go to: one of its own before one a feature granted. */
export function classProfile(actor, tag) {
  if (!tag) return null;
  const own = profilesOf(actor).filter((p) => p.system.class === tag);
  return own.find((p) => !grantedBy(p)) ?? own[0] ?? null;
}

/** The actor's spell-like abilities profile, or null. */
export function spelllikeProfile(actor) {
  const all = profilesOf(actor);
  return (
    all.find((p) => SPELLLIKE_IDS.includes(p.system.identifier)) ??
    all.find((p) => p.system.class === HD_CLASS && !grantedBy(p)) ??
    null
  );
}

/** Identifiers in use, for picking a free one. */
export const profileIds = (actor) => new Set(profilesOf(actor).map((p) => p.system.identifier));

/** The actor's spell-like abilities profile, created when there is none. */
export async function ensureSpelllikeProfile(actor) {
  const have = spelllikeProfile(actor);
  if (have) return have;
  const casting = { class: HD_CLASS, type: "prepared", ability: "cha", domain: 0 };
  const data = pf1.models.item.SpellcastingModel.fromClassData({ system: { casting } }, profileIds(actor));
  data.system.asf.enabled = false; // spell-like abilities have no somatic components
  const [created] = await actor.createEmbeddedDocuments("Item", [data], { render: false });
  return created ?? null;
}

/** The class whose spell list a profile reads, or null when it reads its own class's. */
export function listTagOf(actor, id) {
  const tag = profileOf(actor, id)?.getFlag(MODULE_ID, LIST_TAG);
  return typeof tag === "string" && tag ? tag : null;
}

/** The highest spell level a profile's list allows, or null when nothing caps it. */
export function maxLevelOf(actor, id) {
  const max = profileOf(actor, id)?.getFlag(MODULE_ID, MAX_LEVEL);
  return Number.isFinite(max) ? max : null;
}
