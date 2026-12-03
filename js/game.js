// Game state and combat simulation. No DOM access here.
//
// The player and enemies are both "units": base attributes plus a set of
// active skills. A unit's attributes, attacks and spells are derived from
// those (see unit()). Combat runs the same rules for both sides.
import { PLAYER_BASE, ENEMIES, SKILLS, REGEN, SKILL_SLOTS, MODS, HEURISTIC, PRESTIGE_SHOP, LIMIT_GROWTH, RANKS, LEVELS, REVEAL, RETIRED_SHOP, ESSENCE, ESSENCE_SHOP, POWER, BOSS_LOCK, armorReduction } from './data.js';
import { key } from './site.js';

const SAVE_KEY = key('isfw.save.v3');
const LOG_MAX = 200;

// Enemies in development: a negative tier (-X = being made for tier X). They
// are left out of the game entirely (not listed, fought, awarding skills or
// counted anywhere); dev/enemies still shows and previews them.
export const inDev = (e) => (e?.tier || 0) < 0;
export const tierAbs = (e) => Math.abs(e?.tier || 0);

// The enemy and skill lists everything below reads (the game: enemies in
// development left out). The dev screens swap in their edited copies, all of
// them, for previews (withContent).
let C = { enemies: ENEMIES.filter((e) => !inDev(e)), skills: SKILLS, power: POWER };
export function withContent(content, fn) {
  const prev = C;
  C = { ...C, ...content };
  try { return fn(); } finally { C = prev; }
}

export const enemyDef = (id) => C.enemies.find((e) => e.id === id);
export const gameEnemies = () => C.enemies;
export const skillDef = (id) => C.skills.find((k) => k.id === id);
export const specialDef = (id) => C.skills.find((k) => k.id === id && k.special);
export const specials = () => C.skills.filter((k) => k.special);
export const STAT_LABEL = {
  damage: 'dmg', maxHp: 'max hp', attackSpeed: 'aspd', magicPower: 'mag pwr', magicSpeed: 'mag spd',
  maxMana: 'max mp', manaRegen: 'mp regen', armor: 'armor', magicResist: 'mag res', block: 'block', blockShred: 'block shred',
  regenFlat: 'regen', regenOutFlat: 'idle regen',
};
export const rewardsOf = (e) => e.rewards || [];
// 'tutorial' | 'common' | 'elite' | 'boss'
export const rankOf = (e) => e.rank || (e.boss ? 'boss' : 'common');

export function newState() {
  return {
    hp: PLAYER_BASE.maxHp,               // current hp
    hpMax: PLAYER_BASE.maxHp,            // max hp that hp was last measured against (keeps % on change)
    mana: 0,                             // current mana
    kills: Object.fromEntries(C.enemies.map((e) => [e.id, 0])),
    slots: Array(SKILL_SLOTS).fill(null),
    fight: null,
    repeat: false,                       // repeat toggle: only the player changes it
    retry: null,                         // enemy id to rerun once hp is full (repeat after a defeat)
    log: [],
    stats: { fights: 0, wins: 0, losses: 0 },
    level: 0,                            // player level, from 0 (kept through prestiges)
    xp: 0,                               // xp towards the next level
    essence: { on: false, points: 0, shop: {} }, // essence (ESSENCE): on = unlocked for good (first boss kill of ESSENCE.unlockTier), points, shop levels { item id: level }; kept through prestiges
    known: {},                           // skills (and specials) ever unlocked: { id: true }
    fresh: {},                           // unlocked for the first time, not looked at yet: { id: true }
    revealed: {},                        // hidden enemies / shop items revealed for good: { id: true } (REVEAL)
    seenShop: {},                        // prestige shop items the player has looked at: { id: true } (new-item notices)
    loadouts: [],                        // saved skill loadouts: [[skill id]] (shop loadouts); kept through prestiges
    prestige: { points: 0, count: 0, capRule: LIMIT_GROWTH.capMult, shop: {}, maxKills: {}, capped: {}, unlocked: {}, free: [], freeOff: {}, auto: [] }, // kept through prestiges; only a full reset clears it
                                         // shop: { item id: level bought }
                                         // maxKills: { enemy id: max kills after LIMIT_GROWTH }
                                         // capped: { enemy id: true } reached its cap (now shrinking)
                                         // unlocked: { enemy id: true } enemies bought with prestige points
                                         // free: [skill id] free skills this prestige (P06)
                                         // freeOff: { skill id: true } free skills the player unloaded
                                         // auto: [skill id] auto-equipped at the start of a prestige (P08), in toggle order
  };
}

export function load() {
  const s = newState();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      // Attributes are never stored: every effect is recomputed from kills,
      // skill levels and loaded skills.
      Object.assign(s.stats, saved.stats || {});
      Object.assign(s.prestige, saved.prestige || {});
      s.prestige.shop = { ...(saved.prestige?.shop || {}) };
      // saves before v1.34 unlocked essence with the prestige shop's P13
      // essence collector (now retired and refunded): they keep it unlocked
      s.essence.on = !!saved.essence?.on || (saved.prestige?.shop?.P13 || 0) > 0;
      // removed shop items: refund what was spent on them
      const refunds = [];
      for (const [id, x] of Object.entries(RETIRED_SHOP)) {
        if (x.shop === 'essence') continue; // refunded with the essence below
        const lv = Math.max(0, Math.floor(s.prestige.shop[id] || 0));
        delete s.prestige.shop[id];
        if (!lv) continue;
        let pts = 0;
        for (let i = 0; i < lv; i++) pts += (x.cost.base || 0) + (x.cost.step || 0) * i;
        s.prestige.points += pts;
        refunds.push(`prestige shop: ${id} ${x.name} removed, ${pts} point${pts === 1 ? '' : 's'} refunded`);
      }
      s.prestige.maxKills = { ...(saved.prestige?.maxKills || {}) };
      s.prestige.capped = { ...(saved.prestige?.capped || {}) };
      // caps changed to 40x the base max kills (v1.27): enemies that reached
      // an old cap grow again (max kills above the new cap are clamped)
      if (saved.prestige?.capRule !== LIMIT_GROWTH.capMult) s.prestige.capped = {};
      // saves before v0.54 kept the kills added to the base limit
      if (saved.prestige?.limits && !saved.prestige.maxKills) {
        for (const [id, add] of Object.entries(saved.prestige.limits)) {
          const e = enemyDef(id);
          if (e && add > 0) s.prestige.maxKills[id] = e.limit + Math.floor(add);
        }
      }
      delete s.prestige.limits;
      s.prestige.unlocked = { ...(saved.prestige?.unlocked || {}) };
      s.prestige.free = Array.isArray(saved.prestige?.free) ? saved.prestige.free.filter((id) => skillDef(id) && !skillDef(id).special) : [];
      s.prestige.freeOff = { ...(saved.prestige?.freeOff || {}) };
      s.prestige.auto = Array.isArray(saved.prestige?.auto) ? saved.prestige.auto.filter((id) => skillDef(id) && !skillDef(id).special) : [];
      // no free skills without a shop item that gives them (e.g. P06 retired)
      s.prestige.free = s.prestige.free.slice(0, freeCount(s));
      Object.assign(s.kills, saved.kills || {});
      // limits can be lowered: never keep more kills than an enemy allows
      for (const e of C.enemies) s.kills[e.id] = Math.max(0, Math.min(limitOf(s, e), Math.floor(s.kills[e.id] || 0)));
      syncSlots(s);
      if (Array.isArray(saved.slots)) {
        saved.slots.slice(0, s.slots.length).forEach((id, i) => { s.slots[i] = skillDef(id) ? id : null; });
      }
      s.log = Array.isArray(saved.log) ? saved.log.slice(-LOG_MAX) : [];
      s.hp = typeof saved.hp === 'number' ? saved.hp : PLAYER_BASE.maxHp;
      s.mana = typeof saved.mana === 'number' ? saved.mana : 0;
      s.repeat = !!saved.repeat;
      s.retry = saved.retry || null;
      s.hpMax = typeof saved.hpMax === 'number' ? saved.hpMax : null;
      // saves before v0.66 counted levels from 1 (same xp steps, one level higher)
      s.level = Math.max(0, Math.floor(saved.level || 0) - (saved.level0 ? 0 : 1));
      s.xp = Math.max(0, Number(saved.xp) || 0);
      s.essence.points = Math.max(0, Number(saved.essence?.points) || 0);
      for (const [id, lv] of Object.entries(saved.essence?.shop || {})) {
        if (essenceDef(id) && lv > 0) s.essence.shop[id] = Math.floor(lv);
        const x = RETIRED_SHOP[id];
        if (!x || x.shop !== 'essence' || !(lv > 0)) continue;
        // retired essence item: give the essence back
        let pts = 0;
        for (let i = 0; i < Math.floor(lv); i++) pts += (x.cost?.base || 0) + (x.cost?.step || 0) * i;
        s.essence.points += pts;
        refunds.push(`essence shop: ${id} ${x.name} removed, ${pts} essence refunded`);
      }
      for (const msg of refunds) log(s, msg, 'warn');
      s.known = { ...(saved.known || {}) };
      s.fresh = { ...(saved.fresh || {}) };
      // saves before v0.56 had no list: what is unlocked now counts as seen
      noteSkills(s, !!saved.known);
      s.revealed = { ...(saved.revealed || {}) };
      // saves before v0.63 had no list: reveal what the save shows was reached
      if (!saved.revealed) updateReveals(s, true, false);
      // saves before v0.84 had no list: what the shop shows now counts as seen
      s.seenShop = saved.seenShop ? { ...saved.seenShop } : Object.fromEntries((shopUnlocked(s) ? visibleShop(s) : []).map((x) => [x.id, true]));
      s.loadouts = Array.isArray(saved.loadouts) ? saved.loadouts.map((l) => (Array.isArray(l) ? l.filter((id) => typeof id === 'string') : [])) : [];
    }
  } catch { /* corrupt or unavailable storage: fresh state */ }
  s.slots = s.slots.map((id) => (id && canLoad(s, id) ? id : null));
  if (!s.hpMax) s.hpMax = derived(s).maxHp;
  syncHp(s);
  clampPools(s);
  updateReveals(s, true, false); // also counts what the save shows was reached in earlier prestiges
  // a boss of the essence tier already defeated this prestige (saves before v1.34)
  if (!s.essence.on && C.enemies.some((e) => essenceUnlocker(e) && (s.kills[e.id] || 0) > 0)) s.essence.on = true;
  return s;
}

export function save(s) {
  try {
    const { hp, hpMax, mana, kills, slots, stats, log, repeat, retry, prestige, known, fresh, revealed, level, xp, essence, seenShop, loadouts } = s;
    localStorage.setItem(SAVE_KEY, JSON.stringify({ hp, hpMax, mana, kills, slots, stats, log, repeat, retry, prestige, known, fresh, revealed, level, level0: true, xp, essence, seenShop, loadouts }));
  } catch { /* storage unavailable: run without saving */ }
}

export function reset() {
  try { localStorage.removeItem(SAVE_KEY); } catch {}
  return newState();
}

export function log(s, msg, kind = '') {
  s.log.push({ t: Date.now(), msg, kind });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

// When max hp changes, scale current hp so the hp % stays the same.
export function syncHp(s, d = derived(s)) {
  if (s.hpMax > 0 && d.maxHp !== s.hpMax) s.hp = s.hp * d.maxHp / s.hpMax;
  s.hpMax = d.maxHp;
}

function clampPools(s) {
  const d = derived(s);
  s.hp = Math.min(s.hp, d.maxHp);
  s.mana = Math.min(s.mana, d.maxMana);
}

// ---------- prestige ----------
// A soft reset, allowed at any time: every kill count goes back to 0 (and with
// it every kill reward and skill level), except challenge kills, which are
// kept (and so are the specials they award). It gives 1 prestige point per
// different boss defeated since the last prestige. Prestige points, shop
// upgrades, totals, log and the repeat setting are kept.
// ---------- max kills growth (LIMIT_GROWTH in data.js) ----------
// The rank's cap for max kills (never below the base limit).
// Ranks marked `fixed` (challenge, tutorial) never change max kills.
export const isFixed = (e) => !!RANKS[rankOf(e)]?.fixed;
export const capOf = (e) => (isFixed(e) ? e.limit : Math.max(1, e.limit) * LIMIT_GROWTH.capMult);
// lim: max kills this prestige; capped: reached the cap once (shrinking
// phase).
export function limitState(s, e) {
  const cap = capOf(e);
  if (isFixed(e)) return { lim: e.limit, cap, capped: false };
  const stored = Math.floor(s.prestige.maxKills[e.id] || 0);
  const lim = Math.max(1, stored > 0 ? Math.min(stored, cap) : e.limit);
  const capped = !!s.prestige.capped[e.id] || lim >= cap;
  return { lim, cap, capped };
}
export const limitOf = (s, e) => (e ? limitState(s, e).lim : 0);
// Max kills growth/shrink is bought per rank in the prestige shop
// (limitGrowth: P09 common, P10 elite, P11 boss).
// (prestige and essence items; essence ones only while essence is on)
export const growthRanks = (s) => new Set([
  ...PRESTIGE_SHOP.filter((x) => shopLevel(s, x.id) > 0),
  ...(essenceOn(s) ? ESSENCE_SHOP.filter((x) => essenceLevel(s, x.id) > 0) : []),
].flatMap((x) => x.limitGrowth || []));
export const growthOwned = (s) => growthRanks(s).size > 0;
export const growthOn = (s, e) => !!e && !isFixed(e) && growthRanks(s).has(rankOf(e));
// Lowest max kills an enemy starts a prestige with (shop minKills by rank,
// never above the rank's cap); 0 = none.
export function minKillsOf(s, e) {
  if (!e || isFixed(e)) return 0;
  let n = 0;
  for (const x of PRESTIGE_SHOP) if (shopLevel(s, x.id) > 0) n = Math.max(n, Math.floor(x.minKills?.[rankOf(e)] || 0));
  return Math.min(n, capOf(e));
}
// Raises enemies still growing to their minKills (applied when the shop item
// is bought, and again on each prestige for enemies released since).
// Returns the enemies raised.
export function applyMinKills(s) {
  const raised = [];
  for (const e of C.enemies) {
    const min = minKillsOf(s, e);
    const st = limitState(s, e);
    if (!min || st.capped || st.lim >= min) continue;
    s.prestige.maxKills[e.id] = min;
    if (min >= st.cap) s.prestige.capped[e.id] = true;
    raised.push(e);
  }
  return raised;
}
// Largest change in max kills this prestige can bring (with enough kills):
// + while growing, - after the cap (down to 1). 0 without the shop upgrade.
export function limitStep(s, e) {
  if (!e || !growthOn(s, e)) return 0;
  const { lim, cap, capped } = limitState(s, e);
  const step = Math.ceil(lim * LIMIT_GROWTH.share);
  if (capped && !shrinkOn(s)) return 0; // at the cap: stays there without kill limit shrinking
  return capped ? -Math.max(0, Math.min(step, lim - 1)) : Math.max(0, Math.min(step, cap - lim));
}
// Kill limit shrinking (shop item limitShrink, e.g. N10): enemies that reached
// their cap lose max kills again (the total reward stays at its cap value).
// Essence items count only while essence is on.
export const shrinkOn = (s) => PRESTIGE_SHOP.some((x) => x.limitShrink && shopLevel(s, x.id) > 0)
  || (essenceOn(s) && ESSENCE_SHOP.some((x) => x.limitShrink && essenceLevel(s, x.id) > 0));
// Change in max kills the next prestige will apply (1 per kill, up to
// limitStep).
export function limitGain(s, e) {
  const max = limitStep(s, e);
  const k = (e && s.kills[e.id]) || 0;
  return max < 0 ? -Math.min(k, -max) : Math.min(k, max);
}

// ---------- locked enemies ----------
// An enemy with unlockCost can't be fought until it is bought with that many
// prestige points. Stays unlocked through prestiges.
export const unlockCostOf = (e) => Math.max(0, Math.floor(e?.unlockCost || 0));
export const isUnlocked = (s, e) => !unlockCostOf(e) || !!s.prestige.unlocked[e.id];
export const canUnlock = (s, e) => enemyRevealed(s, e) && !isUnlocked(s, e) && s.prestige.points >= unlockCostOf(e);

export function unlockEnemy(s, id) {
  const e = enemyDef(id);
  if (!e || !canUnlock(s, e)) return false;
  s.prestige.points -= unlockCostOf(e);
  s.prestige.unlocked[e.id] = true;
  log(s, `${e.id} ${e.name} unlocked (${s.prestige.points} point${s.prestige.points === 1 ? '' : 's'} left)`, 'warn');
  return true;
}

export const prestigeBosses = (s) => C.enemies.filter((e) => rankOf(e) === 'boss' && (s.kills[e.id] || 0) > 0);
export const prestigeGain = (s) => prestigeBosses(s).length;

export function prestige(s) {
  const gain = prestigeGain(s);
  // free skills for the next prestige: random picks among the skills
  // really unlocked in this one (a free skill's granted lv1 doesn't count)
  // (never the skills a shop item excludes: freeExclude, e.g. basic attack)
  const excluded = new Set(PRESTIGE_SHOP.flatMap((x) => x.freeExclude || []));
  const pool = playerSkills().filter((k) => earnedLevel(s, k.id) > 0 && !excluded.has(k.id)).map((k) => k.id);
  const free = [];
  for (let n = freeCount(s); n > 0 && pool.length; n--) free.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  s.prestige.free = free;
  s.prestige.freeOff = {};
  let grown = 0, shrunk = 0;
  for (const e of C.enemies) {
    const g = limitGain(s, e);
    if (!g) continue;
    const st = limitState(s, e);
    const lim = st.lim + g;
    s.prestige.maxKills[e.id] = lim;
    if (lim >= st.cap || st.capped) s.prestige.capped[e.id] = true;
    if (g > 0) grown++; else shrunk++;
  }
  const raised = applyMinKills(s);
  s.fight = null;
  s.retry = null;
  s.kills = Object.fromEntries(C.enemies.map((e) => [e.id, rankOf(e) === 'challenge' ? s.kills[e.id] || 0 : 0]));
  const started = applyStartKills(s);
  s.slots = Array(SKILL_SLOTS).fill(null);
  syncSlots(s);
  noteSkills(s);
  const auto = applyAutoEquip(s);
  s.prestige.points += gain;
  s.prestige.count++;
  if (raised.length) log(s, `max kills raised to ${raised.map((e) => `${limitOf(s, e)} on ${e.id} ${e.name}`).join(', ')} (shop)`, 'warn');
  for (const [e, n] of started) log(s, `${e.id} ${e.name} starts at ${n}/${limitOf(s, e)} kills (head start)`, 'warn');
  if (auto.length) log(s, `auto-equipped: ${auto.map((id) => `${id} ${skillDef(id).name}`).join(', ')}`, 'warn');
  if (free.length) log(s, `free skill${free.length > 1 ? 's' : ''} this prestige (no slot needed): ${free.map((id) => `${id} ${skillDef(id).name}`).join(', ')}`, 'warn');
  const d = derived(s);
  s.hp = d.maxHp;
  s.hpMax = d.maxHp;
  s.mana = 0;
  updateReveals(s);
  log(s, `prestige ${s.prestige.count}: +${gain} point${gain === 1 ? '' : 's'} (${s.prestige.points} total), counts reset except challenges${grown ? `, max kills raised on ${grown} target${grown > 1 ? 's' : ''}` : ''}${shrunk ? `, max kills lowered on ${shrunk} target${shrunk > 1 ? 's' : ''}` : ''}`, 'warn');
  return gain;
}

// Kills every prestige starts with (shop startKills), per enemy id.
export function startKillsOf(s) {
  const out = {};
  for (const x of PRESTIGE_SHOP) {
    const lv = shopLevel(s, x.id);
    if (!lv || !x.startKills) continue;
    out[x.startKills.enemy] = (out[x.startKills.enemy] || 0) + x.startKills.n * lv;
  }
  return out;
}
// Adds them to the (just reset) kill counts; returns [[enemy, kills]] changed.
function applyStartKills(s) {
  const out = [];
  for (const [id, n] of Object.entries(startKillsOf(s))) {
    const e = enemyDef(id);
    if (!e || n <= 0) continue;
    const k = Math.min(limitOf(s, e), (s.kills[id] || 0) + Math.floor(n));
    if (k <= (s.kills[id] || 0)) continue;
    s.kills[id] = k;
    out.push([e, k]);
  }
  return out;
}

// ---------- auto-equip (prestige shop autoEquip, P08) ----------
// What the next prestige starts with: challenge kills kept plus start kills
// (free skills are random, so they are left out).
function startState(s) {
  const kills = Object.fromEntries(C.enemies.map((e) => [e.id, rankOf(e) === 'challenge' ? s.kills[e.id] || 0 : 0]));
  for (const [id, n] of Object.entries(startKillsOf(s))) {
    const e = enemyDef(id);
    if (e && n > 0) kills[id] = Math.min(limitOf(s, e), kills[id] + Math.floor(n));
  }
  return { ...s, kills, prestige: { ...s.prestige, free: [] } };
}
export const autoEquipOwned = (s) => PRESTIGE_SHOP.some((x) => x.autoEquip && shopLevel(s, x.id) > 0);
// A player skill already unlocked when the next prestige starts.
export function startUnlocked(s, id) {
  const k = skillDef(id);
  return !!k && !k.special && skillLevel(startState(s), id) > 0;
}
// Skill slots the next prestige starts with.
export const startSlots = (s) => slotCount(startState(s));
export const canAuto = (s, id) => autoEquipOwned(s) && startUnlocked(s, id);
export const autoSkills = (s) => (autoEquipOwned(s) ? s.prestige.auto.filter((id) => startUnlocked(s, id)) : []);
export const isAuto = (s, id) => autoSkills(s).includes(id);
// Turning one on needs a free place: never more than the starting slots.
export const canAutoOn = (s, id) => canAuto(s, id) && !isAuto(s, id) && autoSkills(s).length < startSlots(s);
export function setAuto(s, id, on) {
  if (on) {
    if (!canAutoOn(s, id)) return false;
    s.prestige.auto = [...s.prestige.auto.filter((x) => x !== id), id];
  } else {
    if (!s.prestige.auto.includes(id)) return false;
    s.prestige.auto = s.prestige.auto.filter((x) => x !== id);
  }
  return true;
}
// Loads the toggled skills (just reset slots); returns the ids loaded.
function applyAutoEquip(s) {
  if (!autoEquipOwned(s)) return [];
  const out = [];
  for (const id of s.prestige.auto) {
    if (!canLoad(s, id) || s.slots.includes(id)) continue;
    const i = s.slots.indexOf(null);
    if (i < 0) break;
    s.slots[i] = id;
    out.push(id);
  }
  return out;
}

// ---------- prestige shop ----------
export const shopItems = () => PRESTIGE_SHOP;
export const shopDef = (id) => PRESTIGE_SHOP.find((x) => x.id === id);
// Items without max have no cap.
export function shopLevel(s, id) {
  const x = shopDef(id);
  if (!x) return 0;
  const lv = Math.max(0, Math.floor(s.prestige.shop[id] || 0));
  return x.max > 0 ? Math.min(lv, x.max) : lv;
}
// Points for the next level, or null at max level.
export function shopCost(s, id) {
  const x = shopDef(id);
  const lv = shopLevel(s, id);
  if (!x || (x.max > 0 && lv >= x.max)) return null;
  return (x.cost?.base || 0) + (x.cost?.step || 0) * lv;
}
// An item's `requires`: another item that must be owned first.
// requires: another item (prestige or essence) owned first
export const itemOwned = (s, id) => shopLevel(s, id) > 0 || essenceLevel(s, id) > 0;
export const shopMissing = (s, id) => { const r = shopDef(id)?.requires; return r && !itemOwned(s, r) ? r : null; };
export const essenceMissing = (s, id) => { const r = essenceDef(id)?.requires; return r && !itemOwned(s, r) ? r : null; };
// The prestige shop opens after the first prestige.
export const shopUnlocked = (s) => s.prestige.count >= 1;
// New-item notices: items in the shop the player hasn't looked at yet.
export const shopNew = (s) => (shopUnlocked(s) ? visibleShop(s).filter((x) => !s.seenShop[x.id]) : []);
export const isShopNew = (s, id) => shopNew(s).some((x) => x.id === id);
export function seeShop(s, id = null) {
  const ids = id ? [id] : shopNew(s).map((x) => x.id);
  let any = false;
  for (const x of ids) if (!s.seenShop[x]) { s.seenShop[x] = true; any = true; }
  return any;
}
export const canBuy = (s, id) => { const c = shopCost(s, id); return c !== null && shopUnlocked(s) && shopRevealed(s, shopDef(id)) && !shopMissing(s, id) && s.prestige.points >= c; };

export function buy(s, id) {
  if (!canBuy(s, id)) return false;
  const x = shopDef(id);
  s.prestige.points -= shopCost(s, id);
  s.prestige.shop[id] = shopLevel(s, id) + 1;
  const raised = applyMinKills(s);
  syncSlots(s);
  syncHp(s);
  log(s, `prestige shop: ${x.id} ${x.name} lv${s.prestige.shop[id]} (${s.prestige.points} point${s.prestige.points === 1 ? '' : 's'} left)`, 'warn');
  const opened = (x.unlockEnemies || []).map(enemyDef).filter((e) => e && enemyRevealed(s, e));
  if (opened.length) log(s, `new targets: ${opened.map((e) => `${e.id} ${e.name}`).join(', ')}`, 'warn');
  if (raised.length) log(s, `max kills raised to ${raised.map((e) => `${limitOf(s, e)} on ${e.id} ${e.name}`).join(', ')} (shop)`, 'warn');
  return true;
}

// Attribute effects of the shop upgrades bought.
function shopEffects(s) {
  const out = [];
  for (const x of PRESTIGE_SHOP) {
    const lv = shopLevel(s, x.id);
    if (!lv) continue;
    for (const e of x.effects || []) out.push({ group: 'prestige', label: `${x.id} ${x.name} lv${lv}`, stat: e.stat, kind: e.kind, v: e.v * lv });
  }
  return out;
}

// ---------- essence (ESSENCE, ESSENCE_SHOP in data.js) ----------
export const essenceItems = () => ESSENCE_SHOP;
export const essenceDef = (id) => ESSENCE_SHOP.find((x) => x.id === id);
export const essenceLevel = (s, id) => (essenceDef(id) ? Math.max(0, Math.floor(s.essence.shop[id] || 0)) : 0);
// Essence for the next level (no max level).
export function essenceCost(s, id) {
  const x = essenceDef(id);
  if (!x) return null;
  if (x.max > 0 && essenceLevel(s, id) >= x.max) return null; // max level (items without max have no cap)
  return (x.cost?.base || 0) + (x.cost?.step || 0) * essenceLevel(s, id);
}
// The essence system is unlocked for good by the first kill of a boss of
// tier ESSENCE.unlockTier (s.essence.on; a full reset locks it again).
export const essenceOn = (s) => !!s.essence.on;
const essenceUnlocker = (e) => rankOf(e) === 'boss' && !inDev(e) && (e.tier || 0) === ESSENCE.unlockTier;
// Unlocks essence on a qualifying boss kill; true when it was just unlocked.
function checkEssenceUnlock(s, e) {
  if (essenceOn(s) || !essenceUnlocker(e)) return false;
  s.essence.on = true;
  return true;
}
// Dev: turn essence on or off (points and shop levels are kept).
export function devSetEssenceOn(s, on) {
  s.essence.on = !!on;
  afterRunEdit(s);
  return true;
}
export const canBuyEssence = (s, id) => { const c = essenceCost(s, id); return c !== null && essenceOn(s) && !essenceMissing(s, id) && s.essence.points >= c; };
export function buyEssence(s, id) {
  if (!canBuyEssence(s, id)) return false;
  const x = essenceDef(id);
  s.essence.points -= essenceCost(s, id);
  s.essence.shop[id] = essenceLevel(s, id) + 1;
  syncHp(s);
  log(s, `essence shop: ${x.id} ${x.name} lv${s.essence.shop[id]} (${Math.floor(s.essence.points)} essence left)`, 'warn');
  return true;
}
export function gainEssence(s, n = ESSENCE.perKill) {
  if (!essenceOn(s)) return;
  s.essence.points += n;
}
function essenceEffects(s) {
  const out = [];
  if (!essenceOn(s)) return out;
  for (const x of ESSENCE_SHOP) {
    const lv = essenceLevel(s, x.id);
    if (!lv) continue;
    for (const e of x.effects || []) out.push({ group: 'essence', label: `${x.id} ${x.name} lv${lv}`, stat: e.stat, kind: e.kind, v: e.v * lv });
  }
  return out;
}

// ---------- player level (LEVELS in data.js) ----------
export const xpToNext = (s) => LEVELS.xpPer * (s.level + 1);
// Attribute bonus factor from the player level (1.02 = +2%).
export const levelBonus = (s) => 1 + LEVELS.attrPer * s.level;
// Applies a bonus factor in the player's favour: positive values grow,
// negative ones shrink towards 0.
export const favour = (v, m) => (v >= 0 ? v * m : v / m);
export function gainXp(s, n = 1) {
  const before = s.level;
  s.xp += n;
  while (s.xp >= xpToNext(s)) {
    s.xp -= xpToNext(s);
    s.level++;
    log(s, `level ${s.level} reached: all attributes +${Math.round((levelBonus(s) - 1) * 100)}%`, 'warn');
  }
  if (s.level !== before) syncHp(s);
}

// ---------- new-skill notices ----------
// The first time a skill or special is unlocked (ever: unlocking it again
// after a prestige doesn't count), it is marked fresh until the player looks
// at it. Kept through prestiges; a full reset clears it.
export function noteSkills(s, markFresh = true) {
  for (const k of C.skills) {
    if (s.known[k.id] || skillLevel(s, k.id) < 1) continue;
    s.known[k.id] = true;
    if (markFresh) s.fresh[k.id] = true;
  }
}
export const isFresh = (s, id) => !!s.fresh[id];
export function seeSkill(s, id) {
  if (!s.fresh[id]) return false;
  delete s.fresh[id];
  return true;
}
export function seeAllSkills(s) {
  const any = Object.keys(s.fresh).length > 0;
  s.fresh = {};
  return any;
}

// ---------- hidden content (REVEAL in data.js) ----------
const revealRule = (e) => (Object.hasOwn(REVEAL.enemies, e.id) ? REVEAL.enemies[e.id] : REVEAL.tiers[e.tier || 0]);
// legacy: also count what an old save shows was reached in an earlier
// prestige (skills ever unlocked that the enemy awards by then, grown max kills).
function condMet(s, c, legacy = false) {
  if (!c) return true;
  if (Array.isArray(c)) return c.every((x) => condMet(s, x, legacy));
  if (c.enemy) {
    const n = c.kills ?? 1;
    if ((s.kills[c.enemy] || 0) >= n) return true;
    if (!legacy) return false;
    const e = enemyDef(c.enemy);
    if (!e) return false;
    if ((s.prestige.maxKills[c.enemy] || 0) > e.limit) return true;
    return (e.skillRewards || []).some((u) => s.known[u.skill] && reqKills({ enemy: e.id, at: u.at ?? 'first' }) <= n);
  }
  if (c.tier !== undefined) {
    // any enemy of that tier (not in development) defeated
    return C.enemies.some((e) => !inDev(e) && (e.tier || 0) === c.tier
      && ((s.kills[e.id] || 0) > 0 || (legacy && (s.prestige.maxKills[e.id] || 0) > e.limit)));
  }
  if (c.prestiges !== undefined) return s.prestige.count >= c.prestiges;
  if (c.level !== undefined) return s.level >= c.level;
  return false;
}
// Tier gate (REVEAL.tierBoss): tier n >= 2 is open while a boss of tier n - 1
// has been defeated in the current prestige.
export function tierOpen(s, tier) {
  if (!REVEAL.tierBoss || !(tier >= 2)) return true;
  return C.enemies.some((b) => rankOf(b) === 'boss' && (b.tier || 0) === tier - 1 && (s.kills[b.id] || 0) > 0);
}
// Enemies a prestige shop item unlocks (unlockEnemies) stay hidden until
// one such item is owned.
export function enemyShopOpen(s, e) {
  const items = PRESTIGE_SHOP.filter((x) => (x.unlockEnemies || []).includes(e.id));
  return !items.length || items.some((x) => shopLevel(s, x.id) > 0);
}
export const enemyRevealed = (s, e) => !!e && (!revealRule(e) || !!s.revealed[e.id]) && tierOpen(s, e.tier || 0) && enemyShopOpen(s, e);
// A prestige item's reveal condition: REVEAL.shop, or the item's own
// `reveal` (generated enemy head starts: that enemy defeated once).
const shopRule = (x) => REVEAL.shop[x.id] || x.reveal;
export const shopRevealed = (s, x) => !!x && (!shopRule(x) || !!s.revealed[x.id]);
export const visibleEnemies = (s) => C.enemies.filter((e) => enemyRevealed(s, e));
// An item that needs another item of the same shop (`requires`, e.g. N12
// loadout slots needs N11 load out) stays hidden until that one is owned;
// one that needs an item of the other shop shows with a "needs" note.
const sameShopMissing = (list, miss) => (x) => { const r = miss(x.id); return !r || !list.some((y) => y.id === r); };
export const visibleShop = (s) => PRESTIGE_SHOP.filter((x) => shopRevealed(s, x) && sameShopMissing(PRESTIGE_SHOP, (id) => shopMissing(s, id))(x));
export const visibleEssence = (s) => ESSENCE_SHOP.filter(sameShopMissing(ESSENCE_SHOP, (id) => essenceMissing(s, id)));
// A skill or special shows when an enemy that is not hidden awards its lv1,
// or the player has it now.
export function skillVisible(s, id) {
  const req = unlockReq(id, 1);
  return (!!req.enemy && enemyRevealed(s, enemyDef(req.enemy))) || skillLevel(s, id) > 0 || !!skillShopItem(s, id);
}
// The shop item the player can buy to unlock a skill (unlockSkill), if its
// shop is open to them: prestige items once the prestige shop is open (and
// the item is revealed), essence items while essence is on.
export function skillShopItem(s, id) {
  const p = PRESTIGE_SHOP.find((x) => x.unlockSkill === id && shopUnlocked(s) && shopRevealed(s, x));
  if (p) return { item: p, shop: 'prestige', cost: shopCost(s, p.id) };
  const e = essenceOn(s) && ESSENCE_SHOP.find((x) => x.unlockSkill === id);
  if (e) return { item: e, shop: 'essence', cost: essenceCost(s, e.id) };
  return null;
}
// Reveals what has met its condition; returns the newly revealed names.
// legacy: old saves without a reveal list (see condMet).
export function updateReveals(s, legacy = false, logIt = true) {
  const out = [];
  for (const e of C.enemies) {
    if (!revealRule(e) || s.revealed[e.id]) continue;
    const own = legacy && ((s.kills[e.id] || 0) > 0 || s.prestige.maxKills[e.id] || s.prestige.unlocked[e.id]);
    if (own || condMet(s, revealRule(e), legacy)) { s.revealed[e.id] = true; out.push(`${e.id} ${e.name}`); }
  }
  for (const x of PRESTIGE_SHOP) {
    if (shopRevealed(s, x)) continue;
    if ((legacy && s.prestige.shop[x.id]) || condMet(s, shopRule(x), legacy)) { s.revealed[x.id] = true; out.push(`${x.id} ${x.name}`); }
  }
  if (out.length && logIt) log(s, `revealed: ${out.join(', ')}`, 'warn');
  return out;
}

// ---------- skill unlocks ----------
// Each enemy lists the skill levels it awards the player:
//   skillRewards: [{ skill, level, at: 'first' | 'final' | kill count }]
// A level nobody awards has { enemy: null } and can't be reached.
export function unlockReq(skillId, level = 1) {
  for (const e of C.enemies) {
    for (const u of e.skillRewards || []) {
      if (u.skill === skillId && (u.level || 1) === level) return { enemy: e.id, at: u.at ?? 'first' };
    }
  }
  return { enemy: null, at: 'first' };
}

// Requirement for level i (0-based) of a skill.
export const levelReq = (k, i) => unlockReq(k.id, i + 1);

// Kills needed for a requirement: 'first' = 1, 'final' = base limit, or a
// number. With a state, once the enemy's max kills are shrinking (after the
// cap): never more than its current max kills, so the last kill meets any
// higher requirement. While growing, the requirement stands as it is.
export function reqKills(req, s = null) {
  const e = enemyDef(req.enemy);
  if (!e) return Infinity;
  const n = typeof req.at === 'number' ? req.at : req.at === 'final' ? e.limit : 1;
  if (!s) return n;
  const st = limitState(s, e);
  return st.capped ? Math.min(n, st.lim) : n;
}

export function reqMet(s, req) {
  return (s.kills[req.enemy] || 0) >= reqKills(req, s);
}

// Level is derived from kills: levels are reached in order while their
// requirements are met.
// A free skill (prestige shop P06) starts at lv1 without its unlock; its
// higher levels still need their requirements.
export function skillLevel(s, id) {
  const k = skillDef(id);
  if (!k) return 0;
  // dev/enemies player preview: levels set by hand (never in a game save)
  if (s.devLevels && Object.hasOwn(s.devLevels, id)) return Math.max(0, Math.min(k.levels.length, Math.floor(s.devLevels[id] || 0)));
  let lv = !k.special && s.prestige.free.includes(id) ? 1 : 0;
  // shop items with unlockSkill grant level 1 (essence items only while essence is on)
  if (shopUnlocks(s).has(id)) lv = Math.max(lv, 1);
  while (lv < k.levels.length && reqMet(s, levelReq(k, lv))) lv++;
  return lv;
}
// Skills unlocked by owned shop items (unlockSkill).
export function shopUnlocks(s) {
  const out = new Set();
  for (const x of PRESTIGE_SHOP) if (x.unlockSkill && shopLevel(s, x.id) > 0) out.add(x.unlockSkill);
  if (essenceOn(s)) for (const x of ESSENCE_SHOP) if (x.unlockSkill && essenceLevel(s, x.id) > 0) out.add(x.unlockSkill);
  return out;
}
// Level from kills alone (ignores the free lv1).
function earnedLevel(s, id) {
  const k = skillDef(id);
  if (!k) return 0;
  let lv = 0;
  while (lv < k.levels.length && reqMet(s, levelReq(k, lv))) lv++;
  return lv;
}

// Skills the player can ever get (awarded by some enemy), not specials.
export const playerSkills = () => C.skills.filter((k) => !k.special && (k.levels.some((_, i) => levelReq(k, i).enemy) || [...PRESTIGE_SHOP, ...ESSENCE_SHOP].some((x) => x.unlockSkill === k.id)));
export const specialUnlocked = (s, id) => !!specialDef(id) && skillLevel(s, id) > 0;
// Free skills (prestige shop P06): active without a slot (never loaded into
// one); the player can unload them and load them again.
export const freeCount = (s) => PRESTIGE_SHOP.reduce((n, x) => n + (x.free || 0) * shopLevel(s, x.id), 0);
export const freeSkills = (s) => s.prestige.free.filter((id) => skillDef(id));
export const isFree = (s, id) => s.prestige.free.includes(id);
export const freeActive = (s, id) => isFree(s, id) && !s.prestige.freeOff[id];
export function setFreeActive(s, id, on) {
  if (!isFree(s, id)) return false;
  if (on) delete s.prestige.freeOff[id]; else s.prestige.freeOff[id] = true;
  syncHp(s);
  clampPools(s);
  return true;
}
const canLoad = (s, id) => { const k = skillDef(id); return !!k && !k.special && !isFree(s, id) && skillLevel(s, id) > 0; };

// Sum of levels 1..lv: numbers add, nested objects merge, other values replace.
function addInto(dst, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (typeof v === 'number') dst[k] = (typeof dst[k] === 'number' ? dst[k] : 0) + v;
    else if (v && typeof v === 'object' && !Array.isArray(v)) dst[k] = addInto(dst[k] && typeof dst[k] === 'object' ? dst[k] : {}, v);
    else dst[k] = v;
  }
  return dst;
}
export function mergeLevels(levels, lv) {
  return levels.slice(0, lv).reduce((out, L) => addInto(out, L), {});
}

export const levelData = (s, id) => {
  const lv = skillLevel(s, id);
  return lv ? mergeLevels(skillDef(id).levels, lv) : null;
};

export function slotCount(s) {
  let n = SKILL_SLOTS;
  for (const k of specials()) {
    const L = levelData(s, k.id);
    if (L) n += L.slots || 0;
  }
  for (const x of PRESTIGE_SHOP) n += (x.slots || 0) * shopLevel(s, x.id);
  return n;
}

// Grow (or shrink) the slot list to match the current slot count.
export function syncSlots(s) {
  const n = slotCount(s);
  while (s.slots.length < n) s.slots.push(null);
  if (s.slots.length > n) s.slots.length = n;
}

export function equip(s, id) {
  if (!canLoad(s, id) || s.slots.includes(id)) return false;
  const i = s.slots.indexOf(null);
  if (i < 0) return false;
  s.slots[i] = id;
  syncHp(s);
  return true;
}

export function unequip(s, i) {
  if (!s.slots[i]) return false;
  s.slots[i] = null;
  syncHp(s);
  clampPools(s);
  return true;
}

// ---------- loadouts (shop item loadouts, e.g. N11 / N12) ----------
// Saved sets of skills to load with one click. A loadout keeps the skills
// that were loaded when it was saved; loading it empties the slots, then
// loads its skills in order. Skills that can't be loaded now (not unlocked,
// a free skill, no slot left) are skipped. Kept through prestiges.
export function loadoutCount(s) {
  let n = 0;
  for (const x of PRESTIGE_SHOP) n += (x.loadouts || 0) * shopLevel(s, x.id);
  if (essenceOn(s)) for (const x of ESSENCE_SHOP) n += (x.loadouts || 0) * essenceLevel(s, x.id);
  return n;
}
export const loadoutOf = (s, i) => (Array.isArray(s.loadouts[i]) ? s.loadouts[i] : []);
// Skills of a loadout that would be loaded now.
export function loadoutUsable(s, i) {
  const out = [];
  for (const id of loadoutOf(s, i)) if (canLoad(s, id) && !out.includes(id) && out.length < s.slots.length) out.push(id);
  return out;
}
export function saveLoadout(s, i) {
  if (i < 0 || i >= loadoutCount(s)) return false;
  while (s.loadouts.length <= i) s.loadouts.push([]);
  s.loadouts[i] = s.slots.filter(Boolean);
  return true;
}
export function clearLoadout(s, i) {
  if (!s.loadouts[i]) return false;
  s.loadouts[i] = [];
  return true;
}
// Returns { loaded: [id], skipped: [id] } or null.
export function equipLoadout(s, i) {
  if (i < 0 || i >= loadoutCount(s) || !loadoutOf(s, i).length) return null;
  const loaded = loadoutUsable(s, i);
  if (!loaded.length) return null; // nothing available: keep the slots as they are
  s.slots = s.slots.map(() => null);
  loaded.forEach((id, j) => { s.slots[j] = id; });
  syncHp(s);
  clampPools(s);
  return { loaded, skipped: loadoutOf(s, i).filter((id) => !loaded.includes(id)) };
}
// The loaded skills are exactly this loadout's usable skills (any order).
export const loadoutActive = (s, i) => {
  const u = loadoutUsable(s, i);
  const cur = s.slots.filter(Boolean);
  return u.length > 0 && u.length === cur.length && u.every((id) => cur.includes(id));
};

// ---------- dev/run: direct edits of the current run ----------
// After kills or max kills change: drop skills no longer unlocked from the
// slots, refresh hp, new-skill notices and reveals.
function afterRunEdit(s) {
  syncSlots(s);
  s.slots = s.slots.map((id) => (id && canLoad(s, id) ? id : null));
  noteSkills(s);
  updateReveals(s);
  syncHp(s);
  clampPools(s);
}
// Kills this run, between 0 and the enemy's current max kills.
export function devSetKills(s, id, n) {
  const e = enemyDef(id);
  if (!e) return false;
  s.kills[id] = Math.max(0, Math.min(limitOf(s, e), Math.floor(Number(n) || 0)));
  afterRunEdit(s);
  return true;
}
// Current max kills, between 1 and the rank's cap (fixed ranks can't change).
// shrinking: whether it has reached the cap once (then shrinks per kill).
export function devSetMaxKills(s, id, n, shrinking) {
  const e = enemyDef(id);
  if (!e || isFixed(e)) return false;
  const lim = Math.max(1, Math.min(capOf(e), Math.floor(Number(n) || 0)));
  if (lim === e.limit) delete s.prestige.maxKills[id]; else s.prestige.maxKills[id] = lim;
  if (shrinking !== undefined) { if (shrinking) s.prestige.capped[id] = true; else delete s.prestige.capped[id]; }
  s.kills[id] = Math.min(s.kills[id] || 0, limitOf(s, e));
  afterRunEdit(s);
  return true;
}
export function devSetPoints(s, n) {
  s.prestige.points = Math.max(0, Math.floor(Number(n) || 0));
  return true;
}
// Player level (from 0) and xp towards the next level (kept below it).
export function devSetLevel(s, level, xp = s.xp) {
  s.level = Math.max(0, Math.floor(Number(level) || 0));
  s.xp = Math.max(0, Math.min(xpToNext(s) - 1, Math.floor(Number(xp) || 0)));
  syncHp(s);
  clampPools(s);
  return true;
}
export function devSetEssence(s, n) {
  s.essence.points = Math.max(0, Math.floor(Number(n) || 0));
  return true;
}
// An essence shop item's level, without spending or refunding essence.
export function devSetEssenceShop(s, id, lv) {
  if (!essenceDef(id)) return false;
  const n = Math.max(0, Math.floor(Number(lv) || 0));
  if (n) s.essence.shop[id] = n; else delete s.essence.shop[id];
  afterRunEdit(s);
  return true;
}
// A prestige shop item's level, 0..max, without spending or refunding
// points (so a bought upgrade can be taken away). Effects apply at once;
// free skills beyond the new count are dropped.
export function devSetShop(s, id, lv) {
  const x = shopDef(id);
  if (!x) return false;
  const n = Math.max(0, Math.min(x.max > 0 ? x.max : Infinity, Math.floor(Number(lv) || 0)));
  if (n) s.prestige.shop[id] = n; else delete s.prestige.shop[id];
  s.prestige.free = s.prestige.free.slice(0, freeCount(s));
  afterRunEdit(s);
  return true;
}

// ---------- units ----------
// Which stats an action kind uses.
export const KIND_STATS = {
  attack: { power: 'damage', speed: 'attackSpeed' },
  spell: { power: 'magicPower', speed: 'magicSpeed' },
};
// Speed (attack speed for attacks, cast speed for spells) multiplies an
// action's uses per second; time divides everything:
//   uses per second = speedCurve(points x k) x (1 + pct x k) / time
// k = the action's speedScaling (0 = speed has no effect). Points: +100 =
// 2x uses, -100 = half (positive points add uses in a straight line, negative
// ones add cooldown in a straight line, so +n and -n cancel). pct: the sum of
// the % speed bonuses, a straight line (+10% = 1.1x, -30% = 0.7x), never
// below SPEED_PCT_FLOOR (a safety net, not a game rule).
export const SPEED_PCT_FLOOR = 0.1;
export const SPEED_STATS = ['attackSpeed', 'magicSpeed'];
export const speedCurve = (p) => (p >= 0 ? 1 + p / 100 : 1 / (1 - p / 100));
export const speedMult = (a, points, pct = 0) => {
  const k = a.speedScaling || 0;
  return speedCurve(points * k) * Math.max(SPEED_PCT_FLOOR, 1 + pct * k);
};
export const actionRate = (a, points, pct = 0) => (a.time ? speedMult(a, points, pct) / a.time : 0);
// Power (damage for attacks and on-hits, magic power for spells) multiplies
// an action's base the same way speed multiplies its uses:
//   hit = base x scale x speedCurve(points x k) x (1 + pct x k)
// k = the action's scaling (share of the power bonus it gets, 0 = none);
// burns, shields and heals work the same way. scale: 1 for the player; for
// enemies the tier multiple x the rank bonus (enemyScale), so every base of
// an enemy's actions grows with its tier.
export const POWER_STATS = ['damage', 'magicPower'];
// Stats kept as points + a separate % (the rest: (flat) x (1 + pct)).
export const MULT_STATS = [...SPEED_STATS, ...POWER_STATS];
export const powerMult = (k, points, pct = 0) => speedCurve(points * k) * Math.max(SPEED_PCT_FLOOR, 1 + pct * k);
export const actionHit = (a, points = 0, pct = 0, scale = 1) => (a.base || 0) * scale * powerMult(a.scaling || 0, points, pct);

// Attributes are never modified directly. Everything that changes one is an
// effect { group, label, stat, kind: 'flat' | 'pct', v }.
// group is 'enemies' (kill rewards), 'skills' (active skills), 'prestige'
// (prestige shop), 'essence' (essence shop) or 'penalties' (attack penalties).
// Each attribute = (base + sum of flat effects) x (1 + sum of pct effects),
// except speed and power (MULT_STATS): their flat effects are points and
// their % effects are kept apart (statPct), used by actionRate / actionHit.
const STATS = ['maxHp', 'damage', 'attackSpeed', 'magicPower', 'magicSpeed', 'maxMana', 'manaRegen',
  'armor', 'magicResist', 'block', 'blockShred', 'regenFlat', 'regenOutFlat', 'regenIn', 'regenOut', 'lifesteal'];
const ZERO = Object.fromEntries(STATS.map((k) => [k, 0]));
const PLAYER = () => ({ ...ZERO, ...PLAYER_BASE, regenIn: REGEN.inCombat, regenOut: REGEN.outOfCombat });

// Damage types. Every attack, spell and on-hit has one: physical (reduced
// by armor and block, feeds the lifesteal attribute) or magic (reduced by
// magic resistance, same curve as armor; ignores armor and block).
// Defaults: attacks and on-hit physical, spells magic.
export const DAMAGE_TYPES = ['physical', 'magic'];
// Magic damage left after a target's magic resistance.
export const resistMagic = (raw, magicResist) => raw * (1 - armorReduction(magicResist || 0));
export const damageType = (def, kind) => (DAMAGE_TYPES.includes(def?.type) ? def.type : kind === 'spell' ? 'magic' : 'physical');

const modEffects = (label, mods) => Object.entries(mods || {}).flatMap(([k, v]) =>
  (MODS[k] ? MODS[k].to : []).map(([stat, kind]) => ({ group: 'skills', label, stat, kind, v })));

// base: attribute values; active: [{ id, L }] merged level data of each active
// skill; extra: other effects (kill rewards).
// lvl: final bonus factor on every attribute (player level), in the unit's
// favour (see favour()). scale: multiplies the base of every action (enemies:
// enemyScale; player: 1).
function unit(base, active, extra = [], idleFlat = 0, lvl = 1, scale = 1) {
  const flat = {}, pct = {};
  for (const st of STATS) {
    flat[st] = [{ label: 'base', v: base[st] || 0 }];
    pct[st] = [];
  }
  const fx = [...extra];
  for (const { id, L } of active) fx.push(...modEffects(`${id} ${skillDef(id)?.name ?? ''}`, L.mods));
  for (const x of fx) (x.kind === 'pct' ? pct : flat)[x.stat].push(x);

  const sum = (arr) => arr.reduce((a, x) => a + x.v, 0);
  const val = {};
  for (const st of STATS) val[st] = favour(sum(flat[st]) * (MULT_STATS.includes(st) ? 1 : 1 + sum(pct[st])), lvl);
  const statPct = Object.fromEntries(MULT_STATS.map((st) => [st, sum(pct[st])]));
  const hitOf = (def, st) => actionHit(def, val[st], statPct[st], scale);
  idleFlat = favour(idleFlat, lvl);

  const empowers = [];
  const onHits = [];
  const actions = [];
  // auras: constant damage per second to the opponent during a fight
  // (base + pctMaxHp x own max hp)
  const auras = [];
  for (const { id, L } of active) {
    const name = skillDef(id)?.name ?? id;
    if (L.aura) auras.push({ id, name, type: L.aura.type === 'physical' ? 'physical' : 'magic', dps: (L.aura.base || 0) + (L.aura.pctMaxHp || 0) * val.maxHp });
    if (L.empower) {
      empowers.push({ id, mult: L.empower.mult || 0, cooldown: L.empower.cooldown || 0, armorPen: L.empower.armorPen || 0 });
    }
    if (L.onHit) onHits.push({ id, dmg: hitOf(L.onHit, 'damage'), type: damageType(L.onHit, 'onHit') });
    for (const kind of ['attack', 'spell']) {
      const def = L[kind];
      if (!def) continue;
      const ks = KIND_STATS[kind];
      const rate = actionRate(def, val[ks.speed], statPct[ks.speed]);
      if (rate <= 0) continue;
      actions.push({
        id, kind, def, name,
        type: damageType(def, kind),
        key: `${id}:${kind}`,
        hit: hitOf(def, ks.power),
        // + % of the target's max hp on each hit (pctMaxHp; 0.1 = 10%)
        pct: def.pctMaxHp || 0,
        hits: def.hits || 1,
        rate,
        interval: 1 / rate,
        cost: def.cost || 0,
        // the skill's own lifesteal (on all its damage); the unit's lifesteal
        // attribute is added on physical damage when it hits (use())
        lifesteal: def.lifesteal || 0,
        countdown: !!def.countdown,
        // % of target max hp per second = pctMaxHp x power multiplier (share
        // pctScaling); plus base x power multiplier (share scaling)
        dot: def.dot ? { pct: (def.dot.pctMaxHp || 0) * powerMult(def.dot.pctScaling || 0, val[ks.power], statPct[ks.power]), dps: hitOf(def.dot, ks.power), duration: def.dot.duration || 0 } : null,
        // shield.type: only absorbs that damage type (default: all)
        shield: def.shield ? { amount: hitOf(def.shield, ks.power), duration: def.shield.duration || 0, type: DAMAGE_TYPES.includes(def.shield.type) ? def.shield.type : null } : null,
        heal: def.heal ? (def.heal.pctMaxHp || 0) * val.maxHp + hitOf(def.heal, ks.power) : 0,
      });
    }
  }
  const onHit = onHits.reduce((a, x) => a + x.dmg, 0);
  return {
    ...val,
    actions,
    empowers,
    onHits,
    onHit,
    auras,
    aura: auras.reduce((a, x) => a + x.dps, 0),
    // direct hit damage per second, incl. on-hit and auras (burns depend on the target, not included)
    dps: actions.filter((x) => !x.countdown).reduce((a, x) => a + x.rate * x.hits * (x.hit + (x.kind === 'attack' ? onHit : 0)), 0)
      + auras.reduce((a, x) => a + x.dps, 0),
    // hp per second
    regenInHp: val.regenIn * val.maxHp + val.regenFlat,
    regenOutHp: val.regenOut * val.maxHp + val.regenFlat + val.regenOutFlat + idleFlat,
    statPct,
    speedPct: statPct,
    powerScale: scale,
    parts: { flat, pct, lvl, idleFlat },
  };
}

// Reward curve (LIMIT_GROWTH): share of the base total earned after x kills
// (x may be fractional). Kills 1..L (L = base max kills) give 1 / L each, so
// 1 at L. Kills L+1..C (C = the cap) give rewardMult - 1 more in total,
// falling linearly: kill k weighs C - k + 1 (the last kill 1, the one before
// it 2, ...), out of the sum of all weights. rewardMult at the cap.
export function rewardCurve(e, x) {
  const L = e.limit;
  if (!(x > 0) || !(L > 0)) return 0;
  if (x <= L) return x / L;
  const D = capOf(e) - L;
  if (D <= 0) return 1;
  const m = Math.min(x - L, D);
  // sum of the first m weights (D, D - 1, ...) / sum of all D weights
  return 1 + ((LIMIT_GROWTH.rewardMult - 1) * m * (2 * D - m + 1)) / (D * (D + 1));
}
// Share of an enemy's base total earned after n kills. Without a state: the
// base max kills (each kill 1 / limit). With a state: up to the current max
// kills, along the reward curve. After the cap, max kills can shrink (kill
// limit shrinking): the whole curve (rewardMult at the cap) is squeezed into
// the current max kills, so each kill gives more.
export function rewardShare(e, n, s = null) {
  if (!(n > 0) || !(e.limit > 0)) return 0;
  if (!s) return Math.min(n, e.limit) / e.limit;
  const { lim, cap, capped } = limitState(s, e);
  const k = Math.min(n, lim);
  return rewardCurve(e, capped && lim < cap ? (k * cap) / lim : k);
}

// Balancing heuristic: the total a common enemy's reward should have so that
// defeating it fully raises the player's attribute by HEURISTIC.share, measured
// with every enemy of a lower tier fully defeated (kill rewards only).
export function suggestTotal(e, r) {
  if (r.type === 'percent') return { total: HEURISTIC.share, value: null };
  const kills = {};
  // (enemies in development never count; one in development is measured for its intended tier)
  for (const x of C.enemies) if (!inDev(x) && (x.tier || 0) < tierAbs(e)) kills[x.id] = x.limit;
  const s = newState();
  Object.assign(s.kills, kills);
  const d = derived(s);
  const value = (d[r.stat] || 0) + (HEURISTIC.offset[r.stat] || 0);
  return { total: Number((HEURISTIC.share * value).toPrecision(3)), value, attr: d[r.stat] || 0 };
}

// Kill-reward effects for a kill set.
export function killEffects(kills, s = null) {
  const out = [];
  for (const e of C.enemies) {
    const n = kills[e.id] || 0;
    if (!n) continue;
    const share = rewardShare(e, n, s);
    for (const r of rewardsOf(e)) {
      out.push({
        group: 'enemies',
        label: `${e.id} ${e.name} ×${n}`,
        stat: r.stat,
        kind: r.type === 'percent' ? 'pct' : 'flat',
        v: (r.total || 0) * share,
      });
    }
  }
  return out;
}

// Player: base attributes + kill rewards + prestige shop + unlocked specials
// + loaded skills + attack penalties. t: seconds into the fight (rush, a
// decaying attack speed bonus at the start of a fight, only counts in a
// fight, as for enemies).
export function derived(s, t = null) {
  const active = activeSkills(s);
  const rush = t === null ? [] : rushEffects(active, t);
  return unit(PLAYER(), active, [...killEffects(s.kills, s), ...shopEffects(s), ...essenceEffects(s), ...penaltyEffects(active), ...rush], REGEN.outOfCombatFlat, levelBonus(s));
}
// Attack penalty (skill level part attackPenalty: { at, mods }, player only):
// once the player has at least `at` active skills with an attack, the
// skill's penalty mods apply (negative bonuses, keys in data.js MODS). Every
// active attack skill applies its own penalty, so they add up.
const countAttacks = (active) => active.filter(({ L }) => L.attack).length;
export const attackCount = (s) => countAttacks(activeSkills(s));
export const penaltyOn = (p, n) => !!p && p.at > 0 && n >= p.at;
function penaltyEffects(active) {
  const n = countAttacks(active);
  return active.flatMap(({ id, L }) => (penaltyOn(L.attackPenalty, n)
    ? modEffects(`${id} ${skillDef(id)?.name ?? ''} attack penalty (${n} attacks)`, L.attackPenalty.mods).map((x) => ({ ...x, group: 'penalties' }))
    : []));
}
// The player's active skills: unlocked specials, loaded skills, free skills.
function activeSkills(s) {
  const active = [];
  for (const k of specials()) {
    const L = levelData(s, k.id);
    if (L) active.push({ id: k.id, L });
  }
  for (const id of s.slots) {
    const L = id && levelData(s, id);
    if (L) active.push({ id, L });
  }
  for (const id of freeSkills(s)) {
    const L = freeActive(s, id) && !s.slots.includes(id) && levelData(s, id);
    if (L) active.push({ id, L });
  }
  return active;
}
// Heal after each win (skill part winHeal: fraction of max hp), e.g. X04.
export const winHeal = (s) => activeSkills(s).reduce((a, { L }) => a + (L.winHeal || 0), 0);

// ---------- enemy power (power.js) ----------
// Tier power level: base attributes of every enemy of that tier (an enemy
// in development uses the tier it is made for). Tier 1 lists its attributes
// (base); every other tier is tier 1 x a multiple (mult), e.g. tier 2 = tier
// 1 x 5. A tier with base and no mult uses its own base.
export const TIER_REF = 1;
export function tierPower(tier) {
  const x = C.power.find((y) => y.kind === 'tier' && y.tier === tier);
  if (!x) return null;
  if (tier === TIER_REF || x.mult === undefined) return x;
  const ref = C.power.find((y) => y.kind === 'tier' && y.tier === TIER_REF);
  const base = {};
  for (const [k, v] of Object.entries(ref?.base || {})) base[k] = Number(((v || 0) * (x.mult || 0)).toPrecision(12));
  return { ...x, base };
}
export const profileDef = (id) => C.power.find((x) => x.kind === 'profile' && x.id === id) || null;
export const profiles = () => C.power.filter((x) => x.kind === 'profile');
// Rank bonus (power.js { kind: 'rank', rank, bonus }): elites and bosses get
// +bonus (0.5 = +50%) on their base stats (tier power x profile; without a
// profile, the enemy's own attributes), in their favour like the player's
// level bonus (negative values shrink towards 0). An enemy's own extra
// attributes and its skills come after it.
export const rankBonus = (e) => (e ? C.power.find((x) => x.kind === 'rank' && x.rank === rankOf(e))?.bonus || 0 : 0);
// An enemy's skills: its own, then its profile's (its own level wins).
export function enemySkills(e) {
  const out = [...(e.skills || [])];
  const p = e.profile ? profileDef(e.profile) : null;
  for (const u of p?.skills || []) if (!out.some((x) => x.skill === u.skill)) out.push({ ...u, fromProfile: true });
  return out;
}
// What multiplies the base of every action of an enemy: its tier's multiple
// of tier 1 (only with a profile; tier 1 = 1) x its rank bonus.
export function enemyScale(e) {
  const rb = favour(1, 1 + rankBonus(e));
  if (!e.profile) return rb;
  const t = tierPower(tierAbs(e));
  return (t && t.tier !== TIER_REF && t.mult !== undefined ? t.mult : 1) * rb;
}
// A profile's damage / magic power mult, as a % effect (x2 = +100%).
function profilePctEffects(e) {
  const p = e.profile ? profileDef(e.profile) : null;
  if (!p) return [];
  return POWER_STATS.map((st) => ({ group: 'profile', label: `profile ${p.name}`, stat: st, kind: 'pct', v: (p.mult?.[st] ?? 1) - 1 })).filter((x) => x.v);
}
// An enemy's base attributes. With a profile: tier power x profile mult +
// profile add, then the rank bonus, then its own base (extra, specific to
// this enemy) on top. Without one: its own base, with the rank bonus.
// Damage and magic power are points (profile add + own base): the tier and
// rank come in through enemyScale, the profile mult as a % (profilePctEffects).
export function enemyBase(e) {
  const own = e.base || {};
  const rb = 1 + rankBonus(e);
  const out = {};
  if (!e.profile) {
    for (const [k, v] of Object.entries(own)) out[k] = Number((POWER_STATS.includes(k) ? v || 0 : favour(v || 0, rb)).toPrecision(12));
    return out;
  }
  const tb = tierPower(tierAbs(e))?.base || {};
  const p = profileDef(e.profile) || {};
  for (const k of new Set([...Object.keys(tb), ...Object.keys(p.add || {}), ...Object.keys(own)])) {
    if (POWER_STATS.includes(k)) { out[k] = Number(((p.add?.[k] || 0) + (own[k] || 0)).toPrecision(12)); continue; }
    const v = favour((tb[k] || 0) * (p.mult?.[k] ?? 1) + (p.add?.[k] || 0), rb) + (own[k] || 0);
    out[k] = Number(v.toPrecision(12));
  }
  return out;
}

// Enemy: its base attributes (rank bonus included, see enemyBase) + its
// skills (always active, at the listed level, profile skills included).
// t: seconds into the fight (rush, a decaying attack speed bonus at the
// start of a fight, only counts in a fight).
export function enemyUnit(e, t = null) {
  const active = [];
  for (const u of enemySkills(e)) {
    const k = skillDef(u.skill);
    if (k) active.push({ id: k.id, L: mergeLevels(k.levels, Math.min(u.level || 1, k.levels.length)) });
  }
  const extra = t === null ? [] : rushEffects(active, t);
  return unit({ ...ZERO, ...enemyBase(e) }, active, [...profilePctEffects(e), ...extra], 0, 1, enemyScale(e));
}
// Rush (skill part { attackSpeed, duration }): +attackSpeed points at the
// start of a fight, falling linearly to 0 over duration seconds (300 = 4x
// uses at the start).
export function rushEffects(active, t) {
  const out = [];
  for (const { id, L } of active) {
    const r = L.rush;
    if (!r || !(r.duration > 0) || t >= r.duration) continue;
    out.push({ group: 'skills', label: `${id} rush`, stat: 'attackSpeed', kind: 'flat', v: (r.attackSpeed || 0) * (1 - t / r.duration) });
  }
  return out;
}

// Size of each reward's increase from the n-th kill (for the log).
export function rewardStep(e, n, r = rewardsOf(e)[0], s = null) {
  return r ? (r.total || 0) * (rewardShare(e, n, s) - rewardShare(e, n - 1, s)) : 0;
}

// Sustained damage per second of an enemy's actions, before the player's
// defenses. Dots count every stack they keep up; % max hp hits and burns use
// playerMaxHp. Countdown actions are listed but not included in the total.
// parts[].each: damage of one hit (flat + % of playerMaxHp).
export function enemyDps(e, playerMaxHp) {
  const u = enemyUnit(e);
  const parts = u.actions.map((a) => {
    const onHit = a.kind === 'attack' ? u.onHit : 0;
    const dot = a.dot ? (a.dot.dps + a.dot.pct * playerMaxHp) * a.dot.duration : 0;
    const each = a.hit + a.pct * playerMaxHp;
    return { a, onHit, each, hit: a.rate * a.hits * (each + onHit), dot: dot * a.rate };
  });
  const total = parts.filter((x) => !x.a.countdown).reduce((acc, x) => acc + x.hit + x.dot, 0) + u.aura;
  return { total, parts, unit: u };
}

// Power level (dev pages only): max hp x dps, a rough measure of a unit's
// total strength, to compare enemies with each other and with the player.
// The dps is split into physical and magic, each after the opponent's
// resistances (see dpsVs).

// Damage per second of a unit's actions against a target, split by damage
// type. target: { maxHp, armor, block } (an enemy unit or the player's
// derived attributes), or null for raw damage (no resistances; % max hp
// hits and burns left out). Physical hits and on-hits: armor, then block,
// per hit; physical auras: armor only; magic: magic resistance; burns:
// unreduced, counted with their action's type.
// Countdown actions and empowered attacks are left out.
export function dpsVs(u, target = null) {
  const out = { physical: 0, magic: 0 };
  const add = (type, v) => { out[type === 'magic' ? 'magic' : 'physical'] += v; };
  const red = (type, raw) => (!target ? raw : type === 'physical' ? mitigate(raw, target.armor || 0, target.block || 0) : resistMagic(raw, target.magicResist));
  for (const a of u.actions) {
    if (a.countdown) continue;
    const hit = a.hit + (target ? (a.pct || 0) * target.maxHp : 0);
    add(a.type, a.rate * a.hits * red(a.type, hit));
    if (a.kind === 'attack') for (const o of u.onHits) add(o.type, a.rate * a.hits * red(o.type, o.dmg));
    if (a.dot && target) add(a.type, a.rate * (a.dot.dps + a.dot.pct * target.maxHp) * a.dot.duration);
  }
  for (const x of u.auras) add(x.type, target ? auraDamage([x], target) : x.dps);
  out.total = out.physical + out.magic;
  return out;
}
const powerOf = (hp, v) => ({ power: hp * v.total, hp, dps: v.total, physical: v.physical, magic: v.magic });
// The base player (no kills, no skills) as a target: hp and resistances.
const basePlayer = () => ({ maxHp: PLAYER_BASE.maxHp, armor: PLAYER_BASE.armor || 0, magicResist: PLAYER_BASE.magicResist || 0, block: PLAYER_BASE.block || 0 });

// Enemy power level against a player (target: the player's derived
// attributes; default the base player).
export function enemyPower(e, target = basePlayer()) {
  const u = enemyUnit(e);
  return powerOf(u.maxHp, dpsVs(u, target));
}
// Power change of a profile (dev pages): power level of a reference enemy
// with the profile ÷ the same enemy without one. Reference: the lowest tier
// with a power level, using the monster basic attack (M03 lv1: hit = 100%
// of damage), unless the profile has
// its own attack or spell (then only the profile's skills). Rank bonus left
// out; start-of-fight effects (rush) don't count.
export function profilePowerChange(id, refSkill = 'M03') {
  const tiers = C.power.filter((x) => x.kind === 'tier').map((x) => x.tier).sort((a, b) => a - b);
  if (!tiers.length) return null;
  const p = profileDef(id);
  const own = (p?.skills || []).some((u) => { const k = skillDef(u.skill); return k && k.levels.some((L) => L.attack || L.spell); });
  const ref = { id: '_ref', name: 'reference', tier: tiers[0], rank: 'common', skills: [{ skill: refSkill, level: 1 }] };
  const base = enemyPower({ ...ref, profile: '_none' }).power;
  const withP = enemyPower({ ...ref, profile: id, skills: own ? [] : ref.skills }).power;
  return base > 0 ? withP / base : null;
}
// Player power level: against an enemy unit (target: enemyUnit(e)), or
// raw (no target: before any resistance).
export function playerPower(s, d = derived(s), target = null) {
  return powerOf(d.maxHp, dpsVs(d, target));
}

// Effective hp: the damage of each type needed to defeat a unit, from its max
// hp and its resistances only (armor for physical, magic resistance for
// magic). Block, lifesteal, regen, shields and the like are left out: their
// effect depends on the attacker.
export function effectiveHp(u) {
  return {
    physical: u.maxHp / (1 - armorReduction(u.armor)),
    magic: u.maxHp / (1 - armorReduction(u.magicResist || 0)),
  };
}

// Hit damage after armor (%) then block (flat). Never negative.
export function mitigate(dmg, armor, block) {
  return Math.max(0, dmg * (1 - armorReduction(armor)) - Math.max(0, block));
}

// ---------- combat ----------
export function canFight(s, id) {
  const e = enemyDef(id);
  return e && enemyRevealed(s, e) && isUnlocked(s, e) && !bossLock(s, e) && (s.kills[id] || 0) < limitOf(s, e) && s.hp > 0;
}

// Boss lock (BOSS_LOCK): a boss can't be fought until BOSS_LOCK.kills kills
// of the other enemies of its tier this prestige (challenges and enemies in
// development don't count). Returns { have, need } while locked, else null.
export function bossLock(s, e) {
  const need = BOSS_LOCK.kills || 0;
  if (!e || rankOf(e) !== 'boss' || need <= 0) return null;
  const have = C.enemies
    .filter((x) => x !== e && !inDev(x) && (x.tier || 0) === (e.tier || 0) && !['boss', 'challenge'].includes(rankOf(x)))
    .reduce((a, x) => a + (s.kills[x.id] || 0), 0);
  return have >= need ? null : { have, need };
}

export function startFight(s, id) {
  if (s.fight || !canFight(s, id)) return false;
  beginFight(s, id);
  return true;
}
// Starts a fight with no checks (startFight checks; dev tests skip them).
function beginFight(s, id) {
  const u = enemyUnit(enemyDef(id));
  s.mana = 0; // every fight starts with empty mana
  s.retry = null;
  s.fight = {
    enemyId: id,
    eHp: u.maxHp,
    eMana: u.maxMana,
    eShield: null,                    // { amount, left } temporary hp
    pShield: null,
    pDots: [],                        // debuffs on the player { dps, pct, left, name }
    eDots: [],                        // debuffs on the enemy
    timers: {},                       // player action timers by skill id + kind
    eTimers: {},                      // enemy action timers
    empower: {},                      // seconds since each player empower was used
    eEmpower: {},
    pShred: 0,                        // block removed by the other side's block shred
    eShred: 0,
    eBlock: u.block,                  // enemy's current block (for display)
    elapsed: 0,
  };
}

// ---------- dev tests (tests.js, dev/tests) ----------
// Runs one test: a fresh save with the test's kills and equipped skills
// (levels from the kills; learned specials active too), full hp, fights its
// enemy with the game's own rules until someone wins or maxTime passes.
// Uses whatever content is current (withContent). Deterministic.
export const TEST_TICK = 0.05; // seconds per step, as the game's tick at speed 1
export function runTest(t, { maxTime = 600, dt = TEST_TICK } = {}) {
  const e = enemyDef(t.enemy);
  if (!e) return { error: `unknown enemy ${t.enemy || '(none)'}` };
  const s = newState();
  for (const [id, n] of Object.entries(t.kills || {})) if (enemyDef(id)) s.kills[id] = Math.max(0, Math.floor(n || 0));
  s.slots = [...(t.slots || [])];
  s.repeat = false;
  const levels = Object.fromEntries(s.slots.map((id) => [id, skillDef(id) ? skillLevel(s, id) : 0]));
  const d = derived(s);
  syncHp(s, d);
  s.hp = d.maxHp;
  const before = s.kills[e.id] || 0;
  beginFight(s, e.id);
  const f = s.fight;
  const eMax = enemyUnit(e).maxHp;
  while (s.fight && f.elapsed < maxTime) step(s, dt);
  const outcome = (s.kills[e.id] || 0) > before ? 'win' : s.fight ? 'timeout' : 'loss';
  return {
    outcome,
    time: f.elapsed,
    hp: Math.max(0, s.hp), maxHp: d.maxHp,
    enemyHp: Math.max(0, f.eHp), enemyMaxHp: eMax,
    levels,
  };
}

export function stopFight(s) {
  s.fight = null;
  s.mana = 0;
  s.retry = null;
}

// Apply damage to a shield first, then return what is left. A typed shield
// (shield.type) only absorbs damage of that type.
function absorb(shield, amount, type = null) {
  if (!shield || shield.amount <= 0) return amount;
  if (shield.type && shield.type !== type) return amount;
  const used = Math.min(shield.amount, amount);
  shield.amount -= used;
  return amount - used;
}

// Damage from a list of dots over dt, by damage type ({ physical, magic };
// unreduced); drops expired ones. pct dots are a fraction of maxHp (the
// victim's) per second.
function tickDots(dots, dt, maxHp = 0) {
  const dmg = { physical: 0, magic: 0 };
  for (const x of dots) {
    dmg[x.type === 'physical' ? 'physical' : 'magic'] += (x.dps + (x.pct || 0) * maxHp) * Math.min(dt, x.left);
    x.left -= dt;
  }
  for (let i = dots.length - 1; i >= 0; i--) if (dots[i].left <= 0) dots.splice(i, 1);
  return dmg;
}
// Damage of each type through a shield (what the shield doesn't absorb).
const absorbAll = (shield, byType) => Object.entries(byType).reduce((a, [type, v]) => a + (v ? absorb(shield, v, type) : 0), 0);

// Aura damage per second on a target: physical reduced by the target's
// armor (not block, it isn't a hit), magic by its magic resistance.
const auraOne = (x, target) => (x.type === 'physical' ? x.dps * (1 - armorReduction(target.armor || 0)) : resistMagic(x.dps, target.magicResist));
export function auraDamage(auras, target) {
  return auras.reduce((a, x) => a + auraOne(x, target), 0);
}
// Aura damage over dt by damage type.
function auraByType(auras, target, dt) {
  const out = { physical: 0, magic: 0 };
  for (const x of auras) out[x.type === 'physical' ? 'physical' : 'magic'] += auraOne(x, target) * dt;
  return out;
}

function tickShield(sh, dt) {
  if (!sh) return null;
  sh.left -= dt;
  return sh.left > 0 && sh.amount > 0 ? sh : null;
}

// The two sides of a fight, as views on the state.
function sides(s, f, d, eu) {
  const P = {
    u: d, dots: f.pDots, timers: f.timers, empower: f.empower,
    get hp() { return s.hp; }, set hp(v) { s.hp = v; },
    get mana() { return s.mana; }, set mana(v) { s.mana = v; },
    get shield() { return f.pShield; }, set shield(v) { f.pShield = v; },
    get shred() { return f.pShred; }, set shred(v) { f.pShred = v; },
  };
  const E = {
    u: eu, dots: f.eDots, timers: f.eTimers, empower: f.eEmpower,
    get hp() { return f.eHp; }, set hp(v) { f.eHp = v; },
    get mana() { return f.eMana; }, set mana(v) { f.eMana = v; },
    get shield() { return f.eShield; }, set shield(v) { f.eShield = v; },
    get shred() { return f.eShred; }, set shred(v) { f.eShred = v; },
  };
  return { P, E };
}

// Advance the simulation by dt seconds.
export function step(s, dt) {
  const d = derived(s, s.fight ? s.fight.elapsed : null);
  const f = s.fight;
  syncHp(s, d);

  if (!f) {
    // mana only regenerates during a fight and is emptied when it ends
    s.mana = 0;
    s.hp = Math.min(d.maxHp, s.hp + d.regenOutHp * dt);
    // Repeat after a defeat: rerun the same enemy once hp is fully restored.
    if (s.retry && s.hp >= d.maxHp) {
      if (s.repeat && startFight(s, s.retry)) log(s, `${s.fight.enemyId} retried at full hp`, 'muted');
      s.retry = null;
    }
    return;
  }

  const e = enemyDef(f.enemyId);
  if (!e) { s.fight = null; return; }
  const eu = enemyUnit(e, f.elapsed);
  const { P, E } = sides(s, f, d, eu);
  s.mana = Math.min(d.maxMana, s.mana + d.manaRegen * dt);
  f.elapsed += dt;
  if (d.regenInHp) s.hp = Math.min(d.maxHp, s.hp + d.regenInHp * dt);
  f.eMana = Math.min(eu.maxMana, f.eMana + eu.manaRegen * dt);
  f.pShield = tickShield(f.pShield, dt);
  f.eShield = tickShield(f.eShield, dt);

  // Continuous damage: enemy decay and burns, player debuffs (shields absorb).
  const eRegen = eu.regenInHp * dt;
  f.eHp += Math.min(0, eRegen) - absorbAll(f.eShield, tickDots(f.eDots, dt, eu.maxHp));
  if (f.eHp <= 0) return win(s, e);
  f.eHp = Math.min(eu.maxHp, f.eHp + Math.max(0, eRegen));
  s.hp -= absorbAll(f.pShield, tickDots(f.pDots, dt, d.maxHp));
  if (s.hp <= 0) return lose(s, e, 'debuff');
  // Auras: constant damage to the other side (shields absorb)
  if (d.auras.length) {
    f.eHp -= absorbAll(f.eShield, auraByType(d.auras, eu, dt));
    if (f.eHp <= 0) return win(s, e);
  }
  if (eu.auras.length) {
    s.hp -= absorbAll(f.pShield, auraByType(eu.auras, d, dt));
    if (s.hp <= 0) return lose(s, e, eu.auras[0].name);
  }

  // Advance timers. Skills loaded mid-fight start from 0.
  for (const side of [P, E]) {
    for (const a of side.u.actions) side.timers[a.key] = (side.timers[a.key] || 0) + dt;
    for (const p of side.u.empowers) side.empower[p.id] = (side.empower[p.id] || 0) + dt;
  }

  // Resolve due events in chronological order ("rem" = time until due;
  // more negative = was due earlier). Ties go to the player.
  for (;;) {
    let best = null;
    for (const side of [P, E]) {
      for (const a of side.u.actions) {
        if (a.cost > side.mana + 1e-9) {
          // not enough mana: hold the action ready until it is affordable
          side.timers[a.key] = Math.min(side.timers[a.key], a.interval);
          continue;
        }
        const rem = a.interval - side.timers[a.key];
        if (rem <= 0 && (!best || rem < best.rem)) best = { rem, a, side };
      }
    }
    if (!best) break;
    if (best.side === E) {
      if (use(E, P, best.a)) return lose(s, e, best.a.name);
    } else if (use(P, E, best.a)) {
      return win(s, e);
    }
  }
  f.eBlock = Math.max(0, eu.block - f.eShred);
}

// One use of an action by src against dst. Returns true if dst died.
function use(src, dst, a) {
  src.timers[a.key] -= a.interval;
  src.mana -= a.cost;
  if (a.dot) dst.dots.push({ name: a.name, type: a.type, dps: a.dot.dps, pct: a.dot.pct, left: a.dot.duration });
  if (a.shield) src.shield = { amount: a.shield.amount, left: a.shield.duration, type: a.shield.type };
  if (a.heal) src.hp = Math.min(src.u.maxHp, src.hp + a.heal);

  const attack = a.kind === 'attack';
  let mult = 1;
  let pen = 0;
  // damage of each hit: flat hit + % of the target's max hp
  const hit = a.hit + a.pct * dst.u.maxHp;
  if (attack && hit) {
    // first ready empower is consumed by this attack
    const p = src.u.empowers.find((x) => src.empower[x.id] >= x.cooldown);
    if (p) {
      mult += p.mult;
      pen = p.armorPen;
      src.empower[p.id] = 0;
    }
  }
  let dealt = 0;
  let physical = 0;
  for (let h = 0; h < a.hits; h++) {
    const sources = attack
      ? [{ raw: hit * mult, type: a.type }, ...src.u.onHits.map((o) => ({ raw: o.dmg, type: o.type }))]
      : [{ raw: hit, type: a.type }];
    if (attack && src.u.blockShred) dst.shred = Math.min(dst.u.block, dst.shred + src.u.blockShred);
    for (const { raw, type } of sources) {
      if (!raw) continue;
      // physical: armor (minus armor pen) then block; magic: magic resistance
      const dmg = type === 'physical' ? mitigate(raw, dst.u.armor - pen, dst.u.block - dst.shred) : resistMagic(raw, dst.u.magicResist);
      dealt += dmg;
      if (type === 'physical') physical += dmg;
      dst.hp -= absorb(dst.shield, dmg, type);
    }
  }
  const healed = dealt * a.lifesteal + physical * (src.u.lifesteal || 0);
  if (healed > 0) src.hp = Math.min(src.u.maxHp, src.hp + healed);
  return dst.hp <= 0;
}

function win(s, e) {
  const n = (s.kills[e.id] || 0) + 1;
  const all = C.skills;
  const before = all.map((k) => skillLevel(s, k.id));
  s.kills[e.id] = n;
  syncSlots(s);
  syncHp(s);
  // heal after a win (winHeal skills), before the next fight
  const wh = winHeal(s);
  if (wh > 0) { const d = derived(s); s.hp = Math.min(d.maxHp, s.hp + wh * d.maxHp); }
  s.stats.fights++;
  s.stats.wins++;
  s.mana = 0; // mana is emptied at the end of every fight
  gainXp(s, 1);
  const essenceNew = checkEssenceUnlock(s, e); // before the gain: the unlocking kill already gives essence
  gainEssence(s);
  const lim = limitOf(s, e);
  const tag = n === 1 ? ' [first]' : n === lim ? ' [final]' : '';
  const rText = rewardsOf(e).map((r) => {
    const g = rewardStep(e, n, r, s);
    return `${STAT_LABEL[r.stat]} +${r.type === 'percent' ? `${(g * 100).toFixed(2)}%` : g.toFixed(3)}`;
  }).join(', ');
  log(s, `${e.id} ${e.name} cleared ${n}/${lim} in ${s.fight.elapsed.toFixed(1)}s  ${rText}${tag}`, 'ok');
  if (REVEAL.tierBoss && rankOf(e) === 'boss' && n === 1 && C.enemies.some((x) => (x.tier || 0) === (e.tier || 0) + 1)) log(s, `tier ${(e.tier || 0) + 1} open for this prestige (${e.id} ${e.name} defeated)`, 'warn');
  if (essenceNew) log(s, `essence unlocked for good (${e.id} ${e.name} defeated): +${ESSENCE.perKill} essence per kill, essence shop open`, 'warn');
  s.fight = null;
  noteSkills(s);
  // a whole tier revealed for the first time (REVEAL.tiers, e.g. tier 1 after
  // 5 rotting plant kills): the process stops so the player sees it
  const newTier = updateReveals(s).map((x) => enemyDef(x.split(' ')[0]))
    .find((x) => x && !Object.hasOwn(REVEAL.enemies, x.id) && REVEAL.tiers[x.tier || 0]);
  all.forEach((k, i) => {
    const lv = skillLevel(s, k.id);
    if (lv <= before[i]) return;
    const what = k.special ? 'special' : 'skill';
    log(s, lv === 1 ? `${what} ${k.id} ${k.name} unlocked` : `${what} ${k.id} ${k.name} upgraded to lv${lv}`, 'warn');
  });
  if (n >= lim) {
    log(s, `${e.id} ${e.name} limit reached`, 'warn');
  } else if (newTier) {
    log(s, `tier ${newTier.tier || 0} unlocked: process stopped`, 'warn');
  } else if (s.repeat) {
    startFight(s, e.id); // repeat immediately with current hp
  }
}

function lose(s, e, cause) {
  const eu = enemyUnit(e);
  s.hp = 0;
  s.mana = 0;
  s.stats.fights++;
  s.stats.losses++;
  log(s, `${e.id} ${e.name} hp depleted by ${cause}, left process (target hp ${Math.max(0, s.fight.eHp).toFixed(1)}/${eu.maxHp})`, 'err');
  s.fight = null; // repeat toggle stays as it is
  // repeat retries after a defeat, except against bosses
  if (s.repeat && rankOf(e) !== 'boss') {
    s.retry = e.id;
    log(s, `${e.id} retry queued, waiting for full hp`, 'muted');
  }
}
