// ค่าพื้นฐานของ Helpdesk: โมดูล ERP, หมวดปัญหา, ความเร่งด่วน, เป้า SLA และทีม support (สมมติทั้งหมด)

export const MODULES = {
  ac: { name: "บัญชี/การเงิน", short: "บัญชี" },
  pu: { name: "จัดซื้อ", short: "จัดซื้อ" },
  in: { name: "คลังสินค้า", short: "คลัง" },
  sd: { name: "ขาย", short: "ขาย" },
  hr: { name: "บุคคล/เงินเดือน", short: "HR" },
  sy: { name: "ระบบ/ผู้ใช้งาน", short: "ระบบ" },
};

export const CATEGORIES = {
  error: "ระบบแจ้ง error / ใช้งานไม่ได้",
  data: "ข้อมูลผิด / ไม่ตรง",
  access: "สิทธิ์ / รหัสผ่าน",
  report: "ขอรายงาน / ข้อมูล",
  howto: "สอบถามวิธีใช้",
};

/** เป้า SLA เป็นนาทีทำการ (วันทำการ = 8:30-17:30 = 540 นาที) */
export const DAY = 540;
export const PRIORITIES = {
  P1: { name: "วิกฤต", desc: "งานหยุดทั้งแผนก หรือกระทบเงินเดือน/ปิดงบที่ครบกำหนด", response: 30, resolve: 240 },
  P2: { name: "สูง", desc: "ทำงานต่อไม่ได้ หรือมีกำหนดส่งวันนี้", response: 120, resolve: DAY },
  P3: { name: "ปกติ", desc: "มีปัญหาแต่ยังทำงานอื่นต่อได้", response: 240, resolve: 3 * DAY },
  P4: { name: "ต่ำ", desc: "สอบถาม / ขอรายงาน ไม่เร่งด่วน", response: DAY, resolve: 5 * DAY },
};

export const STATUSES = {
  new: "ใหม่",
  in_progress: "กำลังดำเนินการ",
  waiting: "รอข้อมูลจากผู้แจ้ง",
  resolved: "แก้ไขแล้ว",
  closed: "ปิดงาน",
};
/** สถานะที่หยุดนับเวลาแก้ไข (รอผู้แจ้งตอบ ไม่ใช่ความช้าของทีม) */
export const PAUSED = new Set(["waiting"]);
export const DONE = new Set(["resolved", "closed"]);

/** ทีม support: ใครดูแลโมดูลไหน (คนแรกคือผู้รับผิดชอบหลัก) */
export const AGENTS = [
  { id: "A1", name: "กิตติพงษ์ ส.", modules: ["ac"], email: "kittipong@noppakao.example" },
  { id: "A2", name: "วรรณภา ท.", modules: ["pu", "in"], email: "wannapa@noppakao.example" },
  { id: "A3", name: "ธนกร พ.", modules: ["sd"], email: "thanakorn@noppakao.example" },
  { id: "A4", name: "อรุณี ม.", modules: ["hr", "sy"], email: "arunee@noppakao.example" },
];
export const agentFor = (module) => AGENTS.find((a) => a.modules.includes(module)) || AGENTS[AGENTS.length - 1];

/** ปฏิทินทำการ: เวลาไทย (UTC+7) จันทร์-ศุกร์ 8:30-17:30 และวันหยุดตามที่กำหนด */
export const DEFAULT_CALENDAR = {
  offsetMinutes: 7 * 60,
  start: 8 * 60 + 30,
  end: 17 * 60 + 30,
  workdays: [1, 2, 3, 4, 5],
  holidays: ["2026-12-07", "2026-12-10", "2026-12-31", "2027-01-01"], // ชดเชยวันพ่อ, วันรัฐธรรมนูญ, สิ้นปี, ปีใหม่
};
