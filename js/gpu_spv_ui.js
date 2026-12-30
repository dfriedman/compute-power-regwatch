/**
 * Compute & Power RegWatch — Interactive GPU SPV Amortization, Contract-Tail &
 * Residual-Value Waterfall UI (v1.6 — P0/P1/P2 UX & Usability Polish).
 *
 * Strictly XSS-safe (createElement / createElementNS / textContent only; zero innerHTML).
 * Math engine unchanged from Stage 4 PASS v1.4 (scripts/model_gpu_spv.py <-> js/gpu_spv_model.js).
 * Hydrates facility sizes, spreads, maturities, min DSCRs & URLs from data/credit_deals.json
 * and Q3 2026 (Sep 30) ASC 820 BDC marks from data/bdc_private_credit.json.
 */

import {
  DEFAULT_GPU_SPV_INPUTS,
  FACILITY_ORDER,
  FACILITY_PROFILES,
  buildResidualSensitivityGrid,
  comparisonToCsv,
  computeGpuSpvModel,
  normalizeGpuSpvInputs,
  resolveFacility,
  runFacilityComparison,
  scheduleToCsv,
} from "./gpu_spv_model.js?v=20261230d";
import {
  renderHorizontalBarChart,
  renderWaterfallChart,
} from "./charts.js?v=20261230d";
import { triggerDownload } from "./csv.js?v=20261230d";
import { createShareButton } from "./share.js?v=20261230d";

const SVG_NS = "http://www.w3.org/2000/svg";

const RECOURSE_LABELS = {
  unconditional: "Unconditional Parent",
  limited_bad_acts: "Bad-Acts Only (SPV)",
  limited_remarketing: "Remarketing Cap",
  corporate_all_assets: "Corp. All-Assets",
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function abbrEl(term, titleText) {
  const node = document.createElement("abbr");
  node.className = "gpu-abbr";
  node.title = titleText;
  node.textContent = term;
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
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

function fmtUsdM(val, decimals = 1) {
  if (val === null || val === undefined) return "N/A";
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  return `${sign}$${abs.toFixed(decimals)}M`;
}

function fmtSignedUsdM(val, decimals = 1) {
  if (val === null || val === undefined) return "N/A";
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return "$0";
  return n > 0 ? `+${fmtUsdM(n, decimals)}` : fmtUsdM(n, decimals);
}

/** Format >= $1,000M inside engine status strings as $X.XXB for consistent display scale (U2). */
function fmtStatusLabel(label) {
  return String(label || "").replace(/\$(\d{4,}(?:\.\d+)?)M\b/g, (_m, numStr) => fmtUsdM(Number(numStr)));
}

function fmtDscr(val) {
  if (val === null || val === undefined) return "N/A";
  return `${Number(val).toFixed(2)}x`;
}

function fmtTailRateHr(val, status = "ok") {
  if (status === "debt_paid_off") return "N/A (Debt Paid Off)";
  if (val === null || val === undefined || status === "no_tail") return "N/A (No Tail)";
  return `$${Number(val).toFixed(2)}/GPU-hr`;
}

function fmtRecourse(code) {
  return RECOURSE_LABELS[code] || String(code || "");
}

function statusBadgeClass(status) {
  if (
    status === "spv_lender_loss" ||
    status === "holdco_guarantee_call" ||
    status === "corporate_refi_shortfall" ||
    status === "payment_shortfall" ||
    status === "dscr_event_of_default"
  ) {
    return "status-alert";
  }
  if (status === "ltc_breach" || status === "cash_trap" || status === "renewal_prepay_triggered") {
    return "status-pending";
  }
  return "status-adopted";
}

function verdictToneClass(status) {
  const cls = statusBadgeClass(status);
  if (cls === "status-alert") return "is-alert";
  if (cls === "status-pending") return "is-warn";
  return "is-ok";
}

function formatTailQuarterWindow(amortQuarters, anchorContractQuarters, delayQuarters) {
  const anchorEnd = Math.min(amortQuarters, anchorContractQuarters);
  const tailStartIdx = Math.max(delayQuarters, anchorEnd);
  const tailQ = Math.max(0, amortQuarters - tailStartIdx);
  if (tailQ === 0) return { tailQ: 0, range: "", label: "0Q uncontracted tail" };
  const range = `Q${tailStartIdx + 1}–Q${amortQuarters}`;
  return { tailQ, range, label: `${range} (${tailQ}Q tail)` };
}

const GPU_SPV_PRESETS = [
  {
    id: "crwv_ddtl55_base",
    kicker: "CoreWeave DDTL 5.5 ($2.6B)",
    question: "What happens when a 3-yr contract ends with 18 months of loan left?",
    patch: {
      facilityId: "crwv_ddtl_55",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.crwv_ddtl_55.defaults,
    },
  },
  {
    id: "crwv_ddtl55_shock",
    kicker: "Delay + GPU Price Shock",
    question: "What if power is 6 months late AND post-contract GPU prices fall 60%?",
    patch: {
      facilityId: "crwv_ddtl_55",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.crwv_ddtl_55.defaults,
      energizationDelayQuarters: 2,
      tailRateHaircutPct: 60.0,
      siliconEconomicLifeYrs: 3.0,
      secondaryMarketHaircutPct: 45.0,
    },
  },
  {
    id: "crwv_ddtl45_nonrecourse",
    kicker: "CoreWeave DDTL 4.5 · Illus. 14Q",
    question: "Why do lenders lose $88M on DDTL 4.5 when they lose $0 on DDTL 5.5?",
    patch: {
      facilityId: "crwv_ddtl_45",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.crwv_ddtl_45.defaults,
    },
  },
  {
    id: "iren_hw3_termination",
    kicker: "IREN Hardware 3 ($3.6B)",
    question: "What happens if Microsoft walks away from an IREN tranche in Year 3?",
    patch: {
      facilityId: "iren_hw3",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.iren_hw3.defaults,
      anchorContractQuarters: 12,
      tailRateHaircutPct: 55.0,
      siliconEconomicLifeYrs: 3.5,
      irenTrancheTerminated: true,
    },
  },
];

function buildPlainEnglishVerdict(res) {
  const f = res.facility;
  const filed = f.filed;
  const inp = res.inputs;
  const s = res.sizing;
  const w = res.waterfallSummary;
  const e = res.contractExpirySnapshot;
  const m = res.maturityRecovery;
  const isCorp = filed.parentGuarantee === "corporate_all_assets";

  const delayNote = inp.energizationDelayQuarters > 0
    ? ` After a ${inp.energizationDelayQuarters}-quarter energization delay ($0 revenue while debt accrues), `
    : " ";
  const resaleMatNote = m.liquidationValAtMaturityM < 0.05
    ? `${fmtUsdM(m.liquidationValAtMaturityM)} after ${inp.siliconEconomicLifeYrs.toFixed(1)}-yr econ. life`
    : fmtUsdM(m.liquidationValAtMaturityM);

  let sentence1;
  if (isCorp) {
    sentence1 = `${f.shortLabel} is a ${m.horizonQuarters}-quarter corporate bullet bridge (not an SPV) maturing at Q${m.horizonQuarters} with ${fmtUsdM(m.unpaidClaimM)} due.${delayNote}Against ${fmtUsdM(m.liquidationValAtMaturityM)} in distressed Year ${m.horizonYears.toFixed(1)} GPU resale value, the co-borrowers face a ${fmtUsdM(m.totalHoldcoCallsM)} Corporate Refi Gap.`;
  } else if (e.totalClaimAtExpiryM <= 1e-3) {
    sentence1 = `On ${f.shortLabel}, anchor cash flows fully retire the loan by Q${e.expiryQuarter} (Yr ${e.expiryYears.toFixed(1)})—leaving $0 debt exposed to post-contract GPU rental rates or used hardware resale values.`;
  } else {
    sentence1 = `When ${f.shortLabel}'s ${e.expiryYears.toFixed(1)}-year anchor contract ends at Q${e.expiryQuarter}, ${fmtUsdM(e.totalClaimAtExpiryM)} (${e.debtAtExpiryPctPrincipal.toFixed(1)}% of principal) is still unpaid.${delayNote}`;
    if (s.tailQuarters > 0) {
      const tw = formatTailQuarterWindow(m.horizonQuarters, inp.anchorContractQuarters, inp.energizationDelayQuarters);
      const withWord = inp.energizationDelayQuarters > 0 ? "with" : "With";
      sentence1 += `${withWord} post-contract ${tw.range} GPU rental rates modeled ${inp.tailRateHaircutPct.toFixed(0)}% lower ($${s.tailRatePerGpuHr.toFixed(2)}/GPU-hr) across the ${s.tailQuarters}-quarter tail, `;
    }
    if (f.id === "crwv_ddtl_55" && e.renewalPrepayRequiredM > 0) {
      const sameResize = Math.abs(e.renewalPrepayRequiredM - e.renewalPrepayInverseOrderM) < 0.05;
      sentence1 += sameResize
        ? `Ex. 10.1's 1.35x renewal test forces a ${fmtUsdM(e.renewalPrepayRequiredM)} resizing paydown (identical under pro-rata and s.2.09(b)(vi) inverse-order).`
        : `Ex. 10.1's 1.35x renewal test forces a ${fmtUsdM(e.renewalPrepayRequiredM)} pro-rata resizing paydown (${fmtUsdM(e.renewalPrepayInverseOrderM)} under the s.2.09(b)(vi) inverse-order alternative).`;
    } else if (m.spvLenderLossM > 0) {
      sentence1 += `the non-recourse SPV runs short at Q${m.horizonQuarters} maturity (resale ${resaleMatNote}), leaving ${fmtUsdM(m.spvLenderLossM)} of unpaid loss on SPV lenders (parent guarantee covers bad acts only).`;
    } else if (m.totalHoldcoCallsM > 0) {
      sentence1 += `tail cash flows and Q${m.horizonQuarters} maturity hardware resale (${resaleMatNote}) fall short—shifting ${fmtUsdM(m.totalHoldcoCallsM)} onto ${w.lossBearer} while SPV lenders recover 100%.`;
    } else {
      sentence1 += `remaining tail cash flows retire the balance with $0 maturity loss (Q${e.expiryQuarter} walk-away collateral cushion: ${fmtSignedUsdM(e.expiryCollateralCushionM)}).`;
    }
  }

  let sentence2;
  if (isCorp) {
    sentence2 = `Recourse sits directly on Nebius Group N.V. and its US/Dutch subsidiaries (senior secured all-assets) rather than a ring-fenced SPV.`;
  } else if (f.id === "crwv_ddtl_55" && m.totalHoldcoCallsM > 0) {
    const parts = [];
    if (w.cumInterimHoldcoCallsM > 0) parts.push(`${fmtUsdM(w.cumInterimHoldcoCallsM)} as-due during delay/shortfall`);
    if (w.renewalResizingCallM > 0) parts.push(`${fmtUsdM(w.renewalResizingCallM)} at Q${e.expiryQuarter} renewal`);
    if (w.maturityHoldcoCallM > 0) parts.push(`${fmtUsdM(w.maturityHoldcoCallM)} at Q${m.horizonQuarters} maturity`);
    const diffInvCall = e.renewalInverseHoldcoCallM > 0 && Math.abs(w.renewalResizingCallM - e.renewalInverseHoldcoCallM) >= 0.05;
    const invClause = diffInvCall ? `; ${fmtUsdM(e.renewalInverseHoldcoCallM)} renewal call under inverse-order` : "";
    sentence2 = `Because CoreWeave, Inc. unconditionally guarantees DDTL 5.5, HoldCo writes a ${fmtUsdM(m.totalHoldcoCallsM)} check (${parts.join(" + ")}${invClause}) and SPV lenders lose $0.`;
  } else if (f.id === "iren_hw3" && inp.irenTrancheTerminated) {
    sentence2 = `Because the Microsoft tranche-termination toggle is ON, IREN's Limited Remarketing Guarantee absorbs the ${fmtUsdM(m.totalHoldcoCallsM)} Q${m.horizonQuarters} maturity shortfall instead of SPV lenders (at Q${e.expiryQuarter} expiry, resale value is still ${fmtUsdM(e.liquidationValAtExpiryM)}).`;
  } else if (m.spvLenderLossM > 0) {
    sentence2 = `Break-even tail GPU rate for 1.00x debt service is ${fmtTailRateHr(m.breakevenTailRate100x, m.breakevenTailStatus)}; at Q${e.expiryQuarter} expiry, GAAP still carries the GPUs at ${fmtUsdM(e.gaapNbvAtExpiryM)} vs. ${fmtUsdM(e.liquidationValAtExpiryM)} distressed resale.`;
  } else {
    sentence2 = `At Q${e.expiryQuarter} expiry, GAAP carries the cluster at ${fmtUsdM(e.gaapNbvAtExpiryM)} (${filed.gaapUsefulLifeYrs.toFixed(0)}-yr life) vs. ${fmtUsdM(e.liquidationValAtExpiryM)} distressed resale (${inp.siliconEconomicLifeYrs.toFixed(1)}-yr economic life, -${inp.secondaryMarketHaircutPct.toFixed(0)}% cut).`;
  }

  return `${sentence1} ${sentence2}`;
}

function renderMismatchTimeline(res) {
  const filed = res.facility.filed;
  const inp = res.inputs;
  const s = res.sizing;
  const e = res.contractExpirySnapshot;
  const m = res.maturityRecovery;

  const gaapLife = Number(filed.gaapUsefulLifeYrs || 6.0);
  const econLife = Number(inp.siliconEconomicLifeYrs || 4.0);
  const loanYrs = Number(m.horizonYears || inp.amortQuarters / 4.0);
  const delayYrs = inp.energizationDelayQuarters / 4.0;
  const expiryYrs = Number(e.expiryYears || s.anchorEndQuarter / 4.0);
  const maxYrs = Math.max(6.0, Math.ceil(Math.max(loanYrs, gaapLife, econLife, expiryYrs)));

  const W = 780;
  const H = 152;
  const leftX = 148;
  const rightPad = 24;
  const plotW = W - leftX - rightPad;
  const xOf = (yr) => leftX + (Math.max(0, Math.min(maxYrs, yr)) / maxYrs) * plotW;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "gpu-timeline-svg",
    role: "img",
    "aria-label": `Three-track mismatch timeline for ${res.facility.shortLabel}: Loan ${loanYrs.toFixed(1)} yrs, Anchor Contract ${expiryYrs.toFixed(1)} yrs, Economic Chip Life ${econLife.toFixed(1)} yrs vs GAAP ${gaapLife.toFixed(0)} yrs`,
  });

  // Year vertical gridlines & axis labels
  for (let yr = 0; yr <= maxYrs; yr += 1) {
    const x = xOf(yr);
    svg.appendChild(svgEl("line", {
      x1: x.toFixed(1),
      y1: 18,
      x2: x.toFixed(1),
      y2: 124,
      stroke: "currentColor",
      "stroke-opacity": yr === 0 ? "0.28" : "0.12",
      "stroke-dasharray": yr === 0 ? "none" : "3 3",
    }));
    svg.appendChild(svgEl("text", {
      x: x.toFixed(1),
      y: 142,
      "text-anchor": "middle",
      class: "gpu-tl-axis",
    }, `Yr ${yr}`));
  }

  const tracks = [
    { y: 24, label: "1. Loan Term" },
    { y: 60, label: "2. Anchor vs. Tail" },
    { y: 96, label: "3. Chip Value Life" },
  ];
  for (const t of tracks) {
    svg.appendChild(svgEl("text", {
      x: leftX - 12,
      y: t.y + 15,
      "text-anchor": "end",
      class: "gpu-tl-label",
    }, t.label));
  }

  // Track 1: Loan Term bar (U5: singular "1 yr" + outside label if narrow 1-yr bar!)
  const loanW = Math.max(4, xOf(loanYrs) - xOf(0));
  svg.appendChild(svgEl("rect", {
    x: xOf(0).toFixed(1),
    y: 24,
    width: loanW.toFixed(1),
    height: 22,
    rx: 5,
    class: "gpu-tl-bar-loan",
  }));
  const loanYrNum = loanYrs.toFixed(2).replace(/\.00$/, "");
  const yrUnit = Math.abs(loanYrs - 1.0) < 1e-6 ? "yr" : "yrs";
  const loanLabel = `${loanYrNum} ${yrUnit} (${m.horizonQuarters}Q · ${fmtUsdM(s.principalM, 0)})`;
  if (loanW >= 155) {
    svg.appendChild(svgEl("text", {
      x: (xOf(0) + 8).toFixed(1),
      y: 39,
      class: "gpu-tl-bar-text",
    }, loanLabel));
  } else {
    svg.appendChild(svgEl("text", {
      x: (xOf(0) + loanW + 8).toFixed(1),
      y: 39,
      class: "gpu-tl-outside-text",
    }, loanLabel));
  }

  // Track 2: Delay + Active Anchor + Uncontracted Tail
  if (delayYrs > 0) {
    const dW = Math.max(4, xOf(delayYrs) - xOf(0));
    svg.appendChild(svgEl("rect", {
      x: xOf(0).toFixed(1),
      y: 60,
      width: dW.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-delay",
    }));
    if (dW > 56) {
      svg.appendChild(svgEl("text", {
        x: (xOf(0) + dW / 2).toFixed(1),
        y: 75,
        "text-anchor": "middle",
        class: "gpu-tl-bar-text",
      }, `${inp.energizationDelayQuarters}Q Delay`));
    }
  }
  const activeStart = Math.min(delayYrs, expiryYrs);
  if (expiryYrs > activeStart + 1e-6) {
    const aW = Math.max(4, xOf(expiryYrs) - xOf(activeStart));
    svg.appendChild(svgEl("rect", {
      x: xOf(activeStart).toFixed(1),
      y: 60,
      width: aW.toFixed(1),
      height: 22,
      rx: 5,
      class: "gpu-tl-bar-anchor",
    }));
    if (aW >= 78) {
      svg.appendChild(svgEl("text", {
        x: (xOf(activeStart) + 8).toFixed(1),
        y: 75,
        class: "gpu-tl-bar-text",
      }, aW > 120 ? `Contracted (${s.activeAnchorQuarters}Q)` : `${s.activeAnchorQuarters}Q`));
    } else if (s.tailQuarters === 0) {
      svg.appendChild(svgEl("text", {
        x: (xOf(expiryYrs) + 8).toFixed(1),
        y: 75,
        class: "gpu-tl-outside-text",
      }, `Contracted (${s.activeAnchorQuarters}Q · 0Q tail)`));
    }
  }
  if (s.tailQuarters > 0 && loanYrs > expiryYrs + 1e-6) {
    const tailStart = Math.max(expiryYrs, delayYrs);
    const tW = Math.max(4, xOf(loanYrs) - xOf(tailStart));
    svg.appendChild(svgEl("rect", {
      x: xOf(tailStart).toFixed(1),
      y: 60,
      width: tW.toFixed(1),
      height: 22,
      rx: 5,
      class: "gpu-tl-bar-tail",
    }));
    if (tW >= 54) {
      svg.appendChild(svgEl("text", {
        x: (xOf(tailStart) + 7).toFixed(1),
        y: 75,
        class: "gpu-tl-bar-text",
      }, tW > 135 ? `Uncontracted Tail (${s.tailQuarters}Q, -${inp.tailRateHaircutPct.toFixed(0)}%)` : `${s.tailQuarters}Q Tail`));
    }
  }

  // Track 3: GAAP Book Outline vs. Economic Silicon Life (U5: keep GAAP label visible even when Econ >= GAAP!)
  const gaapW = Math.max(4, xOf(gaapLife) - xOf(0));
  const econW = Math.max(4, xOf(econLife) - xOf(0));
  if (gaapLife >= econLife) {
    svg.appendChild(svgEl("rect", {
      x: xOf(0).toFixed(1),
      y: 96,
      width: gaapW.toFixed(1),
      height: 22,
      rx: 5,
      class: "gpu-tl-bar-gaap",
    }));
    svg.appendChild(svgEl("rect", {
      x: xOf(0).toFixed(1),
      y: 96,
      width: econW.toFixed(1),
      height: 22,
      rx: 5,
      class: "gpu-tl-bar-econ",
    }));
  } else {
    svg.appendChild(svgEl("rect", {
      x: xOf(0).toFixed(1),
      y: 96,
      width: econW.toFixed(1),
      height: 22,
      rx: 5,
      class: "gpu-tl-bar-econ",
    }));
    svg.appendChild(svgEl("rect", {
      x: xOf(0).toFixed(1),
      y: 96,
      width: gaapW.toFixed(1),
      height: 22,
      rx: 5,
      class: "gpu-tl-bar-gaap-overlay",
    }));
  }
  svg.appendChild(svgEl("text", {
    x: (xOf(0) + 8).toFixed(1),
    y: 111,
    class: "gpu-tl-bar-text",
  }, `Economic ${econLife.toFixed(1)} yr`));

  if (gaapLife > econLife + 0.6) {
    const gapMid = xOf(econLife) + (xOf(gaapLife) - xOf(econLife)) / 2;
    svg.appendChild(svgEl("text", {
      x: gapMid.toFixed(1),
      y: 111,
      "text-anchor": "middle",
      class: "gpu-tl-gaap-text",
    }, `GAAP Book (${gaapLife.toFixed(0)} yr)`));
  } else {
    // Draw a crisp marker tick & text right beside/inside so GAAP Book (6 yr) never vanishes behind teal
    const gx = xOf(gaapLife);
    svg.appendChild(svgEl("line", {
      x1: gx.toFixed(1),
      y1: 93,
      x2: gx.toFixed(1),
      y2: 121,
      class: "gpu-tl-gaap-tick",
    }));
    svg.appendChild(svgEl("text", {
      x: (gx - 6).toFixed(1),
      y: 111,
      "text-anchor": "end",
      class: "gpu-tl-bar-text",
    }, `GAAP ${gaapLife.toFixed(0)} yr`));
  }

  // Vertical Expiry Cliff Marker
  if (expiryYrs > 0 && expiryYrs <= loanYrs + 1e-6) {
    const ex = xOf(expiryYrs);
    svg.appendChild(svgEl("line", {
      x1: ex.toFixed(1),
      y1: 16,
      x2: ex.toFixed(1),
      y2: 124,
      class: "gpu-tl-cliff-line",
    }));
    const anchorRight = ex > W - 185;
    svg.appendChild(svgEl("text", {
      x: (anchorRight ? ex - 6 : ex + 6).toFixed(1),
      y: 14,
      "text-anchor": anchorRight ? "end" : "start",
      class: "gpu-tl-cliff-label",
    }, `Expiry Q${e.expiryQuarter}: ${fmtUsdM(e.totalClaimAtExpiryM)} unpaid`));
  }

  return svg;
}

export function renderGpuSpvModelView(dealsDoc, bdcDoc, opts = {}) {
  const section = el("section", "matrix-section calc-section shell-model-section");
  section.id = "gpu-spv-model-section";

  const rawInitFid = opts.initialInputs && opts.initialInputs.facilityId;
  const initialFid = typeof rawInitFid === "string" && Object.prototype.hasOwnProperty.call(FACILITY_PROFILES, rawInitFid)
    ? rawInitFid
    : DEFAULT_GPU_SPV_INPUTS.facilityId;
  let inputs = normalizeGpuSpvInputs(
    {
      sofrPct: DEFAULT_GPU_SPV_INPUTS.sofrPct,
      ...FACILITY_PROFILES[initialFid].defaults,
      ...(opts.initialInputs || {}),
      facilityId: initialFid,
    },
    resolveFacility(initialFid, dealsDoc)
  );
  // U4: Keep initial UI prepayment synced to equity-buffer cap
  const initMaxPrepay = Math.max(0, Number((100 - inputs.ltcPct).toFixed(2)));
  let prepayUiCapped = inputs.prepaymentPctCapex > initMaxPrepay + 1e-6;
  if (prepayUiCapped) {
    inputs.prepaymentPctCapex = initMaxPrepay;
  }

  const rawInitTab = opts.initialInputs && opts.initialInputs.activeTab;
  let activeTab = (rawInitTab === "matrix" || rawInitTab === "ledger") ? rawInitTab : "overview";
  let lastResult = null;
  let lastComparison = [];

  const emitChange = () => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange({ ...inputs, activeTab });
    }
  };

  // Header
  const head = el("div", "calc-header-row");
  const titleWrap = el("div", "calc-title-wrap");
  const h2 = el("h2", "section-title", "GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall");
  const sub = el(
    "p",
    "section-sub",
    "When an AI cluster's anchor contract expires before its loan matures, how much debt is still left, what are the used GPUs worth, and who writes the check? Wired to 2026 SEC filings for CoreWeave DDTL 5.5 & 4.5, IREN Hardware 3, and Nebius."
  );
  titleWrap.append(h2, sub);

  const actionsWrap = el("div", "calc-header-actions");
  actionsWrap.appendChild(
    createShareButton({
      id: "gpu-spv-share-btn",
      label: "Copy scenario link",
      className: "btn btn-subtle btn-sm share-trigger-btn",
      ariaLabel: "Copy GPU SPV Waterfall scenario link",
      getShareData: () => ({
        url: window.location.href,
        title: `GPU SPV Waterfall: ${lastResult ? lastResult.facility.shortLabel : inputs.facilityId}`,
        text: lastResult
          ? `Modeled ${lastResult.facility.shortLabel}: ${fmtStatusLabel(lastResult.waterfallSummary.stressLabel)} (Q${lastResult.contractExpirySnapshot.expiryQuarter} claim ${fmtUsdM(lastResult.contractExpirySnapshot.totalClaimAtExpiryM)}) on Compute & Power RegWatch`
          : "GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall on Compute & Power RegWatch",
      }),
    })
  );
  const csvBtn = el("button", "btn btn-subtle btn-sm", "Export Waterfall CSV");
  csvBtn.type = "button";
  csvBtn.id = "gpu-spv-export-waterfall-btn";
  csvBtn.addEventListener("click", () => {
    if (!lastResult) return;
    triggerDownload(
      "\uFEFF" + scheduleToCsv(lastResult),
      `gpu-spv-waterfall-${inputs.facilityId}.csv`,
      "text/csv;charset=utf-8"
    );
  });
  const compCsvBtn = el("button", "btn btn-subtle btn-sm", "Export 4-Facility CSV");
  compCsvBtn.type = "button";
  compCsvBtn.id = "gpu-spv-export-comp-btn";
  compCsvBtn.addEventListener("click", () => {
    if (!lastComparison.length) return;
    triggerDownload(
      "\uFEFF" + comparisonToCsv(lastComparison),
      "gpu-spv-4facility-comparison.csv",
      "text/csv;charset=utf-8"
    );
  });
  const jsonBtn = el("button", "btn btn-subtle btn-sm", "Export JSON");
  jsonBtn.type = "button";
  jsonBtn.id = "gpu-spv-export-json-btn";
  jsonBtn.addEventListener("click", () => {
    if (!lastResult) return;
    triggerDownload(
      JSON.stringify({ result: lastResult, comparison: lastComparison }, null, 2),
      `gpu-spv-model-${inputs.facilityId}.json`,
      "application/json"
    );
  });
  actionsWrap.append(csvBtn, compCsvBtn, jsonBtn);
  head.append(titleWrap, actionsWrap);
  section.appendChild(head);

  // Quickstart Drawer (compact)
  const guideBox = el("details", "shell-guide-drawer");
  const guideSummary = el("summary", "shell-guide-summary", "New to this model? Read the 60-second guide (what it tests & how to read it)");
  const guideBody = el("div", "shell-guide-body");
  guideBody.appendChild(
    el(
      "p",
      "shell-guide-lead",
      "Pick one of the 4 question cards below, read The Bottom Line right underneath, then drag the 3 stress sliders (post-contract rental decline, power delay, economic chip life). Expand 'Customize Credit Agreement & Unit Economics' or switch tabs when you want the full analyst ledger."
    )
  );
  const guideGrid = el("div", "shell-guide-grid");
  const guideSteps = [
    ["1. Pick a Scenario Question", "Compare CoreWeave DDTL 5.5 (full HoldCo parent guarantee, 70% draw cap, s.2.09(b)(iii) renewal resizing) vs. DDTL 4.5 (non-recourse SPV, bad-acts-only guarantee) vs. IREN Hardware 3 (65% LTC trigger & Remarketing Guarantee) vs. Nebius ($3.5B 1-yr corporate bridge)."],
    ["2. Move the 3 Core Stress Levers", "Post-contract rental decline (active across the loan's uncontracted tail quarters, e.g. Q13–Q18 on DDTL 5.5 or Q15–Q20 on DDTL 4.5), power/energization delay (permanently eats into the fixed anchor contract), and economic silicon life (3–4 yr real obsolescence vs. 5–6 yr GAAP book)."],
    ["3. Switch Tabs to Go Deeper", "Overview shows the Three-Clock Mismatch timeline, KPIs, expiry charts & 4-facility comparison. Switch to Stress Matrix (4×4) or Quarterly Ledger for full arrears, reserve step-down, and HoldCo call detail."],
  ];
  for (const [stTitle, stDesc] of guideSteps) {
    const card = el("div", "shell-guide-card");
    card.append(el("strong", "shell-guide-card-title", stTitle), el("p", "shell-guide-card-desc", stDesc));
    guideGrid.appendChild(card);
  }
  guideBody.appendChild(guideGrid);
  guideBox.append(guideSummary, guideBody);
  section.appendChild(guideBox);

  // Question-Style Preset Cards
  const presetStrip = el("div", "shell-preset-strip");
  const presetButtons = [];
  for (const p of GPU_SPV_PRESETS) {
    const btn = el("button", "shell-preset-card");
    btn.type = "button";
    const preview = computeGpuSpvModel(dealsDoc, bdcDoc, p.patch);
    const kick = el("span", "shell-preset-kicker", p.kicker);
    const qEl = el("strong", "shell-preset-q", p.question);
    const stat = el(
      "span",
      "shell-preset-stat",
      `Expiry Claim ${fmtUsdM(preview.contractExpirySnapshot.totalClaimAtExpiryM)} · ${fmtStatusLabel(preview.waterfallSummary.stressLabel)}`
    );
    btn.append(kick, qEl, stat);
    btn.addEventListener("click", () => {
      prepayUiCapped = false;
      inputs = normalizeGpuSpvInputs(
        {
          sofrPct: DEFAULT_GPU_SPV_INPUTS.sofrPct,
          ...FACILITY_PROFILES[p.patch.facilityId].defaults,
          ...p.patch,
        },
        resolveFacility(p.patch.facilityId, dealsDoc)
      );
      syncControlsFromInputs();
      emitChange();
      renderOutputs();
    });
    presetButtons.push({ btn, patch: p.patch });
    presetStrip.appendChild(btn);
  }
  section.appendChild(presetStrip);

  // P1: Above-the-Fold Verdict & Collapsible Legal Caveats placed RIGHT BELOW Presets!
  const verdictHost = el("div", "gpu-verdict-host");
  const disclosureHost = el("div", "shell-disclosure-host");
  section.append(verdictHost, disclosureHost);

  // Controls Panel: Facility Selector + 3 Big Stress Levers on top, 14 Structural Knobs Organized in Drawer
  const controlsPanel = el("div", "calc-controls-panel shell-controls-panel");
  const controlsMap = {};
  const sliderMap = {};
  let tailRateHintEl = null;
  let tailUtilHintEl = null;
  let prepayHintEl = null;

  const makeField = (labelText, inputEl, hintText = "") => {
    const wrap = el("label", "calc-field");
    wrap.appendChild(el("span", "calc-field-label", labelText));
    wrap.appendChild(inputEl);
    const hintNode = hintText ? el("span", "calc-field-hint", hintText) : null;
    if (hintNode) wrap.appendChild(hintNode);
    return { wrap, hintNode };
  };

  const commitNormalizedInputs = () => {
    const rawPrepay = Number(inputs.prepaymentPctCapex);
    inputs = normalizeGpuSpvInputs(inputs, resolveFacility(inputs.facilityId, dealsDoc));
    // U4: Write back equity-buffer prepayment cap so UI field & URL match engine math
    const maxPrepay = Math.max(0, Number((100 - inputs.ltcPct).toFixed(2)));
    prepayUiCapped = Number.isFinite(rawPrepay) && rawPrepay > maxPrepay + 1e-6;
    if (inputs.prepaymentPctCapex > maxPrepay + 1e-6) {
      inputs.prepaymentPctCapex = maxPrepay;
    }
    syncControlsFromInputs();
    emitChange();
    renderOutputs();
  };

  const makeNumInput = (key, min, max, step, isInt = false) => {
    const inp = el("input", "calc-input");
    inp.type = "number";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.addEventListener("change", () => {
      const parsed = isInt ? parseInt(inp.value, 10) : parseFloat(inp.value);
      if (Number.isFinite(parsed)) {
        inputs[key] = parsed;
      }
      commitNormalizedInputs();
    });
    controlsMap[key] = inp;
    return inp;
  };

  const makeSliderField = (labelText, key, min, max, step, unitLabel, hintText, isInt = false) => {
    const wrap = el("div", "calc-field");
    const headRow = el("div", "gpu-slider-head");
    headRow.appendChild(el("span", "calc-field-label", labelText));
    const numEl = makeNumInput(key, min, max, step, isInt);
    numEl.className = "calc-input gpu-slider-num";
    numEl.setAttribute("aria-label", `${labelText} (${unitLabel})`);
    const unitEl = el("span", "gpu-slider-unit", unitLabel);
    const numWrap = el("span", "gpu-slider-num-wrap");
    numWrap.append(numEl, unitEl);
    headRow.appendChild(numWrap);

    const rng = el("input", "gpu-range-slider");
    rng.type = "range";
    rng.min = String(min);
    rng.max = String(max);
    rng.step = String(step);
    rng.setAttribute("aria-label", labelText);
    rng.addEventListener("input", () => {
      const parsed = isInt ? parseInt(rng.value, 10) : parseFloat(rng.value);
      if (Number.isFinite(parsed)) {
        inputs[key] = parsed;
        commitNormalizedInputs();
      }
    });
    sliderMap[key] = rng;

    wrap.append(headRow, rng);
    const hintNode = hintText ? el("span", "calc-field-hint", hintText) : null;
    if (hintNode) wrap.appendChild(hintNode);
    return { wrap, hintNode };
  };

  const primaryRow = el("div", "gpu-primary-controls");

  const facSel = el("select", "calc-input");
  for (const fid of FACILITY_ORDER) {
    const opt = document.createElement("option");
    opt.value = fid;
    opt.textContent = FACILITY_PROFILES[fid].shortLabel;
    facSel.appendChild(opt);
  }
  facSel.addEventListener("change", () => {
    prepayUiCapped = false;
    const nextFid = facSel.value;
    inputs = {
      sofrPct: inputs.sofrPct,
      ...FACILITY_PROFILES[nextFid].defaults,
      facilityId: nextFid,
    };
    commitNormalizedInputs();
  });
  controlsMap.facilityId = facSel;
  primaryRow.appendChild(makeField("1. Filed Facility", facSel, "Resets to facility-specific filed/default terms").wrap);

  const tailRateSlider = makeSliderField(
    "2. Post-contract rental decline",
    "tailRateHaircutPct",
    0, 90, 5, "%",
    "Re-contracting rate haircut after anchor contract expires"
  );
  tailRateHintEl = tailRateSlider.hintNode;
  primaryRow.appendChild(tailRateSlider.wrap);

  primaryRow.appendChild(
    makeSliderField(
      "3. Power / Energization Delay",
      "energizationDelayQuarters",
      0, 6, 1, "Qtrs",
      "$0 revenue during delay; permanently eats anchor window",
      true
    ).wrap
  );
  primaryRow.appendChild(
    makeSliderField(
      "4. Economic Silicon Life",
      "siliconEconomicLifeYrs",
      2, 8, 0.5, "Yrs",
      "Compare 3–4 yr real obsolescence vs. 5–6 yr GAAP book"
    ).wrap
  );
  controlsPanel.appendChild(primaryRow);

  // P1: Structured Advanced Drawer with 3 labeled sub-sections & clean button Reset
  const advDrawer = el("details", "shell-guide-drawer gpu-advanced-drawer");
  const advSummary = el(
    "summary",
    "shell-guide-summary",
    "Customize Credit Agreement, Resale Haircut & Unit Economics (14 inputs & 3 toggles)"
  );
  advDrawer.appendChild(advSummary);
  const advInner = el("div", "gpu-advanced-body");

  advInner.appendChild(el("div", "gpu-adv-group-title", "Loan Structure & Amortization"));
  const rowA = el("div", "calc-controls-grid gpu-adv-grid-5");
  const amortSel = el("select", "calc-input");
  for (const [val, lbl] of [
    ["level_debt_service", "Level-Annuity % of Adjusted Loan (s.2.08 Proxy)"],
    ["straight_line", "Straight-Line (Adjusted Loan Amount)"],
    ["partial_balloon", "Partial / Full Bullet Balloon"],
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = lbl;
    amortSel.appendChild(opt);
  }
  amortSel.addEventListener("change", () => {
    inputs.amortProfile = amortSel.value;
    if (inputs.amortProfile !== "partial_balloon") {
      inputs.balloonPct = 0.0;
    } else if (inputs.balloonPct === 0) {
      const defBal = FACILITY_PROFILES[inputs.facilityId].defaults.balloonPct;
      inputs.balloonPct = defBal > 0 ? defBal : 40.0;
    }
    commitNormalizedInputs();
  });
  controlsMap.amortProfile = amortSel;
  rowA.appendChild(makeField("Amortization Shape", amortSel, "Illustrative shape (Schedule 2.08 % omitted)").wrap);
  rowA.appendChild(makeField("Balloon % (if Balloon)", makeNumInput("balloonPct", 0, 100, 5), "Active only under Partial/Bullet Balloon").wrap);
  rowA.appendChild(makeField("Loan Amort Quarters", makeNumInput("amortQuarters", 4, 28, 1, true), "DDTL 5.5 10-Q: 18Q (54 mo); Nebius: 4Q").wrap);
  rowA.appendChild(makeField("Anchor Contract Quarters", makeNumInput("anchorContractQuarters", 1, 28, 1, true), "Fixed calendar expiry; delay eats active anchor").wrap);
  rowA.appendChild(makeField("SOFR (%)", makeNumInput("sofrPct", 0, 15, 0.25), "4.25% illus. default (Q3 BDC ~3.76%); unhedged").wrap);
  advInner.appendChild(rowA);

  advInner.appendChild(el("div", "gpu-adv-group-title", "Collateral, Reserve & Leverage"));
  const rowB = el("div", "calc-controls-grid gpu-adv-grid-4");
  rowB.appendChild(makeField("Facility LTC (%)", makeNumInput("ltcPct", 20, 95, 2.5), "DDTL 5.5 s.4.02(j) draw cap: 70% · IREN trigger: 65%").wrap);
  rowB.appendChild(makeField("Resale Haircut (%)", makeNumInput("secondaryMarketHaircutPct", 0, 80, 5), "Distressed remarketing discount off econ. NBV").wrap);
  const prepayField = makeField("Upfront Prepay (% CapEx)", makeNumInput("prepaymentPctCapex", 0, 35, 2.5), "Capped at equity buffer (100% - LTC%)");
  prepayHintEl = prepayField.hintNode;
  rowB.appendChild(prepayField.wrap);
  rowB.appendChild(makeField("Initial DSRA (Qtrs DS)", makeNumInput("dsraQuarters", 0, 4, 1, true), "Used when Filed Liquidity Reserve is unchecked").wrap);
  advInner.appendChild(rowB);

  advInner.appendChild(el("div", "gpu-adv-group-title", "GPU Cluster Unit Economics"));
  const rowC = el("div", "calc-controls-grid gpu-adv-grid-5");
  rowC.appendChild(makeField("Anchor Rate ($/GPU-hr)", makeNumInput("contractedRatePerGpuHr", 0.5, 10, 0.05), "Illustrative committed cluster rate").wrap);
  const tailUtilField = makeField("Tail Utilization (%)", makeNumInput("tailUtilPct", 10, 100, 5), "Post-expiry utilization");
  tailUtilHintEl = tailUtilField.hintNode;
  rowC.appendChild(tailUtilField.wrap);
  rowC.appendChild(makeField("Anchor Utilization (%)", makeNumInput("anchorUtilPct", 30, 100, 1), "Committed contract billing utilization").wrap);
  rowC.appendChild(makeField("SPV EBITDA Margin (%)", makeNumInput("ebitdaMarginPct", 20, 90, 1), "Net of power, colocation lease, and ops").wrap);
  rowC.appendChild(makeField("All-In Cost ($/GPU)", makeNumInput("allInCostPerGpuUsd", 20000, 100000, 2500), "GPU + HGX/NVL72 server + InfiniBand + rack").wrap);
  advInner.appendChild(rowC);

  // Toggles & Styled Reset Button
  const toggleRow = el("div", "calc-toggle-row");

  const sweepLbl = el("label", "calc-checkbox-label");
  const sweepChk = document.createElement("input");
  sweepChk.type = "checkbox";
  sweepChk.addEventListener("change", () => {
    inputs.enableCashSweep = sweepChk.checked;
    commitNormalizedInputs();
  });
  controlsMap.enableCashSweep = sweepChk;
  sweepLbl.append(sweepChk, document.createTextNode(" Enable Excess Cash Sweep (Filed $1.3B DDTL 5.5 floor + illustrative DSCR/tail sweep)"));

  const fliqLbl = el("label", "calc-checkbox-label");
  const fliqChk = document.createElement("input");
  fliqChk.type = "checkbox";
  fliqChk.addEventListener("change", () => {
    inputs.useFiledLiquidityReserve = fliqChk.checked;
    commitNormalizedInputs();
  });
  controlsMap.useFiledLiquidityReserve = fliqChk;
  fliqLbl.append(fliqChk, document.createTextNode(" Use DDTL 5.5 Filed s.6.12(b) Liquidity Reserve ($260M -> max 10%, $112.5M step-down)"));

  const irenTermLbl = el("label", "calc-checkbox-label");
  const irenTermChk = document.createElement("input");
  irenTermChk.type = "checkbox";
  irenTermChk.addEventListener("change", () => {
    inputs.irenTrancheTerminated = irenTermChk.checked;
    commitNormalizedInputs();
  });
  controlsMap.irenTrancheTerminated = irenTermChk;
  irenTermLbl.append(irenTermChk, document.createTextNode(" IREN Only: Microsoft Tranche Non-Acceptance / Termination (Remarketing Guarantee Active)"));

  const resetBtn = el("button", "btn btn-outline btn-sm gpu-reset-btn", "Reset Facility Defaults");
  resetBtn.type = "button";
  resetBtn.addEventListener("click", () => {
    prepayUiCapped = false;
    inputs = {
      sofrPct: DEFAULT_GPU_SPV_INPUTS.sofrPct,
      ...FACILITY_PROFILES[inputs.facilityId].defaults,
      facilityId: inputs.facilityId,
    };
    commitNormalizedInputs();
  });
  toggleRow.append(sweepLbl, fliqLbl, irenTermLbl, resetBtn);
  advInner.appendChild(toggleRow);
  advDrawer.appendChild(advInner);
  controlsPanel.appendChild(advDrawer);
  section.appendChild(controlsPanel);

  // Output Sub-Tabs (Overview | Stress Matrix | Quarterly Ledger) — persisted in URL hash (&tab=...)
  const tabBar = el("div", "gpu-subtabs");
  tabBar.setAttribute("role", "tablist");
  tabBar.setAttribute("aria-label", "GPU SPV model output sections");
  const tabDefs = [
    { id: "overview", label: "Overview & Charts" },
    { id: "matrix", label: "Stress Matrix (4×4)" },
    { id: "ledger", label: "Quarterly Ledger" },
  ];
  const tabBtns = {};
  const tabPanels = {};

  const overviewPanel = el("div", "gpu-tabpanel");
  overviewPanel.setAttribute("role", "tabpanel");
  const matrixPanel = el("div", "gpu-tabpanel");
  matrixPanel.setAttribute("role", "tabpanel");
  const ledgerPanel = el("div", "gpu-tabpanel");
  ledgerPanel.setAttribute("role", "tabpanel");
  tabPanels.overview = overviewPanel;
  tabPanels.matrix = matrixPanel;
  tabPanels.ledger = ledgerPanel;

  const setActiveTab = (tabId, syncUrl = true) => {
    activeTab = tabId;
    for (const def of tabDefs) {
      const isOn = def.id === activeTab;
      tabBtns[def.id].classList.toggle("is-active", isOn);
      tabBtns[def.id].setAttribute("aria-selected", isOn ? "true" : "false");
      tabPanels[def.id].classList.toggle("is-hidden", !isOn);
    }
    if (syncUrl) emitChange();
  };

  for (const def of tabDefs) {
    const b = el("button", "gpu-subtab-btn", def.label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.addEventListener("click", () => setActiveTab(def.id, true));
    tabBtns[def.id] = b;
    tabBar.appendChild(b);
  }
  setActiveTab(activeTab, false);
  section.appendChild(tabBar);

  // Mount points inside tabs
  const timelineHost = el("div", "gpu-timeline-host");
  const kpiGrid = el("div", "kpi-grid shell-kpi-grid");
  const chartsRow = el("div", "shell-charts-grid");
  const compSection = el("div", "shell-table-block");
  overviewPanel.append(timelineHost, kpiGrid, chartsRow, compSection);

  const sensSection = el("div", "shell-table-block");
  matrixPanel.appendChild(sensSection);

  const schedSection = el("div", "shell-table-block");
  ledgerPanel.appendChild(schedSection);

  const footSection = el("div", "calc-methodology-foot");
  section.append(overviewPanel, matrixPanel, ledgerPanel, footSection);

  function syncControlsFromInputs() {
    const tw = formatTailQuarterWindow(inputs.amortQuarters, inputs.anchorContractQuarters, inputs.energizationDelayQuarters);
    const noTail = tw.tailQ === 0;

    controlsMap.facilityId.value = inputs.facilityId;
    controlsMap.amortProfile.value = inputs.amortProfile;
    controlsMap.balloonPct.value = String(inputs.balloonPct);
    controlsMap.balloonPct.disabled = inputs.amortProfile !== "partial_balloon";
    controlsMap.sofrPct.value = String(inputs.sofrPct);
    controlsMap.ltcPct.value = String(inputs.ltcPct);
    controlsMap.amortQuarters.value = String(inputs.amortQuarters);
    controlsMap.anchorContractQuarters.value = String(inputs.anchorContractQuarters);
    controlsMap.energizationDelayQuarters.value = String(inputs.energizationDelayQuarters);
    controlsMap.prepaymentPctCapex.value = String(inputs.prepaymentPctCapex);
    controlsMap.dsraQuarters.value = String(inputs.dsraQuarters);
    controlsMap.dsraQuarters.disabled = Boolean(inputs.useFiledLiquidityReserve && inputs.facilityId === "crwv_ddtl_55");
    controlsMap.contractedRatePerGpuHr.value = String(inputs.contractedRatePerGpuHr);
    controlsMap.tailRateHaircutPct.value = String(inputs.tailRateHaircutPct);
    controlsMap.tailRateHaircutPct.disabled = noTail;
    controlsMap.tailUtilPct.value = String(inputs.tailUtilPct);
    controlsMap.tailUtilPct.disabled = noTail;
    controlsMap.anchorUtilPct.value = String(inputs.anchorUtilPct);
    controlsMap.ebitdaMarginPct.value = String(inputs.ebitdaMarginPct);
    controlsMap.allInCostPerGpuUsd.value = String(inputs.allInCostPerGpuUsd);
    controlsMap.siliconEconomicLifeYrs.value = String(inputs.siliconEconomicLifeYrs);
    controlsMap.secondaryMarketHaircutPct.value = String(inputs.secondaryMarketHaircutPct);
    controlsMap.enableCashSweep.checked = Boolean(inputs.enableCashSweep);
    controlsMap.useFiledLiquidityReserve.checked = Boolean(inputs.useFiledLiquidityReserve);
    controlsMap.useFiledLiquidityReserve.disabled = inputs.facilityId !== "crwv_ddtl_55";
    controlsMap.irenTrancheTerminated.checked = Boolean(inputs.irenTrancheTerminated);
    controlsMap.irenTrancheTerminated.disabled = inputs.facilityId !== "iren_hw3";

    for (const key of Object.keys(sliderMap)) {
      sliderMap[key].value = String(inputs[key]);
    }
    sliderMap.tailRateHaircutPct.disabled = noTail;
    if (tailRateHintEl) {
      tailRateHintEl.textContent = noTail
        ? "Inactive (0Q tail under current terms — shorten anchor or add delay to stress a tail)"
        : `Re-contracting rate haircut over ${tw.label} after anchor expiry`;
    }
    if (tailUtilHintEl) {
      tailUtilHintEl.textContent = noTail
        ? "Inactive (0Q tail under current terms)"
        : `Post-expiry utilization over ${tw.range} (anchor util.: ${inputs.anchorUtilPct}%)`;
    }
    for (const item of presetButtons) {
      const p = item.patch;
      const matches =
        inputs.facilityId === p.facilityId &&
        inputs.energizationDelayQuarters === p.energizationDelayQuarters &&
        inputs.tailRateHaircutPct === p.tailRateHaircutPct &&
        inputs.anchorContractQuarters === p.anchorContractQuarters &&
        Boolean(inputs.irenTrancheTerminated) === Boolean(p.irenTrancheTerminated);
      item.btn.classList.toggle("is-selected", matches);
    }
  }

  function renderOutputs() {
    const res = computeGpuSpvModel(dealsDoc, bdcDoc, inputs);
    lastResult = res;
    const comp = runFacilityComparison(dealsDoc, bdcDoc, inputs, res);
    lastComparison = comp;
    const sensGrid = buildResidualSensitivityGrid(dealsDoc, bdcDoc, inputs);

    const f = res.facility;
    const filed = f.filed;
    const s = res.sizing;
    const w = res.waterfallSummary;
    const e = res.contractExpirySnapshot;
    const m = res.maturityRecovery;
    const b = res.bdcBenchmark;
    const isCorp = filed.parentGuarantee === "corporate_all_assets";
    const isCrwv = f.id === "crwv_ddtl_55" || f.id === "crwv_ddtl_45";

    tabBtns.ledger.textContent = `Quarterly Ledger (${res.schedule.length}Q)`;

    if (prepayHintEl) {
      const maxBuf = (100 - res.inputs.ltcPct).toFixed(1);
      prepayHintEl.textContent = (s.prepaymentCapBound || prepayUiCapped)
        ? `Capped at equity buffer (${maxBuf}% of CapEx = ${fmtUsdM(s.customerPrepaymentM)})`
        : `Capped at equity buffer (${maxBuf}% of CapEx)`;
    }

    // Plain-English Executive Verdict Card (Above the Fold)
    verdictHost.replaceChildren();
    const vCard = el("div", `gpu-verdict-card ${verdictToneClass(w.stressStatus)}`);
    const vTop = el("div", "gpu-verdict-top");
    vTop.append(
      el("span", "gpu-verdict-kicker", `The Bottom Line · ${f.shortLabel}`),
      el("span", `gpu-verdict-badge ${statusBadgeClass(w.stressStatus)}`, fmtStatusLabel(w.stressLabel))
    );
    const vText = el("p", "gpu-verdict-text", buildPlainEnglishVerdict(res));
    vCard.append(vTop, vText);

    if (s.uncreditedPrepaymentLiabilityM > 0.01 || w.cumUnfundedOpexM > 0.01) {
      const warnList = [];
      if (s.uncreditedPrepaymentLiabilityM > 0.01) {
        warnList.push(`Uncredited Customer Prepayment Liability: ${fmtUsdM(s.uncreditedPrepaymentLiabilityM)} (delay/horizon left upfront customer prepayment unamortized; not included in debt loss).`);
      }
      if (w.cumUnfundedOpexM > 0.01) {
        warnList.push(`Unfunded SPV Operating Deficit: ${fmtUsdM(w.cumUnfundedOpexM)} (negative CFADS beyond reserve on non-unconditional facility; not included in debt principal loss).`);
      }
      vCard.appendChild(el("p", "gpu-verdict-extra-alert", warnList.join(" ")));
    }
    verdictHost.appendChild(vCard);

    // Collapsible Legal Disclosure & Primary SEC Links Bar (U9: scannable bullets + nowrap links)
    disclosureHost.replaceChildren();
    const isWarning = filed.disclosureStatus === "partial_8k_only" || filed.disclosureStatus === "partial_6k_only" || filed.pcvrFormulaRedacted;
    const discDetails = el("details", `shell-alert-banner gpu-legal-drawer ${isWarning ? "is-warning" : "is-info"}`);
    const discSummary = el("summary", "gpu-legal-summary");
    discSummary.append(
      el("span", "", `Filing Scope & Legal Caveats (${f.shortLabel}) — click for details · `),
      safeExternalLink(filed.sourceUrl, "Primary SEC Form 8-K/6-K ↗", "inline-source-link")
    );
    if (filed.agreementUrl && filed.agreementUrl !== filed.sourceUrl) {
      discSummary.append(document.createTextNode(" · "), safeExternalLink(filed.agreementUrl, "Credit Agreement Ex. 10.1 ↗", "inline-source-link"));
    }
    const ul = el("ul", "gpu-legal-list");
    const addBullet = (label, text) => {
      if (!text) return;
      const li = document.createElement("li");
      li.append(el("strong", "", `${label}: `), document.createTextNode(text));
      ul.appendChild(li);
    };
    addBullet("Filing Scope & Covenants", filed.disclosureNote);
    addBullet("Anchor Contract Window", filed.contractTermNote);
    addBullet("Amortization Schedule", filed.amortScheduleNote);
    if (filed.minLiquidityFiledNote) addBullet("Liquidity Reserve", filed.minLiquidityFiledNote);
    if (filed.hedgeReqNote) addBullet("Interest-Rate Hedge & Day-Count", filed.hedgeReqNote);
    if (filed.pcvrFormulaRedacted) {
      addBullet(
        "Redacted 2.40x PCVR",
        "'Total Projected Contract Value' is redacted ([*]) in Ex. 10.1; the CSV/JSON column illustrativeContractRevToDebt shows remaining anchor revenue/debt only (~1.9x–2.1x at Q1) and cannot replicate the redacted 2.40x numerator."
      );
    }
    discDetails.append(discSummary, ul);
    disclosureHost.appendChild(discDetails);

    // Three-Track Mismatch Timeline Diagram (Tab 1: Overview — mobile scrollable + legend chips)
    timelineHost.replaceChildren();
    const tlCard = el("div", "visual-strip gpu-timeline-card");
    const tlHead = el("div", "gpu-timeline-head");
    tlHead.append(
      el("h3", "visual-strip-title", "The Three-Clock Mismatch: Loan Term vs. Anchor Contract vs. Silicon Life"),
      el("span", "gpu-timeline-sub", s.tailQuarters > 0
        ? `Modeled tail: ${s.tailQuarters}Q @ $${s.tailRatePerGpuHr.toFixed(2)}/GPU-hr (-${res.inputs.tailRateHaircutPct.toFixed(0)}%) · Resale cut: -${res.inputs.secondaryMarketHaircutPct.toFixed(0)}%`
        : `0Q uncontracted tail · Resale cut: -${res.inputs.secondaryMarketHaircutPct.toFixed(0)}%`)
    );
    const tlScroll = el("div", "gpu-timeline-scroll");
    tlScroll.appendChild(renderMismatchTimeline(res));
    const tlLegend = el("div", "gpu-timeline-legend");
    for (const [cls, lbl] of [
      ["swatch-loan", "Loan Term"],
      ["swatch-delay", "Power Delay ($0 rev)"],
      ["swatch-anchor", "Active Anchor"],
      ["swatch-tail", "Uncontracted Tail"],
      ["swatch-econ", "Economic Chip Life"],
      ["swatch-gaap", "GAAP Book Life"],
    ]) {
      const item = el("span", "gpu-tl-legend-item");
      item.append(el("span", `gpu-tl-swatch ${cls}`), document.createTextNode(lbl));
      tlLegend.appendChild(item);
    }
    tlCard.append(tlHead, tlScroll, tlLegend);
    timelineHost.appendChild(tlCard);

    // KPI Cards (Tab 1: Overview — with <abbr> glosses & consistent $B/$M formatting)
    kpiGrid.replaceChildren();
    const callBreakParts = [];
    if (w.cumInterimHoldcoCallsM > 0) callBreakParts.push(`Interim ${fmtUsdM(w.cumInterimHoldcoCallsM)}`);
    if (w.renewalResizingCallM > 0) callBreakParts.push(`Renewal s.2.09(b)(iii) ${fmtUsdM(w.renewalResizingCallM)}`);
    if (w.maturityHoldcoCallM > 0) callBreakParts.push(`Maturity ${fmtUsdM(w.maturityHoldcoCallM)}`);
    const callSub = callBreakParts.length
      ? `${w.lossBearer} (${callBreakParts.join(" + ")})`
      : `${w.lossBearer} · Q1 Rate ${s.q1EffectiveRatePct.toFixed(2)}%`;

    const kpis = [
      {
        labelNodes: [document.createTextNode("Stress Verdict & Loss Bearer")],
        value: fmtStatusLabel(w.stressLabel),
        sub: callSub,
        badgeClass: statusBadgeClass(w.stressStatus),
      },
      {
        labelNodes: [document.createTextNode(`Unpaid Claim @ Contract Expiry (Q${e.expiryQuarter})`)],
        value: `${fmtUsdM(e.totalClaimAtExpiryM)} (${e.debtAtExpiryPctPrincipal.toFixed(1)}%)`,
        sub: e.renewalPrepayRequiredM > 0
          ? (Math.abs(e.renewalPrepayRequiredM - e.renewalPrepayInverseOrderM) < 0.05
            ? `s.2.09(b)(iii) Resize ${fmtUsdM(e.renewalPrepayRequiredM)} (Call ${fmtUsdM(e.renewalResizingCallM)}; same pro-rata & inv.-order) -> Post-Resize ${fmtUsdM(e.debtAtExpiryM)}`
            : `s.2.09(b)(iii) Pro-Rata Resize ${fmtUsdM(e.renewalPrepayRequiredM)} (Call ${fmtUsdM(e.renewalResizingCallM)}) · Inv.-Order Alt. ${fmtUsdM(e.renewalPrepayInverseOrderM)} (Call ${fmtUsdM(e.renewalInverseHoldcoCallM)}) -> Post-Resize ${fmtUsdM(e.debtAtExpiryM)}`)
          : `Q${e.expiryQuarter} GAAP NBV ${fmtUsdM(e.gaapNbvAtExpiryM)} vs. Q${e.expiryQuarter} Resale ${fmtUsdM(e.liquidationValAtExpiryM)}`,
      },
      {
        labelNodes: [
          document.createTextNode("Anchor vs. Tail Coverage ("),
          abbrEl("DSCR", "Debt Service Coverage Ratio = Cash Flow Available for Debt Service / Scheduled Debt Service"),
          document.createTextNode(")"),
        ],
        value: `${fmtDscr(w.avgAnchorDscr)} → ${fmtDscr(w.minTailDscr)}`,
        sub: `Filed min DSCR: ${filed.minDscrFiled !== null ? `${filed.minDscrFiled.toFixed(2)}x` : "Undisclosed in filing"}`,
      },
      {
        labelNodes: [document.createTextNode(isCorp ? `Walk-Away Collateral Rec. @ Q${e.expiryQuarter} Expiry` : `Walk-Away SPV Recovery @ Q${e.expiryQuarter} Expiry`)],
        value: `${e.walkAwaySpvRecoveryPct.toFixed(1)}% ${isCorp ? "Coll. Rec." : "SPV Rec."}`,
        subNodes: [
          document.createTextNode(`Q${e.expiryQuarter} Cushion ${fmtSignedUsdM(e.expiryCollateralCushionM)} · `),
          abbrEl("BE Resale", "Break-Even Resale % of gross hardware CapEx needed alongside reserve cash to recover 100% of Q-expiry debt"),
          document.createTextNode(` ${e.breakevenResalePctCapex.toFixed(1)}% CapEx`),
        ],
      },
      {
        labelNodes: [
          document.createTextNode("Tail Break-Even GPU Rate (1.00x "),
          abbrEl("DSCR", "Minimum post-contract $/GPU-hr rental rate needed to cover 1.00x contractual tail debt service"),
          document.createTextNode(")"),
        ],
        value: fmtTailRateHr(m.breakevenTailRate100x, m.breakevenTailStatus),
        sub: m.breakevenTailStatus === "ok" && m.breakevenTailRateCovenant !== null
          ? `Covenant (${filed.minDscrFiled.toFixed(2)}x): ${fmtTailRateHr(m.breakevenTailRateCovenant, "ok")} · Modeled tail: $${s.tailRatePerGpuHr.toFixed(2)}/hr`
          : `Modeled tail rate: $${s.tailRatePerGpuHr.toFixed(2)}/GPU-hr (${s.tailQuarters}Q tail)`,
      },
      {
        labelNodes: [
          document.createTextNode(isCrwv ? "CoreWeave BDC Reference Cliff (" : "Market Comp: CoreWeave BDC Cliff ("),
          abbrEl("ASC 820", "Quarterly fair-value private credit marks reported by BDCs as of Sep 30, 2026"),
          document.createTextNode(")"),
        ],
        value: b.observedCliffMedianPts !== null ? `${b.observedCliffMedianPts.toFixed(2)} pts` : "N/A",
        sub: b.ddtl55MedianPx !== null && b.holdcoUnsecPx !== null
          ? `${isCrwv ? "" : "Peer benchmark (not an " + f.ticker + " mark): "}${b.ddtl55PositionCount}/${b.ddtl55TotalPositionCount} CRWV DDTL 5.5 ($${b.ddtl55FundedParM.toFixed(1)}M fund. / $${b.ddtl55UnfundedM.toFixed(1)}M unf.) vs. ${b.holdcoUnsecCount} HoldCo bond (GECC ${b.holdcoUnsecPx.toFixed(1)}; reflects security/rate, not recourse alone)`
          : "Q3 2026 BDC private credit benchmark",
      },
    ];
    for (const k of kpis) {
      const card = el("div", "kpi-card");
      const lbl = el("div", "kpi-label");
      lbl.append(...k.labelNodes);
      const valEl = el("div", "kpi-value", k.value);
      if (k.badgeClass) valEl.classList.add(k.badgeClass);
      const subEl = el("div", "kpi-sub");
      if (k.subNodes) subEl.append(...k.subNodes);
      else subEl.textContent = k.sub;
      card.append(lbl, valEl, subEl);
      kpiGrid.appendChild(card);
    }

    // Inline SVG Charts (Tab 1: Overview — explicit Expiry vs. Maturity subtitles!)
    chartsRow.replaceChildren();

    const chartACard = el("div", "visual-strip shell-chart-card");
    chartACard.appendChild(el("h3", "visual-strip-title", `Pre-Renewal Claim vs. Silicon Collateral @ Q${e.expiryQuarter} Expiry (Yr ${e.expiryYears.toFixed(2)})`));
    const barItems = [
      { label: `Claim @ Q${e.expiryQuarter} Expiry`, value: e.totalClaimAtExpiryM, valueLabel: fmtUsdM(e.totalClaimAtExpiryM), tone: e.expiryCollateralCushionM < 0 ? "alert" : "accent" },
      { label: `GAAP Book (${filed.gaapUsefulLifeYrs.toFixed(0)} yr)`, value: e.gaapNbvAtExpiryM, valueLabel: fmtUsdM(e.gaapNbvAtExpiryM), tone: "muted" },
      { label: `Econ. Value (${res.inputs.siliconEconomicLifeYrs.toFixed(1)} yr)`, value: e.econNbvAtExpiryM, valueLabel: fmtUsdM(e.econNbvAtExpiryM), tone: "accent" },
      { label: `Resale (-${res.inputs.secondaryMarketHaircutPct.toFixed(0)}% cut)`, value: e.liquidationValAtExpiryM, valueLabel: fmtUsdM(e.liquidationValAtExpiryM), tone: "muted" },
      { label: "Reserve + Resale", value: e.liquidationValAtExpiryM + e.dsraAtExpiryM, valueLabel: fmtUsdM(e.liquidationValAtExpiryM + e.dsraAtExpiryM), tone: e.expiryCollateralCushionM >= 0 ? "good" : "alert" },
    ];
    chartACard.appendChild(
      renderHorizontalBarChart(barItems, {
        title: `Contract Expiry Claim vs Silicon Value (${f.shortLabel})`,
        leftPad: 164,
      })
    );
    chartsRow.appendChild(chartACard);

    const chartBCard = el("div", "visual-strip shell-chart-card");
    const useMaturityClaim = m.unpaidClaimM > 1e-3;
    const wfTitle = useMaturityClaim
      ? `Q${m.horizonQuarters} Maturity Recovery & Recourse Split (Claim ${fmtUsdM(m.unpaidClaimM)})`
      : `Q${e.expiryQuarter} Expiry Walk-Away Recovery (Claim ${fmtUsdM(e.totalClaimAtExpiryM)})`;
    chartBCard.appendChild(el("h3", "visual-strip-title", wfTitle));
    if (useMaturityClaim && m.horizonQuarters !== e.expiryQuarter) {
      chartBCard.appendChild(
        el(
          "p",
          "gpu-chart-subnote",
          `Evaluated at Q${m.horizonQuarters} (Yr ${m.horizonYears.toFixed(1)}) loan maturity (resale ${fmtUsdM(m.liquidationValAtMaturityM)}) — distinct from Q${e.expiryQuarter} expiry resale (${fmtUsdM(e.liquidationValAtExpiryM)}) on left.`
        )
      );
    }

    const claimVal = useMaturityClaim ? m.unpaidClaimM : e.totalClaimAtExpiryM;
    const collRec = useMaturityClaim ? m.collateralRecoveryM : e.walkAwayCollateralRecM;
    const holdcoCall = useMaturityClaim ? m.holdcoGuaranteeCallM : e.walkAwayHoldcoCallM;
    const spvLoss = useMaturityClaim ? m.spvLenderLossM : e.walkAwaySpvLossM;

    if (claimVal <= 1e-3) {
      chartBCard.appendChild(
        el("p", "empty-state", "Debt and interest are fully retired ($0 claim) at this milestone — zero residual loss.")
      );
    } else {
      const afterColl = Math.max(0, claimVal - collRec);
      const afterHoldco = Math.max(0, afterColl - holdcoCall);
      const wfSteps = [
        {
          label: "Unpaid Claim",
          kind: "total",
          start: 0,
          end: claimVal,
          delta: claimVal,
          tone: "accent",
          valueLabel: fmtUsdM(claimVal),
        },
        {
          label: "Reserve + Silicon",
          kind: "delta",
          start: claimVal,
          end: afterColl,
          delta: -collRec,
          tone: "good",
          valueLabel: collRec > 1e-6 ? `-${fmtUsdM(collRec)}` : "$0",
        },
      ];
      if (holdcoCall > 1e-3) {
        wfSteps.push({
          label: isCorp ? "Corp Refi Gap" : "HoldCo Call",
          kind: "delta",
          start: afterColl,
          end: afterHoldco,
          delta: -holdcoCall,
          tone: "warn",
          valueLabel: `-${fmtUsdM(holdcoCall)}`,
        });
      }
      wfSteps.push({
        label: isCorp ? "Uncovered Bal." : "SPV Loss",
        kind: "total",
        start: 0,
        end: spvLoss,
        delta: spvLoss,
        tone: spvLoss > 1e-3 ? "alert" : "good",
        valueLabel: fmtUsdM(spvLoss),
      });
      chartBCard.appendChild(
        renderWaterfallChart(wfSteps, {
          title: wfTitle,
          formatY: (v) => fmtUsdM(v, 0),
        })
      );
    }
    chartsRow.appendChild(chartBCard);

    // 4-Facility Structural Comparison Table (Tab 1: Overview — humanized Recourse + consistent $B/$M)
    compSection.replaceChildren();
    compSection.appendChild(el("h3", "subsection-title", "4-Facility Structural Comparison"));
    compSection.appendChild(
      el(
        "p",
        "section-sub",
        "Highlighted row matches your live scenario inputs. Peer rows run each peer's baseline defaults (e.g., illustrative 14Q anchor / 20Q amort on DDTL 4.5) plus your active macro shocks."
      )
    );
    const compWrap = el("div", "table-scroll-wrap");
    compWrap.tabIndex = 0;
    const compTbl = el("table", "data-table comp-table");
    const cHead = document.createElement("thead");
    const chRow = document.createElement("tr");
    for (const h of [
      "Facility", "Basis", "Size", "Q1 Rate", "Recourse", "Min DSCR",
      "Tail", "Expiry Claim", "Walk-Away Rec.", "HoldCo/Corp Calls", "SPV Loss", "Status",
    ]) {
      chRow.appendChild(el("th", "", h));
    }
    cHead.appendChild(chRow);
    compTbl.appendChild(cHead);
    const cBody = document.createElement("tbody");
    for (const r of comp) {
      const tr = el("tr", r.facilityId === inputs.facilityId ? "is-active-row" : "");
      const nameBtn = el(
        "button",
        "link-btn",
        r.facilityId === "crwv_ddtl_45" ? `${r.shortLabel} (illus. 14Q)` : r.shortLabel
      );
      nameBtn.type = "button";
      nameBtn.addEventListener("click", () => {
        prepayUiCapped = false;
        inputs = {
          sofrPct: inputs.sofrPct,
          ...FACILITY_PROFILES[r.facilityId].defaults,
          facilityId: r.facilityId,
        };
        commitNormalizedInputs();
      });
      const nameTd = document.createElement("td");
      nameTd.appendChild(nameBtn);
      tr.append(
        nameTd,
        el("td", "mono", r.rowBasis === "active_scenario" ? "Live" : "Defaults+macro"),
        el("td", "num", fmtUsdM(r.principalM, 0)),
        el("td", "num", `${r.q1RatePct.toFixed(2)}%`),
        el("td", "", fmtRecourse(r.parentGuarantee)),
        el("td", "num", r.minDscrFiled !== null ? `${r.minDscrFiled.toFixed(2)}x` : "Undiscl."),
        el("td", "num", `${r.tailQuarters}Q`),
        el("td", "num", `${fmtUsdM(r.totalClaimAtExpiryM)} (${r.debtAtExpiryPctPrincipal.toFixed(0)}%)`),
        el("td", "num", `${r.walkAwaySpvRecoveryPct.toFixed(1)}%`),
        el("td", "num", fmtUsdM(r.totalHoldcoCallsM)),
        el("td", r.spvLenderLossM > 0 ? "num cell-alert" : "num", fmtUsdM(r.spvLenderLossM)),
        el("td", statusBadgeClass(r.stressStatus), fmtStatusLabel(r.stressLabel))
      );
      cBody.appendChild(tr);
    }
    compTbl.appendChild(cBody);
    compWrap.appendChild(compTbl);
    compSection.appendChild(compWrap);

    // Tab 2: 4x4 Silicon Residual & Tail Haircut Sensitivity Matrix (with zero-tail explainer banner!)
    const twOut = formatTailQuarterWindow(m.horizonQuarters, res.inputs.anchorContractQuarters, res.inputs.energizationDelayQuarters);
    sensSection.replaceChildren();
    sensSection.appendChild(
      el(
        "h3",
        "subsection-title",
        s.tailQuarters > 0
          ? `Post-Contract (${twOut.range}) Silicon Residual & Tail-Haircut Sensitivity Matrix`
          : "Post-Contract Silicon Residual & Tail-Haircut Sensitivity Matrix (0Q Tail)"
      )
    );
    if (s.tailQuarters === 0) {
      sensSection.appendChild(
        el(
          "div",
          "shell-alert-banner is-info gpu-zero-tail-note",
          `${f.shortLabel} has 0 uncontracted tail quarters under current settings (anchor contract covers the full loan term), so Tail Rate Haircut rows do not affect DSCR. Shorten Anchor Contract Quarters or add Energization Delay to stress a renewal tail.`
        )
      );
    }
    sensSection.appendChild(
      el(
        "p",
        "section-sub",
        "Each cell shows Min Tail DSCR · Outcome (Total HoldCo/Corp Calls, Maturity SPV Loss, or Walk-Away Expiry Recovery %). Cells turn red whenever EITHER maturity loss/call > $0 OR walk-away expiry recovery < 100%."
      )
    );
    const sensWrap = el("div", "table-scroll-wrap");
    sensWrap.tabIndex = 0;
    const sensTbl = el("table", "data-table");
    const sensHead = document.createElement("thead");
    const shRow = document.createElement("tr");
    shRow.appendChild(el("th", "", "Tail Rate Haircut \\ Econ. Life"));
    for (const life of [3.0, 4.0, 5.0, 6.0]) {
      shRow.appendChild(el("th", "num", `${life.toFixed(0)}-Yr Silicon Life`));
    }
    sensHead.appendChild(shRow);
    sensTbl.appendChild(sensHead);
    const sensBody = document.createElement("tbody");
    for (const hc of [0.0, 30.0, 50.0, 70.0]) {
      const tr = document.createElement("tr");
      tr.appendChild(el("td", "mono", `-${hc.toFixed(0)}% Tail Rate`));
      for (const life of [3.0, 4.0, 5.0, 6.0]) {
        const cell = sensGrid.find((c) => c.tailRateHaircutPct === hc && c.siliconEconomicLifeYrs === life);
        const td = el("td", "num");
        if (cell) {
          const hasExpiryLoss = cell.walkAwaySpvRecoveryPct < 99.95;
          const lossTxt = cell.spvLenderLossM > 0
            ? `SPV Loss ${fmtUsdM(cell.spvLenderLossM)}`
            : cell.totalHoldcoCallsM > 0
              ? `${isCorp ? "Corp" : "HoldCo"} ${fmtUsdM(cell.totalHoldcoCallsM)}`
              : hasExpiryLoss
                ? `Exp. Rec ${cell.walkAwaySpvRecoveryPct.toFixed(0)}% (${fmtUsdM(cell.walkAwayHoldcoCallM + cell.walkAwaySpvLossM)} gap)`
                : "Rec 100%";
          td.textContent = `${fmtDscr(cell.minTailDscr)} · ${lossTxt}`;
          if (cell.spvLenderLossM > 0 || cell.totalHoldcoCallsM > 0 || hasExpiryLoss) {
            td.classList.add("cell-alert");
          }
        }
        tr.appendChild(td);
      }
      sensBody.appendChild(tr);
    }
    sensTbl.appendChild(sensBody);
    sensWrap.appendChild(sensTbl);
    sensSection.appendChild(sensWrap);

    // Tab 3: Sticky Quarterly Cash-Flow & Debt Waterfall Ledger (with <abbr> column glosses & scroll cue!)
    schedSection.replaceChildren();
    const schedHeadBar = el("div", "gpu-ledger-head");
    schedHeadBar.append(
      el("h3", "subsection-title", `Quarterly Cash-Flow, Arrears & Collateral Schedule (${res.schedule.length} Quarters)`),
      el("span", "gpu-scroll-cue", "Scroll horizontally to inspect all 15 columns →")
    );
    schedSection.appendChild(schedHeadBar);

    const schedWrap = el("div", "table-scroll-wrap ledger-table-wrap");
    schedWrap.tabIndex = 0;
    const schedTbl = el("table", "data-table ledger-table");
    const qHead = document.createElement("thead");
    const qhRow = document.createElement("tr");
    const ledgerCols = [
      ["Qtr", "Quarter index and elapsed calendar year"],
      ["Phase", "delay ($0 rev), anchor (contracted), or tail (post-expiry)"],
      ["Beg Debt", "Beginning-of-quarter principal balance"],
      ["GAAP EBITDA", "Accrual EBITDA before non-cash deferred-revenue deduction"],
      ["Def. Rev Lag", "Non-cash upfront customer prepayment credited this quarter"],
      ["Cash CFADS", "Cash Flow Available for Debt Service (GAAP EBITDA minus non-cash deferred revenue)"],
      ["Curr. Debt Svc", "Current-period contractual interest + scheduled principal"],
      ["DSCR", "Operating Debt Service Coverage Ratio (Cash CFADS / Current Debt Service)"],
      ["Sweep / Resize", "Excess cash sweep + Ex. 10.1 s.2.09(b)(iii) renewal resizing prepayment"],
      ["HoldCo Call (Int.+Ren.)", "As-due interim HoldCo call plus Q-expiry renewal resizing call"],
      ["Reserve Bal", "Ending liquidity / DSRA reserve balance"],
      ["Prin. Arrears", "Unpaid scheduled principal carried forward (blocks equity distributions)"],
      ["New Shortfall", "Incremental quarterly cash shortfall (no double-counting)"],
      ["End Debt", "Ending principal balance"],
      ["Resale Val", "Distressed secondary hardware resale value after haircut"],
    ];
    for (const [colLabel, colTip] of ledgerCols) {
      const th = document.createElement("th");
      th.appendChild(abbrEl(colLabel, colTip));
      qhRow.appendChild(th);
    }
    qHead.appendChild(qhRow);
    schedTbl.appendChild(qHead);
    const qBody = document.createElement("tbody");
    for (const row of res.schedule) {
      const tr = document.createElement("tr");
      if (row.phase === "tail") tr.classList.add("row-tail-phase");
      const qHoldcoCall = row.interimHoldcoCallM + (row.quarter === e.expiryQuarter ? e.renewalResizingCallM : 0);
      if (row.newShortfallM > 0 || row.renewalPrepayM > 0 || qHoldcoCall > 0) tr.classList.add("row-shortfall");
      const prepayTot = row.sweepPrepayM + row.renewalPrepayM;
      tr.append(
        el("td", "mono ledger-sticky-col", `Q${row.quarter} (Y${row.year.toFixed(2)})`),
        el("td", "", row.phase),
        el("td", "num", fmtUsdM(row.begDebtM)),
        el("td", "num", fmtUsdM(row.gaapEbitdaM)),
        el("td", "num", row.deferredRevAmortM > 0 ? `-${fmtUsdM(row.deferredRevAmortM)}` : "$0"),
        el("td", "num", fmtUsdM(row.cfadsM)),
        el("td", "num", fmtUsdM(row.opDebtServiceM)),
        el("td", row.dscrBreach ? "num cell-alert" : "num", fmtDscr(row.operatingDscr)),
        el("td", "num", fmtUsdM(prepayTot)),
        el("td", qHoldcoCall > 0 ? "num cell-alert" : "num", fmtUsdM(qHoldcoCall)),
        el("td", "num", fmtUsdM(row.dsraBalM)),
        el("td", row.principalArrearsBalM > 0 ? "num cell-alert" : "num", fmtUsdM(row.principalArrearsBalM)),
        el("td", row.newShortfallM > 0 ? "num cell-alert" : "num", fmtUsdM(row.newShortfallM)),
        el("td", "num", fmtUsdM(row.endDebtM)),
        el("td", "num", fmtUsdM(row.liquidationValM))
      );
      qBody.appendChild(tr);
    }
    schedTbl.appendChild(qBody);
    schedWrap.appendChild(schedTbl);
    schedSection.appendChild(schedWrap);

    // Methodology & Verification Harness Footnote
    footSection.replaceChildren();
    const footP = el("p", "calc-methodology-note");
    footP.append(
      document.createTextNode("Methodology & Sourcing (v1.4 engine / v1.6 UI): Facility sizes, initial spreads, maturities, minimum DSCR covenants, and filing URLs are hydrated from "),
      el("code", "", "data/credit_deals.json"),
      document.createTextNode("; Q3 2026 (Sep 30) ASC 820 BDC marks come from "),
      el("code", "", "data/bdc_private_credit.json"),
      document.createTextNode(". Detailed credit-agreement provisions (DDTL 5.5 Ex. 10.1 s.4.02(j) 70% draw cap, s.2.08 Adjusted Loan Amount schedule proxy, s.2.09(b)(iii)/(vi) renewal resizing — both pro-rata/voluntary and mandatory inverse-order alternative shown, 1.35x DSCR leg only because 2.40x PCVR numerator is redacted, s.6.12(b)/s.2.20(e)(i)/(b) step-down liquidity reserve routed through Available Cash Account, IREN 65% LTC / Remarketing Guarantee, Nebius step-up) are encoded from the audited primary SEC Form 8-K/6-K/Ex. 10.1 filings cached in the Stage 4 bundle. Interest uses quarterly rate/4 (vs. actual/360) and illustrative 4.25% default SOFR; on balloon loans with the cash sweep enabled, delay-triggered arrears can activate the sweep earlier and slightly reduce maturity shortfall by retaining equity cash. Audited under the "),
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
        "5-Stage Financial Model Verification & UX Harness ↗",
        "inline-source-link"
      ),
      document.createTextNode(" · "),
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_gpu_spv.py",
        "Standalone Python Engine (scripts/model_gpu_spv.py) ↗",
        "inline-source-link"
      ),
      document.createTextNode(".")
    );
    footSection.appendChild(footP);
  }

  syncControlsFromInputs();
  renderOutputs();
  return section;
}
