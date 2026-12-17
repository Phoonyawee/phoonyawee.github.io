// เสียงประกอบสังเคราะห์ด้วย Web Audio (ไม่มีไฟล์เสียง) เริ่มทำงานหลังผู้เล่นแตะ/คลิกครั้งแรกตามกฎของเบราว์เซอร์
let ctx = null;
let enabled = true;

export function setSound(on) { enabled = on; }

function audio() {
  if (!enabled) return null;
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** เสียงโทนเดียว: ความถี่เริ่ม→จบ, ความยาว, รูปคลื่น, ความดัง, หน่วงเวลา */
function tone(f0, f1, dur, type = "sine", vol = 0.18, delay = 0) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  place: () => { tone(180, 70, 0.16, "triangle", 0.3); tone(90, 50, 0.12, "sine", 0.25); },
  pick: () => tone(300, 520, 0.09, "triangle", 0.15),
  turn: () => tone(700, 900, 0.05, "square", 0.05),
  bad: () => { tone(160, 140, 0.12, "sawtooth", 0.07); tone(150, 120, 0.12, "sawtooth", 0.07, 0.13); },
  undo: () => tone(520, 300, 0.09, "triangle", 0.12),
  star: () => tone(880, 1320, 0.18, "sine", 0.14),
  done: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.22, "triangle", 0.16, i * 0.11)),
};
