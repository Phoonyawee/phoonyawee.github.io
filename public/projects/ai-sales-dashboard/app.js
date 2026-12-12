// หน้า dashboard: กราฟพื้นฐานคำนวณใน browser ได้เลย (ใช้ได้บน GitHub Pages)
// ส่วน "ถาม AI": ถ้ามี backend ที่ตั้ง API key ไว้ จะส่งไปให้ Claude + MCP server
// ถ้าไม่มี (เช่นบน GitHub Pages) จะใช้โหมดเดโม: ตอบด้วยสคริปต์จากข้อมูลจริงใน browser ไม่เรียก AI ไม่มีค่าใช้จ่าย
import { createSalesDB } from "./lib/sales-query.js";
import { createDemoAssistant } from "./lib/demo-assistant.js";
import { chartCard, destroyIn, registerEntities, fmt } from "./charts.js";

const $ = (id) => document.getElementById(id);
const API = (window.AI_DASHBOARD_CONFIG?.apiBase || "").replace(/\/$/, "");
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
let aiReady = false;
const history = [];
const demo = createDemoAssistant(db);
const DEMO_PILL = "โหมดเดโม · ไม่เสียค่า AI";
async function checkAi() {
  const pill = $("aiStatus");
  pill.textContent = DEMO_PILL;
  pill.className = "pill off";
  if (!API && location.hostname.endsWith("github.io")) return; // บน GitHub Pages ไม่มี backend: ไม่ต้องเรียกเลย
  try {
    const res = await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(15000) });
    aiReady = Boolean((await res.json()).ai);
  } catch { /* ไม่มี backend -> ใช้โหมดเดโม */ }
  pill.textContent = aiReady ? "AI พร้อมใช้งาน" : DEMO_PILL;
  pill.className = `pill ${aiReady ? "on" : "off"}`;
}
checkAi();

$("examples").innerHTML = EXAMPLES.map((q) => `<button type="button">${q}</button>`).join("");
$("examples").addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  $("question").value = e.target.textContent;
  $("askForm").requestSubmit();
});

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const richText = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

function bubble(cls, html) {
  const el = document.createElement("div");
  el.className = cls;
  el.innerHTML = html;
  $("conversation").append(el);
  return el;
}

function showAnswer(el, out, stepsLabel) {
  el.innerHTML = `<div class="text">${richText(out.answer)}</div>`;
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

$("askForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = $("question").value.trim();
  if (!question) return;
  bubble("msg-q", escapeHtml(question));
  $("question").value = "";

  if (!aiReady) {
    const out = demo.answer(question);
    const answer = bubble("msg-a", "");
    showAnswer(answer, out, "สคริปต์เดโมเรียก tools");
    answer.insertAdjacentHTML("afterbegin", `<div class="demo-tag">โหมดเดโม · ตอบด้วยสคริปต์จากข้อมูลจริง ไม่ได้เรียก AI</div>`);
    answer.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }
  const answer = bubble("msg-a", `<div class="text thinking">กำลังวิเคราะห์ข้อมูล</div>`);
  answer.scrollIntoView({ behavior: "smooth", block: "nearest" });
  $("askBtn").disabled = true;
  try {
    const res = await fetch(`${API}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history }),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
    showAnswer(answer, out, "AI เรียก MCP tools");
    history.push({ role: "user", text: question }, { role: "assistant", text: out.answer });
  } catch (err) {
    answer.className = "msg-a error";
    answer.innerHTML = `<div class="text">${escapeHtml(err.message)}</div>`;
  } finally {
    $("askBtn").disabled = false;
  }
});
