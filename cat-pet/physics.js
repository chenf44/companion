'use strict';
// 手感这一层的纯计算：拖着走时的弹簧跟随、松手甩出去以后的飞行和反弹。
// 不碰窗口和定时器，位置的单位是屏幕像素，速度是像素/秒，所以可以单独做单元测试。

const DEFAULTS = {
  gravity: 1500,      // 下落加速度
  restitution: 0.52,  // 撞到边以后保留多少速度（猫比较沉，弹得不高）
  friction: 6,        // 落地后横向速度每秒衰减的速率
  stiffness: 260,     // 拖拽弹簧的硬度：越大越跟手
  damping: 30,        // 拖拽弹簧的阻尼：略低于临界阻尼，跟手时带一点点晃
  maxSpeed: 3200,     // 甩出去的速度上限
  throwMin: 420,      // 松手时速度低于这个就算“放下”，不算“甩出去”
  settle: 150,        // 落地时竖直速度低于这个就不再弹
};

// 让 s（{x,y,vx,vy}）像被弹簧拉着一样追 target。分小步算，间隔偶尔变长也不会炸。
function springStep(s, target, dt, p = DEFAULTS) {
  let left = Math.min(Math.max(dt, 0), 0.1);
  while (left > 1e-6) {
    const h = Math.min(left, 0.008); left -= h;
    s.vx += ((target.x - s.x) * p.stiffness - s.vx * p.damping) * h;
    s.vy += ((target.y - s.y) * p.stiffness - s.vy * p.damping) * h;
    s.x += s.vx * h; s.y += s.vy * h;
  }
  return s;
}

// 松手那一刻的速度：超过上限就按比例压回去；太慢就不算甩。
function releaseVelocity(s, scale = 1, p = DEFAULTS) {
  let { vx, vy } = s; const speed = Math.hypot(vx, vy), max = p.maxSpeed * scale;
  if (speed < p.throwMin * scale) return null;
  if (speed > max) { vx *= max / speed; vy *= max / speed; }
  return { vx, vy };
}

// 飞行一步。lim = { minX, maxX, minY, maxY } 是窗口左上角允许待的范围（maxY 就是地面）。
// 返回这一步撞到了什么：[{ side: 'left'|'right'|'top'|'floor', speed }]；s.resting 为 true 表示已经停稳。
function flightStep(s, dt, lim, scale = 1, p = DEFAULTS) {
  const hits = [];
  let left = Math.min(Math.max(dt, 0), 0.1);
  while (left > 1e-6 && !s.resting) {
    const h = Math.min(left, 0.008); left -= h;
    if (!s.grounded) s.vy += p.gravity * scale * h;
    s.x += s.vx * h; s.y += s.vy * h;
    if (s.x < lim.minX) { s.x = lim.minX; if (s.vx < 0) { hits.push({ side: 'left', speed: -s.vx / scale }); s.vx = -s.vx * p.restitution; } }
    else if (s.x > lim.maxX) { s.x = lim.maxX; if (s.vx > 0) { hits.push({ side: 'right', speed: s.vx / scale }); s.vx = -s.vx * p.restitution; } }
    if (s.y < lim.minY) { s.y = lim.minY; if (s.vy < 0) { hits.push({ side: 'top', speed: -s.vy / scale }); s.vy = -s.vy * p.restitution; } }
    if (s.y >= lim.maxY) {
      s.y = lim.maxY;
      if (!s.grounded && s.vy > 0) {
        hits.push({ side: 'floor', speed: s.vy / scale });
        if (s.vy < p.settle * scale) { s.vy = 0; s.grounded = true; } else s.vy = -s.vy * p.restitution;
      }
    }
    if (s.grounded) {
      s.vx *= Math.exp(-p.friction * h);
      if (Math.abs(s.vx) < 14 * scale) { s.vx = 0; s.resting = true; }
    }
  }
  return hits;
}

// 飞行时身体朝运动方向歪多少度（落地后回正）
function tiltOf(s, scale = 1) {
  if (s.grounded) return 0;
  return Math.max(-22, Math.min(22, (s.vx / scale) / 60));
}

module.exports = { DEFAULTS, springStep, releaseVelocity, flightStep, tiltOf };
