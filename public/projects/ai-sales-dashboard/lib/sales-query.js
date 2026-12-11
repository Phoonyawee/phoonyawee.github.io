// เครื่องมือสรุปข้อมูลยอดขาย (ไม่มี dependency) ใช้ร่วมกันทั้ง MCP server (Node) และหน้าเว็บ (browser)

export const METRICS = {
  sales: "ยอดขาย (บาท)",
  cost: "ต้นทุน (บาท)",
  profit: "กำไรขั้นต้น (บาท)",
  margin_pct: "อัตรากำไรขั้นต้น (%)",
  quantity: "จำนวนชิ้น",
  bills: "จำนวนบิล (ไม่ซ้ำ)",
  avg_bill: "ยอดเฉลี่ยต่อบิล (บาท)",
};

export const GROUP_BY = {
  none: "รวมทั้งหมด",
  month: "เดือน",
  quarter: "ไตรมาส",
  weekday: "วันในสัปดาห์",
  branch: "สาขา",
  salesperson: "พนักงานขาย",
  category: "หมวดสินค้า",
  product: "สินค้า",
};

const MONTHS_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const WEEKDAYS_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function createSalesDB(data) {
  const { dims, products } = data;
  const categoryOf = products.map((p) => p.category);
  const categories = [...new Set(categoryOf)];

  // แปลงแถวแบบย่อให้อ่านง่าย พร้อมคำนวณคีย์สำหรับจัดกลุ่มไว้ล่วงหน้า
  const rows = data.rows.map(([date, b, s, p, quantity, sales, cost, bill]) => {
    const month = date.slice(0, 7);
    const m = Number(date.slice(5, 7));
    return {
      date, month, quantity, sales, cost, bill,
      branch: dims.branch[b], salesperson: dims.salesperson[s], product: dims.product[p], category: categoryOf[p],
      quarter: `${date.slice(0, 4)}-Q${Math.ceil(m / 3)}`,
      weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
    };
  });
  const targets = data.targets.map(([month, b, target]) => ({ month, branch: dims.branch[b], target }));
  const months = [...new Set(rows.map((r) => r.month))].sort();

  const label = (groupBy, key) => {
    if (groupBy === "month") return `${MONTHS_TH[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(0, 4)) + 543 - 2500}`;
    if (groupBy === "quarter") return key.replace(/^(\d{4})-Q/, "Q");
    if (groupBy === "weekday") return WEEKDAYS_TH[key];
    return key;
  };
  // ลำดับธรรมชาติของแต่ละมิติ (ใช้เมื่อไม่ได้สั่ง sort ตามค่า)
  const naturalOrder = {
    month: months, quarter: [...new Set(rows.map((r) => r.quarter))].sort(), weekday: [1, 2, 3, 4, 5, 6, 0],
    branch: dims.branch, salesperson: dims.salesperson, category: categories, product: dims.product, none: ["__all__"],
  };

  function check(value, allowed, field) {
    if (value != null && !allowed.includes(value)) {
      throw new Error(`${field} "${value}" ไม่ถูกต้อง ค่าที่ใช้ได้: ${allowed.join(", ")}`);
    }
  }
  function filterRows(filters = {}) {
    const f = filters || {};
    const lists = { branch: dims.branch, salesperson: dims.salesperson, category: categories, product: dims.product };
    for (const [k, allowed] of Object.entries(lists)) for (const v of f[k] || []) check(v, allowed, k);
    for (const k of ["month_from", "month_to"]) {
      if (f[k] != null && !/^\d{4}-\d{2}$/.test(f[k])) throw new Error(`${k} ต้องเป็นรูปแบบ YYYY-MM`);
    }
    const sets = Object.fromEntries(Object.keys(lists).map((k) => [k, f[k]?.length ? new Set(f[k]) : null]));
    return rows.filter((r) =>
      Object.entries(sets).every(([k, set]) => !set || set.has(r[k])) &&
      (!f.month_from || r.month >= f.month_from) &&
      (!f.month_to || r.month <= f.month_to));
  }

  function aggregate(list) {
    const t = { sales: 0, cost: 0, quantity: 0, bills: 0 };
    const bills = new Set(); // นับบิลไม่ซ้ำ: บิลเดียวมีได้หลายบรรทัด
    for (const r of list) { t.sales += r.sales; t.cost += r.cost; t.quantity += r.quantity; bills.add(r.bill); }
    t.bills = bills.size;
    const profit = t.sales - t.cost;
    return {
      ...t, profit,
      margin_pct: t.sales ? round((profit / t.sales) * 100) : 0,
      avg_bill: t.bills ? round(t.sales / t.bills) : 0,
    };
  }

  function groupRows(list, groupBy) {
    const groups = new Map();
    for (const r of list) {
      const key = groupBy === "none" ? "__all__" : r[groupBy];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    return groups;
  }

  /**
   * สรุปตัวเลขตามมิติที่เลือก
   * @param {{metric?: string, group_by?: string, split_by?: string|null, filters?: object, sort?: string, limit?: number|null}} q
   */
  function query(q = {}) {
    const metric = q.metric || "sales";
    const groupBy = q.group_by || "none";
    const splitBy = q.split_by || null;
    const sort = q.sort || "natural";
    check(metric, Object.keys(METRICS), "metric");
    check(groupBy, Object.keys(GROUP_BY), "group_by");
    check(splitBy, Object.keys(GROUP_BY).filter((g) => g !== "none" && g !== groupBy), "split_by");
    check(sort, ["natural", "desc", "asc"], "sort");

    const list = filterRows(q.filters);
    const groups = groupRows(list, groupBy);
    let keys = naturalOrder[groupBy].filter((k) => groups.has(k));
    if (sort !== "natural" && !splitBy) {
      const val = (k) => aggregate(groups.get(k))[metric];
      keys.sort((a, b) => (sort === "desc" ? val(b) - val(a) : val(a) - val(b)));
    }
    if (q.limit && q.limit > 0) keys = keys.slice(0, q.limit);
    const labels = keys.map((k) => (groupBy === "none" ? "รวม" : label(groupBy, k)));

    let series;
    if (!splitBy) {
      series = [{ name: METRICS[metric], values: keys.map((k) => aggregate(groups.get(k))[metric]) }];
    } else {
      const splitKeys = naturalOrder[splitBy].filter((s) => list.some((r) => r[splitBy] === s));
      series = splitKeys.map((s) => ({
        name: label(splitBy, s),
        values: keys.map((k) => aggregate(groups.get(k).filter((r) => r[splitBy] === s))[metric]),
      }));
    }
    return {
      metric, metric_label: METRICS[metric], group_by: groupBy, split_by: splitBy,
      filters: q.filters || {}, matched_rows: list.length, labels, series,
    };
  }

  /** เทียบยอดขายจริงกับเป้า แยกตามเดือนหรือสาขา */
  function compareToTarget({ group_by = "month", branch = [], month_from, month_to } = {}) {
    check(group_by, ["month", "branch"], "group_by");
    for (const b of branch) check(b, dims.branch, "branch");
    const inRange = (m) => (!month_from || m >= month_from) && (!month_to || m <= month_to);
    const okBranch = (b) => !branch.length || branch.includes(b);
    const keys = group_by === "month" ? months.filter(inRange) : dims.branch.filter(okBranch);
    const actual = keys.map((k) => rows
      .filter((r) => r[group_by] === k && inRange(r.month) && okBranch(r.branch))
      .reduce((s, r) => s + r.sales, 0));
    const target = keys.map((k) => targets
      .filter((t) => t[group_by] === k && inRange(t.month) && okBranch(t.branch))
      .reduce((s, t) => s + t.target, 0));
    return {
      group_by,
      labels: keys.map((k) => label(group_by, k)),
      series: [{ name: "ยอดขายจริง", values: actual }, { name: "เป้ายอดขาย", values: target }],
      achievement_pct: keys.map((_, i) => (target[i] ? round((actual[i] / target[i]) * 100, 1) : null)),
    };
  }

  function info() {
    return {
      title: data.meta.title,
      note: data.meta.note,
      date_range: { from: rows[0]?.date, to: rows.at(-1)?.date },
      months,
      row_count: rows.length,
      branches: dims.branch,
      salespeople: dims.salesperson,
      categories,
      products: products.map((p) => ({ name: p.name, category: p.category, price: p.price, unit_cost: p.cost })),
      metrics: METRICS,
      group_by_options: GROUP_BY,
      totals: aggregate(rows),
    };
  }

  return { info, query, compareToTarget, kpis: (filters) => aggregate(filterRows(filters)) };
}
