// โควตาการถาม AI แยกตามโปรเจกต์: วันละ N ข้อ เดือนละ M ข้อ (นับตามเวลาไทย)
// ที่เก็บตัวนับ:
// - ถ้าตั้ง UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN ไว้ ใช้ Upstash Redis (ฟรี และไม่หายตอน server หลับ)
// - ถ้าไม่ได้ตั้ง เก็บในหน่วยความจำ: ตัวนับจะเริ่มใหม่ทุกครั้งที่ server restart หรือหลับ (Render ฟรีหลับเมื่อไม่มีคนใช้ ~15 นาที)

const TZ_OFFSET_MS = 7 * 3600_000; // Asia/Bangkok ไม่มี daylight saving

/** วันที่/เดือนตามเวลาไทย และเวลาที่จะรีเซ็ต */
export function periods(now = Date.now()) {
  const th = new Date(now + TZ_OFFSET_MS);
  const y = th.getUTCFullYear(), m = th.getUTCMonth(), d = th.getUTCDate();
  const pad = (n) => String(n).padStart(2, "0");
  const nextDay = Date.UTC(y, m, d + 1) - TZ_OFFSET_MS;
  const nextMonth = Date.UTC(y, m + 1, 1) - TZ_OFFSET_MS;
  return {
    day: `${y}-${pad(m + 1)}-${pad(d)}`,
    month: `${y}-${pad(m + 1)}`,
    dayResetsAt: new Date(nextDay).toISOString(),
    monthResetsAt: new Date(nextMonth).toISOString(),
    dayTtl: Math.ceil((nextDay - now) / 1000) + 3600,
    monthTtl: Math.ceil((nextMonth - now) / 1000) + 3600,
  };
}

export function memoryStore() {
  const m = new Map(); // key -> { n, exp }
  const live = (k) => {
    const e = m.get(k);
    if (e && e.exp <= Date.now()) { m.delete(k); return undefined; }
    return e;
  };
  return {
    persistent: false,
    async incr(key, ttlSec) {
      const e = live(key) || { n: 0, exp: Date.now() + ttlSec * 1000 };
      e.n++;
      m.set(key, e);
      return e.n;
    },
    async decr(key) { const e = live(key); if (e && e.n > 0) e.n--; },
    async get(keys) { return keys.map((k) => live(k)?.n || 0); },
  };
}

export function upstashStore(url, token, fetchImpl = fetch) {
  const call = async (path, body) => {
    const res = await fetchImpl(`${url.replace(/\/$/, "")}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Upstash ${res.status}`);
    return res.json();
  };
  return {
    persistent: true,
    async incr(key, ttlSec) {
      const [r] = await call("/pipeline", [["INCR", key], ["EXPIRE", key, String(ttlSec)]]);
      if (r.error) throw new Error(r.error);
      return Number(r.result);
    },
    async decr(key) { await call("/", ["DECR", key]); },
    async get(keys) {
      const r = await call("/", ["MGET", ...keys]);
      return (r.result || []).map((v) => Number(v) || 0);
    },
  };
}

export function storeFromEnv(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL, token = env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? upstashStore(url, token) : memoryStore();
}

/**
 * @param {{store: ReturnType<typeof memoryStore>, dayLimit: number, monthLimit: number, now?: () => number}} o
 */
export function createQuota({ store, dayLimit, monthLimit, now = Date.now }) {
  const keys = (project, p) => [`quota:${project}:d:${p.day}`, `quota:${project}:m:${p.month}`];

  async function status(project) {
    const p = periods(now());
    const [d, m] = await store.get(keys(project, p));
    return {
      day: { used: Math.min(d, dayLimit), limit: dayLimit, resetsAt: p.dayResetsAt },
      month: { used: Math.min(m, monthLimit), limit: monthLimit, resetsAt: p.monthResetsAt },
      full: m >= monthLimit ? "month" : d >= dayLimit ? "day" : null,
      persistent: store.persistent,
    };
  }

  /** จองสิทธิ์ 1 คำถาม: คืน { ok, full?, status } */
  async function reserve(project) {
    const p = periods(now());
    const [dk, mk] = keys(project, p);
    const m = await store.incr(mk, p.monthTtl);
    const d = await store.incr(dk, p.dayTtl);
    if (m > monthLimit || d > dayLimit) {
      await store.decr(mk);
      await store.decr(dk);
      return { ok: false, full: m > monthLimit ? "month" : "day", status: await status(project) };
    }
    return { ok: true, status: await status(project) };
  }

  /** คืนสิทธิ์เมื่อเรียก AI ไม่สำเร็จ (ไม่นับข้อที่ error) */
  async function refund(project) {
    const p = periods(now());
    for (const k of keys(project, p)) await store.decr(k);
  }

  return { status, reserve, refund };
}
