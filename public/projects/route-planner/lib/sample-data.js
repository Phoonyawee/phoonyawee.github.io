// ข้อมูลตัวอย่าง: ลูกค้า (ร้านอาหาร ร้านกาแฟ เบเกอรี่) ในกรุงเทพฯ และออเดอร์ส่งของ 1 วัน
// ชื่อร้าน ผู้ติดต่อ เบอร์โทร และเลขที่อยู่เป็นของสมมติ พิกัดสุ่มรอบย่านจริงเพื่อให้แผนที่ดูสมจริงเท่านั้น
// ใช้ตัวสุ่มแบบกำหนด seed ผลเหมือนเดิมทุกครั้ง
import { PRODUCTS, WINDOWS, serviceMinutes } from "./catalog.js";

/** วันส่งของของชุดตัวอย่าง */
export const SAMPLE_DATE = "2026-12-17";

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));
/** สลับลำดับแบบ Fisher-Yates (ผลเหมือนกันทุกเบราว์เซอร์ ต่างจาก sort แบบสุ่ม) */
function shuffle(r, xs) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ย่าน: จุดกลาง (โดยประมาณ) และถนน/ซอยที่ใช้ทำที่อยู่สมมติ
const DISTRICTS = [
  { name: "อโศก", lat: 13.7385, lng: 100.561, road: "ซ.สุขุมวิท 21" },
  { name: "ทองหล่อ", lat: 13.733, lng: 100.584, road: "ซ.สุขุมวิท 55" },
  { name: "พระโขนง", lat: 13.715, lng: 100.592, road: "ซ.สุขุมวิท 71" },
  { name: "อ่อนนุช", lat: 13.705, lng: 100.601, road: "ซ.อ่อนนุช" },
  { name: "บางนา", lat: 13.669, lng: 100.62, road: "ถ.บางนา-ตราด" },
  { name: "ศรีนครินทร์", lat: 13.695, lng: 100.647, road: "ถ.ศรีนครินทร์" },
  { name: "ประเวศ", lat: 13.718, lng: 100.676, road: "ถ.เฉลิมพระเกียรติ ร.9" },
  { name: "บางกะปิ", lat: 13.766, lng: 100.644, road: "ถ.ลาดพร้าว" },
  { name: "พระราม 9", lat: 13.757, lng: 100.565, road: "ถ.พระราม 9" },
  { name: "ห้วยขวาง", lat: 13.778, lng: 100.574, road: "ถ.รัชดาภิเษก" },
  { name: "ลาดพร้าว", lat: 13.806, lng: 100.59, road: "ซ.ลาดพร้าว 71" },
  { name: "อารีย์", lat: 13.78, lng: 100.545, road: "ซ.พหลโยธิน 7" },
  { name: "สามย่าน", lat: 13.733, lng: 100.529, road: "ถ.พระราม 4" },
  { name: "สีลม", lat: 13.727, lng: 100.531, road: "ถ.สีลม" },
  { name: "สาทร", lat: 13.719, lng: 100.529, road: "ถ.สาทรใต้" },
  { name: "พระราม 3", lat: 13.696, lng: 100.539, road: "ถ.พระราม 3" },
];

// ประเภทร้าน: คำนำหน้าชื่อ สินค้าที่มักสั่ง และช่วงเวลารับของที่มักขอ
const TYPES = {
  cafe: { label: "ร้านกาแฟ", prefixes: ["กาแฟ", "คาเฟ่"], products: ["coffee", "milk", "sugar", "water"], windows: ["early", "early", "morning", "allday"] },
  bakery: { label: "เบเกอรี่", prefixes: ["เบเกอรี่", "ขนมปัง"], products: ["flour", "butter", "egg", "milk", "sugar"], windows: ["early", "morning", "allday"] },
  restaurant: {
    label: "ร้านอาหาร",
    prefixes: ["ครัว", "ข้าวแกง", "ก๋วยเตี๋ยว", "อาหารตามสั่ง", "ส้มตำ", "ข้าวมันไก่", "หมูกระทะ"],
    products: ["rice", "oil", "egg", "pork", "chicken", "veg", "fishsauce", "noodle"],
    windows: ["morning", "morning", "afternoon", "allday", "allday"],
  },
};
const NAMES = ["บ้านสวน", "ริมคลอง", "ใบเตย", "มะลิ", "สองพี่น้อง", "ต้นมะขาม", "หอมกรุ่น", "เจ๊นิด", "ทุ่งทอง", "บ้านไม้", "นายอ้วน", "แม่ศรี",
  "ลุงหมี", "ฟ้าใส", "ดอกแก้ว", "ชบา", "ตาหวาน", "พี่ต้อม", "หัวมุม", "ร่มไทร", "ใจดี", "บัวบาน", "สายลม", "น้องเล็ก", "เรือนไทย", "คุณยาย", "ศาลาแดง", "ท่าน้ำ"];
const CONTACTS = ["คุณแดง", "คุณนิด", "คุณต้อม", "คุณเอ", "คุณบี", "คุณหน่อย", "คุณจิ๋ว", "คุณโอ๋", "คุณแอน", "คุณปู", "คุณเล็ก", "คุณตุ่ม"];
const NOTES = ["", "", "", "", "ส่งทางประตูหลังร้าน", "โทรแจ้งก่อนถึง 10 นาที", "จอดหน้าร้านไม่ได้ จอดในซอยข้างร้าน", "ฝากไว้กับ รปภ. ได้"];

const round5 = (x) => Math.round(x * 1e5) / 1e5;

/** ลูกค้าทั้งหมด (ร้านแรกเป็น "ครัวป้าแดง" ไว้ใช้เป็นตัวอย่างในคำอธิบาย) */
export function sampleCustomers(seed = 17) {
  const r = rng(seed);
  const used = new Set(["ครัวป้าแดง"]);
  const out = [];
  const typeKeys = ["restaurant", "restaurant", "restaurant", "cafe", "cafe", "bakery"];
  for (let n = 0; n < 56; n++) {
    const type = n === 0 ? "restaurant" : pick(r, typeKeys);
    const d = n === 0 ? DISTRICTS[3] : DISTRICTS[n % DISTRICTS.length];
    let name = "ครัวป้าแดง";
    while (n > 0 && used.has(name)) name = `${pick(r, TYPES[type].prefixes)}${pick(r, NAMES)}`;
    used.add(name);
    const window = n === 0 ? "morning" : pick(r, TYPES[type].windows);
    out.push({
      id: `C${String(n + 1).padStart(2, "0")}`,
      name, type, district: d.name,
      address: `เลขที่ ${int(r, 3, 250)}${r() < 0.3 ? `/${int(r, 1, 40)}` : ""} ${d.road}`,
      lat: round5(d.lat + (r() - 0.5) * 0.024), lng: round5(d.lng + (r() - 0.5) * 0.024),
      contact: pick(r, CONTACTS), phone: `08${int(r, 1, 9)}-000-${String(int(r, 0, 9999)).padStart(4, "0")}`,
      window, note: pick(r, NOTES),
    });
  }
  return out;
}

/** ออเดอร์ของวันส่งของ: ลูกค้า 46 ร้าน ร้านละ 1 ออเดอร์ */
export function sampleOrders(customers, seed = 1217) {
  const r = rng(seed);
  const chosen = customers.filter((c, i) => i === 0 || r() < 0.83).slice(0, 46);
  return chosen.map((c, n) => {
    const t = TYPES[c.type];
    const kinds = shuffle(r, t.products).slice(0, int(r, 2, 4));
    const items = kinds.map((k) => {
      const p = PRODUCTS[k];
      const qty = p.kg >= 9 ? int(r, 1, 6) : p.kg >= 4 ? int(r, 2, 10) : int(r, 5, 30);
      return { product: k, name: p.name, unit: p.unit, qty, kg: Math.round(qty * p.kg * 10) / 10 };
    });
    if (n === 0) items.splice(0, items.length, { product: "egg", name: PRODUCTS.egg.name, unit: PRODUCTS.egg.unit, qty: 10, kg: 19 }, { product: "oil", name: PRODUCTS.oil.name, unit: PRODUCTS.oil.unit, qty: 2, kg: 34 });
    const kg = Math.round(items.reduce((s, i) => s + i.kg, 0) * 10) / 10;
    const w = WINDOWS[c.window];
    return {
      id: `SO-${String(n + 1).padStart(4, "0")}`, customer: c.id, items, kg,
      window: c.window, open: w.open, close: w.close, service: serviceMinutes(kg), note: c.note, status: "planned",
    };
  });
}
