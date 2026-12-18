// ปุ่มควบคุม: คอม (WASD + เมาส์ + pointer lock) และมือถือ (จอยซ้าย ลากขวาเพื่อเล็ง ปุ่มยิง)
export function createInput(canvas, touchRoot) {
  const st = {
    mx: 0, mz: 0, // แกนเดิน (-1..1) mz บวก = เดินหน้า
    look: { dx: 0, dy: 0 }, // มุมกล้องที่สะสม (เรเดียน) เกมดึงไปใช้แล้วล้าง
    fire: false, touch: false, aim: false, sprint: false,
    lookScale: 1, // ลดความไวตอนซูม
    once: new Set(), // ปุ่มกดครั้งเดียว: jump, pickup, reload, heal, crouch, swap, slot0, slot1, aim (มือถือ)
    locked: false, everLocked: false, enabled: false,
  };
  const keys = new Set();
  const SENS = 0.0024, TOUCH_SENS = 0.0065;

  let joySprint = false;
  const axis = () => {
    st.mx = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0);
    st.mz = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0);
    st.sprint = keys.has("ShiftLeft") || keys.has("ShiftRight") || joySprint;
  };
  const MAP = {
    Space: "jump", KeyE: "pickup", KeyF: "pickup", KeyR: "reload", KeyH: "heal",
    KeyC: "crouch", ControlLeft: "crouch", KeyQ: "swap", Digit1: "slot0", Digit2: "slot1",
  };
  addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (MAP[e.code]) { st.once.add(MAP[e.code]); e.preventDefault(); }
    keys.add(e.code); axis();
  });
  addEventListener("keyup", (e) => { keys.delete(e.code); axis(); });
  addEventListener("blur", () => { keys.clear(); axis(); st.fire = false; st.aim = false; });

  // ตอนล็อกเมาส์ อีเวนต์จะไปที่ canvas จึงฟังทั้งเอกสาร
  document.addEventListener("mousedown", (e) => {
    if (st.touch || !st.enabled) return;
    if (!st.locked) {
      if (e.target === canvas || touchRoot.contains(e.target)) canvas.requestPointerLock?.();
      return;
    }
    if (e.button === 0) st.fire = true;
    if (e.button === 2) st.aim = true;
  });
  addEventListener("mouseup", (e) => { if (e.button === 0) st.fire = false; if (e.button === 2) st.aim = false; });
  addEventListener("contextmenu", (e) => { if (st.enabled) e.preventDefault(); });
  addEventListener("wheel", (e) => { if (st.locked && Math.abs(e.deltaY) > 4) st.once.add("swap"); }, { passive: true });
  document.addEventListener("pointerlockchange", () => {
    st.locked = document.pointerLockElement === canvas;
    if (st.locked) st.everLocked = true;
    if (!st.locked) { st.fire = false; st.aim = false; }
  });
  addEventListener("mousemove", (e) => {
    if (!st.locked) return;
    st.look.dx -= e.movementX * SENS * st.lookScale; st.look.dy -= e.movementY * SENS * st.lookScale;
  });

  // ---------- มือถือ ----------
  const joy = touchRoot.querySelector(".joy"), knob = touchRoot.querySelector(".knob");
  const fireBtn = touchRoot.querySelector("[data-act=fire]");
  let joyId = null, joyO = null, lookId = null, lookP = null, fireId = null, fireP = null;
  const R = 52;

  const setJoy = (t) => {
    let dx = t.clientX - joyO.x, dy = t.clientY - joyO.y;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    st.mx = dx / R; st.mz = -dy / R;
    joySprint = Math.hypot(st.mx, st.mz) > 0.96 && st.mz > 0.8; // ดันจอยสุดไปข้างหน้า = วิ่งเร็ว
    st.sprint = joySprint;
  };
  const onStart = (e) => {
    st.touch = true;
    document.body.classList.add("touch");
    for (const t of e.changedTouches) {
      const btn = t.target.closest?.("[data-act]");
      if (btn) {
        const act = btn.dataset.act;
        if (act === "fire") { st.fire = true; fireId = t.identifier; fireP = { x: t.clientX, y: t.clientY }; btn.classList.add("on"); }
        else st.once.add(act);
        e.preventDefault();
        continue;
      }
      if (t.clientX < innerWidth * 0.42 && joyId === null) {
        joyId = t.identifier; joyO = { x: t.clientX, y: t.clientY };
        joy.style.left = `${t.clientX}px`; joy.style.top = `${t.clientY}px`;
        joy.classList.add("on"); knob.style.transform = "";
      } else if (lookId === null) {
        lookId = t.identifier; lookP = { x: t.clientX, y: t.clientY };
      }
      e.preventDefault();
    }
  };
  const onMove = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) setJoy(t);
      else if (t.identifier === lookId || t.identifier === fireId) {
        const p = t.identifier === lookId ? lookP : fireP;
        st.look.dx -= (t.clientX - p.x) * TOUCH_SENS * st.lookScale; st.look.dy -= (t.clientY - p.y) * TOUCH_SENS * st.lookScale;
        p.x = t.clientX; p.y = t.clientY;
      }
    }
    e.preventDefault();
  };
  const onEnd = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; st.mx = 0; st.mz = 0; joySprint = false; st.sprint = false; joy.classList.remove("on"); }
      if (t.identifier === lookId) lookId = null;
      if (t.identifier === fireId) { fireId = null; st.fire = false; fireBtn.classList.remove("on"); }
    }
  };
  touchRoot.addEventListener("touchstart", onStart, { passive: false });
  touchRoot.addEventListener("touchmove", onMove, { passive: false });
  touchRoot.addEventListener("touchend", onEnd);
  touchRoot.addEventListener("touchcancel", onEnd);

  st.take = (name) => st.once.delete(name);
  st.takeLook = () => { const l = { ...st.look }; st.look.dx = 0; st.look.dy = 0; return l; };
  st.reset = () => { st.once.clear(); st.fire = false; st.aim = false; st.look.dx = st.look.dy = 0; };
  return st;
}
