'use strict';
// 更新。两个来源：
//   1. package.json 里 update.url 指向的网址（放 version.json 和 zip）。启动时自动查，有新版才问；没有就什么都不显示。
//   2. 「下载」文件夹里的 猫咪桌宠*.zip 或解压出来的文件夹。只在右键手动检查、且网上没有新版时才看。
// 确认后解压、覆盖程序文件（不动存档、不动 node_modules），然后重启。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const NAME = 'cat-desktop-pet';
const parse = v => String(v || '').split('.').map(n => parseInt(n, 10) || 0);
function isNewer(a, b) {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i += 1) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}
function readPackage(dir) {
  try { const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); return p.name === NAME ? p : null; } catch { return null; }
}
// zip 里可能直接是程序文件，也可能套着一层 cat-pet 文件夹
function findRoot(dir) {
  if (readPackage(dir)) return dir;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && readPackage(path.join(dir, d.name))) return path.join(dir, d.name);
  return null;
}
function extract(zip) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-pet-update-'));
  // Mac 和 Linux 用 unzip（中文文件名最稳），Windows 10 以上用自带的 tar
  const unzip = ['unzip', ['-q', '-o', zip, '-d', tmp]], tar = ['tar', ['-xf', zip, '-C', tmp]];
  const tries = process.platform === 'win32' ? [tar] : [unzip, tar];
  for (const [cmd, args] of tries) { const r = spawnSync(cmd, args, { stdio: 'ignore' }); if ((r.status === 0 || r.status === 1) && findRoot(tmp)) return tmp; }
  fs.rmSync(tmp, { recursive: true, force: true });
  return null;
}
// 「下载」里可能是 zip，也可能已经被浏览器自动解压成了文件夹（Safari 默认会这样，zip 本身被丢进废纸篓）
function localCandidates(downloads, appDir) {
  let entries = [];
  try { entries = fs.readdirSync(downloads, { withFileTypes: true }); } catch { return []; }
  const self = appDir ? fs.realpathSync(appDir) : '';
  return entries.filter(e => /^(猫咪桌宠|cat-pet)/i.test(e.name) && (e.isDirectory() || /\.zip$/i.test(e.name)))
    .map(e => ({ name: e.name, file: path.join(downloads, e.name), dir: e.isDirectory() }))
    .filter(c => !c.dir || fs.realpathSync(c.file) !== self)
    .map(c => ({ ...c, mtime: fs.statSync(c.file).mtimeMs })).sort((a, b) => b.mtime - a.mtime).slice(0, 8);
}
// 返回 { update, seen }。update 是 { version, root, tmp, source } 或 null（只认比 current 新的）；seen 记下看到了什么，找不到时好告诉用户原因。
function findLocalUpdate(downloads, current, appDir) {
  let best = null; const seen = [];
  for (const c of localCandidates(downloads, appDir)) {
    const tmp = c.dir ? null : extract(c.file);
    const root = c.dir ? findRoot(c.file) : (tmp && findRoot(tmp));
    if (!root) { seen.push(`${c.name}：${c.dir ? '里面不是桌宠程序' : '解压失败'}`); continue; }
    const v = readPackage(root).version;
    if (isNewer(v, best ? best.version : current)) {
      if (best && best.tmp) fs.rmSync(best.tmp, { recursive: true, force: true });
      best = { version: v, root, tmp, source: c.name }; seen.push(`${c.name}：版本 ${v}`);
    } else { seen.push(`${c.name}：版本 ${v}，不比当前的新`); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  return { update: best, seen };
}
// 联网检查：只读一个很小的 version.json，不下载安装包。有更新才返回 { version, notes, zipUrl, source }。
const okUrl = u => /^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(u || '');
async function checkRemote(url, current, fetchImpl = fetch) {
  if (!okUrl(url)) return null;
  const base = url.replace(/\/+$/, '');
  const res = await fetchImpl(`${base}/version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
  const info = await res.json();
  if (!info || typeof info.version !== 'string' || typeof info.zip !== 'string' || !isNewer(info.version, current)) return null;
  const zipUrl = okUrl(info.zip) ? info.zip : `${base}/${info.zip.replace(/^\/+/, '')}`;
  return { version: info.version, notes: typeof info.notes === 'string' ? info.notes.slice(0, 400) : '', zipUrl, source: base };
}
// 用户同意后才下载并解压。返回和本地更新一样的 { version, root, tmp, source }。
async function downloadRemote(found, fetchImpl = fetch) {
  const res = await fetchImpl(found.zipUrl);
  if (!res.ok) throw new Error(`下载失败：服务器返回 ${res.status}`);
  const file = path.join(os.tmpdir(), `cat-pet-${Date.now()}.zip`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const tmp = extract(file); fs.rmSync(file, { force: true });
  if (!tmp) throw new Error('下载下来的安装包解压失败');
  const root = findRoot(tmp), v = readPackage(root).version;
  if (v !== found.version) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error(`安装包的版本（${v}）和公告的（${found.version}）对不上`); }
  return { version: v, root, tmp, source: found.source };
}
// 覆盖程序文件。node_modules 不动；如果新版本换了依赖，返回 needsInstall 让界面提示。
function apply(update, appDir) {
  const before = readPackage(appDir), after = readPackage(update.root);
  for (const name of fs.readdirSync(update.root)) {
    if (name === 'node_modules' || name === 'smoke-output') continue;
    fs.cpSync(path.join(update.root, name), path.join(appDir, name), { recursive: true, force: true });
  }
  if (update.tmp) fs.rmSync(update.tmp, { recursive: true, force: true });
  return { needsInstall: JSON.stringify(before?.devDependencies || {}) !== JSON.stringify(after.devDependencies || {}) };
}
module.exports = { isNewer, readPackage, findRoot, extract, findLocalUpdate, checkRemote, downloadRemote, apply };
