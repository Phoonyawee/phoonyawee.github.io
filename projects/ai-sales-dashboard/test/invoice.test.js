// AI Invoice Matching เฟส 1: เลขผู้เสียภาษี, 3-way matching และเคสตัวอย่าง 10 ใบ
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isValidTaxId, taxIdCheckDigit, formatTaxId } from "../../../public/projects/invoice-matching/lib/tax-id.js";
import { SAMPLE_INVOICES, VENDORS, BUYER, sampleMaster } from "../../../public/projects/invoice-matching/lib/sample-data.js";
import { matchInvoice, toApproved, summarize, similarity, thaiDate } from "../../../public/projects/invoice-matching/lib/match.js";

const master = sampleMaster();
const results = Object.fromEntries(SAMPLE_INVOICES.map((s) => [s.id, matchInvoice(s.extracted, master)]));
const codes = (r, level) => r.checks.filter((c) => !level || c.level === level).map((c) => c.code).sort();

test("เลขผู้เสียภาษี 13 หลัก: หลักตรวจสอบและรูปแบบ", () => {
  for (const v of [...VENDORS, BUYER]) assert.ok(isValidTaxId(v.taxId), v.name);
  assert.equal(taxIdCheckDigit("099550001234"), 9);
  assert.ok(!isValidTaxId("0995500077832"), "อ่านเลขผิดหนึ่งหลักต้องจับได้");
  assert.ok(!isValidTaxId("12345"));
  assert.equal(formatTaxId("0995500012349"), "0-9955-00012-34-9");
  assert.ok([...VENDORS, BUYER].every((v) => v.taxId.startsWith("099")), "ข้อมูลสมมติทั้งหมด");
});

test("ผลตรวจทั้ง 10 เคสตรงตามที่ออกแบบ", () => {
  const expected = {
    "INV-01": ["match", []],
    "INV-02": ["minor", []],
    "INV-03": ["mismatch", ["price_over"]],
    "INV-04": ["mismatch", ["qty_over"]],
    "INV-05": ["match", []],
    "INV-06": ["mismatch", ["vat"]],
    "INV-07": ["mismatch", ["duplicate", "qty_over"]],
    "INV-08": ["mismatch", ["po_not_found"]],
    "INV-09": ["mismatch", ["taxid_mismatch"]],
    "INV-10": ["minor", []],
  };
  for (const [id, [status, errors]] of Object.entries(expected)) {
    assert.equal(results[id].status, status, id);
    assert.deepEqual(codes(results[id], "error"), errors, id);
  }
  assert.deepEqual(codes(results["INV-02"], "warn"), ["price_within"]);
  assert.deepEqual(codes(results["INV-10"], "warn"), ["taxid_checksum"]);
  assert.ok(codes(results["INV-05"], "info").includes("po_open"), "ส่งของบางส่วนแจ้งยอดค้างรับ");
  assert.ok(results["INV-09"].checks.find((c) => c.code === "taxid_mismatch").detail.includes("ดิจิทัลเกียร์"));
});

test("จับคู่รายการกับ PO ได้ทุกบรรทัด (ยกเว้นใบที่ไม่มี PO)", () => {
  for (const s of SAMPLE_INVOICES) {
    const r = results[s.id];
    if (s.id === "INV-08") { assert.equal(r.po, null); continue; }
    assert.ok(r.lines.length > 0 && r.lines.every((l) => l.po), s.id);
    const codesUsed = r.lines.map((l) => l.po.code);
    assert.equal(new Set(codesUsed).size, codesUsed.length, `${s.id} ไม่จับคู่ซ้ำ`);
  }
  const over = results["INV-03"].lines.find((l) => l.priceDiffPct > 1);
  assert.ok(over && over.priceDiffPct > 5);
});

test("อนุมัติแล้วตรวจซ้ำ ต้องเจอใบซ้ำ และวางบิลส่วนที่เหลือไม่ได้เกินที่รับ", () => {
  const s = SAMPLE_INVOICES.find((x) => x.id === "INV-01");
  const approved = [...master.history, toApproved(s.extracted, results["INV-01"])];
  const again = matchInvoice(s.extracted, master, undefined, approved);
  assert.equal(again.status, "mismatch");
  assert.ok(codes(again, "error").includes("duplicate"));
  assert.ok(codes(again, "error").includes("qty_over"), "ของที่วางบิลไปแล้วนับเป็นวางบิลแล้ว");
});

test("ตรวจตัวเลขในใบที่สร้างเอง: ยอดรายการ, ยอดรวม, VAT, ยอดสุทธิ, ข้อมูลขาด", () => {
  const base = structuredClone(SAMPLE_INVOICES[0].extracted);
  base.lines[0].amount += 100;
  base.subtotal += 50;
  base.total += 5;
  const r = matchInvoice(base, master);
  for (const c of ["line_amount", "subtotal", "total"]) assert.ok(codes(r, "error").includes(c), c);

  const empty = matchInvoice({ invoiceNo: "", lines: [] }, master);
  assert.equal(empty.status, "mismatch");
  assert.ok(empty.checks.filter((c) => c.code === "missing").length >= 4);
});

test("ความคล้ายของชื่อสินค้า, วันที่ไทย และสรุปคิว", () => {
  assert.ok(similarity("กระดาษ A4 80 แกรม", "กระดาษถ่ายเอกสาร A4 80g") > 0.4);
  assert.ok(similarity("กระดาษ A4", "เบรกเกอร์ 1P 20A") < 0.2);
  assert.equal(thaiDate("2026-11-18"), "18/11/2569");
  const sum = summarize(SAMPLE_INVOICES.map((s) => ({ ...s, result: results[s.id] })));
  assert.deepEqual(sum.count, { match: 2, minor: 2, mismatch: 6 });
  assert.equal(sum.n, 10);
  assert.equal(sum.total, 149204);
  assert.equal(sum.held, 62180.9);
});

test("ไฟล์เอกสารตัวอย่างมีครบ", () => {
  for (const s of SAMPLE_INVOICES) {
    const p = fileURLToPath(new URL(`../../../public/projects/invoice-matching/samples/${s.file}`, import.meta.url));
    assert.ok(existsSync(p), s.file);
  }
});
