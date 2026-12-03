// dev/tests: player emulations against an enemy (js/tests.js), run with the
// game's own fight rules (game.js runTest).
//
// A test: equipped skills + kills (the emulated player) vs one enemy, with
// the time the fight is expected to take (target). Tests run when the dev
// clicks "run" / "run all", and once automatically whenever the dev page
// sees a new patch (a new game version or new committed data) they have
// not run on yet. Results stay in this browser.
import { dataHash } from '../data.js';
import { key } from '../site.js';
import * as G from '../game.js';
import { store, persist, statusText, committed, GAME_FILES, onChange } from './store.js';
import {
  esc, fmt, num, nextId, open, saveOpen, renameOpen,
  numInput, textInput, select, btn, xBtn, readInput, confirmed, wire,
} from './ui.js';

const $ = (sel) => document.querySelector(sel);
const T = () => store.tests;
const E = () => store.enemies;
const K = () => store.skills;

// A win within this share of the target time passes.
export const TOLERANCE = 0.1;

// ---------- patch ----------
// Patch mark: game version + short hash of the game data, e.g. "v1.64 · 3fa2".
const version = () => ($('#version')?.textContent || '').split(' ')[0] || 'v?';
const gameData = (src) => Object.fromEntries(GAME_FILES.map((n) => [n, src(n)]));
const patchOf = (data) => `${version()} · ${dataHash(GAME_FILES.map((n) => data[n])).slice(0, 4)}`;
const committedData = () => gameData(committed);
const currentData = () => gameData((n) => store[n]);
export const committedPatch = () => patchOf(committedData());
const hasEdits = () => patchOf(currentData()) !== committedPatch();

// ---------- results (this browser only) ----------
const RESULTS_KEY = key('isfw.dev.tests.results.v1');
const results = (() => {
  try { return { lastAuto: null, byId: {}, ...JSON.parse(localStorage.getItem(RESULTS_KEY)) }; } catch { return { lastAuto: null, byId: {} }; }
})();
const saveResults = () => { try { localStorage.setItem(RESULTS_KEY, JSON.stringify(results)); } catch {} };

// pass: win within TOLERANCE of the target; slow / fast: win outside it;
// fail: loss, timeout or error.
function verdict(r) {
  if (!r || r.error || r.outcome !== 'win') return 'fail';
  if (!(r.target > 0)) return 'pass';
  const off = r.time / r.target - 1;
  return Math.abs(off) <= TOLERANCE ? 'pass' : off > 0 ? 'slow' : 'fast';
}
const VERDICT = { pass: ['ok', '✓'], slow: ['warn', 'slow'], fast: ['warn', 'fast'], fail: ['err', '✗'] };

// ---------- running ----------
const running = new Set();
let queue = 0;
let busyText = '';

function runOne(t, data, patch, draft) {
  const content = { enemies: data.enemies, skills: data.skills, power: data.power };
  let r;
  try {
    r = G.withContent(content, () => G.runTest(t, { maxTime: Math.max(600, (t.target || 0) * 5) }));
  } catch (err) {
    r = { error: err.message };
  }
  results.byId[t.id] = { ...r, target: t.target, patch, draft, at: new Date().toISOString() };
  saveResults();
}

// Runs tests one by one (the page stays responsive between them).
async function runTests(list, { data = currentData(), auto = false } = {}) {
  const patch = patchOf(data);
  const draft = !auto && hasEdits();
  list = list.filter((t) => !running.has(t.id));
  for (const t of list) running.add(t.id);
  queue += list.length;
  let done = 0;
  for (const t of list) {
    busyText = `${auto ? 'new patch: running all tests' : 'running'} ${++done}/${list.length}…`;
    renderTests();
    await new Promise((res) => setTimeout(res, 0));
    runOne(t, data, patch, draft);
    running.delete(t.id);
    queue--;
  }
  if (!queue) busyText = '';
  renderTests();
}

// Once per patch: run every test on the committed data.
let autoBusy = false;
export async function autoRun() {
  const patch = committedPatch();
  if (autoBusy || results.lastAuto === patch) return;
  autoBusy = true;
  results.lastAuto = patch;
  saveResults();
  if (T().length) await runTests([...T()], { data: committedData(), auto: true });
  autoBusy = false;
}

// ---------- validation ----------
// Skill levels the test's kills give (with the current data).
function levelsFor(t) {
  return G.withContent({ enemies: E(), skills: K(), power: store.power }, () => {
    const s = G.newState();
    for (const [id, n] of Object.entries(t.kills || {})) s.kills[id] = Math.max(0, Math.floor(n || 0));
    const out = {};
    for (const id of t.slots || []) out[id] = G.skillDef(id) ? G.skillLevel(s, id) : 0;
    out._specials = G.specials().filter((k) => G.skillLevel(s, k.id) > 0).map((k) => `${k.id} ${k.name}`);
    return out;
  });
}

function problems() {
  const per = new Map(T().map((t) => [t, []]));
  const ids = T().map((t) => t.id);
  const enemyIds = new Set(E().map((e) => e.id));
  const skillIds = new Set(K().map((k) => k.id));
  for (const t of T()) {
    const p = per.get(t);
    if (!t.id) p.push('missing id');
    else if (ids.filter((y) => y === t.id).length > 1) p.push(`id ${t.id} is used more than once`);
    if (!enemyIds.has(t.enemy)) p.push(`unknown enemy ${t.enemy || '(none)'}`);
    if (!(t.target > 0)) p.push('set a target time');
    for (const id of t.slots || []) if (!skillIds.has(id)) p.push(`unknown skill ${id || '(none)'}`);
    for (const id of Object.keys(t.kills || {})) if (!enemyIds.has(id)) p.push(`kills: unknown enemy ${id}`);
    if (new Set(t.slots || []).size !== (t.slots || []).length) p.push('a skill is equipped twice');
    const lv = levelsFor(t);
    for (const id of t.slots || []) if (skillIds.has(id) && !lv[id]) p.push(`${id} is not learned with these kills (lv 0: inactive)`);
  }
  return per;
}

// ---------- rendering ----------
const enemyName = (id) => { const e = E().find((x) => x.id === id); return e ? `${e.id} ${e.name}` : `${id || '(none)'} (unknown)`; };
const secs = (v) => `${fmt(v, v < 10 ? 2 : 1)}s`;
const pctOff = (r) => (r.target > 0 ? `${r.time >= r.target ? '+' : '−'}${num(Math.abs(r.time / r.target - 1) * 100)}%` : '');

function resultShort(t) {
  if (running.has(t.id)) return '<span class="muted">running…</span>';
  const r = results.byId[t.id];
  if (!r) return '<span class="muted">not run</span>';
  const [cls, mark] = VERDICT[verdict(r)];
  const old = r.patch !== committedPatch() || r.draft ? ' <span class="muted">(older run)</span>' : '';
  if (r.error) return `<span class="${cls}">${mark} error</span>${old}`;
  if (r.outcome !== 'win') return `<span class="${cls}">${mark} ${r.outcome} at ${secs(r.time)}</span>${old}`;
  return `<span class="${cls}">${mark} ${secs(r.time)}${r.target > 0 ? ` (${pctOff(r)})` : ''}</span>${old}`;
}

function resultBlock(t) {
  const r = results.byId[t.id];
  if (!r) return '<div class="calc">not run yet</div>';
  const when = new Date(r.at).toLocaleString();
  const patch = `patch ${esc(r.patch)}${r.draft ? ' + uncommitted edits' : ''}${r.patch === committedPatch() && !r.draft ? ' (current)' : ' <span class="warn">(not the current patch)</span>'}`;
  if (r.error) return `<div class="err">error: ${esc(r.error)}</div><div class="calc">${patch} · ${esc(when)}</div>`;
  const [cls] = VERDICT[verdict(r)];
  const head = r.outcome === 'win'
    ? `won in ${secs(r.time)} · target ${r.target > 0 ? `${secs(r.target)} (${pctOff(r)}; pass within ±${num(TOLERANCE * 100)}%)` : 'not set'}`
    : r.outcome === 'loss' ? `lost after ${secs(r.time)} · enemy hp left ${num(r.enemyHp)}/${num(r.enemyMaxHp)}`
      : `no winner after ${secs(r.time)} (time limit) · enemy hp left ${num(r.enemyHp)}/${num(r.enemyMaxHp)}`;
  const lv = Object.entries(r.levels || {}).map(([id, l]) => `${id} lv${l}`).join(', ');
  return `<div class="${cls}">${head}</div>
    <div class="calc">player hp left ${num(r.hp)}/${num(r.maxHp)}${lv ? ` · ${lv}` : ''} · ${patch} · ${esc(when)}</div>`;
}

function slotRows(t, i, lv) {
  const opts = K().filter((k) => !k.special).map((k) => [k.id, `${k.id} ${k.name}`]);
  const rows = (t.slots || []).map((id, j) => {
    const o = opts.some(([v]) => v === id) ? opts : opts.concat([[id, `${id || '(none)'} (unknown)`]]);
    return `<tr><td>${select(`data-i="${i}" data-p="slots.${j}" data-t="text"`, o, id)}</td>
      <td>${lv[id] ? `<span class="muted">lv${lv[id]}</span>` : '<span class="warn">lv 0 · inactive</span>'}</td>
      <td>${xBtn('slot-del', `data-i="${i}" data-j="${j}"`)}</td></tr>`;
  }).join('');
  const left = opts.filter(([v]) => !(t.slots || []).includes(v));
  return `${rows ? `<table class="dev-table">${rows}</table>` : '<div class="muted">none</div>'}
    ${left.length ? `<div class="addrow">${select(`data-act="slot-add" data-i="${i}"`, [['', '+ skill'], ...left], '')}</div>` : ''}
    ${lv._specials.length ? `<div class="calc">also active (specials learned from these kills): ${esc(lv._specials.join(', '))}</div>` : ''}`;
}

function killRows(t, i) {
  const all = E().map((e) => [e.id, `${e.id} ${e.name}`]);
  const kills = Object.entries(t.kills || {});
  const rows = kills.map(([id, n]) => {
    const e = E().find((x) => x.id === id);
    const o = e ? all.filter(([v]) => v === id || !(v in t.kills)) : all.filter(([v]) => !(v in t.kills)).concat([[id, `${id} (unknown)`]]);
    return `<tr><td>${select(`data-i="${i}" data-p="kills" data-t="kill-enemy" data-enemy="${esc(id)}"`, o, id)}</td>
      <td>${numInput(i, `kills.${id}`, n, { int: true, cls: 'w-v' })}${e ? ` <span class="muted">/ ${num(e.limit)} max</span>` : ''}</td>
      <td>${xBtn('kill-del', `data-i="${i}" data-enemy="${esc(id)}"`)}</td></tr>`;
  }).join('');
  const left = all.filter(([v]) => !(v in (t.kills || {})));
  return `${rows ? `<table class="dev-table">${rows}</table>` : '<div class="muted">none (a fresh player)</div>'}
    <div class="addrow">${left.length ? select(`data-act="kill-add" data-i="${i}"`, [['', '+ enemy'], ...left], '') : ''}
      ${btn('all enemies listed before the target, at max kills', 'kill-fill', `data-i="${i}"`, 'quiet')}</div>`;
}

function testBlock(t, i, warns, first, last) {
  const key = `ts:${t.id}`;
  const lv = levelsFor(t);
  const skills = (t.slots || []).join(', ') || 'no skills';
  return `<details class="en" data-key="${esc(key)}"${open.has(key) ? ' open' : ''} data-item="${esc(t.id)}">
    <summary>${esc(t.id)} ${esc(t.name)} <span class="muted">· vs ${esc(enemyName(t.enemy))} · ${esc(skills)} · target ${t.target > 0 ? secs(t.target) : '—'} ·</span> ${resultShort(t)}${warns.length ? ` <span class="warn">· ${warns.length} issue${warns.length > 1 ? 's' : ''}</span>` : ''}</summary>
    <div class="body">
      <div class="ident">
        <label>id</label>${textInput(i, 'id', t.id, 'w-id')}
        <label>name</label>${textInput(i, 'name', t.name, 'w-name')}
        <span class="spacer"></span>
        <button data-run="${esc(t.id)}" ${running.has(t.id) ? 'disabled' : ''}>${running.has(t.id) ? 'running…' : 'run'}</button>
        ${btn('↑', 'ts-up', `data-i="${i}" ${first ? 'disabled' : ''}`, 'quiet')}
        ${btn('↓', 'ts-down', `data-i="${i}" ${last ? 'disabled' : ''}`, 'quiet')}
        ${btn('duplicate', 'ts-dup', `data-i="${i}"`, 'quiet')}
        ${btn('delete', 'ts-del', `data-i="${i}"`, 'quiet')}
      </div>
      ${warns.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
      <table class="dev-table">
        <tr><td class="lbl">enemy</td><td>${select(`data-i="${i}" data-p="enemy" data-t="text"`, E().map((e) => [e.id, `${e.id} ${e.name}`]).concat(E().some((e) => e.id === t.enemy) ? [] : [[t.enemy, enemyName(t.enemy)]]), t.enemy)}</td></tr>
        <tr><td class="lbl">target time (s)</td><td>${numInput(i, 'target', t.target)} <span class="muted">how long the fight should take</span></td></tr>
      </table>
      <div class="act"><div class="ident"><b>last result</b></div>${resultBlock(t)}</div>
      <div class="act"><div class="ident"><b>equipped skills</b> <span class="muted">(levels from the kills below)</span></div>${slotRows(t, i, lv)}</div>
      <div class="act"><div class="ident"><b>enemies defeated</b></div>${killRows(t, i)}</div>
    </div>
  </details>`;
}

export function renderTests() {
  if (!$('#dt-list')) return;
  const per = problems();
  $('#dt-list').innerHTML = T().length
    ? T().map((t, i) => testBlock(t, i, per.get(t), i === 0, i === T().length - 1)).join('')
    : '<div class="muted">no tests yet · "+ test" adds one</div>';
  $('#dt-count').textContent = `(${T().length})`;
  // overall: counts of the latest results
  const counts = { pass: 0, slow: 0, fast: 0, fail: 0, none: 0 };
  for (const t of T()) { const r = results.byId[t.id]; counts[r ? verdict(r) : 'none']++; }
  const parts = [];
  if (counts.pass) parts.push(`<span class="ok">${counts.pass} pass</span>`);
  if (counts.slow + counts.fast) parts.push(`<span class="warn">${counts.slow + counts.fast} off target</span>`);
  if (counts.fail) parts.push(`<span class="err">${counts.fail} fail</span>`);
  if (counts.none) parts.push(`<span class="muted">${counts.none} not run</span>`);
  $('#dt-summary').innerHTML = `${parts.join(' · ')}${busyText ? ` · ${esc(busyText)}` : ''}`;
  $('#dt-run-all').disabled = !T().length || queue > 0;
  renderStatus();
}

function renderStatus() {
  const edits = hasEdits() ? ' · <span class="warn">your uncommitted enemy / skill / power edits: "run" uses them</span>' : '';
  $('#dt-status').innerHTML = `${statusText('tests')}<br>current patch <b>${esc(committedPatch())}</b>${edits} · all tests run once on each new patch (new version or committed data); otherwise only when you click run`;
  if (msgUntil < Date.now()) $('#dt-msg').textContent = '';
}
let msgUntil = 0;
function flash(text) {
  $('#dt-msg').textContent = text;
  msgUntil = Date.now() + 5000;
  setTimeout(renderStatus, 5100);
}

// ---------- editing ----------
function onInput(el) {
  const t = T()[Number(el.dataset.i)];
  const path = el.dataset.p;
  if (el.dataset.t === 'kill-enemy') {
    // rename the key, keeping the order
    const old = el.dataset.enemy;
    t.kills = Object.fromEntries(Object.entries(t.kills).map(([k, v]) => [k === old ? el.value : k, v]));
  } else if (path === 'id') {
    const old = t.id;
    t.id = el.value.trim();
    renameOpen(`ts:${old}`, `ts:${t.id}`);
    if (results.byId[old]) { results.byId[t.id] = results.byId[old]; delete results.byId[old]; saveResults(); }
  } else {
    readInput(t, el);
  }
  persist('tests');
}

function onAction(el) {
  const act = el.dataset.act;
  const i = Number(el.dataset.i);
  const t = T()[i];
  switch (act) {
    case 'slot-add': if (!el.value) return; (t.slots ??= []).push(el.value); break;
    case 'slot-del': t.slots.splice(Number(el.dataset.j), 1); break;
    case 'kill-add': if (!el.value) return; (t.kills ??= {})[el.value] = E().find((e) => e.id === el.value)?.limit || 1; break;
    case 'kill-del': delete t.kills[el.dataset.enemy]; break;
    case 'kill-fill': {
      // every enemy listed before the target (dev/enemies order; in
      // development ones and challenges left out) at its max kills
      const at = E().findIndex((e) => e.id === t.enemy);
      if (at < 0) { flash('pick the enemy first'); return; }
      t.kills ??= {};
      for (const e of E().slice(0, at)) if (!G.inDev(e) && G.rankOf(e) !== 'challenge') t.kills[e.id] = e.limit;
      break;
    }
    case 'ts-up': if (i > 0) [T()[i - 1], T()[i]] = [T()[i], T()[i - 1]]; break;
    case 'ts-down': if (i < T().length - 1) [T()[i + 1], T()[i]] = [T()[i], T()[i + 1]]; break;
    case 'ts-dup': {
      const c = structuredClone(t);
      c.id = nextId(T(), 'T', 3);
      c.name = `${t.name} copy`;
      T().splice(i + 1, 0, c);
      open.add(`ts:${c.id}`);
      saveOpen();
      break;
    }
    case 'ts-del':
      if (!confirmed(el, 'click again to delete')) return;
      T().splice(i, 1);
      delete results.byId[t.id];
      saveResults();
      break;
    default: return;
  }
  persist('tests');
  renderTests();
}

function newTest() {
  const e = E().find((x) => !G.inDev(x) && G.rankOf(x) === 'common') || E()[0];
  const t = { id: nextId(T(), 'T', 3), name: 'new test', enemy: e?.id || '', target: 10, slots: ['S01'], kills: {} };
  T().push(t);
  open.add(`ts:${t.id}`);
  saveOpen();
  persist('tests');
  renderTests();
  document.querySelector(`#dt-list details[data-item="${CSS.escape(t.id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

export function initTests() {
  wire($('#dt-list'), { input: onInput, action: onAction, rerender: renderTests, status: renderStatus });
  // run buttons are not edits: they work in the read-only copy too
  $('#dt-list').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-run]');
    if (!b) return;
    ev.preventDefault();
    const t = T().find((x) => x.id === b.dataset.run);
    if (t) runTests([t]);
  });
  $('#dt-new').addEventListener('click', newTest);
  $('#dt-run-all').addEventListener('click', () => runTests([...T()]));
  const setAll = (on) => {
    for (const t of T()) on ? open.add(`ts:${t.id}`) : open.delete(`ts:${t.id}`);
    saveOpen();
    renderTests();
  };
  $('#dt-expand').addEventListener('click', () => setAll(true));
  $('#dt-collapse').addEventListener('click', () => setAll(false));
  // a commit from any dev page makes a new patch
  onChange(() => autoRun());
}
