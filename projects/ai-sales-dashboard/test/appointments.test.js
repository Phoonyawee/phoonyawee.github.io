// คนไข้นัด: ไม่มาตามนัด / มาก่อนนัด / พบแพทย์ตรงนัด ต้องตรงกันทั้ง lib, MCP tool และโหมดออฟไลน์
import { test } from "node:test";
import assert from "node:assert/strict";
import { connectOpd, parseOpdPayload } from "../backend/opd.js";
import { generateSample, SAMPLE_AS_OF } from "../../../public/projects/opd-dashboard/lib/sample-data.js";
import { DEFAULT_SETTINGS, NOSHOW, computeStats, validateVisit } from "../../../public/projects/opd-dashboard/lib/opd-stats.js";
import { appointmentStats, appointmentInsights } from "../../../public/projects/opd-dashboard/lib/opd-appointments.js";
import { answerOpd } from "../../../public/projects/opd-dashboard/lib/opd-assistant.js";

const visits = generateSample();
const settings = { ...structuredClone(DEFAULT_SETTINGS), asOf: SAMPLE_AS_OF };
const data = parseOpdPayload(JSON.parse(JSON.stringify({ visits, settings })));

test("ข้อมูลตัวอย่างมีคนไม่มาตามนัด และไม่ถูกนับในสถิติคิว", () => {
  const ns = visits.filter((v) => v.outcome === NOSHOW);
  assert.ok(ns.length >= 5);
  assert.ok(ns.every((v) => v.type === "นัด" && v.appt != null && v.arrive == null && !validateVisit(v)));
  assert.equal(computeStats(visits, settings).n, visits.length - ns.length);
  assert.equal(data.visits.filter((v) => v.outcome === NOSHOW).length, ns.length, "backend รับคนไม่มาตามนัดด้วย");
});

test("validateVisit: กฎของเวลานัดและไม่มาตามนัด", () => {
  const base = { queue: "X1", clinic: "จักษุ", type: "นัด", appt: 540, outcome: NOSHOW };
  assert.equal(validateVisit(base), null);
  assert.match(validateVisit({ ...base, arrive: 500 }), /ต้องไม่มีเวลาอื่น/);
  assert.match(validateVisit({ ...base, appt: null }), /ต้องเป็นคนไข้นัดและมีเวลานัด/);
  assert.match(validateVisit({ queue: "X2", clinic: "จักษุ", type: "walk-in", appt: 540, arrive: 500, outcome: "" }), /เฉพาะคนไข้นัด/);
});

test("appointmentStats: นับถูก", () => {
  const a = appointmentStats(visits, settings);
  const due = visits.filter((v) => v.type === "นัด" && v.appt != null && v.appt <= settings.asOf);
  assert.equal(a.booked, due.length);
  assert.equal(a.noShow + a.came, a.booked);
  assert.equal(a.arrival.reduce((s, b) => s + b.n, 0), a.came);
  assert.equal(a.bySlot.came.reduce((s, x) => s + x, 0) + a.bySlot.noShow.reduce((s, x) => s + x, 0), a.booked);
  const kids = a.byClinic.find((c) => c.clinic === "กุมารเวชกรรม");
  assert.ok(kids.noShowPct > a.noShowPct, "ข้อมูลตัวอย่างตั้งให้กุมารฯ ไม่มาตามนัดสูงสุด");
  assert.match(appointmentInsights(a)[0].title, /กุมารเวชกรรมไม่มาตามนัด/);
  // ตัวอย่างเล็กที่คำนวณด้วยมือ
  const tiny = [
    { queue: "a", clinic: "จักษุ", type: "นัด", appt: 540, arrive: 480, screen: 485, docIn: 545, docOut: 550, outcome: "" },
    { queue: "b", clinic: "จักษุ", type: "นัด", appt: 560, arrive: 550, screen: 552, docIn: 620, docOut: 625, outcome: "" },
    { queue: "c", clinic: "จักษุ", type: "นัด", appt: 570, outcome: NOSHOW },
    { queue: "d", clinic: "จักษุ", type: "นัด", appt: 700, arrive: 600, outcome: "" }, // ยังไม่ถึงเวลานัด
  ];
  const t = appointmentStats(tiny, { asOf: 660 });
  assert.deepEqual([t.booked, t.came, t.noShow, t.notDueYet], [3, 2, 1, 1]);
  assert.equal(t.veryEarly, 0);
  assert.equal(t.onTimePct, 50); // a ช้า 5 นาที (ตรงนัด), b ช้า 60 นาที
  assert.equal(t.freedMinutes, 5);
});

test("MCP appointments ตรงกับ lib และใช้เป็นกราฟได้", async () => {
  const { mcp, close } = await connectOpd(data);
  try {
    const r = (await mcp.callTool({ name: "appointments", arguments: {} })).structuredContent;
    const a = appointmentStats(data.visits, data.settings);
    assert.equal(r.no_show, a.noShow);
    assert.equal(r.no_show_pct, a.noShowPct);
    assert.deepEqual(r.series.map((s) => s.name), ["มาตามนัด", "ไม่มาตามนัด"]);
    const one = (await mcp.callTool({ name: "appointments", arguments: { filters: { clinic: "กุมารเวชกรรม" } } })).structuredContent;
    assert.equal(one.clinics.length, 1);
    const ov = (await mcp.callTool({ name: "get_overview", arguments: {} })).structuredContent;
    assert.equal(ov.patients, a.came + data.visits.filter((v) => v.type === "นัด" && v.outcome !== NOSHOW && v.appt > data.settings.asOf).length + data.visits.filter((v) => v.type !== "นัด").length);
  } finally { await close(); }
});

test("โหมดออฟไลน์ตอบเรื่องนัด และไม่แย่งคำถาม walk-in กับนัด", () => {
  assert.match(answerOpd("คนไข้ไม่มาตามนัดกี่คน คลินิกไหนมากสุด", visits, settings).answer, /ไม่มาตามนัด \d+ คน.*กุมารเวชกรรม/);
  assert.match(answerOpd("กุมารฯ มีคนผิดนัดเยอะไหม", visits, settings).answer, /^กุมารเวชกรรม:/);
  assert.match(answerOpd("walk-in รอนานกว่าคนไข้นัดแค่ไหน", visits, settings).answer, /walk-in รอพบแพทย์ค่ากลาง/);
  assert.equal(answerOpd("คลินิกไหนเสร็จช้ากว่าตาราง", visits, settings).steps[0].input.filters, undefined, "คำว่าตารางไม่ถูกจับเป็นคลินิกจักษุ");
});
