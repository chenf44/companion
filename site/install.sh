#!/bin/bash
# 猫咪桌宠 一行安装（Mac / Linux）：curl -fsSL https://cat-desktop-pet.vercel.app/install.sh | bash
set -e
BASE="${CAT_PET_BASE:-https://cat-desktop-pet.vercel.app}"
DIR="$HOME/cat-pet"
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
NODE_DIST="${CAT_PET_NODE_DIST:-https://nodejs.org/dist/latest-v24.x}"
for tool in curl unzip tar; do command -v "$tool" >/dev/null 2>&1 || { say "缺少 $tool，请先安装它。"; exit 1; }; done
no_node() { ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; }
# 电脑上没有 Node.js：用桌宠文件夹里自带的那份；还没有就从 nodejs.org 下载官方版放进去（不需要密码，不改动系统）
if no_node && [ -x "$DIR/.node/bin/node" ]; then export PATH="$DIR/.node/bin:$PATH"; fi
if no_node; then
  say "电脑上没有 Node.js，下载一份放在桌宠自己的文件夹里（不需要密码，不影响别的程序）……"
  case "$(uname -s)" in Darwin) OS=darwin ;; Linux) OS=linux ;; *) OS= ;; esac
  case "$(uname -m)" in arm64|aarch64) ARCH=arm64 ;; x86_64|amd64) ARCH=x64 ;; *) ARCH= ;; esac
  manual() { say "$1"; echo "请到 https://nodejs.org 下载安装 LTS 版，装完重新打开终端，再执行一次这行命令。"; exit 1; }
  [ -n "$OS" ] && [ -n "$ARCH" ] || manual "这台电脑的系统类型没法自动准备 Node.js。"
  SUMS="$(curl -fsSL "$NODE_DIST/SHASUMS256.txt")" || manual "连不上 nodejs.org，没法自动准备 Node.js。"
  LINE="$(printf '%s\n' "$SUMS" | awk -v os="$OS" -v arch="$ARCH" '$2 ~ ("^node-v[0-9.]+-" os "-" arch "[.]tar[.]gz$") { print; exit }')"
  WANT="${LINE%% *}"; FILE="${LINE##* }"
  [ -n "$FILE" ] || manual "在 nodejs.org 上没找到适合这台电脑的 Node.js。"
  NT="$(mktemp -d)"
  curl -fSL --progress-bar "$NODE_DIST/$FILE" -o "$NT/node.tar.gz" || { rm -rf "$NT"; manual "Node.js 没下载下来。"; }
  if command -v shasum >/dev/null 2>&1; then GOT="$(shasum -a 256 "$NT/node.tar.gz")"; else GOT="$(sha256sum "$NT/node.tar.gz")"; fi
  GOT="${GOT%% *}"
  if [ "$GOT" != "$WANT" ]; then rm -rf "$NT"; manual "下载到的 Node.js 和官方公布的校验值对不上，已停止。"; fi
  rm -rf "$DIR/.node"; mkdir -p "$DIR/.node"
  tar -xzf "$NT/node.tar.gz" -C "$DIR/.node" --strip-components=1
  rm -rf "$NT"
  export PATH="$DIR/.node/bin:$PATH"
  no_node && manual "自动准备的 Node.js 用不了。"
  echo "已准备好 Node.js $(node -v)。"
fi
say "1/3 下载猫咪桌宠……"
ZIP="$(curl -fsSL "$BASE/version.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).zip))')"
TMP="$(mktemp -d)"
curl -fSL --progress-bar "$BASE/$ZIP" -o "$TMP/cat-pet.zip"
unzip -q -o "$TMP/cat-pet.zip" -d "$TMP"
mkdir -p "$DIR"
cp -R "$TMP/cat-pet/." "$DIR/"
rm -rf "$TMP"
say "2/3 安装运行环境（第一次要一两分钟）……"
# --include=dev：Electron 登记在 devDependencies 里，有些电脑设了 NODE_ENV=production 或 omit=dev，不加这个参数 npm 会把它整个跳过
cd "$DIR" && npm install --include=dev --no-audit --no-fund --loglevel=error
if [ "$(uname)" = "Darwin" ]; then APP="$DIR/node_modules/electron/dist/Electron.app"; else APP="$DIR/node_modules/electron/dist/electron"; fi
# npm 12 起默认不再执行依赖包自带的安装脚本，而 Electron 的程序本体正是靠它自己的安装脚本下载的：这里直接运行那个脚本
if [ ! -e "$APP" ] && [ -f "$DIR/node_modules/electron/install.js" ]; then
  echo "下载 Electron 程序本体（约 100 MB）……"
  ELOG="$(mktemp)"
  for n in 1 2 3; do
    node "$DIR/node_modules/electron/install.js" >"$ELOG" 2>&1 && [ -e "$APP" ] && break
    [ "$n" = 3 ] || { echo "  没下载下来，再试一次（第 $((n + 1)) 次）……"; sleep 3; }
  done
fi
if [ ! -e "$APP" ]; then
  say "没装完整：缺少 Electron 程序本体。"
  echo "多半是网络中断，请再执行一次这行命令；还是不行的话，把上面的全部输出（包括下面这几行）发给给你这行命令的人。"
  echo "  node $(node -v 2>&1) | npm $(npm -v 2>&1) | $(uname -sm)"
  echo "  NODE_ENV=${NODE_ENV:-未设置} | npm omit=$(npm config get omit 2>&1) | ignore-scripts=$(npm config get ignore-scripts 2>&1)"
  if [ -d "$DIR/node_modules/electron" ]; then echo "  electron 包：已安装，程序本体没下载下来"; else echo "  electron 包：npm 没有安装它"; fi
  if [ -n "${ELOG:-}" ] && [ -s "$ELOG" ]; then echo "  下载时的报错："; { grep -i -m 4 -E 'error|ECONN|ETIMEDOUT|ENOTFOUND|status' "$ELOG" || tail -n 4 "$ELOG"; } | cut -c1-200 | sed 's/^/    /'; fi
  exit 1
fi
say "3/3 创建启动图标……"
if [ "$(uname)" = "Darwin" ]; then
  LAUNCH="$HOME/Desktop/猫咪桌宠.command"
  # 用 open 启动：进程交给系统管，不挂在终端窗口上，所以启动后终端可以直接关
  printf '#!/bin/bash\nopen -n "%s" --args "%s"\n' "$APP" "$DIR" > "$LAUNCH"
  chmod +x "$LAUNCH"
  echo "桌面上多了一个「猫咪桌宠」，以后双击它就能打开。"
else
  LAUNCH="$DIR/start.sh"
  printf '#!/bin/bash\nnohup "%s" "%s" >/dev/null 2>&1 &\n' "$APP" "$DIR" > "$LAUNCH"
  chmod +x "$LAUNCH"
  echo "以后运行 $LAUNCH 就能打开。"
fi
if [ -z "$CAT_PET_NO_START" ]; then
  if [ "$(uname)" = "Darwin" ]; then open -n "$APP" --args "$DIR"; else nohup "$APP" "$DIR" >/dev/null 2>&1 & fi
  say "装好了，猫已经出来了。"
else
  say "装好了。"
fi
echo "有新版本时它会自己问你要不要更新；退出：右键猫 → 退出。"
