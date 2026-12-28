// สร้างเกาะ SKYDROP จากเลขสุ่ม (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ Node)
// พิกัด: x,z = แนวราบ (เมตร) ศูนย์กลางเกาะที่ (0,0) · y = ความสูง · น้ำทะเลที่ y = 0

/** ตัวสุ่มที่กำหนดค่าตั้งต้นได้ (mulberry32) */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ISLAND_R = 160; // รัศมีโดยประมาณของเกาะ
export const WORLD = 420; // ขนาดพื้นผิวที่วาด (รวมทะเล)
export const SHORE = 0.4; // ต่ำกว่านี้ = น้ำ เดินไม่ได้

/** value noise 2 มิติ (ตารางสุ่ม + ปรับให้นุ่มด้วย smoothstep) */
function makeNoise(r, size = 64) {
  const g = new Float32Array(size * size).map(() => r());
  const at = (i, j) => g[((j % size + size) % size) * size + ((i % size + size) % size)];
  const s = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = s(x - i), fy = s(y - j);
    const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

/** รูปทรงเกาะ: แต่ละเลขสุ่มได้ทรงต่างกัน (ทุกทรงอยู่ในวงแรกรัศมี ~175 ม.) */
export const SHAPES = [
  { id: "round", name: "เกาะกลม" },
  { id: "long", name: "เกาะยาว" },
  { id: "twin", name: "เกาะแฝด" },
  { id: "bay", name: "เกาะอ่าวใหญ่" },
  { id: "tri", name: "เกาะสามแหลม" },
];
/** โทนสีของเกาะ (ใช้ตอนวาด) และความหนาแน่นของป่า */
export const THEMES = [
  { id: "green", name: "เขียวชอุ่ม", grass: 0x7cbf5a, grass2: 0x5e9e48, sand: 0xe8d49a, treeHue: 0.27, trees: 240 },
  { id: "dry", name: "ทุ่งหญ้าแห้ง", grass: 0xb7b65e, grass2: 0x8f9a4c, sand: 0xecd8a4, treeHue: 0.2, trees: 150 },
  { id: "forest", name: "ป่าทึบ", grass: 0x5fa54e, grass2: 0x3f7d3c, sand: 0xdcc890, treeHue: 0.3, trees: 340 },
  { id: "autumn", name: "ใบไม้เปลี่ยนสี", grass: 0x9cbf5a, grass2: 0x7a9a46, sand: 0xe8d49a, treeHue: 0.08, trees: 230 },
];

/** ช่วงเวลาของวัน: สีฟ้า/หมอก/แสง ต่างกัน (เกาะเดิมได้ช่วงเวลาเดิมเสมอ) — w = โอกาสสุ่ม */
export const TIMES = [
  { id: "day", name: "กลางวัน", w: 4, sky: 0x9fd4f0, fogNear: 90, hemi: [0xdff2ff, 0x6a8a4a, 1.6], sun: [0xfff2d8, 1.6], sunPos: [80, 140, 40], water: 0x3fa7d6, disc: null },
  { id: "morning", name: "เช้าตรู่", w: 2, sky: 0xc9dceb, fogNear: 60, hemi: [0xf4f1ea, 0x5f7a52, 1.45], sun: [0xffd8a8, 1.45], sunPos: [170, 55, -30], water: 0x5aa3c8, disc: [0xfff3d6, 9] },
  { id: "sunset", name: "พระอาทิตย์ตก", w: 2, sky: 0xeea476, fogNear: 70, hemi: [0xffc9a6, 0x55465c, 1.2], sun: [0xff9550, 1.75], sunPos: [-170, 32, 70], water: 0x3c6f98, disc: [0xffc070, 12] },
  { id: "night", name: "กลางคืน", w: 2, sky: 0x1a2a47, fogNear: 110, hemi: [0xa8bdea, 0x34405a, 1.25], sun: [0xc4d6ff, 1.0], sunPos: [-70, 150, -90], water: 0x1f3e5e, disc: [0xeef3ff, 6], night: true },
];
export function pickTime(seed) {
  const t = rng(seed * 313 + 11)() * TIMES.reduce((a, x) => a + x.w, 0);
  let acc = 0;
  return TIMES.find((x) => (acc += x.w) > t) ?? TIMES[0];
}

/** ระยะแบบปรับสเกล (0 = ศูนย์กลางก้อนดิน, 1 = ขอบ) ของวงรีที่หมุนได้ */
function lobe(x, z, cx, cz, rx, rz, rot) {
  const dx = x - cx, dz = z - cz, c = Math.cos(rot), s = Math.sin(rot);
  return Math.hypot((dx * c + dz * s) / rx, (-dx * s + dz * c) / rz);
}

/** ความสูงของพื้น: ทรงเกาะ + เนินหลายระดับ (+ ภูเขาบางเกาะ) ขอบเกาะไม่เรียบ */
export function makeTerrain(seed) {
  const r = rng(seed);
  const n1 = makeNoise(r), n2 = makeNoise(r), n3 = makeNoise(r), edge = makeNoise(r);
  const k = rng(seed * 7919 + 3); // ค่าสุ่มของทรงเกาะ แยกจากเสียงรบกวน
  const shape = SHAPES[Math.floor(k() * SHAPES.length)];
  const theme = THEMES[Math.floor(k() * THEMES.length)];
  const rot = k() * Math.PI * 2;
  const R = ISLAND_R;
  let q; // ระยะปรับสเกลจากทรงเกาะ (x, z หน่วยเมตร)
  if (shape.id === "long") q = (x, z) => lobe(x, z, 0, 0, 1.08 * R, 0.62 * R, rot);
  else if (shape.id === "twin") {
    const ox = Math.cos(rot) * 0.46 * R, oz = Math.sin(rot) * 0.46 * R;
    // สองก้อน + คอดินตรงกลาง (เดินข้ามได้เสมอ)
    q = (x, z) => Math.min(lobe(x, z, ox, oz, 0.6 * R, 0.6 * R, 0), lobe(x, z, -ox, -oz, 0.6 * R, 0.6 * R, 0), lobe(x, z, 0, 0, 0.7 * R, 0.34 * R, rot));
  } else if (shape.id === "tri") {
    const cs = [0, 1, 2].map((i) => [Math.cos(rot + i * 2.094) * 0.48 * R, Math.sin(rot + i * 2.094) * 0.48 * R]);
    q = (x, z) => Math.min(lobe(x, z, 0, 0, 0.5 * R, 0.5 * R, 0), ...cs.map(([cx, cz]) => lobe(x, z, cx, cz, 0.56 * R, 0.56 * R, 0)));
  } else if (shape.id === "bay") {
    const bx = Math.cos(rot) * 0.95 * R, bz = Math.sin(rot) * 0.95 * R, br = 0.5 * R;
    q = (x, z) => Math.max(Math.hypot(x, z) / R, br / Math.max(1, Math.hypot(x - bx, z - bz)));
  } else q = (x, z) => Math.hypot(x, z) / R;

  const amp = 9 + k() * 11, scale = 55 + k() * 35;
  // ภูเขา: บางเกาะมียอดสูงหนึ่งลูก
  const peak = k() < 0.5 ? { a: k() * Math.PI * 2, d: k() * 0.4 * R, h: 9 + k() * 9, r: 28 + k() * 18 } : null;
  if (peak) { peak.x = Math.cos(peak.a) * peak.d; peak.z = Math.sin(peak.a) * peak.d; }
  const heightAt = (x, z) => {
    const ang = Math.atan2(z, x);
    const rim = 0.82 + 0.3 * edge(Math.cos(ang) * 3 + 7, Math.sin(ang) * 3 + 7);
    const d = q(x, z) / rim;
    const mask = 1 - Math.min(1, Math.max(0, (d - 0.55) / 0.45));
    let hills = n1(x / scale, z / scale) * amp + n2(x / 28, z / 28) * 5 + n3(x / 11, z / 11) * 1.2;
    if (peak) hills += peak.h * Math.exp(-((x - peak.x) ** 2 + (z - peak.z) ** 2) / (peak.r * peak.r));
    return mask * mask * (3 + hills) - (1 - mask) * 4;
  };
  const time = pickTime(seed);
  return { heightAt, shape, theme, time, hasPeak: !!peak, name: `${shape.name}${peak ? "มีภูเขา" : ""} · ${theme.name} · ${time.name}` };
}

/** สัดส่วนพื้นดินที่เดินถึงกันจากผืนใหญ่สุด (ตรวจว่าเกาะไม่ขาดเป็นเกาะเล็กแยกกัน) */
export function landConnectivity(heightAt, step = 4) {
  const n = Math.ceil(440 / step), at = (i, j) => heightAt(i * step - 220, j * step - 220) > SHORE;
  const seen = new Uint8Array(n * n);
  let total = 0, best = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (!at(i, j)) continue;
    total++;
    if (seen[j * n + i]) continue;
    let size = 0;
    const stack = [[i, j]]; seen[j * n + i] = 1;
    while (stack.length) {
      const [a, b] = stack.pop(); size++;
      for (const [c, d] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) {
        if (c < 0 || d < 0 || c >= n || d >= n || seen[d * n + c] || !at(c, d)) continue;
        seen[d * n + c] = 1; stack.push([c, d]);
      }
    }
    best = Math.max(best, size);
  }
  return total ? best / total : 0;
}

/** ความชันโดยประมาณ (เมตรต่อเมตร) */
export function slopeAt(heightAt, x, z) {
  const e = 1;
  return Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
}

// ---------- ของที่เก็บได้ ----------
export const LOOT_KINDS = ["weapon", "ammo", "bandage", "vest"];
const WEAPON_POOL = ["pistol", "pistol", "smg", "smg", "rifle", "shotgun"];
const AMMO_OF = { pistol: "light", smg: "light", rifle: "heavy", shotgun: "shell" };
export const AMMO_PACK = { light: 40, heavy: 30, shell: 12 };
/** กระสุนที่ติดมากับปืนบนพื้น (ราว 2 แม็ก) — ถ้าน้อยไปบอทจะหมดกระสุนแล้วต้องต่อยกัน */
export const GUN_AMMO = { pistol: 24, smg: 60, rifle: 50, shotgun: 10 };

function rollLoot(r) {
  const x = r();
  if (x < 0.36) {
    const weapon = WEAPON_POOL[Math.floor(r() * WEAPON_POOL.length)];
    return { kind: "weapon", weapon, ammo: AMMO_OF[weapon], amount: GUN_AMMO[weapon] };
  }
  if (x < 0.66) {
    const ammo = ["light", "light", "heavy", "shell"][Math.floor(r() * 4)];
    return { kind: "ammo", ammo, amount: AMMO_PACK[ammo] };
  }
  if (x < 0.86) return { kind: "bandage", amount: 2 };
  return { kind: "vest", amount: 50 };
}

const PLACE_NAMES = ["หมู่บ้านริมหาด", "ฟาร์มกังหัน", "ท่าเรือเก่า", "เนินสถานีวิทยุ", "ลานไม้ซุง", "โรงสีร้าง", "บ้านไร่ปลายนา", "ตลาดน้ำร้าง", "ค่ายพักแรม", "หมู่บ้านชาวประมง", "สวนมะพร้าว", "โรงเรียนเก่า", "ประภาคาร", "เหมืองหินร้าง"];

/**
 * สร้างทั้งเกาะ: พื้น บ้าน ต้นไม้ หิน ของ และเส้นทางเครื่องบิน
 * houses = กล่องทึบ (ชนได้ บังกระสุน) trees/rocks = ทรงกระบอก/ทรงกลม
 */
export function makeWorld(seed) {
  const r = rng(seed * 9973 + 17);
  const { heightAt, shape, theme, time, name: kindName } = makeTerrain(seed);
  const land = (x, z, min = 1.2) => heightAt(x, z) > min;
  const pick = (tries, ok) => {
    for (let i = 0; i < tries; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * ISLAND_R * 1.12;
      const p = { x: Math.cos(a) * d, z: Math.sin(a) * d };
      if (ok(p)) return p;
    }
    return null;
  };
  const houses = [], places = [], trees = [], rocks = [], loot = [];
  const clear = (x, z, pad) => houses.every((h) => Math.abs(x - h.x) > h.w / 2 + pad || Math.abs(z - h.z) > h.d / 2 + pad);

  // หมู่บ้าน 4-6 แห่ง (ชื่อสุ่มจากรายการ) แต่ละแห่ง 3-5 หลัง บนที่ราบ
  const names = PLACE_NAMES.map((n) => [r(), n]).sort((p, q) => p[0] - q[0]).map((p) => p[1]).slice(0, 4 + Math.floor(r() * 3));
  for (const name of names) {
    const c = pick(400, (p) => land(p.x, p.z, 2) && slopeAt(heightAt, p.x, p.z) < 0.25 && places.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 60));
    if (!c) continue;
    places.push({ name, x: c.x, z: c.z });
    const n = 3 + Math.floor(r() * 3);
    for (let k = 0, tries = 0; k < n && tries < 60; tries++) {
      const x = c.x + (r() - 0.5) * 40, z = c.z + (r() - 0.5) * 40;
      const big = r() < 0.3;
      const w = big ? 10 + r() * 4 : 5 + r() * 3, d = big ? 7 + r() * 3 : 5 + r() * 2;
      const corners = [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x - w / 2, z + d / 2], [x + w / 2, z + d / 2]].map(([a, b]) => heightAt(a, b));
      if (Math.min(...corners) < 1.2 || Math.max(...corners) - Math.min(...corners) > 2.5 || !clear(x, z, 3)) continue;
      const base = Math.min(...corners) - 0.4;
      const h = { x, z, w, d, base, top: Math.max(...corners) + (big ? 5.5 : 3.6), color: Math.floor(r() * 4), big };
      houses.push(h);
      k++;
      // ของรอบบ้าน (ลานหน้าบ้าน)
      for (let j = 0; j < (big ? 4 : 2); j++) {
        const side = Math.floor(r() * 4);
        const off = [[0, -d / 2 - 1.4], [0, d / 2 + 1.4], [-w / 2 - 1.4, 0], [w / 2 + 1.4, 0]][side];
        const lx = x + off[0] + (side < 2 ? (r() - 0.5) * w * 0.8 : 0), lz = z + off[1] + (side >= 2 ? (r() - 0.5) * d * 0.8 : 0);
        if (land(lx, lz, SHORE + 0.3)) loot.push({ x: lx, z: lz, ...rollLoot(r) });
      }
    }
  }
  // ต้นไม้และหิน
  for (let i = 0; i < theme.trees; i++) {
    const p = pick(20, (q) => land(q.x, q.z, 1.5) && clear(q.x, q.z, 2.5));
    if (p) trees.push({ x: p.x, z: p.z, s: 0.8 + r() * 0.6, y: heightAt(p.x, p.z) });
  }
  for (let i = 0; i < 70; i++) {
    const p = pick(20, (q) => land(q.x, q.z, 0.8) && clear(q.x, q.z, 2));
    if (p) rocks.push({ x: p.x, z: p.z, r: 0.8 + r() * 1.4, y: heightAt(p.x, p.z) });
  }
  // ของกระจายกลางทุ่ง
  for (let i = 0; i < 45; i++) {
    const p = pick(20, (q) => land(q.x, q.z, 1) && clear(q.x, q.z, 1.5));
    if (p) loot.push({ x: p.x, z: p.z, ...rollLoot(r) });
  }
  loot.forEach((l, i) => { l.id = i + 1; l.y = heightAt(l.x, l.z); });

  // ที่กำบังเตี้ย (ลังไม้ข้างบ้าน กำแพงหินกลางทุ่ง) สูงพอบังตัวตอนหมอบ ใช้เลขสุ่มแยก ไม่กระทบของเดิม
  const rc = rng(seed * 131 + 7);
  const covers = [];
  const freeFor = (x, z, w, d) => clear(x, z, Math.max(w, d) / 2 + 1.5)
    && loot.every((l) => Math.hypot(l.x - x, l.z - z) > Math.max(w, d) / 2 + 1.2)
    && covers.every((c) => Math.abs(c.x - x) > (c.w + w) / 2 + 1.5 || Math.abs(c.z - z) > (c.d + d) / 2 + 1.5);
  const addCover = (x, z, w, d, h, kind) => {
    const hs = [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x - w / 2, z + d / 2], [x + w / 2, z + d / 2]].map(([a, b]) => heightAt(a, b));
    if (Math.min(...hs) < 0.9 || Math.max(...hs) - Math.min(...hs) > 0.8 || !freeFor(x, z, w, d)) return;
    covers.push({ x, z, w, d, base: Math.min(...hs) - 0.2, top: Math.max(...hs) + h, kind });
  };
  for (const h of houses) {
    for (let j = 0; j < 2; j++) {
      const a = rc() * Math.PI * 2, r0 = Math.max(h.w, h.d) / 2 + 3 + rc() * 4;
      addCover(h.x + Math.cos(a) * r0, h.z + Math.sin(a) * r0, 1.3, 1.3, 1.25, "crate");
    }
  }
  for (let i = 0; i < 45; i++) {
    const a = rc() * Math.PI * 2, d = Math.sqrt(rc()) * ISLAND_R * 0.9;
    const long = 3 + rc() * 3, along = rc() < 0.5;
    addCover(Math.cos(a) * d, Math.sin(a) * d, along ? long : 0.6, along ? 0.6 : long, 1.3, "wall");
  }

  // รถบักกี้: ใกล้หมู่บ้าน + กลางทุ่งอีกเล็กน้อย บนที่ราบ (เลขสุ่มแยก ไม่กระทบของเดิม)
  const rv = rng(seed * 577 + 3);
  const vehicles = [];
  const flatAround = (x, z) => { // พื้นรอบรถ 3.5 ม. ต่างกันไม่เกิน 0.9 ม.
    const h = heightAt(x, z);
    for (let i = 0; i < 8; i++) for (const r of [1.8, 3.5]) {
      if (Math.abs(heightAt(x + Math.cos(i * 0.785) * r, z + Math.sin(i * 0.785) * r) - h) > r * 0.26) return false;
    }
    return true;
  };
  const carOk = (x, z) => heightAt(x, z) > 1.3 && slopeAt(heightAt, x, z) < 0.18 && flatAround(x, z) && clear(x, z, 3.2)
    && covers.every((c) => Math.hypot(c.x - x, c.z - z) > 3.5)
    && trees.every((t) => Math.hypot(t.x - x, t.z - z) > 3.2) && rocks.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + 2.6) && vehicles.every((v) => Math.hypot(v.x - x, v.z - z) > 25);
  const spots = [...places.map((p) => ({ x: p.x, z: p.z, r0: 14, r1: 28 })), ...[0, 1, 2].map(() => ({ x: 0, z: 0, r0: 20, r1: ISLAND_R }))];
  for (const sp of spots) {
    for (let i = 0; i < 40; i++) {
      const a = rv() * Math.PI * 2, d = sp.r0 + rv() * (sp.r1 - sp.r0);
      const x = sp.x + Math.cos(a) * d, z = sp.z + Math.sin(a) * d;
      if (carOk(x, z)) { vehicles.push({ x, z, yaw: rv() * Math.PI * 2, color: Math.floor(rv() * 4) }); break; }
    }
    if (vehicles.length >= 8) break;
  }

  // เรือ: จอดในน้ำตื้นใกล้ฝั่ง หัวเรือชี้ออกทะเล (เกาะแฝดมีมากกว่า และจอดใกล้คอคอดก่อน)
  const rb = rng(seed * 811 + 5);
  const boats = [];
  const wet = (x, z) => heightAt(x, z) < SHORE - 0.25;
  const rays = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2 + rb() * 0.1, dx = Math.cos(a), dz = Math.sin(a);
    let shore = 0;
    for (let r = 10; r < 200; r += 1) if (heightAt(dx * r, dz * r) >= SHORE) shore = r; // ฝั่งสุดท้ายตามแนวนี้
    if (!shore) continue;
    for (let d = 3.5; d < 9; d += 0.5) {
      const x = dx * (shore + d), z = dz * (shore + d);
      if (Math.hypot(x, z) > 190) break;
      let ok = true;
      for (let k = 0; k < 8 && ok; k++) ok = wet(x + Math.cos(k * 0.785) * 2.4, z + Math.sin(k * 0.785) * 2.4);
      const landNear = () => { for (let k = 0; k < 16; k++) for (const rr of [3, 4, 5]) if (heightAt(x + Math.cos(k * 0.39) * rr, z + Math.sin(k * 0.39) * rr) > SHORE + 0.3) return true; return false; };
      if (ok && wet(x, z) && landNear()) { rays.push({ x, z, yaw: Math.atan2(dx, dz), shore, key: rb() }); break; }
    }
  }
  rays.sort((p, q) => (shape.id === "twin" ? p.shore - q.shore : p.key - q.key));
  for (const b of rays) {
    if (boats.length >= (shape.id === "twin" ? 5 : 3)) break;
    if (boats.every((o) => Math.hypot(o.x - b.x, o.z - b.z) > 45)) boats.push({ x: b.x, z: b.z, yaw: b.yaw, color: Math.floor(rb() * 4) });
  }

  // เส้นทางเครื่องบิน: ผ่านใกล้กลางเกาะ
  const ang = r() * Math.PI * 2, off = (r() - 0.5) * 80;
  const dir = { x: Math.cos(ang), z: Math.sin(ang) }, nrm = { x: -dir.z, z: dir.x };
  const plane = {
    from: { x: -dir.x * 230 + nrm.x * off, z: -dir.z * 230 + nrm.z * off },
    to: { x: dir.x * 230 + nrm.x * off, z: dir.z * 230 + nrm.z * off },
    alt: 110, speed: 34,
  };
  const kind = { shape: shape.id, theme: theme.id, time: time.id, name: kindName };
  return { seed, heightAt, houses, trees, rocks, loot, places, plane, covers, vehicles, boats, kind, theme, time };
}

// ---------- ชนสิ่งกีดขวาง ----------
/** ตารางแบ่งช่อง 12 ม. เก็บสิ่งกีดขวาง ไว้หาของใกล้ตัวเร็วๆ */
export function makeColliders(world) {
  const CELL = 12, map = new Map();
  const key = (i, j) => `${i},${j}`;
  const add = (o, x0, z0, x1, z1) => {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = key(i, j);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(o);
      }
  };
  const all = [];
  for (const h of world.houses) {
    const o = { type: "box", x0: h.x - h.w / 2, x1: h.x + h.w / 2, z0: h.z - h.d / 2, z1: h.z + h.d / 2, y0: h.base, y1: h.top };
    all.push(o); add(o, o.x0, o.z0, o.x1, o.z1);
  }
  for (const c of world.covers ?? []) {
    const o = { type: "box", x0: c.x - c.w / 2, x1: c.x + c.w / 2, z0: c.z - c.d / 2, z1: c.z + c.d / 2, y0: c.base, y1: c.top, low: true };
    all.push(o); add(o, o.x0, o.z0, o.x1, o.z1);
  }
  for (const t of world.trees) {
    const o = { type: "cyl", x: t.x, z: t.z, r: 0.35 * t.s, y0: t.y - 1, y1: t.y + 3.2 * t.s };
    all.push(o); add(o, t.x - 1, t.z - 1, t.x + 1, t.z + 1);
  }
  for (const k of world.rocks) {
    const o = { type: "sph", x: k.x, z: k.z, y: k.y, r: k.r };
    all.push(o); add(o, k.x - k.r, k.z - k.r, k.x + k.r, k.z + k.r);
  }
  const near = (x0, z0, x1, z1) => {
    const out = new Set();
    for (let i = Math.floor(Math.min(x0, x1) / CELL); i <= Math.floor(Math.max(x0, x1) / CELL); i++)
      for (let j = Math.floor(Math.min(z0, z1) / CELL); j <= Math.floor(Math.max(z0, z1) / CELL); j++)
        for (const o of map.get(key(i, j)) ?? []) out.add(o);
    return out;
  };
  return { all, near };
}

/**
 * เดินแบบชนของ: เลื่อน (x,z) ไป dx,dz รัศมีตัว rad แล้วดันออกจากสิ่งกีดขวาง ห้ามลงน้ำ
 * คืนตำแหน่งใหม่ { x, z }
 */
export function moveCircle(world, cols, x, z, dx, dz, rad = 0.45) {
  let nx = x + dx, nz = z + dz;
  if (world.heightAt(nx, nz) < SHORE) {
    // ลองเลื่อนทีละแกน (ไถลตามแนวชายหาด)
    if (world.heightAt(x + dx, z) >= SHORE) nz = z;
    else if (world.heightAt(x, z + dz) >= SHORE) nx = x;
    else return { x, z };
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const o of cols.near(nx - 2, nz - 2, nx + 2, nz + 2)) {
      if (o.type === "box") {
        const cx = Math.max(o.x0, Math.min(nx, o.x1)), cz = Math.max(o.z0, Math.min(nz, o.z1));
        let ex = nx - cx, ez = nz - cz, d = Math.hypot(ex, ez);
        if (d >= rad) continue;
        if (d < 1e-6) { // อยู่ในกล่อง: ดันออกด้านที่ใกล้ที่สุด
          const opts = [[o.x0 - rad - nx, 0], [o.x1 + rad - nx, 0], [0, o.z0 - rad - nz], [0, o.z1 + rad - nz]];
          const [px, pz] = opts.sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))[0];
          nx += px; nz += pz;
          continue;
        }
        nx = cx + (ex / d) * rad; nz = cz + (ez / d) * rad;
      } else {
        const rr = (o.type === "sph" ? o.r * 0.85 : o.r) + rad;
        const ex = nx - o.x, ez = nz - o.z, d = Math.hypot(ex, ez);
        if (d >= rr || d < 1e-6) continue;
        nx = o.x + (ex / d) * rr; nz = o.z + (ez / d) * rr;
      }
    }
  }
  return { x: nx, z: nz };
}

// ---------- ยิง/มองเห็น (ray) ----------
function rayBox(o, ox, oy, oz, dx, dy, dz, max) {
  let t0 = 0, t1 = max;
  for (const [p, d, lo, hi] of [[ox, dx, o.x0, o.x1], [oy, dy, o.y0, o.y1], [oz, dz, o.z0, o.z1]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return Infinity; continue; }
    let a = (lo - p) / d, b = (hi - p) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return Infinity;
  }
  return t0;
}
function raySphere(cx, cy, cz, r, ox, oy, oz, dx, dy, dz) {
  const lx = ox - cx, ly = oy - cy, lz = oz - cz;
  const b = lx * dx + ly * dy + lz * dz, c = lx * lx + ly * ly + lz * lz - r * r;
  const h = b * b - c;
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : c < 0 ? 0 : Infinity;
}
function rayCyl(o, ox, oy, oz, dx, dy, dz) {
  const a = dx * dx + dz * dz;
  if (a < 1e-9) return Infinity;
  const lx = ox - o.x, lz = oz - o.z;
  const b = lx * dx + lz * dz, c = lx * lx + lz * lz - o.r * o.r;
  const h = b * b - a * c;
  if (h < 0) return Infinity;
  const t = (-b - Math.sqrt(h)) / a;
  if (t < 0) return Infinity;
  const y = oy + dy * t;
  return y >= o.y0 && y <= o.y1 ? t : Infinity;
}

/** ระยะที่ ray (ทิศ d ต้องยาว 1) ชนสิ่งกีดขวางหรือพื้น ภายใน max เมตร (Infinity = ไม่ชน) */
export function rayWorld(world, cols, o, d, max) {
  let best = Infinity;
  for (const c of cols.near(o.x, o.z, o.x + d.x * max, o.z + d.z * max)) {
    const t = c.type === "box" ? rayBox(c, o.x, o.y, o.z, d.x, d.y, d.z, max)
      : c.type === "sph" ? raySphere(c.x, c.y, c.z, c.r, o.x, o.y, o.z, d.x, d.y, d.z)
        : rayCyl(c, o.x, o.y, o.z, d.x, d.y, d.z);
    if (t < best) best = t;
  }
  // พื้น: เดินทีละ 1 ม.
  const lim = Math.min(best, max);
  for (let t = 0.5; t < lim; t += 1) {
    if (o.y + d.y * t < world.heightAt(o.x + d.x * t, o.z + d.z * t)) return Math.max(0, t - 0.5);
  }
  return best <= max ? best : Infinity;
}

/** ray ชนตัวละคร (ทรงกระบอกตั้ง สูง a.h (ปกติ 1.8 หมอบเตี้ยลง) รัศมี 0.45) คืน { t, head } หรือ null */
export function rayActor(a, o, d, max, rad = 0.45) {
  // ระยะใกล้สุดระหว่างเส้นตรง (ray) กับแกนตั้งของตัวละคร
  const wx = o.x - a.x, wz = o.z - a.z;
  const hd = Math.hypot(d.x, d.z);
  if (hd < 1e-6) return null;
  const ux = d.x / hd, uz = d.z / hd;
  const along = -(wx * ux + wz * uz);
  if (along < 0) return null;
  const px = wx + ux * along, pz = wz + uz * along;
  const miss = Math.hypot(px, pz);
  if (miss > rad) return null;
  const t = (along - Math.sqrt(rad * rad - miss * miss)) / hd;
  if (t < 0 || t > max) return null;
  const y = o.y + d.y * t;
  const h = a.h ?? 1.8;
  if (y < a.y || y > a.y + h) return null;
  return { t, head: y > a.y + h - 0.3 };
}
