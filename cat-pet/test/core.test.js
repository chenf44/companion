'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { PetCore, normalizePack, normalizeBehavior } = require('../core');

const dir = path.join(__dirname, '..', 'pets', 'cat-bluefold');
const has = n => fs.existsSync(path.join(dir, 'clips', `${n}.webm`));
const rawPack = JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8'));
const rawBeh = JSON.parse(fs.readFileSync(path.join(dir, 'behavior.json'), 'utf8'));

function make(opts = {}) {
  const log = []; let t = 1_800_000_000_000;
  const core = new PetCore({
    pack: normalizePack('cat', rawPack, has), behavior: normalizeBehavior(rawBeh, has), saved: opts.saved,
    emit: (type, p) => log.push({ type, ...p }), random: opts.random || (() => 0), now: () => t, vars: opts.vars, hour: () => opts.hour ?? 10,
  });
  core.chatty = !!opts.chatty;      // 碎碎念默认关掉，免得在别的测试里插进来；专门测它的地方再打开
  const api = {
    core, log, advance: ms => { t += ms; },
    last: type => [...log].reverse().find(e => e.type === type),
    finish: () => { let n = 0; while (n++ < 30) { if (core.travel) core.arrived(); else if (!core.current.loop) core.ended(core.token); else break; } },   // 把走动和一次性的动画一路播完
  };
  return api;
}

test('配置里提到的每个动画都有文件', () => {
  const missing = new Set();
  const walk = o => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (['clips', 'single', 'double', 'body', 'actions'].includes(k)) [].concat(v).forEach(n => has(n) || missing.add(n));
      else if (['clip', 'loop', 'release', 'left', 'right', 'up', 'then'].includes(k) && typeof v === 'string') has(v) || missing.add(v);
      else walk(v);
    }
  };
  walk(rawBeh); walk({ clips: [...rawPack.idle, ...rawPack.click, ...rawPack.drag, ...rawPack.random, ...Object.values(rawPack.sleep).flat()] });
  assert.deepStrictEqual([...missing], []);
});

test('启动：先伸懒腰打招呼，播完回到待机循环', () => {
  const p = make(); p.core.start();
  assert.deepStrictEqual([p.last('play').clip, p.last('travel').enter], ['跑步-左', 260]);     // 先从旁边跑进来
  p.core.arrived();
  assert.strictEqual(p.last('play').clip, '伸懒腰'); assert.strictEqual(p.last('bubble').text, '来了？');
  p.finish();
  assert.deepStrictEqual([p.last('play').clip, p.last('play').loop, p.core.mode], ['待机-呼吸', true, 'idle']);
});

test('点头：单击抬头，双击歪头；点身体是随机反应', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.click({ kind: 'single', region: 'head' }); assert.strictEqual(p.last('play').clip, '点击-抬头');
  p.finish(); p.advance(5000);
  p.core.click({ kind: 'double', region: 'head' }); assert.strictEqual(p.last('play').clip, '点击-歪头');
  p.finish(); p.advance(5000);
  p.core.click({ kind: 'single', region: 'body' }); assert.strictEqual(p.last('play').clip, '点击-开心');
});

test('连续点击：第 4 下不耐烦；再来一轮就转身用屁股对人', () => {
  const p = make(); p.core.start(); p.finish();
  for (let i = 0; i < 4; i += 1) { p.advance(300); p.core.click({ region: 'body' }); }
  assert.strictEqual(p.last('play').clip, '点击-不耐烦');
  p.finish();
  for (let i = 0; i < 4; i += 1) { p.advance(300); p.core.click({ region: 'body' }); }
  assert.strictEqual(p.last('play').clip, '屁股对人');
});

test('摸：头享受、下巴仰头；肚皮不熟时拒绝，熟了才给摸', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.stroke({ region: 'head' }); assert.strictEqual(p.last('play').clip, '摸头-享受');
  p.finish(); p.advance(3000);
  p.core.stroke({ region: 'chin' }); assert.strictEqual(p.last('play').clip, '摸下巴');
  p.finish(); p.advance(3000);
  p.core.stroke({ region: 'belly' }); assert.strictEqual(p.last('play').clip, '拒绝');
  const q = make({ saved: { stats: { intimacy: 50 } } }); q.core.start(); q.finish();
  q.core.stroke({ region: 'belly' }); assert.strictEqual(q.last('play').clip, '摸肚皮');
});

test('拖动：拎起循环，松开后落地瞪你，再回待机；拖动会打断别的动作', () => {
  const p = make(); p.core.start();
  p.core.dragStart(); assert.deepStrictEqual([p.last('play').clip, p.last('play').loop], ['拖拽-拎起', true]);
  p.core.click({ region: 'head' }); assert.strictEqual(p.last('play').clip, '拖拽-拎起');
  p.core.dragEnd(); assert.strictEqual(p.last('play').clip, '松开-落地');
  p.finish(); assert.strictEqual(p.last('play').clip, '待机-呼吸');
});

test('睡觉：入睡 → 循环；点一下醒来；电脑空闲 5 分钟自己去睡，你一回来就醒', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.goSleep(); assert.strictEqual(p.last('play').clip, '睡觉-开始');
  p.finish(); assert.deepStrictEqual([p.last('play').clip, p.last('play').loop], ['睡觉-循环', true]);
  p.core.click({}); assert.strictEqual(p.last('play').clip, '睡觉-起来');
  p.finish(); assert.strictEqual(p.core.mode, 'idle');
  p.advance(1000); p.core.tick({ idleSec: 400, hour: 12 });
  assert.strictEqual(p.last('play').clip, '睡觉-开始'); assert.strictEqual(p.last('bubble').text, '无聊……');
  p.finish(); p.advance(1000); p.core.tick({ idleSec: 0, hour: 12 });
  assert.strictEqual(p.last('play').clip, '睡觉-起来');
});

test('喂食：连喂 3 次后第 4 次扭头拒绝；饱食度会涨', () => {
  const p = make(); p.core.start(); p.finish();
  const before = p.core.stats.satiety;
  for (const id of ['fish', 'stick', 'can']) { p.core.feed(id); p.finish(); p.advance(1000); }
  assert.ok(p.core.stats.satiety > before);
  p.core.feed('fish'); assert.strictEqual(p.last('play').clip, '拒绝'); assert.strictEqual(p.last('bubble').text, '不吃了。');
});

test('编程助手：working 期间反复干活，被点一下后还会回去干活；success 庆祝完回待机', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.agent('working'); assert.strictEqual(p.last('play').clip, '踩奶');
  p.finish(); assert.strictEqual(p.last('play').clip, '踩奶');            // 没人打断：继续干活
  p.core.click({ region: 'head' }); assert.strictEqual(p.last('play').clip, '点击-抬头');
  p.core.ended(p.core.token); assert.strictEqual(p.last('play').clip, '踩奶');
  p.core.agent('success'); assert.strictEqual(p.last('play').clip, '成功'); assert.strictEqual(p.last('bubble').text, '搞定！');
  p.core.ended(p.core.token); assert.strictEqual(p.last('play').clip, '吃小鱼干');
  p.core.ended(p.core.token); assert.deepStrictEqual([p.last('play').clip, p.core.mode], ['待机-呼吸', 'idle']);
  assert.strictEqual(p.core.agent('no-such-state'), false);
});

test('系统联动：拔电后低电量瘫倒；插上电源精神起来；CPU 持续过高喊热', () => {
  const p = make(); p.core.start(); p.finish();
  p.advance(1000); p.core.tick({ onBattery: true, battery: 0.15, hour: 12 });
  assert.strictEqual(p.last('play').clip, '瘫倒'); assert.strictEqual(p.last('bubble').text, '本喵没电了。');
  p.finish(); p.advance(1000); p.core.tick({ onBattery: false, battery: 0.16, hour: 12 });
  assert.strictEqual(p.last('play').clip, '想到了'); p.finish();
  p.advance(1000); p.core.tick({ cpu: 0.95, hour: 12 }); p.advance(31000); p.core.tick({ cpu: 0.95, hour: 12 });
  assert.strictEqual(p.last('play').clip, '好热');
});

test('自主活动：到时间自己找事做；贴边偷看会先贴边、播完离开', () => {
  const p = make({ random: () => 0.999 }); p.core.start(); p.finish();
  p.advance(60000); p.core.tick({ hour: 12 });
  const names = p.log.map(e => e.type);
  assert.strictEqual(p.last('dock').edge, 'top'); assert.strictEqual(p.last('play').clip, '倒挂-上');
  p.finish();
  assert.ok(names.indexOf('dock') >= 0 && p.log.map(e => e.type).lastIndexOf('undock') > names.lastIndexOf('dock'));
  assert.strictEqual(p.last('play').clip, '待机-呼吸');
});

test('长时间不理它：朝鼠标走过去，走到后伸爪求关注', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.nextAuto = Infinity;
  p.advance(601000); p.core.tick({ hour: 12, idleSec: 3, cursor: { dx: 500, dy: 0, dist: 500, moving: false } });
  assert.deepStrictEqual([p.last('play').clip, p.last('play').loop], ['走路-右', true]);
  assert.strictEqual(p.last('travel').toCursor, true);
  p.core.arrived(); assert.strictEqual(p.last('play').clip, '求关注');
});

test('眼睛跟随：鼠标在左边晃就看左边，在上面就看上面', () => {
  const p = make(); p.core.start(); p.finish(); p.core.nextAuto = Infinity;
  p.advance(9000); p.core.tick({ hour: 12, cursor: { dx: -300, dy: 20, dist: 300, moving: true } });
  assert.strictEqual(p.last('play').clip, '注视-左');
  p.finish(); p.advance(9000); p.core.tick({ hour: 12, cursor: { dx: 20, dy: -300, dist: 300, moving: true } });
  assert.strictEqual(p.last('play').clip, '注视-上');
});

test('午夜跑酷只在深夜出现：来回跑两趟', () => {
  const p = make({ random: () => 0.999 }); p.core.start(); p.finish();
  p.core.b.autonomous.items = p.core.b.autonomous.items.filter(i => i.parkour);
  p.advance(60000); p.core.tick({ hour: 12 });
  assert.ok(!p.last('play').clip.startsWith('跑步'));                      // 白天不跑，改从普通随机动作里挑
  p.finish();
  p.core.nextAuto = 0; p.core.tick({ hour: 23 });
  assert.strictEqual(p.last('play').clip, '跑步-右'); assert.strictEqual(p.last('travel').dx, 320);
  p.core.arrived(); assert.deepStrictEqual([p.last('play').clip, p.last('travel').dx], ['跑步-左', -320]);
});

test('只有 pack.json 的宠物包也能跑：没有规则时点击用包里的点击动画', () => {
  const log = [];
  const core = new PetCore({ pack: normalizePack('x', rawPack, has), behavior: normalizeBehavior(null, has), emit: (t, p) => log.push({ t, ...p }), random: () => 0, now: () => 5 });
  core.start(); assert.strictEqual(log.at(-1).clip, '待机-呼吸');
  core.click({ region: 'head' }); assert.strictEqual(log.at(-1).clip, rawPack.click[0]);
});

test('退出：挥爪说明天见，播完才真正退出', () => {
  const p = make(); p.core.start(); p.finish();
  let quit = false; p.core.quit(() => { quit = true; });
  assert.strictEqual(p.last('play').clip, '点击-挥爪'); assert.strictEqual(quit, false);
  p.core.ended(p.core.token); assert.strictEqual(quit, true);
});

test('被拎起超过 4 秒开始挣扎；睡着时会翻身或做梦，然后接着睡', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.dragStart(); p.advance(2000); p.core.tick({}); assert.strictEqual(p.last('play').clip, '拖拽-拎起');
  p.advance(3000); p.core.tick({}); assert.deepStrictEqual([p.last('play').clip, p.last('play').loop], ['拖拽-挣扎', true]);
  p.core.dragEnd(); p.finish();
  p.core.goSleep(); p.finish(); assert.strictEqual(p.last('play').clip, '睡觉-循环');
  p.advance(100000); p.core.tick({ hour: 3 }); assert.strictEqual(p.last('play').clip, '睡觉-翻身');
  p.finish(); assert.deepStrictEqual([p.last('play').clip, p.core.sleeping], ['睡觉-循环', true]);
});

test('检查更新：只认比当前新的包；覆盖程序文件但不动 node_modules', () => {
  const os = require('node:os'); const { spawnSync } = require('node:child_process'); const up = require('../updater');
  assert.ok(up.isNewer('1.2.0', '1.1.9') && up.isNewer('2.0.0', '1.9.9') && !up.isNewer('1.1.0', '1.1.0') && !up.isNewer('1.0.9', '1.1.0'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-test-'));
  const mk = (dir, version, extra) => { fs.mkdirSync(path.join(dir, 'cat-pet'), { recursive: true }); fs.writeFileSync(path.join(dir, 'cat-pet', 'package.json'), JSON.stringify({ name: 'cat-desktop-pet', version, devDependencies: { electron: '^33.0.0' } })); fs.writeFileSync(path.join(dir, 'cat-pet', 'core.js'), extra); };
  const appDir = path.join(tmp, 'app'); mk(appDir, '1.1.0', 'old'); const installed = path.join(appDir, 'cat-pet');
  fs.mkdirSync(path.join(installed, 'node_modules')); fs.writeFileSync(path.join(installed, 'node_modules', 'keep.txt'), 'keep');
  const downloads = path.join(tmp, 'Downloads'); fs.mkdirSync(downloads);
  for (const [v, file] of [['1.0.5', '猫咪桌宠-旧.zip'], ['1.3.0', '猫咪桌宠-新.zip']]) {
    const src = path.join(tmp, 'src' + v); mk(src, v, 'code ' + v);
    assert.strictEqual(spawnSync('zip', ['-q', '-r', path.join(downloads, file), 'cat-pet'], { cwd: src }).status, 0);
  }
  fs.writeFileSync(path.join(downloads, '别的文件.zip'), 'not a zip');
  const none = up.findLocalUpdate(downloads, '1.3.0', installed);                  // 没有更新的：不动，并说明看到了什么
  assert.strictEqual(none.update, null); assert.strictEqual(none.seen.length, 2); assert.ok(none.seen.every(s => s.includes('不比当前的新')));
  const { update: found } = up.findLocalUpdate(downloads, '1.1.0', installed);
  assert.deepStrictEqual([found.version, found.source], ['1.3.0', '猫咪桌宠-新.zip']);
  const r = up.apply(found, installed);
  assert.strictEqual(up.readPackage(installed).version, '1.3.0'); assert.strictEqual(fs.readFileSync(path.join(installed, 'core.js'), 'utf8'), 'code 1.3.0');
  assert.strictEqual(fs.readFileSync(path.join(installed, 'node_modules', 'keep.txt'), 'utf8'), 'keep'); assert.strictEqual(r.needsInstall, false);
  // 浏览器把 zip 自动解压成了文件夹：也认；但不会把正在运行的程序自己当成更新
  const dl2 = path.join(tmp, 'Downloads2'); fs.mkdirSync(dl2); mk(path.join(dl2, 'cat-pet 2'), '1.4.0', 'code 1.4.0');
  fs.mkdirSync(path.join(dl2, 'cat-pet-坏的'));
  const viaFolder = up.findLocalUpdate(dl2, '1.3.0', installed);
  assert.deepStrictEqual([viaFolder.update.version, viaFolder.update.tmp], ['1.4.0', null]); assert.ok(viaFolder.seen.some(s => s.includes('里面不是桌宠程序')));
  up.apply(viaFolder.update, installed); assert.strictEqual(up.readPackage(installed).version, '1.4.0'); assert.ok(fs.existsSync(path.join(dl2, 'cat-pet 2')));
  assert.strictEqual(up.findLocalUpdate(path.dirname(installed), '0.0.1', installed).update, null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('搞笑互动：偷偷贴贴跑到鼠标旁趴下；碰瓷走过去躺倒；巡逻到右边、左边再回原位', () => {
  const only = name => { const p = make(); p.core.start(); p.finish(); p.core.b.autonomous.items = p.core.b.autonomous.items.filter(i => i.name === name); p.core.nextAuto = 0; return p; };
  let p = only('偷偷贴贴'); p.core.tick({ hour: 12, cursor: { dx: -400, dy: 0, dist: 400, moving: false } });
  assert.deepStrictEqual([p.last('play').clip, p.last('travel').toCursor], ['跑步-左', true]); p.core.arrived(); assert.strictEqual(p.last('play').clip, '母鸡蹲');
  p = only('猫猫碰瓷'); p.core.tick({ hour: 12, cursor: { dx: 400, dy: 0, dist: 400, moving: false } });
  assert.strictEqual(p.last('play').clip, '走路-右'); p.core.arrived(); assert.strictEqual(p.last('play').clip, '躺平摆烂');
  p = only('屏幕巡逻'); p.core.tick({ hour: 12 });
  const legs = [];
  for (let i = 0; i < 3; i += 1) { legs.push([p.last('play').clip, p.last('travel').to]); p.core.arrived(); }
  assert.deepStrictEqual(legs, [['走路-右', 'right'], ['走路-左', 'left'], ['走路-右', 'home']]); assert.strictEqual(p.last('play').clip, '待机-呼吸');
});

test('不想营业：偶尔说完话自己一爪拍掉气泡，然后照常做事；夜里空闲先“下班”走开再睡', () => {
  const p = make({ random: () => 0.999 }); p.core.start();
  assert.deepStrictEqual([p.last('bubble').pop, p.last('play').clip], [true, '点击-不耐烦']);
  p.core.ended(p.core.token); assert.strictEqual(p.last('play').clip, '跑步-左');
  const q = make(); q.core.start(); q.finish();
  q.advance(1000); q.core.tick({ idleSec: 400, hour: 23 });
  assert.deepStrictEqual([q.last('play').clip, q.last('bubble').text], ['下班-走开', '下班了。']);
  q.core.ended(q.core.token); assert.strictEqual(q.last('play').clip, '睡觉-开始');
  const d = make(); d.core.start(); d.finish(); d.core.goSleep(); d.finish(); d.core.b.sleep.turn = ['睡觉-做梦'];
  d.advance(100000); d.core.tick({ hour: 3 }); assert.deepStrictEqual([d.last('play').clip, d.last('bubble').text], ['睡觉-做梦', '🐟']);
});

test('联网更新：没有新版就什么都不返回；有新版先只拿到版本号和说明，同意后才下载安装', async () => {
  const os = require('node:os'); const http = require('node:http'); const { spawnSync } = require('node:child_process'); const up = require('../updater');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-net-'));
  const mk = (dir, version) => { fs.mkdirSync(path.join(dir, 'cat-pet'), { recursive: true }); fs.writeFileSync(path.join(dir, 'cat-pet', 'package.json'), JSON.stringify({ name: 'cat-desktop-pet', version, devDependencies: {} })); fs.writeFileSync(path.join(dir, 'cat-pet', 'core.js'), 'code ' + version); };
  const site = path.join(tmp, 'site'); fs.mkdirSync(site); mk(path.join(tmp, 'src'), '2.0.0');
  assert.strictEqual(spawnSync('zip', ['-q', '-r', path.join(site, 'cat-pet-2.0.0.zip'), 'cat-pet'], { cwd: path.join(tmp, 'src') }).status, 0);
  fs.writeFileSync(path.join(site, 'version.json'), JSON.stringify({ version: '2.0.0', zip: 'cat-pet-2.0.0.zip', notes: '新增了纸箱' }));
  let zipHits = 0;
  const srv = http.createServer((req, res) => { const f = path.join(site, req.url.split('?')[0]); if (f.endsWith('.zip')) zipHits += 1; if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200); res.end(fs.readFileSync(f)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.strictEqual(await up.checkRemote('', '1.0.0'), null);                       // 没配置网址
    assert.strictEqual(await up.checkRemote('ftp://example.com', '1.0.0'), null);        // 只认 https
    assert.strictEqual(await up.checkRemote(base, '2.0.0'), null);                     // 已经是最新
    const found = await up.checkRemote(base, '1.2.2');
    assert.deepStrictEqual([found.version, found.notes, zipHits], ['2.0.0', '新增了纸箱', 0]);   // 这时还没下载安装包
    const app = path.join(tmp, 'app'); mk(app, '1.2.2');
    const dl = await up.downloadRemote(found); up.apply(dl, path.join(app, 'cat-pet'));
    assert.deepStrictEqual([up.readPackage(path.join(app, 'cat-pet')).version, zipHits], ['2.0.0', 1]);
    await assert.rejects(up.checkRemote(base + '/nope', '1.0.0'), /404/);
  } finally { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('台词：没填称呼时不会说出带称呼的那几句，填了以后会把称呼填进去', () => {
  const a = make();
  for (let i = 0; i < 40; i += 1) assert.ok(!/[{}]/.test(a.core.line(['{owner}，早。', '早。'])));
  assert.strictEqual(a.core.line(['{owner}，早。']), '', '只有带称呼的台词可选时，宁可不说');
  const b = make({ vars: { owner: '老板', name: '阿嘎' } });
  assert.strictEqual(b.core.line(['{owner}，我是{name}。']), '老板，我是阿嘎。');
});
test('开机招呼按时间段说', () => {
  const morning = make({ hour: 7 }); morning.core.start();
  assert.ok(['早。', '这么早？'].includes(morning.last('bubble').text), morning.last('bubble').text);
  const night = make({ hour: 23, vars: { owner: '老板' }, random: () => 0.5 }); night.core.start();
  assert.strictEqual(night.last('bubble').text, '老板，该睡了。');
});
test('离开一阵它会睡着，回来时醒过来打招呼', () => {
  const p = make({ hour: 15 }); p.core.start(); p.finish();
  p.core.tick({ hour: 15, idleSec: 400 }); p.finish();
  assert.ok(p.core.sleeping);
  p.core.tick({ hour: 15, idleSec: 0 });
  assert.ok(!p.core.sleeping);
  assert.ok(['回来了？', '去哪了？', '等你半天了。'].includes(p.last('bubble').text), p.last('bubble').text);
  p.finish(); assert.strictEqual(p.last('play').clip, '待机-呼吸');
});
test('被甩出去落地和轻轻放下，反应不一样', () => {
  const a = make(); a.core.start(); a.finish();
  a.core.dragStart(); a.core.dragEnd();
  assert.strictEqual(a.last('play').clip, '松开-落地');
  const b = make(); b.core.start(); b.finish();
  const mood = b.core.stats.mood;
  b.core.dragStart(); b.core.dragEnd({ thrown: true });
  assert.strictEqual(b.last('play').clip, '点击-吓一跳');
  assert.strictEqual(b.last('bubble').text, '干嘛！');
  assert.ok(b.core.stats.mood < mood, '被甩会不高兴');
});

// ---------------------------------------------------------------- 看场合
const work = (p, seconds, extra = {}) => { for (let i = 0; i < seconds; i += 1) { p.advance(1000); p.core.tick({ hour: 14, idleSec: 0, ...extra }); p.finish(); } };   // 你连着用了这么多秒电脑
const rest = (p, seconds) => { for (let i = 1; i <= seconds; i += 1) { p.advance(1000); p.core.tick({ hour: 14, idleSec: i }); p.finish(); } };                         // 你停手了这么多秒
test('看场合：你连着用电脑 20 秒以后它就不再自己闹腾', () => {
  const p = make({ random: () => 0.5 }); p.core.start(); p.finish();
  const plays = () => p.log.filter(e => e.type === 'play' && e.clip !== '待机-呼吸').length;
  work(p, 19); assert.ok(!p.core.focused, '19 秒还不算忙');
  work(p, 3); assert.ok(p.core.focused, '过了 20 秒算忙');
  const n = plays(), bubbles = p.log.filter(e => e.type === 'bubble').length, mark = p.log.length;      // 从这里开始才是“忙的时候”
  work(p, 60); assert.strictEqual(plays(), n, '忙的头一分钟里一个动作都不做');
  work(p, 150); p.finish();
  const done = p.log.filter(e => e.type === 'play' && e.clip !== '待机-呼吸').slice(n).map(e => e.clip);
  assert.ok(done.length >= 1 && done.length <= 3, `忙的时候隔很久才动一下，实际 ${done.length} 次`);
  const quiet = new Set(rawBeh.autonomous.items.filter(i => i.quiet).flatMap(i => i.clips));
  assert.ok(done.every(c => quiet.has(c)), `忙的时候只做安静的小动作，实际 ${done}`);
  assert.strictEqual(p.log.filter(e => e.type === 'bubble').length, bubbles, '忙的时候不说话');
  assert.ok(!p.log.slice(mark).some(e => e.type === 'travel' || e.type === 'dock'), '忙的时候不乱跑、不贴边');
});
test('看场合：你一停手，它几秒内就活跃起来', () => {
  const p = make({ random: () => 0.5 }); p.core.start(); p.finish();
  work(p, 40); assert.ok(p.core.focused);
  const n = p.log.filter(e => e.type === 'play').length;
  rest(p, 8);
  assert.ok(!p.core.focused);
  assert.ok(p.log.filter(e => e.type === 'play').length > n, '停手 8 秒内应当已经动起来了');
});
test('看场合：鼠标就在它身边不算忙，照常陪你玩', () => {
  const p = make({ random: () => 0.5 }); p.core.start(); p.finish();
  work(p, 40, { cursor: { dx: 60, dy: 0, dist: 60, moving: true } });
  assert.ok(!p.core.focused);
});
test('看场合：忙了十分钟以上再停手，它会过来说一句', () => {
  const p = make({ random: () => 0.5, vars: { owner: '老板' } }); p.core.start(); p.finish();
  p.core.b.system.longUse = null;
  for (let i = 0; i < 660; i += 1) { p.advance(1000); p.core.tick({ hour: 14, idleSec: 0 }); p.finish(); }
  rest(p, 5);
  assert.ok(['歇会儿？', '老板，歇会儿。', '忙完了？', '终于停了。'].includes(p.last('bubble').text), p.last('bubble') && p.last('bubble').text);
});
test('看场合：你在忙的时候它不会走到鼠标旁边求关注，等你停手才来', () => {
  const p = make(); p.core.start(); p.finish();
  p.core.nextAuto = Infinity; p.advance(601000);
  const far = { dx: 500, dy: 0, dist: 500, moving: false };
  const mark = p.log.length;                     // 开机时它是跑进来的，那次走动不算
  work(p, 40, { cursor: far }); p.core.nextAuto = Infinity;
  assert.ok(!p.log.slice(mark).some(e => e.type === 'travel'), '你在打字，它不过来');
  p.advance(1000); p.core.tick({ hour: 14, idleSec: 5, cursor: far }); p.core.nextAuto = Infinity;
  p.advance(1000); p.core.tick({ hour: 14, idleSec: 6, cursor: far });
  assert.ok(p.log.slice(mark).some(e => e.type === 'travel' && e.toCursor), '停手以后才朝鼠标走过来');
});
test('看场合：关掉这个开关就和以前一样', () => {
  const p = make({ random: () => 0.5 }); p.core.start(); p.finish(); p.core.polite = false;
  work(p, 60); assert.ok(!p.core.focused);
  assert.ok(p.log.filter(e => e.type === 'play' && e.clip !== '待机-呼吸').length >= 2);
});

// ---------------------------------------------------------------- 碎碎念
test('碎碎念：闲着的时候到点会想说话；你在忙、它在睡的时候不说', () => {
  const a = make({ chatty: true }); a.core.start(); a.finish();
  for (let i = 1; i <= 80; i += 1) { a.advance(1000); a.core.tick({ hour: 15, idleSec: 10 }); a.finish(); }
  assert.strictEqual(a.log.filter(e => e.type === 'mutter').length, 1, '开机一分多钟后说第一句');
  const b = make({ chatty: true }); b.core.start(); b.finish();
  for (let i = 1; i <= 600; i += 1) { b.advance(1000); b.core.tick({ hour: 15, idleSec: 0 }); b.finish(); }
  assert.strictEqual(b.log.filter(e => e.type === 'mutter').length <= 1, true, '你一直在忙：最多只有变忙之前那一句');
  const c = make({ chatty: true }); c.core.start(); c.finish(); c.core.goSleep(false); c.finish();
  for (let i = 1; i <= 600; i += 1) { c.advance(1000); c.core.tick({ hour: 15, idleSec: 10 }); }
  assert.strictEqual(c.log.filter(e => e.type === 'mutter').length, 0, '睡着了不说');
});
test('碎碎念：内置台词会看时间和星期，带表情和对应的动作，短时间内不重复', () => {
  const p = make({ vars: { owner: '老板' } }); p.core.start(); p.finish();
  const seen = [];
  for (let i = 0; i < 12; i += 1) {
    p.core.random = () => (i * 0.083 + 0.01) % 1;
    assert.ok(p.core.mutterOffline({ hour: 23, day: 1 }));
    const bub = p.last('bubble'); seen.push(bub.text);
    assert.ok(rawBeh.stickers[bub.sticker], `表情应当在清单里：${bub.sticker}`);
    assert.strictEqual(p.last('play').clip, rawBeh.stickers[bub.sticker].clip);
    assert.ok(!/[{}]/.test(bub.text));
    p.finish();
  }
  assert.strictEqual(new Set(seen).size, seen.length, `12 句里不应当有重复：${seen}`);
  const ok = rawBeh.mutter.lines.filter(l => (!l.hours || (l.hours[0] <= l.hours[1] ? 23 >= l.hours[0] && 23 < l.hours[1] : 23 >= l.hours[0] || 23 < l.hours[1])) && (!l.days || l.days.includes(1))).map(l => l.text.replace('{owner}', '老板'));
  assert.ok(seen.every(t => ok.includes(t)), '说的都应当是周一深夜能说的');
});
test('碎碎念：没填称呼时不说带称呼的；不认识的表情就不配图', () => {
  const p = make(); p.core.start(); p.finish();
  for (let i = 0; i < 30; i += 1) { p.core.random = () => i / 30; p.core.mutterOffline({ hour: 8, day: 2 }); assert.ok(!/[{}]/.test(p.last('bubble').text)); p.finish(); }
  assert.ok(p.core.speak({ text: '  “随便说一句”\n', sticker: '没有这个表情' }));
  assert.deepStrictEqual([p.last('bubble').text, p.last('bubble').sticker], ['随便说一句', null]);
  assert.strictEqual(p.core.speak({ text: '   ' }), false);
});
