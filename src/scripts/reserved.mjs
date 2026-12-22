/* PF1 Enhanced Links: actions the engine adds to on-actor items. Actions carry no
 * flags, so a reserved id marks each. DESIGN.md § Reserved actions. */

const LOG = "PF1 Enhanced Links |";

export const SELECT_ACTION_ID = "pf1elSelect";
export const CHOICE_ACTION_ID = "pf1elSpellChoice";
export const BOOK_ACTION_ID = "pf1elBookChoice";

// `sort` lists them after the item's own actions, in this order.
const DEFS = {
  [SELECT_ACTION_ID]: { name: "PF1EL.Sel.ChooseAction", img: "icons/svg/item-bag.svg", sort: 9_000_001 },
  [CHOICE_ACTION_ID]: { name: "PF1EL.Cast.ChooseAction", img: "icons/svg/book.svg", sort: 9_000_002 },
  [BOOK_ACTION_ID]: { name: "PF1EL.Book.ChooseAction", img: "icons/svg/book.svg", sort: 9_000_003 },
};

export const RESERVED_IDS = new Set(Object.keys(DEFS));

/** id -> handler that opens the action's chooser for an item. */
const openers = new Map();

/** Register what using a reserved action opens. */
export function onReservedUse(id, open) {
  openers.set(id, open);
}

function actionData(id) {
  const { name, img, sort } = DEFS[id];
  return new pf1.models.components.Action({
    _id: id,
    name: _loc(name),
    img,
    sort,
    actionType: "other",
    activation: { type: "nonaction", unchained: { type: "nonaction" } },
  }).toObject();
}

/** Whether this item can hold actions at all. */
export const holdsActions = (item) => "actions" in (item?.system?.schema?.fields ?? {});

/**
 * The update that makes one reserved action present or absent, or null when nothing
 * would change. Touches no other action.
 */
export function reservedUpdate(item, id, present) {
  const has = id in (item._source.system?.actions ?? {});
  if (present === has || (present && !holdsActions(item))) return null;
  return { [`system.actions.${id}`]: present ? actionData(id) : _del };
}

const reservedOf = (actionUse) => {
  const id = actionUse?.action?.id;
  return RESERVED_IDS.has(id) ? openers.get(id) : null;
};

const failed = (err) => console.error(LOG, "a reserved action failed", err);

// pf1-new-script-hooks: cancel before the attack dialog opens.
Hooks.on("pf1PreAttackDialog", (actionUse) => {
  const open = reservedOf(actionUse);
  if (!open) return;
  actionUse.shared.reject = true;
  Promise.resolve(open(actionUse.item)).catch(failed);
});

// Without it the use gets this far, past the dialog. Cancel here instead.
Hooks.on("pf1.action.prepared", (actionUse) => {
  if (!RESERVED_IDS.has(actionUse?.action?.id)) return;
  const open = reservedOf(actionUse);
  if (open) Promise.resolve(open(actionUse.item)).catch(failed);
  return false;
});
