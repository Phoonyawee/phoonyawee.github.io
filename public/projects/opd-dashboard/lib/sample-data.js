// สร้างข้อมูลตัวอย่าง (จำลอง) หนึ่งวันของ OPD ด้วยการจำลองคิวจริง:
// แต่ละขั้นมีจำนวนเจ้าหน้าที่/แพทย์จำกัด คนไข้ต้องรอจนมีคนว่าง เวลารอจึงเกิดจากคิวเอง ไม่ได้สุ่มตรงๆ
import { CLINICS, RIGHTS, LWBS, NOSHOW } from "./opd-stats.js";

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const H = (h, m = 0) => h * 60 + m;
// คลินิก: สัดส่วนคนไข้, จำนวนแพทย์, เวลาเริ่มตรวจจริง, เวลาตรวจต่อคน (นาที)
// noShow = สัดส่วนคนไข้นัดที่ไม่มา (งานวิจัยในต่างประเทศพบราว 5-30% แล้วแต่คลินิก)
const CLINIC_SETUP = {
  "อายุรกรรม": { weight: 30, doctors: 4, start: H(8, 35), svc: [8, 14], prefix: "M", noShow: 0.1 },
  "ศัลยกรรม": { weight: 15, doctors: 2, start: H(9, 20), svc: [7, 11], prefix: "S", noShow: 0.12 }, // แพทย์ติดราวด์วอร์ด/ห้องผ่าตัด
  "กุมารเวชกรรม": { weight: 15, doctors: 2, start: H(8, 30), svc: [7, 11], prefix: "P", noShow: 0.24 }, // พ่อแม่ต้องลางาน/เด็กหายแล้ว
  "สูติ-นรีเวช": { weight: 14, doctors: 2, start: H(8, 50), svc: [8, 13], prefix: "G", noShow: 0.08 },
  "ออร์โธปิดิกส์": { weight: 14, doctors: 2, start: H(8, 30), svc: [6, 10], prefix: "O", noShow: 0.15 },
  "จักษุ": { weight: 12, doctors: 2, start: H(8, 30), svc: [5, 9], prefix: "E", noShow: 0.05 },
};
// น้ำหนักคนไข้มาถึงทุกครึ่งชั่วโมง ตั้งแต่ 06:30 (คนไข้มาเช้าเพื่อจองคิว)
const ARRIVAL_SLOTS = [[H(6, 30), 5], [H(7), 11], [H(7, 30), 16], [H(8), 17], [H(8, 30), 14], [H(9), 11], [H(9, 30), 8], [H(10), 7], [H(10, 30), 5], [H(11), 4], [H(11, 30), 3], [H(12), 2], [H(12, 30), 3], [H(13), 3]];

/** จำลองหลายจุดบริการ: ผู้ให้บริการ k คน, เปิดเวลา open, คิวตามลำดับ (priority ต่ำ = ได้ก่อน) */
function serve(items, { servers, open, svc, priority = (x) => x.ready, patience = null }) {
  const free = Array(servers).fill(open);
  const waiting = [...items].sort((a, b) => a.ready - b.ready);
  const queue = [];
  let t = open;
  while (waiting.length || queue.length) {
    const s = free.indexOf(Math.min(...free));
    t = Math.max(t, free[s]);
    if (!queue.length && waiting.length) t = Math.max(t, waiting[0].ready);
    while (waiting.length && waiting[0].ready <= t) queue.push(waiting.shift());
    // คนที่รอนานเกินจะทนได้ กลับบ้านไปก่อน
    if (patience) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].patience != null && t - queue[i].ready > queue[i].patience) {
      const [x] = queue.splice(i, 1); x.left = x.ready + x.patience;
    }
    if (!queue.length) continue;
    queue.sort((a, b) => priority(a) - priority(b));
    const x = queue.shift();
    x.start = t; x.end = t + svc(x);
    free[s] = x.end;
  }
  return items;
}

/** ข้อมูลตัวอย่าง ณ เวลา asOf (ค่าเริ่มต้น 11:00 ช่วงที่คิวยังแน่น) */
export const SAMPLE_AS_OF = H(11);
export function generateSample({ seed = 2569, asOf = SAMPLE_AS_OF } = {}) {
  const rnd = mulberry32(seed);
  const between = (a, b) => Math.round(a + rnd() * (b - a));
  const pick = (pairs) => { let r = rnd() * pairs.reduce((s, [, w]) => s + w, 0); for (const [v, w] of pairs) if ((r -= w) < 0) return v; return pairs.at(-1)[0]; };

  // 1) คนไข้มาถึง
  const people = [];
  for (const [slot, w] of ARRIVAL_SLOTS) {
    const n = Math.round(w * 2.3 * (0.85 + rnd() * 0.3));
    for (let i = 0; i < n; i++) {
      const clinic = pick(CLINICS.map((c) => [c, CLINIC_SETUP[c].weight]));
      const type = rnd() < 0.42 ? "นัด" : "walk-in";
      // คนไข้นัดมีเวลานัด (ทุก 15 นาที 08:30–11:30) และมาก่อนเวลานัด 10–60 นาที
      const appt = type === "นัด" ? H(8, 30) + 15 * Math.floor(rnd() * 13) : null;
      const arrive = appt != null ? Math.max(H(6, 30), appt - between(10, 60)) : slot + Math.floor(rnd() * 30);
      if (arrive > asOf) continue;
      people.push({
        clinic, type, arrive, appt,
        right: pick([[RIGHTS[0], 48], [RIGHTS[1], 24], [RIGHTS[2], 18], [RIGHTS[3], 10]]),
        lab: rnd() < 0.3, drugs: rnd() < 0.86,
        patience: type === "walk-in" && rnd() < 0.35 ? between(70, 150) : null,
        r: rnd(),
      });
    }
  }
  people.sort((a, b) => a.arrive - b.arrive);

  // 2) คัดกรอง: พยาบาล 5 คน เริ่ม 07:00
  serve(people.map((p) => Object.assign(p, { ready: p.arrive })), { servers: 5, open: H(7), svc: () => between(3, 5) });
  for (const p of people) p.screen = p.end;

  // 3) พบแพทย์: แยกคิวตามคลินิก คนไข้นัดเรียกตามเวลานัด walk-in เรียกตามลำดับที่มา (แทรกระหว่างคิวนัด)
  for (const c of CLINICS) {
    const cfg = CLINIC_SETUP[c];
    const list = people.filter((p) => p.clinic === c);
    for (const p of list) { p.ready = p.screen; p.start = p.end = p.left = undefined; }
    serve(list, { servers: cfg.doctors, open: cfg.start, svc: () => between(...cfg.svc), priority: (p) => (p.appt != null ? Math.max(p.appt, p.ready) : p.ready + 25), patience: true });
    for (const p of list) if (p.left == null) { p.docIn = p.start; p.docOut = p.end; }
  }

  // 4) Lab/X-ray (รอผล 25–75 นาที), ผลลัพธ์, ชำระเงิน, รับยา
  const seen = people.filter((p) => p.docOut != null);
  for (const p of seen) {
    if (p.lab) p.labDone = p.docOut + between(25, 75);
    p.outcome = p.r < 0.04 ? "Admit" : p.r < 0.055 ? "Refer" : "กลับบ้าน";
  }
  const going = seen.filter((p) => p.outcome === "กลับบ้าน");
  for (const p of going) { p.ready = p.labDone ?? p.docOut; p.start = p.end = undefined; }
  serve(going, { servers: 3, open: H(7, 30), svc: () => between(2, 4) });
  for (const p of going) p.pay = p.end;
  const pharmacy = going.filter((p) => p.drugs);
  for (const p of pharmacy) { p.ready = p.pay; p.start = p.end = undefined; }
  serve(pharmacy, { servers: 4, open: H(8), svc: () => between(4, 7) });
  for (const p of pharmacy) p.drug = p.end;

  // 5) ตัดที่เวลา asOf: อะไรที่ยังไม่เกิดให้เป็นค่าว่าง
  const seq = {};
  const out = people.map((p) => {
    const cfg = CLINIC_SETUP[p.clinic];
    seq[p.clinic] = (seq[p.clinic] || 0) + 1;
    const cut = (t) => (t != null && t <= asOf ? t : null);
    const v = {
      queue: `${cfg.prefix}${String(seq[p.clinic]).padStart(3, "0")}`,
      clinic: p.clinic, type: p.type, right: p.right, lab: p.lab, appt: p.appt,
      arrive: p.arrive, screen: cut(p.screen), docIn: cut(p.docIn), docOut: cut(p.docOut),
      labDone: p.lab ? cut(p.labDone) : null, pay: cut(p.pay), drug: cut(p.drug),
      outcome: "", sample: true,
    };
    // ไม่มีเวลาไหนหลังจากช่องที่ว่างไปแล้ว
    let gap = false;
    for (const k of ["screen", "docIn", "docOut", "labDone", "pay", "drug"]) {
      if (k === "labDone" && !p.lab) continue;
      if (gap) v[k] = null; else if (v[k] == null) gap = true;
    }
    if (p.left != null && p.left <= asOf) v.outcome = LWBS;
    else if (v.docOut != null && p.outcome !== "กลับบ้าน" && (!p.lab || v.labDone != null)) v.outcome = p.outcome;
    else if (p.outcome === "กลับบ้าน" && (p.drugs ? v.drug != null : v.pay != null)) v.outcome = "กลับบ้าน";
    return v;
  });

  // 6) คนไข้นัดที่ไม่มา: สุ่มแยกด้วย seed อีกตัว จึงไม่กระทบคิวของคนที่มาจริง
  //    รู้ว่าไม่มาเมื่อเลยเวลานัดไปแล้วอย่างน้อย 30 นาที ช่วงสายไม่มาบ่อยกว่าช่วงเช้า
  const r2 = mulberry32(seed + 1);
  const rights = [[RIGHTS[0], 48], [RIGHTS[1], 24], [RIGHTS[2], 18], [RIGHTS[3], 10]];
  for (const c of CLINICS) {
    const cfg = CLINIC_SETUP[c];
    const came = people.filter((p) => p.clinic === c && p.appt != null && p.appt <= asOf - 30).length;
    const n = Math.round((came * cfg.noShow) / (1 - cfg.noShow));
    for (let i = 0; i < n; i++) {
      const slots = [];
      for (let t = H(8, 30); t <= asOf - 30; t += 15) slots.push([t, t >= H(10) ? 1.6 : 1]);
      let r = r2() * slots.reduce((a, [, w]) => a + w, 0), appt = slots[0][0];
      for (const [t, w] of slots) if ((r -= w) < 0) { appt = t; break; }
      let x = r2() * 100, right = rights[0][0];
      for (const [k, w] of rights) if ((x -= w) < 0) { right = k; break; }
      out.push({
        queue: `${cfg.prefix}N${String(i + 1).padStart(2, "0")}`, clinic: c, type: "นัด", right, lab: false, appt,
        arrive: null, screen: null, docIn: null, docOut: null, labDone: null, pay: null, drug: null,
        outcome: NOSHOW, sample: true,
      });
    }
  }
  return out;
}
