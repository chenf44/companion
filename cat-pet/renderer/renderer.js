'use strict';
// 画面这一层：播放透明视频、判断鼠标有没有点在猫身上、识别点击/双击/抚摸/拖动、显示气泡。
(async () => {
  const pet = window.pet;
  const cfg = await pet.init();
  const videos = [document.getElementById('va'), document.getElementById('vb')];
  const bubble = document.getElementById('bubble'), bubbleText = document.getElementById('bubble-text');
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

  // ---------------------------------------------------------------- 气泡
  let bubbleTimer = null;
  pet.on('bubble', ({ text, pop }) => {
    clearTimeout(bubbleTimer);
    bubbleText.textContent = text; bubble.hidden = false; bubble.classList.remove('pop');
    requestAnimationFrame(() => bubble.classList.add('show'));
    bubbleTimer = setTimeout(() => {
      bubble.classList.remove('show'); if (pop) bubble.classList.add('pop');
      bubbleTimer = setTimeout(() => { bubble.hidden = true; }, 220);
    }, pop ? 1500 : 3200);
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
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { dragging = true; clearTimeout(headTimer); headTimer = null; pet.drag('start'); }
      return;
    }
    const on = alphaAt(e.clientX, e.clientY) > 40;
    setOver(on);
    if (!on) { rub = null; return; }
    // 在同一个部位上来回蹭满 0.8 秒、移动够 60 像素（按原始尺寸算）才算抚摸
    const region = regionAt(e.clientX, e.clientY), now = performance.now();
    if (!rub || rub.region !== region || now - rub.last > 400) rub = { region, since: now, dist: 0, x: e.clientX, y: e.clientY, last: now };
    rub.dist += Math.hypot(e.clientX - rub.x, e.clientY - rub.y) / cfg.scale; rub.x = e.clientX; rub.y = e.clientY; rub.last = now;
    if (region !== 'body' && now - rub.since > 800 && rub.dist > 60) { pet.stroke({ region }); rub = null; }
  });
  window.addEventListener('mouseleave', () => { if (!down && !dragging) setOver(false); rub = null; });
  window.addEventListener('mousedown', e => {
    if (e.button !== 0 || alphaAt(e.clientX, e.clientY) <= 40) return;
    down = { x: e.clientX, y: e.clientY }; rub = null;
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
    bubble: bubble.hidden ? '' : bubbleText.textContent, video: [videos[front].videoWidth, videos[front].videoHeight] });
  pet.ready();
})();
