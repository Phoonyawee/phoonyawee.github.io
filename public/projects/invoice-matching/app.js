// AI Invoice Matching: หน้าเว็บ (โหมดออฟไลน์ ทำงานในเบราว์เซอร์ทั้งหมด)
// ตรรกะการตรวจอยู่ใน lib/ (ใช้ร่วมกับ Node) ไฟล์นี้ดูแลเฉพาะหน้าจอ การเก็บข้อมูล และการกดปุ่ม
import { STATUS, DEFAULT_RULES, thaiDate } from "./lib/match.js";
import { formatTaxId, isValidTaxId, digitsOnly } from "./lib/tax-id.js";
import { SAMPLE_INVOICES } from "./lib/sample-data.js";
import {
  STATES, sampleState, evaluate, mainProblem, sortQueue, approve, hold, returnToVendor, reopen,
  updateExtracted, addUpload, removeInvoice, addReceipt, poLineStatus, emailDraft, reportData, approvedList, blankExtracted, FIELD_NAMES,
} from "./lib/workflow.js";
import { chartCard, destroyIn } from "./charts.js";
import { createAiMode, modelName, remainingText } from "./lib/ai-mode.js";
import { MAX_FILE_BYTES, MEDIA_TYPES } from "./lib/extract.js";
import { answerInvoice, INVOICE_EXAMPLES } from "./lib/invoice-assistant.js";
import { erpCsv, erpRows, queueCsv } from "./lib/erp-export.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const baht = (x) => (x == null || x === "" || Number.isNaN(Number(x)) ? "–" : Number(x).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const qty = (x) => (x == null ? "–" : Number(x).toLocaleString("th-TH", { maximumFractionDigits: 2 }));
const r2 = (x) => Math.round(x * 100) / 100;
const ICON = { good: "✓", warning: "!", critical: "✕", info: "i" };
const LEVEL = { error: "critical", warn: "warning", info: "info" };
const ico = (level) => `<span class="ico ${level}" aria-hidden="true">${ICON[level]}</span>`;
const statusBadge = (s) => `<span class="status">${ico(STATUS[s].level)}${STATUS[s].label}</span>`;
const stateBadge = (s) => `<span class="state ${s}">${STATES[s]}</span>`;
const when = (iso) => new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ---------- เก็บข้อมูล: สถานะใน localStorage, ไฟล์ที่อัปโหลดใน IndexedDB ----------
const KEY = "invoice-matching:v1";
let state = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version === 1 && Array.isArray(s.invoices)) return s;
  } catch { /* ข้อมูลเสีย เริ่มใหม่ */ }
  return sampleState();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { toast("บันทึกในเบราว์เซอร์ไม่สำเร็จ (พื้นที่เต็ม?)"); }
}

const idb = (() => {
  let dbp;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("invoice-matching", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction("files", mode);
      const req = fn(t.objectStore("files"));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    put: (id, blob) => tx("readwrite", (s) => s.put(blob, id)),
    get: (id) => tx("readonly", (s) => s.get(id)),
    del: (id) => tx("readwrite", (s) => s.delete(id)),
    clear: () => tx("readwrite", (s) => s.clear()),
  };
})();
const urlCache = new Map();
async function fileUrlOf(inv) {
  if (inv.fileUrl) return inv.fileUrl;
  if (urlCache.has(inv.id)) return urlCache.get(inv.id);
  try {
    const blob = await idb.get(inv.id);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urlCache.set(inv.id, url);
    return url;
  } catch { return null; }
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

// ---------- เส้นทางหน้า ----------
const route = () => {
  const [page, arg] = location.hash.replace(/^#/, "").split("/");
  return { page: page || "queue", arg: arg ? decodeURIComponent(arg) : null };
};
function render() {
  const { page, arg } = route();
  const items = evaluate(state);
  $("#sampleBadge").hidden = !state.sample;
  const pending = items.filter((i) => i.state === "pending").length;
  $("#tabCount").textContent = pending ? String(pending) : "";
  const tab = page === "inv" ? "queue" : page;
  $$(".tabs a").forEach((a) => (a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $$(".view").forEach((v) => { v.hidden = true; });
  if ((page === "queue" || page === "inv") && !items.length) { $("#view-empty").hidden = false; return; }
  if (page === "inv") {
    const it = items.find((i) => i.id === arg);
    if (!it) { location.hash = "#queue"; return; }
    $("#view-detail").hidden = false;
    renderDetail(it, items);
  } else if (page === "upload") { $("#view-upload").hidden = false; renderUpload(); }
  else if (page === "master") { $("#view-master").hidden = false; renderMaster(arg || masterTab, items); }
  else if (page === "report") { $("#view-report").hidden = false; renderReport(items); }
  else { $("#view-queue").hidden = false; renderQueue(items); }
}
window.addEventListener("hashchange", () => { render(); scrollTo(0, 0); });

// ---------- คิวตรวจ ----------
const filters = { status: "", state: "", vendor: "", text: "" };
function fillSelect(sel, options, value) {
  const first = sel.options[0].outerHTML;
  sel.innerHTML = first + options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
  sel.value = options.some(([v]) => v === value) ? value : "";
}
function renderQueue(items) {
  const sum = { n: items.length, total: 0, match: 0, minor: 0, mismatch: 0, held: 0, pending: 0 };
  for (const it of items) {
    const t = Number(it.extracted.total) || 0;
    sum.total += t; sum[it.result.status]++;
    if (it.result.status === "mismatch") sum.held += t;
    if (it.state === "pending") sum.pending++;
  }
  const kpi = (key, label, value, foot, level) => `
    <div class="card kpi${key ? " click" : ""}${key && filters.status === key ? " on" : ""}" ${key ? `data-status="${key}" role="button" tabindex="0"` : ""}>
      <div class="label">${level ? ico(level) : ""}${label}</div>
      <div class="value">${value}<small>ใบ</small></div>
      <div class="foot">${foot}</div>
    </div>`;
  $("#kpis").innerHTML = [
    kpi("", "ใบแจ้งหนี้ทั้งหมด", sum.n, `ยอดรวม ${baht(sum.total)} บาท · รอตรวจ ${sum.pending} ใบ`),
    kpi("match", "ตรงทั้ง 3 ทาง", sum.match, "อนุมัติได้ทันที", "good"),
    kpi("minor", "ต่างเล็กน้อย", sum.minor, "อยู่ในเกณฑ์ ดูก่อนอนุมัติ", "warning"),
    kpi("mismatch", "ไม่ตรง", sum.mismatch, `พักจ่าย ${baht(sum.held)} บาท`, "critical"),
  ].join("");

  fillSelect($("#fStatus"), Object.entries(STATUS).map(([k, v]) => [k, v.label]), filters.status);
  fillSelect($("#fState"), Object.entries(STATES), filters.state);
  const vendors = [...new Map(items.map((i) => [i.result.vendor?.id || i.extracted.vendorName || "?", i.result.vendor?.name || i.extracted.vendorName || "ไม่ทราบผู้ขาย"])).entries()];
  fillSelect($("#fVendor"), vendors.sort((a, b) => a[1].localeCompare(b[1], "th")), filters.vendor);
  $("#fText").value = filters.text;

  const text = filters.text.trim().toLowerCase();
  const rows = sortQueue(items).filter((it) =>
    (!filters.status || it.result.status === filters.status) &&
    (!filters.state || it.state === filters.state) &&
    (!filters.vendor || (it.result.vendor?.id || it.extracted.vendorName || "?") === filters.vendor) &&
    (!text || [it.id, it.extracted.invoiceNo, it.extracted.poNo, it.extracted.vendorName, it.result.vendor?.name].some((s) => String(s ?? "").toLowerCase().includes(text))));
  $("#queueBody").innerHTML = rows.map((it) => {
    const ex = it.extracted;
    const p = mainProblem(it.result);
    const blank = !ex.invoiceNo && !(ex.lines || []).length;
    return `<tr data-id="${esc(it.id)}">
      <td class="id"><a href="#inv/${esc(it.id)}">${esc(ex.invoiceNo || "(ยังไม่กรอก)")}</a><small>${esc(it.id)} · ${it.photo ? "รูปถ่าย" : "PDF"}</small></td>
      <td class="left vendor" title="${esc(it.result.vendor?.name || ex.vendorName)}">${esc(it.result.vendor?.name || ex.vendorName || "–")}</td>
      <td class="left">${esc(ex.poNo || "–")}</td>
      <td>${esc(thaiDate(ex.date) || "–")}</td>
      <td>${baht(ex.total)}</td>
      <td class="left">${blank ? `<span class="status">${ico("info")}รอกรอกข้อมูล</span>` : statusBadge(it.result.status)}</td>
      <td class="left">${blank || !p ? "<span class=\"hint\">–</span>" : `<span class="problem">${esc(p.label)}${p.more > 0 ? `<span class="more">+${p.more}</span>` : ""}</span>`}</td>
      <td class="left">${stateBadge(it.state)}</td>
    </tr>`;
  }).join("");
  $("#queueEmpty").hidden = rows.length > 0;
}
$("#kpis").addEventListener("click", (e) => {
  const k = e.target.closest("[data-status]");
  if (!k) return;
  filters.status = filters.status === k.dataset.status ? "" : k.dataset.status;
  render();
});
$("#kpis").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.target.closest("[data-status]")?.click(); } });
for (const [id, key] of [["#fStatus", "status"], ["#fState", "state"], ["#fVendor", "vendor"]]) {
  $(id).addEventListener("change", (e) => { filters[key] = e.target.value; render(); });
}
$("#fText").addEventListener("input", (e) => { filters.text = e.target.value; renderQueue(evaluate(state)); });
$("#queueBody").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-id]");
  if (tr && !e.target.closest("a")) location.hash = `#inv/${tr.dataset.id}`;
});

// ---------- รายละเอียด ----------
let current = null; // ใบที่เปิดอยู่ (พร้อมผลตรวจ)
async function showDoc(box, inv, link) {
  box.innerHTML = "";
  const url = await fileUrlOf(inv);
  if (link) { link.hidden = !url; if (url) link.href = url; }
  if (!url) {
    box.innerHTML = `<div class="missing"><b>ไม่มีไฟล์เอกสารในเบราว์เซอร์นี้</b><span class="hint">ไฟล์ที่อัปโหลดเก็บไว้ในเบราว์เซอร์ที่อัปโหลดเท่านั้น</span></div>`;
    return;
  }
  if (inv.photo || /\.(jpe?g|png|webp)$/i.test(inv.file)) {
    const img = new Image();
    img.src = url; img.alt = `เอกสาร ${inv.file}`;
    box.append(img);
  } else if (inv.fileUrl) {
    // ไฟล์ตัวอย่าง: แสดงภาพของหน้า PDF (มือถือหลายรุ่นแสดง PDF ใน iframe ไม่ได้) กดเปิด PDF จริงได้จากลิงก์ด้านบน
    const img = new Image();
    img.src = inv.fileUrl.replace(/([^/]+)\.pdf$/i, "preview/$1.jpg"); img.alt = `เอกสาร ${inv.file}`;
    box.append(img);
  } else {
    const f = document.createElement("iframe");
    f.src = url;
    f.title = `เอกสาร ${inv.file} (ถ้าไม่แสดง กดเปิดในแท็บใหม่)`;
    box.append(f);
  }
}

function fieldLevels(result) {
  const out = {};
  const rank = { error: 3, warn: 2, info: 1 };
  for (const c of result.checks) {
    if (!c.field) continue;
    const f = c.field;
    if (!out[f] || rank[c.level] > rank[out[f]]) out[f] = c.level;
  }
  return out;
}

function renderDetail(it, items) {
  current = it;
  const ex = it.extracted;
  const r = it.result;
  const order = sortQueue(items).map((i) => i.id);
  const pos = order.indexOf(it.id);
  $("#detailPos").textContent = `ใบที่ ${pos + 1} จาก ${order.length}`;
  $("#btnPrev").disabled = pos <= 0;
  $("#btnNext").disabled = pos >= order.length - 1;
  $("#btnPrev").onclick = () => { location.hash = `#inv/${order[pos - 1]}`; };
  $("#btnNext").onclick = () => { location.hash = `#inv/${order[pos + 1]}`; };

  $("#docTitle").textContent = it.file;
  if ($("#docView").dataset.id !== it.id) { $("#docView").dataset.id = it.id; showDoc($("#docView"), it, $("#docOpen")); }

  // ผลตรวจ + ปุ่มดำเนินการ
  const blank = !ex.invoiceNo && !(ex.lines || []).length;
  const checks = r.checks;
  const po = r.po && state.master.pos.find((p) => p.no === r.po.no);
  const canReceive = po && poLineStatus(state, po).some((l) => l.remaining > 0);
  let actions = "";
  if (blank) {
    actions = `<button type="button" class="btn" data-act="edit">กรอกข้อมูลจากเอกสาร</button><button type="button" class="btn ghost" data-act="remove">ลบใบนี้</button>`;
  } else if (it.state === "pending" || it.state === "held") {
    if (r.status === "mismatch") {
      actions = `<button type="button" class="btn" data-act="return">ส่งกลับผู้ขาย</button><button type="button" class="btn ghost" data-act="force">อนุมัติแม้ไม่ตรง</button>`;
    } else {
      actions = `<button type="button" class="btn good" data-act="approve">อนุมัติ</button>`;
      if (r.status === "minor" && emailDraft(it, state.master).issues) actions += `<button type="button" class="btn ghost" data-act="return">ส่งกลับผู้ขาย</button>`;
    }
    if (it.state === "pending") actions += `<button type="button" class="btn ghost" data-act="hold">พักไว้</button>`;
    else actions += `<button type="button" class="btn ghost" data-act="reopen">กลับเป็นรอตรวจ</button>`;
  } else {
    actions = `<button type="button" class="btn ghost" data-act="reopen">เปิดตรวจใหม่</button>`;
  }
  if (canReceive && !blank) actions += `<button type="button" class="btn ghost" data-act="receive">บันทึกรับสินค้า ${esc(po.no)}</button>`;
  if (ai.active) actions += `<button type="button" class="btn ghost" data-act="airead">ให้ AI อ่านเอกสารนี้</button>`;
  const fieldLabel = (f) => FIELD_NAMES[f] || (f === "lines" ? "รายการสินค้า" : f);
  const unsure = (it.uncertain || []).length ? `<div class="note-line">${ico("warning")} AI อ่านช่องเหล่านี้ไม่ชัด ตรวจกับเอกสาร: ${esc(it.uncertain.map(fieldLabel).join(", "))}</div>` : "";
  const head = blank
    ? `<span class="big">${ico("info")}รอกรอกข้อมูล</span><span class="case">ยังไม่ได้อ่านข้อมูลจากเอกสารนี้</span>`
    : `<span class="big">${ico(STATUS[r.status].level)}${STATUS[r.status].label}</span>${it.case ? `<span class="case">เคสตัวอย่าง: ${esc(it.case)}</span>` : ""}`;
  $("#verdict").className = `card verdict ${blank ? "" : r.status}`;
  $("#verdict").innerHTML = `
    <div class="verdict-head">${head}${stateBadge(it.state)}</div>
    ${blank ? `<p class="hint">โหมดออฟไลน์อ่านเอกสารอัตโนมัติไม่ได้ กด “กรอกข้อมูลจากเอกสาร” แล้วพิมพ์ตามเอกสารด้านซ้าย ระบบจะตรวจให้ทันที</p>`
      : checks.length ? `<ul class="notes">${checks.map((c) => `<li>${ico(LEVEL[c.level])}<div><div class="title">${esc(c.title)}</div>${c.detail ? `<div class="detail">${esc(c.detail)}</div>` : ""}</div></li>`).join("")}</ul>`
      : `<p>ตรงกับ ${esc(r.po?.no)} และใบรับสินค้าทุกรายการ ราคา จำนวน และ VAT ถูกต้อง</p>`}
    ${it.note ? `<div class="note-line">หมายเหตุ: ${esc(it.note)}</div>` : ""}${unsure}
    <div class="actions">${actions}</div>`;

  // ข้อมูลที่อ่านได้
  const lv = fieldLevels(r);
  const vendor = r.vendor && state.master.vendors.find((v) => v.id === r.vendor.id);
  const field = (key, label, value, sub = "", span = false) => {
    const l = lv[key];
    return `<div${span ? ' class="span2"' : ""}><dt>${label}</dt><dd class="${l === "error" ? "error" : ""}">${l && l !== "info" ? ico(LEVEL[l]) : ""}<span>${value || "<span class=\"hint\">–</span>"}</span>${sub ? `<span class="sub">${sub}</span>` : ""}</dd></div>`;
  };
  const taxSub = ex.vendorTaxId ? (isValidTaxId(ex.vendorTaxId) ? "หลักตรวจสอบถูกต้อง" : "หลักตรวจสอบไม่ผ่าน") : "";
  $("#fields").innerHTML = [
    field("vendorName", "ผู้ขาย", esc(ex.vendorName), vendor ? `ทะเบียน ${esc(vendor.id)}` : "", true),
    field("vendorTaxId", "เลขผู้เสียภาษีผู้ขาย", esc(ex.vendorTaxId ? formatTaxId(ex.vendorTaxId) : ""), taxSub),
    field("invoiceNo", "เลขที่ใบแจ้งหนี้", esc(ex.invoiceNo)),
    field("date", "วันที่", esc(thaiDate(ex.date))),
    field("poNo", "อ้างอิง PO", esc(ex.poNo), r.po ? `ลงวันที่ ${thaiDate(r.po.date)}` : ""),
  ].join("");

  // เทียบทีละรายการ
  const lineLevel = (i, sub) => lv[`lines.${i}.${sub}`];
  const worst = (i) => {
    const ls = r.checks.filter((c) => c.field && (c.field === `lines.${i}` || c.field.startsWith(`lines.${i}.`))).map((c) => c.level);
    return ls.includes("error") ? "issue" : ls.includes("warn") ? "minor" : "";
  };
  $("#linesBody").innerHTML = r.lines.length ? r.lines.map((l) => {
    const i = l.index;
    const inv = l.invoice;
    const cls = (sub) => (lineLevel(i, sub) === "error" ? "bad" : lineLevel(i, sub) === "warn" ? "warn" : "");
    const recv = l.po ? `<span class="diff">รับแล้ว ${qty(l.received)}${l.billedBefore ? ` · วางบิลไปแล้ว ${qty(l.billedBefore)}` : ""}</span>` : "";
    const poPrice = l.po ? `<span class="diff">PO ${baht(l.po.price)}${l.priceDiff ? ` · ${l.priceDiff > 0 ? "+" : ""}${l.priceDiffPct}%` : ""}</span>` : "";
    return `<tr class="${worst(i)}">
      <td class="left">${esc(inv.description)}<div class="code">${esc(inv.unit || "")}</div>${l.po ? `<div class="po-m">PO: ${esc(l.po.name)} (${esc(l.po.code)})</div>` : ""}</td>
      <td class="left">${l.po ? `${esc(l.po.name)}<div class="code">${esc(l.po.code)} · ${esc(l.po.unit)}${lineLevel(i, "unit") ? " (หน่วยไม่ตรง)" : ""}</div>` : `<span class="status">${ico(r.po ? "critical" : "info")}${r.po ? "ไม่พบใน PO" : "ไม่มี PO ให้เทียบ"}</span>`}</td>
      <td class="${cls("qty")}">${qty(inv.qty)}${recv}</td>
      <td class="${cls("unitPrice")}">${baht(inv.unitPrice)}${poPrice}</td>
      <td class="${cls("amount")}">${baht(inv.amount)}</td>
    </tr>`;
  }).join("") : `<tr><td colspan="5" class="left hint">ยังไม่มีรายการ</td></tr>`;
  const t = r.totals;
  const tl = (key) => lv[key] === "error";
  $("#totals").innerHTML = `
    <span>รวมก่อน VAT</span><b>${baht(t.subtotal)}</b><em>${tl("subtotal") ? `${ico("critical")}ผลรวมรายการ ${baht(t.sumLines)}` : ""}</em>
    <span>VAT ${state.rules.vatRate}%</span><b>${baht(t.vat)}</b><em>${tl("vat") ? `${ico("critical")}ควรเป็น ${baht(t.expectedVat)}` : ""}</em>
    <span>ยอดสุทธิ</span><b>${baht(t.total)}</b><em>${tl("total") ? `${ico("critical")}ไม่เท่ากับยอด + VAT` : ""}</em>`;

  $("#detailLog").innerHTML = [...it.log].reverse().map((l) => `<li><time>${esc(when(l.at))}</time><div><b>${esc(l.action)}</b>${l.note ? ` <span class="note">· ${esc(l.note)}</span>` : ""}</div></li>`).join("");
}

$("#verdict").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || !current) return;
  const it = current;
  const no = it.extracted.invoiceNo || it.id;
  const act = b.dataset.act;
  if (act === "approve") { approve(state, it.id); commit(`อนุมัติ ${no} แล้ว`); }
  else if (act === "force") openNote({ title: `อนุมัติแม้ไม่ตรง: ${no}`, hint: "ใบนี้มีประเด็นที่ยังไม่ผ่าน ระบุเหตุผลเพื่อเก็บไว้ตรวจสอบภายหลัง", required: true, submit: "อนุมัติ", onSubmit: (note) => { approve(state, it.id, note); commit(`อนุมัติ ${no} แล้ว`); } });
  else if (act === "hold") openNote({ title: `พักไว้: ${no}`, hint: "เช่น รอฝ่ายจัดซื้อยืนยันราคา", required: false, submit: "พักไว้", onSubmit: (note) => { hold(state, it.id, note); commit(`พัก ${no} ไว้แล้ว`); } });
  else if (act === "reopen") { reopen(state, it.id); commit(`${no} กลับเป็นรอตรวจ`); }
  else if (act === "return") openEmail(it);
  else if (act === "edit") openEdit(it);
  else if (act === "receive") openReceipt(it.result.po.no);
  else if (act === "airead") aiReread(it, b);
  else if (act === "remove") {
    if (!confirm(`ลบ ${it.id} (${it.file}) ออกจากคิว?`)) return;
    removeInvoice(state, it.id); idb.del(it.id).catch(() => {});
    save(); location.hash = "#queue"; toast(`ลบ ${it.id} แล้ว`);
  }
});
$("#btnEdit").addEventListener("click", () => current && openEdit(current));

function commit(msg) { save(); render(); if (msg) toast(msg); }

// ---------- ฟอร์ม: หมายเหตุ ----------
let noteHandler = null;
function openNote({ title, hint, required, submit, onSubmit }) {
  const d = $("#noteDialog");
  $("#noteTitle").textContent = title;
  $("#noteHint").textContent = hint;
  $("#noteSubmit").textContent = submit;
  $("#noteError").textContent = "";
  d.querySelector("textarea").value = "";
  d.querySelector("textarea").required = required;
  noteHandler = onSubmit;
  d.showModal();
}
$("#noteForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const note = e.target.note.value;
  try { noteHandler(note); $("#noteDialog").close(); } catch (err) { $("#noteError").textContent = err.message; }
});

// ---------- ฟอร์ม: ส่งกลับผู้ขาย ----------
let emailIssues = null;
function openEmail(it) {
  const d = emailDraft(it, state.master);
  emailIssues = d.issueList;
  $("#btnAiEmail").hidden = !ai.active || !d.issues;
  const f = $("#emailForm");
  f.to.value = d.to; f.subject.value = d.subject; f.body.value = d.body;
  $("#emailError").textContent = "";
  $("#emailDialog").showModal();
}
$("#btnAiEmail").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const it = current, ex = it.extracted;
  btn.disabled = true; btn.classList.add("busy"); btn.textContent = "AI กำลังร่าง…";
  $("#emailError").textContent = "";
  const r = await ai.ask("/api/invoice/email", {
    vendorName: it.result.vendor?.name || ex.vendorName, invoiceNo: ex.invoiceNo, date: thaiDate(ex.date), poNo: ex.poNo,
    buyerName: state.master.buyer.name, issues: emailIssues,
  });
  btn.disabled = false; btn.classList.remove("busy"); btn.textContent = "ให้ AI ร่างใหม่";
  if (!r.ok) { $("#emailError").textContent = `AI ร่างไม่สำเร็จ: ${r.error}`; btn.hidden = !ai.active; return; }
  const f = $("#emailForm");
  f.subject.value = r.data.subject; f.body.value = r.data.body;
  toast(`${modelName(r.data.model)} ร่างอีเมลแล้ว · ${remainingText(ai.status)}`);
});
$("#btnCopy").addEventListener("click", async () => {
  const f = $("#emailForm");
  const text = `ถึง: ${f.to.value}\nเรื่อง: ${f.subject.value}\n\n${f.body.value}`;
  try { await navigator.clipboard.writeText(text); toast("คัดลอกข้อความแล้ว"); }
  catch { f.body.select(); toast("คัดลอกไม่ได้ ให้กด Ctrl+C"); }
});
$("#emailForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const it = current;
  returnToVendor(state, it.id, `อีเมลถึง ${f.to.value || "ผู้ขาย"}: ${f.subject.value}`);
  $("#emailDialog").close();
  commit(`บันทึกว่าส่ง ${it.extracted.invoiceNo || it.id} กลับผู้ขายแล้ว`);
});

// ---------- ฟอร์ม: แก้ไขข้อมูลที่อ่านได้ ----------
let editing = null;
const numOrNull = (s) => { const t = String(s ?? "").replace(/,/g, "").trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : NaN; };
const lineRow = (l = {}) => `<tr>
  <td><input name="description" value="${esc(l.description ?? "")}" aria-label="รายการ"></td>
  <td><input name="unit" value="${esc(l.unit ?? "")}" aria-label="หน่วย"></td>
  <td><input name="qty" inputmode="decimal" value="${l.qty ?? ""}" aria-label="จำนวน"></td>
  <td><input name="unitPrice" inputmode="decimal" value="${l.unitPrice ?? ""}" aria-label="ราคาต่อหน่วย"></td>
  <td><input name="amount" inputmode="decimal" value="${l.amount ?? ""}" aria-label="จำนวนเงิน"></td>
  <td><button type="button" class="link danger" data-del aria-label="ลบรายการ">✕</button></td>
</tr>`;
function openEdit(it) {
  editing = it;
  const ex = { ...blankExtracted(), ...it.extracted };
  const f = $("#editForm");
  $("#editTitle").textContent = `${it.id} · ${it.file}`;
  for (const k of ["vendorName", "vendorTaxId", "invoiceNo", "date", "poNo", "subtotal", "vat", "total"]) f[k].value = ex[k] ?? "";
  $("#vendorNames").innerHTML = state.master.vendors.map((v) => `<option value="${esc(v.name)}">`).join("");
  $("#poNos").innerHTML = state.master.pos.map((p) => `<option value="${esc(p.no)}">`).join("");
  $("#editLines").innerHTML = (ex.lines.length ? ex.lines : [{}]).map(lineRow).join("");
  $("#editError").textContent = "";
  showDoc($("#editDoc"), it, null);
  $("#editDialog").showModal();
}
$("#btnAddLine").addEventListener("click", () => $("#editLines").insertAdjacentHTML("beforeend", lineRow()));
$("#editLines").addEventListener("click", (e) => { if (e.target.closest("[data-del]")) e.target.closest("tr").remove(); });
function readLines() {
  return $$("#editLines tr").map((tr) => {
    const g = (n) => tr.querySelector(`[name=${n}]`).value;
    return { description: g("description").trim(), unit: g("unit").trim(), qty: numOrNull(g("qty")), unitPrice: numOrNull(g("unitPrice")), amount: numOrNull(g("amount")) };
  }).filter((l) => l.description || l.qty != null || l.unitPrice != null || l.amount != null);
}
$("#btnCalc").addEventListener("click", () => {
  const f = $("#editForm");
  let sub = 0;
  for (const tr of $$("#editLines tr")) {
    const q = numOrNull(tr.querySelector("[name=qty]").value), p = numOrNull(tr.querySelector("[name=unitPrice]").value);
    if (q != null && p != null && !Number.isNaN(q) && !Number.isNaN(p)) tr.querySelector("[name=amount]").value = r2(q * p);
    const a = numOrNull(tr.querySelector("[name=amount]").value);
    if (a != null && !Number.isNaN(a)) sub += a;
  }
  sub = r2(sub);
  const vat = r2((sub * state.rules.vatRate) / 100);
  f.subtotal.value = sub; f.vat.value = vat; f.total.value = r2(sub + vat);
});
$("#editForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const lines = readLines();
  const nums = { subtotal: numOrNull(f.subtotal.value), vat: numOrNull(f.vat.value), total: numOrNull(f.total.value) };
  if ([...Object.values(nums), ...lines.flatMap((l) => [l.qty, l.unitPrice, l.amount])].some((n) => Number.isNaN(n))) {
    $("#editError").textContent = "ช่องตัวเลขมีค่าที่ไม่ใช่ตัวเลข";
    return;
  }
  const next = {
    ...editing.extracted,
    vendorName: f.vendorName.value.trim(), vendorTaxId: digitsOnly(f.vendorTaxId.value), invoiceNo: f.invoiceNo.value.trim(),
    date: f.date.value, poNo: f.poNo.value.trim().toUpperCase(), lines, ...nums,
  };
  updateExtracted(state, editing.id, next);
  $("#editDialog").close();
  commit("บันทึกและตรวจใหม่แล้ว");
});

// ---------- ฟอร์ม: บันทึกรับสินค้า ----------
let grPo = null;
function openReceipt(poNo) {
  const po = state.master.pos.find((p) => p.no === poNo);
  grPo = po;
  $("#grTitle").textContent = `${po.no} · ${state.master.vendors.find((v) => v.id === po.vendor)?.name || ""}`;
  const f = $("#grForm");
  f.date.value = new Date().toISOString().slice(0, 10);
  $("#grLines").innerHTML = poLineStatus(state, po).map((l) => `
    <label><span>${esc(l.name)}<span class="sub">${esc(l.code)} · สั่ง ${qty(l.qty)} รับแล้ว ${qty(l.received)} ค้าง ${qty(l.remaining)} ${esc(l.unit)}</span></span>
    <input type="number" min="0" max="${l.remaining}" step="any" name="${esc(l.code)}" value="${l.remaining > 0 ? l.remaining : 0}" ${l.remaining > 0 ? "" : "disabled"}></label>`).join("");
  $("#grError").textContent = "";
  $("#grDialog").showModal();
}
$("#grForm").addEventListener("submit", (e) => {
  e.preventDefault();
  try {
    const lines = $$("#grLines input:not(:disabled)").map((i) => ({ code: i.name, qty: Number(i.value) || 0 }));
    const gr = addReceipt(state, { po: grPo.no, date: e.target.date.value, lines });
    for (const inv of state.invoices.filter((i) => i.extracted.poNo === grPo.no)) inv.log.push({ at: new Date().toISOString(), action: "รับสินค้าเพิ่ม", note: `${gr.no} (${gr.lines.map((l) => `${l.code} × ${qty(l.qty)}`).join(", ")})` });
    $("#grDialog").close();
    commit(`บันทึก ${gr.no} แล้ว ใบแจ้งหนี้ที่อ้าง ${grPo.no} ตรวจใหม่แล้ว`);
  } catch (err) { $("#grError").textContent = err.message; }
});

$$("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

// ---------- โหมด AI ----------
const cfg = window.AI_DASHBOARD_CONFIG || {};
let wasActive = null;
const chatHistory = [];
const ai = createAiMode({ apiBase: cfg.apiBase, project: "invoice", keywordHash: cfg.keywordHash, onChange: () => {
  if (!ai.active) chatHistory.length = 0;
  updateAiUi();
  if (wasActive !== null && wasActive !== ai.active) render();
  wasActive = ai.active;
} });
const mediaTypeOf = (blob, name) => (MEDIA_TYPES.includes(blob.type) ? blob.type
  : /\.pdf$/i.test(name) ? "application/pdf" : /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg");
const toBase64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(",")[1] || "");
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
/** ส่งไฟล์ให้ AI อ่าน: คืน { ok, data: { extracted, uncertain, model } } หรือ { ok: false, error } */
async function aiRead(blob, name) {
  if (blob.size > MAX_FILE_BYTES) return { ok: false, error: "ไฟล์ใหญ่เกิน 5 MB" };
  let data;
  try { data = await toBase64(blob); } catch { return { ok: false, error: "อ่านไฟล์ในเบราว์เซอร์ไม่ได้" }; }
  return ai.ask("/api/invoice/extract", { file: { name, mediaType: mediaTypeOf(blob, name), data } });
}
async function aiReread(it, btn) {
  let blob = null;
  try {
    if (it.fileUrl) { const res = await fetch(it.fileUrl); if (res.ok) blob = await res.blob(); }
    else blob = await idb.get(it.id);
  } catch { /* ไม่มีไฟล์ */ }
  if (!blob) { toast("ไม่มีไฟล์เอกสารในเบราว์เซอร์นี้"); return; }
  btn.disabled = true; btn.classList.add("busy"); btn.textContent = "AI กำลังอ่าน…";
  const r = await aiRead(blob, it.file);
  if (!r.ok) { btn.disabled = false; btn.classList.remove("busy"); btn.textContent = "ให้ AI อ่านเอกสารนี้"; toast(`AI อ่านไม่สำเร็จ: ${r.error}`); render(); return; }
  updateExtracted(state, it.id, { ...it.extracted, ...r.data.extracted }, { action: `อ่านด้วย AI (${modelName(r.data.model)})`, uncertain: r.data.uncertain });
  const n = state.invoices.find((i) => i.id === it.id).log.at(-1);
  commit(n.note === "ข้อมูลตรงกับที่มีอยู่" ? "AI อ่านได้ตรงกับข้อมูลเดิม" : "AI อ่านแล้ว ดูสิ่งที่เปลี่ยนในประวัติ");
}
function updateAiUi() {
  const pill = $("#aiPill");
  pill.className = `pill ${ai.active ? "on" : "off"}`;
  pill.textContent = ai.active ? `AI · ${modelName(ai.model)}${ai.status ? ` · ${remainingText(ai.status)}` : ""}` : "โหมดออฟไลน์";
  $("#chatMode").textContent = ai.active ? `AI จริง · วิเคราะห์ผ่าน MCP server` : "ออฟไลน์ · ไม่เสียค่า AI";
  $("#modeNote").innerHTML = ai.active
    ? `<span class="ico good">✓</span><div><p><b>โหมด AI เปิดอยู่:</b> ${esc(modelName(ai.model))} จะอ่านทุกไฟล์ที่อัปโหลด (ไม่เกิน 5 MB, ครั้งละ 1 โควตา) แล้วกรอกข้อมูลให้ ระบบตรวจกับ PO และใบรับสินค้าต่อทันที</p><p class="hint">${esc(remainingText(ai.status) || "")}</p></div>`
    : `<span class="ico info">i</span><div><p><b>โหมดออฟไลน์:</b> ไฟล์ตัวอย่างด้านล่าง ระบบรู้จักและอ่านข้อมูลให้ทันที ไฟล์อื่นจะเข้าคิวเป็น “รอกรอกข้อมูล” ให้กรอกจากเอกสารเองในหน้ารายละเอียด</p><p>อยากให้ AI อ่านเอกสารให้ <button type="button" class="link" data-ai-open>เปิดโหมด AI ›</button></p></div>`;
}
function openAiDialog() {
  const on = ai.active;
  $("#aiOff").hidden = on; $("#aiOn").hidden = !on;
  $("#btnAiOn").hidden = on; $("#btnAiOff").hidden = !on;
  $("#aiOnText").textContent = on ? `เปิดอยู่: ${modelName(ai.model)} · ${remainingText(ai.status) || ""}` : "";
  $("#aiError").textContent = "";
  $("#aiForm").keyword.value = "";
  $("#aiDialog").showModal();
}
$("#aiPill").addEventListener("click", openAiDialog);
document.addEventListener("click", (e) => { if (e.target.closest("[data-ai-open]")) openAiDialog(); });
$("#btnAiOff").addEventListener("click", () => { ai.lock(); $("#aiDialog").close(); toast("กลับเป็นโหมดออฟไลน์แล้ว"); });
$("#aiForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = e.target.keyword.value.trim();
  if (!text || !(await ai.isKeyword(text))) { $("#aiError").textContent = "คีย์เวิร์ดไม่ถูกต้อง"; return; }
  const btn = $("#btnAiOn");
  btn.disabled = true; btn.textContent = "กำลังเชื่อมต่อ…";
  const r = await ai.unlock(text);
  btn.disabled = false; btn.textContent = "เปิดโหมด AI";
  if (!r.ok) { $("#aiError").textContent = r.message; return; }
  $("#aiDialog").close();
  toast(`เปิดโหมด AI แล้ว · ${remainingText(ai.status)}`);
});

// ---------- อัปโหลด ----------
const MAX_BYTES = 10 * 1024 * 1024;
const OK_TYPE = /\.(pdf|jpe?g|png|webp)$/i;
function renderUpload() {
  if ($("#sampleList").childElementCount) return;
  $("#sampleList").innerHTML = SAMPLE_INVOICES.map((s) => `
    <div class="sample-doc">
      <b>${esc(s.file)}</b>
      <span>${esc(s.case)}</span>
      <span class="hint">${esc(s.doc.invoiceNo)} · ${esc(s.doc.vendorName)}</span>
      <div class="row"><a href="samples/${esc(s.file)}" target="_blank" rel="noopener">เปิดดู</a> · <a href="samples/${esc(s.file)}" download>ดาวน์โหลด</a></div>
    </div>`).join("");
}
async function handleFiles(files) {
  const out = [];
  const show = () => {
    $("#uploadResult").innerHTML = out.map((o) => `<li class="${o.busy ? "busy" : ""}">${ico(o.level)}<div><div class="title">${esc(o.title)}</div><div class="detail">${esc(o.detail)}${o.link ? `<a href="${o.link}">${o.linkText} ›</a>` : ""}</div></div></li>`).join("");
  };
  for (const file of files) {
    if (!OK_TYPE.test(file.name)) { out.push({ level: "critical", title: file.name, detail: "รองรับเฉพาะ PDF, JPG, PNG, WEBP" }); show(); continue; }
    if (file.size > MAX_BYTES) { out.push({ level: "critical", title: file.name, detail: "ไฟล์ใหญ่เกิน 10 MB" }); show(); continue; }
    const row = { level: "info", title: file.name, detail: "" };
    out.push(row);
    // โหมด AI: ให้ Claude อ่าน ถ้าไม่สำเร็จ (โควตาเต็ม ติดต่อไม่ได้) ใช้ทางออฟไลน์ต่อ
    let read = null, aiNote = "";
    if (ai.active) {
      if (file.size > MAX_FILE_BYTES) aiNote = "ไฟล์ใหญ่เกิน 5 MB ที่ AI อ่านได้ · ";
      else {
        Object.assign(row, { busy: true, detail: `${modelName(ai.model)} กำลังอ่าน (ถ้า server เพิ่งตื่นอาจรอราว 1 นาที)` });
        show();
        const r = await aiRead(file, file.name);
        row.busy = false;
        if (r.ok) read = r.data;
        else aiNote = `AI อ่านไม่สำเร็จ: ${r.error} · `;
      }
    }
    const inv = addUpload(state, read
      ? { name: file.name, extracted: read.extracted, uncertain: read.uncertain, note: `อ่านด้วย AI (${modelName(read.model)})` }
      : { name: file.name });
    try { await idb.put(inv.id, file); } catch { urlCache.set(inv.id, URL.createObjectURL(file)); aiNote += "เก็บไฟล์ในเบราว์เซอร์ไม่ได้ จะดูเอกสารไม่ได้หลังรีเฟรช · "; }
    const it = evaluate(state).find((i) => i.id === inv.id);
    const blank = !inv.extracted.invoiceNo && !inv.extracted.lines.length;
    const how = read ? `AI อ่านแล้ว${read.uncertain.length ? ` (ไม่แน่ใจ ${read.uncertain.length} ช่อง)` : ""}` : "ไฟล์ตัวอย่างที่ระบบรู้จัก อ่านข้อมูลแล้ว";
    Object.assign(row, blank
      ? { level: "info", title: `${inv.id} · ${file.name}`, detail: `${aiNote}เข้าคิวแล้ว รอกรอกข้อมูลจากเอกสาร`, link: `#inv/${inv.id}`, linkText: "กรอกข้อมูล" }
      : { level: STATUS[it.result.status].level, title: `${inv.id} · ${file.name}`, detail: `${aiNote}${how} · ผลตรวจ: ${STATUS[it.result.status].label}`, link: `#inv/${inv.id}`, linkText: "เปิดดู" });
    save();
    show();
  }
  state.sample = state.sample && state.invoices.every((i) => i.source === "sample" || SAMPLE_INVOICES.some((s) => s.file === i.file));
  save();
  const pending = evaluate(state).filter((i) => i.state === "pending").length;
  $("#tabCount").textContent = pending ? String(pending) : "";
}
$("#fileInput").addEventListener("change", (e) => { handleFiles([...e.target.files]); e.target.value = ""; });
const drop = $("#drop");
drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#fileInput").click(); } });
["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => handleFiles([...e.dataTransfer.files]));

// ---------- ข้อมูลหลัก ----------
let masterTab = "pos";
function renderMaster(tab, items) {
  masterTab = tab;
  $$("#masterTabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.m === tab)));
  const m = state.master;
  const vName = (id) => m.vendors.find((v) => v.id === id)?.name || id;
  const box = $("#masterBody");
  if (tab === "pos") {
    box.innerHTML = `<div class="card-head"><h2>ใบสั่งซื้อ (PO)</h2><p class="hint">สั่ง / รับเข้าจริง / วางบิลที่อนุมัติแล้ว ของแต่ละรายการ</p></div>` + m.pos.map((po) => {
      const lines = poLineStatus(state, po);
      const invs = items.filter((i) => i.extracted.poNo === po.no);
      const open = lines.some((l) => l.remaining > 0);
      return `<div class="po-block">
        <div class="po-head"><b>${esc(po.no)}</b><span class="hint">${esc(vName(po.vendor))} · ${thaiDate(po.date)}</span>
          ${invs.map((i) => `<a href="#inv/${esc(i.id)}" class="status">${ico(STATUS[i.result.status].level)}${esc(i.extracted.invoiceNo)}</a>`).join(" ")}
          ${open ? `<button type="button" class="btn ghost small" data-gr="${esc(po.no)}">บันทึกรับสินค้า</button>` : ""}</div>
        <div class="table-wrap"><table>
          <thead><tr><th>รหัส</th><th class="left">สินค้า</th><th>ราคา/หน่วย</th><th>สั่ง</th><th>รับแล้ว</th><th>วางบิลแล้ว</th><th>ค้างรับ</th></tr></thead>
          <tbody>${lines.map((l) => `<tr><td>${esc(l.code)}</td><td class="left">${esc(l.name)}</td><td>${baht(l.price)}</td><td>${qty(l.qty)} ${esc(l.unit)}</td><td>${qty(l.received)}</td><td>${qty(l.billed)}</td><td>${l.remaining > 0 ? `<b>${qty(l.remaining)}</b>` : "–"}</td></tr>`).join("")}</tbody>
        </table></div></div>`;
    }).join("");
  } else if (tab === "receipts") {
    box.innerHTML = `<div class="card-head"><h2>ใบรับสินค้า (GR)</h2><p class="hint">จำนวนที่รับเข้าคลังจริง ใช้เทียบกับจำนวนที่วางบิล</p></div>
      <div class="table-wrap"><table><thead><tr><th>เลขที่</th><th class="left">PO</th><th class="left">ผู้ขาย</th><th>วันที่รับ</th><th class="left">รายการ</th></tr></thead><tbody>
      ${[...m.receipts].reverse().map((g) => {
        const po = m.pos.find((p) => p.no === g.po);
        return `<tr><td>${esc(g.no)}</td><td class="left">${esc(g.po)}</td><td class="left">${esc(vName(po?.vendor))}</td><td>${thaiDate(g.date)}</td><td class="left">${g.lines.map((l) => `${esc(po?.lines.find((x) => x.code === l.code)?.name || l.code)} × ${qty(l.qty)}`).join("<br>")}</td></tr>`;
      }).join("")}</tbody></table></div>`;
  } else if (tab === "vendors") {
    box.innerHTML = `<div class="card-head"><h2>ทะเบียนผู้ขาย</h2><p class="hint">ใช้ตรวจเลขผู้เสียภาษีกับชื่อผู้ขาย (ข้อมูลสมมติ)</p></div>
      <div class="table-wrap"><table><thead><tr><th>รหัส</th><th class="left">ชื่อ</th><th class="left">เลขผู้เสียภาษี</th><th class="left">อีเมลบัญชี</th><th>PO</th><th>ใบแจ้งหนี้ในคิว</th></tr></thead><tbody>
      ${m.vendors.map((v) => `<tr><td>${esc(v.id)}</td><td class="left">${esc(v.name)}</td><td class="left">${esc(formatTaxId(v.taxId))}</td><td class="left">${esc(v.email)}</td><td>${m.pos.filter((p) => p.vendor === v.id).length}</td><td>${items.filter((i) => i.result.vendor?.id === v.id).length}</td></tr>`).join("")}
      </tbody></table></div>`;
  } else if (tab === "approved") {
    const list = approvedList(state);
    box.innerHTML = `<div class="card-head"><h2>ใบแจ้งหนี้ที่อนุมัติแล้ว</h2><p class="hint">ใช้ตรวจใบซ้ำ และนับจำนวนที่วางบิลไปแล้ว</p></div>
      <div class="table-wrap"><table><thead><tr><th>เลขที่</th><th class="left">ผู้ขาย</th><th class="left">PO</th><th>วันที่</th><th>ยอดสุทธิ</th><th class="left">ที่มา</th></tr></thead><tbody>
      ${list.map((a) => `<tr><td>${esc(a.invoiceNo)}</td><td class="left">${esc(vName(a.vendor))}</td><td class="left">${esc(a.po || "–")}</td><td>${thaiDate(a.date)}</td><td>${baht(a.total)}</td><td class="left">${a.id ? `<a href="#inv/${esc(a.id)}">${esc(a.id)}</a>` : "<span class=\"hint\">ก่อนเริ่มใช้ระบบ</span>"}</td></tr>`).join("")}
      </tbody></table></div>`;
  } else {
    const r = state.rules;
    box.innerHTML = `<div class="card-head"><h2>เกณฑ์ตรวจ</h2><p class="hint">เปลี่ยนแล้วตรวจทุกใบใหม่ทันที</p></div>
      <form class="rules-form" id="rulesForm">
        <label>ราคาต่างจาก PO ได้ไม่เกิน (%)<input name="priceTolPct" type="number" min="0" max="20" step="0.1" value="${r.priceTolPct}"><span class="hint">เกินนี้ถือว่า “ไม่ตรง” ถ้าไม่เกินถือว่า “ต่างเล็กน้อย”</span></label>
        <label>หรือไม่เกิน (บาทต่อหน่วย)<input name="priceTolAbs" type="number" min="0" max="1000" step="0.5" value="${r.priceTolAbs}"><span class="hint">ใช้ค่าที่มากกว่าระหว่าง % กับบาท</span></label>
        <label>ยอดเงินปัดเศษคลาดได้ (บาท)<input name="amountTol" type="number" min="0" max="100" step="0.01" value="${r.amountTol}"><span class="hint">ใช้กับยอดรายการ ยอดรวม VAT และยอดสุทธิ</span></label>
        <label>อัตรา VAT (%)<input name="vatRate" type="number" min="0" max="30" step="0.5" value="${r.vatRate}"><span class="hint">ภาษีมูลค่าเพิ่ม</span></label>
        <div class="row"><button type="submit" class="btn">บันทึก</button><button type="button" class="btn ghost" id="rulesDefault">ค่าเริ่มต้น</button></div>
      </form>`;
    $("#rulesForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      state.rules = Object.fromEntries(Object.keys(DEFAULT_RULES).map((k) => [k, Math.max(0, Number(f[k].value) || 0)]));
      commit("บันทึกเกณฑ์แล้ว ตรวจทุกใบใหม่");
    });
    $("#rulesDefault").addEventListener("click", () => { state.rules = { ...DEFAULT_RULES }; commit("กลับเป็นเกณฑ์เริ่มต้นแล้ว"); });
  }
}
$("#masterTabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-m]");
  if (b) { masterTab = b.dataset.m; renderMaster(masterTab, evaluate(state)); }
});
$("#masterBody").addEventListener("click", (e) => { const b = e.target.closest("[data-gr]"); if (b) openReceipt(b.dataset.gr); });

// ---------- รายงาน ----------
function renderReport(items) {
  const d = reportData(items);
  const tile = (label, value, unit, foot, level) => `<div class="card kpi"><div class="label">${level ? ico(level) : ""}${label}</div><div class="value">${value}<small>${unit}</small></div><div class="foot">${foot}</div></div>`;
  $("#reportKpis").innerHTML = [
    tile("ใบแจ้งหนี้ที่ตรวจ", d.n, "ใบ", `ยอดรวม ${baht(d.total)} บาท`),
    tile("ตรงอัตโนมัติ", d.autoRate, "%", `${d.count.match} จาก ${d.n} ใบ ไม่ต้องตรวจเพิ่ม`, "good"),
    tile("อนุมัติแล้ว", d.byState.approved.n, "ใบ", `${baht(d.byState.approved.total)} บาท`),
    tile("พักจ่าย (ไม่ตรง)", baht(d.held), "บาท", `${d.count.mismatch} ใบ รอแก้ไข`, "critical"),
  ].join("");
  const pct = (n) => (d.n ? (n / d.n) * 100 : 0);
  $("#statusBar").innerHTML = `
    <div class="stackbar" role="img" aria-label="ตรง ${d.count.match} ต่างเล็กน้อย ${d.count.minor} ไม่ตรง ${d.count.mismatch}">
      ${["match", "minor", "mismatch"].filter((k) => d.count[k]).map((k) => `<span class="${k}" style="width:${pct(d.count[k])}%"></span>`).join("")}
    </div>
    <div class="stack-legend">${["match", "minor", "mismatch"].map((k) => `<span class="status">${ico(STATUS[k].level)}${STATUS[k].label} <b>${d.count[k]}</b> ใบ (${Math.round(pct(d.count[k]))}%)</span>`).join("")}</div>`;
  const box = $("#reportCharts");
  destroyIn(box);
  box.innerHTML = "";
  if (d.problems.length) box.append(chartCard({ type: "horizontal_bar", title: "ประเด็นที่พบบ่อย", labels: d.problems.map((p) => p[0]), series: [{ name: "จำนวนใบ", values: d.problems.map((p) => p[1]) }], metric_label: "จำนวน (ใบ)", integer: true }));
  const nErp = items.filter((i) => i.state === "approved").length;
  $("#erpCount").textContent = `(${nErp} ใบ)`;
  if (d.heldByVendor.length) box.append(chartCard({ type: "horizontal_bar", title: "ยอดพักจ่ายตามผู้ขาย", labels: d.heldByVendor.map((p) => p[0].replace(/^(บริษัท|ห้างหุ้นส่วนจำกัด)\s*|\s*จำกัด$/g, "")), series: [{ name: "ยอดพักจ่าย", values: d.heldByVendor.map((p) => p[1]) }], metric_label: "ยอดเงิน (บาท)" }));
  $("#logBody").innerHTML = d.log.slice(0, 200).map((l) => `<tr><td>${esc(when(l.at))}</td><td><a href="#inv/${esc(l.id)}">${esc(l.invoiceNo || l.id)}</a></td><td>${esc(l.action)}</td><td>${esc(l.note)}</td></tr>`).join("");
}

// ---------- เมนูข้อมูล ----------
$("#btnReset").addEventListener("click", async () => {
  if (!confirm("โหลดชุดตัวอย่าง 10 ใบใหม่? สิ่งที่แก้ไขและไฟล์ที่อัปโหลดจะหายทั้งหมด")) return;
  state = sampleState(); await idb.clear().catch(() => {}); urlCache.clear();
  $(".menu").open = false; $("#docView").dataset.id = ""; save(); location.hash = "#queue"; render(); toast("โหลดตัวอย่างใหม่แล้ว");
});
$("#btnClear").addEventListener("click", async () => {
  if (!confirm("ล้างใบแจ้งหนี้ทั้งหมดในเบราว์เซอร์นี้?")) return;
  state = { ...sampleState(), invoices: [], seq: 0, sample: false }; await idb.clear().catch(() => {}); urlCache.clear();
  $(".menu").open = false; $("#docView").dataset.id = ""; save(); location.hash = "#queue"; render(); toast("ล้างข้อมูลแล้ว");
});
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-action=sample]")) { state = sampleState(); save(); location.hash = "#queue"; render(); }
  const menu = $(".menu");
  if (menu.open && !e.target.closest(".menu")) menu.open = false;
});

// ---------- แชทถามเรื่องคิว ----------
// ปกติตอบแบบออฟไลน์ (lib/invoice-assistant.js) พิมพ์คีย์เวิร์ดหรือเปิดโหมด AI เพื่อให้ Claude ตอบผ่าน Invoice MCP server
// โหมด AI ส่งคิวใบแจ้งหนี้ (ข้อมูลที่อ่านได้ + ข้อมูลหลัก ไม่ส่งไฟล์และประวัติ) ไปพร้อมคำถาม backend คำนวณแล้วทิ้ง ไม่เก็บ
$("#examples").innerHTML = INVOICE_EXAMPLES.map((q) => `<button type="button">${esc(q)}</button>`).join("");
$("#examples").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  $("#question").value = e.target.textContent;
  $("#askForm").requestSubmit();
});

/** ข้อความคำตอบ: **ตัวหนา** และลิงก์เลขที่ใบแจ้งหนี้ไปหน้ารายละเอียด */
function richText(t) {
  let html = esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const ids = new Map();
  for (const inv of state.invoices) {
    if (inv.extracted.invoiceNo?.length >= 4) ids.set(esc(inv.extracted.invoiceNo), inv.id);
    ids.set(esc(inv.id), inv.id);
  }
  const keys = [...ids.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (keys.length) html = html.replace(new RegExp(`(?<![\\w-])(${keys.join("|")})(?![\\w-])`, "g"), (m) => `<a href="#inv/${encodeURIComponent(ids.get(m))}">${m}</a>`);
  return html;
}
function bubble(cls, html) {
  const el = document.createElement("div");
  el.className = cls;
  el.innerHTML = html;
  $("#conversation").append(el);
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return el;
}
function showAnswer(el, out, stepsLabel, tag) {
  el.className = "msg-a";
  el.innerHTML = `${tag ? `<div class="mode-tag">${esc(tag)}</div>` : ""}<div class="text">${richText(out.answer)}</div>`;
  if (out.charts?.length) {
    const box = document.createElement("div");
    box.className = "charts";
    box.append(...out.charts.map((c) => chartCard({ ...c, integer: c.integer ?? /ใบ/.test(c.metric_label || "") })));
    el.append(box);
  }
  if (out.steps?.length) {
    const steps = out.steps.map((x) => `<li><b>${esc(x.tool)}</b> <code>${esc(JSON.stringify(x.input))}</code></li>`).join("");
    el.insertAdjacentHTML("beforeend", `<details class="steps"><summary>${stepsLabel} ${out.steps.length} ครั้ง</summary><ol>${steps}</ol></details>`);
  }
}
const OFFLINE_TAG = "ออฟไลน์ · ตอบด้วยสคริปต์จากข้อมูลบนหน้านี้ ไม่ได้เรียก AI";
const answerOffline = (el, q, note) =>
  showAnswer(el, answerInvoice(q, evaluate(state), state), "สคริปต์คำนวณ", note ? `${note} · ${OFFLINE_TAG}` : OFFLINE_TAG);
const askPayload = () => ({
  state: {
    rules: state.rules,
    master: { vendors: state.master.vendors.map(({ id, name, taxId }) => ({ id, name, taxId })), pos: state.master.pos, receipts: state.master.receipts, history: state.master.history },
    invoices: state.invoices.map(({ id, state: st, note, extracted, approvedRecord }) => ({ id, state: st, note, extracted, approvedRecord })),
  },
});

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
      el.innerHTML = `<div class="text">เปิดโหมด AI จริงแล้ว: <strong>${esc(modelName(ai.model))}</strong> ตอบผ่าน Invoice MCP server
${esc(remainingText(ai.status))} ใช้โควตาเดียวกับการอ่านเอกสารและร่างอีเมล</div>`;
      return;
    }
    if (!ai.active) return answerOffline(bubble("msg-a", ""), q);

    const el = bubble("msg-a", `<div class="text thinking">AI กำลังดูคิวใบแจ้งหนี้</div>`);
    const r = await ai.ask("/api/invoice/ask", { question: q, history: chatHistory, ...askPayload() });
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

// ---------- ส่งออก CSV ----------
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-export]");
  if (!b) return;
  $(".menu").open = false;
  const items = evaluate(state);
  if (b.dataset.export === "erp") {
    const n = erpRows(items, state.rules).length;
    if (!n) { toast("ยังไม่มีใบที่อนุมัติแล้ว ไฟล์ตั้งหนี้ส่งออกเฉพาะใบที่อนุมัติ"); return; }
    download(`ap-invoice-${stamp()}.csv`, erpCsv(items, state.rules));
    toast(`ส่งออกแล้ว ${items.filter((i) => i.state === "approved").length} ใบ (${n} รายการ)`);
  } else {
    if (!items.length) { toast("ยังไม่มีใบแจ้งหนี้ในคิว"); return; }
    download(`invoice-queue-${stamp()}.csv`, queueCsv(items));
    toast(`ส่งออกสถานะ ${items.length} ใบแล้ว`);
  }
});

updateAiUi();
render();
ai.checkStatus();
