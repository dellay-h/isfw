// Entry point: game loop, rendering and input.
import { ENEMIES, REGEN, USING_DRAFT, armorReduction } from './data.js';
import * as G from './game.js';
import { SITE, key } from './site.js';

let s = G.load();
const $ = (sel) => document.querySelector(sel);

const fmt = (n, d = 2) => Number(n).toFixed(d);
const signed = (n, d = 2) => (n >= 0 ? '+' : '') + fmt(n, d);
const time = (t) => new Date(t).toTimeString().slice(0, 8);
const esc = (str) => String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');


// ---------- static table rows ----------
// Rebuilt when the set of enemies not hidden (REVEAL) changes.
let targetsKey = '';
// (a locked boss has its own row: rebuilt when it unlocks)
const visibleKey = () => G.visibleEnemies(s).map((e) => `${e.id}${G.bossLock(s, e) ? ':lock' : ''}`).join(',');
// Row of a locked boss (BOSS_LOCK): its place in the table shows the unlock
// progress instead of the boss.
// Same cells as a normal row (phones hide some columns), the progress in the
// rewards and count columns.
function bossLockCells(e) {
  const l = G.bossLock(s, e);
  const t = e.tier || 0;
  return {
    label: `tier ${t} boss <span class="warn">locked</span>`,
    bar: bar(l.have, l.need, 'lockbar'),
    count: `<span class="nw">${l.have}/${l.need}</span>`,
  };
}
function buildTargets() {
  const body = $('#targets tbody');
  body.innerHTML = '';
  targetsKey = visibleKey();
  // challenges first, then grouped by tier (stable within a group)
  const tierOf = (e) => (G.rankOf(e) === 'challenge' ? -1 : e.tier || 0);
  const byTier = G.visibleEnemies(s).map((e, i) => [e, i]).sort((a, b) => tierOf(a[0]) - tierOf(b[0]) || a[1] - b[1]).map(([e]) => e);
  const tag = { boss: 'warn', elite: 'muted', challenge: 'ok' };
  for (const e of byTier) {
    const tr = document.createElement('tr');
    const rank = G.rankOf(e);
    const prev = body.lastElementChild && G.enemyDef(body.lastElementChild.dataset.id || body.lastElementChild.dataset.lock);
    if (prev && tierOf(prev) !== tierOf(e)) tr.classList.add('tier-start');
    if (G.bossLock(s, e)) {
      tr.dataset.lock = e.id;
      tr.classList.add('bosslock');
      const c = bossLockCells(e);
      tr.innerHTML = `<td>?</td><td class="num">${e.tier || 0}</td><td data-f="lock-label">${c.label}</td><td></td><td></td>`
        + `<td data-f="lock-bar">${c.bar}</td><td class="num" data-f="lock-count">${c.count}</td><td></td><td>locked</td><td class="muted"><span class="m-only">locked</span></td>`;
      body.appendChild(tr);
      continue;
    }
    tr.dataset.id = e.id;
    tr.innerHTML = `
      <td>${e.id}</td>
      <td class="num">${e.tier || 0}</td>
      <td>${e.name}${tag[rank] ? ` <span class="${tag[rank]}">${rank}</span>` : ''}</td>
      <td><span class="hov" data-bd="stats:${e.id}">stats</span>${(e.skillRewards || []).length ? `<span class="m-only"><br><span class="hov" data-bd="unlocks:${e.id}">unlocks</span></span>` : ''}</td>
      <td>${(e.skillRewards || []).length ? `<span class="hov" data-bd="unlocks:${e.id}" data-f="unlocks">unlocks</span>` : '<span class="muted">—</span>'}</td>
      <td class="num">${G.rewardsOf(e).length ? `<span class="hov" data-bd="rewards:${e.id}" data-f="rewards"></span>` : '<span class="muted">—</span>'}</td>
      <td class="num" data-f="kills"></td>
      <td class="gain" data-f="gain"></td>
      <td data-f="status"></td>
      <td><button data-act="run">run</button></td>`;
    body.appendChild(tr);
  }
}

// ---------- skill descriptions ----------
// Exact value for bonus texts: up to 3 decimals, no trailing zeros (0.5, not 1).
const exact = (n) => String(Number(Number(n).toFixed(3)));
// "+" for bonuses, nothing for penalties (the minus comes with the number).
const sg = (v) => (v < 0 ? '' : '+');
const MOD_TEXT = {
  damage: (v) => `dmg ${sg(v)}${exact(v * 100)}%`,
  damageFlat: (v) => `dmg ${sg(v)}${exact(v)}`,
  attackSpeed: (v) => `aspd ${sg(v)}${exact(v * 100)}%`,
  attackSpeedFlat: (v) => `aspd ${sg(v)}${exact(v)}`,
  manaFlat: (v) => `max mp ${sg(v)}${exact(v)}`,
  manaRegenFlat: (v) => `mp regen ${sg(v)}${exact(v)}/s`,
  magicPowerFlat: (v) => `mag pwr ${sg(v)}${exact(v)}`,
  magicSpeedFlat: (v) => `mag spd ${sg(v)}${exact(v)}`,
  armorFlat: (v) => `armor ${sg(v)}${exact(v)}`,
  armor: (v) => `armor ${sg(v)}${exact(v * 100)}%`,
  magicResistFlat: (v) => `mag res ${sg(v)}${exact(v)}`,
  magicResist: (v) => `mag res ${sg(v)}${exact(v * 100)}%`,
  blockFlat: (v) => `block ${sg(v)}${exact(v)}`,
  blockShredFlat: (v) => `block shred ${sg(v)}${exact(v)}/hit`,
  maxHp: (v) => `max hp ${sg(v)}${exact(v * 100)}%`,
  hpFlat: (v) => `max hp ${sg(v)}${exact(v)}`,
  regenFlat: (v) => `regen ${sg(v)}${exact(v)} hp/s`,
  regenOutFlat: (v) => `idle regen ${sg(v)}${exact(v)} hp/s`,
  regenIn: (v) => `regen in process ${sg(v)}${exact(v * 100)}% max hp/s`,
  regenOut: (v) => `regen idle ${sg(v)}${exact(v * 100)}% max hp/s`,
  regenPct: (v) => `regen ${sg(v)}${exact(v * 100)}% max hp/s`,
  lifesteal: (v) => `lifesteal ${sg(v)}${exact(v * 100)}% of physical dmg`,
};
const modText = (k, v) => (MOD_TEXT[k] ? MOD_TEXT[k](v) : `${k} ${v}`);

// Seconds, 2 decimals without trailing zeros.
const secs = (x) => String(Number(Number(x).toFixed(2)));

// Hover formula: "label: Y = B + (A × attribute)".
// Power (dmg / mag pwr) of unit d: multiplier for share k, and the hit of o.
const powerOf = (k, st, d) => G.powerMult(k || 0, d[st] || 0, d.statPct?.[st] || 0);
const hitOf = (o, st, d) => G.actionHit(o, d[st] || 0, d.statPct?.[st] || 0, d.powerScale ?? 1);
// "hit: 6 = 2 × 300% (dmg +200, × scaling 0.81)"; only shown on hover
function formula(label, y, base, k, st, d) {
  const sc = d.powerScale ?? 1;
  return `${label}: ${exact(y)} = ${exact(base || 0)}${sc !== 1 ? ` × ${exact(sc)} tier × rank` : ''} × ${fmt(powerOf(k, st, d) * 100, 0)}% (${G.STAT_LABEL[st]} ${speedText(d[st] || 0, d.statPct?.[st] || 0, false)}${(k || 0) === 1 ? '' : `, × scaling ${exact(k || 0)}`})`;
}

// Speed and power (aspd, mag spd, dmg, mag pwr): points and % bonus ->
// multiplier at scaling 1, e.g. "+20 +10% (132%)".
const speedTotal = (p, pct) => G.speedCurve(p) * Math.max(G.SPEED_PCT_FLOOR, 1 + pct);
function speedText(p, pct, html = true) {
  const bits = [];
  if (p) bits.push(signed(p, 1).replace(/\.0$/, ''));
  if (pct) bits.push(`${pct > 0 ? '+' : ''}${fmt(pct * 100, 0)}%`);
  const total = `${fmt(speedTotal(p, pct) * 100, 0)}%`;
  if (!bits.length) return total;
  return html ? `<span class="muted">${bits.join(' ')}</span> ${total}` : `${bits.join(' ')} (${total})`;
}

// An attack or spell. Formulas are only shown on hover.
function describeAction(kind, L, total, prev, d) {
  const a = total[kind];
  const ks = G.KIND_STATS[kind];
  const st = ks.power;
  const speed = d[ks.speed];
  const spct = d.speedPct?.[ks.speed] || 0;
  const sl = G.STAT_LABEL[ks.speed];
  const n = (x) => x || 0;
  const tip = [];
  const bits = [];
  if (n(a.base) || n(a.scaling) || n(a.pctMaxHp)) {
    const flat = n(a.base) || n(a.scaling);
    if (flat) tip.push(formula('hit', hitOf(a, st, d), a.base, a.scaling, st, d));
    const pct = n(a.pctMaxHp) ? `${exact(a.pctMaxHp * 100)}% target max hp` : '';
    bits.push(`hit ${[flat ? fmt(hitOf(a, st, d)) : '', pct].filter(Boolean).join(' + ')}${n(a.hits) > 1 ? ` ×${a.hits}` : ''}`);
  }
  const rate = G.actionRate(a, speed, spct);
  // seconds per use = time / speed multiplier (game.js actionRate)
  bits.push(`cooldown ${rate > 0 ? `${secs(1 / rate)}s` : '—'}`);
  if (a.time) tip.push(`cooldown: ${secs(rate > 0 ? 1 / rate : 0)}s = ${secs(a.time)}s ÷ ${fmt(G.speedMult(a, speed, spct) * 100, 0)}% speed (${sl} ${speedText(speed, spct, false)}${n(a.speedScaling) === 1 ? '' : `, × speed scaling ${exact(n(a.speedScaling))}`})`);
  if (a.dot) {
    const o = a.dot;
    const p = [];
    if (o.pctMaxHp) {
      const pct = n(o.pctMaxHp) * powerOf(o.pctScaling, st, d) * 100;
      p.push(`${exact(pct)}% target max hp`);
      tip.push(formula('burn % target max hp/s', pct, n(o.pctMaxHp) * 100, o.pctScaling, st, { ...d, powerScale: 1 }));
    }
    if (o.base) {
      p.push(fmt(hitOf(o, st, d)));
      tip.push(formula('burn/s', hitOf(o, st, d), o.base, o.scaling, st, d));
    }
    bits.push(`burn ${p.join(' + ')}/s for ${fmt(n(o.duration), 0)}s`);
  }
  if (a.shield) {
    const o = a.shield;
    tip.push(formula('shield', hitOf(o, st, d), o.base, o.scaling, st, d));
    bits.push(`${o.type ? `${o.type}-only ` : ''}shield ${fmt(hitOf(o, st, d))} for ${fmt(n(o.duration), 0)}s`);
  }
  if (a.heal) {
    const o = a.heal;
    bits.push(`heal ${o.pctMaxHp ? `${fmt(o.pctMaxHp * 100, 0)}% max hp + ` : ''}${fmt(hitOf(o, st, d))}`);
  }
  if (a.lifesteal) bits.push(`lifesteal ${fmt(a.lifesteal * 100, 0)}%`);
  if (a.cost) bits.push(`cost ${fmt(a.cost, 0)} mp`);
  // Only the word "attack" / "spell" is shown; its description and formulas
  // are in the hover.
  const type = G.damageType(a, kind);
  const lines = [`${type} damage`, ...bits];
  if (prev[kind]) {
    // later level: what it adds, then the resulting action
    const added = (obj, pre = '') => Object.entries(obj).flatMap(([k, v]) =>
      v && typeof v === 'object' ? added(v, `${pre}${k} `) : [`${pre}${k} ${typeof v === 'number' ? `+${fmt(v)}` : v}`]);
    lines.unshift(`adds ${added(L[kind]).join(', ')}`, '');
  }
  if (tip.length) lines.push('', ...tip);
  // attack penalty (attackPenalty): only in the hover, "2+ attacks penalty: 10%"
  const pen = kind === 'attack' && total.attackPenalty;
  if (pen && pen.at > 0) {
    const vals = [...new Set(Object.values(pen.mods || {}).map((v) => fmt(Math.abs(v) * 100, 0)))];
    if (vals.length) lines.push('', `${pen.at}+ attacks penalty: ${vals.join('/')}%`);
  }
  return `<span class="tip" tabindex="0" data-tip="${esc(lines.join('\n'))}">${kind}</span> <span class="muted">${type === 'physical' ? 'phys' : 'mag'}</span>`;
}

// One level's effect. L is what this level adds; total is the skill's data
// up to and including it; prev is the data before it.
function describe(L, total, prev, d) {
  const parts = [];
  for (const kind of ['attack', 'spell']) if (L[kind]) parts.push(describeAction(kind, L, total, prev, d));
  if (L.onHit) {
    const o = total.onHit;
    const f = formula('on hit', hitOf(o, 'damage', d), o.base, o.scaling, 'damage', d);
    parts.push(`<span class="tip" tabindex="0" data-tip="${esc(f)}">on hit ${fmt(hitOf(o, 'damage', d))} ${G.damageType(o, 'onHit')} per attack hit</span>`);
  }
  if (L.empower) {
    const p = L.empower;
    if (!prev.empower) {
      parts.push(`next attack +${fmt((p.mult || 0) * 100, 0)}%, then ${fmt(p.cooldown || 0, 0)}s cooldown`);
      if (p.armorPen) parts.push(`armor pen ${fmt(p.armorPen, 0)}`);
    } else {
      if (p.mult) parts.push(`empowered attack +${fmt(p.mult * 100, 0)}%`);
      if (p.cooldown) parts.push(`cooldown ${p.cooldown > 0 ? '+' : ''}${fmt(p.cooldown, 1)}s`);
      if (p.armorPen) parts.push(`empowered attack armor pen +${fmt(p.armorPen, 0)}`);
    }
  }
  for (const [k, v] of Object.entries(L.mods || {})) parts.push(modText(k, v));
  if (L.slots) parts.push(`skill slots +${L.slots}`);
  if (L.rush) {
    const r = total.rush;
    parts.push(`+${fmt(r.attackSpeed || 0, 0)} aspd (${exact(G.speedCurve(r.attackSpeed || 0))}x attacks/s) at fight start, falling to 0 over ${fmt(r.duration || 0, 1)}s`);
  }
  if (L.winHeal) parts.push(`heals ${fmt(L.winHeal * 100, 0)}% max hp after each win`);
  if (L.aura) {
    const o = total.aura;
    const v = (o.base || 0) + (o.pctMaxHp || 0) * d.maxHp;
    const f = `aura/s: ${exact(v)} = ${exact(o.base || 0)} + (${exact((o.pctMaxHp || 0) * 100)}% × max hp)`;
    parts.push(`<span class="tip" tabindex="0" data-tip="${esc(f)}">deals ${fmt(v)} ${o.type === 'physical' ? 'physical' : 'magic'} damage/s to the enemy during fights</span>`);
  }
  return parts;
}

// "req E001 3/10", or "not awarded" when no enemy awards it.
// "lv2 req E002 3/50", or "lv2 not awarded" when no enemy awards it.
function reqText(r, level, k = null) {
  // level 1 from a shop item (unlockSkill): which item, its cost and shop
  const shop = k && level === 1 && G.skillShopItem(s, k.id);
  if (shop) return `lv${level} buy ${shop.item.id} ${shop.item.name}${shop.cost !== null ? ` · ${shop.cost} ${shop.shop === 'essence' ? 'essence' : `pt${shop.cost === 1 ? '' : 's'}`}` : ''} (${shop.shop} shop)`;
  if (!r.enemy || !G.enemyDef(r.enemy)) return `lv${level} not awarded`;
  if (!G.enemyRevealed(s, G.enemyDef(r.enemy))) return `lv${level} req ???`;
  const need = G.reqKills(r, s);
  return `lv${level} req ${r.enemy} ${Math.min(s.kills[r.enemy] || 0, need)}/${need}`;
}

// One line per level; levels not yet reached are muted (effects only, no
// requirement text), or left out with reachedOnly (slots: at least lv1).
function levelLines(k, lv, d, reachedOnly = false) {
  const levels = reachedOnly ? k.levels.slice(0, Math.max(1, lv)) : k.levels;
  return levels.map((L, i) => {
    const reached = i < lv;
    const total = G.mergeLevels(k.levels, i + 1);
    const prev = G.mergeLevels(k.levels, i);
    // one line per bonus, one "lvN" per level
    const lines = describe(L, total, prev, d).map((x) => `<div>${x}</div>`);
    return `<div class="lvl ${reached ? '' : 'muted'}"><span class="lv muted">lv${i + 1}</span><div class="parts">${lines.join('')}</div></div>`;
  }).join('');
}

// ---------- attribute breakdowns ----------
// Rows: [label, value, class]
const GROUPS = ['enemies', 'prestige', 'essence', 'skills', 'penalties'];
const sumV = (a) => a.reduce((x, y) => x + y.v, 0);

// Rows for a list of effects: ungrouped items (base) first, then one total
// per group (individual sources are not shown).
function grouped(items, show, rows, skipZero = false) {
  for (const x of items) if (!x.group && !(skipZero && !x.v)) rows.push([x.label, show(x.v, true)]);
  for (const g of GROUPS) {
    const members = items.filter((x) => x.group === g);
    if (members.length) rows.push([g, show(sumV(members))]);
  }
}

function enemyBreakdown(e, d) {
  const rows = [];
  const { total, parts, unit: u } = G.enemyDps(e, d.maxHp);
  // physical damage is reduced by your armor and block, magic by your magic resistance
  const vsT = (type, raw) => (type === 'physical' ? G.mitigate(raw, d.armor, d.block) : G.resistMagic(raw, d.magicResist));
  const vsOnHit = u.onHits.reduce((x, o) => x + vsT(o.type, o.dmg), 0);
  const vsText = (v, raw) => (v !== raw ? ` <span class="muted">(${fmt(v)} vs you)</span>` : '');
  let vsYou = 0;
  for (const { a, onHit, each, hit, dot } of parts) {
    rows.push([a.name + (a.countdown ? ' (special)' : ''), `${a.kind}, ${a.type}, every ${fmt(a.interval, 1)}s`, 'head']);
    if (each) rows.push(['hit', `${fmt(each)}${a.hits > 1 ? ` ×${a.hits}` : ''}${a.pct ? ` <span class="muted">(${a.hit ? `${fmt(a.hit)} + ` : ''}${exact(a.pct * 100)}% of your max hp)</span>` : ''}${vsText(vsT(a.type, each), each)}`]);
    if (onHit) rows.push(['on hit', `${fmt(onHit)}${a.hits > 1 ? ` ×${a.hits}` : ''}${vsText(vsOnHit, onHit)}`]);
    if (a.dot) {
      const p = [];
      if (a.dot.pct) p.push(`${exact(a.dot.pct * 100)}% max hp`);
      if (a.dot.dps) p.push(fmt(a.dot.dps));
      rows.push(['dot, stacks', `${p.join(' + ')}/s for ${fmt(a.dot.duration, 0)}s`]);
    }
    if (a.shield) rows.push([a.shield.type ? `${a.shield.type}-only shield` : 'shield', `${fmt(a.shield.amount)} for ${fmt(a.shield.duration, 0)}s`]);
    if (a.lifesteal) rows.push(['lifesteal', `${fmt(a.lifesteal * 100, 0)}%`]);
    if (a.heal) rows.push(['heals itself', fmt(a.heal)]);
    if (a.cost) rows.push(['mana', `${fmt(a.cost, 0)} per use`]);
    if (hit || dot) rows.push(['dps', a.countdown ? `${fmt(hit + dot)} <span class="muted">not in total</span>` : fmt(hit + dot)]);
    if (!a.countdown) vsYou += a.rate * a.hits * (vsT(a.type, each) + (onHit ? vsOnHit : 0)) + dot;
  }
  for (const x of u.auras) {
    rows.push([x.name, `aura, ${x.type}`, 'head']);
    const v = G.auraDamage([x], d);
    rows.push(['dps', `${fmt(x.dps)}${vsText(v, x.dps)}`]);
    vsYou += v;
  }
  if (u.empowers.length) rows.push(['empowered attacks', u.empowers.map((p) => `+${fmt(p.mult * 100, 0)}% / ${fmt(p.cooldown, 0)}s`).join(', ')]);
  rows.push(['total', fmt(total), 'total']);
  rows.push(['vs your defenses', fmt(vsYou)]);
  return rows;
}

// Enemy stats hover: attributes, then its attacks and spells.
function statsBreakdown(e, d) {
  const u = G.enemyUnit(e);
  const rows = [['attributes', '', 'head'], ['hp', fmt(u.maxHp, 0)]];
  if (u.regenInHp) rows.push([u.regenInHp < 0 ? 'decay' : 'regen', `${signed(u.regenInHp, 1)}/s${u.regenIn ? ` <span class="muted">(${fmt(u.regenIn * 100, 1)}% max hp)</span>` : ''}`]);
  if (u.armor) rows.push(['armor', `${fmt(u.armor, 0)} <span class="muted">(-${fmt(armorReduction(u.armor) * 100, 0)}% physical dmg)</span>`]);
  if (u.magicResist) rows.push(['mag res', `${fmt(u.magicResist, 0)} <span class="muted">(-${fmt(armorReduction(u.magicResist) * 100, 0)}% magic dmg)</span>`]);
  if (u.block) rows.push(['block', fmt(u.block, 1)]);
  if (u.powerScale !== 1 && u.actions.length) rows.push(['action power', `×${exact(Number(u.powerScale.toPrecision(4)))} <span class="muted">(tier × rank, on every base)</span>`]);
  // dmg / mag pwr only when the enemy has something that uses them
  const uses = { damage: u.actions.some((a) => a.kind === 'attack') || u.onHits.length, magicPower: u.actions.some((a) => a.kind === 'spell') };
  for (const [k, label, dp] of [['damage', 'dmg', 2], ['attackSpeed', 'aspd', 2], ['magicPower', 'mag pwr', 2], ['magicSpeed', 'mag spd', 2], ['maxMana', 'max mp', 0], ['manaRegen', 'mp regen', 2], ['blockShred', 'block shred', 1]]) {
    const sp = u.statPct?.[k];
    if (k in uses && !uses[k]) continue;
    if (sp !== undefined) { if (u[k] || sp) rows.push([label, speedText(u[k], sp)]); } else if (u[k]) rows.push([label, fmt(u[k], dp)]);
  }
  if (u.lifesteal) rows.push(['lifesteal', `${fmt(u.lifesteal * 100, 0)}% of physical dmg dealt`]);
  if (!u.actions.length) {
    rows.push(['actions', '', 'head'], ['none', 'does not attack']);
    return rows;
  }
  return rows.concat(enemyBreakdown(e, d));
}

// Rewards column: "earned/total attribute" per attribute reward.
const amount = (v, pct) => (pct ? `${num(v * 100)}%` : num(v));
const num = (v) => (v === 0 ? '0' : Math.abs(v) >= 100 ? fmt(v, 0) : String(Number(v.toPrecision(3))));
function rewardCounter(e) {
  const n = s.kills[e.id] || 0;
  return G.rewardsOf(e).map((r) => {
    const pct = r.type === 'percent';
    const t = r.total || 0;
    return `<div>${amount(t * G.rewardShare(e, n, s), pct)}/${amount(t * G.rewardShare(e, G.limitOf(s, e), s), pct)} ${G.STAT_LABEL[r.stat]}</div>`;
  }).join('');
}

// Unlocks hover: the skills this enemy awards and at which kill.
function unlocksBreakdown(e) {
  const rows = [['unlocks', `${s.kills[e.id] || 0}/${G.limitOf(s, e)} kills`, 'head']];
  const n = s.kills[e.id] || 0;
  for (const u of e.skillRewards || []) {
    const k = G.skillDef(u.skill);
    const need = G.reqKills({ enemy: e.id, at: u.at }, s);
    const raw = G.reqKills({ enemy: e.id, at: u.at });
    const at = u.at === 'first' ? 'first kill' : need < raw ? `kill ${need} (last, was ${raw})` : u.at === 'final' ? `kill ${e.limit}${G.limitOf(s, e) === e.limit ? ' (final)' : ''}` : `kill ${u.at}`;
    const label = k ? `${k.id} ${k.name}${k.levels.length > 1 ? ` lv${u.level}` : ''}${k.special ? ' <span class="muted">special</span>' : ''}` : u.skill;
    rows.push([label, n >= need ? `<span class="ok">${at} ✓</span>` : at]);
  }
  return rows;
}

// Rewards hover: attribute rewards (total, earned, next kill).
function rewardsBreakdown(e) {
  const rows = [];
  const n = s.kills[e.id] || 0;
  const lim = G.limitOf(s, e);
  const rs = G.rewardsOf(e);
  if (rs.length) {
    rows.push(['attributes', `${n}/${lim} kills`, 'head']);
    for (const r of rs) {
      const pct = r.type === 'percent';
      const show = (v) => (pct ? `+${fmt(v * 100, 2)}%` : `+${fmt(v, v < 1 ? 3 : 2)}`);
      const t = r.total || 0;
      rows.push([G.STAT_LABEL[r.stat], `${show(t * G.rewardShare(e, lim, s))} total`, 'grp']);
      if (lim !== e.limit) rows.push(['base', `${show(t)} over ${e.limit} kills`, 'sub']);
      rows.push(['earned', show(t * G.rewardShare(e, n, s))]);
      // kills past the base max kills give less and less (LIMIT_GROWTH)
      if (n < lim) rows.push(['next kill', show(G.rewardStep(e, n + 1, r, s))]);
    }
  }
  if (!rows.length) rows.push(['none', '']);
  const g = G.limitGain(s, e);
  const st = G.limitState(s, e);
  if (G.isFixed(e)) {
    if (G.rankOf(e) !== 'challenge') rows.push(['max kills', `${lim} (fixed)`, 'head']);
  } else {
    rows.push(['max kills', `${lim}`, 'head']);
    rows.push(['base', `${e.limit}`]);
    if (!G.growthOn(s, e)) rows.push(['growth', 'off (prestige shop)']);
    else if (st.capped && !G.shrinkOn(s)) rows.push(['at cap', `${st.cap} (shrinking: essence upgrade)`]);
    else rows.push([st.capped ? 'shrinking' : 'growing', st.capped ? `cap ${st.cap} reached, down to 1` : `up to ${st.cap}`]);
    if (g) rows.push(['next prestige', `${g > 0 ? '+' : ''}${g}`]);
  }
  return rows;
}

// Level bonus text: "+2%" on a positive value, "÷1.02" on a negative one
// (it shrinks towards 0, in the player's favour).
const levelText = (v, m) => (v >= 0 ? `+${fmt((m - 1) * 100, 0)}%` : `÷${fmt(m, 2)} (towards 0)`);

function breakdown(key, d) {
  if (key.startsWith('enemy:')) return enemyBreakdown(G.enemyDef(key.slice(6)), d);
  if (key.startsWith('stats:')) return statsBreakdown(G.enemyDef(key.slice(6)), d);
  if (key.startsWith('rewards:')) return rewardsBreakdown(G.enemyDef(key.slice(8)));
  if (key.startsWith('unlocks:')) return unlocksBreakdown(G.enemyDef(key.slice(8)));
  const P = d.parts;
  const sum = sumV;
  const rows = [];
  if (['maxHp', 'damage', 'attackSpeed', 'magicPower', 'magicSpeed', 'maxMana', 'manaRegen', 'armor', 'magicResist', 'block'].includes(key)) {
    const dp = 3;
    grouped(P.flat[key], (v, plain) => (plain ? fmt(v, dp) : signed(v, dp)), rows);
    if (G.MULT_STATS.includes(key)) {
      // speed and power: points (level bonus applies to them), then % bonuses apart
      const speed = G.SPEED_STATS.includes(key);
      if (P.lvl !== 1) rows.push([`lvl ${s.level} bonus`, levelText(sum(P.flat[key]), P.lvl), 'sep']);
      rows.push(['points', `${fmt(d[key], dp)} <span class="muted">(${fmt(G.speedCurve(d[key]) * 100, 1)}%)</span>`, 'sep']);
      if (P.pct[key].length) grouped(P.pct[key], (v) => `${v >= 0 ? '+' : ''}${fmt(v * 100, 0)}%`, rows);
      rows.push([speed ? 'total speed' : 'total', `${fmt(speedTotal(d[key], d.statPct[key]) * 100, 1)}% ${speed ? 'uses/s' : key === 'damage' ? 'attack and on-hit damage' : 'spell damage, shields, heals'}`, 'total']);
      rows.push(['', `<span class="muted">+100 points = 2x, -100 = half; % bonuses multiply on top. Each ${speed ? 'attack or spell' : key === 'damage' ? 'attack' : 'spell'} gets this × its ${speed ? 'speed scaling' : 'scaling'}.</span>`]);
      return rows;
    }
    if (P.pct[key].length) {
      rows.push(['subtotal', fmt(sum(P.flat[key]), dp), 'sep']);
      grouped(P.pct[key], (v) => `${v >= 0 ? '+' : ''}${fmt(v * 100, 0)}%`, rows);
    }
    if (P.lvl !== 1) rows.push([`lvl ${s.level} bonus`, levelText(sum(P.flat[key]) * (1 + sum(P.pct[key])), P.lvl), 'sep']);
    rows.push(['total', fmt(d[key], dp), 'total']);
    if (key === 'armor') rows.push(['hit reduction', `${fmt(armorReduction(d.armor) * 100, 1)}%`]);
    if (key === 'magicResist') rows.push(['magic dmg reduction', `${fmt(armorReduction(d.magicResist) * 100, 1)}%`]);
    if (key === 'block' && d.blockShred) rows.push(['your block shred', `${fmt(d.blockShred, 1)}/hit`]);
  } else if (key === 'dps') {
    if (!d.actions.length && !d.auras.length) rows.push(['no attack or spell loaded', '0']);
    for (const x of d.auras) rows.push([`${x.id} ${x.name}`, `aura, ${x.type}: ${fmt(x.dps)}/s`, 'head']);
    for (const a of d.actions) {
      rows.push([`${a.id} ${G.skillDef(a.id).name}`, `${a.kind}, ${a.type}`, 'head']);
      if (a.hit) rows.push(['hit / interval', `${fmt(a.hit)}${a.hits > 1 ? ` ×${a.hits}` : ''} / ${secs(a.interval)}s = ${fmt(a.hit * a.hits * a.rate)}`]);
      if (a.pct) rows.push(['+ % target max hp (not in total)', `${exact(a.pct * 100)}% per hit`]);
      if (a.kind === 'attack' && d.onHit) rows.push(['on hit / interval', `${fmt(d.onHit)}${a.hits > 1 ? ` ×${a.hits}` : ''} / ${secs(a.interval)}s = ${fmt(d.onHit * a.hits * a.rate)}`]);
      if (a.dot) rows.push(['burn (not in total)', `${a.dot.pct ? `${exact(a.dot.pct * 100)}% target hp + ` : ''}${fmt(a.dot.dps)}/s`]);
      if (a.shield) rows.push([a.shield.type ? `${a.shield.type}-only shield` : 'shield', `${fmt(a.shield.amount)} for ${fmt(a.shield.duration, 0)}s`]);
      if (a.cost) rows.push(['mana', `${fmt(a.cost * a.rate)}/s needed`]);
    }
    rows.push(['total', fmt(d.dps, 3), 'total']);
  } else if (key === 'regen') {
    const block = (title, st, total, baseFlat = 0) => {
      rows.push([title, '', 'head']);
      grouped(P.flat[st], (v) => `${fmt(v * 100, 1)}% max hp`, rows, true);
      grouped(P.pct[st], (v) => `${v >= 0 ? '+' : ''}${fmt(v * 100, 0)}% of that`, rows);
      // the % before the level bonus (the bonus row below applies to the whole sum)
      const pre = sum(P.flat[st]) * (1 + sum(P.pct[st]));
      if (pre) rows.push([`× ${fmt(d.maxHp, 0)} max hp`, fmt(pre * d.maxHp, 2)]);
      if (baseFlat) rows.push(['base flat', signed(baseFlat, 2)]);
      grouped(P.flat.regenFlat, (v) => signed(v, 2), rows, true);
      grouped(P.pct.regenFlat, (v) => `${v >= 0 ? '+' : ''}${fmt(v * 100, 0)}% flat regen`, rows);
      if (st === 'regenOut') {
        grouped(P.flat.regenOutFlat, (v) => signed(v, 2), rows, true);
        grouped(P.pct.regenOutFlat, (v) => `${v >= 0 ? '+' : ''}${fmt(v * 100, 0)}% idle flat regen`, rows);
      }
      if (P.lvl !== 1 && total) rows.push([`lvl ${s.level} bonus`, levelText(total, P.lvl), 'sep']);
      rows.push(['total', `${fmt(total, 2)}/s`, 'total']);
    };
    block('idle', 'regenOut', d.regenOutHp, REGEN.outOfCombatFlat);
    block('in process', 'regenIn', d.regenInHp);
  }
  return rows;
}

const popup = $('#popup');
let popKey = null;
let popAnchor = null;

// Skill details (data-bd="skill:<id>"): every level (locked ones muted), the
// next level's requirement, and the action hovers written out in full.
function skillInfo(id, d) {
  const k = G.skillDef(id);
  if (!k) return '';
  const lv = G.skillLevel(s, id);
  const next = lv < k.levels.length ? reqText(G.levelReq(k, lv), lv + 1, k) : '';
  const head = `<div class="sk-head">${k.id} ${k.name} <span class="muted">${k.special ? 'special · ' : ''}lv ${lv}/${k.levels.length}</span></div>`;
  const tpl = document.createElement('template');
  tpl.innerHTML = head + levelLines(k, lv, d) + (next ? `<div class="sk-next muted">next: ${next}</div>` : '');
  for (const t of tpl.content.querySelectorAll('.tip')) {
    const x = document.createElement('div');
    x.className = 'sk-tip muted';
    x.textContent = (t.dataset.tip || '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    const line = t.closest('.parts > div') || t.parentElement;
    t.replaceWith(t.textContent);
    line.after(x);
  }
  return tpl.innerHTML;
}

function renderPopup(d) {
  if (!popKey) return;
  if (popKey.startsWith('skill:')) {
    const html = skillInfo(popKey.slice(6), d);
    if (popup.innerHTML !== html) popup.innerHTML = html;
    return;
  }
  popup.innerHTML = '<table>' + breakdown(popKey, d)
    .map(([l, v, c = '']) => `<tr class="${c}"><td>${l}</td><td class="num">${v}</td></tr>`)
    .join('') + '</table>';
}

// Phones: no hover. A tap opens the breakdown below the marker (kept inside
// the screen); tapping it again or anywhere else closes it.
const narrow = () => window.innerWidth <= 640;
let popOpened = 0;
function openPopup(q) {
  popAnchor = q;
  popKey = q.dataset.bd;
  popOpened = Date.now();
  renderPopup(G.derived(s, s.fight?.elapsed ?? null));
  const r = q.getBoundingClientRect();
  if (narrow()) {
    popup.hidden = false;
    const w = popup.offsetWidth;
    popup.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + window.scrollX}px`;
    popup.style.top = `${r.bottom + window.scrollY + 4}px`;
    return;
  }
  if (popKey.startsWith('skill:')) {
    // next to the skill name, kept inside the window
    popup.hidden = false;
    const w = popup.offsetWidth;
    popup.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + window.scrollX}px`;
    popup.style.top = `${r.bottom + window.scrollY + 4}px`;
    return;
  }
  if (/^(enemy|stats|rewards|unlocks):/.test(popKey)) {
    // below the marker, kept inside the window
    const w = 260;
    popup.style.left = `${Math.min(r.left, window.innerWidth - w - 8) + window.scrollX}px`;
    popup.style.top = `${r.bottom + window.scrollY + 4}px`;
  } else {
    const panel = q.closest('section').getBoundingClientRect();
    popup.style.left = `${panel.right + window.scrollX + 4}px`;
    popup.style.top = `${r.top + window.scrollY - 4}px`;
  }
  popup.hidden = false;
}
function closePopup() {
  popAnchor = popKey = null;
  popup.hidden = true;
}
document.addEventListener('mouseover', (ev) => {
  const q = ev.target.closest('[data-bd]');
  if (q && q !== popAnchor) openPopup(q);
});
document.addEventListener('click', (ev) => {
  const q = ev.target.closest('[data-bd]');
  if (!q) { if (popAnchor) closePopup(); return; }
  // a tap also sends mouseover just before the click: only a later tap closes
  if (q === popAnchor && Date.now() - popOpened > 400) closePopup();
  else if (q !== popAnchor) openPopup(q);
});
document.addEventListener('mouseout', (ev) => {
  if (narrow()) return; // phones close on the next tap instead
  if (popAnchor && ev.target.closest('[data-bd]') === popAnchor && !popAnchor.contains(ev.relatedTarget)) closePopup();
});

// ---------- render ----------
let lastLogKey = '';
let lastSkillKey = '';

function dotText(dots, maxHp = 0) {
  if (!dots.length) return '';
  const total = dots.reduce((a, x) => a + x.dps + (x.pct || 0) * maxHp, 0);
  return `<span class="muted">${dots[0].name} ×${dots.length} -${fmt(total)}/s</span>`;
}

function shieldText(sh) {
  return sh && sh.amount > 0 ? `<span class="muted">${sh.type ? `${sh.type === 'physical' ? 'phys' : 'magic'} ` : ''}shield ${fmt(sh.amount, 1)} (${fmt(sh.left, 1)}s)</span>` : '';
}

function bar(cur, max, cls = '') {
  const pct = Math.max(0, Math.min(1, cur / max)) * 100;
  return `<span class="bar${cls ? ` ${cls}` : ''}"><span style="width:${pct}%"></span></span>`;
}

// New-skill notices: a "new" tag on the row, a count next to the library /
// special headers and on the phone's skills tab. Hovering a row (or loading
// the skill) marks it seen; on phones, leaving the skills tab marks all seen.
const newTag = (id) => (G.isFresh(s, id) ? '<span class="badge" title="new">•</span>' : '');
const freshAttr = (id) => (G.isFresh(s, id) ? ` data-fresh="${id}"` : '');
function renderNew() {
  const lib = G.playerSkills().filter((k) => G.isFresh(s, k.id) && G.skillVisible(s, k.id)).length;
  const sp = G.specials().filter((k) => G.isFresh(s, k.id) && G.skillVisible(s, k.id)).length;
  const put = (sel, n, text) => {
    const el = $(sel);
    el.hidden = !n;
    if (n && el.textContent !== text) el.textContent = text;
  };
  put('#new-lib', lib, `${lib} new`);
  put('#new-sp', sp, `${sp} new`);
  put('#m-new', lib + sp, `${lib + sp}`);
  put('#s-new', lib + sp, `${lib + sp}`);
}
$('#skills').addEventListener('mouseover', (ev) => {
  const tr = ev.target.closest('tr[data-fresh]');
  if (tr && !narrow() && G.seeSkill(s, tr.dataset.fresh)) render();
});

function renderSkills(d) {
  // Rebuild only when something changed, so buttons stay clickable.
  // skills / specials no enemy that is not hidden can award stay hidden
  const lib = G.playerSkills().filter((k) => G.skillVisible(s, k.id));
  const sps = G.specials().filter((k) => G.skillVisible(s, k.id));
  const levels = lib.map((k) => G.skillLevel(s, k.id));
  const key = JSON.stringify([s.slots, s.loadouts, s.prestige.free, s.prestige.freeOff, s.prestige.auto, s.prestige.shop, s.prestige.count, s.essence.shop, G.essenceOn(s), s.revealed, levels, sps.map((x) => G.skillLevel(s, x.id)), s.kills, s.fresh, fmt(d.damage, 3), fmt(d.attackSpeed, 3), fmt(d.magicPower, 3), fmt(d.magicSpeed, 3), d.statPct]);
  if (key === lastSkillKey) return;
  lastSkillKey = key;


  $('#slots tbody').innerHTML = s.slots.map((id, i) => {
    const k = id && G.skillDef(id);
    if (!k) return `<tr><td class="muted">${i}</td><td class="muted" colspan="3">empty</td><td></td></tr>`;
    const lv = G.skillLevel(s, id);
    return `<tr><td class="muted">${i}</td><td>${k.id}</td><td colspan="2"><span class="sk-name" data-bd="skill:${k.id}">${k.name}</span></td>
      <td><button data-act="unequip" data-i="${i}">unload</button></td></tr>`;
  }).join('') + G.freeSkills(s).map((id) => {
    // free skills (prestige shop): lv1 without unlocking, no slot; can be unloaded
    const k = G.skillDef(id);
    const lv = G.skillLevel(s, id);
    const on = G.freeActive(s, id);
    const tip = 'free skill, chosen at random on the last prestige: lv1 without unlocking it, uses no slot';
    const b = on ? `<button data-act="free-off" data-id="${id}">unload</button>` : `<button data-act="free-on" data-id="${id}">load</button>`;
    return `<tr${on ? '' : ' class="muted"'}><td class="muted"><span class="tip" tabindex="0" data-tip="${esc(tip)}">f</span></td><td>${k.id}</td><td colspan="2"><span class="sk-name" data-bd="skill:${k.id}">${k.name}</span></td><td>${b}</td></tr>`;
  }).join('');

  const full = !s.slots.includes(null);
  // auto-equip toggle (prestige shop P08): skills already unlocked when the
  // next prestige starts, no more than the slots it starts with
  const autoN = G.autoSkills(s).length;
  const autoMax = G.startSlots(s);
  const autoBtn = (k) => {
    if (!G.canAuto(s, k.id)) return '';
    const on = G.isAuto(s, k.id);
    const tip = on
      ? 'Loaded into a slot at the start of every prestige. Click to turn off.'
      : `Load into a slot at the start of every prestige (up to ${autoMax}, the slots a prestige starts with).`;
    return `<div><button class="auto${on ? ' on' : ''}" data-act="${on ? 'auto-off' : 'auto-on'}" data-id="${k.id}" title="${esc(tip)}" ${on || G.canAutoOn(s, k.id) ? '' : 'disabled'}>auto ${on ? 'on' : 'off'}</button></div>`;
  };
  $('#library tbody').innerHTML = lib.map((k, idx) => {
    const lv = levels[idx];
    if (!lv) {
      return `<tr class="muted"><td></td><td>${k.id}</td><td colspan="2"><span class="sk-name" data-bd="skill:${k.id}">${k.name}</span></td><td>${autoBtn(k)}</td></tr>`;
    }
    const btn = G.isFree(s, k.id)
      ? (G.freeActive(s, k.id) ? '<span class="muted">free</span>' : `<button data-act="free-on" data-id="${k.id}">load</button>`)
      : s.slots.includes(k.id)
      ? '<span class="muted">loaded</span>'
      : `<button data-act="equip" data-id="${k.id}" ${full ? 'disabled' : ''}>load</button>`;
    return `<tr${freshAttr(k.id)}><td>${newTag(k.id)}</td><td>${k.id}</td><td colspan="2"><span class="sk-name" data-bd="skill:${k.id}">${k.name}</span></td><td>${btn}${autoBtn(k)}</td></tr>`;
  }).join('');

  $('#special tbody').innerHTML = sps.map((x) => {
    const lv = G.skillLevel(s, x.id);
    if (!lv) {
      return `<tr class="muted"><td></td><td>${x.id}</td><td colspan="2"><span class="sk-name" data-bd="skill:${x.id}">${x.name}</span></td><td></td></tr>`;
    }
    return `<tr${freshAttr(x.id)}><td>${newTag(x.id)}</td><td>${x.id}</td><td colspan="2"><span class="sk-name" data-bd="skill:${x.id}">${x.name}</span></td><td class="muted">active</td></tr>`;
  }).join('');

  $('#slot-count').textContent = `${s.slots.filter(Boolean).length}/${s.slots.length}`;
  renderLoadouts();
  const ac = $('#auto-count');
  ac.hidden = !G.autoEquipOwned(s);
  ac.textContent = `auto ${autoN}/${autoMax}`;
  ac.title = 'skills auto-equipped at the start of a prestige / slots a prestige starts with';
}

// Skill loadouts (shop item loadouts): one row per loadout slot.
function renderLoadouts() {
  const n = G.loadoutCount(s);
  $('#loadouts-box').hidden = !n;
  if (!n) return;
  $('#loadouts tbody').innerHTML = Array.from({ length: n }, (_, i) => {
    const ids = G.loadoutOf(s, i);
    const usable = G.loadoutUsable(s, i);
    const names = ids.map((id) => {
      const k = G.skillDef(id);
      // code only; the name shows on hover
      const name = k ? k.name : '(removed)';
      return usable.includes(id) ? `<span title="${esc(name)}">${id}</span>` : `<span class="muted" title="${esc(`${name}: not available now, skipped when loading`)}">${id}</span>`;
    }).join(', ');
    const active = G.loadoutActive(s, i);
    const load = active
      ? '<span class="muted">loaded</span>'
      : `<button data-act="lo-load" data-i="${i}" ${usable.length ? '' : 'disabled'}>load</button>`;
    const saveTip = ids.length ? 'replace this loadout with the skills loaded now' : 'save the skills loaded now into this loadout';
    return `<tr><td class="muted">L${i + 1}</td><td>${names || '<span class="muted">empty</span>'}</td>
      <td>${ids.length ? load : ''}<div><button class="quiet" data-act="lo-save" data-i="${i}" title="${saveTip}" ${s.slots.some(Boolean) ? '' : 'disabled'}>save</button>${ids.length ? ` <button class="quiet" data-act="lo-clear" data-i="${i}">clear</button>` : ''}</div></td></tr>`;
  }).join('');
}

function render() {
  if (visibleKey() !== targetsKey) buildTargets();
  const d = G.derived(s, s.fight?.elapsed ?? null); // in a fight: includes rush

  $('#p-lvl').innerHTML = `<span class="muted">${fmt(s.xp, 0)}/${G.xpToNext(s)} xp</span> ${s.level}`;
  $('#p-xpbar').innerHTML = bar(s.xp, G.xpToNext(s));
  $('#p-lbonus').textContent = `+${fmt((G.levelBonus(s) - 1) * 100, 0)}%`;
  $('#p-hp').textContent = `${fmt(Math.max(0, s.hp), 1)} / ${fmt(d.maxHp, 1)}`;
  const mhp = `hp ${fmt(Math.max(0, s.hp), 0)}/${fmt(d.maxHp, 0)}${s.fight ? ` <span class="m-wide">· ${s.fight.enemyId}</span>` : s.retry ? ' <span class="m-wide">· regen</span>' : ''}`;
  if ($('#m-hp').innerHTML !== mhp) $('#m-hp').innerHTML = mhp;
  $('#p-hpbar').innerHTML = bar(s.hp, d.maxHp);
  // points and % in grey, then the total multiplier (like aspd)
  $('#p-dmg').innerHTML = speedText(d.damage, d.statPct.damage);
  $('#p-aspd').innerHTML = speedText(d.attackSpeed, d.speedPct.attackSpeed);
  $('#p-mpow').innerHTML = speedText(d.magicPower, d.statPct.magicPower);
  $('#p-mspd').innerHTML = speedText(d.magicSpeed, d.speedPct.magicSpeed);
  $('#p-mp').textContent = `${fmt(s.mana, 1)} / ${fmt(d.maxMana, 0)}`;
  $('#p-mpbar').innerHTML = bar(s.mana, d.maxMana || 1);
  $('#p-mpregen').textContent = `${fmt(d.manaRegen, 2)}/s`;
  // reduction % with up to 2 decimals (no trailing zeros), armor as an integer
  $('#p-armor').innerHTML = `<span class="muted">${Number((armorReduction(d.armor) * 100).toFixed(2))}%</span> ${fmt(d.armor, 0)}`;
  $('#p-mres').innerHTML = `<span class="muted">${Number((armorReduction(d.magicResist) * 100).toFixed(2))}%</span> ${fmt(d.magicResist, 0)}`;
  $('#p-block').textContent = fmt(d.block, 1);
  $('#p-dps').textContent = fmt(d.dps, 3);
  // Hide attributes the player doesn't have yet (still 0, e.g. no mana before
  // a mana skill); they show up as soon as anything gives them a value.
  for (const tr of document.querySelectorAll('#unit tr[data-has]')) {
    const off = !d[tr.dataset.has];
    if (tr.hidden !== off) tr.hidden = off;
  }
  $('#p-regen').textContent = `${fmt(s.fight ? d.regenInHp : d.regenOutHp, 1)}/s`;
  renderEssenceLock();
  renderShopLock();
  renderPrestige();
  renderPopup(d);

  for (const tr of document.querySelectorAll('#targets tbody tr[data-lock]')) {
    const c = bossLockCells(G.enemyDef(tr.dataset.lock));
    for (const k of ['bar', 'count']) {
      const td = tr.querySelector(`[data-f=lock-${k}]`);
      if (td.dataset.v !== c[k]) { td.dataset.v = c[k]; td.innerHTML = c[k]; }
    }
  }
  for (const tr of document.querySelectorAll('#targets tbody tr[data-id]')) {
    const e = G.enemyDef(tr.dataset.id);
    const k = s.kills[e.id];
    const lim = G.limitOf(s, e);
    const g = G.limitGain(s, e);
    const kc = tr.querySelector('[data-f=kills]');
    const step = G.limitStep(s, e);
    const gs = g > 0 ? `+${g}` : `${g}`;
    const help = step > 0
      ? `Each kill increases maximum kills on next prestige, up to +${step}. Increases total attribute reward.`
      : `Each kill decreases maximum kills on next prestige, up to ${step}. Doesn't decrease total attribute reward.`;
    // the max kills change has its own column (phones: under the count)
    const gt = g ? `<span class="tip muted" tabindex="0" data-tip="${esc(help)}">(${gs})</span>` : '';
    const kt = `<span class="nw">${k || 0}/${lim}</span>${gt ? `<span class="m-only"> ${gt}</span>` : ''}`;
    if (kc.dataset.v !== kt) { kc.dataset.v = kt; kc.innerHTML = kt; }
    const gc = tr.querySelector('[data-f=gain]');
    if (gc.dataset.v !== gt) { gc.dataset.v = gt; gc.innerHTML = gt; }
    const rc = tr.querySelector('[data-f=rewards]');
    if (rc) { const html = rewardCounter(e); if (rc.dataset.v !== html) { rc.dataset.v = html; rc.innerHTML = html; } }
    // active: in a fight with it, or regenerating to retry it (repeat after a defeat)
    const active = s.fight ? s.fight.enemyId === e.id : s.retry === e.id;
    const locked = !G.isUnlocked(s, e);
    tr.querySelector('[data-f=status]').textContent =
      locked ? 'locked' : active ? 'active' : k >= lim ? 'closed' : 'open';
    tr.classList.toggle('active', !!active);
    tr.classList.toggle('locked', locked);
    const b = tr.querySelector('button');
    const act = locked ? 'unlock' : active ? 'stop' : 'run';
    const label = locked ? `unlock ${G.unlockCostOf(e)} pt` : act;
    if (b.dataset.act !== act || b.textContent !== label) { b.dataset.act = act; b.textContent = label; }
    b.title = locked ? `costs ${G.unlockCostOf(e)} prestige point${G.unlockCostOf(e) === 1 ? '' : 's'}; stays unlocked through prestiges` : '';
    b.disabled = locked ? !G.canUnlock(s, e) : !active && (!!s.fight || k >= lim || s.hp <= 0);
  }

  const f = s.fight;
  const pane = $('#proc');
  if (f) {
    const e = G.enemyDef(f.enemyId);
    const u = G.enemyUnit(e, f.elapsed);
    // player in the top half, enemy from the middle down, fight time at the
    // bottom (CSS #proc .side, .clock)
    pane.innerHTML = `<div class="side">
      <div class="row"><span class="k">src</span><span class="v">${fmt(Math.max(0, s.hp), 1)} / ${fmt(d.maxHp, 1)}</span>${bar(s.hp, d.maxHp)}${dotText(f.pDots, d.maxHp)}${shieldText(f.pShield)}</div>
      ${d.maxMana ? `<div class="row"><span class="k">mp</span><span class="v">${fmt(s.mana, 1)} / ${fmt(d.maxMana, 0)}</span>${bar(s.mana, d.maxMana)}</div>` : ''}
      ${d.actions.map((a) => {
        // the player's attacks and spells: time to the next use (desktop only)
        const done = Math.min(a.interval, f.timers[a.key] || 0);
        const wait = a.cost > s.mana + 1e-9 && done >= a.interval;
        return `<div class="row act-row"><span class="k"></span><span class="v">${wait ? 'mp' : `${fmt(Math.max(0, a.interval - done), 1)}s`}</span>${bar(done, a.interval, 'mini')}<span class="muted">${a.id} ${a.name}</span></div>`;
      }).join('')}
      ${d.empowers.map((p) => {
        // empowered attacks (heavy blow): cooldown until the next empowered hit
        const done = Math.min(p.cooldown, f.empower[p.id] || 0);
        return `<div class="row act-row emp-row"><span class="k"></span><span class="v">${done >= p.cooldown ? 'ready' : `${fmt(p.cooldown - done, 1)}s`}</span>${bar(done, p.cooldown, 'mini')}<span class="muted">${p.id} ${G.skillDef(p.id).name}</span></div>`;
      }).join('')}
      </div><div class="side enemy">
      <div class="row"><span class="k">${e.id}</span><span class="v">${fmt(Math.max(0, f.eHp), 1)} / ${fmt(u.maxHp, 1)}</span>${bar(f.eHp, u.maxHp)}${dotText(f.eDots, u.maxHp)}${shieldText(f.eShield)}${u.block ? `<span class="muted">block ${fmt(f.eBlock, 1)}</span>` : ''}</div>
      ${u.actions.filter((a) => !a.countdown).map((a) => {
        // the enemy's attacks and spells: time to the next use (desktop only)
        const done = Math.min(a.interval, f.eTimers[a.key] || 0);
        const wait = a.cost > f.eMana + 1e-9 && done >= a.interval;
        return `<div class="row act-row"><span class="k"></span><span class="v">${wait ? 'mp' : `${fmt(Math.max(0, a.interval - done), 1)}s`}</span>${bar(done, a.interval, 'mini')}<span class="muted">${a.name}</span></div>`;
      }).join('')}
      ${u.actions.map((a) => {
        if (!a.countdown) return '';
        return `<div class="row warn"><span class="k"></span><span class="v">${fmt(Math.max(0, a.interval - (f.eTimers[a.key] || 0)), 1)}s</span><span>${e.id} ${a.name} (${fmt(a.hit + a.pct * d.maxHp, 0)})</span></div>`;
      }).join('')}</div>
      <div class="row clock"><span class="k">t</span><span class="v">${fmt(f.elapsed, 1)}s</span>${d.actions.length ? '' : '<span class="muted">no attack or spell loaded</span>'}</div>`;
  } else if (s.retry) {
    pane.innerHTML = `
      <div class="row"><span class="k">src</span><span class="v">${fmt(Math.max(0, s.hp), 1)} / ${fmt(d.maxHp, 1)}</span>${bar(s.hp, d.maxHp)}</div>
      <div class="row muted">regenerating, retrying ${s.retry} at full hp</div>`;
  } else {
    pane.innerHTML = '<div class="row muted">idle</div>';
  }
  $('#btn-stop').disabled = !f && !s.retry;
  $('#auto').checked = s.repeat;

  // without rush: its decaying aspd would rebuild the skills panel every
  // frame during a fight (buttons couldn't be clicked)
  renderSkills(s.fight ? G.derived(s) : d);
  renderNew();
  renderShop();
  renderEssence();

  const lt = s.log.length ? s.log[s.log.length - 1].t : 0;
  const logKey = `${s.log.length}:${lt}`;
  if (logKey !== lastLogKey) {
    lastLogKey = logKey;
    $('#log').innerHTML = s.log
      .slice(-80)
      .reverse()
      .map((l) => `<div class="${l.kind}"><span class="muted">${time(l.t)}</span> ${l.msg}</div>`)
      .join('');
  }
}

// ---------- input ----------
// The repeat checkbox is a saved setting; only the player changes it.
$('#targets').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'stop') { stop(); return; }
  const id = btn.closest('tr').dataset.id;
  if (btn.dataset.act === 'unlock') {
    if (G.unlockEnemy(s, id)) { G.save(s); render(); }
    return;
  }
  if (G.startFight(s, id)) {
    render();
  }
});

// Ends the current fight, or cancels the pending retry while regenerating.
function stop() {
  if (s.fight) G.log(s, `${s.fight.enemyId} aborted`, 'muted');
  else if (s.retry) G.log(s, `${s.retry} retry cancelled`, 'muted');
  G.stopFight(s);
  render();
}

$('#auto').addEventListener('change', (ev) => {
  s.repeat = ev.target.checked;
});

$('#btn-stop').addEventListener('click', stop);

$('#skills').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'equip') { G.equip(s, btn.dataset.id); G.seeSkill(s, btn.dataset.id); }
  if (btn.dataset.act === 'unequip') G.unequip(s, Number(btn.dataset.i));
  if (btn.dataset.act === 'free-on') G.setFreeActive(s, btn.dataset.id, true);
  if (btn.dataset.act === 'free-off') G.setFreeActive(s, btn.dataset.id, false);
  if (btn.dataset.act === 'auto-on' || btn.dataset.act === 'auto-off') { G.setAuto(s, btn.dataset.id, btn.dataset.act === 'auto-on'); G.save(s); }
  if (btn.dataset.act === 'lo-save') { G.saveLoadout(s, Number(btn.dataset.i)); G.save(s); }
  if (btn.dataset.act === 'lo-clear') {
    if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'confirm'; setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'clear'; }, 3000); return; }
    G.clearLoadout(s, Number(btn.dataset.i)); G.save(s);
  }
  if (btn.dataset.act === 'lo-load') {
    const r = G.equipLoadout(s, Number(btn.dataset.i));
    if (r && r.skipped.length) G.log(s, `loadout L${Number(btn.dataset.i) + 1}: skipped ${r.skipped.join(', ')} (not available)`, 'warn');
    G.save(s);
  }
  render();
});

// Prestige button: "prestige +N" (N = different bosses defeated this
// prestige). Always allowed. Two clicks, like reset.
function renderPrestige() {
  const b = $('#btn-prestige');
  const bosses = G.prestigeBosses(s);
  const gains = ENEMIES.map((e) => G.limitGain(s, e));
  const up = gains.filter((g) => g > 0).reduce((a, g) => a + g, 0);
  const down = gains.filter((g) => g < 0).reduce((a, g) => a - g, 0);
  b.title = `resets every count except challenges; +1 point per boss defeated${bosses.length ? `: ${bosses.map((e) => `${e.id} ${e.name}`).join(', ')}` : ' (none yet)'}${G.growthOwned(s) ? `; max kills +${up}${down ? ` / -${down}` : ''} in total` : ''}`;
  if (!b.dataset.armed) {
    const label = `prestige +${bosses.length}`;
    if (b.textContent !== label) b.textContent = label;
  }
}

$('#btn-prestige').addEventListener('click', () => {
  const b = $('#btn-prestige');
  if (!b.dataset.armed) {
    b.dataset.armed = '1';
    b.textContent = 'confirm prestige';
    setTimeout(() => { delete b.dataset.armed; renderPrestige(); }, 3000);
    return;
  }
  delete b.dataset.armed;
  G.prestige(s);
  G.save(s);
  lastLogKey = lastSkillKey = lastShopKey = '';
  render();
});

// ---------- prestige shop ----------
let lastShopKey = '';
const effectText = (e) => `${G.STAT_LABEL[e.stat] || e.stat} +${e.kind === 'pct' ? `${exact(e.v * 100)}%` : exact(e.v)}`;
const shrinkText = () => `<span class="tip" tabindex="0" data-tip="${esc('Enemies whose max kills reached their cap start shrinking: each kill lowers max kills on the next prestige (up to -10% of them, down to 1), while the total attribute reward stays at its cap value, so each kill gives more.')}">kill limit shrinking</span>`;
function shopLines(x) {
  const out = (x.effects || []).map(effectText);
  const uk = x.unlockSkill && G.skillDef(x.unlockSkill);
  if (x.limitShrink) out.push(shrinkText());
  const ue = (x.unlockEnemies || []).map((id) => G.enemyDef(id)).filter(Boolean);
  if (ue.length) out.push(`<span class="tip" tabindex="0" data-tip="${esc(`New targets to fight: ${ue.map((e) => `${e.id} ${e.name} (tier ${e.tier || 0})`).join(', ')}.`)}">unlocks ${ue.map((e) => e.name).join(' and ')}</span>`);
  if (uk) out.push(`<span class="tip" tabindex="0" data-tip="${esc(`${uk.special ? 'Special (always active)' : 'Skill'}: ${describe(uk.levels[0], G.mergeLevels(uk.levels, 1), {}, G.derived(s)).join(', ') || uk.name}`)}">unlocks ${uk.id} ${uk.name}</span>`);
  if (x.slots) out.push(`skill slots +${x.slots}`);
  if (x.startKills) {
    const e = G.enemyDef(x.startKills.enemy);
    const name = e ? e.name : x.startKills.enemy;
    out.push(`<span class="tip" tabindex="0" data-tip="${esc(`Every prestige starts with ${x.startKills.n} ${name} kill${x.startKills.n === 1 ? '' : 's'} per level already done (never above its max kills), with the rewards and unlocks of those kills. Applies from the next prestige.`)}">start kills +${x.startKills.n}</span>`);
  }
  if (x.loadouts) out.push(`<span class="tip" tabindex="0" data-tip="${esc('Save the skills loaded now into a loadout and load them again with one click (loadouts section, above the slots). Skills that are not available are skipped. Kept through prestiges.')}">loadout slots +${x.loadouts}</span>`);
  if (x.autoEquip) out.push(`<span class="tip" tabindex="0" data-tip="${esc('Skills already unlocked when a prestige starts (challenge specials and head start kills) get an auto-equip toggle in the library: toggled skills are loaded into the slots at the start of every prestige, no more than the slots a prestige starts with.')}">auto-equip</span>`);
  if (x.limitGrowth) {
    const ranks = x.limitGrowth.map((r) => (r.endsWith('s') ? `${r}es` : `${r}s`)).join(', ');
    out.push(`<span class="tip" tabindex="0" data-tip="${esc(`Turns on max kills growth for ${ranks}: each kill raises the enemy's max kills on the next prestige (up to +10% of them), which raises its total attribute reward, until the cap (40x the base max kills, 4x the total attribute reward), where they stay (unless kill limit shrinking is owned). Kills past the base max kills give less and less. Applies to kills from now on.`)}">${ranks} max kills growth</span>`);
  }
  for (const [rank, n] of Object.entries(x.minKills || {})) out.push(`<span class="tip" tabindex="0" data-tip="${esc(`Every ${rank} enemy gets at least ${n} max kills, right away (more total attribute reward, and its kill ${n} unlocks become reachable). Enemies already past the cap keep shrinking.`)}">${rank} max kills ${n}</span>`);
  if (x.free) out.push(`<span class="tip" tabindex="0" data-tip="${esc(`On every prestige, ${x.free === 1 ? 'one skill' : `${x.free} skills`} chosen at random from the skills unlocked in the prestige that ended is free in the next one: level 1 without unlocking it (higher levels need their usual unlocks), active without using a skill slot, and can be unloaded.${(x.freeExclude || []).length ? ` Never picks ${x.freeExclude.map((id) => G.skillDef(id)?.name || id).join(', ')}.` : ''} Applies from the next prestige.`)}">free skill +${x.free}</span>`);
  return out.join(', ');
}
function renderShop() {
  const items = G.visibleShop(s);
  const key = JSON.stringify([s.prestige.points, s.prestige.shop, s.revealed, s.seenShop, s.prestige.count]);
  if (key === lastShopKey) return;
  lastShopKey = key;
  $('#shop-points').textContent = `${s.prestige.points} pt${s.prestige.points === 1 ? '' : 's'}`;
  $('#shop-items tbody').innerHTML = items.map((x, i) => {
    // generated enemy head starts (H..) come last, under their own heading
    const head = x.generated && !items[i - 1]?.generated ? '<tr class="shop-group"><td colspan="4">enemy head starts · 1 kill at the start of every prestige</td></tr>' : '';
    const lv = G.shopLevel(s, x.id);
    const cost = G.shopCost(s, x.id);
    const btn = cost === null
      ? '<span class="muted">max</span>'
      : `<button data-act="buy" data-id="${x.id}" ${G.canBuy(s, x.id) ? '' : 'disabled'}>${cost} pt</button>${G.shopMissing(s, x.id) ? `<div class="muted">needs ${G.shopMissing(s, x.id)}</div>` : ''}`;
    const nw = G.isShopNew(s, x.id);
    return `${head}<tr${lv ? '' : ' class="muted"'}${nw ? ` data-pnew="${x.id}"` : ''}><td>${x.id}${nw ? ' <span class="badge" title="new">•</span>' : ''}</td><td>${x.name}<div class="muted">lv ${lv}${x.max > 0 ? `/${x.max}` : ''}</div></td><td>${shopLines(x)}<span class="muted">/lv</span></td><td>${btn}</td></tr>`;
  }).join('');
}

// Prestige shop lock (opens after the first prestige) and new-item notices:
// a count on the tab (desktop and phone) and a dot on each new row. Leaving
// the tab, or hovering a row on desktop, marks them seen.
function renderShopLock() {
  const off = !G.shopUnlocked(s);
  const tab = $('#stabs [data-stab=prestige]');
  if (tab.hidden !== off) {
    tab.hidden = off;
    $('#shop').hidden = off;
    $('#mtabs [data-mtab=shop]').hidden = off;
    if (off && document.body.dataset.stab === 'prestige') setStab('skills');
    if (off && document.body.dataset.mtab === 'shop') setMtab('run');
  }
  const n = G.shopNew(s).length;
  for (const sel of ['#p-new', '#m-pnew']) {
    const el = $(sel);
    el.hidden = !n;
    if (n && el.textContent !== String(n)) el.textContent = String(n);
  }
}
$('#shop').addEventListener('mouseover', (ev) => {
  const tr = ev.target.closest('tr[data-pnew]');
  if (tr && !narrow() && G.seeShop(s, tr.dataset.pnew)) render();
});

$('#shop').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act=buy]');
  if (!btn) return;
  if (G.buy(s, btn.dataset.id)) {
    G.save(s);
    lastSkillKey = '';
    render();
  }
});

// ---------- essence shop ----------
// Locked (hidden: totals row, side tab, shop) until the first tier 2 boss kill
// (ESSENCE.unlockTier).
function renderEssenceLock() {
  const off = !G.essenceOn(s);
  if ($('#essence').hidden !== off) {
    $('#essence').hidden = off;
    $('#stabs [data-stab=essence]').hidden = off;
    if (off && document.body.dataset.stab === 'essence') setStab('skills');
  }
}
// Rows are rebuilt when levels change; costs' buttons and the essence count
// update in place (essence changes every kill, buttons stay clickable).
let lastEssKey = '';
function renderEssence() {
  const pts = Math.floor(s.essence.points);
  const pt = `${pts} essence`;
  if ($('#ess-points').textContent !== pt) $('#ess-points').textContent = pt;
  const key = JSON.stringify([s.essence.shop, s.prestige.shop]);
  if (key !== lastEssKey) {
    lastEssKey = key;
    $('#ess-items tbody').innerHTML = G.visibleEssence(s).map((x) => {
      const lv = G.essenceLevel(s, x.id);
      const cost = G.essenceCost(s, x.id);
      const per = (x.effects || []).map(effectText);
      if (x.limitGrowth) per.push(`<span class="tip" tabindex="0" data-tip="${esc(`Turns on max kills growth for ${x.limitGrowth.map((r) => (r.endsWith('s') ? `${r}es` : `${r}s`)).join(', ')}: each kill raises the enemy's max kills on the next prestige (up to +10% of them), which raises its total attribute reward, until the cap (40x the base max kills, 4x the total attribute reward), where they stay (unless kill limit shrinking is owned). Kills past the base max kills give less and less.`)}">${x.limitGrowth.map((r) => (r.endsWith('s') ? `${r}es` : `${r}s`)).join(', ')} max kills growth</span>`);
      if (x.limitShrink) per.push(shrinkText());
      if (x.loadouts) per.push(`<span class="tip" tabindex="0" data-tip="${esc('Save the skills loaded now into a loadout and load them again with one click (loadouts section, above the slots). Skills that are not available are skipped. Kept through prestiges.')}">loadout slots +${x.loadouts}</span>`);
      const miss = G.essenceMissing(s, x.id);
      const k = x.unlockSkill && G.skillDef(x.unlockSkill);
      if (k) per.push(`<span class="tip" tabindex="0" data-tip="${esc(`${k.special ? 'Special (always active)' : 'Skill'}: ${describe(k.levels[0], G.mergeLevels(k.levels, 1), {}, G.derived(s)).join(', ') || k.name}`)}">unlocks ${k.id} ${k.name}</span>`);
      const now = lv && (x.effects || []).length ? (x.effects || []).map((e) => effectText({ ...e, v: e.v * lv })).join(', ') : '';
      const btn = cost === null ? '<span class="muted">max</span>' : `<button data-act="ess-buy" data-id="${x.id}">${cost}</button>${miss ? `<div class="muted">needs ${miss}</div>` : ''}`;
      return `<tr data-id="${x.id}"${lv ? '' : ' class="muted"'}><td>${x.id}</td><td>${x.name}<div class="muted">lv ${lv}${x.max > 0 ? `/${x.max}` : ''}</div></td><td>${per.join(', ')}${x.max === 1 ? '' : '<span class="muted">/lv</span>'}${now ? `<div class="muted">now ${now}</div>` : ''}</td><td>${btn}</td></tr>`;
    }).join('');
  }
  for (const b of document.querySelectorAll('#ess-items button[data-act=ess-buy]')) {
    const off = !G.canBuyEssence(s, b.dataset.id);
    if (b.disabled !== off) b.disabled = off;
  }
}
$('#essence').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act=ess-buy]');
  if (!btn) return;
  if (G.buyEssence(s, btn.dataset.id)) {
    G.save(s);
    lastSkillKey = '';
    render();
  }
});

$('#btn-reset').addEventListener('click', () => {
  const b = $('#btn-reset');
  if (!b.dataset.armed) {
    b.dataset.armed = '1';
    b.textContent = 'confirm reset';
    setTimeout(() => { delete b.dataset.armed; b.textContent = 'reset'; }, 3000);
    return;
  }
  s = G.reset();
  delete b.dataset.armed;
  b.textContent = 'reset';
  lastLogKey = lastSkillKey = lastShopKey = lastEssKey = '';
  render();
});

// ---------- side panel tabs (desktop) ----------
// Skills, prestige shop and essence shop share one column, one at a time.
// (Phones use the section tabs below instead.)
const STAB_KEY = key('isfw.stab');
function setStab(t) {
  // leaving the prestige shop: its new items have been seen
  if (document.body.dataset.stab === 'prestige' && t !== 'prestige' && G.seeShop(s)) G.save(s);
  document.body.dataset.stab = t;
  for (const b of document.querySelectorAll('#stabs [data-stab]')) b.classList.toggle('on', b.dataset.stab === t);
  try { localStorage.setItem(STAB_KEY, t); } catch {}
  closePopup();
}
$('#stabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-stab]');
  if (b) setStab(b.dataset.stab);
});
let stab = 'skills';
try { stab = localStorage.getItem(STAB_KEY) || 'skills'; } catch {}
setStab(document.querySelector(`#stabs [data-stab="${stab}"]`) ? stab : 'skills');

// ---------- phone section tabs ----------
// Only visible on narrow screens (css): one section of the monitor at a time.
const MTAB_KEY = key('isfw.mtab');
function setMtab(t) {
  // leaving the skills tab: its new skills have been seen
  if (document.body.dataset.mtab === 'skills' && t !== 'skills') G.seeAllSkills(s);
  if (document.body.dataset.mtab === 'shop' && t !== 'shop' && G.seeShop(s)) G.save(s);
  document.body.dataset.mtab = t;
  for (const b of document.querySelectorAll('#mtabs [data-mtab]')) b.classList.toggle('on', b.dataset.mtab === t);
  try { localStorage.setItem(MTAB_KEY, t); } catch {}
  closePopup();
}
$('#mtabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-mtab]');
  if (b) { setMtab(b.dataset.mtab); window.scrollTo(0, 0); }
});
let mtab = 'run';
try { mtab = localStorage.getItem(MTAB_KEY) || 'run'; } catch {}
setMtab(document.querySelector(`#mtabs [data-mtab="${mtab}"]`) ? mtab : 'run');

// ---------- loop ----------
const TICK = 50;          // ms between simulation updates
const SUBSTEP = 0.05;     // max seconds simulated per sub-step
const MAX_CATCHUP = 3600; // cap seconds simulated after the tab was asleep
let last = performance.now();
let saveTimer = 0;

// Dev time speed (dev/run): multiplies the simulated time. A dev-only
// browser setting, never in the save, ignored by the playable version.
// Catch-up after the tab was asleep (over a second) runs at normal speed.
const SPEED_KEY = key('isfw.dev.speed');
let devSpeed = 1;
try { devSpeed = SITE.mode === 'play' ? 1 : Math.max(1, Number(localStorage.getItem(SPEED_KEY)) || 1); } catch {}
function setDevSpeed(v) {
  devSpeed = SITE.mode === 'play' ? 1 : Math.max(1, Number(v) || 1);
  try { if (devSpeed === 1) localStorage.removeItem(SPEED_KEY); else localStorage.setItem(SPEED_KEY, String(devSpeed)); } catch {}
  renderSpeedTag();
}
function renderSpeedTag() {
  const t = $('#speed-tag');
  t.hidden = devSpeed === 1;
  t.textContent = `×${devSpeed} speed\u00a0\u00a0`;
}

function tick() {
  const now = performance.now();
  const real = (now - last) / 1000;
  let dt = real > 1 ? Math.min(real, MAX_CATCHUP) : real * devSpeed;
  last = now;
  while (dt > 0) {
    const d = Math.min(dt, SUBSTEP);
    G.step(s, d);
    dt -= d;
  }
  saveTimer += TICK;
  if (saveTimer >= 2000) {
    saveTimer = 0;
    G.save(s);
  }
  render();
}

// ---------- views (top band nav) ----------
// The playable version (SITE.mode 'play') has no dev pages at all.
const PLAY = SITE.mode === 'play';
const VIEWS = PLAY ? { monitor: '#view-monitor' } : { monitor: '#view-monitor', 'dev/enemies': '#view-dev-enemies', 'dev/skills': '#view-dev-skills', 'dev/shop': '#view-dev-shop', 'dev/tests': '#view-dev-tests', 'dev/run': '#view-dev-run' };
// Dev pages (dev.js and js/dev/*): loaded in the background once the monitor
// runs, and never in the playable version. Until then a dev view shows
// #view-dev-loading.
let dev = null;
if (PLAY) {
  for (const a of document.querySelectorAll('header nav a')) if (a.dataset.view !== 'monitor') a.remove();
}
if (SITE.mode === 'dev') {
  $('#version').textContent += ' · dev';
}
function showView() {
  let v = location.hash.slice(1);
  if (v === 'dev') v = 'dev/enemies';
  if (!VIEWS[v]) v = 'monitor';
  if (PLAY && location.hash && location.hash !== '#monitor') history.replaceState(null, '', '#monitor');
  const waiting = !PLAY && !dev && v.startsWith('dev/');
  for (const [name, sel] of Object.entries(VIEWS)) $(sel).hidden = waiting || name !== v;
  if (!PLAY) $('#view-dev-loading').hidden = !waiting;
  for (const a of document.querySelectorAll('header nav a')) a.classList.toggle('on', a.dataset.view === v);
  document.title = `isfw / ${v}`;
  if (dev) dev.showDev(v.startsWith('dev/') ? v : null);
}
$('#draft-tag').hidden = !USING_DRAFT;
renderSpeedTag();
window.addEventListener('hashchange', showView);
showView();

buildTargets();
if (!s.log.length) G.log(s, 'session initialised', 'muted');
render();
setInterval(tick, TICK);
if (!PLAY) {
  import('./dev.js').then((m) => {
    m.initDev({ getState: () => s, save: () => G.save(s), getSpeed: () => devSpeed, setSpeed: setDevSpeed });
    dev = m;
    showView();
  }).catch((err) => {
    $('#dev-loading-msg').textContent = `dev pages failed to load: ${err.message} (reload to retry)`;
  });
}
window.addEventListener('beforeunload', () => G.save(s));
// Expose for debugging in the console.
window.isfw = { get state() { return s; }, G };
