'use strict';
// 窗口这一层：透明置顶窗口、拖动、走路时移动窗口、贴屏幕边、右键菜单、托盘、读系统状态、编程助手接口、存档。
// “现在该做什么”全部由 core.js 决定，这里只负责照做。
const { app, BrowserWindow, Menu, Tray, ipcMain, screen, powerMonitor, nativeImage, dialog, net, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { PetCore, normalizePack, normalizeBehavior } = require('./core');
const updater = require('./updater');
const physics = require('./physics');
const llm = require('./llm');
const pkg = require('./package.json');

const SMOKE = process.env.PET_SMOKE === '1';
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');   // 音效是程序合成的，落地、撞墙这些不是由点击直接触发，也要能响
app.commandLine.appendSwitch('log-level', '3');   // 播放透明视频时 Chromium 会刷一行无害的 “Unsupported pixel format”，关掉
const SCALES = { 小: 0.5, 中: 0.75, 大: 1 };
const stateFile = () => path.join(app.getPath('userData'), 'state.json');
const petDirs = () => [path.join(__dirname, 'pets'), path.join(app.getPath('userData'), 'pets')];

let win, tray, core, pack, behavior, packDir, state, server;
let justUpdated = false, homeX = null, travel = null, dragTimer = null, flight = null, nameWin = null, llmWin = null, memKey = '', muttering = false, dockedFrom = null, battery = null, lastCursor = null, lastCpu = null, quitting = false;

// ---------------------------------------------------------------- 存档和宠物包
const cleanName = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f{}]/g, '').trim().slice(0, 12) : '');
function loadState() {
  let s = {}, existed = false;
  try { s = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); existed = true; } catch { /* 第一次运行，或存档坏了：用默认值 */ }
  justUpdated = existed && s.version !== pkg.version;      // 换了版本后第一次启动：打完招呼说一声
  const scale = Object.values(SCALES).includes(s.scale) ? s.scale : 0.75;
  const pos = s.position && Number.isFinite(s.position.x) && Number.isFinite(s.position.y) ? { x: Math.round(s.position.x), y: Math.round(s.position.y) } : null;
  return { version: pkg.version, skipVersion: typeof s.skipVersion === 'string' ? s.skipVersion : '', scale, position: pos, pack: typeof s.pack === 'string' ? s.pack : '', onTop: s.onTop !== false, stats: s.stats && typeof s.stats === 'object' ? s.stats : {},
    sound: s.sound !== false, polite: s.polite !== false, chatty: s.chatty !== false, persona: typeof s.persona === 'string' ? s.persona.slice(0, 1200) : '',
    llm: { baseUrl: typeof s.llm?.baseUrl === 'string' ? s.llm.baseUrl : '', model: typeof s.llm?.model === 'string' ? s.llm.model : '', keyEnc: typeof s.llm?.keyEnc === 'string' ? s.llm.keyEnc : '' }, petName: cleanName(s.petName), ownerName: cleanName(s.ownerName) };
}
function saveState() {
  if (!state || SMOKE) return;
  if (core && pack) state.stats[pack.id] = core.snapshot().stats;
  if (win && !win.isDestroyed() && !dockedFrom && !travel) { const [x, y] = win.getPosition(); state.position = { x, y }; }
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(`${stateFile()}.tmp`, JSON.stringify(state, null, 2));
    fs.renameSync(`${stateFile()}.tmp`, stateFile());
  } catch (e) { console.error('存档失败：', e.message); }
}
function listPacks() {
  const found = new Map();
  for (const root of petDirs()) {
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { continue; }
    for (const d of dirs) {
      const dir = path.join(root, d.name);
      const has = n => !/[\\/]/.test(n) && !n.startsWith('.') && fs.existsSync(path.join(dir, 'clips', `${n}.webm`));
      try {
        const p = normalizePack(d.name, JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8')), has);
        if (!p) continue;
        let raw = null;
        try { raw = JSON.parse(fs.readFileSync(path.join(dir, 'behavior.json'), 'utf8')); } catch { /* 没有规则文件：只用基础互动 */ }
        found.set(d.name, { pack: p, behavior: normalizeBehavior(raw, has), dir });
      } catch (e) { console.error(`宠物包 ${d.name} 读取失败：`, e.message); }
    }
  }
  return [...found.values()].sort((a, b) => a.pack.order - b.pack.order || a.pack.name.localeCompare(b.pack.name, 'zh'));
}

// ---------------------------------------------------------------- 窗口
const size = () => ({ w: Math.round(pack.frame.width * state.scale), h: Math.round(pack.frame.height * state.scale) });
function workArea() { return screen.getDisplayMatching(win.getBounds()).workArea; }
function clampToScreen(x, y) {
  const { w, h } = size(), wa = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) }).workArea;
  return { x: Math.round(Math.min(wa.x + wa.width - w * 0.6, Math.max(wa.x - w * 0.4, x))), y: Math.round(Math.min(wa.y + wa.height - h, Math.max(wa.y - h * 0.2, y))) };
}
function createWindow() {
  const { w, h } = size(), wa = screen.getPrimaryDisplay().workArea;
  const pos = state.position ? clampToScreen(state.position.x, state.position.y) : { x: wa.x + wa.width - w - 40, y: wa.y + wa.height - h };
  win = new BrowserWindow({
    width: w, height: h, x: pos.x, y: pos.y, frame: false, transparent: true, resizable: false, hasShadow: false, skipTaskbar: true,
    alwaysOnTop: state.onTop, fullscreenable: false, maximizable: false, minimizable: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  if (state.onTop) win.setAlwaysOnTop(true, 'floating');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('closed', () => { win = null; });
}
const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

// ---------------------------------------------------------------- core 发来的指令
function stopTravel() { if (travel) { clearInterval(travel.timer); travel = null; } }
function startTravel({ toCursor = false, dx = 0, speed = 70, to = null, enter = null }) {
  stopTravel();
  const { w } = size(), [x0, y0] = win.getPosition();
  if (!homeX && homeX !== 0) homeX = x0;
  let last = Date.now(), x = x0;
  if (enter) { x = x0 + enter * state.scale; win.setPosition(Math.round(x), y0); }      // 开机：从旁边跑进来
  const target = () => {
    const wa0 = workArea();
    if (enter) return x0;
    if (to === 'right') return wa0.x + wa0.width - w * 0.85;
    if (to === 'left') return wa0.x - w * 0.15;
    if (to === 'home') return homeX;
    if (!toCursor) return x0 + dx * state.scale;
    const c = screen.getCursorScreenPoint(), side = c.x < x + w / 2 ? 1 : -1;     // 停在鼠标旁边，不是盖在鼠标上
    return c.x - w / 2 + side * w * 0.28;
  };
  travel = { timer: setInterval(() => {
    if (!win || win.isDestroyed()) return stopTravel();
    const now = Date.now(), step = speed * state.scale * (now - last) / 1000; last = now;
    const wa = workArea(), goal = Math.min(wa.x + wa.width - w * 0.7, Math.max(wa.x - w * 0.3, target()));
    const d = goal - x;
    if (Math.abs(d) <= Math.max(step, 3)) { win.setPosition(Math.round(goal), y0); stopTravel(); if (to !== 'right' && to !== 'left') homeX = null; core.arrived(); return; }
    x += Math.sign(d) * step; win.setPosition(Math.round(x), y0);
  }, 16) };
}
function dock(edge) {
  if (!dockedFrom) dockedFrom = win.getPosition();
  const { w, h } = size(), wa = workArea(); let [x, y] = dockedFrom;
  if (edge === 'bottom' || edge === 'bottomleft' || edge === 'bottomright') y = wa.y + wa.height - h;
  else if (edge === 'top') y = wa.y;
  if (edge === 'left' || edge === 'bottomleft') x = wa.x;
  else if (edge === 'right' || edge === 'bottomright') x = wa.x + wa.width - w;
  win.setPosition(Math.round(x), Math.round(y));
}
function undock() { if (dockedFrom && win && !win.isDestroyed()) win.setPosition(dockedFrom[0], dockedFrom[1]); dockedFrom = null; }
function onEmit(type, p) {
  if (type === 'play') send('pet:play', p);
  else if (type === 'bubble') send('pet:bubble', p.sticker ? { ...p, side: bubbleSide() } : p);
  else if (type === 'mutter') mutter(false);
  else if (type === 'travel') startTravel(p);
  else if (type === 'stop') { stopTravel(); homeX = null; }
  else if (type === 'dock') dock(p.edge);
  else if (type === 'undock') undock();
}

// ---------------------------------------------------------------- 每秒把系统状态喂给 core
function cpuLoad() {
  const t = os.cpus().reduce((a, c) => { const s = Object.values(c.times).reduce((x, y) => x + y, 0); return { idle: a.idle + c.times.idle, sum: a.sum + s }; }, { idle: 0, sum: 0 });
  const prev = lastCpu; lastCpu = t;
  return prev && t.sum > prev.sum ? 1 - (t.idle - prev.idle) / (t.sum - prev.sum) : undefined;
}
function tick() {
  if (!win || win.isDestroyed() || !core) return;
  const [x, y] = win.getPosition(), { w, h } = size(), c = screen.getCursorScreenPoint();
  const dx = c.x - (x + w / 2), dy = c.y - (y + h * 0.55);
  const moving = !!lastCursor && Math.hypot(c.x - lastCursor.x, c.y - lastCursor.y) > 8; lastCursor = c;
  let idleSec = 0, onBattery;
  try { idleSec = powerMonitor.getSystemIdleTime(); onBattery = powerMonitor.isOnBatteryPower(); } catch { /* 个别平台不支持 */ }
  core.tick({ hour: new Date().getHours(), day: new Date().getDay(), idleSec, onBattery, battery: battery ?? undefined, cpu: cpuLoad(),
    cursor: { dx: dx / state.scale, dy: dy / state.scale, dist: Math.hypot(dx, dy) / state.scale, moving } });
}

// ---------------------------------------------------------------- 菜单
function buildMenu() {
  const s = core.stats, b = behavior, n = v => Math.round(v);
  const items = [
    { label: `${state.petName || pack.name}　饱食 ${n(s.satiety)}　心情 ${n(s.mood)}　精力 ${n(s.energy)}　亲密 ${n(s.intimacy)}`, enabled: false },
    { type: 'separator' },
  ];
  if (b.food.length) items.push({ label: '喂食', submenu: b.food.map(f => ({ label: f.label, click: () => core.feed(f.id) })) });
  if (b.toys.length) items.push({ label: '玩具', submenu: b.toys.map(t => ({ label: t.label, click: () => core.toy(t.id) })) });
  const acts = (b.actions && b.actions.length ? b.actions.map(a => ({ label: a, clip: a })) : pack.menu.map(m => ({ label: m.label, clip: m.clips[0] })));
  if (acts.length) items.push({ label: '做个动作', submenu: acts.map(a => ({ label: a.label, click: () => core.playClip(a.clip) })) });
  if (pack.sleep) items.push(core.sleeping ? { label: '叫醒', click: () => core.wake() } : { label: '去睡觉', click: () => core.goSleep(false) });
  items.push({ type: 'separator' },
    { label: '大小', submenu: Object.entries(SCALES).map(([label, v]) => ({ label, type: 'radio', checked: state.scale === v, click: () => setScale(v) })) },
    { label: '总在最前', type: 'checkbox', checked: state.onTop, click: i => { state.onTop = i.checked; win.setAlwaysOnTop(i.checked, 'floating'); saveState(); } },
    { label: '碎碎念', submenu: [
      { label: '说句话', click: () => mutter(true) },
      { label: '隔几分钟自己说一句', type: 'checkbox', checked: state.chatty, click: i => { state.chatty = i.checked; core.chatty = i.checked; saveState(); } },
      { label: llmReady() ? '大模型设置（已接入）…' : '接入大模型，让它自己想词…', click: openLLM },
    ] },
    { label: '我忙的时候别打扰', type: 'checkbox', checked: state.polite, click: i => { state.polite = i.checked; core.polite = i.checked; saveState(); } },
    { label: '声音', type: 'checkbox', checked: state.sound, click: i => { state.sound = i.checked; send('pet:config', { sound: state.sound }); saveState(); } },
    { label: state.petName ? `名字和称呼（${state.petName}）…` : '给它起名字…', click: openNames });
  const packs = listPacks();
  if (packs.length > 1) items.push({ label: '更换宠物', submenu: packs.map(p => ({ label: p.pack.name, type: 'radio', checked: p.pack.id === pack.id, click: () => usePack(p.pack.id) })) });
  if (server) items.push({ label: `编程助手接口　127.0.0.1:${server.address().port}`, enabled: false });
  items.push({ type: 'separator' }, { label: `检查更新（当前 ${pkg.version}）`, click: () => checkUpdate(true) }, { label: '退出', click: quit });
  return Menu.buildFromTemplate(items);
}
function setScale(v) {
  const { w: w0, h: h0 } = size(), [x, y] = win.getPosition(); state.scale = v;
  const { w, h } = size();
  win.setBounds({ x: Math.round(x + (w0 - w) / 2), y: Math.round(y + h0 - h), width: w, height: h });   // 脚底位置不动
  send('pet:resize', { scale: v }); saveState();
}

// ---------------------------------------------------------------- 检查更新
let checking = false;
// manual = true：右键点的，没有更新也要给个答复。manual = false：启动时自动查，没有更新就完全不打扰。
async function checkUpdate(manual = true) {
  if (checking) return; checking = true;
  const ask = opts => dialog.showMessageBox({ type: 'info', title: '猫咪桌宠', ...opts });
  try {
    let remote = null, remoteError = '';
    try { remote = await updater.checkRemote(pkg.update && pkg.update.url, pkg.version, net.fetch); } catch (e) { remoteError = e.message; }
    if (!manual && (!remote || state.skipVersion === remote.version)) return;
    let up = null, seen = [];
    if (remote) {
      const buttons = manual ? ['更新并重启', '以后再说'] : ['更新并重启', '以后再说', '跳过这个版本'];
      const r = await ask({ message: `有新版本 ${remote.version}（当前 ${pkg.version}）`, detail: `${remote.notes ? `${remote.notes}\n\n` : ''}更新后会自动重启，数值和位置都保留。`, buttons, defaultId: 0, cancelId: 1 });
      if (r.response === 2) { state.skipVersion = remote.version; saveState(); }
      if (r.response !== 0) return;
      up = await updater.downloadRemote(remote, net.fetch);
    } else {
      ({ update: up, seen } = updater.findLocalUpdate(app.getPath('downloads'), pkg.version, __dirname));
      if (!up) {
        const where = app.getPath('downloads');
        const online = pkg.update && pkg.update.url ? (remoteError ? `联网检查失败：${remoteError}` : '联网查过了，没有新版本。') : '';
        const found = seen.length ? `在「下载」里看到了：\n${seen.map(s => `· ${s}`).join('\n')}` : (online ? '' : `「下载」（${where}）里没有名字以「猫咪桌宠」或 cat-pet 开头的 zip 或文件夹。`);
        await ask({ message: `已经是最新的了（${pkg.version}）`, detail: [online, found].filter(Boolean).join('\n\n'), buttons: ['好'] });
        return;
      }
      const r = await ask({ message: `发现新版本 ${up.version}`, detail: `来源：${up.source}\n更新后会自动重启，数值和位置都保留。`, buttons: ['更新并重启', '以后再说'], defaultId: 0, cancelId: 1 });
      if (r.response !== 0) { if (up.tmp) fs.rmSync(up.tmp, { recursive: true, force: true }); return; }
    }
    saveState();
    const { needsInstall } = updater.apply(up, __dirname);
    if (needsInstall) { await ask({ message: '更新好了，但这一版换了运行环境', detail: '请退出后在终端里到程序文件夹执行一次 npm install，再 npm start。', buttons: ['退出'] }); app.exit(0); return; }
    app.relaunch(); app.exit(0);
  } catch (e) {
    if (manual) dialog.showErrorBox('更新没成功', `${e.message}\n\n程序还是原来的版本，可以照常用；稍后再试一次。`);
    else console.error('自动检查更新失败：', e.message);
  } finally { checking = false; }
}

// ---------------------------------------------------------------- 编程助手接口：只听本机
// curl http://127.0.0.1:47600/state/working   状态名：idle thinking waiting working review success failed
function startAgentServer() {
  const port = behavior.agent?.port;
  if (!port || !behavior.agent.states) return;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1'), m = u.pathname.match(/^\/state\/([\w-]+)$/);
    const name = m ? m[1] : (u.pathname === '/state' ? u.searchParams.get('s') : null);
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/status') return reply(200, { ok: true, state: core.agentState, clip: core.current?.clip, stats: core.stats, focused: core.focused });
    if (!name) return reply(404, { ok: false, error: '用法：/state/<状态名>', states: Object.keys(behavior.agent.states) });
    return core.agent(name) ? reply(200, { ok: true, state: name }) : reply(404, { ok: false, error: `没有这个状态：${name}`, states: Object.keys(behavior.agent.states) });
  });
  srv.on('error', e => { console.error(`编程助手接口没启动（端口 ${port}）：`, e.message); server = null; });
  srv.listen(port, '127.0.0.1', () => { server = srv; });
}

// ---------------------------------------------------------------- 启动和退出
function usePack(id) {
  const packs = listPacks();
  const chosen = packs.find(p => p.pack.id === id) || packs[0];
  if (!chosen) throw new Error('pets 文件夹里没有可用的宠物包');
  saveState(); stopTravel(); undock();
  ({ pack, behavior, dir: packDir } = chosen); state.pack = pack.id;
  core = new PetCore({ pack, behavior, saved: { stats: state.stats[pack.id] }, emit: onEmit, vars: { name: state.petName, owner: state.ownerName } });
  core.polite = state.polite; core.chatty = state.chatty;
  if (win && !win.isDestroyed()) { const { w, h } = size(); win.setSize(w, h); win.webContents.reload(); }
}
function quit() {
  if (quitting) return; quitting = true;
  const bye = () => { saveState(); app.exit(0); };
  setTimeout(bye, 6000);
  try { core.quit(bye); } catch { bye(); }
}

ipcMain.handle('pet:init', () => ({ frame: pack.frame, scale: state.scale, regions: behavior.regions || {}, platform: process.platform, smoke: SMOKE, sound: state.sound }));
ipcMain.handle('pet:clip', (_e, name) => {
  if (typeof name !== 'string' || /[\\/]/.test(name) || name.startsWith('.')) return null;
  try { return fs.readFileSync(path.join(packDir, 'clips', `${name}.webm`)); } catch { return null; }
});
ipcMain.on('pet:ready', () => {
  core.start();
  if (justUpdated) { justUpdated = false; setTimeout(() => send('pet:bubble', { text: `更新到 ${pkg.version} 了。` }), 4200); saveState(); }
});
ipcMain.on('pet:ended', (_e, token) => core.ended(token));
ipcMain.on('pet:click', (_e, p) => core.click(p || {}));
ipcMain.on('pet:stroke', (_e, p) => core.stroke(p || {}));
ipcMain.on('pet:battery', (_e, level) => { battery = Number.isFinite(level) ? level : null; });
ipcMain.on('pet:menu', () => buildMenu().popup({ window: win }));
ipcMain.on('pet:ignore', (_e, on) => { if (win && process.platform !== 'linux') win.setIgnoreMouseEvents(!!on, { forward: true }); });
// 拖拽：窗口像被弹簧拉着一样追鼠标（鼠标捏在猫的后颈上）；松手时够快就甩出去，慢就原地放下
function grabPoint() { const { w, h } = size(), c = screen.getCursorScreenPoint(); return { x: c.x - w / 2, y: c.y - h * 0.13 }; }
function startDrag() {
  if (dragTimer) return;
  stopFlight(); stopTravel(); undock(); core.dragStart();
  const [x, y] = win.getPosition(), s = { x, y, vx: 0, vy: 0 }; let last = Date.now();
  dragTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const now = Date.now(); physics.springStep(s, grabPoint(), (now - last) / 1000); last = now;
    win.setPosition(Math.round(s.x), Math.round(s.y));
  }, 16);
  dragTimer.body = s;
}
function endDrag() {
  if (!dragTimer) return;
  const s = dragTimer.body; clearInterval(dragTimer); dragTimer = null;
  const v = physics.releaseVelocity(s, state.scale);
  if (v) return startFlight(v);
  const [x, y] = win.getPosition(), p = clampToScreen(x, y); win.setPosition(p.x, p.y);
  core.dragEnd(); saveState();
}
// 甩出去以后：受重力下落，撞到屏幕边反弹，落到屏幕底边停下
function flightLimits() {
  const { w, h } = size(), [x, y] = win.getPosition();
  const wa = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) }).workArea;
  return { minX: wa.x - w * 0.29, maxX: wa.x + wa.width - w * 0.65, minY: wa.y - h * 0.18, maxY: wa.y + wa.height - h };   // 按猫的身体而不是整个透明窗口算边界
}
function stopFlight() { if (flight) { clearInterval(flight.timer); flight = null; send('pet:fx', { type: 'tilt', deg: 0 }); } }
function startFlight(v) {
  stopFlight();
  const [x, y] = win.getPosition(), lim = flightLimits(), s = { x, y, vx: v.vx, vy: v.vy, grounded: false, resting: false };
  let last = Date.now(), tilt = 0; const began = last;
  flight = { timer: setInterval(() => {
    if (!win || win.isDestroyed()) return stopFlight();
    const now = Date.now(), hits = physics.flightStep(s, (now - last) / 1000, lim, state.scale); last = now;
    win.setPosition(Math.round(s.x), Math.round(s.y));
    for (const h of hits) if (h.speed > 160) send('pet:fx', { type: h.side === 'floor' ? 'land' : 'impact', side: h.side, strength: Math.min(1, h.speed / 1800) });
    const deg = Math.round(physics.tiltOf(s, state.scale));
    if (deg !== tilt) { tilt = deg; send('pet:fx', { type: 'tilt', deg }); }
    if (s.resting || now - began > 8000) { stopFlight(); core.dragEnd({ thrown: true }); saveState(); }
  }, 16) };
}
ipcMain.on('pet:drag', (_e, phase) => { if (phase === 'start') startDrag(); else if (phase === 'end') endDrag(); });

// ---------------------------------------------------------------- 碎碎念：接了大模型就让它按人设现想一句，没接或者出错就用内置台词
// 带表情图的气泡放在猫的旁边：猫靠屏幕右边就放左侧，否则放右侧，免得伸到屏幕外面
function bubbleSide() {
  const [x] = win.getPosition(), { w } = size(), wa = workArea();
  return x + w / 2 > wa.x + wa.width / 2 ? 'left' : 'right';
}
function getKey() {
  if (memKey) return memKey;
  if (!state.llm.keyEnc) return '';
  try { return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(state.llm.keyEnc, 'base64')) : ''; } catch { return ''; }
}
const llmReady = () => llm.okBase(state.llm.baseUrl) && !!state.llm.model;
const personaText = () => state.persona || behavior.persona || '';
function llmAsk(cfg) {
  const messages = llm.buildMessages({ persona: cfg.persona, name: state.petName, owner: state.ownerName, now: new Date(), stickers: behavior.stickers || {}, recent: core.said });
  return llm.ask({ baseUrl: cfg.baseUrl, model: cfg.model, key: cfg.key, messages, fetchImpl: (u, o) => net.fetch(u, o) }).then(c => {
    const r = llm.parseReply(c, behavior.stickers || {});
    if (!r) throw new Error('模型回的内容用不了');
    return r;
  });
}
async function mutter(manual) {
  if (muttering || !core) return;
  const pri = manual ? 60 : 10, ctx = { hour: new Date().getHours(), day: new Date().getDay() };
  if (!llmReady()) return void core.mutterOffline(ctx, pri);
  muttering = true;
  try { core.speak(await llmAsk({ baseUrl: state.llm.baseUrl, model: state.llm.model, key: getKey(), persona: personaText() }), pri); }
  catch (e) { console.error('大模型这次没答上来，用内置台词：', e.message); core.mutterOffline(ctx, pri); }
  finally { muttering = false; }
}
function openLLM() {
  if (llmWin && !llmWin.isDestroyed()) return llmWin.focus();
  llmWin = new BrowserWindow({ width: 440, height: 560, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, title: '大模型设置',
    webPreferences: { preload: path.join(__dirname, 'renderer', 'llm-preload.js'), contextIsolation: true, nodeIntegration: false } });
  llmWin.setMenuBarVisibility(false);
  llmWin.loadFile(path.join(__dirname, 'renderer', 'llm.html'));
  llmWin.on('closed', () => { llmWin = null; });
}
// key 只进不出：设置窗口能知道“有没有存过”，但读不回 key 本身
ipcMain.handle('llm:get', () => ({ baseUrl: state.llm.baseUrl, model: state.llm.model, hasKey: !!getKey(), persona: state.persona, defaultPersona: behavior.persona || '', canEncrypt: safeStorage.isEncryptionAvailable() }));
const pickCfg = v => ({ baseUrl: String(v?.baseUrl || '').trim(), model: String(v?.model || '').trim(), key: String(v?.key || '').trim() || getKey(), persona: String(v?.persona || '').trim().slice(0, 1200) || behavior.persona || '' });
ipcMain.handle('llm:test', async (_e, v) => {
  try { const r = await llmAsk(pickCfg(v)); return { ok: true, text: r.text, sticker: r.sticker }; } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; }
});
ipcMain.handle('llm:save', (_e, v) => {
  const baseUrl = String(v?.baseUrl || '').trim(), model = String(v?.model || '').trim(), key = String(v?.key || '').trim();
  if (baseUrl && !llm.okBase(baseUrl)) return { ok: false, error: '接口地址要以 https:// 开头（本机地址可以用 http://127.0.0.1）' };
  state.llm.baseUrl = baseUrl; state.llm.model = model; state.persona = String(v?.persona || '').trim().slice(0, 1200);
  if (v?.clearKey) { memKey = ''; state.llm.keyEnc = ''; }
  else if (key) {
    if (safeStorage.isEncryptionAvailable()) { state.llm.keyEnc = safeStorage.encryptString(key).toString('base64'); memKey = ''; }
    else { memKey = key; state.llm.keyEnc = ''; }          // 这台电脑没法加密保存：只留在内存里，不往硬盘上写明文
  }
  saveState();
  if (llmWin && !llmWin.isDestroyed()) llmWin.close();
  if (llmReady()) setTimeout(() => mutter(true), 600);
  return { ok: true };
});
ipcMain.handle('pet:sticker', (_e, name) => {
  if (typeof name !== 'string' || /[\\/]/.test(name) || name.startsWith('.')) return null;
  try { return fs.readFileSync(path.join(packDir, 'stickers', `${name}.png`)); } catch { return null; }
});

// 起名字：一个小窗口，填它叫什么、它怎么叫你
function openNames() {
  if (nameWin && !nameWin.isDestroyed()) return nameWin.focus();
  nameWin = new BrowserWindow({ width: 340, height: 250, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, title: '名字和称呼',
    webPreferences: { preload: path.join(__dirname, 'renderer', 'names-preload.js'), contextIsolation: true, nodeIntegration: false } });
  nameWin.setMenuBarVisibility(false);
  nameWin.loadFile(path.join(__dirname, 'renderer', 'names.html'));
  nameWin.on('closed', () => { nameWin = null; });
}
ipcMain.handle('names:get', () => ({ petName: state.petName, ownerName: state.ownerName, fallback: pack.name }));
ipcMain.on('names:set', (_e, v) => {
  state.petName = cleanName(v && v.petName); state.ownerName = cleanName(v && v.ownerName);
  core.vars = { name: state.petName, owner: state.ownerName }; saveState();
  if (tray) tray.setToolTip(state.petName || pack.name);
  if (nameWin && !nameWin.isDestroyed()) nameWin.close();
  const hello = state.petName ? (state.ownerName ? `${state.ownerName}，我叫${state.petName}。` : `我叫${state.petName}。`) : (state.ownerName ? `知道了，${state.ownerName}。` : '');
  if (hello) send('pet:bubble', { text: hello });
});

if (!app.requestSingleInstanceLock() && !SMOKE) app.quit();
else app.whenReady().then(() => {
  state = loadState();
  usePack(state.pack);
  createWindow();
  startAgentServer();
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'renderer', 'tray.png')));
    tray.setToolTip(state.petName || pack.name); tray.on('click', () => tray.popUpContextMenu(buildMenu())); tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
  } catch (e) { console.error('托盘图标没建成：', e.message); }
  setInterval(tick, 1000);
  setInterval(saveState, 30000);
  if (!SMOKE) { setTimeout(() => checkUpdate(false), 8000); setInterval(() => checkUpdate(false), 6 * 3600 * 1000); }   // 启动后查一次，之后每 6 小时查一次
  if (SMOKE) require('./test/smoke-main')({ app, win, getCore: () => core, behavior, screen, size, isDocked: () => !!dockedFrom, throwPet: v => { stopTravel(); undock(); core.dragStart(); startFlight(v); }, flying: () => !!flight, flightLimits, openNames, nameWindow: () => nameWin, mutter, setLLM: v => { state.llm.baseUrl = v.baseUrl; state.llm.model = v.model; memKey = v.key || ''; }, openLLM, llmWindow: () => llmWin, names: () => ({ petName: state.petName, ownerName: state.ownerName, vars: core.vars }), menuLabels: () => buildMenu().items.map(i => i.label) });
});
app.on('window-all-closed', () => { if (!quitting) quit(); });
app.on('before-quit', saveState);
