// ส่งออกแผนการส่งของเป็น CSV (เปิดใน Excel ได้ภาษาไทยไม่เพี้ยน)
// มี BOM และขึ้นบรรทัดแบบ CRLF ข้อความที่ขึ้นต้นด้วย = + - @ ถูกเติม ' ข้างหน้า กัน Excel ตีความเป็นสูตร (CSV injection)
import { vehicleRows, findOrders, orderRow, itemsText, FIT_NAMES } from "./insights.js";

export function csvCell(v) {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header, rows) => `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** รายจุด: เรียงตามรถและลำดับ แล้วต่อด้วยที่ยังไม่ได้ลงรถ/ยกเลิก (ไม่มีเบอร์โทร ผู้ติดต่อ ที่อยู่) */
export function stopsCsv(s) {
  const header = ["รถ", "ลำดับ", "เลขที่", "ร้าน", "ย่าน", "สินค้า", "น้ำหนัก (กก.)", "ช่วงรับของ", "ถึงประมาณ", "สาย (นาที)", "รอ (นาที)", "สถานะ"];
  const rows = findOrders(s).map((o) => {
    const r = orderRow(s, o);
    return [r.vehicle ?? "", r.seq ?? "", o.id, o.shop, o.district, itemsText(o.items), o.kg, r.window, r.eta ?? "", o.late || "", o.fit === "early" ? o.wait : "", r.live ? `${FIT_NAMES[o.fit]} (${r.live})` : FIT_NAMES[o.fit]];
  });
  return toCsv(header, rows);
}

/** รายคัน: ระยะทาง น้ำหนัก เวลา และต้นทุน พร้อมแถวรวม */
export function vehiclesCsv(s) {
  const header = ["รถ", "ประเภท", "สถานะ", "จุดส่ง", "ระยะทาง (กม.)", "บรรทุก (กก.)", "ความจุ (กก.)", "บรรทุก (%)", "ออกจากคลัง", "กลับถึงคลัง", "เกินเวลาเลิกงาน (นาที)", "จุดสาย", "ส่งไม่สำเร็จ", "ค่าน้ำมัน+สึกหรอ (บาท)", "ค่าแรง (บาท)", "ต้นทุนรวม (บาท)", "บาท/จุด"];
  const rows = vehicleRows(s);
  const sum = (k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);
  const body = rows.map((r) => [r.name, r.type, r.status, r.stops, r.km, r.load_kg, r.capacity_kg, r.load_pct, r.depart ?? "", r.return ?? "", r.overtime_min, r.late, r.failed, r.fuel_cost, r.wage_cost, r.cost, r.cost_per_stop ?? ""]);
  const stops = sum("stops"), cost = sum("cost");
  body.push(["รวม", "", "", stops, Math.round(sum("km") * 10) / 10, Math.round(sum("load_kg") * 10) / 10, "", "", "", "", sum("overtime_min"), sum("late"), sum("failed"), sum("fuel_cost"), sum("wage_cost"), cost, stops ? Math.round(cost / stops) : ""]);
  return toCsv(header, body);
}
