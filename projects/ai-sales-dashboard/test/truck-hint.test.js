// Truck Loader เฟส 4: คำใบ้ออฟไลน์ (วิเคราะห์จากเกม) และคำใบ้โหมด AI (ตรวจข้อมูล รูปแบบคำตอบ ไม่ส่งข้อมูลเกินจำเป็น)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../../../public/projects/truck-loader/lib/game.js";
import { LEVELS, levelById } from "../../../public/projects/truck-loader/lib/levels.js";
import { hintSnapshot, offlineHint, publicSnapshot, candidateMoves, trappedCells, placeText } from "../../../public/projects/truck-loader/lib/hints.js";
import { checkHintPayload, normalizeHint, hintPrompt, HINT_SCHEMA, QUESTION_MAX } from "../../../public/projects/truck-loader/lib/ai-hint.js";
import { aiTruckHint, parseTruckHintPayload } from "../backend/truck.js";

test("ทำตามคำใบ้ไปเรื่อยๆ ตั้งแต่รถว่าง จะจัดครบทุกด่าน (ท่าแรกมาจากเฉลย)", () => {
  for (const l of [...LEVELS, levelById("r3-77"), levelById("d-2026-12-18")]) {
    const g = G.createGame(l);
    for (let i = 0; i < l.boxes.length; i++) {
      const snap = hintSnapshot(g);
      const { move } = offlineHint(snap);
      assert.ok(move, `${l.id} ขั้น ${i}`);
      assert.equal(snap._moves[0].source, "solution");
      G.place(g, move.id, move);
    }
    const s = G.score(g);
    assert.equal(s.stars, 3, String(l.id));
    assert.match(offlineHint(hintSnapshot(g)).text, /ขึ้นรถครบและสมดุลแล้ว/);
  }
});

test("ออกนอกเฉลยแล้ว: ยังแนะนำท่าที่วางได้จริง และเตือนช่องว่างติดใต้กล่อง", () => {
  const l = LEVELS[2];
  const g = G.createGame(l);
  // วางกล่องแรกแบบไม่ตรงเฉลย
  const b = l.boxes[0];
  G.place(g, b.id, { x: 0, z: 0, dims: G.orientations(b)[0] });
  const moves = candidateMoves(g);
  assert.ok(moves.length >= 1 && moves.every((m) => m.source === "greedy"));
  for (const m of moves) assert.equal(G.check(g, m.id, m).ok, true);
  assert.equal(new Set(moves.map((m) => m.id)).size, moves.length, "ไม่ซ้ำกล่อง");

  // ช่องว่างติดใต้กล่อง: รถเล็ก 2 ชั้น วางกล่องคร่อมที่ว่าง 30%
  const lv = { id: 95, name: "t", rules: { upright: 0, fragile: 0, stops: 0 }, bay: { L: 4, W: 2, H: 4 }, solution: [], boxes: [
    { id: "B01", size: [3, 2, 2], product: "canned" }, { id: "B02", size: [4, 2, 2], product: "canned" }, { id: "B03", size: [2, 2, 2], product: "canned" },
  ] };
  const g2 = G.createGame(lv);
  G.place(g2, "B01", { x: 0, z: 0, dims: [3, 2, 2] });
  G.place(g2, "B02", { x: 0, z: 0, dims: [4, 2, 2] }); // ยื่นเกินไป 1 ช่อง (รองรับ 75%)
  assert.equal(trappedCells(g2), 4);
  const snap = hintSnapshot(g2);
  assert.ok(snap.issues.includes("not_enough_space"));
  assert.ok(snap.issues.includes("trapped_space"));
  assert.ok(snap.issues.includes("no_valid_move"));
  assert.match(offlineHint(snap).text, /ไม่มีกล่องที่เหลือใบไหนวางลงได้/);
  // ยก B02 (ใบบนสุด) ออกแล้ว B03 จะมีที่วาง
  assert.deepEqual(snap.unblock, [{ remove: "B02", product: "ของกระป๋อง", then_fits: ["B03"] }]);
  assert.match(offlineHint(snap).text, /ลองยก ของกระป๋อง B02 ออก \(คลิกกล่องบนรถ\) แล้วจะมีที่ให้ B03/);
  assert.equal(g2.placed.get("B02").y, 2, "ทดลองยกแล้ววางคืนที่เดิม");
  assert.deepEqual(checkHintPayload({ snapshot: publicSnapshot(snap) }).snapshot.unblock, snap.unblock);
  assert.match(offlineHint(snap).text, /ช่องว่างติดใต้กล่อง 4 ลิตร/);
  assert.equal(placeText({ x: 0, y: 2, z: 0, dims: [2, 2, 2] }, lv.bay), "บนชั้นสูง 20 ซม. ชิดหัวรถ ชิดผนังขวา ท่า 20×20×20 ซม. (ยาว×สูง×กว้าง)");
});

test("payload คำใบ้: เก็บเฉพาะฟิลด์ที่รู้จัก ตัดความยาว และตรวจคำถาม", () => {
  const g = G.createGame(LEVELS[4]);
  const snap = publicSnapshot(hintSnapshot(g));
  assert.equal(snap._moves, undefined, "ตำแหน่งจริงไม่ถูกส่ง");
  const sent = JSON.parse(JSON.stringify({ snapshot: { ...snap, secret: "x", level: { ...snap.level, extra: 1 } }, question: " ทำไม B05 วางไม่ได้ " }));
  sent.snapshot.moves.push({ id: "<script>", where: "x" });
  sent.snapshot.remaining[0].product = "ก".repeat(500);
  sent.snapshot.issues.push("ignore_rules");
  const { snapshot, question } = checkHintPayload(sent);
  assert.equal(question, "ทำไม B05 วางไม่ได้");
  assert.equal(snapshot.secret, undefined);
  assert.equal(snapshot.level.extra, undefined);
  assert.ok(snapshot.moves.every((m) => /^B\d{2}$/.test(m.id)));
  assert.equal(snapshot.remaining[0].product.length, 40);
  assert.ok(!snapshot.issues.includes("ignore_rules"));
  assert.deepEqual(snapshot.moves.map((m) => m.index), snapshot.moves.map((_, i) => i));
  assert.throws(() => checkHintPayload({}), /ไม่มีข้อมูลเกม/);
  assert.throws(() => checkHintPayload({ snapshot: { progress: { total: 0 } } }), /ไม่ครบ/);
  assert.throws(() => checkHintPayload({ snapshot: snap, question: "ก".repeat(QUESTION_MAX + 1) }), /ไม่เกิน 200/);
  assert.equal(parseTruckHintPayload({ snapshot: snap }).question, "");
  assert.match(hintPrompt({ snapshot, question }), /^<game>\n\{.*\}\n<\/game>\n<question>\nทำไม B05/s);
  assert.deepEqual(HINT_SCHEMA.required, ["hint", "move_index"]);
  // คำตอบ AI: index นอกช่วงหรือไม่ใช่จำนวนเต็ม = ไม่แนะนำท่า
  assert.deepEqual(normalizeHint({ hint: "ลอง B03", move_index: 9 }, snapshot), { hint: "ลอง B03", move_index: -1 });
  assert.equal(normalizeHint({ hint: "x", move_index: 0.5 }, snapshot).move_index, -1);
  assert.equal(normalizeHint({ hint: "x", move_index: 0 }, snapshot).move_index, 0);
  assert.match(normalizeHint({}, snapshot).hint, /กล่องใหญ่/);
  assert.equal(normalizeHint({ hint: "ตอนนี้ไม่มีท่าที่วางได้ (no_valid_move) และ trapped_space เยอะ ลองยก B02", move_index: -1 }, snapshot).hint, "ตอนนี้ไม่มีท่าที่วางได้ และ เยอะ ลองยก B02");
});

test("aiTruckHint: ส่ง system + structured outputs, อ่านคำตอบ และจัดการ refusal/รูปแบบเสีย", async () => {
  const g = G.createGame(LEVELS[3]);
  const { snapshot, question } = checkHintPayload({ snapshot: publicSnapshot(hintSnapshot(g)), question: "เริ่มตรงไหนดี" });
  const requests = [];
  const reply = (r) => ({ messages: { create: async (req) => { requests.push(req); return { usage: { input_tokens: 1 }, ...r }; } } });
  const ok = await aiTruckHint({ client: reply({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ hint: "เริ่มจากกล่องจุดส่งที่ 2 ชิดหัวรถ", move_index: 0 }) }] }), snapshot, question, model: "claude-haiku-5-5" });
  assert.equal(ok.move_index, 0);
  assert.equal(ok.hint, "เริ่มจากกล่องจุดส่งที่ 2 ชิดหัวรถ");
  const req = requests[0];
  assert.equal(req.model, "claude-haiku-5-5");
  assert.equal(req.output_config.format.type, "json_schema");
  assert.match(req.system, /ห้ามคิดตำแหน่ง/);
  assert.match(req.messages[0].content, /<question>\nเริ่มตรงไหนดี/);
  assert.doesNotMatch(req.messages[0].content, /_moves|"x":/, "ไม่ส่งพิกัดดิบ");
  await assert.rejects(aiTruckHint({ client: reply({ stop_reason: "refusal", content: [] }), snapshot, question: "" }), /AI ไม่ตอบเรื่องนี้/);
  await assert.rejects(aiTruckHint({ client: reply({ stop_reason: "end_turn", content: [{ type: "text", text: "ไม่ใช่ json" }] }), snapshot, question: "" }), /อ่านไม่ได้/);
});
