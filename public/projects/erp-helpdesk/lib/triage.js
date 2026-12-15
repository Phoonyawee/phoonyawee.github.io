// คัดแยก ticket แบบออฟไลน์ (ไม่ใช้ AI): ให้คะแนนจากคำสำคัญ แล้วบอกเหตุผลทุกครั้งว่าทำไมจัดแบบนี้
// โหมด AI (เฟส 3) จะคืนผลรูปแบบเดียวกันนี้ หน้าเว็บจึงแสดงได้เหมือนกัน
import { normalize } from "./text.js";
import { MODULES, CATEGORIES, agentFor } from "./catalog.js";

// [คำ, น้ำหนัก] คำอังกฤษสั้นๆ (po, so, ot) ต้องเป็นคำทั้งคำ คำไทยเทียบแบบเป็นส่วนหนึ่งของข้อความ
const MODULE_WORDS = {
  ac: [["งวดบัญชี", 4], ["ปิดงวด", 3], ["period", 3], ["ใบแจ้งหนี้", 3], ["ตั้งหนี้", 3], ["เจ้าหนี้", 2], ["ลูกหนี้", 3], ["อายุลูกหนี้", 2], ["aging", 3],
    ["ลงบัญชี", 2], ["สมุดรายวัน", 3], ["journal", 3], ["ใบสำคัญจ่าย", 3], ["กระทบยอด", 4], ["reconcile", 4], ["statement", 3], ["เงินฝาก", 2],
    ["ธนาคาร", 1], ["ค่าธรรมเนียม", 2], ["50 ทวิ", 4], ["หัก ณ ที่จ่าย", 3], ["หนังสือรับรองการหักภาษี", 3], ["ผู้สอบบัญชี", 2], ["ผู้ตรวจสอบ", 1], ["ปิดงบ", 2], ["แยกประเภท", 1]],
  pu: [["ใบสั่งซื้อ", 3], ["po", 3], ["ใบขอซื้อ", 3], ["pr", 2], ["approval", 3], ["ค้างอนุมัติ", 3], ["อนุมัติ", 1], ["ผู้ขาย", 1], ["สัญญา", 2],
    ["price list", 3], ["ราคาต่อหน่วย", 1], ["จัดซื้อ", 1]],
  in: [["สต็อก", 3], ["stock", 3], ["คลัง", 3], ["รับสินค้า", 4], ["รับเข้า", 3], ["gr", 3], ["เบิก", 3], ["insufficient", 4], ["lot", 3], ["qc", 2],
    ["ตรวจคุณภาพ", 2], ["ตรวจนับ", 4], ["ปรับยอด", 2], ["หน่วยนับ", 3], ["ตัวคูณ", 3], ["กล่อง", 1], ["แกลลอน", 1], ["ยอดคงเหลือ", 2], ["คงเหลือไม่พอ", 3],
    ["โอนย้าย", 2]],
  sd: [["ใบสั่งขาย", 4], ["so", 3], ["ใบเสนอราคา", 4], ["ลูกค้า", 2], ["เครดิต", 3], ["credit", 3], ["วงเงิน", 3], ["ใบกำกับภาษี", 3], ["ใบส่งของ", 3],
    ["ส่วนลด", 3], ["โปรโมชั่น", 2], ["ราคาขาย", 3], ["ยอดขาย", 3], ["รายได้", 1]],
  hr: [["เงินเดือน", 4], ["ot", 3], ["ค่าล่วงเวลา", 4], ["สลิป", 4], ["ประกันสังคม", 4], ["ภ ง ด 1", 4], ["ภงด1", 4], ["พนักงาน", 1], ["ไฟล์ธนาคาร", 2],
    ["ตัดรอบ", 2]],
  sy: [["รหัสผ่าน", 4], ["ลืมรหัส", 4], ["ถูกล็อก", 4], ["รหัสผิด", 3], ["ล็อก", 3], ["login", 4], ["เข้าระบบ", 3], ["ชื่อผู้ใช้", 3], ["ไม่มีสิทธิ์", 6],
    ["สิทธิ์", 4], ["access denied", 6], ["access", 2], ["permission", 4], ["role", 3], ["ช้า", 2], ["หมุน", 4], ["ค้าง", 1], ["timeout", 4], ["excel", 3],
    ["csv", 3], ["export", 3], ["ส่งออก", 3], ["ภาษาไทยเพี้ยน", 2], ["ภาษาต่างดาว", 2]],
};

const CATEGORY_WORDS = {
  access: [["รหัสผ่าน", 4], ["ลืมรหัส", 4], ["ล็อก", 3], ["login", 4], ["เข้าระบบไม่ได้", 3], ["ชื่อผู้ใช้", 3], ["สิทธิ์", 4], ["access denied", 4],
    ["permission", 4]],
  report: [["ขอรายงาน", 5], ["อยากได้รายงาน", 5], ["ดึงให้", 3], ["aging", 2]],
  howto: [["สอบถาม", 4], ["ขั้นตอน", 3], ["วิธี", 3], ["คู่มือ", 4], ["ทางไหน", 3], ["ที่ไหน", 3], ["เมนูไหน", 3], ["ต้องขอใคร", 3], ["แทน", 2],
    ["เท่าไหร่", 1], ["ยังไง", 1]],
  error: [["error", 3], ["ไม่ได้", 1], ["period", 3], ["ปิดแล้ว", 2], ["duplicate", 3], ["มีอยู่แล้ว", 3], ["exceeded", 3], ["insufficient", 3],
    ["ไม่พอ", 3], ["ไม่ให้", 2], ["hold", 2], ["ค้าง", 2], ["หมุน", 3], ["ช้า", 2], ["timeout", 3], ["ไม่ผ่าน", 3], ["ถูกปฏิเสธ", 3],
    ["รูปแบบไม่ถูกต้อง", 3], ["สี่เหลี่ยม", 2], ["สระลอย", 3], ["ฟอนต์", 2], ["เพี้ยน", 1]],
  data: [["ไม่ตรง", 3], ["ไม่เท่ากัน", 3], ["ไม่ลงตัว", 3], ["ผลต่าง", 3], ["ผิด", 2], ["ไม่เพิ่ม", 3], ["ไม่เข้า", 2], ["ไม่ขึ้น", 2], ["ไม่ครบ", 2],
    ["ไม่มีใน", 2], ["ว่าง", 2], ["ยอด", 1], ["เพี้ยน", 1], ["ภาษาไทยเพี้ยน", 3], ["ภาษาต่างดาว", 3]],
};
const CATEGORY_ORDER = ["access", "report", "howto", "error", "data"]; // ถ้าคะแนนเท่ากัน

// ความเร่งด่วน: P1 = กระทบคนจำนวนมาก, P2 = มีกำหนดวันนี้/งานหยุด, P4 = สอบถามหรือขอรายงานที่ไม่เร่ง, อื่นๆ = P3
const P1_WORDS = ["ทั้งแผนก", "ทุกคน", "ทั้งบริษัท", "ทั้งสาขา", "ระบบล่ม", "หยุดหมด", "ใช้งานไม่ได้ทั้ง"];
const P2_WORDS = ["ด่วน", "วันนี้", "บ่ายนี้", "ลูกค้ารอ", "รออยู่", "รอของ", "ทำงานต่อไม่ได้", "ครบกำหนด", "รอ po", "deadline"];
const NOT_URGENT = ["ไม่ด่วน", "ไม่รีบ"];

const compile = (list) => list.map(([w, n]) => {
  const k = normalize(w);
  const re = /^[a-z0-9 ]+$/.test(k) && k.length <= 3 ? new RegExp(`(?:^| )${k}(?: |$)`) : null;
  return { w, k, n, test: (t) => (re ? re.test(t) : t.includes(k)) };
});
const M = Object.fromEntries(Object.entries(MODULE_WORDS).map(([k, v]) => [k, compile(v)]));
const C = Object.fromEntries(Object.entries(CATEGORY_WORDS).map(([k, v]) => [k, compile(v)]));
const P1 = compile(P1_WORDS.map((w) => [w, 1])), P2 = compile(P2_WORDS.map((w) => [w, 1])), CALM = compile(NOT_URGENT.map((w) => [w, 1]));

function score(text, rules) {
  const out = {};
  for (const [key, words] of Object.entries(rules)) {
    const hits = words.filter((x) => x.n > 0 && x.test(text));
    out[key] = { score: hits.reduce((s, x) => s + x.n, 0), hits: hits.map((x) => x.w) };
  }
  return out;
}
const quote = (ws) => ws.slice(0, 4).map((w) => `“${w}”`).join(", ");

/**
 * คัดแยก ticket จากหัวเรื่องและรายละเอียด
 * @returns {{module, category, priority, assignee, confidence, reasons: string[], scores, source: "rules"}}
 */
export function triage({ subject = "", body = "" }) {
  const text = normalize(`${subject} ${subject} ${body}`); // หัวเรื่องสำคัญกว่า นับสองครั้ง
  const reasons = [];

  const ms = score(text, M);
  const ranked = Object.entries(ms).sort((a, b) => b[1].score - a[1].score);
  const [[mod, top], [, second]] = ranked;
  const mk = top.score > 0 ? mod : "sy"; // ห้ามตั้งชื่อตัวแปรว่า module (Next.js lint)
  const margin = top.score - second.score;
  const confidence = top.score >= 6 && margin >= 3 ? "high" : top.score > 0 && margin >= 1 ? "medium" : "low";
  reasons.push(top.score > 0
    ? `โมดูล${MODULES[mk].name}: พบ ${quote(top.hits)}${margin < 2 && second.score ? ` (ใกล้เคียงกับ${MODULES[ranked[1][0]].name})` : ""}`
    : "ไม่พบคำที่บอกโมดูลชัดเจน ส่งให้ทีมระบบตรวจก่อน");

  const cs = score(text, C);
  const category = CATEGORY_ORDER.reduce((best, k) => (cs[k].score > cs[best].score ? k : best), CATEGORY_ORDER[0]);
  const cat = cs[category].score > 0 ? category : "error";
  reasons.push(cs[cat].score > 0 ? `หมวด${CATEGORIES[cat]}: พบ ${quote(cs[cat].hits)}` : `หมวด${CATEGORIES[cat]} (ค่าเริ่มต้น)`);

  let priority = "P3";
  const calm = CALM.filter((x) => x.test(text)).map((x) => x.w);
  const plain = calm.reduce((t, w) => t.split(normalize(w)).join(" "), text); // ตัด "ไม่ด่วน" ออกก่อนหาคำว่า "ด่วน"
  const p1 = P1.filter((x) => x.test(plain)).map((x) => x.w);
  const p2 = P2.filter((x) => x.test(plain)).map((x) => x.w);
  if (p1.length) { priority = "P1"; reasons.push(`ความเร่งด่วน P1: กระทบหลายคน (${quote(p1)})`); }
  else if (p2.length) { priority = "P2"; reasons.push(`ความเร่งด่วน P2: มีกำหนดหรืองานหยุด (${quote(p2)})`); }
  else if (cat === "howto" || cat === "report") { priority = "P4"; reasons.push(`ความเร่งด่วน P4: ${cat === "howto" ? "สอบถามวิธีใช้" : "ขอรายงาน"} ไม่มีกำหนดเร่งด่วน`); }
  else reasons.push(`ความเร่งด่วน P3: ไม่พบคำที่บอกว่าเร่งด่วน${calm.length ? ` (ผู้แจ้งระบุ ${quote(calm)})` : ""}`);

  const agent = agentFor(mk);
  reasons.push(`ส่งให้ ${agent.name} ผู้ดูแลโมดูล${MODULES[mk].name}`);
  return {
    module: mk, category: cat, priority, assignee: agent.id, confidence, reasons, source: "rules",
    scores: Object.fromEntries(ranked.map(([k, v]) => [k, v.score])),
  };
}

