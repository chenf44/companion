'use strict';
// 画面这一层：播放透明视频、判断鼠标有没有点在猫身上、识别点击/双击/抚摸/拖动、显示气泡。
(async () => {
  const pet = window.pet;
  const cfg = await pet.init();
  const videos = [document.getElementById('va'), document.getElementById('vb')];
  const bubble = document.getElementById('bubble'), bubbleText = document.getElementById('bubble-text'), bubbleImg = document.getElementById('bubble-img');
  let front = 0, seq = 0, current = null;
  const urls = new Map();

  // ---------------------------------------------------------------- 播放：下一段的第一帧出来以后才切换，所以不会闪
  async function urlOf(name) {
    if (!urls.has(name)) {
      const buf = await pet.clip(name);
      urls.set(name, buf ? URL.createObjectURL(new Blob([buf], { type: 'video/webm' })) : null);
    }
    return urls.get(name);
  }
  async function play({ clip, loop, token }) {
    const my = ++seq;
    const url = await urlOf(clip);
    if (my !== seq) return;
    if (!url) { if (!loop) pet.ended(token); return; }
    const v = videos[1 - front];
    v.onended = null; v.loop = !!loop; v.src = url;
    try { await v.play(); } catch { if (my === seq && !loop) pet.ended(token); return; }
    await new Promise(r => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(() => r()) : setTimeout(r, 40)));
    if (my !== seq) { v.pause(); return; }
    const old = videos[front];
    v.classList.add('front'); old.classList.remove('front'); old.onended = null; old.pause();
    front = 1 - front; current = { clip, loop, token };
    v.onended = () => { if (current && current.token === token) pet.ended(token); };
    if (v.ended) v.onended();
  }
  pet.on('play', play);

  // ---------------------------------------------------------------- 手感：压扁回弹、飞行倾斜
  const squashEl = document.getElementById('squash'), tiltEl = document.getElementById('tilt');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fxCount = { click: 0, grab: 0, impact: 0, land: 0, tilt: 0, purr: 0 };
  function squash(amount = 1, side = 'floor') {      // amount 0..1：压得多狠；side：从哪边被压（落地是上下压，撞墙是左右压）
    if (calm) return;
    const a = 0.05 + 0.13 * Math.min(1, amount), wide = `scale(${1 + a}, ${1 - a * 1.15})`, tall = `scale(${1 - a * 0.55}, ${1 + a * 0.6})`;
    const first = side === 'left' || side === 'right' ? `scale(${1 - a * 1.1}, ${1 + a})` : wide, second = side === 'left' || side === 'right' ? `scale(${1 + a * 0.5}, ${1 - a * 0.45})` : tall;
    squashEl.animate([{ transform: 'scale(1, 1)' }, { transform: first, offset: 0.22 }, { transform: second, offset: 0.52 }, { transform: 'scale(1.012, 0.988)', offset: 0.78 }, { transform: 'scale(1, 1)' }],
      { duration: 300 + 160 * Math.min(1, amount), easing: 'cubic-bezier(0.25, 0.9, 0.35, 1)' });
  }

  // ---------------------------------------------------------------- 声音：全部是程序现场合成的，没有音频文件
  let soundOn = cfg.sound !== false, actx = null;
  function audio() {
    if (!soundOn) return null;
    try { actx = actx || new AudioContext(); if (actx.state === 'suspended') actx.resume(); return actx; } catch { return null; }
  }
  function blip(f0, f1, dur, vol, type = 'sine') {
    const a = audio(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function hiss(dur, vol, cutoff, lfoHz = 0) {       // 一段滤过的噪声；lfoHz > 0 时音量按这个频率一颤一颤，就是呼噜声
    const a = audio(); if (!a) return;
    const n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i += 1) d[i] = Math.random() * 2 - 1;
    const src = a.createBufferSource(), lp = a.createBiquadFilter(), g = a.createGain(), t = a.currentTime;
    src.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = cutoff;
    const edge = Math.min(0.25, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + edge); g.gain.setValueAtTime(vol, t + dur - edge); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = src.connect(lp).connect(g);
    if (lfoHz) {
      const trem = a.createGain(), lfo = a.createOscillator(), depth = a.createGain();
      trem.gain.value = 0.55; lfo.type = 'sawtooth'; lfo.frequency.value = lfoHz; depth.gain.value = 0.45;
      lfo.connect(depth).connect(trem.gain); lfo.start(t); lfo.stop(t + dur); out = out.connect(trem);
    }
    out.connect(a.destination); src.start(t); src.stop(t + dur);
  }
  const sfx = {
    click() { blip(640, 400, 0.09, 0.14, 'triangle'); },
    grab() { blip(320, 520, 0.08, 0.08, 'triangle'); },
    impact(s) { blip(210, 90, 0.12, 0.12 + 0.2 * s); hiss(0.07, 0.08 + 0.1 * s, 1200); },
    land(s) { blip(150, 62, 0.16, 0.16 + 0.22 * s); hiss(0.09, 0.07 + 0.1 * s, 600); },
    purr() { hiss(2.2, 0.5, 240, 24); blip(52, 48, 2.2, 0.1); },
  };
  function fx(kind, amount = 0.5, side) { fxCount[kind] += 1; if (sfx[kind]) sfx[kind](amount); }
  pet.on('fx', ({ type, deg = 0, strength = 0.5, side }) => {
    if (type === 'tilt') { fxCount.tilt += 1; if (!calm) tiltEl.style.transform = deg ? `rotate(${deg}deg)` : ''; return; }
    if (type === 'impact' || type === 'land') { squash(0.35 + 0.65 * strength, side); fx(type, strength); }
  });
  pet.on('config', c => { if (typeof c.sound === 'boolean') soundOn = c.sound; });

  // ---------------------------------------------------------------- 气泡
  let bubbleTimer = null;
  const stickerUrls = new Map(); let bubbleSeq = 0, shownSticker = '';
  async function stickerUrl(name) {
    if (!stickerUrls.has(name)) { const buf = await pet.sticker(name); stickerUrls.set(name, buf ? URL.createObjectURL(new Blob([buf], { type: 'image/png' })) : null); }
    return stickerUrls.get(name);
  }
  pet.on('bubble', async ({ text, pop, sticker, side, hold }) => {
    const my = ++bubbleSeq; clearTimeout(bubbleTimer);
    const url = sticker ? await stickerUrl(sticker) : null;
    if (my !== bubbleSeq) return;
    // 有表情图：变成猫旁边的一张小卡片；没有：还是头顶那个一行字的气泡
    bubble.classList.toggle('card', !!url); bubble.classList.toggle('left', !!url && side === 'left'); bubble.classList.toggle('right', !!url && side !== 'left');
    bubbleImg.hidden = !url; if (url) bubbleImg.src = url; else bubbleImg.removeAttribute('src');
    shownSticker = url ? sticker : '';
    bubbleText.textContent = text; bubble.hidden = false; bubble.classList.remove('pop');
    requestAnimationFrame(() => bubble.classList.add('show'));
    bubbleTimer = setTimeout(() => {
      bubble.classList.remove('show'); if (pop) bubble.classList.add('pop');
      bubbleTimer = setTimeout(() => { bubble.hidden = true; }, 220);
    }, pop ? 1500 : (hold || 3200));
  });

  // ---------------------------------------------------------------- 鼠标在不在猫身上：读当前画面那个位置的透明度
  const probe = document.createElement('canvas'); probe.width = 160; probe.height = 90;
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  function alphaAt(x, y) {
    const v = videos[front];
    if (!v.videoWidth) return 0;
    const px = Math.floor(x / window.innerWidth * probe.width), py = Math.floor(y / window.innerHeight * probe.height);
    if (px < 0 || py < 0 || px >= probe.width || py >= probe.height) return 0;
    pctx.clearRect(0, 0, probe.width, probe.height);
    pctx.drawImage(v, 0, 0, probe.width, probe.height);
    return pctx.getImageData(px, py, 1, 1).data[3];
  }
  function regionAt(x, y) {
    const fx = x / window.innerWidth, fy = y / window.innerHeight;
    for (const [name, r] of Object.entries(cfg.regions)) if (fx >= r[0] && fy >= r[1] && fx <= r[2] && fy <= r[3]) return name;
    return 'body';
  }
  let over = null;
  function setOver(on) { if (on !== over) { over = on; pet.ignore(!on); document.body.style.cursor = on ? 'grab' : 'default'; } }
  setOver(false);

  // ---------------------------------------------------------------- 点击 / 双击 / 抚摸 / 拖动
  let down = null, dragging = false, headTimer = null;
  let rub = null;   // 抚摸：{ region, since, dist, x, y }
  window.addEventListener('mousemove', e => {
    if (dragging) return;
    if (down) {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { dragging = true; clearTimeout(headTimer); headTimer = null; fx('grab'); pet.drag('start'); }
      return;
    }
    const on = alphaAt(e.clientX, e.clientY) > 40;
    setOver(on);
    if (!on) { rub = null; return; }
    // 在同一个部位上来回蹭满 0.8 秒、移动够 60 像素（按原始尺寸算）才算抚摸
    const region = regionAt(e.clientX, e.clientY), now = performance.now();
    if (!rub || rub.region !== region || now - rub.last > 400) rub = { region, since: now, dist: 0, x: e.clientX, y: e.clientY, last: now };
    rub.dist += Math.hypot(e.clientX - rub.x, e.clientY - rub.y) / cfg.scale; rub.x = e.clientX; rub.y = e.clientY; rub.last = now;
    if (region !== 'body' && now - rub.since > 800 && rub.dist > 60) { pet.stroke({ region }); fx('purr'); rub = null; }
  });
  window.addEventListener('mouseleave', () => { if (!down && !dragging) setOver(false); rub = null; });
  window.addEventListener('mousedown', e => {
    if (e.button !== 0 || alphaAt(e.clientX, e.clientY) <= 40) return;
    down = { x: e.clientX, y: e.clientY }; rub = null;
    squash(0.45); fx('click');      // 按下去那一下立刻有反应：压扁回弹加一声
  });
  window.addEventListener('mouseup', e => {
    if (e.button !== 0) return;
    if (dragging) { dragging = false; down = null; pet.drag('end'); return; }
    if (!down) return;
    const region = regionAt(down.x, down.y); down = null;
    if (region !== 'head') return pet.click({ kind: 'single', region });
    // 点在头上：等一小会儿看是不是双击
    if (headTimer) { clearTimeout(headTimer); headTimer = null; pet.click({ kind: 'double', region }); } else headTimer = setTimeout(() => { headTimer = null; pet.click({ kind: 'single', region }); }, 260);
  });
  window.addEventListener('contextmenu', e => { e.preventDefault(); if (alphaAt(e.clientX, e.clientY) > 40) pet.menu(); });

  pet.on('resize', ({ scale }) => { cfg.scale = scale; });
  if (navigator.getBattery) navigator.getBattery().then(b => { const r = () => pet.battery(b.level); r(); b.addEventListener('levelchange', r); }).catch(() => {});

  // 自检用：当前在播什么、画面四角和猫身上的透明度
  window.__probe = () => ({ clip: current && current.clip, loop: current && current.loop, corner: alphaAt(3, 3), body: alphaAt(window.innerWidth / 2, window.innerHeight * 0.6),
    bubble: bubble.hidden ? '' : bubbleText.textContent, sticker: bubble.hidden ? '' : shownSticker, stickerLoaded: !bubbleImg.hidden && bubbleImg.naturalWidth > 0, card: bubble.className, fx: { ...fxCount }, tilt: tiltEl.style.transform, audio: actx ? actx.state : 'none', video: [videos[front].videoWidth, videos[front].videoHeight] });
  pet.ready();
})();
