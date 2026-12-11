// ขั้นที่ 3: Frontend คุยกับ MCP ผ่าน "bridge" ได้ 2 แบบ
//  - http:    มี Node backend (npm start) เรียก REST API -> backend -> MCP server
//  - browser: ไม่มี backend (เช่น GitHub Pages) รัน MCP server+client ใน browser เลย
const $ = (id) => document.getElementById(id);

async function createHttpBridge() {
  const call = async (url, body) => {
    const res = await fetch(url, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  };
  await call("api/tools"); // ถ้าไม่มี backend จะ throw แล้วไปใช้โหมด browser
  return {
    mode: "http",
    listTools: () => call("api/tools"),
    callTool: (name, args = {}) => call(`api/tools/${name}`, args),
  };
}

let mcp;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- การ์ดสถิติ + กราฟ ----------
const history = [];
async function refreshStats() {
  try {
    const s = await mcp.callTool("get_system_stats");
    $("load").textContent = s.load1 ?? "n/a";
    $("cpus").textContent = `${s.cpus ?? "?"} cores`;
    $("mem").textContent = s.memUsedPct == null ? "n/a" : `${s.memUsedPct}%`;
    $("memTotal").textContent = s.memTotalMB == null ? "browser นี้ไม่รองรับ" :
      `จาก ${s.memTotalMB.toLocaleString()} MB${s.source === "browser" ? " (JS heap)" : ""}`;
    const h = Math.floor(s.uptimeSec / 3600), m = Math.floor((s.uptimeSec % 3600) / 60);
    $("uptime").textContent = h ? `${h}h ${m}m` : `${m}m ${s.uptimeSec % 60}s`;
    $("host").textContent = s.hostname;
    if (s.memUsedPct != null) history.push(s.memUsedPct);
    if (history.length > 60) history.shift();
    drawChart();
    $("status").textContent = mcp.mode === "http" ? "MCP เชื่อมต่อแล้ว (Node backend)" : "MCP ทำงานใน browser"; $("status").className = "pill ok";
  } catch (e) {
    $("status").textContent = "เชื่อมต่อไม่ได้"; $("status").className = "pill bad";
  }
}
function drawChart() {
  const W = 600, H = 160, n = 60;
  const peak = Math.max(...history, 0);
  const max = [1, 2, 5, 10, 25, 50, 100].find((m) => peak <= m * 0.8) ?? 100; // ปรับสเกลตามข้อมูล
  $("chartMax").textContent = `สเกล 0–${max}%`;
  const pts = history.map((v, i) => `${(i + n - history.length) * (W / (n - 1))},${H - (v / max) * H}`);
  const grid = [0.25, 0.5, 0.75].map((p) => `<line x1="0" x2="${W}" y1="${H - p * H}" y2="${H - p * H}" stroke="currentColor" opacity=".1"/>`).join("");
  $("chart").innerHTML = grid +
    `<polyline points="${pts.join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
}

// ---------- งาน ----------
async function refreshTasks() {
  const { tasks } = await mcp.callTool("list_tasks", { status: "all" });
  const open = tasks.filter((t) => !t.done).length;
  $("openCount").textContent = open;
  $("doneCount").textContent = `เสร็จแล้ว ${tasks.length - open} งาน`;
  $("tasks").innerHTML = tasks.map((t) => `
    <li class="${t.done ? "done" : ""}">
      <span class="prio ${t.priority}">${t.priority}</span>
      <span class="t">${esc(t.title)}</span>
      ${t.done ? "" : `<button data-id="${t.id}">เสร็จ</button>`}
    </li>`).join("") || `<li class="muted">ยังไม่มีงาน</li>`;
}
$("taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  await mcp.callTool("add_task", Object.fromEntries(f));
  e.target.reset();
  refreshTasks();
});
$("tasks").addEventListener("click", async (e) => {
  const id = e.target.dataset.id;
  if (!id) return;
  await mcp.callTool("complete_task", { id: Number(id) });
  refreshTasks();
});

// ---------- Tool Explorer: สร้างฟอร์มอัตโนมัติจาก inputSchema ของ MCP ----------
let tools = [];
function renderToolForm() {
  const tool = tools.find((t) => t.name === $("toolSelect").value);
  $("toolDesc").textContent = tool.description || "";
  const props = tool.inputSchema?.properties || {};
  $("toolForm").innerHTML = Object.entries(props).map(([key, p]) => {
    const input = p.enum
      ? `<select name="${key}">${p.enum.map((v) => `<option ${v === p.default ? "selected" : ""}>${v}</option>`).join("")}</select>`
      : `<input name="${key}" type="${p.type === "number" ? "number" : "text"}" placeholder="${esc(p.description || "")}">`;
    return `<label>${key} <small class="muted">(${p.type || "enum"})</small>${input}</label>`;
  }).join("") + `<button>เรียก ${tool.name}</button>`;
}
$("toolSelect").addEventListener("change", renderToolForm);
$("toolForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const tool = tools.find((t) => t.name === $("toolSelect").value);
  const args = {};
  for (const [k, v] of new FormData(e.target)) {
    if (v === "") continue;
    args[k] = tool.inputSchema.properties[k].type === "number" ? Number(v) : v;
  }
  try {
    const out = await mcp.callTool(tool.name, args);
    $("toolResult").textContent = JSON.stringify(out, null, 2);
  } catch (err) {
    $("toolResult").textContent = "Error: " + err.message;
  }
  refreshTasks();
});

async function init() {
  try {
    mcp = await createHttpBridge();
  } catch {
    const { createBrowserBridge } = await import("./mcp-browser.bundle.js");
    mcp = await createBrowserBridge();
  }
  tools = await mcp.listTools();
  $("toolSelect").innerHTML = tools.map((t) => `<option>${t.name}</option>`).join("");
  renderToolForm();
  refreshStats(); refreshTasks();
  setInterval(refreshStats, 2000);
}
init();
