'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildMessages, parseReply, ask, okBase, timeLine } = require('../llm');

const stickers = { 得意: { desc: '仰着下巴' }, 瘫倒: { desc: '趴在地上' } };
test('接口地址：只收 https，或者本机地址', () => {
  assert.ok(okBase('https://api.example.com/v1') && okBase('http://127.0.0.1:11434/v1') && okBase('http://localhost:8000'));
  assert.ok(!okBase('http://api.example.com/v1') && !okBase('ftp://x') && !okBase('') && !okBase('https://a b'));
});
test('提示词：带上人设、名字、称呼、时间、表情清单和最近说过的话', () => {
  const m = buildMessages({ persona: '你是一只臭脸猫。', name: '阿嘎', owner: '老板', now: new Date(2026, 11, 17, 22, 5), stickers, recent: ['看什么看。'] });
  assert.strictEqual(m.length, 2);
  for (const part of ['你是一只臭脸猫。', '阿嘎', '老板', '2026 年 12 月 17 日', '星期四', '工作日', '深夜 22 点 05 分']) assert.ok(m[0].content.includes(part), part);
  for (const part of ['得意：仰着下巴', '瘫倒：趴在地上', '看什么看。', '"sticker"']) assert.ok(m[1].content.includes(part), part);
  assert.ok(buildMessages({ stickers }).at(0).content.includes('不要称呼'));
  assert.ok(timeLine(new Date(2026, 11, 19, 9, 0)).includes('周末'));
});
test('回答：认 JSON，也容得下不守规矩的回答；表情不在清单里就不配', () => {
  assert.deepStrictEqual(parseReply('{"text":"该下班了吧。","sticker":"得意"}', stickers), { text: '该下班了吧。', sticker: '得意' });
  assert.deepStrictEqual(parseReply('好的：\n```json\n{"text": "“困了。”", "sticker": "不存在"}\n```', stickers), { text: '困了。', sticker: null });
  assert.deepStrictEqual(parseReply('小鱼干呢？', stickers), { text: '小鱼干呢？', sticker: null });
  assert.strictEqual(parseReply('', stickers), null);
  assert.strictEqual(parseReply('{"text":""}', stickers), null);
  assert.strictEqual(parseReply('长'.repeat(80), stickers), null);
});
test('发请求：地址、模型、key 都放对地方；成功时拿到内容', async () => {
  let seen = null;
  const content = await ask({ baseUrl: 'https://api.example.com/v1/', model: 'm1', key: 'sk-secret', messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async (url, opt) => { seen = { url, opt }; return { ok: true, json: async () => ({ choices: [{ message: { content: 'OK' } }] }) }; } });
  assert.strictEqual(content, 'OK');
  assert.strictEqual(seen.url, 'https://api.example.com/v1/chat/completions');
  assert.strictEqual(seen.opt.headers.Authorization, 'Bearer sk-secret');
  assert.strictEqual(JSON.parse(seen.opt.body).model, 'm1');
});
test('发请求：出错时说人话，而且报错里不带 key', async () => {
  const fail = status => ask({ baseUrl: 'https://api.example.com/v1', model: 'm1', key: 'sk-secret', messages: [], fetchImpl: async () => ({ ok: false, status, text: async () => 'bad' }) });
  await assert.rejects(fail(401), e => e.message.includes('401') && e.message.includes('key 不对') && !e.message.includes('sk-secret'));
  await assert.rejects(fail(429), /额度/);
  await assert.rejects(ask({ baseUrl: 'http://evil.example.com', model: 'm', messages: [], fetchImpl: async () => { throw new Error('不该发出去'); } }), /https/);
  await assert.rejects(ask({ baseUrl: 'https://a.example.com', model: 'm', messages: [], timeoutMs: 30, fetchImpl: (_u, o) => new Promise((_r, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) }), /没有回应/);
  await assert.rejects(ask({ baseUrl: 'https://a.example.com', model: 'm', messages: [], fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [] }) }) }), /没有内容/);
});
