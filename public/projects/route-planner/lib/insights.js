// รายงานและคำตอบของผู้ช่วยถามข้อมูล (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์ Node และ MCP server)
// เบราว์เซอร์คำนวณเส้นทางแล้วย่อเป็น "snapshot" (routeSnapshot) ตัวเลขทุกตัวในรายงาน แชทออฟไลน์ และ MCP server มาจาก snapshot เดียวกัน
// snapshot ไม่มีเบอร์โทร ผู้ติดต่อ ที่อยู่ พิกัด และชื่อคนขับ: โหมด AI ส่งเฉพาะข้อมูลนี้ไป
import { WINDOWS, PRODUCTS } from "./catalog.js";
import { hhmm } from "./geo.js";
import { planView, orderRows, simOn, brokenOf, isStale } from "./workflow.js";

export const SNAPSHOT_LIMITS = { vehicles: 20, orders: 300, items: 20 };
export const FIT_NAMES = { ontime: "ตรงเวลา", early: "ถึงก่อน ต้องรอ", late: "สาย", failed: "ส่งไม่สำเร็จ", unassigned: "ยังไม่ได้ลงรถ", cancelled: "ยกเลิก", none: "ยังไม่ได้จัด" };
export const LIVE_NAMES = { delivered: "ส่งแล้ว", failed: "ไม่สำเร็จ", at: "ถึงแล้ว", driving: "กำลังไป", upcoming: "ยังไม่ถึง" };
const WINDOW_NAMES = { ...Object.fromEntries(Object.entries(WINDOWS).map(([k, w]) => [k, w.name])), custom: "กำหนดเอง" };

const r1 = (x) => Math.round(x * 10) / 10;
const r0 = (x) => Math.round(x);
const hh = (m) => (m == null ? null : hhmm(Math.round(m)));

// ---------- 1) ย่อข้อมูลบนหน้าเว็บเป็น snapshot (เบราว์เซอร์เรียก) ----------
/** ข้อมูลที่ใช้ทำรายงาน/ตอบคำถาม: ตัวเลขคำนวณจากแผนปัจจุบัน (รวมที่ลากจัดเองและเหตุการณ์ระหว่างวัน) */
export function routeSnapshot(state) {
  const view = planView(state);
  const rows = orderRows(state, view);
  const broken = brokenOf(state);
  const vehicles = state.vehicles.map((v) => {
    const r = view?.routes.find((x) => x.vehicle === v.id);
    const base = { id: v.id, name: v.name, type: v.type, active: v.active, broken: broken.includes(v.id), capacityKg: v.capacityKg, start: v.start, end: v.end, costPerKm: v.costPerKm, wagePerHour: v.wagePerHour };
    if (!r?.stops.length) return { ...base, stops: 0, km: 0, cost: 0, fuel: 0, wage: 0, load: 0, util: 0, departAt: null, returnAt: null, overtime: 0, lateStops: 0, failedStops: 0, waitMin: 0, delayMin: 0 };
    const cost = r0(r.cost), fuel = Math.min(cost, r0(r.km * v.costPerKm));
    return {
      ...base, stops: r.stops.length, km: r1(r.km), cost, fuel, wage: cost - fuel, load: r1(r.load), util: r0(r.util * 100),
      departAt: r0(r.departAt), returnAt: r0(r.returnAt), overtime: r0(r.overtime), lateStops: r.lateStops, failedStops: r.failedStops, waitMin: r0(r.waitMin), delayMin: r0(r.delayMin),
    };
  });
  const orders = rows.map((r) => ({
    id: r.order.id, shop: r.customer?.name ?? "", district: r.customer?.district ?? "", kg: r1(r.order.kg),
    items: r.order.items.map((i) => ({ product: i.product, qty: i.qty })), window: r.order.window, open: r.order.open, close: r.order.close,
    status: r.order.status, pinned: r.order.vehicle ?? null, source: r.order.source ?? "sample",
    vehicle: r.stop?.vehicle ?? null, seq: r.stop?.seq ?? null, eta: r.stop ? r0(r.stop.arrive) : null, planned: r.stop ? r0(r.stop.planned) : null,
    late: r.stop ? r0(r.stop.late) : 0, wait: r.stop ? r0(r.stop.wait) : 0, fit: r.fit, live: r.live ?? null, reason: r.reason ?? null,
  }));
  const t = view?.totals;
  return {
    date: state.date, now: simOn(state) ? r0(state.sim.now) : null, planned: !!view, stale: isStale(state),
    vehicles, orders,
    totals: t ? { stops: t.stops, km: r1(t.km), cost: r0(t.cost), lateStops: t.lateStops, failedStops: t.failedStops, overtime: r0(t.overtime), onTimePct: t.onTimePct, vehiclesUsed: t.vehiclesUsed } : null,
    baseline: view?.baseline ? { km: r1(view.baseline.km), cost: r0(view.baseline.cost), lateStops: view.baseline.lateStops } : null,
  };
}

// ---------- 2) ตรวจ snapshot ที่ส่งมาจากเบราว์เซอร์ (backend/MCP server เรียก) ----------
const str = (x, max) => (x == null ? "" : String(x).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max));
const int = (x, lo, hi, d = null) => (Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : d);
const dec = (x, lo, hi, d = 0) => (Number.isFinite(x) && x >= lo && x <= hi ? r1(x) : d);
const list = (raw, max, name) => {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error(`${name} ต้องเป็น array`);
  if (raw.length > max) throw new Error(`${name} ส่งได้ไม่เกิน ${max} รายการ`);
  return raw.filter((x) => x && typeof x === "object");
};
const pick = (obj, x, d) => (typeof x === "string" && Object.hasOwn(obj, x) ? x : d);

/** รับเฉพาะช่องที่รู้จัก ตัดความยาว จำกัดจำนวน (ชื่อคนขับ เบอร์โทร ที่อยู่ พิกัด ถ้าส่งมาก็ถูกทิ้ง) */
export function sanitizeSnapshot(raw) {
  if (!raw || typeof raw !== "object") throw new Error("ไม่มีข้อมูลแผนการส่งของ");
  const vehicles = list(raw.vehicles, SNAPSHOT_LIMITS.vehicles, "vehicles").filter((v) => /^V\d{1,2}$/.test(v.id)).map((v) => ({
    id: v.id, name: str(v.name, 30) || v.id, type: str(v.type, 30), active: v.active === true, broken: v.broken === true,
    capacityKg: int(v.capacityKg, 0, 20000, 0), start: int(v.start, 0, 1440, 0), end: int(v.end, 0, 1440, 0),
    costPerKm: dec(v.costPerKm, 0, 100), wagePerHour: dec(v.wagePerHour, 0, 2000),
    stops: int(v.stops, 0, 300, 0), km: dec(v.km, 0, 5000), cost: int(v.cost, 0, 1e6, 0), fuel: int(v.fuel, 0, 1e6, 0), wage: int(v.wage, 0, 1e6, 0),
    load: dec(v.load, 0, 1e5), util: int(v.util, 0, 1000, 0), departAt: int(v.departAt, 0, 2880), returnAt: int(v.returnAt, 0, 2880),
    overtime: int(v.overtime, 0, 2880, 0), lateStops: int(v.lateStops, 0, 300, 0), failedStops: int(v.failedStops, 0, 300, 0),
    waitMin: int(v.waitMin, 0, 2880, 0), delayMin: int(v.delayMin, 0, 2880, 0),
  }));
  if (!vehicles.length) throw new Error("ไม่มีข้อมูลรถ");
  const ids = new Set(vehicles.map((v) => v.id));
  const veh = (x) => (ids.has(x) ? x : null);
  const orders = list(raw.orders, SNAPSHOT_LIMITS.orders, "orders").filter((o) => /^SO-\d{4}$/.test(o.id)).map((o) => ({
    id: o.id, shop: str(o.shop, 60), district: str(o.district, 30), kg: dec(o.kg, 0, 1e5),
    items: list(o.items, SNAPSHOT_LIMITS.items, "items").filter((i) => Object.hasOwn(PRODUCTS, i.product)).map((i) => ({ product: i.product, qty: int(i.qty, 1, 9999, 1) })),
    window: pick(WINDOW_NAMES, o.window, "custom"), open: int(o.open, 0, 1440, 0), close: int(o.close, 0, 1440, 0),
    status: o.status === "cancelled" ? "cancelled" : "planned", pinned: veh(o.pinned), source: ["sample", "manual", "csv", "chat"].includes(o.source) ? o.source : "manual",
    vehicle: veh(o.vehicle), seq: int(o.seq, 1, 300), eta: int(o.eta, 0, 2880), planned: int(o.planned, 0, 2880),
    late: int(o.late, 0, 2880, 0), wait: int(o.wait, 0, 2880, 0), fit: pick(FIT_NAMES, o.fit, "none"), live: pick(LIVE_NAMES, o.live, null), reason: str(o.reason, 80) || null,
  }));
  const t = raw.totals && typeof raw.totals === "object" ? raw.totals : null;
  const b = raw.baseline && typeof raw.baseline === "object" ? raw.baseline : null;
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : "", now: int(raw.now, 0, 1440), planned: raw.planned === true, stale: raw.stale === true,
    vehicles, orders,
    totals: t ? { stops: int(t.stops, 0, 300, 0), km: dec(t.km, 0, 1e5), cost: int(t.cost, 0, 1e7, 0), lateStops: int(t.lateStops, 0, 300, 0), failedStops: int(t.failedStops, 0, 300, 0), overtime: int(t.overtime, 0, 1e5, 0), onTimePct: dec(t.onTimePct, 0, 100, null), vehiclesUsed: int(t.vehiclesUsed, 0, 20, 0) } : null,
    baseline: b ? { km: dec(b.km, 0, 1e5), cost: int(b.cost, 0, 1e7, 0), lateStops: int(b.lateStops, 0, 300, 0) } : null,
  };
}

// ---------- 3) สรุปตัวเลข ----------
const vName = (s, id) => s.vehicles.find((v) => v.id === id)?.name ?? id ?? "–";
const itemsText = (items) => items.map((i) => `${PRODUCTS[i.product]?.name ?? i.product} ${i.qty} ${PRODUCTS[i.product]?.unit ?? ""}`.trim()).join(", ");
const windowText = (o) => `${WINDOW_NAMES[o.window] ?? "กำหนดเอง"} ${hh(o.open)}–${hh(o.close)}`;
const countFit = (orders, fit) => orders.filter((o) => o.fit === fit).length;

/** เทียบกับจัดตามลำดับออเดอร์ได้เมื่อแผนตรงกับข้อมูลล่าสุดและทุกออเดอร์ลงรถแล้ว */
export const comparable = (s) => !!s.baseline && !!s.totals && !s.stale && !countFit(s.orders, "unassigned");

/** ภาพรวมของวัน */
export function overview(s) {
  const live = s.orders.filter((o) => o.status === "planned");
  const used = s.vehicles.filter((v) => v.stops);
  const cost = used.reduce((a, v) => a + v.cost, 0), fuel = used.reduce((a, v) => a + v.fuel, 0);
  const cap = used.reduce((a, v) => a + v.capacityKg, 0), load = used.reduce((a, v) => a + v.load, 0);
  const t = s.totals, b = s.baseline;
  const out = {
    date: s.date, sim_time: hh(s.now), planned: s.planned, needs_reoptimize: s.stale,
    orders: live.length, cancelled: countFit(s.orders, "cancelled"), total_kg: r0(live.reduce((a, o) => a + o.kg, 0)),
    vehicles_used: used.length, vehicles_total: s.vehicles.length, vehicles_off: s.vehicles.filter((v) => !v.active).map((v) => v.name), vehicles_broken: s.vehicles.filter((v) => v.broken).map((v) => v.name),
    km: t?.km ?? 0, cost, fuel_cost: fuel, wage_cost: cost - fuel, load_pct: cap ? r0((load / cap) * 100) : 0,
    on_time_pct: t?.onTimePct ?? null, late: countFit(s.orders, "late"), early_wait: countFit(s.orders, "early"), failed: countFit(s.orders, "failed"), unassigned: countFit(s.orders, "unassigned"),
    overtime_min: t?.overtime ?? 0,
  };
  if (b && t && comparable(s)) out.vs_in_order = { km_saved: r1(b.km - t.km), km_saved_pct: b.km ? r1(((b.km - t.km) / b.km) * 100) : 0, cost_saved: b.cost - cost, late_before: b.lateStops, note: "เทียบกับจัดตามลำดับเลขที่ออเดอร์ลงรถคันแรกจนเต็ม (แบบไม่มีระบบช่วย)" };
  if (s.now != null) out.delivered = s.orders.filter((o) => o.live === "delivered").length;
  return out;
}

/** สรุปรายคัน (ตาราง) */
export function vehicleRows(s) {
  return s.vehicles.map((v) => ({
    id: v.id, name: v.name, type: v.type, status: v.broken ? "แจ้งเสีย" : v.active ? "ใช้งาน" : "ปิดใช้งาน",
    stops: v.stops, km: v.km, load_kg: v.load, capacity_kg: v.capacityKg, load_pct: v.util,
    depart: hh(v.departAt), return: hh(v.returnAt), shift_end: hh(v.end), overtime_min: v.overtime,
    late: v.lateStops, failed: v.failedStops, wait_min: v.waitMin, delay_min: v.delayMin,
    fuel_cost: v.fuel, wage_cost: v.wage, cost: v.cost, cost_per_stop: v.stops ? r0(v.cost / v.stops) : null,
  }));
}

/** แถวออเดอร์แบบอ่านง่าย */
export function orderRow(s, o) {
  return {
    id: o.id, shop: o.shop, district: o.district, kg: o.kg, window: windowText(o), status: FIT_NAMES[o.fit],
    vehicle: o.vehicle ? vName(s, o.vehicle) : null, seq: o.seq, eta: hh(o.eta),
    ...(o.late ? { late_min: o.late } : {}), ...(o.fit === "early" ? { wait_min: o.wait } : {}),
    ...(o.live ? { live: LIVE_NAMES[o.live] } : {}), ...(o.reason ? { reason: o.reason } : {}), ...(o.pinned ? { pinned: vName(s, o.pinned) } : {}),
  };
}

/** ค้นออเดอร์ตามเงื่อนไข (เรียง: รถ → ลำดับ แล้วที่ยังไม่ได้จัด) */
export function findOrders(s, { fit, vehicle, district, window, text } = {}) {
  const q = String(text ?? "").trim().toLowerCase();
  const veh = vehicle ? s.vehicles.find((v) => v.id === String(vehicle).toUpperCase() || v.name.replace(/\s+/g, "") === String(vehicle).replace(/\s+/g, ""))?.id ?? "?" : null;
  return s.orders.filter((o) =>
    (!fit || (fit === "problem" ? ["late", "failed", "unassigned"].includes(o.fit) : o.fit === fit))
    && (!veh || o.vehicle === veh)
    && (!district || o.district.includes(district))
    && (!window || o.window === window)
    && (!q || `${o.id} ${o.shop} ${o.district} ${itemsText(o.items)}`.toLowerCase().includes(q)),
  ).sort((a, b) => (a.vehicle ?? "~").localeCompare(b.vehicle ?? "~") || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id));
}

/** รายละเอียดออเดอร์เดียว */
export function orderDetail(s, id) {
  const o = s.orders.find((x) => x.id === id);
  if (!o) return null;
  const v = s.vehicles.find((x) => x.id === o.vehicle);
  return {
    ...orderRow(s, o), items: itemsText(o.items), planned_eta: o.planned !== o.eta ? hh(o.planned) : undefined,
    stops_on_vehicle: v?.stops ?? null, vehicle_return: v ? hh(v.returnAt) : null,
  };
}

/** จุดที่มีปัญหา: สาย ส่งไม่สำเร็จ ยังไม่ได้ลงรถ (และถึงก่อนนานเกิน 30 นาที) */
export function problems(s) {
  const pick = (fit) => findOrders(s, { fit }).map((o) => orderRow(s, o));
  return {
    late: pick("late").sort((a, b) => (b.late_min ?? 0) - (a.late_min ?? 0)),
    failed: pick("failed"),
    unassigned: pick("unassigned"),
    long_wait: findOrders(s, { fit: "early" }).filter((o) => o.wait >= 30).map((o) => orderRow(s, o)).sort((a, b) => b.wait_min - a.wait_min),
  };
}

// ---------- 4) ข้อมูลกราฟ: คืน { labels, series:[{name, values}], metric_label } ----------
const used = (s) => s.vehicles.filter((v) => v.stops);
export const CHART_SOURCES = {
  vehicle_cost: "ต้นทุนรายคัน แยกค่าน้ำมัน+สึกหรอ กับค่าแรง (บาท, 2 series) ใช้ stacked_bar",
  vehicle_km: "ระยะทางรายคัน (กม.) ใช้ bar",
  vehicle_load: "น้ำหนักบรรทุกเทียบความจุรายคัน (%) ใช้ bar",
  vehicle_stops: "จำนวนจุดส่งรายคัน แยกตรงเวลา/ถึงก่อน/สาย/ไม่สำเร็จ (จุด) ใช้ stacked_bar",
  status: "จำนวนออเดอร์แยกตามสถานะ (ไม่นับที่ยกเลิก) ใช้ doughnut หรือ bar",
  window: "ออเดอร์แยกตามช่วงรับของ และตรงเวลา/สาย (จุด) ใช้ stacked_bar",
  district: "จำนวนออเดอร์แยกตามย่าน 10 อันดับ ใช้ horizontal_bar",
  savings: "เทียบระยะทางของแผนนี้กับจัดตามลำดับออเดอร์ (กม.) ใช้ bar",
};
export function chartData(s, source) {
  const u = used(s);
  const names = u.map((v) => v.name);
  const live = s.orders.filter((o) => o.status === "planned");
  switch (source) {
    case "vehicle_cost":
      return { labels: names, series: [{ name: "ค่าน้ำมัน+สึกหรอ", values: u.map((v) => v.fuel) }, { name: "ค่าแรงคนขับ", values: u.map((v) => v.wage) }], metric_label: "ต้นทุน (บาท)" };
    case "vehicle_km":
      return { labels: names, series: [{ name: "ระยะทาง", values: u.map((v) => v.km) }], metric_label: "ระยะทาง (กม.)" };
    case "vehicle_load":
      return { labels: names, series: [{ name: "บรรทุก", values: u.map((v) => v.util) }], metric_label: "บรรทุก (% ของความจุ)" };
    case "vehicle_stops": {
      const by = (fit) => u.map((v) => live.filter((o) => o.vehicle === v.id && o.fit === fit).length);
      const series = [["ontime", "ตรงเวลา"], ["early", "ถึงก่อน ต้องรอ"], ["late", "สาย"], ["failed", "ส่งไม่สำเร็จ"]]
        .map(([k, name]) => ({ name, values: by(k) })).filter((x, i) => i < 2 || x.values.some(Boolean));
      return { labels: names, series, metric_label: "จุดส่ง (จุด)" };
    }
    case "status": {
      const keys = ["ontime", "early", "late", "failed", "unassigned"].filter((k) => countFit(live, k));
      return { labels: keys.map((k) => FIT_NAMES[k]), series: [{ name: "ออเดอร์", values: keys.map((k) => countFit(live, k)) }], metric_label: "ออเดอร์ (รายการ)" };
    }
    case "window": {
      const keys = Object.keys(WINDOW_NAMES).filter((k) => live.some((o) => o.window === k));
      const n = (k, fits) => live.filter((o) => o.window === k && fits.includes(o.fit)).length;
      const series = [
        { name: "ตรงเวลา", values: keys.map((k) => n(k, ["ontime", "early"])) },
        { name: "สาย/ไม่สำเร็จ", values: keys.map((k) => n(k, ["late", "failed"])) },
        { name: "ยังไม่ได้ลงรถ", values: keys.map((k) => n(k, ["unassigned"])) },
      ].filter((x, i) => i < 2 || x.values.some(Boolean)); // อย่างน้อย 2 ชุด ใช้กับกราฟแท่งซ้อนได้เสมอ
      return { labels: keys.map((k) => WINDOW_NAMES[k]), series, metric_label: "ออเดอร์ (รายการ)" };
    }
    case "district": {
      const m = new Map();
      for (const o of live) m.set(o.district || "ไม่ระบุ", (m.get(o.district || "ไม่ระบุ") ?? 0) + 1);
      const top = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
      return { labels: top.map((x) => x[0]), series: [{ name: "ออเดอร์", values: top.map((x) => x[1]) }], metric_label: "ออเดอร์ (รายการ)" };
    }
    case "savings":
      if (!comparable(s)) return { labels: [], series: [{ name: "ระยะทาง", values: [] }], metric_label: "ระยะทาง (กม.)" };
      return { labels: ["จัดตามลำดับออเดอร์", "แผนนี้"], series: [{ name: "ระยะทาง", values: [s.baseline.km, s.totals.km] }], metric_label: "ระยะทาง (กม.)" };
    default:
      throw new Error(`ไม่รู้จักข้อมูลกราฟ ${source}`);
  }
}

/** ย่านที่มีในข้อมูล (ใช้จับชื่อย่านในคำถาม) */
export const districtsOf = (s) => [...new Set(s.orders.map((o) => o.district).filter(Boolean))];
export { WINDOW_NAMES, itemsText, windowText };
