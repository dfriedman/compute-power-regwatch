/**
 * Compute & Power RegWatch — Permanent Masthead Global Search (Phase 2 · P2.3).
 *
 * Uses the shared canonical issuer index (js/issuers.js) across every dataset plus
 * named financial model presets. Accessible on every main view via click or `/` shortcut,
 * with full keyboard navigation, Escape focus restoration, and honest loading/empty states.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261231f";
import {
  classifyCreditDealMatch,
  dedupeRecordsById,
  getDisambiguationChoices,
  parseSearchQuery,
} from "./issuers.js?v=20261231f";
import { isIssuerDossierEnabled } from "./issuer_dossier_registry.js?v=20261231f";
import { getPublicResearchMemos, getPublicResearchReports } from "./research_ui.js?v=20261231f";
import {
  findCreditSupportRecord,
  findPublishedCreditSupportResult,
  renderMethodologySurface,
} from "./methodology_render.js?v=20261231f";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export const NAMED_MODEL_PRESETS = [
  {
    id: "preset-shell-apld-va",
    label: "Powered Shell: APLD 150 IT MW in Dominion VA (w/ 66.4% escrow)",
    model: "Powered-Shell Model",
    keywords: ["APLD", "Applied Digital", "Dominion", "Virginia", "VA", "L/C", "revolver", "escrow", "powered shell"],
    href: "#exposure?mode=shell_model&issuer=APLD&jur=va_dominion&mw=150&escrow=66.38",
  },
  {
    id: "preset-shell-wulf-va",
    label: "Powered Shell: WULF ($150M cap + KY Power claims) in Dominion VA",
    model: "Powered-Shell Model",
    keywords: ["WULF", "TeraWulf", "Kentucky", "Dominion", "Virginia", "L/C", "cap", "powered shell"],
    href: "#exposure?mode=shell_model&issuer=WULF&jur=va_dominion&mw=150",
  },
  {
    id: "preset-shell-corz-oh",
    label: "Powered Shell: CORZ ($200M net L/C after $300M earmark) in AEP Ohio",
    model: "Powered-Shell Model",
    keywords: ["CORZ", "Core Scientific", "Ohio", "AEP", "DCT", "earmark", "L/C", "powered shell"],
    href: "#exposure?mode=shell_model&issuer=CORZ&jur=oh_aep&mw=160",
  },
  {
    id: "preset-shell-glxy-ercot",
    label: "Powered Shell: GLXY Helios II 260 IT MW ERCOT (9.875% bond terms)",
    model: "Powered-Shell Model",
    keywords: ["GLXY", "Galaxy Digital", "Helios", "CoreWeave", "CRWV", "ERCOT", "Texas", "144A"],
    href: "#exposure?mode=shell_model&issuer=GLXY&jur=tx_ercot&mw=260&pue=1.538&capex=18&tier=custom",
  },
  {
    id: "preset-spv-ddtl55",
    label: "GPU SPV Model: CoreWeave DDTL 5.5 ($2.6B · 1.35x DSCR & parent guarantee)",
    model: "GPU SPV Model",
    keywords: ["CRWV", "CoreWeave", "DDTL 5.5", "DDTL V-V", "GPU SPV", "contract tail", "guarantee"],
    href: "#exposure?mode=gpu_spv&fac=crwv_ddtl_55",
  },
  {
    id: "preset-spv-ddtl45",
    label: "GPU SPV Model: CoreWeave DDTL 4.5 ($4.35B · non-recourse SPV)",
    model: "GPU SPV Model",
    keywords: ["CRWV", "CoreWeave", "DDTL 4.5", "DDTL IV-V", "GPU SPV", "non-recourse"],
    href: "#exposure?mode=gpu_spv&fac=crwv_ddtl_45",
  },
  {
    id: "preset-spv-iren",
    label: "GPU SPV Model: IREN / Microsoft GPU Hardware Facility ($3.6B illustration)",
    model: "GPU SPV Model",
    keywords: ["IREN", "Microsoft", "MSFT", "GPU SPV", "hardware", "Hardware 3", "Childress"],
    href: "#exposure?mode=gpu_spv&fac=iren_hw3",
  },
  {
    id: "preset-rbc-severe",
    label: "Insurer RBC Model: Life-Insurer Schedule D NAIC & Extension Stress",
    model: "Insurer RBC Model",
    keywords: ["Corebridge", "MetLife", "Prudential", "NAIC", "Schedule D", "RBC", "insurer", "PLR", "Beignet", "QTS", "Vantage"],
    href: "#exposure?mode=insurer_rbc",
  },
  {
    id: "preset-calc-va",
    label: "Utility Collateral: Dominion Virginia GS-5 ($1.5M/MVA & MAC Cliff)",
    model: "Utility Collateral",
    keywords: ["Dominion", "Virginia", "GS-5", "PUR-2025-00058", "collateral", "MAC", "tariff"],
    href: "#exposure?mode=calculator&jur=va_dominion&credit=non_ig",
  },
  {
    id: "preset-hedge-sim",
    label: "GPU Hedge & DSCR Simulator: NYMEX 730 GPU-hr Futures & Curtailment",
    model: "GPU Hedge & DSCR",
    keywords: ["NYMEX", "CFTC", "Silicon Data", "H100", "B200", "hedge", "DSCR", "futures", "curtailment"],
    href: "#exposure?mode=calculator&sub=hedge&from=models",
  },
];

/**
 * Pure cross-dataset search returning grouped results with exact counts and destination URLs.
 */
export function runGlobalSearch(rawQuery, data, loaded = {}) {
  const q = String(rawQuery || "").trim();
  const parsed = parseSearchQuery(q);
  if (!q) {
    return { query: "", parsed, groups: [], totalMatches: 0, disambiguation: [], unavailableDatasets: [] };
  }

  const enc = encodeURIComponent;
  const groups = [];
  const unavailableDatasets = [];

  const pushGroup = (group) => {
    if (group.count > 0) groups.push(group);
  };

  // 1. Stress Radar
  if (data.stressRadar && Array.isArray(data.stressRadar.signals)) {
    const matched = dedupeRecordsById(
      data.stressRadar.signals.filter((s) =>
        matchesSearch(
          [s.id, s.issuer, s.ticker, s.bucketLabel, s.headline, s.metric, s.detail, s.docketId, s.targetRef?.tranche, s.targetRef?.trancheLabel],
          parsed
        )
      )
    );
    pushGroup({
      id: "stress",
      label: "Stress Radar",
      scope: "Credit + Global Catalysts",
      count: matched.length,
      allHref: `#exposure?mode=stress&q=${enc(q)}`,
      samples: matched.slice(0, 3).map((s) => {
        const m = s.methodologyResult && s.methodologyResult.status === "ok" ? s.methodologyResult : null;
        const sevLabel = s.severity === "elevated" ? "Elevated" : "Watch";
        let subLine = `${sevLabel} · ${s.metric || s.bucketLabel}`;
        if (m && m.ruleId === "coupon_gap_v1") {
          subLine = `${sevLabel} · ${m.ruleId} · ${Number(m.value).toFixed(2)} ${m.unit}`;
        } else if (m && m.ruleId === "bdc_population_v1") {
          const dispTxt = m.dispersionStatus === "ok" && m.dispersionBps != null ? `${m.dispersionBps} bp` : "insufficient coverage";
          subLine = `${sevLabel} · ${m.ruleId} · ${dispTxt} (${m.eligibleFundCount} marks / ${m.allObservedCount} positions)`;
        } else if (m && m.ruleId === "refinancing_exposure_v1") {
          subLine = `${sevLabel} · ${m.ruleId} · ${s.metric || m.combinedPrincipalStatus}`;
        }
        return {
          title: m ? renderMethodologySurface(m, "search", s.facilityId || "") : s.headline,
          sub: subLine,
          href: `#exposure?mode=stress&q=${enc(q)}&sig=${enc(s.id)}`,
        };
      }),
    });
  } else if (loaded.booted && !loaded.stressRadar) {
    unavailableDatasets.push("Stress Radar");
  }

  // 2. Financing Deals (Credit Tape) — unified canonical issuer/role selector shared with Credit Tape
  if (data.creditDeals && Array.isArray(data.creditDeals.deals)) {
    const matchedEntries = [];
    const seenDealIds = new Set();
    for (const d of data.creditDeals.deals) {
      if (!d || (d.id && seenDealIds.has(d.id))) continue;
      const match = classifyCreditDealMatch(d, parsed);
      if (match) {
        if (d.id) seenDealIds.add(d.id);
        matchedEntries.push({ deal: d, match });
      }
    }
    const roleRank = { borrower: 0, tenant: 1, backstop: 2, text: 3, all: 4 };
    matchedEntries.sort(
      (a, b) =>
        (roleRank[a.match.role] ?? 5) - (roleRank[b.match.role] ?? 5) ||
        String(b.deal.date || "").localeCompare(String(a.deal.date || ""))
    );
    const borrowerN = matchedEntries.filter((x) => x.match.role === "borrower").length;
    const relatedN = matchedEntries.filter((x) => x.match.role === "tenant" || x.match.role === "backstop").length;
    const scopeSummary =
      borrowerN > 0 && relatedN > 0
        ? `${borrowerN} borrower · ${relatedN} tenant/related`
        : "SEC EDGAR";
    const csResSearch = findPublishedCreditSupportResult(data.stressRadar);
    pushGroup({
      id: "credit",
      label: "Financing Deals (Credit Tape)",
      scope: scopeSummary,
      count: matchedEntries.length,
      allHref: `#exposure?mode=credit&q=${enc(q)}`,
      samples: matchedEntries.slice(0, 3).map(({ deal: d, match }) => {
        const csRec = csResSearch && csResSearch.status === "ok" ? findCreditSupportRecord(data.stressRadar, d.id) : null;
        const subText = csRec
          ? `${d.couponOrSpread || d.instrumentType} · ${renderMethodologySurface(csResSearch, "search", d.id)}`
          : `${d.couponOrSpread || d.instrumentType} · ${match.roleLabel || (d.tenant_name ? `Issuer/Obligor · Tenant: ${d.tenant_name}` : "Issuer / Obligor")}`;
        return {
          title: `${d.ticker} · ${d.issuer}`,
          sub: subText,
          href: `#exposure?mode=credit&deal=${enc(d.id)}`,
        };
      }),
    });
  }

  // 3. BDC Holdings
  if (data.bdcPrivateCredit && Array.isArray(data.bdcPrivateCredit.positions)) {
    const matched = dedupeRecordsById(
      data.bdcPrivateCredit.positions.filter((p) =>
        matchesSearch([p.borrower, p.fund, p.fundLabel, p.tranche, p.spv, p.tierLabel, p.seniority, p.asc820, p.maturity], parsed)
      )
    );
    pushGroup({
      id: "bdc",
      label: "BDC Holdings (Private Credit)",
      scope: `Q3 10-Qs (${data.bdcPrivateCredit.asOf || "latest"})`,
      count: matched.length,
      allHref: `#exposure?mode=bdc&q=${enc(q)}`,
      samples: matched.slice(0, 3).map((p) => {
        const bp = new URLSearchParams({
          mode: "bdc",
          view: "positions",
          borrower: p.borrower,
          tranche: p.tranche,
        });
        if (p.id) bp.set("focus", p.id);
        if (data.bdcPrivateCredit.asOf) bp.set("period", data.bdcPrivateCredit.asOf);
        return {
          title: `${p.fund}: ${p.spv || p.borrower}`,
          sub: `${p.tranche} · ${p.fvPctFundedPar != null ? `${Number(p.fvPctFundedPar).toFixed(2)}% FV/par` : "Excl.*"}`,
          href: `#exposure?${bp.toString()}`,
        };
      }),
    });
  }

  // 4. Insurer Holdings (Schedule D)
  if (data.insurerScheduleD && Array.isArray(data.insurerScheduleD.positions)) {
    const matched = dedupeRecordsById(
      data.insurerScheduleD.positions.filter((p) =>
        matchesSearch([p.insurer, p.cusip, p.description, p.bucketLabel, p.naicDesignation, p.section, p.maturityDate], parsed)
      ),
      (p) => `${p.insurerId || p.insurer}:${p.cusip}`
    );
    pushGroup({
      id: "insurers",
      label: "Insurer Holdings (Schedule D)",
      scope: "NAIC Statutory",
      count: matched.length,
      allHref: `#exposure?mode=insurers&q=${enc(q)}`,
      samples: matched.slice(0, 3).map((p) => ({
        title: `${p.insurer}: ${p.description}`,
        sub: `CUSIP ${p.cusip} · ${p.naicDesignation}`,
        href: `#exposure?mode=insurers&sub=positions&cusips=${enc(p.cusip)}`,
      })),
    });
  }

  // 5. Issuer Comps
  if (data.dcLoansComps && Array.isArray(data.dcLoansComps.issuers)) {
    const matched = dedupeRecordsById(
      data.dcLoansComps.issuers.filter((r) =>
        matchesSearch(
          [r.ticker, r.issuer, r.cohort, r.revolverSecurity, r.revolverSpreadLabel, r.keyCovenant, r.jvNote, ...(r.gridRegions || [])],
          parsed
        )
      ),
      (r) => r.ticker
    );
    pushGroup({
      id: "comps",
      label: "Issuer Comparisons",
      scope: "9 Public DC Issuers",
      count: matched.length,
      allHref: `#exposure?mode=comps&q=${enc(q)}`,
      samples: matched.slice(0, 3).map((r) => ({
        title: `${r.ticker} — ${r.issuer}`,
        sub: `${r.cohort} · Revolver ${r.revolverCommitM > 0 ? `$${r.revolverCommitM}M` : "None"}`,
        href: `#exposure?mode=comps&tab=revolvers&issuer=${enc(r.ticker)}`,
      })),
    });
  }

  // 6. Named Model Presets (expand inline instead of routing "View all" to a single unrelated preset)
  const matchedPresets = NAMED_MODEL_PRESETS.filter((pr) =>
    matchesSearch([pr.label, pr.model, ...pr.keywords], parsed)
  );
  pushGroup({
    id: "models",
    label: "Financial Models & Presets",
    scope: "Interactive Models",
    count: matchedPresets.length,
    allHref: null,
    inlineExpand: true,
    samples: matchedPresets.slice(0, 3).map((pr) => ({
      title: pr.label,
      sub: pr.model,
      href: pr.href,
    })),
    allSamples: matchedPresets.map((pr) => ({
      title: pr.label,
      sub: pr.model,
      href: pr.href,
    })),
  });

  // 7. Exposure Matrix
  if (data.matrix && Array.isArray(data.matrix.exposureMatrix)) {
    const matched = dedupeRecordsById(
      data.matrix.exposureMatrix.filter((r) =>
        matchesSearch(
          [r.id, r.regime, r.jurisdiction, r.agency, r.mechanism, r.lenderImpact, r.neocloudImpact, r.derivativesImpact, ...(r.riskTags || [])],
          parsed
        )
      ),
      (r) => r.id || r.regime
    );
    pushGroup({
      id: "matrix",
      label: "Exposure Matrix",
      scope: "All Jurisdictions",
      count: matched.length,
      allHref: `#exposure?mode=matrix&risk=${enc(q)}&region=all`,
      samples: matched.slice(0, 2).map((r) => ({
        title: r.regime || r.jurisdiction,
        sub: `${r.agency || ""} · ${r.jurisdiction || ""}`,
        href: `#exposure?mode=matrix&region=all`,
      })),
    });
  }

  // 8. Research & Monday Briefs
  const researchItems = [
    ...getPublicResearchReports(data.research).map((r) => ({
      id: r.id,
      title: r.title,
      sub: `${r.number || "Report"} · ${r.publishedDate || ""}`,
      href: r.reportPath || "#research",
      hay: [r.title, r.subtitle, r.summary, r.category, r.number],
    })),
    ...getPublicResearchMemos(data.research).map((m) => ({
      id: m.id,
      title: m.title,
      sub: `${m.number || "Scenario"} · Scenario Analysis`,
      href: "#research",
      hay: [m.title, m.subtitle, m.summary, m.category, m.number],
    })),
    ...((data.briefs && data.briefs.briefs) || []).map((b) => ({
      id: b.id,
      title: b.title,
      sub: `Monday Brief · ${b.publishedDate || ""}`,
      href: b.briefPath || "#research?sub=briefs",
      hay: [b.title, b.subtitle, b.leadSummary],
    })),
  ];
  const matchedResearch = dedupeRecordsById(researchItems.filter((it) => matchesSearch(it.hay, parsed)));
  pushGroup({
    id: "research",
    label: "Research & Briefs",
    scope: "All Regions · Empirical Reports",
    count: matchedResearch.length,
    allHref: `#research?q=${enc(q)}&region=all`,
    samples: matchedResearch.slice(0, 3).map((r) => ({
      title: r.title,
      sub: r.sub,
      href: r.href,
    })),
  });

  // 9. Proceedings (Dockets)
  if (loaded.dockets && Array.isArray(data.dockets)) {
    const matched = dedupeRecordsById(
      data.dockets.filter((d) =>
        matchesSearch([d.id, d.title, d.docketNumber, d.summary, d.agency, d.jurisdiction, ...(d.tags || [])], parsed)
      )
    );
    pushGroup({
      id: "dockets",
      label: "Proceedings & Dockets",
      scope: "All Jurisdictions",
      count: matched.length,
      allHref: `#dockets?market=all&region=all&q=${enc(q)}`,
      samples: matched.slice(0, 3).map((d) => ({
        title: `${d.agency} ${d.docketNumber}: ${d.title}`,
        sub: `${d.jurisdiction} · ${d.status}`,
        href: `#dockets/${enc(d.id)}`,
      })),
    });
  } else if (loaded.booted && !loaded.dockets) {
    unavailableDatasets.push("Proceedings");
  }

  // 10. Deadlines
  if (loaded.deadlines && Array.isArray(data.deadlines)) {
    const matched = dedupeRecordsById(
      data.deadlines.filter((dl) => matchesSearch([dl.title, dl.notes, dl.agency, dl.docketId, dl.date], parsed))
    );
    pushGroup({
      id: "deadlines",
      label: "Deadlines",
      scope: "All Jurisdictions",
      count: matched.length,
      allHref: `#deadlines?market=all&region=all&q=${enc(q)}`,
      samples: matched.slice(0, 2).map((dl) => ({
        title: `${dl.date} · ${dl.title}`,
        sub: `${dl.agency} · ${dl.deadlineType}`,
        href: dl.docketId ? `#dockets/${enc(dl.docketId)}` : `#deadlines?market=all&region=all&q=${enc(q)}`,
      })),
    });
  } else if (loaded.booted && !loaded.deadlines) {
    unavailableDatasets.push("Deadlines");
  }

  // 11. The Wire
  if (loaded.events && Array.isArray(data.events)) {
    const matched = dedupeRecordsById(
      data.events.filter((e) =>
        matchesSearch([e.title, e.summary, e.whyItMatters, e.agency, e.jurisdiction, e.docketId, ...(e.tags || [])], parsed)
      )
    );
    pushGroup({
      id: "feed",
      label: "The Wire",
      scope: "All Markets · All Regions",
      count: matched.length,
      allHref: `#feed?market=all&region=all&q=${enc(q)}`,
      samples: matched.slice(0, 3).map((e) => ({
        title: e.title,
        sub: `${e.publishedDate} · ${e.agency}`,
        href: `#feed/${enc(e.id)}`,
      })),
    });
  } else if (loaded.booted && !loaded.events) {
    unavailableDatasets.push("The Wire");
  }

  const totalMatches = groups.reduce((acc, g) => acc + g.count, 0);
  const disambiguation = getDisambiguationChoices(q, 5);

  return { query: q, parsed, groups, totalMatches, disambiguation, unavailableDatasets };
}

/**
 * Mount interactive Search RegWatch controller on masthead elements.
 */
export function initGlobalSearch({ getData, getLoaded, onNavigateHash }) {
  const input = document.getElementById("global-search-input");
  const panel = document.getElementById("global-search-panel");
  const mobileToggle = document.getElementById("global-search-mobile-toggle");
  const wrap = document.getElementById("global-search-wrap");
  if (!input || !panel) return null;

  let isOpen = false;
  let activeIndex = -1;
  let priorFocusEl = null;
  let debounceTimer = null;

  const getSelectableLinks = () => Array.from(panel.querySelectorAll("a.gs-result-link, button.gs-disambig-btn"));

  const updateActiveHighlight = () => {
    const items = getSelectableLinks();
    items.forEach((node, idx) => {
      node.classList.toggle("is-kbd-active", idx === activeIndex);
    });
    if (activeIndex >= 0 && items[activeIndex]) {
      items[activeIndex].scrollIntoView({ block: "nearest" });
    }
  };

  const closePanel = (restoreFocus = false) => {
    isOpen = false;
    activeIndex = -1;
    panel.classList.add("hidden");
    input.setAttribute("aria-expanded", "false");
    if (wrap) wrap.classList.remove("is-mobile-open");
    if (mobileToggle) mobileToggle.setAttribute("aria-expanded", "false");
    if (restoreFocus && priorFocusEl && typeof priorFocusEl.focus === "function") {
      try {
        priorFocusEl.focus();
      } catch {
        // Ignore
      }
      priorFocusEl = null;
    }
  };

  const renderResults = () => {
    const q = input.value.trim();
    panel.replaceChildren();
    activeIndex = -1;

    if (!q) {
      const hint = el("div", "gs-panel-hint");
      hint.appendChild(
        el("p", "gs-hint-title", "Search across Credit, BDCs, Insurers, Models, Proceedings & Research")
      );
      const quickRow = el("div", "gs-quick-chips");
      for (const sample of ["CRWV", "CCAC IV", "Dominion", "APLD", "NYMEX", "PJM"]) {
        const chip = el("button", "chip gs-disambig-btn", sample);
        chip.type = "button";
        chip.addEventListener("click", () => {
          input.value = sample;
          renderResults();
          input.focus();
        });
        quickRow.appendChild(chip);
      }
      hint.appendChild(quickRow);
      panel.appendChild(hint);
      return;
    }

    const loaded = typeof getLoaded === "function" ? getLoaded() : {};
    if (!loaded.booted) {
      panel.appendChild(el("div", "gs-panel-status", "Loading RegWatch datasets… results will appear as soon as data loads."));
      return;
    }

    const res = runGlobalSearch(q, typeof getData === "function" ? getData() : {}, loaded);

    // Canonical issuer context banner
    if (res.parsed.matchedIssuers.length === 1) {
      const iss = res.parsed.matchedIssuers[0];
      const ctx = el("div", "gs-entity-banner");
      const tkStr = iss.tickers && iss.tickers.length ? ` (${iss.tickers.join("/")})` : "";
      ctx.appendChild(el("strong", "", `Entity group: ${iss.name}${tkStr}`));
      ctx.appendChild(
        el("span", "gs-entity-note", "Legal obligors & SPVs stay distinct; shared group implies no parent guarantee.")
      );
      if (isIssuerDossierEnabled(iss.id)) {
        const dossierHref = `#issuer/${encodeURIComponent(iss.id)}`;
        const dLink = el("a", "gs-result-link gs-dossier-link", `Open ${iss.name} Issuer Dossier →`);
        dLink.href = dossierHref;
        dLink.addEventListener("click", (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          closePanel(false);
          if (typeof onNavigateHash === "function") {
            e.preventDefault();
            onNavigateHash(dossierHref);
          }
        });
        ctx.appendChild(dLink);
      }
      panel.appendChild(ctx);
    }

    // Disambiguation choices for partial queries matching multiple issuers
    if (res.disambiguation.length) {
      const dis = el("div", "gs-disambig-row");
      dis.appendChild(el("span", "gs-disambig-label", "Refine issuer:"));
      for (const iss of res.disambiguation) {
        const btn = el("button", "chip gs-disambig-btn", iss.tickers?.length ? `${iss.name} (${iss.tickers[0]})` : iss.name);
        btn.type = "button";
        btn.addEventListener("click", () => {
          input.value = iss.name;
          renderResults();
          input.focus();
        });
        dis.appendChild(btn);
      }
      panel.appendChild(dis);
    }

    if (res.unavailableDatasets.length) {
      panel.appendChild(
        el("div", "gs-panel-warn", `Unavailable datasets excluded: ${res.unavailableDatasets.join(", ")}.`)
      );
    }

    if (res.totalMatches === 0) {
      const empty = el("div", "gs-panel-empty");
      empty.appendChild(el("p", "", `No records matched "${q}".`));
      const clr = el("button", "btn btn-outline btn-sm", "Clear search");
      clr.type = "button";
      clr.addEventListener("click", () => {
        input.value = "";
        renderResults();
        input.focus();
      });
      empty.appendChild(clr);
      panel.appendChild(empty);
      return;
    }

    const listWrap = el("div", "gs-groups-list");
    const renderSampleAnchor = (s) => {
      const a = el("a", "gs-result-link gs-item-link");
      a.href = s.href;
      a.appendChild(el("div", "gs-item-title", s.title));
      if (s.sub) a.appendChild(el("div", "gs-item-sub", s.sub));
      a.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        closePanel(false);
        if (s.href.startsWith("#") && typeof onNavigateHash === "function") {
          e.preventDefault();
          onNavigateHash(s.href);
        }
      });
      return a;
    };

    for (const grp of res.groups) {
      const sec = el("div", "gs-group");
      const head = el("div", "gs-group-head");
      const headLeft = el("div", "gs-group-title-wrap");
      headLeft.appendChild(el("span", "gs-group-title", grp.label));
      headLeft.appendChild(el("span", "gs-group-scope", grp.scope));
      head.appendChild(headLeft);

      const itemsUl = el("div", "gs-group-items");
      for (const s of grp.samples) {
        itemsUl.appendChild(renderSampleAnchor(s));
      }

      if (grp.inlineExpand) {
        const allList = Array.isArray(grp.allSamples) ? grp.allSamples : grp.samples;
        if (allList.length > grp.samples.length) {
          const expandBtn = el(
            "button",
            "gs-disambig-btn gs-group-all-link",
            `Show all (${grp.count}) ▾`
          );
          expandBtn.type = "button";
          expandBtn.dataset.gsGroup = grp.id;
          let expanded = false;
          expandBtn.addEventListener("click", () => {
            expanded = !expanded;
            itemsUl.replaceChildren();
            const rows = expanded ? allList : grp.samples;
            for (const item of rows) itemsUl.appendChild(renderSampleAnchor(item));
            expandBtn.textContent = expanded ? "Show fewer ▴" : `Show all (${grp.count}) ▾`;
          });
          head.appendChild(expandBtn);
        } else {
          head.appendChild(
            el("span", "gs-group-scope", `${grp.count} ${grp.count === 1 ? "match" : "matches"}`)
          );
        }
      } else if (grp.allHref) {
        const allLink = el("a", "gs-result-link gs-group-all-link", `View all (${grp.count}) →`);
        allLink.href = grp.allHref;
        allLink.dataset.gsGroup = grp.id;
        allLink.addEventListener("click", (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          closePanel(false);
          if (grp.allHref.startsWith("#") && typeof onNavigateHash === "function") {
            e.preventDefault();
            onNavigateHash(grp.allHref);
          }
        });
        head.appendChild(allLink);
      }

      sec.append(head, itemsUl);
      listWrap.appendChild(sec);
    }
    panel.appendChild(listWrap);
  };

  const openPanel = (captureFocus = true) => {
    if (captureFocus && document.activeElement !== input) {
      priorFocusEl = document.activeElement;
    }
    isOpen = true;
    panel.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
    if (wrap) wrap.classList.add("is-mobile-open");
    if (mobileToggle) mobileToggle.setAttribute("aria-expanded", "true");
    renderResults();
  };

  input.addEventListener("focus", () => openPanel(false));
  input.addEventListener("input", () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!isOpen) openPanel(false);
      else renderResults();
    }, 100);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closePanel(true);
      return;
    }
    if (!isOpen) return;
    const items = getSelectableLinks();
    if (!items.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % items.length;
      updateActiveHighlight();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIndex = activeIndex <= 0 ? items.length - 1 : activeIndex - 1;
      updateActiveHighlight();
    } else if (e.key === "Enter" && activeIndex >= 0 && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].click();
    }
  });

  if (mobileToggle) {
    mobileToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isOpen) {
        closePanel(true);
      } else {
        priorFocusEl = mobileToggle;
        openPanel(false);
        input.focus();
      }
    });
  }

  document.addEventListener("click", (e) => {
    if (isOpen && wrap && !wrap.contains(e.target) && (!mobileToggle || !mobileToggle.contains(e.target))) {
      closePanel(false);
    }
  });

  return {
    focus: () => {
      priorFocusEl = document.activeElement;
      openPanel(false);
      // Defer focus to next frame so triggering keydown ("/") never inserts a stray "/" into the input
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    },
    close: closePanel,
    refreshIfOpen: () => {
      if (isOpen) renderResults();
    },
  };
}
