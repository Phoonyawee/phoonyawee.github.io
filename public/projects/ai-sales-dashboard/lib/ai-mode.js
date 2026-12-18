// สลับโหมดแชท: ออฟไลน์ (สคริปต์ในเบราว์เซอร์ ไม่มีค่าใช้จ่าย) <-> AI จริง (Claude ผ่าน backend + MCP)
// เปิดโหมด AI ด้วยการพิมพ์คีย์เวิร์ดในช่องแชท หน้าเว็บเก็บแค่ hash ของคีย์เวิร์ด ตัวจริงอยู่ใน env ของ backend
// ไฟล์นี้มีหกชุดที่เหมือนกัน: ai-sales-dashboard/lib, opd-dashboard/lib, invoice-matching/lib, erp-helpdesk/lib, route-planner/lib และ truck-loader/lib (มี test ตรวจว่าตรงกัน)

/** ทำให้คีย์เวิร์ดเทียบกันได้: ไม่สนช่องว่าง ตัวพิมพ์ เครื่องหมาย และคำลงท้ายสุภาพ */
export function normalizeKeyword(text) {
  return String(text || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s​-‍﻿.,!?'"“”‘’…]+/g, "")
    .replace(/(?:ครับ|คับ|ค่ะ|คะ|นะ|หน่อย|จ้า|จ้ะ)+$/u, "");
}

export async function keywordHash(text) {
  const bytes = new TextEncoder().encode(normalizeKeyword(text));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** "claude-haiku-5-5" -> "Claude Haiku 5.5" */
export function modelName(id) {
  const m = /^claude-([a-z]+)-([\d-]+)$/.exec(id || "");
  return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, ".")}` : id || "Claude";
}

/** "เหลือวันนี้ 7/10 ข้อ" */
export function remainingText(status) {
  if (!status) return "";
  return `วันนี้เหลือ ${status.day.limit - status.day.used}/${status.day.limit} ข้อ`;
}

const thDate = (iso) => new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });

/** ข้อความสั้นๆ ว่าโควตาเต็มแบบไหน */
export function fullMessage(status) {
  if (!status?.full) return "";
  if (status.full === "month") {
    return `AI จริงครบ ${status.month.limit} คำถามของเดือนนี้แล้ว ใช้ได้อีกครั้ง ${thDate(status.month.resetsAt)}`;
  }
  return `AI จริงครบ ${status.day.limit} คำถามของวันนี้แล้ว ใช้ได้อีกครั้งพรุ่งนี้`;
}

/**
 * @param {{apiBase: string, project: "sales"|"opd"|"invoice"|"helpdesk"|"route"|"truck", keywordHash: string, onChange?: (s: object) => void}} o
 */
export function createAiMode({ apiBase, project, keywordHash: expected, onChange = () => {} }) {
  const API = (apiBase || "").replace(/\/$/, "");
  const STORE = `ai-mode:${project}`;
  const state = { active: false, key: "", status: null, model: null, available: null };
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) || "null");
    if (saved?.key) Object.assign(state, { active: true, key: saved.key, model: saved.model });
  } catch { /* ไม่มี sessionStorage */ }

  const save = () => {
    try {
      if (state.active) sessionStorage.setItem(STORE, JSON.stringify({ key: state.key, model: state.model }));
      else sessionStorage.removeItem(STORE);
    } catch { /* ignore */ }
  };
  const changed = () => { save(); onChange({ ...state }); };

  async function getJson(path, init = {}, timeout = 70000) {
    const res = await fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(timeout) });
    let body = {};
    try { body = await res.json(); } catch { /* ไม่ใช่ JSON */ }
    return { res, body };
  }

  /** ดูโควตา (ไม่ต้องใช้คีย์เวิร์ด) แล้วแสดงป้ายมุมจอถ้าเต็ม */
  async function checkStatus() {
    try {
      const { res, body } = await getJson(`/api/status?project=${project}`);
      if (!res.ok) throw new Error();
      state.available = Boolean(body.ai);
      state.model = body.model || state.model;
      state.status = body.quota || null;
      if (state.active && state.status?.full) state.active = false;
      showNotice(state.status);
    } catch {
      state.available = false;
    }
    changed();
    return state;
  }

  // ตรวจทั้งตอนออฟไลน์และตอนเปิด AI อยู่แล้ว (พิมพ์ซ้ำจะได้ไม่ถูกส่งไปถาม AI จนเสียโควตา)
  const isKeyword = async (text) => text.length <= 60 && (await keywordHash(text)) === expected;

  /** เปิดโหมด AI: คืน { ok, message } */
  async function unlock(text) {
    let r;
    try {
      r = await getJson("/api/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project, keyword: text }),
      });
    } catch {
      return { ok: false, message: "ติดต่อ backend ไม่ได้ ใช้โหมดออฟไลน์ต่อไปก่อน" };
    }
    const { res, body } = r;
    if (body.quota) { state.status = body.quota; showNotice(body.quota); }
    if (!res.ok) { changed(); return { ok: false, message: body.error || `เปิดโหมด AI ไม่ได้ (HTTP ${res.status})` }; }
    Object.assign(state, { active: true, key: text, model: body.model, available: true });
    changed();
    return { ok: true, message: "" };
  }

  function lock() { state.active = false; state.key = ""; changed(); }

  /** ถาม AI: คืน { ok, data } หรือ { ok: false, error, full } (ถ้าโควตาเต็มจะปิดโหมด AI ให้เอง) */
  async function ask(path, payload) {
    let r;
    try {
      r = await getJson(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Demo-Key": encodeURIComponent(state.key) },
        body: JSON.stringify(payload),
      }, 120000);
    } catch {
      return { ok: false, error: "ติดต่อ backend ไม่ได้" };
    }
    const { res, body } = r;
    if (body.quota) { state.status = body.quota; showNotice(body.quota); }
    if (res.ok) { changed(); return { ok: true, data: body }; }
    if (res.status === 401 || body.code === "quota_full" || body.code === "ai_off") {
      state.active = false;
      state.key = "";
    }
    changed();
    return { ok: false, error: body.error || `HTTP ${res.status}`, full: body.code === "quota_full" ? body.quota?.full : null };
  }

  return {
    get active() { return state.active; },
    get status() { return state.status; },
    get model() { return state.model; },
    checkStatus, isKeyword, unlock, lock, ask,
  };
}

// ---------- ป้ายเล็กมุมจอ เมื่อโควตาเต็ม ----------
const NOTICE_CSS = `
.ai-notice{position:fixed;right:16px;bottom:16px;z-index:50;max-width:min(340px,calc(100vw - 32px));display:flex;gap:8px;align-items:start;
padding:10px 12px;border-radius:10px;font-size:13px;line-height:1.5;background:var(--surface-1,#fff);color:var(--text-primary,#191919);
border:1px solid var(--line,#e3e5e8);box-shadow:0 6px 24px rgba(0,0,0,.12)}
.ai-notice .dot{flex:none;width:18px;height:18px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;color:#fff;background:#c97a00}
.ai-notice button{margin-left:auto;flex:none;border:0;background:transparent;color:inherit;opacity:.6;cursor:pointer;font-size:16px;line-height:1;padding:0 2px}`;

function showNotice(status) {
  if (typeof document === "undefined") return;
  let el = document.getElementById("aiNotice");
  const text = fullMessage(status);
  if (!text) { el?.remove(); return; }
  if (!document.getElementById("aiNoticeCss")) {
    const style = document.createElement("style");
    style.id = "aiNoticeCss";
    style.textContent = NOTICE_CSS;
    document.head.append(style);
  }
  if (!el) {
    el = document.createElement("div");
    el.id = "aiNotice";
    el.className = "ai-notice";
    el.setAttribute("role", "status");
    document.body.append(el);
  }
  el.innerHTML = `<span class="dot" aria-hidden="true">!</span><span></span><button type="button" aria-label="ปิด">×</button>`;
  el.querySelector("span:not(.dot)").textContent = `${text} · ตอนนี้แชทตอบแบบออฟไลน์`;
  el.querySelector("button").onclick = () => el.remove();
}
