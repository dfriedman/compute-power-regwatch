/**
 * Compute & Power RegWatch — Original Research Library & Reproducible Notebooks (#research).
 * Phase 2 progressive disclosure: compact 3-column executive index grid above the fold;
 * clicking Read Brief expands the card full-width with Key Findings, full brief, extra scenarios & Python notebooks.
 * Strictly XSS-safe DOM construction (createElement / textContent only, zero innerHTML).
 */

function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function safeExternalLink(url, text, className = "") {
  const a = el("a", className, text);
  if (typeof url === "string" && url.startsWith("https://")) {
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  } else {
    a.href = "#research";
  }
  return a;
}

export function renderResearchView(researchData, docketsById, opts = {}) {
  const frag = document.createDocumentFragment();
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];
  const allMemos = Array.isArray(researchData?.memos) ? researchData.memos : [];

  const filteredMemos = selectedRegions.length
    ? allMemos.filter((m) => {
        const mRegs = Array.isArray(m.regions) ? m.regions : ["US"];
        return mRegs.some((r) => selectedRegions.includes(r));
      })
    : allMemos;
  const memosToShow = filteredMemos.length ? filteredMemos : allMemos;

  const headerSec = el("section", "research-header");
  const titleRow = el("div", "research-header-top");
  const titleWrap = el("div");
  titleWrap.appendChild(el("h2", "section-heading", "Original Research & Reproducible Notebooks"));
  titleWrap.appendChild(
    el(
      "p",
      "matrix-intro",
      "Three quantitative briefs grounded in RegWatch filings, SEC EDGAR credit deals, and live simulators — each backed by a reproducible Python (pandas/matplotlib) notebook."
    )
  );
  titleRow.appendChild(titleWrap);

  const headerActions = el("div", "research-header-actions");
  const dataLink = el("a", "btn btn-outline btn-sm", "Open Data & Python API →");
  dataLink.href = "#about/data";
  headerActions.appendChild(dataLink);
  titleRow.appendChild(headerActions);
  headerSec.appendChild(titleRow);

  if (selectedRegions.length) {
    const scopeNote = el(
      "p",
      "research-scope-note",
      filteredMemos.length
        ? `Region filter active (${selectedRegions.join(" + ")}): showing ${filteredMemos.length} of ${allMemos.length} briefs.`
        : `Region filter active (${selectedRegions.join(" + ")}): showing all ${allMemos.length} cross-jurisdiction briefs.`
    );
    headerSec.appendChild(scopeNote);
  }
  frag.appendChild(headerSec);

  const listWrap = el("div", "research-index-grid");

  for (const memo of memosToShow) {
    const card = el("article", "research-card");
    card.id = `research-${memo.id}`;

    // Compact top metadata line
    const metaRow = el("div", "research-meta-row");
    const metaLeft = el("div", "research-meta-left");
    metaLeft.appendChild(el("span", "badge badge-research-num", memo.number || "Research Note"));
    metaLeft.appendChild(el("span", "calc-row-status", memo.category || "Analysis"));
    metaRow.appendChild(metaLeft);
    metaRow.appendChild(el("span", "date-stamp", memo.readingTime || memo.publishedDate || ""));
    card.appendChild(metaRow);

    if (memo.catalystTag) {
      const catLine = el("div", "research-catalyst-line");
      catLine.appendChild(el("span", "research-catalyst-label", "Catalyst: "));
      catLine.appendChild(document.createTextNode(memo.catalystTag));
      card.appendChild(catLine);
    }

    card.appendChild(el("h3", "research-title", memo.title));
    if (memo.subtitle) {
      card.appendChild(el("p", "research-subtitle", memo.subtitle));
    }

    // Compact 2-headline KPI preview on collapsed card
    if (Array.isArray(memo.keyMetrics) && memo.keyMetrics.length) {
      const kpiPreview = el("div", "research-kpi-preview");
      for (const km of memo.keyMetrics.slice(0, 2)) {
        const box = el("div", "research-kpi-box");
        box.appendChild(el("div", "research-kpi-label", km.label));
        box.appendChild(el("div", "research-kpi-value", km.value));
        kpiPreview.appendChild(box);
      }
      card.appendChild(kpiPreview);
    }

    // Expandable Full Analytical Brief (all 4 KPIs, Key Findings, sections, extra scenarios, dockets & notebooks)
    const drawerId = `memo-body-${memo.id}`;
    const bodyDrawer = el("div", "research-memo-body hidden");
    bodyDrawer.id = drawerId;

    if (Array.isArray(memo.keyMetrics) && memo.keyMetrics.length) {
      const fullKpis = el("div", "research-kpi-grid");
      for (const km of memo.keyMetrics) {
        const box = el("div", "research-kpi-box");
        box.appendChild(el("div", "research-kpi-label", km.label));
        box.appendChild(el("div", "research-kpi-value", km.value));
        if (km.note) box.appendChild(el("div", "research-kpi-note", km.note));
        fullKpis.appendChild(box);
      }
      bodyDrawer.appendChild(fullKpis);
    }

    if (Array.isArray(memo.keyFindings) && memo.keyFindings.length) {
      const kfWrap = el("div", "research-findings");
      kfWrap.appendChild(el("h4", "research-subhead", "Key Findings"));
      const ul = el("ul", "takeaways-list");
      for (const item of memo.keyFindings) {
        ul.appendChild(el("li", "", item));
      }
      kfWrap.appendChild(ul);
      bodyDrawer.appendChild(kfWrap);
    }

    for (const sec of memo.sections || []) {
      const secBlock = el("div", "research-memo-section");
      secBlock.appendChild(el("h4", "research-memo-heading", sec.heading));
      for (const pText of sec.paragraphs || []) {
        secBlock.appendChild(el("p", "research-memo-p", pText));
      }
      bodyDrawer.appendChild(secBlock);
    }

    if (Array.isArray(memo.liveScenarios) && memo.liveScenarios.length > 1) {
      const extraScen = el("div", "research-scenarios");
      extraScen.appendChild(el("span", "research-scenarios-label", "Additional Live Scenarios:"));
      const btnRow = el("div", "research-scenario-btns");
      for (const sc of memo.liveScenarios.slice(1)) {
        const a = el("a", "btn btn-outline btn-sm research-scenario-link", `${sc.label} →`);
        a.href = typeof sc.href === "string" && sc.href.startsWith("#") ? sc.href : "#exposure";
        btnRow.appendChild(a);
      }
      extraScen.appendChild(btnRow);
      bodyDrawer.appendChild(extraScen);
    }

    if (Array.isArray(memo.docketIds) && memo.docketIds.length) {
      const dockWrap = el("div", "research-dockets");
      dockWrap.appendChild(el("span", "research-dockets-label", "Referenced RegWatch Dockets: "));
      const dockLinks = el("div", "card-links");
      for (const did of memo.docketIds) {
        const dock = docketsById && docketsById.get(did);
        const a = el("a", "research-docket-link", dock ? `${dock.agency}: ${dock.docketNumber || dock.title}` : did);
        a.href = `#dockets/${encodeURIComponent(did)}`;
        dockLinks.appendChild(a);
      }
      dockWrap.appendChild(dockLinks);
      bodyDrawer.appendChild(dockWrap);
    }

    // Notebook bar inside expanded brief
    const nbLinks = el("div", "research-notebook-links");
    if (memo.notebookGithubUrl) {
      nbLinks.appendChild(
        safeExternalLink(memo.notebookGithubUrl, "Python Notebook on GitHub ↗", "btn btn-outline btn-sm research-nb-link")
      );
    }
    if (memo.notebookRawUrl) {
      nbLinks.appendChild(
        safeExternalLink(memo.notebookRawUrl, "Download .ipynb ↗", "btn btn-subtle btn-sm research-nb-link")
      );
    }
    bodyDrawer.appendChild(nbLinks);

    // Clean 2-button card footer: Read Brief + Primary Live Scenario CTA
    const footer = el("div", "research-footer");
    const toggleBtn = el("button", "btn btn-outline btn-sm research-expand-btn", "Read Brief ▾");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", "false");
    toggleBtn.setAttribute("aria-controls", drawerId);
    toggleBtn.addEventListener("click", () => {
      const willOpen = bodyDrawer.classList.contains("hidden");
      bodyDrawer.classList.toggle("hidden", !willOpen);
      card.classList.toggle("is-expanded", willOpen);
      toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
      toggleBtn.textContent = willOpen ? "Close Brief ▴" : "Read Brief ▾";
    });
    footer.appendChild(toggleBtn);

    const primaryScen = Array.isArray(memo.liveScenarios) && memo.liveScenarios[0];
    if (primaryScen) {
      const primaryA = el("a", "btn btn-primary btn-sm research-scenario-link", "Run Live Scenario →");
      primaryA.href = typeof primaryScen.href === "string" && primaryScen.href.startsWith("#") ? primaryScen.href : "#exposure";
      primaryA.title = primaryScen.label;
      footer.appendChild(primaryA);
    }

    card.append(bodyDrawer, footer);
    listWrap.appendChild(card);
  }

  frag.appendChild(listWrap);
  return frag;
}
