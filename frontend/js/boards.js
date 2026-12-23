/* ============================================================
   boards.js — 九大看板渲染器（设计文档 §6.1–6.9）
   每页 = KPI 卡（core.renderKpis）→ 诊断图表区 → 明细表区；
   图表点击 → 全局筛选 chip；表格行 → 记录抽屉下钻。
   ============================================================ */
"use strict";

const Boards = (() => {
  const grid = () => $("#charts");
  const tables = () => $("#tables");
  function card(id, title, note = "", cls = "", wide = false) {
    return `<div class="chart-card ${wide ? "wide" : ""}">
      <div class="chart-title">${esc(title)}${note ? `<small>${esc(note)}</small>` : ""}</div>
      <div class="chart-box ${cls}" id="${id}"></div></div>`;
  }
  const el = id => document.getElementById(id);
  const langClick = p => { if (p.name) toggleFilter("lang", p.name); };
  const supClick = rows => p => { const r = rows[p.dataIndex]; if (r) toggleFilter("supplier", r.id); };
  const dramaClick = rows => p => { const r = rows[p.dataIndex]; if (r) toggleFilter("drama", r.drama_id); };
  /* 题材/关键词点击 → 按剧目集合筛选（再次点击同一集合则清空；ID 来自聚合响应，不依赖 meta） */
  const dramaSetClick = ids => {
    const cur = state.filters.drama;
    const same = ids.length === cur.length && ids.every(id => cur.includes(id));
    state.filters.drama = same ? [] : [...ids];
    applyFilters(); renderFilterBar();
  };
  const pctFmt = v => v == null ? "—" : fmtNum(v * 100, 1) + "%";
  /* 剧目显示名：中文界面原名，其他语言英文别名（§9.2） */
  const dramaLabel = r => I18n.dramaName(r.drama_id || (r.version_id || "").split("-")[0], r.drama_name);
  /* 剧目媒体单元格：封面 + 剧名 + 题材（covers.js 纯显示层，新导入剧回退首字占位） */
  const dramaCol = { key: "drama_name", get label() { return tr("filter.drama"); },
    fmt: (v, r) => Covers.cell(r.drama_id || (r.version_id || "").split("-")[0], r.drama_name) };

  /* 首页剧目海报矩阵（明亮静态版迁移）：封面+题材 chip+上线进度+30日收入+日趋势 */
  function renderPosters(box, rows) {
    if (!box) return;
    if (!rows.length) { box.innerHTML = `<div class="empty-hint">${tr("common.empty")}</div>`; return; }
    const sel = state.filters.drama;
    box.innerHTML = `<div class="posters">` + rows.map((r, i) => {
      const off = sel.length && !sel.includes(r.drama_id);
      const name = I18n.dramaName(r.drama_id, r.drama_name);
      const g = r.genre ? te(r.genre) : "";
      const tip = [name, `${tr("tip.launched")}: ${fmtNum(r.launched ?? 0)}/${fmtNum(r.total)}`,
        `${tr("tip.rev30")}: ${fmtMoney(r.rev)}`, `ROI: ${pctFmt(r.roi)}`].join(" · ");
      return `<div class="poster ${off ? "off" : ""}" data-i="${i}" data-tip="${esc(tip)}">
        ${Covers.img(r.drama_id, "pc", 156, 156, name)}
        ${g ? `<span class="gchip">${esc(g)}</span>` : ""}
        <div class="pinfo"><b>${esc(name)}</b>
          <div class="prowm"><span>${fmtNum(r.launched ?? 0)}/${fmtNum(r.total)} ${esc(tr("tip.launched"))}</span><em>${fmtMoney(r.rev)}</em></div>
          ${SC.sparkline(r.trend || [], Covers.color(r.drama_id))}
        </div></div>`;
    }).join("") + `</div>`;
    box.querySelectorAll(".poster").forEach(n =>
      n.addEventListener("click", () => toggleFilter("drama", rows[+n.dataset.i].drama_id)));
  }

  /* ---------------- 1 首页 ---------------- */
  function home(d) {
    const c = d.charts;
    grid().innerHTML =
      card("c-posters", tr("chart.drama_matrix"), tr("chart.drama_matrix.note"), "auto", true) +
      card("c-funnel", tr("chart.funnel"), tr("chart.funnel.note")) +
      card("c-daily", tr("chart.daily"), tr("chart.daily.note")) +
      card("c-langroi", tr("chart.langroi"), tr("chart.langroi.note"), "", false) +
      card("c-drama", tr("chart.drama_prog"), tr("chart.drama_prog.note"));
    tables().innerHTML = "";
    renderPosters(el("c-posters"), c.drama_matrix || []);
    Charts.funnel(el("c-funnel"), c.funnel);
    Charts.combo(el("c-daily"), c.daily_output, "d", "n", "cyc", tr("series.launch_ver"), tr("series.cycle"));
    const roiRows = [...c.lang_roi].sort((a, b) => (a.roi ?? -1) - (b.roi ?? -1));
    Charts.hbar(el("c-langroi"), roiRows, {
      catKey: "lang", valKey: "roi", pct: true, name: "ROI",
      markLines: [{ value: 1.0, label: tr("mark.watch100"), color: Charts.theme().warn },
                  { value: 0.8, label: tr("mark.red80"), color: Charts.theme().bad }],
      colorBy: (v, t) => v < 0.8 ? t.bad : v < 1.0 ? t.warn : Charts.grad(t, true),
      onClick: p => { state.filters.lang = [p.name]; setBoard("effect"); },
    });
    Charts.progressDual(el("c-drama"), c.drama_progress, dramaClick(c.drama_progress));
  }

  /* ---------------- 2 翻译管理 ---------------- */
  function trans(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      card("c-lang", tr("chart.trans_lang"), tr("chart.trans_lang.note")) +
      card("c-scatter", tr("chart.quad"), tr("chart.quad.note"), "tall") +
      card("c-rework", tr("chart.rework_hist"), tr("chart.rework_hist.note")) +
      card("c-sup", tr("chart.sup_fp"), tr("chart.sup_fp.note"));
    const langs = c.by_lang.map(r => r.lang);
    Charts.stacked(el("c-lang"), langs, [
      { name: te("一次通过"), data: c.by_lang.map(r => r.fp), color: t.ok },
      { name: te("返修后通过"), data: c.by_lang.map(r => r.rw), color: t.warn },
      { name: te("未完成"), data: c.by_lang.map(r => r.un), color: t.na },
    ], langClick);
    const pts = c.translator_scatter.filter(x => x.cost_1k != null && x.fp_rate != null)
      .map(x => ({ name: x.id, x: x.cost_1k, y: x.fp_rate, size: x.words, n: x.n }));
    const avgX = pts.length ? pts.reduce((s, p) => s + p.x, 0) / pts.length : null;
    Charts.scatter(el("c-scatter"), pts, { xName: tr("axis.cost_1k"), yName: tr("axis.fp_rate"),
      qx: avgX, qxLabel: tr("quad.mean"), qy: 0.9, qyLabel: "90%" });
    Charts.hist(el("c-rework"), c.rework_hist.map(r => ({ ...r, rounds: r.rounds >= 4 ? "4+" : String(r.rounds) })),
      "rounds", "n", { xName: tr("axis.rework_rounds") });
    const sup = [...c.supplier].sort((a, b) => (a.fp_rate ?? 0) - (b.fp_rate ?? 0));
    Charts.hbar(el("c-sup"), sup, { catKey: "id", valKey: "fp_rate", pct: true, name: tr("axis.fp_rate"), onClick: supClick(sup) });
    const cols = [
      { key: "version_id", label: tr("field.version_id") }, dramaCol,
      { key: "lang_code", label: tr("field.lang_code") }, { key: "translator_id", label: tr("field.translator_id") },
      { key: "trans_words", label: tr("field.trans_words"), num: true }, { key: "trans_result", label: tr("col.accept"), pill: true },
      { key: "rework_rounds", label: tr("field.rework_rounds"), num: true }, { key: "supplier_id", label: tr("field.supplier_id") },
      { key: "episode_cost", label: tr("field.episode_cost"), num: true },
    ];
    tables().innerHTML = tableCard(tr("table.trans"), tr("table.row_hint"), dataTable(cols, d.table));
    bindTableRows(tables(), d.table, r => openVersion(r.version_id));
  }
  /* ---------------- 3 配音制作 ---------------- */
  function dub(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      card("c-prog", tr("chart.dub_prog"), tr("chart.dub_prog.note")) +
      card("c-dubber", tr("chart.dubber_rank"), tr("chart.dubber_rank.note")) +
      card("c-heat", tr("chart.lang_heat"), tr("chart.lang_heat.note")) +
      `<div class="chart-card"><div class="chart-title">${tr("chart.rework_est")}<small>${tr("note.rework")}</small></div>
        <div style="padding:22px 8px">
          <div class="kpi-value">${fmtMoney(c.rework_estimate.estimate)}</div>
          <div class="kpi-fraction">${tr("dub.rework_formula", { n: fmtNum(c.rework_estimate.rework_episodes), cost: fmtMoney(c.rework_estimate.avg_episode_cost) })}</div>
        </div></div>`;
    tables().innerHTML = "";
    const prog = c.drama_progress.map(r => ({ ...r, drama_name: dramaLabel(r), rate: r.total ? r.done / r.total : null }));
    Charts.hbar(el("c-prog"), prog, { catKey: "drama_name", valKey: "rate", pct: true, name: tr("series.dub_rate"),
      onClick: dramaClick(c.drama_progress) });
    Charts.hbar(el("c-dubber"), c.dubber_rank, { catKey: "name", valKey: "fp_rate", pct: true, name: tr("axis.fp_rate") });
    // 语种×结果矩阵（热力）
    const langs = [...new Set(c.lang_heat.map(x => x.lang))].sort();
    const resList = ["一次通过", "返修后通过", "未完成", "未开始"];
    const maxN = Math.max(1, ...c.lang_heat.map(x => x.n));
    Charts.mk(el("c-heat"), {
      textStyle: { color: t.sub }, grid: { left: 8, right: 20, top: 10, bottom: 46, containLabel: true },
      tooltip: { backgroundColor: "#fff", borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
        formatter: p => `${Flags.tip(langs[p.value[1]])} · ${te(resList[p.value[0]])}<br>${tr("tip.versions")}: ${fmtNum(p.value[2])}` },
      xAxis: { type: "category", data: resList.map(te), axisLine: { lineStyle: { color: t.line } }, axisTick: { show: false },
        axisLabel: { color: t.sub, fontSize: 11 }, splitLine: { show: false } },
      yAxis: { type: "category", data: langs, position: I18n.rtl ? "right" : "left",
        axisLine: { lineStyle: { color: t.line } }, axisTick: { show: false },
        axisLabel: { color: t.sub, fontSize: 11, formatter: Flags.fmt, rich: Flags.rich }, splitLine: { show: false } },
      visualMap: { min: 0, max: maxN, calculable: true, orient: "horizontal", left: "center", bottom: 0,
        itemHeight: 80, textStyle: { color: t.sub, fontSize: 10 },
        inRange: { color: ["#FFFFFF", t.brand2, t.brand] } },
      series: [{ type: "heatmap", data: c.lang_heat.map(x => [resList.indexOf(x.res), langs.indexOf(x.lang), x.n]),
        itemStyle: { borderColor: "#fff", borderWidth: 1, borderRadius: 3 },
        label: { show: true, color: t.ink, fontSize: 10 } }],
    }, p => toggleFilter("lang", langs[p.value[1]]));
  }

  /* ---------------- 4 版本管理 ---------------- */
  function version(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      card("c-gantt", tr("chart.gantt"), tr("chart.gantt.note"), "gantt", true) +
      card("c-cover", tr("chart.cover"), tr("chart.cover.note")) +
      card("c-status", tr("chart.status_dist"), tr("chart.status_dist.note")) +
      card("c-delay", tr("chart.delay_hist"), tr("chart.delay_hist.note")) +
      card("c-cycle", tr("chart.cycle"), tr("chart.cycle.note"), "", true);
    /* 环形→3D 饼（明亮静态版迁移）：中心=已覆盖语种数 */
    SC.pie3d(el("c-cover"), [
      { label: tr("series.covered"), value: c.lang_coverage, color: t.brand },
      { label: tr("series.uncovered"), value: Math.max(0, 8 - c.lang_coverage), color: "#E7DFCA" },
    ], { size: 170, center: `${fmtNum(c.lang_coverage)}/8`, sub: tr("donut.val.langs") });
    /* 版本状态矩形树图：未上线为 NULL 归并显示口径，不作为筛选值（与 DB 一致） */
    const SCOLORS = { "按期上线": "#1FCBA0", "延期上线": "#FF5B4A", "未上线": "#C9C2AE" };
    SC.treemap(el("c-status"), (c.status_dist || []).map(x => ({
      label: te(x.status), value: x.n, color: SCOLORS[x.status] || "#FF9F1C", status: x.status,
      clickable: x.status !== "未上线",
      tip: `${te(x.status)} · ${fmtNum(x.n)} ${tu("个")}`.replace(/\s+$/, ""),
    })), { onClick: r => toggleFilter("status", r.status) });
    Charts.hist(el("c-delay"), c.delay_hist, "d", "n", { xName: tr("axis.delay_d"), redAbove: 7 });
    const langs = c.cycle_split.map(r => r.lang);
    Charts.stacked(el("c-cycle"), langs, [
      { name: tr("series.work"), data: c.cycle_split.map(r => +(r.work_days ?? 0).toFixed(2)), color: t.brand },
      { name: tr("series.wait"), data: c.cycle_split.map(r => +r.wait_days.toFixed(2)), color: t.na },
    ], langClick, true);
    const cols = [
      { key: "version_id", label: tr("field.version_id") }, dramaCol,
      { key: "lang_code", label: tr("field.lang_code") }, { key: "planned_launch_date", label: tr("field.planned_launch_date") },
      { key: "actual_launch_date", label: tr("field.actual_launch_date") }, { key: "delay_days", label: tr("col.delay_days"), num: true },
      { key: "supplier_id", label: tr("field.supplier_id") }, { key: "launch_status", label: tr("col.status"), pill: true },
    ];
    tables().innerHTML = tableCard(tr("table.version"), tr("table.row_hint"), dataTable(cols, d.table));
    bindTableRows(tables(), d.table, r => openVersion(r.version_id));
    // 甘特放入可滚动容器
    const g = el("c-gantt");
    const wrap = document.createElement("div");
    wrap.className = "chart-scroll";
    g.parentNode.insertBefore(wrap, g);
    wrap.appendChild(g);
    Charts.gantt(g, c.gantt, p => { if (p.data && p.data.row) openVersion(p.data.row.version_id); });
  }
  /* ---------------- 5 内容审核 ---------------- */
  function review(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      card("c-pareto", tr("chart.pareto"), tr("chart.pareto.note")) +
      card("c-langreason", tr("chart.lang_reason"), tr("chart.lang_reason.note"), "tall") +
      card("c-reviewdist", tr("chart.review_dist"), tr("chart.review_dist.note")) +
      card("c-hours", tr("chart.hours"), tr("chart.hours.note"), "", true);
    Charts.pareto(el("c-pareto"), c.pareto);
    /* 审核状态矩形树图（通过/驳回/未提交均为可筛选的真实状态值） */
    const RVCOLORS = { "通过": "#1FCBA0", "驳回": "#FF5B4A", "未提交": "#FFD23F" };
    SC.treemap(el("c-reviewdist"), (c.review_dist || []).map(x => ({
      label: te(x.status), value: x.n, color: RVCOLORS[x.status] || "#FF9F1C", status: x.status,
      tip: `${te(x.status)} · ${fmtNum(x.n)} ${tu("个")}`.replace(/\s+$/, ""),
    })), { onClick: r => toggleFilter("status", r.status) });
    const langs = [...new Set(c.lang_reason.map(x => x.lang))].sort();
    const reasons = [...new Set(c.lang_reason.map(x => x.reason))];
    const palette = [t.brand, t.brand2, t.warn, t.bad, t.na];
    Charts.stacked(el("c-langreason"), langs, reasons.map((rs, i) => ({
      name: te(rs), color: palette[i % palette.length],
      data: langs.map(l => (c.lang_reason.find(x => x.lang === l && x.reason === rs) || { n: 0 }).n),
    })), langClick, true);
    Charts.combo(el("c-hours"), c.hours_trend, "d", "n", "h", tr("series.submitted"), tr("series.hours"));
    const cols = [
      { key: "genre", label: tr("field.genre") }, { key: "submitted", label: tr("col.submitted"), num: true },
      { key: "rejected", label: tr("col.rejected"), num: true },
      { key: "reject_rate", label: tr("col.reject_rate"), num: true, fmt: pctFmt },
    ];
    tables().innerHTML = tableCard(tr("table.genre"), tr("table.genre_note"), dataTable(cols, d.charts.genre_risk));
  }

  /* ---------------- 6 上线发布 ---------------- */
  function launch(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      card("c-daily", tr("chart.plan_actual"), tr("chart.plan_actual.note"), "", true) +
      card("c-delay", tr("chart.launch_delay"), tr("chart.launch_delay.note")) +
      card("c-genre", tr("chart.genre_launch"), tr("chart.genre_launch.note"));
    Charts.mk(el("c-daily"), {
      textStyle: { color: t.sub }, grid: { left: 8, right: 20, top: 36, bottom: 8, containLabel: true },
      legend: { top: 0, textStyle: { color: t.sub, fontSize: 11 } },
      tooltip: { trigger: "axis", backgroundColor: "#fff", borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 } },
      xAxis: { type: "category", data: c.daily.map(r => r.d), axisLine: { lineStyle: { color: t.line } },
        axisTick: { show: false }, axisLabel: { color: t.sub, fontSize: 10, formatter: v => v.slice(5) } },
      yAxis: { type: "value", axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: t.sub, fontSize: 11 }, splitLine: { lineStyle: { color: t.line, type: "dashed", opacity: .6 } } },
      series: [
        { name: tr("series.planned"), type: "line", smooth: true, data: c.daily.map(r => r.planned),
          lineStyle: { color: t.brand, width: 2 }, itemStyle: { color: t.brand }, symbolSize: 4,
          areaStyle: { color: t.brand, opacity: .07 } },
        { name: tr("series.actual"), type: "line", smooth: true, data: c.daily.map(r => r.actual),
          lineStyle: { color: t.brand2, width: 2 }, itemStyle: { color: t.brand2 }, symbolSize: 4,
          areaStyle: { color: t.brand2, opacity: .10 } },
      ],
    });
    Charts.hist(el("c-delay"), c.delay_hist, "d", "n", { xName: tr("axis.latency_d"), redAbove: 7 });
    /* 题材结构：类目轴自下而上，降序反转后大值在上 */
    const genres = [...(c.genre_launch || [])].reverse();
    Charts.hbar(el("c-genre"), genres, {
      catKey: "genre", valKey: "launched", name: tr("series.launch_ver"),
      tipExtra: r => [[tr("tip.share"), pctFmt(r.share)], [tr("tip.dramas_n"), fmtNum(r.dramas.length)]],
      onClick: p => { const r = genres[p.dataIndex]; if (r) dramaSetClick(r.dramas); },
    });
    const cols = [
      { key: "version_id", label: tr("field.version_id") }, dramaCol,
      { key: "lang_code", label: tr("field.lang_code") }, { key: "market", label: tr("field.market") },
      { key: "planned_launch_date", label: tr("col.plan") }, { key: "actual_launch_date", label: tr("col.actual") },
      { key: "launch_status", label: tr("col.status_light"), pill: true }, { key: "delay_days", label: tr("col.delay_days"), num: true },
    ];
    tables().innerHTML = tableCard(tr("table.launch"), tr("table.row_hint"), dataTable(cols, d.table));
    bindTableRows(tables(), d.table, r => openVersion(r.version_id));
  }
  /* ---------------- 7 效果分析 ---------------- */
  function effect(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      card("c-roicost", tr("chart.roi_cost"), tr("chart.roi_cost.note"), "tall") +
      card("c-share", tr("chart.rev_share"), tr("chart.rev_share.note"), "tall") +
      card("c-bubbles", tr("chart.genre_bubbles"), tr("chart.genre_bubbles.note"), "", true) +
      card("c-heatmatrix", tr("chart.rev_matrix"), tr("chart.rev_matrix.note"), "auto", true) +
      card("c-sent", tr("chart.sent"), tr("chart.sent.note")) +
      card("c-topics", tr("chart.topics"), tr("note.topics")) +
      card("c-wordcloud", tr("chart.title_words"), tr("note.title_words"), "auto", true) +
      (d.cluster && d.cluster.enabled
        ? card("c-cluster", tr("chart.cluster_scatter"), tr("chart.cluster_scatter.note"), "tall", true) : "");
    Charts.dualHbar(el("c-roicost"), c.lang_roi_cost, langClick);
    /* 环形→3D 饼：中心=窗口30日归因收入合计（紧凑金额，Intl 本地化） */
    const shareItems = (c.revenue_share || []).map(r => ({
      label: tr("lang." + r.lang), val: r.lang, value: r.rev ?? 0, color: LANG_COLORS[r.lang] || t.brand }));
    SC.pie3d(el("c-share"), shareItems, { size: 190,
      center: fmtMoneyCompact(shareItems.reduce((s, x) => s + x.value, 0)),
      sub: tr("donut.val.rev30"), onClick: r => toggleFilter("lang", r.val) });
    /* 题材成本×收入气泡（封面=题材内30日收入最高剧目，点击→题材剧目集合筛选） */
    SC.bubble(el("c-bubbles"), (c.genre_bubbles || []).map(g => ({
      x: g.cost ?? 0, y: g.rev ?? 0, r: g.n, name: te(g.genre), genre: g.genre,
      cover: Covers.byId(g.top_drama), dramas: g.dramas,
      tip: [te(g.genre), `${tr("tip.cost_total")}: ${fmtMoney(g.cost)}`, `${tr("tip.rev30")}: ${fmtMoney(g.rev)}`,
        `ROI: ${pctFmt(g.roi)}`, `${tr("tip.versions")}: ${fmtNum(g.n)}`, `${tr("tip.dramas_n")}: ${fmtNum(g.titles)}`].join(" · "),
    })), { xLab: tr("axis.bubble_cost"), yLab: tr("axis.bubble_rev"),
      xFmt: fmtMoneyCompact, yFmt: fmtMoneyCompact, onClick: r => dramaSetClick(r.dramas) });
    /* 收入热力矩阵：语种行（国旗）+ 剧目行（封面），点击单元格联动筛选 */
    const hm = c.rev_matrix || { dates: [], langs: [], dramas: [] };
    const hrows = [
      ...hm.langs.map(l => ({ lead: Flags.tip(l.lang), label: "", name: l.lang, values: l.values, kind: "lang", id: l.lang })),
      ...hm.dramas.map(dr => {
        const nm = I18n.dramaName(dr.drama_id, dr.drama_name);
        return { lead: Covers.img(dr.drama_id, "hthumb", 21, 21, nm), label: nm, name: nm, values: dr.values, kind: "drama", id: dr.drama_id };
      }),
    ];
    SC.heat(el("c-heatmatrix"), hrows, hm.dates, { rgb: SC.hexRgb(t.brand),
      tip: (r, i) => `${r.name} · ${hm.dates[i]} · ${tr("tip.day_rev")}: ${fmtMoney(r.values[i])}`,
      onClick: r => toggleFilter(r.kind === "lang" ? "lang" : "drama", r.id) });
    Charts.mk(el("c-sent"), {
      textStyle: { color: t.sub }, grid: { left: 8, right: 20, top: 36, bottom: 8, containLabel: true },
      legend: { top: 0, textStyle: { color: t.sub, fontSize: 11 } },
      tooltip: { trigger: "axis", backgroundColor: "#fff", borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
        valueFormatter: v => v == null ? "—" : (v * 100).toFixed(1) + "%" },
      xAxis: { type: "category", data: c.sentiment.map(r => r.d), axisLine: { lineStyle: { color: t.line } },
        axisTick: { show: false }, axisLabel: { color: t.sub, fontSize: 10, formatter: v => v.slice(5) } },
      yAxis: { type: "value", min: 0, max: 1, axisLabel: { color: t.sub, fontSize: 10, formatter: v => (v * 100).toFixed(0) + "%" },
        splitLine: { lineStyle: { color: t.line, type: "dashed", opacity: .6 } } },
      series: [
        { name: tr("series.sent_mean"), type: "line", smooth: true, data: c.sentiment.map(r => r.s),
          lineStyle: { color: t.brand, width: 2 }, itemStyle: { color: t.brand }, symbolSize: 4 },
        { name: tr("series.neg_proxy"), type: "line", smooth: true, data: c.sentiment.map(r => r.neg_proxy),
          lineStyle: { color: t.bad, width: 1.5, type: "dashed" }, itemStyle: { color: t.bad }, symbolSize: 3,
          markLine: { symbol: "none", data: [{ yAxis: 0.25, lineStyle: { color: t.warn, type: "dashed" },
            label: { formatter: tr("mark.warn25"), color: t.warn, fontSize: 10 } }] } },
      ],
    });
    Charts.hbar(el("c-topics"), c.topics.map(r => ({ ...r, topic: te(r.topic) })),
      { catKey: "topic", valKey: "share", pct: true, name: tr("series.share") });
    /* 剧目名词云：螺旋避让布局 + 情感分色（绿正/蓝中/红负），点击词→剧目集合筛选 */
    const wcLegend = `<div class="wc-legend">
      <span><i style="background:#0E9F6E"></i>${esc(tr("series.sent_pos"))}</span>
      <span><i style="background:#3B5BFF"></i>${esc(tr("series.sent_neu"))}</span>
      <span><i style="background:#E0364F"></i>${esc(tr("series.sent_neg"))}</span></div>`;
    SC.cloud(el("c-wordcloud"), (c.title_words || []).map(w => ({ word: te(w.word), w: w.rev ?? 0, sent: w.sent, raw: w })), {
      legend: wcLegend,
      tip: w => [w.word, `${tr("tip.rev30")}: ${fmtMoney(w.raw.rev)}`, `${tr("tip.versions")}: ${fmtNum(w.raw.n)}`,
        `${tr("tip.sent")}: ${w.sent == null ? "—" : pctFmt(w.sent)}`,
        `${tr("tip.drama")}: ${w.raw.dramas.map(x => I18n.dramaName(x.id, x.name)).join(" · ")}`].join(" · "),
      onClick: w => dramaSetClick(w.raw.dramas.map(x => x.id)),
    });
    /* 聚类档位散点（EWMA 平滑特征；展示原始 ROI/通过率，档位为模型标注） */
    if (d.cluster && d.cluster.enabled) {
      const cl = d.cluster, tc = { high: "#0E9F6E", mid: "#3B5BFF", longtail: "#E0364F" };
      const pts = cl.scatter || [];
      Charts.mk(el("c-cluster"), {
        textStyle: { color: t.sub },
        grid: { left: 8, right: 24, top: 36, bottom: 8, containLabel: true },
        legend: { top: 0, textStyle: { color: t.sub, fontSize: 11 } },
        tooltip: { trigger: "item", backgroundColor: "#fff", borderColor: t.line,
          textStyle: { color: t.ink, fontSize: 12 },
          formatter: p => `${p.data.name}<br/>ROI: ${pctFmt(p.data.value[0])} · ${tr("metric.review_pass_rate")}: ${pctFmt(p.data.value[1])}${p.data.migrated ? " · " + tr("chart.cluster_scatter.migrated") : ""}` },
        xAxis: { type: "value", name: "ROI", nameTextStyle: { color: t.sub },
          axisLabel: { color: t.sub, fontSize: 10, formatter: v => (v * 100).toFixed(0) + "%" },
          splitLine: { lineStyle: { color: t.line, type: "dashed", opacity: .6 } } },
        yAxis: { type: "value", name: tr("metric.review_pass_rate"), min: 0, max: 1, nameTextStyle: { color: t.sub },
          axisLabel: { color: t.sub, fontSize: 10, formatter: v => (v * 100).toFixed(0) + "%" },
          splitLine: { lineStyle: { color: t.line, type: "dashed", opacity: .6 } } },
        series: (cl.tiers || []).map(x => ({
          name: te("enum.tier." + x.tier), type: "scatter", symbolSize: 9,
          itemStyle: { color: tc[x.tier] || t.brand, opacity: .85 },
          data: pts.filter(p => p.tier === x.tier).map(p => ({
            value: [p.roi ?? 0, p.pass_rate ?? 0],
            name: `${tr("lang." + p.lang)} · ${I18n.dramaName(p.drama, p.drama)}`,
            migrated: p.migrated })),
        })),
      });
    }
    const cols = [
      { key: "version_id", label: tr("field.version_id") }, { key: "lang_code", label: tr("field.lang_code") },
      { key: "actual_launch_date", label: tr("col.launch_date") },
      { key: "revenue_30d", label: tr("col.rev_window"), num: true },
      { key: "days_left", label: tr("col.days_left"), num: true },
    ];
    tables().innerHTML = tableCard(tr("table.immature"), tr("table.immature_note"), dataTable(cols, d.immature));
    bindTableRows(tables(), d.immature, r => openVersion(r.version_id));
  }

  /* ---------------- 8 资源管理 ---------------- */
  function res(d) {
    const c = d.charts, t = Charts.theme();
    grid().innerHTML =
      `<div class="chart-card wide"><div class="chart-title">${tr("chart.util_gauge")}<small>${tr("chart.util_gauge.note")}</small></div>
        <div class="gauge-row"><div class="chart-box" id="g-trans"></div><div class="chart-box" id="g-dub"></div><div class="chart-box" id="g-rev"></div></div></div>` +
      card("c-heat", tr("chart.person_heat"), tr("chart.person_heat.note"), "tall", true) +
      card("c-quad", tr("chart.sup_quad"), tr("chart.sup_quad.note"), "tall") +
      card("c-cost", tr("chart.cost_split"), tr("chart.cost_split.note")) +
      card("c-supq", tr("chart.sup_quality"), tr("chart.sup_quality.note"));
    Charts.gauge(el("g-trans"), d.role_util.translator, tr("role.translator"));
    Charts.gauge(el("g-dub"), d.role_util.dubber, tr("role.dubber"));
    Charts.gauge(el("g-rev"), d.role_util.reviewer, tr("role.reviewer_na"));
    Charts.heatmap(el("c-heat"), c.heatmap);
    const pts = c.supplier_scatter.filter(x => x.ontime_rate != null && x.quality_rate != null)
      .map(x => ({ name: x.id, x: x.ontime_rate, y: x.quality_rate, size: x.n, n: x.n }));
    Charts.scatter(el("c-quad"), pts, { xName: tr("axis.ontime"), yName: tr("axis.quality"), xPct: true,
      qx: 0.95, qxLabel: "95%", qy: 0.9, qyLabel: "90%", onClick: p => toggleFilter("supplier", p.name) });
    const langs = c.cost_split.map(r => r.lang);
    Charts.stacked(el("c-cost"), langs, [
      { name: tr("series.outsource"), data: c.cost_split.map(r => Math.round(r.oc ?? 0)), color: t.brand },
      { name: tr("series.internal"), data: c.cost_split.map(r => Math.round(r.internal ?? 0)), color: t.na },
    ], langClick);
    const sup = [...c.supplier_quality].sort((a, b) => (a.quality_rate ?? 0) - (b.quality_rate ?? 0));
    Charts.hbar(el("c-supq"), sup, { catKey: "id", valKey: "quality_rate", pct: true, name: tr("series.quality"), onClick: supClick(sup) });
    tables().innerHTML = "";
  }
  /* ---------------- 9 智能预警与数据质量中心 ---------------- */
  function alerts(d) {
    const c = d.charts, t = Charts.theme();
    const sevPills = (d.severity || []).map(s =>
      `<span class="status-pill ${s.severity === "high" ? "bad" : s.severity === "medium" ? "warn" : "na"}">${esc(te(s.severity))} × ${fmtNum(s.n)}</span>`).join(" ")
      || `<span class="status-pill na">${tr("alerts.none")}</span>`;
    grid().innerHTML =
      card("c-delay", tr("chart.data_delay"), tr("chart.data_delay.note")) +
      `<div class="chart-card"><div class="chart-title">${tr("chart.sev_dist")}<small>${tr("chart.sev_dist.note")}</small></div>
        <div style="padding:18px 8px;display:flex;gap:8px;flex-wrap:wrap">${sevPills}</div>
        <div class="chart-note">${tr("note.engine")}</div></div>` +
      card("c-anomaly", tr("chart.anomaly_stat"), tr("chart.anomaly_stat.note"), "", true);
    Charts.hist(el("c-delay"), c.delay_hist, "bucket", "n", { xName: tr("axis.bucket"), redValues: [">120"] });
    Charts.hbar(el("c-anomaly"), c.anomalies.map(r => ({ ...r, anomaly_type: te(r.anomaly_type) })),
      { catKey: "anomaly_type", valKey: "records", name: tr("series.records") });
    const MISSING_KEYS = { "sentiment（有评论时）": "missing.sentiment", "reject_reason（驳回时）": "missing.reject_reason",
                           "viewers（已上线时）": "missing.viewers" };
    const missingCols = [
      { key: "field", label: tr("col.field_cond"), fmt: v => esc(MISSING_KEYS[v] ? tr(MISSING_KEYS[v]) : v) },
      { key: "missing", label: tr("col.missing_n"), num: true },
      { key: "rate", label: tr("col.missing_rate"), num: true, fmt: pctFmt },
    ];
    const anomalyCols = [
      { key: "anomaly_type", label: tr("field.anomaly_type") }, { key: "records", label: tr("col.records_n"), num: true },
      { key: "versions", label: tr("col.versions_n"), num: true },
    ];
    /* 同步说明：导入消息为“源文件名 batch=批次号”，仅展示翻译摘要+批次号；
       原始文件名属数据工件，保留在 sync_log 表中不进入界面（U4 无残留中文） */
    const syncMsg = v => {
      const s = String(v ?? "");
      const m = /^(.*?) batch=(\S+)$/.exec(s);
      if (m) return `<span>${tr("sync.msg", { batch: esc(m[2]) })}</span>`;
      /* M5：实时写入日志摘要（原始中文消息仅存 sync_log，界面走模板键） */
      const rt = /^实时写入 (\d+) 条（拒绝 (\d+) 条）$/.exec(s);
      if (rt) return `<span>${tr("sync.realtime_msg", { n: fmtNum(+rt[1]), m: fmtNum(+rt[2]) })}</span>`;
      /* M3：编辑/删除同步摘要（变更字段名走 field.* 字典，ID/版本号保持原值） */
      const ed = /^修改记录 (\S+)（(.*)）$/.exec(s);
      if (ed) return `<span>${tr("sync.edit_msg", { id: esc(ed[1]),
        fields: esc(ed[2].split(", ").map(f => I18n.has("field." + f) ? tr("field." + f) : f).join(", ")) })}</span>`;
      const del = /^删除记录 (\S+)（(.*)）$/.exec(s);
      if (del) return `<span>${tr("sync.delete_msg", { id: esc(del[1]), version: esc(del[2]) })}</span>`;
      return esc(te(v));
    };
    const syncCols = [
      { key: "created_at", label: tr("col.time"), fmt: v => `<bdi>${esc(fmtDateTime(v))}</bdi>` },
      { key: "source", label: tr("col.source") },
      { key: "ok", label: tr("col.result"), fmt: v => v ? `<span class="status-pill ok">${tr("common.ok")}</span>` : `<span class="status-pill bad">${tr("common.fail")}</span>` },
      { key: "rows", label: tr("col.rows"), num: true }, { key: "delay_minutes", label: tr("col.delay_min"), num: true },
      { key: "message", label: tr("col.message"), fmt: syncMsg },
    ];
    /* M5：台账行 → 五段式简报抽屉（证据/下钻/处置）；指标名走 metric.* 字典 */
    const alertCols = [
      { key: "alert_id", label: tr("col.alert_id"), fmt: v => `<bdi>${esc(v)}</bdi>` },
      { key: "rule_code", label: tr("col.rule"), fmt: v => esc(tr("rule." + v)) },
      { key: "severity", label: tr("col.severity"), fmt: v => `<span class="status-pill ${v === "high" ? "bad" : v === "medium" ? "warn" : "na"}">${esc(te(v))}</span>` },
      { key: "metric_name", label: tr("col.metric"), fmt: v => esc(I18n.has("metric." + v) ? tr("metric." + v) : v) },
      { key: "metric_value", label: tr("col.metric_value"), num: true, digits: 3 },
      { key: "threshold", label: tr("col.threshold"), num: true, digits: 3 },
      { key: "sample_n", label: tr("col.sample_n"), num: true },
      { key: "status", label: tr("col.status"), fmt: v => esc(te(v)) },
      { key: "last_seen", label: tr("col.last_seen"), fmt: v => `<bdi>${esc(fmtDateTime(v))}</bdi>` },
    ];
    tables().innerHTML =
      tableCard(tr("table.missing"), tr("table.missing_note"), dataTable(missingCols, c.missing)) +
      tableCard(tr("table.anomaly"), tr("table.anomaly_note"), dataTable(anomalyCols, c.anomalies)) +
      tableCard(tr("table.sync"), "", dataTable(syncCols, c.syncs)) +
      tableCard(tr("table.ledger"), tr("table.ledger_hint"),
        `<div class="ledger-tools"><button class="btn small" id="btn-eval">${tr("brief.eval")}</button></div>` +
        (d.alerts.length ? `<div id="ledger">${dataTable(alertCols, d.alerts)}</div>`
                         : `<div class="empty-hint">${tr("alerts.ledger_empty")}</div>`));
    if (d.alerts.length) bindTableRows($("#ledger"), d.alerts, r => openAlert(r.alert_id));
    $("#btn-eval").addEventListener("click", async () => {
      const btn = $("#btn-eval"); btn.disabled = true;
      try {
        const res = await postJSON("/alerts/evaluate");
        toast(tr("brief.eval_done", { n: fmtNum(res.new), u: fmtNum(res.updated) }));
        loadBoard();
      } catch (err) { toast(tr("action.fail", { msg: err.message }), "bad"); }
      btn.disabled = false;
    });
  }
  const RENDERERS = { home, trans, dub, version, review, launch, effect, res, alerts };
  return { render(board, data) { (RENDERERS[board] || home)(data); } };
})();