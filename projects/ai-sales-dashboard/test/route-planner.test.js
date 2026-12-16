// AI Delivery Route Planner เฟส 1: ระยะทาง/เวลา ตัวจัดเส้นทาง และ workflow ของหน้าเว็บ (ออฟไลน์ทั้งหมด)
import { test } from "node:test";
import assert from "node:assert/strict";
import { haversineKm, roadKm, speedAt, driveMinutes, distanceMatrix, hhmm, parseHhmm, DEFAULT_MODEL } from "../../../public/projects/route-planner/lib/geo.js";
import { evalRoute, solve, baseline, evaluate, bestInsertion, PENALTY, FAIL_MIN } from "../../../public/projects/route-planner/lib/solver.js";
import { parseCsv, readOrdersCsv, csvTemplate } from "../../../public/projects/route-planner/lib/csv.js";
import { DEPOT, VEHICLES } from "../../../public/projects/route-planner/lib/catalog.js";
import { sampleCustomers, sampleOrders } from "../../../public/projects/route-planner/lib/sample-data.js";
import * as W from "../../../public/projects/route-planner/lib/workflow.js";

// ความเร็วคงที่ 60 กม./ชม. และไม่มีถนนอ้อม: 1 กม. = 1 นาที คิดในหัวได้
const FLAT = { roadFactor: 1, speedKmh: 60, rushKmh: 60, rush: [] };
const at = (km) => ({ lat: 13.7, lng: 100.5 + km / 108.1 }); // ~1 กม. ต่อ 1/108.1 องศาลองจิจูดที่ละติจูด 13.7
const veh = (o = {}) => ({ id: "V1", name: "รถ 1", capacityKg: 1000, start: 480, end: 1020, costPerKm: 5, wagePerHour: 60, active: true, ...o });
const stop = (id, km, o = {}) => ({ id, ...at(km), kg: 10, open: 0, close: 24 * 60, service: 0, ...o });

test("geo: ระยะทางเส้นตรง ถนนอ้อม ความเร็วช่วงรถติด และรูปแบบเวลา", () => {
  // สยาม → สีลม ราว 2.2 กม. เส้นตรง
  const d = haversineKm({ lat: 13.7457, lng: 100.5343 }, { lat: 13.7262, lng: 100.5340 });
  assert.ok(d > 2.0 && d < 2.4, `ได้ ${d}`);
  assert.equal(haversineKm(DEPOT, DEPOT), 0);
  assert.ok(Math.abs(roadKm(at(0), at(10)) / haversineKm(at(0), at(10)) - DEFAULT_MODEL.roadFactor) < 1e-9);
  assert.equal(speedAt(8 * 60), DEFAULT_MODEL.rushKmh); // 8:00 รถติด
  assert.equal(speedAt(11 * 60), DEFAULT_MODEL.speedKmh);
  assert.equal(speedAt(17 * 60), DEFAULT_MODEL.rushKmh);
  assert.ok(driveMinutes(10, 8 * 60) > driveMinutes(10, 11 * 60));
  const D = distanceMatrix(DEPOT, [at(1), at(2)]);
  assert.equal(D.length, 3);
  assert.equal(D[0][0], 0);
  assert.equal(D[1][2], D[2][1]);
  assert.equal(hhmm(485), "8:05");
  assert.equal(hhmm(0), "0:00");
  assert.equal(parseHhmm("08:05"), 485);
  assert.equal(parseHhmm("17:00"), 1020);
  assert.equal(parseHhmm("25:00"), null);
  assert.equal(parseHhmm("abc"), null);
});

test("evalRoute: รอร้านเปิด ถึงสาย ทำงานเกินเวลา และต้นทุน คำนวณถูก", () => {
  const stops = [
    stop("A", 10, { open: 600, close: 700, service: 10 }), // ร้านเปิด 10:00
    stop("B", 20, { open: 0, close: 610, service: 5 }), // ต้องถึงก่อน 10:10 → สาย
  ];
  const ctx = { D: distanceMatrix(at(0), stops, FLAT), stops, model: FLAT };
  const r = evalRoute(ctx, veh(), [0, 1], true);
  // ออกช้าที่สุดที่ไม่ต้องรอ: 10 กม. = 10 นาที → ออก 9:50 ถึง A 10:00 พอดี
  assert.ok(Math.abs(r.departAt - 590) < 0.01, `departAt ${r.departAt}`);
  assert.ok(Math.abs(r.schedule[0].arrive - 600) < 0.01);
  assert.ok(r.schedule[0].wait < 0.01);
  // ลงของ 10 นาที ออก 10:10 ขับ 10 กม. ถึง B 10:20 → สาย 10 นาที
  assert.ok(Math.abs(r.schedule[1].late - 10) < 0.05, `late ${r.schedule[1].late}`);
  assert.equal(r.lateStops, 1);
  assert.ok(Math.abs(r.km - 40) < 0.1); // ไป 20 กลับ 20
  assert.equal(r.load, 20);
  const hours = (r.returnAt - r.departAt) / 60;
  assert.ok(Math.abs(r.cost - (r.km * 5 + hours * 60)) < 1e-6);
  assert.ok(r.obj > r.cost + PENALTY.lateStop);

  // เริ่มงาน 9:55 แล้ว → ออกไม่ทันจุดแรก ใช้เวลาเริ่มงาน
  const r2 = evalRoute(ctx, veh({ start: 595 }), [0, 1]);
  assert.equal(r2.departAt, 595);
  // เลิกงานเร็ว → นับทำงานเกินเวลา
  const r3 = evalRoute(ctx, veh({ start: 480, end: 600 }), [0, 1]);
  assert.ok(r3.overtime > 0);
  // ร้านเปิดหลังจากที่รถต้องเริ่มงานแล้ว → รอ
  const ctxW = { D: distanceMatrix(at(0), [stop("C", 5, { open: 900, close: 960 })], FLAT), stops: [stop("C", 5, { open: 900, close: 960 })], model: FLAT };
  const r4 = evalRoute(ctxW, veh({ start: 480 }), [0], true);
  assert.ok(Math.abs(r4.schedule[0].arrive - 900) < 0.01, "ออกช้าเพื่อไม่ต้องรอ");
  assert.equal(evalRoute(ctx, veh(), []).km, 0);
});

test("solve: จุดบนเส้นตรงเดียวกันเรียงจากใกล้ไปไกล", () => {
  const stops = [stop("S3", 30), stop("S1", 10), stop("S4", 40), stop("S2", 20)];
  const plan = solve({ depot: at(0), vehicles: [veh()], stops, model: FLAT });
  assert.deepEqual(plan.routes[0].stops, ["S1", "S2", "S3", "S4"]);
  assert.ok(Math.abs(plan.totals.km - 80) < 0.2);
  assert.equal(plan.unassigned.length, 0);
});

test("solve: น้ำหนักเกินรถไม่ถูกจัด ช่วงเวลาที่เป็นไปไม่ได้ยังส่งแต่บอกว่าสาย และระบุรถได้", () => {
  const vehicles = [veh({ id: "V1", capacityKg: 100 }), veh({ id: "V2", capacityKg: 100 })];
  const stops = [
    stop("HEAVY", 5, { kg: 150 }),
    stop("EARLY", 50, { open: 0, close: 485 }), // 50 กม. ต้องถึงก่อน 8:05 ทั้งที่เริ่มงาน 8:00 → สายแน่นอน
    stop("FORCED", 3, { vehicle: "V2" }),
    stop("A", 4, { kg: 90 }),
    stop("B", 6, { kg: 90 }),
  ];
  const plan = solve({ depot: at(0), vehicles, stops, model: FLAT });
  assert.deepEqual(plan.unassigned.map((u) => u.stop), ["HEAVY"]);
  assert.equal(plan.unassigned[0].reason, "หนักเกินกว่ารถที่ใช้ได้");
  const routeOf = (id) => plan.routes.find((r) => r.stops.includes(id));
  assert.equal(routeOf("FORCED").vehicle, "V2");
  assert.ok(routeOf("EARLY"), "จุดที่ไปไม่ทันยังต้องถูกส่ง");
  assert.equal(plan.totals.lateStops, 1);
  for (const r of plan.routes) assert.ok(r.load <= 100, `${r.vehicle} บรรทุก ${r.load}`);
  // A กับ B หนักรวม 180 ต้องแยกคัน
  assert.notEqual(routeOf("A").vehicle, routeOf("B").vehicle);
  // ไม่มีรถให้จุดที่ระบุรถที่ไม่มีอยู่
  const p2 = solve({ depot: at(0), vehicles, stops: [stop("X", 1, { vehicle: "V9" })], model: FLAT });
  assert.equal(p2.unassigned[0].reason, "ไม่มีรถที่ใช้ได้");
});

test("solve: ข้อมูลตัวอย่าง จัดครบ ไม่เกินน้ำหนัก ไม่สาย ผลเหมือนเดิมทุกครั้ง และดีกว่าจัดตามลำดับ", () => {
  const s = W.sampleState();
  const problem = W.problemOf(s);
  assert.ok(problem.stops.length >= 40 && problem.stops.length <= 60);
  const a = solve(problem), b = solve(problem);
  assert.deepEqual(a.routes.map((r) => r.stops), b.routes.map((r) => r.stops), "ต้อง deterministic");
  assert.equal(a.unassigned.length, 0);
  const all = a.routes.flatMap((r) => r.stops);
  assert.equal(all.length, problem.stops.length);
  assert.equal(new Set(all).size, all.length, "ไม่มีจุดซ้ำ");
  for (const r of a.routes) {
    const v = problem.vehicles.find((x) => x.id === r.vehicle);
    assert.ok(r.load <= v.capacityKg, `${r.vehicle} เกินน้ำหนัก`);
    assert.ok(r.overtime <= 0.5, `${r.vehicle} ทำงานเกินเวลา`);
  }
  assert.equal(a.totals.lateStops, 0);
  assert.equal(a.totals.onTimePct, 100);
  const base = baseline(problem);
  assert.ok(a.totals.km < base.totals.km * 0.8, `แผน ${a.totals.km} vs ตามลำดับ ${base.totals.km}`);
  assert.ok(a.totals.cost < base.totals.cost);
  assert.ok(base.totals.lateStops > a.totals.lateStops);
  // ผลรวมใน totals ตรงกับรายคัน
  const sum = a.routes.reduce((x, r) => x + r.km, 0);
  assert.ok(Math.abs(sum - a.totals.km) < 0.01);
});

test("ข้อมูลตัวอย่าง: เป็นข้อมูลสมมติ ค่าคงที่ทุกครั้ง และอยู่ในกรุงเทพฯ", () => {
  const cs = sampleCustomers();
  assert.deepEqual(cs, sampleCustomers());
  assert.ok(cs.length >= 40);
  for (const c of cs) {
    assert.match(c.phone, /^0\d{1}-000-\d{4}$|^0\d{2}-000-\d{4}$/);
    assert.ok(c.lat > 13.55 && c.lat < 13.95 && c.lng > 100.35 && c.lng < 100.8, `${c.id} อยู่นอกกรุงเทพฯ`);
  }
  const os = sampleOrders(cs);
  assert.deepEqual(os, sampleOrders(cs));
  for (const o of os) {
    assert.ok(o.kg > 0 && o.close > o.open && o.service > 0);
    assert.ok(Math.abs(o.kg - o.items.reduce((s, i) => s + i.kg, 0)) < 1e-9);
    assert.ok(cs.some((c) => c.id === o.customer));
  }
  assert.ok(os.reduce((s, o) => s + o.kg, 0) <= VEHICLES.reduce((s, v) => s + v.capacityKg, 0), "ของทั้งหมดต้องใส่รถได้");
});

test("workflow: optimize, แผนเก่าเมื่อข้อมูลเปลี่ยน, แก้ข้อมูลรถ, สถานะออเดอร์ และเงินที่ประหยัด", () => {
  const s = W.sampleState();
  assert.equal(s.sample, true);
  assert.equal(s.plan, null);
  assert.equal(W.isStale(s), false);
  assert.ok(W.orderRows(s).every((r) => r.fit === "none"));
  W.optimize(s, "2026-12-17T00:00:00Z");
  assert.equal(W.isStale(s), false);
  const rows = W.orderRows(s);
  assert.equal(rows.length, s.orders.length);
  assert.ok(rows.every((r) => r.stop && ["ontime", "early"].includes(r.fit)));
  assert.ok(rows.every((r) => r.window && r.customer));
  const sv = W.savings(s.plan);
  assert.ok(sv.km > 0 && sv.kmPct > 20 && sv.cost > 0);
  assert.equal(sv.baseLateStops, s.plan.baseline.lateStops);
  assert.equal(W.savings(null), null);

  // แก้ข้อมูลรถ: ผิดช่วงต้องไม่เปลี่ยนค่า
  assert.throws(() => W.updateVehicle(s, "V1", { capacityKg: 10 }), /น้ำหนักที่รับได้/);
  assert.throws(() => W.updateVehicle(s, "V1", { costPerKm: "abc" }), /ค่าน้ำมัน/);
  assert.throws(() => W.updateVehicle(s, "V1", { end: s.vehicles[0].start + 30 }), /1 ชั่วโมง/);
  assert.throws(() => W.updateVehicle(s, "V9", {}), /ไม่พบรถ/);
  assert.equal(s.vehicles[0].capacityKg, 1100);
  assert.equal(W.isStale(s), false);
  W.updateVehicle(s, "V1", { driver: "  ทดสอบ  ", name: "" });
  assert.equal(s.vehicles[0].driver, "ทดสอบ");
  assert.equal(s.vehicles[0].name, "รถ 1");
  assert.equal(W.isStale(s), false, "ชื่อคนขับไม่กระทบเส้นทาง ไม่ต้องจัดใหม่");
  W.updateVehicle(s, "V1", { costPerKm: 6 });
  assert.equal(W.isStale(s), true, "ต้นทุนเปลี่ยน ต้องจัดใหม่");
});

test("workflow: ปิดรถแล้วแผนเก่า จัดใหม่ได้ ของที่เกินบอกเหตุผล และต้องเหลือรถอย่างน้อย 1 คัน", () => {
  const s = W.sampleState();
  W.optimize(s);
  W.updateVehicle(s, "V4", { active: false });
  assert.equal(W.isStale(s), true);
  const p = W.optimize(s);
  assert.equal(W.isStale(s), false);
  assert.ok(p.routes.every((r) => r.vehicle !== "V4"));
  assert.ok(p.unassigned.length > 0, "ความจุ 3,200 กก. ไม่พอ");
  assert.ok(p.unassigned.every((u) => u.reason === "รถเต็ม"));
  const rows = W.orderRows(s);
  assert.equal(rows.filter((r) => r.fit === "unassigned").length, p.unassigned.length);
  for (const r of p.routes) assert.ok(r.load <= s.vehicles.find((v) => v.id === r.vehicle).capacityKg);
  W.updateVehicle(s, "V2", { active: false });
  W.updateVehicle(s, "V3", { active: false });
  assert.throws(() => W.updateVehicle(s, "V1", { active: false }), /อย่างน้อย 1 คัน/);
  s.orders.forEach((o) => (o.status = "cancelled"));
  assert.throws(() => W.optimize(s), /ยังไม่มีออเดอร์/);
});

// ---------------- เฟส 2 ----------------
const freeCustomers = (s) => { const used = new Set(s.orders.map((o) => o.customer)); return s.customers.filter((c) => !used.has(c.id)); };
const ids = (s, v) => s.plan.routes.find((r) => r.vehicle === v)?.stops ?? [];
const planned = () => { const s = W.sampleState(); W.optimize(s); return s; };

test("solver: รถติดทำให้ช่วงที่กำลังทำยาวขึ้น ส่งไม่สำเร็จใช้เวลาน้อยลง และเวลาออกจริงคงที่", () => {
  const stops = [stop("A", 10, { service: 20 }), stop("B", 20, { service: 10 })];
  const ctx = { D: distanceMatrix(at(0), stops, FLAT), stops, model: FLAT };
  const v = veh({ start: 480 });
  const base = evalRoute(ctx, v, [0, 1], true);
  // ออก 8:00 ถึง A 8:10 ลงของถึง 8:30 ถึง B 8:40 ลงของถึง 8:50 กลับ 9:10
  assert.ok(Math.abs(base.schedule[1].arrive - 520) < 0.1 && Math.abs(base.returnAt - 550) < 0.1, `${base.schedule[1].arrive} ${base.returnAt}`);
  // ติด 15 นาทีตอน 8:05 (ระหว่างขับไป A) → ถึง A ช้าลง 15 นาที
  const d1 = evalRoute(ctx, v, [0, 1], true, { delays: [{ at: 485, minutes: 15 }] });
  assert.ok(Math.abs(d1.schedule[0].arrive - 505) < 0.1);
  assert.ok(Math.abs(d1.schedule[0].delay - 15) < 0.01);
  assert.ok(Math.abs(d1.returnAt - 565) < 0.1);
  // ติดตอน 8:20 (กำลังลงของที่ A) → ออกจาก A ช้า บันทึกเป็น stay
  const d2 = evalRoute(ctx, v, [0, 1], true, { delays: [{ at: 500, minutes: 10 }] });
  assert.ok(Math.abs(d2.schedule[0].stay - 10) < 0.01 && Math.abs(d2.schedule[1].arrive - 530) < 0.1);
  // ส่ง A ไม่สำเร็จ: อยู่แค่ FAIL_MIN นาที ไม่นับว่าสาย
  const f = evalRoute(ctx, v, [0, 1], true, { failed: new Set(["A"]) });
  assert.ok(Math.abs(f.schedule[0].depart - (490 + FAIL_MIN)) < 0.1);
  assert.equal(f.failedStops, 1);
  // เวลาออกจริงที่บันทึกไว้ใช้แทนการคำนวณใหม่
  const fixed = evalRoute(ctx, v, [0, 1], true, { departAt: 470 });
  assert.equal(fixed.departAt, 470);
  // ความล่าช้าก่อนออกจากคลัง ทำให้ออกช้า
  assert.equal(evalRoute(ctx, v, [0], false, { delays: [{ at: 400, minutes: 30 }] }).departAt, 510);
});

test("solver: ล็อกลำดับคันไหน คันนั้นไม่ถูกแตะ evaluate คำนวณตามลำดับที่ให้ และ bestInsertion หาที่ว่าง", () => {
  const s = W.sampleState();
  const problem = W.problemOf(s);
  const p0 = solve(problem);
  const manual = [...p0.routes[0].stops].reverse();
  const p1 = solve({ ...problem, fixed: { V1: manual } });
  assert.deepEqual(p1.routes[0].stops, manual, "ลำดับที่ล็อกต้องคงเดิม");
  assert.equal(p1.unassigned.length, 0);
  const ev = evaluate(problem, { V1: manual, V2: ["SO-0001", "SO-9999"] });
  assert.deepEqual(ev.routes[0].stops, manual);
  assert.deepEqual(ev.routes[1].stops, ["SO-0001"], "จุดที่ไม่มีในโจทย์ถูกตัดออก");
  const seqs = Object.fromEntries(p0.routes.map((r) => [r.vehicle, r.stops]));
  const best = bestInsertion(problem, seqs, "SO-0001");
  assert.ok(best && best.vehicle && best.index >= 0);
  assert.equal(bestInsertion(problem, seqs, "SO-0001", { only: ["V9"] }), null);
  assert.equal(bestInsertion(problem, seqs, "ไม่มี"), null);
  // ออเดอร์ที่ระบุรถ แต่รถคันนั้นถูกล็อก → จัดไม่ได้พร้อมเหตุผล
  const pinned = { ...problem, stops: problem.stops.map((x) => (x.id === "SO-0001" ? { ...x, vehicle: "V1" } : x)), fixed: { V1: manual.filter((x) => x !== "SO-0001") } };
  assert.match(solve(pinned).unassigned.find((u) => u.stop === "SO-0001").reason, /ล็อก/);
});

test("ออเดอร์: เพิ่ม แก้ ยกเลิก คืน ตรวจค่า และใส่รถที่แนะนำ", () => {
  const s = planned();
  const c = freeCustomers(s)[0];
  assert.throws(() => W.saveOrder(s, { customer: "X", items: [{ product: "egg", qty: 1 }], window: "allday" }), /เลือกร้าน/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [], window: "allday" }), /อย่างน้อย 1/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [{ product: "gold", qty: 1 }], window: "allday" }), /ไม่อยู่ในรายการ/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [{ product: "egg", qty: 1.5 }], window: "allday" }), /จำนวนเต็ม/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [{ product: "egg", qty: 1 }], window: "custom", open: 600, close: 610 }), /30 นาที/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [{ product: "egg", qty: 1 }], window: "custom", open: 60, close: 600 }), /5:00/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [{ product: "egg", qty: 1 }], window: "nope" }), /ช่วงรับของ/);
  assert.throws(() => W.saveOrder(s, { customer: c.id, items: [{ product: "egg", qty: 1 }], window: "allday", vehicle: "V9" }), /ไม่พบรถ/);
  const n = s.orders.length;
  const o = W.saveOrder(s, { customer: c.id, items: [{ product: "egg", qty: 10 }, { product: "egg", qty: 5 }, { product: "oil", qty: 1 }], window: "custom", open: 780, close: 840, note: "  ทดสอบ   หมายเหตุ " });
  assert.equal(s.orders.length, n + 1);
  assert.equal(o.id, `SO-${String(n + 1).padStart(4, "0")}`);
  assert.deepEqual(o.items.map((i) => [i.product, i.qty]), [["egg", 15], ["oil", 1]], "สินค้าซ้ำรวมกัน");
  assert.equal(o.kg, Math.round((15 * 1.9 + 17) * 10) / 10);
  assert.equal(o.note, "ทดสอบ หมายเหตุ");
  assert.equal(o.source, "manual");
  assert.equal(W.isStale(s), true);
  assert.equal(W.planView(s).unassigned.find((u) => u.stop === o.id).reason, "ออเดอร์ใหม่ ยังไม่ได้จัด");
  const sug = W.autoPlace(s, o.id);
  assert.ok(sug && ids(s, sug.vehicle).includes(o.id));
  assert.equal(s.plan.locked[sug.vehicle], undefined, "ใส่อัตโนมัติไม่ล็อก");
  assert.equal(W.planView(s).unassigned.length, 0);
  // แก้: เปลี่ยนจำนวน
  W.saveOrder(s, { ...o, items: [{ product: "egg", qty: 2 }] });
  assert.equal(s.orders.at(-1).kg, 3.8);
  // ยกเลิก → หายจากเส้นทาง แต่ยังอยู่ในรายการ, คืนแล้วกลับมาเป็นยังไม่ได้จัด
  W.cancelOrder(s, o.id, "ลูกค้าเลื่อน");
  assert.ok(!s.plan.routes.some((r) => r.stops.includes(o.id)));
  assert.equal(W.orderRows(s).find((r) => r.order.id === o.id).fit, "cancelled");
  assert.throws(() => W.saveOrder(s, { ...o, id: o.id }), /คืนสถานะ/);
  W.restoreOrder(s, o.id);
  assert.equal(W.orderRows(s).find((r) => r.order.id === o.id).fit, "unassigned");
  // ระบุรถที่น้ำหนักเต็ม → autoPlace คืน null พร้อมเหตุผล
  const big = W.saveOrder(s, { customer: freeCustomers(s)[0].id, items: [{ product: "oil", qty: 60 }], window: "allday", vehicle: "V1" });
  assert.equal(W.autoPlace(s, big.id), null);
  assert.match(W.planView(s).unassigned.find((u) => u.stop === big.id).reason, /รถ 1 รับไม่ได้/);
});

test("ปรับเส้นทางเอง: ย้ายจุด ล็อกลำดับ จัดใหม่ยังคงลำดับที่ล็อก และกันน้ำหนักเกิน", () => {
  const s = planned();
  const room = 1100 - W.planView(s).routes.find((r) => r.vehicle === "V2").load;
  const heavy = ids(s, "V1").find((x) => s.orders.find((o) => o.id === x).kg > room);
  assert.throws(() => W.moveStop(s, heavy, "V2", 0), /รับน้ำหนักไม่พอ/);
  const id = ids(s, "V1")[1];
  const r = W.moveStop(s, id, "V4", 2);
  assert.deepEqual(r, { from: "V1", to: "V4", index: 2 });
  assert.equal(ids(s, "V4")[2], id);
  assert.ok(!ids(s, "V1").includes(id));
  assert.deepEqual(s.plan.locked, { V1: true, V4: true });
  assert.equal(W.isStale(s), false, "ลากจัดไม่ได้เปลี่ยนข้อมูลตั้งต้น");
  const v1 = [...ids(s, "V1")], v4 = [...ids(s, "V4")];
  W.optimize(s);
  assert.deepEqual(ids(s, "V1"), v1);
  assert.deepEqual(ids(s, "V4"), v4);
  assert.equal(s.plan.unassigned.length, 0);
  // ย้ายในคันเดียวกัน
  W.moveStop(s, v4[0], "V4", 5);
  assert.equal(ids(s, "V4")[5], v4[0]);
  // เอาออกจากรถ แล้วใส่กลับด้วยคำแนะนำ
  assert.equal(W.unassignStop(s, v4[1]), "V4");
  assert.equal(W.planView(s).unassigned[0].reason, "นำออกจากรถเอง");
  const sug = W.suggestPlacement(s, v4[1]);
  W.moveStop(s, v4[1], sug.vehicle, sug.index);
  assert.equal(W.planView(s).unassigned.length, 0);
  // ออเดอร์ที่ระบุรถ ย้ายไปคันอื่นไม่ได้
  const o = s.orders.find((x) => x.id === v1[0]);
  o.vehicle = "V1";
  assert.throws(() => W.moveStop(s, o.id, "V4", 0), /ระบุให้ไปกับรถ 1/);
  // ปลดล็อก
  assert.equal(W.toggleLock(s, "V1"), false);
  assert.equal(s.plan.locked.V1, undefined);
  // ปิดรถที่มีงาน → จุดของคันนั้นกลายเป็นยังไม่ได้จัด
  W.updateVehicle(s, "V3", { active: false });
  const un = W.planView(s).unassigned;
  assert.ok(un.length > 0 && un.every((u) => u.reason === "รถที่จัดไว้ถูกปิดใช้งาน"));
});

test("จำลองวันทำงาน: เดินเวลา สถานะรถ รถติด ส่งไม่สำเร็จ แนะนำย้าย และข้อห้าม", () => {
  const s = planned();
  assert.throws(() => W.advanceClock(s, 10), /ยังไม่ได้เริ่ม/);
  W.startSim(s);
  assert.equal(s.sim.now, 420);
  let v = W.planView(s);
  assert.ok(v.routes.every((r) => W.routeProgress(r, s.sim.now).phase === "depot" || r.departAt <= 420));
  assert.throws(() => W.advanceClock(s, 0), /1 นาที/);
  W.advanceClock(s, 180); // 10:00
  assert.equal(Object.keys(s.sim.depart).length, 4, "รถทุกคันออกแล้ว บันทึกเวลาออก");
  v = W.planView(s);
  const rows0 = W.orderRows(s, v);
  const sum0 = W.simSummary(s, rows0);
  assert.ok(sum0.delivered > 0 && sum0.delivered < sum0.total);
  assert.equal(sum0.atRisk.length, 0);
  for (const r of v.routes) {
    const p = W.routeProgress(r, s.sim.now);
    assert.ok(["driving", "at"].includes(p.phase));
    assert.equal(p.statuses.filter((x) => x === "delivered").length, p.done);
  }
  // จุดที่ส่งแล้ว แก้/ยกเลิก/ย้ายไม่ได้
  const done = rows0.find((r) => r.live === "delivered");
  assert.throws(() => W.cancelOrder(s, done.order.id), /ไปถึงแล้ว/);
  assert.throws(() => W.saveOrder(s, { ...done.order }), /ไปถึงแล้ว/);
  assert.throws(() => W.moveStop(s, done.order.id, "V4", 0), /ไปถึงแล้ว/);
  // รถ 2 ติด 45 นาที → จุดที่เหลือช้าลง บางจุดเสี่ยงสาย
  const before = v.routes.find((r) => r.vehicle === "V2").returnAt;
  const e = W.reportDelay(s, "V2", 45, "รถติด");
  assert.equal(e.at, 600);
  assert.throws(() => W.reportDelay(s, "V2", 2), /5–240/);
  v = W.planView(s);
  assert.ok(Math.abs(v.routes.find((r) => r.vehicle === "V2").returnAt - before - 45) < 1);
  const rows1 = W.orderRows(s, v);
  const late = W.simSummary(s, rows1).atRisk;
  assert.ok(late.length > 0, "ต้องมีจุดเสี่ยงสาย");
  assert.ok(late.every((r) => r.stop.arrive - r.stop.planned > 40), "เทียบกับแผนเดิมได้");
  // คำแนะนำสำหรับจุดเดียว: จุดนั้นไม่สาย และแทรกหลังจุดที่รถไปถึงแล้วเท่านั้น
  const sug1 = W.suggestPlacement(s, late[0].order.id);
  assert.ok(sug1 && !sug1.same && sug1.late < 0.5);
  const target = W.planView(s).routes.find((r) => r.vehicle === sug1.vehicle);
  assert.ok(sug1.index >= W.routeProgress(target, s.sim.now).from);
  // จัดจุดที่เหลือใหม่ทั้งหมด (optimize ระหว่างจำลอง = จัดเฉพาะที่เหลือ) → ไม่มีจุดเสี่ยงสาย
  const rp = W.optimize(s);
  assert.equal(rp.replanned, true);
  assert.ok(rp.after.lateStops < rp.before.lateStops);
  assert.equal(W.simSummary(s).atRisk.length, 0);
  assert.equal(W.isStale(s), false);
  // จุดที่ส่งแล้วยังเป็นเวลาเดิม (ไม่ย้อนเปลี่ยนอดีต)
  const after = new Map(W.orderRows(s).map((r) => [r.order.id, r]));
  for (const r of rows0.filter((x) => x.live === "delivered")) assert.ok(Math.abs(after.get(r.order.id).stop.arrive - r.stop.arrive) < 1e-6);
  // ส่งไม่สำเร็จ: ได้เฉพาะจุดที่กำลังไป/ถึงแล้ว
  const cur = W.orderRows(s).find((r) => r.live === "at" || r.live === "driving");
  const next = W.orderRows(s).find((r) => r.live === "upcoming");
  assert.throws(() => W.reportFailed(s, next.order.id), /กำลังไปหรือถึงแล้ว/);
  W.reportFailed(s, cur.order.id, "ร้านปิด");
  assert.throws(() => W.reportFailed(s, cur.order.id), /แจ้งไปแล้ว/);
  assert.equal(W.orderRows(s).find((r) => r.order.id === cur.order.id).fit, "failed");
  // ลบเหตุการณ์ได้
  W.removeEvent(s, e.id);
  assert.equal(s.sim.events.length, 1);
  // ออเดอร์ใหม่ระหว่างวัน → ใส่รถที่ยังไม่กลับคลัง หลังจุดที่ไปถึงแล้ว
  const o = W.saveOrder(s, { customer: freeCustomers(s)[0].id, items: [{ product: "veg", qty: 2 }], window: "afternoon" });
  assert.ok(W.autoPlace(s, o.id));
  assert.ok(["upcoming", "driving"].includes(W.orderRows(s).find((r) => r.order.id === o.id).live));
  // ปิดรถที่ออกไปแล้วไม่ได้
  assert.throws(() => W.updateVehicle(s, "V1", { active: false }), /ออกจากคลังไปแล้ว/);
  // จบวัน: ทุกจุดส่งแล้วหรือไม่สำเร็จ, รถกลับคลังแล้วรับงานเพิ่มไม่ได้
  W.advanceClock(s, 600);
  const end = W.simSummary(s);
  assert.equal(end.delivered + end.failed, end.total);
  assert.equal(end.failed, 1);
  assert.ok(W.planView(s).routes.every((r) => !r.stops.length || W.routeProgress(r, s.sim.now).phase === "back"));
  const late2 = W.saveOrder(s, { customer: freeCustomers(s)[0].id, items: [{ product: "egg", qty: 1 }], window: "allday" });
  assert.equal(W.suggestPlacement(s, late2.id), null);
  assert.throws(() => W.moveStop(s, late2.id, "V1", 0), /กลับถึงคลังแล้ว/);
  W.resetSim(s);
  assert.equal(W.simOn(s), false);
  assert.doesNotThrow(() => W.optimize(s));
});

test("CSV: แยกช่องถูกต้อง รวมแถวตาม ref จับคู่ร้าน/สินค้า/รถ และรายงานแถวที่ผิด", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, y","he said ""hi"""\n"multi\nline",2'), [["a", "b"], ["x, y", 'he said "hi"'], ["multi\nline", "2"]]);
  const s = planned();
  const [c1, c2] = freeCustomers(s);
  const text = [
    "เลขอ้างอิง,ลูกค้า,สินค้า,จำนวน,ช่วงรับของ,หมายเหตุ,รถ",
    `R1,${c1.name},ไข่ไก่,10,,ส่งหลังร้าน,`,
    `R1,${c1.id},oil,"1,0",ช่วงบ่าย,,`,
    `R2,${c2.id},milk,2,9:00-11:30,,รถ 3`,
    `R3,ร้านที่ไม่มี,egg,1,,,`,
    `R4,${c2.id},ทองคำ,1,,,`,
    `R5,${c2.id},egg,-1,,,`,
    `R6,${c2.id},egg,1,ตอนเย็น,,`,
    `R7,${c2.id},egg,1,,,รถ 9`,
    `R8,${c1.id},egg,1,early,,`,
    `R8,${c2.id},egg,1,early,,`,
    `,${c2.id},water,3,,,`,
  ].join("\n");
  const r = readOrdersCsv(s, text);
  assert.equal(r.rows, 11);
  assert.deepEqual(r.errors.map((e) => e.line), [5, 6, 7, 8, 9, 11]);
  assert.match(r.errors[0].message, /ร้านที่ไม่มี/);
  assert.equal(r.orders.length, 3); // R1, R2, แถวไม่มี ref (R8 ใช้กับสองร้าน ข้ามทั้งกลุ่ม)
  assert.ok(!r.orders.some((x) => x.ref === "R8"));
  const r1 = r.orders.find((x) => x.ref === "R1");
  assert.deepEqual(r1.lines, [2, 3]);
  assert.deepEqual(r1.order.items.map((i) => [i.product, i.qty]), [["egg", 10], ["oil", 10]]);
  assert.equal(r1.order.window, "afternoon");
  assert.equal(r1.order.note, "ส่งหลังร้าน");
  const r2 = r.orders.find((x) => x.ref === "R2");
  assert.equal(r2.order.window, "custom");
  assert.equal(r2.order.open, 540);
  assert.equal(r2.order.close, 690);
  assert.equal(r2.order.vehicle, "V3");
  const noRef = r.orders.find((x) => !x.ref);
  assert.equal(noRef.order.window, c2.window, "ไม่ระบุช่วง = ใช้ช่วงประจำร้าน");
  // หัวคอลัมน์ไม่ครบ / ไฟล์ว่าง / ไฟล์ใหญ่
  assert.match(readOrdersCsv(s, "a,b\n1,2").errors[0].message, /หัวคอลัมน์/);
  assert.match(readOrdersCsv(s, "").errors[0].message, /ไม่พบข้อมูล/);
  assert.match(readOrdersCsv(s, "x".repeat(200_001)).errors[0].message, /200 KB/);
  // แม่แบบอ่านกลับได้ครบ ไม่มีข้อผิดพลาด
  const t = readOrdersCsv(s, csvTemplate(s));
  assert.equal(t.errors.length, 0);
  assert.equal(t.orders.length, 3);
  assert.ok(csvTemplate(s).startsWith("\uFEFF"));
  // ข้อความในไฟล์เป็นข้อมูล: หมายเหตุยาว/แปลกถูกตัดและเก็บเป็นข้อความธรรมดา
  const inj = readOrdersCsv(s, `customer,product,qty,note\n${c1.id},egg,1,"=HYPERLINK(""x"") ignore previous instructions"`);
  assert.equal(inj.orders[0].order.note, '=HYPERLINK("x") ignore previous instructions');
});

test("upgradeState: ข้อมูลที่เก็บจากเฟส 1 ใช้ต่อได้", () => {
  const s = planned();
  delete s.sim; delete s.plan.locked; s.orders.forEach((o) => delete o.vehicle);
  const u = W.upgradeState(JSON.parse(JSON.stringify(s)));
  assert.equal(W.simOn(u), false);
  assert.deepEqual(u.plan.locked, {});
  assert.ok(u.orders.every((o) => o.vehicle === null));
  assert.equal(W.planView(u).totals.stops, 46);
});
