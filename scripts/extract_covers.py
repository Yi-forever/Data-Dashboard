# -*- coding: utf-8 -*-
"""一次性资产迁移：从 PR #1 静态展示版提取 COVERS（10 张 base64 封面）
生成 frontend/js/covers.js 的数据段；辅助函数随后手工追加。
运行：uv run python scripts/extract_covers.py"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = (ROOT / "本地化运营驾驶舱_明亮静态展示版.html").read_text(encoding="utf-8")
m = re.search(r"const COVERS\s*=\s*(\{.*?\});", src, re.S)
assert m, "COVERS not found"
covers = json.loads(m.group(1))
assert len(covers) == 10, f"expect 10 covers, got {len(covers)}"
out = ROOT / "frontend" / "js" / "covers.js"
header = (
    "/* ============================================================\n"
    "   covers.js — 剧目封面资产（PR #1 明亮静态展示版迁移，纯显示层）\n"
    "   - COVERS 按剧目中文名映射 base64 剧照（10 剧 D01–D10，不进入 API 契约）；\n"
    "   - drama_id ↔ 中文名经 state.meta.dramas 解析；新导入剧无封面时\n"
    "     回退首字占位块，与 flags.js 同模式（离线可用、不改数据库）；\n"
    "   - GENRE_COLORS 与数据字典六题材一致，题材文案经 te() 翻译。\n"
    "   ============================================================ */\n"
    '"use strict";\n\n'
)
body = "const COVERS = {\n" + ",\n".join(
    f'  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v)}' for k, v in covers.items()
) + "\n};\n"
out.write_text(header + body, encoding="utf-8")
print("covers.js written:", out.stat().st_size, "bytes,", len(covers), "covers")

# 附带核查：i18n 键覆盖 / 枚举值
en = json.loads((ROOT / "frontend" / "i18n" / "en.json").read_text(encoding="utf-8"))
print("en keys:", len(en))
print("enum keys:", [k for k in en if k.startswith("enum.")])
print("drama keys:", [k for k in en if k.startswith("drama.")])
print("chart keys:", [k for k in en if k.startswith("chart.")])
print("tip keys:", [k for k in en if k.startswith("tip.")])
print("axis keys:", [k for k in en if k.startswith("axis.")])
print("series keys:", [k for k in en if k.startswith("series.")])
print("donut keys:", [k for k in en if k.startswith("donut.")])
print("note keys:", [k for k in en if k.startswith("note.")])
schemas = (ROOT / "backend" / "schemas.py").read_text(encoding="utf-8")
for line in schemas.splitlines():
    if "STATUSES" in line and "=" in line:
        print("schemas:", line.strip())