/* PF1 Enhanced Links: the Spellcasting section on a feature's Advanced tab.
 * DESIGN.md § Feature 6. */

import { MODULE_ID, getAssociatedClass } from "./enhanced-links.mjs";
import { makeCollapsible } from "../common/sheet/collapse.mjs";
import { registerSheetSection } from "../common/sheet/inject.mjs";
import {
  CAST_FLAG,
  KINDS,
  SPELL_KINDS,
  WHENS,
  bookTypes,
  canClassTie,
  className,
  getSpellcasting,
  grantSystemOf,
  hostsSpellcasting,
  kindLabel,
  parseLevels,
  progressions,
  psionicsActive,
} from "./casting-config.mjs";
import { CHOICE_FLAG, resetTarget, resolveRows } from "./casting-advance.mjs";
import { grantedBookOf, modifiedBookOf } from "./casting-profiles.mjs";
import { HD_CLASS, profileOf } from "./profiles.mjs";

const MARKER = "pf1el-cast";
const ICON = "fa-solid fa-hat-wizard";

/** PF1 Enhanced Spellbooks, which owns slot rules. This section only opens its editor. */
const SPELLBOOKS = "pf1-enhanced-spellbooks";
const spellbooksApi = () => (game.modules.get(SPELLBOOKS)?.active ? game.modules.get(SPELLBOOKS).api ?? null : null);

/** How many slot rules an item carries, or 0 when the other module is absent. */
const slotRuleCount = (item) => spellbooksApi()?.getItemRules?.(item)?.length ?? 0;

const t = (key, data) => _loc(key, data);
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

/** Save the rows. On an actor, the engine applies them. */
const saveRows = (item, rows) => saveConfig(item, { advance: rows });

/** Save config keys under the spellcasting flag. The section redraws itself. */
function saveConfig(item, changes) {
  const update = {};
  for (const [key, value] of Object.entries(changes)) update[`flags.${MODULE_ID}.${CAST_FLAG}.${key}`] = value;
  return item.update(update, { render: false });
}

const typeOptions = () => bookTypes().map((k) => [k, t(pf1.config.spellcasting.type[k].label)]);
const scaleOptions = () => progressions().map((k) => [k, t(pf1.config.spellcasting.scale[k].label)]);
const abilityOptions = () => Object.entries(pf1.config.abilities).map(([k, label]) => [k, t(label)]);

/** The Modify block: each setting can be left unchanged. */
function modifyMarkup(item, m, editable) {
  const dis = editable ? "" : " disabled";
  const keep = ["", t("PF1EL.Cast.Mod.Keep")];
  const option = ([value, label], current) =>
    `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;
  const select = (key, entries, current) =>
    `<select data-mod="${key}"${dis}>${[keep, ...entries].map((e) => option(e, current ?? "")).join("")}</select>`;
  const group = (label, control) =>
    `<div class="form-group"><label>${esc(label)}</label><div class="form-fields">${control}</div></div>`;
  const number = (key, value, extra = "") =>
    `<input type="number" data-mod="${key}" value="${value}" step="1"${extra}${dis}>`;

  const actor = item.actor;
  let status = "";
  if (actor) {
    const label = profileOf(actor, modifiedBookOf(actor, item))?.name;
    const line = label ? _loc("PF1EL.Cast.Mod.Applied", { book: label }) : t("PF1EL.Cast.Mod.NotApplied");
    status = `<p class="notes">${esc(line)}</p>`;
  }

  const spells = SPELL_KINDS.map((k) => [k, kindLabel(k)]);
  const yesNo = [
    ["true", t("PF1.Yes")],
    ["false", t("PF1.No")],
  ];
  const offset = (key) => number(key, m[key] || "", ' placeholder="0"');

  return `
    <p class="notes">${t("PF1EL.Cast.ModifyHint")}</p>
    ${status}
    ${group(t("PF1.Spellcasting.Ability"), select("ability", abilityOptions(), m.ability))}
    ${group(t("PF1.Type"), select("type", typeOptions(), m.type))}
    ${group(t("PF1.Spellcasting.Config.Scale.Label"), select("progression", scaleOptions(), m.progression))}
    ${group(t("PF1.Spellcasting.Kind.Label"), select("spells", spells, m.spells))}
    ${group(t("PF1.Spellcasting.Config.Cantrips"), select("cantrips", yesNo, m.cantrips === null ? "" : String(m.cantrips)))}
    ${group(t("PF1.Spellcasting.Config.DomainSlots.Label"), number("domain", m.domain ?? "", ` min="0" placeholder="${esc(keep[1])}"`))}
    ${group(
      t("PF1EL.Cast.Book.List"),
      `<input type="text" data-mod="listTag" value="${esc(m.listTag)}" placeholder="${esc(keep[1])}"${dis}>`
    )}
    ${group(t("PF1EL.Cast.Book.MaxLevel"), number("maxLevel", m.maxLevel ?? "", ` min="0" max="9" placeholder="${esc(keep[1])}"`))}
    <div class="${MARKER}-sub">${t("PF1EL.Cast.Mod.OffsetsTitle")}</div>
    <p class="notes">${t("PF1EL.Cast.Mod.OffsetsHint")}</p>
    ${group(t("PF1.LevelOffset"), offset("clOffset"))}
    ${group(t("PF1.CastPerDay"), offset("castsOffset"))}
    ${group(t("PF1EL.Cast.Mod.Prepared"), offset("preparedOffset"))}`;
}

/** The Grant block: the mode switch, and the book's settings while it is on. */
function grantMarkup(item, cfg, editable) {
  const dis = editable ? "" : " disabled";
  const book = cfg.book;
  const option = ([value, label], current) =>
    `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;
  const select = (key, entries, current) =>
    `<select data-book="${key}"${dis}>${entries.map((e) => option(e, current)).join("")}</select>`;
  const group = (label, control) =>
    `<div class="form-group"><label>${esc(label)}</label><div class="form-fields">${control}</div></div>`;
  const text = (key, value, placeholder) =>
    `<input type="text" data-book="${key}" value="${esc(value)}" placeholder="${esc(placeholder)}"${dis}>`;
  const number = (key, value, min = "") =>
    `<input type="number" data-book="${key}" value="${value}" step="1" placeholder="0"${min}${dis}>`;

  // Modify changes a class's book, so only class-tied items offer it.
  const modifyOption = canClassTie(item)
    ? `<option value="modify"${cfg.mode === "modify" ? " selected" : ""}>${t("PF1EL.Cast.Mode.modify")}</option>`
    : "";
  const mode = `
    <div class="form-group">
      <label>${t("PF1EL.Cast.Mode.Label")}</label>
      <div class="form-fields">
        <select data-mode${dis}>
          <option value="">${t("PF1.None")}</option>
          <option value="grant"${cfg.mode === "grant" ? " selected" : ""}>${t("PF1EL.Cast.Mode.grant")}</option>
          ${modifyOption}
        </select>
      </div>
    </div>`;
  if (cfg.mode === "modify") return mode + modifyMarkup(item, cfg.modify, editable);
  if (cfg.mode !== "grant") return mode;

  const actor = item.actor;
  const psionic = grantSystemOf(book) === "psionic";
  let status = "";
  if (actor) {
    const label = profileOf(actor, grantedBookOf(actor, item.id))?.name;
    const line = label ? _loc("PF1EL.Cast.Book.Granted", { book: label }) : t("PF1EL.Cast.Book.NotGranted");
    status = `<p class="notes">${esc(line)}</p>`;
  }

  // A class-tied item may count its class's levels or Hit Dice; others only Hit Dice.
  const sources = [
    ["class", t("PF1EL.Cast.Book.LevelClass")],
    ["hd", t("PF1.HitDie.many")],
  ];
  const levelSource = canClassTie(item)
    ? group(t("PF1EL.Cast.Book.LevelSource"), select("levelSource", sources, book.levelSource))
    : "";
  // Psionic is offered while pf1-psionics is on, or already chosen.
  const kinds = psionicsActive() || psionic ? [...SPELL_KINDS, "psionic"] : SPELL_KINDS;
  const spells = kinds.map((k) => [k, kindLabel(k)]);
  // A manifester has no spell list, preparation type, or domain slots.
  const spellOnly = (html) => (psionic ? "" : html);

  return `
    ${mode}
    <p class="notes">${t("PF1EL.Cast.GrantHint")}</p>
    ${status}
    ${group(t("PF1EL.Cast.Book.Name"), text("name", book.name, item.name))}
    ${levelSource}
    ${group(t("PF1.Spellcasting.Kind.Label"), select("spells", spells, book.spells))}
    ${spellOnly(`${group(t("PF1EL.Cast.Book.List"), text("listTag", book.listTag, "wizard"))}
    <p class="notes">${t("PF1EL.Cast.Book.ListHint")}</p>
    ${group(
      t("PF1EL.Cast.Book.MaxLevel"),
      `<input type="number" data-book="maxLevel" value="${book.maxLevel ?? ""}" step="1" min="0" max="9"${dis}>`
    )}
    <p class="notes">${t("PF1EL.Cast.Book.MaxLevelHint")}</p>
    ${group(t("PF1.Type"), select("type", typeOptions(), book.type))}`)}
    ${group(t("PF1.Spellcasting.Config.Scale.Label"), select("progression", scaleOptions(), book.progression))}
    ${group(t("PF1.Spellcasting.Ability"), select("ability", abilityOptions(), book.ability))}
    ${spellOnly(group(t("PF1.Spellcasting.Config.DomainSlots.Label"), number("domain", book.domain, ' min="0"')))}
    ${group(t("PF1.LevelOffset"), number("clOffset", book.clOffset))}
    <div class="form-group">
      <label class="checkbox"><input type="checkbox" data-book="cantrips"${book.cantrips ? " checked" : ""}${dis}/> ${t(
        "PF1.Spellcasting.Config.Cantrips"
      )}</label>
    </div>
    ${spellOnly(spellbooksApi()?.renderBookSettings ? `<div class="${MARKER}-book-settings"></div>` : "")}`;
}

/** The Special slots block: a way into the other module's rule editor. Class-tied items only. */
function slotsMarkup(item) {
  if (!spellbooksApi()?.openRules || !canClassTie(item)) return "";
  const label = _loc("PF1EL.Cast.Slots.Edit", { count: slotRuleCount(item) });
  // Just the names: the other module's editor has the rest.
  const names = spellbooksApi()?.getItemRuleNames?.(item) ?? [];
  const list = names.length
    ? `<ul class="${MARKER}-rule-names">${names.map((name) => `<li>${esc(name)}</li>`).join("")}</ul>`
    : "";
  return `
    <div class="${MARKER}-sub">${t("PF1EL.Cast.Slots.Title")}</div>
    <p class="notes">${t("PF1EL.Cast.Slots.Hint")}</p>
    ${list}
    <div class="form-group">
      <label>${t("PF1EL.Cast.Slots.Label")}</label>
      <div class="form-fields">
        <button type="button" class="${MARKER}-slots"><i class="fa-solid fa-layer-group"></i> ${esc(label)}</button>
      </div>
    </div>`;
}

function rowMarkup(row, target, { editable, onActor }) {
  const dis = editable ? "" : " disabled";
  const kinds = KINDS.filter((k) => k !== "psionic" || psionicsActive() || row.kind === "psionic")
    .map((k) => `<option value="${k}"${k === row.kind ? " selected" : ""}>${esc(kindLabel(k))}</option>`)
    .join("");
  const whens = WHENS.map(
    (w) => `<option value="${w}"${w === row.when ? " selected" : ""}>${esc(t(`PF1EL.Cast.When.${w}`))}</option>`
  ).join("");

  let targetCell = "";
  if (onActor) {
    const reset =
      target && editable
        ? ` <a class="${MARKER}-reset" data-tooltip="PF1EL.Cast.Reset"><i class="fa-solid fa-rotate-left"></i></a>`
        : "";
    targetCell = target
      ? `<td class="${MARKER}-target">${esc(target.label)}${reset}</td>`
      : `<td class="${MARKER}-target ${MARKER}-open">${esc(t("PF1EL.Cast.Open"))}</td>`;
  }

  const remove = editable
    ? `<a class="${MARKER}-delete" data-tooltip="PF1EL.Cast.Remove"><i class="fa-solid fa-trash"></i></a>`
    : "";

  return `
    <tr data-row="${esc(row.id)}">
      <td><select data-field="kind"${dis}>${kinds}</select></td>
      <td><select data-field="when"${dis}>${whens}</select></td>
      <td><input type="text" class="${MARKER}-levels" data-field="levels" value="${esc(row.levels.join(", "))}"
            placeholder="1, 5, 9"${editable && row.when !== "all" ? "" : " disabled"}></td>
      ${targetCell}
      <td class="${MARKER}-controls">${remove}</td>
    </tr>`;
}

function sectionMarkup(item, editable) {
  const actor = item.actor;
  const resolved = actor ? resolveRows(actor, item) : null;
  const targets = new Map((resolved?.rows ?? []).map((r) => [r.row.id, r.target]));
  const cfg = getSpellcasting(item);
  const rows = cfg.advance;

  const table = rows.length
    ? `
    <table class="${MARKER}-rows">
      <tr>
        <th>${t("PF1EL.Cast.Col.Kind")}</th>
        <th>${t("PF1EL.Cast.Col.When")}</th>
        <th>${t("PF1EL.Cast.Col.Levels")}</th>
        ${actor ? `<th>${t("PF1EL.Cast.Col.Target")}</th>` : ""}
        <th class="${MARKER}-controls"></th>
      </tr>
      ${rows.map((row) => rowMarkup(row, targets.get(row.id), { editable, onActor: !!actor })).join("")}
    </table>`
    : "";

  let noClass = "";
  if (resolved && rows.length && !resolved.live) noClass = `<p class="notes">${t("PF1EL.Cast.NoClassNote")}</p>`;
  else if (resolved?.rows.some((r) => r.ownOnly)) {
    const note = _loc("PF1EL.Cast.OwnClassNote", { class: className(actor, resolved.tag) });
    noClass = `<p class="notes">${esc(note)}</p>`;
  }
  const add = editable
    ? `<a class="${MARKER}-add"><i class="fa-solid fa-plus"></i> ${t("PF1EL.Cast.Add")}</a>`
    : "";

  // Advance takes levels from a class, so only class-tied items offer it.
  const advance = canClassTie(item)
    ? `
    <div class="${MARKER}-sub">${t("PF1EL.Cast.AdvanceTitle")}</div>
    <p class="notes">${t("PF1EL.Cast.Hint")}</p>
    ${noClass}
    ${table}
    ${add}`
    : "";

  return `
<div class="${MARKER}">
  <h3 class="form-header ${MARKER}-header"><i class="${ICON}"></i> ${t("PF1EL.Cast.Title")}</h3>
  <div class="${MARKER}-body">
    ${grantMarkup(item, cfg, editable)}
    ${slotsMarkup(item)}
    ${advance}
  </div>
</div>`;
}

/** What the section holds, for its header badge. */
function badgeText(cfg, slotRules = 0) {
  const parts = [];
  if (cfg.mode === "grant") parts.push(t("PF1EL.Cast.Badge.Book"));
  if (cfg.mode === "modify") parts.push(t("PF1EL.Cast.Badge.Modify"));
  if (slotRules) parts.push(t("PF1EL.Cast.Badge.Slots"));
  if (cfg.advance.length) parts.push(cfg.advance.length);
  return parts.join(", ");
}

const configuredOf = (item) => {
  const cfg = getSpellcasting(item);
  return !!cfg.mode || cfg.advance.length > 0 || slotRuleCount(item) > 0;
};

const section = registerSheetSection({
  id: `${MODULE_ID}.spellcasting`,
  host: "item",
  part: "advanced",
  // Nothing to show on a sheet that can't be edited.
  when: (app) => hostsSpellcasting(app.item) && (app.isEditable || configuredOf(app.item)),
  render: (app) => sectionMarkup(app.item, app.isEditable),
  activate,
});

function activate(app, root, { editable }) {
  const { item } = app;
  const redraw = () => section.refresh(app);

  const rowOf = (el) => el.closest("tr[data-row]")?.dataset.row;
  const edit = async (rowId, change) => {
    const rows = getSpellcasting(item).advance;
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    change(row);
    await saveRows(item, rows);
  };

  // The Spellbook settings are the other module's: it draws and saves them. Its DESIGN § 26.
  const bookSettings = root.querySelector(`.${MARKER}-book-settings`);
  if (bookSettings) {
    const book = getSpellcasting(item).book;
    const tag = book.levelSource === "hd" ? HD_CLASS : getAssociatedClass(item) ?? "";
    spellbooksApi()?.renderBookSettings(item, bookSettings, { editable, tag });
  }

  root.querySelector(`.${MARKER}-slots`)?.addEventListener("click", (ev) => {
    ev.preventDefault();
    spellbooksApi()?.openRules(item);
  });

  root.querySelector(`.${MARKER}-add`)?.addEventListener("click", async (ev) => {
    ev.preventDefault();
    const rows = getSpellcasting(item).advance;
    rows.push({ id: foundry.utils.randomID(8), kind: "arcane", when: "all", levels: [] });
    await saveRows(item, rows);
    redraw();
  });

  for (const a of root.querySelectorAll(`.${MARKER}-delete`)) {
    a.addEventListener("click", async (ev) => {
      ev.preventDefault();
      const rowId = rowOf(ev.currentTarget);
      await saveRows(
        item,
        getSpellcasting(item).advance.filter((r) => r.id !== rowId)
      );
      redraw();
    });
  }

  for (const a of root.querySelectorAll(`.${MARKER}-reset`)) {
    a.addEventListener("click", async (ev) => {
      ev.preventDefault();
      await resetTarget(item, rowOf(ev.currentTarget));
      // A reset that changed nothing on the item leaves the sheet as it was.
      redraw();
    });
  }

  root.querySelector("[data-mode]")?.addEventListener("change", async (ev) => {
    await saveConfig(item, { mode: ev.currentTarget.value || null });
    redraw();
  });

  for (const el of root.querySelectorAll("[data-mod]")) {
    el.addEventListener("change", async () => {
      const key = el.dataset.mod;
      // Blank means "leave this setting alone".
      let value = el.value.trim();
      if (key === "cantrips") value = value === "" ? null : value === "true";
      else if (key === "domain") value = value === "" ? null : Math.max(0, Math.floor(Number(value) || 0));
      else if (key === "maxLevel") value = value === "" ? null : Math.clamp(Math.floor(Number(value) || 0), 0, 9);
      else if (el.type === "number") value = Math.floor(Number(value) || 0);
      else if (el.tagName === "SELECT") value = value || null;
      await saveConfig(item, { [`modify.${key}`]: value });
    });
  }

  for (const el of root.querySelectorAll("[data-book]")) {
    el.addEventListener("change", async () => {
      let value = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) || 0 : el.value.trim();
      // Blank means no cap, which 0 (cantrips only) can't stand for.
      if (el.dataset.book === "maxLevel") value = el.value.trim() === "" ? null : Math.clamp(Math.floor(Number(el.value) || 0), 0, 9);
      await saveConfig(item, { [`book.${el.dataset.book}`]: value });
      // Psionic shows a different set of fields.
      if (el.dataset.book === "spells") redraw();
    });
  }

  for (const el of root.querySelectorAll("[data-field]")) {
    el.addEventListener("change", async () => {
      const field = el.dataset.field;
      const tr = el.closest("tr[data-row]");
      await edit(tr.dataset.row, (row) => (row[field] = field === "levels" ? parseLevels(el.value) : el.value));
      // Show the stored form: the level list is normalized, and "every level" has none to edit.
      const stored = getSpellcasting(item).advance.find((r) => r.id === tr.dataset.row);
      const levels = tr.querySelector('[data-field="levels"]');
      if (!stored || !levels) return;
      levels.value = stored.levels.join(", ");
      levels.disabled = !editable || stored.when === "all";
    });
  }

  makeCollapsible(app, root, {
    key: "spellcasting",
    marker: MARKER,
    configured: configuredOf(item),
    badge: badgeText(getSpellcasting(item), slotRuleCount(item)),
    title: t("PF1EL.Cast.Toggle"),
    niche: true,
  });
}

// The engine's writes render nothing, so an open feature sheet, on any client, redraws its
// targets and its book's name when they land.
function refreshFor(item, changed = null) {
  const relevant = item.type === "spellcasting" || !!changed?.flags?.[MODULE_ID]?.[CHOICE_FLAG];
  if (!relevant || !item.actor) return;
  for (const app of foundry.applications.instances.values()) {
    if (app.document instanceof Item && app.document.actor === item.actor) section.refresh(app);
  }
}
Hooks.on("createItem", (item) => refreshFor(item));
Hooks.on("deleteItem", (item) => refreshFor(item));
Hooks.on("updateItem", (item, changed) => refreshFor(item, changed));

// A class sheet: spellcasting is set on a class feature, so a class without its own keeps
// PF1's and pf1-psionics' casting sections hidden (CSS). DESIGN.md § Feature 6 › Class spellcasting.
Hooks.on("renderItemSheetPF", (app) => {
  const { item, element } = app;
  if (item.type !== "class") return;
  element.classList.toggle(`${MARKER}-nocast`, !item.system.casting?.type);
  element.classList.toggle(`${MARKER}-nomanifest`, !item.system.manifesting?.progression);
});

registerSheetSection({
  id: `${MODULE_ID}.class-note`,
  host: "item",
  part: "details",
  anchor: ".spellcasting-type",
  required: true,
  when: (app) => app.item.type === "class" && !!app.item.system.casting?.type,
  render: () => `<p class="notes ${MARKER}-class-note">${esc(t("PF1EL.Cast.ClassNotice"))}</p>`,
});
