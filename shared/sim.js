// 共享战斗引擎：1v1 格斗 / 团队乱斗 / 卡牌决斗，三种模式共用同一套角色数值。
// 服务端权威运行，客户端只发输入、渲染快照。

export const TICK_MS = 33;          // 30Hz
export const DT = TICK_MS / 1000;

const WORLD = {
  fight: { w: 1280, h: 720 },
  arena: { w: 1600, h: 900 },
  moba: { w: 2000, h: 1000 },
};

const COUNTERS = { 秦: '楚', 楚: '齐', 齐: '赵', 赵: '魏', 魏: '韩', 韩: '燕', 燕: '秦' };

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------------- 创建 ----------------
export function createMatch({ mode, players, options = {}, seed = Date.now() }) {
  const world = WORLD[mode] || WORLD.fight;
  const rng = mulberry32(seed);
  const teamMode = mode === 'arena' || mode === 'moba';

  const ps = players.map((p, i) => {
    const team = teamMode ? (i % 2 === 0 ? 0 : 1) : i;
    const spawn = mode === 'moba'
      ? { x: team === 0 ? 260 : world.w - 260, y: world.h / 2 + ((i >> 1) - 1) * 110 }
      : teamMode
        ? { x: team === 0 ? 220 : world.w - 220, y: world.h / 2 + ((i >> 1) - 1) * 120 }
        : { x: i === 0 ? 300 : world.w - 300, y: world.h / 2 };
    const c = p.char;
    return {
      id: p.id, name: c.name || p.name || '玩家', team,
      char: c,
      x: spawn.x, y: spawn.y, face: i === 0 ? 1 : -1,
      hp: c.maxHp, maxHp: c.maxHp,
      energy: c.maxEnergy * 0.6, maxEnergy: c.maxEnergy,
      shield: 0, shieldUntil: 0,
      cds: {}, buffs: {},
      cc: null, ccUntil: 0,
      invulnUntil: 0,
      dash: null,
      dead: false, respawnAt: 0,
      kills: 0, deaths: 0,
      input: { mx: 0, my: 0, atk: 0, heavy: 0, recall: 0, skills: [], dash: 0 },
      lastAtk: -99, combo: 0, comboUntil: 0, heavyCd: -99,
      kx: 0, ky: 0, stunUntil: 0, lockUntil: 0, swingAnim: 0,
      sprite: c.sprite || null,
      avatar: c.avatar || c.sprite || null,
    };
  });

  const state = {
    mode, t: 0, phase: 'play', winner: null,
    world, rng: null,
    players: ps,
    structures: [], minions: [], nextWave: 10, wave: 0,
    projectiles: [], zones: [], events: [],
    score: teamMode ? [0, 0] : [0, 0],
    target: mode === 'arena' ? (options.targetScore || 8) : 1,
    timeLimit: mode === 'moba' ? 480 : teamMode ? (options.timeLimit || 180) : 120,
    ramp: 1,
    options,
  };
  state.rng = rng;
  if (mode === 'moba') initMoba(state);
  if (mode === 'card') initCard(state, rng);
  return state;
}

// ---------------- 推塔模式 ----------------
const LANES = [0.22, 0.5, 0.78];      // 上路 / 中路 / 下路（占地图高度的比例）

function initMoba(state) {
  const w = state.world;
  state.lanes = LANES.map(f => Math.round(w.h * f));
  state.structures = [
    { id: 'core0', kind: 'core', team: 0, x: 210, y: w.h / 2, r: 60, hp: 3200, maxHp: 3200, atkCd: 0, dead: false },
    { id: 'core1', kind: 'core', team: 1, x: w.w - 210, y: w.h / 2, r: 60, hp: 3200, maxHp: 3200, atkCd: 0, dead: false },
  ];
  state.lanes.forEach((y, i) => {
    for (const team of [0, 1]) {
      state.structures.push({
        id: `t${team}_${i}`, kind: 'tower', team, lane: i,
        x: team === 0 ? 760 : w.w - 760, y, r: 42,
        hp: 1500, maxHp: 1500, atkCd: 0, dead: false,
      });
    }
  });
  state.nextWave = 8;
  const lanes = state.lanes;
  state.bushes = [];
  for (let i = 0; i < 10; i++) {
    const lane = lanes[i % 3];
    state.bushes.push({
      x: 420 + (i % 5) * 300 + (i > 4 ? 140 : 0),
      y: lane + (i % 2 ? 130 : -130),
      r: 46 + (i % 3) * 10,
    });
  }
}

function spawnWave(state) {
  state.wave++;
  const w = state.world;
  state.lanes.forEach((laneY, li) => {
    for (const team of [0, 1]) {
      for (let i = 0; i < 2; i++) {
        state.minions.push({
          id: `m${team}_${state.wave}_${li}_${i}`, team, lane: li,
          x: team === 0 ? 330 + i * 34 : w.w - 330 - i * 34,
          y: laneY + (i ? 26 : -26),
          r: 14, hp: 280 + state.wave * 20, maxHp: 280 + state.wave * 20,
          atk: 22 + state.wave * 1.4, atkCd: 0, speed: 74, dead: false, laneY,
        });
      }
    }
  });
  pushFx(state, { type: 'wave', n: state.wave });
}

function unitTargets(state, team) {
  return [
    ...state.minions.filter(m => !m.dead && m.team !== team),
    ...state.players.filter(p => !p.dead && p.team !== team),
    ...state.structures.filter(s => !s.dead && s.team !== team),
  ];
}
function nearestUnit(state, from, team, range) {
  let best = null, bd = range;
  for (const u of unitTargets(state, team)) {
    const d = Math.hypot(u.x - from.x, u.y - from.y);
    if (d < bd) { bd = d; best = u; }
  }
  return best ? { u: best, d: bd } : null;
}

const UNIT_SRC = { id: null, char: { crit: 0, critDmg: 1.6, lifesteal: 0, atk: 0 } };

function damageUnit(state, srcTeam, srcPlayer, target, amount) {
  if (target.dead) return;
  if (target.char) {                       // 目标是人：走完整伤害流程（含死亡复活）
    applyDamage(state, srcPlayer || UNIT_SRC, target, amount, {});
    return;
  }
  const guarded = target.kind === 'core' && state.structures.some(s => s.kind === 'tower' && s.team === target.team && !s.dead);
  const mul = guarded ? 0.25 : 1;             // 塔没拆完，基地减伤
  const dmg = amount * mul;
  target.hp -= dmg;
  pushFx(state, {
    type: 'hit', x: target.x, y: target.y - (target.r || 20), amount: Math.round(dmg),
    target: target.id || 'unit', owner: srcPlayer?.id, crit: false, structure: !!target.kind,
  });
  if (target.hp <= 0) {
    target.hp = 0; target.dead = true;
    if (!target.kind) pushFx(state, { type: 'unitDie', x: target.x, y: target.y, team: target.team });
    pushFx(state, { type: 'break', x: target.x, y: target.y, kind: target.kind, owner: target.id });
    if (target.kind === 'core') finish(state, 'team' + target.team);
  }
}

function updateMoba(state) {
  const w = state.world;
  if (state.t >= state.nextWave) { spawnWave(state); state.nextWave = state.t + 22; }

  for (const s of state.structures) {
    if (s.dead) continue;
    s.atkCd -= DT;
    if (s.atkCd <= 0) {
      const near = nearestUnit(state, { x: s.x, y: s.y }, s.team, s.kind === 'core' ? 380 : 340);
      if (near) {
        s.atkCd = s.kind === 'core' ? 1.5 : 1.25;
        const dmg = s.kind === 'core' ? 130 : 72;
        damageUnit(state, s.team, null, near.u, dmg);
        pushFx(state, { type: 'bolt', x: s.x, y: s.y - 40, x2: near.u.x, y2: near.u.y, color: s.team === 0 ? '#9fd0b0' : '#e8896a' });
        pushFx(state, { type: 'towerShot', x: s.x, y: s.y - 40, x2: near.u.x, y2: near.u.y, team: s.team });
      }
    }
  }

  for (const m of state.minions) {
    if (m.dead) continue;
    m.atkCd -= DT;
    const enemies = unitTargets(state, m.team);
    let best = null, bd = 999;
    for (const u of enemies) {
      const d = Math.hypot(u.x - m.x, u.y - m.y);
      if (d < bd) { bd = d; best = u; }
    }
    if (best && bd < 46) {
      if (m.atkCd <= 0) {
        m.atkCd = 1.1;
        if (best.kind) damageUnit(state, m.team, null, best, m.atk);
        else damageUnit(state, m.team, null, best, m.atk);
      }
    } else {
      const dir = m.team === 0 ? 1 : -1;
      const tx = best ? best.x : (m.team === 0 ? w.w : 0);
      const ty = best ? best.y : (m.laneY ?? w.h / 2);
      const dx = tx - m.x, dy = ty - m.y;
      const len = Math.hypot(dx, dy) || 1;
      m.x += (dx / len) * m.speed * DT;
      m.y += (dy / len) * m.speed * DT;
    }
  }
  state.minions = state.minions.filter(m => !m.dead || state.t - (m.diedAt || 0) < 0);
  state.minions = state.minions.filter(m => !m.dead);
}

// ---------------- 输入 ----------------
export function setInput(state, pid, input) {
  const p = state.players.find(x => x.id === pid);
  if (!p) return;
  if (state.mode === 'card') return cardInput(state, p, input);
  const prev = p.input;
  const inc = Array.isArray(input.skills) ? input.skills.filter(i => typeof i === 'number' && i >= 0 && i < 4) : [];
  p.input = {
    mx: clamp(Number(input.mx) || 0, -1, 1),
    my: clamp(Number(input.my) || 0, -1, 1),
    atk: input.atk ? 1 : 0,
    heavy: input.heavy ? 1 : 0,
    recall: input.recall ? 1 : 0,
    // 追加：同一帧内多次按键不丢
    skills: [...(prev?.skills || []), ...inc].slice(0, 6),
    dashQueued: (prev?.dashQueued || 0) + (input.dash ? 1 : 0),
  };
}

// ---------------- 主循环 ----------------
export function tick(state) {
  if (state.phase === 'over') return state.events;
  state.events = [];
  state.t += DT;
  if (state.mode === 'card') { cardTick(state); return state.events; }

  const w = state.world;
  for (const p of state.players) {
    // 死亡与复活
    if (p.dead) {
      if ((state.mode === 'arena' || state.mode === 'moba') && state.t >= p.respawnAt) respawn(state, p);
      continue;
    }
    if (p.cc && state.t >= p.ccUntil) p.cc = null;
    if (p.hitChain && state.t - (p.hitChainAt || 0) > 1.2) p.hitChain = 0;
    if (p.shield > 0 && state.t >= p.shieldUntil) p.shield = 0;

    // 泉水回血（靠近自家基地）
    if (state.mode === 'moba') {
      const own = state.structures.find(s => s.kind === 'core' && s.team === p.team && !s.dead);
      if (own && Math.hypot(p.x - own.x, p.y - own.y) < 220) {
        p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.05 * DT);
        p.energy = Math.min(p.maxEnergy, p.energy + p.maxEnergy * 0.05 * DT);
      }
      // 回城读条
      if (p.input.recall) {
        if (!p.recallAt) p.recallAt = state.t;
        const moving = p.input.mx || p.input.my;
        if (moving) p.recallAt = 0;
        else if (state.t - p.recallAt > 3.2) {
          p.recallAt = 0;
          const own2 = state.structures.find(s => s.kind === 'core' && s.team === p.team);
          p.x = (own2 ? own2.x : (p.team === 0 ? 260 : state.world.w - 260)) + (p.team === 0 ? 90 : -90);
          p.y = state.world.h / 2;
          p.hp = p.maxHp; p.energy = p.maxEnergy;
          p.invulnUntil = state.t + 1.2;
          pushFx(state, { type: 'spawn', x: p.x, y: p.y, owner: p.id });
          pushFx(state, { type: 'recall', x: p.x, y: p.y, owner: p.id });
        }
      } else p.recallAt = 0;
    }
    // 能量回复
    p.energy = Math.min(p.maxEnergy, p.energy + p.char.energyRegen * DT);
    // 被动回血
    if (p.char.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * p.char.regen * DT);

    // 冷却
    for (const k in p.cds) p.cds[k] = Math.max(0, p.cds[k] - DT);
    for (const k in p.buffs) { p.buffs[k].until -= DT; if (p.buffs[k].until <= 0) delete p.buffs[k]; }

    // 位移冲刺
    if (p.dash) {
      p.dash.left -= DT;
      p.x += p.dash.vx * DT; p.y += p.dash.vy * DT;
      if (p.dash.left <= 0) p.dash = null;
      p.x = clamp(p.x, 30, w.w - 30); p.y = clamp(p.y, 30, w.h - 30);
      continue;
    }

    // 击退位移
    if (p.kx || p.ky) {
      p.x += p.kx * DT; p.y += p.ky * DT;
      const damp = Math.max(0, 1 - 9 * DT);
      p.kx *= damp; p.ky *= damp;
      if (Math.abs(p.kx) < 4) p.kx = 0;
      if (Math.abs(p.ky) < 4) p.ky = 0;
    }
    p.x = clamp(p.x, 30, w.w - 30);
    p.y = clamp(p.y, 30, w.h - 30);
    if (p.swingAnim > 0) p.swingAnim -= DT;

    const stunned = p.cc === 'stun' || state.t < p.stunUntil || state.t < p.lockUntil;
    if (!stunned) {
      const spd = p.char.spd * (p.buffs.spd?.mul || 1) * (p.cc === 'slow' ? 0.5 : 1);
      let mx = p.input.mx, my = p.input.my;
      const len = Math.hypot(mx, my);
      if (len > 0) { mx /= len; my /= len; }
      p.x += mx * spd * DT;
      p.y += my * spd * DT;
      if (mx !== 0) p.face = mx > 0 ? 1 : -1;

      // 轻攻击三连
      if (p.input.atk && state.t - p.lastAtk > 0.3) {
        lightAttack(state, p);
      }
      // 重攻击
      if (p.input.heavy && state.t - p.heavyCd > 0.85) {
        heavyAttack(state, p);
      }
      // 冲刺（通用闪避）
      if (p.input.dashQueued > 0 && state.t >= (p.cds.dash || 0)) {
        p.cds.dash = state.t + 1.5;
        doDash(p, p.input.mx || p.face, p.input.my || 0, 240, 0.15);
        p.invulnUntil = state.t + 0.13;
        pushFx(state, { type: 'dash', x: p.x, y: p.y, owner: p.id });
      }
      // 技能
      for (const idx of p.input.skills) {
        const sk = p.char.skills.filter(s => s.type !== 'passive')[idx];
        if (sk) useSkill(state, p, sk);
      }
    } else if (p.input.atk || p.input.heavy) {
      // 被控时按键无效
    }
    p.input.atk = 0; p.input.heavy = 0; p.input.skills = [];
    p.input.dashQueued = 0;
  }

  updateProjectiles(state);
  updateZones(state);
  if (state.mode === 'moba') updateMoba(state);

  // 僵持时伤害逐渐升高
  state.ramp = Math.min(2.6, 1 + Math.max(0, (state.t - 45) / 35) * 0.38);

  // 结束判定
  if (state.mode === 'fight') {
    const alive = state.players.filter(p => !p.dead);
    if (alive.length <= 1) finish(state, alive[0]?.id || null);
    else if (state.t >= state.timeLimit) {
      const [a, b] = state.players;
      const ra = a.hp / a.maxHp, rb = b.hp / b.maxHp;
      finish(state, Math.abs(ra - rb) < 0.02 ? null : (ra > rb ? a.id : b.id));
    }
  } else {
    if (state.score[0] >= state.target) finish(state, 'team0');
    else if (state.score[1] >= state.target) finish(state, 'team1');
    else if (state.timeLimit && state.t >= state.timeLimit) {
      finish(state, state.score[0] === state.score[1] ? null : (state.score[0] > state.score[1] ? 'team0' : 'team1'));
    }
  }
  return state.events;
}

function finish(state, winner) {
  state.phase = 'over'; state.winner = winner;
  pushFx(state, { type: 'over', winner });
}

function respawn(state, p) {
  p.dead = false; p.hp = p.maxHp; p.energy = p.char.maxEnergy * 0.5;
  p.shield = 0; p.cc = null; p.cds = {}; p.buffs = {};
  p.x = p.team === 0 ? (state.mode === 'moba' ? 260 : 220) : state.world.w - (state.mode === 'moba' ? 260 : 220);
  p.y = state.world.h / 2 + (Math.random() - 0.5) * 160;
  pushFx(state, { type: 'spawn', x: p.x, y: p.y, owner: p.id });
}

// ---------------- 战斗动作 ----------------
function buffMul(p, key) {
  let m = 1;
  for (const b of Object.values(p.buffs)) if (b[key]) m *= b[key];
  return m;
}

const COMBO_STEPS = [
  { range: 112, arc: 1.35, mul: 0.85, knock: 90, stun: 0.10, cd: 0.30 },
  { range: 120, arc: 1.7, mul: 0.95, knock: 130, stun: 0.12, cd: 0.32 },
  { range: 132, arc: 2.2, mul: 1.45, knock: 330, stun: 0.26, cd: 0.46 },
];

function unitsInRange(state, p, range) {
  if (state.mode !== 'moba') return [];
  const team = p.team;
  return [
    ...state.minions.filter(m => !m.dead && m.team !== team),
    ...state.structures.filter(s => !s.dead && s.team !== team),
  ].filter(u => Math.hypot(u.x - p.x, u.y - p.y) <= range + (u.r || 16));
}

function swingHits(state, p, { range, arc }, onHit) {
  let hit = false;
  for (const e of enemies(state, p)) {
    if (e.dead) continue;
    if (dist(p, e) > range + 34) continue;
    const ang = Math.atan2(e.y - p.y, e.x - p.x);
    const facing = p.face > 0 ? 0 : Math.PI;
    const diff = Math.abs(((ang - facing + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (diff > arc / 2) continue;
    hit = true;
    onHit(e);
  }
  for (const u of unitsInRange(state, p, range)) {
    if (u.kind) {
      damageUnit(state, p.team, p, u, p.char.atk * 1.0);
      hit = true;
    } else {
      damageUnit(state, p.team, p, u, p.char.atk * 1.6);
      hit = true;
    }
  }
  return hit;
}

function lightAttack(state, p) {
  const inChain = state.t < p.comboUntil;
  const step = inChain ? Math.min(p.combo, 2) : 0;
  const cfg = COMBO_STEPS[step];
  p.combo = step + 1 > 2 ? 0 : step + 1;
  p.comboUntil = state.t + cfg.cd + 0.28;
  p.lastAtk = state.t;
  p.swingAnim = 0.16 + step * 0.03;
  pushFx(state, { type: 'swing', x: p.x, y: p.y, owner: p.id, face: p.face, step, heavy: false });

  swingHits(state, p, cfg, (e) => {
    const ang = Math.atan2(e.y - p.y, e.x - p.x);
    applyDamage(state, p, e, p.char.atk * cfg.mul, {
      type: 'basic', knock: cfg.knock, stun: cfg.stun, dir: ang,
    });
  });
}

function heavyAttack(state, p) {
  p.heavyCd = state.t;
  p.lastAtk = state.t;
  p.lockUntil = state.t + 0.22;
  p.swingAnim = 0.3;
  pushFx(state, { type: 'swing', x: p.x, y: p.y, owner: p.id, face: p.face, step: 3, heavy: true });
  const hit = swingHits(state, p, { range: 146, arc: 2.6 }, (e) => {
    const ang = Math.atan2(e.y - p.y, e.x - p.x);
    applyDamage(state, p, e, p.char.atk * 2.1, {
      type: 'heavy', knock: 520, stun: 0.42, dir: ang, guardBreak: true,
    });
  });
  if (!hit) pushFx(state, { type: 'whiff', x: p.x + p.face * 70, y: p.y, owner: p.id });
}

function doDash(p, mx, my, distance, duration) {
  const len = Math.hypot(mx, my) || 1;
  p.dash = { vx: (mx / len) * distance / duration, vy: (my / len) * distance / duration, left: duration };
}

function enemies(state, p) {
  return state.players.filter(o => o.id !== p.id && (state.mode !== 'arena' || o.team !== p.team));
}
function allies(state, p) {
  return state.players.filter(o => state.mode === 'arena' && o.team === p.team);
}

function useSkill(state, p, sk) {
  if ((p.cds[sk.id] || 0) > 0 || p.energy < sk.energy) return;
  p.cds[sk.id] = sk.cd;
  p.energy -= sk.energy;
  pushFx(state, { type: 'cast', x: p.x, y: p.y, owner: p.id, skill: sk.id, color: sk.color || '#fff' });

  const aim = aimPoint(state, p, sk);
  switch (sk.kind) {
    case 'projectile': {
      const dx = aim.x - p.x, dy = aim.y - p.y, len = Math.hypot(dx, dy) || 1;
      state.projectiles.push({
        id: 'pr' + (state.t * 1000 | 0) + Math.random(), x: p.x, y: p.y,
        vx: dx / len * sk.speed, vy: dy / len * sk.speed,
        r: sk.radius || 14, owner: p.id, team: p.team,
        power: sk.power, life: sk.range / sk.speed, color: sk.color || '#fff',
        cc: sk.cc || null, pierce: !!sk.pierce, hit: [],
      });
      break;
    }
    case 'melee': {
      const hits = sk.hits || 1;
      for (const e of enemies(state, p)) {
        if (e.dead) continue;
        const d = dist(p, e);
        if (d > (sk.range || 90) + 18) continue;
        const ang = Math.atan2(e.y - p.y, e.x - p.x);
        const facing = p.face > 0 ? 0 : Math.PI;
        let diff = Math.abs(((ang - facing + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diff > (sk.arc || 1.4) / 2) continue;
        for (let i = 0; i < hits; i++) applyDamage(state, p, e, p.char.atk * sk.power, { type: 'skill', skill: sk.id });
        if (sk.cc) applyCC(state, e, sk.cc);
      }
      pushFx(state, { type: 'slash', x: p.x + p.face * 50, y: p.y, owner: p.id, color: sk.color || '#fff' });
      break;
    }
    case 'aoe': {
      if (sk.selfCenter) {
        for (const e of enemies(state, p)) if (!e.dead && dist(p, e) <= sk.radius) {
          applyDamage(state, p, e, p.char.atk * sk.power, { type: 'skill', skill: sk.id });
          if (sk.cc) applyCC(state, e, sk.cc);
        }
        if (sk.heal) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * sk.heal);
        pushFx(state, { type: 'aoe', x: p.x, y: p.y, r: sk.radius, color: sk.color || '#fff', owner: p.id });
      } else {
        state.zones.push({
          x: aim.x, y: aim.y, r: sk.radius, owner: p.id, team: p.team,
          power: sk.power, cc: sk.cc || null, at: state.t + (sk.delay || 0),
          color: sk.color || '#fff', skill: sk.id, fired: false,
        });
        pushFx(state, { type: 'mark', x: aim.x, y: aim.y, r: sk.radius, color: sk.color || '#fff' });
      }
      break;
    }
    case 'dash': {
      const mx = aim.x - p.x, my = aim.y - p.y;
      doDash(p, mx, my, sk.distance || 220, 0.16);
      if (sk.invuln) p.invulnUntil = state.t + sk.invuln;
      if (sk.power) {
        for (const e of enemies(state, p)) if (!e.dead && dist(p, e) <= (sk.radius || 90)) {
          applyDamage(state, p, e, p.char.atk * sk.power, { type: 'skill', skill: sk.id });
        }
      }
      if (sk.buff) addBuff(p, sk.buff);
      break;
    }
    case 'heal': {
      const targets = [p, ...allies(state, p)].filter(t => !t.dead && dist(p, t) <= (sk.radius || 200));
      for (const t of targets) {
        const amt = t.maxHp * sk.heal * (t.char.healBonus || 1);
        t.hp = Math.min(t.maxHp, t.hp + amt);
        pushFx(state, { type: 'heal', x: t.x, y: t.y, amount: Math.round(amt), owner: t.id });
      }
      break;
    }
    case 'shield': {
      p.shield = Math.max(p.shield, sk.shield);
      p.shieldUntil = state.t + (sk.duration || 4);
      pushFx(state, { type: 'shield', x: p.x, y: p.y, owner: p.id });
      break;
    }
    case 'buff': {
      addBuff(p, sk.buff);
      pushFx(state, { type: 'buff', x: p.x, y: p.y, owner: p.id, color: sk.color || '#fff' });
      break;
    }
    case 'chain': {
      let from = p, hitList = [];
      for (let i = 0; i < (sk.chains || 2); i++) {
        const cands = enemies(state, p).filter(e => !e.dead && !hitList.includes(e) && dist(from, e) <= sk.range);
        if (!cands.length) break;
        cands.sort((a, b) => dist(from, a) - dist(from, b));
        const tgt = cands[0];
        hitList.push(tgt);
        applyDamage(state, p, tgt, p.char.atk * sk.power, { type: 'skill', skill: sk.id });
        pushFx(state, { type: 'bolt', x: from.x, y: from.y, x2: tgt.x, y2: tgt.y, color: sk.color || '#ffe066' });
        from = tgt;
      }
      break;
    }
  }
}

function addBuff(p, buff) {
  for (const k of ['spd', 'def', 'atk']) if (buff[k]) p.buffs[k] = { mul: buff[k], until: buff.duration };
  if (buff.spd) p.buffs.spd = { mul: buff.spd, until: buff.duration };
}

function aimPoint(state, p, sk) {
  const es = enemies(state, p).filter(e => !e.dead);
  const range = sk.range || 400;
  if (sk.selfCenter) return { x: p.x, y: p.y };
  let best = null, bd = 1e9;
  for (const e of es) { const d = dist(p, e); if (d < bd) { bd = d; best = e; } }
  if (best && bd <= range) return { x: best.x, y: best.y };
  return { x: p.x + p.face * Math.min(range, 300), y: p.y };
}

function applyCC(state, target, cc) {
  target.cc = cc.type;
  target.ccUntil = state.t + cc.duration;
  pushFx(state, { type: 'cc', x: target.x, y: target.y, kind: cc.type, owner: target.id });
}

function applyDamage(state, src, tgt, raw, meta = {}) {
  if (tgt.dead || state.t < tgt.invulnUntil) return 0;
  if (meta.knock) {
    const a = meta.dir ?? Math.atan2(tgt.y - src.y, tgt.x - src.x);
    tgt.kx += Math.cos(a) * meta.knock;
    tgt.ky += Math.sin(a) * meta.knock;
  }
  if (meta.stun) {
    const chained = state.t < tgt.stunUntil;
    const dur = meta.stun * (chained ? 0.4 : 1);
    tgt.stunUntil = Math.max(tgt.stunUntil, state.t + dur);
    tgt.hitChain = (tgt.hitChain || 0) + 1;
    tgt.hitChainAt = state.t;
  }
  const crit = state.rng() < src.char.crit;
  let dmg = raw * (crit ? src.char.critDmg : 1) * state.ramp;
  const defMul = tgt.char.def * buffMul(tgt, 'def');
  dmg *= (1 - Math.min(0.55, defMul));
  dmg = Math.max(1, dmg);
  let absorbed = 0;
  if (tgt.shield > 0) { absorbed = Math.min(tgt.shield, dmg); tgt.shield -= absorbed; dmg -= absorbed; }
  tgt.hp -= dmg;
  if (src.char.lifesteal > 0 && dmg > 0) src.hp = Math.min(src.maxHp, src.hp + dmg * src.char.lifesteal);
  pushFx(state, {
    type: 'hit', x: tgt.x, y: tgt.y - 40, amount: Math.round(dmg),
    crit, target: tgt.id, owner: src.id, skill: meta.skill || null, absorbed: Math.round(absorbed),
  });
  tgt.recallAt = 0;
  if (tgt.hp <= 0) killPlayer(state, src, tgt);
  return dmg;
}

function killPlayer(state, src, tgt) {
  tgt.hp = 0; tgt.dead = true; tgt.deaths++;
  if (src) src.kills++;
  pushFx(state, { type: 'death', x: tgt.x, y: tgt.y, owner: tgt.id, killer: src?.id });
  if (state.mode === 'arena' || state.mode === 'moba') {
    tgt.respawnAt = state.t + (state.mode === 'moba' ? 8 : 4);
    pushFx(state, { type: 'score', team: tgt.team, score: [...state.score] });
    if (state.mode === 'arena') state.score[tgt.team]++;
  }
}

function updateProjectiles(state) {
  const w = state.world;
  for (const pr of state.projectiles) {
    pr.x += pr.vx * DT; pr.y += pr.vy * DT; pr.life -= DT;
    if (pr.life <= 0 || pr.x < 0 || pr.x > w.w || pr.y < 0 || pr.y > w.h) { pr.dead = true; continue; }
    const owner = state.players.find(p => p.id === pr.owner);
    if (!owner) { pr.dead = true; continue; }
    if (state.mode === 'moba') {
      for (const u of [...state.minions.filter(m => !m.dead && m.team !== owner.team),
        ...state.structures.filter(s => !s.dead && s.team !== owner.team)]) {
        if (Math.hypot(pr.x - u.x, pr.y - u.y) < pr.r + (u.r || 16)) {
          damageUnit(state, owner.team, owner, u, owner.char.atk * pr.power * 0.7);
          if (!pr.pierce) pr.dead = true;
        }
      }
    }
    for (const e of enemies(state, owner)) {
      if (e.dead || pr.hit.includes(e.id)) continue;
      if (dist(pr, e) < pr.r + 26) {
        applyDamage(state, owner, e, owner.char.atk * pr.power, { skill: 'projectile' });
        if (pr.cc) applyCC(state, e, pr.cc);
        pr.hit.push(e.id);
        if (!pr.pierce) pr.dead = true;
      }
    }
  }
  state.projectiles = state.projectiles.filter(p => !p.dead);
}

function updateZones(state) {
  for (const z of state.zones) {
    if (z.fired) continue;
    if (state.t >= z.at) {
      z.fired = true;
      const owner = state.players.find(p => p.id === z.owner);
      if (owner) for (const e of enemies(state, owner)) {
        if (!e.dead && dist(z, e) <= z.r + 20) {
          applyDamage(state, owner, e, owner.char.atk * z.power, { skill: z.skill });
          if (z.cc) applyCC(state, e, z.cc);
        }
      }
      pushFx(state, { type: 'aoe', x: z.x, y: z.y, r: z.r, color: z.color, owner: z.owner });
    }
  }
  state.zones = state.zones.filter(z => !z.fired);
}

function pushFx(state, ev) { state.events.push(ev); }

// ---------------- 卡牌模式（战国杀 1v1）----------------
// 阶段：判定 → 摸牌 → 出牌 → 结束（弃牌）；牌名取战国典故
// 牌：伐/避/药/誓师酒、战国锦囊、战国装备；有距离、攻击范围、每回合「伐」次数
const CARD_DEFS = [
  // 基本牌
  { id: 'sha', name: '伐', type: 'basic', color: 'black', n: 14, range: 1, text: '出兵征伐：对距离内敌人造成 1 点伤害，可被【避】抵消' },
  { id: 'shan', name: '避', type: 'basic', color: 'red', n: 10, text: '避其锋芒：响应【伐】或【弩阵齐射】' },
  { id: 'tao', name: '药', type: 'basic', color: 'red', n: 7, text: '汤药疗伤：回复 1 点体力，濒死时可自救' },
  { id: 'jiu', name: '誓师酒', type: 'basic', color: 'black', n: 2, text: '壮行：本回合下一张【伐】伤害 +1' },
  // 锦囊
  { id: 'wuzhong', name: '毛遂自荐', type: 'trick', color: 'red', n: 5, text: '脱颖而出：摸 2 张牌' },
  { id: 'juedou', name: '叫阵', type: 'trick', color: 'black', n: 3, text: '阵前叫战：双方轮流出【伐】，先不出者受 1 点伤害' },
  { id: 'guohe', name: '断粮道', type: 'trick', color: 'black', n: 3, text: '长平断粮：弃掉对方一张牌' },
  { id: 'shunshou', name: '鸡鸣狗盗', type: 'trick', color: 'red', n: 2, text: '孟尝君门客：获得对方一张牌' },
  { id: 'nanman', name: '合纵攻秦', type: 'trick', color: 'black', n: 2, text: '六国合纵：对方需出【伐】，否则受 1 点伤害' },
  { id: 'wanjian', name: '弩阵齐射', type: 'trick', color: 'red', n: 2, text: '秦弩列阵：对方需出【避】，否则受 1 点伤害' },
  { id: 'taoyuan', name: '歃血为盟', type: 'trick', color: 'red', n: 2, text: '诸侯会盟：回复 1 点体力' },
  { id: 'lebu', name: '反间计', type: 'trick', color: 'red', n: 2, text: '纵横之术：置于对方阵前，判定为黑则其跳过出牌阶段' },
  { id: 'bingliang', name: '绝粮', type: 'trick', color: 'black', n: 2, text: '围城断粮：置于对方阵前，判定为黑则其跳过摸牌阶段' },
  { id: 'wanbi', name: '完璧归赵', type: 'trick', color: 'red', n: 2, text: '蔺相如：弃对方一张牌，自己摸一张' },
  { id: 'changping', name: '长平之围', type: 'trick', color: 'black', n: 2, text: '围而不攻：对方跳过下个出牌阶段' },
  { id: 'shandian', name: '火牛阵', type: 'trick', color: 'black', n: 2, text: '田单火牛：置于自己阵前，判定为黑则受 3 点伤害，否则转给对方' },
  // 装备
  { id: 'hezong', name: '远交近攻', type: 'trick', color: 'black', n: 2, text: '范雎之策：对方弃一张牌，你摸一张' },
  { id: 'lianheng', name: '连横破纵', type: 'trick', color: 'red', n: 2, text: '张仪之说：获得对方装备区一张牌' },
  { id: 'hufu', name: '胡服骑射', type: 'trick', color: 'red', n: 2, text: '赵武灵王：本回合【伐】不限次数' },
  { id: 'tuntian', name: '屯田', type: 'trick', color: 'red', n: 2, text: '耕战之策：摸 1 张并回复 1 点体力' },
  { id: 'jitun', name: '急行军', type: 'trick', color: 'black', n: 2, text: '本回合摸牌阶段已结束：立即摸 2 张，但失去 1 点体力' },
  { id: 'zongheng', name: '纵横捭阖', type: 'trick', color: 'black', n: 1, text: '苏秦张仪之术：把对方一张手牌变成你的' },
  { id: 'shuanggou', name: '越甲吞吴', type: 'trick', color: 'black', n: 1, text: '勾践卧薪：对方每有一件装备，就受 1 点伤害' },
  { id: 'shenniu', name: '神牛阵', type: 'trick', color: 'red', n: 1, text: '齐之技击：造成 2 点伤害，无法用【避】抵消' },
  { id: 'ganjiang', name: '干将莫邪', type: 'equip', slot: 'weapon', range: 3, color: 'black', n: 1, text: '攻击范围 3，命中后对方弃 1 张牌' },
  { id: 'yuanyang', name: '鸳鸯阵', type: 'equip', slot: 'armor', color: 'red', n: 1, text: '每次受到伤害减 1（每回合最多 2 次）' },
  { id: 'baili', name: '百里马', type: 'equip', slot: 'horse', color: 'red', n: 1, text: '你算别人的距离 -2' },
  { id: 'jueying', name: '绝影', type: 'equip', slot: 'horse', color: 'black', n: 1, text: '别人算你的距离 +2' },
  { id: 'crossbow', name: '秦弩', type: 'equip', slot: 'weapon', range: 1, color: 'black', n: 1, text: '攻击范围 1，本回合【伐】不限次数' },
  { id: 'qinggang', name: '越王剑', type: 'equip', slot: 'weapon', range: 2, color: 'black', n: 1, text: '攻击范围 2，无视对方护甲' },
  { id: 'bagua', name: '鱼鳞阵', type: 'equip', slot: 'armor', color: 'black', n: 2, text: '需要出【避】时判定，红色视为打出【避】' },
  { id: 'renwang', name: '犀甲', type: 'equip', slot: 'armor', color: 'black', n: 1, text: '黑色的【伐】对你无效' },
  { id: 'dilu', name: '驷马', type: 'equip', slot: 'horse', color: 'black', n: 1, text: '千乘之国：别人算你的距离 +1' },
  { id: 'chitu', name: '追风', type: 'equip', slot: 'horse', color: 'red', n: 1, text: '快马轻骑：你算别人的距离 -1' },
];

function shuffleArr(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function buildDeck(rng) {
  const deck = [];
  for (const def of CARD_DEFS) {
    for (let i = 0; i < def.n; i++) {
      deck.push({
        uid: def.id + '_' + i,
        id: def.id, name: def.name, type: def.type, color: def.color,
        slot: def.slot, range: def.range || 1, text: def.text,
      });
    }
  }
  return shuffleArr(deck, rng);
}

function initCard(state, rng) {
  state.card = {
    deck: buildDeck(rng),
    discard: [],
    turn: 0,
    round: 1,
    phase: 'play',
    pending: null,
    log: [],
    winner: null,
    shaUsed: 0,
    jiuBuff: false,
  };
  state.players.forEach((p, i) => {
    p.lock = {};                                  // 锁定技开关
    for (const sk of p.char.skills.filter(s => s.type === 'passive')) {
      for (const k of Object.keys(sk.passive || {})) p.lock[k] = (p.lock[k] || 0) + sk.passive[k];
    }
    p.maxHp = Math.max(3, Math.min(10, Math.round((p.char.maxHp || 1000) / 140)));   // 3~10 点体力
    p.hp = p.maxHp;
    p.hand = [];
    p.equip = { weapon: null, armor: null, horse: null };
    p.judge = [];
    p.skipPlay = false;
    p.skipDraw = false;
    p.dead = false;
    p.team = i;
    p.skills = [];
    for (const sk of p.char.skills.filter(s => s.type !== 'passive')) p.skills.push({ ...sk, kind: 'skill' });
    for (let k = 0; k < 4; k++) cardDraw(state, p, 1);
  });
  beginTurn(state, state.players[0]);
}

function cardDraw(state, p, n = 1) {
  const c = state.card;
  for (let i = 0; i < n; i++) {
    if (!c.deck.length) { c.deck = shuffleArr(c.discard, state.rng); c.discard = []; }
    if (!c.deck.length) return;
    if (p.hand.length >= 12) { c.discard.push(c.deck.pop()); continue; }
    p.hand.push(c.deck.pop());
    state.events.push({ type: 'cardDraw', by: p.id });
  }
}

const cardLog = (c, text) => { c.log.push(text); if (c.log.length > 40) c.log.shift(); c.logDirty = true; };

function cardDistance(state, from, to) {
  let d = 1;
  const toh = to.equip.horse, froh = from.equip.horse;
  if (toh && toh.id === 'dilu') d += 1;
  if (toh && toh.id === 'jueying') d += 1;
  if (froh && froh.id === 'chitu') d -= 1;
  if (froh && froh.id === 'baili') d -= 1;
  return Math.max(1, d);
}
function attackRange(p) {
  return Math.max(1, p.equip.weapon?.range || 1);
}

function beginTurn(state, p) {
  const c = state.card;
  c.phase = 'judge';
  c.pending = null;
  c.shaUsed = 0;
  c.jiuBuff = false;
  c.unlimitedSha = false;
  p.armorGuard = 0;
  c.active = p.id;
  cardLog(c, `${p.name} 的回合`);
  judgePhase(state, p);
  if (state.card.phase === 'over') return;
  if (p.skipPlay) {
    cardLog(c, `${p.name} 被围，跳过出牌阶段`);
    p.skipPlay = false;
    c.phase = 'play';
    c.skillsUsed = c.skillsUsed || {};
    c.skillsUsed[p.id] = [];
    p.guardUsed = false;
    state.events.push({ type: 'turn', player: p.id });
    return;
  }
  if (!p.skipDraw) cardDraw(state, p, 2 + (p.lock?.swiftcard ? 1 : 0));
  p.skipDraw = false;
  if (p.lock?.regen && p.hp < p.maxHp) { p.hp += 1; cardLog(c, `${p.name} 回春：回复 1 点体力`); }
  c.phase = 'play';
  c.failCount = 0;
  c.skillsUsed = c.skillsUsed || {};
  c.skillsUsed[p.id] = [];
  p.guardUsed = false;
  state.events.push({ type: 'turn', player: p.id });
}

function judgePhase(state, p) {
  const c = state.card;
  for (const card of [...p.judge]) {
    p.judge.splice(p.judge.indexOf(card), 1);
    c.discard.push(card);
    const judged = judgeDraw(state, p);
    if (card.id === 'lebu') {
      const fail = judged.color === 'black';
      state.events.push({ type: 'judge', player: p.id, card: { id: judged.id, name: judged.name, color: judged.color }, effect: '反间计', fail });
      if (fail) { p.skipPlay = true; cardLog(c, `${p.name} 反间计生效，跳过出牌`); }
      else cardLog(c, `${p.name} 反间计判定通过`);
    } else if (card.id === 'bingliang') {
      const fail = judged.color === 'black';
      state.events.push({ type: 'judge', player: p.id, card: { id: judged.id, name: judged.name, color: judged.color }, effect: '绝粮', fail });
      if (fail) { p.skipDraw = true; cardLog(c, `${p.name} 绝粮生效，跳过摸牌`); }
      else cardLog(c, `${p.name} 绝粮判定通过`);
    } else if (card.id === 'shandian') {
      const fail = judged.color === 'black';
      state.events.push({ type: 'judge', player: p.id, card: { id: judged.id, name: judged.name, color: judged.color }, effect: '火牛阵', fail });
      if (fail) {
        cardLog(c, `${p.name} 火牛阵命中，受 3 点伤害`);
        damageCard(state, p, 3, null);
      } else {
        const foe = state.players.find(x => x.id !== p.id);
        if (foe) { foe.judge.push(card); cardLog(c, `火牛阵传给 ${foe.name}`); }
      }
    }
  }
}

function judgeDraw(state, p) {
  const c = state.card;
  if (!c.deck.length) { c.deck = shuffleArr(c.discard, state.rng); c.discard = []; }
  const card = c.deck.pop() || { id: 'sha', color: 'black', name: '杀' };
  c.discard.push(card);
  return card;
}

function damageCard(state, target, amount, src) {
  const c = state.card;
  if (target.lock?.guard && !target.guardUsed) {
    target.guardUsed = true;
    amount = Math.max(0, amount - 1);
    cardLog(c, `${target.name} 铁卫：本次伤害 -1`);
    if (amount === 0) return;
  }
  if (target.equip?.armor?.id === 'yuanyang' && (target.armorGuard || 0) < 2) {
    target.armorGuard = (target.armorGuard || 0) + 1;
    amount = Math.max(0, amount - 1);
    cardLog(c, `${target.name} 鸳鸯阵：本次伤害 -1`);
    if (amount === 0) return;
  }
  if (target.armorTemp > 0) {
    target.armorTemp -= 1;
    cardLog(c, `${target.name} 的护甲挡下 1 点伤害`);
    return;
  }
  target.hp -= amount;
  state.events.push({ type: 'hit', x: 0, y: 0, amount, target: target.id, owner: src?.id, crit: amount >= 2 });
  if (target.hp <= 0) dying(state, target, src);
}

function dying(state, p, src) {
  const c = state.card;
  const tao = p.hand.findIndex(x => x.id === 'tao');
  if (tao >= 0) {
    const card = p.hand.splice(tao, 1)[0];
    c.discard.push(card);
    p.hp += 1;
    cardLog(c, `${p.name} 使用【药】自救`);
    return;
  }
  p.hp = 0;
  p.dead = true;
  state.events.push({ type: 'die', player: p.id });
  c.phase = 'over';
  c.winner = src ? src.id : (state.players.find(x => x.id !== p.id)?.id || null);
  state.phase = 'over';
  state.winner = c.winner;
  state.events.push({ type: 'over', winner: c.winner });
}

function cardInput(state, p, input) {
  const c = state.card;
  if (!c || c.phase === 'over' || p.dead) return;
  const active = state.players[c.turn];

  if (input.type === 'end') {
    if (c.phase === 'react' && c.pending?.target === p.id) resolvePending(state, false);
    else if (c.phase === 'play' && active.id === p.id) endTurn(state);
    return;
  }
  if (input.type === 'skill') {
    const sk = (p.skills || [])[input.idx];
    if (!sk || c.phase !== 'play' || active.id !== p.id) return;
    const used = c.skillsUsed?.[p.id] || [];
    if (used.includes(sk.id)) return fail(state, '这个技能本回合用过了');
    const foe = state.players.find(x => x.id !== p.id);
    used.push(sk.id);
    c.skillsUsed[p.id] = used;
    const kind = sk.kind;
    if (kind === 'heal') { p.hp = Math.min(p.maxHp, p.hp + 1); cardLog(c, `${p.name} 发动【${sk.name}】，回复 1 点体力`); }
    else if (kind === 'shield' || kind === 'buff') { p.armorTemp = (p.armorTemp || 0) + 1; cardLog(c, `${p.name} 发动【${sk.name}】，获得 1 点护甲`); }
    else if (kind === 'dash') { cardDraw(state, p, 1); cardLog(c, `${p.name} 发动【${sk.name}】，摸 1 张牌`); }
    else { damageCard(state, foe, 1, p); cardLog(c, `${p.name} 发动【${sk.name}】，造成 1 点伤害`); }
    return;
  }
  if (input.type !== 'play') return;
  const card = p.hand[input.idx];
  if (!card) return;

  // 响应阶段：只能出【闪】/【杀】
  if (c.phase === 'react') {
    if (c.pending?.target !== p.id) return;
    const need = c.pending.need;
    if (need === 'shan' && card.id === 'shan') {
      p.hand.splice(input.idx, 1); c.discard.push(card);
      cardLog(c, `${p.name} 打出【避】`);
      resolvePending(state, true);
      return;
    }
    if (need === 'sha' && card.id === 'sha') {
      p.hand.splice(input.idx, 1); c.discard.push(card);
      cardLog(c, `${p.name} 打出【伐】`);
      resolvePending(state, true);
      return;
    }
    return;
  }
  if (c.phase !== 'play' || active.id !== p.id) return;

  // 出牌
  if (card.id === 'sha') {
    const foe = state.players.find(x => x.id !== p.id);
    if (c.shaUsed >= 1 && p.equip.weapon?.id !== 'crossbow' && !c.unlimitedSha) {
      return fail(state, '本回合【伐】已用完');
    }
    if (cardDistance(state, p, foe) > attackRange(p)) return fail(state, '距离不够');
    p.hand.splice(input.idx, 1); c.discard.push(card);
    state.events.push({ type: 'cardPlay', by: p.id, card: { id: card.id, name: card.name, type: card.type, color: card.color } });
    c.shaUsed++;
    let dmg = 1 + (c.jiuBuff ? 1 : 0);
    if (p.char.state && foe.char.state && COUNTERS[p.char.state] === foe.char.state) {
      dmg += 1;
      cardLog(c, `${p.name} 势力克制 ${foe.name}，伤害 +1`);
    }
    if (p.lock?.hawk && state.rng() < 0.3) { dmg += 1; cardLog(c, `${p.name} 鹰视：伤害 +1`); }
    c.jiuBuff = false;
    cardLog(c, `${p.name} 对 ${foe.name} 使用【伐】`);
    c.pending = { kind: 'sha', from: p.id, target: foe.id, need: 'shan', dmg, card };
    c.phase = 'react';
    return;
  }
  if (card.id === 'tao') {
    if (p.hp >= p.maxHp) return fail(state, '体力已满');
    p.hand.splice(input.idx, 1); c.discard.push(card);
    p.hp = Math.min(p.maxHp, p.hp + 1);
    cardLog(c, `${p.name} 使用【药】`);
    state.events.push({ type: 'cardPlay', by: p.id, card: { id: card.id, name: card.name, type: card.type, color: card.color } });
    return;
  }
  if (card.id === 'jiu') {
    p.hand.splice(input.idx, 1); c.discard.push(card);
    state.events.push({ type: 'cardPlay', by: p.id, card: { id: card.id, name: card.name, type: card.type, color: card.color } });
    c.jiuBuff = true;
    cardLog(c, `${p.name} 使用【酒】，下一张【杀】伤害 +1`);
    return;
  }
  if (card.type === 'equip') {
    p.hand.splice(input.idx, 1);
    state.events.push({ type: 'cardPlay', by: p.id, card: { id: card.id, name: card.name, type: card.type, color: card.color } });
    const old = p.equip[card.slot];
    if (old) c.discard.push(old);
    p.equip[card.slot] = card;
    cardLog(c, `${p.name} 装备【${card.name}】`);
    return;
  }
  if (card.type === 'trick') {
    const foe = state.players.find(x => x.id !== p.id);
    p.hand.splice(input.idx, 1); c.discard.push(card);
    state.events.push({ type: 'cardPlay', by: p.id, card: { id: card.id, name: card.name, type: card.type, color: card.color } });
    if (p.lock?.scheme) { cardDraw(state, p, 1); cardLog(c, `${p.name} 谋略：摸 1 张牌`); }
    switch (card.id) {
      case 'wuzhong': cardDraw(state, p, 2); cardLog(c, `${p.name} 使用【无中生有】`); break;
      case 'taoyuan': p.hp = Math.min(p.maxHp, p.hp + 1); cardLog(c, `${p.name} 使用【桃园结义】`); break;
      case 'guohe': {
        const pool = [...foe.hand.map((x, i) => ({ where: 'hand', i })), ...Object.values(foe.equip).filter(Boolean).map((x) => ({ where: 'equip', card: x }))];
        if (!pool.length) { cardLog(c, `${foe.name} 没有牌`); break; }
        const pick = pool[Math.floor(state.rng() * pool.length)];
        if (pick.where === 'hand') c.discard.push(foe.hand.splice(pick.i, 1)[0]);
        else { c.discard.push(pick.card); foe.equip[pick.card.slot] = null; }
        cardLog(c, `${p.name} 过河拆桥，弃掉 ${foe.name} 一张牌`);
        break;
      }
      case 'shunshou': {
        const pool = [...foe.hand.map((x, i) => ({ where: 'hand', i })), ...Object.values(foe.equip).filter(Boolean).map((x) => ({ where: 'equip', card: x }))];
        if (!pool.length) { cardLog(c, `${foe.name} 没有牌`); break; }
        const pick = pool[Math.floor(state.rng() * pool.length)];
        if (pick.where === 'hand') p.hand.push(foe.hand.splice(pick.i, 1)[0]);
        else { p.hand.push(pick.card); foe.equip[pick.card.slot] = null; }
        cardLog(c, `${p.name} 顺手牵羊，获得 ${foe.name} 一张牌`);
        break;
      }
      case 'juedou': {
        c.pending = { kind: 'duel', from: p.id, target: foe.id, need: 'sha', dmg: 1, turns: 0 };
        c.phase = 'react';
        cardLog(c, `${p.name} 向 ${foe.name} 发起【决斗】`);
        break;
      }
      case 'nanman': {
        if (foe.hand.some(x => x.id === 'sha')) {
          c.pending = { kind: 'nanman', from: p.id, target: foe.id, need: 'sha', dmg: 1 };
          c.phase = 'react';
          cardLog(c, `【南蛮入侵】：${foe.name} 需要出【伐】`);
        } else { damageCard(state, foe, 1, p); cardLog(c, `【南蛮入侵】命中 ${foe.name}`); }
        break;
      }
      case 'wanjian': {
        if (foe.hand.some(x => x.id === 'shan')) {
          c.pending = { kind: 'wanjian', from: p.id, target: foe.id, need: 'shan', dmg: 1 };
          c.phase = 'react';
          cardLog(c, `【万箭齐发】：${foe.name} 需要出【闪】`);
        } else { damageCard(state, foe, 1, p); cardLog(c, `【万箭齐发】命中 ${foe.name}`); }
        break;
      }
      case 'hezong': {
        const pool = [...foe.hand.map((x, i) => ({ where: 'hand', i })), ...Object.values(foe.equip).filter(Boolean).map((x) => ({ where: 'equip', card: x }))];
        if (pool.length) {
          const pick = pool[Math.floor(state.rng() * pool.length)];
          if (pick.where === 'hand') c.discard.push(foe.hand.splice(pick.i, 1)[0]);
          else { c.discard.push(pick.card); foe.equip[pick.card.slot] = null; }
        }
        cardDraw(state, p, 1);
        cardLog(c, `${p.name} 远交近攻：弃对方一张，自己摸一张`);
        break;
      }
      case 'lianheng': {
        const eqs = Object.values(foe.equip).filter(Boolean);
        if (!eqs.length) { cardLog(c, `${foe.name} 没有装备`); break; }
        const pick = eqs[Math.floor(state.rng() * eqs.length)];
        foe.equip[pick.slot] = null;
        p.hand.push(pick);
        cardLog(c, `${p.name} 连横破纵：夺走 ${foe.name} 的【${pick.name}】`);
        break;
      }
      case 'hufu': {
        c.unlimitedSha = true;
        c.shaUsed = 0;
        cardLog(c, `${p.name} 胡服骑射：本回合【伐】不限次数`);
        break;
      }
      case 'tuntian': {
        cardDraw(state, p, 1);
        if (p.hp < p.maxHp) p.hp += 1;
        cardLog(c, `${p.name} 屯田：摸 1 张并回复 1 点体力`);
        break;
      }
      case 'jitun': {
        cardDraw(state, p, 2);
        damageCard(state, p, 1, null);
        cardLog(c, `${p.name} 急行军：摸 2 张，损失 1 点体力`);
        break;
      }
      case 'zongheng': {
        if (!foe.hand.length) { cardLog(c, `${foe.name} 没有手牌`); break; }
        const pick = Math.floor(state.rng() * foe.hand.length);
        p.hand.push(foe.hand.splice(pick, 1)[0]);
        cardLog(c, `${p.name} 纵横捭阖：夺走 ${foe.name} 一张手牌`);
        break;
      }
      case 'shuanggou': {
        const n = Object.values(foe.equip).filter(Boolean).length;
        if (n === 0) { cardLog(c, `${foe.name} 没有装备，越甲吞吴无效`); break; }
        damageCard(state, foe, n, p);
        cardLog(c, `${p.name} 越甲吞吴：${foe.name} 有 ${n} 件装备，受 ${n} 点伤害`);
        break;
      }
      case 'shenniu': {
        damageCard(state, foe, 2, p);
        cardLog(c, `${p.name} 神牛阵：${foe.name} 受 2 点伤害（不可避）`);
        break;
      }
      case 'wanbi': {
        const pool = [...foe.hand.map((x, i) => ({ where: 'hand', i })), ...Object.values(foe.equip).filter(Boolean).map((x) => ({ where: 'equip', card: x }))];
        if (pool.length) {
          const pick = pool[Math.floor(state.rng() * pool.length)];
          if (pick.where === 'hand') c.discard.push(foe.hand.splice(pick.i, 1)[0]);
          else { c.discard.push(pick.card); foe.equip[pick.card.slot] = null; }
        }
        cardDraw(state, p, 1);
        cardLog(c, `${p.name} 完璧归赵：弃对方一张，自己摸一张`);
        break;
      }
      case 'changping': {
        foe.skipPlay = true;
        cardLog(c, `${p.name} 长平之围：${foe.name} 下回合无法出牌`);
        break;
      }
      case 'lebu': case 'bingliang': {
        foe.judge.push(card);
        cardLog(c, `${p.name} 对 ${foe.name} 使用【${card.name}】`);
        break;
      }
      case 'shandian': {
        p.judge.push(card);
        cardLog(c, `${p.name} 将【闪电】置于自己判定区`);
        break;
      }
    }
    return;
  }
}

function fail(state, msg) {
  state.events.push({ type: 'fail', text: msg });
  state.card.lastFail = { text: msg, t: state.t };
  cardLog(state.card, msg);
  const c = state.card;
  c.failCount = (c.failCount || 0) + 1;
  // 连续失败太多次，等于这回合没事可做，防止死循环
  if (c.failCount >= 3 && c.phase === 'play') {
    c.failCount = 0;
    endTurn(state);
  }
}

function resolvePending(state, dodged) {
  const c = state.card;
  const pend = c.pending;
  c.pending = null;
  c.phase = 'play';
  if (!pend) return;
  const attacker = state.players.find(x => x.id === pend.from);
  const target = state.players.find(x => x.id === pend.target);

  if (pend.kind === 'duel' && dodged) {
    // 决斗：对方出了杀，轮到我出
    const other = state.players.find(x => x.id !== pend.from);
    c.pending = { ...pend, from: other.id, target: attacker.id, turns: (pend.turns || 0) + 1 };
    c.phase = 'react';
    return;
  }
  if (dodged) {
    cardLog(c, `${target.name} 抵消了这次攻击`);
    return;
  }
  // 防具
  let dmg = pend.dmg || 1;
  if (!dodged && target.equip.armor) {
    if (target.equip.armor.id === 'bagua') {
      const judged = judgeDraw(state, target);
      if (judged.color === 'red') { cardLog(c, `${target.name} 鱼鳞阵判定成功，视为出【避】`); return; }
    }
    if (target.equip.armor.id === 'renwang' && pend.kind === 'sha' && pend.card?.color === 'black') {
      cardLog(c, `犀甲挡下黑色【伐】`);
      return;
    }
  }
  damageCard(state, target, dmg, attacker);
  cardLog(c, `${target.name} 受到 ${dmg} 点伤害`);
  if (attacker?.equip?.weapon?.id === 'ganjiang' && !target.dead && target.hand.length) {
    c.discard.push(target.hand.pop());
    cardLog(c, `干将莫邪：${target.name} 弃 1 张牌`);
  }
  if (attacker?.lock?.vamp && attacker.hp < attacker.maxHp) {
    attacker.hp += 1;
    cardLog(c, `${attacker.name} 嗜血：回复 1 点体力`);
  }
  if (c.phase !== 'over' && pend.kind === 'duel') {
    // 决斗继续：轮到另一方出杀
    const other = state.players.find(x => x.id !== pend.target);
    if (other && other.id === pend.from) return;
  }
}

function endTurn(state) {
  const c = state.card;
  const p = state.players[c.turn];
  // 弃牌到体力上限
  while (p.hand.length > p.maxHp) c.discard.push(p.hand.pop());
  p.skipPlay = false;
  c.turn = (c.turn + 1) % state.players.length;
  if (c.turn === 0) c.round++;
  beginTurn(state, state.players[c.turn]);
}

function cardTick(state) {
  const c = state.card;
  if (!c || c.phase === 'over') return;
  if (c.pending) {
    c.pending.t = (c.pending.t || 0) + DT;
    if (c.pending.t > 8) {
      const target = state.players.find(x => x.id === c.pending.target);
      const need = c.pending.need;
      // 超时自动用八卦阵/放弃
      cardLog(c, `${target.name} 超时未响应`);
      resolvePending(state, false);
    }
  }
}

// ---------------- 快照 ----------------
export function snapshot(state, viewerId = null) {
  if (state.mode === 'card') {
    const c = state.card || {};
    return {
      mode: 'card', phase: c.phase === 'over' ? 'over' : c.phase, t: state.t,
      turn: c.turn, round: c.round, active: c.active,
      winner: c.winner, pending: c.pending ? { ...c.pending, card: undefined } : null,
      players: state.players.map(p => ({
        id: p.id, name: p.name, team: p.team, hp: p.hp, maxHp: p.maxHp,
        dead: p.dead, handCount: p.hand.length, armor: p.armorTemp || 0,
        equip: p.equip, judge: p.judge, skipPlay: p.skipPlay,
        avatar: p.avatar, element: p.char.element, state: p.char.state || null, title: p.char.title || null,
        skills: p.skills?.map(s => ({ id: s.id, name: s.name, desc: s.desc })),
        locks: p.char.skills.filter(s => s.type === 'passive').map(s => s.name),
        hand: p.id === viewerId ? p.hand : null,
        range: attackRange(p), dist: state.players.length > 1 ? cardDistance(state, p, state.players.find(x => x.id !== p.id)) : 1,
      })),
      deckCount: c.deck?.length || 0,
      discardCount: c.discard?.length || 0,
      shaUsed: c.shaUsed || 0,
      maxSha: state.players.some(p => p.equip?.weapon?.id === 'crossbow') ? 99 : 1,
      lastFail: c.lastFail || null,
      log: (c.log || []).slice(-8),
      events: state.events,
    };
  }
  return {
    mode: state.mode, phase: state.phase, t: state.t, winner: state.winner,
    world: state.world, score: state.score, target: state.target, timeLimit: state.timeLimit,
    players: state.players.map(p => ({
      id: p.id, name: p.name, team: p.team, x: p.x, y: p.y, face: p.face,
      hp: p.hp, maxHp: p.maxHp, energy: p.energy, maxEnergy: p.maxEnergy,
      shield: p.shield, dead: p.dead, cc: p.cc, respawnAt: p.respawnAt,
      kills: p.kills, deaths: p.deaths, cds: p.cds, element: p.char.element,
      combo: p.combo, swing: Math.max(0, p.swingAnim), heavyCd: Math.max(0, 0.85 - (state.t - p.heavyCd)),
      stun: state.t < p.stunUntil || p.cc === 'stun',
      skills: p.char.skills.filter(s => s.type !== 'passive').map(s => s.id),
      avatar: p.avatar, sprite: p.sprite, invuln: state.t < p.invulnUntil,
      chaos: p.char.chaos ?? 0.65, bodyRatio: p.char.bodyRatio || 2.2,
      state: p.char.state || null, title: p.char.title || null,
      recall: p.recallAt ? Math.min(1, (state.t - p.recallAt) / 3.2) : 0,
      bodyColor: p.char.bodyColor, hairColor: p.char.hairColor, skinColor: p.char.skinColor,
    })),
    projectiles: state.projectiles.map(pr => ({ id: pr.id, x: pr.x, y: pr.y, r: pr.r, color: pr.color, owner: pr.owner })),
    lanes: state.lanes || null,
    bushes: state.bushes || null,
    structures: (state.structures || []).map(s => ({
      id: s.id, kind: s.kind, team: s.team, x: s.x, y: s.y, r: s.r, lane: s.lane,
      hp: s.hp, maxHp: s.maxHp, dead: s.dead,
    })),
    minions: (state.minions || []).map(m => ({ id: m.id, team: m.team, x: m.x, y: m.y, hp: m.hp, maxHp: m.maxHp, r: m.r })),
    zones: state.zones.map(z => ({ x: z.x, y: z.y, r: z.r, color: z.color, at: z.at })),
    events: state.events,
  };
}

export function isOver(state) { return state.phase === 'over'; }
