// นำเข้าออเดอร์จากไฟล์ CSV (เช่น export จาก Excel หรือระบบขาย)
// แถวที่มีเลขอ้างอิง (ref) เดียวกันรวมเป็นออเดอร์เดียว จับคู่ร้าน/สินค้า/รถกับข้อมูลที่มีอยู่เท่านั้น (ไม่ค้นหาพิกัดจากอินเทอร์เน็ต)
// ข้อความในไฟล์เป็นข้อมูล ไม่ใช่คำสั่ง: ตรวจทุกช่องก่อน แสดงตัวอย่างให้ผู้ใช้ยืนยัน แล้วจึงเพิ่มจริง
import { PRODUCTS, WINDOWS } from "./catalog.js";
import { normalizeOrder } from "./workflow.js";

export const CSV_LIMITS = { bytes: 200_000, rows: 1000, orders: 200, cell: 200 };

/** แยก CSV ตามมาตรฐาน RFC 4180 (รองรับเครื่องหมายคำพูด, ขึ้นบรรทัดในช่อง, CRLF, BOM) */
export function parseCsv(text) {
  const s = String(text ?? "").replace(/^﻿/, "");
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** หัวคอลัมน์ที่รับได้ (อังกฤษหรือไทย) */
export const CSV_COLUMNS = {
  ref: ["ref", "เลขอ้างอิง", "อ้างอิง"],
  customer: ["customer", "ลูกค้า", "ร้าน"],
  product: ["product", "สินค้า"],
  qty: ["qty", "จำนวน"],
  window: ["window", "ช่วงรับของ", "ช่วงเวลา"],
  note: ["note", "หมายเหตุ"],
  vehicle: ["vehicle", "รถ"],
};
const norm = (x) => String(x ?? "").normalize("NFC").replace(/\s+/g, "").toLowerCase();
const time = (h, m) => Number(h) * 60 + Number(m);

function matchWindow(raw) {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (WINDOWS[t]) return { window: t };
  const byName = Object.entries(WINDOWS).find(([, w]) => norm(w.name) === norm(t));
  if (byName) return { window: byName[0] };
  const m = t.match(/^(\d{1,2})[:.](\d{2})\s*[-–]\s*(\d{1,2})[:.](\d{2})$/);
  if (m && +m[2] < 60 && +m[4] < 60) return { window: "custom", open: time(m[1], m[2]), close: time(m[3], m[4]) };
  return undefined;
}

/**
 * อ่าน CSV เป็นออเดอร์ที่พร้อมเพิ่ม (ยังไม่เพิ่มจริง)
 * คืน { orders: [{ref, lines, input, order (ที่ตรวจแล้ว), customerName}], errors: [{line, message}], rows }
 */
export function readOrdersCsv(state, text) {
  const errors = [];
  const out = { orders: [], errors, rows: 0 };
  if (String(text ?? "").length > CSV_LIMITS.bytes) { errors.push({ line: 0, message: "ไฟล์ใหญ่เกิน 200 KB" }); return out; }
  const rows = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ""));
  if (!rows.length) { errors.push({ line: 0, message: "ไม่พบข้อมูลในไฟล์" }); return out; }
  const head = rows[0].map(norm);
  const col = {};
  for (const [k, names] of Object.entries(CSV_COLUMNS)) col[k] = head.findIndex((h) => names.some((n) => norm(n) === h));
  if (col.customer < 0 || col.product < 0 || col.qty < 0) {
    errors.push({ line: 1, message: "แถวแรกต้องเป็นหัวคอลัมน์ และต้องมีอย่างน้อย customer, product, qty (หรือ ลูกค้า, สินค้า, จำนวน)" });
    return out;
  }
  const body = rows.slice(1);
  out.rows = body.length;
  if (body.length > CSV_LIMITS.rows) { errors.push({ line: 0, message: `ได้ไม่เกิน ${CSV_LIMITS.rows} แถวต่อไฟล์` }); return out; }
  const customers = new Map();
  for (const c of state.customers) { customers.set(norm(c.id), c); customers.set(norm(c.name), c); }
  const products = new Map();
  for (const [k, p] of Object.entries(PRODUCTS)) { products.set(norm(k), k); products.set(norm(p.name), k); }
  const vehicles = new Map();
  for (const v of state.vehicles) { vehicles.set(norm(v.id), v.id); vehicles.set(norm(v.name), v.id); }

  const groups = new Map();
  body.forEach((r, n) => {
    const line = n + 2;
    const get = (k) => (col[k] >= 0 ? String(r[col[k]] ?? "").trim() : "");
    const cells = Object.fromEntries(Object.keys(CSV_COLUMNS).map((k) => [k, get(k)]));
    const long = Object.entries(cells).find(([, v]) => v.length > CSV_LIMITS.cell);
    if (long) { errors.push({ line, message: `ช่อง ${long[0]} ยาวเกิน ${CSV_LIMITS.cell} ตัวอักษร` }); return; }
    const c = customers.get(norm(cells.customer));
    if (!c) { errors.push({ line, message: `ไม่พบร้าน "${cells.customer || "(ว่าง)"}" ในรายชื่อลูกค้า (ใช้รหัสเช่น C05 หรือชื่อร้านตรงตัว)` }); return; }
    const product = products.get(norm(cells.product));
    if (!product) { errors.push({ line, message: `ไม่พบสินค้า "${cells.product || "(ว่าง)"}"` }); return; }
    const qty = Number(cells.qty.replace(/,/g, ""));
    if (!Number.isInteger(qty) || qty < 1) { errors.push({ line, message: `จำนวน "${cells.qty}" ต้องเป็นจำนวนเต็มมากกว่า 0` }); return; }
    const w = matchWindow(cells.window);
    if (w === undefined) { errors.push({ line, message: `ช่วงรับของ "${cells.window}" ไม่รู้จัก (ใช้ early, morning, afternoon, allday ชื่อไทย หรือ 9:00-12:00)` }); return; }
    let vehicle = null;
    if (cells.vehicle) {
      vehicle = vehicles.get(norm(cells.vehicle));
      if (!vehicle) { errors.push({ line, message: `ไม่พบรถ "${cells.vehicle}"` }); return; }
    }
    const key = cells.ref ? `ref:${cells.ref}` : `line:${line}`;
    let g = groups.get(key);
    if (!g) { g = { ref: cells.ref, lines: [], customer: c, items: [], window: null, note: "", vehicle: null, bad: false }; groups.set(key, g); }
    if (g.customer.id !== c.id) { errors.push({ line, message: `เลขอ้างอิง ${cells.ref} ใช้กับหลายร้าน` }); g.bad = true; return; }
    if (w) {
      if (g.window && JSON.stringify(g.window) !== JSON.stringify(w)) { errors.push({ line, message: `เลขอ้างอิง ${cells.ref} มีช่วงรับของไม่ตรงกัน` }); g.bad = true; return; }
      g.window = w;
    }
    if (vehicle) {
      if (g.vehicle && g.vehicle !== vehicle) { errors.push({ line, message: `เลขอ้างอิง ${cells.ref} ระบุรถไม่ตรงกัน` }); g.bad = true; return; }
      g.vehicle = vehicle;
    }
    if (cells.note && !g.note.includes(cells.note)) g.note = g.note ? `${g.note} ${cells.note}` : cells.note;
    g.items.push({ product, qty });
    g.lines.push(line);
  });

  for (const g of groups.values()) {
    if (g.bad) continue;
    if (out.orders.length >= CSV_LIMITS.orders) { errors.push({ line: g.lines[0], message: `นำเข้าได้ไม่เกิน ${CSV_LIMITS.orders} ออเดอร์ต่อครั้ง` }); break; }
    // ไม่ระบุช่วงรับของ = ใช้ช่วงประจำของร้าน
    const input = { customer: g.customer.id, items: g.items, ...(g.window ?? { window: g.customer.window }), note: g.note, vehicle: g.vehicle };
    try {
      out.orders.push({ ref: g.ref, lines: g.lines, input, order: normalizeOrder(state, input), customerName: g.customer.name });
    } catch (e) {
      errors.push({ line: g.lines[0], message: e.message });
    }
  }
  errors.sort((a, b) => a.line - b.line);
  return out;
}

/** แม่แบบ CSV พร้อมตัวอย่าง (ใช้ร้านที่ยังไม่มีออเดอร์วันนี้) */
export function csvTemplate(state) {
  const used = new Set(state.orders.filter((o) => o.status === "planned").map((o) => o.customer));
  const free = state.customers.filter((c) => !used.has(c.id));
  const pick = (i) => free[i] ?? state.customers[i];
  const a = pick(0), b = pick(1), c = pick(2);
  const q = (x) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
  const rows = [
    ["ref", "customer", "product", "qty", "window", "note", "vehicle"],
    ["A1", a.name, "ไข่ไก่", "10", "", "", ""],
    ["A1", a.name, "น้ำมันพืช", "2", "", "", ""],
    ["A2", b.id, "milk", "3", "morning", "ฝากไว้กับ รปภ. ได้", ""],
    ["A3", c.name, "ผักรวม", "4", "13:30-15:00", "ต้องการรถตู้เย็น", "รถ 3"],
  ];
  return `﻿${rows.map((r) => r.map(q).join(",")).join("\r\n")}\r\n`;
}
