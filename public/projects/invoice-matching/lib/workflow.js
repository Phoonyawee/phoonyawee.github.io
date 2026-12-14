// ขั้นตอนงานของฝ่ายบัญชีเจ้าหนี้: คิวตรวจ, อนุมัติ / พักไว้ / ส่งกลับผู้ขาย, รับของเพิ่ม, รายงาน
// ไม่มี DOM ใช้ได้ทั้งในเบราว์เซอร์และ Node (เทสต์อยู่ที่ projects/ai-sales-dashboard/test/invoice.test.js)
import { matchInvoice, toApproved, summarize, thaiDate, DEFAULT_RULES } from "./match.js";
import { SAMPLE_INVOICES, sampleMaster } from "./sample-data.js";

export const STATES = {
  pending: "รอตรวจ",
  approved: "อนุมัติแล้ว",
  held: "พักไว้",
  returned: "ส่งกลับผู้ขาย",
};

/** ชื่อสั้นของประเด็น ใช้ในคิวและรายงาน */
export const PROBLEM_LABELS = {
  missing: "ข้อมูลไม่ครบ",
  taxid_checksum: "เลขผู้เสียภาษีอาจอ่านผิด",
  line_amount: "คำนวณยอดผิด",
  subtotal: "คำนวณยอดผิด",
  total: "คำนวณยอดผิด",
  vat: "VAT ผิด",
  po_not_found: "ไม่พบ PO",
  taxid_unknown: "ผู้ขายไม่อยู่ในทะเบียน",
  taxid_mismatch: "เลขผู้เสียภาษีไม่ตรงผู้ขาย",
  vendor_po: "ผู้ขายไม่ตรงกับ PO",
  date: "วันที่ผิดปกติ",
  duplicate: "ใบแจ้งหนี้ซ้ำ",
  line_not_in_po: "รายการไม่มีใน PO",
  unit: "หน่วยไม่ตรง",
  no_receipt: "ยังไม่ได้รับของ",
  qty_over: "วางบิลเกินที่รับ",
  price_within: "ราคาต่างเล็กน้อย",
  price_over: "ราคาสูงกว่า PO",
  price_under: "ราคาต่ำกว่า PO",
  po_open: "PO ยังรับของไม่ครบ",
};

// สิ่งที่ขอให้ผู้ขายทำ (อีเมลส่งกลับ) ประเด็นที่เกิดจากการอ่านเอกสารของเราเองจะไม่ใส่ในอีเมล
const VENDOR_ACTIONS = {
  price_over: "ออกใบลดหนี้ หรือใบแจ้งหนี้ฉบับใหม่ตามราคาในใบสั่งซื้อ",
  qty_over: "ออกใบแจ้งหนี้ฉบับใหม่ตามจำนวนที่ส่งมอบจริง",
  no_receipt: "ตรวจสอบการส่งมอบสินค้า เนื่องจากบริษัทฯ ยังไม่ได้รับสินค้ารายการนี้",
  line_amount: "แก้ไขยอดเงินและออกใบกำกับภาษีฉบับใหม่",
  subtotal: "แก้ไขยอดเงินและออกใบกำกับภาษีฉบับใหม่",
  total: "แก้ไขยอดเงินและออกใบกำกับภาษีฉบับใหม่",
  vat: "แก้ไขยอดเงินและออกใบกำกับภาษีฉบับใหม่",
  duplicate: "ตรวจสอบว่าเป็นการส่งซ้ำหรือไม่ เนื่องจากบริษัทฯ อนุมัติใบแจ้งหนี้เลขที่นี้ไปแล้ว",
  po_not_found: "แจ้งเลขที่ใบสั่งซื้อที่ถูกต้อง",
  vendor_po: "แจ้งเลขที่ใบสั่งซื้อที่ถูกต้อง",
  taxid_mismatch: "ตรวจสอบเลขประจำตัวผู้เสียภาษีและออกใบกำกับภาษีฉบับใหม่",
  taxid_unknown: "ตรวจสอบเลขประจำตัวผู้เสียภาษีและออกใบกำกับภาษีฉบับใหม่",
  line_not_in_po: "ตรวจสอบรายการที่ไม่มีในใบสั่งซื้อ",
  unit: "ยืนยันหน่วยนับให้ตรงกับใบสั่งซื้อ",
  price_within: "ยืนยันราคาต่อหน่วยให้ตรงกับใบสั่งซื้อ",
  date: "ตรวจสอบวันที่ของใบแจ้งหนี้",
};
const INTERNAL = new Set(["missing", "taxid_checksum"]);

const pad = (n) => String(n).padStart(2, "0");
const nowIso = () => new Date().toISOString();

/** ใบแจ้งหนี้เปล่า (อัปโหลดเองแล้วยังไม่ได้อ่าน) */
export const blankExtracted = () => ({
  vendorName: "", vendorTaxId: "", invoiceNo: "", date: "", poNo: "",
  lines: [], subtotal: null, vat: null, total: null,
});

/** สถานะเริ่มต้น: ข้อมูลตัวอย่าง 10 ใบ */
export function sampleState(at = nowIso()) {
  return {
    version: 1,
    sample: true,
    rules: { ...DEFAULT_RULES },
    master: sampleMaster(),
    seq: SAMPLE_INVOICES.length,
    invoices: SAMPLE_INVOICES.map((s) => ({
      id: s.id, file: s.file, fileUrl: `samples/${s.file}`, case: s.case, photo: !!s.photo, source: "sample",
      extracted: structuredClone(s.extracted), state: "pending", note: "", approvedRecord: null,
      log: [{ at, action: "นำเข้า", note: s.photo ? "รูปถ่าย อ่านข้อมูลไว้แล้ว" : "อ่านข้อมูลไว้แล้ว" }],
    })),
  };
}

/** ใบที่อนุมัติแล้วทั้งหมด (ประวัติเดิม + ที่อนุมัติในระบบนี้) ยกเว้นใบที่กำลังตรวจ */
export function approvedList(state, exceptId = null) {
  return [
    ...state.master.history,
    ...state.invoices.filter((i) => i.state === "approved" && i.id !== exceptId && i.approvedRecord).map((i) => i.approvedRecord),
  ];
}

/** ตรวจทุกใบ คืนรายการพร้อมผลตรวจ */
export function evaluate(state) {
  return state.invoices.map((inv) => ({
    ...inv,
    result: matchInvoice(inv.extracted, state.master, state.rules, approvedList(state, inv.id)),
  }));
}

/** ประเด็นหลักของใบ (อันแรกที่ร้ายแรงที่สุด) */
export function mainProblem(result) {
  const c = result.checks.find((x) => x.level !== "info");
  return c ? { level: c.level, label: PROBLEM_LABELS[c.code] || c.title, more: result.checks.filter((x) => x.level !== "info").length - 1 } : null;
}

/** เรียงคิว: รอตรวจก่อน แล้วไม่ตรง > ต่างเล็กน้อย > ตรง */
const SEVERITY = { mismatch: 0, minor: 1, match: 2 };
const STATE_ORDER = { pending: 0, held: 1, returned: 2, approved: 3 };
export function sortQueue(items) {
  return [...items].sort((a, b) =>
    STATE_ORDER[a.state] - STATE_ORDER[b.state] || SEVERITY[a.result.status] - SEVERITY[b.result.status] || a.id.localeCompare(b.id));
}

function find(state, id) {
  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) throw new Error(`ไม่พบใบแจ้งหนี้ ${id}`);
  return inv;
}
const logTo = (inv, action, note = "", at = nowIso()) => inv.log.push({ at, action, note });

/**
 * อนุมัติ: ใบที่ "ไม่ตรง" ต้องใส่เหตุผล (อนุมัติแม้ไม่ตรง)
 * เก็บสำเนาที่อนุมัติไว้ (approvedRecord) เพื่อใช้ตรวจใบซ้ำและจำนวนที่วางบิลไปแล้ว
 */
export function approve(state, id, note = "", at) {
  const inv = find(state, id);
  const result = matchInvoice(inv.extracted, state.master, state.rules, approvedList(state, id));
  if (result.status === "mismatch" && !note.trim()) throw new Error("ใบนี้ผลตรวจไม่ตรง ต้องระบุเหตุผลที่อนุมัติ");
  inv.state = "approved";
  inv.note = note.trim();
  inv.approvedRecord = { ...toApproved(inv.extracted, result), id };
  logTo(inv, result.status === "mismatch" ? "อนุมัติแม้ไม่ตรง" : "อนุมัติ", inv.note, at);
  return inv;
}
export function hold(state, id, note = "", at) {
  const inv = find(state, id);
  inv.state = "held"; inv.note = note.trim(); inv.approvedRecord = null;
  logTo(inv, "พักไว้", inv.note, at);
  return inv;
}
export function returnToVendor(state, id, note = "", at) {
  const inv = find(state, id);
  inv.state = "returned"; inv.note = note.trim(); inv.approvedRecord = null;
  logTo(inv, "ส่งกลับผู้ขาย", inv.note, at);
  return inv;
}
export function reopen(state, id, at) {
  const inv = find(state, id);
  inv.state = "pending"; inv.note = ""; inv.approvedRecord = null;
  logTo(inv, "เปิดตรวจใหม่", "", at);
  return inv;
}

export const FIELD_NAMES = { vendorName: "ชื่อผู้ขาย", vendorTaxId: "เลขผู้เสียภาษี", invoiceNo: "เลขที่", date: "วันที่", poNo: "เลขที่ PO", subtotal: "ยอดก่อน VAT", vat: "VAT", total: "ยอดสุทธิ" };
/**
 * แก้ข้อมูลที่อ่านได้ บันทึกว่าแก้อะไรจากอะไรเป็นอะไร (ใบที่อนุมัติแล้วกลับเป็นรอตรวจ)
 * action: ชื่อการกระทำในประวัติ เช่น "อ่านด้วย AI" (บันทึกแม้ข้อมูลไม่เปลี่ยน)
 */
export function updateExtracted(state, id, next, { at, action = null, uncertain } = {}) {
  const inv = find(state, id);
  const prev = inv.extracted;
  const changes = [];
  for (const [k, name] of Object.entries(FIELD_NAMES)) {
    if (String(prev[k] ?? "") !== String(next[k] ?? "")) changes.push(`${name}: ${prev[k] === "" || prev[k] == null ? "–" : prev[k]} → ${next[k] === "" || next[k] == null ? "–" : next[k]}`);
  }
  if (JSON.stringify(prev.lines) !== JSON.stringify(next.lines)) changes.push(`รายการสินค้า (${next.lines.length} รายการ)`);
  if (uncertain) inv.uncertain = uncertain;
  else if (changes.length) inv.uncertain = (inv.uncertain || []).filter((f) => String(prev[f] ?? "") === String(next[f] ?? ""));
  if (!changes.length) {
    if (action) logTo(inv, action, "ข้อมูลตรงกับที่มีอยู่", at);
    return inv;
  }
  inv.extracted = structuredClone(next);
  if (inv.state === "approved") { inv.state = "pending"; inv.approvedRecord = null; }
  logTo(inv, action || "แก้ไขข้อมูล", changes.join(" · "), at);
  return inv;
}

/** เพิ่มใบแจ้งหนี้จากไฟล์ที่อัปโหลด ถ้าเป็นไฟล์ตัวอย่างที่ระบบรู้จัก ใช้ข้อมูลที่อ่านไว้ */
export function addUpload(state, { name, fileUrl = null, extracted = null, note = "", uncertain = [] }, at) {
  const known = SAMPLE_INVOICES.find((s) => s.file.toLowerCase() === String(name).toLowerCase());
  state.seq += 1;
  const id = `INV-${pad(state.seq)}`;
  const inv = {
    id, file: name, fileUrl, case: known ? known.case : "", photo: /\.(jpe?g|png|webp)$/i.test(name), source: "upload",
    extracted: structuredClone(extracted ?? known?.extracted ?? blankExtracted()), state: "pending", note: "", approvedRecord: null,
    uncertain: [...uncertain], log: [],
  };
  logTo(inv, "อัปโหลด", note || (extracted ? "อ่านข้อมูลแล้ว" : known ? "ไฟล์ตัวอย่างที่ระบบรู้จัก ใช้ข้อมูลที่อ่านไว้" : "รอกรอกข้อมูลจากเอกสาร"), at);
  state.invoices.push(inv);
  return inv;
}

export function removeInvoice(state, id) {
  state.invoices = state.invoices.filter((i) => i.id !== id);
}

/** บันทึกรับสินค้าเพิ่ม (ใบรับสินค้าใหม่) */
export function addReceipt(state, { po, date, lines }) {
  const p = state.master.pos.find((x) => x.no === po);
  if (!p) throw new Error(`ไม่พบ ${po}`);
  const clean = lines.map((l) => ({ code: l.code, qty: Number(l.qty) })).filter((l) => l.qty > 0);
  if (!clean.length) throw new Error("ใส่จำนวนที่รับอย่างน้อยหนึ่งรายการ");
  for (const l of clean) {
    if (!p.lines.some((x) => x.code === l.code)) throw new Error(`${po} ไม่มีสินค้า ${l.code}`);
    const rest = poLineStatus(state, p).find((x) => x.code === l.code).remaining;
    if (l.qty > rest) throw new Error(`${l.code} รับได้อีกไม่เกิน ${rest}`);
  }
  const max = Math.max(0, ...state.master.receipts.map((g) => Number(String(g.no).split("-").pop()) || 0));
  const gr = { no: `GR-2569-${String(max + 1).padStart(4, "0")}`, po, date, lines: clean };
  state.master.receipts.push(gr);
  return gr;
}

/** สถานะแต่ละรายการของ PO: สั่ง / รับแล้ว / วางบิลแล้ว (อนุมัติ) / ค้างรับ */
export function poLineStatus(state, po) {
  const approved = approvedList(state);
  return po.lines.map((l) => {
    const received = state.master.receipts.filter((g) => g.po === po.no).flatMap((g) => g.lines).filter((x) => x.code === l.code).reduce((s, x) => s + x.qty, 0);
    const billed = approved.filter((a) => a.po === po.no).flatMap((a) => a.lines).filter((x) => x.code === l.code).reduce((s, x) => s + x.qty, 0);
    return { ...l, received, billed, remaining: l.qty - received };
  });
}

/** ร่างอีเมลถึงผู้ขาย (โหมดออฟไลน์: ใช้แม่แบบ) */
export function emailDraft(item, master) {
  const ex = item.extracted;
  const vendor = master.vendors.find((v) => v.id === item.result.vendor?.id);
  const issues = item.result.checks.filter((c) => c.level !== "info" && !INTERNAL.has(c.code));
  const actions = [...new Set(issues.map((c) => VENDOR_ACTIONS[c.code]).filter(Boolean))];
  const ref = [ex.invoiceNo && `เลขที่ ${ex.invoiceNo}`, ex.date && `ลงวันที่ ${thaiDate(ex.date)}`, ex.poNo && `อ้างอิง ${ex.poNo}`].filter(Boolean).join(" ");
  const body = [
    `เรียน ฝ่ายบัญชี ${vendor?.name || ex.vendorName || "ผู้ขาย"}`,
    "",
    `${master.buyer.name} ได้รับใบแจ้งหนี้${ref ? ` ${ref}` : ""} แล้ว จากการตรวจสอบกับใบสั่งซื้อและใบรับสินค้า พบประเด็นดังนี้`,
    ...issues.map((c, i) => `${i + 1}. ${c.title}${c.detail ? ` — ${c.detail}` : ""}`),
    "",
    actions.length ? `จึงขอความกรุณา${actions.length > 1 ? "\n" + actions.map((a) => `- ${a}`).join("\n") : ` ${actions[0]}`}` : "จึงขอความกรุณาตรวจสอบและแจ้งกลับ",
    "บริษัทฯ จะพักการจ่ายเงินของใบแจ้งหนี้นี้ไว้จนกว่าจะได้รับเอกสารที่ถูกต้อง",
    "",
    "ขอแสดงความนับถือ",
    "ฝ่ายบัญชีเจ้าหนี้",
    master.buyer.name,
  ].join("\n");
  return {
    to: vendor?.email || "",
    subject: `ขอให้ตรวจสอบใบแจ้งหนี้${ex.invoiceNo ? ` เลขที่ ${ex.invoiceNo}` : ""}`,
    body,
    issues: issues.length,
    // สำหรับให้ AI ร่าง: ประเด็น + สิ่งที่ขอให้ผู้ขายทำ
    issueList: issues.map((c) => ({ title: c.title, detail: c.detail, action: VENDOR_ACTIONS[c.code] || "" })),
  };
}

/** ข้อมูลหน้ารายงาน */
export function reportData(items) {
  const sum = summarize(items);
  const problems = new Map();
  for (const it of items) {
    const seen = new Set();
    for (const c of it.result.checks) {
      if (c.level === "info") continue;
      const label = PROBLEM_LABELS[c.code] || c.title;
      if (seen.has(label)) continue; // นับหนึ่งครั้งต่อใบ
      seen.add(label);
      problems.set(label, (problems.get(label) || 0) + 1);
    }
  }
  const heldByVendor = new Map();
  for (const it of items) {
    if (it.result.status !== "mismatch") continue;
    const name = it.result.vendor?.name || it.extracted.vendorName || "ไม่ทราบผู้ขาย";
    heldByVendor.set(name, (heldByVendor.get(name) || 0) + (Number(it.extracted.total) || 0));
  }
  const byState = Object.fromEntries(Object.keys(STATES).map((k) => [k, { n: 0, total: 0 }]));
  for (const it of items) { byState[it.state].n++; byState[it.state].total += Number(it.extracted.total) || 0; }
  const log = items.flatMap((it) => it.log.map((l) => ({ ...l, id: it.id, invoiceNo: it.extracted.invoiceNo }))).sort((a, b) => b.at.localeCompare(a.at));
  const sorted = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return {
    ...sum,
    autoRate: sum.n ? Math.round((sum.count.match / sum.n) * 100) : 0,
    problems: sorted(problems),
    heldByVendor: sorted(heldByVendor).map(([k, v]) => [k, Math.round(v * 100) / 100]),
    byState,
    log,
  };
}
