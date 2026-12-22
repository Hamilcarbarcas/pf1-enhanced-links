/* PF1 Enhanced Links: features that raise another profile's class or caster level.
 * DESIGN.md § Feature 6.
 *
 * Advance rows add the feature's class levels to another profile; a Grant's or Modify's
 * level offset adds to one profile's caster level. Both are Changes computed on every
 * preparation, so nothing is written and nothing has to be taken back out.
 */

import { MODULE_ID, getAssociatedClass } from "./enhanced-links.mjs";
import { CHOICE_ACTION_ID, onReservedUse, reservedUpdate } from "./reserved.mjs";
import { className, getSpellcasting, grants, hasAdvance, kindLabel, modifies } from "./casting-config.mjs";
import { grantedBookOf, modifiedBookOf } from "./casting-profiles.mjs";
import { SPELLLIKE_IDS, profileOf, profilesOf } from "./profiles.mjs";

const LOG = "PF1 Enhanced Links |";

// On the on-actor feature: { [rowId]: { system, book } }
export const CHOICE_FLAG = "spellcastingChoice";

/** Roll-data reference to a class's level, before negative levels. */
const levelRef = (tag) => `@classes.${tag}.unlevel`;

/** The formula term a row adds, or null when the row never advances. */
export function compileTerm(tag, row) {
  const L = levelRef(tag);
  if (row.when === "only") {
    return row.levels.length ? `(${row.levels.map((n) => `gte(${L}, ${n})`).join(" + ")})` : null;
  }
  if (row.when === "except" && row.levels.length) {
    return `(${L}${row.levels.map((n) => ` - gte(${L}, ${n})`).join("")})`;
  }
  return L;
}

// ─── Targets ────────────────────────────────────────────────────────────────────

const systemOf = (row) => (row.kind === "psionic" ? "psionic" : "spell");
const bookKey = (o) => `${o.system}:${o.book}`;

/**
 * Profiles a row may advance: right kind, not spell-like, and not the feature's own class.
 * `own` returns the excluded own-class profiles instead, to explain an empty list.
 */
export function candidates(actor, row, tag, { own = false } = {}) {
  if (systemOf(row) === "psionic") return [];
  return profilesOf(actor)
    .filter((p) => !SPELLLIKE_IDS.includes(p.system.identifier))
    .filter((p) => (p.system.class === tag) === own)
    .filter((p) => row.kind === "any" || p.system.kind === row.kind)
    .map((p) => ({ system: "spell", book: p.system.identifier, label: p.name }));
}

/**
 * Each row's target on an on-actor feature.
 *
 * A recorded choice holds while its book is still a candidate. A row with no
 * record and exactly one free candidate resolves to it (`auto`). Anything else
 * is open.
 *
 * @returns {{ tag: string|null, live: boolean, rows: object[] }}
 */
export function resolveRows(actor, feature) {
  const tag = getAssociatedClass(feature);
  const live = !!tag && !!actor.classes?.[tag];
  const choices = feature.getFlag(MODULE_ID, CHOICE_FLAG) ?? {};
  const rows = getSpellcasting(feature).advance.map((row) => {
    const options = live ? candidates(actor, row, tag) : [];
    return {
      row,
      options,
      target: null,
      auto: false,
      // The only matching books belong to the feature's own class.
      ownOnly: live && !options.length && candidates(actor, row, tag, { own: true }).length > 0,
    };
  });

  // Recorded choices claim their book first, so no other row of the feature takes it.
  const taken = new Set();
  for (const r of rows) {
    const choice = choices[r.row.id];
    const hit = choice && r.options.find((o) => bookKey(o) === bookKey(choice));
    if (!hit) continue;
    r.target = hit;
    taken.add(bookKey(hit));
  }
  for (const r of rows) {
    if (r.target) continue;
    r.options = r.options.filter((o) => !taken.has(bookKey(o)));
    // A stale record is not replaced silently: its book may come back.
    if (r.options.length === 1 && !choices[r.row.id]) {
      r.target = r.options[0];
      r.auto = true;
      taken.add(bookKey(r.target));
    }
  }
  return { tag, live, rows };
}

// ─── Changes ────────────────────────────────────────────────────────────────────

Hooks.on("pf1.change.defaults", (actor, changes) => {
  try {
    const { MetaChange } = pf1.models.components;
    const offset = (id, value, feature) => {
      if (id && value) changes.push(new MetaChange({ target: `cl.profile.${id}`, formula: String(value), flavor: feature.name }));
    };
    for (const feature of actor.items) {
      if (!feature.isActive) continue;
      if (hasAdvance(feature)) {
        const { tag, rows } = resolveRows(actor, feature);
        for (const { row, target } of rows) {
          const formula = target && autoSlots(actor, target.book) ? compileTerm(tag, row) : null;
          if (formula) changes.push(new MetaChange({ target: `castingClassLevel.${target.book}`, formula, flavor: feature.name }));
        }
      }
      if (grants(feature)) offset(grantedBookOf(actor, feature.id), getSpellcasting(feature).book.clOffset, feature);
      else if (modifies(feature)) offset(modifiedBookOf(actor, feature), getSpellcasting(feature).modify.clOffset, feature);
    }
  } catch (err) {
    console.error(LOG, "spellcasting changes failed for", actor.name, err);
  }
});

/** Whether a profile works its slots out from class level. PF1 ignores added levels otherwise. */
const autoSlots = (actor, id) => profileOf(actor, id)?.system.slots.auto === true;

// ─── Choices ────────────────────────────────────────────────────────────────────

const warnedManual = new Set();

/**
 * Record a lone candidate as the row's choice, so a second caster class gained later
 * doesn't reopen it; drop choices of removed rows; and keep the Choose Spellcasting action
 * present exactly while a row is open. Returns true if anything changed.
 */
export async function settleChoices(actor) {
  const updates = [];
  for (const feature of actor.items) {
    const stored = feature.getFlag(MODULE_ID, CHOICE_FLAG) ?? {};
    const advances = hasAdvance(feature);
    // Also a feature whose rows were all removed: its action and choices go too.
    if (!advances && foundry.utils.isEmpty(stored) && !feature.actions?.has(CHOICE_ACTION_ID)) continue;

    const { live, rows } = resolveRows(actor, feature);
    const update = {};
    for (const { row, target, auto } of rows) {
      if (auto) update[`flags.${MODULE_ID}.${CHOICE_FLAG}.${row.id}`] = { system: target.system, book: target.book };
      if (target && !autoSlots(actor, target.book)) warnManual(actor, feature, target);
    }
    const rowIds = new Set(rows.map((r) => r.row.id));
    for (const rowId of Object.keys(stored)) {
      if (!rowIds.has(rowId)) update[`flags.${MODULE_ID}.${CHOICE_FLAG}.${rowId}`] = _del;
    }
    Object.assign(update, reservedUpdate(feature, CHOICE_ACTION_ID, live && rows.some((r) => !r.target)));
    if (!foundry.utils.isEmpty(update)) updates.push({ _id: feature.id, ...update });
  }
  if (!updates.length) return false;
  await actor.updateEmbeddedDocuments("Item", updates, { render: false });
  return true;
}

function warnManual(actor, feature, target) {
  const key = `${feature.uuid}:${target.book}`;
  if (warnedManual.has(key)) return;
  warnedManual.add(key);
  ui.notifications.warn(_loc("PF1EL.Cast.Warn.AutoSlotsOff", { book: target.label }));
}

const openDialogs = new Set();

/** Prompt for the target of every open row of a feature, then apply. */
export async function chooseTargets(feature) {
  const actor = feature.actor;
  if (!actor || openDialogs.has(feature.uuid)) return;

  const { tag, live, rows } = resolveRows(actor, feature);
  if (!live) return void ui.notifications.warn(_loc("PF1EL.Cast.Warn.NoClass", { item: feature.name }));
  const open = rows.filter((r) => !r.target);
  if (!open.length) return;
  if (open.every((r) => !r.options.length)) {
    const key = open.some((r) => r.ownOnly) ? "PF1EL.Cast.Warn.OwnClass" : "PF1EL.Cast.Warn.NoBooks";
    return void ui.notifications.warn(_loc(key, { item: feature.name, class: className(actor, tag) }));
  }

  const esc = foundry.utils.escapeHTML;
  const groups = open
    .map((r, index) => {
      const options = r.options.map((o) => `<option value="${esc(bookKey(o))}">${esc(o.label)}</option>`).join("");
      const empty = `<option value="">${esc(_loc("PF1EL.Cast.Dialog.None"))}</option>`;
      return `
        <div class="form-group">
          <label for="pf1el-cast-${index}">${esc(kindLabel(r.row.kind))}</label>
          <div class="form-fields">
            <select id="pf1el-cast-${index}" name="row-${index}">${empty}${options}</select>
          </div>
        </div>`;
    })
    .join("");
  const content = `<p>${esc(_loc("PF1EL.Cast.Dialog.Intro", { item: feature.name }))}</p>${groups}`;

  openDialogs.add(feature.uuid);
  let picked;
  try {
    picked = await foundry.applications.api.DialogV2.prompt({
      window: { title: _loc("PF1EL.Cast.Dialog.Title", { item: feature.name }) },
      content,
      ok: {
        label: _loc("PF1EL.Cast.Dialog.Confirm"),
        callback: (event, button) => open.map((r, index) => button.form.elements[`row-${index}`].value),
      },
      rejectClose: false,
    });
  } finally {
    openDialogs.delete(feature.uuid);
  }
  if (!picked) return;

  // One book per row.
  const chosen = picked.filter(Boolean);
  if (new Set(chosen).size !== chosen.length) {
    return void ui.notifications.warn(_loc("PF1EL.Cast.Warn.SameBook"));
  }
  if (!chosen.length || !actor.items.has(feature.id)) return;

  const update = {};
  open.forEach((r, index) => {
    const hit = r.options.find((o) => bookKey(o) === picked[index]);
    if (hit) update[`flags.${MODULE_ID}.${CHOICE_FLAG}.${r.row.id}`] = { system: hit.system, book: hit.book };
  });
  await feature.update(update);
}

/** Clear one row's target. The row is open again. */
export function resetTarget(feature, rowId) {
  return feature.update({ [`flags.${MODULE_ID}.${CHOICE_FLAG}.${rowId}`]: _del });
}

onReservedUse(CHOICE_ACTION_ID, chooseTargets);
