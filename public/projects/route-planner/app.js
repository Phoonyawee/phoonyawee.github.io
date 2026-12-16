// AI Delivery Route Planner: หน้าเว็บ (โหมดออฟไลน์ ทำงานในเบราว์เซอร์ทั้งหมด)
// ตรรกะอยู่ใน lib/ (ใช้ร่วมกับ Node และชุดทดสอบ) ไฟล์นี้ดูแลเฉพาะหน้าจอ แผนที่ การเก็บข้อมูล และการกดปุ่ม
/* global L */
import { WINDOWS } from "./lib/catalog.js";
import { DEFAULT_MODEL, hhmm, parseHhmm } from "./lib/geo.js";
import { PENALTY } from "./lib/solver.js";
import { sampleState, optimize, isStale, orderRows, savings, updateVehicle, activeVehicles } from "./lib/workflow.js";
import { chartCard, destroyIn, registerEntities } from "./charts.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const ICON = { good: "✓", warning: "!", critical: "✕", info: "i" };
const ico = (level) => `<span class="ico ${level}" aria-hidden="true">${ICON[level]}</span>`;
const km = (x) => `${(Math.round(x * 10) / 10).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
const baht = (x) => Math.round(x).toLocaleString("th-TH");
const mins = (m) => { const r = Math.round(m); return r >= 60 ? `${Math.floor(r / 60)} ชม. ${r % 60 ? `${r % 60} นาที` : ""}`.trim() : `${r} นาที`; };

// ---------- เก็บข้อมูลใน localStorage ----------
const KEY = "route-planner:v1";
let state = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (s?.version === 1 && Array.isArray(s.orders)) return s;
  } catch { /* ข้อมูลเสีย ใช้ตัวอย่างใหม่ */ }
  return sampleState();
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* เต็มหรือปิดไว้ */ } };

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

// สีของรถผูกกับรหัสรถ (ไม่เปลี่ยนตามลำดับ แม้ปิดบางคัน)
const vColorVar = (id) => `--series-${state.vehicles.findIndex((v) => v.id === id) % 6 + 1}`;
const vColor = (id) => css(vColorVar(id));
const vehicleOf = (id) => state.vehicles.find((v) => v.id === id);
const FIT = {
  ontime: { level: "good", text: () => "ตรงเวลา" },
  early: { level: "info", text: (s) => `ถึงก่อน รอ ${mins(s.wait)}` },
  late: { level: "critical", text: (s) => `สาย ${mins(s.late)}` },
  unassigned: { level: "critical", text: (_s, r) => `จัดไม่ได้: ${r}` },
  none: { level: "info", text: () => "ยังไม่ได้จัด" },
};
const fitHtml = (row) => `<span class="status">${ico(FIT[row.fit].level)}${esc(FIT[row.fit].text(row.stop, row.reason))}</span>`;
const itemsText = (o) => o.items.map((i) => `${i.name} ${i.qty} ${i.unit}`).join(", ");

// ---------- เส้นทางหน้า ----------
const route = () => {
  const [page, arg] = location.hash.replace(/^#/, "").split("/");
  return { page: ["map", "timeline", "orders", "fleet"].includes(page) ? page : "map", arg: arg ? decodeURIComponent(arg) : null };
};
function render() {
  const { page, arg } = route();
  $("#sampleBadge").hidden = !state.sample;
  $("#dayLabel").textContent = new Date(`${state.date}T00:00:00+07:00`).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", weekday: "long", day: "numeric", month: "short", year: "numeric" });
  $("#staleBanner").hidden = !isStale(state);
  const rows = orderRows(state);
  const lateN = rows.filter((r) => r.fit === "late" || r.fit === "unassigned").length;
  $("#tabLate").textContent = lateN ? String(lateN) : "";
  $$(".tabs a").forEach((a) => (a.dataset.tab === page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $$(".view").forEach((v) => { v.hidden = v.id !== `view-${page}`; });
  renderKpis(rows);
  ({ map: renderMap, timeline: renderTimeline, orders: renderOrders, fleet: renderFleet })[page](rows, arg);
}
window.addEventListener("hashchange", render);

// ---------- KPI ----------
function renderKpis(rows) {
  const p = state.plan;
  const sv = savings(p);
  const orders = state.orders.filter((o) => o.status === "planned");
  const kg = orders.reduce((s, o) => s + o.kg, 0);
  // ใช้ตัวเลขจากแผนที่คำนวณไว้ เพื่อให้สอดคล้องกันแม้ข้อมูลรถจะถูกแก้หลังจัดเส้นทาง
  const planLoad = p ? p.routes.reduce((s, r) => s + r.load, 0) : 0;
  const cap = p ? p.routes.reduce((s, r) => s + (r.util > 0 ? r.load / r.util : vehicleOf(r.vehicle)?.capacityKg || 0), 0) : 0;
  const late = rows.filter((r) => r.fit === "late").length, un = rows.filter((r) => r.fit === "unassigned").length;
  const kpi = (label, value, unit, foot) => `<div class="card kpi" title="จัดตามลำดับ = ใส่ออเดอร์ตามลำดับเลขที่ลงรถคันแรกจนเต็มแล้วไปคันถัดไป (แบบที่ไม่มีระบบช่วย)"><span class="label">${label}</span><span class="value">${value}<small>${unit}</small></span><span class="foot">${foot}</span></div>`;
  $("#kpis").innerHTML = !p ? "" : [
    kpi("ระยะทางรวม", km(p.totals.km), "กม.", sv && sv.km > 0 ? `<span class="good-txt">สั้นลง ${sv.kmPct}%</span> จากจัดตามลำดับ` : "ประมาณจากระยะเส้นตรง"),
    kpi("ต้นทุนวันนี้", baht(p.totals.cost), "บาท", sv && sv.cost > 0 ? `ประหยัด <b>${baht(sv.cost)}</b> บาท จากจัดตามลำดับ` : "ค่าน้ำมัน+สึกหรอ และค่าแรงคนขับ"),
    kpi("ถึงตรงช่วงที่ลูกค้าสะดวก", p.totals.onTimePct ?? "–", "%", late || un ? `${ico("critical")}สาย ${late} จุด${un ? ` · จัดไม่ได้ ${un}` : ""}` : `${ico("good")}ไม่มีจุดสาย${sv?.baseLateStops ? ` (เดิมสาย ${sv.baseLateStops})` : ""}`),
    kpi("รถที่ใช้", `${p.totals.vehiclesUsed}/${state.vehicles.length}`, "คัน", `บรรทุก ${cap ? Math.round((planLoad / cap) * 100) : 0}% ของความจุรวม`),
    kpi("จุดส่งของ", orders.length, "จุด", `น้ำหนักรวม ${Math.round(kg).toLocaleString("th-TH")} กก.`),
  ].join("");
}

// ---------- แผนที่ ----------
let map = null, layers = null, focus = null;
const markers = new Map();
function ensureMap() {
  if (map) return;
  map = L.map("routeMap", { zoomControl: true, scrollWheelZoom: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }).addTo(map);
  layers = L.layerGroup().addTo(map);
}
function popupHtml(row) {
  const { order: o, customer: c, stop: s } = row;
  const v = s ? vehicleOf(s.vehicle) : null;
  return `<div class="pop"><h3>${esc(c.name)}</h3><div class="muted">${esc(c.address)} · ${esc(c.district)}</div>
    <dl>
      <dt>ออเดอร์</dt><dd>${esc(o.id)} · ${o.kg.toLocaleString("th-TH")} กก.</dd>
      <dt>สินค้า</dt><dd>${esc(itemsText(o))}</dd>
      <dt>รับของ</dt><dd>${esc(row.window.name)} ${hhmm(o.open)}–${hhmm(o.close)}</dd>
      ${s ? `<dt>รถ</dt><dd>${esc(v?.name)} · จุดที่ ${s.seq}</dd><dt>ถึงประมาณ</dt><dd>${hhmm(s.arrive)} น.${s.wait > 0.5 ? ` (รอเปิดรับ ${mins(s.wait)})` : ""}</dd>` : ""}
      <dt>สถานะ</dt><dd>${fitHtml(row)}</dd>
      ${o.note ? `<dt>หมายเหตุ</dt><dd>${esc(o.note)}</dd>` : ""}
    </dl></div>`;
}
function drawMap(rows) {
  ensureMap();
  layers.clearLayers(); markers.clear();
  const depot = [state.depot.lat, state.depot.lng];
  const bounds = L.latLngBounds([depot]);
  const byOrder = new Map(rows.map((r) => [r.order.id, r]));
  for (const r of state.plan?.routes ?? []) {
    if (!r.stops.length) continue;
    const color = vColor(r.vehicle);
    const dim = focus && focus !== r.vehicle;
    const pts = r.stops.map((id) => { const c = byOrder.get(id).customer; return [c.lat, c.lng]; });
    L.polyline([depot, ...pts], { color, weight: 3, opacity: dim ? 0.12 : 0.85 }).addTo(layers);
    L.polyline([pts.at(-1), depot], { color, weight: 2, opacity: dim ? 0.1 : 0.6, dashArray: "6 6" }).addTo(layers);
  }
  for (const row of rows) {
    if (row.order.status !== "planned") continue;
    const c = row.customer, s = row.stop;
    const dim = focus && (!s || s.vehicle !== focus);
    const cls = ["pin", !s ? "none" : "", row.fit === "late" ? "late" : "", dim ? "dim" : ""].filter(Boolean).join(" ");
    const icon = L.divIcon({ className: "", html: `<span class="${cls}" style="--c:${s ? vColor(s.vehicle) : ""}">${s ? s.seq : "!"}</span>`, iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -12] });
    const m = L.marker([c.lat, c.lng], { icon, title: `${c.name} (${row.order.id})`, zIndexOffset: dim ? -500 : row.fit === "late" ? 500 : 0 }).bindPopup(() => popupHtml(row));
    m.addTo(layers);
    markers.set(row.order.id, m);
    bounds.extend([c.lat, c.lng]);
  }
  L.marker(depot, { icon: L.divIcon({ className: "", html: '<span class="depot-pin">คลัง</span>', iconSize: [34, 34], iconAnchor: [17, 17] }), title: state.depot.name, zIndexOffset: 1000 })
    .bindPopup(`<div class="pop"><h3>${esc(state.depot.name)}</h3><div class="muted">จุดออกและกลับของรถทุกคัน</div></div>`).addTo(layers);
  return bounds;
}
let fitted = false;
function renderMap(rows, arg) {
  const bounds = drawMap(rows);
  map.invalidateSize();
  if (!fitted) { map.fitBounds(bounds, { padding: [24, 24] }); fitted = true; }
  renderRouteList(rows);
  if (arg && markers.has(arg)) {
    const m = markers.get(arg);
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 14));
    m.openPopup();
  }
}
function renderRouteList(rows) {
  const p = state.plan;
  $("#showAll").hidden = !focus;
  if (!p) { $("#routeList").innerHTML = '<p class="hint">ยังไม่ได้จัดเส้นทาง</p>'; return; }
  const byOrder = new Map(rows.map((r) => [r.order.id, r]));
  const un = p.unassigned.length ? `<div class="unassigned">${ico("critical")} <b>จัดไม่ได้ ${p.unassigned.length} ออเดอร์</b><br>${p.unassigned.map((u) => `${esc(u.stop)} ${esc(byOrder.get(u.stop)?.customer.name)}: ${esc(u.reason)}`).join("<br>")}</div>` : "";
  $("#routeList").innerHTML = un + p.routes.map((r) => {
    const v = vehicleOf(r.vehicle);
    const on = focus === r.vehicle, dim = focus && !on;
    const util = Math.round(r.util * 100);
    const list = r.schedule.map((s, i) => {
      const row = byOrder.get(s.stop);
      const mark = row.fit === "late" ? ico("critical") : row.fit === "early" ? "" : "";
      return `<li><button type="button" data-stop="${esc(s.stop)}"><span class="seq">${i + 1}</span><span class="shop">${esc(row.customer.name)}<small>${esc(row.customer.district)}</small></span><span class="eta">${mark}${hhmm(s.arrive)}</span></button></li>`;
    }).join("");
    return `<div class="route${on ? " on" : ""}${dim ? " dim" : ""}" style="--c:var(${vColorVar(r.vehicle)})">
      <button type="button" class="route-head" data-vehicle="${esc(r.vehicle)}" aria-pressed="${on}">
        <span><span class="name">${esc(v.name)} <small>${esc(v.type)} · ${esc(v.driver)}</small></span>
          <div class="meta">${r.stops.length ? `ออก ${hhmm(r.departAt)} · กลับ ${hhmm(r.returnAt)} · ${r.stops.length} จุด` : "ไม่มีงาน"}${r.lateStops ? ` · <b style="color:var(--critical)">สาย ${r.lateStops}</b>` : ""}</div>
          <div class="meter" title="บรรทุก ${util}%"><span style="width:${Math.min(100, util)}%"></span></div>
          <div class="meta">บรรทุก ${Math.round(r.load).toLocaleString("th-TH")}/${v.capacityKg.toLocaleString("th-TH")} กก. (${util}%)</div></span>
        <span class="right"><b>${km(r.km)}</b> กม.<br><span class="meta">${baht(r.cost)} บาท</span></span>
      </button>
      ${r.stops.length ? `<ol>${list}</ol>` : '<div class="empty-route">ไม่มีงานในแผนนี้</div>'}
    </div>`;
  }).join("") + (activeVehicles(state).length < state.vehicles.length ? `<p class="hint">ปิดใช้งาน: ${state.vehicles.filter((v) => !v.active).map((v) => esc(v.name)).join(", ")}</p>` : "");
}
$("#routeList").addEventListener("click", (e) => {
  const stop = e.target.closest("[data-stop]");
  if (stop) {
    const m = markers.get(stop.dataset.stop);
    if (m) { map.setView(m.getLatLng(), Math.max(map.getZoom(), 14)); m.openPopup(); }
    return;
  }
  const head = e.target.closest("[data-vehicle]");
  if (!head) return;
  focus = focus === head.dataset.vehicle ? null : head.dataset.vehicle;
  render();
  const pts = (state.plan.routes.find((r) => r.vehicle === focus)?.stops ?? []).map((id) => markers.get(id)?.getLatLng()).filter(Boolean);
  if (focus && pts.length) map.fitBounds(L.latLngBounds([[state.depot.lat, state.depot.lng], ...pts]), { padding: [30, 30] });
});
$("#showAll").addEventListener("click", () => { focus = null; render(); });

// ---------- ไทม์ไลน์ ----------
function renderTimeline(rows) {
  const p = state.plan;
  const el = $("#gantt");
  destroyIn($("#fleetCharts"));
  if (!p) { el.innerHTML = '<p class="hint">ยังไม่ได้จัดเส้นทาง</p>'; $("#fleetCharts").innerHTML = ""; return; }
  const byOrder = new Map(rows.map((r) => [r.order.id, r]));
  const from = Math.min(7 * 60, ...state.vehicles.map((v) => v.start)), to = Math.max(18 * 60, ...p.routes.map((r) => r.returnAt ?? 0)) ;
  const t0 = Math.floor(from / 60) * 60, t1 = Math.ceil(to / 60) * 60, span = t1 - t0;
  const x = (t) => `${((t - t0) / span) * 100}%`;
  const w = (a, b) => `${Math.max(0, ((b - a) / span) * 100)}%`;
  const hours = [];
  for (let t = t0; t <= t1; t += 60) hours.push(t);
  const axis = `<div></div><div class="axis">${hours.map((t) => `<span style="left:${x(t)}">${hhmm(t)}</span>`).join("")}</div>`;
  const lanes = p.routes.map((r) => {
    const v = vehicleOf(r.vehicle);
    let segs = "";
    let t = r.departAt;
    r.schedule.forEach((s, i) => {
      const row = byOrder.get(s.stop);
      segs += `<div class="seg drive" style="left:${x(t)};width:${w(t, s.arrive)}" title="${esc(`ขับไป ${row.customer.name} ${km(s.km)} กม. ${mins(s.drive)}`)}"></div>`;
      if (s.wait > 0.5) segs += `<div class="seg wait" style="left:${x(s.arrive)};width:${w(s.arrive, s.start)}" title="${esc(`รอร้านเปิดรับ ${mins(s.wait)} (รับได้ตั้งแต่ ${hhmm(row.order.open)})`)}"></div>`;
      segs += `<div class="seg stop${s.late > 0.5 ? " late" : ""}" style="left:${x(s.start)};width:${w(s.start, s.depart)}" title="${esc(`${i + 1}. ${row.customer.name} ${hhmm(s.start)}–${hhmm(s.depart)} · รับของ ${hhmm(row.order.open)}–${hhmm(row.order.close)}${s.late > 0.5 ? ` · สาย ${mins(s.late)}` : ""}`)}">${i + 1}</div>`;
      t = s.depart;
    });
    if (r.stops.length) segs += `<div class="seg drive" style="left:${x(t)};width:${w(t, r.returnAt)}" title="${esc(`กลับคลัง ${km(r.backKm)} กม. ถึง ${hhmm(r.returnAt)}`)}"></div>`;
    segs += `<div class="shift" style="left:${x(v.end)}" data-label="เลิกงาน ${hhmm(v.end)}"></div>`;
    return `<div class="label" style="--c:var(${vColorVar(r.vehicle)})"><b>${esc(v.name)}</b><span>${r.stops.length ? `${hhmm(r.departAt)}–${hhmm(r.returnAt)} · ${r.stops.length} จุด` : "ไม่มีงาน"}</span></div>
      <div class="lane" style="--c:var(${vColorVar(r.vehicle)});--hour:${(60 / span) * 100}%">${segs}</div>`;
  }).join("");
  el.innerHTML = `<div class="gantt-wrap"><div class="gantt">${axis}${lanes}</div></div>
    <div class="legend"><span><i class="l-drive"></i>ขับรถ</span><span><i class="l-wait"></i>รอร้านเปิดรับ</span><span><i class="l-stop"></i>ลงของ (เลขลำดับจุด)</span><span><i class="l-late"></i>ถึงหลังเวลาที่ลูกค้าสะดวก</span></div>`;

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
function renderOrders(rows) {
  const q = filters.text.trim().toLowerCase();
  const list = rows.filter((r) => (!filters.vehicle || r.stop?.vehicle === filters.vehicle) && (!filters.fit || r.fit === filters.fit) &&
    (!q || `${r.order.id} ${r.customer.name} ${r.customer.district} ${itemsText(r.order)}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.stop && b.stop ? a.stop.vehicle.localeCompare(b.stop.vehicle) || a.stop.seq - b.stop.seq : a.stop ? -1 : b.stop ? 1 : a.order.id.localeCompare(b.order.id)));
  $("#orderBody").innerHTML = list.map((r) => {
    const v = r.stop ? vehicleOf(r.stop.vehicle) : null;
    return `<tr data-order="${esc(r.order.id)}">
      <td class="id">${esc(r.order.id)}</td>
      <td class="left shop">${esc(r.customer.name)}<small>${esc(r.customer.district)}</small></td>
      <td class="left items hide-m" title="${esc(itemsText(r.order))}">${esc(itemsText(r.order))}</td>
      <td>${r.order.kg.toLocaleString("th-TH")} กก.</td>
      <td class="left win">${hhmm(r.order.open)}–${hhmm(r.order.close)}<small>${esc(r.window.name)}</small></td>
      <td class="left">${v ? `<span class="vdot" style="--c:var(${vColorVar(v.id)})">${esc(v.name)} · ${r.stop.seq}</span>` : "–"}</td>
      <td>${r.stop ? hhmm(r.stop.arrive) : "–"}</td>
      <td class="left">${fitHtml(r)}</td>
    </tr>`;
  }).join("");
  $("#orderEmpty").hidden = list.length > 0;
}
$("#orderBody").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-order]");
  if (tr) { focus = null; location.hash = `#map/${encodeURIComponent(tr.dataset.order)}`; }
});

// ---------- รถและสมมติฐาน ----------
function renderFleet() {
  if ($("#fleetBody").contains(document.activeElement)) return; // กำลังพิมพ์อยู่ ไม่วาดทับ
  $("#fleetBody").innerHTML = state.vehicles.map((v) => `<tr data-vehicle="${esc(v.id)}" class="${v.active ? "" : "off"}">
    <td><input type="checkbox" data-k="active" ${v.active ? "checked" : ""} aria-label="ใช้งาน ${esc(v.name)}"></td>
    <td class="left vname"><span class="vdot" style="--c:var(${vColorVar(v.id)})">${esc(v.name)}</span><small>${esc(v.type)}</small></td>
    <td class="left"><input class="text" data-k="driver" value="${esc(v.driver)}" maxlength="40" aria-label="คนขับ ${esc(v.name)}"></td>
    <td><input type="number" data-k="capacityKg" value="${v.capacityKg}" min="50" max="20000" step="50" aria-label="น้ำหนักที่รับได้"></td>
    <td><input type="time" data-k="start" value="${hhmm(v.start).padStart(5, "0")}" aria-label="เริ่มงาน"></td>
    <td><input type="time" data-k="end" value="${hhmm(v.end).padStart(5, "0")}" aria-label="เลิกงาน"></td>
    <td><input type="number" data-k="costPerKm" value="${v.costPerKm}" min="0" max="100" step="0.5" aria-label="ค่าน้ำมันต่อกม."></td>
    <td><input type="number" data-k="wagePerHour" value="${v.wagePerHour}" min="0" max="2000" step="5" aria-label="ค่าแรงต่อชั่วโมง"></td>
  </tr>`).join("");
  const m = state.model || DEFAULT_MODEL;
  const rush = m.rush.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(" และ ");
  $("#assumptions").innerHTML = `<div class="card-head"><h2>สมมติฐานที่ใช้คำนวณ</h2></div>
    <div class="assume">
      <dl>
        <dt>ระยะทาง</dt><dd>ระยะเส้นตรง × ${m.roadFactor} (ถนนจริงอ้อมกว่าเส้นตรง)</dd>
        <dt>ความเร็วเฉลี่ย</dt><dd>${m.speedKmh} กม./ชม. · ช่วงรถติด ${rush} เหลือ ${m.rushKmh} กม./ชม.</dd>
        <dt>เวลาลงของ</dt><dd>8 นาที + 1 นาทีต่อทุก 25 กก.</dd>
        <dt>ช่วงรับของ</dt><dd>${Object.values(WINDOWS).map((w) => `${w.name} ${hhmm(w.open)}–${hhmm(w.close)}`).join(" · ")}</dd>
        <dt>ต้นทุน</dt><dd>ระยะทาง × ค่าน้ำมัน+สึกหรอ + ชั่วโมงที่รถออกจากคลังจนกลับ × ค่าแรง</dd>
      </dl>
      <p><b>วิธีจัดเส้นทาง:</b> ใส่ทีละจุดลงตำแหน่งที่เพิ่มต้นทุนน้อยที่สุด โดยให้จุดที่ "ถ้าไม่ได้ที่ดีที่สุดจะเสียมาก" ได้ลงก่อน (regret insertion)
      แล้วปรับปรุงซ้ำด้วยการย้ายจุด สลับจุดข้ามคัน และกลับลำดับช่วงที่เส้นทางตัดกัน (2-opt) จนไม่มีทางที่ดีกว่า
      น้ำหนักเกินรถห้ามเด็ดขาด ส่วนการไปถึงหลังเวลาที่ลูกค้าสะดวกและกลับเกินเวลาเลิกงานจะถูกหักคะแนนหนัก
      (สาย ${PENALTY.latePerMin} บาท/นาที + ${PENALTY.lateStop} บาทต่อจุด) ระบบจึงเลี่ยงเกือบทุกครั้ง</p>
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
    updateVehicle(state, tr.dataset.vehicle, { [k]: value });
    $("#fleetError").textContent = "";
    save();
    input.blur();
    render();
  } catch (err) {
    $("#fleetError").textContent = err.message;
    if (k === "active") input.checked = !input.checked;
  }
});

// ---------- ปุ่มคำสั่ง ----------
function runOptimize() {
  try {
    const p = optimize(state);
    save();
    const sv = savings(p);
    toast(`จัดเส้นทางแล้ว ${p.totals.stops} จุด ${km(p.totals.km)} กม. (${p.stats.ms} มิลลิวินาที)${sv && sv.kmPct > 0 ? ` · สั้นกว่าจัดตามลำดับ ${sv.kmPct}%` : ""}`);
  } catch (err) {
    toast(err.message);
  }
  render();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b) { if (!e.target.closest(".menu")) $(".menu").removeAttribute("open"); return; }
  $(".menu").removeAttribute("open");
  if (b.dataset.action === "optimize") runOptimize();
  if (b.dataset.action === "reset") {
    if (!confirm("โหลดข้อมูลตัวอย่างใหม่? การแก้ไขข้อมูลรถจะหายไป")) return;
    state = sampleState(); focus = null; fitted = false;
    optimize(state); save(); toast("โหลดตัวอย่างใหม่และจัดเส้นทางแล้ว"); render();
  }
});

// เริ่มต้น: ถ้ายังไม่เคยจัดเส้นทาง จัดให้เลย (ใช้เวลาไม่ถึงครึ่งวินาที)
initOrderFilters();
if (!state.plan) { try { optimize(state); save(); } catch { /* ไม่มีรถหรือออเดอร์ */ } }
render();
