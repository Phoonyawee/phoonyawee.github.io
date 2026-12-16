// สถานะทั้งหมดของ Route Planner และการกระทำ (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ Node)
import { DEPOT, VEHICLES, WINDOWS } from "./catalog.js";
import { DEFAULT_MODEL } from "./geo.js";
import { solve, baseline } from "./solver.js";
import { sampleCustomers, sampleOrders, SAMPLE_DATE } from "./sample-data.js";

export function sampleState() {
  const customers = sampleCustomers();
  return {
    version: 1, sample: true, date: SAMPLE_DATE,
    depot: structuredClone(DEPOT), vehicles: structuredClone(VEHICLES), model: structuredClone(DEFAULT_MODEL),
    customers, orders: sampleOrders(customers), plan: null,
  };
}

export const customerOf = (state, order) => state.customers.find((c) => c.id === order.customer);
export const activeVehicles = (state) => state.vehicles.filter((v) => v.active);

/** โจทย์ที่ส่งให้ตัวจัดเส้นทาง: รถที่ใช้งาน + ออเดอร์ที่ยังต้องส่ง */
export function problemOf(state) {
  const stops = state.orders.filter((o) => o.status === "planned").map((o) => {
    const c = customerOf(state, o);
    return { id: o.id, lat: c.lat, lng: c.lng, kg: o.kg, open: o.open, close: o.close, service: o.service };
  });
  // เฉพาะค่าที่มีผลต่อเส้นทาง (ชื่อรถ/คนขับเปลี่ยนได้โดยไม่ต้องจัดใหม่)
  const vehicles = activeVehicles(state).map(({ id, capacityKg, start, end, costPerKm, wagePerHour }) => ({ id, capacityKg, start, end, costPerKm, wagePerHour }));
  return { depot: state.depot, vehicles, stops, model: state.model };
}

/** ลายนิ้วมือของโจทย์: ถ้าเปลี่ยน แปลว่าแผนเดิมไม่ตรงกับข้อมูลแล้ว */
export const inputKey = (state) => JSON.stringify(problemOf(state));
export const isStale = (state) => !!state.plan && state.plan.key !== inputKey(state);

/** จัดเส้นทางใหม่ทั้งหมด และเก็บผลเปรียบเทียบกับการจัดตามลำดับออเดอร์ */
export function optimize(state, at = new Date().toISOString()) {
  const problem = problemOf(state);
  if (!problem.vehicles.length) throw new Error("ต้องเปิดใช้รถอย่างน้อย 1 คัน");
  if (!problem.stops.length) throw new Error("ยังไม่มีออเดอร์ที่ต้องส่ง");
  const plan = solve(problem);
  state.plan = { ...plan, baseline: baseline(problem).totals, at, key: inputKey(state) };
  return state.plan;
}

// ---------- แก้ข้อมูลรถ ----------
const LIMITS = {
  capacityKg: [50, 20000, "น้ำหนักที่รับได้"],
  costPerKm: [0, 100, "ค่าน้ำมันต่อกม."],
  wagePerHour: [0, 2000, "ค่าแรงต่อชั่วโมง"],
};
/** แก้ข้อมูลรถ (ตรวจค่าก่อน) คืนรถที่แก้แล้ว */
export function updateVehicle(state, id, patch) {
  const v = state.vehicles.find((x) => x.id === id);
  if (!v) throw new Error(`ไม่พบรถ ${id}`);
  const next = { ...v };
  for (const [k, [lo, hi, label]] of Object.entries(LIMITS)) {
    if (patch[k] === undefined) continue;
    const n = Number(patch[k]);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${label}ต้องอยู่ระหว่าง ${lo.toLocaleString()}–${hi.toLocaleString()}`);
    next[k] = n;
  }
  for (const k of ["start", "end"]) {
    if (patch[k] === undefined) continue;
    const n = Number(patch[k]);
    if (!Number.isInteger(n) || n < 0 || n > 24 * 60) throw new Error("เวลาไม่ถูกต้อง");
    next[k] = n;
  }
  if (next.end - next.start < 60) throw new Error("เวลาเลิกงานต้องหลังเวลาเริ่มอย่างน้อย 1 ชั่วโมง");
  if (patch.name !== undefined) next.name = String(patch.name).trim().slice(0, 30) || v.name;
  if (patch.driver !== undefined) next.driver = String(patch.driver).trim().slice(0, 40);
  if (patch.active !== undefined) {
    next.active = !!patch.active;
    if (!next.active && activeVehicles(state).filter((x) => x.id !== id).length === 0) throw new Error("ต้องเปิดใช้รถอย่างน้อย 1 คัน");
  }
  Object.assign(v, next);
  return v;
}

// ---------- มุมมองสำหรับหน้าจอ ----------
/**
 * ออเดอร์พร้อมผลจัดเส้นทาง: รถ ลำดับ เวลาถึง และสถานะเทียบช่วงเวลาที่ลูกค้าสะดวก
 * fit: early (ถึงก่อน ต้องรอ) | ontime | late | unassigned | none (ยังไม่ได้จัด)
 */
export function orderRows(state) {
  const where = new Map();
  for (const r of state.plan?.routes ?? []) r.schedule.forEach((s, i) => where.set(s.stop, { vehicle: r.vehicle, seq: i + 1, ...s }));
  const unassigned = new Map((state.plan?.unassigned ?? []).map((u) => [u.stop, u.reason]));
  return state.orders.map((o) => {
    const c = customerOf(state, o);
    const w = where.get(o.id);
    const fit = !state.plan ? "none" : unassigned.has(o.id) ? "unassigned" : !w ? "none" : w.late > 0.5 ? "late" : w.wait > 0.5 ? "early" : "ontime";
    return { order: o, customer: c, window: WINDOWS[o.window], stop: w ?? null, fit, reason: unassigned.get(o.id) ?? null };
  });
}

/** สรุปของแผน: ประหยัดเท่าไรเมื่อเทียบกับการจัดตามลำดับออเดอร์ */
export function savings(plan) {
  if (!plan?.baseline) return null;
  const b = plan.baseline, t = plan.totals;
  const pct = (a, x) => (a > 0 ? Math.round(((a - x) / a) * 1000) / 10 : 0);
  return { km: b.km - t.km, kmPct: pct(b.km, t.km), cost: b.cost - t.cost, costPct: pct(b.cost, t.cost), lateStops: b.lateStops - t.lateStops, baseLateStops: b.lateStops };
}
