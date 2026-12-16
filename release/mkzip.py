# 用 Python 打包：中文文件名会带上 UTF-8 标记，Mac / Windows 自带的解压工具都能认对
import zipfile, os, sys
src, out = sys.argv[1], sys.argv[2]
skip = ('node_modules', 'smoke-output')
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for root, dirs, files in os.walk(src):
        dirs[:] = sorted(d for d in dirs if d not in skip)
        for f in sorted(files):
            if f == 'package-lock.json': continue
            full = os.path.join(root, f)
            z.write(full, os.path.relpath(full, os.path.dirname(src)), compress_type=zipfile.ZIP_STORED if f.endswith(('.webm', '.png', '.webp')) else zipfile.ZIP_DEFLATED)
z = zipfile.ZipFile(out); na = [i for i in z.infolist() if not i.filename.isascii()]
print(len(z.namelist()), 'files |', len(na), 'non-ascii names |', sum(1 for i in na if i.flag_bits & 0x800), 'flagged UTF-8 | sample:', na[0].filename)
