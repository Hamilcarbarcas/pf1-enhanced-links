/* PF1 Enhanced Links: converting data stored before Foundry v14 / PF1 v12.
 * DESIGN.md § Converting older data. The rules are in convert-rules.mjs.
 *
 * A world is converted once, by the active GM, after PF1's own migration. Until then the
 * engine is paused: it would read older data as grants nobody wants, and take them away.
 * Compendiums are converted on request: `pf1EnhancedLinks.convertPacks(...)`.
 */

import { MODULE_ID } from "./enhanced-links.mjs";
import { ACTOR_KEYS, convertBooks, convertItem } from "./convert-rules.mjs";
import { addends } from "./casting-profiles.mjs";
import { uniform } from "./dedupe.mjs";
import { profilesOf } from "./profiles.mjs";
import { isConverted, setConverted } from "./selections.mjs";

const LOG = "PF1 Enhanced Links | convert:";
const flag = (key) => `flags.${MODULE_ID}.${key}`;

/** A uuid as PF1's own migration rewrites the ones in link rows. */
function canon(uuid) {
  const full = uniform(uuid);
  return pf1.migrations.moved[full] ?? full;
}

const plain = (v) => v && typeof v === "object" && !Array.isArray(v);

/** One item's update, or null. */
function itemUpdate(item) {
  const source = item._source;
  const changes = convertItem(
    {
      flags: source.flags?.[MODULE_ID] ?? {},
      rows: source.system?.links?.supplements ?? [],
      scripts: Object.entries(source.system?.scriptCalls ?? {}).map(([id, sc]) => ({ id, category: sc?.category })),
    },
    canon
  );
  const update = {};
  if (changes) {
    for (const [key, value] of Object.entries(changes.flags)) {
      update[flag(key)] = value === undefined ? _del : plain(value) ? _replace(value) : value;
    }
    if (changes.rows) update["system.links.supplements"] = changes.rows;
    for (const [id, category] of Object.entries(changes.scripts)) update[`system.scriptCalls.${id}.category`] = category;
  }
  const made = source.flags?.pf1?.source;
  if (typeof made === "string" && canon(made) !== made) update["flags.pf1.source"] = canon(made);
  return foundry.utils.isEmpty(update) ? null : update;
}

/** Each profile's update from the actor's records, and the profiles to check by hand. */
function profileUpdates(actor) {
  const flags = actor.flags?.[MODULE_ID] ?? {};
  const profiles = profilesOf(actor).map((p) => ({
    id: p.id,
    identifier: p.system.identifier,
    classOffset: p._source.system.classOffset,
    clFormula: p._source.system.cl?.formula,
    cantrips: p._source.system.cantrips?.enabled,
    asf: p._source.system.asf?.enabled,
  }));
  const { updates, manual } = convertBooks(flags, profiles, addends);
  const out = Object.entries(updates).map(([_id, { flags: own, fields }]) => ({
    _id,
    ...fields,
    ...Object.fromEntries(Object.entries(own).map(([k, v]) => [flag(k), plain(v) ? _replace(v) : v])),
  }));
  return { updates: out, manual };
}

/**
 * Convert one actor and its items. The actor's own records go last, so a run that stops
 * half way can be repeated.
 */
async function convertActor(actor, { dryRun, report }) {
  const items = [];
  for (const item of actor.items) {
    const update = itemUpdate(item);
    if (update) items.push({ _id: item.id, ...update });
  }
  const { updates: books, manual } = profileUpdates(actor);
  const spent = ACTOR_KEYS.filter((key) => key in (actor.flags?.[MODULE_ID] ?? {}));
  if (!items.length && !books.length && !spent.length) return;

  report.actors.push(actor.uuid);
  report.items += items.length;
  report.profiles += books.length;
  if (manual.length) report.check.push(`${actor.name}: ${manual.join(", ")}`);
  if (dryRun) return;

  // New options each time: Foundry writes the operation's parent into the object it is given.
  if (items.length) await actor.updateEmbeddedDocuments("Item", items, { render: false });
  if (books.length) await actor.updateEmbeddedDocuments("Item", books, { render: false });
  if (spent.length) await actor.update(Object.fromEntries(spent.map((key) => [flag(key), _del])), { render: false });
}

const newReport = () => ({ actors: [], items: 0, profiles: 0, check: [], failed: [] });

/** Run `work` for one document, noting a failure instead of stopping. */
async function attempt(report, doc, work) {
  try {
    await work();
  } catch (err) {
    report.failed.push(doc.uuid);
    console.error(LOG, "failed on", doc.uuid, err);
  }
}

/**
 * Convert every item and actor in the world, unlinked tokens included.
 * @param {object} [options]
 * @param {boolean} [options.dryRun=false]  Report only.
 */
export async function convertWorld({ dryRun = false } = {}) {
  if (!game.user.isGM) throw new Error(`${LOG} GM only.`);
  const report = newReport();

  const items = game.items.map((item) => ({ item, update: itemUpdate(item) })).filter(({ update }) => update);
  report.items += items.length;
  if (!dryRun) for (const { item, update } of items) await attempt(report, item, () => item.update(update));

  // World actors first: a token's copy shows its base actor's changes.
  for (const actor of game.actors) await attempt(report, actor, () => convertActor(actor, { dryRun, report }));
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (token.actorLink || !token.actor) continue;
      await attempt(report, token.actor, () => convertActor(token.actor, { dryRun, report }));
    }
  }
  return report;
}

/**
 * Convert compendiums, once PF1 has migrated them. A locked one is skipped unless `unlock` is set;
 * it is locked again afterwards.
 * @param {string[]} [ids]  Pack ids. Default: every Item and Actor pack outside the system.
 * @param {object} [options]
 * @param {boolean} [options.dryRun=true]  Report only.
 * @param {boolean} [options.unlock=false]
 */
export async function convertPacks(ids = null, { dryRun = true, unlock = false } = {}) {
  if (!game.user.isGM) throw new Error(`${LOG} GM only.`);
  const packs = game.packs.filter(
    (pack) =>
      ["Item", "Actor"].includes(pack.documentName) &&
      (ids ? ids.includes(pack.collection) : pack.metadata.packageType !== "system")
  );
  const reports = {};
  for (const pack of packs) {
    if (!dryRun && pack.locked && !unlock) {
      console.warn(LOG, "locked, skipped:", pack.collection);
      continue;
    }
    const report = (reports[pack.collection] = newReport());
    const relock = !dryRun && pack.locked;
    if (relock) await pack.configure({ locked: false });
    try {
      for (const doc of await pack.getDocuments()) {
        await attempt(report, doc, async () => {
          if (pack.documentName === "Actor") return convertActor(doc, { dryRun, report });
          const update = itemUpdate(doc);
          if (!update) return;
          report.items++;
          if (!dryRun) await doc.update(update);
        });
      }
    } finally {
      if (relock) await pack.configure({ locked: true });
    }
  }
  console.log(LOG, dryRun ? "packs, dry run" : "packs", reports);
  return reports;
}

// PF1 announces this once its own migration is over, or wasn't needed.
Hooks.once("pf1.ready", async () => {
  if (isConverted() || !game.user.isActiveGM) return;
  // Not migrated after all (stopped by an error, or a development build): wait for the next load.
  if (pf1.migrations.check().need) return void ui.notifications.warn(_loc("PF1EL.Convert.Waiting"), { permanent: true });

  const report = await convertWorld();
  if (report.failed.length) {
    return void ui.notifications.error(_loc("PF1EL.Convert.Failed", { count: report.failed.length }), { permanent: true });
  }
  await setConverted();
  if (report.items || report.actors.length) {
    console.log(LOG, "world", report);
    ui.notifications.info(_loc("PF1EL.Convert.Done", { items: report.items, actors: report.actors.length }));
  }
  if (report.check.length) {
    ui.notifications.warn(_loc("PF1EL.Convert.Check", { list: report.check.join("; ") }), { permanent: true });
  }
});

globalThis.pf1EnhancedLinks = { ...(globalThis.pf1EnhancedLinks ?? {}), convertWorld, convertPacks };
