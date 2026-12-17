// ผู้ช่วยสั่งงานด้วยข้อความ: "รถ 3 เสีย ย้ายงานไปคันอื่น", "SO-0012 ขอรับช่วงบ่าย", "ยกเลิกครัวป้าแดง"
// ข้อความ -> รายการคำสั่งที่มีโครงสร้าง (ออฟไลน์ด้วยกฎ หรือ AI) -> ลองทำกับสำเนาของข้อมูล -> จัดเส้นทางใหม่ -> แสดงผลต่าง
// ผู้ใช้กดยืนยันก่อนจึงใช้จริง (AI แค่ช่วยแปลความ ไม่ได้แก้ข้อมูลเอง)
import { WINDOWS } from "./catalog.js";
import { hhmm } from "./geo.js";
import * as W from "./workflow.js";
import { normText, findVehicles, findOrders, findWindow, findMinutes, windowText } from "./thai-text.js";

export const ACTION_TYPES = ["vehicle_off", "vehicle_on", "delay", "cancel_order", "restore_order", "pin_order", "unpin_order", "move_order", "set_window"];
export const MAX_ACTIONS = 20;

const vName = (state, id) => state.vehicles.find((v) => v.id === id)?.name ?? id;
const shopOf = (state, orderId) => {
  const o = state.orders.find((x) => x.id === orderId);
  return o ? W.customerOf(state, o)?.name ?? "" : "";
};
const orderLabel = (state, id) => `${id}${shopOf(state, id) ? ` ${shopOf(state, id)}` : ""}`;

/** คำอธิบายคำสั่งเป็นภาษาไทย (แสดงให้ผู้ใช้ตรวจก่อนยืนยัน) */
export function describeAction(state, a) {
  switch (a.type) {
    case "vehicle_off": return `${vName(state, a.vehicle)} ใช้ไม่ได้ ย้ายงานไปคันอื่น`;
    case "vehicle_on": return `เปิดใช้${vName(state, a.vehicle)}`;
    case "delay": return W.simOn(state) ? `${vName(state, a.vehicle)} ล่าช้า ${a.minutes} นาที` : `${vName(state, a.vehicle)} ออกจากคลังช้าลง ${a.minutes} นาที`;
    case "cancel_order": return `ยกเลิก ${orderLabel(state, a.order)}`;
    case "restore_order": return `คืนสถานะ ${orderLabel(state, a.order)}`;
    case "pin_order": return `${orderLabel(state, a.order)} ให้ไปกับ${vName(state, a.vehicle)} เท่านั้น`;
    case "unpin_order": return `${orderLabel(state, a.order)} ไม่ต้องระบุรถ`;
    case "move_order": return `ย้าย ${orderLabel(state, a.order)} ไป${vName(state, a.vehicle)}`;
    case "set_window": return `${orderLabel(state, a.order)} เปลี่ยนช่วงรับของเป็น ${windowText(a)}`;
    default: return a.type;
  }
}

/** ตรวจรูปร่างของคำสั่ง (จาก AI หรือจากกฎ) ทิ้งช่องที่ไม่เกี่ยว คืน null ถ้าใช้ไม่ได้ */
export function cleanAction(a) {
  if (!a || !ACTION_TYPES.includes(a.type)) return null;
  const out = { type: a.type };
  const needV = ["vehicle_off", "vehicle_on", "delay", "pin_order", "move_order"].includes(a.type);
  const needO = ["cancel_order", "restore_order", "pin_order", "unpin_order", "move_order", "set_window"].includes(a.type);
  if (needV) { if (typeof a.vehicle !== "string" || !/^V\d{1,2}$/.test(a.vehicle)) return null; out.vehicle = a.vehicle; }
  if (needO) { if (typeof a.order !== "string" || !/^SO-\d{4}$/.test(a.order)) return null; out.order = a.order; }
  if (a.type === "delay") {
    const m = Math.round(Number(a.minutes));
    if (!Number.isFinite(m)) return null;
    out.minutes = m;
  }
  if (a.type === "set_window") {
    if (WINDOWS[a.window]) out.window = a.window;
    else if (a.window === "custom" && Number.isInteger(a.open) && Number.isInteger(a.close)) Object.assign(out, { window: "custom", open: a.open, close: a.close });
    else return null;
  }
  return out;
}

function orderOf(state, id) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) throw new Error(`ไม่พบออเดอร์ ${id}`);
  return o;
}
const orderInput = (o, patch = {}) => ({
  id: o.id, customer: o.customer, items: o.items.map(({ product, qty }) => ({ product, qty })),
  window: o.window, open: o.open, close: o.close, note: o.note, vehicle: o.vehicle, ...patch,
});
function usableVehicle(state, id) {
  const v = state.vehicles.find((x) => x.id === id);
  if (!v) throw new Error(`ไม่พบรถ ${id}`);
  if (!v.active) throw new Error(`${v.name} ปิดใช้งานอยู่`);
  if (W.brokenOf(state).includes(id)) throw new Error(`${v.name} แจ้งว่าเสียแล้ว`);
  return v;
}

/** ทำคำสั่งหนึ่งข้อกับ state (แก้ state จริง) คืนข้อความผลลัพธ์ ผิดพลาด = throw */
export function applyAction(state, a) {
  switch (a.type) {
    case "vehicle_off": {
      const r = W.breakdownVehicle(state, a.vehicle);
      const name = vName(state, a.vehicle);
      return `${r.mode === "breakdown" ? `${name} เสียระหว่างทาง จุดที่ยังไปไม่ถึง ${r.moved.length} จุดต้องย้าย` : `ปิดใช้${name}${r.moved.length ? ` (มีงาน ${r.moved.length} จุดต้องย้าย)` : ""}`}${r.unpinned.length ? ` · ยกเลิกการระบุรถของ ${r.unpinned.join(", ")}` : ""}`;
    }
    case "vehicle_on": {
      const v = state.vehicles.find((x) => x.id === a.vehicle);
      if (!v) throw new Error(`ไม่พบรถ ${a.vehicle}`);
      if (W.brokenOf(state).includes(v.id)) {
        state.sim.broken = state.sim.broken.filter((x) => x !== v.id);
        delete state.plan.locked[v.id];
        return `${v.name} ใช้ได้แล้ว รับงานเพิ่มได้`;
      }
      if (v.active) throw new Error(`${v.name} เปิดใช้อยู่แล้ว`);
      W.updateVehicle(state, v.id, { active: true });
      return `เปิดใช้${v.name}แล้ว`;
    }
    case "delay": {
      const v = state.vehicles.find((x) => x.id === a.vehicle);
      if (!v) throw new Error(`ไม่พบรถ ${a.vehicle}`);
      if (W.simOn(state) && state.sim.depart[v.id] != null) {
        const e = W.reportDelay(state, v.id, a.minutes, "แจ้งผ่านผู้ช่วย");
        return `${v.name} ล่าช้า ${e.minutes} นาที (ตั้งแต่ ${hhmm(e.at)})`;
      }
      if (!Number.isInteger(a.minutes) || a.minutes < 5 || a.minutes > 240) throw new Error("ความล่าช้าต้องเป็น 5–240 นาที");
      const start = Math.max(v.start, W.simOn(state) ? state.sim.now : 0) + a.minutes;
      W.updateVehicle(state, v.id, { start });
      return `${v.name} ออกจากคลังได้ตั้งแต่ ${hhmm(start)}`;
    }
    case "cancel_order": {
      const o = orderOf(state, a.order);
      if (o.status === "cancelled") throw new Error(`${o.id} ยกเลิกไปแล้ว`);
      W.cancelOrder(state, o.id, "แจ้งผ่านผู้ช่วย");
      return `ยกเลิก ${orderLabel(state, o.id)} แล้ว`;
    }
    case "restore_order": {
      const o = orderOf(state, a.order);
      if (o.status === "planned") throw new Error(`${o.id} ยังไม่ได้ยกเลิก`);
      W.restoreOrder(state, o.id);
      return `คืนสถานะ ${orderLabel(state, o.id)}`;
    }
    case "pin_order": {
      const o = orderOf(state, a.order);
      usableVehicle(state, a.vehicle);
      if (o.vehicle === a.vehicle) throw new Error(`${o.id} ระบุ${vName(state, a.vehicle)}อยู่แล้ว`);
      W.saveOrder(state, orderInput(o, { vehicle: a.vehicle }));
      return `${orderLabel(state, o.id)} ระบุให้ไปกับ${vName(state, a.vehicle)}`;
    }
    case "unpin_order": {
      const o = orderOf(state, a.order);
      if (!o.vehicle) throw new Error(`${o.id} ไม่ได้ระบุรถ`);
      W.saveOrder(state, orderInput(o, { vehicle: null }));
      return `${orderLabel(state, o.id)} ไม่ระบุรถแล้ว`;
    }
    case "move_order": {
      const o = orderOf(state, a.order);
      usableVehicle(state, a.vehicle);
      if (o.vehicle && o.vehicle !== a.vehicle) W.saveOrder(state, orderInput(o, { vehicle: a.vehicle }));
      const sug = W.suggestPlacement(state, o.id, { only: [a.vehicle] });
      if (!sug) throw new Error(`${vName(state, a.vehicle)} รับ ${o.id} ไม่ได้ (น้ำหนักเต็ม หรือกลับคลังแล้ว)`);
      W.moveStop(state, o.id, a.vehicle, sug.index);
      return `ย้าย ${orderLabel(state, o.id)} ไป${vName(state, a.vehicle)} ลำดับที่ ${sug.index + 1} (ล็อกลำดับไว้)`;
    }
    case "set_window": {
      const o = orderOf(state, a.order);
      const w = a.window === "custom" ? a : WINDOWS[a.window];
      if (o.status === "planned" && o.open === w.open && o.close === w.close) throw new Error(`${o.id} รับของช่วง ${windowText(a)} อยู่แล้ว`);
      W.saveOrder(state, orderInput(o, a.window === "custom" ? { window: "custom", open: a.open, close: a.close } : { window: a.window }));
      return `${orderLabel(state, o.id)} รับของ ${windowText(a)}`;
    }
    default: throw new Error("ไม่รู้จักคำสั่งนี้");
  }
}

/** คำสั่งเรื่องรถ (เสีย เปิดใช้ ล่าช้า) กระทบทั้งวัน ควรจัดเส้นทางใหม่ ส่วนคำสั่งเรื่องออเดอร์แก้เฉพาะจุดก็พอ */
export const needsReoptimize = (actions) => actions.some((a) => ["vehicle_off", "vehicle_on", "delay"].includes(a.type));
const REPLACE = ["set_window", "pin_order", "unpin_order", "restore_order"]; // แก้เฉพาะจุด: หาตำแหน่งใหม่ให้ออเดอร์เหล่านี้

/**
 * ลองทำคำสั่งกับสำเนาของข้อมูล แล้วจัดเส้นทางใหม่ (หรือใส่จุดที่หลุดลงรถที่แนะนำ) คืนผลให้ผู้ใช้ตรวจ
 * { next: state ใหม่, results: [{action, text, ok, message}], diff, reoptimized, okCount }
 */
export function previewCommand(state, actions, { reoptimize = needsReoptimize(actions) } = {}) {
  const next = W.upgradeState(JSON.parse(JSON.stringify(state)));
  const results = actions.slice(0, MAX_ACTIONS).map((a) => {
    const text = describeAction(next, a);
    try { return { action: a, text, ok: true, message: applyAction(next, a) }; } catch (e) { return { action: a, text, ok: false, message: e.message }; }
  });
  const okCount = results.filter((r) => r.ok).length;
  let note = "";
  if (okCount && next.plan) {
    try {
      if (reoptimize) W.optimize(next, new Date().toISOString());
      else {
        const redo = new Set(results.filter((r) => r.ok && REPLACE.includes(r.action.type)).map((r) => r.action.order));
        const inRoute = new Set(W.planView(next).routes.flatMap((r) => r.stops));
        for (const o of next.orders) if (o.status === "planned" && (!inRoute.has(o.id) || redo.has(o.id))) W.autoPlace(next, o.id);
      }
    } catch (e) { note = e.message; }
  }
  return { next, results, okCount, reoptimized: okCount > 0 && reoptimize && !note, note, diff: planDiff(state, next) };
}

/** ผลต่างของแผนก่อน/หลัง: ตัวเลขรวม และออเดอร์ที่เปลี่ยนจริง (เวลาเลื่อนเล็กน้อยนับรวมไว้) */
export function planDiff(before, after) {
  const vb = W.planView(before), va = W.planView(after);
  const rb = new Map(W.orderRows(before, vb).map((r) => [r.order.id, r]));
  const ra = W.orderRows(after, va);
  const sum = (v) => (v ? { km: v.totals.km, cost: v.totals.cost, lateStops: v.totals.lateStops, unassigned: v.unassigned.length, vehiclesUsed: v.totals.vehiclesUsed, stops: v.totals.stops } : null);
  const changes = [];
  let minor = 0;
  const where = (r) => (r.stop ? `${vName(after, r.stop.vehicle)} ลำดับ ${r.stop.seq} ถึง ${hhmm(r.stop.arrive)}` : "");
  for (const a of ra) {
    const b = rb.get(a.order.id);
    const id = a.order.id, shop = a.customer?.name ?? "";
    const push = (kind, text) => changes.push({ id, shop, kind, text });
    if (!b) { push("new", `ออเดอร์ใหม่ · ${where(a) || "ยังไม่ได้ลงรถ"}`); continue; }
    if (b.order.status !== a.order.status) {
      push(a.order.status === "cancelled" ? "cancelled" : "restored", a.order.status === "cancelled" ? "ยกเลิก" : `คืนสถานะ · ${where(a) || "ยังไม่ได้ลงรถ"}`);
      continue;
    }
    if (a.order.status === "cancelled") continue;
    const winChanged = b.order.open !== a.order.open || b.order.close !== a.order.close;
    const pinChanged = (b.order.vehicle ?? null) !== (a.order.vehicle ?? null);
    const extra = [winChanged ? `รับของ ${hhmm(a.order.open)}–${hhmm(a.order.close)}` : "", pinChanged ? (a.order.vehicle ? `ระบุ${vName(after, a.order.vehicle)}` : "ไม่ระบุรถ") : ""].filter(Boolean);
    const vb2 = b.stop?.vehicle ?? null, va2 = a.stop?.vehicle ?? null;
    if (va2 !== vb2) {
      if (!va2) push("unassigned", `ยังไม่ได้ลงรถ (${a.reason ?? "ไม่มีรถที่รับได้"})`);
      else if (!vb2) push("assigned", `ลงรถแล้ว · ${where(a)}${a.fit === "late" ? ` · สาย ${Math.round(a.stop.late)} นาที` : ""}`);
      else push("moved", `${vName(before, vb2)} → ${where(a)}${a.fit === "late" ? ` · สาย ${Math.round(a.stop.late)} นาที` : ""}`);
      if (extra.length) changes.at(-1).text += ` · ${extra.join(" · ")}`;
      continue;
    }
    const lateNow = a.fit === "late" || a.fit === "failed", lateBefore = b.fit === "late" || b.fit === "failed";
    const shift = a.stop && b.stop ? a.stop.arrive - b.stop.arrive : 0;
    if (lateNow && !lateBefore) push("late", `จะสาย ${Math.round(a.stop?.late ?? 0)} นาที · ${where(a)}`);
    else if (!lateNow && lateBefore) push("fixed", `ไม่สายแล้ว · ${where(a)}`);
    else if (extra.length) push("updated", `${extra.join(" · ")}${a.stop ? ` · ${where(a)}` : ""}`);
    else if (Math.abs(shift) >= 20) push("shift", `เวลาถึง ${hhmm(b.stop.arrive)} → ${hhmm(a.stop.arrive)}`);
    else if (Math.abs(shift) >= 1 || (a.stop && b.stop && a.stop.seq !== b.stop.seq)) minor++;
  }
  const ORDER = ["cancelled", "unassigned", "late", "moved", "assigned", "restored", "new", "updated", "fixed", "shift"];
  changes.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind) || x.id.localeCompare(y.id));
  return { before: sum(vb), after: sum(va), changes, minor };
}

// ---------- แปลข้อความแบบออฟไลน์ (กฎภาษาไทยพื้นฐาน) ----------
const RE = {
  unpin: /ไม่ต้อง\s*ระบุรถ|ไม่ระบุรถ|ยกเลิก\s*การ\s*ระบุ\s*รถ|เลิกระบุรถ|รถ(?:คัน)?ไหนก็ได้|คันไหนก็ได้/,
  restore: /คืนสถานะ|เอากลับมา|กลับมาส่ง|ส่งตามเดิม|ยกเลิก\s*การ\s*ยกเลิก|ยังส่งอยู่|เอาเหมือนเดิม/,
  cancel: /ยกเลิก|ไม่เอาแล้ว|งดส่ง|ไม่ต้องส่ง|ไม่รับของ|ไม่สั่งแล้ว|cancel/i,
  on: /ซ่อมเสร็จ|ใช้ได้แล้ว|เปิดใช้|กลับมาวิ่ง|วิ่งได้แล้ว|ใช้รถ.*ด้วย|เพิ่มรถ/,
  off: /เสีย|ซ่อม|ใช้ไม่ได้|ไม่ออก|งดวิ่ง|ปิด\s*(?:ใช้)?|หยุดวิ่ง|ยางแตก|ชน|ไม่มีคนขับ|คนขับลา|คนขับป่วย|ไม่วิ่ง|เครื่องดับ/,
  delay: /ติด|ช้า|สาย|ล่าช้า|เลื่อน|รอ|delay/i,
  move: /ย้าย|โยก|เปลี่ยน(?:ไป)?(?:ใช้)?รถ|ไปกับ|ให้.*ส่ง|ขึ้นรถ|ใส่รถ|ใช้รถ|ต้องไป|เท่านั้น/,
  pinOnly: /เท่านั้น|ต้องใช้|ต้องไป|ประจำ|ตู้เย็น|ห้องเย็น|ให้.*ส่ง/,
  reopt: /จัด(?:เส้นทาง)?ใหม่|optimi[sz]e/i,
};

/** แยกเป็นประโยคย่อย (ขึ้นบรรทัดใหม่ ; และ "และ/แล้วก็/ส่วน") */
const clauses = (t) => t.split(/\n|;|\s+(?:และ|แล้วก็|ส่วน|อีกอย่าง)\s+|(?:^|\s)(?:และ|ส่วน)(?=รถ|SO)/i).map((s) => s.trim()).filter(Boolean);

/**
 * แปลข้อความเป็นคำสั่งแบบออฟไลน์ คืน { actions, unclear, notes }
 * ประโยคที่มีแต่เลขออเดอร์ (เช่น "ยกเลิก SO-0005, SO-0007") ใช้คำสั่งเดียวกับประโยคก่อนหน้า
 */
export function parseCommandOffline(state, text) {
  const t = normText(text).slice(0, 500);
  const actions = [], unclear = [], notes = [];
  let lastIntent = null;
  const add = (a) => { const c = cleanAction(a); if (c && !actions.some((x) => JSON.stringify(x) === JSON.stringify(c))) actions.push(c); };
  for (const cl of clauses(t)) {
    const { ids, ambiguous, noOrder } = findOrders(state, cl);
    notes.push(...ambiguous, ...noOrder.map((n) => `${n} ไม่มีออเดอร์วันนี้`));
    const vs = findVehicles(state.vehicles, cl.replace(/SO[-\s]?\d{1,4}/gi, ""));
    const minutes = findMinutes(cl);
    let intent = null;
    if (ids.length && RE.unpin.test(cl)) intent = "unpin_order";
    else if (ids.length && RE.restore.test(cl)) intent = "restore_order";
    else if (ids.length && RE.cancel.test(cl)) intent = "cancel_order";
    else if (vs.length && !ids.length && RE.on.test(cl)) intent = "vehicle_on";
    else if (vs.length && !ids.length && minutes && RE.delay.test(cl)) intent = "delay";
    else if (vs.length && !ids.length && RE.off.test(cl)) intent = "vehicle_off";
    else if (vs.length >= 2 && !ids.length && RE.move.test(cl)) intent = "move_all";
    else if (ids.length && findWindow(cl.replace(/SO[-\s]?\d{1,4}/gi, ""))) intent = "set_window";
    else if (ids.length && vs.length) intent = RE.pinOnly.test(cl) || !/ย้าย|โยก/.test(cl) ? "pin_order" : "move_order";
    else if (ids.length && lastIntent && /^[\s,SO\d-]*$/i.test(cl.replace(/SO[-\s]?\d{1,4}/gi, ""))) intent = lastIntent;
    else if (RE.reopt.test(cl)) { notes.push("จะจัดเส้นทางใหม่หลังแก้"); continue; }
    if (!intent) { unclear.push(cl); continue; }
    lastIntent = intent;
    if (intent === "move_all") {
      const [from, to] = vs;
      const r = W.planView(state)?.routes.find((x) => x.vehicle === from);
      const p = r && W.simOn(state) ? W.routeProgress(r, state.sim.now).from : 0;
      const list = r?.stops.slice(p) ?? [];
      if (!list.length) unclear.push(`${cl} (${vName(state, from)} ไม่มีงานที่ย้ายได้)`);
      list.forEach((order) => add({ type: "move_order", order, vehicle: to }));
      continue;
    }
    const w = intent === "set_window" ? findWindow(cl.replace(/SO[-\s]?\d{1,4}/gi, "")) : null;
    if (["vehicle_on", "vehicle_off", "delay"].includes(intent)) vs.forEach((vehicle) => add({ type: intent, vehicle, minutes }));
    else ids.forEach((order) => add({ type: intent, order, vehicle: vs[0], ...w }));
  }
  return { actions: actions.slice(0, MAX_ACTIONS), unclear, notes: [...new Set(notes)] };
}

/** ตัวอย่างคำสั่ง (เปลี่ยนตามโหมดวางแผน/จำลอง) */
export function commandExamples(state) {
  const planned = state.orders.filter((o) => o.status === "planned");
  const o1 = planned[4] ?? planned[0], o2 = planned[11] ?? planned[1];
  const shop = o2 ? W.customerOf(state, o2)?.name : "";
  if (W.simOn(state)) return ["รถ 2 ติดหนักที่บางนา 30 นาที", "รถ 3 เสีย ย้ายงานไปคันอื่น", o1 && `ยกเลิก ${o1.id} ร้านปิด`, shop && `${shop} ขอรับหลังบ่ายโมง`].filter(Boolean);
  return ["รถ 3 เสีย ย้ายงานไปคันอื่น", o1 && `ยกเลิก ${o1.id}`, shop && `${shop} ขอเลื่อนเป็นช่วงบ่าย`, o1 && `${o1.id} ให้ไปกับรถ 4 เท่านั้น`, "รถ 1 ออกช้า 45 นาที"].filter(Boolean);
}
