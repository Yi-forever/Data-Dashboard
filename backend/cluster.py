# -*- coding: utf-8 -*-
"""K-均值聚类（设计文档 §11.5；最小可行挖掘升级，纯 Python 标准库，零新依赖）。

架构原则：展示路径一律原始聚合（metrics.board_* 不读模型表）；EWMA 仅平滑聚类输入特征。
- 细胞 = 语种×剧目（80 个）；8 维特征，比率类（ROI/通过率/情感/负向占比）经 EWMA 平滑；
- z-score 标准化 → random.Random(42) k-means++ 初始化 → Lloyd 迭代（≤100）；
- k∈[2, cluster_k_max] 按轮廓系数选；档位按质心 ROI 降序映射 头部/腰部/长尾；
- 滞回防闪：新质心距离 < 旧质心距离×hysteresis 才换簇；
- 仅 run_full 重建，按 data_version 持久化 cluster_run/cluster_cell；
- cluster_enabled=1（默认）时 R5 按档位红线 + R9 迁移；=0 时不重建、R5 用绝对红线、无 R9 → R1–R8 逐位回归守卫。
- 聚类仅服务预警（R5 档位红线 / R9 迁移），无看板展示露出点；展示路径一律原始聚合。
"""
from __future__ import annotations

import json
import math
import random
import sqlite3
from datetime import date, timedelta

from . import adaptive

TIERS = ("high", "mid", "longtail")
TIER_RANK = {"high": 0, "mid": 1, "longtail": 2}
FEATURES = ("roi", "pass_rate", "sentiment", "neg_ratio",
            "avg_cycle", "rework", "cost_per_ep", "log_volume")


def _shift(d: str, days: int) -> str:
    return (date.fromisoformat(d) + timedelta(days=days)).isoformat()


def _daily_series(rows, val_key: str) -> dict:
    """按 (lang,drama) 聚合升序日点 [(d, value, n)]。"""
    by: dict[tuple, list] = {}
    for r in rows:
        by.setdefault((r["lang"], r["drama"]), []).append((r["d"], r[val_key], r["n"]))
    for pts in by.values():
        pts.sort(key=lambda t: t[0])
    return by


def build_features(conn: sqlite3.Connection, c: dict) -> tuple[list, list, dict]:
    """返回 (cells[(lang,drama)], X[n][8], raw{cell:feature_dict})。比率特征 EWMA 平滑。"""
    anchor = conn.execute("SELECT MAX(stat_date) FROM fact_record").fetchone()[0] \
        or date.today().isoformat()
    d1 = _shift(anchor, -29)
    mature = _shift(anchor, -30)
    lam = float(c.get("cluster_ewma_lambda", 0.25) or 0.25)
    neg = float(c.get("r6_negative_sentiment", -0.3) or -0.3)
    # 窗口聚合（兼作比率特征的冷启动回退）
    agg: dict[tuple, dict] = {}
    for r in conn.execute("""SELECT v.lang_code lang, v.drama_id drama,
        AVG(v.cycle_days) cyc, AVG(v.rework_rounds) rw, AVG(v.episode_cost) cost,
        SUM(COALESCE(r.viewers_30d,0)) vol,
        SUM(v.review_status='通过')*1.0/NULLIF(SUM(v.review_status IN ('通过','驳回')),0) pass,
        SUM(COALESCE(r.revenue_30d,0))/NULLIF(SUM(v.episode_cost),0) roi
        FROM v_version v LEFT JOIN v_version_revenue r USING(version_id)
        GROUP BY 1,2"""):
        agg[(r["lang"], r["drama"])] = dict(r)
    sent_agg = {(r["lang"], r["drama"]): dict(r) for r in conn.execute("""SELECT lang_code lang,
        drama_id drama, SUM(sentiment*comments)/NULLIF(SUM(comments),0) s,
        SUM(CASE WHEN sentiment < ? THEN comments ELSE 0 END)*1.0/NULLIF(SUM(comments),0) neg
        FROM fact_record WHERE stat_date BETWEEN ? AND ? AND comments > 0 GROUP BY 1,2""",
        [neg, d1, anchor])}
    # 日序列（EWMA 平滑比率特征）
    pass_d = _daily_series(conn.execute("""SELECT lang_code lang, drama_id drama, stat_date d,
        COUNT(*) n, SUM(review_status='通过')*1.0/COUNT(*) v FROM v_version
        WHERE review_status IN ('通过','驳回') GROUP BY 1,2,3 HAVING n >= 3"""), "v")
    roi_d = _daily_series(conn.execute("""SELECT v.lang_code lang, v.drama_id drama,
        v.actual_launch_date d, COUNT(*) n, SUM(r.revenue_30d)/NULLIF(SUM(v.episode_cost),0) v
        FROM v_version v JOIN v_version_revenue r USING(version_id)
        WHERE v.actual_launch_date IS NOT NULL AND v.actual_launch_date <= ? AND v.episode_cost > 0
        GROUP BY 1,2,3 HAVING n >= 2""", [mature]), "v")
    sent_rows = conn.execute("""SELECT lang_code lang, drama_id drama, stat_date d,
        SUM(comments) n, SUM(sentiment*comments)/NULLIF(SUM(comments),0) s,
        SUM(CASE WHEN sentiment < ? THEN comments ELSE 0 END)*1.0/NULLIF(SUM(comments),0) ng
        FROM fact_record WHERE stat_date BETWEEN ? AND ? AND comments > 0
        GROUP BY 1,2,3 HAVING n >= 3""", [neg, d1, anchor]).fetchall()
    sent_d = _daily_series(sent_rows, "s")
    neg_d = _daily_series(sent_rows, "ng")

    def smooth(series, cell, fallback):
        pts = series.get(cell)
        lv = adaptive.ewma_level(pts, lam) if pts else None
        return lv if lv is not None else (fallback if fallback is not None else 0.0)

    cells, X, raw = [], [], {}
    for cell in sorted(agg):
        a = agg[cell]
        sa = sent_agg.get(cell, {})
        feat = {
            "roi": smooth(roi_d, cell, a["roi"]),
            "pass_rate": smooth(pass_d, cell, a["pass"]),
            "sentiment": smooth(sent_d, cell, sa.get("s")),
            "neg_ratio": smooth(neg_d, cell, sa.get("neg")),
            "avg_cycle": a["cyc"] or 0.0,
            "rework": a["rw"] or 0.0,
            "cost_per_ep": a["cost"] or 0.0,
            "log_volume": math.log1p(a["vol"] or 0.0),
        }
        cells.append(cell)
        raw[cell] = feat
        X.append([feat[k] for k in FEATURES])
    return cells, X, raw


def _zscore(X: list[list]) -> list[list]:
    n, dim = len(X), len(X[0])
    out = [[0.0] * dim for _ in range(n)]
    for j in range(dim):
        col = [X[i][j] for i in range(n)]
        mu = sum(col) / n
        var = sum((x - mu) ** 2 for x in col) / n
        sd = math.sqrt(var) or 1.0
        for i in range(n):
            out[i][j] = (X[i][j] - mu) / sd
    return out

def _dist2(a, b) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b))


def _kmeans(X: list[list], k: int, rng: random.Random, iters: int = 100):
    n, dim = len(X), len(X[0])
    centroids = [list(X[rng.randrange(n)])]
    for _ in range(1, k):                       # k-means++ 加权采样
        d2 = [min(_dist2(x, cc) for cc in centroids) for x in X]
        total = sum(d2)
        if total <= 0:
            centroids.append(list(X[rng.randrange(n)])); continue
        r, acc = rng.random() * total, 0.0
        for i, w in enumerate(d2):
            acc += w
            if acc >= r:
                centroids.append(list(X[i])); break
    assign = [0] * n
    for _ in range(iters):                      # Lloyd 迭代
        assign = [min(range(k), key=lambda j: _dist2(x, centroids[j])) for x in X]
        newc = []
        for j in range(k):
            mem = [X[i] for i in range(n) if assign[i] == j]
            newc.append([sum(m[d] for m in mem) / len(mem) for d in range(dim)]
                        if mem else centroids[j])
        if newc == centroids:
            break
        centroids = newc
    assign = [min(range(k), key=lambda j: _dist2(x, centroids[j])) for x in X]
    return assign, centroids


def _silhouette(X: list[list], assign: list[int], k: int) -> float:
    n = len(X)
    if k < 2 or k >= n:
        return -1.0
    groups = [[] for _ in range(k)]
    for i, a in enumerate(assign):
        groups[a].append(i)
    if any(not g for g in groups):
        return -1.0
    total = 0.0
    for i in range(n):
        a = assign[i]
        if len(groups[a]) <= 1:
            continue
        ai = sum(_dist2(X[i], X[j]) ** 0.5 for j in groups[a] if j != i) / (len(groups[a]) - 1)
        bi = min(sum(_dist2(X[i], X[j]) ** 0.5 for j in groups[b]) / len(groups[b])
                 for b in range(k) if b != a)
        m = max(ai, bi)
        total += (bi - ai) / m if m > 0 else 0.0
    return total / n


def _tier_map(centroids: list[list], k: int) -> list[str]:
    order = sorted(range(k), key=lambda j: -centroids[j][0])   # 质心 ROI 降序
    tiers = ["mid"] * k
    tiers[order[0]] = "high"
    tiers[order[-1]] = "longtail"
    return tiers

def rebuild(conn: sqlite3.Connection, c: dict) -> dict | None:
    """run_full 内重建聚类（写锁内）。关闭/样本不足 → 清空并返回 None。"""
    if int(float(c.get("cluster_enabled", 0) or 0)) != 1:
        conn.execute("DELETE FROM cluster_cell")
        return None
    cells, X, raw = build_features(conn, c)
    min_cells = int(float(c.get("cluster_min_cells", 12) or 12))
    if len(cells) < min_cells:
        conn.execute("DELETE FROM cluster_cell")
        return None
    Z = _zscore(X)
    kmax = max(2, int(float(c.get("cluster_k_max", 4) or 4)))
    kmax = min(kmax, len(cells) - 1)
    best = None
    for k in range(2, kmax + 1):
        rng = random.Random(42)
        assign, centroids = _kmeans(Z, k, rng)
        sil = _silhouette(Z, assign, k)
        if best is None or sil > best[0]:
            best = (sil, k, assign, centroids)
    sil, k, assign, centroids = best
    tiers = _tier_map(centroids, k)
    hyst = float(c.get("cluster_hysteresis", 0.9) or 0.9)
    prev = {r["cell_id"]: dict(r) for r in conn.execute("SELECT * FROM cluster_cell")}
    dv = conn.execute("SELECT v FROM data_version WHERE id=1").fetchone()[0]
    conn.execute("DELETE FROM cluster_cell")
    n_migrated = 0
    for i, cell in enumerate(cells):
        cid = f"{cell[0]}|{cell[1]}"
        jc = assign[i]
        tier = tiers[jc]
        dist_new = _dist2(Z[i], centroids[jc]) ** 0.5
        p = prev.get(cid)
        if p and p["cluster_id"] != jc and p["cluster_id"] < k:
            dist_old = _dist2(Z[i], centroids[p["cluster_id"]]) ** 0.5
            if dist_new >= dist_old * hyst:        # 滞回：裕度不足则保持旧簇
                jc = p["cluster_id"]; tier = tiers[jc]
                dist_new = dist_old
        prev_tier = p["tier"] if p else None
        migrated = 1 if (prev_tier and TIER_RANK[tier] > TIER_RANK[prev_tier]) else 0
        n_migrated += migrated
        conn.execute("""INSERT INTO cluster_cell(cell_id, lang_code, drama_id, cluster_id,
            tier, prev_tier, migrated, dist, features, run_id)
            VALUES (?,?,?,?,?,?,?,?,?,?)""",
            [cid, cell[0], cell[1], jc, tier, prev_tier, migrated, dist_new,
             json.dumps(raw[cell], ensure_ascii=False), dv])
    conn.execute("""INSERT INTO cluster_run(created_at, k, silhouette, data_version, n_cells, n_migrated)
        VALUES (datetime('now','localtime'),?,?,?,?,?)""", [k, sil, dv, len(cells), n_migrated])
    return {"k": k, "silhouette": sil, "n_cells": len(cells), "n_migrated": n_migrated}

def candidates(conn: sqlite3.Connection, c: dict, langs: list[str] | None) -> list[dict]:
    """R9 簇迁移（档位下调）候选；仅聚类启用时产出。"""
    if int(float(c.get("cluster_enabled", 0) or 0)) != 1:
        return []
    sql = "SELECT * FROM cluster_cell WHERE migrated=1"
    args: list = []
    if langs:
        sql += f" AND lang_code IN ({','.join('?' * len(langs))})"
        args = list(langs)
    out = []
    for r in conn.execute(sql + " ORDER BY cell_id", args):
        out.append({"key": f"R9|{r['lang_code']}|{r['drama_id']}||cluster_tier",
                    "rule": "R9", "lang": r["lang_code"], "drama": r["drama_id"],
                    "metric": "cluster_tier", "value": float(TIER_RANK[r["tier"]]),
                    "threshold": float(TIER_RANK[r["prev_tier"]]),
                    "w1": "", "w2": "", "n": 1,
                    "evidence": {"prev_tier": r["prev_tier"], "new_tier": r["tier"],
                                 "cluster_dist": r["dist"],
                                 "features": json.loads(r["features"] or "{}"),
                                 "drill": {"lang": r["lang_code"], "drama": r["drama_id"]}}})
    return out


def payload(conn: sqlite3.Connection, c: dict) -> dict:
    """效果看板聚类载荷（展示原始特征值；档位/簇为模型标注）。"""
    if int(float(c.get("cluster_enabled", 0) or 0)) != 1:
        return {"enabled": False}
    run = conn.execute("SELECT * FROM cluster_run ORDER BY run_id DESC LIMIT 1").fetchone()
    cells = [dict(r) for r in conn.execute("SELECT * FROM cluster_cell ORDER BY cell_id")]
    tiers = []
    for t in TIERS:
        grp = [x for x in cells if x["tier"] == t]
        if grp:
            rois = [json.loads(x["features"] or "{}").get("roi", 0) for x in grp]
            tiers.append({"tier": t, "n": len(grp), "avg_roi": sum(rois) / len(rois)})
    scatter = [{"lang": x["lang_code"], "drama": x["drama_id"], "tier": x["tier"],
                "cluster": x["cluster_id"], "migrated": x["migrated"],
                **json.loads(x["features"] or "{}")} for x in cells]
    return {"enabled": True, "k": run["k"] if run else None,
            "silhouette": round(run["silhouette"], 4) if run else None,
            "n_migrated": run["n_migrated"] if run else 0,
            "tiers": tiers, "scatter": scatter}