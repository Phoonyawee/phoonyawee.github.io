// โควตา: วันละ/เดือนละ แยกโปรเจกต์ รีเซ็ตตามเวลาไทย
import { test } from "node:test";
import assert from "node:assert/strict";
import { createQuota, memoryStore, periods, upstashStore } from "../backend/quota.js";

test("periods: นับวัน/เดือนตามเวลาไทย", () => {
  // 31 ธ.ค. 2026 18:30 UTC = 1 ม.ค. 2027 01:30 เวลาไทย
  const p = periods(Date.UTC(2026, 11, 31, 18, 30));
  assert.equal(p.day, "2027-01-01");
  assert.equal(p.month, "2027-01");
  assert.equal(p.dayResetsAt, "2027-01-01T17:00:00.000Z");
  assert.equal(p.monthResetsAt, "2027-01-31T17:00:00.000Z");
});

test("ครบวันละ 10 แล้วล็อก วันถัดไปใช้ได้ใหม่ และแยกโปรเจกต์", async () => {
  let now = Date.UTC(2026, 11, 12, 3);
  const q = createQuota({ store: memoryStore(), dayLimit: 10, monthLimit: 50, now: () => now });
  for (let i = 0; i < 10; i++) assert.equal((await q.reserve("sales")).ok, true);
  const r = await q.reserve("sales");
  assert.equal(r.ok, false);
  assert.equal(r.full, "day");
  assert.equal(r.status.day.used, 10);
  assert.equal((await q.status("sales")).full, "day");
  assert.equal((await q.reserve("opd")).ok, true, "โควตา OPD แยกจาก sales");

  now += 24 * 3600_000;
  const next = await q.reserve("sales");
  assert.equal(next.ok, true);
  assert.equal(next.status.day.used, 1);
  assert.equal(next.status.month.used, 11);
});

test("ครบเดือนละ 50 แล้วปิดทั้งเดือน เดือนใหม่เปิดเอง", async () => {
  let now = Date.UTC(2026, 11, 1, 3);
  const q = createQuota({ store: memoryStore(), dayLimit: 10, monthLimit: 50, now: () => now });
  for (let d = 0; d < 5; d++, now += 24 * 3600_000) for (let i = 0; i < 10; i++) await q.reserve("opd");
  const r = await q.reserve("opd");
  assert.equal(r.ok, false);
  assert.equal(r.full, "month");
  assert.equal(r.status.month.used, 50);
  assert.equal((await q.status("opd")).full, "month");
  now = Date.UTC(2027, 0, 1, 3);
  assert.equal((await q.reserve("opd")).ok, true);
});

test("refund: ข้อที่ error ไม่นับ", async () => {
  const q = createQuota({ store: memoryStore(), dayLimit: 10, monthLimit: 50 });
  await q.reserve("sales");
  await q.refund("sales");
  const s = await q.status("sales");
  assert.equal(s.day.used, 0);
  assert.equal(s.month.used, 0);
});

test("upstashStore: ส่งคำสั่ง Redis ถูกรูปแบบ", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    const body = JSON.parse(init.body);
    const result = url.endsWith("/pipeline") ? [{ result: 3 }, { result: 1 }] : body[0] === "MGET" ? { result: ["3", null] } : { result: 2 };
    return { ok: true, json: async () => result };
  };
  const s = upstashStore("https://x.upstash.io/", "tok", fakeFetch);
  assert.equal(await s.incr("k", 60), 3);
  assert.deepEqual(await s.get(["k", "m"]), [3, 0]);
  await s.decr("k");
  assert.deepEqual(calls.map((c) => [c.url, c.body]), [
    ["https://x.upstash.io/pipeline", [["INCR", "k"], ["EXPIRE", "k", "60"]]],
    ["https://x.upstash.io/", ["MGET", "k", "m"]],
    ["https://x.upstash.io/", ["DECR", "k"]],
  ]);
  assert.equal(calls[0].auth, "Bearer tok");
});
