// Truck Loader: กติกาการวางกล่อง ด่าน คะแนน การบันทึก (เฟส 1) ของเหลว ของแตกง่าย จุดส่ง สมดุล ตัวช่วยจัด (เฟส 2) ด่านสุ่ม/ประจำวัน (เฟส 3)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../../../public/projects/truck-loader/lib/game.js";
import { LEVELS, LEVEL_DEFS, buildLevel, partition, levelById, assignStops, randomId, dailyId, bangkokDate, PRESETS } from "../../../public/projects/truck-loader/lib/levels.js";
import { PRODUCTS, productFor, weightOf, sizeText } from "../../../public/projects/truck-loader/lib/catalog.js";
import { solve, exact } from "../../../public/projects/truck-loader/lib/solver.js";

const tiny = { id: 99, name: "t", intro: "", bay: { L: 4, W: 3, H: 4 }, boxes: [
  { id: "A", size: [4, 3, 1], product: "sugar" },
  { id: "B", size: [2, 2, 1], product: "coffee" },
  { id: "C", size: [3, 2, 2], product: "milk" },
  { id: "D", size: [2, 2, 2], product: "coffee" },
] };

test("ทุกด่าน: กำหนดค่าตายตัว มีวิธีจัดครบ 100% และผ่านกติกาเดียวกับผู้เล่น", () => {
  assert.equal(LEVELS.length, 5);
  for (const l of LEVELS) {
    assert.deepEqual(buildLevel(LEVEL_DEFS[l.id - 1]), l, "สร้างซ้ำได้ผลเดิม");
    const g = G.createGame(l);
    for (const s of l.solution) assert.equal(G.place(g, s.id, s).y, s.y, `${l.id} ${s.id}`);
    const sc = G.score(g);
    assert.equal(sc.done, true);
    assert.equal(sc.fillPct, 100);
    assert.equal(sc.stars, 3);
    assert.ok(new Set(l.boxes.map((b) => b.id)).size === l.boxes.length);
    for (const b of l.boxes) {
      assert.ok(PRODUCTS[b.product], b.product);
      assert.deepEqual(b.size, [...b.size].sort((a, c) => c - a), "เก็บขนาดแบบ ยาว ≥ กว้าง ≥ สูง");
      assert.ok(b.size.every((n) => n >= 2));
    }
    assert.notDeepEqual(l.boxes.map((b) => b.id), l.solution.map((s) => s.id), "ลำดับในรายการไม่ใช่ลำดับเฉลย");
  }
  const counts = LEVELS.map((l) => l.boxes.length);
  assert.deepEqual([...counts].sort((a, b) => a - b), counts, "ด่านหลังกล่องมากขึ้น");
  assert.equal(levelById("3").id, 3);
  assert.equal(levelById(9), null);
});

test("หั่นพื้นที่: ไม่ซ้อนกัน เต็มพอดี และขนาดอยู่ในช่วง", () => {
  for (const seed of [1, 2, 3, 77]) {
    const bay = { L: 11, W: 7, H: 6 };
    const parts = partition(bay, { seed, minSide: 2, maxSide: 5 });
    const seen = new Set();
    for (const p of parts) {
      assert.ok(p.size.every((n) => n >= 2 && n <= 5), JSON.stringify(p.size));
      for (let x = p.x; x < p.x + p.size[0]; x++) for (let y = p.y; y < p.y + p.size[1]; y++) for (let z = p.z; z < p.z + p.size[2]; z++) {
        const k = `${x},${y},${z}`;
        assert.ok(!seen.has(k), "ซ้อนกัน");
        seen.add(k);
      }
    }
    assert.equal(seen.size, bay.L * bay.W * bay.H);
  }
});

test("วางกล่อง: หย่อนลงบนของที่สูงสุด ล้นรถ สูงเกิน ของรองรับไม่พอ", () => {
  const g = G.createGame(tiny);
  assert.equal(G.check(g, "A", { x: 0, z: 0, dims: [4, 1, 3] }).ok, true);
  assert.match(G.check(g, "A", { x: 1, z: 0, dims: [4, 1, 3] }).reason, /ล้นออกนอกรถ/);
  assert.match(G.check(g, "A", { x: 0, z: 0, dims: [4, 3, 3] }).reason, /ขนาดกล่องไม่ตรง/);
  assert.equal(G.place(g, "A", { x: 0, z: 0, dims: [4, 1, 3] }).y, 0);
  assert.match(G.check(g, "A", { x: 0, z: 0, dims: [4, 1, 3] }).reason, /อยู่บนรถแล้ว/);
  // C วางบน A ได้ (หย่อนลงที่ความสูง 1)
  const c = G.place(g, "C", { x: 0, z: 0, dims: [3, 2, 2] });
  assert.equal(c.y, 1);
  // D (2x2x2): ครึ่งหนึ่งบน C (ยอดสูง 3) จะเกินหลังคา (สูง 4)
  assert.match(G.check(g, "D", { x: 2, z: 0, dims: [2, 2, 2] }).reason, /สูงเกินหลังคารถ \(เกิน 10 ซม\.\)/);
  // B (2x2x1) วางคร่อม C กับที่ว่างบน A: รองรับ 50% ไม่ผ่าน
  const r = G.check(g, "B", { x: 1, z: 1, dims: [2, 1, 2] });
  assert.equal(r.ok, false);
  assert.equal(r.support, 0.5);
  assert.match(r.reason, /ของรองรับแค่ 50% \(ต้องอย่างน้อย 70%\)/);
  // วางบนพื้นที่ว่างข้าง C ได้
  assert.equal(G.check(g, "B", { x: 3, z: 0, dims: [1, 1, 2] }).ok, false, "ขนาดผิดการหมุน");
  assert.equal(G.place(g, "B", { x: 3, z: 0, dims: [1, 2, 2] }).y, 1);
});

test("หมุน/พลิกได้ครบ 6 แบบ ยกกล่องที่ถูกทับไม่ได้ ย้อนกลับได้", () => {
  const seen = new Set();
  let d = [4, 3, 1];
  for (let i = 0; i < 6; i++) { seen.add(d.join()); d = i % 2 ? G.tip(d) : G.rotate(d); }
  assert.equal(seen.size, 6);
  assert.deepEqual(d, [4, 3, 1], "ครบรอบกลับมาที่เดิม");

  const g = G.createGame(tiny);
  G.place(g, "A", { x: 0, z: 0, dims: [4, 1, 3] });
  G.place(g, "D", { x: 0, z: 0, dims: [2, 2, 2] });
  assert.deepEqual(G.boxesOnTop(g, "A"), ["D"]);
  assert.throws(() => G.remove(g, "A"), /มีกล่องวางทับอยู่ \(D\)/);
  assert.throws(() => G.remove(g, "C"), /ยังไม่ได้อยู่บนรถ/);
  const p = G.remove(g, "D");
  assert.equal(p.y, 1);
  assert.equal(G.score(g).loaded, 1);
  assert.equal(G.undo(g).type, "remove");
  assert.equal(g.placed.get("D").y, 1, "ย้อนแล้ว D กลับที่เดิม");
  G.undo(g); G.undo(g);
  assert.equal(g.placed.size, 0);
  assert.equal(G.undo(g), null);
  assert.ok(g.grid.every((v) => v === 0), "ตารางว่างจริง");
});

test("คะแนนและดาว, บันทึก/โหลดคืน", () => {
  const l = LEVELS[2];
  const g = G.createGame(l);
  const vol = (b) => b.size.reduce((a, n) => a * n, 1);
  const total = l.boxes.reduce((s, b) => s + vol(b), 0);
  let v = 0;
  for (const s of l.solution) {
    G.place(g, s.id, s);
    v += vol(l.boxes.find((b) => b.id === s.id));
    const sc = G.score(g);
    assert.equal(sc.stars, G.STARS.filter((t) => v / total >= t - 1e-9).length);
    assert.equal(sc.boxPct, Math.round((v / total) * 1000) / 10);
  }
  const saved = JSON.parse(JSON.stringify(G.serialize(g)));
  const back = G.restore(l, saved);
  assert.deepEqual([...back.placed], [...g.placed]);
  assert.equal(back.history.length, 0);
  // ข้อมูลเสีย/ไม่ตรงด่าน: ข้ามรายการนั้น ไม่พัง
  const bad = G.restore(l, { placed: [{ id: "ZZ", x: 0, y: 0, z: 0, dims: [1, 1, 1] }, saved.placed[0]] });
  assert.equal(bad.placed.size, 1);
  assert.equal(G.restore(l, null).placed.size, 0);
});

test("สินค้าตามรูปทรงและชนิด น้ำหนัก และข้อความขนาด", () => {
  assert.equal(productFor([2, 2, 2]), "coffee");
  assert.equal(productFor([3, 3, 3]), "canned");
  assert.equal(productFor([4, 4, 4]), "snack");
  assert.equal(productFor([4, 3, 2]), "sugar");
  assert.equal(productFor([5, 4, 2]), "rice");
  assert.equal(productFor([6, 3, 2]), "noodle");
  assert.equal(productFor([6, 3, 3]), "flour");
  assert.equal(productFor([5, 4, 3]), "veg");
  assert.equal(productFor([5, 2, 2], "liquid"), "oil");
  assert.equal(productFor([3, 3, 2], "liquid"), "milk");
  assert.equal(productFor([5, 4, 3], "liquid"), "water");
  assert.equal(productFor([4, 3, 3], "liquid"), "fishsauce");
  assert.equal(productFor([3, 3, 3], "fragile"), "egg");
  assert.equal(productFor([5, 4, 3], "fragile"), "dish");
  assert.equal(productFor([2, 4, 5]), productFor([5, 4, 2]), "ไม่ขึ้นกับการหมุน");
  for (const p of Object.values(PRODUCTS)) assert.ok(["dry", "liquid", "fragile"].includes(p.kind));
  assert.equal(weightOf({ size: [5, 2, 2], product: "oil" }), 17);
  assert.equal(sizeText([4, 3, 2]), "40×30×20");
});

test("ด่านเฟส 2: กติกาเพิ่มทีละด่าน และป้ายกล่องตรงกับกติกา", () => {
  assert.deepEqual(LEVELS.map((l) => [l.rules.upright, l.rules.fragile, l.rules.stops]), [[0, 0, 0], [3, 0, 0], [3, 2, 0], [3, 2, 2], [4, 3, 3]]);
  for (const l of LEVELS) {
    const up = l.boxes.filter((b) => b.up), fr = l.boxes.filter((b) => b.fragile);
    assert.equal(up.length, l.rules.upright);
    assert.equal(fr.length, l.rules.fragile);
    for (const b of up) {
      assert.equal(PRODUCTS[b.product].kind, "liquid");
      assert.ok(b.size.includes(b.up));
      assert.equal(l.solution.find((s) => s.id === b.id).dims[1], b.up, "เฉลยตั้งตามที่กำหนด");
    }
    for (const b of fr) {
      assert.equal(PRODUCTS[b.product].kind, "fragile");
      const s = l.solution.find((x) => x.id === b.id);
      assert.equal(s.y + s.dims[1], l.bay.H, "ของแตกง่ายในเฉลยชิดหลังคา");
    }
    const stops = l.boxes.map((b) => b.stop).filter(Boolean);
    assert.equal(new Set(stops).size, l.rules.stops);
    if (l.rules.stops) assert.equal(stops.length, l.boxes.length, "ทุกกล่องมีจุดส่ง");
    // เฉลยทั้งหมดผ่านกติกาจุดส่ง: ไม่มีกล่องจุดหลังกว่าขวางกล่องจุดก่อน
    for (const a of l.solution) for (const b of l.solution) {
      const sa = l.boxes.find((x) => x.id === a.id).stop, sb = l.boxes.find((x) => x.id === b.id).stop;
      if (sa && a !== b && G.blocks(b, a)) assert.ok(sb <= sa, `${b.id} ขวาง ${a.id}`);
    }
  }
});

test("กติกาของเหลว ของแตกง่าย และท่าวางที่อนุญาต", () => {
  const lv = { id: 98, name: "t", bay: { L: 4, W: 3, H: 4 }, boxes: [
    { id: "A", size: [4, 3, 1], product: "sugar" },
    { id: "O", size: [3, 2, 2], product: "oil", up: 3 },
    { id: "E", size: [2, 2, 1], product: "egg", fragile: true },
    { id: "D", size: [2, 2, 2], product: "coffee" },
  ] };
  assert.deepEqual(G.orientations(lv.boxes[1]).map((d) => d.join()), ["2,3,2"]);
  assert.equal(G.orientations(lv.boxes[0]).length, 6);
  assert.equal(G.orientations(lv.boxes[2]).length, 3, "ด้านซ้ำ นับท่าที่ต่างกันจริง");
  const g = G.createGame(lv);
  assert.match(G.check(g, "O", { x: 0, z: 0, dims: [3, 2, 2] }).reason, /ต้องตั้งขึ้น \(สูง 30 ซม\.\)/);
  assert.equal(G.check(g, "O", { x: 0, z: 0, dims: [2, 3, 2] }).ok, true);
  G.place(g, "E", { x: 0, z: 0, dims: [2, 1, 2] });
  assert.match(G.check(g, "D", { x: 0, z: 0, dims: [2, 2, 2] }).reason, /E เป็นของแตกง่าย ห้ามวางของทับ/);
  assert.equal(G.check(g, "D", { x: 2, z: 0, dims: [2, 2, 2] }).ok, true, "วางข้างๆ ได้");
});

test("กติกาจุดส่ง: ห้ามขวางของที่ส่งก่อน ทั้งด้านบนและด้านประตูท้าย", () => {
  const lv = { id: 97, name: "t", bay: { L: 6, W: 2, H: 4 }, boxes: [
    { id: "P1", size: [2, 2, 2], product: "coffee", stop: 1 },
    { id: "P2", size: [2, 2, 2], product: "coffee", stop: 2 },
    { id: "Q2", size: [2, 2, 2], product: "coffee", stop: 2 },
  ] };
  const g = G.createGame(lv);
  G.place(g, "P1", { x: 0, z: 0, dims: [2, 2, 2] }); // จุด 1 ชิดหัวรถ
  assert.match(G.check(g, "P2", { x: 2, z: 0, dims: [2, 2, 2] }).reason, /จะขวางทาง P1 ที่ต้องส่งก่อน \(จุดส่งที่ 1\)/);
  assert.match(G.check(g, "P2", { x: 0, z: 0, dims: [2, 2, 2] }).reason, /ขวางทาง P1/, "ทับด้านบนก็ขวาง");
  const g2 = G.createGame(lv);
  G.place(g2, "P2", { x: 2, z: 0, dims: [2, 2, 2] });
  assert.match(G.check(g2, "P1", { x: 0, z: 0, dims: [2, 2, 2] }).reason, /P2 \(จุดส่งที่ 2\) จะขวางกล่องนี้/);
  assert.equal(G.check(g2, "P1", { x: 4, z: 0, dims: [2, 2, 2] }).ok, true, "จุด 1 อยู่ใกล้ประตูท้ายได้");
  assert.equal(G.check(g2, "Q2", { x: 0, z: 0, dims: [2, 2, 2] }).ok, true, "จุดเดียวกันขวางกันได้");
  // แบ่งจุดส่งจากเฉลย: กล่องชิดประตูได้จุดแรก
  const sol = [{ id: "a", x: 0, y: 0, z: 0, dims: [2, 2, 2] }, { id: "b", x: 2, y: 0, z: 0, dims: [2, 2, 2] }, { id: "c", x: 4, y: 0, z: 0, dims: [2, 2, 2] }, { id: "d", x: 4, y: 2, z: 0, dims: [2, 2, 2] }];
  assert.deepEqual(assignStops(sol, 2), { d: 1, c: 1, b: 2, a: 2 });
});

test("น้ำหนักและสมดุล: ดาวที่ 3 ต้องสมดุล", () => {
  const lv = { id: 96, name: "t", bay: { L: 2, W: 4, H: 2 }, boxes: [
    { id: "H", size: [2, 2, 2], product: "canned" }, // 7 กก.
    { id: "Lt", size: [2, 2, 2], product: "snack" }, // 1 กก.
  ] };
  const g = G.createGame(lv);
  assert.deepEqual(G.balance(g), { kg: 0, totalKg: 8, side: 0, front: 0.5, balanced: true });
  G.place(g, "H", { x: 0, z: 0, dims: [2, 2, 2] });
  let b = G.balance(g);
  assert.equal(b.side, -0.25, "หนักไปทางขวา (z น้อย)");
  assert.equal(b.balanced, false);
  G.place(g, "Lt", { x: 0, z: 2, dims: [2, 2, 2] });
  const s = G.score(g);
  assert.equal(s.done, true);
  assert.equal(s.stars, 2, "ครบแต่เอียง ได้ 2 ดาว");
  assert.equal(s.kg, 8);
  assert.equal(s.side, -0.187, "ปัด 3 ตำแหน่ง (-0.1875)");
  for (const l of LEVELS) {
    const gg = G.createGame(l);
    for (const x of l.solution) G.place(gg, x.id, x);
    assert.equal(G.balance(gg).balanced, true, `เฉลยด่าน ${l.id} สมดุล`);
  }
});

test("ตัวช่วยจัด: ผลทุกขั้นวางตามได้จริงตามกติกา และด่านเล็กหาทางที่ครบเจอ", () => {
  for (const l of LEVELS) {
    const r = solve(l, { tries: 4, budget: 20000 });
    const g = G.createGame(l);
    for (const s of r.steps) assert.equal(G.place(g, s.id, s).y, s.y, `${l.id} ${s.id}`);
    assert.equal(r.steps.length + r.skipped.length, l.boxes.length);
    assert.deepEqual(G.score(g), r.score);
    assert.ok(r.score.boxPct >= 75, `ด่าน ${l.id} ได้ ${r.score.boxPct}%`);
  }
  const one = exact(LEVELS[0]);
  assert.ok(one, "ด่าน 1 หาทางที่ครบเจอ");
  assert.equal(solve(LEVELS[0]).method, "exact");
  assert.equal(solve(LEVELS[0]).score.stars, 3);
  assert.equal(exact(LEVELS[4], { budget: 50 }), null, "เกินงบที่ให้ค้นหา = ไม่เจอ");
});

test("ด่านสุ่มและด่านประจำวัน: รหัสเดิมได้ด่านเดิม มีวิธีจัดครบ และตรวจรหัสผิด", () => {
  for (const p of ["1", "2", "3"]) {
    for (const seed of [1, 42, 777, 99999]) {
      const id = randomId(p, seed);
      const l = levelById(id);
      assert.equal(l.id, id);
      assert.equal(l.kind, "random");
      assert.match(l.name, new RegExp(`ด่านสุ่ม ${PRESETS[p].label} #${seed}`));
      const [lo, hi] = PRESETS[p].boxes;
      assert.ok(l.boxes.length >= lo && l.boxes.length <= hi, `${id}: ${l.boxes.length} กล่อง`);
      assert.deepEqual(l.rules, { upright: 0, fragile: 0, stops: 0, ...PRESETS[p].rules });
      const g = G.createGame(l);
      for (const x of l.solution) G.place(g, x.id, x);
      assert.equal(G.score(g).stars, 3, `${id} มีวิธีจัดครบและสมดุล`);
    }
  }
  assert.equal(levelById("R2-42"), levelById("r2-42"), "ตัวพิมพ์ใหญ่และช่องว่างไม่มีผล");
  assert.deepEqual(levelById(" r2-42 ").boxes, levelById("r2-42").boxes);
  assert.notDeepEqual(levelById("r2-42").boxes, levelById("r2-43").boxes);
  const d = levelById("d-2026-12-17");
  assert.equal(d.kind, "daily");
  assert.match(d.name, /^ด่านประจำวัน 17 ธ\.ค\. 69$/);
  assert.notDeepEqual(d.solution, levelById("d-2026-12-18").solution);
  for (const bad of ["r4-1", "r2-0", "r2-123456", "d-2026-02-30", "d-2026-13-01", "x", "", null, "6", "<b>"]) assert.equal(levelById(bad), null, String(bad));
  assert.equal(levelById(2).id, 2);
  // วันที่ตามเวลาไทย: 17:30 UTC = 00:30 วันถัดไปที่กรุงเทพฯ
  assert.equal(bangkokDate(new Date("2026-12-17T17:30:00Z")), "2026-12-18");
  assert.equal(dailyId("2026-12-18"), "d-2026-12-18");
  assert.match(dailyId(), /^d-\d{4}-\d{2}-\d{2}$/);
});
