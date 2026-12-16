// อ่านข้อความภาษาไทยแบบออฟไลน์ (ไม่ใช้ AI): หารถ ออเดอร์ ร้าน เวลา จำนวน และสินค้าในประโยค
// ใช้ร่วมกันโดยผู้ช่วยสั่งงาน (commands.js) และการอ่านออเดอร์จากแชท (chat-orders.js)
// ตั้งใจให้เข้าใจรูปแบบที่พบบ่อยเท่านั้น ข้อความที่ไม่เข้าใจจะถูกแจ้งกลับ ไม่เดา
import { PRODUCTS, WINDOWS } from "./catalog.js";

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
/** ตัวเลขไทยเป็นอารบิก ตัดอักขระล่องหน ช่องว่างซ้ำเหลือช่องเดียว */
export const normText = (s) => String(s ?? "").normalize("NFC")
  .replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d)))
  .replace(/[​-‍﻿]/g, "")
  .replace(/\r\n?/g, "\n")
  .replace(/[ \t ]+/g, " ");

// ---------- ตัวเลขเป็นคำ (หนึ่ง ถึง เก้าสิบเก้า) ----------
const UNIT_WORDS = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
const WORD_NUM = new Map();
for (let n = 1; n < 100; n++) {
  const t = Math.floor(n / 10), u = n % 10;
  const tens = t === 0 ? "" : t === 1 ? "สิบ" : t === 2 ? "ยี่สิบ" : `${UNIT_WORDS[t]}สิบ`;
  const unit = u === 1 && t > 0 ? "เอ็ด" : UNIT_WORDS[u];
  WORD_NUM.set(tens + unit, n);
}
/** ตัวเลขหรือคำบอกจำนวน (ใช้ในนิพจน์ปกติ) */
export const NUM = `(\\d+(?:\\.\\d+)?|${[...WORD_NUM.keys()].sort((a, b) => b.length - a.length).join("|")})`;
export const toNum = (s) => (/^\d/.test(s) ? Number(s) : WORD_NUM.get(s) ?? NaN);

// ---------- รถ ----------
/** รถที่พูดถึงในข้อความ ตามลำดับที่พบ: "รถ 3", "คันที่ 2", "V4", "รถตู้เย็น", "6 ล้อ", ชื่อคนขับ */
export function findVehicles(vehicles, text) {
  const t = normText(text);
  const hits = [];
  const add = (v, index) => { if (v && !hits.some((h) => h.id === v.id)) hits.push({ id: v.id, index }); };
  const byNum = (n) => vehicles.find((v) => v.id === `V${n}` || v.name.replace(/\s+/g, "") === `รถ${n}`);
  for (const m of t.matchAll(new RegExp(`(?:รถ|คัน)\\s*(?:คันที่|ที่|หมายเลข|เบอร์|เลข)?\\s*${NUM}(?!\\s*(?:ล้อ|คัน|นาที|ชั่วโมง|ชม))`, "g"))) add(byNum(toNum(m[1])), m.index);
  for (const m of t.matchAll(/\bV(\d{1,2})\b/gi)) add(byNum(Number(m[1])), m.index);
  const type = (re, word) => { const m = re.exec(t); if (m) vehicles.filter((v) => v.type.includes(word)).forEach((v) => add(v, m.index)); };
  type(/ตู้เย็น|ห้องเย็น|รถเย็น/, "ตู้เย็น");
  type(/(?:6|หก)\s*ล้อ/, "6 ล้อ");
  for (const v of vehicles) {
    const first = String(v.driver ?? "").split(/\s+/)[0];
    const i = first.length >= 3 ? t.indexOf(first) : -1;
    if (i >= 0) add(v, i);
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.id);
}

// ---------- ร้านและออเดอร์ ----------
const SHOP_PREFIX = /^(?:ร้าน|ครัว|ข้าวแกง|ก๋วยเตี๋ยว|อาหารตามสั่ง|ส้มตำ|ข้าวมันไก่|หมูกระทะ|กาแฟ|คาเฟ่|เบเกอรี่|ขนมปัง)/;
/**
 * ร้านที่พูดถึงในข้อความ (ชื่อเต็มก่อน แล้วชื่อที่ตัดคำนำหน้าประเภทร้าน เช่น "ป้าแดง" = "ครัวป้าแดง")
 * คืน [{ customer, start, end }] ไม่ทับกัน เรียงตามตำแหน่ง และ ambiguous = ชื่อสั้นที่ตรงหลายร้าน
 */
export function findCustomers(customers, text) {
  const t = normText(text);
  const taken = [];
  const free = (s, e) => !taken.some((x) => s < x.end && e > x.start);
  const out = [], ambiguous = [];
  const full = [...customers].sort((a, b) => b.name.length - a.name.length);
  for (const c of full) {
    let i = t.indexOf(c.name);
    while (i >= 0) {
      if (free(i, i + c.name.length)) { taken.push({ start: i, end: i + c.name.length }); out.push({ customer: c, start: i, end: i + c.name.length }); }
      i = t.indexOf(c.name, i + 1);
    }
  }
  const cores = new Map();
  for (const c of customers) {
    const core = c.name.replace(SHOP_PREFIX, "");
    if (core.length >= 3 && core !== c.name) cores.set(core, [...(cores.get(core) ?? []), c]);
  }
  for (const [core, list] of [...cores].sort((a, b) => b[0].length - a[0].length)) {
    let i = t.indexOf(core);
    while (i >= 0) {
      if (free(i, i + core.length)) {
        taken.push({ start: i, end: i + core.length });
        if (list.length === 1) out.push({ customer: list[0], start: i, end: i + core.length });
        else ambiguous.push({ text: core, candidates: list.map((c) => c.name), start: i });
      }
      i = t.indexOf(core, i + 1);
    }
  }
  return { hits: out.sort((a, b) => a.start - b.start), ambiguous };
}

/** ออเดอร์ที่พูดถึง: เลขที่ (SO-0005, so5) หรือชื่อร้านที่มีออเดอร์วันนี้ คืน { ids, ambiguous, noOrder } */
export function findOrders(state, text) {
  const t = normText(text);
  const ids = [];
  const add = (id) => { if (id && !ids.includes(id)) ids.push(id); };
  for (const m of t.matchAll(/SO[-\s]?0*(\d{1,4})\b/gi)) {
    const id = `SO-${m[1].padStart(4, "0")}`;
    add(state.orders.some((o) => o.id === id) ? id : null);
  }
  const noOrder = [];
  const { hits, ambiguous } = findCustomers(state.customers, t.replace(/SO[-\s]?\d{1,4}/gi, (s) => " ".repeat(s.length)));
  for (const h of hits) {
    const mine = state.orders.filter((o) => o.customer === h.customer.id);
    const live = mine.filter((o) => o.status === "planned");
    if (live.length) live.forEach((o) => add(o.id));
    else if (mine.length) add(mine.at(-1).id);
    else noOrder.push(h.customer.name);
  }
  return { ids, ambiguous: ambiguous.map((a) => `"${a.text}" ตรงกับหลายร้าน (${a.candidates.join(", ")})`), noOrder };
}

// ---------- เวลา ----------
const clampDay = (m) => Math.max(0, Math.min(24 * 60, m));
/** เวลาในประโยค: 13:00, 13.30, 10 โมง, บ่าย 2, บ่ายโมง, เที่ยง, 4 โมงเย็น, 1 ทุ่ม คืนนาที หรือ null */
function timeAt(s) {
  let m;
  if ((m = /^(\d{1,2})[:.](\d{2})(?:\s*น\.?)?/.exec(s)) && +m[1] < 24 && +m[2] < 60) return { min: +m[1] * 60 + +m[2], len: m[0].length };
  if ((m = /^เที่ยง(?:วัน|ตรง)?/.exec(s))) return { min: 12 * 60, len: m[0].length };
  if ((m = /^บ่ายโมง(?:ครึ่ง)?/.exec(s))) return { min: 13 * 60 + (m[0].endsWith("ครึ่ง") ? 30 : 0), len: m[0].length };
  if ((m = new RegExp(`^บ่าย\\s*${NUM}(?:\\s*โมง)?(ครึ่ง)?`).exec(s)) && toNum(m[1]) <= 5) return { min: (12 + toNum(m[1])) * 60 + (m[2] ? 30 : 0), len: m[0].length };
  if ((m = new RegExp(`^${NUM}\\s*โมง(เช้า|เย็น)?(ครึ่ง)?`).exec(s))) {
    let h = toNum(m[1]);
    if (m[2] === "เย็น" && h < 12) h += 12;
    if (h >= 1 && h <= 6 && m[2] !== "เช้า") h += 12; // "4 โมง" ในงานส่งของ = 16:00
    if (h <= 23) return { min: h * 60 + (m[3] ? 30 : 0), len: m[0].length };
  }
  if ((m = new RegExp(`^${NUM}\\s*ทุ่ม`).exec(s)) && toNum(m[1]) <= 5) return { min: (18 + toNum(m[1])) * 60, len: m[0].length };
  return null;
}
/** หาเวลาทั้งหมดในข้อความ [{min, start, end}] */
export function findTimes(text) {
  const t = normText(text);
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (i > 0 && /[\d:.]/.test(t[i - 1]) && /\d/.test(t[i])) continue;
    if (/[A-Za-z]/.test(t[i - 1] ?? "") || t.slice(Math.max(0, i - 3), i).toUpperCase().endsWith("SO-")) continue;
    const r = timeAt(t.slice(i));
    if (r) { out.push({ min: r.min, start: i, end: i + r.len }); i += r.len - 1; }
  }
  return out;
}

/**
 * ช่วงรับของจากข้อความ: "13:00-15:00", "ก่อน 10 โมง", "หลังบ่ายโมง", "ช่วงบ่าย", "ทั้งวัน"
 * คืน { window } หรือ { window: "custom", open, close } หรือ null
 */
export function findWindow(text) {
  const t = normText(text);
  const times = findTimes(t);
  for (let k = 0; k + 1 < times.length; k++) {
    const gap = t.slice(times[k].end, times[k + 1].start);
    if (/^\s*(?:-|–|ถึง|ถึงเวลา|ไป)\s*$/.test(gap) && times[k + 1].min > times[k].min) return { window: "custom", open: times[k].min, close: times[k + 1].min };
  }
  for (const x of times) {
    const before = t.slice(Math.max(0, x.start - 12), x.start);
    if (/(?:ก่อน|ไม่เกิน|ภายใน)\s*(?:เวลา)?\s*$/.test(before)) return { window: "custom", open: Math.min(7 * 60, x.min - 60), close: x.min };
    if (/(?:หลัง|ตั้งแต่|หลังจาก)\s*(?:เวลา)?\s*$/.test(before)) return { window: "custom", open: x.min, close: clampDay(Math.max(x.min + 60, 17 * 60)) };
    if (/(?:ตอน|ประมาณ|ราว|เวลา|ช่วง|รับ|ส่ง|เป็น|มา)\s*$/.test(before)) return { window: "custom", open: Math.max(5 * 60, x.min - 30), close: Math.min(22 * 60, x.min + 60) };
  }
  if (/ก่อนร้านเปิด|ก่อนเปิดร้าน|เช้ามืด|เช้าตรู่/.test(t)) return { window: "early" };
  if (/ทั้งวัน|เวลาไหนก็ได้|ตอนไหนก็ได้|กี่โมงก็ได้/.test(t)) return { window: "allday" };
  if (/(?:ช่วง|ตอน|เป็น|ขอ|รับ|ส่ง)\s*บ่าย|^บ่าย|\sบ่าย(?!\s*\d)/.test(t)) return { window: "afternoon" };
  if (/(?:ช่วง|ตอน|เป็น|ขอ|รับ|ส่ง)\s*เช้า|^เช้า|\sเช้า/.test(t)) return { window: "morning" };
  return null;
}
export const windowText = (w) => (w.window === "custom" ? `${hm(w.open)}–${hm(w.close)}` : `${WINDOWS[w.window].name} ${hm(WINDOWS[w.window].open)}–${hm(WINDOWS[w.window].close)}`);
const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

/** จำนวนนาที: "30 นาที", "1 ชม.", "ชั่วโมงครึ่ง", "ครึ่งชั่วโมง", "1 ชั่วโมง 15 นาที" */
export function findMinutes(text) {
  const t = normText(text);
  let m;
  if (/ครึ่งชั่วโมง|ครึ่งชม/.test(t)) return 30;
  if (/(?:^|[^\d])ชั่วโมงครึ่ง/.test(t)) return 90;
  const h = new RegExp(`${NUM}\\s*(?:ชั่วโมง|ชม\\.?|hr|hour)(ครึ่ง)?`, "i").exec(t);
  const mm = new RegExp(`${NUM}\\s*(?:นาที|นาท|min)`, "i").exec(t);
  if (h || mm) return Math.round((h ? toNum(h[1]) * 60 + (h[2] ? 30 : 0) : 0) + (mm ? toNum(mm[1]) : 0));
  if ((m = /(?:^|\s)ชั่วโมงนึง|หนึ่งชั่วโมง/.exec(t))) return 60;
  return null;
}

// ---------- สินค้า ----------
/** คำที่ลูกค้ามักพิมพ์ -> รหัสสินค้า (คำยาวก่อน กัน "ไข่" ชน "ไข่ไก่") */
export const PRODUCT_WORDS = {
  egg: ["ไข่ไก่", "ไข่"],
  oil: ["น้ำมันพืช", "น้ำมันปาล์ม", "น้ำมัน"],
  rice: ["ข้าวหอมมะลิ", "ข้าวสาร", "ข้าวหอม", "ข้าว"],
  sugar: ["น้ำตาลทราย", "น้ำตาล"],
  pork: ["หมูสามชั้น", "สามชั้น", "หมู"],
  chicken: ["อกไก่", "เนื้อไก่", "ไก่"],
  veg: ["ผักรวม", "ผัก"],
  milk: ["นมสด", "นมจืด", "นม"],
  coffee: ["เมล็ดกาแฟคั่ว", "เมล็ดกาแฟ", "กาแฟคั่ว", "กาแฟ"],
  flour: ["แป้งสาลี", "แป้งขนมปัง", "แป้ง"],
  butter: ["เนยจืด", "เนยสด", "เนย"],
  fishsauce: ["น้ำปลา"],
  noodle: ["เส้นก๋วยเตี๋ยว", "เส้นเล็ก", "เส้นใหญ่", "เส้นหมี่", "ก๋วยเตี๋ยว", "เส้น"],
  water: ["น้ำดื่ม", "น้ำเปล่า"],
};
const WORDS = Object.entries(PRODUCT_WORDS).flatMap(([k, ws]) => ws.map((w) => [w, k])).sort((a, b) => b[0].length - a[0].length);
const UNIT = "(แผง|ปี๊บ|ปิ๊บ|ปี้บ|ถุง|แพ็ค|แพ็ก|แพค|ลัง|กล่อง|กก\\.?|กิโลกรัม|กิโล|โล|ขวด|ถาด|ห่อ|ชิ้น|อัน)?";

/**
 * สินค้าและจำนวนในข้อความ (ข้อความควรตัดชื่อร้านออกก่อน)
 * คืน { items: [{product, qty}], problems: [] } จำนวนเป็นกิโลกรัมแต่สินค้าขายเป็นหน่วยอื่นจะแปลงเป็นหน่วยขาย
 */
export function findItems(text) {
  const t = normText(text);
  const used = [];
  const free = (s, e) => !used.some((x) => s < x.end && e > x.start);
  const found = [];
  for (const [w, k] of WORDS) {
    let i = t.indexOf(w);
    while (i >= 0) {
      if (free(i, i + w.length)) { used.push({ start: i, end: i + w.length }); found.push({ product: k, word: w, start: i, end: i + w.length }); }
      i = t.indexOf(w, i + 1);
    }
  }
  found.sort((a, b) => a.start - b.start);
  const items = [], problems = [];
  const after = new RegExp(`^\\s*(?:[:=x×*]\\s*)?(?:อีก\\s*)?${NUM}\\s*${UNIT}`);
  // จำนวนหน้าชื่อสินค้า ("ขอ 5 ลัง นมสด") ใช้ได้เมื่ออยู่ต้นข้อความหรือหลังคำขอ ไม่ใช่ตัวเลขของคำที่ไม่รู้จักก่อนหน้า
  const before = new RegExp(`(?:^|[\\n,;]|ขอ|เอา|สั่ง|อีก|กับ|และ)\\s*${NUM}\\s*${UNIT}\\s*$`);
  let consumed = 0; // จำนวนที่ใช้ไปแล้วกับสินค้าก่อนหน้า ห้ามใช้ซ้ำ
  found.forEach((f, n) => {
    const next = found[n + 1]?.start ?? t.length;
    let m = after.exec(t.slice(f.end, next));
    if (m) consumed = f.end + m[0].length;
    else {
      m = before.exec(t.slice(Math.max(consumed, found[n - 1]?.end ?? 0), f.start).slice(-24));
      consumed = f.end;
    }
    const p = PRODUCTS[f.product];
    if (!m || !(toNum(m[1]) > 0)) { problems.push(`ไม่พบจำนวนของ "${f.word}"`); return; }
    let qty = toNum(m[1]);
    const unit = m[2] ?? "";
    if (/^(?:กก|กิโล|โล)/.test(unit) && p.unit !== "กก." && p.kg > 1) {
      const conv = Math.max(1, Math.round(qty / p.kg));
      problems.push(`${p.name} ${qty} กก. แปลงเป็น ${conv} ${p.unit}`);
      qty = conv;
    }
    if (!Number.isInteger(qty)) { problems.push(`จำนวน${p.name}ต้องเป็นจำนวนเต็ม`); qty = Math.round(qty); }
    const same = items.find((x) => x.product === f.product);
    if (same) same.qty += qty; else items.push({ product: f.product, qty });
  });
  return { items, problems };
}

/** ปิดเบอร์โทร อีเมล และไอดีไลน์ ก่อนส่งข้อความให้ AI */
export function maskContacts(text) {
  return normText(text)
    .replace(/(?:\+?66[-\s]?|0)\d{1,2}[-\s]?\d{3}[-\s]?\d{3,4}/g, "[เบอร์โทร]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[อีเมล]")
    .replace(/(?:line\s*(?:id)?|ไลน์|ไอดีไลน์)\s*[:：]?\s*@?[\w.-]{3,}/gi, "[ไลน์]");
}
