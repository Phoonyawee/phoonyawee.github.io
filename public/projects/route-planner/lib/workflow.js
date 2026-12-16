// สถานะทั้งหมดของ Route Planner และการกระทำ (ไม่มี DOM ใช้ได้ทั้งเบราว์เซอร์และ Node)
// แผน (state.plan) เก็บ "ลำดับจุดของแต่ละคัน" เป็นหลัก ตัวเลขเวลา/ต้นทุนที่เห็นบนจอคำนวณใหม่ทุกครั้งจาก planView()
// จึงตรงกับข้อมูลล่าสุดเสมอ แม้ผู้ใช้จะลากสลับจุด แก้ออเดอร์ หรือมีเหตุการณ์ระหว่างวัน
import { DEPOT, VEHICLES, WINDOWS, PRODUCTS, serviceMinutes } from "./catalog.js";
import { DEFAULT_MODEL } from "./geo.js";
import { solve, baseline, evaluate, bestInsertion } from "./solver.js";
import { sampleCustomers, sampleOrders, SAMPLE_DATE } from "./sample-data.js";

export const emptySim = () => ({ now: null, events: [], depart: {}, broken: [] });

export function sampleState() {
  const customers = sampleCustomers();
  return {
    version: 1, sample: true, date: SAMPLE_DATE,
    depot: structuredClone(DEPOT), vehicles: structuredClone(VEHICLES), model: structuredClone(DEFAULT_MODEL),
    customers, orders: sampleOrders(customers), plan: null, sim: emptySim(),
  };
}

/** เติมช่องที่เพิ่มในเฟสหลัง ให้ข้อมูลที่เก็บไว้จากเวอร์ชันก่อนยังใช้ได้ */
export function upgradeState(s) {
  s.sim = s.sim && Array.isArray(s.sim.events) ? { now: s.sim.now ?? null, events: s.sim.events, depart: s.sim.depart ?? {}, broken: s.sim.broken ?? [] } : emptySim();
  if (s.plan) { s.plan.locked ??= {}; s.plan.unassigned ??= []; }
  for (const o of s.orders) o.vehicle ??= null;
  return s;
}

export const customerOf = (state, order) => state.customers.find((c) => c.id === order.customer);
export const activeVehicles = (state) => state.vehicles.filter((v) => v.active);
export const simOn = (state) => state.sim?.now != null;
/** รถที่แจ้งว่าเสียระหว่างจำลอง (ออกจากคลังไปแล้ว ปิดใช้ไม่ได้ แต่ไม่รับงานเพิ่ม) */
export const brokenOf = (state) => (simOn(state) ? state.sim.broken ?? [] : []);
const vName = (state, id) => state.vehicles.find((v) => v.id === id)?.name ?? id;

/** โจทย์ที่ส่งให้ตัวจัดเส้นทาง: รถที่ใช้งาน + ออเดอร์ที่ยังต้องส่ง */
export function problemOf(state) {
  const stops = state.orders.filter((o) => o.status === "planned").map((o) => {
    const c = customerOf(state, o);
    return { id: o.id, lat: c.lat, lng: c.lng, kg: o.kg, open: o.open, close: o.close, service: o.service, vehicle: o.vehicle || undefined };
  });
  // เฉพาะค่าที่มีผลต่อเส้นทาง (ชื่อรถ/คนขับเปลี่ยนได้โดยไม่ต้องจัดใหม่)
  const vehicles = activeVehicles(state).map(({ id, capacityKg, start, end, costPerKm, wagePerHour }) => ({ id, capacityKg, start, end, costPerKm, wagePerHour }));
  return { depot: state.depot, vehicles, stops, model: state.model };
}

/** ลายนิ้วมือของโจทย์: ถ้าเปลี่ยน แปลว่าแผนยังไม่ได้จัดให้ดีที่สุดกับข้อมูลล่าสุด */
export const inputKey = (state) => JSON.stringify(problemOf(state));
export const isStale = (state) => !!state.plan && state.plan.key !== inputKey(state);

const seqsOf = (state) => Object.fromEntries((state.plan?.routes ?? []).map((r) => [r.vehicle, [...r.stops]]));
const routeRec = (state, vehicleId) => {
  let r = state.plan.routes.find((x) => x.vehicle === vehicleId);
  if (!r) { r = { vehicle: vehicleId, stops: [] }; state.plan.routes.push(r); }
  return r;
};

/** จัดเส้นทางใหม่ทั้งหมด (คงลำดับของรถที่ล็อกไว้) และเก็บผลเปรียบเทียบกับการจัดตามลำดับออเดอร์ */
export function optimize(state, at = new Date().toISOString()) {
  if (simOn(state)) return replanRemaining(state, at);
  const problem = problemOf(state);
  if (!problem.vehicles.length) throw new Error("ต้องเปิดใช้รถอย่างน้อย 1 คัน");
  if (!problem.stops.length) throw new Error("ยังไม่มีออเดอร์ที่ต้องส่ง");
  const locked = { ...(state.plan?.locked ?? {}) };
  const seqs = seqsOf(state);
  const ids = new Set(problem.stops.map((s) => s.id));
  const fixed = {};
  for (const v of problem.vehicles) if (locked[v.id]) fixed[v.id] = (seqs[v.id] ?? []).filter((id) => ids.has(id));
  const plan = solve({ ...problem, fixed: Object.keys(fixed).length ? fixed : null });
  state.plan = { ...plan, baseline: baseline(problem).totals, at, key: inputKey(state), locked };
  return state.plan;
}

/**
 * จัดใหม่ระหว่างวัน: จุดที่รถไปถึงแล้วอยู่ที่เดิม จัดเฉพาะจุดที่เหลือ (รวมออเดอร์ใหม่) โดยคิดเวลาตามรถติด/ส่งไม่สำเร็จที่แจ้งไว้
 * รถที่ล็อกลำดับ หรือส่งครบกำลังกลับ/กลับถึงคลังแล้ว ไม่ถูกแตะ
 */
export function replanRemaining(state, at = new Date().toISOString()) {
  if (!state.plan) throw new Error("ยังไม่ได้จัดเส้นทาง");
  const problem = problemOf(state);
  if (!problem.vehicles.length) throw new Error("ต้องเปิดใช้รถอย่างน้อย 1 คัน");
  const view = planView(state);
  const before = view.totals;
  const prefix = {}, fixed = {};
  for (const r of view.routes) {
    const p = routeProgress(r, state.sim.now);
    if (state.plan.locked[r.vehicle] || brokenOf(state).includes(r.vehicle) || p.phase === "back" || p.phase === "returning") fixed[r.vehicle] = r.stops;
    else prefix[r.vehicle] = r.stops.slice(0, p.from);
  }
  const plan = solve({ ...problem, fixed: Object.keys(fixed).length ? fixed : null, prefix, live: liveOf(state) });
  for (const r of plan.routes) routeRec(state, r.vehicle).stops = r.stops;
  const done = new Set(plan.routes.flatMap((r) => r.stops));
  for (const x of state.plan.routes) if (!problem.vehicles.some((v) => v.id === x.vehicle)) x.stops = x.stops.filter((id) => !done.has(id));
  state.plan.unassigned = plan.unassigned;
  state.plan.key = inputKey(state);
  state.plan.at = at;
  freezeDepartures(state);
  const after = planView(state).totals;
  return { replanned: true, before, after, totals: after, stats: plan.stats, unassigned: plan.unassigned };
}

// ---------- มุมมองของแผนปัจจุบัน ----------
function liveOf(state, events = true) {
  if (!simOn(state)) return null;
  const ev = events ? state.sim.events : [];
  return {
    depart: state.sim.depart,
    notBefore: state.sim.now,
    delays: ev.filter((e) => e.kind === "delay").map((e) => ({ vehicle: e.vehicle, at: e.at, minutes: e.minutes })),
    failed: new Set(ev.filter((e) => e.kind === "failed").map((e) => e.order)),
  };
}

/**
 * แผนตามลำดับปัจจุบัน (รวมที่ผู้ใช้ลากจัด) คำนวณกับข้อมูลล่าสุด
 * events=false: ไม่นับรถติด/ส่งไม่สำเร็จ ใช้เทียบว่าเหตุการณ์ทำให้ช้าไปเท่าไร
 */
export function planView(state, { events = true } = {}) {
  if (!state.plan) return null;
  const problem = problemOf(state);
  const seqs = seqsOf(state);
  const active = new Set(problem.vehicles.map((v) => v.id));
  const inRoute = new Set(problem.vehicles.flatMap((v) => seqs[v.id] ?? []));
  const inOff = new Set(state.plan.routes.filter((r) => !active.has(r.vehicle)).flatMap((r) => r.stops));
  const reasons = new Map((state.plan.unassigned ?? []).map((u) => [u.stop, u.reason]));
  const unassigned = problem.stops.filter((s) => !inRoute.has(s.id))
    .map((s) => ({ stop: s.id, reason: inOff.has(s.id) ? "รถที่จัดไว้ถูกปิดใช้งาน" : reasons.get(s.id) ?? "ออเดอร์ใหม่ ยังไม่ได้จัด" }));
  const view = evaluate(problem, seqs, { unassigned, live: liveOf(state, events) });
  view.baseline = state.plan.baseline;
  view.stats = state.plan.stats;
  view.locked = state.plan.locked ?? {};
  return view;
}

/**
 * ความคืบหน้าของรถหนึ่งคัน ณ เวลา now
 * statuses: delivered | failed | at (ถึงแล้ว กำลังลงของ/รอ) | driving (กำลังไป) | upcoming
 * phase: idle | depot | driving | at | returning | back, from = ตำแหน่งแรกที่ยังแทรกจุดใหม่ได้
 */
export function routeProgress(route, now) {
  if (!route?.stops.length) return { phase: "idle", index: -1, frac: 0, statuses: [], done: 0, from: 0 };
  const sch = route.schedule;
  const statuses = sch.map((s, i) => {
    const prev = i ? sch[i - 1].depart : route.departAt;
    return now >= s.depart ? (s.failed ? "failed" : "delivered") : now >= s.arrive ? "at" : now >= prev ? "driving" : "upcoming";
  });
  let phase, index = -1, frac = 0;
  if (now < route.departAt) phase = "depot";
  else if (now >= route.returnAt) phase = "back";
  else {
    index = statuses.findIndex((x) => x === "at" || x === "driving");
    if (index >= 0) {
      phase = statuses[index];
      const prev = index ? sch[index - 1].depart : route.departAt;
      if (phase === "driving") frac = (now - prev) / Math.max(1e-9, sch[index].arrive - prev);
    } else {
      phase = "returning";
      const last = sch.at(-1).depart;
      frac = (now - last) / Math.max(1e-9, route.returnAt - last);
    }
  }
  const done = statuses.filter((x) => x === "delivered" || x === "failed").length;
  const from = statuses.filter((x) => x !== "upcoming" && x !== "driving").length;
  return { phase, index, frac: Math.min(1, Math.max(0, frac)), statuses, done, from };
}

/**
 * ออเดอร์พร้อมผลจัดเส้นทาง: รถ ลำดับ เวลาถึง และสถานะเทียบช่วงเวลาที่ลูกค้าสะดวก
 * fit: early (ถึงก่อน ต้องรอ) | ontime | late | failed | unassigned | cancelled | none (ยังไม่ได้จัด)
 * live: สถานะระหว่างจำลองวันทำงาน (ดู routeProgress) หรือ null
 */
export function orderRows(state, view = planView(state)) {
  const base = simOn(state) && view ? planView(state, { events: false }) : null;
  const planned = new Map((base?.routes ?? []).flatMap((r) => r.schedule.map((s) => [s.stop, s.arrive])));
  const where = new Map();
  for (const r of view?.routes ?? []) {
    const pr = simOn(state) ? routeProgress(r, state.sim.now) : null;
    r.schedule.forEach((s, i) => where.set(s.stop, { vehicle: r.vehicle, seq: i + 1, ...s, planned: planned.get(s.stop) ?? s.arrive, live: pr ? pr.statuses[i] : null }));
  }
  const unassigned = new Map((view?.unassigned ?? []).map((u) => [u.stop, u.reason]));
  return state.orders.map((o) => {
    const c = customerOf(state, o);
    const w = where.get(o.id);
    const fit = o.status === "cancelled" ? "cancelled" : !view ? "none" : unassigned.has(o.id) ? "unassigned" : !w ? "none"
      : w.failed ? "failed" : w.late > 0.5 ? "late" : w.wait > 0.5 ? "early" : "ontime";
    return { order: o, customer: c, window: windowOf(o), stop: w ?? null, fit, reason: unassigned.get(o.id) ?? null, live: w?.live ?? null };
  });
}
export const windowOf = (o) => WINDOWS[o.window] ?? { name: "กำหนดเอง", open: o.open, close: o.close };

/** สรุปของแผน: ประหยัดเท่าไรเมื่อเทียบกับการจัดตามลำดับออเดอร์ (plan หรือ planView ก็ได้) */
export function savings(plan) {
  if (!plan?.baseline) return null;
  const b = plan.baseline, t = plan.totals;
  const pct = (a, x) => (a > 0 ? Math.round(((a - x) / a) * 1000) / 10 : 0);
  return { km: b.km - t.km, kmPct: pct(b.km, t.km), cost: b.cost - t.cost, costPct: pct(b.cost, t.cost), lateStops: b.lateStops - t.lateStops, baseLateStops: b.lateStops };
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
    if (!next.active && simOn(state) && state.sim.depart[id] != null) throw new Error(`${v.name} ออกจากคลังไปแล้ว ปิดใช้ระหว่างจำลองไม่ได้`);
  }
  Object.assign(v, next);
  return v;
}

// ---------- ออเดอร์: เพิ่ม แก้ ยกเลิก ----------
export const ORDER_LIMITS = { items: 20, qty: 9999, note: 200, earliest: 5 * 60, latest: 22 * 60 };

/**
 * ตรวจและแปลงข้อมูลออเดอร์จากฟอร์มหรือ CSV
 * input: { customer, items:[{product, qty}], window: รหัสช่วง|"custom", open?, close?, note?, vehicle? }
 */
export function normalizeOrder(state, input) {
  const c = state.customers.find((x) => x.id === input.customer);
  if (!c) throw new Error("กรุณาเลือกร้านลูกค้า");
  const raw = Array.isArray(input.items) ? input.items.filter((i) => i && (i.product || i.qty)) : [];
  if (!raw.length) throw new Error("ต้องมีสินค้าอย่างน้อย 1 รายการ");
  const merged = new Map();
  for (const it of raw) {
    const p = PRODUCTS[it.product];
    if (!p) throw new Error("มีสินค้าที่ไม่อยู่ในรายการ");
    const qty = Number(it.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > ORDER_LIMITS.qty) throw new Error(`จำนวน${p.name}ต้องเป็นจำนวนเต็ม 1–${ORDER_LIMITS.qty.toLocaleString()}`);
    merged.set(it.product, (merged.get(it.product) ?? 0) + qty);
  }
  if (merged.size > ORDER_LIMITS.items) throw new Error(`สินค้าได้ไม่เกิน ${ORDER_LIMITS.items} รายการต่อออเดอร์`);
  const items = [...merged].map(([product, qty]) => {
    const p = PRODUCTS[product];
    if (qty > ORDER_LIMITS.qty) throw new Error(`จำนวน${p.name}รวมกันเกิน ${ORDER_LIMITS.qty.toLocaleString()}`);
    return { product, name: p.name, unit: p.unit, qty, kg: Math.round(qty * p.kg * 10) / 10 };
  });
  let window = input.window, open, close;
  if (WINDOWS[window]) ({ open, close } = WINDOWS[window]);
  else if (window === "custom") {
    open = Number(input.open); close = Number(input.close);
    if (![open, close].every(Number.isInteger) || open < ORDER_LIMITS.earliest || close > ORDER_LIMITS.latest) throw new Error("ช่วงรับของต้องอยู่ระหว่าง 5:00–22:00");
    if (close - open < 30) throw new Error("ช่วงรับของต้องกว้างอย่างน้อย 30 นาที");
  } else throw new Error("กรุณาเลือกช่วงรับของ");
  const vehicle = input.vehicle || null;
  if (vehicle && !state.vehicles.some((v) => v.id === vehicle)) throw new Error("ไม่พบรถที่ระบุ");
  const kg = Math.round(items.reduce((s, i) => s + i.kg, 0) * 10) / 10;
  const note = String(input.note ?? "").replace(/\s+/g, " ").trim().slice(0, ORDER_LIMITS.note);
  return { customer: c.id, items, kg, window, open, close, service: serviceMinutes(kg), note, vehicle };
}

const nextOrderId = (state) => `SO-${String(state.orders.reduce((m, o) => Math.max(m, Number(o.id.slice(3)) || 0), 0) + 1).padStart(4, "0")}`;

/** ระหว่างจำลอง: ออเดอร์ที่รถไปถึงแล้วแก้/ยกเลิก/ย้ายไม่ได้ */
function assertNotStarted(state, orderId, what) {
  if (!simOn(state)) return;
  const row = orderRows(state).find((r) => r.order.id === orderId);
  if (row?.live && !["upcoming", "driving"].includes(row.live)) throw new Error(`${orderId} รถไปถึงแล้ว ${what}ไม่ได้`);
}

/** เพิ่ม (ไม่มี id) หรือแก้ออเดอร์ คืนออเดอร์ */
export function saveOrder(state, input, { source = "manual" } = {}) {
  const data = normalizeOrder(state, input);
  if (input.id) {
    const o = state.orders.find((x) => x.id === input.id);
    if (!o) throw new Error(`ไม่พบออเดอร์ ${input.id}`);
    if (o.status !== "planned") throw new Error("ออเดอร์ที่ยกเลิกแล้ว ต้องคืนสถานะก่อนแก้");
    assertNotStarted(state, o.id, "แก้");
    Object.assign(o, data);
    return o;
  }
  if (state.orders.length >= 300) throw new Error("ออเดอร์ต่อวันได้ไม่เกิน 300 รายการ");
  const o = { id: nextOrderId(state), ...data, status: "planned", source };
  state.orders.push(o);
  return o;
}

/** ยกเลิกออเดอร์ (เอาออกจากเส้นทางทันที เวลาของจุดถัดไปจะเร็วขึ้น) */
export function cancelOrder(state, id, reason = "") {
  const o = state.orders.find((x) => x.id === id);
  if (!o) throw new Error(`ไม่พบออเดอร์ ${id}`);
  if (o.status === "cancelled") return o;
  assertNotStarted(state, id, "ยกเลิก");
  o.status = "cancelled";
  o.cancelReason = String(reason).trim().slice(0, 100);
  if (state.plan) for (const r of state.plan.routes) r.stops = r.stops.filter((s) => s !== id);
  freezeDepartures(state);
  return o;
}
export function restoreOrder(state, id) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) throw new Error(`ไม่พบออเดอร์ ${id}`);
  o.status = "planned";
  delete o.cancelReason;
  return o;
}

// ---------- ปรับเส้นทางเอง ----------
function movable(state, view, orderId) {
  const o = state.orders.find((x) => x.id === orderId);
  if (!o || o.status !== "planned") throw new Error("ออเดอร์นี้ไม่ได้อยู่ในรายการที่ต้องส่ง");
  const r = view.routes.find((x) => x.stops.includes(orderId)) ?? null;
  if (r && simOn(state)) {
    const st = routeProgress(r, state.sim.now).statuses[r.stops.indexOf(orderId)];
    if (!["upcoming", "driving"].includes(st)) throw new Error(`${orderId} รถไปถึงแล้ว ย้ายไม่ได้`);
  }
  return { o, r };
}
/** ตำแหน่งแรกที่แทรกได้ของแต่ละคัน (ระหว่างจำลอง ห้ามแทรกก่อนจุดที่รถไปถึงแล้ว) และรถที่กลับคลังแล้ว */
function insertLimits(state, view) {
  const from = {}, back = [];
  if (simOn(state)) for (const r of view.routes) {
    const p = routeProgress(r, state.sim.now);
    from[r.vehicle] = p.from;
    if (p.phase === "back" || p.phase === "returning" || brokenOf(state).includes(r.vehicle)) back.push(r.vehicle);
  }
  return { from, back };
}
/** ระหว่างจำลอง: รถที่ยังไม่ออกแต่เวลาออกตามแผนเลยมาแล้ว (เพราะถูกเพิ่มงาน) ให้ออกตอนนี้ */
function freezeDepartures(state) {
  if (!simOn(state) || !state.plan) return;
  for (const r of planView(state).routes) {
    if (r.stops.length && state.sim.depart[r.vehicle] == null && r.plannedDepart < state.sim.now) state.sim.depart[r.vehicle] = state.sim.now;
  }
}

/**
 * ย้ายจุดไปไว้ที่รถ vehicleId ลำดับ index (นับหลังเอาจุดนี้ออกแล้ว)
 * lock=true (ผู้ใช้ลากจัดเอง): ล็อกลำดับของคันที่ถูกแก้ จัดเส้นทางใหม่จะไม่เปลี่ยนคันนั้น
 */
export function moveStop(state, orderId, vehicleId, index, { lock = true } = {}) {
  if (!state.plan) throw new Error("ยังไม่ได้จัดเส้นทาง");
  const v = state.vehicles.find((x) => x.id === vehicleId);
  if (!v || !v.active) throw new Error("รถคันนี้ไม่ได้เปิดใช้งาน");
  const view = planView(state);
  const { o, r } = movable(state, view, orderId);
  if (o.vehicle && o.vehicle !== vehicleId) throw new Error(`${orderId} ระบุให้ไปกับ${vName(state, o.vehicle)} เท่านั้น (แก้ได้ที่ออเดอร์)`);
  const target = view.routes.find((x) => x.vehicle === vehicleId);
  const { from, back } = insertLimits(state, view);
  if (brokenOf(state).includes(vehicleId)) throw new Error(`${v.name} แจ้งว่าเสียแล้ว รับงานเพิ่มไม่ได้`);
  if (back.includes(vehicleId)) throw new Error(`${v.name} ส่งครบและกำลังกลับ/กลับถึงคลังแล้ว`);
  const load = (target?.load ?? 0) - (r?.vehicle === vehicleId ? o.kg : 0);
  if (load + o.kg > v.capacityKg + 1e-9) throw new Error(`${v.name} รับน้ำหนักไม่พอ (${Math.round(load).toLocaleString()} + ${o.kg.toLocaleString()} เกิน ${v.capacityKg.toLocaleString()} กก.)`);
  const seq = (target?.stops ?? []).filter((s) => s !== orderId);
  // ระหว่างจำลอง แทรกก่อนจุดที่รถไปถึงแล้วไม่ได้ (จุดที่ย้ายได้อยู่หลังตำแหน่งนั้นเสมอ ดัชนีจึงไม่เลื่อน)
  const at = Math.max(from[vehicleId] ?? 0, Math.min(Number.isInteger(index) ? index : seq.length, seq.length));
  for (const x of state.plan.routes) x.stops = x.stops.filter((s) => s !== orderId);
  routeRec(state, vehicleId).stops = [...seq.slice(0, at), orderId, ...seq.slice(at)];
  state.plan.unassigned = (state.plan.unassigned ?? []).filter((u) => u.stop !== orderId);
  if (lock) {
    state.plan.locked[vehicleId] = true;
    if (r && r.vehicle !== vehicleId) state.plan.locked[r.vehicle] = true;
  }
  freezeDepartures(state);
  return { from: r?.vehicle ?? null, to: vehicleId, index: at };
}

/**
 * ใส่ออเดอร์ลงตำแหน่งที่แนะนำทันที (ไม่จัดคันอื่นใหม่ ไม่ล็อก) ใช้ตอนเพิ่ม/แก้ออเดอร์
 * คืนคำแนะนำที่ใช้ หรือ null ถ้าไม่มีรถที่รับได้ (ออเดอร์จะอยู่กลุ่ม "ยังไม่ได้จัด" พร้อมเหตุผล)
 */
export function autoPlace(state, orderId) {
  if (!state.plan) return null;
  const o = state.orders.find((x) => x.id === orderId);
  const sug = suggestPlacement(state, orderId, { only: o?.vehicle ? [o.vehicle] : null });
  if (!sug) {
    for (const x of state.plan.routes) x.stops = x.stops.filter((s) => s !== orderId);
    const reason = o?.vehicle ? `${vName(state, o.vehicle)} รับไม่ได้ (น้ำหนักเต็ม ปิดใช้ หรือกลับคลังแล้ว)` : "ไม่มีรถที่รับน้ำหนักเพิ่มได้";
    state.plan.unassigned = [...(state.plan.unassigned ?? []).filter((u) => u.stop !== orderId), { stop: orderId, reason }];
    return null;
  }
  if (!sug.same) moveStop(state, orderId, sug.vehicle, sug.index, { lock: false });
  return sug;
}

/** เอาจุดออกจากรถ (ไปอยู่กลุ่ม "ยังไม่ได้จัด") */
export function unassignStop(state, orderId) {
  if (!state.plan) throw new Error("ยังไม่ได้จัดเส้นทาง");
  const view = planView(state);
  const { r } = movable(state, view, orderId);
  if (!r) return null;
  for (const x of state.plan.routes) x.stops = x.stops.filter((s) => s !== orderId);
  state.plan.unassigned = [...(state.plan.unassigned ?? []).filter((u) => u.stop !== orderId), { stop: orderId, reason: "นำออกจากรถเอง" }];
  state.plan.locked[r.vehicle] = true;
  freezeDepartures(state);
  return r.vehicle;
}

export function toggleLock(state, vehicleId) {
  if (!state.plan) throw new Error("ยังไม่ได้จัดเส้นทาง");
  state.plan.locked[vehicleId] = !state.plan.locked[vehicleId];
  if (!state.plan.locked[vehicleId]) delete state.plan.locked[vehicleId];
  return !!state.plan.locked[vehicleId];
}

/**
 * แนะนำรถและลำดับที่ดีที่สุดให้ออเดอร์หนึ่ง (ใช้ตอนมีออเดอร์ใหม่ หรือจุดที่เสี่ยงสาย)
 * คืน { vehicle, index, arrive, late, addKm, addCost, same } หรือ null ถ้าไม่มีคันไหนรับได้
 */
export function suggestPlacement(state, orderId, { only = null } = {}) {
  if (!state.plan) throw new Error("ยังไม่ได้จัดเส้นทาง");
  const view = planView(state);
  const { o, r } = movable(state, view, orderId);
  const { from, back } = insertLimits(state, view);
  const seqs = Object.fromEntries(view.routes.map((x) => [x.vehicle, x.stops]));
  const best = bestInsertion(problemOf(state), seqs, o.id, { live: liveOf(state), from, only, skip: back });
  if (!best) return null;
  const same = !!r && r.vehicle === best.vehicle && r.stops.indexOf(orderId) === best.index;
  // จุดอื่นในคันปลายทางที่จะสายเพิ่มเพราะแทรกจุดนี้
  const otherLate = Math.max(0, best.lateStops - (best.stop.late > 0 ? 1 : 0));
  return { vehicle: best.vehicle, index: best.index, arrive: best.stop.arrive, late: best.stop.late, addKm: best.addKm, addCost: best.addCost, same, otherLate };
}

// ---------- จำลองวันทำงาน ----------
/** เริ่มนาฬิกาจำลองที่เวลาเริ่มงานของรถคันแรก */
export function startSim(state) {
  if (!state.plan) throw new Error("ยังไม่ได้จัดเส้นทาง");
  const vs = activeVehicles(state);
  state.sim = { now: Math.min(...vs.map((v) => v.start)), events: [], depart: {} };
  return state.sim;
}
export function resetSim(state) { state.sim = emptySim(); }

/** เดินนาฬิกาไปข้างหน้า (ย้อนกลับไม่ได้ เพราะเหตุการณ์ผูกกับเวลา) */
export function advanceClock(state, minutes) {
  if (!simOn(state)) throw new Error("ยังไม่ได้เริ่มจำลอง");
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0 || m > 12 * 60) throw new Error("เดินเวลาได้ครั้งละ 1 นาที ถึง 12 ชั่วโมง");
  const next = Math.min(24 * 60, state.sim.now + m);
  // รถที่ถึงเวลาออกแล้ว: บันทึกเวลาออกไว้ การแก้ลำดับภายหลังจะไม่ย้อนเปลี่ยนอดีต
  for (const r of planView(state).routes) {
    if (r.stops.length && state.sim.depart[r.vehicle] == null && r.departAt <= next) state.sim.depart[r.vehicle] = r.plannedDepart;
  }
  state.sim.now = next;
  return next;
}

const eventId = (state) => `E${state.sim.events.reduce((m, e) => Math.max(m, Number(e.id.slice(1)) || 0), 0) + 1}`;

/** แจ้งรถติด/ล่าช้า ณ เวลาปัจจุบัน */
export function reportDelay(state, vehicleId, minutes, note = "") {
  if (!simOn(state)) throw new Error("ยังไม่ได้เริ่มจำลอง");
  const m = Number(minutes);
  if (!Number.isInteger(m) || m < 5 || m > 240) throw new Error("ความล่าช้าต้องเป็น 5–240 นาที");
  const r = planView(state).routes.find((x) => x.vehicle === vehicleId);
  if (!r?.stops.length) throw new Error("รถคันนี้ไม่มีงาน");
  if (routeProgress(r, state.sim.now).phase === "back") throw new Error(`${vName(state, vehicleId)} กลับถึงคลังแล้ว`);
  const e = { id: eventId(state), kind: "delay", vehicle: vehicleId, at: state.sim.now, minutes: m, note: String(note).trim().slice(0, 100) };
  state.sim.events.push(e);
  return e;
}

/** แจ้งส่งไม่สำเร็จ (รถกำลังไปหรือถึงแล้ว) รถจะอยู่ที่จุดนั้นแค่ไม่กี่นาทีแล้วไปจุดถัดไป */
export function reportFailed(state, orderId, reason = "") {
  if (!simOn(state)) throw new Error("ยังไม่ได้เริ่มจำลอง");
  const row = orderRows(state).find((x) => x.order.id === orderId);
  if (!row?.stop) throw new Error("ออเดอร์นี้ไม่ได้อยู่ในเส้นทาง");
  if (row.fit === "failed") throw new Error("แจ้งไปแล้ว");
  if (!["at", "driving"].includes(row.live)) throw new Error("แจ้งได้เฉพาะจุดที่รถกำลังไปหรือถึงแล้ว");
  const e = { id: eventId(state), kind: "failed", order: orderId, vehicle: row.stop.vehicle, at: state.sim.now, reason: String(reason).trim().slice(0, 100) || "ส่งไม่สำเร็จ" };
  state.sim.events.push(e);
  return e;
}
/**
 * รถเสีย: ก่อนออกจากคลัง = ปิดใช้งาน, ออกไปแล้ว (ระหว่างจำลอง) = จุดที่ยังไปไม่ถึงออกจากรถคันนี้ทั้งหมด รถกลับคลังจากจุดล่าสุด
 * ออเดอร์ที่ระบุให้ไปกับรถคันนี้ถูกยกเลิกการระบุรถ (ไม่อย่างนั้นจะไม่มีคันไหนรับได้) คืน { mode, moved, unpinned }
 */
export function breakdownVehicle(state, vehicleId) {
  const v = state.vehicles.find((x) => x.id === vehicleId);
  if (!v) throw new Error(`ไม่พบรถ ${vehicleId}`);
  if (!v.active) throw new Error(`${v.name} ปิดใช้งานอยู่แล้ว`);
  const departed = simOn(state) && state.sim.depart[vehicleId] != null;
  let moved = [];
  if (departed) {
    if (brokenOf(state).includes(vehicleId)) throw new Error(`${v.name} แจ้งว่าเสียไปแล้ว`);
    const r = planView(state).routes.find((x) => x.vehicle === vehicleId);
    const p = routeProgress(r, state.sim.now);
    if (p.phase === "back") throw new Error(`${v.name} กลับถึงคลังแล้ว`);
    moved = r.stops.slice(p.from);
    routeRec(state, vehicleId).stops = r.stops.slice(0, p.from);
    state.sim.broken = [...brokenOf(state), vehicleId];
    state.plan.locked[vehicleId] = true;
    state.plan.unassigned = [...(state.plan.unassigned ?? []).filter((u) => !moved.includes(u.stop)), ...moved.map((stop) => ({ stop, reason: `${v.name} เสีย` }))];
  } else {
    if (activeVehicles(state).length <= 1) throw new Error("ต้องเปิดใช้รถอย่างน้อย 1 คัน");
    moved = state.plan?.routes.find((x) => x.vehicle === vehicleId)?.stops.filter((id) => state.orders.find((o) => o.id === id)?.status === "planned") ?? [];
    v.active = false;
  }
  const unpinned = [];
  for (const o of state.orders) if (o.status === "planned" && o.vehicle === vehicleId) { o.vehicle = null; unpinned.push(o.id); }
  return { mode: departed ? "breakdown" : "off", moved, unpinned };
}

export function removeEvent(state, id) {
  if (!simOn(state)) return;
  state.sim.events = state.sim.events.filter((e) => e.id !== id);
}

/** สรุประหว่างวัน: ส่งแล้ว ไม่สำเร็จ เหลือ และจุดที่คาดว่าจะสาย */
export function simSummary(state, rows = orderRows(state)) {
  const inRoute = rows.filter((r) => r.stop);
  const count = (k) => inRoute.filter((r) => r.live === k).length;
  return {
    now: state.sim?.now ?? null,
    delivered: count("delivered"), failed: count("failed"), total: inRoute.length,
    atRisk: inRoute.filter((r) => ["upcoming", "driving"].includes(r.live) && r.fit === "late"),
    unassigned: rows.filter((r) => r.fit === "unassigned").length,
  };
}
