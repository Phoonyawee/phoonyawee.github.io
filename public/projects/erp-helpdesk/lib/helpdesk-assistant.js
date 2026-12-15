// แชทโหมดออฟไลน์: ตอบคำถามที่พบบ่อยด้วยสคริปต์ (ไม่เรียก AI) ตัวเลขมาจาก insights.js ตัวเดียวกับ MCP server
// คืน { answer, charts: [chart spec], steps: [] }
import { MODULES, AGENTS } from "./catalog.js";
import { kbIndex, ME } from "./workflow.js";
import {
  overview, findTickets, byUrgency, ticketDetail, slaClock, agentName,
  moduleSummary, agentSummary, slaSummary, recurringProblems, dailyTrend,
} from "./insights.js";

export const HELPDESK_EXAMPLES = [
  "สรุปคิวตอนนี้",
  "เรื่องไหนเกิน SLA บ้าง",
  "ใครมีงานค้างเยอะสุด",
  "ปัญหาไหนเกิดซ้ำบ่อย",
  "TK-0055 ต้องทำอะไรต่อ",
  "ปิดงวดบัญชีไม่ได้ แก้ยังไง",
];

const chart = (type, title, data) => ({ type, title, labels: data.labels, series: data.series, metric_label: data.metric_label, integer: !/%/.test(data.metric_label) });
const out = (answer, charts = []) => ({ answer, charts, steps: [] });
const line = (it) => `${it.id} ${it.priority} ${it.subject} · ${agentName(it.assignee)} · ${slaClock(it).text}`;
const listText = (rows, max = 6) => rows.slice(0, max).map((r) => `- ${r}`).join("\n") + (rows.length > max ? `\n- และอีก ${rows.length - max} เรื่อง` : "");

// คำที่ใช้เรียกโมดูล (ลำดับสำคัญ: คำเฉพาะก่อน)
const MODULE_WORDS = [
  ["hr", /เงินเดือน|บุคคล|\bhr\b|ลางาน|โอที|ประกันสังคม/i],
  ["ac", /บัญชี|การเงิน|ปิดงวด|ใบสำคัญ|ภาษี|ลูกหนี้|เจ้าหนี้/],
  ["pu", /จัดซื้อ|ใบสั่งซื้อ|\bpo\b|\bpr\b|ใบขอซื้อ/i],
  ["in", /คลัง|สต็อก|สต๊อก|เบิก|รับสินค้า|ตรวจนับ/],
  ["sd", /ฝ่ายขาย|โมดูลขาย|งานขาย|ใบเสนอราคา|ใบสั่งขาย|ลูกค้า/],
  ["sy", /ผู้ใช้งาน|สิทธิ์|รหัสผ่าน|ล็อกอิน|login|เข้าระบบ/i],
];

/** ถัดไปควรทำอะไร ตามสถานะและ SLA ของเรื่อง */
function nextStep(d, it) {
  if (it.status === "new") return "ยังไม่มีใครตอบ ควรตอบผู้แจ้งก่อน (นาฬิกาตอบครั้งแรกกำลังเดิน) และกดยืนยันผลคัดแยก";
  if (it.status === "waiting") return "กำลังรอข้อมูลจากผู้แจ้ง ถ้านานแล้วให้ตามเรื่องอีกครั้ง (เวลาแก้ไขหยุดนับอยู่)";
  if (["resolved", "closed"].includes(it.status)) return d.kb_article ? "แก้เสร็จแล้ว" : "แก้เสร็จแล้ว ถ้าเป็นปัญหาที่อาจเกิดอีก ควรสร้างบทความในคลังความรู้";
  if (d.kb_article) return `ทำตามบทความ ${d.kb_article.id} แล้วบันทึกวิธีแก้ตอนปิดเรื่อง`;
  return "ตรวจสาเหตุต่อ ถ้าต้องการข้อมูลเพิ่มให้เปลี่ยนเป็น “รอข้อมูลจากผู้แจ้ง” จะได้หยุดนับเวลา";
}

function answerTicket(it, state) {
  const d = ticketDetail(it, state);
  const last = d.conversation.at(-1);
  return out(
    `**${d.id}** ${d.subject}\n${d.priority} · ${d.module} · ${d.status} · ผู้รับผิดชอบ ${d.assignee}\n` +
    `SLA ${d.sla.text}${["breached", "at_risk"].includes(d.sla.state) ? ` (${d.sla.state_label})` : ""}\n` +
    (last ? `ล่าสุด (${last.at}) ${last.from}: ${last.text.split("\n")[0].slice(0, 120)}\n` : "") +
    (d.kb_article ? `บทความที่เกี่ยวข้อง: ${d.kb_article.id} ${d.kb_article.title}\n` : "") +
    `\nควรทำ: ${nextStep(d, it)}`
  );
}

function answerList(title, rows, empty) {
  if (!rows.length) return out(empty);
  return out(`${title} **${rows.length} เรื่อง**\n${listText(byUrgency(rows).map(line))}`);
}

/**
 * @param {string} q คำถาม
 * @param {object[]} items evaluate(state, now)
 * @param {object} state ใช้ดูคลังความรู้
 * @param {string} now เวลาที่ใช้คำนวณ SLA
 */
export function answerHelpdesk(q, items, state, now) {
  const text = String(q || "").trim();
  if (!items.length) return out("ยังไม่มีเรื่องในคิว แจ้งเรื่องใหม่หรือโหลดข้อมูลตัวอย่างก่อน");

  // 1) ถามถึงเรื่องใดเรื่องหนึ่ง
  const m = /TK[\s-]?(\d{1,4})/i.exec(text);
  if (m) {
    const id = `TK-${m[1].padStart(4, "0")}`;
    const it = items.find((x) => x.id === id);
    return it ? answerTicket(it, state) : out(`ไม่พบ ${id} ในคิวนี้`);
  }

  // 2) ใครงานเยอะ / งานของแต่ละคน
  if (/ใคร|คนไหน|แต่ละคน|ภาระงาน|งานค้าง.*(?:เยอะ|มาก)|ผู้รับผิดชอบ/.test(text)) {
    const a = agentSummary(items);
    const top = a.rows[0];
    return out(
      `${a.rows.filter((r) => r.open === top.open).map((r) => `**${r.name}**`).join(" และ ")} มีงานเปิดอยู่มากสุด ${top.open} เรื่อง\n` +
      a.rows.map((r) => `- ${r.name} (${r.modules}): ${r.open} เรื่อง${r.breached ? ` · เกิน ${r.breached}` : ""}${r.at_risk ? ` · ใกล้เกิน ${r.at_risk}` : ""}${r.waiting ? ` · รอผู้แจ้ง ${r.waiting}` : ""}`).join("\n"),
      [chart("stacked_hbar", "งานที่เปิดอยู่ของแต่ละคน", a)]
    );
  }

  // 3) งานของคนใดคนหนึ่ง (รวม "ของฉัน")
  const agent = /ของฉัน|ของผม|ของหนู|ของเรา/.test(text) ? AGENTS.find((a) => a.id === ME) : AGENTS.find((a) => text.includes(a.name.split(" ")[0]));
  if (agent) return answerList(`งานที่เปิดอยู่ของ ${agent.name}`, findTickets(items, { assignee: agent.id }), `${agent.name} ไม่มีงานค้าง`);

  // 4) SLA เฉพาะสถานะ
  if (/เกิน\s*sla|หลุด\s*sla|เลยกำหนด|เกินกำหนด|ล่าช้า|breach/i.test(text)) return answerList("เรื่องที่เปิดอยู่และเกิน SLA แล้ว", findTickets(items, { sla: "breached" }), "ตอนนี้ไม่มีเรื่องที่เกิน SLA");
  if (/ใกล้เกิน|ใกล้หลุด|เสี่ยง|ใกล้ครบ|ต้องรีบ|ด่วนที่สุด/.test(text)) return answerList("เรื่องที่ใกล้เกิน SLA (ใช้เวลาไปแล้ว 75% ขึ้นไป)", findTickets(items, { sla: "at_risk" }), "ตอนนี้ไม่มีเรื่องที่ใกล้เกิน SLA");
  if (/รอผู้แจ้ง|รอข้อมูล|รอตอบ/.test(text)) return answerList("เรื่องที่รอข้อมูลจากผู้แจ้ง (หยุดนับเวลาแก้ไข)", findTickets(items, { status: "waiting" }), "ไม่มีเรื่องที่รอผู้แจ้ง");
  if (/\bP1\b|วิกฤต/i.test(text)) return answerList("เรื่อง P1 ที่เปิดอยู่", findTickets(items, { priority: "P1" }), "ไม่มีเรื่อง P1 ที่เปิดอยู่");
  if (/ยังไม่(?:มีใคร)?ตอบ|เรื่องใหม่/.test(text)) return answerList("เรื่องใหม่ที่ยังไม่มีใครตอบ", findTickets(items, { status: "new" }), "ทุกเรื่องตอบครั้งแรกแล้ว");

  // 5) ปัญหาที่เกิดซ้ำ
  if (/ซ้ำ|บ่อย|เกิดอีก|recurring/i.test(text)) {
    const r = recurringProblems(items, state, now);
    if (!r.rows.length) return out("ยังไม่พบปัญหาที่เกิดซ้ำ (ผูกกับบทความเดียวกันตั้งแต่ 2 เรื่อง)");
    return out(
      `ปัญหาที่เกิดซ้ำมากสุดคือ **${r.rows[0].title}** (${r.rows[0].kb}) ${r.rows[0].tickets} เรื่อง ควรแก้ที่ต้นเหตุหรือสอนผู้ใช้\n` +
      r.rows.map((x) => `- ${x.kb} ${x.title} (${x.module}): ${x.tickets} เรื่อง${x.open ? ` ยังเปิด ${x.open}` : ""}`).join("\n"),
      [chart("horizontal_bar", "ปัญหาที่เกิดซ้ำ", r)]
    );
  }

  // 6) SLA ภาพรวม
  if (/sla|ทันเวลา|ทันไหม|เปอร์เซ็นต์|%/i.test(text)) {
    const s = slaSummary(items, state, now);
    const low = s.rows.filter((x) => x.resolve_met_pct != null && x.resolve_met_pct < 80);
    return out(
      `ตอบครั้งแรกทันเวลา **${s.overall.response_met_pct ?? "–"}%** · แก้ไขทันเวลา **${s.overall.resolve_met_pct ?? "–"}%** (คิดจากเรื่องที่ครบกำหนดแล้ว)\n` +
      s.rows.map((x) => `- ${x.priority} ${x.name} (${x.tickets} เรื่อง): ตอบทัน ${x.response_met_pct ?? "–"}% แก้ทัน ${x.resolve_met_pct ?? "–"}% เป้าแก้ ${x.resolve_target}`).join("\n") +
      (low.length ? `\nต่ำกว่า 80%: ${low.map((x) => x.priority).join(", ")}` : ""),
      [chart("bar", "% ทันเวลาตามความเร่งด่วน", s)]
    );
  }

  // 7) แนวโน้มรายวัน
  if (/แนวโน้ม|รายวัน|ต่อวัน|สัปดาห์|วันไหน|เพิ่มขึ้น|ลดลง/.test(text)) {
    const t = dailyTrend(items, state, now, 10);
    const diff = t.total_created - t.total_resolved;
    return out(
      `${t.days} วันทำการล่าสุด แจ้งเข้า **${t.total_created}** เรื่อง แก้เสร็จ **${t.total_resolved}** เรื่อง ` +
      (diff > 0 ? `งานค้างเพิ่มขึ้น ${diff} เรื่อง` : diff < 0 ? `เคลียร์งานค้างได้ ${-diff} เรื่อง` : "แจ้งเข้าเท่ากับแก้เสร็จ"),
      [chart("bar", `เรื่องแจ้งเข้าและแก้เสร็จ ${t.days} วันทำการ`, t)]
    );
  }

  // 8) วิธีแก้: ค้นคลังความรู้ (ก่อนดูชื่อโมดูล เพราะคำถามวิธีแก้มักมีคำของโมดูลอยู่ด้วย)
  if (/วิธี|ยังไง|อย่างไร|ทำไม|แก้.*(?:ได้|ไหม)|ไม่ได้|error|ขึ้น/i.test(text)) {
    const hits = kbIndex(state).search(text, { limit: 3 }).filter((h) => h.score >= 0.12);
    if (hits.length) {
      const top = state.kb.find((a) => a.id === hits[0].id);
      const more = hits.slice(1).map((h) => state.kb.find((a) => a.id === h.id)).filter(Boolean);
      return out(
        `บทความที่น่าจะตรงที่สุด: **${top.id} ${top.title}**\nสาเหตุ: ${top.cause}\n${top.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` +
        (more.length ? `\n\nบทความอื่นที่อาจเกี่ยว: ${more.map((a) => `${a.id} ${a.title}`).join(" · ")}` : "")
      );
    }
  }

  // 9) โมดูล
  const mod = MODULE_WORDS.find(([, re]) => re.test(text));
  if (/โมดูล|ระบบไหน|ส่วนไหน/.test(text) && !mod) {
    const s = moduleSummary(items, "open");
    return out(
      `โมดูลที่มีงานเปิดอยู่มากสุดคือ ${s.rows.filter((r) => r.open === s.rows[0].open).map((r) => `**${r.module}**`).join(" และ ")} ${s.rows[0].open} เรื่อง\n` +
      s.rows.map((r) => `- ${r.module}: เปิดอยู่ ${r.open}${r.breached ? ` (เกิน SLA ${r.breached})` : ""} จากทั้งหมด ${r.total}`).join("\n"),
      [chart("horizontal_bar", "งานที่เปิดอยู่ตามโมดูล", s)]
    );
  }
  if (mod) return answerList(`งานที่เปิดอยู่ของโมดูล${MODULES[mod[0]].name}`, findTickets(items, { module: mod[0] }), `โมดูล${MODULES[mod[0]].name}ไม่มีงานค้าง`);

  // 10) ภาพรวม (ค่าเริ่มต้น)
  const o = overview(items, state, now);
  const known = /สรุป|ภาพรวม|ทั้งหมด|กี่เรื่อง|ตอนนี้|คิว|overview/i.test(text);
  return out(
    `${known ? "" : "ตอบแบบออฟไลน์ได้เฉพาะคำถามเกี่ยวกับคิว Helpdesk ขอสรุปภาพรวมให้ก่อน\n\n"}` +
    `ณ ${o.now} มีเรื่องเปิดอยู่ **${o.open}** จากทั้งหมด ${o.tickets} เรื่อง\n` +
    `เกิน SLA ${o.breached_open} · ใกล้เกิน ${o.at_risk_open} · รอผู้แจ้ง ${o.waiting_requester} · ยังไม่ยืนยันผลคัดแยก ${o.unconfirmed_triage}\n` +
    `งานเปิดตามความเร่งด่วน: ${Object.entries(o.open_by_priority).map(([p, n]) => `${p} ${n}`).join(" · ")}\n` +
    `ตอบทัน ${o.response_sla_pct ?? "–"}% · แก้ทัน ${o.resolve_sla_pct ?? "–"}%` +
    (o.urgent.length ? `\n\nควรดูก่อน:\n${listText(o.urgent.map((u) => `${u.id} ${u.priority} ${u.subject} · ${u.assignee} · ${u.sla}`), 5)}` : "")
  );
}

