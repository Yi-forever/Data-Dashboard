# -*- coding: utf-8 -*-
"""打包版（净目录）验收：导入三模式 / B+C 记录修改删除 / 前端资源含导入·编辑入口。

用法：先解压 dist/LocalizationDashboard-win-x64.zip 并启动其中 exe（默认 8000），
再 uv run python scripts/verify_packaged.py。会 replace 全量重导（仅限打包验收库，
勿在开发基线上跑）；结束后清理本次 seed 批次留痕，保持净目录基线。
"""
import json
import sqlite3
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:8000"
XLSX = ROOT / "第8组本地化运营专员_模拟数据集_24000条.xlsx"
ok = True


def check(name, cond, detail=""):
    global ok
    ok = ok and bool(cond)
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" | {detail}" if detail and not cond else ""))


def req(method, path, body=None, raw=False):
    data = body if raw else (json.dumps(body).encode() if body is not None else None)
    r = urllib.request.Request(BASE + path, data=data, method=method,
                               headers={} if raw else {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=300) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


st, h = req("GET", "/api/health")
check("health 24000", st == 200 and h.get("rows") == 24000, str(h))
blob = XLSX.read_bytes()
st, d = req("POST", "/api/import/excel?mode=replace&filename=seed.xlsx", blob, raw=True)
check("replace 全量重导 24000（openpyxl 已冻结）", st == 200 and d.get("rows_ok") == 24000, str(d)[:200])
st, d = req("POST", "/api/import/excel?mode=append&filename=seed.xlsx", blob, raw=True)
check("append 同簿全拒（跨库去重）", st == 200 and d.get("rows_ok") == 0
      and d.get("rows_rejected") == 24000, str(d)[:200])
st, d = req("POST", "/api/import/excel?mode=init", blob, raw=True)
check("init 库非空 409", st == 409, str(d)[:120])
st, h = req("GET", "/api/health")
check("重导后仍 24000", h.get("rows") == 24000, str(h))
with urllib.request.urlopen(BASE + "/", timeout=30) as r:
    html = r.read().decode("utf-8")
check("首页含导入按钮", 'id="btn-import"' in html)
with urllib.request.urlopen(BASE + "/i18n/en.json", timeout=30) as r:
    en = json.loads(r.read())
check("en 字典含 import/edit/新图表键", "import.button" in en and "edit.button" in en
      and "chart.genre_launch" in en and "chart.title_words" in en
      and "chart.drama_matrix" in en and "chart.genre_bubbles" in en and "chart.rev_matrix" in en
      and "rule.R8" in en and "rule.R9" in en and "metric.cluster_tier" in en
      and "chart.ewma_trend" in en and len(en) == 671, str(len(en)))
with urllib.request.urlopen(BASE + "/js/live.js", timeout=30) as r:
    js = r.read().decode("utf-8")
check("live.js 含 openImport/openEdit", "openImport()" in js and "openEdit" in js)
st, d = req("GET", "/api/import/schema")
check("schema 契约（39列/7必填）", st == 200 and len(d.get("columns", [])) == 39
      and sum(1 for c in d["columns"] if c["required"]) == 7, str(d)[:120])
with urllib.request.urlopen(BASE + "/api/import/template", timeout=60) as r:
    tpl = r.read()
    tpl_ok = r.status == 200 and "attachment" in r.headers.get("Content-Disposition", "")
from io import BytesIO
from openpyxl import load_workbook
wbt = load_workbook(BytesIO(tpl), read_only=True)
tpl_ok = tpl_ok and wbt.sheetnames == ["模拟数据"] and wbt["模拟数据"].max_row == 2
wbt.close()
check("模板下载可用（表名+表头+示例行）", tpl_ok)
st, d = req("POST", "/api/records", {"records": [{
    "stat_date": "2026-12-01", "drama_id": "D01", "drama_name": "总裁的替身",
    "lang_code": "EN", "episode": 999, "review_status": "通过",
    "launch_status": "按期上线", "episode_cost": 100.0}], "source": "api"})
rid = (d.get("record_ids") or [None])[0]
st2, d2 = req("PUT", f"/api/records/{rid}", {"episode_cost": 200.0})
st3, d3 = req("PUT", f"/api/records/{rid}", {"viewers": 5})
st4, d4 = req("DELETE", f"/api/records/{rid}")
st5, h = req("GET", "/api/health")
check("记录修改/删除（B+C，效果流水拒改）",
      st == 200 and st2 == 200 and d2.get("changed") == ["episode_cost"]
      and st3 == 400 and st4 == 200 and h.get("rows") == 24000,
      f"{st}/{st2}/{st3}/{st4} rows={h.get('rows')}")
st, d = req("GET", "/api/alerts")
check("预警门控正常", st == 200 and "alerts" in d or isinstance(d, list), str(d)[:80])
with urllib.request.urlopen(BASE + "/js/charts.js", timeout=30) as r:
    cj = r.read().decode("utf-8")
with urllib.request.urlopen(BASE + "/js/boards.js", timeout=30) as r:
    bj = r.read().decode("utf-8")
with urllib.request.urlopen(BASE + "/js/static-charts.js", timeout=30) as r:
    sj = r.read().decode("utf-8")
with urllib.request.urlopen(BASE + "/js/covers.js", timeout=30) as r:
    cv = r.read().decode("utf-8")
check("前端含题材条形/手写图表/封面资产", "c-genre" in bj and "c-wordcloud" in bj
      and "c-posters" in bj and "c-bubbles" in bj and "c-heatmatrix" in bj
      and "wcword" in sj and "pie3d" in sj and "treemap" in sj
      and "COVERS" in cv and "GENRE_COLORS" in cv and "data:image/jpeg;base64," in cv)
_i = bj.index("const alertCols")
_seg = bj[_i:bj.index("tables().innerHTML", _i)]
check("预警台账定位列且置顶（#ledger-top 先于 KPI 行）",
      'key: "lang_code"' in _seg and 'key: "drama_id"' in _seg
      and 'el("ledger-top").innerHTML' in _seg
      and html.index('id="ledger-top"') < html.index('id="kpis"'), _seg[:80])
st, d = req("GET", "/api/dashboard/launch?d1=2026-11-01&d2=2026-11-30")
gl = (d.get("charts") or {}).get("genre_launch") or []
check("上线题材结构（6题材/占比和1/含剧目清单）", st == 200 and len(gl) == 6
      and abs(sum(x["share"] for x in gl) - 1) < 1e-6
      and all(x.get("dramas") for x in gl), str(d)[:120])
st, d = req("GET", "/api/dashboard/effect?d1=2026-11-01&d2=2026-11-30")
tw = (d.get("charts") or {}).get("title_words") or []
check("剧目名关键词云（18词/权重降序/含剧目清单/情感分色）", st == 200 and len(tw) == 18
      and all(tw[i]["rev"] >= tw[i + 1]["rev"] for i in range(len(tw) - 1))
      and all(x.get("dramas") for x in tw) and all("sent" in x for x in tw), str(d)[:120])
gbs = (d.get("charts") or {}).get("genre_bubbles") or []
rm = (d.get("charts") or {}).get("rev_matrix") or {}
check("题材气泡+收入热力矩阵（6题材/30日/8语种/10剧）", len(gbs) == 6
      and all(g.get("dramas") and g.get("top_drama") for g in gbs)
      and len(rm.get("dates", [])) == 30 and len(rm.get("langs", [])) == 8
      and len(rm.get("dramas", [])) == 10
      and all(len(x["values"]) == 30 for x in rm.get("langs", []) + rm.get("dramas", [])), str(d)[:120])
st, d = req("GET", "/api/dashboard/home?d1=2026-11-01&d2=2026-11-30")
dm = (d.get("charts") or {}).get("drama_matrix") or []
check("首页剧目海报矩阵（10剧/含趋势/题材）", st == 200 and len(dm) == 10
      and all(len(x.get("trend", [])) == 30 and x.get("genre") for x in dm), str(d)[:120])
st, d = req("GET", "/api/dashboard/version?d1=2026-11-01&d2=2026-11-30")
sd = (d.get("charts") or {}).get("status_dist") or []
check("版本状态构成（树图数据）", st == 200 and len(sd) >= 2
      and all(x.get("status") and x.get("n") for x in sd), str(d)[:120])
st, d = req("GET", "/api/dashboard/review?d1=2026-11-01&d2=2026-11-30")
rd = (d.get("charts") or {}).get("review_dist") or []
check("审核状态构成（树图数据）", st == 200 and len(rd) >= 2
      and all(x.get("status") and x.get("n") for x in rd), str(d)[:120])

# 清理本次 seed 批次留痕（打包库旁 data/localization.db；路径由 /api/health 的 db 字段给出）
db_path = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if db_path and db_path.exists():
    conn = sqlite3.connect(db_path)
    conn.execute("DELETE FROM import_batch WHERE filename='seed.xlsx'")
    conn.execute("DELETE FROM sync_log WHERE source='import' AND message LIKE 'seed.xlsx batch=%'")
    conn.commit()
    conn.close()
    print("seed 批次留痕已清理")
print("ACC", "ALL PASS" if ok else "FAILED")
sys.exit(0 if ok else 1)