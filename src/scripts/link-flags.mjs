/* PF1 Enhanced Links: flags on link
 *
 * A link row can carry boolean and dictionary item flags; the item that row creates
 * gets them added to its own `system.flags`. Class Features, Spell Supplements, and
 * the system's Supplements tab, like a rename. See DESIGN.md § Feature 13.
 *
 * Storage, on the parent:
 *   flags[MODULE_ID].linkFlags = [{ tab, uuid, boolean: [name], dictionary: [[name, value]] }]
 * An array, since a uuid's dots would expand as keys in an update. `tab` is a
 * SCRIPT_TAB key, so (tab, uuid) names a row the way a script category does.
 */

import { MODULE_ID } from "./enhanced-links.mjs";
import { SCRIPT_TAB } from "./create-scripts.mjs";

const LINK_FLAGS = "linkFlags";
const CORE_SUPPLEMENTS_TAB = "supplements";

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

/** A flag name as PF1's own add/set methods clean it: no dots, no leading dashes. */
function cleanName(name) {
  const s = String(name ?? "").trim();
  return s ? s.replace(/[^\w_-]/g, "-").replace(/^-+/, "_") : "";
}

function stored(item) {
  const list = item?.getFlag(MODULE_ID, LINK_FLAGS);
  return Array.isArray(list) ? list : [];
}

/**
 * Tidy one row's flags: names cleaned, blanks and repeats dropped (the later value
 * of a repeated dictionary name wins). Dictionary values stay strings, as the
 * system's own flag editor writes them.
 */
function normalize({ boolean = [], dictionary = [] } = {}) {
  const bools = [...new Set(boolean.map(cleanName).filter(Boolean))];
  const dict = new Map();
  for (const [name, value] of dictionary) {
    const key = cleanName(name);
    if (key) dict.set(key, String(value ?? "").trim());
  }
  return { boolean: bools, dictionary: [...dict] };
}

const isEmpty = (f) => !f.boolean.length && !f.dictionary.length;

/** The row's flags, `{ boolean, dictionary }`; empty lists when it has none. */
export function linkFlagsFor(item, tab, uuid) {
  const rec = stored(item).find((r) => r?.tab === tab && r?.uuid === uuid);
  return normalize({
    boolean: Array.isArray(rec?.boolean) ? rec.boolean : [],
    dictionary: Array.isArray(rec?.dictionary) ? rec.dictionary : [],
  });
}

/** True when the row sets any flag. */
export function hasLinkFlags(item, tab, uuid) {
  return !isEmpty(linkFlagsFor(item, tab, uuid));
}

/** Set (or, with no flags, clear) one row's flags. */
export async function setLinkFlags(item, tab, uuid, flags) {
  const kept = stored(item).filter((r) => !(r?.tab === tab && r?.uuid === uuid));
  const clean = normalize(flags);
  if (!isEmpty(clean)) kept.push({ tab, uuid, ...clean });
  await item.setFlag(MODULE_ID, LINK_FLAGS, kept);
}

/** Drop one row's flags, e.g. when the row itself is removed. */
export async function deleteLinkFlagsFor(item, tab, uuid) {
  const list = stored(item);
  const kept = list.filter((r) => !(r?.tab === tab && r?.uuid === uuid));
  if (kept.length !== list.length) await item.setFlag(MODULE_ID, LINK_FLAGS, kept);
}

/**
 * The flat update keys a row's flags write. Added to the item's own flags; a
 * dictionary name the item already has takes the row's value.
 */
export function linkFlagFields(flags) {
  const out = {};
  for (const name of flags.boolean) out[`system.flags.boolean.${name}`] = true;
  for (const [name, value] of flags.dictionary) out[`system.flags.dictionary.${name}`] = value;
  return out;
}

/** Apply a row's flags to creation data in place. True when any were set. */
export function applyLinkFlags(data, parent, tab, uuid) {
  const flags = linkFlagsFor(parent, tab, uuid);
  if (isEmpty(flags)) return false;
  for (const [path, value] of Object.entries(linkFlagFields(flags))) {
    foundry.utils.setProperty(data, path, value);
  }
  return true;
}

/** One line per flag, for the button's tooltip. */
function describe(flags) {
  return [...flags.boolean, ...flags.dictionary.map(([k, v]) => `${k}: ${v}`)];
}

// ─── Row control ────────────────────────────────────────────────────────────────

/** A flags button on every row of a links panel, between the rename and the scripts. */
export function decorateLinkFlagRows(panel, { item, kind, editable }) {
  for (const row of panel.querySelectorAll("tr.links-item[data-uuid]")) {
    const uuid = row.dataset.uuid;
    const cell = row.querySelector("td.item-name");
    if (!uuid || !cell) continue;
    cell.querySelector(".el-flags")?.remove();

    const flags = linkFlagsFor(item, kind, uuid);
    const set = !isEmpty(flags);
    if (!set && !editable) continue;

    const btn = document.createElement("a");
    btn.className = `el-flags${set ? " active" : ""}`;
    btn.dataset.tooltip = set
      ? [esc(t("PF1EL.LinkFlags.Set")), ...describe(flags).map(esc)].join("<br>")
      : esc(t("PF1EL.LinkFlags.Add"));
    btn.innerHTML = `<i class="fa-solid fa-flag" inert></i>`;
    const before = cell.querySelector(".el-scripts") ?? cell.querySelector("a.source-item");
    if (before) cell.insertBefore(btn, before);
    else cell.append(btn);

    btn.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!editable) return;
      const source = cell.querySelector(".name")?.textContent?.trim() ?? "";
      const next = await promptFlags(linkFlagsFor(item, kind, uuid), source);
      if (next === null) return;
      await setLinkFlags(item, kind, uuid, next);
    });
  }
}

const boolRow = (name = "") => `<div class="el-flags-row el-flags-bool">
    <input type="text" name="bname" value="${esc(name)}" placeholder="${esc(t("PF1EL.LinkFlags.Name"))}">
    <a class="el-flags-remove" data-tooltip="${esc(t("PF1EL.LinkFlags.Remove"))}"><i class="fa-solid fa-trash" inert></i></a>
  </div>`;

const dictRow = (name = "", value = "") => `<div class="el-flags-row el-flags-dict">
    <input type="text" name="dname" value="${esc(name)}" placeholder="${esc(t("PF1EL.LinkFlags.Name"))}">
    <input type="text" name="dvalue" value="${esc(value)}" placeholder="${esc(t("PF1EL.LinkFlags.Value"))}">
    <a class="el-flags-remove" data-tooltip="${esc(t("PF1EL.LinkFlags.Remove"))}"><i class="fa-solid fa-trash" inert></i></a>
  </div>`;

/** The edited flags, `{ boolean, dictionary }`, or null when cancelled. */
async function promptFlags(current, source) {
  const { DialogV2 } = foundry.applications.api;
  const content = `<div class="el-flags-editor">
      <p class="hint">${esc(t("PF1EL.LinkFlags.Intro", { name: source }))}</p>
      <fieldset>
        <legend>${esc(t("PF1.FlagsBoolean"))}</legend>
        <div class="el-flags-list el-flags-bools">${current.boolean.map((n) => boolRow(n)).join("")}</div>
        <a class="el-flags-add" data-add="bool"><i class="fa-solid fa-plus" inert></i> ${esc(t("PF1EL.LinkFlags.AddBool"))}</a>
      </fieldset>
      <fieldset>
        <legend>${esc(t("PF1.FlagsDictionary"))}</legend>
        <div class="el-flags-list el-flags-dicts">${current.dictionary.map(([k, v]) => dictRow(k, v)).join("")}</div>
        <a class="el-flags-add" data-add="dict"><i class="fa-solid fa-plus" inert></i> ${esc(t("PF1EL.LinkFlags.AddDict"))}</a>
      </fieldset>
      <p class="hint">${esc(t("PF1EL.LinkFlags.Hint"))}</p>
    </div>`;

  const read = (form) => ({
    boolean: [...form.querySelectorAll('.el-flags-bool [name="bname"]')].map((i) => i.value),
    dictionary: [...form.querySelectorAll(".el-flags-dict")].map((row) => [
      row.querySelector('[name="dname"]').value,
      row.querySelector('[name="dvalue"]').value,
    ]),
  });

  const result = await DialogV2.wait({
    window: { title: t("PF1EL.LinkFlags.Title"), icon: "fa-solid fa-flag" },
    classes: ["el-flags-dialog"],
    position: { width: 420 },
    content,
    buttons: [
      { action: "save", label: t("PF1EL.LinkFlags.Save"), icon: "fa-solid fa-check", default: true, callback: (_ev, button) => read(button.form) },
      { action: "cancel", label: t("Cancel"), icon: "fa-solid fa-xmark", callback: () => null },
    ],
    render: (_ev, dialog) => {
      const root = dialog.element;
      const wire = (scope) =>
        scope.querySelectorAll(".el-flags-remove").forEach((a) =>
          a.addEventListener("click", (ev) => {
            ev.preventDefault();
            a.closest(".el-flags-row")?.remove();
          })
        );
      wire(root);
      root.querySelectorAll(".el-flags-add").forEach((a) =>
        a.addEventListener("click", (ev) => {
          ev.preventDefault();
          const dict = a.dataset.add === "dict";
          const list = root.querySelector(dict ? ".el-flags-dicts" : ".el-flags-bools");
          const holder = document.createElement("div");
          holder.innerHTML = dict ? dictRow() : boolRow();
          const row = holder.firstElementChild;
          list.append(row);
          wire(row);
          row.querySelector("input")?.focus();
        })
      );
    },
    rejectClose: false,
  });
  return result && typeof result === "object" ? result : null;
}

// ─── System Supplements tab ─────────────────────────────────────────────────────

Hooks.on("renderItemSheetPF", (app, html) => {
  const item = app.item;
  if (!item) return;
  const el = html?.[0] ?? html;
  const panel = el.querySelector(`section.links-body .tab[data-group="links"][data-tab="${CORE_SUPPLEMENTS_TAB}"]`);
  if (panel) decorateLinkFlagRows(panel, { item, kind: SCRIPT_TAB.supplements, editable: app.isEditable });
});
