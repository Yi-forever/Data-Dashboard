# -*- coding: utf-8 -*-
"""R8 EWMA 自适应漂移预警（最小可行挖掘升级：纯 Python，零新依赖）。

设计（设计文档 §11.7）：
- 无状态重算：每次评估从历史 SQL 重算整条递推（每序列 ≤30 个有效日点），
  不持久化任何模型状态 → 同数据+同配置=同输出，确定性验收成立；
- 双轨共存：R1–R7 绝对阈值轨一字不动，R8 为加法第 8 条规则（medium）；
- 先门控：日样本门控（SQL HAVING）+ 冷启动（历史有效点 < min_points 不启用）
  + σ 下限（防平稳序列零方差误报）；
- 只判最后一个有效点（"当前漂移"）；历史异常已恢复的由引擎自动解除；
- 配置全走 app_config：ewma_enabled/lambda/k/min_points/min_n/min_versions/
  sigma_floor，PUT /api/config 变更留痕 + 全量重评估（现有管道）。
"""
from __future__ import annotations

import sqlite3
from datetime import date, timedelta

MAX_POINTS = 30          # 递推窗口上限（有效日点数）


def _f(c: dict, key: str, default: float) -> float:
    try:
        return float(c.get(key, default))
    except (TypeError, ValueError):
        return default


def _shift(d: str, days: int) -> str:
    return (date.fromisoformat(d) + timedelta(days=days)).isoformat()


def ewma_scan(points: list[tuple], lam: float, k: float,
              min_points: int, sigma_floor: float, direction: int = -1) -> dict | None:
    """points 升序 [(日期, 值, 样本)]；返回报警证据 dict 或 None。

    递推：z_t = λ·x_t + (1−λ)·z_{t−1}；v_t = λ·(x_t−z_{t−1})² + (1−λ)·v_{t−1}。
    报警：末点沿不利方向穿限。direction=-1（通过率/ROI，下降为坏）→ x < z−kσ；
          direction=+1（延迟占比，上升为坏）→ x > z+kσ。σ=max(√v_prev, sigma_floor)。
    冷启动：末点之前的历史有效点不足 min_points 个 → 不启用。
    """
    if len(points) < min_points + 1:
        return None
    lam = min(1.0, max(0.01, lam))      # 防御性钳制（config 通用校验仅保证非负）
    k = max(1.0, k)
    direction = 1 if direction >= 0 else -1
    z, v = points[0][1], 0.0
    for _, x, _n in points[1:-1]:
        dev = x - z
        v = lam * dev * dev + (1.0 - lam) * v
        z = lam * x + (1.0 - lam) * z
    sigma = max(v ** 0.5, sigma_floor)
    limit = z + direction * k * sigma
    d, x, n = points[-1]
    adverse = direction * (x - z)       # 不利方向偏离（>0 才可能报警）
    if adverse <= k * sigma:
        return None
    return {"value": x, "baseline": z, "sigma": sigma, "limit": limit,
            "deviation_sigma": adverse / sigma, "d": d, "n": n}


def ewma_level(points: list[tuple], lam: float) -> float | None:
    """仅返回 EWMA 末态基线 z（供聚类特征平滑用，不做报警判定）。"""
    if not points:
        return None
    lam = min(1.0, max(0.01, lam))
    z = points[0][1]
    for _, x, _n in points[1:]:
        z = lam * x + (1.0 - lam) * z
    return z


def _group(rows, value) -> dict[str, list]:
    """行集 → {lang: [(d, x, n)] 升序，截尾 MAX_POINTS}。"""
    out: dict[str, list] = {}
    for r in rows:
        out.setdefault(r["lang"], []).append((r["d"], value(r), r["n"]))
    return {lang: pts[-MAX_POINTS:] for lang, pts in out.items()}


def _series_pass(conn, anchor, min_n, scope, args):
    """审核通过率：v_version 语种×统计日（R1 同款口径），日提交≥min_n。"""
    rows = conn.execute(f"""SELECT lang_code lang, stat_date d, COUNT(*) n,
        SUM(review_status='通过') p FROM v_version
        WHERE review_status IN ('通过','驳回') AND stat_date <= ?{scope}
        GROUP BY 1,2 HAVING n >= ? ORDER BY 1,2""", [anchor] + args + [min_n]).fetchall()
    return _group(rows, lambda r: r["p"] / r["n"])


def _series_roi(conn, anchor, min_ver, scope, args):
    """成熟 ROI：语种×实际上线日，30日归因收入÷成本；仅成熟版本（上线≤锚点−30，
    R5 同款成熟口径），日版本数≥min_ver。"""
    rows = conn.execute(f"""SELECT v.lang_code lang, v.actual_launch_date d, COUNT(*) n,
        SUM(r.revenue_30d) rev, SUM(v.episode_cost) cost
        FROM v_version v JOIN v_version_revenue r USING(version_id)
        WHERE v.actual_launch_date IS NOT NULL AND v.actual_launch_date <= ?
        AND v.episode_cost > 0{scope}
        GROUP BY 1,2 HAVING n >= ? ORDER BY 1,2""",
                        [_shift(anchor, -30)] + args + [min_ver]).fetchall()
    return _group(rows, lambda r: (r["rev"] or 0) / r["cost"])


def _series_delay(conn, anchor, min_n, delay_min, scope, args):
    """延迟占比：fact_record 语种×统计日，delay_minutes>阈值 的记录占比。"""
    rows = conn.execute(f"""SELECT lang_code lang, stat_date d, COUNT(*) n,
        SUM(delay_minutes > ?) o FROM fact_record
        WHERE stat_date <= ?{scope} GROUP BY 1,2 HAVING n >= ? ORDER BY 1,2""",
                        [delay_min, anchor] + args + [min_n]).fetchall()
    return _group(rows, lambda r: (r["o"] or 0) / r["n"])


def candidates(conn: sqlite3.Connection, c: dict, langs: list[str] | None) -> list[dict]:
    """R8 候选（与 _r1.._r7 同形状）。语种级规则，增量评估安全。

    alert_key 与 alerts._alert_key("R8", lang=…, metric=…) 一致：R8|lang|||metric。
    """
    if _f(c, "ewma_enabled", 1) < 1:
        return []
    lam = _f(c, "ewma_lambda", 0.25)
    k = _f(c, "ewma_k", 3.0)
    min_points = max(2, int(_f(c, "ewma_min_points", 10)))
    min_n = max(1, int(_f(c, "ewma_min_n", 20)))
    min_ver = max(1, int(_f(c, "ewma_min_versions", 3)))
    floor = max(1e-6, _f(c, "ewma_sigma_floor", 0.005))
    delay_min = _f(c, "sync_delay_alert_minutes", 120)
    anchor = conn.execute("SELECT MAX(stat_date) FROM fact_record").fetchone()[0] \
        or date.today().isoformat()
    if langs:
        scope = f" AND lang_code IN ({','.join('?' * len(langs))})"
        args = list(langs)
    else:
        scope, args = "", []
    series = {
        "review_pass_rate": _series_pass(conn, anchor, min_n, scope, args),
        "window_roi": _series_roi(conn, anchor, min_ver, scope, args),
        "delay_ratio": _series_delay(conn, anchor, min_n, delay_min, scope, args),
    }
    direction = {"review_pass_rate": -1, "window_roi": -1, "delay_ratio": 1}
    out = []
    for metric, by_lang in series.items():
        for lang in sorted(by_lang):
            pts = by_lang[lang]
            al = ewma_scan(pts, lam, k, min_points, floor, direction[metric])
            if al is None:
                continue
            out.append({
                "key": f"R8|{lang}|||{metric}", "rule": "R8", "lang": lang,
                "metric": metric, "value": al["value"], "threshold": al["limit"],
                "w1": pts[0][0], "w2": al["d"], "n": al["n"],
                "evidence": {"baseline": al["baseline"], "sigma": al["sigma"],
                             "deviation_sigma": al["deviation_sigma"],
                             "lambda": lam, "k": k,
                             "points": [{"d": d, "x": x, "n": n} for d, x, n in pts],
                             "drill": {"lang": lang, "d1": pts[0][0], "d2": al["d"]}},
            })
    return out
