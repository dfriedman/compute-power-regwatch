/**
 * Compute & Power RegWatch — Live Compute Price Anchor Strip (Silicon Data H100 & B200).
 * Mounted at the top of Compute Markets -> Compute Venues (#matrix?sub=venues)
 * with collapsible 30D / 90D / All SVG trend chart and 1-click jump to GPU Hedge Sim.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { mountVisualStrip, renderLineChart } from "./charts.js?v=20261226k";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeExternalLink(url, label, className = "") {
  const a = document.createElement("a");
  if (className) a.className = className;
  a.href = typeof url === "string" && url.startsWith("https://") ? url : "#";
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = label;
  return a;
}

function fmtDelta(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return "";
  const n = Number(pct);
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}% 30d`;
}

function fmtShortDate(iso) {
  if (!iso || iso.length < 10) return iso || "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  try {
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(y, m - 1, d))
    );
  } catch {
    return iso.slice(5);
  }
}

export function renderComputePriceStrip(priceDoc) {
  const series = (priceDoc && priceDoc.series) || {};
  const h100All = Array.isArray(series.h100) ? series.h100 : [];
  const b200All = Array.isArray(series.b200) ? series.b200 : [];
  if (!h100All.length && !b200All.length) return null;

  const latest = (priceDoc && priceDoc.latest) || {};
  const hLat = latest.h100 || {};
  const bLat = latest.b200 || {};
  const sources = (priceDoc && priceDoc.sources) || {};

  const card = el("div", "visual-strip-card compute-price-card");
  card.id = "compute-price-anchor";

  // Compact single-line benchmark readout bar (no KPI stat boxes)
  const tickerBar = el("div", "compute-ticker-bar");

  const quotes = el("div", "compute-ticker-quotes");
  if (hLat.price !== null && hLat.price !== undefined) {
    const hItem = el("span", "compute-ticker-item");
    hItem.appendChild(el("strong", "", `H100 (SDH100RT): $${Number(hLat.price).toFixed(2)}/hr`));
    const d30 = fmtDelta(hLat.change30dPct);
    if (d30) hItem.appendChild(el("span", "compute-ticker-delta", ` · ${d30}`));
    quotes.appendChild(hItem);
  }
  if (bLat.price !== null && bLat.price !== undefined) {
    const bItem = el("span", "compute-ticker-item");
    bItem.appendChild(el("strong", "", `B200 (SDB200RT): $${Number(bLat.price).toFixed(2)}/hr`));
    const d30 = fmtDelta(bLat.change30dPct);
    if (d30) bItem.appendChild(el("span", "compute-ticker-delta", ` · ${d30}`));
    quotes.appendChild(bItem);
  }
  if (latest.b200ToH100Ratio) {
    quotes.appendChild(el("span", "compute-ticker-meta", `B200/H100: ${Number(latest.b200ToH100Ratio).toFixed(2)}×`));
  }
  if (priceDoc.asOfDate) {
    quotes.appendChild(el("span", "compute-ticker-meta", `As of ${priceDoc.asOfDate}${priceDoc.stale ? " (cached)" : ""}`));
  }

  const actions = el("div", "compute-ticker-actions");
  const simLink = el("a", "btn btn-outline btn-sm", "Model in GPU Hedge Sim →");
  simLink.href = "#exposure?mode=calculator&sub=hedge&market=compute";
  actions.appendChild(simLink);
  if (sources.h100 && sources.h100.url) {
    actions.appendChild(safeExternalLink(sources.h100.url, "Silicon Data ↗", "source-link"));
  }

  tickerBar.append(quotes, actions);

  let activeWindow = "30"; // "30" | "90" | "all"
  const stripHost = el("div", "compute-price-strip-host");

  const buildWindowedSeries = (winDays) => {
    // Align dates across H100 and B200 over the common window
    const hMap = new Map(h100All.map((r) => [r.date, Number(r.price)]));
    const bMap = new Map(b200All.map((r) => [r.date, Number(r.price)]));
    const allDates = Array.from(new Set([...hMap.keys(), ...bMap.keys()])).sort();
    const sliced = winDays === "all" ? allDates : allDates.slice(-Number(winDays));

    const hVals = [];
    const bVals = [];
    let lastH = h100All.length ? Number(h100All[0].price) : 0;
    let lastB = b200All.length ? Number(b200All[0].price) : 0;
    for (const d of sliced) {
      if (hMap.has(d)) lastH = hMap.get(d);
      if (bMap.has(d)) lastB = bMap.get(d);
      hVals.push(lastH);
      bVals.push(lastB);
    }

    // Sparse x-axis labels (5 evenly spaced dates) so text never collides
    const xLabels = sliced.map((d, idx) => {
      if (sliced.length <= 6) return fmtShortDate(d);
      const step = Math.max(1, Math.floor((sliced.length - 1) / 4));
      if (idx === 0 || idx === sliced.length - 1 || idx % step === 0) return fmtShortDate(d);
      return "";
    });

    const seriesList = [];
    if (b200All.length) {
      seriesList.push({
        label: `B200 (SDB200RT · $${Number(bLat.price || 0).toFixed(2)}/hr)`,
        values: bVals,
        lineClass: "chart-line-accent",
        dotClass: "chart-dot-accent",
        legendClass: "chart-bar-accent",
      });
    }
    if (h100All.length) {
      seriesList.push({
        label: `H100 (SDH100RT · $${Number(hLat.price || 0).toFixed(2)}/hr)`,
        values: hVals,
        lineClass: "chart-line-good",
        dotClass: "chart-dot-good",
        legendClass: "chart-bar-good",
      });
    }
    return { seriesList, xLabels, count: sliced.length };
  };

  const paintChart = () => {
    stripHost.replaceChildren();
    const { seriesList, xLabels } = buildWindowedSeries(activeWindow);

    const winToggle = el("div", "segmented-toggle");
    winToggle.setAttribute("role", "group");
    winToggle.setAttribute("aria-label", "Select GPU price chart timeframe");
    for (const [id, lbl] of [
      ["30", "30D"],
      ["90", "90D"],
      ["all", "All"],
    ]) {
      const btn = el("button", `segmented-btn${activeWindow === id ? " active" : ""}`, lbl);
      btn.type = "button";
      btn.dataset.priceWindow = id;
      btn.setAttribute("aria-pressed", activeWindow === id ? "true" : "false");
      btn.addEventListener("click", () => {
        activeWindow = id;
        paintChart();
      });
      winToggle.appendChild(btn);
    }

    const svg = renderLineChart(seriesList, {
      title: "Silicon Data daily H100 and B200 GPU rental indices ($/GPU-hr)",
      desc: "Daily on-demand GPU rental benchmark prices from Silicon Data for H100 (SDH100RT) and B200 (SDB200RT).",
      width: 680,
      height: 220,
      xLabels,
      formatY: (v) => `$${v.toFixed(2)}`,
      hideDotsThreshold: 20,
    });

    const chartBodyWrap = el("div", "compute-price-body");
    chartBodyWrap.append(tickerBar, svg);

    mountVisualStrip(stripHost, {
      chartKey: "compute-gpu-prices",
      title: "Live GPU Rental Benchmarks — Silicon Data (SDH100RT / SDB200RT)",
      legendNodes: [winToggle],
      chartEl: chartBodyWrap,
    });
  };

  paintChart();
  card.appendChild(stripHost);
  return card;
}
