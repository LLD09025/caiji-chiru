// 《菜鸡耻辱》主程序：界面、角色创建、联机、战斗循环
import {
  STATS, SKILLS, SKILL_MAP, ELEMENTS, BUDGET, STAT_MIN, STAT_MAX, MAX_ACTIVE, MAX_PASSIVE,
  HEROES, STATES, heroToChar, COUNTERS, countersOf,
  validateBuild, skillCost, statCost, suggestElement, compileCharacter,
} from '../shared/data.js';
import { createMatch, setInput as simSetInput, tick as simTick, snapshot as simSnapshot, isOver as simOver } from '../shared/sim.js';
import { processPhoto, makeSprites, simpleSprite } from './photo.js';
import { BattleRenderer } from './render.js';
import { sfx, unlockAudio } from './sfx.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmt = n => Math.round(n);

const VERSION = 'v3.0';
const QP = new URLSearchParams(location.search);
const SERVER = (() => {
  const fromUrl = QP.get('server');
  if (fromUrl) { try { localStorage.setItem('cc_server', fromUrl); } catch {} }
  const s = fromUrl || localStorage.getItem('cc_server') || location.origin;
  return String(s).replace(/\/+$/, '');
})();
const ON_SITE = /lld09025\.github\.io$/.test(location.hostname) || QP.get('back') === '1';
const SITE_HOME = QP.get('home') || 'https://lld09025.github.io/';
// 公网静态站（GitHub Pages 之类）没有游戏服务器：允许单人练习，联机要另填地址
const PUBLIC_SITE = (QP.get('server') || localStorage.getItem('cc_server'))
  ? false
  : /\.github\.io$/.test(location.hostname);

const myId = () => (S.local ? S.localId : S.id);

const S = {
  id: null, name: '', char: null, room: null, mode: 'fight',
  ws: null, snap: null, prevSnap: null, inGame: false, renderer: null,
  screen: 'home', photo: null, cardSel: null,
  hero: null,
  build: {
    name: '', element: 'fire', chaos: 35,
    stats: Object.fromEntries(STATS.map(s => [s.id, 5])),
    skills: [],
  },
  keys: {}, joy: { active: false, x: 0, y: 0 }, pendingSkills: [],
  local: null, localId: 'me', acc: 0,
};

// ---------------- 网络 ----------------
function connect() {
  const base = SERVER.replace(/^http/, 'ws');
  const ws = new WebSocket(`${base}/ws`);
  S.ws = ws;
  ws.onopen = () => {
    S.tries = 0;
    $('#btn-srv')?.classList.remove('attention');
    ws.send(JSON.stringify({ t: 'hello', name: S.name || '玩家' }));
    if (S.char) ws.send(JSON.stringify({ t: 'char', char: S.char }));
    if (S.room) ws.send(JSON.stringify({ t: 'join', code: S.room.code }));
    setStatus(true);
  };
  ws.onclose = () => {
    setStatus(false);
    S.tries = (S.tries || 0) + 1;
    if (S.tries === 3) {
      toast('连不上服务器：点首页「服务器 改」，填房主手机上的地址');
      $('#btn-srv')?.classList.add('attention');
    }
    setTimeout(connect, S.tries > 3 ? 4000 : 1500);
  };
  ws.onmessage = e => handle(JSON.parse(e.data));
}
function send(msg) { if (S.ws?.readyState === 1) S.ws.send(JSON.stringify(msg)); }

function setStatus(ok) {
  const dot = $('#net-dot');
  if (dot) { dot.className = 'dot ' + (ok ? 'ok' : 'bad'); dot.title = ok ? '已连接' : '断线重连中'; }
}

function handle(m) {
  switch (m.t) {
    case 'welcome': S.id = m.id; break;
    case 'room':
      S.room = m.room;
      if (!m.room) { if (!S.inGame) showScreen('home'); break; }
      if (!S.inGame) renderLobby();
      break;
    case 'begin': startGame(m); break;
    case 'snap': onSnap(m.snap); break;
    case 'over': showResult(m); break;
    case 'error': toast(m.msg); break;
    case 'chat': toast(`${m.from}: ${m.text}`); break;
  }
}

// ---------------- 界面切换 ----------------
function showScreen(name) {
  S.screen = name;
  for (const el of $$('.screen')) el.classList.toggle('on', el.id === 'screen-' + name);
  if (name === 'home') renderHome();
}

// ---------------- 首页 ----------------
function renderHome() {
  const m = $('#home-mode');
  m.innerHTML = '';
  const modes = [
    { id: 'fight', name: '影斗', sub: '1v1 实时格斗', icon: 'i-sword', tags: '连招 · 重击 · 技能' },
    { id: 'moba', name: '推塔', sub: '团战推塔', icon: 'i-team', tags: '兵线 · 防御塔 · 基地' },
    { id: 'arena', name: '乱斗', sub: '2-6 人团战', icon: 'i-bolt', tags: '抢人头 · 先到 8 分' },
    { id: 'card', name: '战国杀', sub: '1v1 卡牌', icon: 'i-card', tags: '伐 · 避 · 药 + 锦囊装备' },
  ];
  for (const md of modes) {
    const b = document.createElement('button');
    b.className = 'mode-card' + (S.mode === md.id ? ' sel' : '');
    b.innerHTML = `
      <span class="m-ic"><svg><use href="#${md.icon}"/></svg></span>
      <span class="m-name">${md.name}</span>
      <span class="m-sub">${md.sub}</span>
      <span class="m-tags">${md.tags}</span>`;
    b.onclick = () => { S.mode = md.id; renderHome(); };
    m.appendChild(b);
  }
  $('#home-char').textContent = S.char ? `${S.char.name} · ${ELEMENTS[S.char.element]?.name}` : '还没创建角色';
  $('#home-char').className = 'charline ' + (S.char ? 'has' : '');
}

// ---------------- 角色创建 ----------------
function renderCreator() {
  const b = S.build;
  $('#c-name').value = b.name || S.name || '';
  renderElementChips();
  renderStats();
  renderSkillGrid();
  updateBudget();
  const chaos = S.build.chaos;
  $('#c-preview-inner').innerHTML = S.photo
    ? `<div class="pv-wrap" style="--tilt:${(0.5 + chaos / 22).toFixed(2)}deg;--sq:${(1 + chaos / 260).toFixed(3)};--dur:${(1.6 - chaos / 90).toFixed(2)}s">
         <img class="pv" src="${S.photo.sprite}" alt="立绘">
       </div>
       <div class="hint">${S.photo.cutout ? '已自动抠图' : '背景复杂，保留原图'}</div>`
    : `<div class="ph">📷<br>上传全身照<br><small>自动抠图 + 抽象滤镜</small></div>`;
  $('#c-chaos').value = chaos;
  $('#c-chaos-val').textContent = chaos;
}

function renderElementChips() {
  const box = $('#c-elements');
  box.innerHTML = '';
  for (const [id, el] of Object.entries(ELEMENTS)) {
    const b = document.createElement('button');
    b.className = 'chip' + (S.build.element === id ? ' sel' : '');
    b.style.setProperty('--c', el.color);
    b.innerHTML = `<b>${el.name}</b><small>${el.desc}</small>`;
    b.onclick = () => { S.build.element = id; renderElementChips(); renderSkillGrid(); updateBudget(); };
    box.appendChild(b);
  }
}

function renderStats() {
  const box = $('#c-stats');
  box.innerHTML = '';
  for (const st of STATS) {
    const v = S.build.stats[st.id];
    const row = document.createElement('div');
    row.className = 'stat-row';
    row.innerHTML = `
      <div class="sl"><b>${st.name}</b><small>${st.desc}</small></div>
      <input type="range" min="${STAT_MIN}" max="${STAT_MAX}" value="${v}">
      <div class="sv">${v}<small>${Math.round(v * st.weight)}点</small></div>`;
    row.querySelector('input').oninput = e => {
      S.build.stats[st.id] = Number(e.target.value);
      renderStats(); updateBudget();
    };
    box.appendChild(row);
  }
}

function renderSkillGrid() {
  const box = $('#c-skills');
  box.innerHTML = '';
  const used = S.build.skills;
  const activeCount = used.filter(id => SKILL_MAP[id]?.type !== 'passive').length;
  const passiveCount = used.filter(id => SKILL_MAP[id]?.type === 'passive').length;
  $('#c-skill-count').textContent = `主动 ${activeCount}/${MAX_ACTIVE} · 锁定技 ${passiveCount}/${MAX_PASSIVE}`;

  for (const sk of SKILLS) {
    const on = used.includes(sk.id);
    const cost = skillCost(sk, S.build.element);
    const el = ELEMENTS[sk.element];
    const b = document.createElement('button');
    b.className = 'skill-card' + (on ? ' sel' : '') + (sk.type === 'passive' ? ' passive' : '');
    b.style.setProperty('--c', el?.color || '#888');
    const affordable = on || (sk.type === 'passive'
      ? passiveCount < MAX_PASSIVE
      : activeCount < MAX_ACTIVE);
    b.innerHTML = `
      <div class="sk-top"><span class="sk-el">${el?.name || ''}</span><b>${sk.name}</b>
      ${sk.type === 'passive' ? '<span class="sk-lock">锁定</span>' : ''}
      <span class="sk-cost">${cost}点</span></div>
      <div class="sk-desc">${sk.desc}</div>
      <div class="sk-tags">${(sk.tags || []).map(t => `<i>${t}</i>`).join('')}</div>`;
    b.onclick = () => {
      if (on) S.build.skills = used.filter(id => id !== sk.id);
      else if (affordable) S.build.skills.push(sk.id);
      else { toast(sk.type === 'passive' ? '锁定技最多 2 个' : '主动最多 4 个'); return; }
      renderSkillGrid(); updateBudget();
    };
    box.appendChild(b);
  }
}

function updateBudget() {
  const b = S.build;
  b.name = $('#c-name').value.trim();
  const v = validateBuild({ name: b.name, element: b.element, stats: b.stats, skills: b.skills });
  const left = BUDGET - v.used;
  $('#c-budget').innerHTML = `
    <div class="budget-bar"><div style="width:${Math.min(100, v.used / BUDGET * 100)}%"></div></div>
    <div class="budget-txt"><b class="${left < 0 ? 'bad' : 'good'}">${left}</b> / ${BUDGET} 点剩余</div>`;
  $('#c-warn').innerHTML = [
    ...v.errs.map(e => `<div class="w bad">✖ ${e}</div>`),
    ...v.warns.map(w => `<div class="w warn">⚠ ${w}</div>`),
  ].join('');
  $('#c-save').disabled = !v.ok;
  $('#c-save').textContent = v.ok ? '保存角色' : (v.errs[0] || '规则未满足');
}

async function onPhoto(file) {
  if (!file) return;
  if (file.size > 30 * 1024 * 1024) return toast('这张图太大了，换一张');
  toast('处理照片中…');
  if (!file) return;
  toast('处理照片中…');
  let r = null;
  try {
    r = await processPhoto(file, { chaos: S.build.chaos / 100 });
  } catch (e) {
    console.error('抠图失败', e);
    try { r = await simpleSprite(file); } catch (e2) {
      console.error('兜底也失败', e2);
      return toast('这张图读不出来，换一张试试');
    }
  }
  S.photo = r;
  S.hero = null;
  S.build.element = suggestElement(r.avgRgb, r.bodyRatio);
  if (!S.build.name) {
    S.build.name = S.name || '阿鸡';
    const inp = $('#c-name'); if (inp) inp.value = S.build.name;
  }
  renderCreator();
  toast(r.cutout ? '抠图完成，调抽象度看看' : '背景较复杂，已保留原图');
}

function saveChar() {
  const b = S.build;
  b.name = $('#c-name')?.value.trim() ?? b.name;
  const v = validateBuild({ name: b.name, element: b.element, stats: b.stats, skills: b.skills });
  if (!v.ok) return toast(v.errs[0]);
  const char = {
    name: b.name.trim().slice(0, 12), element: b.element, stats: { ...b.stats },
    skills: [...b.skills], sprite: S.photo?.sprite || null, avatar: S.photo?.avatar || null,
    chaos: b.chaos, bodyRatio: S.photo?.bodyRatio || 2.2,
    state: S.hero?.state || null, title: S.hero?.title || null,
  };
  S.char = compileCharacter({ ...char, id: S.id || 'me' });
  localStorage.setItem('cc_char', JSON.stringify(char));
  send({ t: 'char', char });
  toast('角色已保存');
  showScreen(S.room ? 'lobby' : 'home');
}

// ---------------- 裁切 ----------------
const CROP = { img: null, box: { x: 0, y: 0, w: 0, h: 0 }, drag: null, scale: 1, ox: 0, oy: 0, src: null };

function openCrop() {
  const src = S.photo?.src;
  if (!src) return toast('先传一张照片');
  CROP.img = src;
  CROP.src = src;
  const b = autoPersonBox(src);
  CROP.box = b;
  $('#crop').classList.add('on');
  drawCrop();
}

function autoPersonBox(img) {
  // 用 alpha 包围盒猜人物位置
  const c = document.createElement('canvas');
  const w = Math.min(240, img.width), h = Math.round(img.height * w / img.width);
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  let d = null;
  try { d = ctx.getImageData(0, 0, w, h).data; } catch {}
  if (!d) return { x: img.width * 0.15, y: 0, w: img.width * 0.7, h: img.height };
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 40) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 <= x0) return { x: 0, y: 0, w: img.width, h: img.height };
  const pad = Math.round((x1 - x0) * 0.06);
  const k = img.width / w;
  return {
    x: Math.max(0, (x0 - pad) * k), y: Math.max(0, (y0 - pad) * k),
    w: Math.min(img.width, (x1 - x0 + pad * 2) * k), h: Math.min(img.height, (y1 - y0 + pad * 2) * k),
  };
}

function drawCrop() {
  const c = $('#crop-canvas');
  const r = c.parentElement.getBoundingClientRect();
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = Math.max(1, Math.round(r.width * dpr));
  c.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = c.getContext('2d');
  const img = CROP.img;
  const s = Math.min(c.width / img.width, c.height / img.height);
  CROP.scale = s;
  CROP.ox = (c.width - img.width * s) / 2;
  CROP.oy = (c.height - img.height * s) / 2;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#0b0806';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, CROP.ox, CROP.oy, img.width * s, img.height * s);
  // 遮罩
  const b = CROP.box;
  const X = CROP.ox + b.x * s, Y = CROP.oy + b.y * s, Wd = b.w * s, Hd = b.h * s;
  ctx.fillStyle = 'rgba(0,0,0,.62)';
  ctx.fillRect(0, 0, c.width, Y);
  ctx.fillRect(0, Y + Hd, c.width, c.height - Y - Hd);
  ctx.fillRect(0, Y, X, Hd);
  ctx.fillRect(X + Wd, Y, c.width - X - Wd, Hd);
  // 框
  ctx.strokeStyle = '#4dffc3';
  ctx.lineWidth = 2 * dpr;
  ctx.strokeRect(X, Y, Wd, Hd);
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.lineWidth = 3 * dpr;
  ctx.lineCap = 'round';
  const g = 22 * dpr;
  for (const [cx2, cy2] of [[X, Y], [X + Wd, Y], [X, Y + Hd], [X + Wd, Y + Hd]]) {
    ctx.beginPath(); ctx.moveTo(cx2 - g, cy2); ctx.lineTo(cx2 + g, cy2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx2, cy2 - g); ctx.lineTo(cx2, cy2 + g); ctx.stroke();
  }
}

function cropHit(clientX, clientY) {
  const c = $('#crop-canvas');
  const r = c.getBoundingClientRect();
  const px = (clientX - r.left) * (c.width / r.width);
  const py = (clientY - r.top) * (c.height / r.height);
  const ix = (px - CROP.ox) / CROP.scale;
  const iy = (py - CROP.oy) / CROP.scale;
  const b = CROP.box;
  const near = (v, t) => Math.abs(v - t) < 26 / CROP.scale;
  const left = near(ix, b.x), right = near(ix, b.x + b.w);
  const top = near(iy, b.y), bot = near(iy, b.y + b.h);
  const inside = ix > b.x && ix < b.x + b.w && iy > b.y && iy < b.y + b.h;
  if (left && top) return { mode: 'lt', sx: ix, sy: iy, box: { ...b } };
  if (right && top) return { mode: 'rt', sx: ix, sy: iy, box: { ...b } };
  if (left && bot) return { mode: 'lb', sx: ix, sy: iy, box: { ...b } };
  if (right && bot) return { mode: 'rb', sx: ix, sy: iy, box: { ...b } };
  if (left) return { mode: 'l', sx: ix, sy: iy, box: { ...b } };
  if (right) return { mode: 'r', sx: ix, sy: iy, box: { ...b } };
  if (top) return { mode: 't', sx: ix, sy: iy, box: { ...b } };
  if (bot) return { mode: 'b', sx: ix, sy: iy, box: { ...b } };
  if (inside) return { mode: 'move', sx: ix, sy: iy, box: { ...b } };
  return { mode: 'new', sx: ix, sy: iy, box: { x: ix, y: iy, w: 1, h: 1 } };
}

function cropMove(clientX, clientY) {
  if (!CROP.drag) return;
  const c = $('#crop-canvas');
  const r = c.getBoundingClientRect();
  const ix = ((clientX - r.left) * (c.width / r.width) - CROP.ox) / CROP.scale;
  const iy = ((clientY - r.top) * (c.height / r.height) - CROP.oy) / CROP.scale;
  const o = CROP.drag.box, m = CROP.drag.mode;
  const IW = CROP.img.width, IH = CROP.img.height;
  const dx = ix - CROP.drag.sx, dy = iy - CROP.drag.sy;
  let b = { ...o };
  if (m === 'move') { b.x = o.x + dx; b.y = o.y + dy; }
  else if (m === 'new') { b.w = Math.max(8, ix - o.x); b.h = Math.max(8, iy - o.y); }
  else {
    if (m.includes('l')) { b.x = o.x + dx; b.w = o.w - dx; }
    if (m.includes('r')) { b.w = o.w + dx; }
    if (m.includes('t')) { b.y = o.y + dy; b.h = o.h - dy; }
    if (m.includes('b')) { b.h = o.h + dy; }
  }
  b.w = Math.max(16, b.w); b.h = Math.max(16, b.h);
  b.x = Math.max(0, Math.min(IW - b.w, b.x));
  b.y = Math.max(0, Math.min(IH - b.h, b.y));
  b.w = Math.min(IW - b.x, b.w); b.h = Math.min(IH - b.y, b.h);
  CROP.box = b;
  drawCrop();
}

function applyCrop() {
  const img = CROP.img, b = CROP.box;
  const out = document.createElement('canvas');
  const scale = Math.min(1, 540 / Math.max(b.h, 1));
  out.width = Math.max(1, Math.round(b.w * scale));
  out.height = Math.max(1, Math.round(b.h * scale));
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, out.width, out.height);
  S.photo = S.photo || {};
  S.photo.src = out;
  S.photo.bodyRatio = out.height / out.width;
  const sp = makeSprites(out, S.build.chaos / 100);
  S.photo.sprite = sp.sprite;
  S.photo.avatar = sp.avatar;
  S.hero = null;
  $('#crop').classList.remove('on');
  renderCreator();
  toast('已裁切');
}

function bindCrop() {
  const c = $('#crop-canvas');
  const down = e => {
    const t = e.touches ? e.touches[0] : e;
    CROP.drag = cropHit(t.clientX, t.clientY);
    cropMove(t.clientX, t.clientY);
    e.preventDefault();
  };
  const move = e => {
    if (!CROP.drag) return;
    const t = e.touches ? e.touches[0] : e;
    cropMove(t.clientX, t.clientY);
    e.preventDefault();
  };
  const up = () => { CROP.drag = null; };
  c.addEventListener('touchstart', down, { passive: false });
  c.addEventListener('touchmove', move, { passive: false });
  c.addEventListener('touchend', up);
  c.addEventListener('mousedown', down);
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
  $('#btn-crop').onclick = openCrop;
  $('#crop-ok').onclick = applyCrop;
  $('#crop-cancel').onclick = () => $('#crop').classList.remove('on');
  $('#crop-fit').onclick = () => { const i = CROP.img; CROP.box = { x: 0, y: 0, w: i.width, h: i.height }; drawCrop(); };
  $('#crop-person').onclick = () => { CROP.box = autoPersonBox(CROP.img); drawCrop(); };
  $('#crop-reset').onclick = () => { CROP.img = CROP.src; CROP.box = autoPersonBox(CROP.src); drawCrop(); };
  $('#crop-zoom').oninput = e => {
    const z = Number(e.target.value) / 100;
    const b = CROP.box, img = CROP.img;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const nw = Math.min(img.width, img.width / z), nh = Math.min(img.height, img.height / z);
    CROP.box = {
      x: Math.max(0, Math.min(img.width - nw, cx - nw / 2)),
      y: Math.max(0, Math.min(img.height - nh, cy - nh / 2)), w: nw, h: nh,
    };
    drawCrop();
  };
  addEventListener('resize', () => { if ($('#crop').classList.contains('on')) drawCrop(); });
}

// ---------------- 手动修图 ----------------
const RT = { work: null, data: null, orig: null, scale: 1, ox: 0, oy: 0, mode: 'erase', size: 28, drawing: false, undo: [] };

function openRetouch() {
  if (!S.photo?.src) return toast('先传一张照片');
  const src = S.photo.src;
  const work = document.createElement('canvas');
  work.width = src.width; work.height = src.height;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(src, 0, 0);
  RT.work = work;
  RT.ctx = wctx;
  RT.data = wctx.getImageData(0, 0, work.width, work.height);
  RT.orig = new Uint8ClampedArray(RT.data.data);
  RT.undo = [];
  $('#retouch').classList.add('on');
  resizeRetouch();
  drawRetouch();
}

function resizeRetouch() {
  if (!RT.work) return;
  const stage = $('.rt-stage');
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(2, devicePixelRatio || 1);
  const c = $('#rt-canvas');
  c.width = Math.max(1, Math.round(r.width * dpr));
  c.height = Math.max(1, Math.round(r.height * dpr));
  const s = Math.min(c.width / RT.work.width, c.height / RT.work.height);
  RT.scale = s;
  RT.ox = (c.width - RT.work.width * s) / 2;
  RT.oy = (c.height - RT.work.height * s) / 2;
  drawRetouch();
}

function drawRetouch() {
  const c = $('#rt-canvas');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  RT.ctx.putImageData(RT.data, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(RT.work, RT.ox, RT.oy, RT.work.width * RT.scale, RT.work.height * RT.scale);
}

function stampAt(clientX, clientY) {
  const c = $('#rt-canvas');
  const rect = c.getBoundingClientRect();
  const cx = (clientX - rect.left) * (c.width / rect.width);
  const cy = (clientY - rect.top) * (c.height / rect.height);
  const ix = (cx - RT.ox) / RT.scale;
  const iy = (cy - RT.oy) / RT.scale;
  const rad = RT.size / 2;
  const w = RT.work.width, h = RT.work.height;
  const d = RT.data.data;
  const o = RT.orig;
  for (let y = Math.max(0, Math.floor(iy - rad)); y < Math.min(h, iy + rad); y++) {
    for (let x = Math.max(0, Math.floor(ix - rad)); x < Math.min(w, ix + rad); x++) {
      if ((x - ix) ** 2 + (y - iy) ** 2 > rad * rad) continue;
      const i = (y * w + x) * 4;
      if (RT.mode === 'erase') d[i + 3] = 0;
      else { d[i] = o[i]; d[i + 1] = o[i + 1]; d[i + 2] = o[i + 2]; d[i + 3] = 255; }
    }
  }
  drawRetouch();
}

function closeRetouch(apply) {
  if (apply && RT.work) {
    const out = document.createElement('canvas');
    out.width = RT.work.width; out.height = RT.work.height;
    const octx = out.getContext('2d');
    RT.ctx.putImageData(RT.data, 0, 0);
    octx.drawImage(RT.ctx.canvas, 0, 0);
    S.photo.src = out;
    S.photo.cutout = true;
    const sp = makeSprites(out, S.build.chaos / 100);
    S.photo.sprite = sp.sprite;
    S.photo.avatar = sp.avatar;
  }
  $('#retouch').classList.remove('on');
  renderCreator();
}

function bindRetouch() {
  const c = $('#rt-canvas');
  const down = e => {
    if (!RT.work) return;
    RT.drawing = true;
    RT.undo.push(new Uint8ClampedArray(RT.data.data));
    if (RT.undo.length > 8) RT.undo.shift();
    stampAt(e.clientX, e.clientY);
    e.preventDefault();
  };
  const move = e => {
    if (!RT.drawing) return;
    const t = e.touches ? e.touches[0] : e;
    stampAt(t.clientX, t.clientY);
    e.preventDefault();
  };
  const up = () => { RT.drawing = false; };
  c.addEventListener('touchstart', down, { passive: false });
  c.addEventListener('touchmove', move, { passive: false });
  c.addEventListener('touchend', up);
  c.addEventListener('mousedown', down);
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);

  $$('.rt-mode').forEach(b => b.onclick = () => {
    RT.mode = b.dataset.mode;
    $$('.rt-mode').forEach(x => x.classList.toggle('sel', x === b));
  });
  $('#rt-size').oninput = e => { RT.size = Number(e.target.value); };
  $('#rt-undo').onclick = () => {
    const prev = RT.undo.pop();
    if (!prev) return toast('没有可撤销的');
    RT.data.data.set(prev);
    drawRetouch();
  };
  $('#rt-done').onclick = () => closeRetouch(true);
  $('#rt-cancel').onclick = () => closeRetouch(false);
  $('#btn-retouch').onclick = openRetouch;
  $('#btn-hero').onclick = openHeroes;
  $('#sel-back').onclick = () => showScreen('home');
  $('#sel-reroll').onclick = () => { SEL.foe = HEROES[Math.floor(Math.random() * HEROES.length)]; sfx.ui(); renderSelect(); };
  $('#sel-start').onclick = () => { sfx.win(); startSoloCard(); };
  $('#help-close').onclick = () => $('#help').classList.remove('on');
  $('#heroes-close').onclick = () => $('#heroes').classList.remove('on');
  addEventListener('resize', () => { if ($('#retouch').classList.contains('on')) resizeRetouch(); });
}

// ---------------- 战国武将 ----------------
function openHeroes() {
  const grid = $('#heroes-grid');
  const mine = S.photo ? `<button class="hero-tile mine" data-id="__mine" style="--c:#4dffc3">
      <span class="ht-top"><i>我</i><em>照片角色</em></span>
      <b>${S.build.name || '我朋友'}</b>
      <small>用你上传的照片 + 自己配的主动技和锁定技</small>
      <span class="ht-stats">体${S.build.stats.hp} 攻${S.build.stats.atk} 防${S.build.stats.def} 速${S.build.stats.spd}</span>
    </button>` : '';
  grid.innerHTML = mine + HEROES.map(h => {
    const st = STATES[h.state] || { color: '#8fa0c0' };
    return `<button class="hero-tile" data-id="${h.id}" style="--c:${st.color}">
      <span class="ht-top"><i>${h.state}</i><em>${h.title}</em></span>
      <b>${h.name}</b>
      <small>${h.desc}</small>
      <span class="ht-stats">体${h.stats.hp} 攻${h.stats.atk} 防${h.stats.def} 速${h.stats.spd} 暴${h.stats.crit} 能${h.stats.energy}</span>
    </button>`;
  }).join('');
  $$('.hero-tile', grid).forEach(b => {
    b.onclick = () => {
      if (b.dataset.id === '__mine') { $('#heroes').classList.remove('on'); renderCreator(); return; }
      const hero = HEROES.find(h => h.id === b.dataset.id);
      if (!hero) return;
      S.hero = hero;
      S.photo = null;
      S.build = {
        name: hero.name, element: hero.element, chaos: 20,
        stats: { ...hero.stats }, skills: [...hero.skills],
      };
      $('#heroes').classList.remove('on');
      renderCreator();
      toast(`${hero.state}·${hero.name} 已选中，保存后即可出阵`);
    };
  });
  $('#heroes').classList.add('on');
}

// ---------------- 房间 ----------------
function renderLobby() {
  showScreen('lobby');
  const r = S.room;
  if (!r) return;
  const modeName = { fight: '影斗 1v1', arena: '乱斗团战', card: '牌决 1v1' }[r.mode] || r.mode;
  $('#lobby-code').textContent = r.code;
  const qr = $('#lobby-qr');
  const joinUrl = `${location.origin}/?code=${r.code}`;
  if (qr.dataset.u !== joinUrl) { qr.dataset.u = joinUrl; qr.src = SERVER + '/qr?u=' + encodeURIComponent(joinUrl); }
  $('#lobby-mode').textContent = modeName;
  const list = $('#lobby-players');
  list.innerHTML = '';
  for (const p of r.players) {
    const row = document.createElement('div');
    row.className = 'lobby-row';
    const avatar = p.char?.avatar ? `<img src="${p.char.avatar}">` : `<div class="ph-mini">?</div>`;
    row.innerHTML = `${avatar}
      <div class="li"><b>${p.name}${p.host ? ' 👑' : ''}</b>
      <small>${p.char ? `${p.char.name} · ${ELEMENTS[p.char.element]?.name}` : '还没建角色'}</small></div>
      <span class="ready ${p.ready ? 'on' : ''}">${p.ready ? '已准备' : '未准备'}</span>`;
    list.appendChild(row);
  }
  const me = r.players.find(p => p.id === S.id);
  $('#btn-ready').textContent = me?.ready ? '取消准备' : '准备';
  $('#btn-start').style.display = r.host === S.id ? '' : 'none';
  $('#btn-start').disabled = !r.players.every(p => p.ready && p.char);
  $('#lobby-tip').textContent = r.players.length < 2 ? '再等一个人进来…把房间号发给朋友' : '全部准备后，房主点开始';
}

// 按照片特点推荐技能：高瘦→机动远程，敦实→生存近战，色调→元素
function photoTraits() {
  const r = S.photo;
  if (!r) return { tags: ['爆发', '范围'], el: S.build.element, bright: 0.5 };
  const [R, G, B] = r.avgRgb;
  return {
    tags: r.bodyRatio > 2.5 ? ['机动', '远程', '爆发']
      : r.bodyRatio > 1.9 ? ['爆发', '范围', '控制']
      : ['生存', '近战', '团队'],
    el: S.build.element,
    bright: (0.299 * R + 0.587 * G + 0.114 * B) / 255,
  };
}

function recommendBuild() {
  const tr = photoTraits();
  const scored = SKILLS.map(sk => {
    let sc = 0;
    if (sk.element === tr.el) sc += 3;
    for (const t of sk.tags || []) if (tr.tags.includes(t)) sc += 2;
    if (tr.bright > 0.62 && sk.element === 'light') sc += 1;
    if (tr.bright < 0.38 && sk.element === 'dark') sc += 1;
    if (sk.kind === 'heal' && tr.tags.includes('团队')) sc += 1;
    return { sk, sc: sc + Math.random() * 0.8 };
  }).sort((a, b) => b.sc - a.sc);

  S.build.skills = [];
  // 先按体型挑两个锁定技
  const lockPref = tr.tags.includes('生存') ? ['p_guard', 'p_tough', 'p_wall']
    : tr.tags.includes('机动') ? ['p_swiftcard', 'p_swift', 'p_hawk']
    : ['p_hawk', 'p_vamp', 'p_scheme'];
  for (const id of lockPref) {
    if (S.build.skills.filter(x => SKILL_MAP[x].type === 'passive').length >= MAX_PASSIVE) break;
    if (SKILL_MAP[id] && !S.build.skills.includes(id)) S.build.skills.push(id);
  }
  for (const { sk } of scored) {
    if (S.build.skills.length >= MAX_ACTIVE + MAX_PASSIVE) break;
    const nAct = S.build.skills.filter(id => SKILL_MAP[id].type !== 'passive').length;
    const nPas = S.build.skills.length - nAct;
    if (sk.type === 'passive' ? nPas >= MAX_PASSIVE : nAct >= MAX_ACTIVE) continue;
    S.build.skills.push(sk.id);
    const v = validateBuild({ name: 'x', element: S.build.element, stats: S.build.stats, skills: S.build.skills });
    if (!v.ok) S.build.skills.pop();
  }
  renderSkillGrid(); updateBudget();
  toast(S.photo ? '已按照片特点推荐' : '还没有照片，按元素推荐');
}

// ---------------- 单人练习 ----------------
const DIFF = {
  easy: { react: 0.55, atkChance: 0.5, skillChance: 0.3, atkMul: 0.8, hpMul: 0.85 },
  normal: { react: 0.3, atkChance: 0.8, skillChance: 0.55, atkMul: 1, hpMul: 1 },
  hard: { react: 0.16, atkChance: 0.96, skillChance: 0.8, atkMul: 1.12, hpMul: 1.1 },
};
function diffCfg() { return DIFF[S.diff] || DIFF.normal; }

function randomAiChar() {
  const cfg = diffCfg();
  const hero = HEROES[Math.floor(Math.random() * HEROES.length)];
  const ch = compileCharacter({ ...heroToChar(hero), id: 'ai' });
  ch.atk *= cfg.atkMul;
  ch.maxHp = Math.round(ch.maxHp * cfg.hpMul);
  ch.name = `${hero.state}·${hero.name}`;
  return ch;
}

function startSolo(mode) {
  if (mode === 'card') return openSelect();
  if (mode === 'moba') return startSoloMoba();
  const mine = S.char || compileCharacter({
    id: 'me', name: S.build.name || S.name || '菜鸡', element: S.build.element,
    chaos: S.build.chaos, stats: S.build.stats, skills: S.build.skills.length ? S.build.skills : ['flame_shot', 'gale_step', 'thunder_palm', 'p_rage'],
    sprite: S.photo?.sprite, avatar: S.photo?.avatar, bodyRatio: S.photo?.bodyRatio || 2.2,
  });
  const ai = randomAiChar();
  S.local = createMatch({
    mode, seed: Date.now(),
    players: [{ id: 'me', name: mine.name, char: mine }, { id: 'ai', name: ai.name, char: ai }],
  });
  S.localId = 'me';
  S.acc = 0;
  startGame({ mode, local: true, roster: [
    { id: 'me', name: mine.name, sprite: mine.sprite, avatar: mine.avatar },
    { id: 'ai', name: ai.name, sprite: ai.sprite, avatar: ai.avatar },
  ] });
}

let aiNext = 0;
// ---------- 战国杀选将 ----------
const SEL = { me: null, foe: null };
function openSelect() {
  preloadCardArt();
  // 没有自己的角色也能玩：直接选一个战国武将
  if (S.char) SEL.me = { kind: 'photo' };
  else if (!SEL.me || SEL.me.kind === 'photo') SEL.me = { kind: 'hero', id: HEROES[Math.floor(Math.random() * HEROES.length)].id };
  if (!SEL.foe) SEL.foe = HEROES[Math.floor(Math.random() * HEROES.length)];
  renderSelect();
  showScreen('select');
}

function heroTileHTML(hero, selected, mine) {
  if (hero === '__mine') {
    return `<button class="sel-tile mine ${selected ? 'sel' : ''}" data-h="__mine" style="--c:#4dffc3">
      <b>我的照片角色</b><small>${S.char?.name || '我朋友'} · 照片立牌 + 自己配的技能</small></button>`;
  }
  if (hero === '__photo') {
    return `<button class="sel-tile mine ${selected ? 'sel' : ''}" data-h="__photo" style="--c:#4dffc3">
      <b>我的照片角色</b><small>${S.char?.name || '我朋友'}</small></button>`;
  }
  const st = STATES[hero.state] || { color: '#8fa0c0' };
  return `<button class="sel-tile ${selected ? 'sel' : ''}" data-h="${hero.id}" style="--c:${st.color}">
    <span class="st-top"><i>${hero.state}</i><em>${hero.title}</em></span>
    <b>${hero.name}</b>
    <small>${hero.desc}</small>
  </button>`;
}

function renderSelect() {
  const mineTile = S.char ? heroTileHTML('__photo', SEL.me?.kind === 'photo') : '';
  $('#sel-grid').innerHTML = [mineTile]
    .concat(HEROES.map(h => heroTileHTML(h, SEL.me?.kind === 'hero' && SEL.me.id === h.id)))
    .join('');
  $$('.sel-tile', $('#sel-grid')).forEach(b => {
    b.onclick = () => {
      if (b.dataset.h === '__photo') SEL.me = { kind: 'photo' };
      else SEL.me = { kind: 'hero', id: b.dataset.h };
      sfx.card();
      renderSelect();
    };
  });
  const tip = $('#sel-tip');
  if (tip) {
    tip.textContent = S.char ? '' : '还没有自己的角色 —— 先用下面的战国武将开打，或回首页「创建/修改角色」上传朋友的照片';
  }
  const meHero = SEL.me?.kind === 'hero' ? HEROES.find(h => h.id === SEL.me.id) : null;
  $('#sel-me').innerHTML = meHero
    ? `<div class="sel-card" style="--c:${STATES[meHero.state]?.color || '#8fa0c0'}">
        <span class="st-top"><i>${meHero.state}</i><em>${meHero.title}</em></span>
        <b>${meHero.name}</b><small>${meHero.desc}</small></div>`
    : `<div class="sel-card mine"><b>${S.char?.name || '你的照片角色'}</b><small>照片立牌 · ${(S.char?.skills || []).filter(x => x.type !== 'passive').length} 主动 · ${(S.char?.skills || []).filter(x => x.type === 'passive').length} 锁定技</small></div>`;
  const f = SEL.foe;
  $('#sel-foe').innerHTML = `<div class="sel-card" style="--c:${STATES[f.state]?.color || '#8fa0c0'}">
    <span class="st-top"><i>${f.state}</i><em>${f.title}</em></span>
    <b>${f.name}</b><small>${f.desc}</small></div>`;
}

function startSoloMoba() {
  const mine = S.char || compileCharacter({ ...heroToChar(HEROES[0]), id: 'me' });
  const players = [{ id: 'me', name: mine.name, char: mine }];
  const seen = new Set([mine.name]);
  for (let i = 0; i < 5; i++) {
    let c = randomAiChar(), guard = 0;
    while (seen.has(c.name) && guard++ < 10) c = randomAiChar();
    seen.add(c.name);
    players.push({ id: 'ai' + i, name: c.name, char: c });
  }
  S.local = createMatch({ mode: 'moba', seed: Date.now(), players });
  S.localId = 'me';
  S.acc = 0;
  startGame({ mode: 'moba', local: true, roster: players.map(p => ({
    id: p.id, name: p.name, sprite: p.char.sprite, avatar: p.char.avatar,
  })) });
}

const ART_SET = new Set();
function preloadCardArt() {
  // 手牌用到的 + 常见牌，提前加载，避免发牌时才下载
  const keys = ['sha','shan','tao','jiu','wuzhong','juedou','guohe','shunshou','nanman','wanjian',
    'taoyuan','lebu','bingliang','shandian','wanbi','changping','hezong','lianheng','hufu','tuntian',
    'jitun','zongheng','shuanggou','shenniu','crossbow','qinggang','bagua','renwang','dilu','chitu',
    'ganjiang','yuanyang','baili','jueying'];
  for (const k of keys) {
    if (ART_SET.has(k)) continue;
    ART_SET.add(k);
    const im = new Image();
    im.src = `art/cards/${k}.jpg`;
  }
}
window.preloadCardArt = preloadCardArt;

function startSoloCard() {
  preloadCardArt();
  const base = S.char || compileCharacter({ ...heroToChar(HEROES[0]), id: 'me' });
  let mine = base;
  if (SEL.me?.kind === 'hero') {
    const h = HEROES.find(x => x.id === SEL.me.id);
    mine = compileCharacter({ ...heroToChar(h), id: 'me' });
  }
  const ai = compileCharacter({ ...heroToChar(SEL.foe || HEROES[0]), id: 'ai' });
  S.local = createMatch({ mode: 'card', seed: Date.now(),
    players: [{ id: 'me', name: mine.name, char: mine }, { id: 'ai', name: ai.name, char: ai }] });
  S.localId = 'me';
  S.cardAcc = 0;
  S.cardFirst = true;
  startGame({ mode: 'card', local: true, roster: [
    { id: 'me', name: mine.name, sprite: mine.sprite, avatar: mine.avatar },
    { id: 'ai', name: ai.name, sprite: ai.sprite, avatar: ai.avatar },
  ] });
}
function _unusedStartSoloCard() {
  const mine = S.char || compileCharacter({
    id: 'me', name: S.build.name || S.name || '菜鸡', element: S.build.element,
    chaos: S.build.chaos, stats: S.build.stats,
    skills: S.build.skills.length ? S.build.skills : ['flame_shot', 'gale_step', 'thunder_palm', 'p_rage'],
    sprite: S.photo?.sprite, avatar: S.photo?.avatar, bodyRatio: S.photo?.bodyRatio || 2.2,
  });
  const ai = randomAiChar();
  S.local = createMatch({ mode: 'card', seed: Date.now(),
    players: [{ id: 'me', name: mine.name, char: mine }, { id: 'ai', name: ai.name, char: ai }] });
  S.localId = 'me';
  S.cardAcc = 0;
  startGame({ mode: 'card', local: true, roster: [
    { id: 'me', name: mine.name, sprite: mine.sprite, avatar: mine.avatar },
    { id: 'ai', name: ai.name, sprite: ai.sprite, avatar: ai.avatar },
  ] });
}

let aiCardAt = 0;
function aiCardAct() {
  const sim = S.local;
  const c = sim?.card;
  if (!c || sim.t < aiCardAt) return;
  const ai = sim.players.find(p => p.id === 'ai');
  const me = sim.players.find(p => p.id === 'me');
  if (!ai || !me) return;

  if (c.phase === 'react' && c.pending?.target === 'ai') {
    const need = c.pending.need;
    const idx = ai.hand.findIndex(x => x.id === need);
    simSetInput(sim, 'ai', idx >= 0 ? { type: 'play', idx } : { type: 'end' });
    aiCardAt = sim.t + 0.7;
    return;
  }
  if (c.phase === 'play' && c.active === 'ai') {
    const foe = me;
    // 先看能不能杀人
    const shaIdx = ai.hand.findIndex(x => x.id === 'sha');
    const hpLow = ai.hp <= 2;
    const taoIdx = ai.hand.findIndex(x => x.id === 'tao');
    // 装备优先
    const eqIdx = ai.hand.findIndex(x => x.type === 'equip' && !ai.equip[x.slot]);
    const trickIdx = ai.hand.findIndex(x => x.type === 'trick');
    const skillAvailable = (i) => !(c.skillsUsed?.['ai'] || []).includes(ai.skills?.[i]?.id);

    const tryPlay = (idx) => { simSetInput(sim, 'ai', { type: 'play', idx }); aiCardAt = sim.t + 0.8; };
    const trySkill = (i) => { simSetInput(sim, 'ai', { type: 'skill', idx: i }); aiCardAt = sim.t + 0.8; };

    if (hpLow && taoIdx >= 0) return tryPlay(taoIdx);
    if (eqIdx >= 0 && Math.random() < 0.7) return tryPlay(eqIdx);
    // 技能：低血用治疗，否则用伤害类
    const healSkill = (ai.skills || []).findIndex((sk, i) => sk.kind === 'heal' && skillAvailable(i));
    if (hpLow && healSkill >= 0) return trySkill(healSkill);
    const dmgSkill = (ai.skills || []).findIndex((sk, i) => !['heal', 'shield', 'buff', 'dash'].includes(sk.kind) && skillAvailable(i));
    if (dmgSkill >= 0 && Math.random() < 0.6) return trySkill(dmgSkill);
    const range = ai.range ?? 1;
    const dist = ai.dist ?? 1;
    const canSha = shaIdx >= 0 && dist <= range && (c.shaUsed < 1 || ai.equip.weapon?.id === 'crossbow' || c.unlimitedSha);
    if (canSha) return tryPlay(shaIdx);
    if (trickIdx >= 0 && Math.random() < 0.5) return tryPlay(trickIdx);
    // 还有装备没穿
    if (eqIdx >= 0) return tryPlay(eqIdx);
    simSetInput(sim, 'ai', { type: 'end' });
    aiCardAt = sim.t + 0.8;
  }
}

function stepCardLocal(dt) {
  S.cardAcc = (S.cardAcc || 0) + dt;
  let guard = 0;
  const fx = [];
  while (S.cardAcc >= 1 / 30 && guard++ < 8) {
    S.cardAcc -= 1 / 30;
    aiCardAct();
    const evs = simTick(S.local);
    if (evs) fx.push(...evs);
    if (S.local.card?.phase === 'over') break;
  }
  if (S.cardAcc > 1) S.cardAcc = 1;
  const snap = simSnapshot(S.local, 'me');
  snap.events = fx;
  S.snapLocal = snap;
  if (snap.phase === 'over') {
    S.localDone = true;
    showResult({ winner: snap.winner === 'me' ? 'me' : (snap.winner ? 'ai' : null) });
    return;
  }
  renderCard(snap);
}

function aiAct() {
  const sim = S.local;
  const cfg = diffCfg();
  const now = sim.t;
  for (const ai of sim.players) {
    if (ai.id === S.localId) continue;
    if (ai.dead) { if (ai._aiNext) ai._aiNext = 0; continue; }
    if (ai._aiNext && now < ai._aiNext) continue;
    // 找最近的敌人：有玩家优先，其次小兵/塔
    let target = null, bd = 1e9;
    for (const o of sim.players) {
      if (o.dead || o.team === ai.team) continue;
      const d = Math.hypot(o.x - ai.x, o.y - ai.y);
      if (d < bd) { bd = d; target = o; }
    }
    if (sim.mode === 'moba') {
      for (const m of sim.minions) {
        if (m.dead || m.team === ai.team) continue;
        const d = Math.hypot(m.x - ai.x, m.y - ai.y);
        if (d < bd * 0.7) { bd = d; target = m; }
      }
      if (!target || bd > 420) {
        const st = (sim.structures || []).find(s => !s.dead && s.team !== ai.team);
        if (st) { const d = Math.hypot(st.x - ai.x, st.y - ai.y); if (d < bd) { bd = d; target = st; } }
      }
    }
    if (!target) continue;
    const d = Math.hypot(target.x - ai.x, target.y - ai.y);
    const skills = [];
    const actives = ai.char.skills.filter(s => s.type !== 'passive');
    for (let i = 0; i < actives.length; i++) {
      const sk = actives[i];
      if ((ai.cds[sk.id] || 0) > 0 || ai.energy < sk.energy) continue;
      const range = sk.range || (sk.kind === 'dash' ? 280 : 220);
      if (d < range + 40) { skills.push(i); break; }
    }
    const wantSkill = Math.random() < cfg.skillChance;
    const wantAtk = d < 125 && Math.random() < cfg.atkChance;
    simSetInput(sim, ai.id, {
      mx: d > 110 ? Math.sign(target.x - ai.x) : 0,
      my: d > 70 ? Math.sign(target.y - ai.y) : 0,
      atk: wantAtk ? 1 : 0,
      heavy: d < 130 && Math.random() < 0.08 ? 1 : 0,
      dash: d > 340 && Math.random() < 0.02 ? 1 : 0,
      skills: wantSkill ? skills : [],
    });
    ai._aiNext = now + cfg.react * (0.6 + Math.random() * 0.8);
  }
}

function stepLocal(dt) {
  S.acc += dt;
  let guard = 0;
  const fx = [];
  while (S.acc >= 1 / 30 && guard++ < 4) {
    S.acc -= 1 / 30;
    aiAct();
    const evs = simTick(S.local);
    if (evs) fx.push(...evs);
    if (simOver(S.local)) break;
  }
  const snap = simSnapshot(S.local, S.localId);
  snap.events = fx;                       // 累积本帧所有事件，避免丢特效
  for (const p of snap.players) { delete p.sprite; }
  S.snapLocal = snap;
  S.renderer.push(snap);
  playEvents(snap);
  updateHud(snap);
  if (simOver(S.local)) {
    S.localDone = true;
    showResult({ winner: S.local.winner === 'me' ? 'me' : (S.local.winner ? 'ai' : null), score: S.local.score });
  }
}

// ---------------- 战斗 ----------------
function startGame(m) {
  // 上一局的残留状态全部清掉，否则切换模式会卡住
  S.inGame = true;
  S.snap = null;
  S.snapLocal = null;
  S.prevSnap = null;
  S.cardSig = null;
  S.localDone = false;
  S.acc = 0;
  S.cardAcc = 0;
  S.hudAt = 0;
  S.slowFrames = 0;
  S.pendingSkills = [];
  S.pendingAtk = 0; S.pendingHeavy = 0; S.pendingDash = 0;
  S.recallHeld = false;
  S.lastTs = 0;
  if (S.renderer) { S.renderer.fx = []; S.renderer.particles = []; S.renderer.rings = []; S.renderer.numbers = []; }
  showScreen('game');
  $('#game-hud').classList.toggle('card-mode', m.mode === 'card');
  $('#card-ui').classList.toggle('on', m.mode === 'card');
  $('#battle-hud').classList.toggle('on', m.mode !== 'card');
  $('#touch').classList.toggle('on', m.mode !== 'card');
  $('#result').classList.remove('on');
  if (m.mode !== 'card') {
    S.renderer = new BattleRenderer($('#cv'));
    S.renderer.setAvatars(m.roster || S.room?.players || []);
    startInputLoop();
  } else {
    S.renderer = null;
    $('#cv').style.display = 'none';
    $('#card-ui').innerHTML = '';
    S.cardSig = null;
    if (m.local) setTimeout(() => {
      const snap = simSnapshot(S.local, 'me');
      S.snapLocal = snap;
      renderCard(snap);
    }, 50);
  }
  if (m.mode !== 'card') $('#cv').style.display = '';
  if (!S.loopOn) { S.loopOn = true; requestAnimationFrame(loop); }
  toast(m.mode === 'card' ? '你的回合开始' : '战斗开始！');
}

function loop(ts) {
  if (!S.inGame) { S.loopOn = false; return; }
  const dt = Math.min(0.05, (ts - (S.lastTs || ts)) / 1000);
  S.lastTs = ts;
  // 自适应画质：连续慢帧就降分辨率
  if (dt > 0.055) S.slowFrames = (S.slowFrames || 0) + 1;
  else S.slowFrames = Math.max(0, (S.slowFrames || 0) - 1);
  if (S.slowFrames > 20 && !S.lowQ) {
    S.lowQ = true;
    S.renderer?.setQuality(true);
    toast('帧率偏低，已自动降低画质');
  }
  if (S.local && !S.localDone) {
    if (S.local.mode === 'card') stepCardLocal(dt);
    else stepLocal(dt);
    if (S.renderer && S.snapLocal) S.renderer.render(S.snapLocal, S.localId, dt);
  } else if (S.renderer && S.snap?.world) {
    S.renderer.render(S.snap, S.id, dt);
  }
  requestAnimationFrame(loop);
}

function onSnap(snap) {
  S.prevSnap = S.snap;
  S.snap = snap;
  if (snap.mode === 'card') {
    for (const ev of snap.events || []) if (ev.type === 'cardfx' || ev.type === 'log') sfx.card();
    renderCard(snap);
    return;
  }
  playEvents(snap);
  if (S.renderer) { S.renderer.push(snap); S.renderer.setAvatars(S.room?.players || []); }
  updateHud(snap);
}

function updateHud(snap) {
  const now = performance.now();
  if (S.hudAt && now - S.hudAt < 90) return;
  S.hudAt = now;
  const myId = S.local ? S.localId : S.id;
  const me = snap.players.find(p => p.id === myId);
  if (!me) return;
  const hp = Math.max(0, me.hp / me.maxHp);
  $('#hud-hp').style.width = (hp * 100) + '%';
  $('#hud-hp-txt').textContent = `${fmt(me.hp)} / ${fmt(me.maxHp)}`;
  $('#hud-en').style.width = Math.min(100, me.energy / me.maxEnergy * 100) + '%';
  const skills = me.skills || [];
  const box = $('#hud-skills');
  if (box.dataset.sig !== skills.join(',')) {
    box.dataset.sig = skills.join(',');
    box.innerHTML = skills.map((id, i) => {
      const sk = SKILL_MAP[id];
      return `<button class="skbtn" data-i="${i}" style="--c:${ELEMENTS[sk.element]?.color || '#fff'}">
        <b>${sk.name}</b><small>${i + 1}</small><span class="cd"></span></button>`;
    }).join('');
    $$('.skbtn', box).forEach(b => b.onclick = () => act('skill', Number(b.dataset.i)));
  }
  $$('.skbtn', box).forEach((b, i) => {
    const sk = SKILL_MAP[skills[i]];
    if (!sk) return;
    const cd = me.cds?.[sk.id] || 0;
    const cdEl = b.querySelector('.cd');
    cdEl.textContent = cd > 0 ? cd.toFixed(1) : '';
    const cooling = cd > 0 || me.energy < sk.energy;
    b.classList.toggle('cooling', cooling);
    b.style.setProperty('--cdp', cd > 0 ? Math.min(100, (cd / sk.cd) * 100).toFixed(0) : 0);
    b.classList.toggle('ready', !cooling);
  });
  const score = snap.score || [0, 0];
  if (snap.mode === 'moba') {
    const myTeam = me.team;
    const foeTowers = (snap.structures || []).filter(x => x.kind === 'tower' && x.team !== myTeam && !x.dead).length;
    const foeCore = (snap.structures || []).find(x => x.kind === 'core' && x.team !== myTeam);
    $('#hud-score').textContent = foeTowers ? `敌塔 ${foeTowers}` : `拆基地！${Math.round(foeCore?.hp || 0)}`;
  } else {
    $('#hud-score').textContent = snap.mode === 'arena'
      ? `${score[0]} : ${score[1]}`
      : (me.kills ? `击杀 ${me.kills}` : '');
  }
  const tl = snap.timeLimit ? Math.max(0, snap.timeLimit - snap.t) : 0;
  $('#hud-timer').textContent = snap.timeLimit ? `${Math.floor(tl / 60)}:${String(Math.floor(tl % 60)).padStart(2, '0')}` : '';
  if (snap.mode === 'moba') {
    const rb = $('#btn-recall');
    if (rb) {
      rb.style.setProperty('--p', ((me.recall || 0) * 100).toFixed(0));
      rb.classList.toggle('on', !!me.recall);
    }
  }
  if (me.dead && (snap.mode === 'arena' || snap.mode === 'moba')) {
    $('#hud-dead').classList.add('on');
    $('#hud-dead').textContent = `${Math.max(0, me.respawnAt - snap.t).toFixed(1)} 秒后复活`;
  } else $('#hud-dead').classList.remove('on');
}

// 音效 / 震动反馈
function playEvents(snap) {
  for (const ev of snap.events || []) {
    if (ev.type === 'swing') sfx.swing(ev.heavy, ev.step);
    if (ev.type === 'whiff') sfx.whiff();
    if (ev.type === 'death') sfx.death();
    if (ev.type === 'dash') sfx.dash();
    if (ev.type === 'bolt') sfx.bolt();
    if (ev.type === 'break') sfx.break();
    if (ev.type === 'wave') sfx.wave();
  }
  const myId = S.local ? S.localId : S.id;
  for (const ev of snap.events || []) {
    const mine = ev.target === myId || ev.owner === myId;
    if (ev.type === 'hit') {
      sfx.hit(ev.crit);
      if (ev.target === myId) {
        navigator.vibrate?.(ev.crit ? 30 : 14);
        S.renderer?.hurt?.(ev.crit ? 1 : 0.6);
      }
    } else if (ev.type === 'cast') {
      const me = snap.players.find(p => p.id === ev.owner);
      if (ev.owner === myId) sfx.cast(me?.element);
    } else if (ev.type === 'death') {
      if (mine) sfx.death();
    } else if (ev.type === 'heal') {
      if (ev.owner === myId) sfx.heal();
    } else if (ev.type === 'shield' || ev.type === 'buff') {
      if (ev.owner === myId) sfx.heal();
    }
  }
}

// ---------------- 输入 ----------------
// 离散动作：本地模式直接写入模拟，联机模式排队等下一次上报
function act(kind, value) {
  if (S.local) {
    const p = S.local.players.find(x => x.id === S.localId);
    if (!p) return;
    if (kind === 'skill') { p.input.skills.push(value); return; }
    if (kind === 'atk') { p.input.atk = 1; return; }
    if (kind === 'heavy') { p.input.heavy = 1; return; }
    if (kind === 'dash') p.input.dashQueued = (p.input.dashQueued || 0) + 1;
    return;
  }
  if (kind === 'skill') S.pendingSkills.push(value);
  else if (kind === 'atk') S.pendingAtk = 1;
  else if (kind === 'heavy') S.pendingHeavy = 1;
  else if (kind === 'dash') S.pendingDash = 1;
}

function startInputLoop() {
  if (S.inputTimer) clearInterval(S.inputTimer);
  S.inputTimer = setInterval(() => {
    if (!S.inGame) return;
    let mx = 0, my = 0;
    if (S.joy.active) { mx = S.joy.x; my = S.joy.y; }
    if (S.keys.a || S.keys.arrowleft) mx -= 1;
    if (S.keys.d || S.keys.arrowright) mx += 1;
    if (S.keys.w || S.keys.arrowup) my -= 1;
    if (S.keys.s || S.keys.arrowdown) my += 1;
    const atk = S.local ? 0 : (S.keys.j || S.keys[' '] ? 1 : 0);
    const heavy = S.local ? 0 : (S.keys.l || S.keys.u ? 1 : 0);
    const recall = S.recallHeld ? 1 : 0;
    const dash = S.local ? 0 : (S.keys.k || S.keys.shift ? 1 : 0);
    if (S.local) {
      // 本地：只更新方向与回城，攻击/技能由 act() 直接写入，避免采样覆盖
      const p = S.local.players.find(x => x.id === S.localId);
      if (p) { p.input.mx = mx; p.input.my = my; p.input.recall = recall ? 1 : 0; }
    } else {
      const input = {
        mx, my, atk: atk || S.pendingAtk ? 1 : 0, heavy: heavy || S.pendingHeavy ? 1 : 0,
        recall, dash: dash || S.pendingDash ? 1 : 0, skills: S.pendingSkills,
      };
      send({ t: 'input', input });
    }
    S.pendingSkills = [];
    S.pendingAtk = 0; S.pendingHeavy = 0; S.pendingDash = 0;
  }, 33);
}

addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  S.keys[k] = true;
  if (!S.inGame) return;
  if (k >= '1' && k <= '4') {
    const i = Number(k) - 1;
    const snap = S.local ? S.snapLocal : S.snap;
    const me = snap?.players.find(p => p.id === myId());
    if (me?.skills?.[i]) act('skill', i);
  }
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
});
addEventListener('keyup', e => { S.keys[e.key.toLowerCase()] = false; });

function bindTouch() {
  const pad = $('#joy'), knob = $('#joy-knob');
  let cx = 0, cy = 0, R = 56;
  const start = e => {
    const t = e.touches ? e.touches[0] : e;
    const r = pad.getBoundingClientRect();
    cx = r.left + r.width / 2; cy = r.top + r.height / 2; R = r.width / 2;
    S.joy.active = true; move(t);
  };
  const move = e => {
    if (!S.joy.active) return;
    const t = e.touches ? e.touches[0] : e;
    let dx = t.clientX - cx, dy = t.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > R) { dx = dx / len * R; dy = dy / len * R; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    S.joy.x = dx / R; S.joy.y = dy / R;
    e.preventDefault?.();
  };
  const end = () => { S.joy.active = false; S.joy.x = 0; S.joy.y = 0; knob.style.transform = ''; };
  pad.addEventListener('touchstart', start, { passive: false });
  pad.addEventListener('touchmove', move, { passive: false });
  pad.addEventListener('touchend', end);
  pad.addEventListener('mousedown', start);
  addEventListener('mousemove', move);
  addEventListener('mouseup', end);

  const atk = $('#btn-atk');
  const holdAtk = () => { S.keys.j = true; };
  const relAtk = () => { S.keys.j = false; };
  atk.addEventListener('touchstart', e => { e.preventDefault(); holdAtk(); });
  atk.addEventListener('touchend', e => { e.preventDefault(); relAtk(); });
  atk.addEventListener('mousedown', holdAtk);
  atk.addEventListener('mouseup', relAtk);
  const dash = $('#btn-dash');
  dash.addEventListener('touchstart', e => { e.preventDefault(); S.keys.k = true; act('dash'); setTimeout(() => S.keys.k = false, 120); });
  dash.addEventListener('click', () => { S.keys.k = true; act('dash'); setTimeout(() => S.keys.k = false, 120); });
  const recallBtn = $('#btn-recall');
  if (recallBtn) recallBtn.onclick = () => {
    S.recallHeld = !S.recallHeld;
    recallBtn.classList.toggle('on', S.recallHeld);
    toast(S.recallHeld ? '回城读条中，别动' : '取消回城');
  };
  const heavyBtn = $('#btn-heavy');
  const tapKey = (key) => { S.keys[key] = true; act('heavy'); setTimeout(() => { S.keys[key] = false; }, 120); };
  heavyBtn.addEventListener('touchstart', e => { e.preventDefault(); tapKey('l'); });
  heavyBtn.addEventListener('click', () => tapKey('l'));
}

// ---------------- 卡牌界面（三国杀式）----------------
const CARD_TYPE_LABEL = { basic: '基本', trick: '锦囊', equip: '装备' };
const CARD_COLOR_DOT = { red: '♥', black: '♠' };

function hpDots(p) {
  let out = '';
  for (let i = 0; i < p.maxHp; i++) out += `<i class="${i < p.hp ? 'on' : ''}"></i>`;
  return `<div class="hp-dots">${out}</div>`;
}

function equipRow(p) {
  const eq = p.equip || {};
  const items = [eq.weapon, eq.armor, eq.horse].filter(Boolean);
  if (!items.length) return '<div class="equip-row empty">无装备</div>';
  return `<div class="equip-row">${items.map(c => `<span class="equip-chip">${c.name}</span>`).join('')}</div>`;
}

function judgeRow(p) {
  const j = (p.judge || []).map(c => `<span class="judge-chip">${c.name}</span>`).join('');
  return j ? `<div class="judge-row">判定区 ${j}</div>` : '';
}

function portraitHTML(p, mine) {
  if (p.avatar) return `<img class="sgs-avatar" src="${p.avatar}" alt="">`;
  const st = STATES[p.state] || { color: '#8fa0c0' };
  return `<div class="sgs-tile" style="--c:${st.color}"><span>${(p.name || '将')[0]}</span></div>`;
}

function renderCard(snap) {
  const meId = myId();
  const me = snap.players.find(p => p.id === meId);
  const foe = snap.players.find(p => p.id !== meId);
  if (!me || !foe) return;

  cardFxFromEvents(snap);

  const sig = JSON.stringify([
    snap.phase, snap.turn, snap.pending?.kind, snap.pending?.target, snap.log?.length,
    snap.players.map(p => [p.hp, p.handCount, p.armor, p.skipPlay, (p.judge || []).length,
      p.equip?.weapon?.id, p.equip?.armor?.id, p.equip?.horse?.id, (p.locks || []).join(',')]),
    me.hand?.map(c => c.uid).join(','),
  ]);
  if (sig === S.cardSig) return;
  S.cardSig = sig;

  const myTurn = snap.active === meId && snap.phase === 'play';
  const reacting = snap.phase === 'react' && snap.pending?.target === meId ? snap.pending : null;
  const foeReacting = snap.phase === 'react' && snap.pending?.target === foe.id ? snap.pending : null;

  const panel = (p, mine) => `
    <div class="sgs-row ${mine ? 'mine' : 'foe'}">
      <div class="sgs-portrait">${portraitHTML(p, mine)}</div>
      <div class="sgs-info">
        <div class="sgs-head">
          <b>${p.name}${p.title ? `<em class="sgs-title">${p.title}</em>` : ''}${p.state ? `<i class="sgs-state">${p.state}</i>` : ''}${(() => {
            const other = p.id === meId ? foe : me;
            if (!p.state || !other.state) return '';
            if (countersOf(p.state, other.state)) return '<i class="sgs-counter">克制</i>';
            if (countersOf(other.state, p.state)) return '<i class="sgs-counter down">被克</i>';
            return '';
          })()}</b>
          <span class="sgs-meta">手牌 ${p.handCount}${p.armor ? ` · 护甲 ${p.armor}` : ''} · 距离 ${p.dist} / 范围 ${p.range}</span>
        </div>
        ${hpDots(p)}
        ${equipRow(p)}
        ${judgeRow(p)}
        ${(p.locks || []).length ? `<div class="lock-row">${p.locks.map(n => `<span class="lock-chip">${n}</span>`).join('')}</div>` : ''}
      </div>
    </div>`;

  const handCards = (me.hand || []).map((c, i) => {
    let dis = false;
    if (reacting) dis = !((reacting.need === 'shan' && c.id === 'shan') || (reacting.need === 'sha' && c.id === 'sha'));
    else if (!myTurn) dis = true;
    else if (c.id === 'sha') {
      const crossbow = me.equip?.weapon?.id === 'crossbow';
      dis = me.dist > me.range || (!crossbow && (snap.shaUsed || 0) >= 1);
    }
    else if (c.id === 'tao') dis = me.hp >= me.maxHp;
    const isResp = reacting && ((reacting.need === 'shan' && c.id === 'shan') || (reacting.need === 'sha' && c.id === 'sha'));
    let reason = '';
    if (reacting) reason = '现在只能出' + (reacting.need === 'shan' ? '【避】' : '【伐】');
    else if (!myTurn) reason = '还没轮到你';
    else if (c.id === 'sha') reason = me.dist > me.range ? `距离不够（需要 ${me.dist}，武器范围 ${me.range}）` : '本回合【伐】已用完，装秦弩才能连出';
    else if (c.id === 'tao') reason = '体力已满';
    return `<button class="sgs-card t-${c.type}${dis && !isResp ? ' dis' : ''}${isResp ? ' resp' : ''}${S.cardFirst ? ' deal' : ''}"
      data-i="${i}" data-reason="${reason}" style="--d:${i * 0.07}s;background-image:url(art/cards/${c.id}.jpg)">
      <span class="sc-corner ${c.color}">${c.color === 'red' ? '♥' : '♠'}</span>
      <span class="sc-name">${c.name}</span>
      <span class="sc-desc">${c.text || ''}</span></button>`;
  }).join('');
  S.cardFirst = false;

  const shaTip = (!reacting && myTurn && (snap.shaUsed || 0) >= 1 && me.equip?.weapon?.id !== 'crossbow')
    ? '本回合已出过【伐】，装秦弩才能连出' : '';
  const pendingText = reacting
    ? (reacting.kind === 'duel' ? '【决斗】：你需要出【伐】'
      : `对方对你使用【${reacting.kind === 'wanjian' ? '弩阵齐射' : reacting.kind === 'nanman' ? '合纵攻秦' : '伐'}】，需要【${reacting.need === 'shan' ? '避' : '伐'}】`)
    : foeReacting ? `等待 ${foe.name} 响应…` : '';

  $('#card-ui').innerHTML = `
    <div class="sgs-top">${panel(foe, false)}</div>
    <div class="sgs-table">
      <button class="sgs-help" id="sgs-help">?</button>
      <div class="sgs-banner" id="sgs-banner">${snap.phase === 'over' ? '对局结束' : myTurn ? '你的出牌阶段' : '等待对方'}</div>
      ${pendingText ? `<div class="react">${pendingText}</div>` : (shaTip ? `<div class="tip-line">${shaTip}</div>` : '')}
      <div class="sgs-center">
        <div class="sgs-log">${(snap.log || []).slice(-3).map(l => `<div>${l}</div>`).join('')}</div>
        <div class="sgs-piles">
          <div class="sgs-pile"><span>牌堆</span><b>${snap.deckCount ?? '?'}</b></div>
          <div class="sgs-pile"><span>弃牌</span><b>${snap.discardCount ?? '?'}</b></div>
        </div>
      </div>
    </div>
    <div class="sgs-bottom">
      ${panel(me, true)}
      ${(me.skills || []).length ? `<div class="sgs-skills">${me.skills.map((sk, i) =>
        `<button class="sgs-skill ${myTurn ? '' : 'dis'}" data-sk="${i}">${sk.name}</button>`).join('')}</div>` : ''}
      <div class="sgs-hand">${handCards}</div>
      <div class="card-actions">
        ${reacting ? `<button id="card-pass">不出</button>` : `<button id="card-end" ${myTurn ? '' : 'disabled'}>结束回合</button>`}
      </div>
    </div>`;

  const cardInput = (input) => {
    if (S.local) simSetInput(S.local, S.localId, input);
    else send({ t: 'input', input });
  };
  $$('.sgs-card', $('#card-ui')).forEach(b => {
    b.onclick = () => {
      if (b.classList.contains('dis') && !b.classList.contains('resp')) {
        toast(b.dataset.reason || '这张牌现在不能出');
        sfx.whiff();
        return;
      }
      sfx.play();
      b.classList.add('fly');
      cardInput({ type: 'play', idx: Number(b.dataset.i) });
    };
  });
  $$('.sgs-skill', $('#card-ui')).forEach(b => {
    b.onclick = () => { if (!b.classList.contains('dis')) { sfx.cast(me.element); cardInput({ type: 'skill', idx: Number(b.dataset.sk) }); } };
  });
  const end = $('#card-end');
  if (end) end.onclick = () => { sfx.ui(); cardInput({ type: 'end' }); };
  const pass = $('#card-pass');
  if (pass) pass.onclick = () => { sfx.ui(); cardInput({ type: 'end' }); };
  const help = $('#sgs-help');
  if (help) help.onclick = () => { sfx.ui(); $('#help').classList.add('on'); };
}

// ---------- 卡牌动画与音效 ----------
function cardFxFromEvents(snap) {
  for (const ev of snap.events || []) {
    if (ev.type === 'cardPlay') {
      showPlayedCard(ev.card, ev.by === myId());
      sfx.playCard();
    } else if (ev.type === 'cardDraw') {
      sfx.drawCard();
    } else if (ev.type === 'turn') {
      banner(ev.player === myId() ? '你的回合' : '对方回合');
      sfx.turn();
    } else if (ev.type === 'hit') {
      sfx.hit(ev.crit);
      const row = document.querySelector('.sgs-row.' + (ev.target === myId() ? 'mine' : 'foe'));
      if (row) { row.classList.add('shake'); setTimeout(() => row.classList.remove('shake'), 320); }
      floatNumber(ev.amount, ev.target === myId() ? 'mine' : 'foe', ev.crit);
    } else if (ev.type === 'die') {
      sfx.death();
    } else if (ev.type === 'fail') {
      toast(ev.text);
    } else if (ev.type === 'judge') {
      showJudge(ev);
      sfx.deal();
    }
  }
}

function showPlayedCard(card, mine) {
  const layer = $('#sgs-fx');
  if (!layer || !card) return;
  const el = document.createElement('div');
  el.className = `played-card t-${card.type} ${mine ? 'mine' : 'foe'}`;
  el.style.backgroundImage = `url(art/cards/${card.id}.jpg)`;
  el.innerHTML = `<span class="pc-corner ${card.color}">${card.color === 'red' ? '♥' : '♠'}</span><span class="pc-name">${card.name}</span>`;
  el.style.left = '50%';
  el.style.top = mine ? '44%' : '22%';
  layer.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}

function showJudge(ev) {
  const layer = $('#sgs-fx');
  if (!layer) return;
  const el = document.createElement('div');
  el.className = `judge-card ${ev.card.color} ${ev.fail ? 'fail' : 'pass'}`;
  el.style.backgroundImage = `url(art/cards/${ev.card.id}.jpg)`;
  el.innerHTML = `<span class="jc-label">判定 · ${ev.effect}</span>
    <span class="jc-name">${ev.card.name}</span>
    <span class="jc-suit">${ev.card.color === 'red' ? '♥' : '♠'}</span>
    <span class="jc-result">${ev.fail ? '生效' : '通过'}</span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

function banner(text) {
  const host = $('#sgs-banner');
  if (!host) return;
  host.textContent = text;
  host.classList.remove('pop');
  void host.offsetWidth;
  host.classList.add('pop');
}

function floatNumber(n, side, crit) {
  const layer = $('#sgs-fx');
  if (!layer) return;
  const el = document.createElement('div');
  el.className = `dmg-num ${side} ${crit ? 'crit' : ''}`;
  el.textContent = '-' + n;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 900);
}

function sealResult(win, screenshotOnly) {
  const layer = $('#sgs-fx');
  if (!layer) return;
  const mask = document.createElement('div');
  mask.className = 'seal-mask';
  layer.appendChild(mask);
  setTimeout(() => mask.remove(), 1600);
  const el = document.createElement('div');
  el.className = 'win-seal ' + (win ? 'win' : 'lose');
  el.textContent = win ? '胜' : '败';
  layer.appendChild(el);
  setTimeout(() => el.remove(), 1600);
}

function showResult(m) {
  const win = S.local ? m.winner === 'me'
    : (m.winner === S.id || m.winner === 'team' + (S.snap?.players.find(p => p.id === S.id)?.team));
  if (m.winner !== null) { (win ? sfx.win : sfx.lose)(); sealResult(win); }
  if (S.local) {
    const box = $('#result');
    box.classList.add('on');
    box.innerHTML = `<div class="res ${win ? 'win' : 'lose'}">
      <h2>${m.winner === null ? '平局' : win ? '你赢了！' : '被打哭了'}</h2>
      <p>单人练习 · 再来一局？</p>
      <div class="res-btns">
        <button id="res-again">再来一局</button>
        <button id="res-home">回首页</button>
      </div></div>`;
    $('#res-again').onclick = () => {
      box.classList.remove('on');
      S.localDone = false;
      startSolo(S.local.mode);
    };
    $('#res-home').onclick = () => {
      box.classList.remove('on');
      S.inGame = false; S.local = null; S.localDone = false;
      showScreen('home');
    };
    return;
  }
  const box = $('#result');
  box.classList.add('on');
  box.innerHTML = `<div class="res ${win ? 'win' : 'lose'}">
    <h2>${m.winner === null ? '平局' : win ? '胜利！' : '失败…'}</h2>
    <p>${S.mode === 'arena' ? `比分 ${m.score?.[0]} : ${m.score?.[1]}` : ''}</p>
    <button id="res-back">回房间</button></div>`;
  $('#res-back').onclick = () => { S.inGame = false; box.classList.remove('on'); showScreen('lobby'); renderLobby(); };
}

// ---------------- 提示 ----------------
// 自绘确认框：不依赖系统 confirm（APK WebView 里 confirm 需要原生支持，容易失效）
function askConfirm(text, title = '确认') {
  return new Promise(resolve => {
    const dlg = $('#dialog');
    $('#dlg-title').textContent = title;
    $('#dlg-text').textContent = text;
    dlg.classList.add('on');
    const done = (v) => { dlg.classList.remove('on'); $('#dlg-ok').onclick = null; $('#dlg-cancel').onclick = null; resolve(v); };
    $('#dlg-ok').onclick = () => done(true);
    $('#dlg-cancel').onclick = () => done(false);
  });
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
}

// ---------------- 事件绑定 ----------------
function bind() {
  addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('click', e => {
    const t = e.target.closest('.btn, .mode-card, .chip, .skill-card, .card, .skbtn, .mini, .back');
    if (t) sfx.ui();
  }, true);
  $('#c-photo-input').onchange = e => onPhoto(e.target.files[0]);
  $('#c-chaos').oninput = e => {
    S.build.chaos = Number(e.target.value);
    if (S.photo?.src) {
      const sp = makeSprites(S.photo.src, S.build.chaos / 100);
      S.photo.sprite = sp.sprite; S.photo.avatar = sp.avatar;
    }
    renderCreator();
  };
  $('#c-name').oninput = () => { S.build.name = $('#c-name').value; updateBudget(); };
  $('#c-save').onclick = saveChar;
  $('#c-back').onclick = () => showScreen(S.room ? 'lobby' : 'home');
  $('#c-random').onclick = () => recommendBuild();

  $('#btn-create-char').onclick = () => { renderCreator(); showScreen('create'); };
  $('#btn-host').onclick = () => {
    if (PUBLIC_SITE) return toast('公网版没有服务器：点「服务器 改」填房主地址，或用 APK 连局域网');
    send({ t: 'create', mode: S.mode, options: {} });
  };
  $('#btn-solo').onclick = () => startSolo(S.mode);
  $('#diff').addEventListener('click', e => {
    const b = e.target.closest('button[data-d]');
    if (!b) return;
    S.diff = b.dataset.d;
    localStorage.setItem('cc_diff', S.diff);
    $$('#diff button').forEach(x => x.classList.toggle('sel', x === b));
    toast('难度：' + ({ easy: '简单', normal: '普通', hard: '困难' })[S.diff]);
  });
  $('#btn-join').onclick = () => {
    const code = ($('#join-code').value || '').trim().toUpperCase();
    if (code.length < 4) return toast('输入 4 位房间号');
    if (PUBLIC_SITE) return toast('公网版连不了：先点「服务器 改」填房主地址');
    send({ t: 'join', code });
  };
  $('#join-code').oninput = e => { e.target.value = e.target.value.toUpperCase(); };
  $('#btn-ready').onclick = () => {
    const me = S.room?.players.find(p => p.id === S.id);
    send({ t: 'ready', value: !me?.ready });
  };
  $('#btn-start').onclick = () => send({ t: 'start' });
  $('#btn-quit').onclick = async () => {
    const yes = await askConfirm('退出这局？进度不会保存。', '退出对局');
    if (!yes) return;
    try { send({ t: 'leave' }); } catch {}
    S.inGame = false;
    S.local = null; S.localDone = false;
    S.room = null; S.snap = null; S.snapLocal = null;
    S.cardSig = null; S.loopOn = false;
    if (S.inputTimer) { clearInterval(S.inputTimer); S.inputTimer = null; }
    $('#result').classList.remove('on');
    showScreen('home');
  };
  $('#btn-leave').onclick = () => {
    send({ t: 'leave' });
    S.inGame = false; S.room = null; S.local = null; S.localDone = false;
    showScreen('home');
  };
  $('#lobby-code').onclick = () => {
    navigator.clipboard?.writeText(location.origin + ' 房间号 ' + S.room?.code);
    toast('已复制房间号');
  };
  bindTouch();
  bindRetouch();
  bindCrop();
  addEventListener('resize', () => S.renderer?.resize());
}

// 一键生成一个均衡角色（测试 / 懒人用）
function autoChar() {
  S.build.name = S.build.name || '菜鸡' + Math.floor(Math.random() * 90 + 10);
  S.build.stats = { hp: 6, atk: 6, def: 6, spd: 6, crit: 5, energy: 5 };
  recommendBuild();
  if (!validateBuild({ ...S.build, name: S.build.name }).ok) {
    S.build.skills = S.build.skills.slice(0, 3);
  }
  saveChar();
}

// ---------------- 启动 ----------------
function boot() {
  S.name = localStorage.getItem('cc_name') || '';
  S.diff = localStorage.getItem('cc_diff') || 'normal';
  $('#nick').value = S.name;
  $('#nick').oninput = e => { S.name = e.target.value; localStorage.setItem('cc_name', S.name); };
  $$('#diff button').forEach(b => b.classList.toggle('sel', b.dataset.d === S.diff));
  const saved = localStorage.getItem('cc_char');
  if (saved) {
    try {
      const c = JSON.parse(saved);
      S.char = compileCharacter(c);
      S.build = { name: c.name, element: c.element, chaos: c.chaos ?? 65, stats: { ...c.stats }, skills: [...c.skills] };
      S.photo = c.sprite ? { sprite: c.sprite, avatar: c.avatar, cutout: true } : null;
    } catch {}
  }
  bind();
  $('#srv-host').textContent = SERVER;
  $('#ver').textContent = VERSION;
  if (ON_SITE) {
    const back = $('#back-home');
    back.classList.add('on');
    back.href = SITE_HOME;
  }
  $('#btn-srv').onclick = () => {
    const v = prompt('服务器地址（例如 http://192.168.1.5:8080）', SERVER);
    if (!v) return;
    localStorage.setItem('cc_server', v.trim());
    location.search = '?server=' + encodeURIComponent(v.trim());
  };
  if (PUBLIC_SITE) {
    setStatus(false);
    $('#public-note').classList.add('on');
    $('#apk-link').classList.add('on');
    $('#btn-host').disabled = true;
    $('#btn-join').disabled = true;
  } else {
    connect();
  }
  showScreen('home');

  const qp = new URLSearchParams(location.search);
  (async () => {
    if (qp.get('photo')) {
      try {
        const b = await (await fetch(qp.get('photo'))).blob();
        await onPhoto(new File([b], 'photo.jpg', { type: b.type || 'image/jpeg' }));
      } catch { toast('测试图片加载失败'); }
    }
    if (qp.get('auto') === '1') autoChar();
  })();
  if (qp.get('screen') === 'create') { renderCreator(); showScreen('create'); }
  if (qp.get('debug')) {
    const d = document.createElement('pre');
    d.style.cssText = 'position:fixed;left:0;top:0;z-index:999;background:#000c;color:#0f0;font-size:10px;padding:6px;max-width:100%';
    const upd = () => {
      const r = (sel) => { const e = document.querySelector(sel); if (!e) return sel + ':none'; const b = e.getBoundingClientRect(); return `${sel}:x${b.x | 0} w${b.width | 0}`; };
      d.textContent = `iw=${innerWidth} ih=${innerHeight} dpr=${devicePixelRatio} sw=${document.documentElement.scrollWidth}\n`
        + r('.card-box') + '\n' + r('.sec') + '\n' + r('.modes') + '\n' + r('.row') + '\n' + r('.logo');
    };
    document.body.appendChild(d);
    setTimeout(upd, 600);
  }
  if (qp.get('code')) {
    S.joinCode = qp.get('code').toUpperCase();
    $('#join-code').value = S.joinCode;
    const tryJoin = () => {
      if (!S.ws || S.ws.readyState !== 1) return setTimeout(tryJoin, 300);
      send({ t: 'join', code: S.joinCode });
    };
    tryJoin();
  }
  window.__cc = { S, send, startSolo, simSetInput, simSnapshot, showResult, sealResult, act };   // 调试钩子
  addEventListener('error', e => { window.__ccErr = String(e.message); });
  addEventListener('unhandledrejection', e => { window.__ccErr = 'rej:' + String(e.reason); });
}
boot();
