// 战斗渲染：立绘 + 顿帧、镜头冲击、粒子、刀光、飘字、闪光。
const SPRITE_H = 196;
const ELEMENT_COLORS = {
  fire: '#ff6b4a', water: '#4aa8ff', wind: '#5fe0a0', thunder: '#ffe066',
  earth: '#c9a06a', light: '#fff2b0', dark: '#b47aff',
};
const STATE_COLORS = {
  秦: '#d8dee9', 楚: '#ff6b6b', 齐: '#a98bff', 赵: '#5aa8ff',
  魏: '#5fe0a0', 韩: '#ffe066', 燕: '#8fd3ff',
};

import { SKILL_MAP } from '../shared/data.js';

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}
const rnd = (a, b) => a + Math.random() * (b - a);

export class BattleRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.images = new Map();
    this.profiles = new Map();
    this.disp = new Map();
    this.hitAt = new Map();
    this.particles = [];
    this.rings = [];
    this.numbers = [];
    this.castTexts = [];
    this.impacts = [];
    this.hurtFx = 0;
    this.trails = new Map();
    this.slashes = [];
    this.shake = 0;
    this.punch = 0;
    this.freeze = 0;
    this.flash = null;
    this.zoom = 1;
    this.time = 0;
    this.lightSpots = [
      { x: 300, y: 200, r: 380, c: '#d9b45e', s: 0.7, p: 0 },
      { x: 980, y: 520, r: 420, c: '#c8442e', s: 0.5, p: 2 },
      { x: 1500, y: 240, r: 360, c: '#b8703f', s: 0.6, p: 4 },
    ];
    this.lastSnap = null;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  setQuality(low) {
    this.lowQ = low;
    this.resize();
    this.bgKey = null;
  }

  resize() {
    const cap = this.lowQ ? 1.0 : 1.4;
    const dpr = Math.min(cap, devicePixelRatio || 1);
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.dpr = dpr;
  }

  setAvatars(list) {
    for (const p of list || []) {
      const src = p.sprite || p.char?.sprite || p.avatar || p.char?.avatar;
      if (!src || this.images.has(p.id)) continue;
      const img = new Image();
      img.onload = () => { img.ready = true; };
      img.src = src;
      this.images.set(p.id, img);
    }
  }

  profile(id, chaos = 0.65) {
    let p = this.profiles.get(id);
    if (p) return p;
    const seed = hashSeed(id) * 1000;
    p = {
      seed, chaos,
      wobbleFreq: 1.6 + hashSeed(id + 'f') * 2.2,
      wobbleAmp: 0.015 + chaos * 0.075,
      squash: 0.03 + chaos * 0.09,
      glitch: chaos > 0.55 ? (chaos - 0.5) * 9 : 0,
      strips: chaos > 0.55 ? Math.round(4 + (chaos - 0.5) * 14) : 0,
      stretchW: 0.92 + hashSeed(id + 'w') * (0.25 + chaos * 0.35),
      bob: 0.6 + hashSeed(id + 'b') * 1.6,
    };
    this.profiles.set(id, p);
    return p;
  }

  hurt(amount = 1) { this.hurtFx = Math.min(1.4, this.hurtFx + amount); }

  // ---------- 事件 → 特效 ----------
  push(snap) {
    this.lastSnap = snap;
    for (const ev of snap.events || []) this.addFx(ev, snap);
    // 弹道拖尾
    const seen = new Set();
    for (const pr of snap.projectiles || []) {
      seen.add(pr.id);
      let arr = this.trails.get(pr.id);
      if (!arr) { arr = []; this.trails.set(pr.id, arr); }
      arr.push({ x: pr.x, y: pr.y, t: performance.now() });
      if (arr.length > 8) arr.shift();
    }
    for (const k of [...this.trails.keys()]) if (!seen.has(k)) this.trails.delete(k);
  }

  addFx(ev, snap) {
    if (this.particles.length > 160) this.particles.splice(0, 60);
    const now = performance.now();
    const el = ELEMENT_COLORS[ev.element] || null;
    switch (ev.type) {
      case 'hit': {
        const crit = !!ev.crit;
        this.freeze = Math.max(this.freeze, crit ? 0.11 : 0.055);
        this.punch = Math.min(1.5, this.punch + (crit ? 1.2 : 0.6));
        this.shake = Math.min(14, this.shake + (crit ? 8 : 3.2));
        this.hitAt.set(ev.target, now);
        const dir = ev.dir ?? rnd(-Math.PI, Math.PI);
        const n = crit ? 18 : 10;
        for (let i = 0; i < n; i++) {
          const a = dir + rnd(-0.9, 0.9), sp = rnd(120, crit ? 780 : 480);
          this.particles.push({
            x: ev.x, y: ev.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - rnd(0, 140),
            ttl: rnd(0.22, 0.5), age: 0, size: rnd(2, crit ? 6 : 4),
            color: crit ? '#ffd166' : '#ffffff', grav: 900, drag: 3.2, glow: true,
          });
        }
        this.rings.push({ x: ev.x, y: ev.y, r0: 10, r1: crit ? 130 : 78, ttl: crit ? 0.42 : 0.3, age: 0, color: crit ? '#ffd166' : '#ffe9c9', w: crit ? 5 : 3.5 });
        // 冲击帧
        this.impacts.push({
          x: ev.x, y: ev.y, age: 0, ttl: crit ? 0.30 : 0.20,
          strong: crit, dir: ev.dir ?? rnd(0, Math.PI * 2),
          lines: crit ? 10 : 6,
        });
        if (this.numbers.length >= 5) this.numbers.shift();
        this.numbers.push({ x: ev.x + rnd(-26, 26), y: ev.y + rnd(-14, 14), text: String(ev.amount), crit, age: 0, ttl: 0.85 });
        if (crit) this.flash = { a: 0.16, color: '#fff3c9' };
        break;
      }
      case 'swing': {
        const face = ev.face || 1;
        this.slashes.push({
          x: ev.x, y: ev.y, face, heavy: !!ev.heavy, step: ev.step || 0,
          age: 0, ttl: ev.heavy ? 0.3 : 0.2,
          color: ev.heavy ? '#ffd9a0' : '#dff6ff',
          radius: ev.heavy ? 132 : 92 + (ev.step || 0) * 9,
          arc: ev.heavy ? 2.5 : 1.5 + (ev.step || 0) * 0.25,
        });
        break;
      }
      case 'whiff': this.rings.push({ x: ev.x, y: ev.y, r0: 6, r1: 34, ttl: 0.16, age: 0, color: '#8fa0c0', w: 2 }); break;
      case 'cast': {
        const c = ev.color || el || '#fff';
        const sk = SKILL_MAP[ev.skill];
        if (sk) {
          if (this.castTexts.length >= 3) this.castTexts.shift();
          this.castTexts.push({ x: ev.x + rnd(-14, 14), y: ev.y - 200 + rnd(-16, 8), text: sk.name, color: c, age: 0, ttl: 0.75 });
        }
        this.flash = { a: 0.05, color: c };
        // 施法者脚下的术法阵
        this.rings.push({ x: ev.x, y: ev.y - 10, r0: 10, r1: 78, ttl: 0.4, age: 0, color: c, w: 4 });
        if (sk && sk.kind === 'projectile') {
          const dir = Math.atan2((ev.aimY ?? ev.y) - ev.y, (ev.aimX ?? ev.x + 60) - ev.x);
          for (let i = 0; i < 10; i++) {
            const a = dir + rnd(-0.35, 0.35), sp = rnd(160, 460);
            this.particles.push({ x: ev.x, y: ev.y - 90, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ttl: rnd(0.14, 0.3), age: 0, size: rnd(2, 5), color: c, grav: 0, drag: 4, glow: true });
          }
        }
        for (let i = 0; i < 12; i++) {
          const a = rnd(0, Math.PI * 2), sp = rnd(40, 190);
          this.particles.push({ x: ev.x, y: ev.y - 70, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ttl: rnd(0.25, 0.5), age: 0, size: rnd(2, 5), color: c, grav: -60, drag: 2, glow: true });
        }
        this.rings.push({ x: ev.x, y: ev.y - 60, r0: 14, r1: 70, ttl: 0.3, age: 0, color: c, w: 3 });
        break;
      }
      case 'dash': {
        for (let i = 0; i < 8; i++) {
          this.particles.push({ x: ev.x + rnd(-16, 16), y: ev.y, vx: rnd(-40, 40), vy: rnd(-20, 10), ttl: rnd(0.2, 0.42), age: 0, size: rnd(3, 7), color: '#9fb8ff', grav: -30, drag: 2.5, glow: true });
        }
        break;
      }
      case 'aoe': {
        this.rings.push({ x: ev.x, y: ev.y, r0: 12, r1: ev.r * 1.05, ttl: 0.42, age: 0, color: ev.color || '#fff', w: 6 });
        for (let i = 0; i < 20; i++) {
          const a = rnd(0, Math.PI * 2), d = rnd(0, ev.r);
          this.particles.push({ x: ev.x + Math.cos(a) * d, y: ev.y + Math.sin(a) * d, vx: Math.cos(a) * rnd(30, 120), vy: Math.sin(a) * rnd(30, 120) - rnd(0, 120), ttl: rnd(0.3, 0.7), age: 0, size: rnd(2, 5), color: ev.color || '#fff', grav: 200, drag: 2, glow: true });
        }
        break;
      }
      case 'heal': {
        for (let i = 0; i < 8; i++) {
          this.particles.push({ x: ev.x + rnd(-18, 18), y: ev.y - rnd(0, 20), vx: rnd(-14, 14), vy: rnd(-110, -45), ttl: rnd(0.4, 0.8), age: 0, size: rnd(2, 5), color: '#7dffb0', grav: 40, drag: 1.5, glow: true });
        }
        this.numbers.push({ x: ev.x, y: ev.y - 40, text: '+' + ev.amount, heal: true, age: 0, ttl: 0.8 });
        break;
      }
      case 'shield': case 'buff': {
        this.rings.push({ x: ev.x, y: ev.y - 12, r0: 16, r1: 58, ttl: 0.45, age: 0, color: ev.type === 'shield' ? '#cfe6ff' : (ev.color || '#fff'), w: 3 });
        break;
      }
      case 'death': {
        this.freeze = Math.max(this.freeze, 0.14);
        this.shake = 18;
        this.flash = { a: 0.22, color: '#ff6b7a' };
        for (let i = 0; i < 24; i++) {
          const a = rnd(0, Math.PI * 2), sp = rnd(80, 420);
          this.particles.push({ x: ev.x, y: ev.y - 60, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 100, ttl: rnd(0.4, 0.9), age: 0, size: rnd(2, 6), color: i % 3 ? '#ff8fa3' : '#ffffff', grav: 700, drag: 1.6, glow: true });
        }
        break;
      }
      case 'unitDie': {
        for (let i = 0; i < 8; i++) {
          const a = rnd(0, Math.PI * 2), sp = rnd(40, 180);
          this.particles.push({ x: ev.x, y: ev.y - 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, ttl: rnd(0.2, 0.45), age: 0, size: rnd(2, 4), color: ev.team === 0 ? '#b4cdb0' : '#e8a894', grav: 400, drag: 2, glow: true });
        }
        break;
      }
      case 'towerShot': {
        this.beams = this.beams || [];
        this.beams.push({ x: ev.x, y: ev.y, x2: ev.x2, y2: ev.y2, age: 0, ttl: 0.18, color: ev.team === 0 ? '#cfe0b8' : '#e8896a' });
        break;
      }
      case 'bolt': {
        for (let i = 0; i < 6; i++) {
          this.particles.push({ x: (ev.x + ev.x2) / 2 + rnd(-20, 20), y: (ev.y + ev.y2) / 2 + rnd(-20, 20), vx: rnd(-120, 120), vy: rnd(-120, 120), ttl: 0.22, age: 0, size: rnd(2, 4), color: ev.color || '#ffe066', grav: 0, drag: 3, glow: true });
        }
        break;
      }
    }
  }

  // ---------- 主绘制 ----------
  render(snap, myId, dt = 1 / 60) {
    if (!snap) return;
    if (this.freeze > 0) {
      this.freeze -= dt;
      dt *= 0.12;                       // 顿帧：世界几乎停住，画面仍有呼吸
    }
    this.time += dt;
    const ctx = this.ctx;
    const { world } = snap;
    const W = this.canvas.width, H = this.canvas.height;

    this.shake *= Math.pow(0.001, dt);
    this.punch *= Math.pow(0.0008, dt);
    const shakeX = (Math.random() - 0.5) * this.shake;
    const shakeY = (Math.random() - 0.5) * this.shake;
    this.zoom = 1 + this.punch * 0.012;

    // 视野：竖屏按高度铺满，镜头跟着自己
    const me = snap.players.find(p => p.id === myId) || snap.players[0];
    const meD = me ? this.disp.get(me.id) || me : { x: world.w / 2, y: world.h / 2 };
    const viewH = Math.min(world.h, snap.mode === 'moba' ? 1180 : 940);
    const scale = (H / viewH) * this.zoom;
    const viewW = W / scale;
    let target = meD;
    if (me && snap.mode !== 'moba') {
      let best = null, bd = 1e9;
      for (const o of snap.players) {
        if (o.id === me.id || o.dead) continue;
        const d = Math.hypot(o.x - meD.x, o.y - meD.y);
        if (d < bd) { bd = d; best = o; }
      }
      if (best && bd < 520) {
        const bD = this.disp.get(best.id) || best;
        const k = 0.22 * (1 - bd / 520);
        target = { x: meD.x * (1 - k) + bD.x * k, y: meD.y * (1 - k) + bD.y * k };
      }
    }
    if (!this.cam) this.cam = { x: target.x, y: target.y };
    const ck = Math.min(1, dt * 6);
    this.cam.x += (target.x - this.cam.x) * ck;
    this.cam.y += (target.y - this.cam.y) * ck;
    const halfW = viewW / 2, halfH = viewH / 2;
    const camX = viewW >= world.w ? world.w / 2 : Math.max(halfW, Math.min(world.w - halfW, this.cam.x));
    const camY = viewH >= world.h ? world.h / 2 : Math.max(halfH, Math.min(world.h - halfH, this.cam.y));
    const ox = W / 2 - camX * scale;
    const oy = H / 2 - camY * scale;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(scale, 0, 0, scale, ox + shakeX * scale, oy + shakeY * scale);

    for (const p of snap.players) {
      const d = this.disp.get(p.id) || { x: p.x, y: p.y };
      const jump = Math.hypot(p.x - d.x, p.y - d.y);
      const k = jump > 320 ? 1 : Math.min(1, dt * 22);
      d.x += (p.x - d.x) * k;
      d.y += (p.y - d.y) * k;
      d.vx = (p.x - d.x) * 60;
      this.disp.set(p.id, d);
    }

    this.drawFloor(ctx, world, snap);
    this.drawStructures(ctx, snap);
    this.drawMinions(ctx, snap);
    this.drawZones(ctx, snap);
    const players = [...snap.players].sort((a, b) => (this.disp.get(a.id)?.y || a.y) - (this.disp.get(b.id)?.y || b.y));
    this.labelOffsets = this.resolveLabels(players, myId);
    for (const p of players) this.drawShadow(ctx, p);
    for (const p of players) this.drawPlayer(ctx, p, snap, myId);
    this.drawTrails(ctx);
    this.drawProjectiles(ctx, snap);
    this.drawOffscreenMarkers(ctx, snap, myId, { camX, camY, scale, W, H });
    this.drawImpacts(ctx);
    this.drawBeams(ctx);
    this.drawSlashes(ctx);
    this.drawParticles(ctx);
    this.drawRings(ctx);
    this.drawNumbers(ctx);
    this.drawCastTexts(ctx);
    if (snap.mode === 'moba') this.drawMinimap(ctx, snap, myId, W, H);

    // 受伤：屏幕边缘泛红
    if (this.hurtFx > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (!this.hurtGrad) {
        this.hurtGrad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.30, W / 2, H / 2, Math.max(W, H) * 0.62);
        this.hurtGrad.addColorStop(0, 'rgba(200,40,30,0)');
        this.hurtGrad.addColorStop(1, 'rgba(200,40,30,1)');
      }
      const hg = this.hurtGrad;
      ctx.globalAlpha = 0.42 * Math.min(1, this.hurtFx);
      ctx.fillStyle = hg;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      this.hurtFx = Math.max(0, this.hurtFx - dt * 2.2);
    }

    if (this.flash) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = this.flash.a;
      ctx.fillStyle = this.flash.color;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      this.flash.a -= dt * 1.6;
      if (this.flash.a <= 0) this.flash = null;
    }
    this.stepEntities();
  }

  stepEntities() {
    const now = performance.now();
    for (const p of this.particles) {
      p.age += 1 / 60;
      p.x += p.vx / 60; p.y += p.vy / 60;
      p.vy += p.grav / 60;
      p.vx *= 1 - p.drag * (1 / 60);
      p.vy *= 1 - p.drag * (1 / 60);
    }
    this.particles = this.particles.filter(p => p.age < p.ttl);
    for (const r of this.rings) r.age += 1 / 60;
    this.rings = this.rings.filter(r => r.age < r.ttl);
    for (const s of this.slashes) s.age += 1 / 60;
    this.slashes = this.slashes.filter(s => s.age < s.ttl);
    for (const n of this.numbers) n.age += 1 / 60;
    this.numbers = this.numbers.filter(n => n.age < n.ttl);
  }

  drawFloor(ctx, world, snap) {
    const key = snap.mode + ':' + world.w + 'x' + world.h;
    if (this.bgKey !== key) {
      const cv = document.createElement('canvas');
      cv.width = world.w; cv.height = world.h;
      const c2 = cv.getContext('2d');
      this.paintStaticFloor(c2, world, snap);
      this.bgCache = cv;
      this.bgKey = key;
    }
    ctx.drawImage(this.bgCache, 0, 0);
    this.paintDynamicFloor(ctx, world, snap);
  }

  paintStaticFloor(ctx, world, snap) {
    const W = world.w, H = world.h;

    // ---- 天空 / 远景 ----
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.42);
    sky.addColorStop(0, '#0a0705');
    sky.addColorStop(0.55, '#231810');
    sky.addColorStop(1, '#3a2818');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H * 0.42);

    // 远处山脊
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let k = 0; k < 3; k++) {
      const base = H * (0.30 + k * 0.035);
      const amp = 60 - k * 14;
      ctx.beginPath();
      ctx.moveTo(-40, base);
      for (let x = -40; x <= W + 40; x += 90) {
        const n = Math.sin((x + k * 200) / 190) * amp + Math.sin((x + k * 90) / 61) * amp * 0.4;
        ctx.lineTo(x, base - Math.abs(n));
      }
      ctx.lineTo(W + 40, base);
      ctx.closePath();
      ctx.fillStyle = ['#181008', '#221609', '#2c1d11'][k];
      ctx.fill();
    }
    ctx.restore();

    // 地面
    const ground = ctx.createLinearGradient(0, H * 0.36, 0, H);
    ground.addColorStop(0, '#150f09');
    ground.addColorStop(0.35, '#20160d');
    ground.addColorStop(1, '#0c0805');
    ctx.fillStyle = ground;
    ctx.fillRect(0, H * 0.36, W, H * 0.64);

    // ---- 透视地面网格 ----
    const vx = W / 2, vy = H * 0.34;              // 灭点
    const floorTop = H * 0.40;
    ctx.save();
    ctx.strokeStyle = 'rgba(198,162,98,0.10)';
    ctx.lineWidth = 1.4;
    // 纵向线（向灭点收敛）
    for (let i = -10; i <= 10; i++) {
      const xb = vx + i * (W * 0.13);
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      ctx.lineTo(xb, H);
      ctx.stroke();
    }
    // 横向线（越远越密）
    ctx.strokeStyle = 'rgba(198,162,98,0.085)';
    for (let i = 1; i <= 9; i++) {
      const t = i / 9;
      const y = floorTop + (H - floorTop) * (t * t);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.restore();

    // ---- 兵线（推塔）----
    if (snap.mode === 'moba') this.drawMobaLane(ctx, world, snap);

    // ---- 场地边框 ----
    ctx.strokeStyle = 'rgba(198,162,98,0.30)';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, W - 6, H - 6);
    ctx.strokeStyle = 'rgba(200,68,46,0.13)';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, W - 16, H - 16);

    // ---- 队伍区 ----
    if (snap.mode === 'arena' || snap.mode === 'moba') {
      for (const [team, x] of [[0, 0], [1, W - 320]]) {
        const c = team === 0 ? '159,176,138' : '200,68,46';
        const grd = ctx.createLinearGradient(x, 0, x + 320, 0);
        grd.addColorStop(team === 0 ? 0 : 1, `rgba(${c},0.14)`);
        grd.addColorStop(team === 0 ? 1 : 0, `rgba(${c},0)`);
        ctx.fillStyle = grd;
        ctx.fillRect(x, 0, 320, H);
      }
    }

    // ---- 暗角（缓存）----
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.34, W / 2, H / 2, Math.max(W, H) * 0.74);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // ---- 四角灯笼（缓存）----
    const glowAt = [[70, H * 0.2], [W - 70, H * 0.2], [70, H * 0.8], [W - 70, H * 0.8]];
    for (const [cx, cy] of glowAt) {
      const fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, 140);
      fg.addColorStop(0, 'rgba(255,190,110,0.15)');
      fg.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(cx - 140, cy - 140, 280, 280);
      ctx.beginPath();
      ctx.arc(cx, cy, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,206,140,0.7)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(200,68,46,0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  paintDynamicFloor(ctx, world, snap) {
    const W = world.w, H = world.h;
    // 只有两个脉动光斑
    for (let i = 0; i < 2; i++) {
      const spot = this.lightSpots[i];
      if (!spot) continue;
      const p = 0.09 + Math.sin(this.time * spot.s + spot.p) * 0.03;
      if (p <= 0.02) continue;
      ctx.globalAlpha = p / 0.12;
      ctx.fillStyle = spot.grad || (spot.grad = (() => {
        const g = this.ctx.createRadialGradient(0, 0, 0, 0, 0, spot.r);
        g.addColorStop(0, spot.c);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        return g;
      })());
      ctx.save();
      ctx.translate(spot.x, spot.y);
      ctx.fillRect(-spot.r, -spot.r, spot.r * 2, spot.r * 2);
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    if (snap.mode === 'fight') {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(this.time * 0.12);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const x = Math.cos(a) * 120, y = Math.sin(a) * 120;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(198,162,98,0.10)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
    if (snap.mode === 'arena') {
      ctx.font = 'bold 150px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      ctx.fillText(snap.score?.[0] ?? 0, W / 2 - 190, H / 2 + 55);
      ctx.fillText(snap.score?.[1] ?? 0, W / 2 + 190, H / 2 + 55);
    }
  }

  drawMobaLane(ctx, world, snap) {
    const lanes = snap.lanes || [world.h * 0.22, world.h * 0.5, world.h * 0.78];
    ctx.save();
    ctx.translate(world.w / 2, world.h / 2);
    ctx.rotate(-0.42);
    const river = ctx.createLinearGradient(0, -90, 0, 90);
    river.addColorStop(0, 'rgba(70,110,150,0)');
    river.addColorStop(0.5, 'rgba(80,120,160,0.16)');
    river.addColorStop(1, 'rgba(70,110,150,0)');
    ctx.fillStyle = river;
    ctx.fillRect(-world.w * 0.7, -90, world.w * 1.4, 180);
    ctx.restore();

    for (const y of lanes) {
      const g = ctx.createLinearGradient(0, y - 80, 0, y + 80);
      g.addColorStop(0, 'rgba(198,162,98,0)');
      g.addColorStop(0.5, 'rgba(198,162,98,0.07)');
      g.addColorStop(1, 'rgba(198,162,98,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, y - 80, world.w, 160);
      ctx.setLineDash([24, 22]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(214,178,110,0.16)';
      ctx.beginPath();
      ctx.moveTo(200, y);
      ctx.lineTo(world.w - 200, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const b of snap.bushes || []) {
      ctx.beginPath();
      ctx.ellipse(b.x, b.y, b.r, b.r * 0.7, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(46,96,66,0.20)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(120,170,120,0.16)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  drawStructures(ctx, snap) {
    for (const st of snap.structures || []) {
      if (st.dead) continue;
      const teamColor = st.team === 0 ? '#5aa8ff' : '#ff6e78';
      const pulse = 0.5 + Math.sin(this.time * 3 + st.x) * 0.15;
      ctx.save();
      ctx.translate(st.x, st.y);
      // 底座光环
      const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, st.r * 2.2);
      gr.addColorStop(0, hexA(teamColor, 0.24 * pulse));
      gr.addColorStop(1, hexA(teamColor, 0));
      ctx.fillStyle = gr;
      ctx.fillRect(-st.r * 2.2, -st.r * 2.2, st.r * 4.4, st.r * 4.4);

      if (st.kind === 'tower') {
        // 塔座
        ctx.beginPath();
        ctx.ellipse(0, 14, 34, 13, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10,16,28,0.85)';
        ctx.fill();
        ctx.strokeStyle = hexA(teamColor, 0.5);
        ctx.lineWidth = 2;
        ctx.stroke();
        // 塔身
        ctx.beginPath();
        ctx.moveTo(-26, 12);
        ctx.lineTo(26, 12);
        ctx.lineTo(18, -88);
        ctx.lineTo(-18, -88);
        ctx.closePath();
        const tg = ctx.createLinearGradient(0, -88, 0, 12);
        tg.addColorStop(0, hexA(teamColor, 0.85));
        tg.addColorStop(1, 'rgba(10,16,28,0.95)');
        ctx.fillStyle = tg;
        ctx.fill();
        ctx.strokeStyle = hexA(teamColor, 0.9);
        ctx.lineWidth = 2;
        ctx.stroke();
        // 塔顶水晶
        ctx.beginPath();
        ctx.moveTo(0, -128);
        ctx.lineTo(16, -98);
        ctx.lineTo(0, -80);
        ctx.lineTo(-16, -98);
        ctx.closePath();
        ctx.fillStyle = hexA(teamColor, 0.92);
        ctx.fill();
      } else {
        // 基地法阵
        for (let ring = 0; ring < 2; ring++) {
          ctx.beginPath();
          ctx.arc(0, -20, st.r * (1.35 + ring * 0.4), 0, Math.PI * 2);
          ctx.strokeStyle = hexA(teamColor, 0.28 - ring * 0.1);
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.save();
        ctx.rotate(this.time * 0.2);
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const x = Math.cos(a) * st.r * 1.35, y = Math.sin(a) * st.r * 1.35 - 20;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = hexA(teamColor, 0.22);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
        // 基地水晶
        const spin = this.time * 0.6;
        ctx.rotate(spin * 0.2);
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const rr = i % 2 ? st.r * 0.7 : st.r;
          const x = Math.cos(a) * rr, y = Math.sin(a) * rr * 0.8 - 40;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.closePath();
        const cg = ctx.createRadialGradient(0, -40, 4, 0, -40, st.r);
        cg.addColorStop(0, '#ffffff');
        cg.addColorStop(0.45, hexA(teamColor, 0.9));
        cg.addColorStop(1, hexA(teamColor, 0.25));
        ctx.fillStyle = cg;
        ctx.fill();
      }
      ctx.restore();

      // 血条
      const bw = st.kind === 'core' ? 118 : 96;
      const by = st.y - (st.kind === 'core' ? 150 : 140);
      ctx.fillStyle = 'rgba(4,7,13,0.85)';
      roundRect(ctx, st.x - bw / 2, by, bw, 9, 4.5);
      ctx.fill();
      ctx.fillStyle = teamColor;
      roundRect(ctx, st.x - bw / 2, by, bw * Math.max(0, st.hp / st.maxHp), 9, 4.5);
      ctx.fill();
      ctx.font = '700 11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#dbe6f8';
      ctx.fillText(st.kind === 'core' ? '基地' : '防御塔', st.x, by - 6);
    }
  }

  drawMinions(ctx, snap) {
    for (const m of snap.minions || []) {
      const c = m.team === 0 ? '#5aa8ff' : '#ff6e78';
      const bob = Math.sin(this.time * 8 + m.x * 0.02) * 2;
      ctx.save();
      ctx.translate(m.x, m.y + bob);
      ctx.beginPath();
      ctx.ellipse(0, 4, 14, 5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, -10, m.r * 1.25, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.strokeStyle = 'rgba(240,230,200,0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-3, -11, 2, 0, Math.PI * 2);
      ctx.arc(3, -11, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#08101c';
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      roundRect(ctx, m.x - 14, m.y - 38, 28, 3.5, 1.5);
      ctx.fill();
      ctx.fillStyle = c;
      roundRect(ctx, m.x - 14, m.y - 38, 28 * Math.max(0, m.hp / m.maxHp), 3.5, 1.5);
      ctx.fill();
    }
  }

  drawZones(ctx, snap) {
    for (const z of snap.zones || []) {
      const pulse = 0.35 + 0.25 * Math.sin(this.time * 10);
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
      ctx.fillStyle = hexA(z.color || '#ff6b4a', 0.12);
      ctx.fill();
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = hexA(z.color || '#ff6b4a', pulse + 0.3);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  drawShadow(ctx, p) {
    if (p.dead) return;
    const d = this.disp.get(p.id) || p;
    const dz = this.depthScale(d.y);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(d.x, d.y + 4, 34 * dz, 12 * dz, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fill();
    ctx.restore();
  }

  // 名牌互相重叠时错开
  resolveLabels(players, myId) {
    const off = new Map();
    const items = players.filter(p => !p.dead).map(p => {
      const d = this.disp.get(p.id) || p;
      return { id: p.id, x: d.x, y: d.y - SPRITE_H - 30, mine: p.id === myId, dx: 0, dy: 0 };
    });
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i], b = items[j];
          const gx = Math.abs((a.x + a.dx) - (b.x + b.dx));
          const gy = Math.abs((a.y + a.dy) - (b.y + b.dy));
          if (gx < 100 && gy < 44) {
            const dir = a.mine ? 1 : b.mine ? -1 : (a.x < b.x ? -1 : 1);
            if (dir > 0) b.dx += 62; else a.dx -= 62;
            if (gy < 22) { a.dy -= 24; b.dy += 24; }
          }
        }
      }
    }
    for (const it of items) off.set(it.id, { x: it.dx, y: it.dy });
    return off;
  }

  depthScale(y) {
    const t = Math.max(0, Math.min(1, y / 720));
    return 0.78 + t * 0.34;
  }

  drawPlayer(ctx, p, snap, myId) {
    const img = this.images.get(p.id);
    const d = this.disp.get(p.id) || p;
    const dz = this.depthScale(d.y);
    const prof = this.profile(p.id, p.chaos ?? 0.65);
    const teamColor = (snap.mode === 'arena' || snap.mode === 'moba')
      ? (p.team === 0 ? '#9fb08a' : '#c8442e')
      : (p.id === myId ? '#9fb08a' : '#d9b45e');
    const t = this.time;

    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.scale(dz, dz);
    ctx.translate(-d.x, -d.y);
    if (p.dead) {
      ctx.globalAlpha = 0.22;
      ctx.translate(d.x, d.y); ctx.rotate(Math.PI / 2); ctx.translate(-d.x, -d.y);
    }

    ctx.beginPath();
    ctx.ellipse(d.x, d.y + 2, 42, 15, 0, 0, Math.PI * 2);
    ctx.strokeStyle = hexA(teamColor, p.id === myId ? 0.8 : 0.36);
    ctx.lineWidth = 3;
    ctx.stroke();

    if (img && img.ready) {
      this.drawAbstract(ctx, img, d, p, prof, t);
    } else {
      this.drawNameTile(ctx, d, p, STATE_COLORS[p.state] || teamColor, prof, t);
    }

    // 受击白闪
    const hitAge = performance.now() - (this.hitAt.get(p.id) || -9999);
    if (hitAge < 110 && img && img.ready) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.35 * (1 - hitAge / 110);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(d.x, d.y - 80, 38, 80, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 名字 + 血条 + 能量
    const lo = this.labelOffsets?.get(p.id) || { x: 0, y: 0 };
    const lbx = d.x + lo.x, bw = 82, by = d.y - SPRITE_H - 30 + lo.y;
    ctx.textAlign = 'center';
    ctx.font = '700 14px system-ui';
    const nameW = Math.min(150, ctx.measureText(p.name).width + 26);
    ctx.fillStyle = 'rgba(5,9,16,0.78)';
    roundRect(ctx, lbx - nameW / 2, by - 26, nameW, 20, 8);
    ctx.fill();
    ctx.fillStyle = p.id === myId ? '#8bffe0' : '#dbe6f8';
    ctx.fillText(p.name, lbx, by - 11.5);

    ctx.fillStyle = 'rgba(4,7,13,0.85)';
    roundRect(ctx, lbx - bw / 2 - 1, by - 1, bw + 2, 12, 6);
    ctx.fill();
    const hpR = Math.max(0, p.hp / p.maxHp);
    const hpGrad = ctx.createLinearGradient(d.x - bw / 2, by, d.x + bw / 2, by);
    if (p.id === myId) { hpGrad.addColorStop(0, '#5f7a3f'); hpGrad.addColorStop(1, '#b6cd92'); }
    else if (snap.mode === 'arena' || snap.mode === 'moba') { hpGrad.addColorStop(0, teamColor); hpGrad.addColorStop(1, '#ffffff77'); }
    else { hpGrad.addColorStop(0, '#8a2a1e'); hpGrad.addColorStop(1, '#d4684a'); }
    ctx.fillStyle = hpGrad;
    roundRect(ctx, lbx - bw / 2, by, Math.max(0, bw * hpR), 10, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = lbx - bw / 2 + (bw / 4) * i;
      ctx.beginPath(); ctx.moveTo(x, by + 1); ctx.lineTo(x, by + 9); ctx.stroke();
    }
    if (p.shield > 0) {
      ctx.fillStyle = 'rgba(190,225,255,0.85)';
      roundRect(ctx, lbx - bw / 2, by + 12, bw * Math.min(1, p.shield / p.maxHp), 3.5, 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(4,7,13,0.75)';
    roundRect(ctx, lbx - bw / 2, by + 17, bw, 4.5, 2.5);
    ctx.fill();
    ctx.fillStyle = '#d9b45e';
    roundRect(ctx, lbx - bw / 2, by + 17, bw * Math.min(1, p.energy / p.maxEnergy), 4.5, 2.5);
    ctx.fill();

    if (p.stun) {
      ctx.fillStyle = '#ffe066';
      ctx.font = 'bold 22px system-ui';
      ctx.fillText('★', d.x, by - 34);
    }
    if (p.dead && snap.mode === 'arena') {
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 20px system-ui';
      ctx.fillText('复活 ' + Math.max(0, (p.respawnAt - snap.t)).toFixed(1), d.x, d.y - 20);
    }
    ctx.restore();
  }

  drawAbstract(ctx, img, d, p, prof, t) {
    const ratio = p.bodyRatio || 2.2;
    if (ratio < 2.45) {
      return this.drawStandee(ctx, img, d, p, prof, t);
    }
    const h = SPRITE_H;
    const w = h * (img.width / img.height) * prof.stretchW;
    const hit = performance.now() - (this.hitAt.get(p.id) || -9999);
    const hitK = hit < 200 ? 1 - hit / 200 : 0;
    const walk = Math.min(1, Math.abs(d.vx || 0) / 220);
    const phase = t * (5 + prof.bob * 2);
    const squashY = 1 + Math.sin(phase) * prof.squash * (0.4 + walk) + hitK * 0.16;
    const squashX = 1 - Math.sin(phase) * prof.squash * 0.7 * (0.4 + walk) - hitK * 0.12;
    const tilt = Math.sin(t * prof.wobbleFreq + prof.seed) * prof.wobbleAmp;
    const bobY = Math.sin(phase * 0.7) * (2 + walk * 4);
    const swing = p.swing || 0;
    const lunge = swing > 0 ? Math.sin((0.3 - swing) / 0.3 * Math.PI) * 16 * p.face : 0;

    ctx.save();
    ctx.translate(d.x + lunge, d.y - 6 + bobY);
    ctx.rotate(tilt + hitK * 0.12 * Math.sign(Math.sin(prof.seed * 9) || 1));
    ctx.scale((p.face < 0 ? -1 : 1) * squashX, squashY);

    const el = ELEMENT_COLORS[p.element] || '#ffffff';
    const useBlur = this.images.size <= 4;
    if (useBlur) {
      ctx.shadowColor = hexA(el, 0.55 + prof.chaos * 0.4);
      ctx.shadowBlur = 10 + prof.chaos * 16;
    }

    if (prof.strips > 1) {
      const n = prof.strips;
      const sh = img.height / n;
      const dh = h / n;
      for (let i = 0; i < n; i++) {
        const off = Math.sin(t * 7 + i * 1.9 + prof.seed) * prof.glitch;
        ctx.drawImage(img, 0, i * sh, img.width, sh, -w / 2 + off, -h + i * dh, w, dh + 0.6);
      }
    } else {
      ctx.drawImage(img, -w / 2, -h, w, h);
    }
    ctx.restore();
  }

  // 无照片的战国武将：书法名牌
  drawNameTile(ctx, d, p, color, prof, t) {
    const w = 96, h = 128;
    const bob = Math.sin(t * 2.2 + prof.seed) * 2.5;
    const y = d.y - 10 + bob;
    ctx.save();
    ctx.translate(d.x, y);
    ctx.scale(p.face < 0 ? -1 : 1, 1);
    // 底座光
    const bg = ctx.createRadialGradient(0, 4, 3, 0, 4, w * 0.9);
    bg.addColorStop(0, hexA(color, 0.45));
    bg.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = bg;
    ctx.fillRect(-w, -30, w * 2, 70);
    // 牌面
    ctx.save();
    ctx.shadowColor = hexA(color, 0.6);
    ctx.shadowBlur = 16;
    roundRect(ctx, -w / 2, -h, w, h, 12);
    const g = ctx.createLinearGradient(0, -h, 0, 0);
    g.addColorStop(0, '#efe3c8');
    g.addColorStop(1, '#dccaa4');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    // 边框
    ctx.strokeStyle = hexA(color, 0.95);
    ctx.lineWidth = 2.5;
    roundRect(ctx, -w / 2, -h, w, h, 12);
    ctx.stroke();
    ctx.strokeStyle = hexA(color, 0.35);
    ctx.lineWidth = 1;
    roundRect(ctx, -w / 2 + 5, -h + 5, w - 10, h - 10, 9);
    ctx.stroke();
    // 名字（竖排）
    ctx.fillStyle = '#2b1e12';
    ctx.textAlign = 'center';
    ctx.font = '900 34px "Noto Serif SC", "Songti SC", serif';
    const chars = [...(p.name || '将')].slice(0, 3);
    chars.forEach((ch, i) => ctx.fillText(ch, 0, -h + 44 + i * 36));
    ctx.fillStyle = 'rgba(120,60,30,0.9)';
    // 头衔
    if (p.title) {
      ctx.font = '600 11px "Noto Serif SC","Songti SC",serif';
      ctx.fillStyle = 'rgba(122,35,24,0.85)';
      ctx.fillText(p.title, 0, -12);
    }
    ctx.restore();
  }

  // 照片立牌：半身照当棋子，任何构图都不违和
  drawStandee(ctx, img, d, p, prof, t) {
    const fw = 106, fh = 136;
    const hit = performance.now() - (this.hitAt.get(p.id) || -9999);
    const hitK = hit < 200 ? 1 - hit / 200 : 0;
    const bob = Math.sin(t * 2.4 + prof.seed) * 3;
    const tilt = Math.sin(t * prof.wobbleFreq * 0.6 + prof.seed) * prof.wobbleAmp * 0.8;
    const el = ELEMENT_COLORS[p.element] || '#ffffff';
    const y = d.y - 8 + bob;

    ctx.save();
    ctx.translate(d.x, y);
    ctx.scale(p.face < 0 ? -1 : 1, 1);
    ctx.rotate(tilt + hitK * 0.1);

    // 底座光
    const bg = ctx.createRadialGradient(0, 6, 4, 0, 6, fw * 0.95);
    bg.addColorStop(0, hexA(el, 0.4));
    bg.addColorStop(1, hexA(el, 0));
    ctx.fillStyle = bg;
    ctx.fillRect(-fw, -20, fw * 2, 70);

    // 立牌支柱
    ctx.beginPath();
    ctx.moveTo(-16, 4); ctx.lineTo(16, 4); ctx.lineTo(6, -fh + 26); ctx.lineTo(-6, -fh + 26);
    ctx.closePath();
    ctx.fillStyle = hexA(el, 0.35);
    ctx.fill();

    // 相框
    const top = -fh;
    ctx.save();
    ctx.shadowColor = hexA(el, 0.5 + prof.chaos * 0.3);
    ctx.shadowBlur = 16;
    roundRect(ctx, -fw / 2, top, fw, fh, 10);
    ctx.fillStyle = 'rgba(28,20,14,0.96)';
    ctx.fill();
    ctx.restore();

    // 照片（cover 裁进相框）
    ctx.save();
    roundRect(ctx, -fw / 2 + 5, top + 5, fw - 10, fh - 10, 14);
    ctx.clip();
    const s = Math.max((fw - 10) / img.width, (fh - 10) / img.height) * 1.02;
    const dw = img.width * s, dh = img.height * s;
    ctx.drawImage(img, -(dw / 2), top + fh / 2 - dh / 2, dw, dh);
    // 底部渐隐
    const fade = ctx.createLinearGradient(0, top + fh * 0.55, 0, top + fh);
    fade.addColorStop(0, 'rgba(8,12,20,0)');
    fade.addColorStop(1, 'rgba(8,12,20,0.85)');
    ctx.fillStyle = fade;
    ctx.fillRect(-fw / 2, top + fh * 0.5, fw, fh * 0.5);
    ctx.restore();

    // 边框
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#d9b45e';
    ctx.lineWidth = 3;
    roundRect(ctx, -fw / 2, top, fw, fh, 10);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(200,68,46,0.75)';
    ctx.lineWidth = 1;
    roundRect(ctx, -fw / 2 + 4, top + 4, fw - 8, fh - 8, 7);
    ctx.stroke();

    // 受击白闪
    if (hitK > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = hitK * 0.5;
      roundRect(ctx, -fw / 2, top, fw, fh, 18);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  // 屏幕外的敌人：边缘箭头
  drawMinimap(ctx, snap, myId, W, H) {
    if (!snap.structures?.length) return;
    const mw = 128, mh = 74, pad = 12;
    const x0 = W - mw - pad, y0 = pad + 8;
    const sx = mw / snap.world.w, sy = mh / snap.world.h;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.92;
    roundRect(ctx, x0, y0, mw, mh, 6);
    ctx.fillStyle = 'rgba(28,20,14,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(198,162,98,0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 三路
    ctx.strokeStyle = 'rgba(198,162,98,0.3)';
    ctx.lineWidth = 1;
    for (const y of (snap.lanes || [])) {
      ctx.beginPath();
      ctx.moveTo(x0 + 6, y0 + y * sy);
      ctx.lineTo(x0 + mw - 6, y0 + y * sy);
      ctx.stroke();
    }
    for (const s of snap.structures) {
      const px = x0 + s.x * sx, py = y0 + s.y * sy;
      ctx.beginPath();
      ctx.arc(px, py, s.kind === 'core' ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = s.dead ? '#3a3026' : (s.team === 0 ? '#9fb08a' : '#c8442e');
      ctx.fill();
    }
    for (const m of snap.minions || []) {
      ctx.beginPath();
      ctx.arc(x0 + m.x * sx, y0 + m.y * sy, 1.2, 0, Math.PI * 2);
      ctx.fillStyle = m.team === 0 ? 'rgba(180,205,160,0.85)' : 'rgba(220,140,110,0.85)';
      ctx.fill();
    }
    for (const p of snap.players) {
      if (p.dead) continue;
      ctx.beginPath();
      ctx.arc(x0 + p.x * sx, y0 + p.y * sy, p.id === myId ? 3.4 : 2.4, 0, Math.PI * 2);
      ctx.fillStyle = p.id === myId ? '#f0dca0' : (p.team === 0 ? '#cfe0b8' : '#e8a894');
      ctx.fill();
      if (p.id === myId) { ctx.strokeStyle = '#03140f'; ctx.lineWidth = 1; ctx.stroke(); }
    }
    ctx.restore();
  }

  drawOffscreenMarkers(ctx, snap, myId, cam) {
    const { camX, camY, scale, W, H } = cam;
    for (const p of snap.players) {
      if (p.dead || p.id === myId) continue;
      const sx = (p.x - camX) * scale + W / 2;
      const sy = (p.y - camY) * scale + H / 2;
      const pad = 60;
      if (sx > pad && sx < W - pad && sy > pad && sy < H - pad) continue;
      const dx = sx - W / 2, dy = sy - H / 2;
      const ang = Math.atan2(dy, dx);
      const rad = Math.min(W, H) * 0.42;
      const ax = W / 2 + Math.cos(ang) * rad, ay = H / 2 + Math.sin(ang) * rad;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.moveTo(16, 0); ctx.lineTo(-8, -11); ctx.lineTo(-8, 11);
      ctx.closePath();
      ctx.fillStyle = snap.mode === 'arena' || snap.mode === 'moba'
        ? (p.team === 0 ? '#5aa8ff' : '#ff6e78') : '#ff9a8b';
      ctx.fill();
      ctx.restore();
    }
  }

  drawTrails(ctx) {
    for (const [, arr] of this.trails) {
      if (arr.length < 2) continue;
      for (let i = 1; i < arr.length; i++) {
        const a = arr[i - 1], b = arr[i];
        const k = i / arr.length;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = `rgba(255,220,140,${0.45 * k})`;
        ctx.lineWidth = 3 + 7 * k;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
    }
  }

  drawProjectiles(ctx, snap) {
    for (const pr of snap.projectiles || []) {
      const c = pr.color || '#fff';
      const g = ctx.createRadialGradient(pr.x, pr.y, 0, pr.x, pr.y, pr.r * 2.1);
      g.addColorStop(0, hexA(c, 0.95));
      g.addColorStop(0.5, hexA(c, 0.4));
      g.addColorStop(1, hexA(c, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.r * 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.r * 0.85, 0, Math.PI * 2);
      ctx.fillStyle = hexA('#ffffff', 0.9);
      ctx.fill();
    }
  }

  drawImpacts(ctx) {
    for (const im of this.impacts) {
      const k = im.age / im.ttl;
      if (k >= 1) continue;
      const fade = 1 - k;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // 白色爆闪
      const burst = ctx.createRadialGradient(im.x, im.y, 0, im.x, im.y, (im.strong ? 88 : 54) * (0.5 + k));
      burst.addColorStop(0, `rgba(255,255,255,${0.85 * fade})`);
      burst.addColorStop(0.35, `rgba(255,225,170,${0.45 * fade})`);
      burst.addColorStop(1, 'rgba(255,200,120,0)');
      ctx.fillStyle = burst;
      ctx.beginPath();
      ctx.arc(im.x, im.y, (im.strong ? 88 : 54) * (0.5 + k), 0, Math.PI * 2);
      ctx.fill();
      // 放射速度线
      ctx.globalAlpha = fade;
      ctx.strokeStyle = im.strong ? '#fff0c0' : '#ffffff';
      ctx.lineCap = 'round';
      for (let i = 0; i < im.lines; i++) {
        const a = im.dir + (i / im.lines) * Math.PI * 2 + 0.15;
        const r0 = 12 + k * 26;
        const r1 = r0 + (im.strong ? 62 : 40) * (1 - k * 0.7);
        ctx.lineWidth = (im.strong ? 4 : 2.5) * fade + 0.5;
        ctx.beginPath();
        ctx.moveTo(im.x + Math.cos(a) * r0, im.y + Math.sin(a) * r0 * 0.75);
        ctx.lineTo(im.x + Math.cos(a) * r1, im.y + Math.sin(a) * r1 * 0.75);
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const im of this.impacts) im.age += 1 / 60;
    this.impacts = this.impacts.filter(im => im.age < im.ttl);
  }

  drawBeams(ctx) {
    if (!this.beams || !this.beams.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this.beams) {
      const k = b.age / b.ttl;
      ctx.globalAlpha = (1 - k) * 0.9;
      const g = ctx.createLinearGradient(b.x, b.y, b.x2, b.y2);
      g.addColorStop(0, hexA(b.color, 0.9));
      g.addColorStop(1, hexA(b.color, 0.15));
      ctx.strokeStyle = g;
      ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
    }
    ctx.restore();
    for (const b of this.beams) b.age += 1 / 60;
    this.beams = this.beams.filter(b => b.age < b.ttl);
  }

  drawSlashes(ctx) {
    for (const s of this.slashes) {
      const k = s.age / s.ttl;
      const a = (1 - k) * (s.heavy ? 0.85 : 0.7);
      ctx.save();
      ctx.translate(s.x, s.y - 90);
      ctx.scale(s.face, 1);
      ctx.rotate(-0.15 + k * 0.5);
      ctx.globalAlpha = a;
      const g = ctx.createLinearGradient(0, -s.radius, 0, s.radius);
      g.addColorStop(0, hexA(s.color, 0));
      g.addColorStop(0.5, s.color);
      g.addColorStop(1, hexA(s.color, 0));
      ctx.strokeStyle = g;
      ctx.lineWidth = (s.heavy ? 16 : 9) * (1 - k * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, s.radius * (0.86 + k * 0.3), -s.arc / 2, s.arc / 2);
      ctx.stroke();
      // 内层白光
      ctx.strokeStyle = `rgba(255,255,255,${a * 0.85})`;
      ctx.lineWidth = (s.heavy ? 5 : 3) * (1 - k * 0.5);
      ctx.beginPath();
      ctx.arc(0, 0, s.radius * (0.86 + k * 0.3), -s.arc / 2 * 0.9, s.arc / 2 * 0.9);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawParticles(ctx) {
    if (this.lowQ && this.particles.length > 40) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const useGlow = !this.lowQ && this.particles.length < 70;
    for (const p of this.particles) {
      const k = 1 - p.age / p.ttl;
      ctx.globalAlpha = Math.max(0, k);
      ctx.fillStyle = p.color;
      if (p.glow && useGlow) {
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
      }
      const s = p.size * (0.4 + k * 0.9);
      ctx.beginPath();
      ctx.arc(p.x, p.y, s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawRings(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.rings) {
      const k = r.age / r.ttl;
      const rad = r.r0 + (r.r1 - r.r0) * easeOut(k);
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, rad, rad * 0.55, 0, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = (r.w || 3) * (1 - k * 0.6);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawCastTexts(ctx) {
    for (const t of this.castTexts) {
      const k = t.age / t.ttl;
      ctx.save();
      ctx.globalAlpha = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.55) / 0.45);
      const scale = 0.9 + Math.min(0.25, k * 0.6);
      ctx.translate(t.x, t.y - k * 34);
      ctx.scale(scale, scale);
      ctx.textAlign = 'center';
      ctx.font = '900 17px "Noto Serif SC","Songti SC",serif';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(20,10,4,0.85)';
      ctx.strokeText(t.text, 0, 0);
      const grd = ctx.createLinearGradient(0, -14, 0, 10);
      grd.addColorStop(0, '#ffe9b8');
      grd.addColorStop(1, t.color);
      ctx.fillStyle = grd;
      ctx.fillText(t.text, 0, 0);
      ctx.restore();
    }
    this.castTexts = this.castTexts.filter(t => t.age < t.ttl);
    for (const t of this.castTexts) t.age += 1 / 60;
  }

  drawNumbers(ctx) {
    for (const n of this.numbers) {
      const k = n.age / n.ttl;
      const pop = k < 0.18 ? 0.7 + (k / 0.18) * 0.4 : 1.1 - Math.min(0.15, (k - 0.18) * 0.3);
      ctx.save();
      ctx.globalAlpha = k < 0.7 ? 1 : (1 - (k - 0.7) / 0.3);
      ctx.translate(n.x + (n.crit ? 0 : 0), n.y - 40 - easeOut(k) * 54);
      ctx.scale(pop, pop);
      ctx.textAlign = 'center';
      const size = n.crit ? 21 : n.heal ? 15 : 16;
      ctx.font = `900 ${size}px "Noto Serif SC","Songti SC",serif`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(3,6,12,0.85)';
      ctx.strokeText(n.text, 0, 0);
      ctx.fillStyle = n.crit ? '#ffd166' : n.heal ? '#7dffb0' : '#ffffff';
      ctx.fillText(n.text, 0, 0);
      ctx.restore();
    }
  }
}

function easeOut(k) { return 1 - Math.pow(1 - k, 3); }

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexA(hex, a) {
  if (!hex || hex[0] !== '#') return `rgba(255,255,255,${a})`;
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}