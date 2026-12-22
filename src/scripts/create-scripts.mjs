/* PF1 Enhanced Links: create scripts on links
 *
 * A per-row script that runs on an item when a link creates it, on the Supplements
 * and Spell Supplements tabs. See DESIGN.md § Feature 4.
 *
 * Storage: ordinary script calls in the PARENT's system.scriptCalls, under a
 * synthetic category `pf1el:create:<tab>:<entry uuid>`. The category is never
 * registered, so PF1 would list these under "Invalid category" on the item sheet and
 * its editor would move them to a registered one; both are guarded below.
 *
 * Execution: a transient script call whose parent is the CREATED item, so the
 * script's `item` is the new item, as in a normal create script.
 */

import { MODULE_ID } from "./enhanced-links.mjs";
import { rowControl } from "./row-controls.mjs";

const LOG = "PF1 Enhanced Links |";
const PREFIX = "pf1el:create:";

/** Tab keys; also the middle segment of the stored category. */
export const SCRIPT_TAB = {
  spellSupplements: "spellSupplements",
  supplements: "supplements",
};

const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

function categoryFor(kind, uuid) {
  return `${PREFIX}${kind}:${uuid}`;
}

/** The create scripts of one link row, in stored order. */
export function scriptsFor(item, kind, uuid) {
  const category = categoryFor(kind, uuid);
  return item.scriptCalls?.filter((sc) => sc.category === category) ?? [];
}

/** Whether a stored category is one of ours. */
const isLinkCategory = (category) => typeof category === "string" && category.startsWith(PREFIX);

/** Delete one row's scripts, e.g. when the row itself is removed. */
export async function deleteScriptsFor(item, kind, uuid) {
  const update = {};
  for (const sc of scriptsFor(item, kind, uuid)) update[`system.scriptCalls.${sc.id}`] = _del;
  if (!foundry.utils.isEmpty(update)) await item.update(update, { render: false });
}

// ─── Execution ──────────────────────────────────────────────────────────────────

/**
 * Run a row's create scripts against the item it just created. Never throws: a
 * failing script is logged and the rest still run.
 */
export async function runCreateScripts({ parent, child, kind, source, extra = {} }) {
  const scripts = scriptsFor(parent, kind, source);
  if (!scripts.length || !child) return;

  const ScriptCall = pf1.models.components.ScriptCall;
  const shared = { category: "create" };
  for (const sc of scripts) {
    try {
      const call = new ScriptCall(sc.toObject(), { parent: child });
      await call.execute(shared, { parent, source, link: kind, ...extra });
    } catch (err) {
      console.error(LOG, `create script "${sc.name}" from "${parent.name}" failed on "${child.name}":`, err);
    }
  }
}

// System Supplements scripts are run from supplements.mjs, which tracks which
// parent claims which supplement.

// ─── Row control ────────────────────────────────────────────────────────────────

/** A row's script controls: a chip per script, then (when editable) a +. */
export function scriptsControl({ item, kind, uuid, editable }) {
  const box = document.createElement("span");
  box.className = "el-scripts";
  for (const sc of scriptsFor(item, kind, uuid)) {
    if (!sc.hide) box.append(scriptChip(item, sc.id, editable));
  }
  if (editable) {
    box.append(
      rowControl({
        cls: "el-script-add",
        tooltip: "PF1EL.Script.Add",
        html: `<i class="fa-solid fa-plus" inert></i>`,
        onClick: async () => {
          const data = { category: categoryFor(kind, uuid), type: "script" };
          const created = await pf1.models.components.ScriptCall.create([data], { parent: item });
          created?.forEach((sc) => sc?.edit());
        },
      })
    );
  }
  return box;
}

function scriptChip(item, id, editable) {
  const script = () => item.scriptCalls?.get(id);
  const { img, name } = script();
  const chip = rowControl({
    cls: "el-script-chip",
    tooltip: esc(editable ? `${name} (${_loc("PF1EL.Script.RemoveHint")})` : name),
    html: img ? `<img src="${esc(img)}" alt="">` : `<i class="fa-solid fa-code" inert></i>`,
    onClick: () => script()?.edit({ editable }),
  });
  if (!editable) return chip;
  chip.addEventListener("contextmenu", async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const sc = script();
    if (!sc) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: _loc("PF1EL.Script.RemoveTitle") },
      content: `<p>${esc(_loc("PF1EL.Script.RemoveConfirm", { name: sc.name }))}</p>`,
    });
    if (ok) await sc.delete();
  });
  return chip;
}

// ─── Guards for our unregistered category ───────────────────────────────────────

// PF1's editor lists registered categories only and saves the select's value, so saving
// would move the script off its row. Give the select one option: the stored category.
Hooks.on("renderScriptEditor", (app, element) => {
  const stored = app.scriptCall?.category;
  if (!isLinkCategory(stored)) return;
  const select = element.querySelector('select[name="category"]');
  if (!select) return;
  const option = new Option(_loc("PF1EL.Script.Category"), stored, true, true);
  select.replaceChildren(option);
});

// Take ours out of the item sheet's "Invalid category" group; they are on their rows.
Hooks.once("setup", () => {
  libWrapper.register(
    MODULE_ID,
    "pf1.applications.item.abstract.ItemSheetPF.prototype._prepareScriptCalls",
    function (wrapped, context, ...args) {
      const result = wrapped(context, ...args);
      const invalid = context?.scriptCalls?._invalid;
      if (invalid) {
        invalid.items = invalid.items.filter((sc) => !isLinkCategory(sc.category));
        if (!invalid.items.length) delete context.scriptCalls._invalid;
      }
      return result;
    },
    "WRAPPER"
  );
});
