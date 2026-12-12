// กำลังแพทย์เทียบจำนวนคนไข้ + what-if: lib, MCP tool และโหมดออฟไลน์ต้องได้ตัวเลขเดียวกัน
import { test } from "node:test";
import assert from "node:assert/strict";
import { connectOpd, askOpd, parseOpdPayload } from "../backend/opd.js";
import { generateSample, SAMPLE_AS_OF } from "../../../public/projects/opd-dashboard/lib/sample-data.js";
import { DEFAULT_SETTINGS, CLINICS, median } from "../../../public/projects/opd-dashboard/lib/opd-stats.js";
import { clinicBaseline, simulate, whatIf, doctorsNeeded, capacityOverview } from "../../../public/projects/opd-dashboard/lib/opd-capacity.js";
import { answerOpd } from "../../../public/projects/opd-dashboard/lib/opd-assistant.js";

const visits = generateSample();
const settings = { ...structuredClone(DEFAULT_SETTINGS), asOf: SAMPLE_AS_OF };
const data = parseOpdPayload(JSON.parse(JSON.stringify({ visits, settings })));
const call = async (mcp, name, args) => (await mcp.callTool({ name, arguments: args })).structuredContent;

test("simulate: คิวหลายช่องบริการคำนวณถูก", () => {
  const ps = [{ ready: 0 }, { ready: 0 }, { ready: 0 }, { ready: 25 }];
  const r = simulate(ps, { doctors: 2, start: 10, svc: 10 });
  assert.deepEqual(r.map((x) => x.wait), [10, 10, 20, 0]); // คน 1-2 รอแพทย์เริ่ม, คน 3 รอห้องว่าง, คน 4 มาตอนห้องว่างพอดี
  assert.deepEqual(simulate(ps, { doctors: 1, start: 0, svc: 5 }).map((x) => x.end), [5, 10, 15, 30]);
});

test("ค่าเดิมอ่านจากข้อมูล และแบบจำลองใกล้เคียงของจริง", () => {
  const b = clinicBaseline(visits, settings, "ศัลยกรรม");
  assert.equal(b.doctors, 2); // ข้อมูลตัวอย่างจำลองไว้ 2 คน
  assert.equal(b.start, 9 * 60 + 20); // เริ่มช้าตามที่ตั้งไว้ในข้อมูลตัวอย่าง
  assert.ok(b.svc >= 7 && b.svc <= 11);
  for (const c of CLINICS) {
    const seen = visits.filter((v) => v.clinic === c && v.docIn != null).map((v) => v.docIn - (v.screen ?? v.arrive));
    const sim = whatIf(clinicBaseline(visits, settings, c)).before.median;
    assert.ok(Math.abs(sim - median(seen)) <= 10, `${c}: แบบจำลอง ${sim} กับจริง ${median(seen)}`);
  }
});

test("what-if: เริ่มตรงเวลา/เพิ่มแพทย์ทำให้รอลดลง และทิศทางถูก", () => {
  const b = clinicBaseline(visits, settings, "ศัลยกรรม");
  const onTime = whatIf(b, { start: settings.docStart });
  assert.ok(onTime.after.p90 < onTime.before.p90 - 30);
  const more = whatIf(b, { doctors: 3 }), fewer = whatIf(b, { doctors: 1 });
  assert.ok(more.after.p90 <= more.before.p90 && fewer.after.p90 > fewer.before.p90);
  assert.ok(whatIf(b, { svc: b.svc + 5 }).after.p90 > onTime.before.p90);
  assert.equal(doctorsNeeded(b, { limit: 60 }), null, "เริ่มช้า 50 นาที เพิ่มแพทย์อย่างเดียวไม่พอ");
  assert.equal(doctorsNeeded(b, { start: settings.docStart, limit: 60 }), 2);
  const h = whatIf(b, { doctors: 3 }).hourly;
  assert.equal(h.demand.reduce((a, x) => a + x, 0), b.patients.length);
  assert.ok(h.capacityAfter.every((x, i) => x >= h.capacityBefore[i]));
});

test("MCP doctor_capacity ตรงกับ lib และใช้เป็นกราฟได้", async () => {
  const { mcp, close } = await connectOpd(data);
  try {
    const all = await call(mcp, "doctor_capacity", {});
    const lib = capacityOverview(data.visits, data.settings, CLINICS);
    assert.deepEqual(all.clinics.map((c) => c.wait_minutes.p90), lib.map((r) => r.p90));
    const s = await call(mcp, "doctor_capacity", { clinic: "ศัลยกรรม", start: "08:30" });
    assert.equal(s.baseline_from_data.start, "09:20");
    assert.equal(s.scenario.start, "08:30");
    assert.ok(s.scenario.wait_p90 < s.baseline_from_data.wait_p90);
    assert.deepEqual(s.series.map((x) => x.name), ["คนไข้พร้อมพบแพทย์", "ค่าเดิม", "ลองปรับ"]);
    const bad = await mcp.callTool({ name: "doctor_capacity", arguments: { clinic: "ศัลยกรรม", doctors: 99 } });
    assert.ok(bad.isError);
  } finally { await close(); }

  const script = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "render_chart", input: { chart_type: "bar", title: "ศัลยกรรม", source: "doctor_capacity", params: { clinic: "ศัลยกรรม", doctors: 3 } } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
  ];
  const client = { messages: { create: async () => ({ usage: {}, ...script.shift() }) } };
  const out = await askOpd({ client, data, question: "ถ้าเพิ่มแพทย์ศัลยกรรม" });
  assert.equal(out.charts[0].series[1].as, "line");
  assert.equal(out.charts[0].metric_label, "จำนวน (คน/ชั่วโมง)");
});

test("โหมดออฟไลน์ตอบคำถามกำลังแพทย์", () => {
  const all = answerOpd("แพทย์พอไหม ควรเพิ่มที่คลินิกไหน", visits, settings);
  assert.match(all.answer, /ศัลยกรรม.*เริ่มตรวจช้า 50 นาที/);
  assert.equal(all.steps[0].tool, "doctor_capacity");
  const one = answerOpd("ถ้าศัลยกรรมเริ่มตรวจตรงเวลา จะรอน้อยลงเท่าไร", visits, settings);
  assert.match(one.answer, /09:20 → 08:30/);
  assert.match(one.answer, /เริ่มตรวจตรงเวลาได้ผลมากกว่าเพิ่มแพทย์/);
  assert.equal(one.charts[0].series.length, 3);
});
