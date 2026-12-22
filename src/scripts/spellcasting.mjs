/* PF1 Enhanced Links: spellcasting on features. DESIGN.md § Feature 6.
 *
 * The engine's one call into it. The parts:
 *   casting-config.mjs     reading a feature's settings
 *   casting-profiles.mjs   Grant and Modify, which write to spellcasting profiles
 *   casting-advance.mjs    Advance rows and level offsets, which are computed
 */

import { chooseTargets, settleChoices } from "./casting-advance.mjs";
import { reconcileProfiles } from "./casting-profiles.mjs";
import { listTagOf, maxLevelOf, spelllikeProfile } from "./profiles.mjs";

/**
 * Bring the actor's profiles in line with its items' spellcasting config. Owner-level
 * writes only. Returns true if anything changed.
 */
export async function reconcileSpellcasting(actor) {
  const profiles = await reconcileProfiles(actor);
  const choices = await settleChoices(actor);
  return profiles || choices;
}

globalThis.pf1EnhancedLinks = {
  ...(globalThis.pf1EnhancedLinks ?? {}),
  chooseTargets,
  listTagOf,
  maxLevelOf,
  spelllikeProfile,
};
