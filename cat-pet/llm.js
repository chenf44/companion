'use strict';
// 接大模型的部分：拼提示词、发请求、把回答收拾成“一句话 + 一张表情”。
// 只认 OpenAI 兼容的 /chat/completions 接口。key 只在发请求时用一下，不写日志、不出现在报错里。

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
function period(h) { return h < 5 ? '深夜' : h < 9 ? '早上' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : h < 22 ? '晚上' : '深夜'; }
function timeLine(now) {
  const d = now.getDay(), h = now.getHours();
  return `现在是 ${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日，${WEEK[d]}（${d === 0 || d === 6 ? '周末' : '工作日'}），${period(h)} ${h} 点 ${String(now.getMinutes()).padStart(2, '0')} 分。`;
}
// 只允许 https，或者本机地址（本地模型、测试用）
function okBase(url) { return /^https:\/\/[^\s]+$/i.test(url || '') || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[^\s]*)?$/i.test(url || ''); }

function buildMessages({ persona, name, owner, now = new Date(), stickers = {}, recent = [] }) {
  const list = Object.entries(stickers).map(([k, v]) => `${k}：${v.desc || ''}`).join('\n');
  const system = [
    persona || '你是主人桌面上的一只猫。',
    name ? `你的名字是「${name}」。` : '',
    owner ? `你叫主人「${owner}」。` : '你不知道主人叫什么，说话时不要称呼对方。',
    timeLine(now),
    '你住在主人的电脑屏幕角落里，主人正在用电脑。',
  ].filter(Boolean).join('\n');
  const user = [
    '现在随口说一句话，像自言自语，或者对主人吐槽、提醒、撒个娇。',
    '要求：只说一句，不超过 22 个字；不解释，不加引号；可以和现在的时间、星期有关，也可以无关。',
    recent.length ? `不要和最近说过的这些重复或太像：${recent.slice(-8).join(' / ')}` : '',
    list ? `再从下面的表情里挑一个最配这句话的（只能用冒号前面的名字）：\n${list}` : '',
    '只输出一行 JSON，不要别的内容：{"text":"你说的话","sticker":"表情名"}',
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// 模型的回答不一定守规矩：先找 JSON，找不到就把整段当成那句话
function parseReply(content, stickers = {}) {
  const raw = String(content || '').trim();
  if (!raw) return null;
  let text = '', sticker = null;
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) { try { const o = JSON.parse(m[0]); text = typeof o.text === 'string' ? o.text : ''; sticker = typeof o.sticker === 'string' ? o.sticker.trim() : null; } catch { /* 不是合法 JSON，走下面的兜底 */ } }
  if (!text && !m) text = raw.split('\n')[0];
  text = text.replace(/[\r\n\t]+/g, ' ').replace(/^["“”'「『\s]+|["“”'」』\s]+$/g, '');
  if (!text || text.length > 60) return null;
  return { text, sticker: sticker && Object.prototype.hasOwnProperty.call(stickers, sticker) ? sticker : null };
}

async function ask({ baseUrl, model, key, messages, fetchImpl = fetch, timeoutMs = 15000 }) {
  if (!okBase(baseUrl)) throw new Error('接口地址要以 https:// 开头（本机地址可以用 http://127.0.0.1）');
  if (!model) throw new Error('没有填模型名');
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model, messages, temperature: 1, max_tokens: 200 }),
    });
    if (!res.ok) {
      let detail = ''; try { detail = (await res.text()).slice(0, 160); } catch { /* 读不到就算了 */ }
      throw new Error(`接口返回 ${res.status}${res.status === 401 || res.status === 403 ? '（key 不对，或者没有权限）' : res.status === 404 ? '（地址或模型名不对）' : res.status === 429 ? '（太频繁，或者额度用完了）' : ''}${detail ? `：${detail}` : ''}`);
    }
    const data = await res.json(), content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('接口有回应，但里面没有内容');
    return content;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`等了 ${Math.round(timeoutMs / 1000)} 秒没有回应`);
    throw e;
  } finally { clearTimeout(timer); }
}

module.exports = { buildMessages, parseReply, ask, okBase, timeLine };
