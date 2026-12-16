'use strict';
// 用法：npm run smoke。Linux 上没有显示器时自动套一层虚拟屏幕。
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const root = path.join(__dirname, '..');
const electron = require('electron');
const headless = process.platform === 'linux' && !process.env.DISPLAY;
const args = [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
const cmd = headless ? 'xvfb-run' : electron;
const full = headless ? ['-a', '-s', '-screen 0 1280x800x24', electron, ...args] : args;
const r = spawnSync(cmd, full, { cwd: root, env: { ...process.env, PET_SMOKE: '1' }, stdio: ['ignore', 'inherit', 'inherit'], timeout: 200000 });
const file = path.join(root, 'smoke-output', 'result.json');
console.log(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '没有生成结果文件');
process.exit(r.status === 0 ? 0 : 1);
