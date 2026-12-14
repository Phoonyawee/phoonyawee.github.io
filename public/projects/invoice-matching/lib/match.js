// เทียบใบแจ้งหนี้กับใบสั่งซื้อ (PO) และใบรับสินค้า (GR) แบบ 3-way matching
// ไม่มี DOM ใช้ได้ทั้งในเบราว์เซอร์และ Node (backend ใช้ไฟล์เดียวกัน ผลจึงตรงกับบนจอเสมอ)
import { isValidTaxId, digitsOnly, formatTaxId } from "./tax-id.js";

export const DEFAULT_RULES = {
  priceTolPct: 1, // ราคาต่อหน่วยต่างจาก PO ได้ไม่เกินกี่ %
  priceTolAbs: 1, // หรือไม่เกินกี่บาท (ใช้ค่าที่มากกว่า)
  amountTol: 1, // ยอดเงินคลาดเคลื่อนจากการปัดเศษได้กี่บาท
  vatRate: 7,
};

export const STATUS = {
  match: { label: "ตรง", level: "good" },
  minor: { label: "ต่างเล็กน้อย", level: "warning" },
  mismatch: { label: "ไม่ตรง", level: "critical" },
};

const MIN_LINE_SCORE = 0.45;
const r2 = (x) => Math.round(x * 100) / 100;
const baht = (x) => Number(x).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (x) => Number(x).toLocaleString("th-TH", { maximumFractionDigits: 2 });
const normNo = (s) => String(s ?? "").toUpperCase().replace(/[\s\-_/.]/g, "");
/** "2026-10-28" -> "28/10/2569" (พ.ศ. แบบที่ใช้บนเอกสาร) */
export const thaiDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? ""); return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : String(iso ?? ""); };
const num = (x) => (typeof x === "number" ? x : x == null || x === "" ? null : Number(String(x).replace(/,/g, "")));

// ---------- ความคล้ายของชื่อสินค้า (ผู้ขายเขียนชื่อไม่เหมือน PO) ----------
const normText = (s) => String(s ?? "").toLowerCase()
  .replace(/นิ้ว|"/g, "in").replace(/ตร\.?\s*มม\.?|sq\.?\s*mm\.?/g, "mm2").replace(/มม\.?|มิลลิเมตร/g, "mm")
  .replace(/ลิตร/g, "l").replace(/มล\.?/g, "ml").replace(/เมตร|ม\./g, "m").replace(/แกรม/g, "g")
  .replace(/[\s()[\]/,.\-:;'*+]+/g, "");
function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i++) { const b = s.slice(i, i + 2); out.set(b, (out.get(b) || 0) + 1); }
  return out;
}
/** Dice coefficient ของ bigram ตัวอักษร: 0 = ไม่เหมือนเลย, 1 = เหมือนกัน */
export function similarity(a, b) {
  const x = bigrams(normText(a)), y = bigrams(normText(b));
  let inter = 0, nx = 0, ny = 0;
  for (const v of x.values()) nx += v;
  for (const v of y.values()) ny += v;
  for (const [k, v] of x) inter += Math.min(v, y.get(k) || 0);
  return nx + ny ? (2 * inter) / (nx + ny) : 0;
}
function lineScore(inv, po) {
  if (inv.code && normNo(inv.code) === normNo(po.code)) return 1;
  let s = similarity(inv.description, po.name);
  if (inv.unit && inv.unit === po.unit) s += 0.2;
  const p = num(inv.unitPrice);
  if (p && Math.abs(p - po.price) / po.price <= 0.1) s += 0.3;
  return s;
}
/** จับคู่รายการบนใบแจ้งหนี้กับรายการใน PO: เลือกคู่ที่คะแนนสูงสุดก่อน แต่ละรายการใช้ได้ครั้งเดียว */
function pairLines(invLines, poLines) {
  const cand = [];
  invLines.forEach((l, i) => poLines.forEach((p, j) => cand.push({ i, j, s: lineScore(l, p) })));
  cand.sort((a, b) => b.s - a.s);
  const byInv = new Map(), usedPo = new Set();
  for (const c of cand) {
    if (c.s < MIN_LINE_SCORE || byInv.has(c.i) || usedPo.has(c.j)) continue;
    byInv.set(c.i, c); usedPo.add(c.j);
  }
  return byInv;
}

// ---------- ตรวจ ----------
/**
 * @param {object} ex ข้อมูลที่อ่านจากใบแจ้งหนี้ { vendorName, vendorTaxId, invoiceNo, date, poNo, lines:[{code?, description, unit, qty, unitPrice, amount}], subtotal, vat, total }
 * @param {object} master { vendors, pos, receipts, history }
 * @param {object} rules DEFAULT_RULES
 * @param {object[]} approved ใบแจ้งหนี้ที่อนุมัติแล้ว (รวม history) { vendor, invoiceNo, po, date, lines:[{code, qty}] }
 */
export function matchInvoice(ex, master, rules = DEFAULT_RULES, approved = master.history || []) {
  const checks = [];
  const add = (level, code, title, detail = "", field = null) => checks.push({ level, code, title, detail, field });
  const lines = (ex.lines || []).map((l) => ({ ...l, qty: num(l.qty), unitPrice: num(l.unitPrice), amount: num(l.amount) }));
  const subtotal = num(ex.subtotal), vat = num(ex.vat), total = num(ex.total);

  // 1) ข้อมูลที่อ่านได้ครบและคำนวณถูกไหม
  for (const [field, name] of [["invoiceNo", "เลขที่ใบแจ้งหนี้"], ["vendorTaxId", "เลขผู้เสียภาษีผู้ขาย"], ["poNo", "เลขที่ PO"], ["total", "ยอดรวมสุทธิ"]]) {
    if (ex[field] == null || ex[field] === "") add("error", "missing", `อ่านไม่พบ${name}`, "ตรวจกับเอกสารแล้วกรอกเอง", field);
  }
  if (!lines.length) add("error", "missing", "อ่านไม่พบรายการสินค้า", "", "lines");
  const taxOk = isValidTaxId(ex.vendorTaxId);
  if (ex.vendorTaxId && !taxOk) {
    add("warn", "taxid_checksum", "เลขผู้เสียภาษีไม่ผ่านการตรวจสอบหลักสุดท้าย", `อ่านได้ ${formatTaxId(ex.vendorTaxId)} อาจอ่านผิด ตรวจกับเอกสาร`, "vendorTaxId");
  }
  lines.forEach((l, i) => {
    if (l.qty != null && l.unitPrice != null && l.amount != null && Math.abs(r2(l.qty * l.unitPrice) - l.amount) > rules.amountTol) {
      add("error", "line_amount", `รายการที่ ${i + 1} คำนวณยอดไม่ตรง`, `${qtyText(l.qty)} × ${baht(l.unitPrice)} = ${baht(r2(l.qty * l.unitPrice))} แต่ระบุ ${baht(l.amount)}`, `lines.${i}.amount`);
    }
  });
  const sumLines = r2(lines.reduce((s, l) => s + (l.amount ?? 0), 0));
  if (subtotal != null && Math.abs(sumLines - subtotal) > rules.amountTol) {
    add("error", "subtotal", "ยอดรวมก่อน VAT ไม่เท่ากับผลรวมรายการ", `ผลรวมรายการ ${baht(sumLines)} แต่ระบุ ${baht(subtotal)}`, "subtotal");
  }
  const base = subtotal ?? sumLines;
  const expectedVat = r2((base * rules.vatRate) / 100);
  if (vat != null && Math.abs(vat - expectedVat) > rules.amountTol) {
    add("error", "vat", `VAT ${rules.vatRate}% ไม่ถูกต้อง`, `ควรเป็น ${baht(expectedVat)} แต่ระบุ ${baht(vat)} (ต่าง ${baht(r2(vat - expectedVat))})`, "vat");
  }
  if (total != null && vat != null && Math.abs(r2(base + vat) - total) > rules.amountTol) {
    add("error", "total", "ยอดรวมสุทธิไม่เท่ากับยอดก่อน VAT + VAT", `${baht(base)} + ${baht(vat)} = ${baht(r2(base + vat))} แต่ระบุ ${baht(total)}`, "total");
  }

  // 2) PO และผู้ขาย
  const po = master.pos.find((p) => normNo(p.no) === normNo(ex.poNo)) || null;
  if (ex.poNo && !po) add("error", "po_not_found", `ไม่พบ ${ex.poNo} ในระบบ`, "ติดต่อผู้ขายขอเลข PO ที่ถูกต้อง หรือให้ฝ่ายจัดซื้อตรวจสอบ", "poNo");
  const vendorById = (id) => master.vendors.find((v) => v.id === id);
  const byTax = taxOk ? master.vendors.find((v) => digitsOnly(v.taxId) === digitsOnly(ex.vendorTaxId)) : null;
  const byName = master.vendors.map((v) => ({ v, s: similarity(v.name, ex.vendorName) })).sort((a, b) => b.s - a.s)[0];
  const nameVendor = byName && byName.s >= 0.6 ? byName.v : null;
  let vendor = null;
  if (taxOk && !byTax) {
    add("error", "taxid_unknown", "เลขผู้เสียภาษีไม่มีในทะเบียนผู้ขาย", `${formatTaxId(ex.vendorTaxId)} (${ex.vendorName || "ไม่ทราบชื่อ"})`, "vendorTaxId");
  } else if (byTax && nameVendor && byTax.id !== nameVendor.id) {
    add("error", "taxid_mismatch", "เลขผู้เสียภาษีไม่ตรงกับชื่อผู้ขาย", `เลข ${formatTaxId(ex.vendorTaxId)} เป็นของ ${byTax.name} แต่หัวเอกสารเป็น ${nameVendor.name}`, "vendorTaxId");
    vendor = nameVendor;
  } else {
    vendor = byTax || nameVendor;
  }
  if (po && vendor && po.vendor !== vendor.id) {
    add("error", "vendor_po", "ผู้ขายไม่ตรงกับ PO", `${po.no} สั่งจาก ${vendorById(po.vendor)?.name} แต่ใบแจ้งหนี้มาจาก ${vendor.name}`, "vendorName");
  }
  vendor ||= po ? vendorById(po.vendor) : null;
  if (po && ex.date && ex.date < po.date) add("warn", "date", "วันที่ใบแจ้งหนี้อยู่ก่อนวันที่ PO", `ใบแจ้งหนี้ ${thaiDate(ex.date)} · PO ${thaiDate(po.date)}`, "date");

  // 3) ใบซ้ำ
  const dup = vendor && approved.find((a) => a.vendor === vendor.id && normNo(a.invoiceNo) === normNo(ex.invoiceNo));
  if (dup) add("error", "duplicate", "ใบแจ้งหนี้ซ้ำ", `เลขที่ ${ex.invoiceNo} ของผู้ขายนี้อนุมัติไปแล้วเมื่อ ${thaiDate(dup.date)}`, "invoiceNo");

  // 4) ทีละรายการ: เทียบราคากับ PO และจำนวนกับที่รับเข้าจริง
  const receivedOf = (code) => master.receipts.filter((g) => po && g.po === po.no).flatMap((g) => g.lines).filter((l) => l.code === code).reduce((s, l) => s + l.qty, 0);
  const billedOf = (code) => approved.filter((a) => po && a.po === po.no).flatMap((a) => a.lines).filter((l) => l.code === code).reduce((s, l) => s + l.qty, 0);
  const pairs = po ? pairLines(lines, po.lines) : new Map();
  const lineResults = lines.map((l, i) => {
    const pair = pairs.get(i);
    const out = { index: i, invoice: l, po: null, received: null, billedBefore: null, available: null, priceDiff: null, priceDiffPct: null, issues: [] };
    if (!po) return out;
    if (!pair) {
      add("error", "line_not_in_po", `รายการ "${l.description}" ไม่มีใน PO`, `${po.no} ไม่มีรายการที่ใกล้เคียง`, `lines.${i}`);
      out.issues.push("ไม่มีใน PO");
      return out;
    }
    const p = po.lines[pair.j];
    const received = receivedOf(p.code), billed = billedOf(p.code), available = received - billed;
    Object.assign(out, { po: p, received, billedBefore: billed, available, score: Math.round(pair.s * 100) / 100 });
    if (l.unit && p.unit && l.unit !== p.unit) {
      add("warn", "unit", `หน่วยไม่ตรง: ${p.name}`, `PO เป็น ${p.unit} ใบแจ้งหนี้เป็น ${l.unit}`, `lines.${i}.unit`);
      out.issues.push("หน่วยไม่ตรง");
    }
    if (l.qty != null) {
      if (!received) {
        add("error", "no_receipt", `ยังไม่ได้รับ ${p.name}`, `ไม่มีใบรับสินค้าของรายการนี้ใน ${po.no}`, `lines.${i}.qty`);
        out.issues.push("ยังไม่ได้รับของ");
      } else if (l.qty > available) {
        const already = billed ? ` (วางบิลไปแล้ว ${qtyText(billed)})` : "";
        add("error", "qty_over", `วางบิลเกินจำนวนที่รับจริง: ${p.name}`, `วางบิล ${qtyText(l.qty)} ${p.unit} แต่รับเข้าแล้ว ${qtyText(received)}${already} เกิน ${qtyText(l.qty - Math.max(available, 0))} ${p.unit} (${baht(r2((l.qty - Math.max(available, 0)) * (l.unitPrice ?? p.price)))} บาท)`, `lines.${i}.qty`);
        out.issues.push("จำนวนเกิน");
      }
    }
    if (l.unitPrice != null) {
      const d = r2(l.unitPrice - p.price);
      out.priceDiff = d;
      out.priceDiffPct = r2((d / p.price) * 100);
      const tol = Math.max((p.price * rules.priceTolPct) / 100, rules.priceTolAbs);
      if (Math.abs(d) >= 0.01) {
        const diffText = `${baht(l.unitPrice)} เทียบ PO ${baht(p.price)} (${d > 0 ? "+" : ""}${baht(d)} บาท, ${d > 0 ? "+" : ""}${out.priceDiffPct}%)`;
        const extra = l.qty ? ` รวม${d > 0 ? "เกิน" : "ต่ำกว่า"} ${baht(Math.abs(r2(d * l.qty)))} บาท` : "";
        if (Math.abs(d) <= tol) {
          add("warn", "price_within", `ราคาต่างจาก PO เล็กน้อย: ${p.name}`, `${diffText} อยู่ในเกณฑ์ ±${rules.priceTolPct}%${extra}`, `lines.${i}.unitPrice`);
          out.issues.push("ราคาต่างเล็กน้อย");
        } else if (d > 0) {
          add("error", "price_over", `ราคาสูงกว่า PO: ${p.name}`, `${diffText}${extra}`, `lines.${i}.unitPrice`);
          out.issues.push("ราคาสูงกว่า PO");
        } else {
          add("info", "price_under", `ราคาต่ำกว่า PO: ${p.name}`, diffText, `lines.${i}.unitPrice`);
          out.issues.push("ราคาต่ำกว่า PO");
        }
      }
    }
    return out;
  });

  // 5) PO ที่ยังรับของไม่ครบ (ข้อมูลประกอบ ไม่ใช่ปัญหา)
  if (po) {
    for (const p of po.lines) {
      const rest = p.qty - receivedOf(p.code);
      if (rest > 0) add("info", "po_open", `${po.no} ยังค้างรับ ${p.name} ${qtyText(rest)} ${p.unit}`, `สั่ง ${qtyText(p.qty)} รับแล้ว ${qtyText(p.qty - rest)}`, null);
    }
  }

  const status = checks.some((c) => c.level === "error") ? "mismatch" : checks.some((c) => c.level === "warn") ? "minor" : "match";
  const order = { error: 0, warn: 1, info: 2 };
  checks.sort((a, b) => order[a.level] - order[b.level]);
  return {
    status, checks, lines: lineResults,
    vendor: vendor ? { id: vendor.id, name: vendor.name } : null,
    po: po ? { no: po.no, date: po.date } : null,
    totals: { subtotal, vat, total, sumLines, expectedVat },
  };
}

/** ใบที่อนุมัติแล้วในรูปที่ใช้ตรวจใบซ้ำและจำนวนที่วางบิลไปแล้ว */
export function toApproved(ex, result) {
  return {
    vendor: result.vendor?.id ?? null, invoiceNo: ex.invoiceNo, po: result.po?.no ?? null, date: ex.date, total: num(ex.total),
    lines: result.lines.filter((l) => l.po).map((l) => ({ code: l.po.code, qty: l.invoice.qty })),
  };
}

/** สรุปคิว: จำนวนตามสถานะ และยอดเงินที่ต้องพักไว้ */
export function summarize(items) {
  const count = { match: 0, minor: 0, mismatch: 0 };
  let held = 0, total = 0;
  for (const it of items) {
    count[it.result.status]++;
    const t = num(it.extracted.total) || 0;
    total += t;
    if (it.result.status === "mismatch") held += t;
  }
  return { n: items.length, count, total: r2(total), held: r2(held) };
}
