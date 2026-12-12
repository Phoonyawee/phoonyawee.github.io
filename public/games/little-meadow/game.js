'use strict';
const Meadow = (() => {
  const crops = {
    carrot: { name: 'แครอต', cost: 8, sell: 22, days: 2, row: 0 },
    tomato: { name: 'มะเขือเทศ', cost: 15, sell: 42, days: 3, row: 1 },
    corn: { name: 'ข้าวโพด', cost: 25, sell: 72, days: 4, row: 2 }
  };
  const orders = [
    { name: 'ครัวป้านิด', items: { carrot: 2 }, pay: 56, gift: 'tomato' },
    { name: 'ร้านแซนด์วิช', items: { tomato: 1, carrot: 1 }, pay: 83, gift: 'corn' },
    { name: 'ร้านข้าวโพดปิ้งลุงชัย', items: { corn: 2 }, pay: 185, gift: 'tomato' },
    { name: 'ร้านสลัดหน้าสวน', items: { tomato: 2, carrot: 2 }, pay: 163, gift: 'corn' },
    { name: 'ตลาดเช้า', items: { carrot: 1, corn: 1, tomato: 1 }, pay: 180, gift: 'corn' }
  ];
  const empty = () => ({ crop: null, growth: 0, watered: false });
  const rain = s => s.day % 4 === 0;
  const price = s => 80 + (s.plots.length - 4) * 35;
  const ready = p => !!p.crop && p.growth >= crops[p.crop].days;
  const dry = p => !!p.crop && !p.watered && !ready(p);
  const order = s => s.deliveredDay === s.day ? null : orders[(s.deliveries || 0) % orders.length];
  function fresh() {
    return { version: 1, day: 1, money: 60, plots: Array.from({ length: 4 }, empty),
      seeds: { carrot: 3, tomato: 0, corn: 0 }, basket: { carrot: 0, tomato: 0, corn: 0 },
      earned: 0, harvested: 0, won: false, log: ['เริ่มต้นด้วยแครอต 3 ถุงและเงิน 60 เหรียญ'],
      deliveries: 0, deliveredDay: 0 };
  }
  function note(s, text) {
    s.log.unshift('วันที่ ' + s.day + ' · ' + text);
    s.log.length = Math.min(20, s.log.length);
  }
  function buy(s, id) {
    const c = crops[id];
    if (!c || s.money < c.cost) return false;
    s.money -= c.cost; s.seeds[id]++;
    note(s, 'ซื้อเมล็ด' + c.name + ' −' + c.cost + ' เหรียญ');
    return true;
  }
  function plant(s, i, id) {
    const p = s.plots[i];
    if (!p || !crops[id] || p.crop || s.seeds[id] < 1) return false;
    s.seeds[id]--; p.crop = id; p.growth = 0; p.watered = rain(s);
    note(s, 'ปลูก' + crops[id].name + ' แปลง ' + (i + 1));
    return true;
  }
  function water(s, i) {
    const p = s.plots[i];
    if (!p || !dry(p)) return false;
    p.watered = true;
    note(s, 'รดน้ำแปลง ' + (i + 1));
    return true;
  }
  function harvest(s, i) {
    const p = s.plots[i];
    if (!p || !ready(p)) return false;
    s.basket[p.crop]++; s.harvested++;
    note(s, 'เก็บ' + crops[p.crop].name + ' 1 ชิ้น');
    s.plots[i] = empty();
    return true;
  }
  function sleep(s) {
    let grown = 0;
    for (const p of s.plots) {
      if (p.crop && p.watered && !ready(p)) { p.growth++; grown++; }
    }
    s.day++;
    for (const p of s.plots) p.watered = !!p.crop && rain(s);
    note(s, 'ผักโต ' + grown + ' แปลง' + (rain(s) ? ' · ฝนตกรดน้ำให้แล้ว' : ''));
  }
  function sale(s, reserve = false) {
    const keep = reserve && order(s) ? order(s).items : {};
    const items = {};
    let total = 0;
    for (const [id, c] of Object.entries(crops)) {
      items[id] = Math.max(0, s.basket[id] - (keep[id] || 0));
      total += items[id] * c.sell;
    }
    return { items, total };
  }
  function sell(s, reserve = false) {
    const { items, total } = sale(s, reserve);
    if (!total) return false;
    for (const id of Object.keys(crops)) s.basket[id] -= items[id];
    s.money += total; s.earned += total;
    note(s, 'ขายผัก +' + total + ' เหรียญ');
    return true;
  }
  function canDeliver(s) {
    const job = order(s);
    return !!job && Object.entries(job.items).every(([id, n]) => s.basket[id] >= n);
  }
  function deliver(s) {
    const job = order(s);
    if (!canDeliver(s)) return false;
    for (const [id, n] of Object.entries(job.items)) s.basket[id] -= n;
    s.money += job.pay; s.earned += job.pay; s.seeds[job.gift]++;
    s.deliveries = (s.deliveries || 0) + 1; s.deliveredDay = s.day;
    note(s, 'ส่งผักให้' + job.name + ' +' + job.pay + ' เหรียญ และเมล็ด' + crops[job.gift].name);
    return true;
  }
  function expand(s) {
    const n = price(s);
    if (s.plots.length >= 12 || s.money < n) return false;
    s.money -= n; s.plots.push(empty());
    note(s, 'เปิดแปลงเพิ่ม −' + n + ' เหรียญ');
    return true;
  }
  function goal(s) {
    if (!s.won && s.earned >= 500 && s.plots.length >= 8) {
      s.won = true; note(s, 'เปิดครบ 8 แปลงและขายผักได้ 500 เหรียญแล้ว');
    }
    // An expansion can otherwise leave a player with no harvest and no way to buy seeds.
    if (s.money < crops.carrot.cost && s.plots.every(p => !p.crop) &&
      Object.keys(crops).every(id => !s.seeds[id] && !s.basket[id])) {
      s.seeds.carrot = 1; note(s, 'ป้านิดแบ่งเมล็ดแครอตให้ 1 ถุง');
    }
  }
  function valid(s) {
    const count = n => Number.isSafeInteger(n) && n >= 0;
    if (!s || s.version !== 1 || !count(s.day) || !s.day ||
        !count(s.money) || !count(s.earned) || !count(s.harvested) ||
        typeof s.won !== 'boolean' || !Array.isArray(s.plots) || s.plots.length < 4 ||
        s.plots.length > 12 || !Array.isArray(s.log) || s.log.length > 20 ||
        s.log.some(t => typeof t !== 'string' || t.length > 500)) return false;
    for (const bag of [s.seeds, s.basket]) {
      if (!bag || !Object.keys(crops).every(id => count(bag[id]))) return false;
    }
    return s.plots.every(p => p && typeof p.watered === 'boolean' && count(p.growth) &&
      (p.crop === null ? p.growth === 0 : Object.hasOwn(crops, p.crop) && p.growth <= crops[p.crop].days));
  }
  function restore(parsed) {
    if (!valid(parsed)) return null;
    for (const k of ['deliveries', 'deliveredDay']) {
      if (!Number.isSafeInteger(parsed[k]) || parsed[k] < 0) parsed[k] = 0;
    }
    if (parsed.deliveredDay > parsed.day) parsed.deliveredDay = 0;
    return parsed;
  }
  return { crops, fresh, rain, price, ready, dry, buy, plant, water, harvest, sleep,
    sale, sell, order, canDeliver, deliver, expand, goal, valid, restore };
})();
if (typeof module !== 'undefined') module.exports = Meadow;

if (typeof document !== 'undefined') (() => {
  const G = Meadow, $ = id => document.getElementById(id), key = 'little-meadow-v1';
  const crops = Object.entries(G.crops);
  let s = G.fresh(), tool = 'carrot', saveOK = true, drag = null, actionTimer, rewardTimer, walkTimer;
  try {
    const raw = localStorage.getItem(key);
    if (raw) s = G.restore(JSON.parse(raw)) || s;
  } catch { saveOK = false; }
  G.goal(s);
  const at = i => (i * 100 / 3) + '%';
  const text = (id, v) => { $(id).textContent = v; };
  function node(tag, label = '', cls = '') {
    const el = document.createElement(tag); el.className = cls; el.textContent = label; return el;
  }
  function art(row, col, cls = '') {
    const icon = node('i', '', 'sprite ' + cls);
    icon.setAttribute('aria-hidden', 'true');
    icon.style.setProperty('--x', at(col)); icon.style.setProperty('--y', at(row));
    return icon;
  }
  function reward(msg) {
    clearTimeout(rewardTimer);
    text('reward', msg);
    rewardTimer = setTimeout(() => text('reward', ''), 1550);
  }
  function persist() {
    G.goal(s);
    try { localStorage.setItem(key, JSON.stringify(s)); saveOK = true; }
    catch { saveOK = false; }
  }
  function commit() { persist(); render(); }
  function animate(plot, action) {
    const farmer = $('farmer'), sprite = farmer.firstElementChild;
    const r = plot.getBoundingClientRect(), stage = $('field').getBoundingClientRect();
    const left = (r.left - stage.left) / stage.width * 100;
    const right = (r.right - stage.left) / stage.width * 100;
    const faceRight = left < 50;
    const top = (r.top - stage.top + r.height * .54) / stage.height * 100;
    clearTimeout(walkTimer); clearTimeout(actionTimer);
    farmer.style.left = (faceRight ? left - 1 : right + 1) + '%';
    farmer.style.top = top + '%';
    farmer.style.transform = 'translate(-50%,-76%) scaleX(' + (faceRight ? 1 : -1) + ')';
    const play = row => {
      sprite.classList.remove('playing');
      sprite.style.setProperty('--pose', at(row));
      void sprite.offsetWidth;
      sprite.classList.add('playing');
    };
    play(0);
    walkTimer = setTimeout(() => {
      play(action === 'water' ? 1 : action === 'harvest' ? 3 : 2);
      actionTimer = setTimeout(() => {
        sprite.classList.remove('playing');
        farmer.style.left = ''; farmer.style.top = ''; farmer.style.transform = '';
      }, 590);
    }, 225);
  }
  const tools = [
    ...crops.map(([id, c]) => [id, c.name, c.row, 3]),
    ['water', 'รดน้ำ', 3, 0], ['harvest', 'เก็บผัก', 3, 1]
  ];
  for (const [id, label, row, col] of tools) {
    const b = node('button');
    b.id = 'tool-' + id;
    b.append(art(row, col), node('span', label));
    if (G.crops[id]) b.append(node('b'));
    b.onclick = () => { tool = id; renderTools(); };
    $('tools').append(b);
  }
  function renderTools() {
    for (const [id] of tools) {
      const b = $('tool-' + id);
      b.classList.toggle('selected', id === tool);
      b.setAttribute('aria-pressed', String(id === tool));
      if (G.crops[id]) {
        b.querySelector('b').textContent = s.seeds[id];
        b.setAttribute('aria-label', G.crops[id].name + ' ' + s.seeds[id] + ' ถุง');
      }
    }
    const thirsty = s.plots.some(G.dry), ripe = s.plots.some(G.ready);
    const planted = s.plots.some(p => p.crop), space = s.plots.some(p => !p.crop);
    let hint;
    if (tool === 'water' && thirsty) hint = 'ลากบัวรดน้ำผ่านแปลงที่ดินแห้ง';
    else if (tool === 'harvest' && ripe) hint = 'ลากตะกร้าผ่านผักที่เก็บได้';
    else if (G.crops[tool] && s.seeds[tool] && space) hint = 'แตะหรือลากผ่านแปลงว่างเพื่อปลูก' + G.crops[tool].name;
    else if (ripe) hint = 'เลือกตะกร้าแล้วแตะผักที่เก็บได้';
    else if (thirsty) hint = 'เลือกบัวรดน้ำแล้วลากผ่านแปลงผัก';
    else if (planted) hint = 'ผักได้น้ำแล้ว จบวันเพื่อให้ผักโต';
    else if (G.crops[tool]) hint = 'เมล็ด' + G.crops[tool].name + 'หมดแล้ว ซื้อเพิ่มที่ร้าน';
    else hint = 'เลือกเมล็ดแล้วแตะแปลงว่าง';
    text('hint', hint);
  }
  // Open the middle beds first; expansions grow around them without moving existing plots.
  const cells = [1, 2, 5, 6, 0, 3, 4, 7, 9, 10, 8, 11];
  function drawPlot(b, i) {
    const p = s.plots[i], c = G.crops[p.crop], mature = G.ready(p);
    const desc = !c ? 'แปลงว่าง' : mature ? 'เก็บได้' : p.watered ? 'ชุ่มน้ำ' : 'รอน้ำ';
    b.className = 'plot' + (p.watered ? ' wet' : '') + (mature ? ' ready' : '');
    b.replaceChildren();
    if (!c) b.append(node('span', '+', 'plus'));
    else {
      const stage = mature ? 2 : p.growth === 0 ? 0 : 1;
      b.append(art(c.row, stage, 'plant' + (stage === 0 ? ' young' : '')));
      b.append(node('span', mature ? desc : (p.watered ? 'ชุ่ม ' : '') + p.growth + '/' + c.days, 'plot-label'));
    }
    const title = 'แปลง ' + (i + 1) + ' ' + (c ? c.name + ' ' + p.growth + '/' + c.days + ' วัน ' : '') + desc;
    b.setAttribute('aria-label', title); b.title = title;
  }
  function renderPlots() {
    const area = $('plots');
    while (area.children.length > s.plots.length) area.lastElementChild.remove();
    s.plots.forEach((_, i) => {
      let b = area.children[i];
      if (!b) {
        b = node('button'); b.dataset.index = String(i);
        b.style.gridColumn = cells[i] % 4 + 1;
        b.style.gridRow = Math.floor(cells[i] / 4) + 1;
        b.onclick = e => { if (e.detail === 0) tend(i); };
        area.append(b);
      }
      drawPlot(b, i);
    });
  }
  function refreshed() {
    const dry = s.plots.filter(G.dry).length, ready = s.plots.filter(G.ready).length;
    text('count', s.plots.length + ' แปลง');
    text('farm-status', 'รอน้ำ ' + dry + ' · เก็บได้ ' + ready);
    text('forecast', 'พรุ่งนี้' + ((s.day + 1) % 4 === 0 ? 'ฝนตก' : 'แดดออก'));
    text('save-status', saveOK ? 'บันทึกในเครื่องนี้' : 'บันทึกไม่ได้ในเบราว์เซอร์นี้');
    renderTools();
  }
  function tend(i) {
    const p = s.plots[i];
    if (!p) return;
    const action = tool, id = p.crop;
    const ok = action === 'water' ? G.water(s, i) :
      action === 'harvest' ? G.harvest(s, i) : G.plant(s, i, action);
    if (!ok) {
      if (drag && drag.changed) return;
      const c = G.crops[id];
      let msg = c ? G.ready(p) ? 'เลือกตะกร้าเพื่อเก็บ' + c.name :
        p.watered ? 'รดน้ำแล้ว อีก ' + (c.days - p.growth) + ' วันเก็บได้' : 'เลือกบัวรดน้ำก่อนจบวัน' :
        G.crops[action] ? 'ซื้อเมล็ด' + G.crops[action].name + 'เพิ่มที่ร้าน' : 'เลือกเมล็ดเพื่อปลูกก่อน';
      text('hint', msg); return;
    }
    if (drag) drag.changed = true;
    const b = $('plots').children[i];
    animate(b, action); drawPlot(b, i); b.classList.add('tended');
    if (action === 'harvest') reward(G.crops[id].name + ' +1');
    persist(); refreshed(); renderOrder(); renderBasket(); renderJournal();
  }
  const plots = $('plots');
  function sweep(x, y) {
    const b = document.elementFromPoint(x, y)?.closest('button.plot');
    if (!b || !plots.contains(b)) return;
    const i = Number(b.dataset.index);
    if (drag.seen.has(i)) return;
    drag.seen.add(i); tend(i);
  }
  plots.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0 || !e.target.closest('.plot')) return;
    e.preventDefault(); plots.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, seen: new Set(), changed: false };
    sweep(e.clientX, e.clientY);
  });
  plots.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 12));
    for (let i = 1; i <= steps; i++) sweep(drag.x + dx * i / steps, drag.y + dy * i / steps);
    drag.x = e.clientX; drag.y = e.clientY;
  });
  for (const evt of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    plots.addEventListener(evt, e => { if (drag?.id === e.pointerId) drag = null; });
  }
  window.addEventListener('blur', () => { drag = null; });
  for (const [id, c] of crops) {
    const row = node('div', '', 'seed'), info = node('div'), buy = node('button', 'ซื้อ ' + c.cost);
    info.append(node('b', c.name), node('small', c.days + ' วัน · ขาย ' + c.sell + ' เหรียญ'));
    buy.id = 'buy-' + id;
    buy.setAttribute('aria-label', 'ซื้อเมล็ด' + c.name + ' ' + c.cost + ' เหรียญ');
    buy.onclick = () => {
      if (!G.buy(s, id)) return;
      tool = id; commit();
      text('hint', 'เลือก' + c.name + 'แล้ว · แตะแปลงว่างเพื่อปลูก');
    };
    row.append(art(c.row, 3), info, buy); $('seeds').append(row);
  }
  function renderOrder() {
    const job = G.order(s), req = $('request');
    req.replaceChildren();
    text('order-count', 'ส่งแล้ว ' + s.deliveries + ' ครั้ง');
    $('deliver').hidden = !job;
    if (!job) {
      text('customer', 'ส่งผักแล้ว');
      req.append(node('p', 'พรุ่งนี้มีใบสั่งใหม่'));
      return;
    }
    text('customer', 'ใบสั่งจาก' + job.name);
    for (const [id, n] of Object.entries(job.items)) {
      const c = G.crops[id], row = node('div', '', 'wanted');
      row.append(art(c.row, 3), node('span', c.name), node('b', Math.min(s.basket[id], n) + ' / ' + n));
      req.append(row);
    }
    req.append(node('p', 'รับ ' + job.pay + ' เหรียญ กับเมล็ด' + G.crops[job.gift].name + ' 1 ถุง'));
    $('deliver').disabled = !G.canDeliver(s);
    text('deliver', 'ส่งผักตามใบสั่ง');
  }
  function renderBasket() {
    const all = G.sale(s).total, spare = G.sale(s, true).total;
    $('basket').replaceChildren();
    text('basket-count', crops.reduce((n, [id]) => n + s.basket[id], 0) + ' ชิ้น');
    for (const [id, c] of crops) {
      if (!s.basket[id]) continue;
      const row = node('div', '', 'basket-row');
      row.append(art(c.row, 3), node('span', c.name + ' × ' + s.basket[id]), node('b', c.sell * s.basket[id] + ' เหรียญ'));
      $('basket').append(row);
    }
    text('sell', all ? 'ขายทั้งหมด ' + all + ' เหรียญ' : 'ยังไม่มีผักให้ขาย');
    $('sell').disabled = !all;
    $('surplus').hidden = !spare || spare === all;
    text('surplus', 'ขายเฉพาะส่วนเกิน ' + spare + ' เหรียญ');
  }
  function renderJournal() {
    text('goal', s.won ? 'เปิดครบ 8 แปลงและขายผักได้ 500 เหรียญแล้ว' :
      'เปิดแปลง ' + Math.min(s.plots.length, 8) + '/8 · ขายผักแล้ว ' + Math.min(s.earned, 500) + '/500 เหรียญ');
    $('goal-bar').style.width = (Math.min(1, s.earned / 500) + Math.min(1, s.plots.length / 8)) * 50 + '%';
    $('log').replaceChildren(...s.log.slice(0, 7).map(t => node('li', t)));
  }
  function render() {
    text('day', s.day); text('money', s.money);
    $('field').classList.toggle('rainy', G.rain(s));
    text('weather', G.rain(s) ? 'ฝนตก · ไม่ต้องรดน้ำ' : 'แดดออก');
    for (const [id, c] of crops) $('buy-' + id).disabled = s.money < c.cost;
    $('expand').disabled = s.plots.length >= 12 || s.money < G.price(s);
    text('expand', s.plots.length === 12 ? 'ครบ 12 แปลงแล้ว' : 'เพิ่มแปลง ' + G.price(s) + ' เหรียญ');
    renderPlots(); refreshed(); renderOrder(); renderBasket(); renderJournal();
  }
  // A long drag can suppress the following compatibility click in mobile browsers.
  // Handle completed taps once, and leave native scrolling and keyboard activation alone.
  let endTap = null;
  $('sleep').addEventListener('touchstart', e => {
    endTap = e.touches.length === 1 ? e.touches[0] : null;
  }, { passive: true });
  $('sleep').addEventListener('touchcancel', () => { endTap = null; });
  $('sleep').addEventListener('touchend', e => {
    const t = e.changedTouches[0], from = endTap;
    endTap = null;
    if (!from || !t || t.identifier !== from.identifier || e.touches.length || !e.cancelable ||
        Math.hypot(t.clientX - from.clientX, t.clientY - from.clientY) > 9 ||
        document.elementFromPoint(t.clientX, t.clientY) !== $('sleep')) return;
    e.preventDefault();
    $('sleep').click();
  }, { passive: false });
  $('sleep').onclick = () => {
    const dry = s.plots.filter(G.dry).length;
    if (dry && !confirm('ยังไม่ได้รดน้ำ ' + dry + ' แปลง ผักจะไม่โตในคืนนี้ จบวันเลยไหม?')) return;
    G.sleep(s); commit();
    $('field').classList.remove('next');
    void $('field').offsetWidth; $('field').classList.add('next');
    reward('วันที่ ' + s.day + (G.rain(s) ? ' · ฝนตก' : ''));
  };
  $('deliver').onclick = () => {
    const job = G.order(s);
    if (!G.deliver(s)) return;
    commit();
    text('request', '+' + job.pay + ' เหรียญ · รับเมล็ด' + G.crops[job.gift].name + 'แล้ว พรุ่งนี้มีใบสั่งใหม่');
  };
  function sell(reserve) {
    const amount = G.sale(s, reserve).total;
    if (!reserve && G.sale(s, true).total < amount &&
      !confirm('มีผักที่ใช้ส่งตามใบสั่งอยู่ในตะกร้า ขายทั้งหมดเลยไหม?')) return;
    if (G.sell(s, reserve)) { commit(); reward('+' + amount + ' เหรียญ'); }
  }
  $('sell').onclick = () => sell(false);
  $('surplus').onclick = () => sell(true);
  $('expand').onclick = () => { if (G.expand(s)) { commit(); reward('มี ' + s.plots.length + ' แปลงแล้ว'); } };
  $('reset').onclick = () => {
    if (!confirm('ลบเงิน ผัก และความคืบหน้าเดิมเพื่อเริ่มฟาร์มใหม่ไหม?')) return;
    s = G.fresh(); tool = 'carrot'; commit(); reward('เริ่มฟาร์มใหม่');
  };
  render();
})();
