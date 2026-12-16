// จัดเส้นทางรถส่งของหลายคัน (Vehicle Routing Problem with Time Windows แบบย่อ)
// 1) สร้างคำตอบแรกด้วย regret insertion: จุดไหน "ถ้าไม่ได้ที่ดีที่สุดจะเสียมาก" ได้ลงก่อน
// 2) ปรับปรุงด้วย local search: ย้ายจุด (relocate), สลับจุดข้ามคัน (swap), กลับลำดับช่วง (2-opt)
// น้ำหนักเกินรถห้ามเด็ดขาด ส่วนไปถึงหลังเวลาที่ลูกค้าสะดวก และกลับคลังหลังเลิกงาน ทำได้แต่โดนค่าปรับสูง
// ไม่ใช้ค่าสุ่ม: ข้อมูลเดิมได้ผลเดิมทุกครั้ง (เทสและหน้าเว็บเห็นตรงกัน)
import { distanceMatrix, driveMinutes, DEFAULT_MODEL } from "./geo.js";

/** ค่าปรับที่ใช้ตัดสินใจ (บาท) ไม่นับเป็นต้นทุนจริงในรายงาน */
export const PENALTY = { latePerMin: 40, lateStop: 300, overtimePerMin: 8 };
const EPS = 1e-6;

/**
 * คำนวณตารางเวลาและต้นทุนของรถหนึ่งคันตามลำดับ seq (index ของ stops)
 * รถออกจากคลังช้าที่สุดเท่าที่ยังไม่ต้องรอที่จุดแรก (แต่ไม่ก่อนเวลาเริ่มงาน)
 */
export function evalRoute(ctx, v, seq, detail = false) {
  const { D, stops, model } = ctx;
  if (!seq.length) return { obj: 0, cost: 0, km: 0, load: 0, late: 0, lateStops: 0, overtime: 0, departAt: null, returnAt: null, driveMin: 0, waitMin: 0, schedule: [] };
  let load = 0;
  for (const i of seq) load += stops[i].kg;
  const first = stops[seq[0]], firstKm = D[0][seq[0] + 1];
  let t = v.start;
  if (t + driveMinutes(firstKm, t, model) < first.open) {
    const lead = driveMinutes(firstKm, first.open - driveMinutes(firstKm, t, model), model);
    t = Math.max(v.start, first.open - lead);
  }
  const departAt = t;
  let at = 0, km = 0, driveMin = 0, waitMin = 0, late = 0, lateStops = 0;
  const schedule = detail ? [] : null;
  for (const i of seq) {
    const s = stops[i], d = D[at][i + 1], m = driveMinutes(d, t, model);
    const arrive = t + m, start = Math.max(arrive, s.open), lateBy = Math.max(0, arrive - s.close);
    km += d; driveMin += m; waitMin += start - arrive;
    if (lateBy > 0) { late += lateBy; lateStops += 1; }
    t = start + s.service;
    if (detail) schedule.push({ stop: s.id, km: d, drive: m, arrive, start, wait: start - arrive, late: lateBy, depart: t });
    at = i + 1;
  }
  const back = D[at][0], backMin = driveMinutes(back, t, model);
  km += back; driveMin += backMin;
  const returnAt = t + backMin;
  const overtime = Math.max(0, returnAt - v.end);
  const over = Math.max(0, load - v.capacityKg);
  const cost = km * v.costPerKm + ((returnAt - departAt) / 60) * v.wagePerHour;
  const obj = cost + late * PENALTY.latePerMin + lateStops * PENALTY.lateStop + overtime * PENALTY.overtimePerMin + over * 1e6;
  return { obj, cost, km, load, late, lateStops, overtime, departAt, returnAt, driveMin, waitMin, schedule, backKm: back, backMin };
}

const insertAt = (seq, p, x) => [...seq.slice(0, p), x, ...seq.slice(p)];
const removeAt = (seq, p) => [...seq.slice(0, p), ...seq.slice(p + 1)];

function context({ depot, vehicles, stops, model = DEFAULT_MODEL }) {
  return { D: distanceMatrix(depot, stops, model), stops, vehicles, model };
}
/** จุดนี้ไปกับรถคันนี้ได้ไหม (ระบุรถไว้ = ต้องคันนั้น) */
const allowed = (ctx, i, k) => !ctx.stops[i].vehicle || ctx.stops[i].vehicle === ctx.vehicles[k].id;

/** สร้างคำตอบแรก: regret-2 insertion */
function construct(ctx) {
  const { stops, vehicles } = ctx;
  const routes = vehicles.map(() => []);
  const evals = vehicles.map((v) => evalRoute(ctx, v, []));
  const unassigned = [];
  let pending = [];
  stops.forEach((s, i) => {
    const fit = vehicles.some((v, k) => allowed(ctx, i, k) && s.kg <= v.capacityKg);
    if (fit) pending.push(i);
    else unassigned.push({ index: i, reason: vehicles.some((v, k) => allowed(ctx, i, k)) ? "หนักเกินกว่ารถที่ใช้ได้" : "ไม่มีรถที่ใช้ได้" });
  });
  while (pending.length) {
    let pick = null;
    const full = [];
    for (const i of pending) {
      let b1 = null, b2 = Infinity;
      vehicles.forEach((v, k) => {
        if (!allowed(ctx, i, k) || evals[k].load + stops[i].kg > v.capacityKg) return;
        let best = null;
        for (let p = 0; p <= routes[k].length; p++) {
          const e = evalRoute(ctx, v, insertAt(routes[k], p, i));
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
      for (let a = 0; a < routes[k].length; a++) {
        const i = routes[k][a];
        const without = removeAt(routes[k], a);
        const eWithout = evalRoute(ctx, vehicles[k], without);
        let best = null;
        for (let k2 = 0; k2 < routes.length; k2++) {
          if (!allowed(ctx, i, k2)) continue;
          if (k2 !== k && evals[k2].load + stops[i].kg > vehicles[k2].capacityKg) continue;
          const base = k2 === k ? without : routes[k2];
          for (let p = 0; p <= base.length; p++) {
            if (k2 === k && p === a) continue;
            const e = evalRoute(ctx, vehicles[k2], insertAt(base, p, i));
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
        for (let a = 0; a < routes[k].length; a++) {
          for (let b = 0; b < routes[k2].length; b++) {
            const i = routes[k][a], j = routes[k2][b];
            if (!allowed(ctx, i, k2) || !allowed(ctx, j, k)) continue;
            const diff = stops[i].kg - stops[j].kg;
            if (evals[k].load - diff > vehicles[k].capacityKg || evals[k2].load + diff > vehicles[k2].capacityKg) continue;
            const s1 = routes[k].slice(); s1[a] = j;
            const s2 = routes[k2].slice(); s2[b] = i;
            const e1 = evalRoute(ctx, vehicles[k], s1), e2 = evalRoute(ctx, vehicles[k2], s2);
            if (e1.obj + e2.obj < evals[k].obj + evals[k2].obj - EPS) { set(k, s1, e1); set(k2, s2, e2); changed = true; moves++; }
          }
        }
      }
    }

    // 3) 2-opt: กลับลำดับช่วงหนึ่งในคันเดียวกัน (แก้เส้นทางที่ตัดกันเอง)
    for (let k = 0; k < routes.length; k++) {
      const n = routes[k].length;
      for (let a = 0; a < n - 1; a++) {
        for (let b = a + 1; b < n; b++) {
          const seq = [...routes[k].slice(0, a), ...routes[k].slice(a, b + 1).reverse(), ...routes[k].slice(b + 1)];
          const e = evalRoute(ctx, vehicles[k], seq);
          if (e.obj < evals[k].obj - EPS) { set(k, seq, e); changed = true; moves++; }
        }
      }
    }
  }
  return { rounds, moves };
}

/** สรุปผลเป็นรูปแบบที่หน้าเว็บใช้ */
function summarize(ctx, routes, unassigned) {
  const { vehicles, stops } = ctx;
  const out = vehicles.map((v, k) => {
    const e = evalRoute(ctx, v, routes[k], true);
    return {
      vehicle: v.id, stops: routes[k].map((i) => stops[i].id), km: e.km, cost: e.cost, load: e.load, util: v.capacityKg ? e.load / v.capacityKg : 0,
      departAt: e.departAt, returnAt: e.returnAt, driveMin: e.driveMin, waitMin: e.waitMin, late: e.late, lateStops: e.lateStops, overtime: e.overtime,
      backKm: e.backKm ?? 0, backMin: e.backMin ?? 0, schedule: e.schedule,
    };
  });
  const sum = (k) => out.reduce((s, r) => s + r[k], 0);
  const count = out.reduce((s, r) => s + r.stops.length, 0);
  const lateStops = sum("lateStops");
  return {
    routes: out,
    unassigned: unassigned.map((u) => ({ stop: stops[u.index].id, reason: u.reason })),
    totals: {
      stops: count, km: sum("km"), cost: sum("cost"), late: sum("late"), lateStops, overtime: sum("overtime"),
      onTimePct: count ? Math.round(((count - lateStops) / count) * 1000) / 10 : null,
      vehiclesUsed: out.filter((r) => r.stops.length).length,
    },
  };
}

/**
 * จัดเส้นทาง
 * @param {{depot:{lat,lng}, vehicles:{id,capacityKg,start,end,costPerKm,wagePerHour}[], stops:{id,lat,lng,kg,open,close,service,vehicle?}[], model?}} problem
 *   เวลาเป็นนาทีนับจากเที่ยงคืน, vehicle ของ stop = บังคับให้ไปกับรถคันนั้น
 */
export function solve(problem, { improveRounds = 60 } = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const ctx = context(problem);
  const sol = construct(ctx);
  const stats = improveRounds ? improve(ctx, sol, improveRounds) : { rounds: 0, moves: 0 };
  const plan = summarize(ctx, sol.routes, sol.unassigned);
  plan.stats = { ...stats, ms: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0) };
  return plan;
}

/**
 * แผนเปรียบเทียบ: จัดแบบที่คนมักทำเมื่อไม่มีระบบ = ไล่ตามลำดับออเดอร์ ใส่รถคันแรกจนเต็มแล้วไปคันถัดไป
 * ใช้บอกว่าตัวจัดเส้นทางช่วยประหยัดได้เท่าไร
 */
export function baseline(problem) {
  const ctx = context(problem);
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
  return summarize(ctx, routes, unassigned);
}
