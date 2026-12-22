/* PF1 Enhanced Links: the item sheet's Links tab
 *
 *   - Spell Supplements, a sub-tab of our own: spells routed into a spellcasting profile
 *     (the associated class's, one of a kind, or the spell-like abilities one), optionally
 *     gated behind a class level or Hit Dice total.
 *   - Archetypes, a block on PF1's Supplements tab: the class features this one replaces.
 *   - The buttons on every link row (prerequisites, rename, flags, create scripts, ...).
 *
 * This file draws and stores them, and holds the accessors the rest of the module reads
 * the stored form through. engine.mjs acts on it. See DESIGN.md.
 */

import { SCRIPT_TAB, deleteScriptsFor, scriptsControl } from "./create-scripts.mjs";
import { deleteRenameFor, renameControl } from "./renames.mjs";
import { deleteLinkFlagsFor, linkFlagControl } from "./link-flags.mjs";
import { classLevelControl } from "./supplement-levels.mjs";
import { prereqControl } from "./supplement-prereqs.mjs";
import { SPELL_KINDS, kindLabel } from "./casting-config.mjs";
import { bookStatus, resetBook } from "./supplement-book.mjs";
import { holdsActions } from "./reserved.mjs";
import { leveledRows, supplementRows } from "./links.mjs";
import { decorateRows } from "./row-controls.mjs";
import { registerSheetSection } from "../common/sheet/inject.mjs";

export const MODULE_ID = "pf1-enhanced-links";

// Flag keys, stored under flags[MODULE_ID] on the configured item.
//   spellSupplements: { mode, kind, gated, gateBy, requireFlag, requireWorn,
//                       items: [{ uuid, level, until?, perDay, pool? }] }
//   archetype:        { replaces, baseClass, excluded: [uuid] }
const FLAG = {
  spellSupplements: "spellSupplements",
  archetype: "archetype",
};

// Our sub-tab of the Links tab.
const SPELL_TAB = "pf1el-spells";

const TEMPLATES = {
  archetype: `modules/${MODULE_ID}/src/templates/link-archetype.hbs`,
  spellSupplements: `modules/${MODULE_ID}/src/templates/link-tab-spell-supplements.hbs`,
};

// Spell-supplement routing modes.
export const MODE = { class: "class", spelllike: "spelllike", kind: "kind" };

// Book kinds kind mode routes to. DESIGN.md § Spellbook by kind.
export const BOOK_KINDS = [...SPELL_KINDS, "any"];

// What a gated spell-like list counts. DESIGN.md § Class-level gates.
export const GATE_BY = { hd: "hd", class: "class" };

// Spell-like pools: entries sharing an id share one Times/day count.
export const POOL_IDS = ["A", "B", "C"];
// On a pooled spell-like grant: "<parentId>:<poolId>".
export const POOL_FLAG = "pool";

const { renderTemplate, loadTemplates } = foundry.applications.handlebars;

// ─── Init ─────────────────────────────────────────────────────────────────────

Hooks.once("init", () => {
  loadTemplates(Object.values(TEMPLATES));

  const { ItemSheetPF } = pf1.applications.item.abstract;
  // In the sheet's own table, so it remembers our tab as the open one like any other.
  ItemSheetPF.TABS.links.tabs.push({ id: SPELL_TAB, label: "PF1EL.Tab.SpellSupplements" });

  // Remember which Supplements row is being deleted. Sheets copy this table when they open.
  const { actions } = ItemSheetPF.DEFAULT_OPTIONS;
  const deleteLink = actions.deleteLink;
  actions.deleteLink = function (event, target) {
    const { type, uuid } = target.dataset;
    if (type === SCRIPT_TAB.supplements && uuid) deleting.set(this.item.uuid, uuid);
    return deleteLink.call(this, event, target);
  };
});

// A deleted row takes what this module stored for it along. PF1 asks first and doesn't wait
// for its update, so this follows the update itself.
const deleting = new Map(); // item uuid -> row uuid
Hooks.on("updateItem", (item, changed, options, userId) => {
  const uuid = deleting.get(item.uuid);
  if (!uuid || userId !== game.user.id || !changed.system?.links?.supplements) return;
  deleting.delete(item.uuid);
  if (!supplementRows(item).some((s) => s.uuid === uuid)) clearRow(item, SCRIPT_TAB.supplements, uuid);
});

/** Drop a removed row's create scripts, rename and flags. */
async function clearRow(item, kind, uuid) {
  await deleteScriptsFor(item, kind, uuid);
  await deleteRenameFor(item, kind, uuid);
  await deleteLinkFlagsFor(item, kind, uuid);
}

// ─── Flag accessors ─────────────────────────────────────────────────────────────

/**
 * Spell-supplement config on an item, normalized with sane defaults.
 *
 * `requireCastable` defaults ON (only an explicit `false` turns it off), so a
 * config that predates the option gains the check too: a spell whose level the
 * destination profile cannot yet cast is held back until it can.
 *
 * An item that can't be class-tied is spell-like unless it routes by kind, whatever
 * is stored: the tab shows it that way, and an untouched dropdown stores no mode.
 */
export function getSpellSupplements(item) {
  const raw = item.getFlag(MODULE_ID, FLAG.spellSupplements) ?? {};
  let mode = raw.mode === MODE.spelllike || !canClassAssociate(item) ? MODE.spelllike : MODE.class;
  if (raw.mode === MODE.kind && canRouteByKind(item)) mode = MODE.kind;
  return {
    mode,
    kind: BOOK_KINDS.includes(raw.kind) ? raw.kind : "divine", // kind mode only
    requireFlag: typeof raw.requireFlag === "string" ? raw.requireFlag.trim() : "",
    requireWorn: raw.requireWorn === true && item.system.isPhysical === true,
    gated: raw.gated === true,
    // Spell-like mode only. An item that can't be class-tied always counts Hit Dice.
    gateBy: raw.gateBy === GATE_BY.class && canClassAssociate(item) ? GATE_BY.class : GATE_BY.hd,
    requireCastable: raw.requireCastable !== false,
    domain: raw.domain === true, // class mode only: grants are Domain/School spells
    bonusKnown: raw.bonusKnown === true, // class mode only: grants don't count against spells known
    items: Array.isArray(raw.items) ? foundry.utils.deepClone(raw.items) : [],
  };
}

/** Whether a stored Times/day is a formula rather than a whole number. */
export function isPerDayFormula(perDay) {
  return typeof perDay === "string" && perDay.trim().length > 0 && !/^\d+$/.test(perDay.trim());
}

/**
 * A Times/day as uses: `{ n, atWill }`. A number is a count, 0 at will. A formula
 * is rolled on the parent's roll data (which carries @class) and is never at will:
 * below 1 it returns null, not granted yet. DESIGN.md § Class-level gates.
 */
export function resolvePerDay(parent, perDay, rollData = null) {
  if (!isPerDayFormula(perDay)) {
    const n = Math.max(0, Math.floor(Number(perDay) || 0));
    return { n, atWill: n === 0 };
  }
  const total = pf1.dice.RollPF.safeRollSync(perDay.trim(), rollData ?? parent.getRollData()).total;
  const n = Math.floor(Number(total) || 0);
  return n >= 1 ? { n, atWill: false } : null;
}

/** A Times/day input's value: a whole number (blank = 0), or the formula text. */
function readPerDay(input) {
  const text = String(input?.value ?? "").trim();
  return isPerDayFormula(text) ? text : Math.floor(Number(text) || 0);
}

/**
 * Archetype config on a class feature, normalized. When `replaces` is set, the
 * feature suppresses the listed base-class associations (`excluded`, association
 * source uuids). `baseClass` is the class uuid used only to enumerate that list
 * at authoring time; at runtime the actual class is resolved via system.class.
 */
export function getArchetype(item) {
  const raw = item.getFlag(MODULE_ID, FLAG.archetype) ?? {};
  return {
    replaces: raw.replaces === true,
    baseClass: typeof raw.baseClass === "string" && raw.baseClass.length ? raw.baseClass : null,
    excluded: Array.isArray(raw.excluded) ? [...raw.excluded] : [],
  };
}

// Persist with render:false and redraw our own section in place: a full render of the
// sheet would be wasted on it.
function setSpellSupplements(item, data) {
  return item.update({ [`flags.${MODULE_ID}.${FLAG.spellSupplements}`]: data }, { render: false });
}

function setArchetype(item, data) {
  return item.update({ [`flags.${MODULE_ID}.${FLAG.archetype}`]: data }, { render: false });
}

// ─── Associated class & applicability ───────────────────────────────────────────

/**
 * The item's associated class tag, or null. Read straight from system.class,
 * the same field the system uses to bind class features and spells to a class.
 */
export function getAssociatedClass(item) {
  const tag = item.system?.class;
  return typeof tag === "string" && tag.length ? tag : null;
}

/**
 * Whether this item type's on-actor copy can carry an associated class.
 *
 * `system.class` is set on the ACTOR, when the item is granted or dropped. It is not on a
 * compendium or world definition, which is where links are authored, so what the sheet
 * offers goes by item TYPE. The engine reads the tag itself, off the on-actor copy.
 */
function canClassAssociate(item) {
  return item.type === "feat";
}

/** Kind mode needs actions on the item, to carry the Choose Spellbook action. */
function canRouteByKind(item) {
  return holdsActions(item);
}

/** Whether this item type can host links (has the system's links template). */
function hasLinks(item) {
  return foundry.utils.hasProperty(item.system ?? {}, "links");
}

// Spell Supplements apply anywhere links do: the spell-like mode needs no class, which is
// what lets races and templates carry innate casting. A spell makes no sense as a host.
const NO_SPELL_TAB = new Set(["spell", "skill", "spellcasting"]);
const appliesSpellSupplements = (item) => hasLinks(item) && !NO_SPELL_TAB.has(item.type);

// ─── DOM helpers ────────────────────────────────────────────────────────────────

/** Extract drop payload from a drag event. Returns null on malformed data. */
function getDropData(event) {
  try {
    return JSON.parse(event.dataTransfer.getData("text/plain"));
  } catch (err) {
    return null;
  }
}

/**
 * Reading order for a level-gated list: by gate level, then name for ties.
 */
function byLevelThenName(a, b) {
  return a.level - b.level || a.name.localeCompare(b.name);
}

/**
 * Resolve stored link entries into display rows (name, image, broken flag) and
 * stamp each with its source index for edit/remove wiring.
 *
 * `sorted` orders the ROWS only: `index` still points at the entry's position in
 * the stored array, so delete/level edits stay correct without rewriting the flag.
 * A level typed into a row is re-sorted separately, by resortRow().
 */
async function resolveEntries(list, { sorted = false } = {}) {
  const rows = [];
  for (let index = 0; index < list.length; index++) {
    const entry = list[index];
    const doc = await fromUuid(entry.uuid).catch(() => null);
    const pool = POOL_IDS.includes(entry.pool) ? entry.pool : "";
    rows.push({
      uuid: entry.uuid,
      level: Number.isFinite(entry.level) ? entry.level : 1,
      until: Number.isFinite(entry.until) && entry.until > 0 ? entry.until : "", // blank = no bound
      // 0 = at will (spell-like only); a formula shows as typed.
      perDay: isPerDayFormula(entry.perDay) ? entry.perDay : Number.isFinite(entry.perDay) ? entry.perDay : 0,
      pool,
      poolOptions: POOL_IDS.map((id) => ({ id, selected: id === pool })),
      index,
      name: doc?.name ?? entry.uuid,
      img: doc?.img ?? "icons/svg/item-bag.svg",
      broken: !doc,
    });
  }
  if (sorted) rows.sort(byLevelThenName);
  return rows;
}

/** A level input's value as a whole number, 0 or more. */
function readLevel(input) {
  return Math.max(0, Math.floor(Number(input?.value) || 0));
}

/**
 * Move one rendered row to its sorted slot after its level was edited. Only that
 * row moves, so focus that has already landed on another row's input stays put.
 */
function resortRow(row) {
  const body = row.parentNode;
  if (!body) return; // the panel was refreshed out from under the row
  const key = (tr) => ({
    level: readLevel(tr.querySelector("input.el-level")),
    name: tr.querySelector(".name")?.textContent.trim() ?? "",
  });
  const mine = key(row);
  const others = [...body.querySelectorAll("tr.links-item")].filter((tr) => tr !== row);
  const before = others.find((tr) => byLevelThenName(mine, key(tr)) < 0) ?? null;
  if (row.nextElementSibling === before) return; // already in place

  // Moving a node drops its focus, which it still holds if the window itself blurred.
  const input = row.querySelector("input.el-level");
  const refocus = document.activeElement === input;
  body.insertBefore(row, before);
  if (refocus) input.focus();
}

/**
 * Best-effort base class for an archetype, derived from the feat's own class
 * association. system.class is a tag, so resolve it through the owning actor to
 * the actual class item and return its compendium source (what the exclusion
 * checklist enumerates from). Returns null off-actor or when no class is tied:
 * the author then drops a base class explicitly.
 */
function deriveBaseClassUuid(item) {
  const tag = getAssociatedClass(item);
  const actor = item.actor;
  if (!tag || !actor) return null;
  const clsId = actor.classes?.[tag]?._id;
  const cls = clsId ? actor.items.get(clsId) : null;
  if (!cls) return null;
  return cls._stats?.compendiumSource ?? cls.uuid;
}

/**
 * Build the archetype template context: the "replaces" toggle, the chosen base
 * class, and its leveled supplements as an exclusion checklist. The base
 * class must be picked explicitly (or pre-filled from the feat's own class
 * association) because system.class is empty at authoring time.
 */
async function resolveArchetype(item) {
  const arch = getArchetype(item);
  const ctx = { replaces: arch.replaces, hasBaseClass: false, baseClassName: null, associations: [] };
  if (!arch.replaces || !arch.baseClass) return ctx;

  const baseClass = await fromUuid(arch.baseClass).catch(() => null);
  if (!baseClass) return ctx;

  ctx.hasBaseClass = true;
  ctx.baseClassName = baseClass.name;

  ctx.associations = (
    await Promise.all(
      leveledRows(baseClass).map(async (a) => {
        const doc = await fromUuid(a.uuid).catch(() => null);
        return {
          uuid: a.uuid,
          level: a.level,
          name: doc?.name ?? a.uuid,
          img: doc?.img ?? "icons/svg/item-bag.svg",
          broken: !doc,
          excluded: arch.excluded.includes(a.uuid),
        };
      })
    )
  ).sort(byLevelThenName); // keyed by uuid, so order is free to change
  return ctx;
}

// ─── Sections ───────────────────────────────────────────────────────────────────

const spellSection = registerSheetSection({
  id: `${MODULE_ID}.spells`,
  host: "item",
  part: "links",
  anchor: "section.links-body",
  position: "beforeend",
  required: true,
  when: (app) => appliesSpellSupplements(app.item),
  render: async (app) => renderTemplate(TEMPLATES.spellSupplements, await spellContext(app.item, app.isEditable)),
  activate: activateSpells,
});

const archetypeSection = registerSheetSection({
  id: `${MODULE_ID}.archetype`,
  host: "item",
  part: "links",
  anchor: '.tab[data-group="links"][data-tab="supplements"]',
  position: "afterbegin",
  required: true,
  when: (app) => canClassAssociate(app.item),
  render: async (app) =>
    renderTemplate(TEMPLATES.archetype, { editable: app.isEditable, ...(await resolveArchetype(app.item)) }),
  activate: activateArchetype,
});

const SUPPLEMENT_CONTROLS = [classLevelControl, prereqControl, renameControl, linkFlagControl, scriptsControl];
const SPELL_CONTROLS = [renameControl, linkFlagControl, scriptsControl];

Hooks.on("renderItemSheetPF", (app, element, context, options) => {
  if (!options.parts?.includes("links")) return;
  const root = app.element.querySelector('[data-application-part="links"]');
  if (!root) return;
  if (!appliesSpellSupplements(app.item)) {
    root.querySelector(`nav[data-group="links"] [data-tab="${SPELL_TAB}"]`)?.remove();
  }
  const panel = root.querySelector('section.links-body .tab[data-group="links"][data-tab="supplements"]');
  if (!panel) return;
  decorateRows(panel, { item: app.item, kind: SCRIPT_TAB.supplements, editable: app.isEditable }, SUPPLEMENT_CONTROLS);
});

/** Template context of the Spell Supplements tab. */
async function spellContext(item, editable) {
  const cfg = getSpellSupplements(item);
  const canClass = canClassAssociate(item);
  const canKind = canRouteByKind(item);
  const effectiveMode = cfg.mode;
  const book = effectiveMode === MODE.kind ? bookStatus(item) : null;
  return {
    tabId: SPELL_TAB,
    editable,
    canClass,
    gated: cfg.gated,
    // Class mode always counts class level; only a gated spell-like list chooses.
    showGateBy: canClass && cfg.gated && effectiveMode === MODE.spelllike,
    gateByClass: cfg.gateBy === GATE_BY.class,
    requireCastable: cfg.requireCastable,
    domain: cfg.domain,
    bonusKnown: cfg.bonusKnown,
    canKind,
    isClassMode: effectiveMode === MODE.class,
    isSpelllikeMode: effectiveMode === MODE.spelllike,
    isKindMode: effectiveMode === MODE.kind,
    // Castable and Domain/School apply to any real spellbook.
    isBookMode: effectiveMode !== MODE.spelllike,
    // Without class or kind routing there is nothing but spell-like abilities.
    onlySpelllike: !canClass && !canKind,
    kindOptions: BOOK_KINDS.map((id) => ({ id, label: kindLabel(id), selected: id === cfg.kind })),
    requireFlag: cfg.requireFlag,
    showWorn: item.system.isPhysical === true,
    requireWorn: cfg.requireWorn,
    book,
    // Ungated, the level column is hidden and the numbers are meaningless: leave
    // those in the order they were dropped.
    items: await resolveEntries(cfg.items, { sorted: cfg.gated }),
  };
}

// ─── Spell Supplements ──────────────────────────────────────────────────────────

/** Take drops on an element: PF1 would try to make a link of our tab's id out of them. */
function takeDrops(el, onDrop) {
  el.addEventListener("dragover", (ev) => ev.preventDefault());
  el.addEventListener("drop", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onDrop(ev);
  });
}

function activateSpells(app, panel, { editable }) {
  const { item } = app;
  const refresh = () => spellSection.refresh(app);
  const kind = SCRIPT_TAB.spellSupplements;

  // The open tab may have changed while the template rendered.
  panel.classList.toggle("active", app.tabGroups.links === SPELL_TAB);
  decorateRows(panel, { item, kind, editable }, SPELL_CONTROLS);
  if (!editable) return;

  takeDrops(panel, async (ev) => {
    if (await addSpell(item, ev)) await refresh();
  });

  panel.querySelectorAll("a.el-remove").forEach((a) =>
    a.addEventListener("click", async (ev) => {
      ev.preventDefault();
      await removeSpell(item, Number(ev.currentTarget.dataset.index));
      await refresh();
    })
  );

  // Level edits don't change structure and the input already shows the value, so
  // we persist without refreshing (which would steal focus mid-edit). A sorted list
  // re-sorts the row once focus leaves it: `change` also fires on every spinner
  // click, and moving the row then would pull it out from under the pointer.
  const sorted = getSpellSupplements(item).gated;
  panel.querySelectorAll("input.el-level").forEach((input) => {
    input.addEventListener("change", async (ev) => {
      const cfg = getSpellSupplements(item);
      const entry = cfg.items[Number(ev.currentTarget.dataset.index)];
      if (!entry) return;
      entry.level = readLevel(ev.currentTarget);
      await setSpellSupplements(item, cfg);
    });
    if (sorted) input.addEventListener("blur", (ev) => resortRow(ev.currentTarget.closest("tr.links-item")));
  });

  panel.querySelector("select.el-gate-by")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.gateBy = ev.currentTarget.value === GATE_BY.class ? GATE_BY.class : GATE_BY.hd;
    await setSpellSupplements(item, cfg);
  });
  // Blank or 0 = no bound.
  panel.querySelectorAll("input.el-until").forEach((input) =>
    input.addEventListener("change", async (ev) => {
      const index = Number(ev.currentTarget.dataset.index);
      const until = readLevel(ev.currentTarget);
      const cfg = getSpellSupplements(item);
      const entry = cfg.items[index];
      if (!entry) return;
      if (until > 0) entry.until = until;
      else delete entry.until;
      await setSpellSupplements(item, cfg);
    })
  );
  panel.querySelector("select.el-mode")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    const value = ev.currentTarget.value;
    cfg.mode = Object.values(MODE).includes(value) ? value : MODE.class;
    await setSpellSupplements(item, cfg);
    await refresh(); // toggles the times/day column
  });
  panel.querySelector("select.el-kind")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.kind = BOOK_KINDS.includes(ev.currentTarget.value) ? ev.currentTarget.value : "divine";
    await setSpellSupplements(item, cfg);
  });
  panel.querySelector("input.el-require-flag")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    // Flag names are update-path keys, so no dots or spaces.
    cfg.requireFlag = String(ev.currentTarget.value ?? "").trim().replace(/[\s.]+/g, "");
    ev.currentTarget.value = cfg.requireFlag;
    await setSpellSupplements(item, cfg);
  });
  panel.querySelector("input.el-require-worn")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.requireWorn = ev.currentTarget.checked;
    await setSpellSupplements(item, cfg);
  });
  panel.querySelector("a.el-book-reset")?.addEventListener("click", async (ev) => {
    ev.preventDefault();
    await resetBook(item);
    await refresh();
  });
  panel.querySelector("input.el-gated")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.gated = ev.currentTarget.checked;
    await setSpellSupplements(item, cfg);
    await refresh(); // toggles the level column
  });
  // No structural change: the box already shows the new state, so skip the refresh.
  panel.querySelector("input.el-castable")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.requireCastable = ev.currentTarget.checked;
    await setSpellSupplements(item, cfg);
  });
  panel.querySelector("input.el-domain")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.domain = ev.currentTarget.checked;
    await setSpellSupplements(item, cfg);
  });
  panel.querySelector("input.el-bonus-known")?.addEventListener("change", async (ev) => {
    const cfg = getSpellSupplements(item);
    cfg.bonusKnown = ev.currentTarget.checked;
    await setSpellSupplements(item, cfg);
  });
  // Pooled entries share one Times/day: write it to every member and mirror the
  // other rows' inputs in place, since neither edit changes structure.
  const showPerDay = (index, perDay) => {
    const el = panel.querySelector(`input.el-perday[data-index="${index}"]`);
    if (el) el.value = perDay;
  };

  panel.querySelectorAll("input.el-perday").forEach((input) =>
    input.addEventListener("change", async (ev) => {
      const index = Number(ev.currentTarget.dataset.index);
      const perDay = readPerDay(ev.currentTarget);
      const cfg = getSpellSupplements(item);
      const entry = cfg.items[index];
      if (!entry) return;
      entry.perDay = perDay;
      if (POOL_IDS.includes(entry.pool)) {
        cfg.items.forEach((e, i) => {
          if (i === index || e.pool !== entry.pool) return;
          e.perDay = perDay;
          showPerDay(i, perDay);
        });
      }
      await setSpellSupplements(item, cfg);
    })
  );

  panel.querySelectorAll("select.el-pool").forEach((select) =>
    select.addEventListener("change", async (ev) => {
      const index = Number(ev.currentTarget.dataset.index);
      const pool = POOL_IDS.includes(ev.currentTarget.value) ? ev.currentTarget.value : "";
      const cfg = getSpellSupplements(item);
      const entry = cfg.items[index];
      if (!entry) return;
      if (pool) entry.pool = pool;
      else delete entry.pool;
      // Joining a pool takes the pool's existing Times/day.
      const member = pool && cfg.items.find((e, i) => i !== index && e.pool === pool);
      if (member) {
        entry.perDay = member.perDay ?? 0;
        showPerDay(index, entry.perDay);
      }
      await setSpellSupplements(item, cfg);
    })
  );
}

// ─── Archetypes ─────────────────────────────────────────────────────────────────

function activateArchetype(app, panel, { editable }) {
  if (!editable) return;
  const { item } = app;
  const refresh = () => archetypeSection.refresh(app);

  const zone = panel.querySelector(".el-baseclass-drop");
  if (zone) {
    takeDrops(zone, async (ev) => {
      if (await onBaseClassDrop({ item, event: ev })) await refresh();
    });
  }

  panel.querySelector("input.el-replaces")?.addEventListener("change", async (ev) => {
    const arch = getArchetype(item);
    arch.replaces = ev.currentTarget.checked;
    // Pre-fill the base class from the feat's own class association if none is
    // set yet. Still clearable and replaceable via drag-and-drop.
    if (arch.replaces && !arch.baseClass) {
      const derived = deriveBaseClassUuid(item);
      if (derived) arch.baseClass = derived;
    }
    await setArchetype(item, arch);
    await refresh(); // reveals/hides the archetype body
  });
  panel.querySelector("a.el-baseclass-clear")?.addEventListener("click", async (ev) => {
    ev.preventDefault();
    const arch = getArchetype(item);
    arch.baseClass = null;
    arch.excluded = [];
    await setArchetype(item, arch);
    await refresh(); // back to the drop prompt
  });
  // Exclusion checkboxes don't change structure (the box already reflects the
  // new state), so persist without a refresh.
  panel.querySelectorAll("input.el-exclude").forEach((chk) =>
    chk.addEventListener("change", async (ev) => {
      const uuid = ev.currentTarget.dataset.uuid;
      const arch = getArchetype(item);
      const set = new Set(arch.excluded);
      if (ev.currentTarget.checked) set.add(uuid);
      else set.delete(uuid);
      arch.excluded = [...set];
      await setArchetype(item, arch);
    })
  );
}

/** @returns {Promise<boolean>} Whether the base class was set. */
async function onBaseClassDrop({ item, event }) {
  const data = getDropData(event);
  if (!data || data.type !== "Item" || !data.uuid) return false;

  const doc = await fromUuid(data.uuid).catch(() => null);
  if (!doc || doc.type !== "class") {
    ui.notifications.warn(_loc("PF1EL.Warning.ClassOnly"));
    return false;
  }

  const arch = getArchetype(item);
  arch.baseClass = data.uuid;
  arch.excluded = []; // exclusions are specific to the chosen base class
  await setArchetype(item, arch);
  return true;
}

/** @returns {Promise<boolean>} Whether a spell was added. */
async function addSpell(item, event) {
  const data = getDropData(event);
  if (!data || data.type !== "Item" || !data.uuid) return false;

  const doc = await fromUuid(data.uuid).catch(() => null);
  if (!doc || doc.type !== "spell") {
    ui.notifications.warn(_loc(doc ? "PF1EL.Warning.SpellOnly" : "PF1EL.Warning.BadDrop"));
    return false;
  }
  const cfg = getSpellSupplements(item);
  if (cfg.items.some((e) => e.uuid === data.uuid)) return false; // No duplicates.
  cfg.items.push({ uuid: data.uuid, level: 1, perDay: 0 });
  await setSpellSupplements(item, cfg);
  return true;
}

async function removeSpell(item, index) {
  const cfg = getSpellSupplements(item);
  const [removed] = cfg.items.splice(index, 1);
  if (!removed) return;
  await setSpellSupplements(item, cfg);
  await clearRow(item, SCRIPT_TAB.spellSupplements, removed.uuid);
}

// ─── Actor sheet: grant and pool indicators ─────────────────────────────────────

/**
 * Mark spell rows with hover icons:
 *   - a gift on every spell a feature granted, listing each granting item and the
 *     uses it gives;
 *   - a link on every pooled spell, listing the rest of its pool.
 * Declared as data-tooltip-html so the core tooltip manager owns them (it
 * activates from a capture-phase listener, so a hand-activated tooltip would be
 * replaced on its timer).
 */
Hooks.on("renderActorSheetPF", (app) => {
  const actor = app.actor;
  if (!actor) return;

  const el = app.element;
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const uniform = (u) => (u ? pf1.utils.internal.uniformUuid(u) : "");
  const tooltipHtml = (title, lines) =>
    `<h4>${esc(title)}</h4><ul class="el-tt-list">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;

  /** Append a hover-only icon after a spell's name. */
  const addIcon = (spell, cls, icon, html) => {
    const name = el.querySelector(`li.item[data-item-id="${spell.id}"] .item-name h4`);
    if (!name || name.querySelector(`.${cls}`)) return;
    const i = document.createElement("i");
    i.className = `fa-solid ${icon} el-row-icon ${cls}`;
    i.dataset.tooltipHtml = html;
    i.dataset.tooltipDirection = "UP";
    i.dataset.tooltipClass = "el-tooltip";
    // The name row posts the spell to chat on click; the icon is hover-only.
    i.addEventListener("click", (ev) => ev.stopPropagation());
    name.append(i);
  };

  // Grants: every item whose ledger records a spell, with the uses its entry gives.
  /** @type {Map<string, string[]>} spell id -> granter lines */
  const grants = new Map();
  for (const parent of actor.items) {
    const ledger = parent.getFlag(MODULE_ID, "granted");
    if (!ledger) continue;
    const cfg = getSpellSupplements(parent);
    for (const [itemId, rec] of Object.entries(ledger)) {
      if (actor.items.get(itemId)?.type !== "spell") continue;
      let line = parent.name;
      if (cfg.mode === MODE.spelllike) {
        const entry = cfg.items.find((e) => uniform(e.uuid) === uniform(rec.source));
        const uses = entry ? resolvePerDay(parent, entry.perDay) : null;
        if (uses) {
          const text = uses.atWill
            ? _loc("PF1EL.Grant.AtWill")
            : _loc("PF1EL.Grant.PerDay", { n: uses.n });
          line = `${parent.name} (${text})`;
        }
      }
      if (!grants.has(itemId)) grants.set(itemId, []);
      grants.get(itemId).push(line);
    }
  }
  const grantTitle = _loc("PF1EL.Grant.Title");
  for (const [spellId, lines] of grants) {
    addIcon(actor.items.get(spellId), "el-grant-icon", "fa-gift", tooltipHtml(grantTitle, lines));
  }

  // Pools: spells sharing a pool key.
  /** @type {Map<string, Item[]>} pool key -> member spells */
  const pools = new Map();
  for (const item of actor.items) {
    const key = item.type === "spell" ? item.getFlag(MODULE_ID, POOL_FLAG) : null;
    if (!key) continue;
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key).push(item);
  }
  const poolTitle = _loc("PF1EL.Pool.TooltipTitle");
  for (const members of pools.values()) {
    const tooltip = tooltipHtml(poolTitle, members.map((m) => m.name));
    for (const member of members) addIcon(member, "el-pool-icon", "fa-link", tooltip);
  }
});

globalThis.pf1EnhancedLinks = {
  ...(globalThis.pf1EnhancedLinks ?? {}),
  MODULE_ID,
  getSpellSupplements,
  getAssociatedClass,
};
