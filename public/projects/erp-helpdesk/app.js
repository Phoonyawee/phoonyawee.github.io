// AI ERP Helpdesk: หน้าเว็บ (โหมดออฟไลน์ ทำงานในเบราว์เซอร์ทั้งหมด)
// ตรรกะอยู่ใน lib/ (ใช้ร่วมกับ Node และชุดทดสอบ) ไฟล์นี้ดูแลเฉพาะหน้าจอ การเก็บข้อมูล และการกดปุ่ม
import { MODULES, CATEGORIES, PRIORITIES, STATUSES, AGENTS, DONE } from "./lib/catalog.js";
import { durationText } from "./lib/sla.js";
import { triage } from "./lib/triage.js";
import { REQUESTERS } from "./lib/ticket-data.js";
import { KB } from "./lib/kb-data.js";
import {
  ME, clockNow, advanceClock, sampleState, createTicket, reply, requesterReply, setStatus, updateTriage,
  applyAiTriage, kbIndex, suggestKb, linkKb, kbReply, addKb, kbDraftFrom, evaluate, isOpen, sortQueue, queueClock, reportData, fieldText, FIELD_NAMES,
} from "./lib/workflow.js";
import { chartCard, destroyIn, registerEntities } from "./charts.js";
import { createAiMode, modelName, remainingText } from "./lib/ai-mode.js";
import { ticketForAi, conversationForAi, MAX_IMAGE_BYTES, MAX_IMAGES } from "./lib/ai-prompts.js";
import { helpdeskPayload } from "./lib/insights.js";
import { answerHelpdesk, HELPDESK_EXAMPLES } from "./lib/helpdesk-assistant.js";
import { ticketsCsv, kbCsv, localTime } from "./lib/export.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = "Asia/Bangkok";
const when = (iso) => new Date(iso).toLocaleString("th-TH", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const whenLong = (iso) => new Date(iso).toLocaleString("th-TH", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayLabel = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("th-TH", { timeZone: "UTC", day: "numeric", month: "short" });
const ICON = { good: "✓", warning: "!", critical: "✕", info: "i" };
const ico = (level) => `<span class="ico ${level}" aria-hidden="true">${ICON[level]}</span>`;
// คะแนนความคล้าย (cosine ของตัวอักษร 3 ตัว) ค่าดิบมักต่ำ แสดงเป็นระดับแทนเปอร์เซ็นต์ จะได้ไม่เข้าใจผิด
const matchLabel = (s) => (s >= 0.3 ? "ตรงมาก" : s >= 0.18 ? "น่าจะเกี่ยว" : "อาจเกี่ยว");
const agentName = (id) => AGENTS.find((a) => a.id === id)?.name ?? id;
const prio = (p, long = false) => `<span class="prio ${p}">${p}${long ? ` <small>${PRIORITIES[p].name}</small>` : ""}</span>`;
const stBadge = (s) => `<span class="st ${s}">${STATUSES[s]}</span>`;
const options = (obj, sel) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === sel ? " selected" : ""}>${esc(v)}</option>`).join("");
const moduleOptions = (sel) => options(Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [k, v.name])), sel);
const prioOptions = (sel) => options(Object.fromEntries(Object.keys(PRIORITIES).map((p) => [p, `${p} ${PRIORITIES[p].name}`])), sel);
const agentOptions = (sel) => options(Object.fromEntries(AGENTS.map((a) => [a.id, a.name])), sel);

// ---------- เก็บข้อมูล: สถานะใน localStorage, รูปที่แนบใน IndexedDB ----------
const KEY = "erp-helpdesk:v1";
let state = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version === 1 && Array.isArray(s.tickets) && Array.isArray(s.kb) && s.clock?.base) return s;
  } catch { /* ข้อมูลเสีย เริ่มใหม่ */ }
  return sampleState();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { toast("บันทึกในเบราว์เซอร์ไม่สำเร็จ (พื้นที่เต็ม?)"); }
}
const now = () => clockNow(state);

const idb = (() => {
  let dbp;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("erp-helpdesk", 1);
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
    clear: () => tx("readwrite", (s) => s.clear()),
  };
})();
const urlCache = new Map();
async function attachmentUrl(a) {
  if (a.url) return a.url;
  if (urlCache.has(a.key)) return urlCache.get(a.key);
  try {
    const blob = await idb.get(a.key);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urlCache.set(a.key, url);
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
function act(fn, ok) {
  try { const r = fn(); save(); if (ok) toast(ok); render(); return r; } catch (e) { toast(e.message); return null; }
}

// ---------- เส้นทางหน้า ----------
const route = () => {
  const [page, arg] = location.hash.replace(/^#/, "").split("/");
  return { page: page || "queue", arg: arg ? decodeURIComponent(arg) : null };
};
let lastPage = "";
function render() {
  const { page, arg } = route();
  const t = now();
  const items = evaluate(state, t);
  $("#sampleBadge").hidden = !state.sample;
  renderClock();
  const urgent = items.filter((it) => isOpen(it) && ["breached", "at_risk"].includes(queueClock(it).state)).length;
  $("#tabCount").textContent = urgent ? String(urgent) : "";
  const tab = page === "t" ? "queue" : page;
  $$(".tabs a").forEach((a) => (a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $$(".view").forEach((v) => { v.hidden = true; });
  const views = { queue: renderQueue, t: renderTicket, new: renderNew, kb: renderKb, report: renderReport, ask: renderAsk };
  const view = views[page] ? page : "queue";
  $(`#view-${view === "t" ? "ticket" : view}`).hidden = false;
  views[view](items, arg, t);
  const key = `${page}/${arg}`;
  if (key !== lastPage) { window.scrollTo(0, 0); lastPage = key; }
}
window.addEventListener("hashchange", render);

function renderClock() {
  const t = now();
  const simulated = Math.abs(Date.parse(t) - Date.now()) > 60_000;
  $("#clock").innerHTML = `เวลา${simulated ? "จำลอง" : ""} <b>${esc(whenLong(t))}</b>`;
}

// ---------- ชิป SLA ----------
function slaChip(it) {
  const c = queueClock(it);
  const pct = Math.min(100, Math.max(0, c.pct));
  const meter = (lvl) => `<div class="meter ${lvl}"><span style="width:${pct}%"></span></div>`;
  if (!isOpen(it)) {
    const ok = c.state === "met";
    return `<div class="sla ${c.state}"><span class="txt">${ico(ok ? "good" : "critical")}${ok ? "ทันเวลา" : "เกิน SLA"}</span><span class="kind">แก้ไขใน ${durationText(c.used)}</span></div>`;
  }
  const kind = c.kind === "response" ? "ตอบครั้งแรก" : "แก้ไข";
  if (c.state === "paused") return `<div class="sla paused"><span class="txt">${ico("info")}หยุดนับ</span><span class="kind">รอผู้แจ้ง · เหลือ ${durationText(c.left)}</span></div>`;
  if (c.state === "breached") return `<div class="sla breached"><span class="txt">${ico("critical")}เกิน ${durationText(-c.left)}</span>${meter("critical")}<span class="kind">${kind}</span></div>`;
  const warn = c.state === "at_risk";
  return `<div class="sla ${c.state}"><span class="txt">${warn ? ico("warning") : ""}เหลือ ${durationText(c.left)}</span>${meter(warn ? "warning" : "")}<span class="kind">${kind}</span></div>`;
}

// ---------- คิวงาน ----------
const filters = { status: "open", module: "", priority: "", agent: "", text: "", flag: "" };
let queueIds = [];
const FLAGS = {
  open: { label: "งานเปิดอยู่", test: (it) => isOpen(it) },
  breached: { label: "เกิน SLA", test: (it) => isOpen(it) && queueClock(it).state === "breached", level: "critical" },
  at_risk: { label: "ใกล้เกิน SLA", test: (it) => isOpen(it) && queueClock(it).state === "at_risk", level: "warning" },
  new: { label: "ยังไม่ได้ตอบ", test: (it) => isOpen(it) && !it.respondedAt },
  waiting: { label: "รอผู้แจ้ง", test: (it) => it.status === "waiting", level: "info" },
};
function initQueueFilters() {
  $("#fStatus").innerHTML = `<option value="open">ยังไม่เสร็จ</option><option value="">ทั้งหมด</option>${options(STATUSES)}`;
  $("#fModule").insertAdjacentHTML("beforeend", moduleOptions());
  $("#fPriority").insertAdjacentHTML("beforeend", prioOptions());
  $("#fAgent").insertAdjacentHTML("beforeend", agentOptions());
  const bind = (id, k) => $(id).addEventListener("input", (e) => { filters[k] = e.target.value; if (k !== "text") filters.flag = ""; render(); });
  bind("#fStatus", "status"); bind("#fModule", "module"); bind("#fPriority", "priority"); bind("#fAgent", "agent"); bind("#fText", "text");
}
function renderQueue(items) {
  const counts = Object.fromEntries(Object.entries(FLAGS).map(([k, f]) => [k, items.filter(f.test).length]));
  $("#kpis").innerHTML = Object.entries(FLAGS).map(([k, f]) => `
    <button type="button" class="card kpi click${filters.flag === k ? " on" : ""}" data-flag="${k}" aria-pressed="${filters.flag === k}">
      <span class="label">${f.level ? ico(f.level) : ""}${f.label}</span>
      <span class="value">${counts[k]}<small>เรื่อง</small></span>
    </button>`).join("");
  $$("#kpis [data-flag]").forEach((b) => b.addEventListener("click", () => {
    filters.flag = filters.flag === b.dataset.flag ? "" : b.dataset.flag;
    if (filters.flag) filters.status = "";
    else filters.status = "open";
    render();
  }));
  $("#fStatus").value = filters.status;
  const q = filters.text.trim().toLowerCase();
  const list = sortQueue(items).filter((it) =>
    (!filters.flag || FLAGS[filters.flag].test(it))
    && (!filters.status || (filters.status === "open" ? isOpen(it) : it.status === filters.status))
    && (!filters.module || it.module === filters.module)
    && (!filters.priority || it.priority === filters.priority)
    && (!filters.agent || it.assignee === filters.agent)
    && (!q || `${it.id} ${it.subject} ${it.requester.name} ${it.requester.dept}`.toLowerCase().includes(q)));
  queueIds = list.map((it) => it.id);
  $("#queueBody").innerHTML = list.map((it) => {
    const c = isOpen(it) ? queueClock(it).state : "done";
    return `<tr class="${c}" data-id="${it.id}" tabindex="0">
      <td><b>${it.id}</b><br><small class="hint">${esc(when(it.createdAt))}</small></td>
      <td class="left subj">${esc(it.subject)}${it.attachments.length ? `<span class="clip" title="มีไฟล์แนบ">📎${it.attachments.length}</span>` : ""}<small>${esc(it.requester.name)} · ${esc(it.requester.dept)}</small></td>
      <td class="left hide-m"><span class="mod">${esc(MODULES[it.module].short)}</span></td>
      <td class="left">${prio(it.priority)}</td>
      <td class="left hide-m">${esc(agentName(it.assignee))}</td>
      <td class="left">${stBadge(it.status)}</td>
      <td class="left">${slaChip(it)}</td>
    </tr>`;
  }).join("");
  const empty = $("#queueEmpty");
  empty.hidden = list.length > 0;
  empty.innerHTML = state.tickets.length ? "ไม่มีเรื่องตามตัวกรองนี้" : `ยังไม่มีเรื่องในระบบ <a href="#new">แจ้งเรื่องใหม่</a> หรือเลือก “โหลดตัวอย่างใหม่” จากเมนูข้อมูล`;
  $$("#queueBody tr").forEach((tr) => {
    const go = () => { location.hash = `#t/${tr.dataset.id}`; };
    tr.addEventListener("click", go);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  });
}

// ---------- รายละเอียดเรื่อง ----------
let replyDraft = { id: null, text: "", internal: false };
function eventHtml(e, t) {
  const who = (by) => esc(agentName(by));
  switch (e.type) {
    case "created": return `<li class="ev">
      <div class="who"><b>${esc(e.by)}</b><span>${esc(t.requester.dept)}</span><time>${esc(when(e.at))}</time></div>
      <div class="bubble">${esc(e.text) || '<span class="hint">(ไม่มีรายละเอียด)</span>'}</div>
      ${t.attachments.length ? `<div class="shots">${t.attachments.map((a, i) => `<a data-att="${i}" target="_blank" rel="noopener" title="${esc(a.name)}"><span class="file">📎 ${esc(a.name)}</span></a>`).join("")}</div>` : ""}</li>`;
    case "reply": return e.agent
      ? `<li class="ev agent"><div class="who"><time>${esc(when(e.at))}</time><b>${who(e.by)}</b><span>ทีม support</span></div><div class="bubble">${esc(e.text)}</div></li>`
      : `<li class="ev"><div class="who"><b>${esc(e.by)}</b><span>ผู้แจ้ง</span><time>${esc(when(e.at))}</time></div><div class="bubble">${esc(e.text)}</div></li>`;
    case "note": return `<li class="ev agent note"><div class="who"><time>${esc(when(e.at))}</time><b>${who(e.by)}</b><span>บันทึกภายใน (ผู้แจ้งไม่เห็น)</span></div><div class="bubble">${esc(e.text)}</div></li>`;
    case "status": return `<li class="ev sys"><div class="bubble">${esc(when(e.at))} · ${who(e.by)} เปลี่ยนสถานะเป็น <b>${STATUSES[e.to]}</b>${e.note ? ` — ${esc(e.note)}` : ""}</div></li>`;
    case "triage": return `<li class="ev sys"><div class="bubble"><details><summary>${esc(when(e.at))} · ${e.source === "ai" ? `AI คัดแยก (${esc(modelName(e.model))})${e.changes?.length ? `: ${e.changes.map((c) => `${FIELD_NAMES[c.field]} → <b>${esc(fieldText(c.field, c.to))}</b>`).join(", ")}` : " ตรงกับค่าเดิม"}` : "ระบบคัดแยกอัตโนมัติ (กฎคำสำคัญ)"}</summary><ul>${e.text.split("\n").map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details></div></li>`;
    case "change": return `<li class="ev sys"><div class="bubble">${esc(when(e.at))} · ${who(e.by)} ${e.changes.length
      ? `แก้การคัดแยก: ${e.changes.map((c) => `${FIELD_NAMES[c.field]} ${esc(fieldText(c.field, c.from))} → <b>${esc(fieldText(c.field, c.to))}</b>`).join(", ")}`
      : "ยืนยันผลคัดแยก"}${e.text ? ` — ${esc(e.text)}` : ""}</div></li>`;
    case "kb": return `<li class="ev sys"><div class="bubble">${esc(when(e.at))} · ${who(e.by)} ${e.kb ? `ผูกกับบทความ <a href="#kb/${e.kb}">${e.kb}</a>` : "เลิกผูกบทความ"}</div></li>`;
    default: return "";
  }
}

function slaRows(it) {
  const row = (label, c, isResponse) => {
    const pct = Math.min(100, Math.max(0, c.pct));
    const level = { breached: "critical", at_risk: "warning", met: "good", paused: "info", running: "" }[c.state];
    const stateText = {
      met: `${ico("good")} ทันเวลา`, breached: `${ico("critical")} เกิน ${c.left < 0 ? durationText(-c.left) : ""}`,
      at_risk: `${ico("warning")} เหลือ ${durationText(c.left)}`, running: `เหลือ ${durationText(c.left)}`, paused: `${ico("info")} หยุดนับ (รอผู้แจ้ง)`,
    }[c.state];
    const done = c.at;
    const foot = [`เป้า ${durationText(c.target)}`, `ใช้ไป ${durationText(c.used)}`,
      done ? `${isResponse ? "ตอบเมื่อ" : "แก้เสร็จ"} ${when(done)}` : c.dueAt ? `ครบกำหนด ${whenLong(c.dueAt)}` : ""].filter(Boolean).join(" · ");
    return `<div class="sla-row"><div class="top-line"><b>${label}</b><span>${stateText}</span></div>
      <div class="meter ${level === "critical" || level === "warning" ? level : ""}"><span style="width:${pct}%"></span></div><div class="foot">${esc(foot)}</div></div>`;
  };
  return row("ตอบครั้งแรก", it.sla.response, true) + row("แก้ไขให้เสร็จ", it.sla.resolve, false);
}

function renderTicket(items, id) {
  const el = $("#view-ticket");
  const it = items.find((x) => x.id === id);
  if (!it) { el.innerHTML = `<section class="card empty"><h2>ไม่พบเรื่อง ${esc(id)}</h2><p>อาจถูกล้างข้อมูลไปแล้ว</p><a class="btn" href="#queue">กลับไปคิวงาน</a></section>`; return; }
  const t = state.tickets.find((x) => x.id === id);
  const idx = queueIds.indexOf(id);
  const prev = idx > 0 ? queueIds[idx - 1] : null, next = idx >= 0 && idx < queueIds.length - 1 ? queueIds[idx + 1] : null;
  const s = it.status;
  const actions = [];
  if (s === "new") actions.push(`<button class="btn" data-do="ack">รับเรื่อง</button>`);
  if (["new", "in_progress"].includes(s)) actions.push(`<button class="btn ghost" data-do="waiting">ขอข้อมูลเพิ่ม</button>`);
  if (s === "waiting") actions.push(`<button class="btn ghost" data-do="requester">จำลอง: ผู้แจ้งส่งข้อมูลกลับ</button>`);
  if (!DONE.has(s)) actions.push(`<button class="btn good" data-do="resolved">แก้ไขแล้ว</button>`);
  if (s === "resolved") actions.push(`<button class="btn" data-do="closed">ปิดงาน (ผู้แจ้งยืนยันแล้ว)</button>`);
  if (DONE.has(s)) actions.push(`<button class="btn ghost" data-do="reopen">เปิดเรื่องใหม่</button>`);

  // คัดแยก: เทียบค่าปัจจุบันกับสิ่งที่ AI (ถ้าเคยให้ AI คัดแยก) หรือกฎคำสำคัญแนะนำ
  const isAi = t.triage.source === "ai";
  const sug = isAi ? t.triage : triage({ subject: t.subject, body: t.body });
  const by = isAi ? "AI" : "ระบบ";
  const pending = t.triage.confirmed === false;
  // ช่องที่ AI เปลี่ยนจากค่าเดิม (ยังไม่มีคนยืนยัน) บอกค่าเดิมไว้ใต้ช่อง คนตรวจจะได้เห็นโดยไม่ต้องเปิดประวัติ
  // ข้อมูลที่บันทึกก่อนมี triage.changed: ดูจากประวัติการคัดแยกของ AI ครั้งล่าสุดแทน
  const aiChanges = t.triage.changed || t.events.findLast((e) => e.type === "triage" && e.source === "ai")?.changes || [];
  const aiChanged = (k) => (isAi && pending ? aiChanges.find((c) => c.field === k && c.to === t[k]) : null);
  const sel = (k, opts) => {
    const c = aiChanged(k);
    const cls = [t[k] !== sug[k] && "diff", c && "ai-changed"].filter(Boolean).join(" ");
    return `<label>${FIELD_NAMES[k]}<select name="${k}"${cls ? ` class="${cls}"` : ""}${t[k] !== sug[k] ? ` title="${by}แนะนำ: ${esc(fieldText(k, sug[k]))}"` : ""}>${opts(t[k])}</select>${
      c ? `<small class="was">AI เปลี่ยนจาก ${esc(fieldText(k, c.from))}</small>` : ""}</label>`;
  };
  const busyTriage = aiBusy.has(`${id}:triage`), busyReply = aiBusy.has(`${id}:reply`);
  const aiTriageBtn = ai.active || busyTriage ? `<button type="button" class="btn ghost small${busyTriage ? " busy" : ""}" data-ai="triage"${busyTriage ? " disabled" : ""}>${busyTriage
    ? "AI กำลังคัดแยก…" : `ให้ AI คัดแยก${t.attachments.length ? " (อ่านภาพหน้าจอด้วย)" : ""}`}</button>` : "";

  // คลังความรู้: บทความที่ผูกไว้ + ที่น่าจะเกี่ยว
  const index = kbIndex(state);
  const linked = t.kb ? state.kb.find((a) => a.id === t.kb) : null;
  const sugg = suggestKb(index, t, 4).filter((x) => x.id !== t.kb && x.score >= 0.12).slice(0, 3);
  const kbItem = (a, score) => `<li class="kb-item${a.id === t.kb ? " linked" : ""}">
      <div class="head"><a href="#kb/${a.id}">${a.id} ${esc(a.title)}</a>${score != null ? `<span class="score">${matchLabel(score)}</span>` : `<span class="score">${ico("good")} ผูกแล้ว</span>`}</div>
      <div class="row"><button class="btn ghost small" data-use="${a.id}">ใช้ตอบ</button>${a.id === t.kb
        ? `<button class="link" data-link="">เลิกผูก</button>` : `<button class="link" data-link="${a.id}">ผูกกับเรื่องนี้</button>`}</div></li>`;

  if (replyDraft.id !== id) replyDraft = { id, text: "", internal: false };
  el.innerHTML = `
    <div class="detail-nav">
      <a href="#queue" class="btn ghost">← คิวงาน</a>
      <div class="row">${prev ? `<a class="btn ghost" href="#t/${prev}">‹ ก่อนหน้า</a>` : ""}${next ? `<a class="btn ghost" href="#t/${next}">ถัดไป ›</a>` : ""}</div>
    </div>
    <div class="t-grid">
      <div class="detail-main">
        <section class="card t-head">
          <div class="t-meta"><b>${it.id}</b>${stBadge(s)}${prio(it.priority, true)}<span class="mod">${esc(MODULES[it.module].name)} · ${esc(CATEGORIES[it.category])}</span></div>
          <h2>${esc(t.subject)}</h2>
          <div class="t-meta"><span>ผู้แจ้ง <b>${esc(t.requester.name)}</b> ${esc(t.requester.dept)}${t.requester.email ? ` · ${esc(t.requester.email)}` : ""}</span><span>แจ้งเมื่อ ${esc(whenLong(t.createdAt))}</span><span>ผู้รับผิดชอบ <b>${esc(agentName(it.assignee))}</b></span></div>
          <div class="t-actions">${actions.join("")}</div>
        </section>
        <section class="card">
          <div class="card-head"><h2>การสนทนาและประวัติ</h2></div>
          <ol class="timeline">${t.events.map((e) => eventHtml(e, t)).join("")}</ol>
        </section>
        <section class="card">
          <form class="reply-box" id="replyForm">
            <label class="wide" style="margin:0">ตอบผู้แจ้ง<textarea id="rText" maxlength="3000" placeholder="พิมพ์คำตอบ หรือกด “ใช้ตอบ” จากบทความด้านขวา">${esc(replyDraft.text)}</textarea></label>
            <div class="row"><label class="check"><input type="checkbox" id="rInternal"${replyDraft.internal ? " checked" : ""}> บันทึกภายใน (ผู้แจ้งไม่เห็น ไม่นับเป็นการตอบใน SLA)</label>
              <span class="push"></span>${ai.active || busyReply ? `<button type="button" class="btn ghost${busyReply ? " busy" : ""}" data-ai="reply"${busyReply ? " disabled" : ""}>${busyReply ? "AI กำลังร่าง…" : "ให้ AI ร่างคำตอบ"}</button>` : ""}
              <button class="btn" type="submit">ส่ง</button></div>
          </form>
        </section>
      </div>
      <aside class="t-side side">
        <section class="card">
          <div class="card-head"><h3>การคัดแยก</h3>${isAi ? `<span class="ai-tag">AI · ${esc(modelName(t.triage.model))}</span>` : ""}<span class="conf ${sug.confidence}">ความมั่นใจ${{ high: "สูง", medium: "กลาง", low: "ต่ำ" }[sug.confidence]}</span></div>
          ${pending ? `<div class="banner">${ico("warning")}<span>${isAi ? "AI " : "ระบบ"}คัดแยกให้อัตโนมัติ ยังไม่มีคนตรวจ ตรวจแล้วกด “ยืนยัน”</span></div>`
            : `<div class="banner ok">${ico("good")}<span>ทีม support ยืนยันแล้ว ช่องที่มีกรอบสีเหลือง = ต่างจากที่${by}แนะนำ</span></div>`}
          ${isAi && t.triage.suspicious ? `<div class="banner">${ico("critical")}<span>ข้อความในเรื่องนี้พยายามสั่ง AI (เช่น ให้ตั้งเป็น P1) AI ไม่ทำตาม แต่ควรตรวจผลให้ละเอียด</span></div>` : ""}
          ${isAi && t.triage.summary ? `<p class="ai-sum">${esc(t.triage.summary)}</p>` : ""}
          <ul class="reasons">${sug.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
          ${isAi && t.triage.screenshotText ? `<p class="ai-shot"><b>อ่านจากภาพหน้าจอ:</b> ${esc(t.triage.screenshotText)}</p>` : ""}
          ${isAi && t.triage.missingInfo?.length ? `<div class="ai-missing"><b>ควรขอข้อมูลเพิ่ม:</b><ul class="reasons">${t.triage.missingInfo.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
          <form id="triForm">
            <div class="tri-form">${sel("module", moduleOptions)}${sel("category", (v) => options(CATEGORIES, v))}${sel("priority", prioOptions)}${sel("assignee", agentOptions)}</div>
            <div class="row end" style="margin-top:4px">${aiTriageBtn}<button class="btn small" type="submit">${pending ? "ยืนยันการคัดแยก" : "บันทึกการแก้ไข"}</button></div>
          </form>
        </section>
        <section class="card">
          <div class="card-head"><h3>SLA ${esc(it.priority)}</h3><span class="hint">นับเฉพาะเวลาทำการ</span></div>
          <div class="sla-rows">${slaRows(it)}</div>
        </section>
        <section class="card">
          <div class="card-head"><h3>คลังความรู้</h3><span class="hint">บทความที่น่าจะใช้แก้เรื่องนี้</span></div>
          <ul class="kb-list">${linked ? kbItem(linked, null) : ""}${sugg.map((x) => kbItem(state.kb.find((a) => a.id === x.id), x.score)).join("")}</ul>
          ${!linked && !sugg.length ? `<p class="hint">ไม่พบบทความที่ใกล้เคียง</p>` : ""}
          ${DONE.has(s) ? `<div class="row" style="margin-top:12px"><button class="btn ghost small" data-do="kb-new">สร้างบทความจากเรื่องนี้</button></div>` : ""}
        </section>
      </aside>
    </div>`;

  // รูปแนบ
  $$("[data-att]", el).forEach(async (a) => {
    const att = t.attachments[Number(a.dataset.att)];
    const url = await attachmentUrl(att);
    if (!url) { a.querySelector(".file").textContent = `📎 ${att.name} (ไม่พบไฟล์ในเบราว์เซอร์นี้)`; return; }
    a.href = url;
    if (att.type?.startsWith("image/")) a.innerHTML = `<img src="${esc(url)}" alt="ภาพหน้าจอที่แนบ: ${esc(att.name)}" loading="lazy">`;
  });

  const rText = $("#rText"), rInternal = $("#rInternal");
  rText.addEventListener("input", () => { replyDraft.text = rText.value; });
  rInternal.addEventListener("change", () => { replyDraft.internal = rInternal.checked; });
  $("#replyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const ok = act(() => reply(state, id, { text: rText.value, internal: rInternal.checked }, now()), rInternal.checked ? "บันทึกภายในแล้ว" : "ส่งคำตอบแล้ว");
    if (ok) { replyDraft = { id, text: "", internal: false }; render(); }
  });
  $("#triForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const next = Object.fromEntries(new FormData(e.target));
    act(() => updateTriage(state, id, next, {}, now()), "บันทึกการคัดแยกแล้ว");
  });
  $$("[data-use]", el).forEach((b) => b.addEventListener("click", () => {
    const a = state.kb.find((x) => x.id === b.dataset.use);
    replyDraft = { id, text: kbReply(a), internal: false };
    rText.value = replyDraft.text; rInternal.checked = false;
    rText.focus();
    if (!t.kb) { linkKb(state, id, a.id, {}, now()); save(); render(); $("#rText").focus(); }
  }));
  $$("[data-link]", el).forEach((b) => b.addEventListener("click", () => act(() => linkKb(state, id, b.dataset.link || null, {}, now()), b.dataset.link ? "ผูกบทความแล้ว" : "เลิกผูกแล้ว")));
  $$("[data-do]", el).forEach((b) => b.addEventListener("click", () => doAction(b.dataset.do, t)));
  $("[data-ai=triage]", el)?.addEventListener("click", () => runAiTriage(id));
  $("[data-ai=reply]", el)?.addEventListener("click", () => runAiReply(id));
}

function doAction(what, t) {
  const at = now();
  if (what === "ack") return act(() => reply(state, t.id, { text: "รับเรื่องแล้ว กำลังตรวจสอบให้ครับ" }, at), "ตอบรับแล้ว เริ่มนับเวลาแก้ไข");
  if (what === "requester") return act(() => requesterReply(state, t.id, "ส่งข้อมูลเพิ่มให้แล้วครับ", at), "ผู้แจ้งตอบกลับแล้ว เริ่มนับเวลาต่อ");
  if (what === "closed") return act(() => setStatus(state, t.id, "closed", {}, at), "ปิดงานแล้ว");
  if (what === "kb-new") return openKbDialog(t);
  const linked = t.kb ? state.kb.find((a) => a.id === t.kb) : null;
  const cfg = {
    waiting: { to: "waiting", title: "ขอข้อมูลเพิ่มจากผู้แจ้ง", hint: "ระหว่างรอ ระบบจะหยุดนับเวลาแก้ไข และนับต่อเมื่อผู้แจ้งตอบกลับ", label: "ข้อความถึงผู้แจ้ง", text: "รบกวนส่งเลขที่เอกสาร และภาพหน้าจอตอนที่ขึ้นข้อความเพิ่มเติมครับ" },
    resolved: { to: "resolved", title: "บันทึกวิธีแก้", hint: "ข้อความนี้จะส่งถึงผู้แจ้ง และใช้ร่างบทความคลังความรู้ได้", label: "วิธีแก้ที่ทำ",
      text: linked ? `แก้ไขแล้วครับ\nสาเหตุ: ${linked.cause}\n${linked.steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}` : "แก้ไขแล้วครับ\nสาเหตุ: \n1. " },
    reopen: { to: "in_progress", title: "เปิดเรื่องใหม่", hint: "เวลาแก้ไขจะนับต่อจากเดิม (ไม่เริ่มใหม่)", label: "เหตุผลที่เปิดใหม่", text: "" },
  }[what];
  const dlg = $("#statusDlg");
  $("#sTitle").textContent = cfg.title; $("#sHint").textContent = cfg.hint; $("#sLabel").textContent = cfg.label;
  $("#sText").value = cfg.text; $("#sError").textContent = "";
  dlg.onsubmit = (e) => {
    try {
      setStatus(state, t.id, cfg.to, { text: $("#sText").value }, now());
      save(); toast(`เปลี่ยนสถานะเป็น “${STATUSES[cfg.to]}” แล้ว`); render();
    } catch (err) { e.preventDefault(); $("#sError").textContent = err.message; }
  };
  dlg.showModal();
  $("#sText").focus();
}

function openKbDialog(t) {
  const d = kbDraftFrom(t);
  $("#kModule").innerHTML = moduleOptions(d.module);
  $("#kTitle").value = d.title; $("#kKeywords").value = d.keywords.join(", ");
  $("#kSymptoms").value = d.symptoms; $("#kCause").value = d.cause; $("#kSteps").value = d.steps.join("\n");
  $("#kError").textContent = "";
  $("#kbHint").textContent = `ร่างจาก ${t.id} ตรวจและเขียนให้ผู้ใช้ทั่วไปอ่านเข้าใจก่อนบันทึก (ตัดชื่อคน เลขเอกสาร และข้อมูลส่วนตัวออก)`;
  const kAi = $("#kAi");
  kAi.hidden = !ai.active; kAi.disabled = false; kAi.classList.remove("busy"); kAi.textContent = "ให้ AI ร่างแทน";
  kAi.onclick = () => runAiKb(t, kAi);
  const dlg = $("#kbDlg");
  dlg.onsubmit = (e) => {
    try {
      const a = addKb(state, { module: $("#kModule").value, title: $("#kTitle").value, symptoms: $("#kSymptoms").value, cause: $("#kCause").value,
        steps: $("#kSteps").value, keywords: $("#kKeywords").value, fromTicket: t.id }, now());
      save(); toast(`สร้าง ${a.id} แล้ว`); location.hash = `#kb/${a.id}`; render();
    } catch (err) { e.preventDefault(); $("#kError").textContent = err.message; }
  };
  dlg.showModal();
}
$$("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

// ---------- แจ้งเรื่องใหม่ ----------
let pendingFiles = [];
const MAX_FILES = 3, MAX_BYTES = 5 * 1024 * 1024, IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
function initNewForm() {
  $("#people").innerHTML = REQUESTERS.map((r) => `<option value="${esc(r.name)}">${esc(r.dept)}</option>`).join("");
  $("#nName").addEventListener("input", (e) => {
    const r = REQUESTERS.find((x) => x.name === e.target.value.trim());
    if (r) $("#nDept").value = r.dept;
  });
  let timer;
  ["#nSubject", "#nBody"].forEach((s) => $(s).addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(renderPreview, 150); }));
  $("#nFiles").addEventListener("change", (e) => {
    const errs = [];
    for (const f of e.target.files) {
      if (!IMAGE_TYPES.includes(f.type)) errs.push(`${f.name}: รับเฉพาะ PNG, JPG, WebP`);
      else if (f.size > MAX_BYTES) errs.push(`${f.name}: ใหญ่เกิน 5 MB`);
      else if (pendingFiles.length >= MAX_FILES) errs.push(`แนบได้ไม่เกิน ${MAX_FILES} รูป`);
      else pendingFiles.push(f);
    }
    e.target.value = "";
    $("#nError").textContent = errs.join(" · ");
    renderThumbs();
  });
  $("#nSample").addEventListener("click", () => {
    $("#nName").value = "มานพ จ."; $("#nDept").value = "ผลิต";
    $("#nSubject").value = "เบิกวัตถุดิบเข้าไลน์ผลิตไม่ได้ ขึ้น Insufficient stock";
    $("#nBody").value = "จะเบิกเม็ดพลาสติกเข้าไลน์ 2 ระบบขึ้นว่า Insufficient stock แต่ในคลังมีของ 40 กระสอบ ไลน์รออยู่ ทำงานต่อไม่ได้";
    renderPreview();
  });
  $("#newForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    let t;
    try {
      t = createTicket(state, { subject: $("#nSubject").value, body: $("#nBody").value, requester: { name: $("#nName").value, dept: $("#nDept").value } }, now());
    } catch (err) { $("#nError").textContent = err.message; return; }
    t.attachments = pendingFiles.map((f, i) => ({ name: f.name.slice(0, 100), type: f.type, key: `${t.id}-${i}` }));
    let note = "";
    for (const [i, f] of pendingFiles.entries()) {
      try { await idb.put(t.attachments[i].key, f); } catch { urlCache.set(t.attachments[i].key, URL.createObjectURL(f)); note = " (เก็บรูปในเบราว์เซอร์ไม่ได้ จะหายหลังรีเฟรช)"; }
    }
    save();
    const files = pendingFiles;
    pendingFiles = []; e.target.reset(); renderThumbs(); renderPreview(); $("#nError").textContent = "";
    toast(`รับเรื่อง ${t.id} แล้ว ส่งให้ ${agentName(t.assignee)}${note}`);
    location.hash = `#t/${t.id}`;
    if (ai.active) runAiTriage(t.id, files); // คัดแยกจากกฎทันที แล้วให้ AI อ่านซ้ำ (รวมภาพหน้าจอ)
  });
}
function renderThumbs() {
  $("#nThumbs").innerHTML = pendingFiles.map((f, i) => `<figure><img src="${URL.createObjectURL(f)}" alt=""><figcaption>${esc(f.name)}</figcaption>
    <button type="button" class="link danger" data-rm="${i}">เอาออก</button></figure>`).join("");
  $$("#nThumbs [data-rm]").forEach((b) => b.addEventListener("click", () => { pendingFiles.splice(Number(b.dataset.rm), 1); renderThumbs(); }));
}
function renderPreview() {
  const subject = $("#nSubject").value.trim(), body = $("#nBody").value.trim();
  const el = $("#nPreview");
  if (!subject && !body) {
    el.innerHTML = `<div class="card-head"><h2>ผลคัดแยกเบื้องต้น</h2></div><p class="hint">พิมพ์หัวเรื่องหรือรายละเอียด ระบบจะบอกทันทีว่าเรื่องนี้อยู่โมดูลไหน ด่วนแค่ไหน และใครรับผิดชอบ</p>`;
    return;
  }
  const r = triage({ subject, body });
  const p = PRIORITIES[r.priority];
  const help = suggestKb(kbIndex(state), { subject, body }, 2).filter((x) => x.score >= 0.12);
  el.innerHTML = `<div class="card-head"><h2>ผลคัดแยกเบื้องต้น</h2><span class="conf ${r.confidence}">ความมั่นใจ${{ high: "สูง", medium: "กลาง", low: "ต่ำ" }[r.confidence]}</span></div>
    <dl>
      <dt>โมดูล</dt><dd>${esc(MODULES[r.module].name)}</dd>
      <dt>หมวด</dt><dd>${esc(CATEGORIES[r.category])}</dd>
      <dt>ความเร่งด่วน</dt><dd>${prio(r.priority, true)} <span class="hint">ตอบภายใน ${durationText(p.response)} · แก้ภายใน ${durationText(p.resolve)}</span></dd>
      <dt>ผู้รับผิดชอบ</dt><dd>${esc(agentName(r.assignee))}</dd>
    </dl>
    <ul class="reasons">${r.reasons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    ${help.length ? `<div class="self-help"><h3 style="font-size:14px">ลองแก้เองก่อนได้</h3><ul class="kb-list" style="margin-top:8px">${help.map((h) => {
      const a = state.kb.find((x) => x.id === h.id);
      return `<li class="kb-item"><div class="head"><a href="#kb/${a.id}" target="_blank">${a.id} ${esc(a.title)}</a><span class="score">${matchLabel(h.score)}</span></div></li>`;
    }).join("")}</ul></div>` : ""}
    <p class="hint" style="margin-top:12px">${ai.active ? `เมื่อส่งเรื่อง ${esc(modelName(ai.model))} จะคัดแยกอีกครั้งโดยอ่านภาพหน้าจอด้วย (ใช้ 1 โควตา) · ` : ""}ทีม support จะตรวจผลคัดแยกนี้อีกครั้งก่อนลงมือแก้</p>`;
}
function renderNew() { if (!$("#nPreview").innerHTML) renderPreview(); }

// ---------- คลังความรู้ ----------
const kbFilter = { text: "", module: "" };
function renderKb(items, id) {
  const el = $("#view-kb");
  if (id) {
    const a = state.kb.find((x) => x.id === id);
    if (!a) { el.innerHTML = `<section class="card empty"><h2>ไม่พบบทความ ${esc(id)}</h2><a class="btn" href="#kb">กลับไปคลังความรู้</a></section>`; return; }
    const used = items.filter((it) => it.kb === a.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
    el.innerHTML = `<div class="detail-nav"><a href="#kb" class="btn ghost">← คลังความรู้</a></div>
      <section class="card article">
        <div class="t-meta"><b>${a.id}</b><span class="mod">${esc(MODULES[a.module].name)}</span>${a.fromTicket ? `<span>สร้างจาก <a href="#t/${a.fromTicket}">${a.fromTicket}</a> เมื่อ ${esc(when(a.createdAt))}</span>` : ""}</div>
        <h2>${esc(a.title)}</h2>
        ${a.symptoms ? `<div><h3>อาการ</h3><p>${esc(a.symptoms)}</p></div>` : ""}
        ${a.cause ? `<div><h3>สาเหตุ</h3><p>${esc(a.cause)}</p></div>` : ""}
        <div><h3>วิธีแก้</h3><ol>${a.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>
        ${a.keywords.length ? `<div><h3>คำค้น</h3><div class="keywords">${a.keywords.map((k) => `<span>${esc(k)}</span>`).join("")}</div></div>` : ""}
      </section>
      <section class="card">
        <div class="card-head"><h2>เรื่องที่ใช้บทความนี้</h2><span class="hint">${used.length} เรื่อง${used.filter(isOpen).length ? ` · ยังเปิด ${used.filter(isOpen).length}` : ""}</span></div>
        ${used.length ? `<ul class="log">${used.map((it) => `<li><time>${esc(when(it.createdAt))}</time><a href="#t/${it.id}">${it.id}</a><span>${esc(it.subject)} ${stBadge(it.status)}</span></li>`).join("")}</ul>` : `<p class="hint">ยังไม่มี</p>`}
      </section>`;
    return;
  }
  if (!$("#kbText", el)) {
    el.innerHTML = `<section class="card">
        <div class="card-head"><h2>คลังความรู้</h2><p class="hint">วิธีแก้ปัญหาที่พบบ่อย ค้นด้วยคำที่ผู้ใช้พิมพ์มาได้เลย เช่น “ปิดงวดแล้ว post ไม่ได้”</p></div>
        <div class="filters">
          <label class="grow"><span>ค้นหา</span><input type="search" id="kbText" placeholder="อาการ ข้อความ error หรือชื่อเมนู"></label>
          <label><span>โมดูล</span><select id="kbModule"><option value="">ทั้งหมด</option>${moduleOptions()}</select></label>
        </div>
        <div class="kb-grid" id="kbList"></div>
      </section>`;
    $("#kbText").value = kbFilter.text; $("#kbModule").value = kbFilter.module;
    $("#kbText").addEventListener("input", (e) => { kbFilter.text = e.target.value; renderKbList(evaluate(state, now())); });
    $("#kbModule").addEventListener("input", (e) => { kbFilter.module = e.target.value; renderKbList(evaluate(state, now())); });
  }
  renderKbList(items);
}
function renderKbList(items) {
  const q = kbFilter.text.trim();
  let list = state.kb.map((a) => ({ a, score: null }));
  if (q) list = suggestKb(kbIndex(state), { subject: q, body: "" }, 12).map((x) => ({ a: state.kb.find((a) => a.id === x.id), score: x.score }));
  list = list.filter((x) => !kbFilter.module || x.a.module === kbFilter.module);
  const uses = (id) => items.filter((it) => it.kb === id).length;
  $("#kbList").innerHTML = list.length ? list.map(({ a, score }) => `<a class="card kb-card" href="#kb/${a.id}">
      <span class="meta"><span>${a.id}</span><span>${esc(MODULES[a.module].short)}</span><span>ใช้แก้ ${uses(a.id)} เรื่อง</span>${score != null ? `<span>${matchLabel(score)}</span>` : ""}${a.fromTicket ? "<span>ใหม่</span>" : ""}</span>
      <b>${esc(a.title)}</b><span class="hint">${esc(a.symptoms)}</span></a>`).join("")
    : `<p class="hint">ไม่พบบทความที่ตรง ลองใช้คำอื่น หรือบอกอาการแทนชื่อเมนู</p>`;
}

// ---------- SLA และรายงาน ----------
function renderReport(items, _arg, t) {
  const el = $("#view-report");
  destroyIn(el);
  const r = reportData(items, t, state);
  const pctCell = (v) => (v == null ? "<td>–</td>" : `<td class="${v < 80 ? "bad" : ""}">${v}%</td>`);
  el.innerHTML = `
    <section class="kpis four">
      <div class="card kpi"><span class="label">ตอบครั้งแรกทันเวลา</span><span class="value">${r.responsePct ?? "–"}<small>%</small></span><span class="foot">ของเรื่องที่ครบกำหนดแล้ว</span></div>
      <div class="card kpi"><span class="label">แก้ไขทันเวลา</span><span class="value">${r.resolvePct ?? "–"}<small>%</small></span><span class="foot">ไม่นับช่วงรอผู้แจ้ง</span></div>
      <div class="card kpi"><span class="label">งานเปิดอยู่</span><span class="value">${r.open}<small>เรื่อง</small></span><span class="foot">${r.breachedOpen ? `${ico("critical")}เกิน ${r.breachedOpen} · ` : ""}${r.atRiskOpen ? `${ico("warning")}ใกล้เกิน ${r.atRiskOpen} · ` : ""}รอผู้แจ้ง ${r.waiting}</span></div>
      <div class="card kpi"><span class="label">เวลาแก้ไขกลาง (P3)</span><span class="value" style="font-size:22px">${r.medianResolveP3 == null ? "–" : durationText(r.medianResolveP3)}</span><span class="foot">มัธยฐาน เป้า ${durationText(PRIORITIES.P3.resolve)}</span></div>
    </section>
    <div class="r-cols"><div id="chDaily"></div><div id="chModule"></div></div>
    <section class="card">
      <div class="card-head"><h2>SLA แยกตามความเร่งด่วน</h2><p class="hint">% ทันเวลา คิดจากเรื่องที่เสร็จแล้วหรือเกินกำหนดแล้วเท่านั้น ต่ำกว่า 80% เป็นตัวหนาสีแดง</p></div>
      <div class="table-wrap"><table>
        <thead><tr><th>ระดับ</th><th>เป้าตอบ</th><th>เป้าแก้ไข</th><th>จำนวน</th><th>ตอบทัน</th><th>แก้ทัน</th><th>เวลาแก้ไขกลาง</th></tr></thead>
        <tbody>${r.byPriority.map((x) => `<tr><td class="left">${prio(x.p, true)}</td><td>${durationText(PRIORITIES[x.p].response)}</td><td>${durationText(PRIORITIES[x.p].resolve)}</td><td>${x.n}</td>${pctCell(x.responsePct)}${pctCell(x.resolvePct)}<td>${x.medianResolve == null ? "–" : durationText(x.medianResolve)}</td></tr>`).join("")}</tbody>
      </table></div>
    </section>
    <div class="grid">
      <section class="card">
        <div class="card-head"><h2>ปัญหาที่เกิดซ้ำ</h2><p class="hint">ควรแก้ที่ต้นเหตุ หรือสอนผู้ใช้</p></div>
        <div class="table-wrap"><table>
          <thead><tr><th>บทความ</th><th class="left">ปัญหา</th><th>เรื่อง</th><th>ยังเปิด</th></tr></thead>
          <tbody>${r.recurring.map((x) => `<tr><td><a href="#kb/${x.id}">${x.id}</a></td><td class="left" style="white-space:normal">${esc(x.title)}</td><td>${x.n}</td><td>${x.open || "–"}</td></tr>`).join("") || `<tr><td colspan="4" class="hint">ยังไม่มี</td></tr>`}</tbody>
        </table></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>งานของแต่ละคน</h2><p class="hint">เฉพาะเรื่องที่ยังไม่เสร็จ</p></div>
        <div class="table-wrap"><table>
          <thead><tr><th>ผู้รับผิดชอบ</th><th class="left">โมดูล</th><th>เปิดอยู่</th><th>เกิน SLA</th><th>ใกล้เกิน</th><th>รอผู้แจ้ง</th></tr></thead>
          <tbody>${r.agents.map((a) => `<tr><td>${esc(a.name)}${a.id === ME ? ' <span class="hint">(คุณ)</span>' : ""}</td><td class="left">${esc(a.modules)}</td><td>${a.open}</td><td class="${a.breached ? "bad" : ""}">${a.breached || "–"}</td><td>${a.atRisk || "–"}</td><td>${a.waiting || "–"}</td></tr>`).join("")}</tbody>
        </table></div>
      </section>
    </div>
    <section class="card">
      <div class="card-head"><h2>ส่งออกข้อมูล</h2><p class="hint">ไฟล์ CSV เปิดด้วย Excel ภาษาไทยได้ เวลาเป็นเวลาไทย SLA เป็นนาทีทำการ ไม่มีอีเมลผู้แจ้ง</p></div>
      <div class="export-row"><button type="button" class="btn" data-export="tickets">เรื่องทั้งหมดพร้อม SLA (${r.total} เรื่อง)</button><button type="button" class="btn ghost" data-export="kb">คลังความรู้ (${state.kb.length} บทความ)</button></div>
    </section>
    <section class="card">
      <details><summary><h2>ประวัติการทำงานล่าสุด</h2></summary>
        <ul class="log" style="margin-top:12px">${r.log.slice(0, 60).map((e) => `<li><time>${esc(when(e.at))}</time><a href="#t/${e.id}">${e.id}</a><span>${esc(logText(e))}</span></li>`).join("")}</ul>
      </details>
    </section>`;
  registerEntities(["แจ้งเข้า", "แก้เสร็จ"]);
  $("#chDaily").append(chartCard({
    type: "bar", title: `เรื่องแจ้งเข้าและแก้เสร็จ ${r.days.length} วันทำการล่าสุด`, labels: r.days.map(dayLabel),
    series: [{ name: "แจ้งเข้า", values: r.created }, { name: "แก้เสร็จ", values: r.resolved }], metric_label: "จำนวน (เรื่อง)", integer: true,
  }));
  $("#chModule").append(chartCard({
    type: "horizontal_bar", title: "เรื่องทั้งหมดแยกตามโมดูล", labels: r.byModule.map((m) => m.name),
    series: [{ name: "จำนวนเรื่อง", values: r.byModule.map((m) => m.n) }], metric_label: "จำนวน (เรื่อง)", integer: true,
  }));
}
function logText(e) {
  const who = agentName(e.by);
  switch (e.type) {
    case "created": return `${e.by} แจ้งเรื่อง: ${e.subject}`;
    case "reply": return e.agent ? `${who} ตอบผู้แจ้ง` : `${e.by} ตอบกลับ`;
    case "note": return `${who} บันทึกภายใน`;
    case "status": return `${who} เปลี่ยนสถานะเป็น ${STATUSES[e.to]}`;
    case "triage": return e.source === "ai" ? "AI คัดแยก" : "ระบบคัดแยกอัตโนมัติ";
    case "change": return e.changes.length ? `${who} แก้การคัดแยก (${e.changes.map((c) => FIELD_NAMES[c.field]).join(", ")})` : `${who} ยืนยันผลคัดแยก`;
    case "kb": return e.kb ? `${who} ผูกกับ ${e.kb}` : `${who} เลิกผูกบทความ`;
    default: return e.type;
  }
}

// ---------- เมนูข้อมูล ----------
const closeMenu = () => $(".menu").removeAttribute("open");
$$("[data-advance]").forEach((b) => b.addEventListener("click", () => {
  closeMenu();
  const to = advanceClock(state, Number(b.dataset.advance));
  save(); toast(`เลื่อนเวลาไปเป็น ${whenLong(to)}`); render();
}));
$("#btnReset").addEventListener("click", async () => {
  closeMenu();
  if (!confirm("โหลดข้อมูลตัวอย่างใหม่? เรื่องและบทความที่สร้างเองจะหายไป")) return;
  state = sampleState(); await idb.clear().catch(() => {}); urlCache.clear();
  save(); toast("โหลดตัวอย่างใหม่แล้ว"); location.hash = "#queue"; render();
});
$("#btnClear").addEventListener("click", async () => {
  closeMenu();
  if (!confirm("ล้างเรื่องทั้งหมด? (คลังความรู้ตั้งต้นยังอยู่ เวลากลับเป็นเวลาจริง)")) return;
  const real = new Date().toISOString();
  state = { ...sampleState(), sample: false, tickets: [], seq: 0, clock: { base: real, realAt: real }, kb: structuredClone(KB) };
  await idb.clear().catch(() => {}); urlCache.clear();
  save(); toast("ล้างข้อมูลแล้ว"); location.hash = "#queue"; render();
});
// ปิดเมนูเมื่อกดที่อื่น
document.addEventListener("click", (e) => { if (!e.target.closest(".menu")) closeMenu(); });

// เวลาเดินทุก 30 วินาที: อัปเดตนาฬิกา และหน้าคิว/รายงาน (ถ้าไม่ได้พิมพ์อะไรอยู่)
setInterval(() => {
  renderClock();
  const { page } = route();
  const typing = document.activeElement?.matches?.("input, textarea, select");
  if (["queue", "report"].includes(page) && !typing && !document.querySelector("dialog[open]")) render();
}, 30_000);

// ---------- โหมด AI ----------
// AI แค่เสนอ: คัดแยก (ยังต้องกดยืนยัน), ร่างคำตอบ (ใส่ในช่องตอบให้แก้ก่อนส่ง), ร่างบทความ (ใส่ในฟอร์มให้ตรวจก่อนบันทึก)
const cfg = window.AI_DASHBOARD_CONFIG || {};
const aiBusy = new Set();
const chatHistory = []; // บทสนทนาโหมด AI ล่าสุด (ส่งไปเป็น history ไม่เกิน 6 ข้อความ)
let wasActive = null;
const ai = createAiMode({ apiBase: cfg.apiBase, project: "helpdesk", keywordHash: cfg.keywordHash, onChange: () => {
  if (!ai.active) chatHistory.length = 0;
  updateAiUi();
  if (wasActive !== null && wasActive !== ai.active) render();
  wasActive = ai.active;
} });
const toBase64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(",")[1] || "");
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
/** รูปที่แนบของเรื่องนี้ (ตัวอย่างอยู่ใน samples/, ที่อัปโหลดเองอยู่ใน IndexedDB) */
async function ticketImages(t) {
  const out = [];
  for (const a of t.attachments) {
    try {
      const blob = a.url ? await (await fetch(a.url)).blob() : await idb.get(a.key);
      if (blob) out.push(blob);
    } catch { /* ไม่มีไฟล์ */ }
  }
  return out;
}
async function runAiTriage(id, files) {
  const key = `${id}:triage`;
  const t0 = state.tickets.find((x) => x.id === id);
  if (!t0 || aiBusy.has(key)) return;
  aiBusy.add(key); render();
  const images = [];
  let total = 0, skipped = 0;
  for (const b of files ?? await ticketImages(t0)) {
    const type = b.type || "image/png";
    if (!IMAGE_TYPES.includes(type) || images.length >= MAX_IMAGES || total + b.size > MAX_IMAGE_BYTES) { skipped++; continue; }
    total += b.size;
    images.push({ mediaType: type, data: await toBase64(b) });
  }
  const r = await ai.ask("/api/helpdesk/triage", { ticket: ticketForAi(t0), images });
  aiBusy.delete(key);
  if (!r.ok) { toast(`AI คัดแยกไม่สำเร็จ: ${r.error} (ใช้ผลเดิมต่อ)`); render(); return; }
  try {
    const { changes } = applyAiTriage(state, id, r.data.triage, { model: r.data.model }, now());
    save();
    toast(`${modelName(r.data.model)} คัดแยกแล้ว${changes.length ? ` · เปลี่ยน${changes.map((c) => FIELD_NAMES[c.field]).join(", ")}` : " · ตรงกับค่าเดิม"}${skipped ? ` · ไม่ได้ส่งรูป ${skipped} รูป (ใหญ่เกิน)` : ""} · ${remainingText(r.data.quota)}`);
  } catch (e) { toast(e.message); }
  render();
}
async function runAiReply(id) {
  const key = `${id}:reply`;
  const t = state.tickets.find((x) => x.id === id);
  if (!t || aiBusy.has(key)) return;
  const kb = [t.kb, ...suggestKb(kbIndex(state), t, 3).filter((x) => x.score >= 0.12).map((x) => x.id)]
    .filter((k, i, a) => k && a.indexOf(k) === i).slice(0, 3).map((k) => state.kb.find((a) => a.id === k)).filter(Boolean)
    .map((a) => ({ id: a.id, title: a.title, cause: a.cause, steps: a.steps }));
  aiBusy.add(key); render();
  const r = await ai.ask("/api/helpdesk/reply", { ticket: ticketForAi(t), conversation: conversationForAi(t), kb });
  aiBusy.delete(key);
  if (!r.ok) { toast(`AI ร่างไม่สำเร็จ: ${r.error}`); render(); return; }
  replyDraft = { id, text: r.data.reply, internal: false };
  render();
  $("#rText")?.focus();
  toast(`${modelName(r.data.model)} ร่างแล้ว${r.data.kbId ? ` (อ้างอิง ${r.data.kbId})` : ""}${r.data.asksForInfo ? " · ขอข้อมูลเพิ่ม" : ""} ตรวจและแก้ก่อนกดส่ง · ${remainingText(r.data.quota)}`);
}
async function runAiKb(t, btn) {
  btn.disabled = true; btn.classList.add("busy"); btn.textContent = "AI กำลังร่าง…";
  const r = await ai.ask("/api/helpdesk/kb", { ticket: ticketForAi(t), conversation: conversationForAi(t) });
  btn.disabled = false; btn.classList.remove("busy"); btn.textContent = "ให้ AI ร่างใหม่";
  if (!r.ok) { $("#kError").textContent = `AI ร่างไม่สำเร็จ: ${r.error}`; btn.hidden = !ai.active; return; }
  const d = r.data.draft;
  $("#kTitle").value = d.title; $("#kKeywords").value = d.keywords.join(", ");
  $("#kSymptoms").value = d.symptoms; $("#kCause").value = d.cause; $("#kSteps").value = d.steps.join("\n");
  $("#kError").textContent = "";
  $("#kbHint").textContent = `${modelName(r.data.model)} ร่างจาก ${t.id} แล้ว ตรวจความถูกต้องก่อนบันทึก · ${remainingText(r.data.quota)}`;
}
function updateAiUi() {
  const pill = $("#aiPill");
  pill.className = `pill ${ai.active ? "on" : "off"}`;
  pill.textContent = ai.active ? `AI · ${modelName(ai.model)}${ai.status ? ` · ${remainingText(ai.status)}` : ""}` : "โหมดออฟไลน์";
  updateChatMode();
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
// ---------- ถามผู้ช่วย ----------
// ปกติตอบแบบออฟไลน์ (lib/helpdesk-assistant.js) พิมพ์คีย์เวิร์ดหรือเปิดโหมด AI เพื่อให้ Claude ตอบผ่าน Helpdesk MCP server
// โหมด AI ส่งคิวงานไปพร้อมคำถาม (helpdeskPayload: ตัดชื่อ/อีเมลผู้แจ้ง ไม่ส่งรูป) backend คำนวณแล้วทิ้ง ไม่เก็บ
function renderAsk() { updateChatMode(); }
function updateChatMode() {
  $("#chatMode").textContent = ai.active ? "AI จริง · วิเคราะห์ผ่าน MCP server" : "ออฟไลน์ · ไม่เสียค่า AI";
  $("#chatNote").textContent = ai.active
    ? "โหมด AI ส่งคิวงานไปกับคำถาม (หัวเรื่อง รายละเอียด แผนก สถานะ และบทสนทนา) ไม่ส่งชื่อ อีเมลผู้แจ้ง และรูปที่แนบ ไม่ได้เก็บไว้ ใช้โควตาเดียวกับการคัดแยกและร่างคำตอบ"
    : "โหมดออฟไลน์ตอบคำถามที่พบบ่อยด้วยสคริปต์จากข้อมูลบนหน้านี้ อยากถามแบบอิสระให้ AI วิเคราะห์ พิมพ์คีย์เวิร์ดในช่องถาม หรือกดปุ่มโหมดด้านบน";
}
$("#examples").innerHTML = HELPDESK_EXAMPLES.map((q) => `<button type="button">${esc(q)}</button>`).join("");
$("#examples").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  $("#question").value = e.target.textContent;
  $("#askForm").requestSubmit();
});

/** ข้อความคำตอบ: **ตัวหนา** และลิงก์เลขที่เรื่อง/บทความที่มีอยู่จริง */
function richText(t) {
  const tickets = new Set(state.tickets.map((x) => x.id)), kbs = new Set(state.kb.map((a) => a.id));
  return esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<![\w-])(TK-\d{4}|KB-\d{2,3})(?![\w-])/g, (m) => (tickets.has(m) ? `<a href="#t/${m}">${m}</a>` : kbs.has(m) ? `<a href="#kb/${m}">${m}</a>` : m));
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
    for (const c of res.charts) registerEntities(c.series.map((s) => s.name));
    box.append(...res.charts.map((c) => chartCard({ ...c, integer: c.integer ?? !/%/.test(c.metric_label || "") })));
    el.append(box);
  }
  if (res.steps?.length) {
    const steps = res.steps.map((x) => `<li><b>${esc(x.tool)}</b> <code>${esc(JSON.stringify(x.input))}</code></li>`).join("");
    el.insertAdjacentHTML("beforeend", `<details class="steps"><summary>${stepsLabel} ${res.steps.length} ครั้ง</summary><ol>${steps}</ol></details>`);
  }
}
const OFFLINE_TAG = "ออฟไลน์ · ตอบด้วยสคริปต์จากข้อมูลบนหน้านี้ ไม่ได้เรียก AI";
const answerOffline = (el, q, note) => {
  const t = now();
  showAnswer(el, answerHelpdesk(q, evaluate(state, t), state, t), "สคริปต์คำนวณ", note ? `${note} · ${OFFLINE_TAG}` : OFFLINE_TAG);
};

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
      el.innerHTML = `<div class="text">เปิดโหมด AI จริงแล้ว: <strong>${esc(modelName(ai.model))}</strong> ตอบผ่าน Helpdesk MCP server
${esc(remainingText(ai.status))} ใช้โควตาเดียวกับการคัดแยกและร่างคำตอบ</div>`;
      return;
    }
    if (!ai.active) return answerOffline(bubble("msg-a", ""), q);

    const el = bubble("msg-a", `<div class="text thinking">AI กำลังดูคิวงาน</div>`);
    const r = await ai.ask("/api/helpdesk/ask", { question: q, history: chatHistory, state: helpdeskPayload(state, now()) });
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
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-export]");
  if (!b) return;
  closeMenu();
  const t = now();
  const items = evaluate(state, t);
  const day = localTime(t).slice(0, 10);
  if (b.dataset.export === "tickets") {
    if (!items.length) { toast("ยังไม่มีเรื่องให้ส่งออก"); return; }
    download(`helpdesk-tickets-${day}.csv`, ticketsCsv(sortQueue(items)));
    toast(`ส่งออก ${items.length} เรื่องแล้ว`);
  } else {
    download(`helpdesk-kb-${day}.csv`, kbCsv(state.kb, items));
    toast(`ส่งออก ${state.kb.length} บทความแล้ว`);
  }
});

initQueueFilters();
initNewForm();
render();
updateAiUi();
ai.checkStatus();
