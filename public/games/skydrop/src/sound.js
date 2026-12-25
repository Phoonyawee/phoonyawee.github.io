// เสียงของ SKYDROP: สร้างสดด้วย Web Audio (ไม่มีไฟล์เสียง) — ปืนแต่ละแบบ ตัวบอกโดน ร่ม เครื่องบิน
let ctx = null, master = null, noiseBuf = null, enabled = true, hum = null;

export function initSound() {
  if (ctx) { ctx.resume?.(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = enabled ? 0.55 : 0;
  master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

export function setSound(on) {
  enabled = on;
  if (master) master.gain.value = on ? 0.55 : 0;
}
export const soundOn = () => enabled;

function out(pan = 0) {
  if (!ctx.createStereoPanner) return master;
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  p.connect(master);
  return p;
}

function noise({ dur, freq, type = "lowpass", q = 0.8, vol = 1, pan = 0, attack = 0.002, sweep = 0 }) {
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out(pan));
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

function tone({ freq, dur, type = "sine", vol = 0.3, pan = 0, to = 0, delay = 0 }) {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out(pan));
  o.start(t); o.stop(t + dur + 0.02);
}

const GUN = {
  pistol: { freq: 2400, dur: 0.13, vol: 0.55, thump: 160 },
  smg: { freq: 2900, dur: 0.09, vol: 0.42, thump: 190 },
  rifle: { freq: 1700, dur: 0.2, vol: 0.7, thump: 110 },
  shotgun: { freq: 1000, dur: 0.32, vol: 0.85, thump: 80 },
};

/** เสียงปืน vol = 0..1 (ลดตามระยะ) pan = -1 ซ้าย .. 1 ขวา */
export function gunshot(weapon, vol = 1, pan = 0) {
  if (!ctx || !enabled || vol < 0.02) return;
  const g = GUN[weapon];
  if (!g) return;
  const far = vol < 0.5;
  noise({ dur: g.dur * (far ? 1.6 : 1), freq: far ? g.freq * 0.35 : g.freq, vol: g.vol * vol, pan, sweep: 0.3 });
  tone({ freq: g.thump, to: 40, dur: 0.12, type: "triangle", vol: 0.5 * vol * g.vol, pan });
}

/** เสียงสั้นๆ ของระบบ */
export function sfx(name, pan = 0) {
  if (!ctx || !enabled) return;
  switch (name) {
    case "punch": noise({ dur: 0.08, freq: 500, vol: 0.4, pan }); break;
    case "hit": tone({ freq: 1500, dur: 0.05, type: "square", vol: 0.12 }); break;
    case "head": tone({ freq: 2100, to: 2600, dur: 0.12, vol: 0.22 }); break;
    case "kill": tone({ freq: 880, dur: 0.12, vol: 0.25 }); tone({ freq: 1320, dur: 0.22, vol: 0.25, delay: 0.1 }); break;
    case "hurt": noise({ dur: 0.18, freq: 260, vol: 0.6, pan }); tone({ freq: 120, to: 60, dur: 0.15, vol: 0.3, pan }); break;
    case "reload": tone({ freq: 700, dur: 0.04, type: "square", vol: 0.1 }); tone({ freq: 500, dur: 0.05, type: "square", vol: 0.12, delay: 0.25 }); break;
    case "empty": tone({ freq: 1200, dur: 0.03, type: "square", vol: 0.08 }); break;
    case "pickup": tone({ freq: 620, to: 990, dur: 0.1, vol: 0.18 }); break;
    case "swap": noise({ dur: 0.07, freq: 3000, type: "bandpass", q: 2, vol: 0.25 }); tone({ freq: 400, dur: 0.05, type: "square", vol: 0.06, delay: 0.08 }); break;
    case "heal": tone({ freq: 520, to: 780, dur: 0.3, vol: 0.15 }); break;
    case "chute": noise({ dur: 0.6, freq: 800, vol: 0.5, sweep: 0.3, attack: 0.05 }); break;
    case "jump": noise({ dur: 0.35, freq: 1500, type: "bandpass", vol: 0.35, sweep: 0.4, attack: 0.02 }); break;
    case "land": noise({ dur: 0.2, freq: 300, vol: 0.5 }); break;
    case "zone": tone({ freq: 660, dur: 0.15, vol: 0.12 }); tone({ freq: 660, dur: 0.15, vol: 0.12, delay: 0.25 }); break;
    case "crash": noise({ dur: 0.3, freq: 180, vol: 0.7, pan }); tone({ freq: 90, to: 40, dur: 0.2, vol: 0.3, pan }); break;
    case "door": tone({ freq: 300, dur: 0.06, type: "square", vol: 0.1 }); tone({ freq: 220, dur: 0.06, type: "square", vol: 0.1, delay: 0.08 }); break;
    case "zoom": tone({ freq: 900, to: 1300, dur: 0.06, vol: 0.06 }); break;
    case "win": [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.3, vol: 0.2, delay: i * 0.13 })); break;
    case "lose": [392, 330, 262].forEach((f, i) => tone({ freq: f, dur: 0.35, vol: 0.18, delay: i * 0.18 })); break;
    default: break;
  }
}

/** เสียงเครื่องบินหึ่งๆ ระหว่างอยู่บนเครื่อง */
export function planeHum(on) {
  if (!ctx) return;
  if (on && !hum) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 220;
    const g = ctx.createGain(); g.gain.value = enabled ? 0.35 : 0;
    src.connect(f).connect(g).connect(master);
    src.start();
    hum = { src, g };
  } else if (!on && hum) {
    hum.g.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
    hum.src.stop(ctx.currentTime + 1.2);
    hum = null;
  }
}

/** เสียงเครื่องยนต์รถ: level = null ปิด, 0..1 = ความเร็ว (เสียงสูงขึ้นตามความเร็ว) */
let engine = null;
export function carEngine(level, vol = 1) {
  if (!ctx) return;
  if (level == null) {
    if (engine) { engine.g.gain.setTargetAtTime(0, ctx.currentTime, 0.15); engine.o.stop(ctx.currentTime + 0.8); engine = null; }
    return;
  }
  if (!engine) {
    const o = ctx.createOscillator(); o.type = "sawtooth";
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 420;
    const g = ctx.createGain(); g.gain.value = 0;
    o.connect(f).connect(g).connect(master); o.start();
    engine = { o, g };
  }
  engine.o.frequency.setTargetAtTime(48 + level * 95, ctx.currentTime, 0.08);
  engine.g.gain.setTargetAtTime(enabled ? (0.07 + level * 0.09) * vol : 0, ctx.currentTime, 0.1);
}
