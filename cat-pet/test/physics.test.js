'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { springStep, releaseVelocity, flightStep, tiltOf, DEFAULTS } = require('../physics');

const lim = { minX: 0, maxX: 1000, minY: 0, maxY: 600 };
function fly(s, seconds = 10, dt = 0.016) {
  const hits = [];
  for (let t = 0; t < seconds && !s.resting; t += dt) hits.push(...flightStep(s, dt, lim));
  return hits;
}

test('弹簧跟手：追得上目标，并且最后停稳在目标上', () => {
  const s = { x: 0, y: 0, vx: 0, vy: 0 };
  for (let i = 0; i < 20; i += 1) springStep(s, { x: 300, y: -120 }, 0.016);
  assert.ok(s.x > 200 && s.x < 330, `0.3 秒后应当已经追到附近，实际 ${s.x}`);
  for (let i = 0; i < 120; i += 1) springStep(s, { x: 300, y: -120 }, 0.016);
  assert.ok(Math.abs(s.x - 300) < 0.5 && Math.abs(s.y + 120) < 0.5 && Math.hypot(s.vx, s.vy) < 2);
});
test('弹簧跟手：两帧之间隔得很久也不会算飞', () => {
  const s = { x: 0, y: 0, vx: 0, vy: 0 };
  springStep(s, { x: 500, y: 500 }, 5);
  assert.ok(Number.isFinite(s.x) && Math.abs(s.x) < 2000 && Math.abs(s.vx) < 20000);
});
test('松手：慢就是放下，快才是甩出去，再快也有上限', () => {
  assert.strictEqual(releaseVelocity({ vx: 120, vy: -80 }), null);
  assert.deepStrictEqual(releaseVelocity({ vx: 900, vy: -300 }), { vx: 900, vy: -300 });
  const v = releaseVelocity({ vx: 90000, vy: 0 });
  assert.ok(Math.abs(Math.hypot(v.vx, v.vy) - DEFAULTS.maxSpeed) < 1e-6);
  assert.strictEqual(releaseVelocity({ vx: 500, vy: 0 }, 2), null, '窗口放大一倍时，门槛也跟着放大');
});
test('甩出去：会撞墙反弹、落到地面、最后停稳，全程不出界', () => {
  const s = { x: 500, y: 300, vx: 2600, vy: -1200, grounded: false, resting: false };
  let out = false;
  const hits = [];
  for (let t = 0; t < 12 && !s.resting; t += 0.016) { hits.push(...flightStep(s, 0.016, lim)); if (s.x < -0.01 || s.x > 1000.01 || s.y < -0.01 || s.y > 600.01) out = true; }
  assert.ok(!out, '不应当飞出边界');
  assert.ok(s.resting && s.grounded && s.y === 600 && s.vx === 0 && s.vy === 0, '应当停在地面上');
  assert.ok(hits.some(h => h.side === 'right'), '应当撞到右边');
  assert.ok(hits.filter(h => h.side === 'floor').length >= 2, '落地后应当至少弹一下');
});
test('甩出去：每次落地弹得越来越低', () => {
  const s = { x: 500, y: 0, vx: 0, vy: 0, grounded: false, resting: false };
  const floors = fly(s).filter(h => h.side === 'floor').map(h => h.speed);
  assert.ok(floors.length >= 2);
  for (let i = 1; i < floors.length; i += 1) assert.ok(floors[i] < floors[i - 1]);
});
test('往上甩：撞到顶会弹回来', () => {
  const s = { x: 500, y: 100, vx: 0, vy: -3000, grounded: false, resting: false };
  const hits = fly(s);
  assert.ok(hits.some(h => h.side === 'top') && s.resting && s.y === 600);
});
test('已经在地面上被横着推：只会滑一段然后停下', () => {
  const s = { x: 100, y: 600, vx: 900, vy: 0, grounded: false, resting: false };
  fly(s);
  assert.ok(s.resting && s.x > 150 && s.x < 1000);
});
test('飞行倾斜：朝运动方向歪，幅度有上限，落地回正', () => {
  assert.ok(tiltOf({ vx: 600, grounded: false }) > 0 && tiltOf({ vx: -600, grounded: false }) < 0);
  assert.strictEqual(tiltOf({ vx: 99999, grounded: false }), 22);
  assert.strictEqual(tiltOf({ vx: 600, grounded: true }), 0);
});
