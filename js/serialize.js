// Turns the enemy, skill, shop and power lists into the source text of
// js/enemies.js, js/skills.js, js/shop.js and js/power.js. Used by the dev screens, which save on every edit.

const ENEMIES_HEADER = `// Enemy data. Written by the dev/enemies screen on every edit, but can also
// be edited by hand.
//
// Enemies work like the player: base attributes plus a set of skills.
//   id, name
//   tier          enemies are grouped in tiers (default 0)
//   rank          'challenge' | 'tutorial' | 'common' | 'elite' | 'boss' (RANKS in data.js)
//   profile       optional: enemy profile id (power.js). With a profile its
//                 attributes are its tier's power level x the profile x its
//                 rank bonus, plus base as extra on top; without one, base
//                 is all it has (with the rank bonus). Damage and magic
//                 power are points (+100 = 2x hits) on top of its actions'
//                 bases x tier x rank (game.js enemyScale)
//   limit         maximum number of kills
//   unlockCost    optional: prestige points to unlock it (locked until paid;
//                 stays unlocked through prestiges)
//   base          attributes (extra on top of tier x profile when it has a
//                 profile), same keys as the player's (data.js ATTRS):
//                 maxHp, damage, attackSpeed, magicPower, magicSpeed, maxMana,
//                 manaRegen, armor, block, blockShred, regenFlat (hp/s, negative = decay)
//   skills        [{ skill, level }] its own skills (from skills.js), always active
//   rewards       [{ stat, total, type?: 'flat' | 'percent' }] attribute the player
//                 gains over all kills. Every kill gives the same share
//                 (total / limit).
//   skillRewards  [{ skill, level, at }] skill levels the player is awarded.
//                 at: 'first' | 'final' | kill count. Levels are reached in order.
`;

const SKILLS_HEADER = `// Skill data, shared by the player and enemies. Written by the dev/skills
// screen on every edit, but can also be edited by hand.
//
//   id        S.. skills, X.. specials (enemies use the same skills as the player)
//   name
//   special   always active once unlocked, never loaded into a slot (player)
//   levels    each level lists what it adds; a skill's data is the sum of the
//             levels reached (numbers add, nested values merge)
//
// Per level:
//   attack / spell   an action:
//     attack: scales with damage and attack speed; triggers on-hit damage,
//             empower and block shred
//     spell:  scales with magic power and magic speed
//     type                damage type: 'physical' (reduced by armor and block;
//                         the lifesteal attribute heals from it) or 'magic'
//                         (ignores armor and block). Default: attacks
//                         physical, spells magic
//     base, scaling       hit = base x power multiplier: power (dmg for
//                         attacks, mag pwr for spells) counts x scaling
//                         (0 = none); +100 points = 2x, -100 = half, %
//                         bonuses on top. Enemies: base x tier x rank too.
//                         See game.js actionHit
//     pctMaxHp            + this fraction of the target's max hp on each hit
//     time, speedScaling  uses per second = speed multiplier / time; speed
//                         (aspd for attacks, mag spd for spells) counts x
//                         speedScaling (0 = none). See game.js actionRate
//     hits                hits per use (default 1)
//     cost                mana per use (waits until affordable)
//     lifesteal           heals this fraction of the damage dealt
//     dot: { pctMaxHp, pctScaling, base, scaling, duration }   damage over time
//          per stack per second = pctMaxHp x target max hp + base, each x
//          the power multiplier (pctScaling / scaling: share of power)
//     shield: { base, scaling, duration, type }    temporary hp (base x power
//                         multiplier, like hit), absorbs first;
//                         type 'physical' or 'magic': only absorbs that type
//     heal: { pctMaxHp, base, scaling }            heals the user (pctMaxHp x
//                         own max hp + base x power multiplier)
//     countdown           shows a countdown in the process panel
//   onHit:   { type, base, scaling } extra damage on each attack hit (base x
//            dmg multiplier, share scaling); type default physical
//   empower: { mult, cooldown, armorPen } next attack deals +mult x damage
//   mods:    attribute bonuses (keys in data.js MODS)
//   attackPenalty: { at, mods } (player, attack skills) once the player has
//            at least "at" active skills with an attack, mods apply (negative
//            bonuses, keys in data.js MODS). Each attack skill applies its own.
//   slots:   extra skill slots (player)
//   rush:    { attackSpeed, duration } +attackSpeed points at the start of a
//            fight (100 = 2x uses), falling to 0 over duration seconds
//            (player and enemies)
//   winHeal: heals this fraction of max hp after each win (player)
//   aura:    { type, base, pctMaxHp } damage per second to the opponent during
//            a fight = base + pctMaxHp x own max hp; type default magic
//            (physical: reduced by armor, not block)
`;

const ENEMY_ORDER = ['id', 'name', 'tier', 'rank', 'boss', 'profile', 'limit', 'unlockCost', 'base', 'skills', 'rewards', 'skillRewards'];
const ACTION_ORDER = ['type', 'base', 'scaling', 'pctMaxHp', 'time', 'speedScaling', 'hits', 'cost', 'lifesteal', 'dot', 'shield', 'heal', 'countdown'];
const LEVEL_ORDER = ['attack', 'attackPenalty', 'spell', 'onHit', 'empower', 'mods', 'slots', 'rush', 'winHeal', 'aura'];

const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

function ordered(obj, order) {
  const keys = Object.keys(obj);
  return [...order.filter((k) => keys.includes(k)), ...keys.filter((k) => !order.includes(k))];
}

// Single-line literal. orders: key order per nesting depth name.
export function lit(v, order = []) {
  if (Array.isArray(v)) return `[${v.map((x) => lit(x, order)).join(', ')}]`;
  if (v && typeof v === 'object') {
    const parts = ordered(v, order).filter((k) => v[k] !== undefined)
      .map((k) => `${key(k)}: ${lit(v[k], k === 'attack' || k === 'spell' ? ACTION_ORDER : [])}`);
    return parts.length ? `{ ${parts.join(', ')} }` : '{}';
  }
  if (typeof v === 'string') return str(v);
  return String(v);
}

function list(items, order, indent) {
  if (!items || !items.length) return '[]';
  return `[\n${items.map((x) => `${indent}  ${lit(x, order)},`).join('\n')}\n${indent}]`;
}

function enemyText(e) {
  const pad = '    ';
  const head = ['id', 'name', 'tier', 'rank', 'boss', 'profile', 'limit', 'unlockCost'].filter((k) => e[k] !== undefined).map((k) => `${k}: ${lit(e[k])}`);
  const lines = [head.join(', ') + ','];
  for (const k of ordered(e, ENEMY_ORDER)) {
    if (['id', 'name', 'tier', 'rank', 'boss', 'profile', 'limit', 'unlockCost'].includes(k) || e[k] === undefined) continue;
    if (k === 'rewards') lines.push(`rewards: ${list(e[k], ['stat', 'total', 'type'], pad)},`);
    else if (k === 'skillRewards') lines.push(`skillRewards: ${list(e[k], ['skill', 'level', 'at'], pad)},`);
    else if (k === 'skills') lines.push(`skills: ${lit(e[k], ['skill', 'level'])},`);
    else lines.push(`${key(k)}: ${lit(e[k])},`);
  }
  return `  {\n${lines.map((l) => pad + l).join('\n')}\n  },`;
}

function skillText(k) {
  const pad = '    ';
  const head = ['id', 'name', 'special'].filter((x) => k[x] !== undefined).map((x) => `${x}: ${lit(k[x])}`);
  const lines = [head.join(', ') + ','];
  lines.push(`levels: ${list(k.levels, LEVEL_ORDER, pad)},`);
  for (const x of Object.keys(k)) if (!['id', 'name', 'special', 'levels'].includes(x)) lines.push(`${key(x)}: ${lit(k[x])},`);
  return `  {\n${lines.map((l) => pad + l).join('\n')}\n  },`;
}

const SHOP_HEADER = `// Prestige and essence shop items. Written by the dev/shop screen on every
// edit, but can also be edited by hand.
//
//   id         P.. prestige items, N.. essence items. Never reuse an id: saves
//              keep the levels bought by id
//   shop       'prestige' (bought with prestige points) | 'essence'
//   name
//   retired    true: out of the game; saves that bought it get the cost back
//              on load (in points or essence) and lose the levels. Clear it
//              to bring the item back
//   max        highest level (optional, none = no cap)
//   cost       { base, step }: the next level costs base + step x levels bought
//
// What each level gives (any combination):
//   effects      [{ stat, kind: 'flat' | 'pct', v }] attribute bonus per level
//                (stats: data.js ATTRS; 'pct' multiplies, 0.01 = 1%)
//   unlockSkill  skill id the item unlocks (level 1; e.g. a special)
//   unlockEnemies [enemy id] (prestige): these enemies are hidden until the
//                item is owned
//   slots        extra skill slots per level
//   startKills   { enemy, n }: every prestige starts with n kills of that
//                enemy per level (never above its max kills)
//   limitGrowth  [rank]: max kills growth/shrink on for those ranks (LIMIT_GROWTH;
//                essence items only while essence is on)
//   limitShrink  true: enemies at their max kills cap shrink again (without
//                it they stay at the cap)
//   minKills     { rank: n }: when bought, enemies of that rank still growing
//                get at least n max kills
//   requires     item id (either shop) that must be owned before this one
//                can be bought
//   free         random free skills per prestige; freeExclude [skill id] never picked
//   autoEquip    true: auto-equip toggles for skills unlocked at prestige start
//   loadouts     skill loadout slots per level (save the loaded skills, load
//                them again with one click)
`;
const SHOP_ORDER = ['id', 'shop', 'name', 'retired', 'max', 'cost', 'effects', 'unlockSkill', 'unlockEnemies', 'slots', 'startKills', 'limitGrowth', 'limitShrink', 'minKills', 'requires', 'free', 'freeExclude', 'autoEquip', 'loadouts'];

export function shopSource(items) {
  return `${SHOP_HEADER}export const SHOP = [\n${items.map((x) => `  ${lit(x, SHOP_ORDER)},`).join('\n')}\n];\n`;
}

const POWER_HEADER = `// Enemy power: tier power levels and enemy profiles. Written by the
// dev/enemies screen on every edit, but can also be edited by hand.
//
//   { kind: 'tier', tier, base }      power level of a tier: the base
//                                     attributes of every enemy of that tier
//                                     that has a profile (keys: data.js ATTRS)
//   { kind: 'tier', tier, mult }      every tier but tier 1: tier 1's base
//                                     attributes x mult (tier 2 mult 5 = 5x
//                                     tier 1); also multiplies the base of
//                                     every action of its enemies (hits,
//                                     shields...): damage and magic power
//                                     are not tier attributes
//   { kind: 'profile', id, name, mult, add, skills }
//                                     an enemy profile: each attribute =
//                                     tier base x mult (default 1) + add
//                                     (default 0); the enemy's own base is
//                                     added on top. Damage / magic power:
//                                     mult is a % on hits (2 = +100%), add
//                                     is points. skills [{ skill, level }]:
//                                     every enemy with the profile has them
//   { kind: 'rank', rank, bonus }     elites / bosses: +bonus (0.5 = +50%)
//                                     on the base stats (tier power x
//                                     profile), before the enemy's own
//                                     extra attributes and its skills, and
//                                     on the base of its actions
`;
const POWER_ORDER = ['kind', 'id', 'tier', 'rank', 'name', 'bonus', 'base', 'mult', 'add', 'skills'];

export function powerSource(items) {
  return `${POWER_HEADER}export const POWER = [\n${items.map((x) => `  ${lit(x, POWER_ORDER)},`).join('\n')}\n];\n`;
}

export function enemiesSource(enemies) {
  return `${ENEMIES_HEADER}export const ENEMIES = [\n${enemies.map(enemyText).join('\n')}\n];\n`;
}

export function skillsSource(skills) {
  return `${SKILLS_HEADER}export const SKILLS = [\n${skills.map(skillText).join('\n')}\n];\n`;
}

const TESTS_HEADER = `// Dev tests: player emulations against one enemy each. Written by the
// dev/tests screen on every edit, but can also be edited by hand.
//
//   id, name
//   enemy     enemy id the emulated player fights
//   target    seconds the fight is expected to take
//   slots     [skill id] equipped skills (their levels come from the kills;
//             specials learned from the kills are active too)
//   kills     { enemy id: n } enemies defeated (n kills each)
//
// The emulated player is a fresh save with these kills: no prestige or
// essence shop items, player level 0, full hp. Results (time, outcome, the
// patch they ran on) stay in the browser, never in this file.
`;
const TESTS_ORDER = ['id', 'name', 'enemy', 'target', 'slots', 'kills'];

export function testsSource(items) {
  return `${TESTS_HEADER}export const TESTS = [\n${items.map((x) => `  ${lit(x, TESTS_ORDER)},`).join('\n')}\n];\n`;
}
