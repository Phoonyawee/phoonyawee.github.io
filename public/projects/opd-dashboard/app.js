// OPD Flow Dashboard: ข้อมูลทั้งหมดอยู่ในตัวแปรของหน้านี้เท่านั้น ไม่บันทึกลงเครื่องและไม่ส่งไปที่ใด รีเฟรชแล้วหาย
import {
  CLINICS, VISIT_TYPES, RIGHTS, OUTCOMES, LWBS, STAGES, STAGE_NAMES, TIME_FIELDS, DEFAULT_SETTINGS,
  computeStats, insights, validateVisit, toMin, toHHMM,
} from "./lib/opd-stats.js";
import { generateSample, SAMPLE_AS_OF } from "./lib/sample-data.js";
import { chartCard, destroyIn, registerEntities } from "./charts.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nf = (v, d = 0) => (v == null ? "–" : Number(v).toLocaleString("th-TH", { maximumFractionDigits: d }));
const richText = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

const PREFIX = { "อายุรกรรม": "M", "ศัลยกรรม": "S", "กุมารเวชกรรม": "P", "สูติ-นรีเวช": "G", "ออร์โธปิดิกส์": "O", "จักษุ": "E" };
const STATUS_NAMES = ["เสร็จแล้ว", "ยังอยู่ในระบบ", LWBS];

// สีผูกกับชื่อ: แต่ละมิติเริ่มที่สีแรก
registerEntities(STAGE_NAMES);
registerEntities(CLINICS);
registerEntities(VISIT_TYPES);
registerEntities(RIGHTS);
registerEntities(["ค่ากลาง", "10% ที่นานสุดเกิน"]);
registerEntities(STATUS_NAMES);

const state = {
  visits: [],
  settings: { ...structuredClone(DEFAULT_SETTINGS), asOf: nowMin() },
  filters: { clinic: "", type: "", right: "" },
};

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
  if (m != null && m !== undefined) { state.settings.asOf = m; render(); }
});

// ---------- แสดงผล ----------
function kpi(label, value, unit, sub) {
  return `<div class="panel kpi"><div class="label">${label}</div><div class="value">${value}${unit ? `<small>${unit}</small>` : ""}</div><div class="sub">${sub}</div></div>`;
}
const ICON = { info: "i", good: "✓", warning: "!", critical: "!" };
const LEVEL_LABEL = { good: "ปกติ", warning: "ควรติดตาม", critical: "เกินเกณฑ์", info: "ข้อมูล" };
const icon = (level) => `<span class="ico ${level}" aria-label="${LEVEL_LABEL[level]}">${ICON[level]}</span>`;

function addChart(spec, note) {
  const card = chartCard(spec);
  if (note) card.querySelector(".chart-head").insertAdjacentHTML("afterend", `<p class="chart-note">${esc(note)}</p>`);
  $("charts").append(card);
}

function render() {
  const has = state.visits.length > 0;
  $("empty").hidden = has;
  $("dash").hidden = !has;
  $("asOf").value = toHHMM(state.settings.asOf);
  $("asOfLabel").textContent = toHHMM(state.settings.asOf);
  $("sampleBadge").hidden = !state.visits.some((v) => v.sample);
  renderRecords();
  destroyIn($("charts"));
  $("charts").innerHTML = "";
  if (!has) return;

  const st = computeStats(state.visits, state.settings, state.filters);
  const L = state.settings.limits;
  if (!st.n) {
    $("kpis").innerHTML = "";
    $("insights").innerHTML = `<li>${icon("info")}<span>ไม่มีคนไข้ตามตัวกรองที่เลือก</span></li>`;
    $("waiting").innerHTML = $("docStart").innerHTML = "";
    $("waitingNote").textContent = "";
    return;
  }

  // KPI
  const overNow = st.waitingNow.filter((w) => w.limit != null && w.waited > w.limit).length;
  $("kpis").innerHTML = [
    kpi("คนไข้ทั้งหมด", nf(st.n), "คน", `นัด ${nf(st.counts.type.get("นัด"))} · walk-in ${nf(st.counts.type.get("walk-in"))} · Admit ${nf(st.counts.admit)}`),
    kpi("ยังอยู่ในระบบ", nf(st.counts.active), "คน", overNow ? `${icon("critical")} รอเกินเกณฑ์ ${nf(overNow)} คน` : "ไม่มีใครรอเกินเกณฑ์"),
    kpi("เวลารวม (ค่ากลาง)", nf(st.total.median), "นาที", st.total.p90 != null ? `10% ที่นานที่สุดใช้เกิน ${nf(st.total.p90)} นาที` : "ยังไม่มีคนที่เสร็จ"),
    kpi(`เสร็จภายใน ${st.settings.total} นาที`, st.total.withinPct == null ? "–" : nf(st.total.withinPct, 1), st.total.withinPct == null ? "" : "%", `${nf(st.total.within)} จาก ${nf(st.counts.done)} คนที่เสร็จแล้ว`),
    kpi("รอพบแพทย์ (ค่ากลาง)", nf(st.doctor.median), "นาที", st.doctor.overPct == null ? "–" : `รอเกิน ${L.doctor} นาที ${nf(st.doctor.overPct, 1)}%`),
    kpi("กลับก่อนพบแพทย์", nf(st.counts.lwbs), "คน", `${nf(st.lwbsPct, 1)}% ของคนไข้`),
  ].join("");

  // สรุปอัตโนมัติ
  const ins = insights(st);
  $("insights").innerHTML = (ins.length ? ins : [{ level: "info", text: "ข้อมูลยังน้อยเกินไปที่จะสรุป ลองเพิ่มคนไข้อีกสักหน่อย" }])
    .map((i) => `<li>${icon(i.level)}<span>${richText(i.text)}</span></li>`).join("");

  // กราฟ
  const MIN = "เวลา (นาที)", PPL = "จำนวน (คน)";
  const nowCounts = STAGES.map((s) => st.waitingNow.filter((w) => w.key === s.key).length);
  addChart({ type: "bar", title: `คนไข้ที่อยู่แต่ละจุดตอนนี้ (${toHHMM(st.asOf)})`, labels: STAGE_NAMES, series: [{ name: "คนไข้", values: nowCounts }], metric_label: PPL },
    "นับจากขั้นที่คนไข้ยังไม่มีเวลาเสร็จ");

  const clinics = st.perClinic;
  addChart({
    type: "stacked_hbar", title: "คนไข้แต่ละคลินิก", labels: clinics.map((c) => c.clinic), metric_label: PPL,
    series: [
      { name: "เสร็จแล้ว", values: clinics.map((c) => c.done) },
      { name: "ยังอยู่ในระบบ", values: clinics.map((c) => c.n - c.done - c.lwbs) },
      { name: LWBS, values: clinics.map((c) => c.lwbs) },
    ],
  });

  const stages = st.stage.filter((s) => s.n);
  addChart({
    type: "horizontal_bar", title: "แต่ละขั้นตอนใช้เวลากี่นาที", labels: stages.map((s) => s.name), metric_label: MIN,
    series: [{ name: "ค่ากลาง", values: stages.map((s) => s.median) }, { name: "10% ที่นานสุดเกิน", values: stages.map((s) => s.p90) }],
  }, "ค่ากลาง = คนไข้ครึ่งหนึ่งใช้เวลาไม่เกินนี้ · Lab/X-ray นับเฉพาะคนที่ส่ง");

  const noLab = STAGES.map((s, i) => [s, i]).filter(([s]) => s.key !== "lab");
  addChart({
    type: "stacked_hbar", title: "เวลาเฉลี่ยแต่ละขั้น แยกตามคลินิก", labels: clinics.map((c) => c.clinic), metric_label: MIN,
    series: noLab.map(([s, i]) => ({ name: s.name, values: clinics.map((c) => c.stageMeans[i]) })),
  }, "ความยาวแท่ง ≈ เวลาทั้งหมดที่คนไข้หนึ่งคนใช้ (ไม่รวม Lab/X-ray)");

  addChart({ type: "stacked_bar", title: "คนไข้มาถึงรายชั่วโมง", labels: st.hourly.labels, series: st.hourly.arrivalsByType, metric_label: PPL });

  addChart({ type: "line", title: "เวลารอพบแพทย์ ตามชั่วโมงที่มาถึง", labels: st.hourly.labels, series: [{ name: "รอพบแพทย์ (ค่ากลาง)", values: st.hourly.doctorWait }], metric_label: MIN },
    "นับเฉพาะคนที่ได้พบแพทย์แล้ว คนที่มาช่วงหลังและยังรออยู่จึงยังไม่ถูกนับ");

  const limit = st.settings.total;
  addChart({
    type: "stacked_bar", title: "การกระจายของเวลารวม (คนที่เสร็จแล้ว)", labels: st.histogram.map((b) => b.label), metric_label: PPL,
    series: [
      { name: `ไม่เกิน ${limit} นาที`, values: st.histogram.map((b) => (b.hi <= limit ? b.n : 0)) },
      { name: `เกิน ${limit} นาที`, values: st.histogram.map((b) => (b.hi > limit ? b.n : 0)) },
    ],
  }, "แกนนอน = เวลาตั้งแต่มาถึงจนเสร็จ (นาที)");

  const ranked = clinics.filter((c) => c.within != null).sort((a, b) => a.within - b.within);
  addChart({ type: "horizontal_bar", title: `สัดส่วนคนไข้ที่เสร็จภายใน ${limit} นาที แยกตามคลินิก`, labels: ranked.map((c) => c.clinic), series: [{ name: "ผ่านเกณฑ์", values: ranked.map((c) => c.within) }], metric_label: "สัดส่วน (%)" });

  addChart({
    type: "bar", title: "นัด vs walk-in (ค่ากลาง)", labels: ["รอพบแพทย์", "เวลารวม"], metric_label: MIN,
    series: st.byType.map((t) => ({ name: t.type, values: [t.doctor, t.total] })),
  });

  addChart({ type: "doughnut", title: "สิทธิ์การรักษา", labels: [...st.counts.right.keys()], series: [{ name: "คนไข้", values: [...st.counts.right.values()] }], metric_label: PPL });

  // คนไข้ที่ยังอยู่ในระบบ
  const SHOW = 15;
  $("waitingNote").textContent = st.waitingNow.length ? `(${st.waitingNow.length} คน เรียงจากรอนานสุด)` : "";
  $("waiting").innerHTML = st.waitingNow.length ? `<table><thead><tr><th>คิว</th><th class="left">คลินิก</th><th class="left">รออยู่ที่</th><th>ตั้งแต่</th><th>รอแล้ว (นาที)</th><th class="left">สถานะ</th></tr></thead><tbody>${
    st.waitingNow.slice(0, SHOW).map((w) => {
      const over = w.limit != null && w.waited > w.limit;
      const near = !over && w.limit != null && w.waited > w.limit * 0.8;
      const status = over ? `${icon("critical")} เกินเกณฑ์ ${w.limit} นาที` : near ? `${icon("warning")} ใกล้เกณฑ์` : `${icon("good")} ปกติ`;
      return `<tr class="${over ? "over" : ""}"><td>${esc(w.queue)}</td><td class="left">${esc(w.clinic)}</td><td class="left">${esc(w.stage)}</td><td>${toHHMM(w.since)}</td><td>${nf(w.waited)}</td><td class="left"><span class="status">${status}</span></td></tr>`;
    }).join("")}</tbody></table>${st.waitingNow.length > SHOW ? `<p class="muted">และอีก ${st.waitingNow.length - SHOW} คน</p>` : ""}`
    : `<p class="muted">ไม่มีคนไข้ค้างอยู่ ณ เวลา ${toHHMM(st.asOf)}</p>`;

  // เวลาเริ่มตรวจ
  const sched = st.settings.docStart;
  $("docStart").innerHTML = `<table><thead><tr><th>คลินิก</th><th>ตามตาราง</th><th>ตรวจคนแรก</th><th class="left">ช้ากว่าตาราง</th><th>ตรวจแล้ว (คน)</th></tr></thead><tbody>${
    clinics.map((c) => {
      const late = c.firstSeen != null ? c.firstSeen - sched : null;
      const lateCell = late == null ? "ยังไม่เริ่ม" : late > 15 ? `<span class="status">${icon("warning")} ${late} นาที</span>` : late > 0 ? `${late} นาที` : "ตรงเวลา";
      return `<tr><td>${esc(c.clinic)}</td><td>${toHHMM(sched)}</td><td>${c.firstSeen != null ? toHHMM(c.firstSeen) : "–"}</td><td class="left">${lateCell}</td><td>${nf(c.seen)}</td></tr>`;
    }).join("")}</tbody></table>`;
}

function renderRecords() {
  $("recCount").textContent = state.visits.length.toLocaleString("th-TH");
  if (!state.visits.length) { $("records").innerHTML = `<p class="muted">ยังไม่มีข้อมูล</p>`; return; }
  const head = ["คิว", "คลินิก", "ประเภท", "สิทธิ์", ...TIME_FIELDS.map(([, l]) => l), "ผลลัพธ์", ""];
  const rows = state.visits.map((v, i) => `<tr><td>${esc(v.queue)}</td><td class="left">${esc(v.clinic)}</td><td class="left">${esc(v.type)}</td><td class="left">${esc(v.right)}</td>${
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
    lab: form.lab.checked, outcome: form.outcome.value,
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

// ---------- ตั้งค่าเกณฑ์ ----------
const sform = $("settingsForm");
function openSettings() {
  const s = state.settings;
  sform.total.value = s.total; sform.docStart.value = toHHMM(s.docStart);
  for (const k of ["screen", "doctor", "lab", "pay", "drug"]) sform[k].value = s.limits[k];
  $("settingsError").textContent = "";
  $("settingsDlg").showModal();
}
sform.addEventListener("submit", (e) => {
  e.preventDefault();
  const num = (name) => { const n = Number(sform[name].value); return Number.isFinite(n) && n > 0 && n <= 600 ? Math.round(n) : null; };
  const total = num("total"), docStart = toMin(sform.docStart.value);
  const limits = Object.fromEntries(["screen", "doctor", "lab", "pay", "drug"].map((k) => [k, num(k)]));
  if (total == null || docStart == null || docStart === undefined || Object.values(limits).includes(null)) {
    $("settingsError").textContent = "กรุณาใส่ตัวเลข 1–600 นาที และเวลาเริ่มตรวจให้ครบ";
    return;
  }
  Object.assign(state.settings, { total, docStart, limits: { ...state.settings.limits, ...limits } });
  $("settingsDlg").close();
  render();
});
for (const btn of document.querySelectorAll("[data-close]")) btn.addEventListener("click", () => btn.closest("dialog").close());

// ---------- ปุ่มต่างๆ ----------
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
const CSV_COLS = ["queue", "clinic", "type", "right", "arrive", "screen", "doc_in", "doc_out", "lab", "lab_done", "pay", "drug", "outcome"];
const FIELD = { doc_in: "docIn", doc_out: "docOut", lab_done: "labDone" };
const csvCell = (s) => (/[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s));

$("btnExport").addEventListener("click", () => {
  const rows = state.visits.map((v) => CSV_COLS.map((c) => {
    const k = FIELD[c] || c;
    if (c === "lab") return v.lab ? "1" : "0";
    if (TIME_FIELDS.some(([t]) => t === k)) return toHHMM(v[k]);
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
  if (idx.queue < 0 || idx.clinic < 0 || idx.arrive < 0) {
    alert(`ไม่พบคอลัมน์ที่ต้องใช้ หัวตารางต้องมี: ${CSV_COLS.join(", ")}\n(กด "ส่งออก CSV" เพื่อดูตัวอย่างรูปแบบ)`);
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
    const err = timeErr || validateVisit(v) || (ok.some((x) => x.queue === v.queue) ? `คิว ${v.queue} ซ้ำ` : null);
    if (err) bad.push(`แถว ${n + 2}: ${err}`); else ok.push(v);
  });
  if (!ok.length) { alert(`นำเข้าไม่ได้เลย\n${bad.slice(0, 8).join("\n")}`); return; }
  const replace = !state.visits.length || confirm(`พบข้อมูลที่ใช้ได้ ${ok.length} แถว\nกด OK เพื่อแทนที่ข้อมูลเดิม หรือ Cancel เพื่อเพิ่มต่อท้าย`);
  if (replace) state.visits = ok;
  else state.visits.push(...ok.filter((v) => !state.visits.some((x) => x.queue === v.queue)));
  if (bad.length) alert(`ข้ามไป ${bad.length} แถว\n${bad.slice(0, 8).join("\n")}${bad.length > 8 ? "\n…" : ""}`);
  refreshClinicFilter();
  render();
});

refreshClinicFilter();
render();
