/* PF1 Enhanced Links
 *
 * Extends the PF1 system's class-association and supplement mechanics into a
 * single gate-driven engine. Adds two sub-tabs to the item sheet's "Links" tab:
 *
 *   • Class Features    — grant a child item when the item's associated class
 *                         reaches a chosen level. Like the system's class
 *                         associations, but hosted on any class-associated item
 *                         instead of the class itself.
 *   • Spell Supplements — route dropped spells into a spellbook (the associated
 *                         class's, or the spell-like abilities book), optionally
 *                         gated behind a class level / Hit Dice total.
 *
 * PHASE 1 (this file): the item-sheet UI and flag storage only. The engine that
 * actually creates and removes the linked items on level change lives in
 * engine.mjs and is wired up in a later phase. See DESIGN.md.
 */

import { decorateScriptRows, deleteScriptsFor } from "./create-scripts.mjs";
import { decorateRenameRows, deleteRenameFor } from "./renames.mjs";
import { decorateLinkFlagRows, deleteLinkFlagsFor } from "./link-flags.mjs";
import { SPELL_KINDS, kindLabel } from "./spellcasting.mjs";
import { bookStatus, resetBook } from "./supplement-book.mjs";

export const MODULE_ID = "pf1-enhanced-links";
const LOG = "PF1 Enhanced Links |";

// Flag keys, stored under flags[MODULE_ID] on the configured item.
//   classFeatures    → [{ uuid, level }]
//   spellSupplements → { mode, kind, gated, gateBy, requireFlag, requireWorn,
//                        items: [{ uuid, level, until?, perDay, pool? }] }
// (`granted` — the teardown ledger — is owned by the Phase 2 engine.)
const FLAG = {
  classFeatures: "classFeatures",
  spellSupplements: "spellSupplements",
  archetype: "archetype",
};

// Injected sub-tab identifiers. Prefixed so they can never collide with the
// system's own link types (children / supplements / charges / classAssociations).
const TAB = {
  classFeatures: "enhanced-links-class-features",
  spellSupplements: "enhanced-links-spell-supplements",
};

const TEMPLATES = {
  classFeatures: `modules/${MODULE_ID}/src/templates/link-tab-class-features.hbs`,
  spellSupplements: `modules/${MODULE_ID}/src/templates/link-tab-spell-supplements.hbs`,
};

// Per-tab metadata, keyed by kind.
const TAB_META = {
  classFeatures: { id: TAB.classFeatures, label: "PF1EL.Tab.ClassFeatures", template: TEMPLATES.classFeatures },
  spellSupplements: { id: TAB.spellSupplements, label: "PF1EL.Tab.SpellSupplements", template: TEMPLATES.spellSupplements },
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

// v13 relocated these behind foundry.applications.handlebars; fall back to the
// (deprecated) globals so this keeps working if the namespace shifts again.
const renderTpl = foundry.applications?.handlebars?.renderTemplate ?? renderTemplate;
const loadTpls = foundry.applications?.handlebars?.loadTemplates ?? loadTemplates;

// ─── Init ─────────────────────────────────────────────────────────────────────

Hooks.once("init", () => {
  loadTpls(Object.values(TEMPLATES));
  console.log(LOG, "initialized");
});

// ─── Flag accessors ─────────────────────────────────────────────────────────────

/** Class-feature links configured on an item. Always a fresh array. */
export function getClassFeatures(item) {
  const raw = item.getFlag(MODULE_ID, FLAG.classFeatures);
  return Array.isArray(raw) ? foundry.utils.deepClone(raw) : [];
}

/**
 * Spell-supplement config on an item, normalized with sane defaults.
 *
 * `requireCastable` defaults ON (only an explicit `false` turns it off), so a
 * config that predates the option gains the check too — a spell whose level the
 * destination book cannot yet cast is held back until it can.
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
    requireWorn: raw.requireWorn === true && item.isPhysical === true,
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

// Persist with render:false and refresh our own panel in place — a full sheet
// re-render would momentarily flash the links view back to its first tab.
function setClassFeatures(item, list) {
  return item.update({ [`flags.${MODULE_ID}.${FLAG.classFeatures}`]: list }, { render: false });
}

function setSpellSupplements(item, data) {
  return item.update({ [`flags.${MODULE_ID}.${FLAG.spellSupplements}`]: data }, { render: false });
}

function setArchetype(item, data) {
  return item.update({ [`flags.${MODULE_ID}.${FLAG.archetype}`]: data }, { render: false });
}

// ─── Associated class & applicability ───────────────────────────────────────────

/**
 * The item's associated class tag, or null. Read straight from system.class —
 * the same field the system uses to bind class features and spells to a class.
 */
export function getAssociatedClass(item) {
  const tag = item.system?.class;
  return typeof tag === "string" && tag.length ? tag : null;
}

/**
 * Whether this item type's on-actor copy can carry an associated class.
 *
 * IMPORTANT: system.class is populated at grant/drop time on the ACTOR (see the
 * system's item-class._onLevelChange and actor-sheet drop handling) — it is NOT
 * present on a bare compendium/world definition, which is exactly where these
 * tabs are authored. So tab visibility and the class-mode option key on item
 * TYPE; the actual class tag is resolved later by the engine from the on-actor
 * copy via getAssociatedClass(). Feats are the class-feature case.
 */
function canClassAssociate(item) {
  return item.type === "feat";
}

/** Kind mode needs actions on the item, to carry the Choose Spellbook action. */
function canRouteByKind(item) {
  return item.hasActions === true;
}

/** Whether this item type can host links (has the system's links template). */
function hasLinks(item) {
  return foundry.utils.hasProperty(item.system ?? {}, "links");
}

// Class Features apply to items that can be tied to a class (feats). Class items
// themselves already have the system's native class associations.
function appliesClassFeatures(item) {
  return canClassAssociate(item);
}

// Spell Supplements apply anywhere links do — the spell-like mode needs no class,
// which is what lets races / templates carry innate casting — except spells
// themselves, which make no sense as a host and would only add clutter.
function appliesSpellSupplements(item) {
  return hasLinks(item) && item.type !== "spell";
}

// ─── DOM helpers ────────────────────────────────────────────────────────────────

/** Parse the first element out of a rendered template string. */
function htmlToElement(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/** Extract drop payload from a drag event. Returns null on malformed data. */
function getDropData(event) {
  try {
    return JSON.parse(event.dataTransfer.getData("text/plain"));
  } catch (err) {
    return null;
  }
}

/**
 * Reading order for a level-gated list: by gate level, then name for ties —
 * the same order the system's own class associations are usually authored in.
 */
function byLevelThenName(a, b) {
  return a.level - b.level || a.name.localeCompare(b.name);
}

/**
 * Resolve stored link entries into display rows (name, image, broken flag) and
 * stamp each with its source index for edit/remove wiring.
 *
 * `sorted` orders the ROWS only — `index` still points at the entry's position in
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
 * checklist enumerates from). Returns null off-actor or when no class is tied —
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
 * class, and its class associations rendered as an exclusion checklist. The base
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

  const assoc = baseClass.system?.links?.classAssociations ?? [];
  ctx.associations = (
    await Promise.all(
      assoc.map(async (a) => {
        const doc = await fromUuid(a.uuid).catch(() => null);
        return {
          uuid: a.uuid,
          level: a.level ?? 1,
          name: doc?.name ?? a.uuid,
          img: doc?.img ?? "icons/svg/item-bag.svg",
          broken: !doc,
          excluded: arch.excluded.includes(a.uuid),
        };
      })
    )
  ).sort(byLevelThenName); // read-only list — keyed by uuid, so order is free to change
  return ctx;
}

/** Add a nav entry to the links tab bar and return it. */
function addNavTab(nav, tabId, label) {
  const a = document.createElement("a");
  a.className = "item enhanced-links-nav";
  a.dataset.tab = tabId;
  a.dataset.group = "links";
  a.textContent = label;
  nav.appendChild(a);
  return a;
}

// ─── Sheet injection ────────────────────────────────────────────────────────────

Hooks.on("renderItemSheetPF", async (app, html, data) => {
  const item = app.item;
  if (!item) return;

  const el = html?.[0] ?? html; // V1 hands us jQuery; be tolerant either way.
  const nav = el.querySelector("nav.tabs[data-group='links']");
  const body = el.querySelector("section.links-body");
  if (!nav || !body) return; // Item type without a links tab.

  const editable = app.isEditable;

  if (appliesClassFeatures(item)) {
    await injectTab({ item, nav, body, editable, kind: "classFeatures" });
  }
  if (appliesSpellSupplements(item)) {
    await injectTab({ item, nav, body, editable, kind: "spellSupplements" });
  }

  restoreLinksTab(app, nav);
});

/**
 * Keep the active links sub-tab across the re-renders our own edits trigger.
 *
 * The system binds its links tabs during render, before this hook injects our
 * panels — so on a change (which re-renders the whole sheet) it re-activates
 * with our tab still absent and drops the view back to the first tab (charges).
 * We record the last-clicked links tab on the app and, once our panels are in
 * the DOM, re-activate it through the system's own Tabs instance.
 */
function restoreLinksTab(app, nav) {
  nav.addEventListener("click", (ev) => {
    const a = ev.target.closest("a[data-tab][data-group='links']");
    if (a) app._elLinksActive = a.dataset.tab;
  });

  if (app._elLinksActive) {
    const linksTabs = app._tabs?.find((t) => t.group === "links");
    linksTabs?.activate(app._elLinksActive);
  }
}

/** Build the template context for a tab. */
async function buildContext(item, editable, kind) {
  if (kind === "classFeatures") {
    return {
      tabId: TAB.classFeatures,
      help: game.i18n.localize("PF1EL.Help.ClassFeatures"),
      editable,
      // Class features are always level-gated, so they always sort.
      items: await resolveEntries(getClassFeatures(item), { sorted: true }),
      ...(await resolveArchetype(item)),
    };
  }

  const cfg = getSpellSupplements(item);
  const canClass = canClassAssociate(item);
  const canKind = canRouteByKind(item);
  const effectiveMode = cfg.mode;
  const book = effectiveMode === MODE.kind ? bookStatus(item) : null;
  return {
    tabId: TAB.spellSupplements,
    help: game.i18n.localize("PF1EL.Help.SpellSupplements"),
    editable,
    canClass,
    gated: cfg.gated,
    // Class mode always counts class level; only a gated spell-like list chooses.
    showGateBy: canClass && cfg.gated && effectiveMode === MODE.spelllike,
    gateByClass: cfg.gateBy === GATE_BY.class,
    // Castability is a property of a class spellbook's progression; the spell-like
    // book is HD-driven and shares none, so the control only shows in class mode.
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
    showWorn: item.isPhysical === true,
    requireWorn: cfg.requireWorn,
    book,
    // Ungated, the level column is hidden and the numbers are meaningless — leave
    // those in the order they were dropped.
    items: await resolveEntries(cfg.items, { sorted: cfg.gated }),
  };
}

/** Inject a fresh tab (nav entry + panel) into the links section. */
async function injectTab({ item, nav, body, editable, kind }) {
  const meta = TAB_META[kind];
  // Idempotent: clear any prior injection before re-adding.
  nav.querySelector(`a[data-tab="${meta.id}"]`)?.remove();
  body.querySelector(`.tab[data-tab="${meta.id}"]`)?.remove();

  addNavTab(nav, meta.id, game.i18n.localize(meta.label));

  const panel = htmlToElement(await renderTpl(meta.template, await buildContext(item, editable, kind)));
  body.appendChild(panel);

  if (editable) wirePanelDrop(panel, { item, kind });
  wireControls(panel, { item, editable, kind });
}

/**
 * Re-render a tab's contents in place, without re-rendering the whole sheet. The
 * panel element (and its drop listeners) is kept; only its inner content and the
 * inner control listeners are rebuilt.
 */
async function refreshTab(panel, { item, editable, kind }) {
  const meta = TAB_META[kind];
  const fresh = htmlToElement(await renderTpl(meta.template, await buildContext(item, editable, kind)));
  panel.replaceChildren(...fresh.childNodes);
  wireControls(panel, { item, editable, kind });
}

// ─── Event wiring ───────────────────────────────────────────────────────────────

/** Drop handling, bound once to the panel (survives in-place refreshes). */
function wirePanelDrop(panel, { item, kind }) {
  // Intercept drops before the system's own link-drop handler (which is bound
  // higher up and would try to createItemLink() with our unknown tab id).
  panel.addEventListener("dragover", (ev) => ev.preventDefault(), true);
  panel.addEventListener(
    "drop",
    async (ev) => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      // A drop on the base-class picker sets the archetype's base class;
      // anything else adds a link entry to the current tab.
      const changed =
        kind === "classFeatures" && ev.target.closest(".el-baseclass-drop")
          ? await onBaseClassDrop({ item, event: ev })
          : await onDrop({ item, kind, event: ev });
      if (changed) await refreshTab(panel, { item, editable: true, kind });
    },
    true
  );
}

/** Inner control handlers, re-bound after each in-place refresh. */
function wireControls(panel, ctx) {
  const { item, kind } = ctx;
  const refresh = () => refreshTab(panel, ctx);

  decorateScriptRows(panel, { item, kind, editable: ctx.editable });
  decorateRenameRows(panel, { item, kind, editable: ctx.editable });
  decorateLinkFlagRows(panel, { item, kind, editable: ctx.editable });

  panel.querySelectorAll("a.delete-link").forEach((a) =>
    a.addEventListener("click", async (ev) => {
      ev.preventDefault();
      await removeEntry({ item, kind, index: Number(ev.currentTarget.dataset.index) });
      await refresh(); // a row was removed — structure changed
    })
  );

  // The system binds its own .source-item opener in activateListeners, which runs
  // before this hook injects our panels — so our rows need their own handler.
  panel.querySelectorAll("a.source-item").forEach((a) =>
    a.addEventListener("click", (ev) => {
      ev.preventDefault();
      openSourceItem(ev.currentTarget.dataset.uuid, item.actor);
    })
  );

  // Level edits don't change structure and the input already shows the value, so
  // we persist without refreshing (which would steal focus mid-edit). A sorted list
  // re-sorts the row once focus leaves it: `change` also fires on every spinner
  // click, and moving the row then would pull it out from under the pointer.
  const sorted = kind === "classFeatures" || getSpellSupplements(item).gated;
  panel.querySelectorAll("input.el-level").forEach((input) => {
    input.addEventListener("change", async (ev) => {
      const index = Number(ev.currentTarget.dataset.index);
      await updateEntryLevel({ item, kind, index, level: readLevel(ev.currentTarget) });
    });
    if (sorted) input.addEventListener("blur", (ev) => resortRow(ev.currentTarget.closest("tr.links-item")));
  });

  if (kind === "spellSupplements") {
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
    // No structural change — the box already shows the new state, so skip the refresh.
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

  if (kind === "classFeatures") {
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
    // Exclusion checkboxes don't change structure — the box already reflects the
    // new state — so persist without a refresh.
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
}

/**
 * Open the sheet of a linked entry's source document — the book icon, matching the
 * system's _openLinkedItem. Uuids are resolved relative to the owning actor so
 * actor-relative forms (".Item.abc") work the same as absolute compendium ones.
 */
async function openSourceItem(uuid, actor = null) {
  if (!uuid) return;
  const doc = await fromUuid(uuid, { relative: actor }).catch(() => null);
  if (!doc) return ui.notifications.warn(game.i18n.localize("PF1EL.Warning.SourceMissing"));
  doc.sheet?.render(true, { focus: true });
}

/** @returns {Promise<boolean>} Whether the base class was set. */
async function onBaseClassDrop({ item, event }) {
  const data = getDropData(event);
  if (!data || data.type !== "Item" || !data.uuid) return false;

  const doc = await fromUuid(data.uuid).catch(() => null);
  if (!doc || doc.type !== "class") {
    ui.notifications.warn(game.i18n.localize("PF1EL.Warning.ClassOnly"));
    return false;
  }

  const arch = getArchetype(item);
  arch.baseClass = data.uuid;
  arch.excluded = []; // reset — exclusions are specific to the chosen base class
  await setArchetype(item, arch);
  return true;
}

/** @returns {Promise<boolean>} Whether an entry was added. */
async function onDrop({ item, kind, event }) {
  const data = getDropData(event);
  if (!data || data.type !== "Item" || !data.uuid) return false;

  const doc = await fromUuid(data.uuid).catch(() => null);
  if (!doc) {
    ui.notifications.warn(game.i18n.localize("PF1EL.Warning.BadDrop"));
    return false;
  }
  if (doc.uuid === item.uuid) return false; // No self-links.

  if (kind === "classFeatures") {
    const list = getClassFeatures(item);
    if (list.some((e) => e.uuid === data.uuid)) return false; // No duplicates.
    list.push({ uuid: data.uuid, level: 1 });
    await setClassFeatures(item, list);
  } else {
    if (doc.type !== "spell") {
      ui.notifications.warn(game.i18n.localize("PF1EL.Warning.SpellOnly"));
      return false;
    }
    const cfg = getSpellSupplements(item);
    if (cfg.items.some((e) => e.uuid === data.uuid)) return false;
    cfg.items.push({ uuid: data.uuid, level: 1, perDay: 0 });
    await setSpellSupplements(item, cfg);
  }
  return true;
}

async function removeEntry({ item, kind, index }) {
  if (!Number.isInteger(index)) return;
  let removed;
  if (kind === "classFeatures") {
    const list = getClassFeatures(item);
    [removed] = list.splice(index, 1);
    await setClassFeatures(item, list);
  } else {
    const cfg = getSpellSupplements(item);
    [removed] = cfg.items.splice(index, 1);
    await setSpellSupplements(item, cfg);
  }
  // The row's create scripts, rename and flags go with it.
  if (removed?.uuid) {
    await deleteScriptsFor(item, kind, removed.uuid);
    await deleteRenameFor(item, kind, removed.uuid);
    await deleteLinkFlagsFor(item, kind, removed.uuid);
  }
}

async function updateEntryLevel({ item, kind, index, level }) {
  if (!Number.isInteger(index)) return;
  if (kind === "classFeatures") {
    const list = getClassFeatures(item);
    if (!list[index]) return;
    list[index].level = level;
    await setClassFeatures(item, list);
  } else {
    const cfg = getSpellSupplements(item);
    if (!cfg.items[index]) return;
    cfg.items[index].level = level;
    await setSpellSupplements(item, cfg);
  }
}

// ─── Actor sheet: grant and pool indicators ─────────────────────────────────────

/**
 * Mark spell rows with hover icons:
 *   • a gift on every spell a feature granted, listing each granting item and the
 *     uses it gives;
 *   • a link on every pooled spell, listing the rest of its pool.
 * Declared as data-tooltip-html so the core tooltip manager owns them (it
 * activates from a capture-phase listener, so a hand-activated tooltip would be
 * replaced on its timer).
 */
Hooks.on("renderActorSheetPF", (app, html) => {
  const actor = app.actor;
  if (!actor) return;

  const el = html?.[0] ?? html;
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const uniform = (u) => pf1?.utils?.internal?.uniformUuid?.(u) ?? u;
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
            ? game.i18n.localize("PF1EL.Grant.AtWill")
            : game.i18n.format("PF1EL.Grant.PerDay", { n: uses.n });
          line = `${parent.name} (${text})`;
        }
      }
      if (!grants.has(itemId)) grants.set(itemId, []);
      grants.get(itemId).push(line);
    }
  }
  const grantTitle = game.i18n.localize("PF1EL.Grant.Title");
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
  const poolTitle = game.i18n.localize("PF1EL.Pool.TooltipTitle");
  for (const members of pools.values()) {
    const tooltip = tooltipHtml(poolTitle, members.map((m) => m.name));
    for (const member of members) addIcon(member, "el-pool-icon", "fa-link", tooltip);
  }
});

// Exposed for the Phase 2 engine and for console debugging.
globalThis.pf1EnhancedLinks = {
  MODULE_ID,
  getClassFeatures,
  getSpellSupplements,
  getAssociatedClass,
};
