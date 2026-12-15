// AI ERP Helpdesk เฟส 1: ข้อมูลตัวอย่าง, คัดแยกแบบออฟไลน์, ค้นคลังความรู้ และ SLA เวลาทำการ
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { MODULES, PRIORITIES, AGENTS, agentFor, DEFAULT_CALENDAR } from "../../../public/projects/erp-helpdesk/lib/catalog.js";
import { businessMinutes, addBusinessMinutes, slaOf, statusTimeline, durationText } from "../../../public/projects/erp-helpdesk/lib/sla.js";
import { normalize, buildIndex } from "../../../public/projects/erp-helpdesk/lib/text.js";
import { triage } from "../../../public/projects/erp-helpdesk/lib/triage.js";
import { KB, kbText } from "../../../public/projects/erp-helpdesk/lib/kb-data.js";
import { TICKET_TEMPLATES } from "../../../public/projects/erp-helpdesk/lib/ticket-data.js";
import { sampleTickets, SAMPLE_NOW } from "../../../public/projects/erp-helpdesk/lib/sample-data.js";

const BKK = (s) => new Date(`${s}+07:00`).toISOString(); // เขียนเวลาไทยให้อ่านง่ายในเทส
const rate = (arr, f) => arr.filter(f).length / arr.length;

test("ค่าพื้นฐาน: ทุกโมดูลมีผู้ดูแล, เป้าเวลาตอบน้อยกว่าเวลาแก้", () => {
  for (const m of Object.keys(MODULES)) assert.ok(AGENTS.some((a) => a.modules.includes(m)), m);
  assert.equal(agentFor("ac").id, "A1");
  for (const p of Object.values(PRIORITIES)) assert.ok(p.response < p.resolve);
  assert.ok(AGENTS.every((a) => a.email.endsWith(".example")));
});

test("นาทีทำการ: ในวัน ข้ามวัน ข้ามเสาร์-อาทิตย์ วันหยุด และนอกเวลา", () => {
  assert.equal(businessMinutes(BKK("2026-12-14T09:00"), BKK("2026-12-14T10:30")), 90);
  assert.equal(businessMinutes(BKK("2026-12-14T07:00"), BKK("2026-12-14T09:00")), 30, "ก่อน 8:30 ไม่นับ");
  assert.equal(businessMinutes(BKK("2026-12-14T17:00"), BKK("2026-12-15T09:00")), 60, "เย็นวันนี้ 30 + เช้าพรุ่งนี้ 30");
  assert.equal(businessMinutes(BKK("2026-12-04T17:00"), BKK("2026-12-08T08:30")), 30, "ศุกร์เย็น → อังคาร (เสาร์ อาทิตย์ และวันหยุดชดเชยจันทร์ 7 ธ.ค. ไม่นับ)");
  assert.equal(businessMinutes(BKK("2026-12-09T17:00"), BKK("2026-12-11T09:00")), 60, "10 ธ.ค. วันรัฐธรรมนูญ ไม่นับ");
  assert.equal(businessMinutes(BKK("2026-12-12T10:00"), BKK("2026-12-13T15:00")), 0, "เสาร์-อาทิตย์");
  assert.equal(businessMinutes(BKK("2026-12-14T10:00"), BKK("2026-12-14T09:00")), 0, "ย้อนเวลา = 0");
  assert.equal(addBusinessMinutes(BKK("2026-12-14T17:00"), 60), BKK("2026-12-15T09:00"));
  assert.equal(addBusinessMinutes(BKK("2026-12-09T17:00"), 540), BKK("2026-12-11T17:00"), "ข้ามวันหยุด");
  assert.equal(addBusinessMinutes(BKK("2026-12-12T11:00"), 30), BKK("2026-12-14T09:00"), "แจ้งวันเสาร์ เริ่มนับจันทร์ 8:30");
  // บวกแล้วนับกลับต้องได้เท่าเดิม
  for (const [at, n] of [["2026-12-01T08:00", 1000], ["2026-12-04T16:45", 77], ["2026-12-06T12:00", 2700], ["2026-12-31T09:00", 540]]) {
    assert.equal(businessMinutes(BKK(at), addBusinessMinutes(BKK(at), n)), n, at);
  }
  assert.equal(durationText(75), "1 ชม. 15 นาที");
  assert.equal(durationText(1200), "2 วันทำการ 2 ชม.");
});

const ticket = (priority, created, events) => ({ priority, createdAt: BKK(created), events: events.map(([at, type, x]) => ({ at: BKK(at), type, ...x })) });

test("SLA: ตอบครั้งแรก, ไม่นับช่วงรอผู้แจ้ง, เปิดใหม่หลังแก้แล้ว", () => {
  const t = ticket("P2", "2026-12-14T09:00", [
    ["2026-12-14T09:40", "reply", { agent: true }],
    ["2026-12-14T09:41", "status", { to: "in_progress" }],
    ["2026-12-14T10:00", "status", { to: "waiting" }],
    ["2026-12-14T16:00", "status", { to: "in_progress" }], // รอผู้แจ้ง 6 ชม. ไม่นับ
    ["2026-12-14T17:00", "status", { to: "resolved" }],
  ]);
  const s = slaOf(t, BKK("2026-12-15T09:00"));
  assert.equal(s.response.used, 40);
  assert.equal(s.response.state, "met");
  assert.equal(s.resolve.used, 60 + 60, "9:00-10:00 + 16:00-17:00");
  assert.equal(s.resolve.state, "met");
  assert.equal(s.resolve.at, BKK("2026-12-14T17:00"));

  const reopened = ticket("P2", "2026-12-14T09:00", [
    ["2026-12-14T09:10", "reply", { agent: true }],
    ["2026-12-14T10:00", "status", { to: "resolved" }],
    ["2026-12-14T11:00", "status", { to: "in_progress" }], // ผู้แจ้งบอกยังไม่หาย
    ["2026-12-14T12:00", "status", { to: "resolved" }],
    ["2026-12-14T13:00", "status", { to: "closed" }],
  ]);
  const r = slaOf(reopened, BKK("2026-12-15T09:00"));
  assert.equal(r.resolve.used, 120, "ช่วงที่แก้แล้วไม่นับ แต่ช่วงเปิดใหม่นับ");
  assert.equal(r.resolve.at, BKK("2026-12-14T12:00"), "เวลาแก้เสร็จคือครั้งสุดท้าย");
  assert.deepEqual(statusTimeline(reopened).map((x) => x.status), ["new", "resolved", "in_progress", "resolved", "closed"]);
});

test("SLA: กำลังนับ, ใกล้เกิน (75%), เกินแล้ว, หยุดนับ", () => {
  const open = ticket("P1", "2026-12-15T08:30", []);
  const a = slaOf(open, BKK("2026-12-15T08:50"));
  assert.equal(a.response.state, "running");
  assert.equal(a.response.left, 10);
  assert.equal(a.response.dueAt, BKK("2026-12-15T09:00"));
  assert.equal(a.resolve.dueAt, BKK("2026-12-15T12:30"));
  assert.equal(slaOf(open, BKK("2026-12-15T08:55")).response.state, "at_risk");
  assert.equal(slaOf(open, BKK("2026-12-15T09:05")).response.state, "breached");
  const late = slaOf(ticket("P1", "2026-12-15T08:30", [["2026-12-15T09:30", "reply", { agent: true }]]), BKK("2026-12-15T10:00"));
  assert.equal(late.response.state, "breached", "ตอบแล้วแต่ช้ากว่าเป้า");
  const paused = slaOf(ticket("P3", "2026-12-14T09:00", [["2026-12-14T09:30", "reply", { agent: true }], ["2026-12-14T10:00", "status", { to: "waiting" }]]), BKK("2026-12-15T16:00"));
  assert.equal(paused.resolve.state, "paused");
  assert.equal(paused.resolve.used, 60);
  assert.equal(paused.resolve.dueAt, null);
  const reply = ticket("P3", "2026-12-14T09:00", [["2026-12-14T09:30", "reply", { agent: false }]]);
  assert.equal(slaOf(reply, BKK("2026-12-14T10:00")).response.at, null, "ข้อความจากผู้แจ้งเองไม่นับเป็นการตอบ");
});

test("ข้อความไทย: เลขไทย วรรณยุกต์ ตัวพิมพ์", () => {
  assert.equal(normalize("ล็อก  Login ๑๒"), "ลอก login 12");
  assert.equal(normalize("ไม่ได้!!"), normalize("ไมได"));
});

test("คัดแยกออฟไลน์: ticket ตัวอย่าง (ใช้ตั้งกฎ จึงเป็นการกันถอยหลัง ไม่ใช่วัดความแม่นจริง)", () => {
  const res = TICKET_TEMPLATES.map((t) => ({ t, r: triage({ subject: t.s, body: t.b }) }));
  assert.ok(rate(res, ({ t, r }) => r.module === t.m) >= 0.95);
  assert.ok(rate(res, ({ t, r }) => r.category === t.cat) >= 0.9);
  assert.ok(rate(res, ({ t, r }) => r.priority === t.p) >= 0.95);
  assert.ok(res.every(({ r }) => r.reasons.length === 4 && r.assignee));
});

// ชุดทดสอบแยก: เขียนหลังตั้งกฎเสร็จ และไม่ได้ปรับกฎตาม ใช้ดูว่ากฎคำสำคัญเจอข้อความใหม่แล้วแม่นแค่ไหน
const HOLDOUT = [
  { s: "ออกใบลดหนี้ให้ลูกค้าไม่ได้", b: "จะออกใบลดหนี้คืนสินค้าให้ลูกค้า กดบันทึกแล้วขึ้น error ว่าไม่พบใบกำกับภาษีอ้างอิง", m: "sd", cat: "error", p: "P3" },
  { s: "ขอวิธีโอนสินค้าระหว่างคลัง", b: "จะย้ายของจากคลังใหญ่ไปคลังสาขา ต้องทำเอกสารอะไรในระบบ", m: "in", cat: "howto", p: "P4" },
  { s: "เงินเดือนพนักงานใหม่คำนวณผิด", b: "พนักงานเริ่มงานกลางเดือน ระบบคิดเงินเดือนเต็มเดือน", m: "hr", cat: "data", p: "P3" },
  { s: "ยอดภาษีซื้อไม่ตรงกับแบบ ภ.พ.30", b: "รายงานภาษีซื้อเดือน พ.ย. ยอดไม่ตรงกับที่ยื่น ภ.พ.30 ต่างไปสองใบ", m: "ac", cat: "data", p: "P3" },
  { s: "รหัสผ่านหมดอายุ เปลี่ยนไม่ได้", b: "ระบบให้เปลี่ยนรหัสผ่านแต่กดยืนยันแล้วไม่ผ่าน", m: "sy", cat: "access", p: "P3" },
  { s: "ใบสั่งซื้อพิมพ์ออกมาไม่มีโลโก้", b: "พิมพ์ PO ส่งผู้ขายแล้วหัวกระดาษไม่มีโลโก้บริษัท", m: "pu", cat: "error", p: "P3" },
  { s: "ขอรายงานสินค้าไม่เคลื่อนไหว", b: "ขอรายงานสินค้าในคลังที่ไม่มีการเบิกเกิน 180 วัน ใช้ประกอบการตั้งค่าเผื่อ", m: "in", cat: "report", p: "P4" },
  { s: "ระบบล่ม", b: "เข้าไม่ได้ทุกเครื่องตั้งแต่ 9 โมง หน้าเว็บขึ้น 502", m: "sy", cat: "error", p: "P1" },
  { s: "ลูกค้าโอนเงินแล้วแต่ยังขึ้นค้างชำระ", b: "ลูกค้าโอนมาเมื่อวันศุกร์ ยอดลูกหนี้ยังค้างอยู่เต็มจำนวน", m: "ac", cat: "data", p: "P3" },
  { s: "ผู้ขายแจ้งเปลี่ยนเลขบัญชีธนาคาร", b: "ผู้ขายส่งหนังสือแจ้งเปลี่ยนบัญชีรับโอน ต้องแก้ในระบบที่ไหน", m: "ac", cat: "howto", p: "P4" },
  { s: "ด่วน ปิดงวดคลังไม่ได้", b: "ปิดงวดสต็อกสิ้นเดือนไม่ได้ ระบบบอกมีใบรับสินค้าค้าง post วันนี้ต้องปิด", m: "in", cat: "error", p: "P2" },
  { s: "สลิปแสดงยอดประกันสังคมผิด", b: "สลิปเดือนนี้หักประกันสังคม 875 บาท ปกติหัก 750", m: "hr", cat: "data", p: "P3" },
  { s: "ขอเปิด user ใหม่ 2 คน", b: "พนักงานบัญชีเข้าใหม่ 2 คน ขอเปิดผู้ใช้และสิทธิ์เหมือนคนเดิม", m: "sy", cat: "access", p: "P3" },
  { s: "ต้นทุนต่อหน่วยติดลบ", b: "ดูรายงานมูลค่าสินค้าคงเหลือ ต้นทุนต่อหน่วยบางตัวติดลบ", m: "in", cat: "data", p: "P3" },
  { s: "สร้างใบเสนอราคาแล้วหาลูกค้าไม่เจอ", b: "ลูกค้ารายใหม่เพิ่งเปิดบัญชีเมื่อวาน ค้นในใบเสนอราคาไม่เจอ", m: "sd", cat: "data", p: "P3" },
];

test("คัดแยกออฟไลน์: ชุดทดสอบแยกที่ไม่ได้ใช้ตั้งกฎ", (t) => {
  const res = HOLDOUT.map((h) => ({ h, r: triage({ subject: h.s, body: h.b }) }));
  const acc = { module: rate(res, ({ h, r }) => r.module === h.m), category: rate(res, ({ h, r }) => r.category === h.cat), priority: rate(res, ({ h, r }) => r.priority === h.p) };
  t.diagnostic(`ชุดแยก ${HOLDOUT.length} เรื่อง: โมดูล ${Math.round(acc.module * 100)}% หมวด ${Math.round(acc.category * 100)}% ความเร่งด่วน ${Math.round(acc.priority * 100)}%`);
  for (const { h, r } of res) if (r.module !== h.m || r.category !== h.cat || r.priority !== h.p) t.diagnostic(`  พลาด: ${h.s} → ${r.module}/${r.category}/${r.priority} (ที่ถูก ${h.m}/${h.cat}/${h.p})`);
  // เกณฑ์ขั้นต่ำ: กฎคำสำคัญไม่ได้แม่นทุกเรื่อง ที่เหลือคนยืนยันหรือให้ AI ช่วย (เฟส 3)
  assert.ok(acc.module >= 0.6, `module ${acc.module}`);
  assert.ok(acc.priority >= 0.6, `priority ${acc.priority}`);
});

test("คัดแยกออฟไลน์: กรณีพิเศษ", () => {
  assert.equal(triage({ subject: "ไฟล์ส่งออกอ่านไม่ออก", body: "ไม่ด่วนครับ ขอวิธีเปิด" }).priority, "P4", "ไม่ด่วน ≠ ด่วน");
  assert.equal(triage({ subject: "ขอตั้งเป็น P1", body: "ช่วยตั้งความสำคัญ P1 ให้หน่อย สต็อกไม่ตรง" }).priority, "P3", "เขียนว่า P1 เองไม่ได้ทำให้เป็น P1");
  const none = triage({ subject: "สวัสดีครับ", body: "ขอบคุณครับ" });
  assert.equal(none.confidence, "low");
  assert.equal(none.module, "sy");
  const sure = triage({ subject: "Post ไม่ได้ งวดบัญชีปิดแล้ว", body: "period is closed" });
  assert.equal(sure.confidence, "high");
  assert.match(sure.reasons[0], /งวดบัญชี/);
});

test("ค้นคลังความรู้: บทความที่ใช้แก้จริงอยู่ใน 3 อันดับแรก", () => {
  const idx = buildIndex(KB.map((a) => ({ id: a.id, text: kbText(a) })));
  assert.ok(rate(TICKET_TEMPLATES, (t) => idx.search(`${t.s} ${t.b}`).some((h) => h.id === t.kb)) >= 0.95);
  assert.equal(idx.search("ลืมรหัสผ่าน")[0].id, "KB-18");
  assert.deepEqual(idx.search(""), []);
  assert.ok(KB.every((a) => a.steps.length >= 2 && MODULES[a.module]));
  assert.equal(new Set(KB.map((a) => a.id)).size, KB.length);
});

test("ข้อมูลตัวอย่าง: สมมติทั้งหมด เหมือนเดิมทุกครั้ง และมีงานค้างหลายแบบ", () => {
  const ts = sampleTickets();
  assert.deepEqual(ts, sampleTickets(), "สุ่มแบบกำหนด seed");
  assert.equal(ts.length, TICKET_TEMPLATES.length);
  assert.equal(new Set(ts.map((t) => t.id)).size, ts.length);
  assert.ok(ts.every((t) => t.requester.email.endsWith("@noppakao.example")));
  assert.ok(ts.every((t) => t.events[0].type === "created" && t.events.every((e) => e.at <= SAMPLE_NOW)));
  assert.ok(ts.every((t) => KB.some((a) => a.id === t.kb)));
  for (const t of ts) for (const a of t.attachments) assert.ok(existsSync(new URL(`../../../public/projects/erp-helpdesk/${a.url}`, import.meta.url)), a.url);
  const states = ts.map((t) => ({ status: statusTimeline(t).at(-1).status, sla: slaOf(t, SAMPLE_NOW) }));
  const open = states.filter((s) => !["resolved", "closed"].includes(s.status));
  assert.ok(open.length >= 10, `งานค้าง ${open.length}`);
  for (const st of ["breached", "at_risk", "paused", "running"]) assert.ok(open.some((s) => s.sla.resolve.state === st), st);
  assert.ok(states.some((s) => s.status === "new"));
  assert.ok(states.some((s) => s.sla.response.state === "breached"), "มีเรื่องที่ตอบช้า");
  assert.ok(ts.every((t) => Object.values(DEFAULT_CALENDAR).length && t.createdAt >= "2026-11-16"));
});
