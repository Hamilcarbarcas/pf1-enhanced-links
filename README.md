# PF1 Enhanced Links

A module for the Foundry VTT **Pathfinder 1e** system that extends an item's
**Links** tab. The system's own *Supplements* gain archetypes, prerequisites, new names,
flags, and scripts, and a **Spell Supplements** tab hands an item's spells to the correct
spellbook automatically.

> **Status:** early development. The configuration UI, the storage, and the engine
> that creates and removes linked items as gates are crossed are all in place. See
> [`DESIGN.md`](DESIGN.md) for the full design.

## The tabs

Both are inside an item's **Links** tab.

Spell Supplements with *Level gating* enabled and the archetype checklist are sorted by
level (ties by name). A level you type saves right away, and the row moves to its new
place when you leave the field. The stored link order itself is never rewritten.

### Supplements
This is the system's own tab. A row with a **level** is added when the item's associated
class (`system.class`) reaches that level on an actor. A row without one is added together
with the item. The system's level-up window lists the rows of the new level.

The system adds a feature's leveled rows only while its class gains a level. This module
also adds them when the feature arrives after the class or before it, and when you change
the rows on an actor's own copy. It is also what gives leveled rows everything below: new
names, flags, scripts, and prerequisites.

**Replaces class features (archetypes).** At the top of the tab on a class feature: enable
"Replaces class features" and drop the **base class** to see its leveled features as a
checklist; tick the ones this feature replaces. On an actor, replaced features are not
granted on level-up, not listed in the level-up window, and removed if already present. A
class feature that grants its own replacements *and* replaces base features is a complete
archetype. (The base class is asked for because a compendium feature doesn't yet know which
class it belongs to.)

On an actor, a feature with "Replaces class features" on becomes a child of its
class, so deleting the class removes the archetype too, along with everything the
archetype granted.

### Spell Supplements
Drop **spells** here and pick a **destination**:

- **Class Spellcasting**: the spells join the spellbook provided by the item's
  associated class.
- **Spell-like Abilities**: the spells join the actor's spell-like abilities book.
- **Spellbook by kind**: the spells join one of the actor's spellbooks of a chosen
  **Kind** (arcane, divine, psychic, alchemy, or any), for an item with no class, such
  as a magic belt. With one such spellbook in use, it is picked by itself. With
  several, the item gets a **Choose Spellbook** action: use it to pick one. On the
  actor's copy of the item, the tab shows the chosen book, with a button to choose
  again. Not offered on races, classes, or containers, which can't have actions.

When an item needs more than one choice, its Choose actions sit together after the
item's own actions.

A **Level gating** checkbox controls whether entries are gated. When enabled, each
spell appears once the gate is met: the associated class's level (Class
Spellcasting), the chosen spellbook's class level (Spellbook by kind), or the actor's
Hit Dice (Spell-like Abilities). When disabled, the spells are present whenever the
item is on the actor.

On a class feature in **Spell-like Abilities** mode, a **Gate on** dropdown picks what
the levels count: the actor's **Hit Dice** (the default) or the item's **Class level**,
for a class ability such as a shadowdancer's *darkness*.

With gating on, each row also has an **Until** level: the spell is removed when the
gate reaches it, so another row can take over. Leave it blank to keep the spell.

A **Require castable level** checkbox (Class Spellcasting and Spellbook by kind,
**on by default**)
adds a second condition: the spell also waits until the destination spellbook can
cast that spell level. This is what lets a single feature serve both a full and a
partial caster. Give each spell the level gate the full caster should get it at; the
partial caster then receives it at whichever comes later, that gate or its own
casting progression, and simply never receives spells of a level its progression
never reaches. Because the default is on, Class Spellcasting lists you configured
before this option existed pick up the check too; untick it to go back to gating on
class level alone.

The check reads the book's caster type and casting progression only. It ignores the
casting ability score, so ability damage or a temporary penalty can't make already
granted spells vanish and reappear. (For a spellbook set to manual slots the system
has no progression to consult and allows levels by caster type alone, up to 4th for
low and 6th for medium, so on those books the entry's own level gate does the pacing.)

A **Domain/School spells** checkbox (Class Spellcasting and Spellbook by kind, off by
default) marks
every spell this item grants as a Domain/School spell, the same setting as on the
spell's own sheet. Changing the checkbox later updates spells already on the actor.
A spell you toggle by hand keeps your setting until the checkbox changes again.

A **Bonus spells known** checkbox (Class Spellcasting only, off by default) is for a
class that knows a set number of spells, such as a sorcerer or oracle. Spells this item
grants then don't count against that number: each one adds one to the spells known of
its own spell level, shown in the spellbook's settings as `1[Bonus spells known]` in
that level's offset. It is added when the spell arrives and removed with it. Leave the
book's **Domain/School Slots** at 0 for these. It has no effect on a class that
prepares spells, or on spells also marked Domain/School.

A **Requires flag** field, in any mode, holds every spell back until the item has
that boolean flag, added on the Advanced tab of the actor's copy. Removing the flag
takes the spells away, along with any preparations of them. Leave it blank to grant
as usual.

On a physical item, **Usable only while worn** refuses to use these spells while the
item is unequipped. The spells stay on the actor, prepared as they were. A spell-like
ability several items grant can still be used if any of them is worn or doesn't
need to be.

For example, a belt whose wearer can give 4th- and 5th-level divine slots to it is
one stand-in spell per level, with **Spellbook by kind** set to Divine, **Requires
flag** set to `attuned`, and **Usable only while worn** ticked. The wearer prepares
the stand-ins in ordinary slots once the GM adds the `attuned` flag.

In **Spell-like Abilities** mode each spell also gets a **Times/day** value that
sets its uses per day on the actor (0 = at-will). Changing it later updates the
spell already on the actor.

Times/day can also be a formula, worked out from the item's roll data, so `@class.level`
is the item's class level. A formula never makes a spell at will: below 1, the spell
isn't granted yet. The count is worked out again when a level changes, the item is
edited, or a spellbook changes, so base it on levels. A formula on an ability modifier
won't follow a buff until one of those happens.

For example, a shadowdancer gets *darkness* 1/day at 3rd level, 2/day at 5th, and
*deeper darkness* 3/day at 7th. With **Gate on** set to Class level, that's two rows:

| Spell | Level | Until | Times/day |
|---|---|---|---|
| *Darkness* | 3 | 7 | `floor((@class.level - 1) / 2)` |
| *Deeper darkness* | 7 | | `3` |

**Pools.** Spell-like spells can share one daily count ("1/day: *enlarge person*
or *reduce person*"): pick the same **Pool** (A, B or C) on each row. A pool has a
single Times/day, so editing it on one row changes the others, and a row joining a
pool takes the pool's value. On the actor, using any spell in the pool spends the
count for all of them. Each pooled spell shows a <i class="fa-solid fa-link"></i>
link icon after its name on the actor sheet; hover it to see the rest of its pool.

**Granted-by icon.** Every spell these tabs put on an actor shows a
<i class="fa-solid fa-gift"></i> gift icon after its name on the actor sheet. Hover
it to see which item granted it and, for spell-like abilities, how many uses each
one gives, e.g. *Race (1/day)*, *Feat (at will)*. A stacked spell lists every item
contributing to it. A pool belongs to its item: two items that both use pool A
don't share. Pools are ignored at 0 Times/day, since an at-will ability has no
count to share.

**Stacking.** When more than one item grants the same spell-like ability, they add
up on one spell instead of creating copies: 1/day from a race and 2/day from a feat
is one spell at 3/day, and any at-will grant makes it at will. The new uses are
available right away. Removing an item, or its level gate dropping, takes back only
that item's share, and the spell goes when its last grant does. A spell granted by
one item is that item's child, as usual; a spell granted by several is nobody's
child, so deleting one of them can't delete it. Pooled spells never stack: each
stays its own copy, because one count can't be both shared and separate.

## Create scripts on links

Every row of **Supplements** and **Spell Supplements** can carry scripts that run on the item **when that link creates
it**. Use them to grant a variant without a separate compendium entry: a
cold-themed school's *fireball* that deals cold damage, or *align weapon* that can
only align to good.

The controls sit in the row's name cell, just left of the
<i class="fa-solid fa-book"></i> book icon:

- <i class="fa-solid fa-plus"></i> creates a script stored on this item, for this row
  only, and opens the editor.
- Each script then shows as an icon in the row. Click it to edit. Right-click it to
  remove it.

A script works like an item's own create script call. `item` is the newly created
item, and `actor`, `token` and `shared` are available as usual. The scope also has
`parent` (the item granting it), `source` (the linked uuid) and `link` (which tab).
A typical script just updates the new item:

```js
const damage = item.defaultAction.toObject().damage;
damage.parts[0].types = ["cold"];
await item.defaultAction.update({ damage });
```

Notes:

- Scripts run **every time** the link creates the item: the first grant, a level
  gate crossed again, or re-adding a granted item that was deleted by hand. Editing a
  script doesn't change items that are already granted.
- Scripts of leveled Supplements rows, and of Spell Supplements, run on the GM's client, or
  with no GM connected on the client of whoever made the change. Those of other Supplements
  rows run on the client of whoever added the parent item.
- A spell-like spell from a row with scripts is always its own copy and never
  stacks with the same spell from another item. Its uses per day still come from
  the row's Times/day.
- Removing a row also removes its scripts, new name, and flags.
- On the Supplements tab, when the actor already has the item, a newly added parent runs
  its scripts on that existing item. See below.

## Renaming on links

The same rows can also give the item they add a new name. Click
<i class="fa-solid fa-i-cursor"></i> in the row's name cell, left of the script icons,
and type the name: a *Ki Pool* supplement can arrive as *Ki Pool (Monk)*. The icon is
highlighted while a name is set, and its tooltip shows it. Clear the box to go back to
the original name.

- The row still shows the linked item's own name.
- Only an item the link **creates** is renamed. On the Supplements tab, an item the actor
  already had keeps its name.
- The item's tag stays the one its original name gave it, so `@resources` keys and
  anything else keyed to the tag keep working.
- The item remembers its original name in `flags.pf1-enhanced-links.renamedFrom`, for
  other modules that find items by name.
- Like scripts, a new name applies the next time the row creates its item, and a
  renamed spell-like spell never stacks with another copy.

## Flags on links

The same rows can also set item flags on the item they add. Click
<i class="fa-solid fa-flag"></i> in the row's name cell, between the rename and script
icons, and list boolean flags and dictionary flags (name and value), as on an item's
Advanced tab: a *Bloodline Arcana* supplement can arrive with a boolean `arcana` flag, or a
*Ki Pool* with a dictionary `kiClass: monk`. The icon is highlighted while any flag is
set, and its tooltip lists them.

- The flags are added to the item's own. A dictionary flag the item already has takes
  the row's value; nothing is removed.
- Only an item the link **creates** gets them. On the Supplements tab, an item the actor
  already had is left alone.
- Like scripts and renames, flags apply the next time the row creates its item, and a
  spell-like spell with row flags never stacks with another copy.

## No duplicate linked items

PF1's own **Supplements** create a new copy every time an item linking them is added,
even when the actor already has one. A second copy of a feature produces PF1's
duplicate tag warnings. With **Don't duplicate linked items** on (a world setting,
**on by default**), an actor that already has the item keeps its one copy. The new
item shares it, and runs its create scripts on it. Leveled rows work the same way: a
feature the actor already has, for example from a class or another feat, is shared rather
than granted a second time.

- **Counts as already present:** the same source item, or an item of the same type
  and subtype with the same identifier (tag). A class feature never counts as a copy
  of the feat it supplies, even when both have the same name.
- **Always copied:** physical items (two kits that each grant rope give two ropes)
  and spells.
- **Removing one parent**, or the class dropping below one row's level, leaves a shared
  item in place for the others. It goes when the last item that granted it is
  removed. An item that was already on the actor before a link shared it (added by
  hand, or from a class) is never removed this way.

Turn the setting off to get PF1's normal copies back.

## Prerequisites on supplements

A row on PF1's own **Supplements** tab can wait for the character to qualify. Click
<i class="fa-solid fa-lock-open"></i> in the row's name cell and set any of:

- **Minimum BAB**
- **Minimum Hit Dice**
- **Skill ranks**: one row per skill. For a skill with subskills (Craft, Perform,
  Profession, Artistry, Lore), name a subskill such as **Alchemy** to require that one's
  ranks. Leave it blank and the highest subskill counts. **Knowledge (any)** counts the
  highest Knowledge skill.
- **Features**: drop items the character must have, such as **Dodge** or **Rage**. The
  character's copy counts whether it came from that compendium entry or is a different item
  of the same type and name. A disabled feature, an inactive buff, or an unequipped item
  doesn't count.

Each list has an **Any one is enough** box. Unticked, every row is required. Ticked, one
is enough (**Dodge** or **Mobility**). BAB and Hit Dice are always required.

The lock turns solid and highlighted, and its tooltip lists the requirements. On an item
already on a character, it also says what's still short.

- The supplement isn't added with the item. It arrives as soon as every requirement is
  met, and is removed again if one stops being met (ranks retrained, a level lost, a
  required feature removed or disabled). When it comes back, it's a fresh copy.
- Blank fields aren't checked. **Clear** removes them all, and the supplement goes back to
  arriving with the item.
- If another item on the character links the same supplement without requirements, that
  item adds it as usual.
- Renames, flags, and create scripts on the row still apply when the supplement arrives.
- A character's existing copy of the item doesn't pick up rows added in the compendium later;
  a fresh copy does.

## Class level and HP on supplements

A class on PF1's own **Supplements** tab can arrive at a set level, with set HP. Use it for
racial Hit Dice: a race links its racial class, which arrives with as many levels as the race
has Hit Dice. Click <i class="fa-solid fa-layer-group"></i> in the class row's name cell and
set:

- **Level**: the level the class is added at. Its class features up to that level are added
  with it.
- **HP**: the class's hit points. A number or a formula: `@level` is the level above, `@hd`
  the class's hit die size. It starts filled in with `@level * (@hd + 1) / 2`, the die's
  average per level (4.5 for a d8), rounded down; clear it to keep the class's own HP.

This level is not the row's own **level**, which is when the row is granted.

Blank fields keep the class's own. The button shows the level once set, and its tooltip shows
both.

- Both are set once, when the class is added. Changing the row later doesn't change classes
  already on characters.
- If the character already has that class, it isn't added again and keeps its level and HP.
- If the world's health settings work out HP automatically for that kind of class, PF1 uses
  its own number instead.

## Spellcasting on features

The **Spellcasting** section on an item's **Advanced** tab does three things: it can
give the actor a spellbook of its own, change the spellbook of the item's class, and
advance another class's spellcasting the way a prestige class does. It appears on
feats and class features, and on races. Until it's configured it's hidden: tick it under **Optional Sections** on the same tab.

### Granting a spellbook

Set **Own spellbook** to **Grant a spellbook**. The actor then has that spellbook
for as long as the item is on it. When the item leaves, the book goes. Its spells stay on
the actor, out of sight, and are back in the book when the item returns.

- **Book name** is what the book is called on the actor's Spells tab. Blank uses the
  item's name.
- **Level from** is what the book counts for caster level and spells per day: the
  item's **Associated class**, or **Hit Dice**. A race always uses Hit Dice.
- **Spell list** is a class tag, such as `wizard`. It decides the level a spell gets
  when you add it to the book, and the class the spell browser pre-selects. Blank
  uses the book's own class.
- **Highest spell level** stops the list short, for a class that reads another
  class's list only up to a level: a warpriest uses the cleric list to 6th. A spell
  added above it is still added, with a warning, and Spell Supplements never grant
  one. Blank means no limit.
- **Type**, **Progression**, **Spellcasting Ability**, **Spellcasting Type**,
  **Domain/School Slots**, **Level Offset**, and **Has Cantrips/Orisons** are the
  same settings a class has.
- **Spellcasting Type** *Psionic manifesting* does nothing for now: PF1 Psionics has no
  version for this Foundry version. The setting is kept.
- With PF1 Enhanced Spellbooks active, the book's **Spellbook** setting is here too.

For example, a rogue archetype that casts from the wizard list: Level from
*Associated class*, Spell list `wizard`, Type *Prepared*, Progression *Medium*,
Ability *Intelligence*, Spellcasting Type *Arcane*. The book counts rogue levels,
adds spells at their wizard level, and is separate from a Wizard book the character
might gain later.

Notes:

- A setting you change on the actor's book stays until you change that same setting
  on the item.
- **Level Offset** is added to the book's caster level while the item is there, and named
  in the caster level's tooltip.
- When an archetype replaces the class feature that grants a class's book with one
  of its own, the new feature's book takes over the spells of the old one.
- If the class itself still has spellcasting set up, you get a warning: the class
  makes a book of its own too.
- A class sheet hides its Spell Casting section when that class has none of its own: set it
  on a class feature instead.
- With Level from *Associated class*, that class has to be on the actor.
- **Spell Supplements** in Class Spellcasting mode route into a granted book of the
  same class, and use its Spell list for spell levels.

### Modifying the class's spellbook

Set **Own spellbook** to **Modify the class's spellbook** on a class feature. While
the feature is on the actor, it changes the spellbook of its associated class. This
is for archetypes and bloodlines that alter how their own class casts.

Every setting starts at **No change**. Only the ones you set are touched:

- **Spellcasting Ability**, **Type**, **Progression**, **Spellcasting Type**,
  **Has Cantrips/Orisons**, and **Domain/School Slots** replace the book's value.
- **Spell list** makes the book read another class's spell list, as described
  above, and **Highest spell level** caps it.
- **Cast Per Day** and **Prepared / Known** are added to the book's own formulas for every
  spell level, beside anything already there. **Level Offset** is added to caster level.

| Example | Settings |
|---|---|
| A sorcerer bloodline that casts with Intelligence | Spellcasting Ability *Intelligence* |
| Diminished spellcasting, spontaneous caster | Cast Per Day `-1` |
| Diminished spellcasting, prepared caster | Prepared / Known `-1` |
| An arcanist archetype using the witch list | Spell list `witch` |
| Cantrips as their own class feature, beside a granted book with them off | Has Cantrips/Orisons *Yes* |

Removing the feature puts every setting back the way it was and takes its offsets
out again.

Notes:

- A setting you then change by hand on the actor's book is left alone, both while
  the feature is there and when it is removed.
- If two features change the same setting, the later one wins and you get a warning.
  Removing the later one brings the earlier one's value back.
- The class has to be on the actor and have a spellbook.

### Spell rules

With **PF1 Enhanced Spellbooks** active, the Spellcasting section of a class feature or feat has
a **Spell rules** block. It lists the item's rules by name, and **Edit rules** opens that
module's rule editor for the item. A slot
rule names a group of domain or school slots and says which spells fill it, or makes matching
spells cost extra slots. A substitution rule says which spells can be cast by giving up a
different prepared spell. Both apply to the item's associated class while the item is on the
actor. On a metamagic feat, the same editor holds what the metamagic does to a spell. See that
module's README for what each holds.

A slot rule does not change how many special slots the book has. Set **Domain/School Slots** above
to the number the rules add up to.

### Advancing other spellcasting

A class feature can add its class's levels to another class's spellcasting. Each row
under **Advance other spellcasting** is one advancement:

- **Advances** is the kind of spellbook: Arcane, Divine, Psychic, Alchemy, or Any
  spellcasting.
- **At** is when the class advances it: Every level, Every level except, or Only at
  levels.
- **Levels** lists the class levels for the last two, for example `1, 5, 9`.

| Class | Rows |
|---|---|
| Mystic Theurge | Arcane, Every level. Divine, Every level. |
| Eldritch Knight | Arcane, Every level except `1`. |
| Dragon Disciple | Arcane, Every level except `1, 5, 9`. |

**On an actor.** The feature uses its associated class, so that class has to be on
the actor.

- If exactly one spellbook matches a row, it is advanced right away.
- Otherwise the feature gains a **Choose Spellcasting** action. Use it to pick a
  spellbook for each row. The action goes away once every row has one.
- The feature's Spellcasting section shows each row's **Target**. The
  <i class="fa-solid fa-rotate-left"></i> icon next to it resets that choice.

**What it changes.** The levels are added to the chosen book's class level, which raises
spells per day, spells known, and caster level. The caster level's tooltip names the
feature. Nothing is written to the book, so nothing is left behind when the feature or its
class goes or is disabled.

Notes:

- The book needs its automatic spell slots on, or the levels don't count. You get a warning
  when they are off.
- The spell-like abilities book is never offered, and a feature never advances its
  own class's book.
- Two rows of one feature can't pick the same book.
- If you typed a prestige class into the book's class level offset yourself, take it out: it
  counts twice otherwise.
- With **PF1 New Script Hooks** active, the Choose Spellcasting action opens its
  prompt directly. Without it, PF1's use dialog appears first.

## Selections

The **Selections** section on a feat's **Advanced** tab is for features that give a
pick from a list: a rage power, a rogue talent, a mercy. The module ships no lists
of its own. A list is every item that carries a tag, read from the compendiums and
world items you have installed. Like Spellcasting, it's hidden until used.

**Role** at the top of the section sets what the item does:

| Role | Meaning |
|---|---|
| None | The item takes no part. |
| Grants picks | The item gives its owner one or more picks. |
| Can be picked | The item has rules for when it can be picked. |
| Both | An item that is picked and also gives a pick of its own. |

### An item that grants picks

Each selection on the item has:

- **Tags**: the item tags it draws from, such as `Rage Power`. The Pathfinder 1e
  class abilities compendium is already tagged, and the entry suggests the tags in
  use. One selection can take several tags, so a 10th-level rogue feature can accept
  both `Rogue Talent` and `Rogue Talent, Advanced`. A tag can name an earlier pick
  in braces: `{Sorcerer Bloodline} Feat` reads as `Aberrant Bloodline Feat` for a
  character holding an item named Aberrant Bloodline that carries the
  `Sorcerer Bloodline` tag. That way one shared feature offers only the chosen
  bloodline's feats.
- **Picks**: how many picks it gives.
- **Per pick** (Both items only): the picks come again each time the item itself is
  picked. A repeatable "Favored Terrain (Planes)" picked twice gives two plane picks.
- **Heading**: the title shown when picking. Blank uses the item's name.
- **Class**: the class tag whose level counts, for an item with no associated class
  such as a general feat. Blank uses the associated class. With neither, a picked
  item is still tied to a class on its own: it takes whichever of the classes it
  lists the character has. If the character has several of them, you are asked
  which one when you confirm the pick.
- **Listed items**: drop items or folders to add them to the list directly. Use
  this for items that carry no tag. A folder brings in everything inside it.

**Keep in place when filled** is for an item that should stay where it is on the
sheet after its picks are made.

**Nest under** takes one dropped item, usually the feature that describes the
choice ("Rage Powers" for each "Rage Power (lvl N)"). On a character that has it,
the granting feature and its picks are listed under it on the Features tab. See
[Child items](#child-items).

One item gives its picks at one level. A class that grants a rage power at 2nd, 4th,
and 6th level needs three granting features, one at each level.

### Picking spells

For a feature that has you pick a spell, such as the Minor Magic rogue talent,
set the selection's **Grant spells as**:

| Grant spells as | A picked spell |
|---|---|
| As is | is added as it is in the compendium. This is the default. |
| Spell-like ability | goes to the spell-like abilities book with the selection's **Times/day** (0 = at will) and no components, as a Spell Supplements spell-like ability does. |
| Class spell | goes to the spellbook of the selection's class, at its level on that class's list. **Domain/School spells** and **Bonus spells known** work as they do on Spell Supplements. |

Only spells are affected. Anything else picked from the same selection is added
as it is.

In either spell mode the selection can also list spells by **spell list**: add
class tags such as `wizard`, and set the **Spell levels** range. Every spell on
one of those lists within the range is offered, and the picker shows each one's
spell level. Minor Magic is the list `wizard` (or `sorcerer`) at levels 0 to 0,
granted as a spell-like ability at 3 Times/day. Of the Selection Sources
settings, only **Compendiums** limits spell-list searches.

- A spell-like ability picked this way stacks with the same spell-like ability
  from anywhere else, such as a racial one: one spell, with the uses added up.
- Changing Times/day later updates the spell already on the actor.
- A class spell is added once the class has a spellbook. With no class on the
  selection or the feature, it goes to a spellcasting class whose list has the
  spell. If the character has several, you are asked which one.
- A spell already picked for any selection on the character is shown as *known*.
- Changing **Grant spells as** after a pick is made replaces the spell on the
  actor with one made the new way.
- A picked spell-like ability's caster level comes from Hit Dice, as all
  spell-like abilities' do. A feature that sets it from a class level needs that
  set on the spell by hand.

### An item that can be picked

An item is in a list as soon as it carries the tag. Set its role only to add rules:

- **Minimum level**: the level the granting feature must have been gained at.
- **Requires**: drop the items that must already be on the actor.
- **Exclusive group** and **Branch**: items in one group must share a branch. Give
  every beast totem power the group `totem` and the branch `beast`, and a character
  with one can't then pick a power from another totem branch.
- **Summary**: one line shown beside the item when picking.
- **Can be picked more than once**. Each pick uses a slot, but the actor still has
  one item. The number of times it was picked is stored on that item as
  `flags.pf1-enhanced-links.picks`.

An item that fails a rule is still listed when picking, dimmed, with the reason
after its name: *known*, *requires level 6*, *requires Beast Totem, Lesser*, or
*conflicts with Dragon Totem*. A player can't select it. A GM can, for the cases
the rules don't cover.

The minimum level is compared with the level the granting feature was gained at,
not the character's current level. A pick left open from 3rd level is still a
3rd-level pick when it is made at 9th.

An item counts as already on the actor whether it was picked, granted another
way, or added by hand.

### Picking

On an actor's sheet, a feature with a pick to make has its name colored and a
**Choose** tag after it. Click the tag to open a list of everything the selection
draws from, with a name filter. The feature also gains a **Choose Selection**
action that opens the same list.
Click an entry to select it and press **Confirm**. The book icon on an entry opens
that item's sheet, and an entry with a minimum level shows it beside that icon.

The list starts with the entries you can pick, lowest level first and then by
name, with the ones you can't pick dimmed at the bottom. **Alphabetical** sorts by
name alone, and pressing it again reverses the order. **Default** puts the list
back. **Hide unavailable** removes the dimmed entries.

A feature that gives several picks asks for them one at a time. The same list opens from the **Choose** link in the feature's Selections section.

The picked item is added to the actor as a child of the feature, and is removed
with it. It is listed in the feature's place on the sheet, so it stays there when
the feature steps aside. To change a pick, use the undo arrow beside it in the feature's Selections
section, or the one in the picked item's own Selections section. Deleting a picked
item by hand only brings it back.

Picking works with no GM connected: the item is then added by the player's own
client.

### Once a feature's picks are made

The feature's description gains a closing **Chosen:** line that links each pick to
the compendium or world item it was taken from. The line is rewritten when the
picks change. If you edit it by hand, your
version is left in place and a new line is added after it.

A feature with every pick made is usually just clutter, so it steps aside: it
moves to a **Hidden Features** category at the bottom of the sheet's Features
tab, and moves back if a pick is undone. The feature itself always stays on the
actor. A feature with **Keep in place when filled** checked never moves.

The **Hide Hidden Features from players** setting leaves that category off
players' sheets. A GM always sees it. It is off by default and needs a reload.
This keeps the category out of sight, not secret: a player's own character data
is still sent to that player.

A feature left in the Hidden Features category is listed nowhere on the sheet
once the module is off. See [Before turning the module off](#before-turning-the-module-off).

### Formulas on granted items

Three values are added to an item's roll data on an actor, for its Changes and for
formulas other modules read through it, such as roll-bonuses:

- `@item.slotLevel`: the level the item was gained at. For a picked item, that's
  the level of the feature that picked it. For an item a leveled
  Supplements row grants, it's the level on that row. It's 0 when nothing records a level.
- `@item.pickCount`: how many slots hold a repeatable pick, and 1 for anything else.
- `@item.countSince.<tag>`: how many of the actor's active items carry the tag
  and were gained at or after this item's level. The tag is written the way
  `@tagCount` writes it: `Weapon Training` is `@item.countSince.weaponTraining`.
  A repeatable pick counts once per slot.

A fighter's weapon training group gains +1 for each weapon training feature from
the level it was picked at onward. With the Weapon Training (lvl N) slots tagged
`Weapon Training`, its bonus is `@item.countSince.weaponTraining`, and a level an
archetype takes away is simply not counted.

### Feats that grant a pick

A general feat can grant picks too, and needs no associated class. Either way it
counts as one feat:

| The feat | Once its pick is made | Example |
|---|---|---|
| picks a general feat | steps aside to Hidden Features, and the picked feat counts in its place | Weapon Trick, picking Weapon Trick (Polearms) |
| picks a general feat, with **Keep in place** | stays and counts; the pick is listed under it, free | Signature Skill, with its per-skill sub-feats |
| picks anything else | stays and counts | Extra Rogue Talent, which picks a class feature |

Anything further down (the picked feat's own supplements) is free. See
[Child items](#child-items).

### Using another module's category

A module with a category of its own can have filled features moved there. It
calls `pf1EnhancedLinks.setFilledCategory("<feat subtype>")` in its `init` hook,
and this module then leaves its own category and its hide setting out.

### Your own version of a listed item

When two items in one list have the same name, only one is offered: a world item
first, then a world compendium, then a module's compendium, then the system's. A
copy you have changed therefore replaces the original with no further setup.

### Selection Sources

**Configure Settings → PF1 Enhanced Links → Selection Sources** limits where tags
are looked up.

- **System compendiums**: search them for all tags, for none, for all except the
  tags you list, or only for the tags you list. Enter one tag per line.
- **Compendiums**: search all of them, all except the ones you check, or only the
  ones you check.

Use this when the system's list is not the one you want. Keep your own rage powers
in your own compendium, add `Rage Power` to the tags the system compendiums are
not searched for, and only yours are offered.

These settings limit tag searches only. An item or folder dropped on a selection
is always listed.

## Child items

An item another item brought onto the character is that item's **child**: a pick
from Selections, a Supplement, a class's own level-up feature, or anything linked by hand on the system's Children tab.

- **Listed under its parent.** On the Features, Inventory, and Combat tabs, a child in
  the same section as its parent is moved under it and indented. A child in another
  section (a feat picked by a class feature) stays where it is.
- **Collapsible.** Click the caret beside a parent's first child to hide its
  children. A short row with the caret and the number of hidden items takes their
  place. Hover over it to see their names, and click it to show them again. Each
  user's collapsed parents are remembered on every device they log in from.
- **Left out of section counts.** With Little Helper's section counts on, a
  section's **Count** skips items listed under a parent. Hover over it to see the
  count with them.
- **Listed under a describing feature.** A granting feature with **Nest under** set
  is listed under that item, and so are its picks, even once the feature has moved
  to Hidden Features. This is for display only: it changes no feat count, and
  **Granted by** still names the granting feature.
- **Says what granted it.** A child's own sheet shows **Granted by** with its
  parent's name in the header. Click the name to open the parent.
- **Free feats.** A child that is a general feat doesn't use up one of the
  character's feats. Each one adds 1 to the feat total, listed under its parent's
  name in the feat count's tooltip. An open pick adds nothing until it is made,
  and a disabled child adds nothing.

Don't give an item a **Bonus Feats** change for a feat it supplements or picks, or
the feat counts twice.

## Sub-feats in the compendium browser

A feat tagged **Sub-Feat** is one listing of a feat chosen through its parent, such as
Signature Skill (Acrobatics) or Weapon Focus (Axes). The Feats browser leaves these out,
name searches included, until **Show sub-feats** is ticked in its filters, or **Sub-Feat** is
chosen in the Tags filter. A Selections pick still offers them.

## Before turning the module off

**Configure Settings → PF1 Enhanced Links → Prepare for Uninstall** cleans up what
the Selections feature leaves on actors. It is for GMs only, and every action asks
you to confirm first.

| Action | What it does |
|---|---|
| **Undo every pick** | Deletes each picked item and puts its feature back where it was. This cannot be undone, and you are asked twice. |
| **Move hidden features to Misc** | Keeps every pick. Features the module moved to Hidden Features go to **Misc**, which the sheet shows with or without the module. |
| **Undo preparation** | Moves those features back from Misc and starts the module again. Picks that were undone stay undone. |

Either preparation also **pauses the module**: it stops granting and moving things,
so nothing is put back while you go and turn it off. The Choose tags and actions
are removed. If you change your mind, **Undo preparation** starts it again. A GM
is reminded at login while the module is paused.

It covers actors in the world and unlinked tokens. Actors in compendiums are not
touched.

## Where each tab shows up

| Tab | Requires an associated class? | Appears on |
|---|---|---|
| Supplements with a level | yes | classes, class features, and feats |
| Supplements: Replaces class features | yes | class features |
| Spell Supplements: Class Spellcasting | yes | class features and feats |
| Spell Supplements: Spell-like Abilities | no | any item that supports links |
| Spell Supplements: Spellbook by kind | no | items with actions (not races, classes, or containers) |
| Spellcasting (Advanced tab): grant by class level, modify, advance | yes | class-associated items |
| Spellcasting (Advanced tab): grant by Hit Dice | no | feats and races |
| Selections (Advanced tab) | no | feats |

## Compatibility

- Foundry VTT **v14**
- Pathfinder 1e system **v12**
- **lib-wrapper** (required)
- **PF1 New Script Hooks** (recommended): lets the Choose Spellcasting and Choose
  Selection actions open their prompts without PF1's use dialog appearing first.

## Coming from Foundry v13

The first time a GM opens the world, after the system's own migration, this module converts
what it stored: Class Features rows become Supplements rows with a level, with their names,
flags, and scripts, and its spellbook records move to the system's new spellbook items. It
grants and removes nothing until that is done. A message says how much was converted, and
names any spellbook whose level offset to check.

Compendiums are converted on request, from the console (F12) as a GM, once the system has
migrated them:

```js
await pf1EnhancedLinks.convertPacks(["my-module.my-pack"]);                    // report only
await pf1EnhancedLinks.convertPacks(["my-module.my-pack"], { dryRun: false }); // convert
```

A locked compendium is skipped unless you add `unlock: true`. Until its compendium is
converted, a feature from it arrives without the items of its old Class Features rows.

## License

See [`LICENSE`](LICENSE).
