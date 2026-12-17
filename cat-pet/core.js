'use strict';
// 桌宠的“大脑”：只决定现在该播哪段动画、说什么、窗口往哪走。不碰窗口、不碰定时器，
// 由 main.js 每秒喂一次 tick，由页面回报每段动画播完，所以可以脱离界面做单元测试。

const PRI = { idle: 0, gaze: 5, auto: 10, system: 30, agent: 35, react: 50, menu: 60, sleep: 70, drag: 100 };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const names = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x) : []);
const inHours = (h, r) => !Array.isArray(r) || (r[0] <= r[1] ? h >= r[0] && h < r[1] : h >= r[0] || h < r[1]);

// 宠物包描述：和旧版桌宠的 pack.json 同一格式。只保留确实存在的动画；没有待机动画则无效。
function normalizePack(id, raw, has = () => true) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const list = v => names(v).filter(has);
  const idle = list(raw.idle);
  if (!idle.length) return null;
  const s = raw.sleep && typeof raw.sleep === 'object' ? raw.sleep : {};
  const sleep = { start: list(s.start), loop: list(s.loop), end: list(s.end) };
  const menu = (Array.isArray(raw.menu) ? raw.menu : [])
    .map(m => ({ label: typeof m?.label === 'string' ? m.label.slice(0, 20) : '', clips: list(m?.clips) }))
    .filter(m => m.label && m.clips.length).slice(0, 16);
  const text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  return {
    id, name: text(raw.name, 40) || id, family: text(raw.family, 40) || id, style: text(raw.style, 20),
    order: Number.isFinite(raw.order) ? raw.order : 1000,
    frame: { width: raw.frame?.width > 0 ? raw.frame.width : 640, height: raw.frame?.height > 0 ? raw.frame.height : 360 },
    idle, click: list(raw.click), drag: list(raw.drag), random: list(raw.random), sleep: sleep.loop.length ? sleep : null, menu,
  };
}

// 互动规则 behavior.json：把里面不存在的动画名去掉，缺的部分留空，这样只有 pack.json 的旧宠物包也能跑。
function normalizeBehavior(raw, has = () => true) {
  const b = raw && typeof raw === 'object' ? JSON.parse(JSON.stringify(raw)) : {};
  const fix = o => {
    if (!o || typeof o !== 'object') return o;
    if (Array.isArray(o)) return o.map(fix);
    for (const k of Object.keys(o)) {
      if (k === 'clips' || k === 'single' || k === 'double' || k === 'then' || k === 'turn') {
        if (Array.isArray(o[k])) o[k] = names(o[k]).filter(has);
        else if (typeof o[k] === 'string' && !has(o[k])) delete o[k];
      } else if (k === 'clip' || k === 'loop' || k === 'release' || k === 'struggle' || k === 'left' || k === 'right' || k === 'up') {
        if (typeof o[k] === 'string' && !has(o[k])) delete o[k];
      } else fix(o[k]);
    }
    return o;
  };
  fix(b);
  for (const key of ['food', 'toys']) b[key] = (Array.isArray(b[key]) ? b[key] : []).filter(x => x && x.clip && x.id && x.label);
  if (b.autonomous) b.autonomous.items = (b.autonomous.items || []).filter(i => (i.clips && i.clips.length) || (i.parkour && i.parkour.right && i.parkour.left) || (i.patrol && i.patrol.right && i.patrol.left));
  return b;
}

class PetCore {
  constructor({ pack, behavior = {}, saved = null, emit = () => {}, random = Math.random, now = Date.now, vars = {}, hour = () => new Date().getHours() } = {}) {
    if (!pack) throw new TypeError('需要一个宠物包');
    this.pack = pack; this.b = behavior; this.emit = emit; this.random = random; this.now = now; this.vars = vars; this.hour = hour;
    const st = this.b.stats || {};
    const start = k => (Number.isFinite(saved?.stats?.[k]) ? saved.stats[k] : (st[k]?.start ?? (k === 'intimacy' ? 0 : 70)));
    this.stats = { satiety: start('satiety'), mood: start('mood'), energy: start('energy'), intimacy: start('intimacy') };
    this.mode = 'idle'; this.pri = 0; this.queue = []; this.token = 0; this.current = null; this.done = null;
    this.sleeping = false; this.sleptByIdle = false; this.docked = false; this.travel = null;
    this.agentState = 'idle'; this.clicks = []; this.spams = 0; this.feeds = [];
    const t = this.now();
    this.lastTouch = t; this.lastTick = t; this.nextAuto = t + 20000; this.activeSince = t;
    this.cool = {}; this.wasOnBattery = null; this.cpuHighSince = null; this.ctx = {};
    this.polite = true; this.focused = false; this.busySince = null;
    this.chatty = true; this.said = []; this.nextMutter = t + (this.b.mutter?.first ?? 75) * 1000;      // 碎碎念：隔几分钟自己冒一句      // 看场合：你连着在用电脑时它安静，你停下来它才活跃
  }

  // ---------------------------------------------------------------- 基础：播放队列
  pick(list) { return list[Math.floor(this.random() * list.length)]; }
  has(v) { return Array.isArray(v) ? v.length > 0 : !!v; }
  // 台词里可以写 {name}（它自己的名字）和 {owner}（它怎么叫你）；哪一项没填，用到它的台词就不会被选中
  line(list) {
    const v = this.vars || {}, ok = (list || []).filter(t => typeof t === 'string' && t && (v.owner || !t.includes('{owner}')) && (v.name || !t.includes('{name}')));
    return ok.length ? this.pick(ok).replace(/\{owner\}/g, v.owner || '').replace(/\{name\}/g, v.name || '') : '';
  }
  say(text) { if (text) this.emit('bubble', { text }); }
  sayOne(list) { this.say(this.line(list)); }
  // 按现在几点挑一组台词：[{ hours: [5, 11], bubbles: [...] }, ...]，都不匹配就用 fallback
  byHour(rules, fallback) {
    const h = this.hour(), hit = (rules || []).find(r => r && inHours(h, r.hours) && this.line(r.bubbles));
    return hit ? hit.bubbles : fallback;
  }

  // items: 动画名，或 { clip, dock, travel }。优先级比正在做的事低就不打断。
  run(items, pri, { bubbles = null, done = null } = {}) {
    items = (items || []).map(i => (typeof i === 'string' ? { clip: i } : i)).filter(i => i && i.clip);
    if (!items.length) return false;
    if (this.mode !== 'idle' && pri < this.pri) return false;
    this._leave();
    const sw = this.b.bubbleSwat;
    if (this.has(bubbles) && sw && sw.clip && pri <= PRI.system && this.random() > 1 - (sw.chance ?? 0)) {   // 不想营业：说完自己一爪拍掉
      items = [{ clip: sw.clip }, ...items];
      this.emit('bubble', { text: this.line(bubbles) || this.pick(bubbles), pop: true });
    } else this.sayOne(bubbles);
    this.queue = items; this.pri = pri; this.done = done; this.mode = 'busy';
    this._next();
    return true;
  }
  _leave() {   // 被打断时收尾：停止走动、离开屏幕边缘
    if (this.travel) { this.travel = null; this.emit('stop', {}); }
    if (this.docked) { this.docked = false; this.emit('undock', {}); }
  }
  _play(clip, loop) {
    this.token += 1; this.current = { clip, loop };
    this.emit('play', { clip, loop, token: this.token });
  }
  _next() {
    const item = this.queue.shift();
    if (!item) {
      if (this.docked) { this.docked = false; this.emit('undock', {}); }
      const done = this.done; this.done = null;
      return done ? done() : this._rest();
    }
    if (item.dock && !this.docked) { this.docked = true; this.emit('dock', { edge: item.dock }); }
    if (item.travel) { this.travel = item.travel; this.emit('travel', item.travel); this._play(item.clip, true); } else this._play(item.clip, false);
  }
  // 没事可做时回到哪：睡着就继续睡；编程助手还在某个状态就继续演；否则待机。
  _rest() {
    if (this.sleeping && this.pack.sleep) { this.mode = 'busy'; this.pri = PRI.sleep; return this._play(this.pick(this.pack.sleep.loop), true); }
    const ag = this.b.agent?.states?.[this.agentState];
    if (ag && this.has(ag.clips) && !ag.once) { this.mode = 'idle'; this.pri = 0; this.run([this.pick(ag.clips)], PRI.agent); return; }
    this.mode = 'idle'; this.pri = 0;
    this.nextAuto = this.now() + this._autoGap();
    this._play(this.pick(this.pack.idle), true);
  }
  _autoGap() {
    const [lo, hi] = (this.focused && this.b.focus?.interval) || this.b.autonomous?.interval || [20, 45];
    return (lo + this.random() * (hi - lo)) * 1000;
  }
  // 看场合。idleSec 是距离你上一次碰键盘或鼠标过了几秒：一直很小就是你在连着用电脑。
  // 鼠标就在它身边不算忙（那是在逗它）；停手几秒就算歇下来了。
  _attend(t, idleSec, cur) {
    const f = this.b.focus; if (!f || !this.polite || !Number.isFinite(idleSec)) { this.focused = false; this.busySince = null; return; }
    const was = this.focused;
    if (idleSec < (f.activeWithin ?? 2)) this.busySince = this.busySince ?? t;
    else if (idleSec >= (f.pauseAfter ?? 4) && this.busySince !== null) {
      const streak = t - this.busySince; this.busySince = null; this.focused = false;
      if (was) {                                 // 刚从忙里歇下来：很快就动一动；忙了很久的话，过来说一句
        this.nextAuto = Math.min(this.nextAuto, t + ((f.wakeWithin?.[0] ?? 1.5) + this.random() * ((f.wakeWithin?.[1] ?? 4) - (f.wakeWithin?.[0] ?? 1.5))) * 1000);
        const lp = f.longPause;
        if (lp && streak >= (lp.minutes ?? 10) * 60000 && this.mode === 'idle' && !this.sleeping) this.run(lp.clips, PRI.auto, { bubbles: lp.bubbles });
      }
      return;
    }
    const near = !!cur && cur.dist < (f.nearPet ?? 170);
    this.focused = this.busySince !== null && !near && t - this.busySince >= (f.after ?? 20) * 1000;
    if (this.focused && !was) this.nextAuto = Math.max(this.nextAuto, t + this._autoGap());     // 刚进入忙的状态：把原本马上要做的事推后
  }
  // ---------------------------------------------------------------- 碎碎念
  // 说一句话，可以配一张表情图；表情有对应的动作就顺便演出来。text 来自内置台词或大模型，这里统一收拾干净。
  speak({ text, sticker } = {}, pri = PRI.auto) {
    text = String(text || '').replace(/[\r\n\t]+/g, ' ').replace(/^["“”'「『\s]+|["“”'」』\s]+$/g, '').slice(0, 44);
    if (!text) return false;
    const st = this.b.stickers?.[sticker], name = st ? sticker : null;
    this.said.push(text); if (this.said.length > 14) this.said.shift();
    if (this.mode !== 'idle' && pri < this.pri) return false;
    this.emit('bubble', { text, sticker: name, hold: 6500 });
    if (st?.clip) this.run([st.clip], pri);
    return true;
  }
  // 内置台词：按现在几点、星期几挑一句最近没说过的
  mutterOffline(ctx = this.ctx, pri = PRI.auto) {
    const v = this.vars || {}, h = ctx.hour ?? this.hour(), d = ctx.day;
    let pool = (this.b.mutter?.lines || []).filter(l => l && l.text && inHours(h, l.hours) && (!Array.isArray(l.days) || d === undefined || l.days.includes(d))
      && (v.owner || !l.text.includes('{owner}')) && (v.name || !l.text.includes('{name}')));
    const timed = pool.filter(l => l.hours || l.days);
    if (timed.length && this.random() < 0.55) pool = timed;                    // 一半多的时候说和当下时间有关的
    const fill = l => l.text.replace(/\{owner\}/g, v.owner || '').replace(/\{name\}/g, v.name || '');
    const fresh = pool.filter(l => !this.said.includes(fill(l)));
    const use = fresh.length ? fresh : pool;
    if (!use.length) return false;
    const l = this.pick(use);
    return this.speak({ text: fill(l), sticker: l.sticker }, pri);
  }
  _mutterGap() { const [lo, hi] = this.b.mutter?.interval || [240, 480]; return (lo + this.random() * (hi - lo)) * 1000; }
  start() {
    const s = this.b.system?.startup;
    const enter = s?.runIn?.clip ? [{ clip: s.runIn.clip, travel: { enter: s.runIn.from ?? 260, speed: s.runIn.speed ?? 420 } }] : [];
    if (!(s && this.run(enter.concat(s.clips || []), PRI.system, { bubbles: this.byHour(s.byHour, s.bubbles) }))) this._rest();
  }
  ended(token) { if (token === this.token && this.current && !this.current.loop) this._next(); }
  arrived() { if (this.travel) { this.travel = null; this._next(); } }

  // ---------------------------------------------------------------- 数值
  touch() {
    this.lastTouch = this.now();
    this.stats.intimacy = clamp(this.stats.intimacy + (this.b.stats?.intimacy?.perInteraction ?? 1), 0, 1000);
  }
  bump(k, d) { if (Number.isFinite(d)) this.stats[k] = clamp(this.stats[k] + d, 0, 100); }
  snapshot() { return { stats: { ...this.stats } }; }

  // ---------------------------------------------------------------- 鼠标
  click({ kind = 'single', region = 'body' } = {}) {
    if (this.mode === 'drag') return;
    this.touch();
    if (this.sleeping) return this.wake();
    const c = this.b.click || {};
    const t = this.now(), spam = c.spam;
    this.clicks = this.clicks.filter(x => t - x < (spam?.window ?? 3) * 1000); this.clicks.push(t);
    if (spam && this.clicks.length >= (spam.count ?? 4)) {   // 连续点击：不耐烦；再烦就转身用背对着你
      this.clicks = []; this.spams += 1; this.bump('mood', -3);
      if (spam.then && this.spams % (spam.thenAfter ?? 2) === 0) return this.run([spam.then], PRI.react);
      if (this.has(spam.clips)) return this.run([this.pick(spam.clips)], PRI.react, { bubbles: spam.bubbles });
    }
    const head = c.head || {};
    const list = region === 'head' ? (kind === 'double' ? head.double : head.single) : null;
    const pool = this.has(list) ? list : (this.has(c.body) ? c.body : this.pack.click);
    if (this.has(pool)) this.run([this.pick(pool)], PRI.react);
  }
  stroke({ region = 'head' } = {}) {
    if (this.mode === 'drag' || this.sleeping) return;
    const t = this.now();
    if (t - (this.cool.stroke || 0) < 1500) return;
    const s = this.b.stroke?.[region];
    if (!s) return;
    this.cool.stroke = t; this.touch();
    if (s.unlock && this.stats.intimacy < s.unlock && s.locked) return this.run(s.locked.clips, PRI.react, { bubbles: s.locked.bubbles });
    if (this.has(s.clips) && this.run([this.pick(s.clips)], PRI.react)) this.bump('mood', s.mood ?? 5);
  }
  dragStart() {
    this.touch(); this._leave();
    this.sleeping = false; this.queue = []; this.done = null; this.mode = 'drag'; this.pri = PRI.drag; this.dragSince = this.now();
    const clip = this.b.drag?.loop || this.pack.drag[0];
    if (clip) this._play(clip, true);
  }
  dragEnd({ thrown = false } = {}) {
    if (this.mode !== 'drag') return;
    this.mode = 'busy'; this.pri = 0;
    const d = this.b.drag || {}, th = thrown ? d.thrown : null;
    if (th && this.has(th.clips)) { this.bump('mood', th.mood ?? 0); if (this.run([this.pick(th.clips)], PRI.react, { bubbles: th.bubbles })) return; }
    if (!(d.release && this.run([d.release], PRI.react))) this._rest();
  }

  // ---------------------------------------------------------------- 菜单
  playClip(name) { this.touch(); if (this.sleeping) this.sleeping = false; return this.run([name], PRI.menu); }
  feed(id) {
    const f = (this.b.food || []).find(x => x.id === id);
    if (!f) return;
    this.touch(); this.sleeping = false;
    const t = this.now(), o = this.b.overfeed;
    this.feeds = this.feeds.filter(x => t - x < (o?.window ?? 120) * 1000);
    if (o && this.has(o.clips) && this.feeds.length >= (o.count ?? 3)) { this.feeds = []; return this.run(o.clips, PRI.menu, { bubbles: o.bubbles }); }
    this.feeds.push(t);
    if (this.run([f.clip], PRI.menu)) { this.bump('satiety', f.satiety ?? 10); this.bump('mood', 2); }
  }
  toy(id) {
    const y = (this.b.toys || []).find(x => x.id === id);
    if (!y) return;
    this.touch(); this.sleeping = false;
    if (this.run([y.clip], PRI.menu)) { this.bump('mood', y.mood ?? 8); this.bump('energy', y.energy ?? -6); }
  }
  goSleep(byIdle = false) {
    if (this.sleeping || !this.pack.sleep || this.mode === 'drag') return;
    const off = this.b.sleep?.offWork, leave = byIdle && off?.clip && inHours(this.ctx.hour ?? 12, off.hours);
    const first = this.pack.sleep.start.length ? this.pick(this.pack.sleep.start) : this.pick(this.pack.sleep.loop);
    const ok = this.run(leave ? [off.clip, first] : [first], PRI.sleep, { bubbles: byIdle ? (leave ? off.bubbles : this.b.sleep?.bubbles) : null });
    if (ok) { this.sleeping = true; this.sleptByIdle = byIdle; this._scheduleTurn(); }
  }
  _scheduleTurn() {
    const [lo, hi] = this.b.sleep?.turnEvery || [40, 90];
    this.nextTurn = this.now() + (lo + this.random() * (hi - lo)) * 1000;
  }
  wake(greet = null) {
    if (!this.sleeping) return;
    this.sleeping = false; this.sleptByIdle = false; this.mode = 'busy'; this.pri = 0;
    const items = (this.pack.sleep?.end.length ? [this.pick(this.pack.sleep.end)] : []).concat(greet?.clips || []);
    if (!this.run(items, PRI.sleep, { bubbles: greet ? this.byHour(greet.byHour, greet.bubbles) : null })) this._rest();
  }

  // ---------------------------------------------------------------- 编程助手状态
  agent(state) {
    const states = this.b.agent?.states || {};
    const s = states[state];
    if (!s) return false;
    const prev = this.agentState;
    this.agentState = s.once ? 'idle' : state;
    if (this.sleeping) this.wake();
    if (this.has(s.clips)) this.run(s.once ? s.clips : [this.pick(s.clips)], PRI.agent, { bubbles: s.bubbles });
    else if (prev !== 'idle' && this.pri === PRI.agent && this.mode !== 'drag') { this._leave(); this.queue = []; this.done = null; this._rest(); }
    return true;
  }

  // ---------------------------------------------------------------- 每秒一次：系统联动、求关注、眼睛跟随、自主活动
  tick(ctx = {}) {
    const t = this.now(), dt = Math.max(0, t - this.lastTick) / 3600000; this.lastTick = t; this.ctx = ctx;
    const st = this.b.stats || {};
    this.bump('satiety', -(st.satiety?.decayPerHour ?? 0) * dt); this.bump('mood', -(st.mood?.decayPerHour ?? 0) * dt);
    this.bump('energy', this.sleeping ? (st.energy?.sleepPerHour ?? 0) * dt : -(st.energy?.decayPerHour ?? 0) * dt);
    if (this.mode === 'drag') {      // 被拎久了开始挣扎
      const d = this.b.drag;
      if (d?.struggle && this.current?.clip !== d.struggle && t - this.dragSince > (d.struggleAfter ?? 4) * 1000) this._play(d.struggle, true);
      return;
    }
    const idleSec = ctx.idleSec ?? 0;
    if (idleSec > 120) this.activeSince = t;
    this._attend(t, ctx.idleSec, ctx.cursor);
    if (this.sleeping) {
      if (this.sleptByIdle && idleSec < 2) return this.wake(this.b.system?.welcomeBack);
      const turn = this.b.sleep?.turn;        // 睡着时隔一阵翻个身或做个梦，然后接着睡
      if (this.has(turn) && this.current?.loop && t >= this.nextTurn) { this._scheduleTurn(); const clip = this.pick(turn); this.run([clip], PRI.sleep, { bubbles: this.b.sleep.turnBubbles?.[clip] }); }
      return;
    }
    if (this.mode !== 'idle') return;
    const sys = this.b.system || {}, ready = (k, sec) => t - (this.cool[k] || 0) > sec * 1000, mark = k => { this.cool[k] = t; };
    const fire = (k, rule) => { mark(k); return this.run(rule.clips, PRI.system, { bubbles: rule.bubbles }); };

    // 系统联动
    if (ctx.onBattery !== undefined) {
      const was = this.wasOnBattery; this.wasOnBattery = ctx.onBattery;
      if (was === true && ctx.onBattery === false && sys.pluggedIn && fire('plug', sys.pluggedIn)) return;
      if (ctx.onBattery && sys.lowBattery && Number.isFinite(ctx.battery) && ctx.battery < (sys.lowBattery.level ?? 0.2) && ready('lowbat', 1800) && fire('lowbat', sys.lowBattery)) return;
    }
    if (sys.highCpu && Number.isFinite(ctx.cpu)) {
      if (ctx.cpu > (sys.highCpu.load ?? 0.85)) this.cpuHighSince = this.cpuHighSince || t; else this.cpuHighSince = null;
      if (this.cpuHighSince && t - this.cpuHighSince > (sys.highCpu.seconds ?? 30) * 1000 && ready('cpu', sys.highCpu.cooldown ?? 600) && fire('cpu', sys.highCpu)) return;
    }
    if (sys.lateNight && inHours(ctx.hour, sys.lateNight.hours) && idleSec < 60 && ready('night', sys.lateNight.cooldown ?? 3600) && fire('night', sys.lateNight)) return;
    if (sys.longUse && t - this.activeSince > (sys.longUse.minutes ?? 60) * 60000) { this.activeSince = t; if (fire('long', sys.longUse)) return; }
    if (this.pack.sleep && this.b.sleep && idleSec > (this.b.sleep.idleAfter ?? 300) && this.agentState === 'idle') return this.goSleep(true);

    // 长时间不理它：走到鼠标附近求关注
    const ng = this.b.neglect, cur = ctx.cursor;
    if (ng && cur && !this.focused && t - this.lastTouch > (ng.after ?? 600) * 1000 && idleSec >= (ng.waitPause ?? 2) && idleSec < 30 && ready('neglect', ng.after ?? 600)) {   // 等你手停下来才过来，不在你打字的时候往鼠标上凑
      mark('neglect');
      const clip = cur.dx < 0 ? ng.walk?.left : ng.walk?.right, items = [];
      if (clip && Math.abs(cur.dx) > 140) items.push({ clip, travel: { toCursor: true, speed: ng.walk.speed ?? 70 } });
      if (this.run(items.concat(ng.then || []), PRI.auto, { bubbles: ng.bubbles })) return;
    }
    // 饿了会提醒，但不扣别的、不生病
    if (this.stats.satiety < 25 && this.b.hungry && ready('hungry', 1800) && fire('hungry', this.b.hungry)) return;

    // 鼠标在附近晃：看过去
    const g = this.b.gaze;
    if (g && cur && cur.moving && cur.dist > 130 && cur.dist < (g.range ?? 520) && ready('gaze', this.focused ? (this.b.focus.gazeCooldown ?? 45) : (g.cooldown ?? 8))) {
      const dir = Math.abs(cur.dx) >= Math.abs(cur.dy) ? (cur.dx < 0 ? 'left' : 'right') : (cur.dy < 0 ? 'up' : null);
      if (dir && g[dir]) { mark('gaze'); if (this.run([g[dir]], PRI.gaze)) return; }
    }
    // 碎碎念：你在忙、它在睡、你人不在的时候都不说
    if (this.b.mutter && this.chatty && t >= this.nextMutter && !this.focused && idleSec < 120) { this.nextMutter = t + this._mutterGap(); this.emit('mutter', {}); return; }
    // 自主活动
    if (t >= this.nextAuto) this.autonomous(ctx);
  }
  autonomous(ctx = this.ctx) {
    const cfg = this.b.autonomous;
    let pool = cfg ? cfg.items.filter(i => inHours(ctx.hour ?? 12, i.hours)) : [];
    if (!pool.length) pool = this.pack.random.map(c => ({ clips: [c], weight: 1 }));
    if (this.focused) pool = pool.filter(i => i.quiet).map(i => ({ ...i, bubbles: null }));      // 你在忙：只做原地的安静小动作，不说话、不乱跑
    if (!pool.length) { this.nextAuto = this.now() + (this.focused ? this._autoGap() : 30000); return false; }
    const tired = this.stats.energy < 30;
    const w = i => (i.weight ?? 1) * (tired && i.lazy ? 2.5 : 1) * (tired && i.parkour ? 0 : 1);
    let r = this.random() * pool.reduce((a, i) => a + w(i), 0), item = pool[pool.length - 1];
    for (const i of pool) { r -= w(i); if (r < 0) { item = i; break; } }
    if (item.parkour) {
      const p = item.parkour, d = p.distance ?? 320, sp = p.speed ?? 420, items = [];
      for (let k = 0; k < (p.laps ?? 2); k += 1) items.push({ clip: p.right, travel: { dx: d, speed: sp } }, { clip: p.left, travel: { dx: -d, speed: sp } });
      this.bump('energy', -8);
      return this.run(items, PRI.auto, { bubbles: item.bubbles });
    }
    if (item.approach) {     // 先朝鼠标过去，再做后面的动作
      const a = item.approach, cur = ctx.cursor, items = [];
      const clip = cur && cur.dx < 0 ? a.left : a.right;
      if (cur && clip && Math.abs(cur.dx) > 140) items.push({ clip, travel: { toCursor: true, speed: a.speed ?? 80 } });
      return this.run(items.concat(item.clips || []), PRI.auto, { bubbles: item.bubbles });
    }
    if (item.patrol) {       // 沿屏幕底边走一趟：到右边、到左边、回原位
      const p = item.patrol, sp = p.speed ?? 90;
      return this.run([{ clip: p.right, travel: { to: 'right', speed: sp } }, { clip: p.left, travel: { to: 'left', speed: sp } }, { clip: p.right, travel: { to: 'home', speed: sp } }], PRI.auto, { bubbles: item.bubbles });
    }
    return this.run(item.clips.map(c => (item.dock ? { clip: c, dock: item.dock } : c)), PRI.auto, { bubbles: item.bubbles });
  }
  quit(done) {
    const q = this.b.system?.quit;
    this.sleeping = false; this.mode = 'busy'; this.pri = 0;
    if (!(q && this.run(q.clips, PRI.drag, { bubbles: q.bubbles, done }))) done();
  }
}

module.exports = { PetCore, normalizePack, normalizeBehavior, PRI, inHours };
