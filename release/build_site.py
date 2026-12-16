# 生成要发布的文件：python3 release/build_site.py "<这一版的说明>"
# 版本号取自 cat-pet/package.json；生成结果在 site/，提交并推送到 main 后 Vercel 会自动发布。
import sys, json, os, shutil, subprocess
BASE = 'https://cat-desktop-pet.vercel.app'
notes = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__)); repo = os.path.dirname(here)
app = os.path.join(repo, 'cat-pet'); site = os.path.join(repo, 'site')
p = os.path.join(app, 'package.json'); k = json.load(open(p, encoding='utf8')); k['update'] = {'url': BASE}
open(p, 'w', encoding='utf8', newline='\n').write(json.dumps(k, ensure_ascii=False, indent=2) + '\n'); v = k['version']
shutil.rmtree(site, ignore_errors=True); os.makedirs(site)
zipname = f'cat-pet-{v}.zip'
subprocess.run([sys.executable, '-I', os.path.join(here, 'mkzip.py'), app, os.path.join(site, zipname)], check=True)
open(os.path.join(site, 'version.json'), 'w', encoding='utf8', newline='\n').write(json.dumps({'version': v, 'zip': zipname, 'notes': notes}, ensure_ascii=False, indent=2) + '\n')
for name in ('install.sh', 'install.ps1'):
    open(os.path.join(site, name), 'w', encoding='utf8', newline='\n').write(open(os.path.join(here, name + '.tpl'), encoding='utf8').read().replace('__BASE__', BASE))
open(os.path.join(site, 'index.html'), 'w', encoding='utf8', newline='\n').write(f'''<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>猫咪桌宠</title>
<body style="font:16px/1.7 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:40em;margin:3em auto;padding:0 1.2em;color:#2b2f3a">
<h1>猫咪桌宠 {v}</h1>
<p><b>Mac</b>：打开「终端」，粘贴下面这行。电脑上没有 Node.js 也可以，它会自己准备一份。</p><pre style="background:#f3f1ec;padding:1em;border-radius:8px;overflow:auto">curl -fsSL {BASE}/install.sh | bash</pre>
<p><b>Windows</b>：打开 PowerShell，粘贴下面这行。同样不需要先装 Node.js。</p><pre style="background:#f3f1ec;padding:1em;border-radius:8px;overflow:auto">irm {BASE}/install.ps1 | iex</pre>
<p>装好后桌面上会有一个「猫咪桌宠」图标。有新版本时它会自己问你要不要更新。</p></body></html>
''')
# 明确告诉浏览器和 PowerShell 这些文件是 UTF-8：旧版 PowerShell 不看到这个声明会把中文读成乱码
utf8 = lambda t: [{'key': 'Content-Type', 'value': t + '; charset=utf-8'}]
open(os.path.join(site, 'vercel.json'), 'w', encoding='utf8', newline='\n').write(json.dumps({'headers': [
    {'source': '/install.ps1', 'headers': utf8('text/plain')}, {'source': '/install.sh', 'headers': utf8('text/plain')},
    {'source': '/version.json', 'headers': utf8('application/json')}]}, indent=2) + '\n')
print('site:', sorted(os.listdir(site)), '| version', v, '| url', BASE)
