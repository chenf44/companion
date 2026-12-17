'use strict';
// 真窗口自检：由 main.js 在 PET_SMOKE=1 时调用。模拟鼠标和接口请求，逐项核对实际播放的动画和窗口位置。
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ app, win, getCore, behavior, screen, size, isDocked, menuLabels, throwPet, flying, flightLimits, openNames, nameWindow, names, mutter, setLLM, openLLM, llmWindow }) => {
  const out = path.join(__dirname, '..', 'smoke-output'); fs.mkdirSync(out, { recursive: true });
  const result = { ok: false, checks: {}, shots: [] };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const probe = () => win.webContents.executeJavaScript('window.__probe ? window.__probe() : null');
  const waitClip = async (pred, ms = 12000) => {
    const t = Date.now(); let p;
    while (Date.now() - t < ms) { p = await probe(); if (p && p.clip && pred(p.clip)) return p; await sleep(60); }
    throw new Error(`等不到预期的动画，最后看到的是 ${JSON.stringify(p)}`);
  };
  const waitIdle = () => waitClip(c => c === '待机-呼吸', 25000);
  const ev = e => win.webContents.sendInputEvent(e);
  const at = (fx, fy) => { const { w, h } = size(); return { x: Math.round(fx * w), y: Math.round(fy * h) }; };
  const click = async (fx, fy, n = 1, gap = 70) => {
    const p = at(fx, fy); ev({ type: 'mouseMove', ...p });
    for (let i = 0; i < n; i += 1) { ev({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 }); ev({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 }); await sleep(gap); }
  };
  const get = url => new Promise((res, rej) => http.get(url, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res({ code: r.statusCode, body: b })); }).on('error', rej));
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, `${name}.png`), img.toPNG()); result.shots.push(name); };
  const HEAD = [0.5, 0.3], BODY = [0.5, 0.7], port = behavior.agent.port;
  try {
    // 自检时关掉会自己冒出来的行为（自主活动、深夜打哈欠、空闲睡觉等），否则会和要核对的反应抢着播
    const quiet = () => { const k = getCore(); k.nextAuto = Infinity; k.b.autonomous.interval = [1e6, 1e6]; k.b.sleep = null; k.b.neglect = null; k.b.gaze = null;
      for (const key of ['lateNight', 'highCpu', 'longUse', 'lowBattery', 'pluggedIn']) k.b.system[key] = null; };
    quiet();
    let p = await waitClip(c => c === '伸懒腰');
    result.checks.startup = { clip: p.clip, bubble: p.bubble, video: p.video };
    await sleep(600); p = await probe();
    result.checks.transparency = { cornerAlpha: p.corner, bodyAlpha: p.body };
    await shot('1-startup');
    await waitIdle();
    await click(...HEAD); result.checks.headSingle = (await waitClip(c => c === '点击-抬头')).clip;
    await waitIdle();
    await click(...HEAD, 2, 90); result.checks.headDouble = (await waitClip(c => c === '点击-歪头')).clip;
    await waitIdle();
    await click(0.03, 0.05); await sleep(700); result.checks.clickOnEmptySpace = (await probe()).clip;
    await click(...BODY, 4, 120); p = await waitClip(c => c === '点击-不耐烦' || c === '拍鼠标');
    result.checks.spamClick = { clip: p.clip, bubble: p.bubble }; await shot('2-annoyed');
    await waitIdle();
    // 抚摸：在头上来回蹭 1.2 秒
    for (let i = 0; i < 24; i += 1) { ev({ type: 'mouseMove', ...at(0.5 + 0.06 * Math.sin(i), 0.3) }); await sleep(50); }
    result.checks.strokeHead = (await waitClip(c => c === '摸头-享受')).clip;
    await waitIdle();
    // 拖动
    const h = at(...HEAD); ev({ type: 'mouseMove', ...h }); ev({ type: 'mouseDown', ...h, button: 'left', clickCount: 1 }); ev({ type: 'mouseMove', x: h.x + 25, y: h.y + 10 });
    result.checks.dragLoop = (await waitClip(c => c === '拖拽-拎起')).clip; await sleep(500); await shot('3-dragged');
    ev({ type: 'mouseUp', x: h.x + 25, y: h.y + 10, button: 'left', clickCount: 1 });
    result.checks.dragRelease = (await waitClip(c => c === '松开-落地')).clip;
    await waitIdle();
    // 编程助手接口
    const a = await get(`http://127.0.0.1:${port}/state/working`);
    p = await waitClip(c => c === '踩奶' || c === '打字');
    const bad = await get(`http://127.0.0.1:${port}/state/nope`);
    result.checks.agent = { working: a.code, clip: p.clip, bubble: p.bubble, unknownState: bad.code };
    await get(`http://127.0.0.1:${port}/state/idle`); await waitIdle();
    await get(`http://127.0.0.1:${port}/state/failed`); result.checks.agentFailed = (await waitClip(c => c === '失败')).clip; await sleep(2500); await shot('4-failed');
    await waitIdle();
    // 喂食
    getCore().feed('fish'); result.checks.feed = (await waitClip(c => c === '吃小鱼干')).clip; await sleep(1300); await shot('5-eating');
    await waitClip(c => c === '待机-呼吸', 15000); getCore().toy('mouse'); result.checks.toyMouse = (await waitClip(c => c === '按鼠标')).clip; await sleep(1500); await shot('5b-mouse-toy');
    for (const [i, n] of ['踩奶', '踩奶-小熊', '踩奶-毛毯', '荡秋千'].entries()) { await waitClip(c => c === '待机-呼吸', 15000); getCore().playClip(n); (result.checks.knead = result.checks.knead || []).push((await waitClip(c => c === n)).clip); await sleep(1400); await shot('5c-knead-' + (i + 1)); }
    await waitIdle();
    // 贴边偷看：窗口应该贴到屏幕底边，播完回到原位
    const before = win.getPosition(), wa = screen.getDisplayMatching(win.getBounds()).workArea;
    win.setPosition(before[0], before[1] - 200); const home = win.getPosition();
    getCore().run([{ clip: '偷看-下', dock: 'bottom' }], 10);
    await waitClip(c => c === '偷看-下'); await sleep(1800);
    const b = win.getBounds(); await shot('6-peek');
    result.checks.dock = { bottomEdge: b.y + b.height, screenBottom: wa.y + wa.height, docked: isDocked() };
    await waitIdle(); result.checks.undock = { back: win.getPosition().join(',') === home.join(','), docked: isDocked() };
    // 走路：窗口应该向右移动
    const x0 = win.getPosition()[0];
    getCore().run([{ clip: '走路-左', travel: { dx: -160, speed: 400 } }], 10);
    await waitClip(c => c === '走路-左'); await waitIdle();
    result.checks.walk = { movedBy: win.getPosition()[0] - x0, expected: Math.round(-160 * 0.75) };
    // 睡觉
    getCore().goSleep(false); await waitClip(c => c === '睡觉-循环', 15000); await sleep(1500); await shot('7-sleeping');
    await click(...BODY); result.checks.wakeByClick = (await waitClip(c => c === '睡觉-起来')).clip;
    // 甩出去：应当撞墙反弹、落到屏幕底边停下，画面收到倾斜 / 撞击 / 落地的手感指令，落地后有被甩的反应
    await waitIdle();
    const lim = flightLimits(), fx0 = (await probe()).fx;
    throwPet({ vx: 2400, vy: -1100 });
    let tiltSeen = '';
    for (let i = 0; i < 120 && flying(); i += 1) { await sleep(80); const t = (await probe()).tilt; if (t) tiltSeen = t; }
    const pos = win.getPosition(), fx1 = (await probe()).fx;
    result.checks.thrown = { stillFlying: flying(), landedOnFloor: Math.abs(pos[1] - lim.maxY) <= 1, insideX: pos[0] >= lim.minX - 1 && pos[0] <= lim.maxX + 1, tiltSeen,
      tiltAfter: (await probe()).tilt, impacts: fx1.impact - fx0.impact, lands: fx1.land - fx0.land, clicksHeard: fx1.click, audio: (await probe()).audio,
      reaction: (await waitClip(c => ['点击-吓一跳', '点击-不耐烦', '瘫倒'].includes(c))).clip };
    await sleep(700); await shot('8-after-throw');
    // 起名字：打开小窗口，填两个名字，保存；之后它知道自己叫什么、怎么叫你
    await waitIdle(); openNames(); await sleep(1500);
    const nw = nameWindow();
    const shown = await nw.webContents.executeJavaScript('document.getElementById("pet").placeholder');
    // 保存后窗口会立刻关掉，这条指令等不到回音，所以不等它
    nw.webContents.executeJavaScript('document.getElementById("pet").value = "阿嘎{}"; document.getElementById("owner").value = "  老板  "; document.getElementById("f").requestSubmit(); 1').catch(() => {});
    await sleep(900);
    result.checks.names = { placeholder: shown, saved: names(), windowClosed: !nameWindow(), bubble: (await probe()).bubble, line: getCore().line(['{owner}，我是{name}。']) };
    // 碎碎念：没接大模型时说内置台词，气泡里带一张表情图
    await waitIdle(); mutter(true); await sleep(1200);
    let m = await probe();
    result.checks.mutterOffline = { bubble: m.bubble, sticker: m.sticker, stickerLoaded: m.stickerLoaded, card: m.card, clip: m.clip }; await shot('9-mutter');
    // 接上大模型（这里是本机假装的一个接口）：应当说出模型给的那句话和表情；请求里带着 key、模型名和它的名字
    const seen = []; let failing = false; const MODEL_LINE = '这句是模型现想的。';
    const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: b });
      if (failing) { res.writeHead(500); return res.end('boom'); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ text: MODEL_LINE, sticker: '得意' }) } }] }));
    }); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    setLLM({ baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, model: 'mock-model', key: 'sk-test-not-a-real-key' });
    const waitBubble = async (pred, ms = 8000) => { const t0 = Date.now(); for (;;) { const q = await probe(); if (pred(q.bubble)) return q; if (Date.now() - t0 > ms) return q; await sleep(150); } };
    await waitIdle(); mutter(true); m = await waitBubble(b => b === MODEL_LINE);
    const body = seen[0] ? JSON.parse(seen[0].body) : {};
    result.checks.mutterLLM = { bubble: m.bubble, sticker: m.sticker, stickerLoaded: m.stickerLoaded, path: seen[0] && seen[0].url, authOk: !!seen[0] && seen[0].auth === 'Bearer sk-test-not-a-real-key',
      model: body.model, promptHasName: JSON.stringify(body.messages || '').includes('阿嘎'), promptHasPersona: JSON.stringify(body.messages || '').includes('折耳猫') };
    await sleep(600); await shot('9b-mutter-llm');
    // 接口出错：退回内置台词，不能哑掉
    failing = true; await waitIdle(); mutter(true); m = await waitBubble(b => b && b !== MODEL_LINE);
    result.checks.mutterFallback = { bubble: m.bubble, requests: seen.length };
    // 设置窗口：能知道“存过 key”，但读不回 key 本身
    openLLM(); await sleep(1500);
    const got = await llmWindow().webContents.executeJavaScript('window.llm.get()');
    result.checks.llmWindow = { fields: Object.keys(got), hasKey: got.hasKey, leaks: JSON.stringify(got).includes('sk-test') };
    llmWindow().close(); srv.close();
    result.checks.menu = menuLabels().filter(Boolean);
    result.checks.status = JSON.parse((await get(`http://127.0.0.1:${port}/status`)).body);
    const c = result.checks;
    result.ok = c.menu.some(l => l.startsWith('检查更新')) && c.transparency.cornerAlpha === 0 && c.transparency.bodyAlpha > 200 && c.clickOnEmptySpace === '待机-呼吸' && c.agent.unknownState === 404
      && !c.thrown.stillFlying && c.thrown.landedOnFloor && c.thrown.insideX && c.thrown.impacts >= 1 && c.thrown.lands >= 1 && c.thrown.tiltAfter === '' && c.thrown.clicksHeard >= 1 && c.menu.includes('碎碎念') && c.mutterOffline.stickerLoaded && !!c.mutterOffline.sticker && c.mutterLLM.bubble === '这句是模型现想的。' && c.mutterLLM.sticker === '得意' && c.mutterLLM.authOk && c.mutterLLM.model === 'mock-model' && c.mutterLLM.promptHasName && c.mutterLLM.promptHasPersona
      && !!c.mutterFallback.bubble && c.mutterFallback.bubble !== '这句是模型现想的。' && c.mutterFallback.requests >= 2 && c.llmWindow.hasKey && !c.llmWindow.leaks && !c.llmWindow.fields.includes('key')
      && c.menu.includes('声音') && c.menu.includes('我忙的时候别打扰') && typeof c.status.focused === 'boolean' && c.names.saved.petName === '阿嘎' && c.names.saved.ownerName === '老板' && c.names.windowClosed && c.names.line === '老板，我是阿嘎。'
      && c.dock.bottomEdge === c.dock.screenBottom && c.undock.back && !c.undock.docked && Math.abs(c.walk.movedBy - c.walk.expected) <= 4;
  } catch (e) { result.error = String(e && e.stack ? e.stack : e); }
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
};
