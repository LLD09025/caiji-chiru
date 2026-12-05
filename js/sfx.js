// 极简音效：WebAudio 合成，无素材文件
let ctx = null;
let muted = false;

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function unlockAudio() { ac(); }
export function setMuted(v) { muted = !!v; }
export function isMuted() { return muted; }

function tone({ freq = 440, to = null, type = 'sine', dur = 0.12, gain = 0.12, delay = 0 }) {
  const c = ac();
  if (!c || muted) return;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise({ dur = 0.1, gain = 0.12, delay = 0, lp = 1800 }) {
  const c = ac();
  if (!c || muted) return;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lp;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + delay);
}

export const sfx = {
  ui() { tone({ freq: 520, to: 660, type: 'triangle', dur: 0.07, gain: 0.06 }); },
  hit(crit) {
    noise({ dur: crit ? 0.18 : 0.09, gain: crit ? 0.2 : 0.12, lp: crit ? 2600 : 1400 });
    tone({ freq: crit ? 180 : 120, to: 60, type: 'square', dur: 0.1, gain: crit ? 0.14 : 0.08 });
  },
  cast(el) {
    const base = { fire: 320, water: 480, wind: 560, thunder: 700, earth: 240, light: 660, dark: 280 }[el] || 420;
    tone({ freq: base, to: base * 1.8, type: 'sawtooth', dur: 0.16, gain: 0.07 });
  },
  heal() { tone({ freq: 620, to: 920, type: 'sine', dur: 0.22, gain: 0.07 }); },
  death() {
    tone({ freq: 240, to: 70, type: 'sawtooth', dur: 0.4, gain: 0.12 });
    noise({ dur: 0.3, gain: 0.1, lp: 900 });
  },
  win() {
    [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, type: 'triangle', dur: 0.18, gain: 0.09, delay: i * 0.09 }));
  },
  lose() {
    [392, 330, 262].forEach((f, i) => tone({ freq: f, type: 'sine', dur: 0.24, gain: 0.09, delay: i * 0.12 }));
  },
  card() { tone({ freq: 760, to: 900, type: 'triangle', dur: 0.06, gain: 0.05 }); },
  swing(heavy, step = 0) {
    noise({ dur: heavy ? 0.16 : 0.08, gain: heavy ? 0.16 : 0.09, lp: heavy ? 900 : 2200 });
    tone({ freq: heavy ? 160 : 420 + step * 90, to: heavy ? 60 : 180, type: 'sawtooth', dur: heavy ? 0.14 : 0.06, gain: heavy ? 0.1 : 0.05 });
  },
  whiff() { noise({ dur: 0.07, gain: 0.05, lp: 1200 }); },
  dash() { noise({ dur: 0.12, gain: 0.07, lp: 2600 }); tone({ freq: 300, to: 520, type: 'triangle', dur: 0.1, gain: 0.05 }); },
  bolt() {
    tone({ freq: 900, to: 260, type: 'square', dur: 0.12, gain: 0.05 });
    noise({ dur: 0.1, gain: 0.06, lp: 5000 });
  },
  break() {
    noise({ dur: 0.35, gain: 0.16, lp: 900 });
    tone({ freq: 140, to: 45, type: 'sawtooth', dur: 0.35, gain: 0.12 });
  },
  wave() {
    tone({ freq: 220, to: 330, type: 'triangle', dur: 0.25, gain: 0.06 });
    tone({ freq: 330, to: 440, type: 'triangle', dur: 0.25, gain: 0.05, delay: 0.08 });
  },
  towerHit() { tone({ freq: 180, to: 90, type: 'square', dur: 0.1, gain: 0.07 }); },
  // 卡牌
  deal() { noise({ dur: 0.05, gain: 0.05, lp: 3600 }); tone({ freq: 900, to: 1200, type: 'triangle', dur: 0.05, gain: 0.035 }); },
  drawCard() { noise({ dur: 0.07, gain: 0.055, lp: 4200 }); tone({ freq: 780, to: 980, type: 'triangle', dur: 0.06, gain: 0.045 }); },
  play() { noise({ dur: 0.11, gain: 0.1, lp: 2600 }); tone({ freq: 420, to: 240, type: 'triangle', dur: 0.12, gain: 0.07 }); },
  playCard() { tone({ freq: 560, to: 760, type: 'triangle', dur: 0.1, gain: 0.07 }); noise({ dur: 0.1, gain: 0.07, lp: 3000 }); },
  turn() {
    tone({ freq: 392, type: 'sine', dur: 0.18, gain: 0.06 });
    tone({ freq: 523, type: 'sine', dur: 0.22, gain: 0.055, delay: 0.1 });
  },
};
