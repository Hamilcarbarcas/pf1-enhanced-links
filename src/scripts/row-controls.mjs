/* PF1 Enhanced Links: the buttons on link rows
 *
 * One pass per panel draws every control in a fixed order, just left of the book icon.
 * Each feature's file builds its own button (`<feature>Control(ctx)`); this file only
 * places them.
 */

/** A row button. `onClick` null leaves it inert (a locked sheet still shows the tooltip). */
export function rowControl({ cls, active = false, tooltip, html, onClick }) {
  const btn = document.createElement("a");
  btn.className = `${cls}${active ? " active" : ""}`;
  btn.dataset.tooltip = tooltip;
  btn.innerHTML = html;
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onClick?.();
  });
  return btn;
}

/**
 * @param {HTMLElement} panel - A links tab.
 * @param {object} ctx
 * @param {Item} ctx.item       - The parent whose rows these are.
 * @param {string} ctx.kind     - SCRIPT_TAB key.
 * @param {boolean} ctx.editable
 * @param {Function[]} controls - Left to right.
 */
export function decorateRows(panel, { item, kind, editable }, controls) {
  for (const row of panel.querySelectorAll("tr.links-item[data-uuid]")) {
    const uuid = row.dataset.uuid;
    const cell = row.querySelector("td.item-name");
    if (!uuid || !cell) continue;
    for (const old of cell.querySelectorAll("[data-el-control]")) old.remove();

    const name = cell.querySelector(".name")?.textContent?.trim() ?? "";
    const book = cell.querySelector("a.source-item");
    for (const make of controls) {
      const el = make({ item, kind, uuid, name, editable });
      if (!el) continue;
      el.dataset.elControl = "";
      if (book) cell.insertBefore(el, book);
      else cell.append(el);
    }
  }
}
