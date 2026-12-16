// จัดเส้นทางรถส่งของหลายคัน (Vehicle Routing Problem with Time Windows แบบย่อ)
// 1) สร้างคำตอบแรกด้วย regret insertion: จุดไหน "ถ้าไม่ได้ที่ดีที่สุดจะเสียมาก" ได้ลงก่อน
// 2) ปรับปรุงด้วย local search: ย้ายจุด (relocate), สลับจุดข้ามคัน (swap), กลับลำดับช่วง (2-opt)
// น้ำหนักเกินรถห้ามเด็ดขาด ส่วนไปถึงหลังเวลาที่ลูกค้าสะดวก และกลับคลังหลังเลิกงาน ทำได้แต่โดนค่าปรับสูง
// ไม่ใช้ค่าสุ่ม: ข้อมูลเดิมได้ผลเดิมทุกครั้ง (เทสและหน้าเว็บเห็นตรงกัน)
import { distanceMatrix, driveMinutes, DEFAULT_MODEL } from "./geo.js";

/** ค่าปรับที่ใช้ตัดสินใจ (บาท) ไม่นับเป็นต้นทุนจริงในรายงาน */
export const PENALTY = { latePerMin: 40, lateStop: 300, overtimePerMin: 8 };
/** เวลาที่เสียที่จุดซึ่งส่งไม่สำเร็จ (ไปถึง ติดต่อไม่ได้ แล้วออกต่อ) */
export const FAIL_MIN = 5;
const EPS = 1e-6;

/**
 * คำนวณตารางเวลาและต้นทุนของรถหนึ่งคันตามลำดับ seq (index ของ stops)
 * รถออกจากคลังช้าที่สุดเท่าที่ยังไม่ต้องรอที่จุดแรก (แต่ไม่ก่อนเวลาเริ่มงาน)
 * live (ใช้ตอนจำลองวันทำงาน): departAt = เวลาออกที่เกิดขึ้นจริงแล้ว, notBefore = ถ้ายังไม่ออก ออกได้เร็วสุดเมื่อไร,
 *   delays = [{at, minutes}] รถติด/ล่าช้า ณ เวลา at ทำให้ช่วงที่กำลังทำอยู่ยาวขึ้น,
 *   failed = Set ของรหัสจุดที่ส่งไม่สำเร็จ (อยู่ที่จุดนั้นแค่ FAIL_MIN นาที)
 */
export function evalRoute(ctx, v, seq, detail = false, live = null) {
  const { D, stops, model } = ctx;
  if (!seq.length) return { obj: 0, cost: 0, km: 0, load: 0, late: 0, lateStops: 0, failedStops: 0, overtime: 0, over: 0, departAt: null, plannedDepart: null, returnAt: null, driveMin: 0, waitMin: 0, delayMin: 0, schedule: [] };
  let load = 0;
  for (const i of seq) load += stops[i].kg;
  const first = stops[seq[0]], firstKm = D[0][seq[0] + 1];
  let t = v.start;
  if (live?.departAt != null) t = live.departAt;
  else {
    if (t + driveMinutes(firstKm, t, model) < first.open) {
      const lead = driveMinutes(firstKm, first.open - driveMinutes(firstKm, t, model), model);
      t = Math.max(v.start, first.open - lead);
    }
    if (live?.notBefore != null) t = Math.max(t, live.notBefore); // ยังไม่ออก: ออกได้เร็วสุดคือตอนนี้
  }
  const plannedDepart = t;
  // ความล่าช้าที่เกิดก่อนเวลาสิ้นสุดของช่วงที่กำลังทำ จะต่อช่วงนั้นให้ยาวขึ้น
  const delays = live?.delays?.length ? live.delays : null;
  let di = 0, delayMin = 0;
  const hold = (x) => {
    if (delays) while (di < delays.length && delays[di].at < x) { x += delays[di].minutes; delayMin += delays[di].minutes; di++; }
    return x;
  };
  t = hold(t);
  const departAt = t;
  let at = 0, km = 0, driveMin = 0, waitMin = 0, late = 0, lateStops = 0, failedStops = 0;
  const schedule = detail ? [] : null;
  for (const i of seq) {
    const s = stops[i], d = D[at][i + 1], m = driveMinutes(d, t, model);
    const failed = !!live?.failed?.has(s.id);
    const arrive = hold(t + m), start = Math.max(arrive, s.open), lateBy = Math.max(0, arrive - s.close);
    km += d; driveMin += arrive - t; waitMin += start - arrive;
    if (failed) failedStops += 1;
    else if (lateBy > 0) { late += lateBy; lateStops += 1; }
    const done = start + (failed ? FAIL_MIN : s.service), leave = hold(done);
    if (detail) schedule.push({ stop: s.id, km: d, drive: arrive - t, delay: arrive - t - m, arrive, start, wait: start - arrive, late: failed ? 0 : lateBy, depart: leave, stay: leave - done, failed });
    t = leave;
    at = i + 1;
  }
  const back = D[at][0], backMin = driveMinutes(back, t, model);
  const returnAt = hold(t + backMin);
  km += back; driveMin += returnAt - t;
  const overtime = Math.max(0, returnAt - v.end);
  const over = Math.max(0, load - v.capacityKg);
  const cost = km * v.costPerKm + ((returnAt - departAt) / 60) * v.wagePerHour;
  const obj = cost + late * PENALTY.latePerMin + lateStops * PENALTY.lateStop + overtime * PENALTY.overtimePerMin + over * 1e6;
  return { obj, cost, km, load, late, lateStops, failedStops, overtime, over, departAt, plannedDepart, returnAt, driveMin, waitMin, delayMin, schedule, backKm: back, backMin: returnAt - t };
}

const insertAt = (seq, p, x) => [...seq.slice(0, p), x, ...seq.slice(p)];
const removeAt = (seq, p) => [...seq.slice(0, p), ...seq.slice(p + 1)];

function context({ depot, vehicles, stops, model = DEFAULT_MODEL, fixed = null, prefix = null, live = null }) {
  // fixed = { รหัสรถ: [รหัสจุด] } เส้นทางที่ล็อกลำดับไว้ ตัวจัดเส้นทางห้ามแตะ
  // prefix = { รหัสรถ: [รหัสจุด] } จุดต้นเส้นทางที่รถไปมาแล้ว (จัดใหม่ระหว่างวัน) ต้องอยู่ที่เดิม จัดได้เฉพาะต่อจากนั้น
  const frozen = new Set(fixed ? vehicles.map((v, k) => (fixed[v.id] ? k : -1)).filter((k) => k >= 0) : []);
  return { D: distanceMatrix(depot, stops, model), stops, vehicles, model, fixed, frozen, prefix, pre: vehicles.map((v) => prefix?.[v.id]?.length ?? 0), lv: vehicles.map((v) => liveFor(live, v.id)) };
}
const liveFor = (live, id) => (live ? { departAt: live.depart?.[id], notBefore: live.notBefore, delays: (live.delays ?? []).filter((d) => d.vehicle === id).sort((a, b) => a.at - b.at), failed: live.failed } : null);
const ev = (ctx, k, seq, detail = false) => evalRoute(ctx, ctx.vehicles[k], seq, detail, ctx.lv[k]);
/** จุดนี้ไปกับรถคันนี้ได้ไหม (ระบุรถไว้ = ต้องคันนั้น, รถที่ล็อกลำดับไว้รับงานเพิ่มไม่ได้) */
const allowed = (ctx, i, k) => !ctx.frozen.has(k) && (!ctx.stops[i].vehicle || ctx.stops[i].vehicle === ctx.vehicles[k].id);

/** สร้างคำตอบแรก: regret-2 insertion */
function construct(ctx) {
  const { stops, vehicles } = ctx;
  const index = new Map(stops.map((s, i) => [s.id, i]));
  const start = (v, k) => (ctx.frozen.has(k) ? ctx.fixed[v.id] : ctx.prefix?.[v.id] ?? []);
  const routes = vehicles.map((v, k) => start(v, k).filter((id) => index.has(id)).map((id) => index.get(id)));
  const evals = vehicles.map((v, k) => ev(ctx, k, routes[k]));
  const placed = new Set(routes.flat());
  const unassigned = [];
  let pending = [];
  stops.forEach((s, i) => {
    if (placed.has(i)) return;
    const fit = vehicles.some((v, k) => allowed(ctx, i, k) && s.kg <= v.capacityKg);
    if (fit) pending.push(i);
    else {
      const k = vehicles.findIndex((v) => v.id === s.vehicle);
      unassigned.push({ index: i, reason: k >= 0 && ctx.frozen.has(k) ? "รถที่ระบุล็อกลำดับไว้ รับงานเพิ่มไม่ได้" : vehicles.some((v, k2) => allowed(ctx, i, k2)) ? "หนักเกินกว่ารถที่ใช้ได้" : "ไม่มีรถที่ใช้ได้" });
    }
  });
  while (pending.length) {
    let pick = null;
    const full = [];
    for (const i of pending) {
      let b1 = null, b2 = Infinity;
      vehicles.forEach((v, k) => {
        if (!allowed(ctx, i, k) || evals[k].load + stops[i].kg > v.capacityKg) return;
        let best = null;
        for (let p = ctx.pre[k]; p <= routes[k].length; p++) {
          const e = ev(ctx, k, insertAt(routes[k], p, i));
          const delta = e.obj - evals[k].obj;
          if (!best || delta < best.delta - EPS) best = { k, p, delta, e };
        }
        if (!b1 || best.delta < b1.delta) { if (b1) b2 = b1.delta; b1 = best; } else if (best.delta < b2) b2 = best.delta;
      });
      if (!b1) { full.push(i); continue; }
      const regret = b2 === Infinity ? Infinity : b2 - b1.delta;
      if (!pick || regret > pick.regret + EPS || (Math.abs(regret - pick.regret) <= EPS && b1.delta < pick.delta)) pick = { i, regret, ...b1 };
    }
    for (const i of full) unassigned.push({ index: i, reason: "รถเต็ม" });
    pending = pending.filter((i) => !full.includes(i));
    if (!pick) break;
    routes[pick.k] = insertAt(routes[pick.k], pick.p, pick.i);
    evals[pick.k] = pick.e;
    pending = pending.filter((i) => i !== pick.i);
  }
  return { routes, evals, unassigned };
}

/** ปรับปรุงจนไม่มีการเปลี่ยนแปลงที่ดีขึ้น (หรือครบจำนวนรอบ) */
function improve(ctx, sol, maxRounds = 60) {
  const { vehicles, stops } = ctx;
  const { routes, evals } = sol;
  const set = (k, seq, e) => { routes[k] = seq; evals[k] = e; };
  let rounds = 0, moves = 0, changed = true;
  while (changed && rounds < maxRounds) {
    changed = false; rounds++;

    // 1) ย้ายจุดไปตำแหน่งที่ดีที่สุด (คันเดิมหรือคันอื่น)
    for (let k = 0; k < routes.length; k++) {
      if (ctx.frozen.has(k)) continue;
      for (let a = ctx.pre[k]; a < routes[k].length; a++) {
        const i = routes[k][a];
        const without = removeAt(routes[k], a);
        const eWithout = ev(ctx, k, without);
        let best = null;
        for (let k2 = 0; k2 < routes.length; k2++) {
          if (!allowed(ctx, i, k2)) continue;
          if (k2 !== k && evals[k2].load + stops[i].kg > vehicles[k2].capacityKg) continue;
          const base = k2 === k ? without : routes[k2];
          for (let p = ctx.pre[k2]; p <= base.length; p++) {
            if (k2 === k && p === a) continue;
            const e = ev(ctx, k2, insertAt(base, p, i));
            const delta = k2 === k ? e.obj - evals[k].obj : eWithout.obj - evals[k].obj + e.obj - evals[k2].obj;
            if (delta < -EPS && (!best || delta < best.delta)) best = { k2, p, delta, e, seq: insertAt(base, p, i) };
          }
        }
        if (best) {
          if (best.k2 === k) set(k, best.seq, best.e);
          else { set(k, without, eWithout); set(best.k2, best.seq, best.e); }
          changed = true; moves++;
          a = -1; // เริ่มไล่คันนี้ใหม่ เพราะลำดับเปลี่ยน
        }
      }
    }

    // 2) สลับจุดระหว่างสองคัน
    for (let k = 0; k < routes.length; k++) {
      for (let k2 = k + 1; k2 < routes.length; k2++) {
        for (let a = ctx.pre[k]; a < routes[k].length; a++) {
          for (let b = ctx.pre[k2]; b < routes[k2].length; b++) {
            const i = routes[k][a], j = routes[k2][b];
            if (!allowed(ctx, i, k2) || !allowed(ctx, j, k)) continue;
            const diff = stops[i].kg - stops[j].kg;
            if (evals[k].load - diff > vehicles[k].capacityKg || evals[k2].load + diff > vehicles[k2].capacityKg) continue;
            const s1 = routes[k].slice(); s1[a] = j;
            const s2 = routes[k2].slice(); s2[b] = i;
            const e1 = ev(ctx, k, s1), e2 = ev(ctx, k2, s2);
            if (e1.obj + e2.obj < evals[k].obj + evals[k2].obj - EPS) { set(k, s1, e1); set(k2, s2, e2); changed = true; moves++; }
          }
        }
      }
    }

    // 3) 2-opt: กลับลำดับช่วงหนึ่งในคันเดียวกัน (แก้เส้นทางที่ตัดกันเอง)
    for (let k = 0; k < routes.length; k++) {
      if (ctx.frozen.has(k)) continue;
      const n = routes[k].length;
      for (let a = ctx.pre[k]; a < n - 1; a++) {
        for (let b = a + 1; b < n; b++) {
          const seq = [...routes[k].slice(0, a), ...routes[k].slice(a, b + 1).reverse(), ...routes[k].slice(b + 1)];
          const e = ev(ctx, k, seq);
          if (e.obj < evals[k].obj - EPS) { set(k, seq, e); changed = true; moves++; }
        }
      }
    }
  }
  return { rounds, moves };
}

/** สรุปผลเป็นรูปแบบที่หน้าเว็บใช้ (unassigned = [{stop, reason}]) */
function summarize(ctx, routes, unassigned) {
  const { vehicles, stops } = ctx;
  const out = vehicles.map((v, k) => {
    const e = ev(ctx, k, routes[k], true);
    return {
      vehicle: v.id, stops: routes[k].map((i) => stops[i].id), km: e.km, cost: e.cost, load: e.load, util: v.capacityKg ? e.load / v.capacityKg : 0, over: e.over,
      departAt: e.departAt, plannedDepart: e.plannedDepart, returnAt: e.returnAt, driveMin: e.driveMin, waitMin: e.waitMin, delayMin: e.delayMin,
      late: e.late, lateStops: e.lateStops, failedStops: e.failedStops, overtime: e.overtime,
      backKm: e.backKm ?? 0, backMin: e.backMin ?? 0, schedule: e.schedule,
    };
  });
  const sum = (k) => out.reduce((s, r) => s + r[k], 0);
  const count = out.reduce((s, r) => s + r.stops.length, 0);
  const lateStops = sum("lateStops");
  return {
    routes: out,
    unassigned,
    totals: {
      stops: count, km: sum("km"), cost: sum("cost"), late: sum("late"), lateStops, failedStops: sum("failedStops"), overtime: sum("overtime"),
      onTimePct: count ? Math.round(((count - lateStops - sum("failedStops")) / count) * 1000) / 10 : null,
      vehiclesUsed: out.filter((r) => r.stops.length).length,
    },
  };
}
const asIds = (ctx, list) => list.map((u) => ({ stop: ctx.stops[u.index].id, reason: u.reason }));

/**
 * จัดเส้นทาง
 * @param {{depot:{lat,lng}, vehicles:{id,capacityKg,start,end,costPerKm,wagePerHour}[], stops:{id,lat,lng,kg,open,close,service,vehicle?}[], model?, fixed?}} problem
 *   เวลาเป็นนาทีนับจากเที่ยงคืน, vehicle ของ stop = บังคับให้ไปกับรถคันนั้น,
 *   fixed = { รหัสรถ: [รหัสจุด] } คงลำดับของรถคันนั้นไว้ตามที่ผู้ใช้จัดเอง,
 *   prefix + live = จัดใหม่ระหว่างวัน: คงจุดที่ไปมาแล้วไว้ต้นเส้นทาง จัดเฉพาะจุดที่เหลือ โดยคิดเวลาตามเหตุการณ์จริง
 */
export function solve(problem, { improveRounds = 60 } = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const ctx = context(problem);
  const sol = construct(ctx);
  const stats = improveRounds ? improve(ctx, sol, improveRounds) : { rounds: 0, moves: 0 };
  const plan = summarize(ctx, sol.routes, asIds(ctx, sol.unassigned));
  plan.stats = { ...stats, ms: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0) };
  return plan;
}

/**
 * แผนเปรียบเทียบ: จัดแบบที่คนมักทำเมื่อไม่มีระบบ = ไล่ตามลำดับออเดอร์ ใส่รถคันแรกจนเต็มแล้วไปคันถัดไป
 * ใช้บอกว่าตัวจัดเส้นทางช่วยประหยัดได้เท่าไร
 */
export function baseline(problem) {
  const ctx = context({ ...problem, fixed: null, prefix: null, live: null });
  const { vehicles, stops } = ctx;
  const routes = vehicles.map(() => []);
  const load = vehicles.map(() => 0);
  const unassigned = [];
  let k = 0;
  stops.forEach((s, i) => {
    while (k < vehicles.length && load[k] + s.kg > vehicles[k].capacityKg) k++;
    if (k >= vehicles.length) { unassigned.push({ index: i, reason: "รถเต็ม" }); return; }
    routes[k].push(i); load[k] += s.kg;
  });
  return summarize(ctx, routes, asIds(ctx, unassigned));
}

/**
 * คำนวณเวลาและต้นทุนของเส้นทางที่กำหนดเอง (ลำดับที่ผู้ใช้ลากจัด หรือแผนเดิมหลังแก้ข้อมูล) โดยไม่จัดใหม่
 * @param seqs { รหัสรถ: [รหัสจุด] } จุดที่ไม่มีในโจทย์แล้วจะถูกตัดออก
 * @param live { depart:{รหัสรถ: เวลาออกจริง}, delays:[{vehicle, at, minutes}], failed:Set<รหัสจุด> }
 */
export function evaluate(problem, seqs, { unassigned = [], live = null } = {}) {
  const ctx = context({ ...problem, fixed: null, prefix: null, live });
  const index = new Map(ctx.stops.map((s, i) => [s.id, i]));
  const routes = ctx.vehicles.map((v) => (seqs[v.id] ?? []).filter((id) => index.has(id)).map((id) => index.get(id)));
  return summarize(ctx, routes, unassigned);
}

/**
 * หาตำแหน่งที่ดีที่สุดสำหรับจุดเดียว (เพิ่มต้นทุนรวมค่าปรับน้อยที่สุด) ใช้แนะนำตอนมีออเดอร์ใหม่ระหว่างวัน
 * @param from { รหัสรถ: ตำแหน่งแรกที่แทรกได้ } (ตำแหน่งก่อนหน้านั้นรถไปมาแล้ว), ไม่ระบุ = 0
 * @param only รหัสรถที่ให้พิจารณา (ไม่ระบุ = ทุกคัน), skip = รหัสรถที่ห้ามใช้
 */
export function bestInsertion(problem, seqs, stopId, { live = null, from = {}, only = null, skip = [] } = {}) {
  const ctx = context({ ...problem, fixed: null, prefix: null, live });
  const index = new Map(ctx.stops.map((s, i) => [s.id, i]));
  const i = index.get(stopId);
  if (i === undefined) return null;
  let best = null;
  ctx.vehicles.forEach((v, k) => {
    if ((only && !only.includes(v.id)) || skip.includes(v.id) || !allowed(ctx, i, k)) return;
    const seq = (seqs[v.id] ?? []).filter((id) => index.has(id) && id !== stopId).map((id) => index.get(id));
    const before = ev(ctx, k, seq);
    if (before.load + ctx.stops[i].kg > v.capacityKg) return;
    for (let p = Math.max(0, from[v.id] ?? 0); p <= seq.length; p++) {
      const next = insertAt(seq, p, i);
      const e = ev(ctx, k, next, true);
      const delta = e.obj - before.obj;
      if (!best || delta < best.delta - EPS) best = { vehicle: v.id, index: p, delta, addKm: e.km - before.km, addCost: e.cost - before.cost, stop: e.schedule[p], lateStops: e.lateStops - before.lateStops };
    }
  });
  return best;
}
