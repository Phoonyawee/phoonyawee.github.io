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
