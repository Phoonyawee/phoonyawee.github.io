import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSalesDB } from "../../../public/projects/ai-sales-dashboard/lib/sales-query.js";
import { createDemoAssistant } from "../../../public/projects/ai-sales-dashboard/lib/demo-assistant.js";

const data = JSON.parse(fs.readFileSync(new URL("../../../public/projects/ai-sales-dashboard/data/sales.json", import.meta.url), "utf8"));
const demo = createDemoAssistant(createSalesDB(data));
const firstQuery = (q) => demo.answer(q).steps[0]?.input;

test("example questions all produce an answer and a chart", () => {
  for (const q of [
    "ยอดขายรายเดือนของแต่ละสาขาเป็นอย่างไร", "สัดส่วนยอดขายแต่ละหมวดสินค้า",
    "พนักงานขายคนไหนทำยอดได้ดีที่สุด 5 อันดับ", "สาขาไหนทำได้ตามเป้ามากที่สุด",
    "ไตรมาสไหนกำไรขั้นต้นสูงสุด", "สินค้าไหนมีอัตรากำไรต่ำที่สุด",
  ]) {
    const r = demo.answer(q);
    assert.equal(r.matched, true, q);
    assert.equal(r.charts.length, 1, q);
  }
});

test("parses filters, metric and grouping", () => {
  assert.deepEqual(firstQuery("สาขาไหนขายมือถือได้มากที่สุดในไตรมาส 3"), {
    metric: "sales", group_by: "branch", sort: "desc",
    filters: { category: ["มือถือ"], month_from: "2026-07", month_to: "2026-09" },
  });
  assert.deepEqual(firstQuery("เทียบยอดขายมือถือกับคอมพิวเตอร์รายไตรมาสของสาขาชลบุรี"), {
    metric: "sales", group_by: "quarter", split_by: "category",
    filters: { category: ["คอมพิวเตอร์", "มือถือ"], branch: ["ชลบุรี"] },
  });
  assert.equal(firstQuery("ไตรมาสไหนกำไรขั้นต้นสูงสุด").metric, "profit");
  assert.equal(firstQuery("สินค้าไหนมีอัตรากำไรต่ำที่สุด").sort, "asc");
});

test("numbers come from the real data", () => {
  assert.match(demo.answer("ยอดขายรวมทั้งปีเท่าไหร่").answer, /86,159,870/);
  assert.match(demo.answer("เดือนไหนทำรายได้มากที่สุด").answer, /ธันวาคม\*\* ที่ 11,143,330/);
  assert.match(demo.answer("ชลบุรีเดือนไหนยอดขายดีที่สุด").answer, /3,540,610/);
});

test("trend wording only says ต่อเนื่อง when every step moves the same way", () => {
  assert.match(demo.answer("ไตรมาสไหนกำไรขั้นต้นสูงสุด").answer, /เพิ่มขึ้นต่อเนื่อง/);
  const monthly = demo.answer("เดือนไหนทำรายได้มากที่สุด").answer;
  assert.doesNotMatch(monthly, /ต่อเนื่อง/);
  assert.match(monthly, /แนวโน้มโดยรวมเพิ่มขึ้น.*แม้/);
});

test("out-of-scope questions are answered honestly without charts", () => {
  for (const q of ["ยอดขายปี 2025 เท่าไหร่", "สาขาเชียงใหม่ขายได้เท่าไหร่", "ราคาทองวันนี้"]) {
    assert.equal(demo.answer(q).charts.length, 0, q);
  }
  assert.equal(demo.answer("ราคาทองวันนี้").matched, false);
});

test("compound questions answer every part and link 'สินค้านั้น' to the first answer", () => {
  const d = createDemoAssistant(createSalesDB(data));
  const r = d.answer("สินค้าขายดี และพนักงานคนไหนขายสินค้านั้นได้เยอะสุด");
  assert.equal(r.charts.length, 2);
  assert.deepEqual(r.steps[2].input.filters, { product: ['โน้ตบุ๊ก Office 14"'] });
  assert.equal(r.steps[2].input.group_by, "salesperson");
  assert.match(r.answer, /โน้ตบุ๊ก Office 14"\*\*[\s\S]*สุดารัตน์ คงเพชร\*\* ที่ 1,946,700/);
  // ไม่แยกคำว่า "และ" ที่เชื่อมสิ่งของ
  assert.equal(d.answer("เปรียบเทียบชลบุรีและระยอง").charts.length, 1);
});

test("follow-up questions remember the previous answer", () => {
  const d = createDemoAssistant(createSalesDB(data));
  d.answer("สินค้าไหนขายดีที่สุด");
  d.answer("ใครขายตัวนั้นได้มากที่สุด");
  const s = d.answer("แล้วสาขาไหนขายสินค้านั้นได้เยอะสุด").steps[0].input;
  assert.deepEqual([s.group_by, s.filters], ["branch", { product: ['โน้ตบุ๊ก Office 14"'] }]);
  assert.match(d.answer("คนนั้นขายได้เท่าไหร่").answer, /สุดารัตน์ คงเพชร.*10,513,870/);
  d.answer("ชลบุรีเดือนไหนยอดขายดีที่สุด");
  assert.deepEqual(d.answer("แล้วระยองล่ะ").steps[0].input.filters, { branch: ["ระยอง"] });
  assert.deepEqual(d.answer("แล้วไตรมาส 2 ล่ะ").steps[0].input.filters, { branch: ["ระยอง"], month_from: "2026-04", month_to: "2026-06" });
});

test("reference words like สิ่งนั้น / มัน / ตัวนั้น point back to the first answer", () => {
  for (const q of [
    "ของขายดีสุด และพนักงานที่ขายสิ่งนั้นได้เยอะสุด",
    "อะไรขายดีที่สุด แล้วใครขายมันได้มากที่สุด",
    "สินค้าตัวไหนขายดีสุด และใครขายตัวนั้นเก่งสุด",
  ]) {
    const d = createDemoAssistant(createSalesDB(data));
    const second = d.answer(q).steps[2].input;
    assert.deepEqual([second.group_by, second.filters], ["salesperson", { product: ['โน้ตบุ๊ก Office 14"'] }], q);
  }
});

test("'how much' questions answer with the total first", () => {
  const d = createDemoAssistant(createSalesDB(data));
  d.answer("ของขายดีสุด และพนักงานที่ขายสิ่งนั้นได้เยอะสุด");
  const r = d.answer("แล้วพนักงานคนนั้นขายโน้ตบุ๊กได้แค่ไหน");
  assert.deepEqual(r.steps[0].input.filters.salesperson, ["สุดารัตน์ คงเพชร"]);
  assert.match(r.answer, /^โน้ตบุ๊ก.*ของสุดารัตน์ คงเพชร ทั้งปี 2569: ยอดขายรวม \*\*/);
});

test("top-N แล้วอ้างถึงทั้งชุด: ใคร/สาขาไหนขายสินค้าเหล่านี้", () => {
  demo.reset();
  const r = demo.answer("สินค้ายอดนิยมสามอันดับ และใครขายสินค้าเหล่านี้ได้มากสุด และสาขาไหนขายสินค้าพวกนี้ได้");
  assert.equal(r.matched, true);
  assert.equal(r.steps[0].input.limit, 3, "สามอันดับ = 3");
  const top3 = createSalesDB(data).query({ group_by: "product", sort: "desc", limit: 3 }).labels;
  const queries = r.steps.filter((s) => s.tool === "query_sales").map((s) => s.input);
  const who = queries.find((q) => q.group_by === "salesperson" && !q.split_by);
  const where = queries.find((q) => q.group_by === "branch" && !q.split_by);
  assert.deepEqual(who.filters.product, top3, "กรองตามสินค้า 3 อันดับ ไม่ใช่ยอดรวมทุกสินค้า");
  assert.deepEqual(where.filters.product, top3);
  assert.match(r.answer, /แยกรายสินค้า/);
  assert.equal(r.charts.length, 3);
  // คำถามต่อเนื่อง: ยังจำชุดเดิม
  const next = demo.answer("แล้วใครขายสินค้าเหล่านี้ได้น้อยสุด");
  assert.deepEqual(next.steps[0].input.filters.product, top3);
  assert.equal(next.steps[0].input.sort, "asc");
  demo.reset();
  assert.equal(firstQuery("พนักงานท็อปห้า").limit, 5);
});
