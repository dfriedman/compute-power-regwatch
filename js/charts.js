/**
 * Compute & Power RegWatch — Zero-dependency Accessible Inline SVG Chart Primitives.
 * Uses document.createElementNS strictly (zero innerHTML), CSS variables for WCAG AA Light & Dark modes,
 * and responsive viewBox scaling (0px horizontal overflow down to 320px).
 */

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function makeBaseSvg(w, h, title, desc, className = "rw-svg-chart", isInteractive = false) {
  const svg = svgEl("svg", {
    viewBox: `0 0 ${w} ${h}`,
    width: "100%",
    role: isInteractive ? "group" : "img",
    "aria-label": title,
    class: className,
  });
  svg.appendChild(svgEl("title", {}, title));
  if (desc) svg.appendChild(svgEl("desc", {}, desc));
  return svg;
}

function fmtCompactDollar(n) {
  const v = Number(n) || 0;
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(0)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

/**
 * Vertical Bar Chart (used for PJM BRA $/MW-day clearing price history).
 */
export function renderVerticalBarChart(items, opts = {}) {
  const w = opts.width || 620;
  const h = opts.height || 240;
  const pad = { top: 28, right: 20, bottom: 44, left: 54 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const svg = makeBaseSvg(w, h, opts.title || "Bar chart", opts.desc || "");
  const values = items.map((d) => Number(d.value) || 0);
  const maxVal = Math.max(opts.minMax || 1, ...values) * 1.15;

  // Grid lines
  for (let i = 0; i <= 4; i += 1) {
    const frac = i / 4;
    const y = pad.top + plotH * (1 - frac);
    const val = maxVal * frac;
    svg.appendChild(svgEl("line", { x1: pad.left, y1: y, x2: w - pad.right, y2: y, class: "chart-grid-line" }));
    const label = opts.formatY ? opts.formatY(val) : `$${Math.round(val)}`;
    svg.appendChild(
      svgEl("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", class: "chart-axis-text" }, label)
    );
  }

  const slotW = plotW / Math.max(1, items.length);
  const barW = Math.min(54, slotW * 0.58);

  items.forEach((d, idx) => {
    const val = Number(d.value) || 0;
    const barH = Math.max(2, (val / maxVal) * plotH);
    const x = pad.left + idx * slotW + (slotW - barW) / 2;
    const y = pad.top + plotH - barH;
    const toneClass = d.tone === "alert" ? "chart-bar-alert" : d.tone === "muted" ? "chart-bar-muted" : "chart-bar-accent";

    svg.appendChild(svgEl("rect", { x, y, width: barW, height: barH, rx: 4, class: toneClass }));
    svg.appendChild(
      svgEl(
        "text",
        { x: x + barW / 2, y: y - 6, "text-anchor": "middle", class: "chart-val-text" },
        d.valueLabel || String(val)
      )
    );
    svg.appendChild(
      svgEl(
        "text",
        { x: x + barW / 2, y: h - pad.bottom + 16, "text-anchor": "middle", class: "chart-axis-text" },
        d.label
      )
    );
    if (d.subLabel) {
      svg.appendChild(
        svgEl(
          "text",
          { x: x + barW / 2, y: h - pad.bottom + 31, "text-anchor": "middle", class: "chart-sub-text" },
          d.subLabel
        )
      );
    }
  });

  return svg;
}

/**
 * Cash-Flow & DSCR Waterfall Chart (Milestone 5).
 */
export function renderWaterfallChart(steps, opts = {}) {
  const w = opts.width || 560;
  const h = opts.height || 245;
  const pad = { top: 28, right: 18, bottom: 42, left: 60 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const svg = makeBaseSvg(w, h, opts.title || "Cash-flow waterfall", opts.desc || "");
  const refLine = Number(opts.debtServiceLine) || 0;

  let minV = 0;
  let maxV = Math.max(1, refLine * 1.15);
  for (const s of steps) {
    minV = Math.min(minV, s.start, s.end);
    maxV = Math.max(maxV, s.start, s.end);
  }
  const span = Math.max(1, (maxV - minV) * 1.18);
  const yMax = maxV * 1.12;
  const yMin = minV < 0 ? minV * 1.15 : 0;
  const totalRange = Math.max(1, yMax - yMin);
  const yPos = (val) => pad.top + ((yMax - val) / totalRange) * plotH;

  const fmtY = typeof opts.formatY === "function" ? opts.formatY : fmtCompactDollar;

  // Grid + zero axis
  for (let i = 0; i <= 4; i += 1) {
    const val = yMin + (totalRange * i) / 4;
    const y = yPos(val);
    svg.appendChild(svgEl("line", { x1: pad.left, y1: y, x2: w - pad.right, y2: y, class: "chart-grid-line" }));
    svg.appendChild(
      svgEl("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", class: "chart-axis-text" }, fmtY(val))
    );
  }
  const zeroY = yPos(0);
  svg.appendChild(svgEl("line", { x1: pad.left, y1: zeroY, x2: w - pad.right, y2: zeroY, class: "chart-zero-line" }));

  const slotW = plotW / Math.max(1, steps.length);
  const barW = Math.min(62, slotW * 0.62);

  steps.forEach((s, idx) => {
    const topVal = Math.max(s.start, s.end);
    const botVal = Math.min(s.start, s.end);
    const yTop = yPos(topVal);
    const yBot = yPos(botVal);
    const barH = Math.max(3, yBot - yTop);
    const x = pad.left + idx * slotW + (slotW - barW) / 2;

    let cls;
    if (s.tone === "good") cls = "chart-bar-good";
    else if (s.tone === "alert") cls = "chart-bar-alert";
    else if (s.tone === "neg" || s.tone === "warn") cls = "chart-bar-neg";
    else if (s.tone === "muted") cls = "chart-bar-muted";
    else if (s.tone === "accent") cls = "chart-bar-accent";
    else {
      cls =
        s.kind === "total"
          ? s.end >= refLine
            ? "chart-bar-good"
            : "chart-bar-alert"
          : s.delta >= 0
            ? "chart-bar-accent"
            : "chart-bar-neg";
    }

    svg.appendChild(svgEl("rect", { x, y: yTop, width: barW, height: barH, rx: 3, class: cls }));
    const valLabel =
      s.valueLabel !== undefined && s.valueLabel !== null
        ? String(s.valueLabel)
        : s.kind === "total"
          ? fmtY(s.end)
          : `${s.delta >= 0 ? "+" : ""}${fmtY(s.delta)}`;
    svg.appendChild(
      svgEl(
        "text",
        { x: x + barW / 2, y: yTop - 6, "text-anchor": "middle", class: "chart-val-text" },
        valLabel
      )
    );
    svg.appendChild(
      svgEl("text", { x: x + barW / 2, y: h - pad.bottom + 16, "text-anchor": "middle", class: "chart-axis-text" }, s.label)
    );
    if (s.subLabel) {
      svg.appendChild(
        svgEl("text", { x: x + barW / 2, y: h - pad.bottom + 30, "text-anchor": "middle", class: "chart-sub-text" }, s.subLabel)
      );
    }
  });

  // Dashed Debt Service covenant line (with clean backdrop pill so label never collides with bars)
  if (refLine > 0) {
    const dy = yPos(refLine);
    svg.appendChild(
      svgEl("line", {
        x1: pad.left,
        y1: dy,
        x2: w - pad.right,
        y2: dy,
        class: "chart-ref-line",
      })
    );
    const refText = `Debt Service: ${fmtCompactDollar(refLine)}`;
    const pillW = Math.max(118, refText.length * 6.4 + 14);
    const pillX = pad.left + 6;
    const pillY = Math.max(4, dy - 19);
    svg.appendChild(
      svgEl("rect", {
        x: pillX,
        y: pillY,
        width: pillW,
        height: 16,
        rx: 4,
        class: "chart-ref-pill",
      })
    );
    svg.appendChild(
      svgEl(
        "text",
        { x: pillX + 7, y: pillY + 11.5, "text-anchor": "start", class: "chart-ref-text" },
        refText
      )
    );
  }

  return svg;
}

/**
 * Multi-Series Line Chart (used for 0% -> 100% Hedge Ratio DSCR Sensitivity Curve).
 */
export function renderLineChart(seriesList, opts = {}) {
  const w = opts.width || 560;
  const h = opts.height || 245;
  const pad = { top: 28, right: 20, bottom: 42, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const svg = makeBaseSvg(w, h, opts.title || "Sensitivity line chart", opts.desc || "");
  const xLabels = opts.xLabels || [];
  const allVals = seriesList.flatMap((s) => s.values.map((v) => Number(v) || 0));
  const refVal = opts.refLine !== undefined ? Number(opts.refLine) : null;
  if (refVal !== null) allVals.push(refVal);

  const rawMin = Math.min(0, ...allVals);
  const rawMax = Math.max(1.5, ...allVals);
  const yMin = rawMin < 0 ? Math.floor(rawMin * 2) / 2 : 0;
  const yMax = Math.ceil(rawMax * 1.12 * 2) / 2;
  const ySpan = Math.max(0.5, yMax - yMin);

  const xPos = (idx) => pad.left + (idx / Math.max(1, xLabels.length - 1)) * plotW;
  const yPos = (val) => pad.top + ((yMax - val) / ySpan) * plotH;

  const fmtY = typeof opts.formatY === "function" ? opts.formatY : (val) => `${val.toFixed(1)}x`;
  for (let i = 0; i <= 4; i += 1) {
    const val = yMin + (ySpan * i) / 4;
    const y = yPos(val);
    svg.appendChild(svgEl("line", { x1: pad.left, y1: y, x2: w - pad.right, y2: y, class: "chart-grid-line" }));
    svg.appendChild(
      svgEl("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", class: "chart-axis-text" }, fmtY(val))
    );
  }

  xLabels.forEach((lbl, idx) => {
    if (!lbl) return;
    svg.appendChild(
      svgEl("text", { x: xPos(idx), y: h - pad.bottom + 16, "text-anchor": "middle", class: "chart-axis-text" }, lbl)
    );
  });
  if (opts.xTitle) {
    svg.appendChild(
      svgEl("text", { x: pad.left + plotW / 2, y: h - 6, "text-anchor": "middle", class: "chart-sub-text" }, opts.xTitle)
    );
  }

  if (refVal !== null) {
    const ry = yPos(refVal);
    svg.appendChild(svgEl("line", { x1: pad.left, y1: ry, x2: w - pad.right, y2: ry, class: "chart-ref-line" }));
    svg.appendChild(
      svgEl("text", { x: w - pad.right, y: ry - 5, "text-anchor": "end", class: "chart-ref-text" }, opts.refLabel || "1.0x DSCR")
    );
  }

  const hideDotsAt = Number(opts.hideDotsThreshold) || 0;
  seriesList.forEach((ser) => {
    const pts = ser.values.map((v, idx) => `${xPos(idx).toFixed(1)},${yPos(Number(v) || 0).toFixed(1)}`).join(" ");
    svg.appendChild(
      svgEl("polyline", {
        points: pts,
        fill: "none",
        class: ser.lineClass || "chart-line-accent",
      })
    );
    const sparseDots = hideDotsAt > 0 && ser.values.length > hideDotsAt;
    ser.values.forEach((v, idx) => {
      if (sparseDots && idx !== 0 && idx !== ser.values.length - 1) return;
      svg.appendChild(
        svgEl("circle", {
          cx: xPos(idx),
          cy: yPos(Number(v) || 0),
          r: 3.8,
          class: ser.dotClass || "chart-dot-accent",
        })
      );
    });
  });

  // Compact top legend
  let lx = pad.left;
  seriesList.forEach((ser) => {
    svg.appendChild(svgEl("rect", { x: lx, y: 8, width: 12, height: 4, rx: 2, class: ser.legendClass || "chart-bar-accent" }));
    svg.appendChild(svgEl("text", { x: lx + 17, y: 13, class: "chart-sub-text" }, ser.label));
    lx += Math.max(135, ser.label.length * 6.4 + 28);
  });

  return svg;
}

/**
 * Horizontal Bar Chart (supports optional stacked secondaryValue and click/keyboard filtering via opts.onSelect).
 */
export function renderHorizontalBarChart(items, opts = {}) {
  const rowH = opts.rowHeight || 34;
  const pad = { top: 10, right: opts.rightPad || 92, bottom: 10, left: opts.leftPad || 148 };
  const w = opts.width || 620;
  const h = pad.top + pad.bottom + Math.max(1, items.length) * rowH;
  const plotW = w - pad.left - pad.right;
  const interactive = typeof opts.onSelect === "function";

  const svg = makeBaseSvg(w, h, opts.title || "Horizontal bar chart", opts.desc || "", "rw-svg-chart", interactive);
  const maxVal = Math.max(
    opts.minMax || 1,
    ...items.map((d) => (Number(d.value) || 0) + (Number(d.secondaryValue) || 0))
  );

  items.forEach((d, idx) => {
    const y = pad.top + idx * rowH;
    const val = Number(d.value) || 0;
    const secVal = Number(d.secondaryValue) || 0;
    const totalVal = val + secVal;
    const barW = Math.max(val > 0 ? 4 : 0, (val / maxVal) * plotW);
    const secW = secVal > 0 ? Math.max(3, (secVal / maxVal) * plotW) : 0;
    const isSelected = opts.activeKey !== undefined && opts.activeKey !== null && d.key === opts.activeKey;
    const cls =
      d.tone === "alert"
        ? "chart-bar-alert"
        : d.tone === "good"
          ? "chart-bar-good"
          : d.tone === "muted"
            ? "chart-bar-muted"
            : "chart-bar-accent";

    const rowG = interactive
      ? svgEl("g", {
          role: "button",
          tabindex: "0",
          class: `chart-row-interactive${isSelected ? " is-selected" : ""}`,
          "aria-pressed": isSelected ? "true" : "false",
          "aria-label": `${d.label}: ${d.valueLabel || totalVal}${isSelected ? " (active filter)" : ""}`,
        })
      : svgEl("g", {});

    if (interactive) {
      rowG.appendChild(
        svgEl("rect", {
          x: 2,
          y: y + 1,
          width: w - 4,
          height: rowH - 2,
          rx: 5,
          class: "chart-row-hit",
        })
      );
      const trigger = () => opts.onSelect(d);
      rowG.addEventListener("click", trigger);
      rowG.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          trigger();
        }
      });
    }

    const barH = Math.min(18, Math.max(12, rowH - 10));
    const barY = y + Math.round((rowH - barH) / 2);
    const textY = y + Math.round(rowH / 2) + 4;

    rowG.appendChild(
      svgEl("text", { x: pad.left - 8, y: textY, "text-anchor": "end", class: "chart-axis-text" }, d.label)
    );
    if (opts.dimZero && totalVal <= 0) {
      rowG.appendChild(svgEl("line", { x1: pad.left, y1: y + Math.round(rowH / 2), x2: pad.left + plotW, y2: y + Math.round(rowH / 2), class: "chart-grid-line" }));
      rowG.appendChild(
        svgEl("text", { x: pad.left + plotW + 8, y: textY, "text-anchor": "start", class: "chart-sub-text" }, d.valueLabel || "$0")
      );
    } else {
      rowG.appendChild(svgEl("rect", { x: pad.left, y: barY, width: plotW, height: barH, rx: 4, class: "chart-track-bg" }));
      if (barW > 0) {
        rowG.appendChild(svgEl("rect", { x: pad.left, y: barY, width: barW, height: barH, rx: 4, class: cls }));
      }
      if (secW > 0) {
        const clampedSecW = Math.min(secW, Math.max(0, plotW - barW));
        if (clampedSecW > 0) {
          rowG.appendChild(
            svgEl("rect", {
              x: pad.left + barW + (barW > 0 ? 1 : 0),
              y: barY,
              width: clampedSecW,
              height: barH,
              rx: 3,
              class: d.secondaryClass || "chart-bar-secondary",
            })
          );
        }
      }
      rowG.appendChild(
        svgEl("text", { x: pad.left + plotW + 8, y: textY, "text-anchor": "start", class: "chart-val-text" }, d.valueLabel || String(totalVal))
      );
    }
    svg.appendChild(rowG);
  });

  return svg;
}

/**
 * Interactive Visual Timeline Strip for upcoming regulatory deadlines (0..180d horizon).
 */
export function renderTimelineStrip(items, opts = {}) {
  const w = opts.width || 760;
  const h = opts.height || 138;
  const pad = { top: 20, right: 24, bottom: 28, left: 24 };
  const plotW = w - pad.left - pad.right;
  const axisY = h - pad.bottom;
  const maxDays = Math.max(30, opts.maxDays || 180);
  const interactive = typeof opts.onSelect === "function";

  const svg = makeBaseSvg(
    w,
    h,
    opts.title || "Upcoming deadlines timeline",
    opts.desc || "",
    "rw-svg-chart rw-timeline-svg",
    interactive
  );

  // Horizontal timeline baseline + horizon guide ticks (Today, +30d, +60d, +90d, +180d)
  svg.appendChild(svgEl("line", { x1: pad.left, y1: axisY, x2: w - pad.right, y2: axisY, class: "chart-zero-line" }));
  const ticks = [0, 30, 60, 90, 120, 150, 180].filter((d) => d <= maxDays);
  for (const d of ticks) {
    const x = pad.left + (d / maxDays) * plotW;
    svg.appendChild(svgEl("line", { x1: x, y1: axisY - 4, x2: x, y2: axisY + 5, class: "chart-grid-line" }));
    svg.appendChild(
      svgEl(
        "text",
        { x, y: axisY + 19, "text-anchor": d === 0 ? "start" : d === maxDays ? "end" : "middle", class: "chart-sub-text" },
        d === 0 ? "Today" : `+${d}d`
      )
    );
  }

  // Place markers across 3 staggered lanes so nearby deadlines never collide visually
  const laneYs = [axisY - 22, axisY - 50, axisY - 78];
  const laneLastX = [-999, -999, -999];
  const visible = items
    .filter((it) => Number.isFinite(it.daysAway) && it.daysAway >= 0 && it.daysAway <= maxDays)
    .sort((a, b) => a.daysAway - b.daysAway);

  for (const it of visible) {
    const x = pad.left + (it.daysAway / maxDays) * plotW;
    let chosenLane = 0;
    for (let l = 0; l < laneYs.length; l += 1) {
      if (x - laneLastX[l] >= 92) {
        chosenLane = l;
        break;
      }
      if (laneLastX[l] < laneLastX[chosenLane]) chosenLane = l;
    }
    const y = laneYs[chosenLane];
    laneLastX[chosenLane] = x;

    const dotClass =
      it.tone === "soon"
        ? "chart-dot-alert"
        : it.tone === "compute"
          ? "chart-dot-accent"
          : "chart-dot-power";

    const g = interactive
      ? svgEl("g", {
          role: "button",
          tabindex: "0",
          class: "chart-timeline-node",
          "aria-label": `${it.dateLabel}: ${it.agency} — ${it.fullTitle}`,
        })
      : svgEl("g", { class: "chart-timeline-node" });

    g.appendChild(svgEl("line", { x1: x, y1: y + 5, x2: x, y2: axisY, class: "chart-stem-line" }));
    g.appendChild(svgEl("circle", { cx: x, cy: y, r: 5.5, class: dotClass }));

    // Compact agency + date pill label when space allows
    const shortLbl = `${it.agency} (${it.dateLabel})`;
    const anchor = x > w - 125 ? "end" : "start";
    const textX = anchor === "end" ? x - 9 : x + 9;
    g.appendChild(svgEl("text", { x: textX, y: y + 3.5, "text-anchor": anchor, class: "chart-axis-text" }, shortLbl));

    if (interactive) {
      const trigger = () => opts.onSelect(it);
      g.addEventListener("click", trigger);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          trigger();
        }
      });
    }
    svg.appendChild(g);
  }

  return svg;
}

/**
 * Mount a collapsible visual chart panel with a persistent Hide/Show chart button
 * (stored per chartKey in localStorage so users can keep charts tucked away while browsing tables).
 */
export function mountVisualStrip(host, { chartKey, title, legendNodes = [], chartEl }) {
  host.replaceChildren();
  const storageKey = `cprw-chart-hidden-${chartKey}`;
  let isHidden = false;
  try {
    isHidden = localStorage.getItem(storageKey) === "1";
  } catch {
    isHidden = false;
  }

  const head = document.createElement("div");
  head.className = "visual-strip-head";
  const h3 = document.createElement("h3");
  h3.className = "visual-strip-title";
  h3.textContent = title;
  head.appendChild(h3);

  const right = document.createElement("div");
  right.className = "visual-strip-controls";

  const legend = document.createElement("div");
  legend.className = "visual-strip-legend";
  for (const n of legendNodes) legend.appendChild(n);
  right.appendChild(legend);

  const bodyId = `${host.id || chartKey}-body`;
  const body = document.createElement("div");
  body.id = bodyId;
  body.className = "visual-strip-body";
  body.tabIndex = 0;
  body.setAttribute("aria-label", `${title} chart`);
  if (chartEl) body.appendChild(chartEl);

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "btn btn-subtle btn-sm visual-toggle-btn";
  toggleBtn.setAttribute("aria-controls", bodyId);

  const sync = () => {
    body.classList.toggle("hidden", isHidden);
    legend.classList.toggle("hidden", isHidden);
    host.classList.toggle("is-collapsed", isHidden);
    toggleBtn.setAttribute("aria-expanded", isHidden ? "false" : "true");
    toggleBtn.textContent = isHidden ? "Show chart ▾" : "Hide chart ▴";
  };

  toggleBtn.addEventListener("click", () => {
    isHidden = !isHidden;
    try {
      if (isHidden) localStorage.setItem(storageKey, "1");
      else localStorage.removeItem(storageKey);
    } catch {
      // ignore storage quota/privacy restrictions
    }
    sync();
  });

  right.appendChild(toggleBtn);
  head.appendChild(right);
  host.append(head, body);
  sync();
}
