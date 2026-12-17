// แชทถามข้อมูลโหมดออฟไลน์: ตอบคำถามที่พบบ่อยด้วยสคริปต์ (ไม่เรียก AI) ตัวเลขมาจาก insights.js ตัวเดียวกับ MCP server
// คืน { answer, charts: [chart spec], steps: [] }
import { findVehicles, normText } from "./thai-text.js";
import { overview, vehicleRows, orderDetail, orderRow, findOrders, problems, chartData, districtsOf, WINDOW_NAMES } from "./insights.js";

export const ROUTE_EXAMPLES = [
  "สรุปวันนี้",
  "จุดไหนสายบ้าง",
  "ต้นทุนแต่ละคันเท่าไร",
  "รถคันไหนบรรทุกเต็มสุด",
  "รถ 2 ไปไหนบ้าง",
  "ประหยัดได้เท่าไร",
];

const chart = (type, title, data) => ({ type, title, labels: data.labels, series: data.series, metric_label: data.metric_label });
const out = (answer, charts = []) => ({ answer, charts, steps: [] });
const n = (x) => Number(x ?? 0).toLocaleString("th-TH");
const listText = (rows, max = 6, unit = "จุด") => rows.slice(0, max).map((r) => `- ${r}`).join("\n") + (rows.length > max ? `\n- และอีก ${rows.length - max} ${unit}` : "");
const line = (r) => `${r.id} ${r.shop} (${r.district})${r.vehicle ? ` · ${r.vehicle} ลำดับ ${r.seq} ถึง ${r.eta}` : ""}`;
const topTie = (rows, key, dir = 1) => {
  const best = rows.reduce((m, r) => (dir * r[key] > dir * m ? r[key] : m), dir > 0 ? -Infinity : Infinity);
  return { best, rows: rows.filter((r) => r[key] === best) };
};

function summary(s) {
  const o = overview(s);
  const bad = [o.late && `สาย ${o.late}`, o.failed && `ส่งไม่สำเร็จ ${o.failed}`, o.unassigned && `ยังไม่ได้ลงรถ ${o.unassigned}`].filter(Boolean);
  const parts = [
    `วันนี้มี **${n(o.orders)} ออเดอร์** (${n(o.total_kg)} กก.) ใช้รถ **${o.vehicles_used}/${o.vehicles_total} คัน** ระยะทางรวม **${n(o.km)} กม.** ต้นทุน **${n(o.cost)} บาท** (ค่าน้ำมัน+สึกหรอ ${n(o.fuel_cost)} · ค่าแรง ${n(o.wage_cost)})`,
    o.on_time_pct != null ? `ถึงตรงช่วงที่ลูกค้าสะดวก ${o.on_time_pct}%${bad.length ? ` · ${bad.join(" · ")}` : " ไม่มีจุดสาย"}` : "",
    o.vs_in_order && o.vs_in_order.cost_saved > 0 ? `เทียบกับจัดตามลำดับออเดอร์ ระยะทางสั้นลง ${o.vs_in_order.km_saved_pct}% ประหยัด ${n(o.vs_in_order.cost_saved)} บาท` : "",
    o.sim_time ? `เวลาจำลอง ${o.sim_time} ส่งแล้ว ${o.delivered} จุด` : "",
    o.needs_reoptimize ? "ข้อมูลเปลี่ยนหลังจัดเส้นทาง ควรกด \"จัดเส้นทางใหม่\"" : "",
  ];
  return out(parts.filter(Boolean).join("\n"), [chart("stacked_bar", "จุดส่งของแต่ละคัน แยกตามสถานะ", chartData(s, "vehicle_stops"))]);
}

function vehicleAnswer(s, id) {
  const v = vehicleRows(s).find((x) => x.id === id);
  if (v.status !== "ใช้งาน" && !v.stops) return out(`**${v.name}** (${v.type}) ${v.status} ไม่มีงานวันนี้`);
  if (!v.stops) return out(`**${v.name}** (${v.type}) ยังไม่มีงาน${s.planned ? "" : " (ยังไม่ได้จัดเส้นทาง)"} รับได้ ${n(v.capacity_kg)} กก.`);
  const stops = findOrders(s, { vehicle: id }).map((o) => orderRow(s, o));
  const flag = (r) => (r.late_min ? ` ⚠ สาย ${r.late_min} นาที` : r.status === "ส่งไม่สำเร็จ" ? " ✕ ส่งไม่สำเร็จ" : "");
  return out([
    `**${v.name}** (${v.type}${v.status !== "ใช้งาน" ? ` · ${v.status}` : ""}) ${v.stops} จุด ออก ${v.depart} กลับถึงคลัง ${v.return}${v.overtime_min ? ` (เกินเวลาเลิกงาน ${v.overtime_min} นาที)` : ""}`,
    `ระยะทาง ${n(v.km)} กม. บรรทุก ${n(v.load_kg)}/${n(v.capacity_kg)} กก. (${v.load_pct}%) ต้นทุน ${n(v.cost)} บาท`,
    listText(stops.map((r) => `${r.seq}. ${r.id} ${r.shop} ถึง ${r.eta} (${r.window})${flag(r)}`), 12),
  ].join("\n"));
}

function orderAnswer(s, id) {
  const d = orderDetail(s, id);
  if (!d) return out(`ไม่พบออเดอร์ ${id} ในข้อมูลวันนี้`);
  const where = d.vehicle ? `อยู่ **${d.vehicle}** ลำดับที่ ${d.seq} ถึงประมาณ **${d.eta}**${d.planned_eta ? ` (แผนเดิม ${d.planned_eta})` : ""}` : d.status === "ยกเลิก" ? "ยกเลิกแล้ว" : `ยังไม่ได้ลงรถ${d.reason ? ` (${d.reason})` : ""}`;
  const note = d.late_min ? `ถึงหลังเวลาที่ลูกค้าสะดวก ${d.late_min} นาที ลองย้ายไปคันอื่นหรือคุยกับลูกค้าเรื่องเวลา` : d.wait_min ? `ถึงก่อนร้านเปิดรับ ต้องรอ ${d.wait_min} นาที` : d.status === "ยังไม่ได้ลงรถ" ? "กด \"จัดเส้นทางใหม่\" หรือลากออเดอร์ลงรถที่ยังรับน้ำหนักได้" : "";
  return out([`**${d.id} ${d.shop}** (${d.district}) ${d.items} รวม ${n(d.kg)} กก. รับของ${d.window}`, `${where} · สถานะ ${d.status}${d.live ? ` (${d.live})` : ""}`, note].filter(Boolean).join("\n"));
}

const WINDOW_WORDS = { early: /ก่อนร้านเปิด|เช้าตรู่/, morning: /ช่วงเช้า|ตอนเช้า|รอบเช้า/, afternoon: /บ่าย/, allday: /ทั้งวัน/ };

const INTENTS = [
  ["unassigned", /ยังไม่ได้(?:ลง|จัด)|ตกค้าง|ไม่มีรถ|ไม่ได้ลงรถ|ค้างอยู่/],
  ["failed", /ไม่สำเร็จ|ส่งไม่ได้|ส่งไม่ถึง/],
  ["late", /สาย|ไม่ทัน|เลยเวลา|เกินเวลา(?!เลิก)|เสี่ยง|ช้า/],
  ["wait", /ต้องรอ|ถึงก่อน|รอนาน|รอร้าน/],
  ["overtime", /โอที|ล่วงเวลา|เลิกงาน|กลับ(?:ถึง)?คลัง|กลับกี่โมง/],
  ["savings", /ประหยัด|เทียบ|ลดลง|ดีขึ้น|คุ้ม/],
  ["cost", /ต้นทุน|ค่าใช้จ่าย|ค่าน้ำมัน|ค่าแรง|บาท|แพง|เงิน/],
  ["load", /บรรทุก|เต็ม|น้ำหนัก|ความจุ|ว่าง|กก/],
  ["km", /ระยะ|กม\.?|กิโล|ไกล|วิ่ง/],
  ["window", /ช่วงเวลา|ช่วงรับ|ช่วงเช้า|ตอนเช้า|รอบเช้า|บ่าย|ก่อนร้านเปิด|ทั้งวัน/],
  ["district", /ย่าน|เขต|พื้นที่|โซน/],
  ["stops", /กี่จุด|จุดเยอะ|งานเยอะ|งานน้อย|ภาระ|แบ่งงาน|จำนวนจุด/],
  ["summary", /สรุป|ภาพรวม|รายงาน|ทั้งหมด|สถานะ|(?:แผน|เส้นทาง|งาน)วันนี้/],
];

/** ตอบคำถามจาก snapshot (ผ่าน sanitizeSnapshot หรือ routeSnapshot มาแล้ว) */
export function answerRoute(question, s) {
  const q = normText(question);
  if (!s.planned) return out("ยังไม่ได้จัดเส้นทาง กด \"จัดเส้นทางใหม่\" ในเมนูข้อมูลก่อน แล้วค่อยถามได้");

  const so = /SO[\s-]?(\d{1,4})/i.exec(q);
  if (so) return orderAnswer(s, `SO-${so[1].padStart(4, "0")}`);
  const intent = INTENTS.find(([, re]) => re.test(q))?.[0];
  const vs = findVehicles(s.vehicles, q);
  if (vs.length === 1 && !/ทุกคัน|คันไหน/.test(q)) return vehicleAnswer(s, vs[0]);

  const district = districtsOf(s).sort((a, b) => b.length - a.length).find((d) => q.includes(d));
  if (district) {
    const rows = findOrders(s, { district }).filter((o) => o.status === "planned").map((o) => orderRow(s, o));
    const cars = [...new Set(rows.map((r) => r.vehicle).filter(Boolean))];
    return out(`ย่าน**${district}** มี ${rows.length} ออเดอร์${cars.length ? ` ไปกับ ${cars.join(", ")}` : ""}\n${listText(rows.map((r) => `${line(r)}${r.late_min ? ` ⚠ สาย ${r.late_min} นาที` : ""}`), 10)}`);
  }

  const p = () => problems(s);
  const vr = () => vehicleRows(s).filter((v) => v.stops);
  switch (intent) {
    case "unassigned": {
      const rows = p().unassigned;
      return out(rows.length ? `มี **${rows.length} ออเดอร์**ที่ยังไม่ได้ลงรถ\n${listText(rows.map((r) => `${r.id} ${r.shop} ${r.kg} กก. (${r.reason ?? "ยังไม่ได้จัด"})`))}\nกด "จัดเส้นทางใหม่" หรือลากลงรถที่ยังรับน้ำหนักได้` : "ทุกออเดอร์ลงรถแล้ว ไม่มีที่ตกค้าง");
    }
    case "failed": {
      const rows = p().failed;
      return out(rows.length ? `ส่งไม่สำเร็จ **${rows.length} จุด**\n${listText(rows.map(line))}` : "ไม่มีจุดที่ส่งไม่สำเร็จ");
    }
    case "late": {
      const { late, failed } = p();
      if (!late.length) return out(`ไม่มีจุดที่คาดว่าจะสาย${failed.length ? ` (แต่ส่งไม่สำเร็จ ${failed.length} จุด)` : ""} ทุกจุดถึงภายในช่วงที่ลูกค้าสะดวก`, [chart("doughnut", "ออเดอร์แยกตามสถานะ", chartData(s, "status"))]);
      return out(`คาดว่าจะสาย **${late.length} จุด** (เรียงจากสายมากสุด)\n${listText(late.map((r) => `${line(r)} สาย ${r.late_min} นาที (รับถึง ${r.window.split(" ").pop().split("–")[1]})`))}\nลองย้ายไปคันที่ว่างกว่า หรือกด "จัดเส้นทางใหม่"`,
        [chart("stacked_bar", "จุดส่งของแต่ละคัน แยกตามสถานะ", chartData(s, "vehicle_stops"))]);
    }
    case "wait": {
      const rows = p().long_wait;
      return out(rows.length ? `จุดที่รถถึงก่อนร้านเปิดรับและต้องรอตั้งแต่ 30 นาที **${rows.length} จุด**\n${listText(rows.map((r) => `${line(r)} รอ ${r.wait_min} นาที`))}` : "ไม่มีจุดที่ต้องรอร้านเปิดรับนานเกิน 30 นาที");
    }
    case "overtime": {
      const rows = vr();
      const ot = rows.filter((v) => v.overtime_min);
      return out(`${listText(rows.map((v) => `${v.name} ออก ${v.depart} กลับถึงคลัง ${v.return} (เลิกงาน ${v.shift_end})${v.overtime_min ? ` ⚠ เกิน ${v.overtime_min} นาที` : ""}`), 20, "คัน")}\n${ot.length ? `มี ${ot.length} คันที่กลับเกินเวลาเลิกงาน` : "ทุกคันกลับถึงคลังก่อนเลิกงาน"}`);
    }
    case "savings": {
      const o = overview(s);
      if (!o.vs_in_order) return out("ตอนนี้ยังเทียบไม่ได้ เพราะข้อมูลเปลี่ยนหลังจัดเส้นทางหรือมีออเดอร์ที่ยังไม่ได้ลงรถ กด \"จัดเส้นทางใหม่\" ก่อนแล้วถามอีกครั้ง");
      const v = o.vs_in_order;
      return out(`ถ้าจัดตามลำดับเลขที่ออเดอร์ลงรถคันแรกจนเต็ม (แบบไม่มีระบบช่วย) จะวิ่ง ${n(s.baseline.km)} กม. ต้นทุน ${n(s.baseline.cost)} บาท สาย ${v.late_before} จุด\nแผนนี้วิ่ง **${n(o.km)} กม.** (สั้นลง ${v.km_saved_pct}%) ต้นทุน **${n(o.cost)} บาท** ประหยัด **${n(v.cost_saved)} บาท** สาย ${o.late} จุด`,
        [chart("bar", "ระยะทาง: จัดตามลำดับออเดอร์ เทียบกับแผนนี้", chartData(s, "savings"))]);
    }
    case "cost": {
      const rows = vr();
      const top = topTie(rows, "cost");
      const per = rows.filter((v) => v.cost_per_stop != null);
      const cheap = topTie(per, "cost_per_stop", -1);
      return out(`ต้นทุนรวม **${n(overview(s).cost)} บาท**\n${listText(rows.map((v) => `${v.name} ${n(v.cost)} บาท (น้ำมัน+สึกหรอ ${n(v.fuel_cost)} · ค่าแรง ${n(v.wage_cost)}) · ${v.stops} จุด เฉลี่ย ${n(v.cost_per_stop)} บาท/จุด`), 20, "คัน")}\nแพงสุด: ${top.rows.map((v) => v.name).join(", ")} · ต่อจุดถูกสุด: ${cheap.rows.map((v) => v.name).join(", ")}`,
        [chart("stacked_bar", "ต้นทุนของแต่ละคัน", chartData(s, "vehicle_cost"))]);
    }
    case "load": {
      const rows = vr();
      const top = topTie(rows, "load_pct"), low = topTie(rows, "load_pct", -1);
      return out(`${listText(rows.map((v) => `${v.name} ${n(v.load_kg)}/${n(v.capacity_kg)} กก. (${v.load_pct}%)`), 20, "คัน")}\nบรรทุกเต็มสุด: **${top.rows.map((v) => v.name).join(", ")}** (${top.best}%) · ว่างสุด: ${low.rows.map((v) => v.name).join(", ")} (${low.best}%)`,
        [chart("bar", "น้ำหนักบรรทุกเทียบความจุ", chartData(s, "vehicle_load"))]);
    }
    case "km": {
      const rows = vr();
      const top = topTie(rows, "km");
      return out(`ระยะทางรวม **${n(overview(s).km)} กม.** (ประมาณจากระยะเส้นตรง)\n${listText(rows.map((v) => `${v.name} ${n(v.km)} กม. · ${v.stops} จุด`), 20, "คัน")}\nวิ่งไกลสุด: ${top.rows.map((v) => v.name).join(", ")}`,
        [chart("bar", "ระยะทางของแต่ละคัน", chartData(s, "vehicle_km"))]);
    }
    case "window": {
      const w = Object.entries(WINDOW_WORDS).find(([, re]) => re.test(q))?.[0];
      if (w) {
        const rows = findOrders(s, { window: w }).filter((o) => o.status === "planned").map((o) => orderRow(s, o));
        const bad = rows.filter((r) => r.late_min || r.status === "ส่งไม่สำเร็จ" || r.status === "ยังไม่ได้ลงรถ");
        return out(`ออเดอร์ที่รับของ**${WINDOW_NAMES[w]}** ${rows.length} ออเดอร์${bad.length ? ` มีปัญหา ${bad.length}` : " ถึงทันทุกจุด"}\n${listText(rows.map((r) => `${line(r)}${r.late_min ? ` ⚠ สาย ${r.late_min} นาที` : ""}`), 10)}`);
      }
      const d = chartData(s, "window");
      return out(`ออเดอร์แยกตามช่วงรับของ\n${listText(d.labels.map((l, i) => `${l}: ${d.series.reduce((a, x) => a + x.values[i], 0)} ออเดอร์${d.series.slice(1).filter((x) => x.values[i]).map((x) => ` · ${x.name} ${x.values[i]}`).join("")}`), 10, "ช่วง")}`,
        [chart("stacked_bar", "ออเดอร์แยกตามช่วงรับของ", d)]);
    }
    case "district": {
      const d = chartData(s, "district");
      return out(`ย่านที่มีออเดอร์มากสุด: ${d.labels.slice(0, 3).map((l, i) => `**${l}** ${d.series[0].values[i]}`).join(" · ")} ออเดอร์ (ถามชื่อย่านเพื่อดูรายการได้)`,
        [chart("horizontal_bar", "ออเดอร์แยกตามย่าน", d)]);
    }
    case "stops": {
      const rows = vr();
      const top = topTie(rows, "stops"), low = topTie(rows, "stops", -1);
      return out(`${listText(rows.map((v) => `${v.name} ${v.stops} จุด ${n(v.load_kg)} กก.`), 20, "คัน")}\nงานเยอะสุด: **${top.rows.map((v) => v.name).join(", ")}** (${top.best} จุด) · น้อยสุด: ${low.rows.map((v) => v.name).join(", ")} (${low.best} จุด)`,
        [chart("stacked_bar", "จุดส่งของแต่ละคัน แยกตามสถานะ", chartData(s, "vehicle_stops"))]);
    }
    case "summary":
      return summary(s);
    default:
      if (vs.length > 1) return out(vs.map((id) => vehicleAnswer(s, id).answer).join("\n\n"));
      return out(`โหมดออฟไลน์ตอบได้เรื่อง: ภาพรวมวันนี้ จุดที่สาย/ยังไม่ได้ลงรถ ต้นทุน ระยะทาง น้ำหนักบรรทุก งานของรถแต่ละคัน ออเดอร์ (เช่น SO-0001) ช่วงรับของ (${Object.values(WINDOW_NAMES).slice(0, 4).join(" ")}) และย่าน\nลองถาม เช่น "${ROUTE_EXAMPLES[1]}" หรือ "${ROUTE_EXAMPLES[2]}"`);
  }
}
