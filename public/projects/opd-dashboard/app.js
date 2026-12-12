// OPD Flow Dashboard: ข้อมูลทั้งหมดอยู่ในตัวแปรของหน้านี้เท่านั้น ไม่บันทึกลงเครื่องและไม่ส่งไปที่ใด รีเฟรชแล้วหาย
import {
  CLINICS, VISIT_TYPES, RIGHTS, OUTCOMES, LWBS, STAGES, STAGE_NAMES, TIME_FIELDS, DEFAULT_SETTINGS,
  computeStats, insights, bottleneck, validateVisit, toMin, toHHMM,
} from "./lib/opd-stats.js";
import { generateSample, SAMPLE_AS_OF } from "./lib/sample-data.js";
import { chartCard, destroyIn, registerEntities } from "./charts.js";
import { answerOpd, OPD_EXAMPLES } from "./lib/opd-assistant.js";
import { createAiMode, modelName, remainingText } from "./lib/ai-mode.js";
import { capacityOverview, clinicBaseline, whatIf, describeWhatIf, MAX_DOCTORS } from "./lib/opd-capacity.js";
import { appointmentStats, appointmentInsights, ON_TIME } from "./lib/opd-appointments.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nf = (v, d = 0) => (v == null ? "–" : Number(v).toLocaleString("th-TH", { maximumFractionDigits: d }));
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

const PREFIX = { "อายุรกรรม": "M", "ศัลยกรรม": "S", "กุมารเวชกรรม": "P", "สูติ-นรีเวช": "G", "ออร์โธปิดิกส์": "O", "จักษุ": "E" };

// สีผูกกับชื่อ: แต่ละมิติเริ่มที่สีแรก
registerEntities(STAGE_NAMES);
registerEntities(CLINICS);
registerEntities(VISIT_TYPES);
registerEntities(RIGHTS);
registerEntities(["คนไข้พร้อมพบแพทย์", "ค่าเดิม", "ลองปรับ"]);
registerEntities(["มาตามนัด", "ไม่มาตามนัด"]);

const state = {
  visits: [],
  settings: { ...structuredClone(DEFAULT_SETTINGS), asOf: nowMin() },
  filters: { clinic: "", type: "", right: "" },
};

const ICON = { info: "i", good: "✓", warning: "!", critical: "!" };
const LABEL = { info: "ข้อมูล", good: "ปกติ", warning: "ควรติดตาม", critical: "เกินเกณฑ์" };
const icon = (level) => `<span class="ico ${level}" role="img" aria-label="${LABEL[level]}">${ICON[level]}</span>`;
const levelOf = (value, limit) => (limit == null || value == null ? null : value > limit ? "critical" : value > limit * 0.8 ? "warning" : null);

// ---------- ตัวกรอง ----------
const opt = (v, t = v) => `<option value="${esc(v)}">${esc(t)}</option>`;
$("fType").insertAdjacentHTML("beforeend", VISIT_TYPES.map((t) => opt(t)).join(""));
$("fRight").insertAdjacentHTML("beforeend", RIGHTS.map((r) => opt(r)).join(""));
function refreshClinicFilter() {
  const list = [...new Set([...CLINICS, ...state.visits.map((v) => v.clinic)])];
  const cur = $("fClinic").value;
  $("fClinic").innerHTML = opt("", "ทุกคลินิก") + list.map((c) => opt(c)).join("");
  $("fClinic").value = list.includes(cur) ? cur : "";
  state.filters.clinic = $("fClinic").value;
}
for (const [id, key] of [["fClinic", "clinic"], ["fType", "type"], ["fRight", "right"]]) {
  $(id).addEventListener("change", () => { state.filters[key] = $(id).value; render(); });
}
$("asOf").addEventListener("change", () => {
  const m = toMin($("asOf").value);
  if (m != null) { state.settings.asOf = m; render(); }
});

// ---------- แสดงผล ----------
const kpi = (label, value, unit, foot) =>
  `<div class="card kpi"><div class="label">${label}</div><div class="value">${value}${unit ? `<small>${unit}</small>` : ""}</div><div class="foot">${foot}</div></div>`;

function addChart(box, spec, note) {
  const card = chartCard(spec);
  if (note) card.querySelector(".chart-head").insertAdjacentHTML("afterend", `<p class="chart-note">${esc(note)}</p>`);
  box.append(card);
}

function render() {
  const has = state.visits.length > 0;
  $("empty").hidden = has;
  $("dash").hidden = !has;
  $("asOf").value = toHHMM(state.settings.asOf);
  $("asOfLabel").textContent = toHHMM(state.settings.asOf);
  $("sampleBadge").hidden = !state.visits.some((v) => v.sample);
  renderRecords();
  for (const box of [$("chartsTime"), $("chartsMore"), $("wiCharts"), $("apptCharts")]) { destroyIn(box); box.innerHTML = ""; }
  if (!has) return;
  renderCapacity();
  renderAppointments();

  const st = computeStats(state.visits, state.settings, state.filters);
  const L = state.settings.limits;
  if (!st.n) {
    $("kpis").innerHTML = "";
    $("flow").innerHTML = `<li class="hint">ไม่มีคนไข้ตามตัวกรองที่เลือก</li>`;
    $("insights").innerHTML = $("waiting").innerHTML = $("clinicTable").innerHTML = "";
    $("waitingNote").textContent = "";
    return;
  }

  // KPI
  const over = st.waitingNow.filter((w) => levelOf(w.waited, w.limit) === "critical");
  $("kpis").innerHTML = [
    kpi("คนไข้วันนี้", nf(st.n), "คน", `นัด ${nf(st.counts.type.get("นัด"))} · walk-in ${nf(st.counts.type.get("walk-in"))} · Admit ${nf(st.counts.admit)}`),
    kpi("อยู่ในระบบตอนนี้", nf(st.counts.active), "คน", over.length ? `${icon("critical")} รอเกินเกณฑ์ ${nf(over.length)} คน` : "ไม่มีใครรอเกินเกณฑ์"),
    kpi("เวลารวม (ค่ากลาง)", nf(st.total.median), "นาที", st.total.p90 != null ? `10% ที่ช้าที่สุดเกิน ${nf(st.total.p90)} นาที` : "ยังไม่มีคนที่เสร็จ"),
    kpi(`ทันเกณฑ์ ${st.settings.total} นาที`, nf(st.total.withinPct, 1), st.total.withinPct == null ? "" : "%", `${nf(st.total.within)} จาก ${nf(st.counts.done)} คนที่เสร็จแล้ว`),
    kpi("กลับก่อนพบแพทย์", nf(st.counts.lwbs), "คน", `${nf(st.lwbsPct, 1)}% ของคนไข้`),
  ].join("");

  // เส้นทางคนไข้
  const hot = bottleneck(st);
  const nowAt = (key) => st.waitingNow.filter((w) => w.key === key).length;
  $("flow").innerHTML = STAGES.map((s) => {
    const x = st.stage.find((y) => y.key === s.key);
    const limit = s.service ? null : L[s.key];
    const level = levelOf(x.median, limit);
    const width = limit && x.median != null ? Math.min(100, (x.median / limit) * 100) : 0;
    const meta = s.service ? "เวลาตรวจต่อคน" : `${level === "critical" ? "เกินเกณฑ์ " : "เกณฑ์ "}${limit} นาที`;
    return `<li class="step${s.key === hot ? " hot" : ""}">
      <div class="name" ${s.key === "lab" ? `title="นับเฉพาะคนที่ส่ง Lab/X-ray"` : ""}>${s.name}${s.key === hot ? `<span class="tag hot">คอขวด</span>` : ""}</div>
      <div class="value">${nf(x.median)}<small>นาที</small></div>
      <div class="meter ${level || ""}" ${limit ? "" : `style="visibility:hidden"`}><span style="width:${width}%"></span></div>
      <div class="meta">${level ? icon(level) : ""}${meta}</div>
      <div class="now"><b>${nf(nowAt(s.key))}</b> คนอยู่ตอนนี้</div>
    </li>`;
  }).join("");

  // จุดที่ควรดู
  const notes = insights(st);
  $("insights").innerHTML = notes.length
    ? notes.map((n) => `<li>${icon(n.level)}<div><div class="title">${esc(n.title)}</div><div class="detail">${esc(n.detail)}</div></div></li>`).join("")
    : `<li>${icon("good")}<div><div class="title">ไม่มีอะไรผิดปกติ</div><div class="detail">ทุกคลินิกอยู่ในเกณฑ์ใกล้เคียงกัน</div></div></li>`;

  // รอนานที่สุดตอนนี้
  const SHOW = 8;
  $("waitingNote").textContent = st.waitingNow.length ? `ในระบบ ${nf(st.waitingNow.length)} คน` : "";
  $("waiting").innerHTML = st.waitingNow.length
    ? st.waitingNow.slice(0, SHOW).map((w) => {
      const level = levelOf(w.waited, w.limit);
      return `<li><span class="q">${esc(w.queue)}</span><span class="where"><b>${esc(w.stage)}</b> · ${esc(w.clinic)}</span><span class="mins">${level ? icon(level) : ""}${nf(w.waited)}<small>นาที</small></span></li>`;
    }).join("")
    : `<li class="empty-row">ไม่มีคนไข้ค้างอยู่ ณ ${toHHMM(st.asOf)} น.</li>`;

  // แยกตามคลินิก
  const sched = st.settings.docStart;
  const clinics = st.perClinic;
  $("clinicTable").innerHTML = `<table><thead><tr><th>คลินิก</th><th>คนไข้</th><th>อยู่ในระบบ</th><th>เวลารวม (ค่ากลาง)</th><th>ทันเกณฑ์ ${st.settings.total} นาที</th><th class="left">เริ่มตรวจคนแรก</th><th>กลับก่อนพบแพทย์</th></tr></thead><tbody>${
    clinics.map((c) => {
      const lvl = c.within == null ? null : c.within < 40 ? "critical" : c.within < 60 ? "warning" : null;
      const late = c.firstSeen != null ? c.firstSeen - sched : null;
      const start = c.firstSeen == null ? `<span class="late">ยังไม่เริ่ม</span>`
        : `${toHHMM(c.firstSeen)} ${late > 15 ? `<span class="late">${icon("warning")}ช้า ${late} นาที</span>` : ""}`;
      return `<tr><td>${esc(c.clinic)}</td><td>${nf(c.n)}</td><td>${nf(c.n - c.done - c.lwbs)}</td><td>${c.medianTotal == null ? "–" : `${nf(c.medianTotal)} นาที`}</td>
        <td>${c.within == null ? "–" : `<span class="bar">${lvl ? icon(lvl) : ""}${nf(c.within, 0)}%<span class="meter ${lvl || ""}"><span style="width:${c.within}%"></span></span></span>`}</td>
        <td class="left">${start}</td><td>${nf(c.lwbs)}</td></tr>`;
    }).join("")}</tbody></table>`;

  // กราฟ: ช่วงเวลา
  const MIN = "เวลา (นาที)", PPL = "จำนวน (คน)";
  addChart($("chartsTime"), { type: "stacked_bar", title: "คนไข้มาถึงรายชั่วโมง", labels: st.hourly.labels, series: st.hourly.arrivalsByType, metric_label: PPL });
  addChart($("chartsTime"), { type: "line", title: "รอพบแพทย์ ตามเวลาที่มาถึง", labels: st.hourly.labels, series: [{ name: "รอพบแพทย์ (ค่ากลาง)", values: st.hourly.doctorWait }], metric_label: MIN },
    "นับเฉพาะคนที่ได้พบแพทย์แล้ว");

  // กราฟ: รายละเอียดเพิ่มเติม
  const stagesNoLab = STAGES.map((s, i) => [s, i]).filter(([s]) => s.key !== "lab");
  addChart($("chartsMore"), {
    type: "stacked_hbar", title: "เวลาแต่ละจุด แยกตามคลินิก (เฉลี่ย ไม่รวม Lab)", labels: clinics.map((c) => c.clinic), metric_label: MIN,
    series: stagesNoLab.map(([s, i]) => ({ name: s.name, values: clinics.map((c) => c.stageMeans[i]) })),
  });
  const limit = st.settings.total;
  addChart($("chartsMore"), {
    type: "stacked_bar", title: "คนที่เสร็จแล้วใช้เวลารวมกี่นาที", labels: st.histogram.map((b) => b.label), metric_label: PPL,
    series: [
      { name: `ไม่เกิน ${limit} นาที`, values: st.histogram.map((b) => (b.hi <= limit ? b.n : 0)) },
      { name: `เกิน ${limit} นาที`, values: st.histogram.map((b) => (b.hi > limit ? b.n : 0)) },
    ],
  });
  addChart($("chartsMore"), {
    type: "bar", title: "คนไข้นัด กับ walk-in (ค่ากลาง)", labels: ["รอพบแพทย์", "เวลารวม"], metric_label: MIN,
    series: st.byType.map((t) => ({ name: t.type, values: [t.doctor, t.total] })),
  });
  addChart($("chartsMore"), { type: "doughnut", title: "สิทธิ์การรักษา", labels: [...st.counts.right.keys()], series: [{ name: "คนไข้", values: [...st.counts.right.values()] }], metric_label: PPL });
}

// ---------- กำลังแพทย์เทียบจำนวนคนไข้ + ลองปรับดูผล ----------
// ใช้คนไข้ทุกคนของคลินิก (ไม่สนตัวกรองประเภท/สิทธิ์) เพราะแพทย์ตรวจทุกคนในคิวเดียวกัน
const wi = { clinic: null, base: null };

function renderCapacity() {
  const limit = state.settings.limits.doctor;
  $("capLimit").textContent = limit;
  const rows = capacityOverview(state.visits, state.settings, [...new Set([...CLINICS, ...state.visits.map((v) => v.clinic)])]);
  if (!rows.some((r) => r.clinic === wi.clinic)) {
    wi.clinic = state.filters.clinic && rows.some((r) => r.clinic === state.filters.clinic)
      ? state.filters.clinic
      : [...rows].sort((a, b) => (b.p90 ?? 0) - (a.p90 ?? 0))[0]?.clinic ?? null;
  }
  const star = (g) => (g ? `<span title="ประมาณ: ยังไม่มีข้อมูลพอ">*</span>` : "");
  const neededCell = (r) => {
    if (r.needed != null && r.needed <= r.doctors) return `${icon("good")} พอแล้ว`;
    if (r.needed != null) return `${nf(r.needed)} คน <span class="sub">เพิ่ม ${nf(r.needed - r.doctors)} คน${r.neededOnTime != null && r.neededOnTime < r.needed ? ` · เริ่มตรงเวลาใช้ ${nf(r.neededOnTime)} คน` : ""}</span>`;
    if (r.neededOnTime != null) return `${icon("warning")} ต้องเริ่มตรงเวลา <span class="sub">แล้วใช้แพทย์ ${nf(r.neededOnTime)} คน</span>`;
    return `${icon("critical")} เพิ่มแพทย์อย่างเดียวไม่พอ <span class="sub">คนมารอก่อนแพทย์เริ่มตรวจนานเกินไป</span>`;
  };
  $("capTable").innerHTML = `<table><thead><tr><th>คลินิก</th><th>คนไข้</th><th>แพทย์</th><th>เริ่มตรวจ</th><th>ตรวจ/คน</th><th>มารอก่อนแพทย์เริ่ม</th><th>ชั่วโมงที่แน่นที่สุด</th><th>90% ได้พบแพทย์ภายใน</th><th class="left">แพทย์ที่ต้องมี</th></tr></thead><tbody>${
    rows.map((r) => {
      const lvl = levelOf(r.p90, limit);
      return `<tr class="pick${r.clinic === wi.clinic ? " on" : ""}" data-clinic="${esc(r.clinic)}" tabindex="0" title="ลองปรับคลินิกนี้">
        <td>${esc(r.clinic)}</td><td>${nf(r.patients)}</td><td>${nf(r.doctors)}${star(r.guessed.doctors)}</td>
        <td>${toHHMM(r.start)}${star(r.guessed.start)}${r.lateMinutes > 15 ? `<span class="sub">${icon("warning")} ช้า ${nf(r.lateMinutes)} นาที</span>` : ""}</td>
        <td>${nf(r.svc)} นาที${star(r.guessed.svc)}</td>
        <td>${nf(r.readyBeforeStart)} คน</td>
        <td>${r.peak ? `${r.peak.label}<span class="sub">มา ${nf(r.peak.demand)} · รับได้ ${nf(r.peak.capacity, 1)} คน</span>` : "–"}</td>
        <td>${lvl ? icon(lvl) : ""}${nf(r.p90)} นาที${r.onTimeP90 != null ? `<span class="sub">ถ้าเริ่มตรงเวลา ${nf(r.onTimeP90)} นาที</span>` : ""}</td>
        <td class="left">${neededCell(r)}</td></tr>`;
    }).join("")}</tbody></table>
    ${rows.some((r) => Object.values(r.guessed).some(Boolean)) ? `<p class="hint">* ประมาณ เพราะคลินิกนั้นยังไม่มีข้อมูลการตรวจพอ</p>` : ""}`;

  $("wiClinic").innerHTML = rows.map((r) => opt(r.clinic)).join("");
  $("wiClinic").value = wi.clinic ?? "";
  resetWhatIf();
}

function resetWhatIf() {
  if (!wi.clinic) return;
  wi.base = clinicBaseline(state.visits, state.settings, wi.clinic);
  $("wiDoctors").value = wi.base.doctors;
  $("wiStart").value = toHHMM(wi.base.start);
  $("wiSvc").value = wi.base.svc;
  $("wiAssume").textContent = `ค่าเดิมอ่านจากข้อมูล: แพทย์ ${wi.base.doctors} คน (ห้องที่ตรวจพร้อมกันมากที่สุด) · เริ่ม ${toHHMM(wi.base.start)} (คนแรกเข้าห้องตรวจ) · ตรวจคนละ ${wi.base.svc} นาที (ค่ากลาง) · เรียกตามลำดับที่คัดกรองเสร็จ`;
  updateWhatIf();
}

function updateWhatIf() {
  if (!wi.base) return;
  const limit = state.settings.limits.doctor;
  const int = (id, lo, hi) => { const n = Math.round(Number($(id).value)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const change = { doctors: int("wiDoctors", 1, MAX_DOCTORS) ?? undefined, start: toMin($("wiStart").value) ?? undefined, svc: int("wiSvc", 1, 120) ?? undefined };
  const w = whatIf(wi.base, change, limit);
  const b = w.before, a = w.after;
  const changed = a.doctors !== b.doctors || a.start !== b.start || a.svc !== b.svc;

  const tile = (label, after, before, unit, fmt = nf) => {
    const diff = after - before;
    const lvl = !changed || diff === 0 ? null : diff < 0 ? "good" : "critical";
    const word = diff < 0 ? "ดีขึ้น" : "แย่ลง";
    const delta = unit === "time" ? `${Math.abs(diff)} นาที` : `${nf(Math.abs(diff))} ${unit}`;
    return `<div class="wi-tile"><div class="label">${label}</div>
      <div class="value">${fmt(after)}${unit === "time" ? "" : `<small>${unit}</small>`}</div>
      <div class="was">${changed ? `${lvl ? icon(lvl) : ""}เดิม ${fmt(before)}${lvl ? ` · ${word} ${delta}` : " · เท่าเดิม"}` : "ค่าเดิมจากข้อมูล"}</div></div>`;
  };
  $("wiTiles").innerHTML = [
    tile("รอพบแพทย์ (ค่ากลาง)", a.median, b.median, "นาที"),
    tile("90% ได้พบแพทย์ภายใน", a.p90, b.p90, "นาที"),
    tile(`รอเกิน ${limit} นาที`, a.over, b.over, "คน"),
    tile("ตรวจคนสุดท้ายเสร็จ (คาด)", a.lastEnd, b.lastEnd, "time", toHHMM),
  ].join("");
  $("wiSummary").innerHTML = `${a.p90 != null && a.p90 <= limit ? icon("good") : icon("warning")} ${esc(describeWhatIf(w, limit))}`;

  destroyIn($("wiCharts"));
  $("wiCharts").innerHTML = "";
  const h = w.hourly;
  const lines = (before, after) => [
    { name: "ค่าเดิม", values: before, as: "line", stepped: true },
    ...(changed ? [{ name: "ลองปรับ", values: after, as: "line", stepped: true, dashed: true }] : []),
  ];
  addChart($("wiCharts"), {
    type: "bar", title: `${w.clinic}: คนไข้ที่พร้อมพบแพทย์ กับที่แพทย์รับได้`, labels: h.labels, metric_label: "จำนวน (คน/ชั่วโมง)",
    series: [{ name: "คนไข้พร้อมพบแพทย์", values: h.demand }, ...lines(h.capacityBefore, h.capacityAfter)],
  }, "แท่ง = คนที่คัดกรองเสร็จในชั่วโมงนั้น · เส้น = จำนวนที่แพทย์ตรวจได้ (แท่งสูงกว่าเส้น = คิวสะสม)");
  addChart($("wiCharts"), {
    type: "line", title: `${w.clinic}: รอพบแพทย์ ตามเวลาที่พร้อม (ค่ากลาง)`, labels: h.labels, metric_label: "เวลา (นาที)",
    series: [{ name: "ค่าเดิม", values: h.waitBefore }, ...(changed ? [{ name: "ลองปรับ", values: h.waitAfter, dashed: true }] : [])],
  }, "รวมเวลาที่รอก่อนแพทย์เริ่มตรวจ");
}

$("capTable").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-clinic]");
  if (!tr) return;
  wi.clinic = tr.dataset.clinic;
  for (const r of $("capTable").querySelectorAll("tr[data-clinic]")) r.classList.toggle("on", r === tr);
  $("wiClinic").value = wi.clinic;
  resetWhatIf();
});
$("capTable").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("tr[data-clinic]")) e.target.click(); });
$("wiClinic").addEventListener("change", () => {
  wi.clinic = $("wiClinic").value;
  for (const r of $("capTable").querySelectorAll("tr[data-clinic]")) r.classList.toggle("on", r.dataset.clinic === wi.clinic);
  resetWhatIf();
});
for (const id of ["wiDoctors", "wiStart", "wiSvc"]) $(id).addEventListener("input", updateWhatIf);
$("wiForm").addEventListener("submit", (e) => e.preventDefault());
document.querySelector(".wi-quick").addEventListener("click", (e) => {
  const act = e.target.dataset.wi;
  if (!act || !wi.base) return;
  if (act === "reset") return resetWhatIf();
  if (act === "ontime") $("wiStart").value = toHHMM(Math.min(state.settings.docStart, wi.base.start));
  if (act === "plus") $("wiDoctors").value = Math.min(MAX_DOCTORS, (Number($("wiDoctors").value) || wi.base.doctors) + 1);
  updateWhatIf();
});

// ---------- คนไข้นัด ----------
function renderAppointments() {
  const a = appointmentStats(state.visits, state.settings, { clinic: state.filters.clinic, right: state.filters.right });
  $("apptEmpty").hidden = a.booked > 0;
  $("apptBody").hidden = !a.booked;
  $("apptHint").textContent = a.booked ? `นัดที่ถึงเวลาแล้ว ณ ${toHHMM(state.settings.asOf)} น. ${nf(a.booked)} คน${a.notDueYet ? ` · ยังไม่ถึงเวลานัดอีก ${nf(a.notDueYet)} คน` : ""}` : "";
  if (!a.booked) return;

  const tile = (label, value, unit, foot) => `<div class="wi-tile"><div class="label">${label}</div><div class="value">${value}${unit ? `<small>${unit}</small>` : ""}</div><div class="was">${foot}</div></div>`;
  const nsLvl = a.noShowPct >= 20 ? "critical" : a.noShowPct >= 10 ? "warning" : null;
  const otLvl = a.onTimePct == null ? null : a.onTimePct < 40 ? "critical" : a.onTimePct < 60 ? "warning" : "good";
  $("apptTiles").innerHTML = [
    tile("ไม่มาตามนัด", nf(a.noShow), "คน", `${nsLvl ? icon(nsLvl) : ""}${nf(a.noShowPct, 1)}% ของ ${nf(a.booked)} นัด`),
    tile("มาก่อนเวลานัด (ค่ากลาง)", nf(a.earlyMedian), "นาที", `มาก่อนเกิน 1 ชั่วโมง ${nf(a.veryEarly)} คน`),
    tile(`ได้พบแพทย์ภายใน ${ON_TIME} นาทีหลังนัด`, nf(a.onTimePct, 1), a.onTimePct == null ? "" : "%", `${otLvl ? icon(otLvl) : ""}ค่ากลางช้ากว่านัด ${nf(a.delayMedian)} นาที`),
    tile("เวลาแพทย์ว่างจากคนไม่มา", nf(a.freedMinutes), "นาที", "รับ walk-in หรือเลื่อนคิวนัดขึ้นมาได้"),
  ].join("");

  const notes = appointmentInsights(a);
  $("apptNotes").innerHTML = notes.map((n) => `<li>${icon(n.level)}<div><div class="title">${esc(n.title)}</div><div class="detail">${esc(n.detail)}</div></div></li>`).join("");

  $("apptTable").innerHTML = `<table><thead><tr><th>คลินิก</th><th>นัด (ถึงเวลาแล้ว)</th><th>ไม่มาตามนัด</th><th>มาก่อนนัด (ค่ากลาง)</th><th>พบแพทย์ช้ากว่านัด (ค่ากลาง)</th><th>พบแพทย์ภายใน ${ON_TIME} นาทีหลังนัด</th><th>เวลาแพทย์ว่าง</th></tr></thead><tbody>${
    a.byClinic.map((c) => {
      const ns = c.noShowPct >= 20 ? "critical" : c.noShowPct >= 10 ? "warning" : null;
      const ot = c.onTimePct == null ? null : c.onTimePct < 40 ? "critical" : c.onTimePct < 60 ? "warning" : null;
      const delay = c.delayMedian == null ? "–" : c.delayMedian <= 0 ? `ก่อนนัด ${nf(-c.delayMedian)} นาที` : `${nf(c.delayMedian)} นาที`;
      return `<tr><td>${esc(c.clinic)}</td><td>${nf(c.booked)}</td><td>${ns ? icon(ns) : ""}${nf(c.noShow)} คน (${nf(c.noShowPct, 1)}%)</td>
        <td>${nf(c.earlyMedian)} นาที</td><td>${delay}</td>
        <td>${c.onTimePct == null ? "–" : `<span class="bar">${ot ? icon(ot) : ""}${nf(c.onTimePct, 0)}%<span class="meter ${ot || ""}"><span style="width:${c.onTimePct}%"></span></span></span>`}</td>
        <td>${nf(c.freedMinutes)} นาที</td></tr>`;
    }).join("")}</tbody></table>`;

  const PPL = "จำนวน (คน)";
  addChart($("apptCharts"), {
    type: "stacked_bar", title: "มา/ไม่มาตามนัด ตามเวลานัด", labels: a.bySlot.labels, metric_label: PPL,
    series: [{ name: "มาตามนัด", values: a.bySlot.came }, { name: "ไม่มาตามนัด", values: a.bySlot.noShow }],
  });
  addChart($("apptCharts"), {
    type: "bar", title: "มาถึงเทียบกับเวลานัด", labels: a.arrival.map((b) => b.label), metric_label: PPL,
    series: [{ name: "คนไข้นัด", values: a.arrival.map((b) => b.n) }],
  }, "นับเฉพาะคนที่มาแล้ว");
}

function renderRecords() {
  $("recCount").textContent = state.visits.length.toLocaleString("th-TH");
  $("recordsBox").closest("section").hidden = !state.visits.length;
  if (!state.visits.length) { $("records").innerHTML = `<p class="hint">ยังไม่มีข้อมูล</p>`; return; }
  const head = ["คิว", "คลินิก", "ประเภท", "สิทธิ์", "เวลานัด", ...TIME_FIELDS.map(([, l]) => l), "ผลลัพธ์", ""];
  const rows = state.visits.map((v, i) => `<tr><td>${esc(v.queue)}</td><td class="left">${esc(v.clinic)}</td><td class="left">${esc(v.type)}</td><td class="left">${esc(v.right)}</td><td>${toHHMM(v.appt) || "–"}</td>${
    TIME_FIELDS.map(([k]) => `<td>${k === "labDone" && !v.lab ? "ไม่ส่ง" : toHHMM(v[k]) || "–"}</td>`).join("")
  }<td class="left">${esc(v.outcome || "ยังรับบริการ")}</td><td><button type="button" class="link" data-edit="${i}">แก้ไข</button><button type="button" class="link danger" data-del="${i}">ลบ</button></td></tr>`).join("");
  $("records").innerHTML = `<table><thead><tr>${head.map((h, i) => `<th class="${i > 0 && i < 4 ? "left" : ""}">${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
}
$("records").addEventListener("click", (e) => {
  const edit = e.target.dataset.edit, del = e.target.dataset.del;
  if (edit != null) openVisit(Number(edit));
  if (del != null && confirm(`ลบคิว ${state.visits[del].queue}?`)) { state.visits.splice(Number(del), 1); refreshClinicFilter(); render(); }
});

// ---------- กรอกข้อมูลคนไข้ ----------
const form = $("visitForm");
form.clinic.innerHTML = CLINICS.map((c) => opt(c)).join("");
form.type.innerHTML = VISIT_TYPES.map((t) => opt(t)).join("");
form.right.innerHTML = RIGHTS.map((r) => opt(r)).join("");
form.outcome.innerHTML = OUTCOMES.map((o) => opt(o, o || "ยังรับบริการอยู่")).join("");
form.lab.addEventListener("change", () => { form.labDone.disabled = !form.lab.checked; if (!form.lab.checked) form.labDone.value = ""; });
const syncAppt = () => { form.appt.disabled = form.type.value !== "นัด"; if (form.appt.disabled) form.appt.value = ""; };
form.type.addEventListener("change", syncAppt);
let editing = null;

function nextQueue(clinic) {
  const p = PREFIX[clinic] || "Q";
  const nums = state.visits.filter((v) => v.queue.startsWith(p)).map((v) => Number(v.queue.slice(p.length)) || 0);
  return `${p}${String(Math.max(0, ...nums) + 1).padStart(3, "0")}`;
}
form.clinic.addEventListener("change", () => { if (editing == null) form.queue.value = nextQueue(form.clinic.value); });

function openVisit(index = null) {
  editing = index;
  const v = index != null ? state.visits[index] : { clinic: CLINICS[0], type: "walk-in", right: RIGHTS[0], arrive: Math.min(state.settings.asOf, nowMin()), lab: false, outcome: "" };
  $("visitTitle").textContent = index != null ? `แก้ไขคิว ${v.queue}` : "เพิ่มคนไข้";
  form.clinic.value = v.clinic; form.type.value = v.type; form.right.value = v.right;
  form.queue.value = v.queue || nextQueue(v.clinic);
  form.appt.value = toHHMM(v.appt); syncAppt();
  for (const [k] of TIME_FIELDS) form[k].value = toHHMM(v[k]);
  form.lab.checked = Boolean(v.lab); form.labDone.disabled = !v.lab;
  form.outcome.value = v.outcome || "";
  $("visitError").textContent = "";
  $("visitDlg").showModal();
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const v = {
    queue: form.queue.value.trim(), clinic: form.clinic.value, type: form.type.value, right: form.right.value,
    lab: form.lab.checked, outcome: form.outcome.value, appt: form.type.value === "นัด" ? toMin(form.appt.value) : null,
  };
  for (const [k] of TIME_FIELDS) v[k] = toMin(form[k].value);
  if (!v.lab) v.labDone = null;
  const dup = state.visits.findIndex((x) => x.queue === v.queue);
  const err = validateVisit(v) || (dup >= 0 && dup !== editing ? `มีคิว ${v.queue} อยู่แล้ว` : null);
  if (err) { $("visitError").textContent = err; return; }
  if (editing != null) state.visits[editing] = v; else state.visits.push(v);
  $("visitDlg").close();
  refreshClinicFilter();
  render();
});

// ---------- เกณฑ์เวลา ----------
const sform = $("settingsForm");
const LIMIT_KEYS = ["screen", "doctor", "lab", "pay", "drug"];
function openSettings() {
  const s = state.settings;
  sform.total.value = s.total; sform.docStart.value = toHHMM(s.docStart);
  for (const k of LIMIT_KEYS) sform[k].value = s.limits[k];
  $("settingsError").textContent = "";
  $("settingsDlg").showModal();
}
sform.addEventListener("submit", (e) => {
  e.preventDefault();
  const num = (name) => { const n = Number(sform[name].value); return Number.isFinite(n) && n > 0 && n <= 600 ? Math.round(n) : null; };
  const total = num("total"), docStart = toMin(sform.docStart.value);
  const limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, num(k)]));
  if (total == null || docStart == null || Object.values(limits).includes(null)) {
    $("settingsError").textContent = "ใส่ตัวเลข 1–600 นาที และเวลาเริ่มตรวจให้ครบ";
    return;
  }
  Object.assign(state.settings, { total, docStart, limits: { ...state.settings.limits, ...limits } });
  $("settingsDlg").close();
  render();
});
for (const btn of document.querySelectorAll("[data-close]")) btn.addEventListener("click", () => btn.closest("dialog").close());

// ---------- ปุ่มและเมนู ----------
const menu = document.querySelector(".menu");
document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.open = false; });
menu.querySelector(".menu-list").addEventListener("click", (e) => { if (e.target.closest("button, label")) menu.open = false; });

function loadSample() {
  if (state.visits.length && !confirm("แทนที่ข้อมูลปัจจุบันด้วยข้อมูลตัวอย่าง?")) return;
  state.visits = generateSample();
  state.settings.asOf = SAMPLE_AS_OF;
  refreshClinicFilter();
  render();
}
$("btnAdd").addEventListener("click", () => openVisit());
$("btnSample").addEventListener("click", loadSample);
$("btnSettings").addEventListener("click", openSettings);
$("btnClear").addEventListener("click", () => {
  if (!state.visits.length || !confirm("ล้างข้อมูลทั้งหมด?")) return;
  state.visits = [];
  state.settings.asOf = nowMin();
  refreshClinicFilter();
  render();
});
$("empty").addEventListener("click", (e) => {
  if (e.target.dataset.action === "sample") loadSample();
  if (e.target.dataset.action === "add") openVisit();
});

// ---------- CSV ----------
const CSV_COLS = ["queue", "clinic", "type", "right", "appt", "arrive", "screen", "doc_in", "doc_out", "lab", "lab_done", "pay", "drug", "outcome"];
const FIELD = { doc_in: "docIn", doc_out: "docOut", lab_done: "labDone" };
const csvCell = (s) => (/[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s));

$("btnExport").addEventListener("click", () => {
  const rows = state.visits.map((v) => CSV_COLS.map((c) => {
    const k = FIELD[c] || c;
    if (c === "lab") return v.lab ? "1" : "0";
    if (k === "appt" || TIME_FIELDS.some(([t]) => t === k)) return toHHMM(v[k]);
    return csvCell(v[k] ?? "");
  }).join(","));
  const blob = new Blob(["﻿" + [CSV_COLS.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "opd-data.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

$("fileCsv").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > 2_000_000) { alert("ไฟล์ใหญ่เกินไป (สูงสุด 2 MB)"); return; }
  const rows = parseCsv((await file.text()).replace(/^﻿/, ""));
  const header = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  const idx = Object.fromEntries(CSV_COLS.map((c) => [c, header.indexOf(c)]));
  if (idx.queue < 0 || idx.clinic < 0 || (idx.arrive < 0 && idx.appt < 0)) {
    alert(`ไม่พบคอลัมน์ที่ต้องใช้ หัวตารางต้องมี: ${CSV_COLS.join(", ")}\n(ลอง "ส่งออก CSV" เพื่อดูรูปแบบ)`);
    return;
  }
  const ok = [], bad = [];
  rows.forEach((r, n) => {
    const get = (c) => (idx[c] >= 0 ? (r[idx[c]] ?? "").trim() : "");
    const v = {
      queue: get("queue").slice(0, 12), clinic: get("clinic").slice(0, 40),
      type: /นัด|appoint/i.test(get("type")) ? "นัด" : "walk-in",
      right: get("right").slice(0, 40) || "ไม่ระบุ",
      lab: /^(1|true|yes|y|ใช่|ส่ง)$/i.test(get("lab")),
      outcome: OUTCOMES.includes(get("outcome")) ? get("outcome") : "",
    };
    let timeErr = null;
    for (const [k] of TIME_FIELDS) {
      const col = Object.keys(FIELD).find((c) => FIELD[c] === k) || k;
      const m = toMin(get(col));
      if (m === undefined) timeErr = `เวลา "${get(col)}" ไม่ถูกต้อง`;
      v[k] = m ?? null;
    }
    if (!v.lab) v.labDone = null;
    const appt = toMin(get("appt"));
    if (appt === undefined) timeErr = `เวลานัด "${get("appt")}" ไม่ถูกต้อง`;
    v.appt = v.type === "นัด" ? appt ?? null : null;
    const err = timeErr || validateVisit(v) || (ok.some((x) => x.queue === v.queue) ? `คิว ${v.queue} ซ้ำ` : null);
    if (err) bad.push(`แถว ${n + 2}: ${err}`); else ok.push(v);
  });
  if (!ok.length) { alert(`นำเข้าไม่ได้\n${bad.slice(0, 8).join("\n")}`); return; }
  const replace = !state.visits.length || confirm(`ใช้ได้ ${ok.length} แถว\nOK = แทนที่ข้อมูลเดิม · Cancel = เพิ่มต่อท้าย`);
  if (replace) state.visits = ok;
  else state.visits.push(...ok.filter((v) => !state.visits.some((x) => x.queue === v.queue)));
  if (bad.length) alert(`ข้ามไป ${bad.length} แถว\n${bad.slice(0, 8).join("\n")}${bad.length > 8 ? "\n…" : ""}`);
  refreshClinicFilter();
  render();
});

refreshClinicFilter();
render();
document.fonts?.ready.then(() => { if (state.visits.length) render(); }); // ให้ตัวอักษรในกราฟใช้ฟอนต์เดียวกับหน้า

// ---------- แชทถามข้อมูล ----------
// ปกติตอบแบบออฟไลน์ (สคริปต์ในเบราว์เซอร์) พิมพ์คีย์เวิร์ดเพื่อสลับเป็น AI จริง: backend -> Claude -> OPD MCP server
// โหมด AI ส่งตารางคนไข้ (เลขคิว + เวลา ไม่มีชื่อ) ไปพร้อมคำถาม backend คำนวณแล้วทิ้ง ไม่เก็บ
const CONFIG = window.AI_DASHBOARD_CONFIG || {};
const chatHistory = [];
const ai = createAiMode({ apiBase: CONFIG.apiBase, project: "opd", keywordHash: CONFIG.keywordHash, onChange: renderPill });

function renderPill() {
  const pill = $("aiStatus");
  if (ai.active) {
    pill.className = "pill on";
    pill.innerHTML = `AI จริง · ${esc(modelName(ai.model))}${ai.status ? ` · ${remainingText(ai.status)}` : ""} <button type="button" class="pill-off" title="กลับไปโหมดออฟไลน์">ปิด</button>`;
    pill.querySelector("button").onclick = () => { ai.lock(); chatHistory.length = 0; };
  } else {
    pill.className = "pill off";
    pill.textContent = "โหมดออฟไลน์ · ไม่เสียค่า AI";
  }
}
renderPill();
ai.checkStatus();

$("examples").innerHTML = OPD_EXAMPLES.map((q) => `<button type="button">${esc(q)}</button>`).join("");
$("examples").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  $("question").value = e.target.textContent;
  $("askForm").requestSubmit();
});

const richText = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
function bubble(cls, html) {
  const el = document.createElement("div");
  el.className = cls;
  el.innerHTML = html;
  $("conversation").append(el);
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return el;
}
function showAnswer(el, out, stepsLabel, tag) {
  el.className = "msg-a";
  el.innerHTML = `${tag ? `<div class="mode-tag">${esc(tag)}</div>` : ""}<div class="text">${richText(out.answer)}</div>`;
  if (out.charts?.length) {
    const box = document.createElement("div");
    box.className = "charts";
    box.append(...out.charts.map(chartCard));
    el.append(box);
  }
  if (out.steps?.length) {
    const steps = out.steps.map((x) => `<li><b>${esc(x.tool)}</b> <code>${esc(JSON.stringify(x.input))}</code></li>`).join("");
    el.insertAdjacentHTML("beforeend", `<details class="steps"><summary>${stepsLabel} ${out.steps.length} ครั้ง</summary><ol>${steps}</ol></details>`);
  }
}
const OFFLINE_TAG = "ออฟไลน์ · ตอบด้วยสคริปต์จากข้อมูลบนหน้านี้ ไม่ได้เรียก AI";
const answerOffline = (el, q, note) =>
  showAnswer(el, answerOpd(q, state.visits, state.settings), "สคริปต์คำนวณ", note ? `${note} · ${OFFLINE_TAG}` : OFFLINE_TAG);
const payload = () => ({
  visits: state.visits.map(({ queue, clinic, type, right, lab, outcome, appt, ...t }) => ({
    queue, clinic, type, right, lab, outcome, appt: appt ?? null, ...Object.fromEntries(TIME_FIELDS.map(([k]) => [k, t[k] ?? null])),
  })),
  settings: { asOf: state.settings.asOf, docStart: state.settings.docStart, total: state.settings.total, limits: state.settings.limits },
});

$("askForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("question").value.trim();
  if (!q || $("askBtn").disabled) return;
  bubble("msg-q", esc(q));
  $("question").value = "";
  $("askBtn").disabled = true;
  try {
    if (ai.active && await ai.isKeyword(q)) {
      bubble("msg-a", `<div class="text">เปิดโหมด AI จริงอยู่แล้ว (${remainingText(ai.status)}) พิมพ์คำถามได้เลย กด "ปิด" ที่ป้ายด้านบนถ้าต้องการกลับเป็นโหมดออฟไลน์</div>`);
      return;
    }
    if (await ai.isKeyword(q)) {
      const el = bubble("msg-a", `<div class="text thinking">กำลังเชื่อมต่อ AI (ถ้าเซิร์ฟเวอร์หลับอยู่ อาจใช้เวลาเกือบ 1 นาที)</div>`);
      const r = await ai.unlock(q);
      if (!r.ok) { el.className = "msg-a error"; el.innerHTML = `<div class="text">${esc(r.message)}</div>`; return; }
      el.innerHTML = `<div class="text">เปิดโหมด AI จริงแล้ว: <strong>${esc(modelName(ai.model))}</strong> วิเคราะห์ผ่าน OPD MCP server
${remainingText(ai.status)} (เดือนนี้เหลือ ${ai.status.month.limit - ai.status.month.used} ข้อ) ถามได้ทั้งเรื่องสาเหตุและคำแนะนำ</div>`;
      return;
    }
    if (!ai.active) return answerOffline(bubble("msg-a", ""), q);

    const el = bubble("msg-a", `<div class="text thinking">AI กำลังวิเคราะห์คิว</div>`);
    const r = await ai.ask("/api/opd/ask", { question: q, history: chatHistory, ...payload() });
    if (r.ok) {
      showAnswer(el, r.data, "AI เรียก MCP tools", `${modelName(r.data.model || ai.model)} · ${remainingText(r.data.quota)}`);
      chatHistory.push({ role: "user", text: q }, { role: "assistant", text: r.data.answer });
    } else if (r.full) {
      chatHistory.length = 0;
      answerOffline(el, q, r.error);
    } else {
      el.className = "msg-a error";
      el.innerHTML = `<div class="text">${esc(r.error)}</div>`;
    }
  } finally {
    $("askBtn").disabled = false;
  }
});
