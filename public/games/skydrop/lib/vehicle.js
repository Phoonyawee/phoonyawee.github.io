// รถบักกี้ของ SKYDROP: ฟิสิกส์แบบง่าย (ไม่มี DOM ทดสอบด้วย Node ได้)
// ทิศ: yaw = 0 หันไป +z · ไปข้างหน้า = (sin yaw, cos yaw) · ขวา = (-cos yaw, sin yaw)
import { moveCircle, slopeAt, SHORE } from "./world.js";

export const CAR = {
  max: 17, // ม./วินาที (~61 กม./ชม.) — วิ่งเร็วได้ 7.4
  rev: 6, accel: 9, brake: 18, coast: 2.2,
  steer: 1.45, // เรเดียน/วินาที ที่ความเร็วพอ
  radius: 1.2, // ขนาดตอนชน
  ramMin: 5, // ชนคนได้เมื่อเร็วกว่านี้
};

/** ดาเมจเมื่อรถชนคน (ตามความเร็ว) */
export const ramDamage = (speed) => Math.round(10 + Math.abs(speed) * 2.6);

/**
 * ขยับรถหนึ่งช่วง dt
 * ctl.throttle: -1..1 (บวก = เร่ง ลบ = เบรก/ถอย) · ctl.steer: -1..1 (บวก = เลี้ยวขวา)
 * คืน { crash } = ความเร็วตอนชนสิ่งกีดขวาง (0 = ไม่ชน)
 */
export function stepCar(v, ctl, dt, world, cols) {
  const th = Math.max(-1, Math.min(1, ctl.throttle || 0)), st = Math.max(-1, Math.min(1, ctl.steer || 0));
  if (th > 0.05) v.speed += (v.speed < -0.3 ? CAR.brake : CAR.accel) * th * dt;
  else if (th < -0.05) v.speed -= (v.speed > 0.3 ? CAR.brake : CAR.accel * 0.6) * -th * dt;
  else v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), CAR.coast * dt);

  // ทางลาด: ขึ้นเนินช้าลง ลงเนินเร็วขึ้น ชันมากขึ้นไม่ไหว
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  const h0 = world.heightAt(v.x, v.z), h1 = world.heightAt(v.x + fx * 1.5, v.z + fz * 1.5);
  const grade = (h1 - h0) / 1.5; // บวก = ขึ้นเนินเมื่อไปข้างหน้า
  v.speed -= grade * 9 * dt;
  if (grade * Math.sign(v.speed) > 0.75) v.speed *= Math.max(0, 1 - 6 * dt);
  v.speed = Math.max(-CAR.rev, Math.min(CAR.max, v.speed));

  // เลี้ยว: ต้องมีความเร็วก่อน (ถอยหลังเลี้ยวกลับด้าน)
  const grip = Math.min(1, Math.abs(v.speed) / 5) * Math.sign(v.speed);
  v.yaw -= st * CAR.steer * grip * dt;

  let crash = 0;
  const want = v.speed * dt;
  if (Math.abs(want) > 1e-4) {
    const p = moveCircle(world, cols, v.x, v.z, Math.sin(v.yaw) * want, Math.cos(v.yaw) * want, CAR.radius);
    const moved = Math.hypot(p.x - v.x, p.z - v.z);
    if (Math.abs(v.speed) > 2 && moved < Math.abs(want) * 0.45) {
      crash = Math.abs(v.speed);
      v.speed = -Math.sign(v.speed) * Math.min(2, crash * 0.15); // เด้งกลับเล็กน้อย
    }
    v.x = p.x; v.z = p.z;
  }
  v.y = world.heightAt(v.x, v.z);
  // เอียงตามพื้น (ใช้ตอนวาด)
  const side = (world.heightAt(v.x - Math.cos(v.yaw), v.z + Math.sin(v.yaw)) - world.heightAt(v.x + Math.cos(v.yaw), v.z - Math.sin(v.yaw))) / 2;
  v.pitch = Math.atan(grade); v.roll = Math.atan(side);
  v.slope = slopeAt(world.heightAt, v.x, v.z);
  return { crash };
}

/** จุดลงจากรถ: ด้านซ้าย > ขวา > หลัง ที่ไม่ใช่น้ำและไม่ชนอะไร */
export function exitSpot(v, world, cols) {
  const lx = Math.cos(v.yaw), lz = -Math.sin(v.yaw), bx = -Math.sin(v.yaw), bz = -Math.cos(v.yaw);
  for (const [ox, oz] of [[lx * 2, lz * 2], [-lx * 2, -lz * 2], [bx * 2.6, bz * 2.6]]) {
    const p = moveCircle(world, cols, v.x, v.z, ox, oz);
    if (Math.hypot(p.x - v.x - ox, p.z - v.z - oz) < 0.4) return p;
  }
  return { x: v.x, z: v.z };
}

// ---------- เรือ ----------
export const BOAT = { max: 15, rev: 4, accel: 7, brake: 10, coast: 3, steer: 1.25, radius: 1.3, edge: 195 };
const isWater = (world, x, z) => world.heightAt(x, z) < SHORE - 0.15;

/** ขยับเรือ: วิ่งได้เฉพาะในน้ำ ชนฝั่ง = หยุด/เด้ง คืน { crash } */
export function stepBoat(v, ctl, dt, world) {
  const th = Math.max(-1, Math.min(1, ctl.throttle || 0)), st = Math.max(-1, Math.min(1, ctl.steer || 0));
  if (th > 0.05) v.speed += (v.speed < -0.3 ? BOAT.brake : BOAT.accel) * th * dt;
  else if (th < -0.05) v.speed -= (v.speed > 0.3 ? BOAT.brake : BOAT.accel * 0.6) * -th * dt;
  else v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), BOAT.coast * dt);
  v.speed = Math.max(-BOAT.rev, Math.min(BOAT.max, v.speed));
  // เรือเลี้ยวได้แม้ช้า (ใบพัดดัน) แต่ไวขึ้นเมื่อเร็ว
  const grip = (0.35 + 0.65 * Math.min(1, Math.abs(v.speed) / 6)) * (v.speed < -0.2 ? -1 : 1);
  v.yaw -= st * BOAT.steer * grip * dt;
  let crash = 0;
  const want = v.speed * dt;
  if (Math.abs(want) > 1e-4) {
    const nx = v.x + Math.sin(v.yaw) * want, nz = v.z + Math.cos(v.yaw) * want;
    const dir = Math.sign(want), r = BOAT.radius;
    const bowX = nx + Math.sin(v.yaw) * r * dir, bowZ = nz + Math.cos(v.yaw) * r * dir;
    const free = isWater(world, nx, nz) && isWater(world, bowX, bowZ) && Math.hypot(nx, nz) < BOAT.edge;
    if (free) { v.x = nx; v.z = nz; } else {
      if (Math.abs(v.speed) > 3) crash = Math.abs(v.speed);
      v.speed = -Math.sign(v.speed) * Math.min(1.5, Math.abs(v.speed) * 0.2);
    }
  }
  v.y = 0.05;
  v.pitch = 0; v.roll = 0;
  return { crash };
}

/** จุดขึ้นฝั่งจากเรือ: บกที่ใกล้ที่สุดภายใน 6 ม. (null = ไกลฝั่งเกินไป) */
export function boatExit(v, world, cols) {
  let best = null;
  for (let r = 1.5; r <= 6 && !best; r += 0.5) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r;
      if (world.heightAt(x, z) < SHORE + 0.15) continue;
      const p = moveCircle(world, cols, x, z, 0, 0);
      if (Math.hypot(p.x - x, p.z - z) < 0.3) { best = p; break; }
    }
  }
  return best;
}
