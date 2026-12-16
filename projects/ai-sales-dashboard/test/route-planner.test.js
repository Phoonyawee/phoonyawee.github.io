// AI Delivery Route Planner เฟส 1: ระยะทาง/เวลา ตัวจัดเส้นทาง และ workflow ของหน้าเว็บ (ออฟไลน์ทั้งหมด)
import { test } from "node:test";
import assert from "node:assert/strict";
import { haversineKm, roadKm, speedAt, driveMinutes, distanceMatrix, hhmm, parseHhmm, DEFAULT_MODEL } from "../../../public/projects/route-planner/lib/geo.js";
import { evalRoute, solve, baseline, PENALTY } from "../../../public/projects/route-planner/lib/solver.js";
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
