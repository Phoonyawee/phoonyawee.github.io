// ปุ่มควบคุม: คอม (WASD + เมาส์ + pointer lock) และมือถือ (จอยซ้าย ลากขวาเพื่อเล็ง ปุ่มยิง)
export function createInput(canvas, touchRoot) {
  const st = {
    mx: 0, mz: 0, // แกนเดิน (-1..1) mz บวก = เดินหน้า
    look: { dx: 0, dy: 0 }, // มุมกล้องที่สะสม (เรเดียน) เกมดึงไปใช้แล้วล้าง
    fire: false, touch: false,
    once: new Set(), // ปุ่มกดครั้งเดียว: jump, pickup, reload, heal
    locked: false, everLocked: false, enabled: false,
  };
  const keys = new Set();
  const SENS = 0.0024, TOUCH_SENS = 0.0065;

  const axis = () => {
    st.mx = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0);
    st.mz = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0);
  };
  const MAP = { Space: "jump", KeyE: "pickup", KeyF: "pickup", KeyR: "reload", KeyH: "heal" };
  addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (MAP[e.code]) { st.once.add(MAP[e.code]); e.preventDefault(); }
    keys.add(e.code); axis();
  });
  addEventListener("keyup", (e) => { keys.delete(e.code); axis(); });
  addEventListener("blur", () => { keys.clear(); axis(); st.fire = false; });

  // ตอนล็อกเมาส์ อีเวนต์จะไปที่ canvas จึงฟังทั้งเอกสาร
  document.addEventListener("mousedown", (e) => {
    if (st.touch || !st.enabled) return;
    if (!st.locked) {
      if (e.target === canvas || touchRoot.contains(e.target)) canvas.requestPointerLock?.();
      return;
    }
    if (e.button === 0) st.fire = true;
  });
  addEventListener("mouseup", (e) => { if (e.button === 0) st.fire = false; });
  document.addEventListener("pointerlockchange", () => {
    st.locked = document.pointerLockElement === canvas;
    if (st.locked) st.everLocked = true;
    if (!st.locked) st.fire = false;
  });
  addEventListener("mousemove", (e) => {
    if (!st.locked) return;
    st.look.dx -= e.movementX * SENS; st.look.dy -= e.movementY * SENS;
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
        st.look.dx -= (t.clientX - p.x) * TOUCH_SENS; st.look.dy -= (t.clientY - p.y) * TOUCH_SENS;
        p.x = t.clientX; p.y = t.clientY;
      }
    }
    e.preventDefault();
  };
  const onEnd = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; st.mx = 0; st.mz = 0; joy.classList.remove("on"); }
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
  st.reset = () => { st.once.clear(); st.fire = false; st.look.dx = st.look.dy = 0; };
  return st;
}
