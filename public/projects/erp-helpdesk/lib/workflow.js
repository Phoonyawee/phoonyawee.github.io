// สถานะทั้งหมดของ Helpdesk และการกระทำกับ ticket (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ Node)
// ทุกการกระทำบันทึกเป็น event ใน ticket: ใคร ทำอะไร เมื่อไร ใช้ทั้งแสดงประวัติและคำนวณ SLA
import { MODULES, CATEGORIES, PRIORITIES, STATUSES, DONE, AGENTS, DEFAULT_CALENDAR, DAY } from "./catalog.js";
import { slaOf, statusTimeline, firstResponseAt, isWorkday, addBusinessMinutes } from "./sla.js";
import { triage } from "./triage.js";
import { buildIndex } from "./text.js";
import { KB, kbText } from "./kb-data.js";
import { sampleTickets, SAMPLE_NOW } from "./sample-data.js";

export const ME = "A4"; // ผู้ใช้หน้าเว็บสาธิต = เจ้าหน้าที่ support คนหนึ่ง (เปลี่ยนผู้รับผิดชอบได้ทุกเรื่อง)
const ms = (t) => (typeof t === "number" ? t : Date.parse(t));
const iso = (t) => new Date(t).toISOString();

// ---------- เวลา: ชุดตัวอย่างใช้ "เวลาจำลอง" เริ่มที่ 15 ธ.ค. 10:00 แล้วเดินตามเวลาจริง ----------
/** เวลาปัจจุบันของระบบ (เวลาจำลอง) */
export const clockNow = (state, real = Date.now()) => iso(ms(state.clock.base) + (real - ms(state.clock.realAt)));
/** เลื่อนเวลาจำลองไปข้างหน้า n นาทีทำการ (ไว้สาธิต SLA) คืนเวลาใหม่ */
export function advanceClock(state, minutes, real = Date.now(), cal = DEFAULT_CALENDAR) {
  if (!(minutes > 0)) throw new Error("ต้องเลื่อนไปข้างหน้าเท่านั้น");
  const now = clockNow(state, real);
  const to = addBusinessMinutes(now, minutes, cal);
  state.clock.base = iso(ms(state.clock.base) + ms(to) - ms(now));
  return to;
}

export function sampleState(real = Date.now()) {
  return {
    version: 1,
    sample: true,
    clock: { base: SAMPLE_NOW, realAt: iso(real) },
    seq: 61,
    tickets: sampleTickets(),
    kb: structuredClone(KB),
  };
}

const find = (state, id) => {
  const t = state.tickets.find((x) => x.id === id);
  if (!t) throw new Error(`ไม่พบ ${id}`);
  return t;
};
export const statusOf = (t) => statusTimeline(t).at(-1).status;
const push = (t, at, e) => { t.events.push({ at, ...e }); return t; };
function setStatusRaw(t, to, at, by, note) {
  if (statusOf(t) === to) return;
  push(t, at, { type: "status", to, by, ...(note ? { note } : {}) });
}

// ---------- แจ้งเรื่องใหม่ ----------
export function createTicket(state, { subject, body, requester, attachments = [] }, at) {
  subject = String(subject ?? "").trim(); body = String(body ?? "").trim();
  if (!subject) throw new Error("ต้องมีหัวเรื่อง");
  if (subject.length > 150) throw new Error("หัวเรื่องยาวเกิน 150 ตัวอักษร");
  if (body.length > 3000) throw new Error("รายละเอียดยาวเกิน 3,000 ตัวอักษร");
  if (!requester?.name?.trim()) throw new Error("ต้องมีชื่อผู้แจ้ง");
  const r = triage({ subject, body });
  state.seq += 1;
  const t = {
    id: `TK-${String(state.seq).padStart(4, "0")}`,
    createdAt: at,
    requester: { name: requester.name.trim().slice(0, 60), dept: String(requester.dept || "").slice(0, 40), email: String(requester.email || "").slice(0, 120) },
    subject, body, attachments,
    module: r.module, category: r.category, priority: r.priority, assignee: r.assignee, kb: null,
    triage: { ...r, confirmed: false },
    events: [{ at, type: "created", by: requester.name.trim(), text: body }],
  };
  push(t, at, { type: "triage", by: "system", source: r.source, text: r.reasons.join("\n") });
  state.tickets.push(t);
  return t;
}

// ---------- ตอบ / บันทึก ----------
/** ตอบผู้แจ้ง (internal = บันทึกภายใน ผู้แจ้งไม่เห็น ไม่นับเป็นการตอบใน SLA) */
export function reply(state, id, { text, internal = false, by = ME }, at) {
  const t = find(state, id);
  text = String(text ?? "").trim();
  if (!text) throw new Error("ยังไม่ได้พิมพ์ข้อความ");
  if (internal) return push(t, at, { type: "note", by, text });
  push(t, at, { type: "reply", agent: true, by, text });
  if (statusOf(t) === "new") setStatusRaw(t, "in_progress", at, by);
  return t;
}

/** จำลองว่าผู้แจ้งตอบกลับมา (ถ้ากำลังรอข้อมูล จะกลับไปนับเวลาต่อ) */
export function requesterReply(state, id, text, at) {
  const t = find(state, id);
  push(t, at, { type: "reply", agent: false, by: t.requester.name, text: String(text || "ส่งข้อมูลเพิ่มให้แล้วครับ").trim() });
  if (statusOf(t) === "waiting") setStatusRaw(t, "in_progress", at, t.requester.name);
  return t;
}

// ---------- เปลี่ยนสถานะ ----------
const ALLOWED = {
  new: ["in_progress", "waiting", "resolved"],
  in_progress: ["waiting", "resolved"],
  waiting: ["in_progress", "resolved"],
  resolved: ["closed", "in_progress"],
  closed: ["in_progress"],
};
/**
 * "รอข้อมูล" ต้องบอกว่ารออะไร และ "แก้ไขแล้ว" ต้องบันทึกวิธีแก้ (ส่งถึงผู้แจ้งด้วย)
 * เปิดใหม่ (in_progress จาก resolved/closed) ต้องบอกเหตุผล
 */
export function setStatus(state, id, to, { text = "", by = ME } = {}, at) {
  const t = find(state, id);
  const from = statusOf(t);
  if (!ALLOWED[from]?.includes(to)) throw new Error(`เปลี่ยนจาก "${STATUSES[from]}" เป็น "${STATUSES[to] || to}" ไม่ได้`);
  text = String(text).trim();
  if (to === "waiting" && !text) throw new Error("บอกผู้แจ้งว่าต้องการข้อมูลอะไรเพิ่ม");
  if (to === "resolved" && !text) throw new Error("บันทึกวิธีแก้ก่อนปิดเรื่อง");
  if (to === "in_progress" && DONE.has(from) && !text) throw new Error("บอกเหตุผลที่เปิดเรื่องใหม่");
  if (to === "waiting" || to === "resolved") push(t, at, { type: "reply", agent: true, by, text });
  setStatusRaw(t, to, at, by, to === "in_progress" && DONE.has(from) ? text : undefined);
  return t;
}

// ---------- คัดแยก ----------
const FIELDS = {
  module: (v) => MODULES[v]?.name,
  category: (v) => CATEGORIES[v],
  priority: (v) => (PRIORITIES[v] ? `${v} ${PRIORITIES[v].name}` : undefined),
  assignee: (v) => AGENTS.find((a) => a.id === v)?.name,
};
export const FIELD_NAMES = { module: "โมดูล", category: "หมวด", priority: "ความเร่งด่วน", assignee: "ผู้รับผิดชอบ" };
export const fieldText = (k, v) => FIELDS[k]?.(v) ?? v ?? "–";

/** ยืนยันหรือแก้ผลคัดแยก: บันทึกเฉพาะช่องที่เปลี่ยน พร้อมค่าเดิม */
export function updateTriage(state, id, next, { by = ME, note = "" } = {}, at) {
  const t = find(state, id);
  const changes = [];
  for (const k of Object.keys(FIELDS)) {
    if (next[k] === undefined || next[k] === t[k]) continue;
    if (!FIELDS[k](next[k])) throw new Error(`${FIELD_NAMES[k]}ไม่ถูกต้อง`);
    changes.push({ field: k, from: t[k], to: next[k] });
    t[k] = next[k];
  }
  t.triage = { ...t.triage, confirmed: true };
  push(t, at, { type: "change", by, changes, ...(note.trim() ? { text: note.trim() } : {}) });
  return { ticket: t, changes };
}

/**
 * ใช้ผลคัดแยกจาก AI (ผ่าน normalizeTriage แล้ว): แทนค่าเดิม แต่ยังไม่ถือว่ายืนยัน คนต้องกดยืนยันเอง
 * บันทึกว่าค่าไหนเปลี่ยนจากเดิม (เช่น จากกฎคำสำคัญ) จะได้เห็นว่า AI คิดต่างตรงไหน
 */
export function applyAiTriage(state, id, ai, { model = "" } = {}, at) {
  const t = find(state, id);
  if (ai?.source !== "ai") throw new Error("ผลคัดแยกไม่ถูกต้อง");
  const changes = [];
  for (const k of Object.keys(FIELDS)) {
    if (!FIELDS[k](ai[k])) throw new Error(`${FIELD_NAMES[k]}ไม่ถูกต้อง`);
    if (ai[k] !== t[k]) changes.push({ field: k, from: t[k], to: ai[k] });
    t[k] = ai[k];
  }
  t.triage = { ...ai, model, changed: changes, confirmed: false }; // changed: ไว้ให้หน้าจอบอกว่า AI เปลี่ยนช่องไหนจากค่าเดิม
  const text = [ai.summary && `สรุป: ${ai.summary}`, ...ai.reasons, ai.screenshotText && `ภาพหน้าจอ: ${ai.screenshotText}`].filter(Boolean).join("\n");
  push(t, at, { type: "triage", by: "system", source: "ai", model, text, changes });
  return { ticket: t, changes };
}

// ---------- คลังความรู้ ----------
export const kbIndex = (state) => buildIndex(state.kb.map((a) => ({ id: a.id, text: kbText(a) })));
/** บทความที่น่าจะใช้แก้ ticket นี้ */
export const suggestKb = (index, t, limit = 3) => index.search(`${t.subject} ${t.subject} ${t.body}`, { limit });

export function linkKb(state, id, kbId, { by = ME } = {}, at) {
  const t = find(state, id);
  if (kbId && !state.kb.some((a) => a.id === kbId)) throw new Error(`ไม่พบ ${kbId}`);
  if (t.kb === kbId) return t;
  t.kb = kbId || null;
  return push(t, at, { type: "kb", by, kb: t.kb });
}

/** ข้อความตอบผู้แจ้งจากบทความ */
export const kbReply = (a) => `ลองทำตามนี้นะครับ (${a.id} ${a.title})\n${a.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\nถ้ายังไม่ได้ แจ้งกลับมาได้เลยครับ`;

/** สร้างบทความใหม่ (มักมาจาก ticket ที่แก้แล้วแต่ยังไม่มีบทความ) */
export function addKb(state, { module, title, symptoms, cause, steps, keywords = [], fromTicket = null }, at) {
  title = String(title ?? "").trim();
  steps = (Array.isArray(steps) ? steps : String(steps ?? "").split("\n")).map((s) => s.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
  if (!title) throw new Error("ต้องมีชื่อบทความ");
  if (!MODULES[module]) throw new Error("เลือกโมดูล");
  if (!steps.length) throw new Error("ต้องมีวิธีแก้อย่างน้อย 1 ขั้น");
  const n = Math.max(0, ...state.kb.map((a) => Number(a.id.split("-")[1]) || 0)) + 1;
  const a = {
    id: `KB-${String(n).padStart(2, "0")}`, module, title, symptoms: String(symptoms ?? "").trim(), cause: String(cause ?? "").trim(), steps,
    keywords: (Array.isArray(keywords) ? keywords : String(keywords).split(/[,\n]/)).map((k) => k.trim()).filter(Boolean),
    createdAt: at, fromTicket,
  };
  state.kb.push(a);
  if (fromTicket) linkKb(state, fromTicket, a.id, {}, at);
  return a;
}

/** ร่างบทความจาก ticket: อาการจากผู้แจ้ง สาเหตุและวิธีแก้จากข้อความที่ส่งตอน "แก้ไขแล้ว" */
export function kbDraftFrom(t) {
  const ri = t.events.findLastIndex((e) => e.type === "status" && e.to === "resolved");
  const fix = t.events.slice(0, ri < 0 ? t.events.length : ri + 1).findLast((e) => e.type === "reply" && e.agent)?.text || "";
  let cause = "";
  const lines = [];
  for (const raw of fix.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    const m = l.match(/^สาเหตุ\s*[:：]\s*(.*)$/);
    if (m) cause = m[1];
    else lines.push(l.replace(/^วิธีแก้\s*[:：]\s*/, ""));
  }
  // ขั้นตอนแบบ "1) ... 2) ..." หรือ "1. ..." (บรรทัดเดียวหรือหลายบรรทัด) ข้อความก่อนข้อ 1 ไม่ใช่ขั้นตอน
  const parts = lines.join("\n").split(/(?:^|\s)\d{1,2}[.)]\s+/m);
  const steps = (parts.length > 1 ? parts.slice(1) : lines).map((x) => x.trim()).filter(Boolean);
  return { module: t.module, title: t.subject, symptoms: t.body, cause, steps, keywords: [] };
}

// ---------- มุมมองสำหรับหน้าจอ ----------
/** ticket พร้อมสถานะ SLA ณ เวลา now */
export function evaluate(state, now, cal = DEFAULT_CALENDAR) {
  return state.tickets.map((t) => ({ ...t, status: statusOf(t), sla: slaOf(t, now, cal), respondedAt: firstResponseAt(t) }));
}
export const isOpen = (it) => !DONE.has(it.status);

/** ความเร่งของ SLA (ยิ่งน้อยยิ่งต้องรีบ) ใช้เรียงคิว */
const URGENCY = { breached: 0, at_risk: 1, running: 2, paused: 3, met: 4 };
function slaRank(it) {
  const r = it.sla.response, s = it.sla.resolve;
  const clock = !it.respondedAt && URGENCY[r.state] < URGENCY[s.state] ? r : s;
  return [URGENCY[clock.state], clock.left];
}
/** คิว: งานที่ยังเปิดก่อน เรียงตามความเสี่ยง SLA แล้วความเร่งด่วน, งานที่เสร็จแล้วเรียงใหม่สุดก่อน */
export function sortQueue(items) {
  return [...items].sort((a, b) => {
    if (isOpen(a) !== isOpen(b)) return isOpen(a) ? -1 : 1;
    if (!isOpen(a)) return ms(b.createdAt) - ms(a.createdAt);
    const [ra, la] = slaRank(a), [rb, lb] = slaRank(b);
    return ra - rb || a.priority.localeCompare(b.priority) || la - lb;
  });
}

/** นาฬิกา SLA ที่ควรแสดงในคิว: ยังไม่ตอบ = นับเวลาตอบ, ตอบแล้ว = นับเวลาแก้ */
export const queueClock = (it) => (isOpen(it) && !it.respondedAt ? { kind: "response", ...it.sla.response } : { kind: "resolve", ...it.sla.resolve });

// ---------- รายงาน ----------
const localDay = (t, cal = DEFAULT_CALENDAR) => new Date(ms(t) + cal.offsetMinutes * 60_000).toISOString().slice(0, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function reportData(items, now, state, { days = 20, cal = DEFAULT_CALENDAR } = {}) {
  const open = items.filter(isOpen);
  // SLA ที่ "ตัดสินแล้ว": เสร็จแล้ว หรือเกินไปแล้ว (เรื่องที่ยังไม่ถึงกำหนดยังไม่นับ)
  const decided = (k) => items.filter((it) => ["met", "breached"].includes(it.sla[k].state));
  const met = (k) => decided(k).filter((it) => it.sla[k].state === "met").length;

  const dayList = [];
  const today = Math.floor((ms(now) + cal.offsetMinutes * 60_000) / 86_400_000);
  for (let d = today; dayList.length < days && d > today - 60; d--) {
    if (isWorkday(d, cal)) dayList.unshift(new Date(d * 86_400_000).toISOString().slice(0, 10));
  }
  const created = dayList.map((d) => items.filter((it) => localDay(it.createdAt, cal) === d).length);
  const resolved = dayList.map((d) => items.filter((it) => it.sla.resolve.at && localDay(it.sla.resolve.at, cal) === d).length);

  const byModule = Object.keys(MODULES).map((k) => ({ key: k, name: MODULES[k].short, n: items.filter((it) => it.module === k).length, open: open.filter((it) => it.module === k).length }))
    .sort((a, b) => b.n - a.n);
  const byPriority = Object.keys(PRIORITIES).map((p) => {
    const its = items.filter((it) => it.priority === p);
    const done = its.filter((it) => it.sla.resolve.at);
    return {
      p, n: its.length,
      responsePct: pct(its.filter((it) => it.sla.response.state === "met").length, its.filter((it) => ["met", "breached"].includes(it.sla.response.state)).length),
      resolvePct: pct(its.filter((it) => it.sla.resolve.state === "met").length, its.filter((it) => ["met", "breached"].includes(it.sla.resolve.state)).length),
      medianResolve: median(done.map((it) => it.sla.resolve.used)),
    };
  });
  const recurring = state.kb.map((a) => ({ id: a.id, title: a.title, module: a.module, n: items.filter((it) => it.kb === a.id).length, open: open.filter((it) => it.kb === a.id).length }))
    .filter((r) => r.n >= 2).sort((a, b) => b.n - a.n).slice(0, 8);
  const agents = AGENTS.map((a) => {
    const mine = open.filter((it) => it.assignee === a.id);
    return { id: a.id, name: a.name, modules: a.modules.map((m) => MODULES[m].short).join(", "), open: mine.length,
      breached: mine.filter((it) => queueClock(it).state === "breached").length, atRisk: mine.filter((it) => queueClock(it).state === "at_risk").length,
      waiting: mine.filter((it) => it.status === "waiting").length };
  });
  return {
    total: items.length, open: open.length,
    breachedOpen: open.filter((it) => queueClock(it).state === "breached").length,
    atRiskOpen: open.filter((it) => queueClock(it).state === "at_risk").length,
    waiting: open.filter((it) => it.status === "waiting").length,
    responsePct: pct(met("response"), decided("response").length),
    resolvePct: pct(met("resolve"), decided("resolve").length),
    medianResolveP3: byPriority.find((x) => x.p === "P3").medianResolve,
    days: dayList, created, resolved, byModule, byPriority, recurring, agents, dayMinutes: DAY,
    log: items.flatMap((it) => it.events.map((e) => ({ ...e, id: it.id, subject: it.subject }))).sort((a, b) => ms(b.at) - ms(a.at)),
  };
}
