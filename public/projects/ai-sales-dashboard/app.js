// หน้า dashboard: กราฟพื้นฐานคำนวณใน browser ได้เลย (ใช้ได้บน GitHub Pages)
// ส่วน "ถาม AI": ปกติตอบแบบออฟไลน์ (สคริปต์จากข้อมูลจริงใน browser ไม่เรียก AI ไม่มีค่าใช้จ่าย)
// พิมพ์คีย์เวิร์ดในช่องแชทเพื่อสลับเป็น AI จริง: backend -> Claude -> MCP server (จำกัดวันละ 10 / เดือนละ 50 คำถาม)
import { createSalesDB } from "./lib/sales-query.js";
import { createDemoAssistant } from "./lib/demo-assistant.js";
import { createAiMode, modelName, remainingText } from "./lib/ai-mode.js";
import { chartCard, destroyIn, registerEntities, fmt } from "./charts.js";

const $ = (id) => document.getElementById(id);
const CONFIG = window.AI_DASHBOARD_CONFIG || {};
const EXAMPLES = [
  "ยอดขายรายเดือนของแต่ละสาขาเป็นอย่างไร",
  "สัดส่วนยอดขายแต่ละหมวดสินค้า",
  "พนักงานขายคนไหนทำยอดได้ดีที่สุด 5 อันดับ",
  "สาขาไหนทำได้ตามเป้ามากที่สุด",
  "ไตรมาสไหนกำไรขั้นต้นสูงสุด",
  "สินค้าไหนมีอัตรากำไรต่ำที่สุด",
];

const data = await (await fetch("data/sales.json")).json();
const db = createSalesDB(data);
const info = db.info();
registerEntities(info.branches);
registerEntities(info.categories);
registerEntities(["ยอดขายจริง"]);
$("dataNote").textContent = `${info.title} · ${info.row_count.toLocaleString("th-TH")} รายการ · ${info.note}`;

// ---------- ตัวกรอง ----------
const monthLabel = (m) => db.query({ group_by: "month", filters: { month_from: m, month_to: m } }).labels[0];
const opt = (v, t = v) => `<option value="${v}">${t}</option>`;
$("fBranch").insertAdjacentHTML("beforeend", info.branches.map((b) => opt(b)).join(""));
$("fCategory").insertAdjacentHTML("beforeend", info.categories.map((c) => opt(c)).join(""));
const monthOptions = info.months.map((m) => opt(m, monthLabel(m))).join("");
$("fFrom").innerHTML = monthOptions;
$("fTo").innerHTML = monthOptions;
function resetFilters() {
  $("fBranch").value = ""; $("fCategory").value = "";
  $("fFrom").value = info.months[0]; $("fTo").value = info.months.at(-1);
}
function currentFilters() {
  let from = $("fFrom").value, to = $("fTo").value;
  if (from > to) [from, to] = [to, from];
  const f = { month_from: from, month_to: to };
  if ($("fBranch").value) f.branch = [$("fBranch").value];
  if ($("fCategory").value) f.category = [$("fCategory").value];
  return f;
}

// ---------- KPI + กราฟพื้นฐาน ----------
function renderDashboard() {
  const f = currentFilters();
  const k = db.kpis(f);
  const tiles = [
    ["ยอดขาย", `${fmt(k.sales)}`, "บาท"],
    ["กำไรขั้นต้น", `${fmt(k.profit)}`, `บาท · อัตรากำไร ${fmt(k.margin_pct, "%")}`],
    ["จำนวนบิล", fmt(k.bills), `${fmt(k.quantity)} ชิ้น`],
    ["ยอดเฉลี่ยต่อบิล", fmt(Math.round(k.avg_bill)), "บาท"],
  ];
  $("kpis").innerHTML = tiles.map(([l, v, s]) =>
    `<div class="panel kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="sub">${s}</div></div>`).join("");

  // ยอดขายเทียบเป้ามีได้เฉพาะระดับสาขา (เป้าไม่ได้แยกหมวดสินค้า)
  const trend = f.category
    ? { ...db.query({ metric: "sales", group_by: "month", filters: f }), type: "line", title: "ยอดขายรายเดือน" }
    : {
        ...db.compareToTarget({ group_by: "month", branch: f.branch, month_from: f.month_from, month_to: f.month_to }),
        type: "line", title: "ยอดขายจริงเทียบเป้า รายเดือน", metric_label: "ยอดขาย (บาท)",
      };
  const specs = [
    trend,
    { ...db.query({ metric: "sales", group_by: "category", filters: f }), type: "doughnut", title: "สัดส่วนยอดขายตามหมวดสินค้า" },
    { ...db.query({ metric: "sales", group_by: "branch", filters: f }), type: "bar", title: "ยอดขายตามสาขา" },
    { ...db.query({ metric: "sales", group_by: "product", filters: f, sort: "desc", limit: 5 }), type: "horizontal_bar", title: "สินค้าขายดี 5 อันดับ" },
  ];
  const grid = $("charts");
  destroyIn(grid);
  grid.replaceChildren(...specs.map(chartCard));
}
for (const id of ["fBranch", "fCategory", "fFrom", "fTo"]) $(id).addEventListener("change", renderDashboard);
$("fReset").addEventListener("click", () => { resetFilters(); renderDashboard(); });
resetFilters();
renderDashboard();

// ---------- ถาม AI ----------
const history = []; // เฉพาะบทสนทนาในโหมด AI จริง
const demo = createDemoAssistant(db);
const ai = createAiMode({ apiBase: CONFIG.apiBase, project: "sales", keywordHash: CONFIG.keywordHash, onChange: renderPill });

function renderPill() {
  const pill = $("aiStatus");
  if (ai.active) {
    pill.className = "pill on";
    pill.innerHTML = `AI จริง · ${escapeHtml(modelName(ai.model))}${ai.status ? ` · ${remainingText(ai.status)}` : ""} <button type="button" class="pill-off" title="กลับไปโหมดออฟไลน์">ปิด</button>`;
    pill.querySelector("button").onclick = () => { ai.lock(); history.length = 0; };
  } else {
    pill.className = "pill off";
    pill.textContent = "โหมดออฟไลน์ · ไม่เสียค่า AI";
  }
}
renderPill();
ai.checkStatus(); // ดูโควตา (ไม่เสียค่า AI) ถ้าเต็มจะขึ้นป้ายมุมจอ

$("examples").innerHTML = EXAMPLES.map((q) => `<button type="button">${q}</button>`).join("");
$("examples").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  $("question").value = e.target.textContent;
  $("askForm").requestSubmit();
});

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
const richText = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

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
  el.innerHTML = `${tag ? `<div class="mode-tag">${escapeHtml(tag)}</div>` : ""}<div class="text">${richText(out.answer)}</div>`;
  if (out.charts?.length) {
    const box = document.createElement("div");
    box.className = "charts";
    box.append(...out.charts.map(chartCard));
    el.append(box);
  }
  if (out.steps?.length) {
    const steps = out.steps.map((s) => `<li><b>${escapeHtml(s.tool)}</b> <code>${escapeHtml(JSON.stringify(s.input))}</code></li>`).join("");
    el.insertAdjacentHTML("beforeend",
      `<details class="steps"><summary>${stepsLabel} ${out.steps.length} ครั้ง</summary><ol>${steps}</ol></details>`);
  }
}

const OFFLINE_TAG = "ออฟไลน์ · ตอบด้วยสคริปต์จากข้อมูลจริง ไม่ได้เรียก AI";
const answerOffline = (el, question, note) => showAnswer(el, demo.answer(question), "สคริปต์เรียก tools", note ? `${note} · ${OFFLINE_TAG}` : OFFLINE_TAG);
const busy = (on) => { $("askBtn").disabled = on; };

async function unlockAi(text) {
  const el = bubble("msg-a", `<div class="text thinking">กำลังเชื่อมต่อ AI (ถ้าเซิร์ฟเวอร์หลับอยู่ อาจใช้เวลาเกือบ 1 นาที)</div>`);
  const r = await ai.unlock(text);
  if (!r.ok) {
    el.className = "msg-a error";
    el.innerHTML = `<div class="text">${escapeHtml(r.message)}</div>`;
    return;
  }
  el.innerHTML = `<div class="text">เปิดโหมด AI จริงแล้ว: <strong>${escapeHtml(modelName(ai.model))}</strong> ตอบโดยเรียก tools ของ MCP server
${remainingText(ai.status)} (เดือนนี้เหลือ ${ai.status.month.limit - ai.status.month.used} ข้อ) พิมพ์คำถามได้เลย</div>`;
}

$("askForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = $("question").value.trim();
  if (!question || $("askBtn").disabled) return;
  bubble("msg-q", escapeHtml(question));
  $("question").value = "";
  busy(true);
  try {
    if (ai.active && await ai.isKeyword(question)) {
      bubble("msg-a", `<div class="text">เปิดโหมด AI จริงอยู่แล้ว (${remainingText(ai.status)}) พิมพ์คำถามได้เลย กด "ปิด" ที่ป้ายด้านบนถ้าต้องการกลับเป็นโหมดออฟไลน์</div>`);
      return;
    }
    if (await ai.isKeyword(question)) return await unlockAi(question);
    if (!ai.active) return answerOffline(bubble("msg-a", ""), question);

    const el = bubble("msg-a", `<div class="text thinking">AI กำลังวิเคราะห์ข้อมูล</div>`);
    const r = await ai.ask("/api/ask", { question, history });
    if (r.ok) {
      showAnswer(el, r.data, "AI เรียก MCP tools", `${modelName(r.data.model || ai.model)} · ${remainingText(r.data.quota)}`);
      history.push({ role: "user", text: question }, { role: "assistant", text: r.data.answer });
    } else if (r.full) {
      history.length = 0;
      answerOffline(el, question, r.error);
    } else {
      el.className = "msg-a error";
      el.innerHTML = `<div class="text">${escapeHtml(r.error)}</div>`;
    }
  } finally {
    busy(false);
  }
});
