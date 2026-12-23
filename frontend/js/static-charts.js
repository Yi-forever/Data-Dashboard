/* ============================================================
   static-charts.js — 手写 SVG/CSS 图表（PR #1 明亮静态展示版迁移）
   3D 饼图 / 矩形树图 / 封面气泡 / 收入热力矩阵 / 螺旋避让词云 / sparkline。
   与 ECharts 并存、主题令牌同源（CSS 变量）；本模块不内嵌任何语言
   字面量：文案由调用方经 tr()/te() 注入，数值经 fmtNum/fmtMoney（Intl）。
   悬浮提示走单例 #tip（data-tip 事件委托，重渲染无需重绑）；
   点击回调 → 全局筛选联动。词云为真实 title_words（情感分色），
   不搬运静态页的硬编码演示词。
   ============================================================ */
"use strict";

const SC = (() => {
  const pct = v => v == null ? "—" : fmtNum(v * 100, 1) + "%";
  /* 颜色明暗混合（3D 饼侧壁 / 树图浅底） */
  function shade(hex, f) {
    let h = String(hex || "#9A9280").replace("#", "");
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    let r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    if (isNaN(r)) return hex;
    if (f < 0) { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
    else { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
    return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  }
  function hexRgb(hex) {
    const h = String(hex || "").replace("#", "");
    if (h.length !== 6) return "255,91,74";
    return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`;
  }
  /* ---- 单例悬浮提示：mousemove 委托到 [data-tip]，视口边缘翻转 ---- */
  function moveTip(e) {
    const t = document.getElementById("tip");
    if (!t) return;
    const n = e.target && e.target.closest ? e.target.closest("[data-tip]") : null;
    if (!n) { t.style.opacity = 0; return; }
    t.textContent = n.getAttribute("data-tip");
    let x = e.clientX + 12, y = e.clientY + 14;
    if (typeof window !== "undefined" && window.innerWidth) {
      const w = t.offsetWidth || 140, h = t.offsetHeight || 30;
      if (x + w + 14 > window.innerWidth) x = Math.max(4, e.clientX - w - 12);
      if (y + h + 14 > window.innerHeight) y = Math.max(4, e.clientY - h - 12);
    }
    t.style.left = x + "px"; t.style.top = y + "px"; t.style.opacity = 1;
  }
  function hideTip() { const t = document.getElementById("tip"); if (t) t.style.opacity = 0; }
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("mousemove", moveTip);
    document.addEventListener("mouseleave", hideTip);
    window.addEventListener("scroll", hideTip, true);
    window.addEventListener("resize", hideTip);
  }
  function bindClicks(el, sel, rows, onClick) {
    if (!onClick || !el || !el.querySelectorAll) return;
    el.querySelectorAll(sel).forEach(n => n.addEventListener("click", () => {
      const r = rows[+n.dataset.i];
      if (r && r.clickable !== false) onClick(r);
    }));
  }
  const empty = el => { el.innerHTML = `<div class="empty-hint">${tr("common.empty")}</div>`; };
  /* ---- 3D 饼图（顶面+侧壁+底面，墨描边；扇区与图例可点） ---- */
  function pie3d(el, items, o = {}) {
    if (!el) return;
    if (!items.length) { empty(el); return; }
    const s = o.size || 190, cx = s / 2, cy = s * .47, R = s * .335, Ri = R * .52, k = .6,
      dep = Math.max(9, Math.round(s * .075));
    const total = items.reduce((a, b) => a + (b.value || 0), 0) || 1;
    const P = (a, r, dy = 0) => [cx + r * Math.cos(a), cy + r * Math.sin(a) * k + dy];
    const arc = (a0, a1, r, dy) => {
      const out = [], n = 26;
      for (let i = 0; i <= n; i++) out.push(P(a0 + (a1 - a0) * i / n, r, dy));
      return out;
    };
    const poly = pts => "M" + pts.map(p => p[0].toFixed(2) + "," + p[1].toFixed(2)).join("L") + "Z";
    let acc = 0;
    const slices = items.map((d, i) => {
      const frac = Math.max(0, d.value || 0) / total, a0 = -Math.PI / 2 + acc * Math.PI * 2;
      acc += frac;
      const a1 = a0 + frac * Math.PI * 2, mid = (a0 + a1) / 2;
      return { d, i, frac, mid,
        top: poly(arc(a0, a1, R, 0).concat(arc(a1, a0, Ri, 0))),
        bottom: poly(arc(a0, a1, R, dep).concat(arc(a1, a0, Ri, dep))),
        wallO: poly(arc(a0, a1, R, 0).concat(arc(a1, a0, R, dep))),
        wallI: poly(arc(a1, a0, Ri, 0).concat(arc(a0, a1, Ri, dep))),
        cSide: shade(d.color, -.24), cIn: shade(d.color, -.34), cBot: shade(d.color, -.46) };
    }).filter(g => g.frac > .0012).sort((a, b) => Math.sin(a.mid) - Math.sin(b.mid));
    const tipOf = d => esc(o.tip ? o.tip(d) : `${d.label} · ${pct(d.value / total)} · ${fmtNum(d.value)}`);
    const shapes = slices.map(g => {
      const showO = Math.sin(g.mid) > -.3, showI = Math.sin(g.mid) < .3;
      return `<g class="slice" data-i="${g.i}" style="cursor:pointer" data-tip="${tipOf(g.d)}">
        <path d="${g.bottom}" fill="${g.cBot}"/>
        ${showO ? `<path d="${g.wallO}" fill="${g.cSide}"/>` : ""}
        ${showI ? `<path d="${g.wallI}" fill="${g.cIn}"/>` : ""}
        <path d="${g.top}" fill="${g.d.color}" stroke="#14161F" stroke-opacity=".28" stroke-width=".8"/>
      </g>`;
    }).join("");
    const legend = items.map((d, i) => `<div class="li" data-i="${i}" style="cursor:pointer" data-tip="${tipOf(d)}">
      ${d.val && Flags.has(d.val) ? Flags.tip(d.val)
        : `<i style="width:9px;height:9px;border-radius:3px;border:1.5px solid #14161F;background:${d.color};display:inline-block;flex:none"></i>`}
      <span style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(d.label)}</span>
      <b>${pct((d.value || 0) / total)}</b></div>`).join("");
    el.innerHTML = `<div class="pie-wrap">
      <svg class="chart pie3d pie-in" viewBox="0 0 ${s} ${s}" style="width:${s}px;flex:none">
        ${shapes}
        ${o.center ? `<ellipse cx="${cx}" cy="${cy + 2}" rx="${(Ri * .92).toFixed(1)}" ry="${(Ri * .92 * k).toFixed(1)}" fill="#FFFDF6" stroke="#E7DFCA" stroke-width="1"/>` : ""}
        <text x="${cx}" y="${cy - 1}" text-anchor="middle" font-size="14" font-weight="700"
          font-family="JetBrains Mono, Consolas, monospace" fill="#14161F" paint-order="stroke"
          stroke="#FFFDF6" stroke-width="3" stroke-linejoin="round">${esc(o.center || "")}</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="7.5" letter-spacing=".6"
          fill="#5C574A" paint-order="stroke" stroke="#FFFDF6" stroke-width="2.4"
          stroke-linejoin="round">${esc(o.sub || "")}</text>
      </svg>
      <div class="pie-legend">${legend}</div></div>`;
    bindClicks(el, ".slice", items, o.onClick);
    bindClicks(el, ".pie-legend .li", items, o.onClick);
  }
  /* ---- 矩形树图（横排 flex 面积≈占比，浅底墨框；可点 tile 联动筛选） ---- */
  function treemap(el, items, o = {}) {
    if (!el) return;
    if (!items.length) { empty(el); return; }
    const total = items.reduce((a, b) => a + (b.value || 0), 0) || 1;
    const tiles = items.map((d, i) => {
      const share = (d.value || 0) / total, big = share >= .18;
      const tip = esc(d.tip || `${d.label} · ${fmtNum(d.value)} · ${pct(share)}`);
      return `<div class="tm" data-i="${i}" style="flex:${Math.max(share * 100, 4)};background:${shade(d.color, .84)};${
        d.clickable !== false && o.onClick ? "cursor:pointer" : ""}" data-tip="${tip}">
        ${big ? `<b>${fmtNum(d.value)}</b><span>${esc(d.label)}</span><em>${pct(share)}</em>` : ""}</div>`;
    }).join("");
    const legend = items.map(d => `<span><i style="background:${d.color}"></i>${esc(d.label)} ${fmtNum(d.value)} · ${pct((d.value || 0) / total)}</span>`).join("");
    el.innerHTML = `<div class="tmap">${tiles}</div><div class="legend" style="margin-top:8px">${legend}</div>`;
    bindClicks(el, ".tm", items, o.onClick);
  }

  /* ---- sparkline（海报卡日收入趋势） ---- */
  function sparkline(vals, color, w = 140, h = 23) {
    if (!vals || !vals.length) return "";
    const max = Math.max(1, ...vals), n = Math.max(1, vals.length - 1);
    const pts = vals.map((v, i) => [2 + (w - 4) * (i / n), h - 3 - (h - 6) * ((v || 0) / max)]);
    const line = "M" + pts.map(p => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L");
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${line}L${w - 2},${h - 1}L2,${h - 1}Z" fill="${color}" opacity=".15"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }
  /* ---- 证据趋势线（R8 简报：min-max 归一 + 基线/控制限虚线 + 末点标记） ---- */
  function trend(vals, o = {}) {
    if (!vals || !vals.length) return "";
    const w = o.w || 260, h = o.h || 56, pad = 6;
    const mn = Math.min(...vals), mx = Math.max(...vals), span = (mx - mn) || 1;
    const X = i => pad + (w - 2 * pad) * (vals.length === 1 ? .5 : i / (vals.length - 1));
    const Y = v => Math.max(pad, Math.min(h - pad, h - pad - (h - 2 * pad) * ((v - mn) / span)));
    const line = "M" + vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("L");
    const dash = (v, col) => v == null ? "" :
      `<line x1="${pad}" y1="${Y(v).toFixed(1)}" x2="${w - pad}" y2="${Y(v).toFixed(1)}" stroke="${col}" stroke-width="1" stroke-dasharray="4 3" opacity=".85"/>`;
    const col = o.color || "#3D5BFF";
    return `<svg class="spark ewma-trend" viewBox="0 0 ${w} ${h}" style="width:100%;height:${h}px" aria-hidden="true">${dash(o.baseline, "#5C574A")}${dash(o.limit, "#E0364F")}<path d="${line}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(vals.length - 1).toFixed(1)}" cy="${Y(vals[vals.length - 1]).toFixed(1)}" r="3" fill="${col}" stroke="#FFFDF6" stroke-width="1.2"/></svg>`;
  }
  /* ---- 封面气泡图（x=成本 y=收入 r=版本数；圆形裁切封面+题材色环+避让标签） ---- */
  function bubble(el, items, o = {}) {
    if (!el) return;
    if (!items.length) { empty(el); return; }
    const w = o.w || 640, h = o.h || 318, pad = { l: 66, r: 24, t: 18, b: 46 };
    const xsv = items.map(d => d.x), ysv = items.map(d => d.y);
    let x0 = Math.min(...xsv, 0), x1 = Math.max(...xsv, 1), y0 = Math.min(...ysv, 0), y1 = Math.max(...ysv, 1);
    const xpad = Math.max(1, (x1 - x0) * .3), ypad = Math.max(1, (y1 - y0) * .2);
    x0 = Math.max(0, x0 - xpad); x1 += xpad; y0 = Math.max(0, y0 - ypad); y1 += ypad;
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b, rmax = Math.max(1, ...items.map(d => d.r));
    const X = v => pad.l + iw * (v - x0) / (x1 - x0), Y = v => pad.t + ih - ih * (v - y0) / (y1 - y0);
    const fx = o.xFmt || (v => fmtNum(v, 0)), fy = o.yFmt || (v => fmtNum(v, 0));
    let grid = "";
    for (let g = 0; g <= 4; g++) {
      const val = y1 - (y1 - y0) * g / 4, y = pad.t + ih * g / 4;
      grid += `<line class="gl" x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}"/><text x="${pad.l - 8}" y="${y + 3}" text-anchor="end" font-size="9.5">${esc(fy(val))}</text>`;
    }
    for (let g = 0; g <= 4; g++) {
      const val = x0 + (x1 - x0) * g / 4, x = pad.l + iw * g / 4;
      grid += `<line class="gl" x1="${x}" y1="${pad.t}" x2="${x}" y2="${h - pad.b}"/><text x="${x}" y="${h - 25}" text-anchor="middle" font-size="9.5">${esc(fx(val))}</text>`;
    }
    const uid = "b" + Math.random().toString(36).slice(2, 8);
    const pos = items.map((d, i) => ({ d, i, cx: X(d.x), cy: Y(d.y), rr: 9 + 23 * Math.sqrt((d.r || 1) / rmax), col: GENRE_COLORS[d.genre] || "#FF9F1C" }))
      .sort((a, b) => b.rr - a.rr);
    const labelBoxes = [];
    const hitsCircle = (box, self) => pos.some(p => {
      if (p.d === self) return false;
      const nx = Math.max(box.x1, Math.min(p.cx, box.x2)), ny = Math.max(box.y1, Math.min(p.cy, box.y2));
      return (p.cx - nx) ** 2 + (p.cy - ny) ** 2 < (p.rr + 2) ** 2;
    });
    const placeLabel = p => {
      const tw = [...p.d.name].length * 10.5 + 4, th = 13;
      const cands = [{ x: p.cx - tw / 2, y: p.cy + p.rr + 4 }, { x: p.cx - tw / 2, y: p.cy - p.rr - 4 - th }, { x: p.cx + p.rr + 4, y: p.cy - th / 2 }];
      for (const b of cands) {
        const box = { x1: b.x, y1: b.y, x2: b.x + tw, y2: b.y + th };
        if (!hitsCircle(box, p.d) && !labelBoxes.some(q => !(box.x2 < q.x1 || box.x1 > q.x2 || box.y2 < q.y1 || box.y1 > q.y2))) {
          labelBoxes.push(box);
          return { x: (b.x + tw / 2).toFixed(1), y: (b.y + th - 3).toFixed(1) };
        }
      }
      return { x: p.cx.toFixed(1), y: (p.cy + p.rr + 12).toFixed(1) };
    };
    const dots = pos.map((p, j) => {
      const { d, cx, cy, rr, col } = p;
      const clip = d.cover ? `<clipPath id="${uid}${j}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rr.toFixed(1)}"/></clipPath>` : "";
      const lc = placeLabel(p);
      return `<g class="bub" data-i="${p.i}" style="cursor:pointer" data-tip="${esc(d.tip || d.name)}">
        <defs>${clip}</defs>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(rr + 1.4).toFixed(1)}" fill="#FFFDF6" stroke="#14161F" stroke-width="2"/>
        ${d.cover ? `<image x="${(cx - rr).toFixed(1)}" y="${(cy - rr).toFixed(1)}" width="${(rr * 2).toFixed(1)}" height="${(rr * 2).toFixed(1)}" href="${d.cover}" clip-path="url(#${uid}${j})" preserveAspectRatio="xMidYMid slice"/>` : ""}
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rr.toFixed(1)}" fill="none" stroke="${col}" stroke-width="2.6"/>
        <text x="${lc.x}" y="${lc.y}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#14161F" style="paint-order:stroke" stroke="#FFFDF6" stroke-width="3" stroke-linejoin="round">${esc(d.name)}</text></g>`;
    }).join("");
    const legend = `<div class="legend" style="margin-top:2px">${Object.keys(GENRE_COLORS).map(g =>
      `<span><i style="background:${GENRE_COLORS[g]}"></i>${esc(te(g))}</span>`).join("")}</div>`;
    el.innerHTML = `<svg class="chart" viewBox="0 0 ${w} ${h}">${grid}
      <text x="${pad.l + iw / 2}" y="${h - 6}" text-anchor="middle" font-size="10" fill="#8A8271">${esc(o.xLab || "")}</text>
      <text x="13" y="${pad.t + ih / 2}" text-anchor="middle" font-size="10" fill="#8A8271" transform="rotate(-90 13 ${pad.t + ih / 2})">${esc(o.yLab || "")}</text>
      ${dots}</svg>${legend}`;
    bindClicks(el, ".bub", items, o.onClick);
  }
  /* ---- 收入热力矩阵（行=语种/剧目，列=日期；行内归一化透明度，横向滚动） ---- */
  function heat(el, rows, dates, o = {}) {
    if (!el) return;
    if (!rows.length || !dates.length) { empty(el); return; }
    const rgb = o.rgb || "255,91,74";
    const head = `<div></div>` + dates.map((d, i) => `<div class="hh">${i % 5 === 4 ? esc(d.slice(5)) : ""}</div>`).join("");
    const body = rows.map((r, ri) => {
      const rmax = Math.max(1, ...r.values);
      return `<div class="hl">${r.lead || ""}<span style="overflow:hidden;text-overflow:ellipsis">${esc(r.label)}</span></div>` +
        r.values.map((v, i) => {
          const a = v ? 0.06 + 0.85 * Math.pow(v / rmax, 1.15) : 0;
          const tip = esc(o.tip ? o.tip(r, i) : `${r.label || r.name} · ${dates[i]} · ${fmtNum(v)}`);
          return `<div class="hc" data-i="${ri}" data-j="${i}" style="background:rgba(${rgb},${a.toFixed(3)});${o.onClick ? "cursor:pointer" : ""}" data-tip="${tip}"></div>`;
        }).join("");
    }).join("");
    el.innerHTML = `<div class="heatwrap"><div class="heat" style="grid-template-columns:134px repeat(${dates.length},minmax(16px,1fr))">${head}${body}</div></div>`;
    if (o.onClick && el.querySelectorAll) el.querySelectorAll(".hc").forEach(n =>
      n.addEventListener("click", () => { const r = rows[+n.dataset.i]; if (r) o.onClick(r, +n.dataset.j); }));
  }
  /* ---- 螺旋避让词云（真实 title_words；情感分色：绿正/蓝中/红负） ---- */
  const WCC = { p: ["#0E9F6E", "#12B886", "#0B8F62", "#1FCBA0"],
    n: ["#E0364F", "#FF5B4A", "#D6420F", "#C2255C"],
    m: ["#3B5BFF", "#8B5CF6", "#0B7285", "#7C3AED"] };
  const SENT_POS = .6, SENT_NEG = .45;   // 情感分桶阈值（与后端 sent 加权口径配套）
  let clouds = [];
  function cloud(el, words, o = {}) {
    if (!el) return;
    if (!words.length) { empty(el); return; }
    const W = el.clientWidth || el.offsetWidth || 600, H = 258;
    const cv = cloud.cv || (cloud.cv = document.createElement("canvas"));
    const ctx = typeof cv.getContext === "function" ? cv.getContext("2d") : null;
    const font = (typeof getComputedStyle === "function" && getComputedStyle(document.body).fontFamily) || "sans-serif";
    /* Node 桩无 canvas：按字符宽度估算（CJK≈1em，其他≈0.56em） */
    const measure = (t, fs) => {
      if (ctx) { ctx.font = `700 ${fs}px ${font}`; return Math.ceil(ctx.measureText(t).width); }
      let w = 0;
      for (const ch of t) w += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? fs : fs * .56;
      return Math.ceil(w);
    };
    const ws = words.map(d => d.w || 0), mx = Math.max(...ws), mn = Math.min(...ws);
    const fsMax = Math.max(17, Math.min(34, Math.round(H / 6), Math.round(W / 8.5))), fsMin = 10;
    const si = { p: 0, n: 0, m: 0 };
    const items = words.map(d => {
      const s = d.sent == null ? "m" : d.sent >= SENT_POS ? "p" : d.sent < SENT_NEG ? "n" : "m";
      return { ...d, s, col: WCC[s][si[s]++ % WCC[s].length],
        fs: Math.round(fsMin + (fsMax - fsMin) * Math.pow(((d.w || 0) - mn) / ((mx - mn) || 1), .8)) };
    }).sort((a, b) => b.fs - a.fs || (b.w || 0) - (a.w || 0));
    const put = [], pad = 12, gap = 7;
    for (const it of items) {
      const tall = /[\u0e00-\u0e7f\u0600-\u06ff]/.test(it.word);
      let done = false;
      for (let fs = it.fs; fs >= fsMin && !done; fs--) {
        const tw = measure(it.word, fs) + 2, th = Math.round(fs * (tall ? 1.35 : 1.06)) + 1, maxR = Math.hypot(W, H) * .55;
        for (let r = 0; r < maxR && !done; r += 3.2) {
          const n = Math.max(10, Math.ceil(2 * Math.PI * r / 3.2));
          for (let k = 0; k < n && !done; k++) {
            const a = k * 2 * Math.PI / n + r * .14;
            const x = W / 2 + Math.cos(a) * r - tw / 2, y = H / 2 + Math.sin(a) * r * .82 - th / 2;
            if (x < pad || y < pad || x + tw > W - pad || y + th > H - pad) continue;
            const bx = x - gap / 2, by = y - gap / 2, bw = tw + gap, bh = th + gap;
            let hit = false;
            for (const p of put) { if (!(bx > p.x + p.w || bx + bw < p.x || by > p.y + p.h || by + bh < p.y)) { hit = true; break; } }
            if (hit) continue;
            put.push({ x, y, w: tw, h: th, it, fs, col: it.col }); done = true;
          }
        }
      }
    }
    el.innerHTML = `<div class="wcboard">` + put.map((p, i) =>
      `<span class="wcword" data-i="${i}" style="left:${p.x.toFixed(1)}px;top:${p.y.toFixed(1)}px;font-size:${p.fs}px;color:${p.col};animation-delay:${Math.min(320, i * 20)}ms;${o.onClick ? "cursor:pointer" : ""}" data-tip="${esc(o.tip ? o.tip(p.it) : p.it.word)}">${esc(p.it.word)}</span>`).join("") +
      `</div>` + (o.legend || "");
    bindClicks(el, ".wcword", put.map(p => p.it), o.onClick);
    clouds = clouds.filter(c => c.el !== el && c.el.isConnected !== false);
    clouds.push({ el, words, o });
  }
  let rT = null;
  if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("resize", () => {
    clearTimeout(rT);
    rT = setTimeout(() => { clouds = clouds.filter(c => c.el.isConnected !== false); clouds.forEach(c => cloud(c.el, c.words, c.o)); }, 200);
  });
  return { pie3d, treemap, sparkline, trend, bubble, heat, cloud, shade, hexRgb, pct };
})();