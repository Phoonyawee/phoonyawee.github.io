// แชทโหมดออฟไลน์: ตอบคำถามที่พบบ่อยด้วยสคริปต์ (ไม่เรียก AI) ตัวเลขมาจาก insights.js ตัวเดียวกับ MCP server
// คืน { answer, charts: [chart spec], steps: [] }
import { STATUS } from "./match.js";
import { overview, problemSummary, vendorSummary, findInvoices, invoiceDetail, poSummary, problemsOf, shortVendor } from "./insights.js";

export const INVOICE_EXAMPLES = [
  "สรุปภาพรวมคิวตอนนี้",
  "ผู้ขายรายไหนมีปัญหาบ่อยสุด",
  "ยอดพักจ่ายทั้งหมดเท่าไหร่ ของใครบ้าง",
  "ใบไหนอนุมัติได้เลย",
  "CT69-0412 มีปัญหาอะไร ต้องทำยังไง",
  "PO-2569-0105 รับของครบหรือยัง",
];

// สิ่งที่ควรทำต่อ ตามประเด็น
const NEXT = {
  "ราคาสูงกว่า PO": "ส่งกลับผู้ขายขอใบลดหนี้ หรือให้ฝ่ายจัดซื้อยืนยันราคาใหม่",
  "วางบิลเกินที่รับ": "รอรับของเพิ่ม หรือขอใบแจ้งหนี้ใหม่ตามจำนวนที่รับจริง",
  "VAT ผิด": "ขอใบกำกับภาษีฉบับใหม่",
  "คำนวณยอดผิด": "ขอใบกำกับภาษีฉบับใหม่",
  "ใบแจ้งหนี้ซ้ำ": "ไม่จ่ายซ้ำ แจ้งผู้ขายว่าใบนี้อนุมัติไปแล้ว",
  "ไม่พบ PO": "ขอเลข PO ที่ถูกต้องจากผู้ขาย หรือให้จัดซื้อตรวจสอบ",
  "เลขผู้เสียภาษีไม่ตรงผู้ขาย": "ตรวจเลขผู้เสียภาษีกับผู้ขาย และขอใบกำกับภาษีฉบับใหม่",
  "ผู้ขายไม่อยู่ในทะเบียน": "ตรวจเลขผู้เสียภาษี หรือเพิ่มผู้ขายในทะเบียนก่อน",
  "ผู้ขายไม่ตรงกับ PO": "ตรวจว่าอ้าง PO ถูกใบหรือไม่",
  "เลขผู้เสียภาษีอาจอ่านผิด": "เทียบเลขกับเอกสาร แล้วกด แก้ไขข้อมูล",
  "ราคาต่างเล็กน้อย": "อยู่ในเกณฑ์ อนุมัติได้ถ้ายอมรับส่วนต่าง",
  "ยังไม่ได้รับของ": "ตรวจกับคลังว่ารับของแล้วหรือยัง",
  "รายการไม่มีใน PO": "ให้ฝ่ายจัดซื้อตรวจรายการที่ไม่มีใน PO",
  "หน่วยไม่ตรง": "ยืนยันหน่วยนับกับผู้ขาย",
  "ข้อมูลไม่ครบ": "กรอกข้อมูลจากเอกสารให้ครบ",
  "วันที่ผิดปกติ": "ตรวจวันที่บนเอกสาร",
};

const baht = (x) => Number(x || 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const norm = (s) => String(s ?? "").toUpperCase().replace(/[\s\-_/.]/g, "");
const listText = (rows, max = 6) => rows.slice(0, max).map((r) => `- ${r}`).join("\n") + (rows.length > max ? `\n- และอีก ${rows.length - max} ใบ` : "");
const invLine = (it) => `${it.extracted.invoiceNo || it.id} · ${shortVendor(it.result.vendor?.name || it.extracted.vendorName || "?")} · ${baht(it.extracted.total)} บาท`;
const chart = (type, title, data) => ({ type, title, labels: data.labels, series: data.series, metric_label: data.metric_label, integer: /ใบ/.test(data.metric_label) });

function answerInvoiceDetail(it) {
  const d = invoiceDetail(it);
  const issues = d.checks.filter((c) => c.level !== "info");
  const head = `**${d.invoice_no}** (${d.id}) จาก ${d.vendor} อ้าง ${d.po || "ไม่มี PO"} ยอด ${baht(d.total)} บาท\nผลตรวจ: **${d.status}** · สถานะงาน: ${d.state}`;
  if (!issues.length) {
    const info = d.checks.filter((c) => c.level === "info").map((c) => c.title);
    return { answer: `${head}\n\nตรงกับ PO และใบรับสินค้าทุกรายการ ราคา จำนวน และ VAT ถูกต้อง${it.state === "pending" ? " อนุมัติได้เลย" : ""}${info.length ? `\nหมายเหตุ: ${info.join(" · ")}` : ""}`, charts: [], steps: [] };
  }
  const next = [...new Set(problemsOf(it).map((p) => NEXT[p]).filter(Boolean))];
  return {
    answer: `${head}\n\nประเด็นที่พบ:\n${issues.map((c) => `- ${c.title}${c.detail ? ` (${c.detail})` : ""}`).join("\n")}\n\nควรทำ: ${next.join(" · ") || "ตรวจสอบกับเอกสาร"}`,
    charts: [], steps: [],
  };
}

function answerPo(state, items, poNo) {
  const [p] = poSummary(state, items, poNo);
  const open = p.lines.filter((l) => l.remaining > 0);
  const lines = p.lines.map((l) => `- ${l.name}: สั่ง ${l.ordered} รับแล้ว ${l.received} วางบิลที่อนุมัติแล้ว ${l.billed} ${l.unit}${l.remaining > 0 ? ` (**ค้างรับ ${l.remaining}**)` : ""}`).join("\n");
  return {
    answer: `**${p.po}** สั่งจาก ${p.vendor}\n${open.length ? `ยังรับของไม่ครบ ${open.length} รายการ` : "รับของครบทุกรายการแล้ว"}\n${lines}${p.invoices.length ? `\n\nใบแจ้งหนี้ที่อ้าง PO นี้: ${p.invoices.join(", ")}` : "\n\nยังไม่มีใบแจ้งหนี้อ้าง PO นี้"}`,
    charts: [], steps: [],
  };
}

const PROBLEM_WORDS = [
  [/ราคา.*(?:ผิด|เกิน|สูง|แพง|ต่าง|ไม่ตรง|po)|(?:ผิด|เกิน|สูง|ต่าง).*ราคา/i, "ราคา"],
  [/จำนวน|รับของ|รับจริง|เกินที่รับ|ส่งของ/, "วางบิลเกินที่รับ"],
  [/vat|ภาษีมูลค่าเพิ่ม/i, "VAT"],
  [/เลข(?:ประจำตัว)?ผู้เสียภาษี|tax ?id/i, "เลขผู้เสียภาษี"],
  [/ไม่(?:มี|พบ)\s*po|po\s*ไม่/i, "ไม่พบ PO"],
];

/**
 * @param {string} q คำถาม
 * @param {object[]} items evaluate(state)
 * @param {object} state สถานะทั้งหมด (ใช้ดู PO)
 */
export function answerInvoice(q, items, state) {
  const text = String(q || "").trim();
  if (!items.length) return { answer: "ยังไม่มีใบแจ้งหนี้ในคิว อัปโหลดเอกสารหรือเปิดชุดตัวอย่างก่อน", charts: [], steps: [] };
  const nq = norm(text);

  // 1) ถามถึงใบใดใบหนึ่ง (เลขที่ใบแจ้งหนี้ หรือ INV-xx)
  const one = items.find((it) => it.extracted.invoiceNo && nq.includes(norm(it.extracted.invoiceNo))) ||
    items.find((it) => new RegExp(`\\b${it.id}\\b`, "i").test(text));
  if (one) return answerInvoiceDetail(one);

  // 2) ถามถึง PO
  const po = /PO[\s-]?(\d{4})[\s-]?(\d{4})/i.exec(text);
  if (po) {
    const no = `PO-${po[1]}-${po[2]}`;
    if (!state.master.pos.some((p) => p.no === no)) return { answer: `ไม่พบ ${no} ในระบบ`, charts: [], steps: [] };
    return answerPo(state, items, no);
  }

  // 3) ถามถึงผู้ขายรายหนึ่ง
  const vendor = state.master.vendors.find((v) => {
    const short = shortVendor(v.name);
    return text.includes(short) || text.includes(short.split(" ")[0]) || text.toUpperCase().includes(v.id);
  });
  if (vendor) {
    const mine = findInvoices(items, { vendor: vendor.id });
    if (!mine.length) return { answer: `${vendor.name} ยังไม่มีใบแจ้งหนี้ในคิว`, charts: [], steps: [] };
    const bad = mine.filter((it) => it.result.status === "mismatch");
    const held = bad.reduce((s, it) => s + (Number(it.extracted.total) || 0), 0);
    return {
      answer: `**${vendor.name}** มีใบแจ้งหนี้ ${mine.length} ใบ ไม่ตรง ${bad.length} ใบ${bad.length ? ` (พักจ่าย ${baht(held)} บาท)` : ""}\n${listText(mine.map((it) => `${invLine(it)} · ${STATUS[it.result.status].label}${problemsOf(it).length ? ` (${problemsOf(it).join(", ")})` : ""}`))}`,
      charts: [], steps: [],
    };
  }

  // 4) ใบซ้ำ
  if (/ซ้ำ|duplicate/i.test(text)) {
    const dup = findInvoices(items, { problem: "ใบแจ้งหนี้ซ้ำ" });
    return { answer: dup.length ? `พบใบแจ้งหนี้ซ้ำ ${dup.length} ใบ (เลขที่เดียวกันของผู้ขายเดียวกันเคยอนุมัติแล้ว) ไม่ควรจ่ายซ้ำ\n${listText(dup.map(invLine))}` : "ไม่พบใบแจ้งหนี้ซ้ำในคิวตอนนี้", charts: [], steps: [] };
  }

  // 5) ใบที่อนุมัติได้
  if (/อนุมัติได้|พร้อมอนุมัติ|อนุมัติเลย|จ่ายได้|ผ่านหมด|ไม่มีปัญหา|ตรงทั้ง/.test(text)) {
    const o = overview(items);
    const ready = items.filter((it) => it.state === "pending" && it.result.status !== "mismatch");
    if (!ready.length) return { answer: "ตอนนี้ไม่มีใบที่รอตรวจและผ่านเกณฑ์ ใบที่เหลือมีประเด็นต้องแก้ก่อน", charts: [], steps: [] };
    const sum = ready.reduce((s, it) => s + (Number(it.extracted.total) || 0), 0);
    return {
      answer: `อนุมัติได้ ${ready.length} ใบ รวม ${baht(sum)} บาท (ตรงอัตโนมัติ ${o.auto_match_pct}% ของคิว)\n${listText(ready.map((it) => `${invLine(it)} · ${STATUS[it.result.status].label}${it.result.status === "minor" ? ` (${problemsOf(it).join(", ")})` : ""}`))}${ready.some((it) => it.result.status === "minor") ? "\nใบที่ต่างเล็กน้อยควรดูส่วนต่างก่อนกดอนุมัติ" : ""}`,
      charts: [], steps: [],
    };
  }

  // 6) ยอดพักจ่าย
  if (/พักจ่าย|ยอดพัก|ค้างจ่าย|ถูกพัก|เงิน.*(?:พัก|ค้าง|ติด)|ติดปัญหา.*เงิน/.test(text)) {
    const v = vendorSummary(items, "held");
    const rows = v.rows.filter((r) => r.held > 0);
    const held = rows.reduce((s, r) => s + r.held, 0);
    if (!rows.length) return { answer: "ตอนนี้ไม่มียอดพักจ่าย ทุกใบผ่านเกณฑ์", charts: [], steps: [] };
    return {
      answer: `ยอดพักจ่ายรวม **${baht(held)} บาท** จากใบที่ไม่ตรง ${rows.reduce((s, r) => s + r.mismatch, 0)} ใบ\n${rows.map((r) => `- ${r.vendor}: ${baht(r.held)} บาท (${r.mismatch} ใบ)`).join("\n")}`,
      charts: [chart("horizontal_bar", "ยอดพักจ่ายตามผู้ขาย", { ...v, labels: v.labels.slice(0, rows.length), series: [{ ...v.series[0], values: v.series[0].values.slice(0, rows.length) }] })],
      steps: [],
    };
  }

  // 7) ผู้ขายรายไหนมีปัญหา
  if (/ผู้ขาย|vendor|ซัพพลายเออร์|supplier|เจ้าไหน|รายไหน/i.test(text)) {
    const v = vendorSummary(items, "problems");
    const top = v.rows[0];
    const tied = v.rows.filter((r) => r.mismatch === top.mismatch);
    const head = tied.length > 1
      ? `${tied.length} รายมีใบไม่ตรงเท่ากัน รายละ ${top.mismatch} ใบ ที่น่าห่วงสุดคือ **${shortVendor(top.vendor)}** เพราะผิด ${top.mismatch} จาก ${top.invoices} ใบ (${top.mismatch_pct}%) ประเด็น: ${Object.keys(top.problems).join(", ")}`
      : `**${top.vendor}** มีใบไม่ตรงมากที่สุด ${top.mismatch} จาก ${top.invoices} ใบ (${Object.keys(top.problems).join(", ")})`;
    return {
      answer: top.mismatch
        ? `${head}\n${v.rows.map((r) => `- ${shortVendor(r.vendor)}: ไม่ตรง ${r.mismatch}/${r.invoices} ใบ${r.held ? ` พักจ่าย ${baht(r.held)} บาท` : ""}`).join("\n")}`
        : "ทุกผู้ขายไม่มีใบที่ไม่ตรงเลย",
      charts: [chart("horizontal_bar", "ใบที่ไม่ตรงตามผู้ขาย", v)],
      steps: [],
    };
  }

  // 8) ประเด็นเฉพาะเรื่อง (ราคา จำนวน VAT เลขผู้เสียภาษี)
  const word = PROBLEM_WORDS.find(([re]) => re.test(text));
  if (word) {
    const hit = items.filter((it) => problemsOf(it).some((p) => p.includes(word[1])));
    if (!hit.length) return { answer: `ไม่พบใบที่มีปัญหาเรื่อง${word[1]}`, charts: [], steps: [] };
    return {
      answer: `พบปัญหาเรื่อง${word[1]} ${hit.length} ใบ\n${listText(hit.map((it) => {
        const c = it.result.checks.find((x) => x.level !== "info" && ((x.title.includes(word[1])) || problemsOf(it).some((p) => p.includes(word[1]))));
        return `${invLine(it)}${c ? ` — ${c.title}${c.detail ? `: ${c.detail}` : ""}` : ""}`;
      }), 5)}`,
      charts: [], steps: [],
    };
  }

  // 9) ประเด็นที่เจอบ่อย
  if (/ประเด็น|ปัญหา|บ่อย|ผิดอะไร|ไม่ตรงเพราะ|สาเหตุ/.test(text)) {
    const p = problemSummary(items);
    if (!p.rows.length) return { answer: "ไม่พบประเด็นในคิวตอนนี้ ทุกใบตรง", charts: [], steps: [] };
    return {
      answer: `ประเด็นที่เจอบ่อยสุดคือ **${p.rows[0].problem}** ${p.rows[0].invoices} ใบ\n${p.rows.map((r) => `- ${r.problem}: ${r.invoices} ใบ (${baht(r.amount)} บาท)${NEXT[r.problem] ? ` → ${NEXT[r.problem]}` : ""}`).join("\n")}`,
      charts: [chart("horizontal_bar", "ประเด็นที่พบ", p)],
      steps: [],
    };
  }

  // 10) ภาพรวม (ค่าเริ่มต้น)
  const o = overview(items);
  const states = Object.entries(o.by_state).filter(([, v]) => v.invoices).map(([k, v]) => `${k} ${v.invoices}`).join(" · ");
  const known = /สรุป|ภาพรวม|ทั้งหมด|กี่ใบ|ตอนนี้|overview|คิว/i.test(text);
  return {
    answer: `${known ? "" : "ตอบแบบออฟไลน์ได้เฉพาะคำถามเกี่ยวกับคิวใบแจ้งหนี้ ขอสรุปภาพรวมให้ก่อน\n\n"}คิวมี **${o.invoices} ใบ** รวม ${baht(o.total)} บาท\n` +
      `ผลตรวจ: ${Object.entries(o.by_status).map(([k, n]) => `${k} ${n}`).join(" · ")} (ตรงอัตโนมัติ ${o.auto_match_pct}%)\n` +
      `สถานะงาน: ${states}\nพักจ่าย ${baht(o.held_amount)} บาท · อนุมัติได้เลย ${o.ready_to_approve.length} ใบ` +
      (o.top_problems.length ? `\nประเด็นที่เจอบ่อย: ${o.top_problems.slice(0, 3).map((p) => `${p.problem} (${p.invoices})`).join(", ")}` : ""),
    charts: [], steps: [],
  };
}

