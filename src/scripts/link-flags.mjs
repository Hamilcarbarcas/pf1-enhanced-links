/* PF1 Enhanced Links: flags on link
 *
 * A link row can carry boolean and dictionary item flags; the item that row creates
 * gets them added to its own `system.flags`. Supplements and Spell Supplements tabs,
 * like a rename. See DESIGN.md § Feature 13.
 *
 * Storage, on the parent:
 *   flags[MODULE_ID].linkFlags = [{ tab, uuid, boolean: [name], dictionary: [[name, value]] }]
 * An array, since a uuid's dots would expand as keys in an update. `tab` is a
 * SCRIPT_TAB key, so (tab, uuid) names a row the way a script category does.
 */

import { MODULE_ID } from "./enhanced-links.mjs";
import { rowControl } from "./row-controls.mjs";

const LINK_FLAGS = "linkFlags";

const t = (key, data) => _loc(key, data);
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
 *
 * @param {object} flags - From `linkFlagsFor`.
 * @param {Iterable<string>} current - The item's boolean flags; that list is written whole.
 */
export function linkFlagFields(flags, current) {
  const out = {};
  if (flags.boolean.length) out["system.flags.boolean"] = [...new Set([...(current ?? []), ...flags.boolean])];
  for (const [name, value] of flags.dictionary) out[`system.flags.dictionary.${name}`] = value;
  return out;
}

/** Apply a row's flags to creation data in place. True when any were set. */
export function applyLinkFlags(data, parent, tab, uuid) {
  const flags = linkFlagsFor(parent, tab, uuid);
  if (isEmpty(flags)) return false;
  for (const [path, value] of Object.entries(linkFlagFields(flags, booleanFlags(data)))) {
    foundry.utils.setProperty(data, path, value);
  }
  return true;
}

/** Boolean flags in source data: a list, or in data from before v12 an object of names. */
function booleanFlags(data) {
  const own = data?.system?.flags?.boolean ?? [];
  return Symbol.iterator in own ? own : Object.keys(own);
}

/** One line per flag, for the button's tooltip. */
function describe(flags) {
  return [...flags.boolean, ...flags.dictionary.map(([k, v]) => `${k}: ${v}`)];
}

// ─── Row control ────────────────────────────────────────────────────────────────

/** A row's flags button, or null when there is nothing to show. */
export function linkFlagControl({ item, kind, uuid, name, editable }) {
  const flags = linkFlagsFor(item, kind, uuid);
  const set = !isEmpty(flags);
  if (!set && !editable) return null;
  return rowControl({
    cls: "el-flags",
    active: set,
    tooltip: set
      ? [esc(t("PF1EL.LinkFlags.Set")), ...describe(flags).map(esc)].join("<br>")
      : esc(t("PF1EL.LinkFlags.Add")),
    html: `<i class="fa-solid fa-flag" inert></i>`,
    onClick: editable
      ? async () => {
          const next = await promptFlags(linkFlagsFor(item, kind, uuid), name);
          if (next !== null) await setLinkFlags(item, kind, uuid, next);
        }
      : null,
  });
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
