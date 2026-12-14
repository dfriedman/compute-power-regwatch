/**
 * Compute & Power RegWatch — Original Research Library & Reproducible Notebooks (#research).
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
      researchData?.description ||
        "Original quantitative research memos grounded in RegWatch primary filings, the SEC EDGAR AI credit tape, and interactive stress-test simulators. Every brief ships with live scenario presets and a reproducible Python (pandas/matplotlib) Jupyter notebook."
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
        ? `Region filter active (${selectedRegions.join(" + ")}): showing ${filteredMemos.length} of ${allMemos.length} research briefs covering your selected jurisdiction(s).`
        : `Region filter active (${selectedRegions.join(" + ")}): showing all ${allMemos.length} cross-jurisdiction research briefs.`
    );
    headerSec.appendChild(scopeNote);
  }
  frag.appendChild(headerSec);

  const listWrap = el("div", "research-list");

  for (const memo of memosToShow) {
    const card = el("article", "research-card");
    card.id = `research-${memo.id}`;

    // Top metadata line
    const metaRow = el("div", "research-meta-row");
    const metaLeft = el("div", "research-meta-left");
    metaLeft.appendChild(el("span", "badge badge-research-num", memo.number || "Research Note"));
    metaLeft.appendChild(el("span", "badge badge-research-cat", memo.category || "Analysis"));
    for (const reg of memo.regions || []) {
      metaLeft.appendChild(el("span", `badge badge-region-${String(reg).toLowerCase()}`, reg));
    }
    metaRow.appendChild(metaLeft);

    const metaRight = el("div", "research-meta-right");
    metaRight.appendChild(
      el("span", "date-stamp", `${memo.publishedDate || ""}${memo.readingTime ? ` · ${memo.readingTime}` : ""}`)
    );
    metaRow.appendChild(metaRight);
    card.appendChild(metaRow);

    // Catalyst banner pill
    if (memo.catalystTag) {
      const catLine = el("div", "research-catalyst-line");
      catLine.appendChild(el("span", "research-catalyst-label", "Upcoming Catalyst: "));
      catLine.appendChild(document.createTextNode(memo.catalystTag));
      card.appendChild(catLine);
    }

    // Editorial headline + deck
    card.appendChild(el("h3", "research-title", memo.title));
    if (memo.subtitle) {
      card.appendChild(el("p", "research-subtitle", memo.subtitle));
    }

    // 4-card quantitative KPI strip
    if (Array.isArray(memo.keyMetrics) && memo.keyMetrics.length) {
      const kpiGrid = el("div", "research-kpi-grid");
      for (const km of memo.keyMetrics) {
        const box = el("div", "research-kpi-box");
        box.appendChild(el("div", "research-kpi-label", km.label));
        box.appendChild(el("div", "research-kpi-value", km.value));
        if (km.note) box.appendChild(el("div", "research-kpi-note", km.note));
        kpiGrid.appendChild(box);
      }
      card.appendChild(kpiGrid);
    }

    // Key findings bullets
    if (Array.isArray(memo.keyFindings) && memo.keyFindings.length) {
      const kfWrap = el("div", "research-findings");
      kfWrap.appendChild(el("h4", "research-subhead", "Key Findings"));
      const ul = el("ul", "takeaways-list");
      for (const item of memo.keyFindings) {
        ul.appendChild(el("li", "", item));
      }
      kfWrap.appendChild(ul);
      card.appendChild(kfWrap);
    }

    // Interactive live-scenario CTA buttons
    if (Array.isArray(memo.liveScenarios) && memo.liveScenarios.length) {
      const scenWrap = el("div", "research-scenarios");
      scenWrap.appendChild(el("span", "research-scenarios-label", "Run Live in RegWatch:"));
      const btnRow = el("div", "research-scenario-btns");
      memo.liveScenarios.forEach((sc, idx) => {
        const a = el(
          "a",
          idx === 0 ? "btn btn-primary btn-sm research-scenario-link" : "btn btn-outline btn-sm research-scenario-link",
          `${sc.label} →`
        );
        a.href = typeof sc.href === "string" && sc.href.startsWith("#") ? sc.href : "#exposure";
        btnRow.appendChild(a);
      });
      scenWrap.appendChild(btnRow);
      card.appendChild(scenWrap);
    }

    // Expandable Full Analytical Brief
    const drawerId = `memo-body-${memo.id}`;
    const bodyDrawer = el("div", "research-memo-body hidden");
    bodyDrawer.id = drawerId;

    for (const sec of memo.sections || []) {
      const secBlock = el("div", "research-memo-section");
      secBlock.appendChild(el("h4", "research-memo-heading", sec.heading));
      for (const pText of sec.paragraphs || []) {
        secBlock.appendChild(el("p", "research-memo-p", pText));
      }
      bodyDrawer.appendChild(secBlock);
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

    // Footer bar: Read Full Brief toggle + Reproducible Jupyter Notebook links
    const footer = el("div", "research-footer");
    const toggleBtn = el("button", "btn btn-outline btn-sm research-expand-btn", "Read Full Analytical Brief ▾");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", "false");
    toggleBtn.setAttribute("aria-controls", drawerId);
    toggleBtn.addEventListener("click", () => {
      const willOpen = bodyDrawer.classList.contains("hidden");
      bodyDrawer.classList.toggle("hidden", !willOpen);
      toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
      toggleBtn.textContent = willOpen ? "Hide Full Analytical Brief ▴" : "Read Full Analytical Brief ▾";
    });

    const nbLinks = el("div", "research-notebook-links");
    if (memo.notebookPath) {
      nbLinks.appendChild(el("code", "open-data-code-inline", memo.notebookPath));
    }
    if (memo.notebookGithubUrl) {
      nbLinks.appendChild(
        safeExternalLink(memo.notebookGithubUrl, "View Notebook on GitHub ↗", "btn btn-subtle btn-sm research-nb-link")
      );
    }
    if (memo.notebookRawUrl) {
      nbLinks.appendChild(
        safeExternalLink(memo.notebookRawUrl, "Download .ipynb ↗", "btn btn-subtle btn-sm research-nb-link")
      );
    }

    footer.append(toggleBtn, nbLinks);
    card.append(bodyDrawer, footer);
    listWrap.appendChild(card);
  }

  frag.appendChild(listWrap);
  return frag;
}
