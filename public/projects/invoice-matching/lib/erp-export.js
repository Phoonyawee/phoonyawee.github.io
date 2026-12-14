// ส่งออก CSV สำหรับนำเข้า ERP (บันทึกตั้งหนี้ / AP voucher) และรายงานสถานะทั้งคิว
// - ตั้งหนี้: เฉพาะใบที่อนุมัติแล้ว หนึ่งแถวต่อหนึ่งรายการสินค้า กระจาย VAT ลงแต่ละรายการให้รวมแล้วเท่ากับ VAT บนใบพอดี
// - เปิดด้วย Excel ภาษาไทยได้ (UTF-8 + BOM) และกันสูตรอันตราย (CSV injection) ในช่องข้อความ
import { STATUS } from "./match.js";
import { STATES } from "./workflow.js";
import { problemsOf } from "./insights.js";

const r2 = (x) => Math.round(x * 100) / 100;

/** ช่องข้อความ: ใส่เครื่องหมายคำพูดเมื่อจำเป็น และกันค่าที่ขึ้นต้นด้วย = + - @ (Excel จะตีเป็นสูตร) */
export function csvCell(v) {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header, rows) => `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** กระจาย VAT ตามสัดส่วนยอดแต่ละรายการ เศษสตางค์ไปอยู่รายการสุดท้าย */
export function allocateVat(amounts, vat) {
  const base = amounts.reduce((s, a) => s + a, 0);
  if (!base || vat == null) return amounts.map(() => null);
  const out = amounts.map((a) => r2((a / base) * vat));
  out[out.length - 1] = r2(vat - out.slice(0, -1).reduce((s, x) => s + x, 0));
  return out;
}

export const ERP_HEADER = [
  "doc_type", "invoice_no", "invoice_date", "vendor_code", "vendor_tax_id", "vendor_name", "po_no", "line_no", "item_code",
  "description", "unit", "qty", "unit_price", "amount", "vat_rate", "vat_amount", "line_total", "invoice_total", "approved_at", "approval_note", "ref_id",
];

/** แถวตั้งหนี้ของใบที่อนุมัติแล้ว */
export function erpRows(items, rules) {
  const rows = [];
  for (const it of items.filter((i) => i.state === "approved")) {
    const ex = it.extracted, r = it.result;
    const approved = [...it.log].reverse().find((l) => l.action.startsWith("อนุมัติ"));
    const lines = r.lines.length ? r.lines : [{ invoice: { description: "", amount: ex.subtotal }, po: null }];
    const vats = allocateVat(lines.map((l) => Number(l.invoice.amount) || 0), ex.vat);
    lines.forEach((l, i) => {
      const amount = Number(l.invoice.amount) || 0;
      rows.push([
        "AP_INVOICE", ex.invoiceNo, ex.date, r.vendor?.id ?? "", ex.vendorTaxId, r.vendor?.name || ex.vendorName, r.po?.no ?? ex.poNo, i + 1, l.po?.code ?? "",
        l.invoice.description, l.invoice.unit ?? l.po?.unit ?? "", l.invoice.qty ?? null, l.invoice.unitPrice ?? null, r2(amount), rules.vatRate, vats[i],
        vats[i] == null ? null : r2(amount + vats[i]), ex.total, approved?.at ?? "", it.note || "", it.id,
      ]);
    });
  }
  return rows;
}

export const erpCsv = (items, rules) => toCsv(ERP_HEADER, erpRows(items, rules));

export const QUEUE_HEADER = ["ref_id", "invoice_no", "vendor", "po_no", "invoice_date", "total", "match_status", "work_status", "problems", "note"];
/** รายงานสถานะทั้งคิว (ใช้ตรวจสอบย้อนหลัง หรือส่งต่อให้ฝ่ายจัดซื้อ) */
export const queueCsv = (items) => toCsv(QUEUE_HEADER, items.map((it) => [
  it.id, it.extracted.invoiceNo, it.result.vendor?.name || it.extracted.vendorName, it.extracted.poNo, it.extracted.date,
  Number(it.extracted.total) || 0, STATUS[it.result.status].label, STATES[it.state], problemsOf(it).join(" / "), it.note || "",
]));
