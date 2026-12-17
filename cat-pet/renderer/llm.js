'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const base = $('base'), model = $('model'), key = $('key'), persona = $('persona'), status = $('status');
  const v = await window.llm.get();
  base.value = v.baseUrl || ''; model.value = v.model || ''; persona.value = v.persona || ''; persona.placeholder = v.defaultPersona || '';
  let clearKey = false;
  const keyNote = () => {
    key.placeholder = v.hasKey && !clearKey ? '已经存过了，留空就继续用原来的' : '';
    $('keynote').textContent = clearKey ? '保存后会把存着的 key 删掉。' : (v.canEncrypt ? 'Key 加密后只存在这台电脑上。' : '这台电脑没法加密保存，key 只在这次运行期间有效，重开要再填一次。');
    $('forget').hidden = !v.hasKey || clearKey;
  };
  keyNote();
  const form = () => ({ baseUrl: base.value, model: model.value, key: key.value, persona: persona.value, clearKey });
  const say = (text, cls = '') => { status.textContent = text; status.className = cls; };
  $('forget').addEventListener('click', () => { clearKey = true; key.value = ''; keyNote(); });
  $('test').addEventListener('click', async () => {
    $('test').disabled = true; say('正在问它……');
    const r = await window.llm.test(form());
    say(r.ok ? `它说：${r.text}${r.sticker ? `（表情：${r.sticker}）` : ''}` : `没成功：${r.error}`, r.ok ? 'good' : 'bad');
    $('test').disabled = false;
  });
  $('f').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await window.llm.save(form());
    if (!r.ok) say(`没保存：${r.error}`, 'bad');
  });
  $('cancel').addEventListener('click', () => window.close());
  window.addEventListener('keydown', e => { if (e.key === 'Escape') window.close(); });
})();
