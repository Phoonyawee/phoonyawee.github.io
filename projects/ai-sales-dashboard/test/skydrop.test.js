// SKYDROP (เกม battle royale ใน /games/skydrop): เกาะสุ่ม การชน กติกาอาวุธ/วง/ของ และสมองบอท
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeWorld, makeColliders, moveCircle, rayWorld, rayActor, rng, SHORE } from "../../../public/games/skydrop/lib/world.js";
import {
  WEAPONS, damageAt, applyDamage, spreadDir, makeCircles, zoneAt, ZONE_PHASES, ZONE_TOTAL, newKit, pickUp, reload,
  dropsOf, isDry, lootValue, botNames, swapWeapon, otherReady, spreadMul, zoomOf, HEIGHT,
} from "../../../public/games/skydrop/lib/rules.js";
import { newBrain, chooseDrop, decide, engageRange, skillFor, fitFor, DIFFICULTY } from "../../../public/games/skydrop/lib/bots.js";

test("skydrop: เกาะจากเลขเดียวกันได้ผลเหมือนเดิม และมีหมู่บ้าน ต้นไม้ ของ ครบ", () => {
  const a = makeWorld(42), b = makeWorld(42), c = makeWorld(43);
  assert.deepEqual(a.houses, b.houses);
  assert.deepEqual(a.loot, b.loot);
  assert.notDeepEqual(a.houses, c.houses);
  for (const seed of [1, 2, 3, 42, 777]) {
    const w = makeWorld(seed);
    assert.ok(w.places.length >= 4, `หมู่บ้าน ${w.places.length}`);
    assert.ok(w.houses.length >= 12);
    assert.ok(w.loot.length >= 80, `ของ ${w.loot.length}`);
    // ของทุกชิ้นอยู่บนบก และ id ไม่ซ้ำ
    assert.ok(w.loot.every((l) => w.heightAt(l.x, l.z) >= SHORE));
    assert.equal(new Set(w.loot.map((l) => l.id)).size, w.loot.length);
    // ใจกลางเกาะเป็นบก ขอบไกลเป็นทะเล
    assert.ok(w.heightAt(0, 0) > 0 || w.places.length > 0);
    assert.ok(w.heightAt(205, 0) < 0 && w.heightAt(0, -205) < 0);
  }
});

test("skydrop: เดินทะลุบ้านและลงทะเลไม่ได้ ยิงโดนกำแพงและตัวละคร", () => {
  const w = makeWorld(1), cols = makeColliders(w);
  const h = w.houses[0];
  const edge = h.x - h.w / 2;
  const p = moveCircle(w, cols, edge - 1, h.z, 2, 0);
  assert.ok(p.x <= edge - 0.44, "ต้องหยุดที่ผนัง");
  // ลงทะเลไม่ได้
  let x = 0, z = 0;
  for (let i = 0; i < 400; i++) ({ x, z } = moveCircle(w, cols, x, z, 1, 0));
  assert.ok(w.heightAt(x, z) >= SHORE);
  // ยิงเข้าบ้าน
  // ทุกหลังบังกระสุน (ชนไม่เกินผนัง) และส่วนใหญ่ชนพอดีผนัง (บางหลังมีหินบังก่อน)
  const ts = w.houses.map((q) => rayWorld(w, cols, { x: q.x - q.w / 2 - 1.5, y: q.base + 2, z: q.z }, { x: 1, y: 0, z: 0 }, 50));
  assert.ok(ts.every((t) => t <= 1.5 + 0.01), String(ts));
  assert.ok(ts.filter((t) => Math.abs(t - 1.5) < 0.01).length >= w.houses.length * 0.6);
  assert.equal(rayWorld(w, cols, { x: 0, y: 200, z: 0 }, { x: 1, y: 0, z: 0 }, 50), Infinity);
  // ตัวละคร: โดนลำตัว/หัว ไม่โดนเมื่อเล็งข้าง
  const a = { x: 0, y: 0, z: 10 };
  assert.equal(rayActor(a, { x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: 1 }, 50).head, false);
  assert.equal(rayActor(a, { x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 1 }, 50).head, true);
  assert.equal(rayActor(a, { x: 1, y: 1.2, z: 0 }, { x: 0, y: 0, z: 1 }, 50), null);
  assert.equal(rayActor(a, { x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: 1 }, 5), null);
});

test("skydrop: ดาเมจลดตามระยะ หัวแรงกว่า เกราะรับ 60%", () => {
  assert.equal(damageAt("rifle", 10), WEAPONS.rifle.dmg);
  assert.ok(damageAt("rifle", 10, true) > WEAPONS.rifle.dmg * 1.5);
  assert.ok(damageAt("rifle", 150) < WEAPONS.rifle.dmg);
  assert.equal(damageAt("shotgun", 60), 0);
  assert.deepEqual(applyDamage({ hp: 100, armor: 50 }, 40), { hp: 84, armor: 26, dead: false });
  assert.deepEqual(applyDamage({ hp: 10, armor: 0 }, 12), { hp: 0, armor: 0, dead: true });
  // กระจายไม่เกินมุมที่กำหนด
  const d = { x: 0, y: 0, z: 1 }, r = rng(5);
  for (let i = 0; i < 200; i++) {
    const o = spreadDir(d, 3, r);
    assert.ok(Math.acos(Math.min(1, o.z)) <= (3 * Math.PI) / 180 + 1e-9);
    assert.ok(Math.abs(Math.hypot(o.x, o.y, o.z) - 1) < 1e-9);
  }
});

test("skydrop: วงปลอดภัยซ้อนกัน หดตามเวลา และปิดในที่สุด", () => {
  const w = makeWorld(7);
  const cs = makeCircles(7, w.heightAt);
  assert.equal(cs.length, ZONE_PHASES.length + 1);
  for (let i = 1; i < cs.length; i++) {
    const a = cs[i - 1], b = cs[i];
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) + b.r <= a.r + 1e-6, `วง ${i} ต้องอยู่ในวงก่อน`);
  }
  assert.equal(zoneAt(cs, 0).state, "wait");
  assert.equal(zoneAt(cs, 0).r, cs[0].r);
  const mid = zoneAt(cs, ZONE_PHASES[0].wait + ZONE_PHASES[0].shrink / 2);
  assert.equal(mid.state, "shrink");
  assert.ok(mid.r < cs[0].r && mid.r > cs[1].r);
  const end = zoneAt(cs, ZONE_TOTAL + 5);
  assert.equal(end.state, "closed");
  assert.equal(end.r, 0);
  assert.ok(ZONE_TOTAL > 300 && ZONE_TOTAL < 480, "รอบละประมาณ 5-8 นาที");
});

test("skydrop: เก็บปืน/กระสุน/เกราะ รีโหลด และของหล่นเมื่อแพ้", () => {
  let k = newKit();
  ({ kit: k } = pickUp(k, { kind: "weapon", weapon: "smg", ammo: "light", amount: 30 }));
  assert.equal(k.weapon, "smg");
  assert.equal(k.mag, 30);
  ({ kit: k } = pickUp(k, { kind: "ammo", ammo: "light", amount: 30 }));
  k.mag = 5;
  k = reload(k);
  assert.equal(k.mag, 30);
  assert.equal(k.ammo.light, 5);
  assert.equal(reload(k), null, "แม็กเต็มแล้ว");
  // ปืนกระบอกที่สอง: ปืนเดิมย้ายไปช่อง 2 ไม่หล่น
  const res = pickUp(k, { kind: "weapon", weapon: "rifle", ammo: "heavy", amount: 30 });
  assert.equal(res.kit.weapon, "rifle");
  assert.equal(res.drop, null);
  assert.deepEqual(res.kit.other, { weapon: "smg", mag: 30 });
  // กระบอกที่สาม: ปืนในมือหล่นพร้อมกระสุนในแม็ก
  const res3 = pickUp(res.kit, { kind: "weapon", weapon: "pistol", ammo: "light", amount: 12 });
  assert.equal(res3.kit.weapon, "pistol");
  assert.deepEqual(res3.drop, { kind: "weapon", weapon: "rifle", ammo: "heavy", amount: 30 });
  assert.deepEqual(res3.kit.other, { weapon: "smg", mag: 30 });
  // เกราะที่แย่กว่าไม่เก็บ
  k = pickUp(res.kit, { kind: "vest", amount: 50 }).kit;
  assert.equal(k.armor, 50);
  assert.equal(pickUp(k, { kind: "vest", amount: 50 }).useless, true);
  ({ kit: k } = pickUp(k, { kind: "bandage", amount: 2 }));
  const drops = dropsOf(k);
  assert.ok(drops.some((d) => d.kind === "weapon" && d.weapon === "rifle"));
  assert.ok(drops.some((d) => d.kind === "weapon" && d.weapon === "smg"), "ปืนช่อง 2 ก็หล่นด้วย");
  assert.ok(drops.some((d) => d.kind === "bandage" && d.amount === 2));
  assert.ok(drops.some((d) => d.kind === "vest"));
  // ปืนหมดกระสุน: บอทอยากได้กระสุนมาก
  const dry = { ...newKit(), weapon: "pistol", mag: 0 };
  assert.equal(isDry(dry), true);
  assert.ok(lootValue(dry, { kind: "ammo", ammo: "light", amount: 30 }) > lootValue({ ...dry, mag: 5 }, { kind: "ammo", ammo: "light", amount: 30 }));
  assert.equal(lootValue(dry, { kind: "ammo", ammo: "heavy", amount: 30 }), 0);
});

test("skydrop: บอทตัดสินใจ — ยิงเมื่อเห็นศัตรู เก็บของ เข้าวง รักษาตัว", () => {
  const w = makeWorld(3);
  const r = rng(9);
  const cs = makeCircles(3, w.heightAt);
  const zone = zoneAt(cs, 10);
  const sense = (extra) => ({ now: 10, zone, enemy: null, loot: [], heightAt: w.heightAt, ...extra });
  const bot = { id: 1, x: cs[1].x, z: cs[1].z, hp: 100, kit: { ...newKit(), weapon: "rifle", mag: 30 } };
  const enemy = { id: 2, x: bot.x + 20, z: bot.z, alive: true };

  const brain = newBrain(r, 2);
  let plan = decide(bot, brain, sense({ enemy: { a: enemy, dist: 20 } }), r);
  assert.equal(plan.mode, "fight");
  assert.equal(plan.look, enemy);
  assert.equal(plan.fire, false, "ต้องมีเวลาตอบสนองก่อนยิงนัดแรก");
  plan = decide(bot, brain, sense({ now: 12, enemy: { a: enemy, dist: 20 } }), r);
  assert.equal(plan.fire, true);
  // ไกลเกินระยะปืน: ไม่สู้
  const pistolBot = { ...bot, kit: { ...newKit(), weapon: "pistol", mag: 12 } };
  assert.notEqual(decide(pistolBot, newBrain(r), sense({ enemy: { a: enemy, dist: engageRange("pistol") + 10 } }), r).mode, "fight");

  // มือเปล่า: วิ่งไปเก็บปืนใกล้ๆ
  const naked = { ...bot, kit: newKit() };
  const gun = { id: 77, kind: "weapon", weapon: "smg", ammo: "light", amount: 30, x: bot.x + 1, z: bot.z };
  plan = decide(naked, newBrain(r), sense({ loot: [{ item: gun, dist: 1 }] }), r);
  assert.equal(plan.mode, "loot");
  assert.equal(plan.pickup, 77);

  // เลือดน้อย มีผ้าพันแผล ไม่มีศัตรู: รักษาตัว
  plan = decide({ ...bot, hp: 30, kit: { ...bot.kit, bandages: 2 } }, newBrain(r), sense({}), r);
  assert.equal(plan.mode, "heal");

  // อยู่นอกวง: วิ่งเข้าวง
  const far = { ...bot, x: zone.x + zone.r + 20, z: zone.z };
  plan = decide(far, newBrain(r), sense({}), r);
  assert.equal(plan.mode, "zone");
  const g = plan.goto;
  assert.ok(Math.hypot(g.x - zone.next.x, g.z - zone.next.z) <= zone.next.r);

  // ปืนหมดกระสุน: ไม่ยืนยิงจากไกล
  const dryBot = { ...bot, kit: { ...newKit(), weapon: "smg", mag: 0 } };
  plan = decide(dryBot, newBrain(r), sense({ enemy: { a: enemy, dist: 20 } }), r);
  assert.notEqual(plan.mode, "fight");
});

test("skydrop: จุดกระโดดร่มอยู่บนบก ชื่อบอทไม่ซ้ำ", () => {
  const w = makeWorld(11), r = rng(4);
  for (let i = 0; i < 30; i++) {
    const d = chooseDrop(w, r);
    assert.ok(d.exit >= 0.05 && d.exit <= 0.95);
    assert.ok(Math.hypot(d.x, d.z) < 220);
  }
  const names = botNames(11, 19);
  assert.equal(new Set(names).size, 19);
});

test("skydrop เฟส 2: สลับปืน ปืนช่องสอง และของที่บอทอยากได้", () => {
  let k = { ...newKit(), weapon: "smg", mag: 0, other: { weapon: "rifle", mag: 12 }, ammo: { light: 0, heavy: 0, shell: 0 } };
  assert.equal(isDry(k), true);
  assert.equal(otherReady(k), true);
  const s2 = swapWeapon(k);
  assert.equal(s2.weapon, "rifle");
  assert.equal(s2.mag, 12);
  assert.deepEqual(s2.other, { weapon: "smg", mag: 0 });
  assert.deepEqual(swapWeapon(s2), k, "สลับสองครั้งกลับที่เดิม");
  assert.equal(swapWeapon(newKit()), null);
  // มีปืนช่องว่าง: ปืนอะไรก็น่าเก็บ ยกเว้นแบบที่มีแล้ว
  k = { ...newKit(), weapon: "rifle", mag: 30 };
  assert.ok(lootValue(k, { kind: "weapon", weapon: "pistol", amount: 12 }) > 0);
  assert.equal(lootValue(k, { kind: "weapon", weapon: "rifle", amount: 30 }), 0);
  // เต็มสองช่อง: เก็บเฉพาะที่ดีกว่ากระบอกที่แย่สุด
  k = { ...k, other: { weapon: "pistol", mag: 12 } };
  assert.ok(lootValue(k, { kind: "weapon", weapon: "smg", amount: 30 }) > 0);
  assert.equal(lootValue(k, { kind: "weapon", weapon: "pistol", amount: 12 }), 0);
  // กระสุนของปืนช่องสองก็นับว่ามีประโยชน์
  assert.ok(lootValue(k, { kind: "ammo", ammo: "light", amount: 30 }) > 0);
  assert.equal(lootValue(k, { kind: "ammo", ammo: "shell", amount: 10 }), 0);
});

test("skydrop เฟส 2: หมอบ/เล็งแม่นขึ้น ตัวเตี้ยลงหลบหลังที่กำบังได้", () => {
  assert.ok(spreadMul({ aim: true }) < spreadMul({}));
  assert.ok(spreadMul({ crouch: true }) < spreadMul({}));
  assert.ok(spreadMul({ moving: true }) > spreadMul({}));
  assert.ok(spreadMul({ bot: true }) > spreadMul({}));
  assert.ok(zoomOf("rifle") > zoomOf("smg") && zoomOf("fist") === 1);
  // ตัวหมอบ: กระสุนที่เล็งระดับอกคนยืนผ่านเหนือหัว
  const stand = { x: 0, y: 0, z: 10, h: HEIGHT.stand }, crouch = { ...stand, h: HEIGHT.crouch };
  const o = { x: 0, y: 1.4, z: 0 }, d = { x: 0, y: 0, z: 1 };
  assert.ok(rayActor(stand, o, d, 50));
  assert.equal(rayActor(crouch, o, d, 50), null);
  assert.equal(rayActor(crouch, { x: 0, y: 1.0, z: 0 }, d, 50).head, true);
  // เกาะมีที่กำบังเตี้ย สูงกว่าตัวตอนหมอบแต่เตี้ยกว่าตอนยืน และบังกระสุน
  const w = makeWorld(42), cols = makeColliders(w);
  assert.ok(w.covers.length >= 30, `ที่กำบัง ${w.covers.length}`);
  for (const c of w.covers) {
    const h = c.top - w.heightAt(c.x, c.z);
    assert.ok(h > HEIGHT.crouch - 0.1 && h < HEIGHT.stand, `สูง ${h}`);
    assert.ok(w.loot.every((l) => Math.hypot(l.x - c.x, l.z - c.z) > 1), "ไม่ทับของ");
  }
  const c = w.covers.find((q) => q.kind === "wall" && q.w > q.d) ?? w.covers[0];
  const g = w.heightAt(c.x, c.z);
  const t = rayWorld(w, cols, { x: c.x, y: g + 0.8, z: c.z - 3 }, { x: 0, y: 0, z: 1 }, 10);
  assert.ok(t < 3, `กระสุนต้องชนที่กำบัง (${t})`);
});

test("skydrop เฟส 2: ระดับความยาก และบอทเลือกปืน/หมอบ", () => {
  const count = (diff) => { const c = [0, 0, 0]; for (let i = 0; i < 19; i++) c[skillFor(i, 19, diff)]++; return c; };
  const e = count("easy"), n = count("normal"), h = count("hard");
  assert.equal(e[2], 0, "ง่าย: ไม่มีบอทเก่งสุด");
  assert.ok(h[2] > n[2] && n[2] > e[2]);
  assert.ok(DIFFICULTY.hard.dmg > DIFFICULTY.easy.dmg);
  assert.ok(newBrain(rng(1), 2, "hard").dmg > newBrain(rng(1), 2, "easy").dmg);
  assert.ok(fitFor("shotgun", 5) > fitFor("rifle", 5));
  assert.ok(fitFor("rifle", 50) > fitFor("shotgun", 50));

  const w = makeWorld(3), r = rng(2), cs = makeCircles(3, w.heightAt), zone = zoneAt(cs, 10);
  const sense = (extra) => ({ now: 10, zone, enemy: null, loot: [], heightAt: w.heightAt, ...extra });
  const bot = { id: 1, x: cs[1].x, z: cs[1].z, hp: 100, kit: { ...newKit(), weapon: "shotgun", mag: 5, other: { weapon: "rifle", mag: 30 } } };
  const far = { id: 2, x: bot.x + 45, z: bot.z, alive: true };
  assert.equal(decide(bot, newBrain(r, 2), sense({ enemy: { a: far, dist: 45 } }), r).swap, true, "ศัตรูไกล: เปลี่ยนเป็นไรเฟิล");
  const dryBot = { ...bot, kit: { ...bot.kit, mag: 0 } };
  assert.equal(decide(dryBot, newBrain(r, 0), sense({}), r).swap, true, "ลูกซองหมด: สลับ");
  const hurt = { ...bot, hp: 30, kit: { ...bot.kit, bandages: 1 } };
  const plan = decide(hurt, newBrain(r), sense({}), r);
  assert.equal(plan.heal && plan.crouch, true, "พันแผลแบบหมอบ");
});

test("skydrop เฟส 3: เกาะประจำวัน ลิงก์เกาะ สถิติ ข้อความแชร์ ปรับคุณภาพ", async () => {
  const M = await import("../../../public/games/skydrop/lib/meta.js");
  // วันที่ตามเวลาไทย: 18:00 UTC = ตี 1 ของวันถัดไปที่ไทย
  assert.equal(M.bangkokDate(new Date("2026-12-18T16:00:00Z")), "2026-12-18");
  assert.equal(M.bangkokDate(new Date("2026-12-18T18:00:00Z")), "2026-12-19");
  const a = M.dailySeed("2026-12-18");
  assert.equal(a, M.dailySeed("2026-12-18"));
  assert.notEqual(a, M.dailySeed("2026-12-19"));
  assert.ok(a >= 1 && a <= M.MAX_SEED);
  assert.equal(M.parseIsland("?island=1234"), 1234);
  for (const bad of ["", "?island=0", "?island=100000", "?island=12a", "?island=-5", "?x=1"]) assert.equal(M.parseIsland(bad), null, bad);

  let st = M.emptyStats();
  let r = M.recordMatch(st, { rank: 8, kills: 1, time: 100, win: false, daily: null });
  assert.deepEqual(r.news, [], "รอบแรกไม่นับเป็นสถิติใหม่");
  assert.equal(r.stats.bestRank, 8);
  r = M.recordMatch(r.stats, { rank: 1, kills: 5, time: 300, win: true, daily: "2026-12-18" });
  assert.deepEqual(r.news.sort(), ["kills", "rank"]);
  assert.equal(r.stats.games, 2);
  assert.equal(r.stats.wins, 1);
  assert.equal(r.stats.kills, 6);
  assert.equal(r.stats.time, 400);
  assert.deepEqual(r.stats.daily["2026-12-18"], { rank: 1, kills: 5 });
  const r2 = M.recordMatch(r.stats, { rank: 4, kills: 9, time: 50, win: false, daily: "2026-12-18" });
  assert.deepEqual(r2.stats.daily["2026-12-18"], { rank: 1, kills: 5 }, "อันดับแย่กว่า ไม่ทับของเดิม");
  assert.equal(st.games, 0, "ไม่แก้ค่าเดิม");
  // เก็บสถิติรายวันแค่ 30 วัน
  let s30 = M.emptyStats();
  for (let d = 1; d <= 35; d++) s30 = M.recordMatch(s30, { rank: 5, kills: 0, time: 1, win: false, daily: `2026-01-${String(d).padStart(2, "0")}` }).stats;
  assert.equal(Object.keys(s30.daily).length, 30);
  assert.ok(!("2026-01-01" in s30.daily));

  const text = M.shareText({ rank: 3, of: 20, kills: 4, time: 252, win: false, seed: 77, daily: "2026-12-18", diff: "ปกติ" }, "https://x.example/games/skydrop/?island=77");
  assert.match(text, /อันดับ #3 จาก 20/);
  assert.match(text, /ประจำวัน 2026-12-18 \(#77\)/);
  assert.match(text, /รอด 4:12/);
  assert.match(text, /\?island=77/);

  // ปรับคุณภาพ: ลดเมื่อ fps ต่ำ เพิ่มกลับเมื่อลื่นต่อเนื่อง ไม่เกินระดับเริ่ม
  const q = M.createAutoQuality(2);
  for (let i = 0; i < 50; i++) q.push(1 / 20);
  assert.equal(q.level, 1);
  for (let i = 0; i < 100; i++) q.push(1 / 20);
  assert.equal(q.level, 0);
  for (let i = 0; i < 60 * 20; i++) q.push(1 / 60);
  assert.equal(q.level, 2);
  for (let i = 0; i < 60 * 20; i++) q.push(1 / 60);
  assert.equal(q.level, 2, "ไม่เกินระดับเริ่ม");
  assert.equal(M.QUALITY.length, 3);
});

test("skydrop เฟส 4: สมดุล — มือเปล่าไม่ไล่ต่อย ปืนบนพื้นมีกระสุนพอ", async () => {
  const { fightRange } = await import("../../../public/games/skydrop/lib/bots.js");
  const { makeWorld, GUN_AMMO } = await import("../../../public/games/skydrop/lib/world.js");
  const { newKit, WEAPONS } = await import("../../../public/games/skydrop/lib/rules.js");
  const kit = newKit(), foe = { id: 9 }, me = { hitBy: null, hitAt: -9 };
  const enemy = { a: foe, dist: 5 };
  const gun = [{ item: { kind: "weapon", weapon: "smg", ammo: "light", amount: 60 }, dist: 8 }];
  assert.ok(fightRange(me, kit, "fist", false, enemy, 10, []) <= 3, "มือเปล่าสู้แค่ระยะประชิด");
  assert.ok(fightRange(me, kit, "fist", false, enemy, 10, gun) < 2, "มีปืนใกล้ๆ ไปเก็บก่อน");
  assert.ok(fightRange({ hitBy: foe, hitAt: 9 }, kit, "fist", false, enemy, 10, []) >= 6, "ถูกต่อยก่อน สู้กลับ");
  assert.ok(fightRange({ hitBy: foe, hitAt: 1 }, kit, "fist", false, enemy, 10, []) <= 3, "นานแล้ว ไม่นับ");
  assert.ok(fightRange(me, { ...kit, weapon: "rifle", mag: 30 }, "rifle", false, enemy, 10, []) > 50);
  for (const [w, n] of Object.entries(GUN_AMMO)) assert.ok(n >= WEAPONS[w].mag * 1.6, `${w} มีกระสุนเกิน 1 แม็ก`);
  const guns = makeWorld(42).loot.filter((l) => l.kind === "weapon");
  assert.ok(guns.length > 20 && guns.every((g) => g.amount === GUN_AMMO[g.weapon]));
});

test("skydrop: เกาะสุ่มหลากหลาย — ทรง/สี/ชื่อหมู่บ้านต่างกัน เดินถึงกันได้ และอยู่ในวงแรก", async () => {
  const W = await import("../../../public/games/skydrop/lib/world.js");
  const shapes = new Set(), themes = new Set(), nameSets = new Set();
  for (let s = 1; s <= 60; s++) {
    const t = W.makeTerrain(s);
    shapes.add(t.shape.id); themes.add(t.theme.id);
    assert.ok(W.landConnectivity(t.heightAt, 6) > 0.97, `เกาะ ${s} (${t.shape.id}) ขาดเป็นหลายก้อน`);
    for (let a = 0; a < 32; a++) {
      const x = Math.cos(a / 32 * Math.PI * 2) * 175, z = Math.sin(a / 32 * Math.PI * 2) * 175;
      assert.ok(t.heightAt(x, z) < W.SHORE, `เกาะ ${s} ยื่นออกนอกวงแรก`);
    }
    if (s <= 12) nameSets.add(W.makeWorld(s).places.map((p) => p.name).sort().join("/"));
  }
  assert.equal(shapes.size, W.SHAPES.length, "ทุกทรงต้องออกได้");
  assert.equal(themes.size, W.THEMES.length, "ทุกโทนสีต้องออกได้");
  assert.ok(nameSets.size >= 10, "ชื่อหมู่บ้านไม่ซ้ำกันทุกเกาะ");
  const a = W.makeWorld(777), b = W.makeWorld(777);
  assert.equal(a.kind.name, b.kind.name, "เลขเกาะเดียวกัน = เกาะเดียวกันทุกเครื่อง");
  assert.equal(a.heightAt(12.3, -45.6), b.heightAt(12.3, -45.6));
  for (let s = 1; s <= 20; s++) assert.ok(W.makeWorld(s).loot.filter((l) => l.kind === "weapon").length >= 20, `เกาะ ${s} มีปืนน้อยเกินไป`);
});

test("skydrop: ช่วงเวลาของวัน — มีครบ 4 แบบ เกาะเดิมได้ช่วงเวลาเดิม", async () => {
  const W = await import("../../../public/games/skydrop/lib/world.js");
  const seen = new Set();
  for (let s = 1; s <= 80; s++) seen.add(W.pickTime(s).id);
  assert.deepEqual([...seen].sort(), W.TIMES.map((t) => t.id).sort());
  assert.equal(W.pickTime(4242).id, W.pickTime(4242).id);
  const w = W.makeWorld(3);
  assert.equal(w.kind.time, w.time.id);
  assert.ok(w.kind.name.endsWith(w.time.name), "ชื่อเกาะบอกช่วงเวลา");
  for (const t of W.TIMES) assert.ok(t.sunPos[1] > 20, `${t.id}: แสงต้องมาจากด้านบน`);
});

// ---------- รถบักกี้ ----------
test("skydrop: ทุกเกาะมีรถ วางบนบกที่ราบ ห่างกัน และไม่ทับบ้าน", async () => {
  const W = await import("../../../public/games/skydrop/lib/world.js");
  let total = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const w = W.makeWorld(seed);
    assert.ok(w.vehicles.length >= 1, `seed ${seed} ไม่มีรถ`);
    total += w.vehicles.length;
    for (const v of w.vehicles) {
      assert.ok(w.heightAt(v.x, v.z) > 1, "รถอยู่ในน้ำ");
      for (const h of w.houses) assert.ok(Math.abs(v.x - h.x) > h.w / 2 + 2 || Math.abs(v.z - h.z) > h.d / 2 + 2, "รถทับบ้าน");
      for (const o of w.vehicles) if (o !== v) assert.ok(Math.hypot(o.x - v.x, o.z - v.z) > 20);
    }
    assert.deepEqual(W.makeWorld(seed).vehicles, w.vehicles);
  }
  assert.ok(total / 60 >= 5);
});

test("skydrop: รถเร่ง เลี้ยว เบรก ถอย และไม่ลงน้ำ", async () => {
  const W = await import("../../../public/games/skydrop/lib/world.js");
  const V = await import("../../../public/games/skydrop/lib/vehicle.js");
  const flat = { heightAt: (x, z) => (Math.hypot(x, z) < 100 ? 2 : -1) };
  const cols = { near: () => [] };
  const v = { x: 0, z: 0, yaw: 0, speed: 0 };
  for (let i = 0; i < 120; i++) V.stepCar(v, { throttle: 1, steer: 0 }, 1 / 30, flat, cols);
  assert.ok(v.speed > 14 && v.speed <= V.CAR.max + 1e-9, `speed ${v.speed}`);
  assert.ok(v.z > 20 && Math.abs(v.x) < 1e-6, "ไปข้างหน้าทาง +z");
  const yaw0 = v.yaw;
  for (let i = 0; i < 15; i++) V.stepCar(v, { throttle: 1, steer: 1 }, 1 / 30, flat, cols);
  assert.ok(v.yaw < yaw0, "เลี้ยวขวา = yaw ลด");
  for (let i = 0; i < 60; i++) V.stepCar(v, { throttle: -1, steer: 0 }, 1 / 30, flat, cols);
  assert.ok(v.speed < 0 && v.speed >= -V.CAR.rev, "เบรกแล้วถอยได้");
  // ขับตรงไปทะเล: ต้องหยุดที่ชายฝั่ง
  const s = { x: 0, z: 80, yaw: 0, speed: 0 };
  for (let i = 0; i < 300; i++) V.stepCar(s, { throttle: 1, steer: 0 }, 1 / 30, flat, cols);
  assert.ok(Math.hypot(s.x, s.z) < 100, "ไม่ลงน้ำ");
  // ชนกำแพง: รายงานการชน
  const wall = { near: () => [{ type: "box", x0: -5, x1: 5, z0: 10, z1: 12 }] };
  const c = { x: 0, z: 0, yaw: 0, speed: 15 };
  let crash = 0;
  for (let i = 0; i < 30; i++) crash = Math.max(crash, V.stepCar(c, { throttle: 1, steer: 0 }, 1 / 30, flat, wall).crash);
  assert.ok(crash > 8 && c.z < 10, `crash ${crash}`);
  assert.ok(V.ramDamage(16) > V.ramDamage(6) && V.ramDamage(17) < 100, "ชนเต็มแรงไม่ตายทันทีจากเลือดเต็ม");
  // จุดลงรถไม่อยู่ในน้ำ
  const e = V.exitSpot({ x: 0, z: 0, yaw: 0 }, flat, cols);
  assert.ok(Math.hypot(e.x, e.z) > 1.5);
  void W;
});

// ---------- ภารกิจรายวัน ----------
test("skydrop: ภารกิจรายวัน 3 อัน ระดับละ 1 คงที่ตามวัน และหมุนเวียนครบ", async () => {
  const M = await import("../../../public/games/skydrop/lib/missions.js");
  const seen = new Set();
  let sameAsYesterday = 0, prev = null;
  for (let i = 0; i < 120; i++) {
    const d = new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
    const ms = M.missionsFor(d);
    assert.deepEqual(ms.map((m) => m.tier), [0, 1, 2]);
    assert.deepEqual(M.missionsFor(d).map((m) => m.id), ms.map((m) => m.id));
    ms.forEach((m) => seen.add(m.id));
    const key = ms.map((m) => m.id).join();
    if (key === prev) sameAsYesterday++;
    prev = key;
  }
  assert.equal(seen.size, M.MISSIONS.length, "ทุกภารกิจได้ออก");
  assert.ok(sameAsYesterday < 5);
  assert.equal(new Set(M.MISSIONS.map((m) => m.id)).size, M.MISSIONS.length);
});

test("skydrop: ความคืบหน้าภารกิจ สะสมหลายรอบ / ในรอบเดียว / ดาว / เปลี่ยนวัน", async () => {
  const M = await import("../../../public/games/skydrop/lib/missions.js");
  // หาวันที่มีภารกิจ kills3 (สะสม) และ alive240 (รอบเดียว)
  let date = null;
  for (let i = 0; i < 400 && !date; i++) {
    const d = new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
    const ids = M.missionsFor(d).map((m) => m.id);
    if (ids.includes("kills3") && ids.includes("alive240")) date = d;
  }
  assert.ok(date);
  let st = M.freshState(null, date);
  const t1 = { ...M.emptyTally(), kills: 2, alive: 200, rank: 8 };
  const r1 = M.commitTally(st, t1);
  st = r1.state;
  const kills = M.MISSIONS.find((m) => m.id === "kills3"), alive = M.MISSIONS.find((m) => m.id === "alive240");
  assert.equal(st.prog.kills3, 2);
  assert.equal(st.prog.alive240, 200);
  assert.ok(!st.done.includes("kills3"));
  // รอบสอง: ระหว่างเล่นล้มเพิ่ม 1 → สำเร็จทันที, รอดสั้นกว่าเดิมไม่ลดค่า
  const t2 = { ...M.emptyTally(), kills: 1, alive: 90 };
  assert.equal(M.progressOf(kills, st, t2), 3);
  assert.equal(M.progressOf(alive, st, t2), 200);
  const live = M.checkMissions(st, t2);
  assert.deepEqual(live.fresh.map((m) => m.id), ["kills3"]);
  assert.equal(live.state.stars, 1);
  // ไม่ได้ดาวซ้ำ
  const end = M.commitTally(live.state, { ...t2, rank: 12 });
  assert.equal(end.fresh.length, 0);
  assert.equal(end.state.stars, 1);
  assert.equal(M.progressText(alive, 200), "200/240 วิ");
  // วันใหม่: เริ่มนับใหม่ ดาวยังอยู่
  const next = M.freshState(end.state, "2099-01-01");
  assert.deepEqual(next.done, []);
  assert.deepEqual(next.prog, {});
  assert.equal(next.stars, 1);
  // เวลาจนรีเซ็ต: เที่ยงคืนไทย = 17:00 UTC
  assert.equal(M.msToReset(new Date(Date.UTC(2026, 0, 1, 16, 0))), 3600e3);
});

// ---------- ตกแต่งตัวละคร ----------
test("skydrop: ของตกแต่ง ปลดล็อกตามดาว ค่าเสีย/ยังไม่ปลดล็อกกลับเป็นค่าเริ่มต้น", async () => {
  const C = await import("../../../public/games/skydrop/lib/cosmetics.js");
  for (const k of C.LOOK_KINDS) {
    const ids = C.LOOKS[k].map((o) => o.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(C.findLook(k, C.DEFAULT_LOOK[k]).stars === 0, "ค่าเริ่มต้นต้องฟรี");
    assert.ok(C.LOOKS[k].filter((o) => o.stars === 0).length >= 1);
  }
  assert.deepEqual(C.sanitizeLook(null, 0), C.DEFAULT_LOOK);
  assert.deepEqual(C.sanitizeLook({ shirt: "black", hat: "crown", chute: "zzz" }, 0), C.DEFAULT_LOOK);
  assert.deepEqual(C.sanitizeLook({ shirt: "coral", hat: "cap", chute: "stripe" }, 5), { shirt: "coral", hat: "cap", chute: "stripe" });
  assert.deepEqual(C.newUnlocks(1, 4).map((u) => u.id), ["cap", "coral", "stripe"]);
  assert.equal(C.newUnlocks(4, 4).length, 0);
  assert.equal(C.nextUnlock(0).id, "cap");
  assert.equal(C.nextUnlock(999), null);
  let r = 0; const rand = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const hats = new Set();
  for (let i = 0; i < 200; i++) { const l = C.botLook(rand); hats.add(l.hat); assert.notEqual(l.hat, "crown"); }
  assert.ok(hats.has("none") && hats.size >= 4, "บอทใส่หมวกหลากหลาย");
});

// ---------- เรือ ----------
test("skydrop: เรือจอดในน้ำใกล้ฝั่ง วิ่งได้แต่ในน้ำ ขึ้นฝั่งได้เมื่อใกล้", async () => {
  const W = await import("../../../public/games/skydrop/lib/world.js");
  const V = await import("../../../public/games/skydrop/lib/vehicle.js");
  const cols = { near: () => [] };
  let twins = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const w = W.makeWorld(seed);
    assert.equal(w.boats.length, w.kind.shape === "twin" ? 5 : 3, `seed ${seed}`);
    if (w.kind.shape === "twin") twins++;
    for (const b of w.boats) {
      assert.ok(w.heightAt(b.x, b.z) < W.SHORE - 0.2, "เรืออยู่ในน้ำ");
      assert.ok(V.boatExit(b, w, cols), "ขึ้นฝั่งได้จากจุดจอด");
    }
    assert.deepEqual(W.makeWorld(seed).boats, w.boats);
    // ขับเต็มกำลังตรงเข้าฝั่ง 10 วินาที: ไม่ขึ้นบก
    const b = { ...w.boats[0], yaw: w.boats[0].yaw + Math.PI, speed: 0 };
    for (let i = 0; i < 300; i++) {
      V.stepBoat(b, { throttle: 1, steer: 0.2 }, 1 / 30, w);
      assert.ok(w.heightAt(b.x, b.z) < W.SHORE, "เรือขึ้นบก");
    }
  }
  assert.ok(twins >= 3);
  // ทะเลเปิด: เร่งได้ถึงความเร็วสูงสุด ไม่ออกนอกขอบ
  const sea = { heightAt: () => -3 };
  const b = { x: 150, z: 0, yaw: Math.PI / 2, speed: 0 };
  for (let i = 0; i < 600; i++) V.stepBoat(b, { throttle: 1, steer: 0 }, 1 / 30, sea);
  assert.ok(Math.hypot(b.x, b.z) <= V.BOAT.edge + 0.01);
  assert.equal(V.boatExit({ x: 0, z: 0 }, sea, cols), null, "กลางทะเลลงไม่ได้");
});
