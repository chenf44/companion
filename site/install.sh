#!/bin/bash
# 猫咪桌宠 一行安装（Mac / Linux）：curl -fsSL https://cat-desktop-pet.vercel.app/install.sh | bash
set -e
BASE="${CAT_PET_BASE:-https://cat-desktop-pet.vercel.app}"
DIR="$HOME/cat-pet"
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  say "还没有装 Node.js。"
  echo "请先到 https://nodejs.org 下载安装 LTS 版，装完重新打开终端，再执行一次这行命令。"
  exit 1
fi
for tool in curl unzip; do command -v "$tool" >/dev/null 2>&1 || { say "缺少 $tool，请先安装它。"; exit 1; }; done
say "1/3 下载猫咪桌宠……"
ZIP="$(curl -fsSL "$BASE/version.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).zip))')"
TMP="$(mktemp -d)"
curl -fSL --progress-bar "$BASE/$ZIP" -o "$TMP/cat-pet.zip"
unzip -q -o "$TMP/cat-pet.zip" -d "$TMP"
mkdir -p "$DIR"
cp -R "$TMP/cat-pet/." "$DIR/"
rm -rf "$TMP"
say "2/3 安装运行环境（第一次要一两分钟）……"
cd "$DIR" && npm install --no-audit --no-fund --loglevel=error
say "3/3 创建启动图标……"
if [ "$(uname)" = "Darwin" ]; then
  LAUNCH="$HOME/Desktop/猫咪桌宠.command"
  # 用 open 启动：进程交给系统管，不挂在终端窗口上，所以启动后终端可以直接关
  printf '#!/bin/bash\nopen -n "%s/node_modules/electron/dist/Electron.app" --args "%s"\n' "$DIR" "$DIR" > "$LAUNCH"
  chmod +x "$LAUNCH"
  echo "桌面上多了一个「猫咪桌宠」，以后双击它就能打开。"
else
  LAUNCH="$DIR/start.sh"
  printf '#!/bin/bash\ncd "%s" && nohup ./node_modules/.bin/electron . >/dev/null 2>&1 &\n' "$DIR" > "$LAUNCH"
  chmod +x "$LAUNCH"
  echo "以后运行 $LAUNCH 就能打开。"
fi
if [ -z "$CAT_PET_NO_START" ]; then
  if [ "$(uname)" = "Darwin" ]; then open -n "$DIR/node_modules/electron/dist/Electron.app" --args "$DIR"; else nohup ./node_modules/.bin/electron . >/dev/null 2>&1 & fi
  say "装好了，猫已经出来了。"
else
  say "装好了。"
fi
echo "有新版本时它会自己问你要不要更新；退出：右键猫 → 退出。"
