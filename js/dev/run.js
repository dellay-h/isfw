// dev/run: edit the current run of this browser's game save directly – kills
// per enemy this run, their current max kills, the prestige points, the
// player's level, essence and the prestige / essence shop upgrades (bought or not), plus a dev
// time speed (kept in this browser, not in the save). Not
// tied to the data files, so it stays editable in the read-only dev version.
import * as G from '../game.js';
import { esc, num } from './ui.js';

const $ = (sel) => document.querySelector(sel);
let getState = () => null;
let save = () => {};
let getSpeed = () => 1;
let setSpeed = () => {};
const SPEEDS = [1, 2, 5, 10, 25, 50, 100, 250];
let visible = false;

// challenges first, then by tier, keeping the file order (like the monitor)
const tierKey = (e) => (G.rankOf(e) === 'challenge' ? -1 : e.tier || 0);
// the game's enemies (enemies in development are not in the game)
const enemies = () => G.gameEnemies().map((e, i) => [e, i])
  .sort((a, b) => tierKey(a[0]) - tierKey(b[0]) || a[1] - b[1]).map(([e]) => e);

const numIn = (attrs, v, extra = '') => `<input type="number" step="1" ${attrs} value="${esc(v)}" ${extra}>`;

export function renderRun() {
  const s = getState();
  if (!s) return;
  const rows = enemies().map((e) => {
    const st = G.limitState(s, e);
    const fixed = G.isFixed(e);
    const hidden = !G.enemyRevealed(s, e);
    const locked = !G.isUnlocked(s, e);
    const notes = [hidden ? 'hidden' : '', locked ? 'locked' : ''].filter(Boolean).join(', ');
    return `<tr data-id="${esc(e.id)}"${hidden ? ' class="muted"' : ''}>
      <td>${esc(e.id)}</td>
      <td class="num">${e.tier || 0}</td>
      <td>${esc(e.name)} <span class="muted">${G.rankOf(e)}${notes ? ` · ${notes}` : ''}</span></td>
      <td>${numIn(`data-run="kills" min="0" max="${st.lim}"`, s.kills[e.id] || 0)} <span class="muted">/ <span data-f="lim">${st.lim}</span></span></td>
      <td>${fixed ? `<span class="muted">${st.lim} (fixed)</span>` : numIn(`data-run="max" min="1" max="${st.cap}"`, st.lim)}</td>
      <td class="muted">${e.limit}${fixed ? '' : ` · cap ${st.cap}`}</td>
      <td>${fixed ? '' : `<label><input type="checkbox" data-run="shrink" ${s.prestige.capped[e.id] ? 'checked' : ''}> shrinking</label>`}</td>
    </tr>`;
  }).join('');
  const sp = getSpeed();
  $('#dr-speed').innerHTML = [...new Set([...SPEEDS, sp])].sort((a, b) => a - b)
    .map((v) => `<option value="${v}" ${v === sp ? 'selected' : ''}>×${v}</option>`).join('');
  $('#dr-points').value = s.prestige.points;
  $('#dr-essence').value = Math.floor(s.essence.points);
  $('#dr-essence-on').checked = G.essenceOn(s);
  $('#dr-level').value = s.level;
  $('#dr-xp').value = Math.floor(s.xp);
  $('#dr-xpnext').textContent = `/ ${G.xpToNext(s)}`;
  $('#dr-info').textContent = `prestige ${s.prestige.count}`;
  renderPower(s);
  $('#dr-list tbody').innerHTML = rows;
  // prestige shop: set any level, nothing spent or refunded
  $('#dr-shop tbody').innerHTML = G.shopItems().map((x) => `<tr data-shop="${esc(x.id)}">
      <td>${esc(x.id)}</td><td>${esc(x.name)}</td>
      <td>${numIn(`data-run="shop" min="0"${x.max > 0 ? ` max="${x.max}"` : ''}`, G.shopLevel(s, x.id))}${x.max > 0 ? ` <span class="muted">/ ${x.max}</span>` : ''}</td>
    </tr>`).join('');
  // essence shop: set any level (no max), nothing spent or refunded
  $('#dr-eshop tbody').innerHTML = G.essenceItems().map((x) => `<tr data-eshop="${esc(x.id)}">
      <td>${esc(x.id)}</td><td>${esc(x.name)}</td>
      <td>${numIn('data-run="eshop" min="0"', G.essenceLevel(s, x.id))}</td>
    </tr>`).join('');
}

// The player's power level (max hp x dps of the loaded skills, before any
// enemy's resistances).
function renderPower(s) {
  const p = G.playerPower(s);
  const html = `${num(p.power)} <span class="muted">= hp ${num(p.hp)} × dps ${num(p.dps)}${p.dps ? ` (${num(p.physical)} physical + ${num(p.magic)} magic, before the enemy's resistances)` : ' (no attack loaded)'}</span>`;
  const el = $('#dr-power');
  if (el.innerHTML !== html) el.innerHTML = html;
}

// Keep the numbers current while the game runs (fights add kills), without
// touching the field being typed in.
function refresh() {
  const s = getState();
  if (!visible || !s) return;
  const pts = $('#dr-points');
  if (document.activeElement !== pts && Number(pts.value) !== s.prestige.points) pts.value = s.prestige.points;
  for (const [sel, v] of [['#dr-level', s.level], ['#dr-xp', Math.floor(s.xp)], ['#dr-essence', Math.floor(s.essence.points)]]) {
    const el = $(sel);
    if (document.activeElement !== el && Number(el.value) !== v) el.value = v;
  }
  renderPower(s);
  const nx = `/ ${G.xpToNext(s)}`;
  if ($('#dr-xpnext').textContent !== nx) $('#dr-xpnext').textContent = nx;
  for (const tr of document.querySelectorAll('#dr-list tbody tr')) {
    const e = G.enemyDef(tr.dataset.id);
    if (!e) continue;
    const st = G.limitState(s, e);
    const k = tr.querySelector('[data-run=kills]');
    if (k && document.activeElement !== k && Number(k.value) !== (s.kills[e.id] || 0)) k.value = s.kills[e.id] || 0;
    if (k) k.max = st.lim;
    const lim = tr.querySelector('[data-f=lim]');
    if (lim && lim.textContent !== String(st.lim)) lim.textContent = st.lim;
  }
}

function onChange(ev) {
  const s = getState();
  const el = ev.target;
  if (!s) return;
  if (el.id === 'dr-speed') {
    setSpeed(Number(el.value));
    return;
  } else if (el.id === 'dr-points') {
    G.devSetPoints(s, el.value);
  } else if (el.id === 'dr-level') {
    G.devSetLevel(s, el.value);
  } else if (el.id === 'dr-xp') {
    G.devSetLevel(s, s.level, el.value);
  } else if (el.id === 'dr-essence') {
    G.devSetEssence(s, el.value);
  } else if (el.id === 'dr-essence-on') {
    G.devSetEssenceOn(s, el.checked);
  } else if (el.dataset.run === 'eshop') {
    G.devSetEssenceShop(s, el.closest('tr[data-eshop]').dataset.eshop, el.value);
  } else if (el.dataset.run === 'shop') {
    G.devSetShop(s, el.closest('tr[data-shop]').dataset.shop, el.value);
  } else {
    const tr = el.closest('tr[data-id]');
    if (!tr) return;
    const id = tr.dataset.id;
    if (el.dataset.run === 'kills') G.devSetKills(s, id, el.value);
    else if (el.dataset.run === 'max') G.devSetMaxKills(s, id, el.value);
    else if (el.dataset.run === 'shrink') G.devSetMaxKills(s, id, G.limitOf(s, G.enemyDef(id)), el.checked);
    else return;
  }
  save();
  renderRun();
}

export function showRun(on) {
  visible = on;
  if (on) renderRun();
}

export function initRun(opts = {}) {
  if (opts.getState) getState = opts.getState;
  if (opts.save) save = opts.save;
  if (opts.getSpeed) getSpeed = opts.getSpeed;
  if (opts.setSpeed) setSpeed = opts.setSpeed;
  $('#view-dev-run').addEventListener('change', onChange);
  setInterval(refresh, 500);
}
