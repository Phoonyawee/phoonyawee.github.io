// สร้างชุดข้อมูลตัวอย่าง: ticket 61 เรื่อง ย้อนหลังประมาณ 1 เดือน พร้อมประวัติการทำงานที่สมจริง
// ใช้ตัวสุ่มแบบกำหนด seed ผลจึงเหมือนเดิมทุกครั้ง (เทสและหน้าเว็บเห็นข้อมูลชุดเดียวกัน)
import { PRIORITIES, DEFAULT_CALENDAR, agentFor } from "./catalog.js";
import { addBusinessMinutes, businessMinutes, isWorkday } from "./sla.js";
import { KB } from "./kb-data.js";
import { TICKET_TEMPLATES, REQUESTERS } from "./ticket-data.js";

/** "ตอนนี้" ของข้อมูลตัวอย่าง: อังคาร 15 ธ.ค. 2569 เวลา 10:00 น. (เวลาไทย) */
export const SAMPLE_NOW = "2026-12-15T03:00:00.000Z";
const FIRST_DAY = "2026-11-16";

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const DAYMS = 86_400_000, MIN = 60_000;
const iso = (t) => new Date(t).toISOString();
const between = (r, a, b) => a + r() * (b - a);

const ASK = {
  error: "รบกวนส่งเลขที่เอกสาร และภาพหน้าจอตอนที่ขึ้นข้อความเพิ่มเติมครับ",
  data: "รบกวนแจ้งเลขที่เอกสาร หรือรหัสสินค้าที่ยอดไม่ตรงเพิ่มเติมครับ",
  access: "รบกวนยืนยันรหัสพนักงานและชื่อผู้ใช้ เพื่อยืนยันตัวตนก่อนครับ",
  report: "ต้องการข้อมูลช่วงวันที่ไหน และแยกตามอะไรบ้างครับ",
  howto: "ใช้งานจากสาขาหรือสำนักงานใหญ่ครับ เมนูต่างกันเล็กน้อย",
};
const solution = (kb) => `${kb.title}\nสาเหตุ: ${kb.cause}\nวิธีแก้: ${kb.steps.map((s, i) => `${i + 1}) ${s}`).join(" ")}`;
export const requesterEmail = (i) => `staff${String(i + 1).padStart(2, "0")}@noppakao.example`;

/** วันทำการทั้งหมดตั้งแต่ FIRST_DAY ถึงวันของ now */
function workdays(now, cal) {
  const out = [];
  for (let d = Date.parse(`${FIRST_DAY}T00:00:00Z`) / DAYMS; d <= Math.floor((Date.parse(now) + cal.offsetMinutes * MIN) / DAYMS); d++) if (isWorkday(d, cal)) out.push(d);
  return out;
}

/**
 * @param {string} now เวลาปัจจุบันของข้อมูล (ตัด event ที่ยังไม่เกิดทิ้ง)
 * @returns {object[]} ticket เรียงตามเวลาแจ้ง
 */
export function sampleTickets(now = SAMPLE_NOW, cal = DEFAULT_CALENDAR) {
  const r = rng(2569);
  const order = TICKET_TEMPLATES.map((t, i) => ({ t, k: r(), i })).sort((a, b) => a.k - b.k);
  const days = workdays(now, cal);
  const off = cal.offsetMinutes * MIN;
  const nowMs = Date.parse(now);
  const nowLocalMin = Math.floor(((nowMs + off) % DAYMS) / MIN);

  const raw = order.map(({ t }, n) => {
    const day = days[Math.min(days.length - 1, Math.floor((n * days.length) / order.length))];
    const last = day === days[days.length - 1];
    const hi = last ? Math.max(cal.start + 10, nowLocalMin - 25) : cal.end + 15;
    const minute = Math.round(between(r, cal.start - 20, hi));
    return { t, created: day * DAYMS + minute * MIN - off };
  }).sort((a, b) => a.created - b.created);

  return raw.map(({ t, created }, n) => {
    const kb = KB.find((a) => a.id === t.kb);
    const agent = agentFor(t.m);
    const p = PRIORITIES[t.p];
    const req = REQUESTERS[t.r];
    const ev = [{ at: iso(created), type: "created", by: req.name, text: t.b }];

    // ตอบครั้งแรก: ส่วนใหญ่ทันเวลา บางเรื่องช้ากว่าเป้า
    const late = r() < 0.12;
    const t1 = Date.parse(addBusinessMinutes(created, Math.max(3, Math.round(p.response * (late ? between(r, 1.15, 2.2) : between(r, 0.08, 0.8)))), cal));
    ev.push({ at: iso(t1), type: "reply", agent: true, by: agent.id, text: "รับเรื่องแล้ว กำลังตรวจสอบให้ครับ" });
    ev.push({ at: iso(t1 + MIN), type: "status", to: "in_progress", by: agent.id });

    // เวลาที่ใช้แก้ (ไม่นับช่วงรอผู้แจ้ง)
    const recent = n >= raw.length - 16; // เรื่องช่วงหลังให้ยังค้างอยู่ในคิวมากหน่อย จะได้เห็นงานที่ใกล้/เกิน SLA
    const slow = r() < 0.12;
    const f = recent ? between(r, 0.6, 2.2) : slow ? between(r, 1.1, 1.7) : between(r, 0.15, 0.85);
    const work = Math.max(20, Math.round(p.resolve * f));
    let resume = t1, used = businessMinutes(created, t1, cal);
    if (r() < 0.28) {
      const askAt = Date.parse(addBusinessMinutes(t1, Math.round(Math.min(work * 0.3, 90) + 5), cal));
      used += businessMinutes(t1, askAt, cal);
      ev.push({ at: iso(askAt), type: "reply", agent: true, by: agent.id, text: ASK[t.cat] });
      ev.push({ at: iso(askAt + MIN), type: "status", to: "waiting", by: agent.id });
      resume = Date.parse(addBusinessMinutes(askAt, Math.round(between(r, 30, 700)), cal));
      ev.push({ at: iso(resume), type: "reply", agent: false, by: req.name, text: "ส่งข้อมูลเพิ่มให้แล้วครับ/ค่ะ" });
      ev.push({ at: iso(resume + MIN), type: "status", to: "in_progress", by: agent.id });
    }
    const done = Date.parse(addBusinessMinutes(resume, Math.max(10, work - used), cal));
    ev.push({ at: iso(done), type: "reply", agent: true, by: agent.id, text: solution(kb) });
    ev.push({ at: iso(done + MIN), type: "status", to: "resolved", by: agent.id });
    const closed = Date.parse(addBusinessMinutes(done, Math.round(between(r, 60, 900)), cal));
    ev.push({ at: iso(closed), type: "status", to: "closed", by: req.name, note: "ผู้แจ้งยืนยันว่าแก้ไขแล้ว" });

    return {
      id: `TK-${String(n + 1).padStart(4, "0")}`,
      createdAt: iso(created),
      requester: { ...req, email: requesterEmail(t.r) },
      subject: t.s,
      body: t.b,
      attachments: t.shot ? [{ name: t.shot, url: `samples/${t.shot}`, type: "image/png" }] : [],
      module: t.m, category: t.cat, priority: t.p, assignee: agent.id, kb: t.kb,
      triage: { source: "confirmed" },
      events: ev.filter((e) => Date.parse(e.at) <= nowMs),
    };
  });
}
