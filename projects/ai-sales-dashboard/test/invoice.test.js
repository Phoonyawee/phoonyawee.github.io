// AI Invoice Matching เฟส 1: เลขผู้เสียภาษี, 3-way matching และเคสตัวอย่าง 10 ใบ
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isValidTaxId, taxIdCheckDigit, formatTaxId } from "../../../public/projects/invoice-matching/lib/tax-id.js";
import { SAMPLE_INVOICES, VENDORS, BUYER, sampleMaster } from "../../../public/projects/invoice-matching/lib/sample-data.js";
import { matchInvoice, toApproved, summarize, similarity, thaiDate } from "../../../public/projects/invoice-matching/lib/match.js";
import {
  sampleState, evaluate, approve, hold, returnToVendor, reopen, updateExtracted, addUpload, addReceipt,
  poLineStatus, emailDraft, reportData, sortQueue, mainProblem,
} from "../../../public/projects/invoice-matching/lib/workflow.js";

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

// ---------- เฟส 2: ขั้นตอนงาน ----------
const byId = (st, id) => evaluate(st).find((i) => i.id === id);

test("คิว: เรียงใบที่ไม่ตรงก่อน และประเด็นหลักเป็นภาษาคน", () => {
  const st = sampleState();
  const q = sortQueue(evaluate(st));
  assert.deepEqual(q.map((i) => i.result.status).slice(0, 6), Array(6).fill("mismatch"));
  assert.equal(q.at(-1).result.status, "match");
  assert.equal(mainProblem(byId(st, "INV-03").result).label, "ราคาสูงกว่า PO");
  assert.equal(mainProblem(byId(st, "INV-01").result), null);
});

test("อนุมัติ: ใบไม่ตรงต้องมีเหตุผล, อนุมัติแล้วนับเป็นวางบิลแล้ว", () => {
  const st = sampleState();
  assert.throws(() => approve(st, "INV-08"), /เหตุผล/);
  approve(st, "INV-08", "ผู้จัดการอนุมัติแล้ว");
  assert.equal(st.invoices.find((i) => i.id === "INV-08").state, "approved");
  approve(st, "INV-01");
  const po = st.master.pos.find((p) => p.no === "PO-2569-0101");
  assert.deepEqual(poLineStatus(st, po).map((l) => l.billed), [50, 20, 10]);
  assert.equal(byId(st, "INV-01").result.status, "match", "ใบที่อนุมัติไม่ชนกับตัวเอง");
  // ส่งใบเดิมซ้ำเข้ามา ต้องจับได้
  const dup = addUpload(st, { name: "inv-01.pdf" });
  assert.ok(byId(st, dup.id).result.checks.some((c) => c.code === "duplicate"));
  hold(st, "INV-02", "รอจัดซื้อ"); returnToVendor(st, "INV-06", "อีเมล");
  reopen(st, "INV-01");
  assert.equal(poLineStatus(st, po)[0].billed, 0, "เปิดตรวจใหม่แล้วไม่นับเป็นวางบิล");
  assert.deepEqual(st.invoices.filter((i) => ["INV-02", "INV-06"].includes(i.id)).map((i) => i.state), ["held", "returned"]);
});

test("แก้ข้อมูลที่อ่านผิด และรับของเพิ่ม ทำให้ผลตรวจเปลี่ยน", () => {
  const st = sampleState();
  const ex = structuredClone(st.invoices.find((i) => i.id === "INV-10").extracted);
  updateExtracted(st, "INV-10", { ...ex, vendorTaxId: "0995500077882" });
  assert.equal(byId(st, "INV-10").result.status, "match");
  assert.match(st.invoices.find((i) => i.id === "INV-10").log.at(-1).note, /0995500077832 → 0995500077882/);

  assert.throws(() => addReceipt(st, { po: "PO-2569-0104", date: "2026-11-20", lines: [{ code: "CL-101", qty: 11 }] }), /ไม่เกิน 10/);
  const gr = addReceipt(st, { po: "PO-2569-0104", date: "2026-11-20", lines: [{ code: "CL-101", qty: 10 }] });
  assert.equal(gr.no, "GR-2569-0474");
  assert.equal(byId(st, "INV-04").result.status, "match");
});

test("อัปโหลด: ไฟล์ตัวอย่างอ่านได้ทันที ไฟล์อื่นรอกรอกข้อมูล", () => {
  const st = sampleState();
  const a = addUpload(st, { name: "INV-03.PDF" });
  const b = addUpload(st, { name: "scan.jpg" });
  assert.deepEqual([a.id, b.id], ["INV-11", "INV-12"]);
  assert.equal(byId(st, a.id).result.status, "mismatch");
  assert.equal(b.extracted.invoiceNo, "");
  assert.ok(b.photo);
  assert.ok(byId(st, b.id).result.checks.some((c) => c.code === "missing"));
});

test("ร่างอีเมลส่งกลับผู้ขาย: ใส่ประเด็นและสิ่งที่ขอให้ทำ ไม่ใส่ปัญหาการอ่านของเราเอง", () => {
  const st = sampleState();
  const d = emailDraft(byId(st, "INV-06"), st.master);
  assert.equal(d.to, "billing@primeoffice.example");
  assert.match(d.subject, /IV-6612-0063/);
  assert.match(d.body, /VAT 7% ไม่ถูกต้อง/);
  assert.match(d.body, /1,204\.00/);
  assert.match(d.body, /ออกใบกำกับภาษีฉบับใหม่/);
  assert.equal(emailDraft(byId(st, "INV-10"), st.master).issues, 0, "เลขอ่านผิดเป็นปัญหาของเรา");
});

test("รายงาน: นับประเด็นครั้งเดียวต่อใบ และยอดพักจ่ายตามผู้ขาย", () => {
  const st = sampleState("2026-12-01T09:00:00.000Z");
  approve(st, "INV-01", "", "2026-12-01T10:00:00.000Z");
  const d = reportData(evaluate(st));
  assert.equal(d.autoRate, 20);
  assert.equal(d.byState.approved.n, 1);
  const p = Object.fromEntries(d.problems);
  assert.equal(p["วางบิลเกินที่รับ"], 2);
  assert.equal(p["ใบแจ้งหนี้ซ้ำ"], 1);
  assert.equal(d.heldByVendor.reduce((s, x) => s + x[1], 0), d.held);
  assert.equal(d.log[0].action, "อนุมัติ");
});

// ---------- เฟส 3: โหมด AI (ใช้ client ปลอม ไม่เรียก API จริง) ----------
import { readFileSync } from "node:fs";
import { normalizeExtraction, normalizeDate, checkEmailPayload, EXTRACT_SCHEMA } from "../../../public/projects/invoice-matching/lib/extract.js";
import { checkFilePayload, extractInvoice, draftEmail, UserFacingError } from "../backend/invoice.js";

const fakeClient = (reply, stop = "end_turn") => {
  const calls = [];
  return {
    calls,
    messages: { create: async (body) => { calls.push(body); return { model: body.model, stop_reason: stop, content: [{ type: "text", text: JSON.stringify(reply) }], usage: { input_tokens: 1, output_tokens: 1 } }; } },
    beta: { messages: { create: async (body) => { calls.push(body); return { model: body.model, stop_reason: stop, content: [{ type: "text", text: JSON.stringify(reply) }], usage: {} }; } } },
  };
};
const samplePdf = readFileSync(new URL("../../../public/projects/invoice-matching/samples/inv-03.pdf", import.meta.url));
const sampleJpg = readFileSync(new URL("../../../public/projects/invoice-matching/samples/inv-10.jpg", import.meta.url));

test("schema ของ structured outputs: ทุก object ปิด additionalProperties และ required ครบ", () => {
  const walk = (s) => {
    if (s?.type === "object") {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(walk);
    }
    if (s?.type === "array") walk(s.items);
  };
  walk(EXTRACT_SCHEMA);
});

test("ทำความสะอาดผลที่ AI อ่าน: วันที่ พ.ศ., ตัวเลขมีจุลภาค, เลขภาษีมีขีด, PO ตัวเล็ก", () => {
  assert.equal(normalizeDate("2569-11-12"), "2026-11-12");
  assert.equal(normalizeDate("12/11/2569"), "2026-11-12");
  assert.equal(normalizeDate("2026-13-01"), "");
  const out = normalizeExtraction({
    is_invoice: true, vendorName: " บริษัท ก ", vendorTaxId: "0-9955-00077-88-2", invoiceNo: "CT69-0412", date: "2569-11-12", poNo: "po-2569-0103",
    lines: [{ description: "สายไฟ", unit: "ม้วน", qty: "5", unitPrice: "1,950.00", amount: 9750 }, { description: "", unit: null, qty: null, unitPrice: null, amount: null }],
    subtotal: "13,950.00", vat: 976.5, total: null, uncertain: ["vendorTaxId"],
  });
  assert.deepEqual(out.extracted, {
    vendorName: "บริษัท ก", vendorTaxId: "0995500077882", invoiceNo: "CT69-0412", date: "2026-11-12", poNo: "PO-2569-0103",
    lines: [{ description: "สายไฟ", unit: "ม้วน", qty: 5, unitPrice: 1950, amount: 9750 }], subtotal: 13950, vat: 976.5, total: null,
  });
  assert.deepEqual(out.uncertain, ["vendorTaxId"]);
  assert.equal(normalizeExtraction(null).extracted.lines.length, 0);
});

test("ตรวจไฟล์ก่อนส่ง AI: ชนิด ขนาด และหัวไฟล์ต้องตรงกัน", () => {
  assert.equal(checkFilePayload({ mediaType: "application/pdf", data: samplePdf.toString("base64") }).bytes, samplePdf.length);
  assert.ok(checkFilePayload({ mediaType: "image/jpeg", data: sampleJpg.toString("base64") }));
  assert.throws(() => checkFilePayload({ mediaType: "image/png", data: samplePdf.toString("base64") }), /ไม่ตรง/);
  assert.throws(() => checkFilePayload({ mediaType: "text/html", data: "PGh0bWw+" }), /รองรับเฉพาะ/);
  assert.throws(() => checkFilePayload({ mediaType: "application/pdf", data: "not base64!" }), /ไม่ถูกต้อง/);
  assert.throws(() => checkFilePayload({ mediaType: "application/pdf", data: Buffer.alloc(5 * 1024 * 1024 + 10).toString("base64") }), /5 MB/);
});

test("อ่านใบแจ้งหนี้ด้วย AI: ส่ง PDF เป็น document, รูปเป็น image, ขอ JSON ตาม schema", async () => {
  const doc = SAMPLE_INVOICES[2].doc;
  const client = fakeClient({ is_invoice: true, ...doc, date: "2569-11-12", uncertain: [] });
  const pdf = checkFilePayload({ mediaType: "application/pdf", data: samplePdf.toString("base64") });
  const r = await extractInvoice({ client, file: pdf, model: "claude-haiku-5-5" });
  const body = client.calls[0];
  assert.equal(body.model, "claude-haiku-5-5");
  assert.equal(body.messages[0].content[0].type, "document");
  assert.equal(body.output_config.format.type, "json_schema");
  assert.equal(body.output_config.effort, "low");
  assert.equal(r.extracted.date, "2026-11-12");
  // ผลที่ AI อ่านเข้าเครื่องตรวจเดิมได้เลย และเจอราคาสูงกว่า PO เหมือนโหมดออฟไลน์
  assert.equal(matchInvoice(r.extracted, master).status, "mismatch");

  const c2 = fakeClient({ is_invoice: true, ...SAMPLE_INVOICES[9].doc, uncertain: ["vendorTaxId"] });
  await extractInvoice({ client: c2, file: checkFilePayload({ mediaType: "image/jpeg", data: sampleJpg.toString("base64") }), model: "claude-haiku-5-5" });
  assert.equal(c2.calls[0].messages[0].content[0].type, "image");
});

test("AI: ไม่ใช่ใบแจ้งหนี้ / ปฏิเสธ / ตอบไม่ใช่ JSON = ข้อความที่ผู้ใช้อ่านเข้าใจ", async () => {
  const pdf = checkFilePayload({ mediaType: "application/pdf", data: samplePdf.toString("base64") });
  await assert.rejects(extractInvoice({ client: fakeClient({ is_invoice: false, lines: [] }), file: pdf, model: "claude-haiku-5-5" }), (e) => e instanceof UserFacingError && /ไม่ใช่ใบแจ้งหนี้/.test(e.message));
  await assert.rejects(extractInvoice({ client: fakeClient({}, "refusal"), file: pdf, model: "claude-haiku-5-5" }), UserFacingError);
  const bad = { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ไม่ใช่ json" }] }) } };
  await assert.rejects(extractInvoice({ client: bad, file: pdf, model: "claude-haiku-5-5" }), (e) => e.status === 502);
});

test("AI ร่างอีเมล: ส่งประเด็นจากระบบตรวจ และต้องมีประเด็นอย่างน้อยหนึ่งข้อ", async () => {
  const st = sampleState();
  const d = emailDraft(evaluate(st).find((i) => i.id === "INV-03"), st.master);
  const email = checkEmailPayload({ vendorName: "ช่างทอง", invoiceNo: "CT69-0412", date: "12/11/2569", poNo: "PO-2569-0103", buyerName: "นพเก้า", issues: d.issueList });
  assert.equal(email.issues[0].action, "ออกใบลดหนี้ หรือใบแจ้งหนี้ฉบับใหม่ตามราคาในใบสั่งซื้อ");
  const client = fakeClient({ subject: "ขอให้ตรวจสอบใบแจ้งหนี้", body: "เรียน ฝ่ายบัญชี ..." });
  const r = await draftEmail({ client, email, model: "claude-haiku-5-5" });
  assert.equal(r.subject, "ขอให้ตรวจสอบใบแจ้งหนี้");
  assert.match(client.calls[0].messages[0].content, /1,950\.00 เทียบ PO 1,850\.00/);
  assert.throws(() => checkEmailPayload({ issues: [] }), /ไม่มีประเด็น/);
});

test("AI อ่านซ้ำ: บันทึกในประวัติ และจำช่องที่ไม่แน่ใจ", () => {
  const st = sampleState();
  const it = st.invoices.find((i) => i.id === "INV-10");
  updateExtracted(st, "INV-10", { ...it.extracted, vendorTaxId: "0995500077882" }, { action: "อ่านด้วย AI (Claude Haiku 5.5)", uncertain: [] });
  assert.equal(it.log.at(-1).action, "อ่านด้วย AI (Claude Haiku 5.5)");
  updateExtracted(st, "INV-10", { ...it.extracted }, { action: "อ่านด้วย AI (Claude Haiku 5.5)", uncertain: ["date"] });
  assert.equal(it.log.at(-1).note, "ข้อมูลตรงกับที่มีอยู่");
  assert.deepEqual(it.uncertain, ["date"]);
  const up = addUpload(st, { name: "x.pdf", extracted: it.extracted, uncertain: ["total"], note: "อ่านด้วย AI" });
  assert.deepEqual(up.uncertain, ["total"]);
  assert.equal(up.log[0].note, "อ่านด้วย AI");
});
