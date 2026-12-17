// AI Delivery Route Planner: หน้าเว็บ (ทำงานในเบราว์เซอร์ทั้งหมด ผู้ช่วยเรียก AI ผ่าน backend เมื่อเปิดโหมด AI เท่านั้น)
// ตรรกะอยู่ใน lib/ (ใช้ร่วมกับ Node และชุดทดสอบ) ไฟล์นี้ดูแลเฉพาะหน้าจอ แผนที่ การเก็บข้อมูล และการกดปุ่ม
/* global L */
import { WINDOWS, PRODUCTS, serviceMinutes } from "./lib/catalog.js";
import { DEFAULT_MODEL, hhmm, parseHhmm } from "./lib/geo.js";
import { PENALTY, FAIL_MIN } from "./lib/solver.js";
import * as W from "./lib/workflow.js";
import { readOrdersCsv, csvTemplate } from "./lib/csv.js";
import { chartCard, destroyIn, registerEntities } from "./charts.js";
import { parseCommandOffline, previewCommand, needsReoptimize, commandExamples } from "./lib/commands.js";
import { parseChatOffline, draftChatOrders, chatSample, itemsLabel } from "./lib/chat-orders.js";
import { commandContext, chatContext } from "./lib/ai-prompts.js";
import { maskContacts } from "./lib/thai-text.js";
import { createAiMode, modelName, remainingText } from "./lib/ai-mode.js";
import { routeSnapshot, vehicleRows, problems, chartData, overview } from "./lib/insights.js";
import { answerRoute, ROUTE_EXAMPLES } from "./lib/route-assistant.js";
import { stopsCsv, vehiclesCsv } from "./lib/export.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const ICON = { good: "✓", warning: "!", critical: "✕", info: "i" };
const ico = (level) => `<span class="ico ${level}" aria-hidden="true">${ICON[level]}</span>`;
const km = (x) => `${(Math.round(x * 10) / 10).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
const baht = (x) => Math.round(x).toLocaleString("th-TH");
const num = (x) => (Math.round(x * 10) / 10).toLocaleString("th-TH");
const mins = (m) => { const r = Math.round(m); return r >= 60 ? `${Math.floor(r / 60)} ชม. ${r % 60 ? `${r % 60} นาที` : ""}`.trim() : `${r} นาที`; };
const hh = (m) => hhmm(Math.round(m));
const timeVal = (m) => hh(m).padStart(5, "0");

// ---------- เก็บข้อมูลใน localStorage ----------
const KEY = "route-planner:v1";
let state = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (s?.version === 1 && Array.isArray(s.orders)) return W.upgradeState(s);
  } catch { /* ข้อมูลเสีย ใช้ตัวอย่างใหม่ */ }
  return W.sampleState();
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* เต็มหรือปิดไว้ */ } };

let toastTimer;
function toast(msg, level = "") {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false; t.dataset.level = level;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}
/** ทำคำสั่งที่แก้ข้อมูล: สำเร็จ = บันทึกและวาดใหม่, ผิดพลาด = แจ้งเตือน */
function act(fn, ok) {
  try {
    const r = fn();
    save();
    if (ok) toast(typeof ok === "function" ? ok(r) : ok);
    render();
    return r;
  } catch (err) {
    toast(err.message, "error");
    return undefined;
  }
}

// สีของรถผูกกับรหัสรถ (ไม่เปลี่ยนตามลำดับ แม้ปิดบางคัน)
const vColorVar = (id) => `--series-${state.vehicles.findIndex((v) => v.id === id) % 6 + 1}`;
const vColor = (id) => css(vColorVar(id));
const vehicleOf = (id) => state.vehicles.find((v) => v.id === id);
const FIT = {
  ontime: { level: "good", text: () => "ตรงเวลา" },
  early: { level: "info", text: (s) => `ถึงก่อน รอ ${mins(s.wait)}` },
  late: { level: "critical", text: (s) => `สาย ${mins(s.late)}` },
  failed: { level: "critical", text: () => "ส่งไม่สำเร็จ" },
  unassigned: { level: "warning", text: (_s, r) => `ยังไม่ได้จัด: ${r}` },
  cancelled: { level: "info", text: (_s, _r, o) => `ยกเลิก${o.cancelReason ? `: ${o.cancelReason}` : ""}` },
  none: { level: "info", text: () => "ยังไม่ได้จัด" },
};
const LIVE = { delivered: "ส่งแล้ว", failed: "ไม่สำเร็จ", at: "ถึงแล้ว", driving: "กำลังไป", upcoming: "" };
const fitHtml = (row) => {
  const live = row.live && row.live !== "upcoming" && row.fit !== "failed" ? `<small class="live ${row.live}">${LIVE[row.live]}</small>` : "";
  return `<span class="status">${ico(FIT[row.fit].level)}${esc(FIT[row.fit].text(row.stop, row.reason, row.order))}</span>${live}`;
};
const itemsText = (o) => o.items.map((i) => `${i.name} ${i.qty} ${i.unit}`).join(", ");
const etaDelta = (s) => (s && s.arrive - s.planned >= 3 ? `<small class="delta" title="ตามแผน ${hh(s.planned)}">+${Math.round(s.arrive - s.planned)}</small>` : "");

// ---------- เส้นทางหน้า ----------
const route = () => {
  const [page, arg] = location.hash.replace(/^#/, "").split("/");
  return { page: ["map", "timeline", "orders", "report", "ask", "fleet"].includes(page) ? page : "map", arg: arg ? decodeURIComponent(arg) : null };
};
let view = null, rows = [], rowById = new Map();
function compute() {
  view = W.planView(state);
  rows = W.orderRows(state, view);
  rowById = new Map(rows.map((r) => [r.order.id, r]));
}
function render() {
  compute();
  const { page, arg } = route();
  $("#sampleBadge").hidden = !state.sample;
  $("#dayLabel").textContent = dayText();
  const bad = rows.filter((r) => ["late", "unassigned", "failed"].includes(r.fit)).length;
  $("#tabLate").textContent = bad ? String(bad) : "";
  $$(".tabs a").forEach((a) => (a.dataset.tab === page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $$(".view").forEach((v) => { v.hidden = v.id !== `view-${page}`; });
  renderBanner();
  renderSimBar(page);
  renderKpis();
  ({ map: renderMap, timeline: renderTimeline, orders: renderOrders, report: renderReport, ask: renderAsk, fleet: renderFleet })[page](arg);
}
window.addEventListener("hashchange", render);
const dayText = () => new Date(`${state.date}T00:00:00+07:00`).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", weekday: "long", day: "numeric", month: "short", year: "numeric" });

// ---------- แถบแจ้งเตือน ----------
function renderBanner() {
  $('.menu-list [data-action=optimize]').textContent = W.simOn(state) ? "จัดจุดที่เหลือใหม่" : "จัดเส้นทางใหม่";
  const un = rows.filter((r) => r.fit === "unassigned").length;
  const stale = W.isStale(state);
  const b = $("#staleBanner");
  b.hidden = !stale && !un;
  if (b.hidden) return;
  const sim = W.simOn(state);
  const msg = stale
    ? `ข้อมูลเปลี่ยนหลังจัดเส้นทาง${un ? ` และมี ${un} ออเดอร์ที่ยังไม่ได้ลงรถ` : ""} · เวลาที่เห็นคำนวณใหม่แล้ว แต่ยังไม่ได้จัดให้ดีที่สุด`
    : `มี ${un} ออเดอร์ที่ยังไม่ได้ลงรถ`;
  $("#bannerText").textContent = msg;
  $("#bannerBtn").textContent = sim ? "จัดจุดที่เหลือใหม่" : "จัดเส้นทางใหม่";
}

// ---------- จำลองวันทำงาน ----------
let playTimer = null;
function renderSimBar(page) {
  const bar = $("#simBar");
  bar.hidden = !state.plan || !["map", "timeline"].includes(page);
  if (bar.hidden) return;
  if (!W.simOn(state)) {
    stopPlay();
    bar.innerHTML = `<div class="sim-off"><span><b>จำลองวันทำงาน</b> <span class="hint">เดินเวลาดูรถวิ่งตามแผน แจ้งรถติดหรือส่งไม่สำเร็จ แล้วดูเวลาถึงที่คำนวณใหม่</span></span>
      <button type="button" class="btn" data-action="sim-start">เริ่มจำลอง</button></div>`;
    return;
  }
  const sum = W.simSummary(state, rows);
  const allBack = view.routes.every((r) => !r.stops.length || W.routeProgress(r, state.sim.now).phase === "back");
  if (allBack) stopPlay();
  const ev = state.sim.events;
  const evText = (e) => e.kind === "delay"
    ? `${hh(e.at)} ${vehicleOf(e.vehicle)?.name} ล่าช้า ${e.minutes} นาที${e.note ? ` (${e.note})` : ""}`
    : `${hh(e.at)} ${e.order} ${rowById.get(e.order)?.customer.name ?? ""} ส่งไม่สำเร็จ: ${e.reason}`;
  const risk = sum.atRisk.map((r) => `<a href="#map/${esc(r.order.id)}" class="chip critical">${esc(r.order.id)} ${esc(r.customer.name)} · ถึง ${hh(r.stop.arrive)} (รับถึง ${hh(r.order.close)})</a>`).join("");
  bar.innerHTML = `<div class="sim-on">
      <div class="clock"><span class="label">เวลาจำลอง</span><b>${hh(state.sim.now)}</b></div>
      <div class="sim-btns">
        <button type="button" class="btn" data-action="sim-play" ${allBack ? "disabled" : ""}>${playTimer ? "หยุดชั่วคราว" : "เล่น"}</button>
        <button type="button" class="btn ghost" data-action="sim-step" data-min="5" ${allBack ? "disabled" : ""}>+5 นาที</button>
        <button type="button" class="btn ghost" data-action="sim-step" data-min="15" ${allBack ? "disabled" : ""}>+15 นาที</button>
        <button type="button" class="btn ghost" data-action="sim-step" data-min="60" ${allBack ? "disabled" : ""}>+1 ชม.</button>
      </div>
      <div class="sim-stats"><b>ส่งแล้ว ${sum.delivered}/${sum.total}</b>${sum.failed ? ` · <span class="bad-txt">ไม่สำเร็จ ${sum.failed}</span>` : ""}${sum.atRisk.length ? ` · <span class="bad-txt">เสี่ยงสาย ${sum.atRisk.length}</span>` : ""}${allBack ? " · รถกลับคลังครบแล้ว" : ""}</div>
      <button type="button" class="btn ghost small" data-action="sim-reset">หยุดจำลอง</button>
    </div>
    ${risk ? `<div class="risk">${ico("critical")}<span>คาดว่าจะสาย:</span>${risk}<button type="button" class="btn small" data-action="optimize">จัดจุดที่เหลือใหม่</button></div>` : ""}
    ${ev.length ? `<details class="events"><summary>เหตุการณ์ที่แจ้ง (${ev.length})</summary><ul>${ev.map((e) => `<li>${esc(evText(e))} <button type="button" class="link" data-action="sim-undo" data-id="${esc(e.id)}">ลบ</button></li>`).join("")}</ul></details>` : ""}`;
}
function stopPlay() {
  if (playTimer) { clearInterval(playTimer); playTimer = null; }
}
function togglePlay() {
  if (playTimer) { stopPlay(); render(); return; }
  playTimer = setInterval(() => {
    if (document.hidden || dragId) return;
    try { W.advanceClock(state, 2); save(); render(); } catch { stopPlay(); }
  }, 250);
  render();
}

// ---------- KPI ----------
function renderKpis() {
  const p = view;
  if (!p) { $("#kpis").innerHTML = ""; return; }
  const base = W.simOn(state) ? W.planView(state, { events: false }) : p;
  const sv = W.isStale(state) ? null : W.savings(base);
  const orders = state.orders.filter((o) => o.status === "planned");
  const kg = orders.reduce((s, o) => s + o.kg, 0);
  const load = p.routes.reduce((s, r) => s + r.load, 0);
  const cap = p.routes.reduce((s, r) => s + (vehicleOf(r.vehicle)?.capacityKg ?? 0), 0);
  const late = rows.filter((r) => r.fit === "late").length, un = rows.filter((r) => r.fit === "unassigned").length, fail = rows.filter((r) => r.fit === "failed").length;
  const kpi = (label, value, unit, foot, title = "จัดตามลำดับ = ใส่ออเดอร์ตามลำดับเลขที่ลงรถคันแรกจนเต็มแล้วไปคันถัดไป (แบบที่ไม่มีระบบช่วย)") =>
    `<div class="card kpi" title="${esc(title)}"><span class="label">${label}</span><span class="value">${value}<small>${unit}</small></span><span class="foot">${foot}</span></div>`;
  const sum = W.simOn(state) ? W.simSummary(state, rows) : null;
  const cost = p.routes.reduce((a, r) => a + Math.round(r.cost), 0); // ปัดรายคันก่อนรวม ให้ตรงกับหน้ารายงานและ CSV
  $("#kpis").innerHTML = [
    kpi("ระยะทางรวม", km(p.totals.km), "กม.", sv && sv.km > 0 ? `<span class="good-txt">สั้นลง ${sv.kmPct}%</span> จากจัดตามลำดับ` : "ประมาณจากระยะเส้นตรง"),
    kpi("ต้นทุนวันนี้", baht(cost), "บาท", sv && sv.cost > 0 ? `ประหยัด <b>${baht(Math.round(base.baseline.cost) - cost)}</b> บาท จากจัดตามลำดับ` : "ค่าน้ำมัน+สึกหรอ และค่าแรงคนขับ"),
    kpi("ถึงตรงช่วงที่ลูกค้าสะดวก", p.totals.onTimePct ?? "–", "%", late || un || fail
      ? `${ico("critical")}${[late && `สาย ${late}`, fail && `ไม่สำเร็จ ${fail}`, un && `ยังไม่ได้จัด ${un}`].filter(Boolean).join(" · ")}`
      : `${ico("good")}ไม่มีจุดสาย${sv?.baseLateStops ? ` (เดิมสาย ${sv.baseLateStops})` : ""}`),
    kpi("รถที่ใช้", `${p.totals.vehiclesUsed}/${state.vehicles.length}`, "คัน", `บรรทุก ${cap ? Math.round((load / cap) * 100) : 0}% ของความจุรวม`),
    sum
      ? kpi("ส่งแล้ว", `${sum.delivered}/${sum.total}`, "จุด", `เวลาจำลอง ${hh(sum.now)}${sum.failed ? ` · ไม่สำเร็จ ${sum.failed}` : ""}`, "นับจากเวลาจำลอง")
      : kpi("จุดส่งของ", orders.length, "จุด", `น้ำหนักรวม ${Math.round(kg).toLocaleString("th-TH")} กก.`),
  ].join("");
}

// ---------- แผนที่ ----------
let map = null, lines = null, focus = null;
const markers = new Map(); // id → { m, html, pop }
const trucks = new Map();
function ensureMap() {
  if (map) return;
  map = L.map("routeMap", { zoomControl: true, scrollWheelZoom: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }).addTo(map);
  lines = L.layerGroup().addTo(map);
  L.marker([state.depot.lat, state.depot.lng], { icon: L.divIcon({ className: "", html: '<span class="depot-pin">คลัง</span>', iconSize: [34, 34], iconAnchor: [17, 17] }), title: state.depot.name, zIndexOffset: 1000 })
    .bindPopup(() => `<div class="pop"><h3>${esc(state.depot.name)}</h3><div class="muted">จุดออกและกลับของรถทุกคัน</div></div>`).addTo(map);
}
const movableLive = (row) => !row.live || ["upcoming", "driving"].includes(row.live);
function popupHtml(id) {
  const row = rowById.get(id);
  if (!row) return "";
  const { order: o, customer: c, stop: s } = row;
  const v = s ? vehicleOf(s.vehicle) : null;
  const sim = W.simOn(state);
  const others = W.activeVehicles(state).filter((x) => x.id !== s?.vehicle);
  const canMove = o.status === "planned" && movableLive(row);
  const actions = [];
  if (canMove && state.plan) {
    actions.push(`<button type="button" class="btn small" data-act="suggest" data-id="${esc(o.id)}">${s ? "หาตำแหน่งที่ดีกว่า" : "ใส่รถที่แนะนำ"}</button>`);
    if (others.length) actions.push(`<span class="move"><select aria-label="ย้ายไปรถ" data-move="${esc(o.id)}"><option value="">ย้ายไป…</option>${others.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select></span>`);
  }
  if (sim && ["at", "driving"].includes(row.live) && row.fit !== "failed") {
    actions.push(`<span class="fail">ส่งไม่สำเร็จ: ${["ร้านปิด", "ไม่มีคนรับ", "ลูกค้าปฏิเสธ"].map((r) => `<button type="button" class="btn small danger" data-act="fail" data-id="${esc(o.id)}" data-reason="${esc(r)}">${r}</button>`).join("")}</span>`);
  }
  if (o.status === "planned" && movableLive(row)) actions.push(`<button type="button" class="btn small ghost" data-act="edit" data-id="${esc(o.id)}">แก้ไข</button><button type="button" class="btn small ghost" data-act="cancel" data-id="${esc(o.id)}">ยกเลิกออเดอร์</button>`);
  return `<div class="pop"><h3>${esc(c.name)}</h3><div class="muted">${esc(c.address)} · ${esc(c.district)}</div>
    <dl>
      <dt>ออเดอร์</dt><dd>${esc(o.id)} · ${num(o.kg)} กก.${o.vehicle ? ` · <b>ระบุ${esc(vehicleOf(o.vehicle)?.name)}</b>` : ""}</dd>
      <dt>สินค้า</dt><dd>${esc(itemsText(o))}</dd>
      <dt>รับของ</dt><dd>${esc(row.window.name)} ${hh(o.open)}–${hh(o.close)}</dd>
      ${s ? `<dt>รถ</dt><dd>${esc(v?.name)} · จุดที่ ${s.seq}</dd><dt>${row.live === "delivered" || row.live === "failed" ? "ถึงเมื่อ" : "ถึงประมาณ"}</dt><dd>${hh(s.arrive)} น.${etaDelta(s)}${s.wait > 0.5 ? ` (รอเปิดรับ ${mins(s.wait)})` : ""}</dd>` : ""}
      <dt>สถานะ</dt><dd>${fitHtml(row)}</dd>
      ${o.note ? `<dt>หมายเหตุ</dt><dd>${esc(o.note)}</dd>` : ""}
    </dl>
    ${actions.length ? `<div class="pop-actions">${actions.join("")}</div>` : ""}</div>`;
}
function pinHtml(row) {
  const s = row.stop;
  const st = row.live;
  const cls = ["pin", !s ? "none" : "", row.fit === "late" ? "late" : "", row.fit === "failed" ? "failed" : "", st === "delivered" ? "done" : "", st === "at" ? "here" : "", focus && (!s || s.vehicle !== focus) ? "dim" : ""].filter(Boolean).join(" ");
  const label = !s ? "!" : row.fit === "failed" ? "✕" : st === "delivered" ? "✓" : s.seq;
  return `<span class="${cls}" style="--c:${s ? vColor(s.vehicle) : ""}">${label}</span>`;
}
const pt = (id) => { const c = rowById.get(id).customer; return [c.lat, c.lng]; };
const lerp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
function truckAt(r, pr, k) {
  const depot = [state.depot.lat + (k - 1.5) * 0.0012, state.depot.lng + 0.004];
  if (pr.phase === "depot" || pr.phase === "back") return depot;
  if (pr.phase === "at") return pt(r.stops[pr.index]);
  if (pr.phase === "driving") return lerp(pr.index ? pt(r.stops[pr.index - 1]) : [state.depot.lat, state.depot.lng], pt(r.stops[pr.index]), pr.frac);
  return lerp(pt(r.stops.at(-1)), [state.depot.lat, state.depot.lng], pr.frac);
}
function drawMap() {
  ensureMap();
  lines.clearLayers();
  const depot = [state.depot.lat, state.depot.lng];
  const bounds = L.latLngBounds([depot]);
  for (const r of view?.routes ?? []) {
    if (!r.stops.length) continue;
    const color = vColor(r.vehicle);
    const dim = focus && focus !== r.vehicle;
    const pts = r.stops.map(pt);
    L.polyline([depot, ...pts], { color, weight: 3, opacity: dim ? 0.12 : 0.85, interactive: false }).addTo(lines);
    L.polyline([pts.at(-1), depot], { color, weight: 2, opacity: dim ? 0.1 : 0.6, dashArray: "6 6", interactive: false }).addTo(lines);
  }
  const seen = new Set();
  for (const row of rows) {
    if (row.order.status !== "planned") continue;
    const id = row.order.id, c = row.customer;
    seen.add(id);
    const html = pinHtml(row);
    const z = focus && (!row.stop || row.stop.vehicle !== focus) ? -500 : ["late", "failed", "unassigned"].includes(row.fit) ? 500 : 0;
    let e = markers.get(id);
    if (!e) {
      const m = L.marker([c.lat, c.lng], { title: `${c.name} (${id})` }).bindPopup(() => popupHtml(id), { maxWidth: 340 }).addTo(map);
      e = { m, html: null, pop: null };
      markers.set(id, e);
    }
    e.m.setLatLng([c.lat, c.lng]);
    e.m.setZIndexOffset(z);
    if (e.html !== html) { e.m.setIcon(L.divIcon({ className: "", html, iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -12] })); e.html = html; }
    if (e.m.isPopupOpen()) {
      const p = popupHtml(id);
      if (p !== e.pop) { e.m.getPopup().update(); e.pop = p; }
    } else e.pop = null;
    bounds.extend([c.lat, c.lng]);
  }
  for (const [id, e] of markers) if (!seen.has(id)) { e.m.remove(); markers.delete(id); }

  // รถระหว่างจำลอง
  const sim = W.simOn(state);
  const live = new Set();
  (sim ? view.routes : []).forEach((r) => {
    if (!r.stops.length) return;
    const k = state.vehicles.findIndex((v) => v.id === r.vehicle);
    const pr = W.routeProgress(r, state.sim.now);
    const pos = truckAt(r, pr, k);
    const v = vehicleOf(r.vehicle);
    const html = `<span class="truck${focus && focus !== r.vehicle ? " dim" : ""}" style="--c:${vColor(r.vehicle)}">${esc(v.name.replace(/\s+/g, ""))}</span>`;
    live.add(r.vehicle);
    let t = trucks.get(r.vehicle);
    if (!t) {
      t = { m: L.marker(pos, { zIndexOffset: 2000, keyboard: false, title: v.name }).addTo(map), html: null };
      trucks.set(r.vehicle, t);
    }
    t.m.setLatLng(pos);
    if (t.html !== html) { t.m.setIcon(L.divIcon({ className: "", html, iconSize: [40, 22], iconAnchor: [20, 11] })); t.html = html; }
  });
  for (const [id, t] of trucks) if (!live.has(id)) { t.m.remove(); trucks.delete(id); }
  return bounds;
}
let fitted = false;
function renderMap(arg) {
  const bounds = drawMap();
  map.invalidateSize();
  if (!fitted) { map.fitBounds(bounds, { padding: [24, 24] }); fitted = true; }
  if (!dragId) renderRouteList();
  if (arg && markers.has(arg) && arg !== openedArg) {
    openedArg = arg;
    const m = markers.get(arg).m;
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 14));
    m.openPopup();
  }
}
let openedArg = null;
window.addEventListener("hashchange", () => { openedArg = null; });

const PHASE = {
  idle: () => "ไม่มีงาน",
  depot: (r) => `ยังไม่ออก (ออก ${hh(r.departAt)})`,
  driving: (r, p) => `กำลังไปจุดที่ ${p.index + 1}`,
  at: (r, p) => `อยู่ที่จุดที่ ${p.index + 1}`,
  returning: () => "ส่งครบ กำลังกลับคลัง",
  back: (r) => `กลับถึงคลัง ${hh(r.returnAt)}`,
};
function renderRouteList() {
  $("#showAll").hidden = !focus;
  if (!view) { $("#routeList").innerHTML = '<p class="hint">ยังไม่ได้จัดเส้นทาง</p>'; return; }
  const sim = W.simOn(state);
  const base = sim ? new Map(W.planView(state, { events: false }).routes.map((r) => [r.vehicle, r])) : null;
  const un = view.unassigned;
  const pool = `<div class="pool${un.length ? "" : " empty"}" data-pool="1">
      <div class="pool-head">${un.length ? `${ico("warning")} <b>ยังไม่ได้ลงรถ ${un.length} ออเดอร์</b>` : '<span class="hint">ลากจุดมาวางที่นี่เพื่อเอาออกจากรถ</span>'}</div>
      ${un.length ? `<ol data-pool="1">${un.map((u) => { const row = rowById.get(u.stop); return `<li draggable="true" data-stop="${esc(u.stop)}"><span class="grip" aria-hidden="true">⋮⋮</span><button type="button" class="stop-btn" data-stop="${esc(u.stop)}"><span class="shop">${esc(row.customer.name)}<small>${esc(u.stop)} · ${num(row.order.kg)} กก. · ${esc(u.reason)}</small></span></button><button type="button" class="btn small" data-act="suggest" data-id="${esc(u.stop)}">ใส่รถที่แนะนำ</button></li>`; }).join("")}</ol>` : ""}
    </div>`;
  const cards = view.routes.map((r) => {
    const v = vehicleOf(r.vehicle);
    const on = focus === r.vehicle, dim = focus && !on;
    const util = Math.round(r.util * 100);
    const locked = !!view.locked[r.vehicle];
    const pr = sim ? W.routeProgress(r, state.sim.now) : null;
    const late = sim ? Math.round(r.returnAt - (base.get(r.vehicle)?.returnAt ?? r.returnAt)) : 0;
    const list = r.schedule.map((s, i) => {
      const row = rowById.get(s.stop);
      const st = pr ? pr.statuses[i] : null;
      const canDrag = !st || st === "upcoming" || st === "driving";
      const mark = row.fit === "failed" ? ico("critical") : st === "delivered" ? ico("good") : row.fit === "late" ? ico("critical") : "";
      return `<li${canDrag ? ' draggable="true"' : ""} data-stop="${esc(s.stop)}" class="${st ?? ""}">${canDrag ? '<span class="grip" aria-hidden="true">⋮⋮</span>' : '<span class="grip"></span>'}<button type="button" class="stop-btn" data-stop="${esc(s.stop)}"><span class="seq">${i + 1}</span><span class="shop">${esc(row.customer.name)}<small>${esc(row.customer.district)}${row.order.vehicle ? " · ระบุรถ" : ""}${st === "at" ? " · ถึงแล้ว" : st === "driving" ? " · กำลังไป" : ""}</small></span><span class="eta">${mark}${hh(s.arrive)}${etaDelta(row.stop)}</span></button></li>`;
    }).join("");
    const over = r.over > 0 ? `<div class="meta bad-txt">${ico("critical")} เกินน้ำหนัก ${num(r.over)} กก.</div>` : "";
    return `<div class="route${on ? " on" : ""}${dim ? " dim" : ""}" style="--c:var(${vColorVar(r.vehicle)})">
      <button type="button" class="route-head" data-vehicle="${esc(r.vehicle)}" aria-pressed="${on}">
        <span><span class="name">${esc(v.name)} <small>${esc(v.type)} · ${esc(v.driver)}</small></span>
          <div class="meta">${pr ? `${W.brokenOf(state).includes(r.vehicle) ? '<b class="bad-txt">แจ้งเสีย ไม่รับงานเพิ่ม</b> · ' : ""}<b>${PHASE[pr.phase](r, pr)}</b> · ส่งแล้ว ${pr.done}/${r.stops.length}${late >= 3 ? ` · <span class="bad-txt">ช้ากว่าแผน ${mins(late)}</span>` : ""}` : r.stops.length ? `ออก ${hh(r.departAt)} · กลับ ${hh(r.returnAt)} · ${r.stops.length} จุด` : "ไม่มีงาน"}${r.lateStops ? ` · <b class="bad-txt">สาย ${r.lateStops}</b>` : ""}</div>
          <div class="meter" title="บรรทุก ${util}%"><span style="width:${Math.min(100, util)}%"></span></div>
          <div class="meta">บรรทุก ${Math.round(r.load).toLocaleString("th-TH")}/${v.capacityKg.toLocaleString("th-TH")} กก. (${util}%)</div>${over}</span>
        <span class="right"><b>${km(r.km)}</b> กม.<br><span class="meta">${baht(r.cost)} บาท</span></span>
      </button>
      <div class="route-actions">
        <button type="button" class="chip-btn${locked ? " on" : ""}" data-act="lock" data-vehicle="${esc(r.vehicle)}" aria-pressed="${locked}" title="ล็อกแล้ว: จัดเส้นทางใหม่จะคงลำดับของคันนี้ไว้">${locked ? "ล็อกลำดับอยู่" : "ล็อกลำดับ"}</button>
        ${r.stops.length ? `<button type="button" class="chip-btn" data-action="print" data-vehicle="${esc(r.vehicle)}">พิมพ์ใบงาน</button>` : ""}
        ${pr && r.stops.length && pr.phase !== "back" ? `<span class="delay">แจ้งล่าช้า ${[15, 30, 60].map((m) => `<button type="button" class="chip-btn" data-act="delay" data-vehicle="${esc(r.vehicle)}" data-min="${m}">+${m}</button>`).join("")}</span>` : ""}
      </div>
      <ol data-route="${esc(r.vehicle)}" class="${r.stops.length ? "" : "empty"}">${list}</ol>
    </div>`;
  }).join("");
  const off = state.vehicles.filter((v) => !v.active);
  $("#routeList").innerHTML = pool + cards + (off.length ? `<p class="hint">ปิดใช้งาน: ${off.map((v) => esc(v.name)).join(", ")}</p>` : "") +
    '<p class="hint drag-hint">ลากจุดเพื่อสลับลำดับหรือย้ายรถ (บนมือถือใช้เมนู "ย้ายไป" ในหมุดบนแผนที่) · คันที่แก้เองจะถูกล็อกลำดับ</p>';
}
function openStop(id) {
  const e = markers.get(id);
  if (e) { map.setView(e.m.getLatLng(), Math.max(map.getZoom(), 14)); e.m.openPopup(); }
}
$("#routeList").addEventListener("click", (e) => {
  const stop = e.target.closest(".stop-btn");
  if (stop) { openStop(stop.dataset.stop); return; }
  const head = e.target.closest(".route-head");
  if (!head) return;
  focus = focus === head.dataset.vehicle ? null : head.dataset.vehicle;
  render();
  const pts = (view.routes.find((r) => r.vehicle === focus)?.stops ?? []).map((id) => markers.get(id)?.m.getLatLng()).filter(Boolean);
  if (focus && pts.length) map.fitBounds(L.latLngBounds([[state.depot.lat, state.depot.lng], ...pts]), { padding: [30, 30] });
});
$("#showAll").addEventListener("click", () => { focus = null; render(); });

// ลากจุดสลับลำดับ/ย้ายรถ
let dragId = null;
const listEl = $("#routeList");
listEl.addEventListener("dragstart", (e) => {
  const li = e.target.closest("li[draggable]");
  if (!li) return;
  dragId = li.dataset.stop;
  listEl.classList.add("is-dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", dragId);
  requestAnimationFrame(() => li.classList.add("dragging"));
});
const clearDrop = () => { $$(".drop-before, .drop-end", listEl).forEach((x) => x.classList.remove("drop-before", "drop-end")); if (!dragId) listEl.classList.remove("is-dragging"); };
function dropTarget(e) {
  const ol = e.target.closest("ol[data-route]");
  const pool = e.target.closest("[data-pool]");
  if (ol) {
    const items = [...ol.children].filter((li) => li.dataset.stop !== dragId);
    let index = items.findIndex((li) => { const b = li.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
    if (index < 0) index = items.length;
    return { vehicle: ol.dataset.route, index, ol, before: items[index] ?? null };
  }
  if (pool) return { pool: true, el: pool.closest(".pool") };
  return null;
}
listEl.addEventListener("dragover", (e) => {
  if (!dragId) return;
  const t = dropTarget(e);
  if (!t) return;
  e.preventDefault();
  clearDrop();
  if (t.pool) t.el.classList.add("drop-end");
  else if (t.before) t.before.classList.add("drop-before");
  else t.ol.classList.add("drop-end");
});
listEl.addEventListener("drop", (e) => {
  if (!dragId) return;
  const t = dropTarget(e);
  e.preventDefault();
  const id = dragId;
  dragId = null;
  clearDrop();
  if (!t) { render(); return; }
  if (t.pool) act(() => W.unassignStop(state, id), (from) => (from ? `เอา ${id} ออกจาก${vehicleOf(from).name} แล้ว (ล็อกลำดับคันนั้นไว้)` : "ไม่มีการเปลี่ยนแปลง"));
  else act(() => W.moveStop(state, id, t.vehicle, t.index), (r) => `ย้าย ${id} ไป${vehicleOf(r.to).name} ลำดับที่ ${r.index + 1} แล้ว · ล็อกลำดับ${[...new Set([r.from, r.to].filter(Boolean))].map((x) => vehicleOf(x).name).join(" และ ")} ไว้`);
});
listEl.addEventListener("dragend", () => { if (dragId) { dragId = null; clearDrop(); render(); } });

// ปุ่มในหมุดแผนที่และรายการเส้นทาง
function placeText(sug) {
  return `${vehicleOf(sug.vehicle).name} ลำดับที่ ${sug.index + 1} ถึง ${hh(sug.arrive)}${sug.late > 0.5 ? ` (สาย ${mins(sug.late)})` : ""} · ระยะเพิ่ม ${km(sug.addKm)} กม.${sug.otherLate ? ` · จุดอื่นใน${vehicleOf(sug.vehicle).name} จะสาย ${sug.otherLate} จุด (ลอง "จัดจุดที่เหลือใหม่")` : ""}`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const id = b.dataset.id, a = b.dataset.act;
  if (a === "suggest") {
    let sug;
    try { sug = W.suggestPlacement(state, id); } catch (err) { toast(err.message, "error"); return; }
    if (!sug) { toast("ไม่มีรถที่รับออเดอร์นี้เพิ่มได้ (น้ำหนักเต็ม รถที่ระบุ หรือรถกลับคลังแล้ว)", "error"); return; }
    if (sug.same) { toast(`ตำแหน่งตอนนี้ดีที่สุดแล้ว (${placeText(sug)})`); return; }
    act(() => W.moveStop(state, id, sug.vehicle, sug.index), () => `ย้าย ${id} ไป${placeText(sug)}`);
  }
  if (a === "lock") act(() => W.toggleLock(state, b.dataset.vehicle), (on) => (on ? `ล็อกลำดับ${vehicleOf(b.dataset.vehicle).name} แล้ว จัดเส้นทางใหม่จะไม่เปลี่ยนคันนี้` : `ปลดล็อก${vehicleOf(b.dataset.vehicle).name} แล้ว`));
  if (a === "delay") act(() => W.reportDelay(state, b.dataset.vehicle, Number(b.dataset.min), "รถติด"), (ev) => `บันทึก${vehicleOf(ev.vehicle).name} ล่าช้า ${ev.minutes} นาที เวลาถึงจุดที่เหลือคำนวณใหม่แล้ว`);
  if (a === "fail") act(() => W.reportFailed(state, id, b.dataset.reason), () => `บันทึก ${id} ส่งไม่สำเร็จ (${b.dataset.reason}) รถใช้เวลาที่จุดนี้ ${FAIL_MIN} นาทีแล้วไปต่อ`);
  if (a === "edit") openOrderForm(id);
  if (a === "cancel") askCancel(id);
  if (a === "restore") act(() => { W.restoreOrder(state, id); return W.autoPlace(state, id); }, (sug) => (sug ? `คืน ${id} และใส่${placeText(sug)}` : `คืน ${id} แล้ว ยังไม่ได้ลงรถ`));
});
document.addEventListener("change", (e) => {
  const sel = e.target.closest("select[data-move]");
  if (!sel || !sel.value) return;
  const id = sel.dataset.move, vehicle = sel.value;
  let sug;
  try { sug = W.suggestPlacement(state, id, { only: [vehicle] }); } catch (err) { toast(err.message, "error"); return; }
  if (!sug) { toast(`${vehicleOf(vehicle).name} รับออเดอร์นี้ไม่ได้ (น้ำหนักเต็ม รถที่ระบุ หรือกลับคลังแล้ว)`, "error"); sel.value = ""; return; }
  act(() => W.moveStop(state, id, vehicle, sug.index), () => `ย้าย ${id} ไป${placeText(sug)} (ล็อกลำดับไว้)`);
});

// ---------- ไทม์ไลน์ ----------
function renderTimeline() {
  const p = view;
  const el = $("#gantt");
  destroyIn($("#fleetCharts"));
  if (!p) { el.innerHTML = '<p class="hint">ยังไม่ได้จัดเส้นทาง</p>'; $("#fleetCharts").innerHTML = ""; return; }
  const sim = W.simOn(state);
  const from = Math.min(7 * 60, ...state.vehicles.map((v) => v.start)), to = Math.max(18 * 60, ...p.routes.map((r) => r.returnAt ?? 0));
  const t0 = Math.floor(from / 60) * 60, t1 = Math.ceil(to / 60) * 60, span = t1 - t0;
  const x = (t) => `${((t - t0) / span) * 100}%`;
  const w = (a, b) => `${Math.max(0, ((b - a) / span) * 100)}%`;
  const hours = [];
  for (let t = t0; t <= t1; t += 60) hours.push(t);
  const axis = `<div></div><div class="axis">${hours.map((t) => `<span style="left:${x(t)}">${hh(t)}</span>`).join("")}</div>`;
  const now = sim ? `<div class="now" style="left:${x(state.sim.now)}" data-label="${hh(state.sim.now)}"></div>` : "";
  const lanes = p.routes.map((r) => {
    const v = vehicleOf(r.vehicle);
    let segs = "";
    let t = r.departAt;
    const past = (end) => (sim && end <= state.sim.now ? " past" : "");
    r.schedule.forEach((s, i) => {
      const row = rowById.get(s.stop);
      const plain = s.arrive - s.delay;
      segs += `<div class="seg drive${past(plain)}" style="left:${x(t)};width:${w(t, plain)}" title="${esc(`ขับไป ${row.customer.name} ${km(s.km)} กม. ${mins(s.drive - s.delay)}`)}"></div>`;
      if (s.delay > 0.5) segs += `<div class="seg delay${past(s.arrive)}" style="left:${x(plain)};width:${w(plain, s.arrive)}" title="${esc(`ล่าช้า ${mins(s.delay)}`)}"></div>`;
      if (s.wait > 0.5) segs += `<div class="seg wait${past(s.start)}" style="left:${x(s.arrive)};width:${w(s.arrive, s.start)}" title="${esc(`รอร้านเปิดรับ ${mins(s.wait)} (รับได้ตั้งแต่ ${hh(row.order.open)})`)}"></div>`;
      const done = s.depart - s.stay;
      if (s.stay > 0.5) segs += `<div class="seg delay${past(s.depart)}" style="left:${x(done)};width:${w(done, s.depart)}" title="${esc(`ล่าช้าที่จุดนี้ ${mins(s.stay)}`)}"></div>`;
      segs += `<div class="seg stop${s.late > 0.5 ? " late" : ""}${s.failed ? " failed" : ""}${past(done)}" style="left:${x(s.start)};width:${w(s.start, done)}" title="${esc(`${i + 1}. ${row.customer.name} ${hh(s.start)}–${hh(s.depart)} · รับของ ${hh(row.order.open)}–${hh(row.order.close)}${s.late > 0.5 ? ` · สาย ${mins(s.late)}` : ""}${s.failed ? " · ส่งไม่สำเร็จ" : ""}`)}">${s.failed ? "✕" : i + 1}</div>`;
      t = s.depart;
    });
    if (r.stops.length) segs += `<div class="seg drive${past(r.returnAt)}" style="left:${x(t)};width:${w(t, r.returnAt)}" title="${esc(`กลับคลัง ${km(r.backKm)} กม. ถึง ${hh(r.returnAt)}`)}"></div>`;
    segs += `<div class="shift" style="left:${x(v.end)}" data-label="เลิกงาน ${hh(v.end)}"></div>`;
    return `<div class="label" style="--c:var(${vColorVar(r.vehicle)})"><b>${esc(v.name)}${view.locked[r.vehicle] ? ' <small class="lock-tag">ล็อก</small>' : ""}</b><span>${r.stops.length ? `${hh(r.departAt)}–${hh(r.returnAt)} · ${r.stops.length} จุด` : "ไม่มีงาน"}</span></div>
      <div class="lane" style="--c:var(${vColorVar(r.vehicle)});--hour:${(60 / span) * 100}%">${segs}</div>`;
  }).join("");
  el.innerHTML = `<div class="gantt-wrap"><div class="gantt">${axis}${lanes}<div class="now-layer">${now}</div></div></div>
    <div class="legend"><span><i class="l-drive"></i>ขับรถ</span><span><i class="l-wait"></i>รอร้านเปิดรับ</span><span><i class="l-stop"></i>ลงของ (เลขลำดับจุด)</span><span><i class="l-late"></i>ถึงหลังเวลาที่ลูกค้าสะดวก</span>${sim ? '<span><i class="l-delay"></i>ล่าช้า (แจ้งระหว่างวัน)</span><span><i class="l-now"></i>เวลาจำลอง</span>' : ""}</div>`;

  const used = p.routes.filter((r) => r.stops.length);
  const names = used.map((r) => vehicleOf(r.vehicle).name);
  registerEntities(state.vehicles.map((v) => v.name));
  $("#fleetCharts").innerHTML = "";
  $("#fleetCharts").append(
    chartCard({ type: "bar", title: "ระยะทางของแต่ละคัน", labels: names, series: [{ name: "ระยะทาง", values: used.map((r) => Math.round(r.km * 10) / 10) }], metric_label: "ระยะทาง (กม.)" }),
    chartCard({ type: "bar", title: "น้ำหนักบรรทุกเทียบความจุ", labels: names, series: [{ name: "บรรทุก", values: used.map((r) => Math.round(r.util * 100)) }], metric_label: "บรรทุก (%)" }),
  );
}

// ---------- ออเดอร์ ----------
const filters = { vehicle: "", fit: "", text: "" };
function initOrderFilters() {
  $("#fVehicle").insertAdjacentHTML("beforeend", state.vehicles.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join(""));
  const bind = (id, k) => $(id).addEventListener("input", (e) => { filters[k] = e.target.value; render(); });
  bind("#fVehicle", "vehicle"); bind("#fFit", "fit"); bind("#fText", "text");
}
function renderOrders() {
  const q = filters.text.trim().toLowerCase();
  const list = rows.filter((r) => (!filters.vehicle || r.stop?.vehicle === filters.vehicle) &&
    (filters.fit ? r.fit === filters.fit : r.fit !== "cancelled") &&
    (!q || `${r.order.id} ${r.customer.name} ${r.customer.district} ${itemsText(r.order)}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.stop && b.stop ? a.stop.vehicle.localeCompare(b.stop.vehicle) || a.stop.seq - b.stop.seq : a.stop ? 1 : b.stop ? -1 : a.order.id.localeCompare(b.order.id)));
  const cancelled = rows.filter((r) => r.fit === "cancelled").length;
  $("#orderCount").textContent = `${rows.length - cancelled} ออเดอร์${cancelled ? ` · ยกเลิก ${cancelled}` : ""}`;
  $("#orderBody").innerHTML = list.map((r) => {
    const v = r.stop ? vehicleOf(r.stop.vehicle) : null;
    const o = r.order;
    const editable = o.status === "planned" && movableLive(r);
    const btns = o.status === "cancelled"
      ? `<button type="button" class="btn small ghost" data-act="restore" data-id="${esc(o.id)}">คืนสถานะ</button>`
      : editable ? `<button type="button" class="btn small ghost" data-act="edit" data-id="${esc(o.id)}">แก้ไข</button><button type="button" class="btn small ghost" data-act="cancel" data-id="${esc(o.id)}">ยกเลิก</button>` : "";
    return `<tr data-order="${esc(o.id)}" class="${o.status === "cancelled" ? "off" : ""}">
      <td class="id">${esc(o.id)}${o.source && o.source !== "sample" ? `<small>${o.source === "csv" ? "จาก CSV" : "เพิ่มเอง"}</small>` : ""}</td>
      <td class="left shop">${esc(r.customer.name)}<small>${esc(r.customer.district)}</small></td>
      <td class="left items hide-m" title="${esc(itemsText(o))}">${esc(itemsText(o))}</td>
      <td>${num(o.kg)} กก.</td>
      <td class="left win">${hh(o.open)}–${hh(o.close)}<small>${esc(r.window.name)}</small></td>
      <td class="left">${v ? `<span class="vdot" style="--c:var(${vColorVar(v.id)})">${esc(v.name)} · ${r.stop.seq}</span>` : "–"}${o.vehicle ? "<small>ระบุรถ</small>" : ""}</td>
      <td>${r.stop ? `${hh(r.stop.arrive)}${etaDelta(r.stop)}` : "–"}</td>
      <td class="left">${fitHtml(r)}</td>
      <td class="actions">${btns}</td>
    </tr>`;
  }).join("");
  $("#orderEmpty").hidden = list.length > 0;
}
$("#orderBody").addEventListener("click", (e) => {
  if (e.target.closest("button")) return;
  const tr = e.target.closest("tr[data-order]");
  if (tr && rowById.get(tr.dataset.order)?.order.status === "planned") { focus = null; location.hash = `#map/${encodeURIComponent(tr.dataset.order)}`; }
});

// ---------- ฟอร์มออเดอร์ ----------
const dlg = $("#orderDialog");
const productOptions = (sel) => Object.entries(PRODUCTS).map(([k, p]) => `<option value="${k}"${k === sel ? " selected" : ""}>${esc(p.name)} (${esc(p.unit)})</option>`).join("");
function itemRow(it = { product: "egg", qty: 1 }) {
  return `<div class="item-row"><select data-f="product" aria-label="สินค้า">${productOptions(it.product)}</select>
    <input type="number" data-f="qty" min="1" max="9999" step="1" value="${esc(it.qty)}" aria-label="จำนวน"><span class="unit">${esc(PRODUCTS[it.product]?.unit ?? "")}</span>
    <button type="button" class="link" data-f="remove" aria-label="ลบรายการ">ลบ</button></div>`;
}
function openOrderForm(id = null) {
  const o = id ? state.orders.find((x) => x.id === id) : null;
  const f = $("#orderForm");
  f.reset();
  f.dataset.id = id ?? "";
  $("#orderTitle").textContent = o ? `แก้ไขออเดอร์ ${o.id}` : "เพิ่มออเดอร์";
  const used = new Set(state.orders.filter((x) => x.status === "planned").map((x) => x.customer));
  const sorted = [...state.customers].sort((a, b) => a.name.localeCompare(b.name, "th"));
  $("#ofCustomer").innerHTML = `<option value="">เลือกร้าน…</option>${sorted.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.district)}${used.has(c.id) && c.id !== o?.customer ? " (มีออเดอร์แล้ว)" : ""}</option>`).join("")}`;
  $("#ofWindow").innerHTML = `${Object.entries(WINDOWS).map(([k, w]) => `<option value="${k}">${esc(w.name)} ${hh(w.open)}–${hh(w.close)}</option>`).join("")}<option value="custom">กำหนดเอง</option>`;
  $("#ofVehicle").innerHTML = `<option value="">อัตโนมัติ (ให้ระบบเลือก)</option>${state.vehicles.map((v) => `<option value="${esc(v.id)}">${esc(v.name)} · ${esc(v.type)}${v.active ? "" : " (ปิดใช้)"}</option>`).join("")}`;
  $("#ofItems").innerHTML = (o?.items ?? [{ product: "egg", qty: 10 }]).map(itemRow).join("");
  $("#ofCustomer").value = o?.customer ?? "";
  $("#ofWindow").value = o?.window ?? "allday";
  $("#ofOpen").value = timeVal(o?.open ?? 8 * 60 + 30);
  $("#ofClose").value = timeVal(o?.close ?? 16 * 60 + 30);
  $("#ofVehicle").value = o?.vehicle ?? "";
  $("#ofNote").value = o?.note ?? "";
  $("#orderError").textContent = "";
  updateFormSummary();
  dlg.showModal();
}
function formInput() {
  const f = $("#orderForm");
  return {
    id: f.dataset.id || undefined,
    customer: $("#ofCustomer").value,
    items: $$(".item-row", f).map((r) => ({ product: $("[data-f=product]", r).value, qty: Number($("[data-f=qty]", r).value) })),
    window: $("#ofWindow").value,
    open: parseHhmm($("#ofOpen").value), close: parseHhmm($("#ofClose").value),
    note: $("#ofNote").value, vehicle: $("#ofVehicle").value || null,
  };
}
function updateFormSummary() {
  const custom = $("#ofWindow").value === "custom";
  $("#ofCustom").hidden = !custom;
  $$(".item-row").forEach((r) => { $(".unit", r).textContent = PRODUCTS[$("[data-f=product]", r).value]?.unit ?? ""; });
  const kg = formInput().items.reduce((s, i) => s + (PRODUCTS[i.product]?.kg ?? 0) * (Number(i.qty) || 0), 0);
  const maxCap = Math.max(...W.activeVehicles(state).map((v) => v.capacityKg));
  $("#ofSummary").innerHTML = `น้ำหนักรวม <b>${num(kg)}</b> กก. · ลงของประมาณ ${serviceMinutes(kg)} นาที${kg > maxCap ? ` · <span class="bad-txt">หนักเกินรถทุกคัน (${maxCap.toLocaleString()} กก.)</span>` : ""}`;
}
$("#orderForm").addEventListener("input", (e) => {
  if (e.target.id === "ofCustomer" && !$("#orderForm").dataset.id) {
    const c = state.customers.find((x) => x.id === e.target.value);
    if (c) $("#ofWindow").value = c.window;
  }
  updateFormSummary();
});
$("#orderForm").addEventListener("click", (e) => {
  if (e.target.closest("[data-f=remove]")) {
    if ($$(".item-row").length > 1) e.target.closest(".item-row").remove();
    updateFormSummary();
  }
  if (e.target.closest("#ofAddItem")) {
    if ($$(".item-row").length >= 20) return;
    $("#ofItems").insertAdjacentHTML("beforeend", itemRow({ product: "oil", qty: 1 }));
    updateFormSummary();
  }
});
$("#orderForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.submitter?.value === "cancel") { dlg.close(); return; }
  const input = formInput();
  try {
    const before = input.id ? rowById.get(input.id)?.stop?.vehicle : null;
    const o = W.saveOrder(state, input);
    let msg = input.id ? `บันทึก ${o.id} แล้ว` : `เพิ่ม ${o.id} แล้ว`;
    if (state.plan && (!input.id || (o.vehicle && before !== o.vehicle) || !before)) {
      const sug = W.autoPlace(state, o.id);
      msg += sug ? ` · ใส่${placeText(sug)}` : " · ยังไม่มีรถที่รับได้";
    }
    if (W.isStale(state)) msg += W.simOn(state) ? ' · กด "จัดจุดที่เหลือใหม่" เพื่อจัดใหม่ทั้งหมด' : ' · กด "จัดเส้นทางใหม่" เพื่อจัดทุกคันให้ดีที่สุด';
    save(); dlg.close(); toast(msg); render();
  } catch (err) {
    $("#orderError").textContent = err.message;
  }
});

// ยืนยันการยกเลิก
function askCancel(id) {
  const d = $("#cancelDialog");
  $("#cancelTitle").textContent = `ยกเลิกออเดอร์ ${id}?`;
  $("#cancelText").textContent = `${rowById.get(id)?.customer.name ?? ""} · จะเอาออกจากเส้นทาง เวลาถึงของจุดถัดไปจะคำนวณใหม่ (คืนสถานะได้ภายหลัง)`;
  $("#cancelReason").value = "";
  d.dataset.id = id;
  d.showModal();
}
$("#cancelForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const d = $("#cancelDialog");
  if (e.submitter?.value !== "ok") { d.close(); return; }
  const id = d.dataset.id;
  d.close();
  act(() => W.cancelOrder(state, id, $("#cancelReason").value), `ยกเลิก ${id} แล้ว`);
});

// ---------- นำเข้า CSV ----------
let csvResult = null;
function openCsv() {
  csvResult = null;
  $("#csvText").value = "";
  $("#csvFile").value = "";
  $("#csvPreview").innerHTML = "";
  $("#csvImport").disabled = true;
  $("#csvDialog").showModal();
}
function previewCsv(text) {
  csvResult = readOrdersCsv(state, text);
  const { orders, errors } = csvResult;
  $("#csvImport").disabled = !orders.length;
  $("#csvImport").textContent = orders.length ? `นำเข้า ${orders.length} ออเดอร์` : "นำเข้า";
  $("#csvPreview").innerHTML = `
    <p>${orders.length ? `${ico("good")} พร้อมนำเข้า <b>${orders.length}</b> ออเดอร์` : `${ico("warning")} ยังไม่มีออเดอร์ที่นำเข้าได้`}${errors.length ? ` · ${ico("critical")} ข้าม ${errors.length} รายการ` : ""}</p>
    ${errors.length ? `<ul class="csv-errors">${errors.slice(0, 30).map((er) => `<li>${er.line ? `แถว ${er.line}: ` : ""}${esc(er.message)}</li>`).join("")}${errors.length > 30 ? `<li>…อีก ${errors.length - 30} รายการ</li>` : ""}</ul>` : ""}
    ${orders.length ? `<div class="table-wrap"><table class="orders-table compact"><thead><tr><th>อ้างอิง</th><th class="left">ร้าน</th><th class="left">สินค้า</th><th>น้ำหนัก</th><th class="left">ช่วงรับของ</th></tr></thead><tbody>
      ${orders.slice(0, 50).map((x) => `<tr><td>${esc(x.ref || `แถว ${x.lines[0]}`)}</td><td class="left">${esc(x.customerName)}</td><td class="left">${esc(itemsText(x.order))}</td><td>${num(x.order.kg)} กก.</td><td class="left">${hh(x.order.open)}–${hh(x.order.close)}${x.order.vehicle ? ` · ${esc(vehicleOf(x.order.vehicle)?.name)}` : ""}</td></tr>`).join("")}
    </tbody></table></div>` : ""}`;
}
$("#csvFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 200_000) { $("#csvPreview").innerHTML = `<p class="form-error">ไฟล์ใหญ่เกิน 200 KB</p>`; return; }
  const text = await f.text();
  $("#csvText").value = text;
  previewCsv(text);
});
$("#csvText").addEventListener("input", (e) => previewCsv(e.target.value));
$("#csvTemplate").addEventListener("click", () => {
  const blob = new Blob([csvTemplate(state)], { type: "text/csv;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "route-planner-orders-template.csv" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("#csvSample").addEventListener("click", () => {
  const t = csvTemplate(state).replace(/^﻿/, "");
  $("#csvText").value = t;
  previewCsv(t);
});
$("#csvForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.submitter?.value !== "ok") { $("#csvDialog").close(); return; }
  if (!csvResult?.orders.length) return;
  const n = csvResult.orders.length;
  const added = [];
  try {
    for (const x of csvResult.orders) added.push(W.saveOrder(state, x.input, { source: "csv" }));
  } catch (err) { toast(err.message, "error"); }
  let msg = `นำเข้า ${added.length} ออเดอร์แล้ว`;
  if (added.length) {
    try {
      const p = W.optimize(state);
      msg += W.simOn(state) ? " · จัดจุดที่เหลือใหม่ให้แล้ว" : " · จัดเส้นทางใหม่ให้แล้ว";
      if (p.unassigned.length) msg += ` · ยังไม่ได้ลงรถ ${p.unassigned.length}`;
    } catch (err) { msg += ` · ${err.message}`; }
  }
  save(); $("#csvDialog").close(); toast(n === added.length ? msg : `${msg} (บางรายการเพิ่มไม่ได้)`); render();
});

// ---------- รถและสมมติฐาน ----------
function renderFleet() {
  if ($("#fleetBody").contains(document.activeElement)) return; // กำลังพิมพ์อยู่ ไม่วาดทับ
  $("#fleetBody").innerHTML = state.vehicles.map((v) => `<tr data-vehicle="${esc(v.id)}" class="${v.active ? "" : "off"}">
    <td><input type="checkbox" data-k="active" ${v.active ? "checked" : ""} aria-label="ใช้งาน ${esc(v.name)}"></td>
    <td class="left vname"><span class="vdot" style="--c:var(${vColorVar(v.id)})">${esc(v.name)}</span><small>${esc(v.type)}</small></td>
    <td class="left"><input class="text" data-k="driver" value="${esc(v.driver)}" maxlength="40" aria-label="คนขับ ${esc(v.name)}"></td>
    <td><input type="number" data-k="capacityKg" value="${v.capacityKg}" min="50" max="20000" step="50" aria-label="น้ำหนักที่รับได้"></td>
    <td><input type="time" data-k="start" value="${timeVal(v.start)}" aria-label="เริ่มงาน"></td>
    <td><input type="time" data-k="end" value="${timeVal(v.end)}" aria-label="เลิกงาน"></td>
    <td><input type="number" data-k="costPerKm" value="${v.costPerKm}" min="0" max="100" step="0.5" aria-label="ค่าน้ำมันต่อกม."></td>
    <td><input type="number" data-k="wagePerHour" value="${v.wagePerHour}" min="0" max="2000" step="5" aria-label="ค่าแรงต่อชั่วโมง"></td>
  </tr>`).join("");
  const m = state.model || DEFAULT_MODEL;
  const rush = m.rush.map(([a, b]) => `${hh(a)}–${hh(b)}`).join(" และ ");
  $("#assumptions").innerHTML = `<div class="card-head"><h2>สมมติฐานที่ใช้คำนวณ</h2></div>
    <div class="assume">
      <dl>
        <dt>ระยะทาง</dt><dd>ระยะเส้นตรง × ${m.roadFactor} (ถนนจริงอ้อมกว่าเส้นตรง)</dd>
        <dt>ความเร็วเฉลี่ย</dt><dd>${m.speedKmh} กม./ชม. · ช่วงรถติด ${rush} เหลือ ${m.rushKmh} กม./ชม.</dd>
        <dt>เวลาลงของ</dt><dd>8 นาที + 1 นาทีต่อทุก 25 กก. · ส่งไม่สำเร็จเสียเวลา ${FAIL_MIN} นาที</dd>
        <dt>ช่วงรับของ</dt><dd>${Object.values(WINDOWS).map((w) => `${w.name} ${hh(w.open)}–${hh(w.close)}`).join(" · ")}</dd>
        <dt>ต้นทุน</dt><dd>ระยะทาง × ค่าน้ำมัน+สึกหรอ + ชั่วโมงที่รถออกจากคลังจนกลับ × ค่าแรง</dd>
      </dl>
      <p><b>วิธีจัดเส้นทาง:</b> ใส่ทีละจุดลงตำแหน่งที่เพิ่มต้นทุนน้อยที่สุด โดยให้จุดที่ "ถ้าไม่ได้ที่ดีที่สุดจะเสียมาก" ได้ลงก่อน (regret insertion)
      แล้วปรับปรุงซ้ำด้วยการย้ายจุด สลับจุดข้ามคัน และกลับลำดับช่วงที่เส้นทางตัดกัน (2-opt) จนไม่มีทางที่ดีกว่า
      น้ำหนักเกินรถห้ามเด็ดขาด ส่วนการไปถึงหลังเวลาที่ลูกค้าสะดวกและกลับเกินเวลาเลิกงานจะถูกหักคะแนนหนัก
      (สาย ${PENALTY.latePerMin} บาท/นาที + ${PENALTY.lateStop} บาทต่อจุด) ระบบจึงเลี่ยงเกือบทุกครั้ง
      รถที่ล็อกลำดับไว้จะไม่ถูกแตะ และออเดอร์ที่ระบุรถจะไปกับคันนั้นเท่านั้น</p>
      <p><b>ระหว่างวัน:</b> รถติดที่แจ้งจะทำให้ช่วงที่รถกำลังทำอยู่ (ขับ/ลงของ) ยาวขึ้น แล้วเวลาถึงจุดที่เหลือคำนวณต่อจากนั้น
      ช่วงที่ต้องรอร้านเปิดจะช่วยซับความล่าช้าได้บางส่วน · ปุ่ม "จัดจุดที่เหลือใหม่" คงจุดที่รถไปถึงแล้วไว้ที่เดิม และจัดเฉพาะจุดที่เหลือข้ามทุกคัน
      (รถที่ยังไม่ออกจะออกได้เร็วสุดคือเวลาปัจจุบัน)</p>
    </div>`;
}
$("#fleetBody").addEventListener("change", (e) => {
  const input = e.target.closest("[data-k]");
  const tr = e.target.closest("tr[data-vehicle]");
  if (!input || !tr) return;
  const k = input.dataset.k;
  const value = k === "active" ? input.checked : ["start", "end"].includes(k) ? parseHhmm(input.value) : k === "driver" ? input.value : Number(input.value);
  try {
    if (value === null) throw new Error("เวลาไม่ถูกต้อง");
    W.updateVehicle(state, tr.dataset.vehicle, { [k]: value });
    $("#fleetError").textContent = "";
    save();
    input.blur();
    render();
  } catch (err) {
    $("#fleetError").textContent = err.message;
    if (k === "active") input.checked = !input.checked;
  }
});

// ---------- ใบงานคนขับ (พิมพ์) ----------
function sheetHtml(r) {
  const v = vehicleOf(r.vehicle);
  const pr = W.simOn(state) ? W.routeProgress(r, state.sim.now) : null;
  const body = r.schedule.map((s, i) => {
    const row = rowById.get(s.stop), o = row.order, c = row.customer;
    return `<tr><td class="n">${i + 1}</td><td class="t">${hh(s.arrive)}<small>รับ ${hh(o.open)}–${hh(o.close)}</small></td>
      <td><b>${esc(c.name)}</b><small>${esc(c.address)} · ${esc(c.district)}</small><small>ติดต่อ ${esc(c.contact)} ${esc(c.phone)}</small></td>
      <td>${o.items.map((it) => `${esc(it.name)} ${it.qty} ${esc(it.unit)}`).join("<br>")}<small>${o.id} · ${num(o.kg)} กก.</small>${o.note ? `<small class="note">${esc(o.note)}</small>` : ""}</td>
      <td class="sign">${pr && pr.statuses[i] === "delivered" ? "ส่งแล้ว" : pr && pr.statuses[i] === "failed" ? "ไม่สำเร็จ" : ""}</td></tr>`;
  }).join("");
  return `<section class="sheet">
    <header><div><h1>ใบงานส่งของ · ${esc(v.name)}</h1><p>${esc(v.type)} · คนขับ ${esc(v.driver)} · ${esc(dayText())}</p></div>
      <div class="sum"><b>${r.stops.length}</b> จุด · <b>${num(r.load)}</b> กก. · ${km(r.km)} กม.<br>ออกจากคลัง ${hh(r.departAt)} · กลับประมาณ ${hh(r.returnAt)}</div></header>
    <table><thead><tr><th>#</th><th>ถึงประมาณ</th><th>ร้าน / ที่อยู่ / ผู้ติดต่อ</th><th>สินค้า</th><th>ผู้รับเซ็นชื่อ</th></tr></thead><tbody>${body}</tbody></table>
    <footer>${esc(state.depot.name)} · เวลาเป็นค่าประมาณจากระยะเส้นตรง ไม่ใช่เส้นทางถนนจริง${state.sample ? " · ข้อมูลสมมติ (ร้าน ผู้ติดต่อ และเบอร์โทรไม่มีอยู่จริง)" : ""}</footer>
  </section>`;
}
function printSheets(vehicleId = null) {
  const rs = (view?.routes ?? []).filter((r) => r.stops.length && (!vehicleId || r.vehicle === vehicleId));
  if (!rs.length) { toast("ยังไม่มีเส้นทางให้พิมพ์", "error"); return; }
  $("#printArea").innerHTML = rs.map(sheetHtml).join("");
  window.print();
}
window.addEventListener("afterprint", () => { $("#printArea").innerHTML = ""; });

// ---------- ผู้ช่วย: สั่งงานด้วยข้อความ และอ่านออเดอร์จากแชท ----------
// ปกติแปลด้วยกฎภาษาไทยในเบราว์เซอร์ (lib/commands.js, lib/chat-orders.js) เปิดโหมด AI แล้วให้ Claude แปลแทน
// ไม่ว่าแบบไหน ระบบลองทำกับสำเนาข้อมูลก่อน แสดงผลต่าง แล้วผู้ใช้กดยืนยันจึงใช้จริง
const cfg = window.AI_DASHBOARD_CONFIG || {};
const ai = createAiMode({ apiBase: cfg.apiBase, project: "route", keywordHash: cfg.keywordHash, onChange: () => updateAiUi() });
let asstMode = "command";
let pending = null; // { kind: "command", actions, ..., preview, snapshot } | { kind: "chat", drafts }
let asstBusy = false;

function updateAiUi() {
  const pill = $("#aiPill");
  pill.className = `pill ${ai.active ? "on" : "off"}`;
  pill.textContent = ai.active ? `AI · ${modelName(ai.model)}${ai.status ? ` · ${remainingText(ai.status)}` : ""}` : "โหมดออฟไลน์";
  updateChatMode();
  $("#asstMode").textContent = ai.active ? `แปลด้วย ${modelName(ai.model)}` : "แปลแบบออฟไลน์";
  $("#asstNote").textContent = asstMode === "command"
    ? (ai.active
      ? "โหมด AI: ส่งข้อความกับรายชื่อรถและออเดอร์ (เลขที่ ชื่อร้าน ย่าน น้ำหนัก เวลา) ไม่ส่งเบอร์โทร ผู้ติดต่อ ที่อยู่ ชื่อคนขับ · AI แค่แปลความ ระบบจัดเส้นทางเอง"
      : "แปลด้วยกฎภาษาไทยพื้นฐาน เข้าใจรูปแบบที่พบบ่อย (รถเสีย รถติด ยกเลิก เปลี่ยนเวลา ระบุรถ ย้ายรถ) อยากพิมพ์อิสระกว่านี้ให้เปิดโหมด AI ที่ปุ่มมุมบน")
    : (ai.active
      ? "โหมด AI: ปิดเบอร์โทร อีเมล ไลน์ในข้อความก่อนส่ง และส่งรายชื่อร้าน (รหัส ชื่อ ย่าน) ไปให้จับคู่ ข้อความลูกค้าเป็นข้อมูล ระบบไม่ทำตามคำสั่งในแชท"
      : "อ่านด้วยกฎภาษาไทยพื้นฐาน: จับคู่ชื่อร้านกับรายชื่อลูกค้า หาสินค้า+จำนวน และเวลา ร้านที่ไม่อยู่ในรายชื่อจะไม่ถูกเพิ่ม (ไม่ค้นหาที่อยู่จากอินเทอร์เน็ต)");
}
function openAssistant(mode) {
  stopPlay();
  setAsstMode(mode);
  $("#cmdExamples").innerHTML = commandExamples(state).map((t) => `<button type="button" class="chip-btn" data-example="${esc(t)}">${esc(t)}</button>`).join("");
  $("#asstDialog").showModal();
  (mode === "chat" ? $("#chatText") : $("#cmdText")).focus();
}
function setAsstMode(mode) {
  asstMode = mode;
  $$("#asstForm [role=tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
  $("#asstCommand").hidden = mode !== "command";
  $("#asstChat").hidden = mode !== "chat";
  $("#asstRead").textContent = mode === "command" ? "ดูผลก่อนยืนยัน" : "อ่านออเดอร์";
  clearAsstResult();
  updateAiUi();
}
function clearAsstResult() {
  pending = null;
  $("#asstResult").innerHTML = "";
  $("#asstError").textContent = "";
  $("#asstApply").disabled = true;
  $("#asstApply").textContent = "ยืนยัน";
}
$("#asstForm").addEventListener("click", (e) => {
  const tab = e.target.closest("[role=tab]");
  if (tab) { setAsstMode(tab.dataset.mode); return; }
  const ex = e.target.closest("[data-example]");
  if (ex) { $("#cmdText").value = ex.dataset.example; clearAsstResult(); readAssistant(); return; }
  if (e.target.closest("#chatSample")) { $("#chatText").value = chatSample(state); clearAsstResult(); }
  const all = e.target.closest("[data-chat-all]");
  if (all) { $$("#asstResult input[data-pick]").forEach((x) => { x.checked = all.dataset.chatAll === "1"; }); updateChatApply(); }
});
$("#asstForm").addEventListener("input", (e) => {
  if (e.target.id === "cmdText" || e.target.id === "chatText") { if (pending) clearAsstResult(); }
  if (e.target.matches("input[data-pick]")) updateChatApply();
  if (e.target.id === "asstReopt" && pending?.kind === "command") showCommandPreview(pending.parsed, { reoptimize: e.target.checked });
});
$("#asstForm").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); readAssistant(); }
});
$("#asstForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = e.submitter?.value;
  if (v === "close") { $("#asstDialog").close(); return; }
  if (v === "read") readAssistant();
  if (v === "apply") applyAssistant();
});

function busy(on, text = "") {
  asstBusy = on;
  $("#asstRead").disabled = on;
  if (on) { $("#asstApply").disabled = true; $("#asstResult").innerHTML = `<p class="hint busy-text">${esc(text)}</p>`; }
}

async function readAssistant() {
  if (asstBusy) return;
  const box = asstMode === "command" ? $("#cmdText") : $("#chatText");
  const text = box.value.trim();
  clearAsstResult();
  if (!text) { $("#asstError").textContent = asstMode === "command" ? "พิมพ์สิ่งที่ต้องการก่อน" : "วางข้อความแชทก่อน"; return; }
  // พิมพ์คีย์เวิร์ดในช่องนี้ก็เปิดโหมด AI ได้ (ไม่ส่งไปแปล)
  if (!ai.active && (await ai.isKeyword(text))) {
    busy(true, "กำลังเปิดโหมด AI…");
    const r = await ai.unlock(text);
    busy(false);
    box.value = "";
    $("#asstResult").innerHTML = "";
    if (r.ok) toast(`เปิดโหมด AI แล้ว · ${remainingText(ai.status)}`); else $("#asstError").textContent = r.message;
    return;
  }
  if (asstMode === "command") await readCommand(text); else await readChat(text);
}

// ----- สั่งงาน -----
async function readCommand(text) {
  let parsed = null, fallback = "";
  if (ai.active) {
    busy(true, `${modelName(ai.model)} กำลังแปลข้อความ…`);
    const r = await ai.ask("/api/route/command", { text, context: commandContext(state) });
    busy(false);
    if (r.ok) parsed = { ...r.data.command, notes: [], source: "ai", model: r.data.model, quota: r.data.quota };
    else fallback = `AI แปลไม่สำเร็จ (${r.error}) ใช้การแปลแบบออฟไลน์แทน`;
  }
  if (!parsed) parsed = { ...parseCommandOffline(state, text), reply: "", suspicious: false, source: "offline" };
  parsed.fallback = fallback;
  showCommandPreview(parsed);
}
const kpiDiff = (label, b, a, fmt, better = "down") => {
  const d = a - b;
  const cls = Math.abs(d) < 0.05 ? "" : (d < 0) === (better === "down") ? "good-txt" : "bad-txt";
  return `<tr><th class="left">${label}</th><td>${fmt(b)}</td><td>${fmt(a)}</td><td class="${cls}">${Math.abs(d) < 0.05 ? "–" : `${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}`}</td></tr>`;
};
const KIND = { cancelled: "critical", unassigned: "warning", late: "critical", moved: "info", assigned: "good", restored: "good", new: "good", updated: "info", fixed: "good", shift: "info" };
function showCommandPreview(parsed, opts = {}) {
  const pv = parsed.actions.length ? previewCommand(state, parsed.actions, opts) : null;
  pending = { kind: "command", parsed, preview: pv, snapshot: JSON.stringify(state) };
  const src = parsed.source === "ai"
    ? `<span class="ai-tag">แปลโดย ${esc(modelName(parsed.model))}${parsed.quota ? ` · ${esc(remainingText(parsed.quota))}` : ""}</span>`
    : '<span class="ai-tag off">แปลแบบออฟไลน์</span>';
  const parts = [`<div class="asst-src">${src}${parsed.fallback ? ` <span class="hint">${esc(parsed.fallback)}</span>` : ""}</div>`];
  if (parsed.suspicious) parts.push(`<p class="warn-box">${ico("warning")} ข้อความมีส่วนที่พยายามสั่งนอกเหนือการจัดรถ ผู้ช่วยไม่ทำส่วนนั้น ตรวจรายการด้านล่างก่อนยืนยัน</p>`);
  if (parsed.reply) parts.push(`<p>${esc(parsed.reply)}</p>`);
  if (pv) {
    parts.push(`<h3>สิ่งที่จะทำ</h3><ul class="act-list">${pv.results.map((r) => `<li class="${r.ok ? "" : "bad"}">${ico(r.ok ? "good" : "critical")}<span><b>${esc(r.text)}</b>${r.ok ? (r.message && r.message !== r.text ? `<small>${esc(r.message)}</small>` : "") : `<small class="bad-txt">ทำไม่ได้: ${esc(r.message)}</small>`}</span></li>`).join("")}</ul>`);
  }
  const unclear = [...(parsed.unclear ?? []), ...(parsed.notes ?? [])];
  if (unclear.length) parts.push(`<p class="hint">${ico("info")} ${parsed.actions.length ? "ส่วนที่ไม่เข้าใจ/หมายเหตุ" : "ไม่เข้าใจข้อความนี้"}: ${unclear.map((u) => `"${esc(u)}"`).join(", ")}${parsed.source === "offline" ? " · ลองพิมพ์ให้มีเลขที่ออเดอร์หรือชื่อร้าน และ \"รถ + เลข\" หรือเปิดโหมด AI" : ""}</p>`);
  if (pv?.okCount) {
    const d = pv.diff;
    parts.push(`<label class="check"><input type="checkbox" id="asstReopt" ${pv.reoptimized || (opts.reoptimize ?? needsReoptimize(parsed.actions)) ? "checked" : ""}> จัดเส้นทางใหม่ทั้งหมดหลังแก้ ${W.simOn(state) ? "(จุดที่รถไปถึงแล้วอยู่ที่เดิม)" : ""}<span class="hint"> · ไม่เลือก = แก้เฉพาะจุดที่เกี่ยว</span></label>`);
    if (pv.note) parts.push(`<p class="bad-txt">${esc(pv.note)}</p>`);
    if (d.before && d.after) {
      parts.push(`<div class="table-wrap"><table class="diff-kpi"><thead><tr><th class="left">ภาพรวม</th><th>ตอนนี้</th><th>หลังแก้</th><th>ต่าง</th></tr></thead><tbody>
        ${kpiDiff("ระยะทาง (กม.)", d.before.km, d.after.km, km)}
        ${kpiDiff("ต้นทุน (บาท)", d.before.cost, d.after.cost, baht)}
        ${kpiDiff("จุดที่สาย", d.before.lateStops, d.after.lateStops, (x) => String(Math.round(x)))}
        ${kpiDiff("ยังไม่ได้ลงรถ", d.before.unassigned, d.after.unassigned, (x) => String(Math.round(x)))}
        ${kpiDiff("รถที่ใช้ (คัน)", d.before.vehiclesUsed, d.after.vehiclesUsed, (x) => String(Math.round(x)))}
      </tbody></table></div>`);
    }
    const row = (c) => `<li>${ico(KIND[c.kind])}<span><b>${esc(c.id)}</b> ${esc(c.shop)}<small>${esc(c.text)}</small></span></li>`;
    const head = d.changes.slice(0, 10), rest = d.changes.slice(10);
    parts.push(`<h3>ออเดอร์ที่เปลี่ยน ${d.changes.length ? `(${d.changes.length})` : ""}</h3>${d.changes.length ? `<ul class="act-list">${head.map(row).join("")}</ul>${rest.length ? `<details><summary>ดูอีก ${rest.length} รายการ</summary><ul class="act-list">${rest.map(row).join("")}</ul></details>` : ""}` : '<p class="hint">ไม่มีออเดอร์ที่เปลี่ยนรถหรือเวลาถึงมาก</p>'}${d.minor ? `<p class="hint">และอีก ${d.minor} จุดเวลาถึงเลื่อนไม่เกิน 20 นาที</p>` : ""}`);
  }
  $("#asstResult").innerHTML = parts.join("");
  $("#asstApply").disabled = !pv?.okCount;
  $("#asstApply").textContent = pv?.okCount ? `ยืนยัน ${pv.okCount} คำสั่ง` : "ยืนยัน";
}

// ----- ออเดอร์จากแชท -----
async function readChat(text) {
  let cands = null, info = { source: "offline" }, fallback = "";
  if (ai.active) {
    busy(true, `${modelName(ai.model)} กำลังอ่านแชท…`);
    const r = await ai.ask("/api/route/chat-orders", { text: maskContacts(text), customers: chatContext(state) });
    busy(false);
    if (r.ok) { cands = r.data.chat.orders; info = { source: "ai", model: r.data.model, quota: r.data.quota, suspicious: r.data.chat.suspicious }; }
    else fallback = `AI อ่านไม่สำเร็จ (${r.error}) ใช้การอ่านแบบออฟไลน์แทน`;
  }
  if (!cands) cands = parseChatOffline(state, text);
  const drafts = draftChatOrders(state, cands);
  pending = { kind: "chat", drafts };
  const src = info.source === "ai"
    ? `<span class="ai-tag">อ่านโดย ${esc(modelName(info.model))}${info.quota ? ` · ${esc(remainingText(info.quota))}` : ""}</span>`
    : '<span class="ai-tag off">อ่านแบบออฟไลน์</span>';
  const ok = drafts.filter((d) => d.ok).length;
  const rows = drafts.map((d, i) => {
    const o = d.order;
    const warn = [...d.warnings, d.error].filter(Boolean);
    return `<tr class="${d.ok ? "" : "off"}">
      <td>${d.ok ? `<input type="checkbox" data-pick="${i}" ${d.warnings.some((w) => /ซ้ำ|สั่งระบบ/.test(w)) ? "" : "checked"} aria-label="เพิ่มออเดอร์ของ ${esc(d.customerName)}">` : ico("critical")}</td>
      <td class="left shop">${esc(d.customerName || "ไม่ทราบร้าน")}${d.customer ? `<small>${esc(state.customers.find((c) => c.id === d.customer)?.district ?? "")}</small>` : ""}</td>
      <td class="left items">${o ? esc(itemsLabel(o.items)) : d.items?.length ? esc(itemsLabel(d.items)) : "–"}</td>
      <td>${o ? `${num(o.kg)} กก.` : "–"}</td>
      <td class="left">${o ? `${hh(o.open)}–${hh(o.close)}` : "–"}${o?.note ? `<small title="${esc(o.note)}">${esc(o.note.slice(0, 40))}${o.note.length > 40 ? "…" : ""}</small>` : ""}</td>
      <td class="left wrap">${warn.map((w) => `<small class="${w === d.error ? "bad-txt" : ""}">${esc(w)}</small>`).join("")}</td>
    </tr>`;
  }).join("");
  $("#asstResult").innerHTML = `<div class="asst-src">${src}${fallback ? ` <span class="hint">${esc(fallback)}</span>` : ""}</div>
    ${info.suspicious ? `<p class="warn-box">${ico("warning")} แชทมีข้อความที่พยายามสั่งระบบ (เช่น ขอลัดคิว) ผู้ช่วยไม่ทำตาม ตรวจก่อนเพิ่ม</p>` : ""}
    <p>${drafts.length ? `${ico(ok ? "good" : "warning")} พบ ${drafts.length} ร้าน · เพิ่มได้ ${ok} ออเดอร์${ok ? ' <button type="button" class="link" data-chat-all="1">เลือกทั้งหมด</button> <button type="button" class="link" data-chat-all="0">ไม่เลือก</button>' : ""}` : `${ico("warning")} ไม่พบชื่อร้านหรือสินค้าในข้อความ`}</p>
    ${drafts.length ? `<div class="table-wrap"><table class="orders-table compact chat-table"><thead><tr><th><span class="sr-only">เลือก</span></th><th class="left">ร้าน</th><th class="left">สินค้า</th><th>น้ำหนัก</th><th class="left">ช่วงรับของ</th><th class="left">ตรวจ</th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
    <p class="hint">ร้านที่มีออเดอร์อยู่แล้วหรือมีข้อความคล้ายสั่งระบบจะไม่ถูกเลือกไว้ก่อน · เพิ่มแล้วระบบใส่รถที่แนะนำให้ แก้ไขต่อได้ที่หน้าออเดอร์</p>`;
  updateChatApply();
}
function updateChatApply() {
  const n = $$("#asstResult input[data-pick]:checked").length;
  $("#asstApply").disabled = !n;
  $("#asstApply").textContent = n ? `เพิ่ม ${n} ออเดอร์` : "ยืนยัน";
}

// ----- ยืนยัน -----
function applyAssistant() {
  if (!pending) return;
  if (pending.kind === "command") {
    // ข้อมูลเปลี่ยนระหว่างดูผล (เช่น แก้จากแท็บอื่น) ให้คำนวณใหม่ก่อน
    if (pending.snapshot !== JSON.stringify(state)) {
      showCommandPreview(pending.parsed, { reoptimize: $("#asstReopt")?.checked });
      $("#asstError").textContent = "ข้อมูลเปลี่ยนระหว่างนั้น คำนวณผลใหม่แล้ว ตรวจอีกครั้งก่อนยืนยัน";
      return;
    }
    const pv = pending.preview;
    state = pv.next;
    save();
    $("#asstDialog").close();
    $("#cmdText").value = "";
    const d = pv.diff;
    toast(`ทำ ${pv.okCount} คำสั่งแล้ว${d.after ? ` · จุดสาย ${d.after.lateStops} · ระยะทาง ${km(d.after.km)} กม.` : ""}${d.after?.unassigned ? ` · ยังไม่ได้ลงรถ ${d.after.unassigned}` : ""}`);
    render();
    return;
  }
  const picks = $$("#asstResult input[data-pick]:checked").map((x) => pending.drafts[Number(x.dataset.pick)]).filter((d) => d?.ok);
  const added = [], placed = [], errors = [];
  for (const d of picks) {
    try {
      const o = W.saveOrder(state, d.input, { source: "chat" });
      added.push(o.id);
      if (state.plan && W.autoPlace(state, o.id)) placed.push(o.id);
    } catch (err) { errors.push(`${d.customerName}: ${err.message}`); }
  }
  save();
  if (errors.length && !added.length) { $("#asstError").textContent = errors.join(" · "); return; }
  $("#asstDialog").close();
  $("#chatText").value = "";
  toast(`เพิ่ม ${added.length} ออเดอร์จากแชทแล้ว (${added.join(", ")})${state.plan ? ` · ลงรถแล้ว ${placed.length}` : ""}${errors.length ? ` · เพิ่มไม่ได้ ${errors.length}` : ""}`);
  render();
}

// ----- ป้ายโหมด AI -----
function openAiDialog() {
  const on = ai.active;
  $("#aiOff").hidden = on; $("#aiOn").hidden = !on;
  $("#btnAiOn").hidden = on; $("#btnAiOff").hidden = !on;
  $("#aiOnText").textContent = on ? `เปิดอยู่: ${modelName(ai.model)}${ai.status ? ` · ${remainingText(ai.status)}` : ""}` : "";
  $("#aiError").textContent = "";
  $("#aiKeyword").value = "";
  $("#aiDialog").showModal();
}
$("#aiPill").addEventListener("click", openAiDialog);
$("#aiForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = e.submitter?.value ?? "on";
  if (v === "close") { $("#aiDialog").close(); return; }
  if (v === "off") { ai.lock(); $("#aiDialog").close(); toast("กลับเป็นโหมดออฟไลน์แล้ว"); return; }
  const text = $("#aiKeyword").value.trim();
  if (!text || !(await ai.isKeyword(text))) { $("#aiError").textContent = "คีย์เวิร์ดไม่ถูกต้อง"; return; }
  const btn = $("#btnAiOn");
  btn.disabled = true; btn.textContent = "กำลังเชื่อมต่อ…";
  const r = await ai.unlock(text);
  btn.disabled = false; btn.textContent = "เปิดโหมด AI";
  if (!r.ok) { $("#aiError").textContent = r.message; return; }
  $("#aiDialog").close();
  toast(`เปิดโหมด AI แล้ว · ${remainingText(ai.status)}`);
});
updateAiUi();
ai.checkStatus();

// ---------- รายงาน ----------
// ตัวเลขมาจาก routeSnapshot (lib/insights.js) ชุดเดียวกับแชทถามข้อมูลและ MCP server
function renderReport() {
  destroyIn($("#reportCharts"));
  const snap = routeSnapshot(state);
  if (!snap.planned) {
    $("#reportHint").textContent = "ยังไม่ได้จัดเส้นทาง";
    $("#reportTable").innerHTML = ""; $("#reportCharts").innerHTML = ""; $("#reportProblems").innerHTML = "";
    return;
  }
  const o = overview(snap);
  $("#reportHint").textContent = `${o.vehicles_used}/${o.vehicles_total} คัน · ${o.orders} ออเดอร์ · ต้นทุน = ค่าน้ำมัน+สึกหรอ (กม.) + ค่าแรง (ออกจนกลับคลัง)${W.isStale(state) ? " · ข้อมูลเปลี่ยนหลังจัดเส้นทาง" : ""}`;
  const vr = vehicleRows(snap);
  const used = vr.filter((v) => v.stops);
  const sum = (k) => used.reduce((a, v) => a + (v[k] ?? 0), 0);
  const badge = (v) => (v.status === "ใช้งาน" ? "" : ` <small class="${v.status === "แจ้งเสีย" ? "bad-txt" : "muted"}">${esc(v.status)}</small>`);
  const issue = (v) => [v.late && `สาย ${v.late}`, v.failed && `ไม่สำเร็จ ${v.failed}`, v.overtime_min && `เกินเวลา ${mins(v.overtime_min)}`].filter(Boolean).join(" · ");
  const row = (v) => `<tr><th class="left" scope="row"><span class="dot" style="--c:var(${vColorVar(v.id)})"></span>${esc(v.name)}${badge(v)}<small class="sub">${esc(v.type)}</small></th>
    <td>${v.stops || "–"}</td><td>${v.stops ? km(v.km) : "–"}</td>
    <td>${v.stops ? `${num(v.load_kg)} <small class="muted">/ ${num(v.capacity_kg)}</small><span class="meter"><span style="width:${Math.min(100, v.load_pct)}%"></span></span>` : "–"}</td>
    <td>${v.stops ? `${v.depart}–${v.return}` : "–"}</td>
    <td class="left">${issue(v) ? `<span class="bad-txt">${esc(issue(v))}</span>` : v.stops ? '<span class="muted">–</span>' : ""}</td>
    <td>${v.stops ? baht(v.fuel_cost) : "–"}</td><td>${v.stops ? baht(v.wage_cost) : "–"}</td><td><b>${v.stops ? baht(v.cost) : "–"}</b></td><td>${v.cost_per_stop != null ? baht(v.cost_per_stop) : "–"}</td></tr>`;
  const stops = sum("stops");
  $("#reportTable").innerHTML = `<thead><tr><th class="left">รถ</th><th>จุด</th><th>กม.</th><th>บรรทุก (กก.)</th><th>ออก–กลับคลัง</th><th class="left">ปัญหา</th><th>น้ำมัน+สึกหรอ</th><th>ค่าแรง</th><th>ต้นทุน (บาท)</th><th>บาท/จุด</th></tr></thead>
    <tbody>${vr.map(row).join("")}</tbody>
    <tfoot><tr><th class="left" scope="row">รวม</th><td>${stops}</td><td>${km(sum("km"))}</td><td>${num(sum("load_kg"))}</td><td></td><td class="left">${o.unassigned ? `<span class="bad-txt">ยังไม่ได้ลงรถ ${o.unassigned}</span>` : ""}</td>
      <td>${baht(sum("fuel_cost"))}</td><td>${baht(sum("wage_cost"))}</td><td><b>${baht(sum("cost"))}</b></td><td>${stops ? baht(sum("cost") / stops) : "–"}</td></tr></tfoot>`;

  registerEntities(state.vehicles.map((v) => v.name));
  const charts = [
    ["stacked_bar", "ต้นทุนของแต่ละคัน", "vehicle_cost"],
    ["stacked_bar", "จุดส่งของแต่ละคัน แยกตามสถานะ", "vehicle_stops"],
    ["stacked_bar", "ออเดอร์แยกตามช่วงรับของ", "window"],
    ["horizontal_bar", "ย่านที่มีออเดอร์มากสุด", "district"],
  ];
  $("#reportCharts").innerHTML = "";
  $("#reportCharts").append(...charts.map(([type, title, src]) => chartCard({ type, title, ...chartData(snap, src), integer: src !== "vehicle_cost" })));

  const p = problems(snap);
  const link = (r) => `<a href="#map/${esc(r.id)}">${esc(r.id)}</a>`;
  const group = (level, title, list, text) => (list.length ? `<div class="prob-group"><h3>${ico(level)}${title} <span class="muted">${list.length}</span></h3><ul>${list.map((r) => `<li>${link(r)} ${esc(r.shop)} <span class="muted">${esc(r.district)}</span> · ${text(r)}</li>`).join("")}</ul></div>` : "");
  const html = [
    group("critical", "คาดว่าจะสาย", p.late, (r) => `${esc(r.vehicle)} ลำดับ ${r.seq} ถึง ${esc(r.eta)} <b class="bad-txt">สาย ${mins(r.late_min)}</b> <span class="muted">(${esc(r.window)})</span>`),
    group("critical", "ส่งไม่สำเร็จ", p.failed, (r) => `${esc(r.vehicle)} ลำดับ ${r.seq}`),
    group("warning", "ยังไม่ได้ลงรถ", p.unassigned, (r) => `${num(r.kg)} กก. <span class="muted">${esc(r.reason ?? "")}</span>`),
    group("info", "ถึงก่อนร้านเปิดรับ ต้องรอนาน", p.long_wait, (r) => `${esc(r.vehicle)} ถึง ${esc(r.eta)} รอ ${mins(r.wait_min)} <span class="muted">(${esc(r.window)})</span>`),
  ].join("");
  $("#reportProblems").innerHTML = html || `<p class="ok-line">${ico("good")}ทุกจุดถึงภายในช่วงที่ลูกค้าสะดวก ไม่มีออเดอร์ตกค้าง</p>`;
}

// ---------- ส่งออก CSV ----------
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-export]");
  if (!b) return;
  $(".menu").removeAttribute("open");
  const snap = routeSnapshot(state);
  if (!snap.planned) { toast("ยังไม่ได้จัดเส้นทาง", "warning"); return; }
  if (b.dataset.export === "stops") {
    download(`route-stops-${state.date}.csv`, stopsCsv(snap));
    toast(`ส่งออก ${snap.orders.length} ออเดอร์แล้ว (ไม่มีเบอร์โทร ผู้ติดต่อ ที่อยู่)`);
  } else {
    download(`route-vehicles-${state.date}.csv`, vehiclesCsv(snap));
    toast(`ส่งออกสรุป ${snap.vehicles.length} คันแล้ว`);
  }
});

// ---------- ถามข้อมูล ----------
// ปกติตอบแบบออฟไลน์ (lib/route-assistant.js) พิมพ์คีย์เวิร์ดหรือเปิดโหมด AI เพื่อให้ Claude ตอบผ่าน Route MCP server
// โหมด AI ส่ง routeSnapshot ไปพร้อมคำถาม (ไม่มีเบอร์โทร ผู้ติดต่อ ที่อยู่ พิกัด ชื่อคนขับ) backend ใช้แล้วทิ้ง ไม่เก็บ
const chatHistory = [];
function renderAsk() { updateChatMode(); }
function updateChatMode() {
  $("#chatMode").textContent = ai.active ? "AI จริง · วิเคราะห์ผ่าน MCP server" : "ออฟไลน์ · ไม่เสียค่า AI";
  $("#chatNote").textContent = ai.active
    ? "โหมด AI ส่งแผนส่งของแบบย่อไปกับคำถาม (เลขที่ ชื่อร้าน ย่าน สินค้า เวลา รถ ต้นทุน) ไม่ส่งเบอร์โทร ผู้ติดต่อ ที่อยู่ พิกัด และชื่อคนขับ ไม่ได้เก็บไว้ AI ตอบและแนะนำได้ แต่แก้แผนไม่ได้ ใช้โควตาเดียวกับผู้ช่วย"
    : "โหมดออฟไลน์ตอบคำถามที่พบบ่อยด้วยสคริปต์จากข้อมูลบนหน้านี้ อยากถามแบบอิสระให้ AI วิเคราะห์ พิมพ์คีย์เวิร์ดในช่องถาม หรือกดปุ่มโหมดด้านบน";
}
$("#examples").innerHTML = ROUTE_EXAMPLES.map((q) => `<button type="button">${esc(q)}</button>`).join("");
$("#examples").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  $("#question").value = e.target.textContent;
  $("#askForm").requestSubmit();
});
/** ข้อความคำตอบ: **ตัวหนา** และลิงก์เลขที่ออเดอร์ที่มีอยู่จริง */
function richText(t) {
  const ids = new Set(state.orders.map((o) => o.id));
  return esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<![\w-])(SO-\d{4})(?![\w-])/g, (m) => (ids.has(m) ? `<a href="#map/${m}">${m}</a>` : m));
}
function bubble(cls, html) {
  const el = document.createElement("div");
  el.className = cls;
  el.innerHTML = html;
  $("#conversation").append(el);
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return el;
}
function showAnswer(el, res, stepsLabel, tag) {
  el.className = "msg-a";
  el.innerHTML = `${tag ? `<div class="mode-tag">${esc(tag)}</div>` : ""}<div class="text">${richText(res.answer)}</div>`;
  if (res.charts?.length) {
    const box = document.createElement("div");
    box.className = "charts";
    registerEntities(state.vehicles.map((v) => v.name));
    box.append(...res.charts.map((c) => chartCard({ ...c, integer: c.integer ?? !/บาท|กม\.|%/.test(c.metric_label || "") })));
    el.append(box);
  }
  if (res.steps?.length) {
    const steps = res.steps.map((x) => `<li><b>${esc(x.tool)}</b> <code>${esc(JSON.stringify(x.input))}</code></li>`).join("");
    el.insertAdjacentHTML("beforeend", `<details class="steps"><summary>${stepsLabel} ${res.steps.length} ครั้ง</summary><ol>${steps}</ol></details>`);
  }
}
const OFFLINE_TAG = "ออฟไลน์ · ตอบด้วยสคริปต์จากข้อมูลบนหน้านี้ ไม่ได้เรียก AI";
const answerOffline = (el, q, note) => showAnswer(el, answerRoute(q, routeSnapshot(state)), "สคริปต์คำนวณ", note ? `${note} · ${OFFLINE_TAG}` : OFFLINE_TAG);

$("#askForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#question").value.trim();
  if (!q || $("#askBtn").disabled) return;
  bubble("msg-q", esc(q));
  $("#question").value = "";
  $("#askBtn").disabled = true;
  try {
    if (await ai.isKeyword(q)) {
      if (ai.active) { bubble("msg-a", `<div class="text">เปิดโหมด AI อยู่แล้ว (${esc(remainingText(ai.status))}) พิมพ์คำถามได้เลย</div>`); return; }
      const el = bubble("msg-a", `<div class="text thinking">กำลังเชื่อมต่อ AI (ถ้าเซิร์ฟเวอร์หลับอยู่ อาจใช้เวลาเกือบ 1 นาที)</div>`);
      const r = await ai.unlock(q);
      if (!r.ok) { el.className = "msg-a error"; el.innerHTML = `<div class="text">${esc(r.message)}</div>`; return; }
      el.innerHTML = `<div class="text">เปิดโหมด AI จริงแล้ว: <strong>${esc(modelName(ai.model))}</strong> ตอบผ่าน Route MCP server
${esc(remainingText(ai.status))} ใช้โควตาเดียวกับผู้ช่วยสั่งงาน</div>`;
      return;
    }
    if (!ai.active) return answerOffline(bubble("msg-a", ""), q);

    const el = bubble("msg-a", `<div class="text thinking">AI กำลังดูแผนส่งของ</div>`);
    const r = await ai.ask("/api/route/ask", { question: q, history: chatHistory, snapshot: routeSnapshot(state) });
    if (r.ok) {
      showAnswer(el, r.data, "AI เรียก MCP tools", `${modelName(r.data.model || ai.model)} · ${remainingText(r.data.quota)}`);
      chatHistory.push({ role: "user", text: q }, { role: "assistant", text: r.data.answer });
      if (chatHistory.length > 6) chatHistory.splice(0, chatHistory.length - 6);
    } else if (r.full) {
      chatHistory.length = 0;
      answerOffline(el, q, r.error);
    } else {
      el.className = "msg-a error";
      el.innerHTML = `<div class="text">${esc(r.error)}</div>`;
    }
  } finally {
    $("#askBtn").disabled = false;
  }
});

// ---------- ปุ่มคำสั่ง ----------
function runOptimize() {
  const locked = Object.keys(state.plan?.locked ?? {}).filter((id) => vehicleOf(id)?.active);
  const keep = locked.length ? ` · คงลำดับ${locked.map((id) => vehicleOf(id).name).join(", ")} ที่ล็อกไว้` : "";
  act(() => W.optimize(state), (p) => {
    if (p.replanned) {
      const d = p.before.lateStops - p.after.lateStops;
      return `จัดจุดที่เหลือใหม่แล้ว (จุดที่รถไปถึงแล้วอยู่ที่เดิม) · ${d > 0 ? `จุดสายลดจาก ${p.before.lateStops} เหลือ ${p.after.lateStops}` : p.after.lateStops ? `ยังสาย ${p.after.lateStops} จุด` : "ไม่มีจุดสาย"} · ระยะทางรวม ${km(p.after.km)} กม.${p.unassigned.length ? ` · ยังไม่ได้ลงรถ ${p.unassigned.length}` : ""}${keep}`;
    }
    const sv = W.savings(p);
    return `จัดเส้นทางแล้ว ${p.totals.stops} จุด ${km(p.totals.km)} กม. (${p.stats.ms} มิลลิวินาที)${keep || (sv && sv.kmPct > 0 ? ` · สั้นกว่าจัดตามลำดับ ${sv.kmPct}%` : "")}`;
  });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b) { if (!e.target.closest(".menu")) $(".menu").removeAttribute("open"); return; }
  $(".menu").removeAttribute("open");
  const a = b.dataset.action;
  if (a === "optimize") runOptimize();
  if (a === "unlock-all") act(() => { if (state.plan) state.plan.locked = {}; }, "ปลดล็อกทุกคันแล้ว");
  if (a === "add-order") openOrderForm();
  if (a === "import-csv") openCsv();
  if (a === "assistant") openAssistant("command");
  if (a === "chat-orders") openAssistant("chat");
  if (a === "print") printSheets(b.dataset.vehicle || null);
  if (a === "sim-start") act(() => W.startSim(state), (s) => `เริ่มจำลองที่ ${hh(s.now)} กด "เล่น" หรือเดินเวลาทีละช่วง`);
  if (a === "sim-step") act(() => W.advanceClock(state, Number(b.dataset.min)));
  if (a === "sim-play") togglePlay();
  if (a === "sim-undo") act(() => W.removeEvent(state, b.dataset.id), "ลบเหตุการณ์แล้ว เวลาถึงคำนวณใหม่");
  if (a === "sim-reset") {
    if (!confirm("หยุดจำลองและล้างเหตุการณ์ทั้งหมด? (ลำดับที่จัดเองยังอยู่)")) return;
    stopPlay(); act(() => W.resetSim(state), "หยุดจำลองแล้ว กลับสู่โหมดวางแผน");
  }
  if (a === "reset") {
    if (!confirm("โหลดข้อมูลตัวอย่างใหม่? ออเดอร์ที่เพิ่ม การแก้ไขรถ และลำดับที่จัดเองจะหายไป")) return;
    stopPlay();
    state = W.sampleState(); focus = null; fitted = false;
    W.optimize(state); save(); toast("โหลดตัวอย่างใหม่และจัดเส้นทางแล้ว"); render();
  }
});

// เริ่มต้น: ถ้ายังไม่เคยจัดเส้นทาง จัดให้เลย (ใช้เวลาไม่ถึงครึ่งวินาที)
initOrderFilters();
if (!state.plan) { try { W.optimize(state); save(); } catch { /* ไม่มีรถหรือออเดอร์ */ } }
render();
