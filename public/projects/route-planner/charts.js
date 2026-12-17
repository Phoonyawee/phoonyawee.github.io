// วาดกราฟจาก "chart spec" ด้วย Chart.js: { type, title, labels, series: [{name, values}], metric_label }
// type: bar | horizontal_bar | stacked_bar | stacked_hbar | line | pie | doughnut
// กราฟแท่งใส่ series ที่มี as: "line" ได้ (เส้นบนแกนเดียวกัน หน่วยเดียวกัน) และ dashed: true = เส้นประ

const MAX_SLOTS = 6; // จำนวนสีหมวดหมู่ที่ผ่านการตรวจ ถ้าเกินให้รวมเป็น "อื่นๆ"
const OTHER = "อื่นๆ";
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// สีผูกกับ "ชื่อสิ่งนั้น" ไม่ใช่ลำดับ: สาขาเดิมได้สีเดิมทุกกราฟ แม้จะเรียงหรือกรองใหม่
// เรียกหนึ่งครั้งต่อหนึ่งมิติ (สาขา, หมวดสินค้า, ...) แต่ละมิติเริ่มที่สีที่ 1
const slotOf = new Map();
export function registerEntities(names) {
  names.forEach((n, i) => { if (!slotOf.has(n)) slotOf.set(n, (i % MAX_SLOTS) + 1); });
}
function colorFor(name, fallbackIndex) {
  if (name === OTHER) return css("--text-secondary");
  const slot = slotOf.get(name) ?? ((fallbackIndex % MAX_SLOTS) + 1);
  return css(`--series-${slot}`);
}

const isPct = (label) => /%/.test(label || "");
const isBaht = (label) => /บาท/.test(label || "");
export function fmt(v, label, compact = false) {
  if (v == null) return "–";
  if (isPct(label)) return `${v.toLocaleString("th-TH", { maximumFractionDigits: 1 })}%`;
  if (compact && Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString("th-TH", { maximumFractionDigits: 1 })} ล้าน`;
  if (compact && Math.abs(v) >= 1e3) return `${(v / 1e3).toLocaleString("th-TH", { maximumFractionDigits: 1 })} พัน`;
  return v.toLocaleString("th-TH", { maximumFractionDigits: 2 });
}
const unitOf = (label) => (isPct(label) ? "%" : isBaht(label) ? "บาท" : (label || "").replace(/^.*?\(|\)$/g, ""));

// กราฟวงกลม: ชิ้นที่เกิน 5 ชิ้นแรก (เรียงมากไปน้อย) รวมเป็น "อื่นๆ"
function foldSlices(labels, values) {
  if (labels.length <= MAX_SLOTS) return { labels, values };
  const order = labels.map((l, i) => i).sort((a, b) => values[b] - values[a]);
  const keep = order.slice(0, MAX_SLOTS - 1);
  const rest = order.slice(MAX_SLOTS - 1).reduce((s, i) => s + values[i], 0);
  return { labels: [...keep.map((i) => labels[i]), OTHER], values: [...keep.map((i) => values[i]), rest] };
}
// กราฟหลาย series: เกิน 6 ชุด รวมชุดที่เหลือเป็น "อื่นๆ"
function foldSeries(series) {
  if (series.length <= MAX_SLOTS) return series;
  const keep = series.slice(0, MAX_SLOTS - 1);
  const rest = series.slice(MAX_SLOTS - 1);
  const values = rest[0].values.map((_, i) => rest.reduce((s, x) => s + (x.values[i] || 0), 0));
  return [...keep, { name: OTHER, values }];
}

function chartConfig(spec) {
  const text = css("--text-secondary");
  const grid = css("--grid");
  const surface = css("--surface-1");
  const label = spec.metric_label;
  const round = spec.type === "pie" || spec.type === "doughnut";
  const horizontal = spec.type === "horizontal_bar" || spec.type === "stacked_hbar";
  const stacked = spec.type === "stacked_bar" || spec.type === "stacked_hbar";
  const font = { family: getComputedStyle(document.body).fontFamily, size: 12 };

  let labels = spec.labels;
  let datasets;
  if (round) {
    const folded = foldSlices(spec.labels, spec.series[0].values);
    labels = folded.labels;
    datasets = [{
      data: folded.values,
      backgroundColor: labels.map((l, i) => colorFor(l, i)),
      borderColor: surface, borderWidth: 2, hoverOffset: 4,
    }];
  } else {
    const series = foldSeries(spec.series);
    const single = series.length === 1;
    datasets = series.map((s, i) => {
      const color = single && !slotOf.has(s.name) ? css("--series-1") : colorFor(s.name, i);
      if (spec.type === "line" || s.as === "line") {
        return {
          type: "line", order: 0, label: s.name, data: s.values, borderColor: color, backgroundColor: color,
          borderWidth: 2, borderDash: s.dashed ? [6, 4] : [], pointRadius: s.as === "line" ? 3 : 0, pointHoverRadius: 5, pointHitRadius: 12,
          tension: s.as === "line" ? 0 : 0.25, stepped: s.as === "line" && s.stepped ? "middle" : false,
        };
      }
      // แท่งซ้อน: มนเฉพาะปลายแท่งบนสุด และเว้นร่อง 2px ระหว่างชิ้น
      const last = i === series.length - 1;
      return {
        order: 1, label: s.name, data: s.values, backgroundColor: color,
        borderRadius: !stacked || last ? 4 : 0, borderSkipped: "start", maxBarThickness: 28,
        borderColor: surface, borderWidth: stacked ? (horizontal ? { right: 2 } : { top: 2 }) : 0,
      };
    });
  }

  const showLegend = round || datasets.length > 1;
  const valueAxis = {
    beginAtZero: true, stacked,
    grid: { color: grid }, border: { display: false },
    ticks: { color: text, font, maxTicksLimit: 6, precision: spec.integer ? 0 : undefined, callback: (v) => fmt(v, label, true) },
  };
  const catAxis = {
    stacked, grid: { display: false }, border: { color: grid },
    ticks: { color: text, font, autoSkip: labels.length > 8, maxRotation: 45 },
  };

  return {
    type: round ? spec.type : spec.type === "line" ? "line" : "bar",
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
      indexAxis: horizontal ? "y" : "x",
      interaction: round ? { mode: "nearest", intersect: true } : { mode: "index", intersect: false },
      cutout: spec.type === "doughnut" ? "58%" : undefined,
      plugins: {
        legend: {
          display: showLegend, position: round && innerWidth > 600 ? "right" : "top", align: "start",
          labels: { color: css("--text-primary"), font, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: "rectRounded", sort: (a, b) => (a.datasetIndex ?? a.index) - (b.datasetIndex ?? b.index) },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed?.y ?? ctx.parsed?.x ?? ctx.parsed;
              const raw = typeof ctx.raw === "number" ? ctx.raw : v;
              if (round) {
                const total = ctx.dataset.data.reduce((s, x) => s + x, 0);
                return ` ${ctx.label}: ${fmt(raw, label)} (${fmt((raw / total) * 100, "%")})`;
              }
              return ` ${ctx.dataset.label}: ${fmt(horizontal ? ctx.parsed.x : ctx.parsed.y, label)}`;
            },
          },
        },
      },
      scales: round ? {} : horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
    },
  };
}

function tableHtml(spec) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const head = `<tr><th></th>${spec.series.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr>`;
  const body = spec.labels.map((l, i) =>
    `<tr><td>${esc(l)}</td>${spec.series.map((s) => `<td>${fmt(s.values[i], spec.metric_label)}</td>`).join("")}</tr>`).join("");
  return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

const rendered = []; // เก็บไว้วาดใหม่เมื่อสลับโหมดสว่าง/มืด

/** สร้างการ์ดกราฟ (พร้อมปุ่มดูเป็นตาราง) แล้วคืน element */
export function chartCard(spec) {
  const card = document.createElement("figure");
  card.className = "chart-card";
  card.style.margin = "0";
  const unit = unitOf(spec.metric_label);
  card.innerHTML = `
    <div class="chart-head">
      <h3></h3>
      <button type="button" aria-pressed="false">ดูเป็นตาราง</button>
    </div>
    <div class="chart-box"><canvas role="img"></canvas></div>
    <div class="chart-table" hidden></div>`;
  card.querySelector("h3").textContent = spec.title;
  if (unit) card.querySelector("h3").insertAdjacentHTML("beforeend", ` <span class="unit">(${unit})</span>`);
  const canvas = card.querySelector("canvas");
  canvas.setAttribute("aria-label", `${spec.title} ${spec.labels.length} รายการ`);
  const table = card.querySelector(".chart-table");
  table.innerHTML = tableHtml(spec);
  const btn = card.querySelector("button");
  btn.addEventListener("click", () => {
    const showTable = table.hidden;
    table.hidden = !showTable;
    card.querySelector(".chart-box").hidden = showTable;
    btn.textContent = showTable ? "ดูเป็นกราฟ" : "ดูเป็นตาราง";
    btn.setAttribute("aria-pressed", String(showTable));
  });
  const entry = { canvas, spec, chart: null };
  entry.chart = new window.Chart(canvas, chartConfig(spec));
  rendered.push(entry);
  return card;
}

/** ลบกราฟที่อยู่ใน container ออกจากหน่วยความจำ */
export function destroyIn(container) {
  for (let i = rendered.length - 1; i >= 0; i--) {
    if (container.contains(rendered[i].canvas)) { rendered[i].chart.destroy(); rendered.splice(i, 1); }
  }
}

const redrawAll = () => {
  for (const e of rendered) { e.chart.destroy(); e.chart = new window.Chart(e.canvas, chartConfig(e.spec)); }
};
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redrawAll);
matchMedia("(min-width: 601px)").addEventListener("change", redrawAll);
