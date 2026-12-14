// สรุปข้อมูลใบแจ้งหนี้สำหรับแชท: ใช้ทั้งโหมดออฟไลน์ (เบราว์เซอร์) และ MCP server (backend) ตัวเลขจึงตรงกันเสมอ
// รับ items = evaluate(state) (ใบแจ้งหนี้พร้อมผลตรวจ) ไม่มี DOM
import { STATUS, thaiDate } from "./match.js";
import { STATES, PROBLEM_LABELS, mainProblem, poLineStatus } from "./workflow.js";

const r2 = (x) => Math.round(x * 100) / 100;
const totalOf = (it) => Number(it.extracted.total) || 0;
const vendorKey = (it) => it.result.vendor?.id || `?${it.extracted.vendorName || "ไม่ทราบผู้ขาย"}`;
const vendorName = (it) => it.result.vendor?.name || it.extracted.vendorName || "ไม่ทราบผู้ขาย";
/** ชื่อผู้ขายแบบสั้นสำหรับกราฟ: ตัดคำนำหน้า บริษัท/หจก. และ จำกัด */
export const shortVendor = (name) => String(name).replace(/^(บริษัท|ห้างหุ้นส่วนจำกัด)\s*|\s*จำกัด$/g, "");

/** ประเด็น (ไม่รวม info) ของใบหนึ่ง เป็นชื่อสั้นไม่ซ้ำ */
export const problemsOf = (it) => [...new Set(it.result.checks.filter((c) => c.level !== "info").map((c) => PROBLEM_LABELS[c.code] || c.title))];

/** หนึ่งแถวของใบแจ้งหนี้สำหรับตอบ */
export function invoiceRow(it) {
  const p = mainProblem(it.result);
  return {
    id: it.id, invoice_no: it.extracted.invoiceNo || "(ยังไม่กรอก)", vendor: vendorName(it), po: it.extracted.poNo || null,
    date: it.extracted.date || null, total: totalOf(it), status: STATUS[it.result.status].label, state: STATES[it.state],
    main_problem: p?.label || null, problems: problemsOf(it),
  };
}

/** ภาพรวมทั้งคิว */
export function overview(items) {
  const count = { match: 0, minor: 0, mismatch: 0 };
  const byState = Object.fromEntries(Object.keys(STATES).map((k) => [k, { n: 0, total: 0 }]));
  let total = 0, held = 0;
  for (const it of items) {
    count[it.result.status]++;
    byState[it.state].n++; byState[it.state].total += totalOf(it);
    total += totalOf(it);
    if (it.result.status === "mismatch") held += totalOf(it);
  }
  const readyToApprove = items.filter((it) => it.state === "pending" && it.result.status !== "mismatch");
  return {
    invoices: items.length,
    total: r2(total),
    by_status: Object.fromEntries(Object.entries(count).map(([k, n]) => [STATUS[k].label, n])),
    auto_match_pct: items.length ? Math.round((count.match / items.length) * 100) : 0,
    held_amount: r2(held),
    by_state: Object.fromEntries(Object.entries(byState).map(([k, v]) => [STATES[k], { invoices: v.n, total: r2(v.total) }])),
    ready_to_approve: readyToApprove.map((it) => ({ id: it.id, invoice_no: it.extracted.invoiceNo, status: STATUS[it.result.status].label, total: totalOf(it) })),
    top_problems: problemSummary(items).rows.slice(0, 5),
  };
}

/** ประเด็นแต่ละแบบเจอกี่ใบ ยอดเงินเท่าไร (นับหนึ่งครั้งต่อใบ) */
export function problemSummary(items) {
  const m = new Map();
  for (const it of items) {
    for (const label of problemsOf(it)) {
      const e = m.get(label) || { problem: label, invoices: 0, amount: 0, ids: [] };
      e.invoices++; e.amount += totalOf(it); e.ids.push(it.id);
      m.set(label, e);
    }
  }
  const rows = [...m.values()].map((e) => ({ ...e, amount: r2(e.amount) })).sort((a, b) => b.invoices - a.invoices || b.amount - a.amount);
  return {
    rows,
    labels: rows.map((r) => r.problem),
    series: [{ name: "จำนวนใบ", values: rows.map((r) => r.invoices) }],
    metric_label: "จำนวน (ใบ)",
  };
}

export const VENDOR_METRICS = {
  held: { name: "ยอดพักจ่าย", label: "ยอดเงิน (บาท)" },
  total: { name: "ยอดวางบิล", label: "ยอดเงิน (บาท)" },
  invoices: { name: "จำนวนใบ", label: "จำนวน (ใบ)" },
  problems: { name: "ใบที่ไม่ตรง", label: "จำนวน (ใบ)" },
};

/** สรุปรายผู้ขาย (เรียงตาม metric มากไปน้อย) */
export function vendorSummary(items, metric = "held") {
  if (!VENDOR_METRICS[metric]) throw new Error(`metric ต้องเป็น ${Object.keys(VENDOR_METRICS).join(", ")}`);
  const m = new Map();
  for (const it of items) {
    const k = vendorKey(it);
    const e = m.get(k) || { vendor: vendorName(it), invoices: 0, total: 0, mismatch: 0, minor: 0, held: 0, problems: {} };
    e.invoices++; e.total += totalOf(it);
    if (it.result.status === "mismatch") { e.mismatch++; e.held += totalOf(it); }
    if (it.result.status === "minor") e.minor++;
    for (const p of problemsOf(it)) e.problems[p] = (e.problems[p] || 0) + 1;
    m.set(k, e);
  }
  const value = (e) => (metric === "held" ? e.held : metric === "total" ? e.total : metric === "invoices" ? e.invoices : e.mismatch);
  // เท่ากัน: รายที่ใบผิดเป็นสัดส่วนสูงกว่ามาก่อน (ผิด 2 จาก 2 ใบ น่าห่วงกว่า 2 จาก 3 ใบ)
  const rows = [...m.values()]
    .map((e) => ({ ...e, total: r2(e.total), held: r2(e.held), mismatch_pct: Math.round((e.mismatch / e.invoices) * 100) }))
    .sort((a, b) => value(b) - value(a) || b.mismatch_pct - a.mismatch_pct || b.invoices - a.invoices);
  return {
    rows,
    labels: rows.map((r) => shortVendor(r.vendor)),
    series: [{ name: VENDOR_METRICS[metric].name, values: rows.map(value).map(r2) }],
    metric_label: VENDOR_METRICS[metric].label,
  };
}

/** หาใบแจ้งหนี้ตามเงื่อนไข */
export function findInvoices(items, { status, state, vendor, problem, text } = {}) {
  const st = status && Object.entries(STATUS).find(([k, v]) => k === status || v.label === status)?.[0];
  const ws = state && Object.entries(STATES).find(([k, v]) => k === state || v === state)?.[0];
  const v = vendor && String(vendor).toLowerCase();
  const t = text && String(text).toLowerCase();
  return items.filter((it) =>
    (!st || it.result.status === st) &&
    (!ws || it.state === ws) &&
    (!v || vendorName(it).toLowerCase().includes(v) || it.result.vendor?.id?.toLowerCase() === v) &&
    (!problem || problemsOf(it).some((p) => p.includes(problem))) &&
    (!t || [it.id, it.extracted.invoiceNo, it.extracted.poNo].some((s) => String(s ?? "").toLowerCase().includes(t))));
}

/** รายละเอียดใบเดียว: ทุกประเด็น และตารางเทียบทีละรายการ */
export function invoiceDetail(it) {
  return {
    ...invoiceRow(it),
    vendor_tax_id: it.extracted.vendorTaxId || null,
    date_th: thaiDate(it.extracted.date),
    note: it.note || null,
    checks: it.result.checks.map((c) => ({ level: c.level, title: c.title, detail: c.detail })),
    lines: it.result.lines.map((l) => ({
      description: l.invoice.description, po_item: l.po ? `${l.po.code} ${l.po.name}` : null,
      qty: l.invoice.qty, received: l.received, billed_before: l.billedBefore, unit_price: l.invoice.unitPrice, po_price: l.po?.price ?? null,
      price_diff_pct: l.priceDiffPct, amount: l.invoice.amount,
    })),
    totals: it.result.totals,
  };
}

/** สถานะ PO: สั่ง / รับแล้ว / วางบิลแล้ว / ค้างรับ และใบแจ้งหนี้ที่อ้าง PO นี้ */
export function poSummary(state, items, poNo = null) {
  const pos = poNo ? state.master.pos.filter((p) => p.no.toUpperCase() === String(poNo).toUpperCase()) : state.master.pos;
  if (poNo && !pos.length) throw new Error(`ไม่พบ ${poNo}`);
  return pos.map((po) => ({
    po: po.no, vendor: state.master.vendors.find((v) => v.id === po.vendor)?.name || po.vendor, date: po.date,
    lines: poLineStatus(state, po).map((l) => ({ code: l.code, name: l.name, unit: l.unit, ordered: l.qty, received: l.received, billed: l.billed, remaining: l.remaining, price: l.price })),
    invoices: items.filter((it) => (it.extracted.poNo || "").toUpperCase() === po.no).map((it) => `${it.extracted.invoiceNo} (${STATUS[it.result.status].label}, ${STATES[it.state]})`),
  }));
}
