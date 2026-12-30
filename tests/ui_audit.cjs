#!/usr/bin/env node
/**
 * Automated UI, Responsive Layout, Tour, Glossary, Primary-Only Filter,
 * and WCAG 2.1 AA Accessibility Audit.
 * Runs in GitHub Actions with Playwright + @axe-core/playwright installed
 * outside the repo (NODE_PATH=/tmp/ui-audit/node_modules).
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const AxeModule = require("@axe-core/playwright");
const AxeBuilder = AxeModule.default || AxeModule.AxeBuilder || AxeModule;

const BASE_URL = process.env.SITE_URL || "http://127.0.0.1:8765/";
const SUMMARY_FILE = process.env.GITHUB_STEP_SUMMARY || "";
const MOBILE_SCREENSHOT_DIR = process.env.MOBILE_SCREENSHOT_DIR || "";
const DATA_DIR = path.resolve(__dirname, "..", "data");

// Compute expected dataset counts dynamically from data/*.json so UI tests verify
// exact DOM/JSON parity without breaking on hard-coded magic numbers when new rows are added.
const MATRIX_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "matrix.json"), "utf8"));
const SIGNALS_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "market_signals.json"), "utf8"));
const CREDIT_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "credit_deals.json"), "utf8"));
const STRESS_RADAR_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "stress_radar.json"), "utf8"));
const BDC_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "bdc_private_credit.json"), "utf8"));
const INSURER_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "insurer_schedule_d.json"), "utf8"));
const COMPS_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "dc_loans_comps.json"), "utf8"));
const RESEARCH_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "research.json"), "utf8"));

const countByRegion = (rows, region) => rows.filter((r) => (r.region || "US") === region).length;
const EXP_ROWS = MATRIX_DATA.exposureMatrix || [];
const EXPECTED_EXP_TOTAL = EXP_ROWS.length;
const EXPECTED_EXP_BY_REGION = {
  US: countByRegion(EXP_ROWS, "US"),
  UK: countByRegion(EXP_ROWS, "UK"),
  CA: countByRegion(EXP_ROWS, "CA"),
  EU: countByRegion(EXP_ROWS, "EU"),
  AU: countByRegion(EXP_ROWS, "AU"),
};
const TARIFF_ROWS = (MATRIX_DATA.powerTariffsMatrix || []).filter((r) => r.trackForCompute !== false);
const EXPECTED_TARIFFS_TOTAL = TARIFF_ROWS.length;
const EXPECTED_TARIFFS_BY_REGION = {
  US: countByRegion(TARIFF_ROWS, "US"),
  UK: countByRegion(TARIFF_ROWS, "UK"),
  CA: countByRegion(TARIFF_ROWS, "CA"),
  EU: countByRegion(TARIFF_ROWS, "EU"),
  AU: countByRegion(TARIFF_ROWS, "AU"),
};
const SCHEMA_DATA = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "schema.json"), "utf8"));
const PRIMARY_DOMAINS = (SCHEMA_DATA.primaryDomains || []).map((d) => d.toLowerCase());
const isPrimaryUrl = (u) => {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return PRIMARY_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
  } catch {
    return false;
  }
};
const VENUE_ROWS = (MATRIX_DATA.computeDerivativesMatrix || []).filter((r) => isPrimaryUrl(r.sourceUrl));
const EXPECTED_VENUES_TOTAL = VENUE_ROWS.length;
const EXPECTED_VENUE_FRAMEWORKS = VENUE_ROWS.filter((r) => r.entryKind === "framework").length;
const EXPECTED_QUEUE_AUDITS = (SIGNALS_DATA.queueAudits || []).length;
const EXPECTED_SITING_HUBS = (SIGNALS_DATA.sitingScorecard || []).length;
const EXPECTED_CREDIT_DEALS = (CREDIT_DATA.deals || []).length;
const EXPECTED_BDC_POSITIONS = (BDC_DATA.positions || []).length;
const EXPECTED_INSURER_POSITIONS = (INSURER_DATA.positions || []).length;
const EXPECTED_COMP_ISSUERS = (COMPS_DATA.issuers || []).length;
const EXPECTED_PUBLIC_REPORTS = (RESEARCH_DATA.reports || []).filter((r) => r && r.visibility !== "hidden").length;
const EXPECTED_PUBLIC_MEMOS = (RESEARCH_DATA.memos || []).filter((m) => m && m.visibility !== "hidden").length;

const findings = [];
function pass(label, detail = "") {
  console.log(`PASS: ${label}${detail ? ` — ${detail}` : ""}`);
  findings.push({ status: "PASS", label, detail });
}

function writeSummary(error = null) {
  if (!SUMMARY_FILE) return;
  const lines = [
    "## Automated UI & Accessibility Audit (Playwright + axe-core)",
    "",
    error ? `**Result:** FAILED — \`${error.message}\`` : "**Result:** All checks passed",
    "",
    "| Status | Check | Details |",
    "| --- | --- | --- |",
    ...findings.map((f) => `| ${f.status} | ${f.label} | ${f.detail} |`),
    "",
  ];
  fs.appendFileSync(SUMMARY_FILE, lines.join("\n") + "\n", "utf8");
}

async function assertNoHorizontalOverflow(page, contextLabel) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 1,
    `${contextLabel}: horizontal overflow detected (scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth})`
  );
}

async function assertNoMobileCropping(page, contextLabel, opts = {}) {
  await assertNoHorizontalOverflow(page, contextLabel);
  const report = await page.evaluate((options) => {
    const vw = window.innerWidth;
    const issues = [];

    // 1. Check top nav & sub-nav tabs are never silently clipped off-screen
    if (!options.isReport) {
      for (const sel of [".primary-nav .nav-tab", ".sub-nav .sub-nav-tab"]) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.left < -1 || r.right > vw + 2) {
            issues.push(`Nav tab clipped (${sel} "${el.textContent.trim().slice(0, 28)}": x=${Math.round(r.left)}..${Math.round(r.right)} vs vw=${vw})`);
          }
        }
      }
    }

    // 2. Report-specific mobile layout checks (header crush, report-main blowout, prose clipping)
    if (options.isReport) {
      const header = document.querySelector(".report-site-header");
      if (header) {
        const hr = header.getBoundingClientRect();
        if (hr.height > 175) {
          issues.push(`Report header crushed vertically (height=${Math.round(hr.height)}px > 175px)`);
        }
      }
      const mainEl = document.querySelector("#report-main");
      if (mainEl) {
        const mr = mainEl.getBoundingClientRect();
        if (mr.right > vw + 2) {
          issues.push(`#report-main overflows viewport (right=${Math.round(mr.right)} > vw=${vw})`);
        }
      }
      for (const sel of [".report-hero", ".report-h1", ".report-prose", ".report-figure"]) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.right > vw + 2) {
            issues.push(`Report block clipped (${sel}: right=${Math.round(r.right)} > vw=${vw})`);
            break;
          }
        }
      }
    }

    // 3. Stacked mobile matrix/tariff tables must never collapse into narrow vertical strips
    if (options.checkStackedTable && vw <= 640) {
      const cells = Array.from(document.querySelectorAll(".matrix-table tbody tr:not(.hidden) td"))
        .filter((td) => {
          const r = td.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !td.classList.contains("venue-detail-cell");
        })
        .slice(0, 6);
      for (const td of cells) {
        const r = td.getBoundingClientRect();
        if (r.width < vw * 0.65) {
          issues.push(`Stacked table cell collapsed to narrow strip (width=${Math.round(r.width)}px on vw=${vw}px)`);
          break;
        }
      }
    }

    return issues;
  }, opts);

  assert.equal(report.length, 0, `${contextLabel}: mobile cropping/layout regression(s): ${report.join(" | ")}`);
}

async function saveMobileShot(page, filename) {
  if (!MOBILE_SCREENSHOT_DIR) return;
  fs.mkdirSync(MOBILE_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(MOBILE_SCREENSHOT_DIR, filename), fullPage: false });
}

async function runAxeCheck(page, contextLabel) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const severe = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  if (severe.length > 0) {
    const formatted = severe
      .map((v) => `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s): ${v.nodes[0]?.target?.join(" ") || ""})`)
      .join(" | ");
    throw new Error(`${contextLabel}: axe-core found ${severe.length} serious/critical violation(s): ${formatted}`);
  }
  pass(`axe-core (${contextLabel})`, `0 serious/critical violations (${results.violations.length} minor/moderate)`);
}

async function runDesktopAudit(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.route("https://static.cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
  );
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.url().startsWith(BASE_URL) && res.status() >= 400) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.waitForSelector("#overview-section");

  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join("; ")}`);
  assert.equal(failedRequests.length, 0, `Failed requests: ${failedRequests.join("; ")}`);
  pass("Desktop load & network health", "0 console/page/HTTP errors; bare URL opens Overview");

  await assertNoHorizontalOverflow(page, "Desktop #overview");

  // Phase 2 layout: 6 top-level pillars + persistent 1-click sub-nav strip + permanent Search RegWatch
  assert.ok(await page.locator("#launch-banner").isHidden(), "Launch banner should stay hidden by default (footer + About handle disclosure)");
  assert.ok(await page.locator("#onboarding-guide").isHidden(), "Quick Guide should be collapsed by default on first visit");
  assert.equal(await page.locator("#kpi-grid").count(), 0, "Duplicate KPI strip should be removed");
  assert.equal(await page.locator(".primary-nav .nav-tab").count(), 6, "Expected 6 single-row top-level pillar tabs (Overview, Power, Compute, Credit, Models, Research)");
  assert.ok(await page.isVisible("#global-search-input"), "Expected permanent Search RegWatch input in desktop masthead");
  const navBox = await page.locator(".primary-nav").boundingBox();
  assert.ok(navBox && navBox.height <= 52, `Primary nav should stay strictly 1 row (height=${Math.round(navBox?.height || 0)}px)`);
  assert.ok(await page.isVisible("#sub-nav"), "Expected persistent 1-click sub-nav strip below primary pillars");

  // A08 & A09: Overview indicators (4), research questions (8), recent updates, and WCAG AA
  assert.equal(await page.locator("#overview-indicators .overview-kpi-card").count(), 4, "A09: Expected 4 clickable live indicator cards on Overview");
  assert.equal(await page.locator("#overview-questions .overview-question-card").count(), 8, "A09: Expected 8 clickable research questions on Overview");
  await runAxeCheck(page, "Desktop #overview Light Mode");

  // Switch to Power Wire to run Wire/Briefing/Filter checks
  await page.click('.nav-tab[data-pillar="power"]');
  await page.waitForSelector("#view-container .card");
  await assertNoHorizontalOverflow(page, "Desktop #feed");
  assert.equal(await page.locator("#sub-nav .nav-count").count(), 3, "Expected 3 live count badges on Monitor sub-nav tabs");
  assert.ok(await page.isVisible("#sector-select"), "Expected inline Market dropdown (#sector-select)");

  // Streamlined single-row Next Catalysts Briefing Band (Option A — zero repetition with The Wire)
  assert.ok(await page.isVisible("#briefing-band"), "Next Catalysts band should be visible on Feed");
  const briefingBox = await page.locator("#briefing-band").boundingBox();
  assert.ok(
    briefingBox && briefingBox.y < 360,
    `Desktop Next Catalysts band should appear near top of viewport with collapsed guide (got y=${Math.round(briefingBox?.y || 9999)})`
  );
  const signalCount = await page.locator("#briefing-band .signal-card").count();
  const milestoneCount = await page.locator("#briefing-band .catalyst-milestone").count();
  const digestCount = await page.locator("#weekly-digest-panel").count();
  const homePulseCount = await page.locator("#briefing-band .pulse-card").count();
  assert.equal(signalCount, 0, `Option A removes repetitive Top Signals cards, found ${signalCount}`);
  assert.ok(milestoneCount >= 3, `Expected >= 3 Next Catalysts timeline milestones, found ${milestoneCount}`);
  assert.equal(digestCount, 0, `Option A removes repetitive 'This Week in 60 Seconds' digest, found ${digestCount}`);
  assert.equal(homePulseCount, 0, "Activity Pulse should be moved off the homepage to About");

  // Collapsible Next Catalysts toggle check
  assert.ok(await page.isVisible("#briefing-collapse-btn"), "Expected collapsible Next Catalysts toggle button");
  await page.click("#briefing-collapse-btn");
  assert.ok(await page.locator("#briefing-body-wrap").isHidden(), "Clicking Hide should collapse Next Catalysts body");
  await page.click("#briefing-collapse-btn");
  assert.ok(await page.isVisible("#briefing-body-wrap"), "Clicking Show should re-expand Next Catalysts body");

  // Milestone click opens exact proceeding directly
  const firstDocketMilestone = page.locator("#briefing-band .catalyst-milestone[data-docket-id]").first();
  const targetDocketId = await firstDocketMilestone.getAttribute("data-docket-id");
  assert.ok(targetDocketId, "Expected Catalyst Timeline milestone with linked docketId");
  await firstDocketMilestone.click();
  await page.waitForSelector(`#docket-${targetDocketId}.highlight-target`);
  await page.click('.nav-tab[data-pillar="power"]');
  await page.waitForSelector("#view-container .card");

  pass(
    "Desktop Next Catalysts band, collapsible drawer & direct milestone nav",
    `Nav height=${Math.round(navBox.height)}px; Next Catalysts at y=${Math.round(briefingBox.y)}px (${milestoneCount} milestones, 0 duplicate signal/digest blocks); milestone opened ${targetDocketId} directly`
  );

  // Verify Compact default + quiet inline provenance metadata (no 'Depth unrecorded' noise) + per-card expand + Detailed toggle
  assert.equal(await page.getAttribute("#density-compact-btn", "aria-pressed"), "true", "Compact view should be default");
  assert.ok(await page.locator('#view-container .wire-provenance[data-depth="headline_only"]').first().isVisible(), "Headline-only secondary card should display quiet provenance text");
  assert.ok(await page.locator('#view-container .wire-provenance[data-depth="full_document"]').first().isVisible(), "Full-document primary card should display quiet provenance text");
  assert.equal(await page.locator("#view-container .wire-provenance", { hasText: "Depth unrecorded" }).count(), 0, "Wire cards should not display 'Depth unrecorded' noise");
  const firstBridgeCard = page.locator("#view-container .card:has(.badge-bridge)").first();
  const bridgeExpandBtn = firstBridgeCard.locator(".card-expand-btn");
  assert.ok(await bridgeExpandBtn.isVisible(), "Compact Bridge card should show Details button");
  await bridgeExpandBtn.click();
  assert.equal(await bridgeExpandBtn.getAttribute("aria-expanded"), "true", "Clicking Details should expand Bridge card");
  const firstBridgeBox = firstBridgeCard.locator(".bridge-analysis-box");
  assert.ok(await firstBridgeBox.isVisible(), "Expanded Cross-Market Bridge card should render separated Analytical Framing box");
  assert.match((await firstBridgeBox.textContent()) || "", /Analytical Framing/);
  await page.click("#density-detailed-btn");
  assert.equal(await page.getAttribute("#density-detailed-btn", "aria-pressed"), "true");
  assert.equal(await page.locator("#view-container .card-compact").count(), 0, "Detailed view should expand all cards");
  await page.click("#density-compact-btn");
  pass("Compact / Detailed toggle, Evidence Depth & Bridge Framing", "Compact default, Evidence Depth badge, separated Analytical Framing box on expand, and Detailed toggle work cleanly");

  // Open Quick Guide via Help & Glossary popover & verify Role Playbooks are at the END ("Start by role")
  await page.click("#help-menu-btn");
  assert.ok(await page.isVisible("#help-popover"), "Clicking Help & Glossary should open popover");
  await page.click("#guide-toggle");
  assert.ok(await page.isVisible("#onboarding-guide"), "Clicking Quick Guide should open inline guide");
  const sectionLabels = await page.locator("#onboarding-guide .guide-section-label").allTextContents();
  assert.deepEqual(sectionLabels, ["How the site is organized", "Start by role"]);

  // Role shortcut flow -> updates #sector-select (Analyst -> Cross-Market Bridge)
  await page.click('.preset-btn[data-preset-id="analyst"]');
  await page.waitForTimeout(100);
  const hashAfterPreset = await page.evaluate(() => window.location.hash);
  assert.ok(hashAfterPreset.includes("sector=bridge"), `Expected sector=bridge in hash, got ${hashAfterPreset}`);
  assert.equal(await page.inputValue("#sector-select"), "bridge", "Expected #sector-select to sync to 'bridge'");
  await page.click("#reset-filters-btn");
  assert.equal(await page.inputValue("#sector-select"), "hub", "Expected Reset to restore #sector-select to 'hub'");

  // Pattern B + Asymmetric Bridge + Option 2A:
  // Power Markets hides Direct-only chip and excludes Compute agencies (BIS/CFTC); Compute Markets shows Direct Compute chip
  const powerWireTotal = Number(await page.locator("#stat-events").textContent());
  assert.match((await page.locator("#wire-heading").textContent()) || "", /Power Markets/);
  assert.ok(await page.locator("#direct-only-btn").isHidden(), "Direct-only chip should be hidden on Power Markets (asymmetric Bridge)");
  assert.equal(await page.locator('#agency-select option[value="BIS"]').count(), 0, "BIS (Compute) must not leak into Power Markets agency dropdown");
  await page.click('.nav-tab[data-pillar="compute"]');
  await page.waitForSelector("#view-container .card");
  assert.match((await page.locator("#wire-heading").textContent()) || "", /Compute Markets/);
  assert.match((await page.locator("#briefing-band .briefing-kicker").first().textContent()) || "", /Compute Markets/);
  assert.ok(await page.isVisible("#direct-only-btn"), "Direct Compute only chip should be visible on Compute Markets");
  const computeWithBridgeCount = Number(await page.locator("#stat-events").textContent());
  assert.ok(computeWithBridgeCount >= 35 && computeWithBridgeCount < powerWireTotal, `Expected Compute+Bridge count (${computeWithBridgeCount}) between 35 and Power (${powerWireTotal})`);
  // Direct Compute only toggle narrows to pure Compute records
  await page.click("#direct-only-btn");
  assert.equal(await page.getAttribute("#direct-only-btn", "aria-pressed"), "true");
  assert.ok((await page.evaluate(() => window.location.hash)).includes("direct=1"), "Expected direct=1 in hash");
  const computeDirectCount = Number(await page.locator("#stat-events").textContent());
  assert.ok(computeDirectCount >= 10 && computeDirectCount < computeWithBridgeCount, `Expected Direct Compute (${computeDirectCount}) < Compute+Bridge (${computeWithBridgeCount})`);
  await page.click("#direct-only-btn");
  assert.equal(Number(await page.locator("#stat-events").textContent()), computeWithBridgeCount, "Un-toggling Direct Compute should restore Bridge-inclusive count");

  // Milestone 3: BIS semiconductor export-control agency filter inside Compute Markets
  await page.selectOption("#agency-select", "BIS");
  const bisCards = await page.locator("#view-container .card").count();
  assert.ok(bisCards >= 3, `Expected >= 3 BIS export-control events when filtering by BIS, found ${bisCards}`);
  await page.click("#reset-filters-btn");

  // Return to Power Markets for primary-only & recency checks
  await page.click('.nav-tab[data-pillar="power"]');
  await page.waitForSelector("#view-container .card");

  // Primary filings only filter toggle (excludes both Secondary coverage AND Official portal doc-pending landing pages)
  await page.click("#primary-only-btn");
  assert.equal(await page.getAttribute("#primary-only-btn", "aria-pressed"), "true");
  const hashPrimary = await page.evaluate(() => window.location.hash);
  assert.ok(hashPrimary.includes("primary=1"), `Expected primary=1 in hash, got ${hashPrimary}`);
  const secondaryVisible = await page.locator("#view-container .badge-secondary").count();
  const portalVisible = await page.locator("#view-container .badge-portal-pending").count();
  assert.equal(secondaryVisible, 0, `Expected 0 Secondary badges with Primary only active, found ${secondaryVisible}`);
  assert.equal(portalVisible, 0, `Expected 0 portal-pending landing pages with Primary only active, found ${portalVisible}`);
  await page.click("#reset-filters-btn");

  // Milestone 1: Feed Recency filter (Last 7 Days / Last 30 Days)
  await page.selectOption("#recency-select", "7");
  assert.ok((await page.evaluate(() => window.location.hash)).includes("days=7"), "Expected days=7 in hash");
  const last7Count = await page.locator("#view-container .card").count();
  assert.ok(last7Count > 0, `Expected >0 events in Last 7 Days, found ${last7Count}`);
  await page.click("#reset-filters-btn");
  assert.equal(await page.inputValue("#recency-select"), "all", "Expected Reset to restore recency filter to all");

  pass("Pattern B hubs, Direct-only toggle, Goal preset, Recency, BIS & Primary-only filter", "Power/Compute hub separation, Direct toggle, Preset, Recency, BIS export controls & Primary-only filter work cleanly");

  // Acronym glossary inline tooltips + modal (target visible glossary term in Compact mode)
  const visibleTerm = page.locator("#view-container .card-lead .glossary-term").first();
  const abbrCount = await page.locator("#view-container .card-lead .glossary-term").count();
  assert.ok(abbrCount > 0, "Expected visible inline .glossary-term acronyms in compact feed cards");
  await visibleTerm.focus();
  assert.ok(await page.isVisible("#glossary-floating-tooltip"), "Inline glossary tooltip should appear on focus");
  await page.keyboard.press("Escape");

  await page.click("#help-menu-btn");
  await page.click("#glossary-btn");
  assert.ok(await page.isVisible(".glossary-modal"), "Glossary modal should open on click");
  await page.fill("#glossary-search-input", "BRA");
  const braText = await page.locator(".glossary-list-wrap").textContent();
  assert.match(braText || "", /Base Residual Auction/);
  await page.keyboard.press("Escape");
  assert.ok(await page.locator(".glossary-modal").isHidden(), "Glossary modal should close on Escape");
  pass("Cross-sector Acronym Glossary", `${abbrCount} inline tooltips on page + searchable modal`);

  // 6-step Multi-Pillar Spotlight Tour (Steps 1–5 spotlighted across all 4 pillars; Step 6 has Role Shortcuts)
  await page.click("#guide-start-tour-btn");
  for (let i = 1; i <= 6; i += 1) {
    const stepLabel = await page.locator(".tour-step-count").textContent();
    assert.equal(stepLabel, `Step ${i} of 6`, `Expected Step ${i} of 6, got ${stepLabel}`);
    if (i <= 5) {
      const box = await page.locator(".tour-spotlight").boundingBox();
      assert.ok(box && box.width > 40 && box.height > 20, `Desktop tour Step ${i}: spotlight missing or collapsed`);
      if (i === 1) {
        const subNavBox = await page.locator("#sub-nav").boundingBox();
        const dialogBox = await page.locator(".tour-dialog").boundingBox();
        assert.ok(
          subNavBox && dialogBox && dialogBox.y >= subNavBox.y + subNavBox.height - 2,
          `Desktop tour Step 1 dialog (y=${dialogBox?.y}) should not cover #sub-nav (bottom=${subNavBox ? subNavBox.y + subNavBox.height : "?"})`
        );
      }
    } else {
      const tourPresets = await page.locator(".tour-dialog .preset-btn").count();
      assert.equal(tourPresets, 6, `Expected 6 Role Playbook shortcuts on Step 6, found ${tourPresets}`);
    }
    await page.locator(".tour-nav-btns .btn-primary").click();
    await page.waitForTimeout(140);
  }
  assert.ok(await page.locator(".tour-dialog").isHidden(), "Tour dialog should close after clicking Done");
  pass("Desktop 6-step Spotlight Tour", "Steps 1–5 traverse all 4 pillars with non-overlapping Step 1; Step 6 shows 6 Role Shortcuts");

  // All 4 Pillars (Pattern B: Power Markets | Compute Markets | Credit | Research) + Persistent Sub-Nav destinations
  const openRoute = async (routeKey) => {
    if (routeKey === "dockets") {
      await page.click('.nav-tab[data-pillar="power"]');
      await page.click("#sub-dockets");
    } else if (routeKey === "deadlines") {
      await page.click('.nav-tab[data-pillar="power"]');
      await page.click("#sub-deadlines");
    } else if (routeKey === "exposure") {
      await page.click('.nav-tab[data-pillar="lab"]');
      await page.click("#sub-exposure");
      await page.click('.exposure-lens-btn[data-lens-id="all"]');
    } else if (routeKey === "matrix") {
      await page.click('.nav-tab[data-pillar="power"]');
      await page.click("#sub-tariffs");
    } else if (routeKey === "research") {
      await page.click('.nav-tab[data-pillar="research"]');
    } else if (routeKey === "about") {
      await page.click("#header-about-link");
    } else {
      await page.click('.nav-tab[data-pillar="power"]');
      await page.click("#sub-feed");
    }
  };

  // Acceptance criterion: Top-level nav shows exactly Overview, Power, Compute, Credit, Models, Research
  const topNavLabels = (await page.locator(".primary-nav .nav-tab").allTextContents()).map((s) => s.trim());
  assert.deepEqual(
    topNavLabels,
    ["Overview", "Power", "Compute", "Credit", "Models", "Research"],
    `Expected exact 6 top-level nav tabs, got ${JSON.stringify(topNavLabels)}`
  );

  // 6-Pillar Entry: Credit opens Stress Radar (w/ Financing Deals 1 click away); Models opens Powered-Shell Model
  await page.click('.nav-tab[data-pillar="lab"]');
  assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=stress", "Credit pillar must open Stress Radar");
  assert.ok(await page.isVisible("#stress-radar-section"), "Expected Stress Radar visible on Credit pillar");
  await page.click("#sub-credit");
  assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=credit", "Financing Deals sub-tab must open Credit Tape");
  assert.ok(await page.isVisible("#credit-tape-section"), "Expected Credit Tape visible on #sub-credit");
  await page.click('.nav-tab[data-pillar="models"]');
  assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=shell_model", "Models pillar must open Powered-Shell Model");
  assert.ok(await page.isVisible("#powered-shell-model-section"), "Expected Powered-Shell Model visible on Models pillar");
  await page.click("#sub-gpu-spv");
  assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=gpu_spv");
  assert.ok(await page.isVisible("#gpu-spv-model-section"), "Expected GPU SPV Model visible on #sub-gpu-spv");
  await page.click("#sub-insurer-rbc");
  assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=insurer_rbc");
  assert.ok(await page.isVisible("#insurer-rbc-model-section"), "Expected Insurer RBC Model visible on #sub-insurer-rbc");
  await page.click('.nav-tab[data-pillar="power"]');
  await page.waitForSelector("#view-container .card");

  // Public aggregator mode: no human-verification or 'Unreviewed' badges appear on Top Signals or Next Catalysts
  const sigReviewBadges = await page.locator("#briefing-band .signal-review-badge").count();
  assert.equal(sigReviewBadges, 0, "Top Signals should not render human-verification badges");
  const catReviewMarkers = await page.locator("#briefing-band .catalyst-review-marker").count();
  assert.equal(catReviewMarkers, 0, "Next Catalysts should not render verification/unreviewed markers");

  const assertNoOriginalResearch = async (label) => {
    const bodyTxt = await page.evaluate(() => document.body.innerText || "");
    assert.ok(
      !/original research/i.test(bodyTxt),
      `Forbidden phrase 'Original Research' appeared on ${label}`
    );
  };
  const assertNoUndefinedOrNaN = async (label) => {
    const bad = await page.evaluate(() => {
      const hits = [];
      const txt = document.body.innerText || "";
      if (/\bundefined\b/.test(txt)) hits.push("body text contains 'undefined'");
      if (/\bNaN\b/.test(txt)) hits.push("body text contains 'NaN'");
      for (const el of document.querySelectorAll("[title], [aria-label]")) {
        for (const attr of ["title", "aria-label"]) {
          const val = el.getAttribute(attr);
          if (val && (/\bundefined\b/.test(val) || /\bNaN\b/.test(val))) {
            hits.push(`${el.tagName.toLowerCase()}[${attr}="${val.slice(0, 80)}"]`);
            if (hits.length >= 5) return hits;
          }
        }
      }
      return hits;
    });
    assert.equal(bad.length, 0, `${label}: rendered undefined/NaN values: ${bad.join("; ")}`);
  };
  await assertNoOriginalResearch("Desktop #feed");
  await assertNoUndefinedOrNaN("Desktop #feed");

  for (const [view, expectedMeta] of [
    ["dockets", /tracked proceedings/],
    ["deadlines", /upcoming .* completed\/closed tracked deadlines/],
    ["exposure", null],
    ["matrix", null],
    ["research", null],
    ["about", null],
    ["feed", /regulatory developments/],
  ]) {
    await openRoute(view);
    await assertNoHorizontalOverflow(page, `Desktop #${view}`);
    await assertNoOriginalResearch(`Desktop #${view}`);
    await assertNoUndefinedOrNaN(`Desktop #${view}`);
    if (view === "dockets") {
      assert.ok(await page.locator("#recency-select").isHidden(), "Inapplicable recency select should be hidden on #dockets");
      assert.ok(await page.isVisible("#dockets-expand-all-btn"), "Expected Expand all details toggle on #dockets");
      const firstDocketDetailsBtn = page.locator("#view-container .docket-card .card-footer .card-expand-btn").first();
      assert.equal(await firstDocketDetailsBtn.getAttribute("aria-expanded"), "false", "Docket card details should start compact/collapsed by default");
      await firstDocketDetailsBtn.click();
      assert.equal(await firstDocketDetailsBtn.getAttribute("aria-expanded"), "true", "Clicking docket Details toggle should expand details");
      await firstDocketDetailsBtn.click();
      const stepperCount = await page.locator("#view-container .docket-stepper").count();
      const relCount = await page.locator("#view-container .related-docket-link").count();
      assert.ok(stepperCount > 0, "Expected 4-stage visual docket steppers on #dockets");
      assert.ok(relCount > 0, "Expected clickable related/successor docket links on #dockets");
      const firstTlToggle = page.locator("#view-container .docket-timeline-toggle").first();
      assert.equal(await firstTlToggle.getAttribute("aria-expanded"), "false", "Docket timelines should start collapsed by default");
      await firstTlToggle.click();
      assert.equal(await firstTlToggle.getAttribute("aria-expanded"), "true", "Clicking docket timeline toggle should expand filings");
    }
    if (view === "deadlines") {
      assert.ok(await page.locator("#impact-select").isHidden(), "Inapplicable impact select should be hidden on #deadlines");
      assert.ok(await page.locator("#recency-select").isHidden(), "Inapplicable recency select should be hidden on #deadlines");
      assert.ok(await page.isVisible("#deadlines-visual-strip"), "Expected 180-day visual timeline strip on #deadlines List view");
      assert.ok((await page.locator("#deadlines-visual-strip .chart-timeline-node").count()) >= 3, "Expected clickable timeline markers on #deadlines");
      const earlyCount = await page.locator("#view-container .countdown-completed-early").count();
      assert.ok(earlyCount >= 1, "Expected completed_early pill for satisfied NERC Dec 31 deadline");
      const timedCutoffs = await page.locator("#view-container .deadline-countdown", { hasText: "5:00 p.m. ET cutoff" }).count();
      assert.ok(timedCutoffs >= 3, `Expected >= 3 timed 5:00 p.m. ET FERC filing cutoffs, found ${timedCutoffs}`);
      const timedMeetings = await page.locator("#view-container .deadline-countdown", { hasText: "10:00 a.m. ET meeting" }).count();
      assert.ok(timedMeetings >= 1, `Expected >= 1 timed 10:00 a.m. ET stakeholder meeting, found ${timedMeetings}`);
      const timedWatches = await page.locator("#view-container .deadline-countdown", { hasText: "Watch after 4:00 p.m. ET" }).count();
      assert.ok(timedWatches >= 1, `Expected >= 1 timed publication watch (PJM BRA), found ${timedWatches}`);
      const ukTimedCutoffs = await page.locator("#view-container .deadline-countdown", { hasText: "11:59 p.m. GMT cutoff" }).count();
      assert.ok(ukTimedCutoffs >= 1, `Expected >= 1 timed UK 11:59 p.m. GMT cutoff, found ${ukTimedCutoffs}`);
      const euTimedCutoffs = await page.locator("#view-container .deadline-countdown", { hasText: "11:59 p.m. CET cutoff" }).count();
      assert.ok(euTimedCutoffs >= 1, `Expected >= 1 timed EU 11:59 p.m. CET cutoff, found ${euTimedCutoffs}`);
      const dlReviewMarkers = await page.locator("#view-container .deadline-review-marker").count();
      assert.equal(dlReviewMarkers, 0, `Deadlines tab should not render verification/unreviewed markers, found ${dlReviewMarkers}`);

      // Milestone 1: Deadlines Swimlane Timeline toggle & accessibility check
      await page.click("#deadlines-layout-timeline");
      assert.equal(await page.evaluate(() => window.location.hash), "#deadlines?layout=timeline");
      assert.ok(await page.isVisible("#deadlines-swimlane-board"), "Expected Swimlane Timeline board on click");
      const laneCount = await page.locator("#deadlines-swimlane-board .swimlane-row[data-lane-id]").count();
      assert.ok(laneCount >= 4, `Expected >= 4 populated deadline swimlanes, found ${laneCount}`);
      await assertNoHorizontalOverflow(page, "Desktop #deadlines Swimlane Timeline");
      await runAxeCheck(page, "Desktop #deadlines Swimlane Timeline");
      await page.click("#deadlines-layout-list");
      assert.equal(await page.evaluate(() => window.location.hash), "#deadlines");
    }
    if (view === "exposure") {
      assert.ok(await page.isVisible("#exposure-matrix-section"), "Expected standalone Exposure Matrix on #exposure");
      assert.ok(await page.isVisible(".risk-taxonomy-strip"), "Expected Post-Hedge Risk Taxonomy Key on #exposure");
      const allRows = await page.locator("#exposure-matrix-section tbody tr").count();
      assert.equal(allRows, EXPECTED_EXP_TOTAL, `Expected ${EXPECTED_EXP_TOTAL} Exposure Matrix rows under All Exposures, found ${allRows}`);
      const expTableOverflow = await page.evaluate(() => {
        const wrap = document.querySelector("#exposure-matrix-section .table-wrap");
        const tbl = document.querySelector("#exposure-matrix-section .exposure-table");
        return tbl && wrap ? tbl.scrollWidth - wrap.clientWidth : 999;
      });
      assert.ok(expTableOverflow <= 2, `Exposure table overflowed wrapper by ${expTableOverflow}px on desktop`);

      // Test sticky Nav Jurisdiction Scope Popover on Exposure Matrix (6-region multi-select + International secondary group label)
      await page.click("#jurisdiction-btn");
      assert.ok(await page.isVisible("#jurisdiction-popover"), "Expected sticky Jurisdiction popover to open");
      const intlGroupLabel = await page.locator("#jurisdiction-popover .jurisdiction-group-label").textContent();
      assert.equal((intlGroupLabel || "").trim(), "International (secondary)", "Expected International (secondary) label in region filter");
      for (const code of ["US", "UK", "CA", "EU", "AU", "APAC"]) {
        assert.equal(await page.isChecked(`#jurisdiction-popover input[data-region-id="${code}"]`), true, `${code} should be checked when All regions active`);
      }
      await runAxeCheck(page, "Desktop Jurisdiction Scope Popover");
      await page.click('#jurisdiction-popover button[data-region-only="AU"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?region=au");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "AU");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), EXPECTED_EXP_BY_REGION.AU, `Expected ${EXPECTED_EXP_BY_REGION.AU} AU Exposure Matrix rows`);
      // True multi-select: checking EU while AU is selected produces AU + EU, adding UK produces "3 regions"
      await page.click("#jurisdiction-btn");
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="US"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="UK"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="CA"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="EU"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="APAC"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="AU"]'), true);
      await page.click('#jurisdiction-popover input[data-region-id="EU"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "AU + EU");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?region=au%2Ceu");
      const expAuEu = EXPECTED_EXP_BY_REGION.AU + EXPECTED_EXP_BY_REGION.EU;
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), expAuEu, `Expected ${expAuEu} Exposure Matrix rows for AU + EU`);
      await page.click('#jurisdiction-popover input[data-region-id="UK"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "3 regions");
      const expAuEuUk = expAuEu + EXPECTED_EXP_BY_REGION.UK;
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), expAuEuUk, `Expected ${expAuEuUk} Exposure Matrix rows for AU + EU + UK`);
      await page.click('#jurisdiction-popover input[data-region-id="CA"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "4 regions");
      const expAuEuUkCa = expAuEuUk + EXPECTED_EXP_BY_REGION.CA;
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), expAuEuUkCa, `Expected ${expAuEuUkCa} Exposure Matrix rows for AU + EU + UK + CA`);
      await page.click('#jurisdiction-popover input[data-region-id="US"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "5 regions");
      // Checking APAC as the 6th region restores All regions with all 6 boxes checked!
      await page.click('#jurisdiction-popover input[data-region-id="APAC"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
      for (const code of ["US", "UK", "CA", "EU", "AU", "APAC"]) {
        assert.equal(await page.isChecked(`#jurisdiction-popover input[data-region-id="${code}"]`), true);
      }
      await page.click('#jurisdiction-popover button[data-region-only="US"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?region=us");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "US");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), EXPECTED_EXP_BY_REGION.US, `Expected ${EXPECTED_EXP_BY_REGION.US} US Exposure Matrix rows`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-id="all"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");

      for (const [lensId, expectedKicker] of [
        ["lender", "Lender lens:"],
        ["neocloud", "Neocloud lens:"],
        ["derivatives", "Derivatives lens:"],
      ]) {
        await page.click(`.exposure-lens-btn[data-lens-id="${lensId}"]`);
        const curHash = await page.evaluate(() => window.location.hash);
        assert.equal(curHash, `#exposure?lens=${lensId}`, `Expected shareable URL hash #exposure?lens=${lensId}, got ${curHash}`);
        const lensRows = await page.locator("#exposure-matrix-section tbody tr").count();
        assert.ok(lensRows > 0 && lensRows < allRows, `Expected lens '${lensId}' to filter rows (got ${lensRows}/${allRows})`);
        const firstRowAnalysis = await page.locator("#exposure-matrix-section tbody tr .exp-rationale").first().textContent();
        assert.ok(
          (firstRowAnalysis || "").includes(expectedKicker),
          `Expected audience-specific kicker '${expectedKicker}' in row analysis, got: ${firstRowAnalysis}`
        );
        await assertNoHorizontalOverflow(page, `Desktop #exposure lens=${lensId}`);
      }
      await page.click('.exposure-lens-btn[data-lens-id="all"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), EXPECTED_EXP_TOTAL, `Expected All Exposures to restore ${EXPECTED_EXP_TOTAL} rows`);

      // Milestone 1: Exposure Matrix status filter, risk filter pill, search & CSV export
      await page.click('#exposure-matrix-section button[data-exp-status="in_force"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?status=in_force");
      const inForceExpCount = await page.locator("#exposure-matrix-section tbody tr").count();
      assert.ok(inForceExpCount > 0 && inForceExpCount < EXPECTED_EXP_TOTAL, `Expected In-Force exposure filter to narrow rows (got ${inForceExpCount}/${EXPECTED_EXP_TOTAL})`);
      await page.click('#exposure-matrix-section button[data-exp-status="all"]');
      await page.click('#exposure-matrix-section button.risk-filter-pill[data-risk-key="liquidity"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?risk=liquidity");
      const liqCount = await page.locator("#exposure-matrix-section tbody tr").count();
      assert.ok(liqCount > 0 && liqCount < EXPECTED_EXP_TOTAL, `Expected Liquidity risk filter to narrow rows (got ${liqCount}/${EXPECTED_EXP_TOTAL})`);
      await page.click('#exposure-matrix-section button.risk-filter-pill[data-risk-key="liquidity"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
      assert.ok(await page.isVisible("#export-exposure-csv-btn"), "Expected Export CSV button on Exposure Matrix");

      await runAxeCheck(page, "Desktop #exposure Matrix");

      // Milestone 2 + P1-1: Collateral Calculator lives under Models pillar (#sub-calc-tariff; GPU Hedge still loads via direct hash)
      await page.click('.nav-tab[data-pillar="models"]');
      assert.equal(await page.locator("#sub-calc-hedge").count(), 0, "GPU Hedge & DSCR Sim must be hidden from sub-nav");
      await page.click("#sub-calc-tariff");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=calculator");
      assert.ok(await page.isVisible("#stress-tester-section"), "Expected Collateral Calculator section on mode=calculator");
      assert.equal(await page.locator("#calc-exec-presets .calc-preset-card").count(), 3, "Expected 3 collateral Executive Question preset cards");
      assert.equal(await page.locator("#calc-comparison-table tbody tr").count(), 6, "Expected 6 jurisdictions in side-by-side table");
      const vaNonIgCol = await page.locator("#calc-kpi-collateral .calc-kpi-val").textContent();
      assert.ok(await page.isVisible("#calc-lc-benchmark-card"), "Expected Report 04 Bank Revolver L/C Benchmark card on Collateral Calculator");
      await page.click('#calc-lc-benchmark-card button[data-lc-bench="dev_init"]');
      assert.equal(await page.inputValue("#calc-loc-nonig"), "175", "Clicking HPC Dev Initial (175 bps) benchmark should set Non-IG LOC carry to 175 bps");
      await page.click("#calc-credit-ig");
      const vaIgCol = await page.locator("#calc-kpi-collateral .calc-kpi-val").textContent();
      assert.notEqual(vaNonIgCol, vaIgCol, `Expected IG toggle to reduce Dominion collateral (${vaNonIgCol} vs ${vaIgCol})`);
      assert.ok((await page.evaluate(() => window.location.hash)).includes("credit=ig"), "Expected credit=ig in shareable scenario URL");
      await page.selectOption("#calc-jur-select", "oh_aep");
      assert.ok(await page.isVisible("#calc-ohio-stacking"), "Expected Ohio Sheet 223-4 stacking toggle for AEP Ohio");
      await page.selectOption("#calc-jur-select", "uk_ofgem");
      assert.ok((await page.locator("#calc-kpi-collateral .calc-kpi-val").textContent() || "").includes("£"), "Expected GBP display for UK Ofgem DCCF");

      // Direct route to hidden GPU Hedge & DSCR Sim must still load cleanly
      await page.evaluate(() => {
        window.location.hash = "#exposure?mode=calculator&sub=hedge";
      });
      await page.waitForSelector("#hedge-simulator-section");
      const svgCount = await page.locator("#hedge-simulator-section svg[role='img']").count();
      assert.equal(svgCount, 3, `Expected 3 accessible inline SVG charts in Hedge Simulator, found ${svgCount}`);
      const crashDscr = await page.locator("#hedge-kpi-dscr .calc-kpi-val").textContent();
      await page.click('#hedge-simulator-section button[data-shock-id="curtailment_rally"]');
      assert.ok((await page.evaluate(() => window.location.hash)).includes("shock=curtailment_rally"), "Expected shock=curtailment_rally in scenario URL");
      const curtDscr = await page.locator("#hedge-kpi-dscr .calc-kpi-val").textContent();
      assert.notEqual(crashDscr, curtDscr, `Expected Curtailment + Spot Rally shock to recalculate DSCR (${crashDscr} vs ${curtDscr})`);
      await page.click('#hedge-simulator-section button[data-shock-id="spot_crash"]');
      await assertNoOriginalResearch("Desktop #exposure direct hedge route");

      await assertNoHorizontalOverflow(page, "Desktop #exposure Stress-Tester");
      await runAxeCheck(page, "Desktop #exposure Stress-Tester Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure Stress-Tester Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      // Milestone 4 + Phase 3: SEC EDGAR AI Credit Deal Tape via Credit pillar (Option 3A from Compute -> Credit opens Credit Tape)
      await page.click('.nav-tab[data-pillar="lab"]');
      await page.click("#sub-credit");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=credit");
      assert.ok(await page.isVisible("#credit-tape-section"), "Expected AI Credit Tape section on mode=credit");
      const allDeals = await page.locator("#credit-tape-table .credit-summary-row").count();
      assert.equal(allDeals, EXPECTED_CREDIT_DEALS, `Expected ${EXPECTED_CREDIT_DEALS} verified SEC EDGAR AI credit deals, found ${allDeals}`);
      await page.click('#credit-tape-section button[data-credit-cat="Neocloud"]');
      const neoDeals = await page.locator("#credit-tape-table .credit-summary-row").count();
      assert.ok(neoDeals > 0 && neoDeals < allDeals, `Expected Neocloud filter to narrow deals (${neoDeals}/${allDeals})`);
      await page.click('#credit-tape-section button[data-credit-cat="all"]');
      await page.locator("#credit-tape-table .credit-expand-btn").first().click();
      assert.ok(await page.locator("#credit-tape-table .venue-detail-row").first().isVisible(), "Credit deal drawer should expand on click");
      assert.ok(await page.isVisible("#export-credit-csv-btn"), "Expected Export CSV button on AI Credit Tape");
      assert.ok(await page.isVisible("#export-credit-json-btn"), "Expected Export JSON button on AI Credit Tape");
      await assertNoHorizontalOverflow(page, "Desktop #exposure AI Credit Tape");
      await runAxeCheck(page, "Desktop #exposure AI Credit Tape Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure AI Credit Tape Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      // Neocloud Stress Radar panel via #sub-stress
      await page.click("#sub-stress");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=stress");
      assert.ok(await page.isVisible("#stress-radar-section"), "Expected Neocloud Stress Radar section on mode=stress");
      assert.ok((await page.locator("#stress-radar-section .stress-card").count()) >= 15, "Expected >= 15 deterministic stress signal cards");
      assert.ok((await page.locator("#stress-contract-tail-table tbody tr").count()) >= 3, "Expected >= 3 GPU loan rows in Contract-Tail comparison matrix");
      await assertNoHorizontalOverflow(page, "Desktop #exposure Stress Radar");
      await runAxeCheck(page, "Desktop #exposure Stress Radar Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure Stress Radar Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      // Verify one-click jump from Contract-Tail matrix into GPU Hedge & DSCR Simulator
      await page.click("#stress-tail-sim-btn");
      assert.ok(await page.isVisible("#hedge-simulator-section"), "Expected Contract-Tail simulator CTA to open GPU Hedge & DSCR Simulator");
      await page.click('.nav-tab[data-pillar="lab"]');
      await page.click("#sub-stress");

      // Private-Credit BDC AI Infrastructure Tape via #sub-bdc
      await page.click("#sub-bdc");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=bdc");
      assert.ok(await page.isVisible("#bdc-credit-section"), "Expected Private-Credit BDC Tape section on mode=bdc");
      assert.ok(await page.isVisible("#bdc-visual-chart"), "Expected interactive borrower exposure bar chart on Private-Credit BDC Tape");
      assert.ok((await page.locator("#bdc-visual-chart .chart-row-interactive").count()) >= 5, "Expected clickable borrower bars on BDC chart");
      const allBdc = await page.locator("#bdc-positions-table .credit-summary-row").count();
      assert.equal(allBdc, EXPECTED_BDC_POSITIONS, `Expected ${EXPECTED_BDC_POSITIONS} BDC private-credit positions, found ${allBdc}`);
      await page.selectOption("#bdc-borrower-filter", "CoreWeave");
      const crwvBdc = await page.locator("#bdc-positions-table .credit-summary-row").count();
      assert.ok(crwvBdc > 0 && crwvBdc < allBdc, `Expected CoreWeave borrower filter to narrow BDC rows (${crwvBdc}/${allBdc})`);
      await page.selectOption("#bdc-borrower-filter", "all");
      await page.click('#bdc-credit-section button[data-bdc-view="tranches"]');
      await page.click('#bdc-credit-section button[data-bdc-view="audits"]');
      await page.click('#bdc-credit-section button[data-bdc-view="funds"]');
      await page.click('#bdc-credit-section button[data-bdc-view="positions"]');
      assert.ok(await page.isVisible("#export-bdc-csv-btn"), "Expected Export CSV button on Private-Credit BDC Tape");
      assert.ok(await page.isVisible("#export-bdc-json-btn"), "Expected Export JSON button on Private-Credit BDC Tape");
      await assertNoHorizontalOverflow(page, "Desktop #exposure Private-Credit BDC Tape");
      await runAxeCheck(page, "Desktop #exposure Private-Credit BDC Tape Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure Private-Credit BDC Tape Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      // Life-Insurer Schedule D AI & Data-Center Tape via #sub-insurers
      await page.click("#sub-insurers");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=insurers");
      assert.ok(await page.isVisible("#insurer-schedule-d-section"), "Expected Insurer Schedule D section on mode=insurers");
      assert.ok(await page.isVisible("#insurer-visual-chart"), "Expected interactive chart on Insurer Schedule D Tape");
      const allInsPos = await page.locator("#insurer-positions-table .credit-summary-row").count();
      assert.equal(allInsPos, EXPECTED_INSURER_POSITIONS, `Expected ${EXPECTED_INSURER_POSITIONS} insurer Schedule D positions, found ${allInsPos}`);
      await page.selectOption("#insurer-naic-filter", "plr");
      const plrRows = await page.locator("#insurer-positions-table .credit-summary-row").count();
      assert.equal(plrRows, 16, `Expected 16 Private Letter Rated (PL) positions, found ${plrRows}`);
      await page.selectOption("#insurer-naic-filter", "all");
      await page.click("#insurer-wall-btn");
      const wallRows = await page.locator("#insurer-positions-table .credit-summary-row").count();
      assert.ok(wallRows > 20 && wallRows < allInsPos, `Expected 2045+ wall toggle to narrow rows (${wallRows}/${allInsPos})`);
      await page.click("#insurer-wall-btn");
      await page.click('#insurer-schedule-d-section button[data-insurer-view="insurers"]');
      await page.click('#insurer-schedule-d-section button[data-insurer-view="naic"]');
      await page.click('#insurer-schedule-d-section button[data-insurer-view="migrations"]');
      await page.click('#insurer-schedule-d-section button[data-insurer-view="positions"]');
      assert.ok(await page.isVisible("#export-insurers-csv-btn"), "Expected Export CSV button on Insurer Schedule D Tape");
      assert.ok(await page.isVisible("#export-insurers-json-btn"), "Expected Export JSON button on Insurer Schedule D Tape");
      await assertNoHorizontalOverflow(page, "Desktop #exposure Insurer Schedule D Tape");
      await runAxeCheck(page, "Desktop #exposure Insurer Schedule D Tape Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure Insurer Schedule D Tape Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      // Living 9-Issuer Data-Center Debt, Bank Revolver & 2026 Bridge Comps via #sub-comps
      await page.click("#sub-comps");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=comps");
      assert.ok(await page.isVisible("#dc-comps-section"), "Expected Issuer Comps section on mode=comps");
      const allComps = await page.locator("#dc-comps-table .credit-summary-row").count();
      assert.equal(allComps, EXPECTED_COMP_ISSUERS, `Expected ${EXPECTED_COMP_ISSUERS} public DC issuer comps, found ${allComps}`);
      await page.click('#dc-comps-section button[data-comps-cohort="HPC Developer"]');
      assert.equal(await page.locator("#dc-comps-table .credit-summary-row").count(), 6, "Expected 6 HPC Developer rows");
      await page.click('#dc-comps-section button[data-comps-cohort="all"]');
      await page.click('#dc-comps-section button[data-comps-view="revolvers"]');
      assert.equal(await page.locator("#dc-comps-table .credit-summary-row").count(), EXPECTED_COMP_ISSUERS, "Expected all issuers in Revolvers & L/Cs view");
      await page.click('#dc-comps-section button[data-comps-view="bridges"]');
      assert.equal(await page.locator("#dc-comps-table .credit-summary-row").count(), 4, "Expected 4 2026 bridge facilities");
      await page.click('#dc-comps-section button[data-comps-view="stack"]');
      assert.ok(await page.isVisible("#export-comps-csv-btn"), "Expected Export CSV button on Issuer Comps");
      assert.ok(await page.isVisible("#export-comps-json-btn"), "Expected Export JSON button on Issuer Comps");
      await assertNoHorizontalOverflow(page, "Desktop #exposure Issuer Comps");
      await runAxeCheck(page, "Desktop #exposure Issuer Comps Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure Issuer Comps Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      await page.click("#sub-exposure");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?lens=lender");
    }
    if (view === "matrix") {
      // Power Tariffs default sub-tab (#sub-tariffs)
      assert.ok(await page.isVisible("#power-tariff-section"), "Expected Power Tariff Board on Markets & Tariffs default");
      assert.ok(await page.isVisible("#tariff-visual-chart"), "Expected interactive MW threshold chart on Power Tariff Board");
      assert.ok((await page.locator("#tariff-visual-chart .chart-row-interactive").count()) >= 5, "Expected clickable tariff bars on Power Tariff chart");
      // Verify Hide/Show chart toggle collapses and re-expands chart cleanly
      await page.click("#tariff-visual-chart .visual-toggle-btn");
      assert.ok(await page.locator("#tariff-visual-chart-body").isHidden(), "Clicking Hide chart should collapse chart body");
      await page.click("#tariff-visual-chart .visual-toggle-btn");
      assert.ok(await page.isVisible("#tariff-visual-chart-body"), "Clicking Show chart should re-expand chart body");
      assert.ok(await page.isVisible("#export-tariffs-csv-btn"), "Expected Export CSV button on Power Tariff Board");
      const stressLinksCount = await page.locator("#power-tariff-section .tariff-stress-link").count();
      assert.equal(stressLinksCount, 6, `Expected 6 'Calculator' links on Power Tariff Board, found ${stressLinksCount}`);
      const tariffOverflow = await page.evaluate(() => {
        const wrap = document.querySelector("#power-tariff-section .table-wrap");
        const tbl = document.querySelector("#power-tariff-section .tariff-table");
        return tbl && wrap ? tbl.scrollWidth - wrap.clientWidth : 999;
      });
      assert.ok(tariffOverflow <= 2, `Power Tariff table overflowed/clipped Actions column by ${tariffOverflow}px at 1280px`);
      const tariffIntroTxt = (await page.locator("#power-tariff-section .matrix-intro").textContent()) || "";
      assert.ok(!/needs_review/i.test(tariffIntroTxt), "Power Tariff intro must not display raw needs_review jargon");

      await page.click('#power-tariff-section button[data-tariff-status="in_force"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?status=in_force");
      const inForceTariffs = await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count();
      assert.ok(inForceTariffs > 5 && inForceTariffs < EXPECTED_TARIFFS_TOTAL, `Expected In-Force tariff filter to narrow rows (got ${inForceTariffs}/${EXPECTED_TARIFFS_TOTAL})`);
      await page.click('#power-tariff-section button[data-tariff-status="all"]');
      await page.locator("#power-tariff-section .tariff-expand-btn").first().click();
      assert.ok(await page.locator("#power-tariff-section .venue-detail-row").first().isVisible(), "Power Tariff drawer should expand on click");
      await page.locator("#power-tariff-section .tariff-expand-btn").first().click();
      await page.click('#power-tariff-section button.sort-th-btn[data-sort-col="thresholdMw"]');
      const mwAriaSort = await page.locator('#power-tariff-section th:has(button[data-sort-col="thresholdMw"])').getAttribute("aria-sort");
      assert.equal(mwAriaSort, "ascending", "Expected Threshold column to set aria-sort=ascending on click");

      // Compute Venues sub-tab (#sub-venues lives inside Compute Markets pillar)
      await page.click('.nav-tab[data-pillar="compute"]');
      await page.click("#sub-venues");
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?sub=venues");
      assert.ok(await page.isVisible("#venue-board-section"), "Expected compact Venue Board on #matrix?sub=venues");
      assert.ok(await page.isVisible("#compute-benchmark-links"), "Expected outbound GPU index publisher reference strip on Compute Venues");
      // Also verify GPU Hedge Sim is 1 click away inside Compute Markets
      await page.click("#sub-hedge");
      assert.ok(await page.isVisible("#hedge-simulator-section"), "Expected GPU Hedge Sim under Compute Markets -> #sub-hedge");
      await page.click("#sub-venues");
      const venueOverflow = await page.evaluate(() => {
        const wrap = document.querySelector("#venue-board-section .table-wrap");
        const tbl = document.querySelector("#venue-board-section .venue-table");
        return tbl && wrap ? tbl.scrollWidth - wrap.clientWidth : 999;
      });
      assert.ok(venueOverflow <= 2, `Compact Venue table overflowed wrapper by ${venueOverflow}px on desktop`);
      const firstVenueBtn = page.locator("#venue-board-section .venue-expand-btn").first();
      await firstVenueBtn.click();
      assert.equal(await firstVenueBtn.getAttribute("aria-expanded"), "true");
      assert.ok(await page.locator("#venue-board-section .venue-detail-row").first().isVisible(), "Venue detail drawer should expand on click");
      await runAxeCheck(page, "Desktop #matrix Compute Venues");
      await firstVenueBtn.click();

      const allVenueSummaries = await page.locator("#venue-board-section .venue-summary-row").count();
      assert.equal(allVenueSummaries, EXPECTED_VENUES_TOTAL, `Expected ${EXPECTED_VENUES_TOTAL} venue entries, got ${allVenueSummaries}`);
      await page.click('#venue-board-section button[data-venue-kind="framework"]');
      assert.equal(await page.locator("#venue-board-section .venue-summary-row").count(), EXPECTED_VENUE_FRAMEWORKS, `Expected ${EXPECTED_VENUE_FRAMEWORKS} international venue framework rows`);
      await page.click('#venue-board-section button[data-venue-kind="all"]');
      assert.ok(await page.isVisible("#export-venues-csv-btn"), "Expected Export CSV button on Venue Board");

      // Verify sticky Jurisdiction Scope Popover filters Power Tariffs cleanly (UK, CA, EU, AU)
      await page.click('.nav-tab[data-pillar="power"]');
      await page.click("#sub-tariffs");
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="UK"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?region=uk");
      assert.equal(await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count(), EXPECTED_TARIFFS_BY_REGION.UK, `Expected ${EXPECTED_TARIFFS_BY_REGION.UK} Great Britain (UK) tariff row(s)`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="CA"]');
      assert.equal(await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count(), EXPECTED_TARIFFS_BY_REGION.CA, `Expected ${EXPECTED_TARIFFS_BY_REGION.CA} Canadian provincial tariff rows`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="EU"]');
      assert.equal(await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count(), EXPECTED_TARIFFS_BY_REGION.EU, `Expected ${EXPECTED_TARIFFS_BY_REGION.EU} EU tariff rows`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="AU"]');
      assert.equal(await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count(), EXPECTED_TARIFFS_BY_REGION.AU, `Expected ${EXPECTED_TARIFFS_BY_REGION.AU} Australian tariff rows`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-id="all"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix");

      // Milestone 6: Siting & Grid Signals via #sub-signals
      await page.click("#sub-signals");
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?mode=signals");
      assert.ok(await page.isVisible("#market-signals-section"), "Expected Market Signals section on mode=signals");
      assert.ok(await page.isVisible("#pjm-bra-chart-section svg[role='img']"), "Expected PJM BRA SVG bar chart");
      assert.equal(await page.locator("#queue-audits-section .signals-audit-card").count(), EXPECTED_QUEUE_AUDITS, `Expected ${EXPECTED_QUEUE_AUDITS} official queue audit cards`);
      assert.equal(await page.locator("#siting-scorecard-table tbody tr").count(), EXPECTED_SITING_HUBS, `Expected ${EXPECTED_SITING_HUBS} global hubs in Siting Scorecard`);
      assert.ok(await page.isVisible("#export-siting-csv-btn"), "Expected Export CSV button on Siting Scorecard");
      await assertNoHorizontalOverflow(page, "Desktop #matrix Grid Signals");
      await runAxeCheck(page, "Desktop #matrix Grid Signals Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #matrix Grid Signals Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await page.click("#sub-tariffs");
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix");
    }
    if (view === "research") {
      // A06 / P1.4: Generic Research click opens All (never inherits Power/Compute); explicit ?market=power shows removable scope strip
      assert.ok(await page.isVisible(".research-market-bar"), "Expected Market Focus pill bar on #research");
      const allInitialReports = await page.locator("#view-container .research-report-card").count();
      assert.equal(allInitialReports, EXPECTED_PUBLIC_REPORTS, `Generic Research click must open All (${EXPECTED_PUBLIC_REPORTS} reports), found ${allInitialReports}`);
      const subMemosText = (await page.locator("#sub-memos").textContent()) || "";
      assert.ok(
        subMemosText.includes(`${EXPECTED_PUBLIC_REPORTS} reports`) && subMemosText.includes(`${EXPECTED_PUBLIC_MEMOS} scenario`),
        `Reports & Scenarios badge must count like objects cleanly, got "${subMemosText}"`
      );
      await page.click('.research-market-bar button[data-research-market="power"]');
      assert.ok(await page.isVisible("#research-market-scope-strip"), "Market-filtered Research must display visible scope strip");
      const powerScopedReports = await page.locator("#view-container .research-report-card").count();
      assert.ok(powerScopedReports >= 5 && powerScopedReports < EXPECTED_PUBLIC_REPORTS, `Expected Power-scoped Research to show subset (${powerScopedReports}/${EXPECTED_PUBLIC_REPORTS})`);
      await page.click("#research-clear-market-btn");
      assert.equal(await page.locator("#view-container .research-report-card").count(), EXPECTED_PUBLIC_REPORTS, "Clear market filter must restore All reports");
      await page.click('.research-market-bar button[data-research-market="compute_direct"]');
      const directComputeReports = await page.locator("#view-container .research-report-card").count();
      assert.equal(directComputeReports, 2, `Expected 2 Direct Compute reports (Report 03 + Note 01), found ${directComputeReports}`);
      await page.click('.research-market-bar button[data-research-market="all"]');
      const reportCards = await page.locator("#view-container .research-report-card").count();
      assert.equal(reportCards, EXPECTED_PUBLIC_REPORTS, `Expected ${EXPECTED_PUBLIC_REPORTS} public Research Report card(s) on #research All, found ${reportCards}`);
      const memoCards = await page.locator("#view-container .research-index-grid .research-card").count();
      assert.equal(memoCards, EXPECTED_PUBLIC_MEMOS, `Expected ${EXPECTED_PUBLIC_MEMOS} public Scenario card(s) on #research, found ${memoCards}`);
      const authorshipBadges = await page.locator("#view-container .research-index-grid .research-card .badge-authorship").count();
      assert.equal(authorshipBadges, memoCards, "Every Scenario card must show an authorship badge");
      const researchTxt = await page.locator("#view-container").textContent();
      assert.ok(researchTxt.includes("Model-generated scenario"), "Expected Model-generated scenario authorship badge");
      assert.ok(researchTxt.includes("Draft"), "Expected Draft status on draft scenario instead of publish date");
      assert.ok(!researchTxt.includes("30,909"), "Hidden Scenario 02 content must not appear in #research DOM");
      assert.ok(!researchTxt.includes("From AI Diffusion to Remote Access"), "Hidden Scenario 03 content must not appear in #research DOM");
      await assertNoOriginalResearch("Desktop #research");

      const firstExpand = page.locator("#view-container .research-expand-btn").first();
      await firstExpand.click();
      assert.equal(await firstExpand.getAttribute("aria-expanded"), "true", "Expected full scenario brief to expand");
      assert.ok(await page.locator("#view-container .research-memo-body").first().isVisible(), "Expanded brief drawer should be visible");
      const nbLinks = await page.locator("#view-container .research-nb-link").count();
      assert.ok(nbLinks >= 2, `Expected >= 2 notebook view/download links on Scenario 01, found ${nbLinks}`);
      await assertNoHorizontalOverflow(page, "Desktop #research");
      await runAxeCheck(page, "Desktop #research Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #research Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      // Monday Briefs sub-tab (#sub-briefs)
      await page.click("#sub-briefs");
      assert.equal(await page.evaluate(() => window.location.hash), "#research?sub=briefs");
      assert.ok(await page.isVisible("#monday-briefs-section"), "Expected Monday Briefs panel under Research -> Monday Briefs");
      assert.ok((await page.locator("#monday-briefs-section .research-report-card").count()) >= 1, "Expected >= 1 compiled Monday Brief card");
      await assertNoHorizontalOverflow(page, "Desktop Research Monday Briefs");
      await runAxeCheck(page, "Desktop Research Monday Briefs Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop Research Monday Briefs Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      // Open Data sub-tab (#sub-data)
      await page.click("#sub-data");
      assert.equal(await page.evaluate(() => window.location.hash), "#research?sub=data");
      assert.ok(await page.isVisible("#about-data"), "Expected Open Data panel under Research -> Open Data");
      assert.ok(await page.isVisible("#copy-python-snippet-btn"), "Expected Copy Python snippet button in #about-data");
      assert.ok(await page.locator('#about-data a[href="feeds/scenarios.json"]').isVisible(), "Expected public feeds/scenarios.json export link in #about-data");
      assert.ok(await page.locator('#about-data a[href="data/insurer_schedule_d.json"]').isVisible(), "Expected insurer_schedule_d.json link in #about-data");
      assert.ok(await page.locator('#about-data a[href="data/dc_loans_comps.json"]').isVisible(), "Expected dc_loans_comps.json link in #about-data");
      assert.ok(await page.locator('#about-data a[href="data/weekly_digest.json"]').isVisible(), "Expected weekly_digest.json link in #about-data");
      assert.ok(await page.isVisible("#opendata-csv-credit"), "Expected one-click Credit Tape CSV button in #about-data");
      assert.ok(await page.isVisible("#opendata-csv-comps"), "Expected one-click DC Issuer Comps CSV button in #about-data");
      assert.ok(await page.isVisible("#opendata-csv-insurers"), "Expected one-click Insurer Schedule D CSV button in #about-data");
      assert.ok(await page.isVisible("#opendata-csv-tariffs"), "Expected one-click Power Tariffs CSV button in #about-data");
      assert.equal(await page.locator('#about-data a[href="data/research.json"]').count(), 0, "Raw data/research.json should not be linked as public export");
      assert.ok(await page.locator('#about-data a[href="feeds/au.xml"]').isVisible(), "Expected Australia RSS link in #about-data");
      assert.ok(await page.locator('#about-data a[href="feeds/apac.xml"]').isVisible(), "Expected APAC RSS link in #about-data");
      await assertNoOriginalResearch("Desktop Research Open Data");
      await runAxeCheck(page, "Desktop Research Open Data");
      await page.click("#sub-memos");
      // Clicking primary live-scenario CTA in card footer jumps directly into configured Collateral Calculator
      await page.locator("#view-container .research-footer .research-scenario-link").first().click();
      await page.waitForSelector("#stress-tester-section");
      assert.ok((await page.evaluate(() => window.location.hash)).includes("mode=calculator"), "Scenario CTA should open Collateral Calculator");
      await page.click('.nav-tab[data-pillar="research"]');
      pass("Desktop #research Reports, Scenario Analysis & Open Data", `${reportCards} report(s), ${memoCards} public scenario(s) with authorship badge, hidden memos excluded, Open Data scenarios.json & Light/Dark axe-core passed`);
    }
    if (view === "about") {
      assert.equal(await page.locator("#sub-nav .sub-nav-tab").count(), 6, "Expected 6 About sub-nav tabs (How it's built, Playbooks, Methodology, Source Directory, Source Health, Changelog)");
      assert.ok(await page.isVisible("#about-how-its-built"), "Expected #about/how-its-built as default About view");
      const howTxt = await page.locator("#about-how-its-built").textContent();
      assert.ok(howTxt.includes("gemini-3.5-flash-lite"), "How it's built should show workflow model name");
      assert.ok(howTxt.includes("auto/regwatch-pending"), "How it's built should show PR branch");
      assert.ok(howTxt.includes("Cloudflare Web Analytics"), "How it's built should document Cloudflare Web Analytics");
      assert.ok(howTxt.includes("Primary filings:"), "How it's built should show live Primary vs. Secondary source mix");
      assert.ok(!howTxt.includes("Verified:"), "How it's built should not show legacy Verified review stats");
      assert.ok(!howTxt.includes(", ,"), `Collector list on How it's built rendered empty names: ${howTxt}`);
      assert.ok(howTxt.includes("Federal Register") && howTxt.includes("SEC EDGAR"), "How it's built should render named official collectors from sources.json");
      await runAxeCheck(page, "Desktop #about/how-its-built Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #about/how-its-built Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      // Playbooks sub-tab (#sub-about-roles)
      await page.click("#sub-about-roles");
      const roleCardsCount = await page.locator("#role-playbooks-section .role-playbook-card").count();
      assert.equal(roleCardsCount, 6, `Expected 6 Role Playbook cards on #about/roles, found ${roleCardsCount}`);
      const roleExampleLinks = await page.locator("#role-playbooks-section .role-example-link").count();
      assert.equal(roleExampleLinks, 6, `Expected 6 clickable Role Playbook example links, found ${roleExampleLinks}`);
      await page.click('#role-playbooks-section .role-launch-btn[data-role-id="lender"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?lens=lender", "Clicking Lender playbook CTA should launch #exposure?lens=lender");
      await page.click("#header-about-link");

      // Source Health & Coverage Pulse sub-tab (#sub-about-health)
      await page.click("#sub-about-health");
      const aboutPulseCount = await page.locator("#activity-pulse-panel .pulse-card").count();
      assert.equal(aboutPulseCount, 10, `Expected 10 Activity Pulse cards on #about/health (5 US + UK + CA + EU + AU + APAC), found ${aboutPulseCount}`);
      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="au"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#feed?region=au");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "AU");
      const auCatalystAgencies = await page.locator("#briefing-band .catalyst-agency").allTextContents();
      assert.ok(auCatalystAgencies.length > 0 && auCatalystAgencies.every((s) => s.startsWith("AU ·")), `Expected AU-only Next Catalysts, got ${JSON.stringify(auCatalystAgencies)}`);
      assert.ok(Number(await page.locator("#stat-events").textContent()) >= 6, "Tab count should scope to >= 6 AU Power+Bridge events");
      assert.ok(Number(await page.locator("#stat-dockets").textContent()) >= 4, "Tab count should scope to >= 4 AU Power+Bridge proceedings");
      assert.ok(Number(await page.locator("#stat-deadlines").textContent()) >= 2, "Tab count should scope to >= 2 upcoming AU Power+Bridge deadlines");
      await page.locator("#active-filters-strip .active-filter-chip").first().click();
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");

      await page.click("#header-about-link");
      await page.click("#sub-about-health");
      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="pjm"]');
      assert.equal(await page.inputValue("#agency-select"), "market:pjm", "Clicking PJM Pulse should set affected-market filter market:pjm");
      const pjmWireCount = await page.locator("#view-container .card").count();
      assert.ok(pjmWireCount > 4, `Expected PJM affected-market filter to include FERC PJM orders (>4 cards, got ${pjmWireCount})`);
      await page.click("#reset-filters-btn");

      await page.click("#header-about-link");
      await page.click("#sub-about-roles");
      await assertNoOriginalResearch("Desktop #about/roles");
      await runAxeCheck(page, "Desktop #about Role Playbooks");
      await page.click("#sub-about-sources");
      await assertNoOriginalResearch("Desktop #about/sources");
      await runAxeCheck(page, "Desktop #about Methodology");
      await page.click("#sub-about-directory");
      assert.ok(await page.isVisible("#about-directory"), "Expected #about-directory on Source Directory sub-tab");
      await assertNoHorizontalOverflow(page, "Desktop #about/directory");
      await runAxeCheck(page, "Desktop #about Source Directory Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #about Source Directory Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await page.click("#sub-about-changelog");
      await assertNoOriginalResearch("Desktop #about/changelog");
      const firstClToggle = page.locator("#about-changelog .changelog-details-btn").first();
      assert.equal(await firstClToggle.getAttribute("aria-expanded"), "false", "Changelog full details should start collapsed behind Details toggle");
      await firstClToggle.click();
      assert.equal(await firstClToggle.getAttribute("aria-expanded"), "true", "Clicking changelog Details toggle should expand full entry");
      await runAxeCheck(page, "Desktop #about Changelog");
    }
    if (expectedMeta) {
      const immediateMeta = await page.locator("#results-meta").textContent();
      assert.match(immediateMeta || "", expectedMeta, `Stale results-meta on #${view}: "${immediateMeta}"`);
    }
  }
  pass("Desktop 4-pillar nav + persistent sub-nav, Risk & Credit Lab & Research", "Single-row 4-pillar nav, 1-click sub-nav across all 13 destinations, 0px overflow & WCAG AA passed");

  // Light Mode & Dark Mode axe-core accessibility audits (with first Bridge card expanded to verify Analytical Framing contrast)
  await page.locator("#view-container .card:has(.badge-bridge) .card-expand-btn").first().click();
  await runAxeCheck(page, "Desktop Light Mode");
  await page.click("#theme-toggle");
  assert.equal(await page.getAttribute("html", "data-theme"), "dark");
  // Wait for 150ms CSS background transitions to settle before measuring contrast
  await page.waitForTimeout(260);
  await runAxeCheck(page, "Desktop Dark Mode");
  await page.click("#theme-toggle");
  await page.waitForTimeout(260);

  // Filter / URL / Skip-link / About-anchor workflow consistency regressions
  // 1) Legacy #feed?sector=compute routes into Compute Markets; "All N upcoming" resets sub-filters inside active market
  await page.goto(`${BASE_URL}#feed?sector=compute`, { waitUntil: "networkidle" });
  await page.waitForSelector("#briefing-band .briefing-panel-link");
  assert.ok(await page.locator('.nav-tab[data-pillar="compute"].active').isVisible(), "Legacy #feed?sector=compute must activate Compute Markets hub");
  await page.click('#briefing-band a.briefing-panel-link[href="#deadlines"]');
  assert.equal(await page.evaluate(() => window.location.hash), "#deadlines?market=compute", '"All upcoming" should preserve active Compute hub on Deadlines');
  assert.equal(await page.inputValue("#sector-select"), "hub");

  // 1b) Backwards-compat #matrix?mode=venues opens Compute Venues under Compute Markets
  await page.goto(`${BASE_URL}#matrix?mode=venues`, { waitUntil: "networkidle" });
  await page.waitForSelector("#venue-board-section");
  assert.ok(await page.locator('.nav-tab[data-pillar="compute"].active').isVisible(), "Legacy #matrix?mode=venues must activate Compute Markets hub");

  // 2) Changing filter from a focused event or docket clears focus (no false not-found banner)
  await page.goto(`${BASE_URL}#feed/evt-2026-12-10-tx-ercot-audit-scheduled`, { waitUntil: "networkidle" });
  await page.waitForSelector("#event-evt-2026-12-10-tx-ercot-audit-scheduled");
  await page.selectOption("#sector-select", "bridge");
  assert.equal(await page.locator("#not-found-alert").count(), 0, "Filter edit from focused event must not show false Event not found");
  assert.equal(await page.evaluate(() => window.location.hash), "#feed?sector=bridge");

  await page.goto(`${BASE_URL}#dockets/oh-puco-26-1227-curtailment-coi`, { waitUntil: "networkidle" });
  await page.waitForSelector("#docket-oh-puco-26-1227-curtailment-coi");
  await page.selectOption("#sector-select", "bridge");
  assert.equal(await page.locator("#not-found-alert").count(), 0, "Filter edit from focused docket must not show false Proceeding not found");
  assert.equal(await page.evaluate(() => window.location.hash), "#dockets?sector=bridge");

  // 3) Skip to main content on #about moves focus without changing route
  await page.goto(`${BASE_URL}#about`, { waitUntil: "networkidle" });
  await page.waitForSelector("#about-how-its-built");
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => window.location.hash), "#about", "Skip link must preserve active #about route");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "main-content", "Skip link must move focus to #main-content");

  // 4) About section anchors (#about/how-its-built, #about/roles, #about/changelog, #about/sources, #about/pulse, #about/health) + legacy #about/data alias
  for (const [sec, targetId] of [
    ["how-its-built", "about-how-its-built"],
    ["roles", "role-playbooks-section"],
    ["changelog", "about-changelog"],
    ["sources", "about-sources"],
    ["directory", "about-directory"],
    ["pulse", "activity-pulse-panel"],
    ["health", "about-health"],
  ]) {
    await page.goto(`${BASE_URL}#about/${sec}`, { waitUntil: "networkidle" });
    await page.waitForSelector(`#${targetId}`);
    assert.equal(await page.evaluate(() => document.activeElement?.id), targetId, `#about/${sec} should focus #${targetId}`);
  }
  await page.goto(`${BASE_URL}#about/data`, { waitUntil: "networkidle" });
  await page.waitForSelector("#about-data");
  assert.ok(await page.isVisible("#about-data"), "Legacy #about/data link should seamlessly open Research -> Open Data");

  // 5) Returning-reader "Show only new" uses explicit ?since= across Feed, Deadlines, and fresh tabs
  await page.evaluate(() => localStorage.setItem("cprw-lastVisit", "2026-12-11T00:00:00Z"));
  await page.goto(`${BASE_URL}#feed`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#new-since-banner:not(.hidden)");
  const totalAllEvents = Number(await page.locator("#stat-events").textContent()) || 999;
  const totalAllDeadlines = Number(await page.locator("#stat-deadlines").textContent()) || 999;
  await page.click('#new-since-banner button:has-text("Show only new")');
  const sinceHash = await page.evaluate(() => window.location.hash);
  assert.ok(sinceHash.includes("since=2026-12-11T00%3A00%3A00Z"), `Expected explicit since param in hash, got ${sinceHash}`);
  const filteredNewFeedCount = await page.locator("#view-container .card").count();
  assert.ok(filteredNewFeedCount > 0 && filteredNewFeedCount < totalAllEvents, `Expected filtered new events count (got ${filteredNewFeedCount} / ${totalAllEvents})`);
  await page.click("#sub-deadlines");
  const filteredNewDlCount = await page.locator("#view-container .deadline-card").count();
  assert.ok(filteredNewDlCount > 0 && filteredNewDlCount <= totalAllDeadlines + 10, `Expected Deadlines tab to honor since filter (got ${filteredNewDlCount})`);

  // Fresh context opening shared ?since= URL sees the exact same filtered count
  const freshCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await freshCtx.route("https://static.cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
  );
  const freshPage = await freshCtx.newPage();
  await freshPage.goto(`${BASE_URL}${sinceHash}`, { waitUntil: "networkidle" });
  await freshPage.waitForSelector("#view-container .card");
  assert.equal(await freshPage.locator("#view-container .card").count(), filteredNewFeedCount, "Shared ?since= URL should match in a fresh tab");
  await freshCtx.close();

  // 6) Pagination beyond 50 entries: targeted #feed/<id> auto-selects right page at positions 1, 50, 51, 101
  const pageCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await pageCtx.route("https://static.cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
  );
  let syntheticIds = [];
  await pageCtx.route("**/data/events.json", async (route) => {
    const resp = await route.fetch();
    const doc = await resp.json();
    const base = doc.events[0];
    const extras = [];
    for (let i = 0; i < 65; i += 1) {
      const idx = String(i + 1).padStart(3, "0");
      extras.push({
        ...base,
        id: `evt-2026-12-13-synth-${idx}`,
        publishedDate: "2026-12-13",
        title: `Synthetic Pagination Event ${idx}`,
      });
    }
    const merged = [...extras, ...doc.events].sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
    syntheticIds = merged.map((e) => e.id);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...doc, events: merged }),
    });
  });
  const pPage = await pageCtx.newPage();
  for (const pos of [1, 50, 51, 101]) {
    if (pos === 1) {
      await pPage.goto(`${BASE_URL}#feed`, { waitUntil: "networkidle" });
    }
    const targetId = syntheticIds[pos - 1];
    assert.ok(targetId, `Missing synthetic event at position ${pos}`);
    await pPage.goto(`${BASE_URL}#feed/${encodeURIComponent(targetId)}`, { waitUntil: "networkidle" });
    await pPage.waitForSelector(`#event-${targetId}.highlight-target`);
    assert.equal(await pPage.locator("#not-found-alert").count(), 0, `Position ${pos} (${targetId}) should not show not-found`);
  }
  await pageCtx.close();

  // 6b) Browser Back history across tabs, Site-Wide Search cross-tab strip, Share popover, and Credit Tape calculator link integrity
  await page.goto(`${BASE_URL}#feed`, { waitUntil: "networkidle" });
  await page.waitForSelector("#view-container .card");
  // Verify Wire Share popover opens cleanly with valid social URLs and closes on Escape
  await page.locator("#view-container .card .share-trigger-inline").first().click();
  await page.waitForSelector("#cprw-share-popover:not(.hidden)");
  const wireXHref = await page.locator('#cprw-share-popover a[data-share-action="x"]').getAttribute("href");
  const wireLiHref = await page.locator('#cprw-share-popover a[data-share-action="linkedin"]').getAttribute("href");
  const wireBskyHref = await page.locator('#cprw-share-popover a[data-share-action="bluesky"]').getAttribute("href");
  assert.ok(wireXHref && wireXHref.startsWith("https://x.com/intent/tweet?") && wireXHref.includes("via=friedmandave"), `Invalid X share href: ${wireXHref}`);
  assert.ok(wireLiHref && wireLiHref.startsWith("https://www.linkedin.com/sharing/share-offsite/"), `Invalid LinkedIn share href: ${wireLiHref}`);
  assert.ok(wireBskyHref && wireBskyHref.startsWith("https://bsky.app/intent/compose?"), `Invalid Bluesky share href: ${wireBskyHref}`);
  await runAxeCheck(page, "Desktop Share Popover Open Light");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#cprw-share-popover").isHidden(), "Share popover should close on Escape");

  await page.fill("#search-input", "ERCOT");
  await page.waitForSelector("#sitewide-search-strip:not(.hidden)");
  assert.ok(await page.isVisible("#sitewide-search-strip"), "Site-wide search strip should appear when searching on #feed");
  const crossTabPills = await page.locator("#sitewide-search-strip .sitewide-search-pill:not(.is-zero)").count();
  assert.ok(crossTabPills >= 2, `Expected >= 2 cross-tab search match pills for 'ERCOT', found ${crossTabPills}`);
  await page.click("#reset-filters-btn");

  await page.click('.nav-tab[data-pillar="power"]');
  await page.click("#sub-tariffs");
  await page.waitForSelector("#power-tariff-section");
  await page.click('.nav-tab[data-pillar="lab"]');
  await page.waitForSelector("#stress-radar-section");
  await page.click("#sub-credit");
  await page.waitForSelector("#credit-tape-section");
  const expectedCalcLinks = CREDIT_DATA.deals.filter((d) => Boolean(d.stressJurisdiction)).length;
  const renderedCalcLinks = await page.locator("#credit-tape-table .tariff-stress-link").count();
  assert.equal(
    renderedCalcLinks,
    expectedCalcLinks,
    `Credit Tape calculator links (${renderedCalcLinks}) must match verified modeled site jurisdictions (${expectedCalcLinks})`
  );
  const badIrmIgLinks = await page.locator('#credit-tape-table .tariff-stress-link[href*="va_dominion"][href*="credit=ig"]').count();
  assert.equal(badIrmIgLinks, 0, "Iron Mountain (HY REIT) Virginia loans must not open Collateral Calculator with credit=ig");

  await page.goBack();
  await page.waitForTimeout(150);
  await page.goBack();
  await page.waitForTimeout(150);
  const hashAfterBack = await page.evaluate(() => window.location.hash);
  assert.ok(
    hashAfterBack.startsWith("#matrix"),
    `Browser Back from Credit should return to Power Tariffs (#matrix), got '${hashAfterBack}'`
  );

  // 6b-2) Phase 1 Continuity Acceptance Suite (A01-A07 & A12)
  // A01 & A02: Stress Radar -> BDC Dispersion + CRWV -> Compare 4 marks -> View 4 positions
  await page.goto(`${BASE_URL}#exposure?mode=stress`, { waitUntil: "networkidle" });
  await page.waitForSelector("#stress-radar-section");
  const stressSubTxt = (await page.locator("#sub-stress").textContent()) || "";
  assert.ok(stressSubTxt.includes("elevated"), `Stress Radar nav badge must clearly label elevated count, got "${stressSubTxt}"`);
  await page.click('#stress-radar-section button.stress-pill[data-bucket="bdc_dispersion"]');
  await page.fill("#stress-search-input", "CRWV");
  await page.waitForTimeout(260);
  const ccacCard = page.locator('#signal-sig-disp-ccac-iv');
  assert.ok(await ccacCard.isVisible(), "A01: Expected CCAC IV dispersion signal when filtering BDC Dispersion + CRWV");
  const ccacCardTxt = (await ccacCard.textContent()) || "";
  assert.ok(ccacCardTxt.includes("100.89%") && ccacCardTxt.includes("99.49%"), "A01: Dispersion card must display both unweighted median (100.89%) and weighted FV/par (99.49%)");
  await ccacCard.locator('a[data-signal-action="compare_marks"]').click();
  await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"]');
  await page.waitForSelector("#bdc-positions-table");
  assert.equal(await page.locator("#bdc-positions-table tbody tr").count(), 4, "A01: Compare 4 marks must show exact 4 CCAC IV mark contributors");
  assert.equal(await page.locator('#bdc-positions-table [data-bdc-role="mark_contributor"]').count(), 4, "A01: All 4 CCAC IV rows must be badged as mark contributors");
  const bdcMetaTxt = (await page.locator("#bdc-count-meta").textContent()) || "";
  assert.ok(bdcMetaTxt.includes("$29.2M"), `A02: Expected ~$29.2M observed FV in BDC positions meta, got "${bdcMetaTxt}"`);
  await page.click("#bdc-focus-compare-tranche");
  await page.waitForSelector("#bdc-tranches-table");
  assert.equal(await page.locator("#bdc-tranches-table tbody tr").count(), 1, "A01: Open tranche view must show focused CCAC IV tranche row");
  const trRowTxt = (await page.locator("#bdc-tranches-table tbody tr").first().textContent()) || "";
  assert.ok(trRowTxt.includes("401 bps") && trRowTxt.includes("100.89%") && trRowTxt.includes("99.49%"), `A01: Tranche row missing expected stats: ${trRowTxt}`);
  await page.click("#bdc-focus-view-positions");
  await page.waitForSelector("#bdc-positions-table");
  assert.equal(await page.locator("#bdc-positions-table tbody tr").count(), 4, "A02: View 4 positions must restore the 4 contributing CCAC IV fund positions");

  // A03: Back twice -> Forward -> Reload -> Fresh tab without localStorage
  const posUrl = page.url();
  await page.goBack();
  await page.waitForSelector("#bdc-tranches-table");
  assert.equal(await page.locator("#bdc-tranches-table tbody tr").count(), 1, "A03: First Back must restore focused CCAC IV tranche comparison");
  await page.goBack();
  await page.waitForSelector("#bdc-positions-table");
  assert.equal(await page.locator("#bdc-positions-table tbody tr").count(), 4, "A03: Second Back must restore initial Compare 4 marks view");
  await page.goBack();
  await page.waitForSelector("#stress-radar-section");
  assert.ok(await page.locator('#signal-sig-disp-ccac-iv').isVisible(), "A03: Third Back must restore filtered Stress Radar signal");
  await page.goForward();
  await page.waitForSelector("#bdc-positions-table");
  await page.goForward();
  await page.waitForSelector("#bdc-tranches-table");
  await page.goForward();
  await page.waitForSelector("#bdc-positions-table");
  assert.equal(await page.locator("#bdc-positions-table tbody tr").count(), 4, "A03: Forward must restore the 4 CCAC IV positions");
  const freshBdcCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await freshBdcCtx.route("https://static.cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
  );
  const freshBdcPage = await freshBdcCtx.newPage();
  await freshBdcPage.goto(posUrl, { waitUntil: "networkidle" });
  await freshBdcPage.waitForSelector("#bdc-positions-table");
  assert.equal(await freshBdcPage.locator("#bdc-positions-table tbody tr").count(), 4, "A03: Copied URL in fresh tab must reconstruct exact 4 CCAC IV positions");
  await freshBdcCtx.close();

  // A04: CoreWeave vs CRWV identical cross-site counts
  await page.goto(`${BASE_URL}#feed?market=compute`, { waitUntil: "networkidle" });
  await page.fill("#search-input", "CoreWeave");
  await page.waitForSelector("#sitewide-search-strip:not(.hidden)");
  await page.waitForTimeout(260);
  const countsName = await page.locator("#sitewide-search-strip .sitewide-search-pill").allTextContents();
  await page.fill("#search-input", "CRWV");
  await page.waitForTimeout(260);
  const countsTicker = await page.locator("#sitewide-search-strip .sitewide-search-pill").allTextContents();
  assert.deepEqual(countsTicker, countsName, `A04: CRWV and CoreWeave cross-site counts must match identically (${JSON.stringify(countsTicker)} vs ${JSON.stringify(countsName)})`);
  await page.click("#reset-filters-btn");

  // A05: UK only on Power -> Credit & Collateral explain US/model scope -> return to Power restores UK
  await page.click('.nav-tab[data-pillar="power"]');
  await page.click("#jurisdiction-btn");
  await page.click('#jurisdiction-popover button[data-region-only="UK"]');
  assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "UK");
  await page.click('.nav-tab[data-pillar="lab"]');
  await page.waitForSelector("#stress-radar-section");
  assert.equal(await page.locator("#jurisdiction-btn").isDisabled(), true, "A05: Region button must be disabled on Credit Stress Radar");
  assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "Credit + catalysts");
  await page.click("#sub-credit");
  await page.waitForSelector("#credit-tape-section");
  assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "US filings");
  await page.click('.nav-tab[data-pillar="models"]');
  await page.waitForSelector("#powered-shell-model-section");
  assert.equal(await page.locator("#jurisdiction-btn").isDisabled(), true, "A05: Region button must be disabled on Model views");
  assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "Model jurisdiction");
  await page.click('.nav-tab[data-pillar="power"]');
  assert.equal(await page.locator("#jurisdiction-btn").isDisabled(), false, "A05: Returning to Power must re-enable region selector");
  assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "UK", "A05: Returning to Power must preserve prior UK selection");
  await page.click("#jurisdiction-btn");
  await page.click('#jurisdiction-popover button[data-region-id="all"]');

  // A07: Empty Watchlist popover text wraps within bounds (zero overflow)
  await page.click("#watchlist-btn");
  await page.waitForSelector("#watchlist-popover:not(.hidden)");
  const wlOverflow = await page.evaluate(() => {
    const pop = document.getElementById("watchlist-popover");
    const msg = pop && pop.querySelector(".watchlist-empty-msg");
    if (!pop || !msg) return 999;
    const pr = pop.getBoundingClientRect();
    const mr = msg.getBoundingClientRect();
    return Math.max(0, mr.right - pr.right, pr.right - window.innerWidth);
  });
  assert.ok(wlOverflow <= 2, `A07: Empty Watchlist popover overflowed by ${wlOverflow}px`);
  await page.keyboard.press("Escape");

  // A12: GPU Hedge & DSCR Simulator reachable from both Compute and Models with clean heading & accessible share label
  await page.click('.nav-tab[data-pillar="models"]');
  await page.click("#sub-models-hedge");
  await page.waitForSelector("#hedge-simulator-section");
  assert.ok(await page.locator('.nav-tab[data-pillar="models"].active').isVisible(), "A12: Opening Hedge Sim from Models keeps Models active");
  const hedgeH2 = (await page.locator("#stress-tester-section h2.section-heading").textContent()) || "";
  assert.equal(hedgeH2.trim(), "GPU Hedge & DSCR Simulator", `A12: Clean heading required without 'Direct Route', got "${hedgeH2}"`);
  const hedgeShareAria = (await page.locator("#calc-copy-link-btn").getAttribute("aria-label")) || "";
  assert.ok(hedgeShareAria.includes("GPU Hedge"), `A12: Share button aria-label must identify Hedge Simulator, got "${hedgeShareAria}"`);
  await page.click('.nav-tab[data-pillar="compute"]');
  await page.click("#sub-hedge");
  await page.waitForSelector("#hedge-simulator-section");
  assert.ok(await page.locator('.nav-tab[data-pillar="compute"].active').isVisible(), "A12: Opening Hedge Sim from Compute keeps Compute active");

  pass("Phase 1 Continuity (A01-A07 & A12)", "CCAC IV drill-down, Back/Forward/fresh-tab URL sync, CRWV≡CoreWeave parity, UK region scope lock, empty Watchlist wrap & Hedge Sim in Models passed");

  // 6b-3) Phase 2 Discoverability Acceptance Suite (A08-A11 & A13)
  // A10: Virginia Dominion docket -> Calculate Virginia collateral -> return to expanded docket
  await page.goto(`${BASE_URL}#dockets/va-scc-pur-2025-00058-dominion-gs5`, { waitUntil: "networkidle" });
  await page.waitForSelector("#docket-model-links-va-scc-pur-2025-00058-dominion-gs5");
  await page.click('#docket-model-links-va-scc-pur-2025-00058-dominion-gs5 a[data-docket-model-action="calculator"]');
  await page.waitForSelector("#stress-tester-section");
  assert.equal(await page.inputValue("#calc-jur-select"), "va_dominion", "A10: Virginia docket CTA must preselect Dominion VA");
  assert.ok(await page.isVisible("#calc-return-docket-bar"), "A10: Calculator must display return link back to originating Dominion docket");
  await page.goBack();
  await page.waitForSelector("#docket-va-scc-pur-2025-00058-dominion-gs5.is-expanded");

  // A11: Powered-Shell section nav + sticky summary updates across APLD <-> WULF + load edit
  await page.goto(`${BASE_URL}#exposure?mode=shell_model`, { waitUntil: "networkidle" });
  await page.waitForSelector("#shell-section-nav");
  assert.equal(await page.locator("#shell-sticky-issuer").textContent(), "APLD");
  await page.click('#shell-exec-presets button[data-shell-preset="wulf_precomm_va"]');
  assert.equal(await page.locator("#shell-sticky-issuer").textContent(), "WULF", "A11: Sticky summary must sync issuer on WULF preset");
  assert.equal(await page.locator("#shell-sticky-itmw").textContent(), "150 IT MW");
  assert.equal(await page.locator("#shell-sticky-utilmw").textContent(), "187.5 util. MW");

  // A13: Global search "/" shortcut works outside inputs and never intercepts inside inputs
  await page.goto(`${BASE_URL}#overview`, { waitUntil: "networkidle" });
  await page.locator("#overview-section").click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("/");
  await page.waitForFunction(() => document.activeElement?.id === "global-search-input", null, { timeout: 1500 });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "global-search-input", "A13: Pressing / outside inputs must focus Search RegWatch");
  await page.fill("#global-search-input", "CRWV");
  await page.waitForSelector("#global-search-panel .gs-group");
  assert.ok((await page.locator("#global-search-panel .gs-group").count()) >= 5, "P2.3: Global search for CRWV must return grouped matches across >=5 datasets");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#global-search-panel").isHidden(), "A13: Escape must close Search RegWatch panel");

  pass("Phase 2 Discoverability (A08-A11 & A13)", "Overview landing, masthead Search RegWatch, Dominion docket->calculator link & Powered-Shell sticky summary passed");

  // 6b-4) Coupon Gap v1 Destination Evidence Verification (visible rows, conflicting entry filters, recovery, reload & table exports)
  const cpnActiveSig = (STRESS_RADAR_DATA.signals || []).find((s) => s.id === "sig-coupon-gap-glxy-hut-v1");
  const readDownloadText = async (triggerFn, label = "download") => {
    try {
      const [dl] = await Promise.all([page.waitForEvent("download"), triggerFn()]);
      const dlPath = await dl.path();
      assert.ok(dlPath, `Expected Playwright download path (${label})`);
      return fs.readFileSync(dlPath, "utf8");
    } catch (err) {
      throw new Error(`Download failed (${label}): ${err.message} [consoleErrors=${JSON.stringify(consoleErrors.slice(-5))}]`);
    }
  };
  const readVisibleDealIds = async () =>
    page.locator("#credit-tape-section tr.credit-summary-row").evaluateAll((rows) =>
      rows.map((r) => r.dataset.dealId).filter(Boolean)
    );
  if (cpnActiveSig && cpnActiveSig.methodologyResult && cpnActiveSig.methodologyResult.status === "ok") {
    const mres = cpnActiveSig.methodologyResult;
    const verifiedHref = mres.evidenceHref;
    const expectedIds = mres.observationIds;
    const peerIds = mres.peerIds;

    // 1. Direct verified link
    await page.goto(`${BASE_URL}${verifiedHref}`, { waitUntil: "networkidle" });
    await page.waitForSelector('#credit-focus-bar[data-evidence-state="verified"]');
    assert.equal(await page.locator("#credit-focus-bar").getAttribute("data-vintage-status"), "exact_vintage");
    const verifiedRowIds = await readVisibleDealIds();
    assert.deepEqual(verifiedRowIds, expectedIds, "Verified link must display exact 3 filings with Subject pinned first");
    assert.equal(await page.locator('[data-comparison-role="subject"]').count(), 1, "Verified link must show 1 Subject badge");
    assert.equal(await page.locator('[data-comparison-role="peer"]').count(), 2, "Verified link must show 2 Peer badges");

    // 2. Conflicting collateral filter on entry (hides Galaxy Helios II -> 2 rows, $7.50B)
    await page.goto(`${BASE_URL}${verifiedHref}&col=Hyperscaler+Lease-Backed`, { waitUntil: "networkidle" });
    await page.waitForSelector('#credit-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
    assert.equal(await page.locator("#credit-focus-bar").count(), 0, "Conflicting collateral filter must suppress exact-evidence banner");
    assert.equal(await page.locator("[data-comparison-role]").count(), 0, "Conflicting collateral filter must suppress Subject/Peer role badges");
    const colAlertText = await page.locator("#credit-methodology-mismatch-alert").textContent();
    assert.ok(colAlertText.includes("This filter hides Galaxy Helios II. Showing 2 of 3 filings."), `Unexpected collateral alert text: ${colAlertText}`);
    const colRowIds = await readVisibleDealIds();
    assert.deepEqual([...colRowIds].sort(), [...peerIds].sort(), "Conflicting collateral filter must show only the 2 matching Hut 8 filings");
    const colExportJson = JSON.parse(await readDownloadText(() => page.click("#export-credit-json-btn")));
    assert.deepEqual(colExportJson.deals.map((d) => d.id), colRowIds, "Filtered Credit Tape JSON export must match displayed 2 IDs");

    // 3. Recovery link -> verified 3-row state -> reload -> both Credit Tape exports match displayed 3 IDs
    await page.click('#credit-methodology-mismatch-alert [data-action="open-verified-comparison"]');
    await page.waitForSelector('#credit-focus-bar[data-evidence-state="verified"]');
    assert.deepEqual(await readVisibleDealIds(), expectedIds, "Recovery link must restore all 3 verified filings");
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('#credit-focus-bar[data-evidence-state="verified"]');
    const reloadedIds = await readVisibleDealIds();
    assert.deepEqual(reloadedIds, expectedIds, "Reload after recovery must preserve verified 3-row state");
    assert.equal(await page.locator('[data-comparison-role="subject"]').count(), 1);
    assert.equal(await page.locator('[data-comparison-role="peer"]').count(), 2);

    const recExportJson = JSON.parse(await readDownloadText(() => page.click("#export-credit-json-btn")));
    assert.deepEqual(recExportJson.deals.map((d) => d.id), reloadedIds, "Recovered Credit Tape JSON export must match displayed 3 IDs");
    const recExportCsv = await readDownloadText(() => page.click("#export-credit-csv-btn"));
    const csvLines = recExportCsv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    assert.equal(csvLines.length, 4, "Recovered Credit Tape CSV export must contain header + 3 displayed rows");
    for (const obs of [mres.subject, ...mres.peers]) {
      assert.ok(recExportCsv.includes(obs.accessionNumber), `Recovered Credit Tape CSV missing accession ${obs.accessionNumber}`);
    }

    // 4. Conflicting restrictive issuer search (&q=Beacon) + Show all deals / Back / Open verified comparison
    const conflictingCases = [
      {
        label: "Collateral restriction",
        url: `${BASE_URL}${verifiedHref}&col=Hyperscaler+Lease-Backed`,
        expectedCount: 2,
      },
      {
        label: "Beacon search",
        url: `${BASE_URL}${verifiedHref}&q=Beacon`,
        expectedCount: 1,
      },
      {
        label: "Collateral restriction + Galaxy search (0 rows)",
        url: `${BASE_URL}${verifiedHref}&col=Hyperscaler+Lease-Backed&q=Galaxy`,
        expectedCount: 0,
      },
    ];
    for (const c of conflictingCases) {
      await page.goto(c.url, { waitUntil: "networkidle" });
      await page.waitForSelector('#credit-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
      assert.equal(await page.locator("#credit-focus-bar").count(), 0, `${c.label}: must suppress exact-evidence banner`);
      assert.equal(await page.locator("[data-comparison-role]").count(), 0, `${c.label}: must suppress role badges`);
      assert.equal((await readVisibleDealIds()).length, c.expectedCount, `${c.label}: unexpected filtered row count`);

      // Test "Show all deals" -> full tape (including after reload) -> Browser Back restores warning + original filters
      await page.click('#credit-methodology-mismatch-alert [data-action="show-all-deals"]');
      await page.waitForFunction(
        (n) => document.querySelectorAll("#credit-tape-section tr.credit-summary-row").length === n,
        CREDIT_DATA.deals.length,
        { timeout: 3000 }
      );
      assert.equal(await page.inputValue("#credit-search-input"), "", `${c.label}: Show all deals must clear search input`);
      assert.equal(await page.inputValue("#credit-collateral-select"), "all", `${c.label}: Show all deals must reset collateral select`);
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForSelector("#credit-tape-section tr.credit-summary-row");
      assert.equal((await readVisibleDealIds()).length, CREDIT_DATA.deals.length, `${c.label}: Show all deals must persist full tape after reload`);

      await page.goBack({ waitUntil: "networkidle" });
      await page.waitForSelector('#credit-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
      assert.equal((await readVisibleDealIds()).length, c.expectedCount, `${c.label}: Browser Back must restore warning and original filters`);

      // Test "Open verified comparison" -> exact 1 subject + 2 peers -> Browser Back restores warning + original filters
      await page.click('#credit-methodology-mismatch-alert [data-action="open-verified-comparison"]');
      await page.waitForSelector('#credit-focus-bar[data-evidence-state="verified"]');
      assert.deepEqual(await readVisibleDealIds(), expectedIds, `${c.label}: Open verified comparison must show exact 3 filings`);
      assert.equal(await page.locator('[data-comparison-role="subject"]').count(), 1);
      assert.equal(await page.locator('[data-comparison-role="peer"]').count(), 2);
      await page.goBack({ waitUntil: "networkidle" });
      await page.waitForSelector('#credit-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
    }

    // 5. Conflicting single-deal filter (&deal=subjectId)
    await page.goto(`${BASE_URL}${verifiedHref}&deal=${encodeURIComponent(mres.subjectId)}`, { waitUntil: "networkidle" });
    await page.waitForSelector('#credit-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
    assert.equal(await page.locator("#credit-focus-bar").count(), 0, "Conflicting single-deal filter must suppress exact-evidence banner");
    assert.equal(await page.locator("[data-comparison-role]").count(), 0, "Conflicting single-deal filter must suppress role badges");
    const singleAlertText = await page.locator("#credit-methodology-mismatch-alert").textContent();
    assert.ok(singleAlertText.includes("Showing 1 of 3 filings."), `Unexpected single-deal alert text: ${singleAlertText}`);
    assert.deepEqual(await readVisibleDealIds(), [mres.subjectId]);

    pass("Coupon Gap v1 Destination Evidence, Show All Deals & Conflicting Filters", "Verified 3-row state, Show all deals full-tape reset + reload + Back, conflicting collateral/search/empty/single-deal suppression, recovery & JSON/CSV export ID parity passed");
  } else {
    // Held state check: old evidence link must explain hold and suppress role badges
    await page.goto(
      `${BASE_URL}#exposure?mode=credit&ids=deal-2026-07-28-glxy-helios-ii-3507m,deal-2026-06-10-hut-beacon-point-4250m,deal-2026-05-01-hut-river-bend-3250m&subject=deal-2026-07-28-glxy-helios-ii-3507m&rule=coupon_gap_v1`,
      { waitUntil: "networkidle" }
    );
    await page.waitForSelector('#credit-methodology-mismatch-alert[data-evidence-state="held"]');
    assert.equal(await page.locator("#credit-focus-bar").count(), 0, "Held metric must suppress exact-evidence banner");
    assert.equal(await page.locator("[data-comparison-role]").count(), 0, "Held metric must suppress role badges");
    pass("Coupon Gap v1 Held-State Destination Check", "Old evidence link cleanly displays hold banner with 0 role badges");
  }

  // 6b-5) BDC Population v1 Destination Evidence Verification (DDTL V-V 10 marks vs 11 positions, conflicting filter suppression, Show full BDC Tape, Rule JSON/CSV)
  const ddtlSig = (STRESS_RADAR_DATA.signals || []).find((s) => s.id === "sig-disp-ddtl-vv-550");
  if (ddtlSig && ddtlSig.methodologyResult && ddtlSig.methodologyResult.status === "ok") {
    const mres = ddtlSig.methodologyResult;
    const readVisibleBdcIds = async () =>
      page.locator("#bdc-positions-table tbody tr").evaluateAll((rows) =>
        rows.map((r) => r.dataset.positionId).filter(Boolean)
      );

    // 1. Compare 10 marks (eligible_marks) -> exact 10 mark contributors, 0 excluded
    await page.goto(`${BASE_URL}${mres.marksEvidenceHref}`, { waitUntil: "networkidle" });
    await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"][data-population-scope="eligible_marks"]');
    const markRowIds = await readVisibleBdcIds();
    assert.deepEqual([...markRowIds].sort(), [...mres.eligibleMarkIds].sort(), "DDTL V-V Compare 10 marks must show exact 10 eligible contributors");
    assert.equal(await page.locator('#bdc-positions-table [data-bdc-role="mark_contributor"]').count(), mres.eligibleMarkIds.length);
    assert.equal(await page.locator('#bdc-positions-table [data-bdc-role="excluded_from_marks"]').count(), 0);

    // 2. Toggle to View 11 positions (all_observed) -> 10 contributors + 1 excluded JV (FBCC_SLF_JV)
    await page.click('#bdc-focus-bar a[data-action="view-all-observed"]');
    await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"][data-population-scope="all_observed"]');
    const allRowIds = await readVisibleBdcIds();
    assert.deepEqual([...allRowIds].sort(), [...mres.allObservedIds].sort(), "DDTL V-V View 11 positions must show all 11 observed positions");
    assert.equal(await page.locator('#bdc-positions-table [data-bdc-role="mark_contributor"]').count(), mres.eligibleMarkIds.length);
    assert.equal(await page.locator('#bdc-positions-table [data-bdc-role="excluded_from_marks"]').count(), mres.excludedIds.length);

    // 3. Conflicting search filter (&q=Apollo) suppresses full-sample claim & badges, offers recovery + full tape reset
    await page.goto(`${BASE_URL}${mres.positionsEvidenceHref}&q=Apollo`, { waitUntil: "networkidle" });
    await page.waitForSelector('#bdc-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
    assert.equal(await page.locator("#bdc-focus-bar").count(), 0, "Conflicting BDC search filter must suppress full-sample banner");
    assert.equal(await page.locator("[data-bdc-role]").count(), 0, "Conflicting BDC search filter must suppress contributor/excluded badges");

    // Recovery -> exact 11 observed rows -> Back restores warning
    await page.click('#bdc-methodology-mismatch-alert [data-action="open-verified-comparison"]');
    await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"]');
    assert.equal((await readVisibleBdcIds()).length, mres.allObservedIds.length);
    await page.goBack({ waitUntil: "networkidle" });
    await page.waitForSelector('#bdc-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');

    // Show full BDC Tape -> all positions + reload persistence -> Back restores warning
    await page.click('#bdc-methodology-mismatch-alert [data-action="show-full-bdc-tape"]');
    await page.waitForFunction(
      (n) => document.querySelectorAll("#bdc-positions-table tbody tr").length === n,
      EXPECTED_BDC_POSITIONS,
      { timeout: 3000 }
    );
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#bdc-positions-table tbody tr");
    assert.equal((await readVisibleBdcIds()).length, EXPECTED_BDC_POSITIONS, "Show full BDC Tape must persist across reload");
    await page.goBack({ waitUntil: "networkidle" });
    await page.waitForSelector('#bdc-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');

    // 4. Rule JSON and Rule CSV export offline recomputation check (including whole-dollar range rebuild)
    await page.click('#bdc-methodology-mismatch-alert [data-action="open-verified-comparison"]');
    await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"]');
    const visCsvLabel = (await page.locator("#export-bdc-csv-btn").textContent()) || "";
    assert.ok(visCsvLabel.includes("Export visible rows (11)"), `Expected Export visible rows (11), got "${visCsvLabel}"`);
    const fullCsvLabel = (await page.locator('#bdc-focus-bar button[data-bdc-rule-export="csv"]').textContent()) || "";
    assert.ok(fullCsvLabel.includes("Export full calculation (CSV, 11)"), `Expected Export full calculation (CSV, 11), got "${fullCsvLabel}"`);

    const ruleJson = JSON.parse(await readDownloadText(() => page.click('#bdc-focus-bar button[data-bdc-rule-export="json"]')));
    assert.equal(ruleJson.ruleId, "bdc_population_v1");
    assert.equal(ruleJson.tranche, "DDTL_VV_550");
    assert.equal(ruleJson.observations.length, mres.allObservedIds.length);
    const ruleCsv = await readDownloadText(() => page.click('#bdc-focus-bar button[data-bdc-rule-export="csv"]'));
    const ruleCsvLines = ruleCsv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    assert.equal(ruleCsvLines.length, 1 + mres.allObservedIds.length, "BDC Rule CSV must contain header + 1 row per observation");
    assert.ok(ruleCsv.includes("bdc-pos-25") && ruleCsv.includes("FBCC_SLF_JV"), "BDC Rule CSV must document excluded JV observation");

    // 5. Ordinary Tranche Dispersion CSV + constituent-fund search (GECC) + empty tranche filter suppression (ZZZUNMATCHED)
    const parseCsvObjects = (csvText) => {
      const clean = String(csvText || "").replace(/^\uFEFF/, "");
      const rows = [];
      let row = [];
      let field = "";
      let inQuotes = false;
      for (let i = 0; i < clean.length; i += 1) {
        const ch = clean[i];
        if (inQuotes) {
          if (ch === '"') {
            if (clean[i + 1] === '"') {
              field += '"';
              i += 1;
            } else {
              inQuotes = false;
            }
          } else {
            field += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\r") {
          continue;
        } else if (ch === "\n") {
          row.push(field);
          if (row.some((c) => c !== "")) rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
      if (field !== "" || row.length) {
        row.push(field);
        if (row.some((c) => c !== "")) rows.push(row);
      }
      const [headers, ...dataRows] = rows;
      return dataRows.map((r) => Object.fromEntries(headers.map((h, idx) => [h, r[idx] ?? ""])));
    };
    const ruleCsvObjs = parseCsvObjects(ruleCsv);
    assert.equal(ruleCsvObjs.length, mres.allObservedIds.length, "Parsed Rule CSV row count must match allObservedIds");
    const eligRuleCsv = ruleCsvObjs.filter((r) => r.eligibilityStatus === "eligible");
    const rebuiltMarks = eligRuleCsv.map((r) => {
      if (r.sourceFvUsd && r.sourceFundedParUsd && Number(r.sourceFundedParUsd) > 0) {
        return Math.round(((Number(r.sourceFvUsd) / Number(r.sourceFundedParUsd)) * 100 + 1e-9) * 100) / 100;
      }
      return Math.round(((Number(r.fvM) / Number(r.fundedParM)) * 100 + 1e-9) * 100) / 100;
    });
    assert.equal(
      Math.round((Math.max(...rebuiltMarks) - Math.min(...rebuiltMarks)) * 100),
      mres.dispersionBps,
      "Rule CSV whole-dollar range rebuild must match published dispersionBps"
    );

    await page.goto(`${BASE_URL}${mres.trancheEvidenceHref}`, { waitUntil: "networkidle" });
    await page.waitForSelector("#bdc-tranches-table");
    const trCsv = await readDownloadText(() => page.click("#export-bdc-csv-btn"));
    const trCsvObjs = parseCsvObjects(trCsv);
    assert.equal(trCsvObjs.length, 1, "Focused DDTL V-V ordinary Tranche CSV must have 1 visible row");
    const trRow = trCsvObjs[0];
    assert.equal(trRow.tranche, "DDTL_VV_550");
    assert.equal(trRow.allObservedPositions, String(mres.allObservedCount));
    assert.equal(trRow.eligibleMarkCount, String(mres.eligibleFundCount));
    assert.equal(trRow.excludedPositionCount, String(mres.excludedCount));
    assert.equal(trRow.grossObservedFvM, String(mres.grossObservedFvM));
    assert.equal(trRow.eligibleFvM, String(mres.eligibleFvM));
    assert.equal(trRow.eligibleFundedParM, String(mres.eligibleFundedParM));
    assert.equal(trRow.weightedFvPct, String(mres.weightedFvPct));
    assert.equal(trRow.dispersionBps, String(mres.dispersionBps));

    const ccacSig = (STRESS_RADAR_DATA.signals || []).find((s) => s.id === "sig-disp-ccac-iv");
    if (ccacSig && ccacSig.methodologyResult) {
      const ccacTrHref = ccacSig.methodologyResult.trancheEvidenceHref;
      // Constituent-fund filter (&q=GECC) matches CCAC IV and keeps verified banner
      await page.goto(`${BASE_URL}${ccacTrHref}&q=GECC`, { waitUntil: "networkidle" });
      await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"]');
      assert.equal(await page.locator("#bdc-tranches-table tbody tr").count(), 1, "q=GECC must match CCAC IV via constituent fund");
      // Unmatched tranche search (&q=ZZZUNMATCHED) shows 0 rows and MUST suppress banner & rule downloads with recovery link
      await page.goto(`${BASE_URL}${ccacTrHref}&q=ZZZUNMATCHED`, { waitUntil: "networkidle" });
      await page.waitForSelector('#bdc-methodology-mismatch-alert[data-mismatch-code="filter_hides_evidence"]');
      assert.equal(await page.locator("#bdc-focus-bar").count(), 0, "Empty tranche filter must suppress full-sample banner");
      assert.equal(await page.locator('#bdc-focus-bar button[data-bdc-rule-export]').count(), 0, "Empty tranche filter must suppress rule downloads");
      await page.click('#bdc-methodology-mismatch-alert [data-action="open-verified-comparison"]');
      await page.waitForSelector('#bdc-focus-bar[data-evidence-state="verified"]');
      assert.equal(await page.locator("#bdc-tranches-table tbody tr").count(), 1, "Recovery link must restore CCAC IV tranche row");
    }

    pass("BDC Population v1 Destination Evidence, Tranche Filter Guard & Dual CSV Exports", "DDTL V-V 10 marks vs 11 positions, filter suppression + recovery + Show full BDC Tape + Back, tranche GECC/unmatched filter guard, and both visible-rows & full-calculation CSV/JSON exports passed");
  }

  // 6b-6) Refinancing Exposure v1 Verification (Overview KPI, Stress Radar Refi Wall Banner, 2 facilities vs 3 cards, Rule JSON/CSV offline parity)
  const refiRes = (STRESS_RADAR_DATA.methodologyResults || []).find((m) => m.ruleId === "refinancing_exposure_v1");
  if (refiRes && refiRes.status === "ok") {
    // 1. Overview KPI must show committed total + unverified combined due, NEVER $4.425B / $4.43B
    await page.goto(`${BASE_URL}#overview`, { waitUntil: "networkidle" });
    await page.waitForSelector("#overview-kpi-refi");
    const ovRefiTxt = (await page.locator("#overview-kpi-refi").textContent()) || "";
    assert.ok(ovRefiTxt.includes("$4.625B committed"), `Overview Refi KPI missing '$4.625B committed': ${ovRefiTxt}`);
    assert.ok(ovRefiTxt.includes("combined principal due unverified"), `Overview Refi KPI missing unverified caveat: ${ovRefiTxt}`);
    assert.ok(!/\$4\.425B|\$4\.43B|4,425/.test(ovRefiTxt), `Overview Refi KPI leaked retired $4.425B sum: ${ovRefiTxt}`);

    // 2. Stress Radar 2027 Refi Wall bucket: banner, 2 prospective facilities vs 3 Stress Radar cards, Rule JSON & Rule CSV downloads
    await page.goto(`${BASE_URL}#exposure?mode=stress&bucket=refi_wall`, { waitUntil: "networkidle" });
    await page.waitForSelector("#refi-wall-methodology-banner");
    const bannerTxt = (await page.locator("#refi-wall-methodology-banner").textContent()) || "";
    assert.ok(bannerTxt.includes("$4.625B at signing"), `Refi Wall banner missing '$4.625B at signing': ${bannerTxt}`);
    assert.ok(bannerTxt.includes("2 prospective 2027 facilities · 3 Stress Radar cards"), `Refi Wall banner must distinguish 2 facilities from 3 cards: ${bannerTxt}`);
    assert.ok(bannerTxt.includes("Combined principal due remains unverified."), `Refi Wall banner missing unverified total statement: ${bannerTxt}`);
    assert.ok(!/\$4\.425B|\$4\.43B|4,425/.test(bannerTxt), `Refi Wall banner leaked retired $4.425B sum: ${bannerTxt}`);

    const stressPageTxt = (await page.locator("#stress-radar-section").textContent()) || "";
    assert.ok(!/\$4\.425B|\$4\.43B|4,425/.test(stressPageTxt), "Stress Radar Refi Wall view leaked retired $4.425B sum");
    const visibleCards = await page.locator("#stress-radar-section article.stress-card").count();
    assert.equal(visibleCards, 3, `Expected 3 Refi Wall Stress Radar cards (2 prospective + 1 historical drag), got ${visibleCards}`);

    const refiJson = JSON.parse(await readDownloadText(() => page.click('#refi-wall-methodology-banner button[data-refi-rule-export="json"]')));
    assert.equal(refiJson.ruleId, "refinancing_exposure_v1");
    assert.equal(refiJson.totalCommittedAtSigningUsdM, 4625);
    assert.equal(refiJson.verifiedPrincipalDueInYearSubtotalUsdM, 1125);
    assert.equal(refiJson.combinedPrincipalDueInYearUsdM, null);
    assert.equal(refiJson.combinedPrincipalStatus, "unverified");
    assert.equal(refiJson.historicalExtinguishmentFeesExactUsd, 12551000);
    assert.equal(refiJson.historicalExtinguishmentFeesExactUsdM, 12.551);
    assert.equal(refiJson.historicalExtinguishmentFeesUsdM, 12.6);
    assert.equal(refiJson.facilities.length, 2);
    assert.equal(refiJson.historicalExtinguishmentRecords.length, 2);

    const refiCsv = await readDownloadText(() => page.click('#refi-wall-methodology-banner button[data-refi-rule-export="csv"]'));
    const refiCsvLines = refiCsv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    assert.equal(refiCsvLines.length, 5, "Refi Rule CSV must have header + 2 prospective facilities + 2 historical cost records");
    assert.ok(refiCsv.includes("fac-corz-2026-nov-bridge-1125m") && refiCsv.includes("0001839341-26-000037"), "Refi CSV missing CORZ Dec 18 draw accession");
    assert.ok(refiCsv.includes("fac-nbis-2026-oct-bridge-3500m") && refiCsv.includes("unconfirmed"), "Refi CSV missing NBIS unconfirmed balance status");
    assert.ok(refiCsv.includes("7116000") && refiCsv.includes("5435000") && refiCsv.includes("12.551"), "Refi CSV missing exact-dollar historical extinguishment columns");
    assert.ok(refiCsv.includes("0001628280-26-071671") && refiCsv.includes("0001839341-26-000030"), "Refi CSV missing Q3 10-Q extinguishment accessions");

    // 3. Requested historical vintage mismatch (?year / ?ver / ?cutoff / ?snap) MUST withhold ALL refinancing downloads
    //    across the WHOLE page (banner AND cards), label visible cards as current, keep other rules usable,
    //    and clicking "Open current calculation" must update the URL to the published result and restore parsed JSON/CSV exports!
    const mismatchUrls = [
      `${BASE_URL}#exposure?mode=stress&bucket=refi_wall&rule=refinancing_exposure_v1&year=2027&ver=1.0.0&cutoff=2026-12-19&snap=2026-12-27`,
      `${BASE_URL}#exposure?mode=stress&bucket=refi_wall&rule=refinancing_exposure_v1&year=2026&ver=1.0.0&cutoff=${refiRes.cutoffDate}&snap=${refiRes.snapshot}`,
      `${BASE_URL}#exposure?mode=stress&bucket=refi_wall&rule=refinancing_exposure_v1&year=2027&ver=0.9.0&cutoff=${refiRes.cutoffDate}&snap=${refiRes.snapshot}`,
      `${BASE_URL}#exposure?mode=stress&bucket=refi_wall&rule=refinancing_exposure_v1&year=2027&ver=1.0.0&cutoff=${refiRes.cutoffDate}&snap=2026-12-27`,
    ];
    const refiExportSel =
      'button[data-refi-rule-export], button[data-methodology-export][data-rule-id="refinancing_exposure_v1"], button[title*="refinancing_exposure_v1"]';
    for (const mUrl of mismatchUrls) {
      await page.goto(mUrl, { waitUntil: "networkidle" });
      await page.waitForSelector('#refi-methodology-mismatch-alert[data-evidence-state="mismatch"]');
      assert.equal(await page.locator(refiExportSel).count(), 0, `Mismatched vintage (${mUrl}) must leave 0 actionable refinancing downloads on whole page (banner + cards)`);
      assert.equal(await page.locator('#stress-radar-section article.stress-card [data-current-vintage-label="true"]').count(), 3, `All 3 visible Refi Wall cards must be labeled as current calculation (${mUrl})`);
    }
    // Check that other rules remain usable even if refinancing mismatch params are present on All Signals
    await page.goto(`${BASE_URL}#exposure?mode=stress&rule=refinancing_exposure_v1&year=2027&ver=1.0.0&cutoff=2026-12-19&snap=2026-12-27`, { waitUntil: "networkidle" });
    await page.waitForSelector('#refi-methodology-mismatch-alert[data-evidence-state="mismatch"]');
    assert.equal(await page.locator(refiExportSel).count(), 0, "All-signals view with mismatched refinancing vintage must have 0 refinancing downloads");
    assert.ok((await page.locator('button[data-methodology-export][data-rule-id="bdc_population_v1"]').count()) >= 2, "Other rules (bdc_population_v1) must remain usable");
    assert.ok((await page.locator('button[data-methodology-export][data-rule-id="coupon_gap_v1"]').count()) >= 2, "Other rules (coupon_gap_v1) must remain usable");

    // Return to Dec 19 Refi Wall mismatch, click "Open current calculation", verify URL matches published result, then download & parse BOTH JSON and CSV!
    await page.goto(mismatchUrls[0], { waitUntil: "networkidle" });
    await page.waitForSelector('#refi-methodology-mismatch-alert[data-evidence-state="mismatch"]');
    await page.click('#refi-methodology-mismatch-alert [data-action="open-current-calculation"]');
    await page.waitForSelector('#refi-wall-methodology-banner[data-evidence-state="verified"]');
    const currentHash = await page.evaluate(() => window.location.hash);
    assert.ok(
      currentHash.includes(`cutoff=${refiRes.cutoffDate}`) && currentHash.includes(`snap=${refiRes.snapshot}`) && currentHash.includes("rule=refinancing_exposure_v1"),
      `Open current calculation must update URL to published vintage, got: ${currentHash}`
    );
    assert.equal(await page.locator('#refi-wall-methodology-banner [data-refi-rule-export]').count(), 2, "Open current calculation must restore banner export buttons");
    const recRefiJson = JSON.parse(await readDownloadText(() => page.click('#refi-wall-methodology-banner button[data-refi-rule-export="json"]')));
    assert.equal(recRefiJson.totalCommittedAtSigningUsdM, 4625);
    assert.equal(recRefiJson.verifiedPrincipalDueInYearSubtotalUsdM, 1125);
    assert.equal(recRefiJson.combinedPrincipalDueInYearUsdM, null);
    assert.equal(recRefiJson.historicalExtinguishmentFeesExactUsdM, 12.551);
    assert.equal(recRefiJson.historicalExtinguishmentFeesUsdM, 12.6);
    const recRefiCsv = await readDownloadText(() => page.click('#refi-wall-methodology-banner button[data-refi-rule-export="csv"]'));
    assert.ok(recRefiCsv.includes("4625.000") && recRefiCsv.includes("1125.000") && recRefiCsv.includes("12.551") && recRefiCsv.includes("12.6"), "Recovered Refi CSV must preserve exact totals");

    // 4. CORZ stress card -> routes by facilityId directly to November bridge with BOTH SEC links
    const corzInspectHref = await page.locator('#stress-radar-section article.stress-card', { hasText: "CORZ" }).first().locator('a[href*="facility=fac-corz-2026-nov-bridge-1125m"]').getAttribute("href");
    assert.ok(corzInspectHref && corzInspectHref.includes("mode=comps") && corzInspectHref.includes("tab=bridges"), `Expected CORZ bridge inspect link, got: ${corzInspectHref}`);
    await page.goto(`${BASE_URL}${corzInspectHref}`, { waitUntil: "networkidle" });
    await page.waitForSelector('#comps-focus-bar[data-verified-facility-id="fac-corz-2026-nov-bridge-1125m"]');
    assert.equal(await page.locator('#dc-comps-table tbody tr[data-facility-id="fac-corz-2026-nov-bridge-1125m"]').count(), 1, "Exact CORZ November bridge row must be focused");

    // 5. CORZ & NBIS Credit Tape evidence paths
    await page.goto(`${BASE_URL}#exposure?mode=credit&deal=deal-2026-11-30-corz-bridge-ddtl`, { waitUntil: "networkidle" });
    const corzTapeTxt = (await page.locator("#credit-tape-section").textContent()) || "";
    assert.ok(corzTapeTxt.includes("Core Scientific drew $925M at closing on November 23 and the remaining $200M on December 18."), "CORZ Credit Tape missing updated draw summary");
    assert.ok(await page.locator('#credit-tape-section a[href*="core-20261218.htm"]').count() >= 1, "CORZ Credit Tape missing Dec 21 8-K link");

    await page.goto(`${BASE_URL}#exposure?mode=credit&deal=deal-2026-10-22-nbis-gpu-term-loan`, { waitUntil: "networkidle" });
    const nbisTapeTxt = (await page.locator("#credit-tape-section").textContent()) || "";
    assert.ok(nbisTapeTxt.includes("joint borrowers under a $3.5B facility, utilization unconfirmed"), "NBIS Credit Tape missing corrected joint-borrower wording");
    assert.ok(await page.locator('#credit-tape-section a[href*="nbis-ex99d2.htm"]').count() >= 1, "NBIS Credit Tape missing Exhibit 99.2 Note 16 link");

    pass("Refinancing Exposure v1 Banner, Vintage Guard, Evidence Paths & Exact-Dollar Exports", "Verified Overview KPI, Refi Wall banner, Dec 19 mismatch withholding exports, CORZ facilityId routing, CORZ/NBIS Credit Tape links, and offline exact-dollar JSON/CSV parity");
  }

  // 6b-7) Credit Support v1 Verification (3 scoped deals, actual-before-hypothetical layout, A+B pair, real JSON/CSV downloads)
  const csRes = (STRESS_RADAR_DATA.methodologyResults || []).find((m) => m.ruleId === "credit_support_v1");
  if (csRes && csRes.status === "ok") {
    // 1. Hawesville lease support
    await page.goto(`${BASE_URL}#exposure?mode=credit&deal=deal-2026-11-04-wulf-anthropic-google-backstop`, { waitUntil: "networkidle" });
    await page.waitForSelector('.cs-evidence-panel[data-deal-id="deal-2026-11-04-wulf-anthropic-google-backstop"]');
    const hawRowTxt = (await page.locator('tr.credit-summary-row[data-deal-id="deal-2026-11-04-wulf-anthropic-google-backstop"]').textContent()) || "";
    assert.ok(
      hawRowTxt.includes("Conditional Google lease support · final-hall commencement required per lease."),
      `Hawesville row missing required short label: ${hawRowTxt}`
    );
    const hawOrderOk = await page.evaluate(() => {
      const panel = document.querySelector('.cs-evidence-panel[data-deal-id="deal-2026-11-04-wulf-anthropic-google-backstop"]');
      const actual = panel && panel.querySelector('[data-cs-section="actual-evidence"]');
      const hyp = panel && panel.querySelector('[data-cs-section="hypothetical-branches"]');
      return Boolean(actual && hyp && (actual.compareDocumentPosition(hyp) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    assert.ok(hawOrderOk, "Hawesville drawer must render Actual Evidence Status strictly BEFORE Hypothetical Trigger Branches");
    const hawLeaseTxt = (await page.locator('.cs-evidence-panel [data-cs-per-lease-status="true"]').textContent()) || "";
    assert.ok(hawLeaseTxt.includes("CB-1") && hawLeaseTxt.includes("CB-2") && hawLeaseTxt.includes("CB-3") && hawLeaseTxt.includes("pending_conditions"), "Hawesville drawer must track CB-1, CB-2, CB-3 separately as pending_conditions");
    const hawImpTxt = (await page.locator('.cs-evidence-panel [data-cs-implication="true"]').textContent()) || "";
    assert.ok(hawImpTxt.includes("100% of the proceeds") && hawImpTxt.includes("do not establish a Google guarantee of the $5.25B notes"), `Hawesville missing plain-English credit implication: ${hawImpTxt}`);
    const hawLinkRowTxt = (await page.locator('#credit-tape-table tr.venue-detail-row:not(.hidden) .venue-detail-links').textContent()) || "";
    assert.ok(!hawLinkRowTxt.includes("Exhibit 10.1 Credit Agreement"), "Hawesville filing link row must not duplicate CSA under generic 'Exhibit 10.1 Credit Agreement' label");
    const hawDetailLabels = await page.locator('#credit-tape-table tr.venue-detail-row:not(.hidden) .venue-detail-grid .venue-detail-label').allTextContents();
    assert.ok(hawDetailLabels.includes("Opening Filing Summary (as of 2026-11-04)"), `Hawesville detail grid must label summary as Opening Filing Summary, got: ${hawDetailLabels.join(", ")}`);
    assert.ok(!hawDetailLabels.includes("Credit Backstop / Lead Arrangers"), "Scoped credit_support_v1 row must omit duplicate Credit Backstop / Lead Arrangers box");

    // 2. TeraWulf corporate revolver (strictly zero Google/Alphabet leakage & deduplicated links!)
    await page.goto(`${BASE_URL}#exposure?mode=credit&deal=deal-2026-10-23-wulf-revolver-upsize-400m`, { waitUntil: "networkidle" });
    await page.waitForSelector('.cs-evidence-panel[data-deal-id="deal-2026-10-23-wulf-revolver-upsize-400m"]');
    const revRowTxt = (await page.locator('tr.credit-summary-row[data-deal-id="deal-2026-10-23-wulf-revolver-upsize-400m"]').textContent()) || "";
    const revPanelTxt = (await page.locator('.cs-evidence-panel[data-deal-id="deal-2026-10-23-wulf-revolver-upsize-400m"]').textContent()) || "";
    assert.ok(!/\b(?:google|alphabet)\b/i.test(`${revRowTxt} ${revPanelTxt}`), "WULF $400M corporate revolver row & drawer must NEVER mention Google or Alphabet");
    assert.ok(revPanelTxt.includes("Lake Mariner Data LLC") && revPanelTxt.includes("Beowulf Electricity & Data LLC"), "WULF revolver drawer must list named subsidiary guarantors");
    assert.ok(revPanelTxt.includes("pending_conditions") && revPanelTxt.includes("explicit_absence_within_scope"), "WULF revolver drawer must distinguish pending §4(a) collateral release");
    const revLinkRowTxt = (await page.locator('#credit-tape-table tr.venue-detail-row:not(.hidden) .venue-detail-links').textContent()) || "";
    assert.ok(!revLinkRowTxt.includes("Exhibit 10.1 Credit Agreement"), "WULF revolver link row must not duplicate Amendment No. 1 under generic 'Exhibit 10.1 Credit Agreement' label");

    // 3. Core Scientific Nov 2026 bridge control
    await page.goto(`${BASE_URL}#exposure?mode=credit&deal=deal-2026-11-30-corz-bridge-ddtl`, { waitUntil: "networkidle" });
    await page.waitForSelector('.cs-evidence-panel[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"]');
    const corzPanelTxt = (await page.locator('.cs-evidence-panel[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"]').textContent()) || "";
    assert.ok(corzPanelTxt.includes("Core Scientific Finance II LLC") && corzPanelTxt.includes("Core Scientific Finance III LLC"), "CORZ drawer must name both co-borrowers");
    assert.ok(corzPanelTxt.includes("NO hard dollar cap"), "CORZ drawer must state no hard dollar cap");

    // 4. Real JSON & CSV download click tests (parse BOTH scoped & ordinary downloads offline!)
    const csJsonRaw = await readDownloadText(
      () => page.click('.cs-evidence-panel[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"] button[data-methodology-export="json"][data-export-scope="all"]'),
      "credit_support_v1_scoped_json"
    );
    const csJson = JSON.parse(csJsonRaw);
    assert.equal(csJson.ruleId, "credit_support_v1");
    assert.equal(csJson.recordCount, 3);
    assert.equal(csJson.claimCount, 5);
    assert.equal(csJson.pairSummaryAB.googleAppliesToRevolver, false);
    assert.equal(csJson.pairSummaryAB.debtFacilityCommitmentUsdM, 400);
    assert.equal(csJson.pairSummaryAB.leaseSupportDebtPrincipalUsdM, null);

    const csCsvRaw = await readDownloadText(
      () => page.click('.cs-evidence-panel[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"] button[data-methodology-export="csv"][data-export-scope="all"]'),
      "credit_support_v1_scoped_csv"
    );
    const csCsvLines = csCsvRaw.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    assert.equal(csCsvLines.length, 6, `Expected header + 5 normalized claim rows in credit_support_v1 CSV, got ${csCsvLines.length}`);
    assert.ok(csCsvRaw.includes("hawesville-cb1-lease-support") && csCsvRaw.includes("hawesville-cb2-lease-support") && csCsvRaw.includes("hawesville-cb3-lease-support"), "CSV missing CB-1/CB-2/CB-3 rows");
    assert.ok(csCsvRaw.includes("wulf-revolver-sub-guarantees") && csCsvRaw.includes('"false"') && csCsvRaw.includes('"400.000"') && csCsvRaw.includes('"explicit_absence_within_scope"') && csCsvRaw.includes('"2026-09-30"'), "CSV missing WULF revolver scope isolation / §4(a) status / dated utilization");
    assert.ok(csCsvRaw.includes("corz-bridge-parent-sub-guarantee") && csCsvRaw.includes('"1125.000"') && csCsvRaw.includes('"2026-12-18"') && csCsvRaw.includes('"refinancing_exposure_v1"'), "CSV missing CORZ bridge $1.125B balance & dated basis");

    // 4b. Ordinary Credit Tape JSON & CSV downloads on a fresh full-tape load preserve Hawesville not_applicable + null/blank principal AND WULF numeric 0 cash draw
    const ordCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    await ordCtx.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
    );
    const ordPage = await ordCtx.newPage();
    const ordErrors = [];
    ordPage.on("pageerror", (e) => ordErrors.push(e.message));
    const readOrdDownload = async (triggerFn, label) => {
      try {
        const [dl] = await Promise.all([ordPage.waitForEvent("download"), triggerFn()]);
        const dlPath = await dl.path();
        assert.ok(dlPath, `Expected download path (${label})`);
        return fs.readFileSync(dlPath, "utf8");
      } catch (err) {
        throw new Error(`Ordinary download failed (${label}): ${err.message} [pageErrors=${JSON.stringify(ordErrors)}]`);
      }
    };
    await ordPage.goto(`${BASE_URL}#exposure?mode=credit`, { waitUntil: "networkidle" });
    await ordPage.waitForSelector("#export-credit-json-btn");
    const ordJsonRaw = await readOrdDownload(() => ordPage.click("#export-credit-json-btn"), "ordinary_credit_tape_json");
    const ordJson = JSON.parse(ordJsonRaw);
    const ordHaw = ordJson.deals.find((d) => d.id === "deal-2026-11-04-wulf-anthropic-google-backstop");
    const ordRev = ordJson.deals.find((d) => d.id === "deal-2026-10-23-wulf-revolver-upsize-400m");
    assert.equal(ordHaw.debt_principal_applicability, "not_applicable", "Ordinary JSON must mark Hawesville debt_principal_applicability=not_applicable");
    assert.equal(ordHaw.amountUsdM, null, "Ordinary JSON must emit null amountUsdM for Hawesville lease support");
    assert.equal(ordHaw.principal_local_m, null, "Ordinary JSON must emit null principal_local_m for Hawesville lease support");
    assert.equal(ordHaw.aggregation_principal_usd_m, 0, "Ordinary JSON must emit numeric 0 aggregation_principal_usd_m for Hawesville");
    assert.equal(ordRev.debt_principal_applicability, "applicable", "Ordinary JSON must mark WULF revolver debt_principal_applicability=applicable");
    assert.equal(ordRev.amountUsdM, 400, "Ordinary JSON must preserve WULF revolver $400M commitment");
    assert.equal(ordRev.drawn_cash_usd_m, 0, "Ordinary JSON must preserve WULF revolver numeric 0 cash draw");
    assert.equal(ordRev.issued_lcs_usd_m, 74.2, "Ordinary JSON must preserve WULF revolver $74.2M L/Cs");

    const ordCsvRaw = await readOrdDownload(() => ordPage.click("#export-credit-csv-btn"), "ordinary_credit_tape_csv");
    assert.ok(ordCsvRaw.includes('"debt_principal_applicability"') && ordCsvRaw.includes('"aggregation_principal_usd_m"') && ordCsvRaw.includes('"drawn_cash_usd_m"'), "Ordinary CSV missing new principal-applicability & cash-draw columns");
    assert.ok(ordCsvRaw.includes('"lease_credit_support","not_applicable","USD","","","0","",""'), "Ordinary CSV must emit blank amountUsdM/principal_local_m and 0 aggregation_principal_usd_m for Hawesville");
    assert.ok(ordCsvRaw.includes('"revolver","applicable","USD","400","400","400","0","74.2"'), "Ordinary CSV must preserve WULF revolver $400M principal, numeric 0 cash draw, and 74.2 L/Cs");
    assert.equal(ordErrors.length, 0, `Ordinary Credit Tape export page errors: ${ordErrors.join("; ")}`);
    await ordCtx.close();

    // 5. Stale Dec 15 cutoff URL MUST block silent substitution, show mismatch banner, label current context,
    //    withhold ALL credit_support_v1 & generic table downloads, and restore everything via "Open current calculation"!
    const staleCsUrl = `${BASE_URL}#exposure?mode=credit&ids=deal-2026-11-04-wulf-anthropic-google-backstop,deal-2026-10-23-wulf-revolver-upsize-400m,deal-2026-11-30-corz-bridge-ddtl&rule=credit_support_v1&ver=1.0.0&cutoff=2026-12-15&snap=${csRes.snapshot}`;
    await page.goto(staleCsUrl, { waitUntil: "networkidle" });
    await page.waitForSelector('#credit-methodology-mismatch-alert[data-evidence-state="mismatch"][data-mismatch-code="stale_cutoff"]');
    assert.equal(await page.locator('button[data-methodology-export][data-rule-id="credit_support_v1"]').count(), 0, "Stale Dec 15 credit_support_v1 view must leave 0 actionable credit_support_v1 download buttons");
    assert.equal(await page.locator("#export-credit-csv-btn").isVisible(), false, "Generic CSV table export must be withheld on credit_support_v1 vintage mismatch");
    assert.equal(await page.locator("#export-credit-json-btn").isVisible(), false, "Generic JSON table export must be withheld on credit_support_v1 vintage mismatch");
    await page.locator('tr.credit-summary-row[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"] .credit-expand-btn').click();
    await page.waitForSelector('.cs-evidence-panel[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"] [data-current-vintage-label="true"]');
    assert.equal(await page.locator('button[data-methodology-export][data-rule-id="credit_support_v1"]').count(), 0, "Expanding CORZ row on stale Dec 15 view must still leave 0 credit_support_v1 download buttons");

    await page.click('#credit-methodology-mismatch-alert [data-action="open-current-calculation"]');
    await page.waitForSelector('#credit-focus-bar[data-evidence-state="verified"][data-rule-id="credit_support_v1"]');
    const recCsHash = await page.evaluate(() => window.location.hash);
    assert.ok(recCsHash.includes(`cutoff=${csRes.cutoffDate}`) && recCsHash.includes("rule=credit_support_v1"), `Open current calculation must update hash to published cutoff, got: ${recCsHash}`);
    assert.equal(await page.locator("#export-credit-csv-btn").isVisible(), true, "Open current calculation must restore generic table CSV export");
    await page.locator('tr.credit-summary-row[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"] .credit-expand-btn').click();
    assert.ok((await page.locator('.cs-evidence-panel[data-deal-id="deal-2026-11-30-corz-bridge-ddtl"] button[data-methodology-export][data-rule-id="credit_support_v1"]').count()) >= 4, "Open current calculation must restore credit_support_v1 export buttons");

    // 6. Selecting ONLY A + B shows 2 linked records: 1 $400M facility + 1 lease-support record with no debt principal
    await page.goto(
      `${BASE_URL}#exposure?mode=credit&ids=deal-2026-11-04-wulf-anthropic-google-backstop,deal-2026-10-23-wulf-revolver-upsize-400m&rule=credit_support_v1`,
      { waitUntil: "networkidle" }
    );
    await page.waitForSelector('#credit-focus-bar[data-cs-pair-ab="true"]');
    assert.equal(await page.locator("#credit-tape-table tr.credit-summary-row").count(), 2, "A+B pair must show exactly 2 linked records");
    const pairMetaTxt = (await page.locator("#credit-count-meta").textContent()) || "";
    assert.ok(pairMetaTxt.includes("1 amount-bearing: $400M") && pairMetaTxt.includes("1 lease/backstop (no principal)"), `A+B pair meta mismatch: ${pairMetaTxt}`);

    pass("Credit Support v1 (3 Scoped Deals, Vintage Guard, Credit Implication, Deduped Links & Real JSON/CSV Exports)", "Verified Hawesville CB-1/2/3 pending_conditions + plain-English implication, WULF revolver zero-Google isolation, CORZ co-borrowers/no-cap, Dec 15 stale vintage withholding + Open current calculation recovery, A+B pair view, and parsed real JSON/CSV downloads with dated basis");
  }

  pass("Filter, Skip-link, About anchors, ?since=, >50 pagination, Back history & Site-Wide Search", "All workflow consistency, Browser Back, Site-Wide Search & Credit Tape calculator link checks passed");

  // 6c) Phase 5: Zero-Backend My Watchlist (star docket, filter Wire, Light/Dark axe-core, shared ?watch= URL)
  await page.click('.nav-tab[data-pillar="power"]');
  await page.click("#sub-dockets");
  await page.waitForSelector("#view-container .docket-card .watch-toggle-btn");
  const firstWatchBtn = page.locator("#view-container .docket-card .watch-toggle-btn").first();
  const watchedDocketId = await firstWatchBtn.getAttribute("data-watch-id");
  await firstWatchBtn.click();
  assert.equal(await firstWatchBtn.getAttribute("aria-pressed"), "true", "Watch button should activate on click");
  assert.equal(await page.locator("#watchlist-count-badge").textContent(), "1", "Header Watchlist badge should show 1");
  await page.click("#watchlist-btn");
  await page.waitForSelector("#watchlist-popover:not(.hidden)");
  await runAxeCheck(page, "Desktop Watchlist Popover Open Light");
  await page.click("#watchlist-filter-toggle-btn");
  assert.ok((await page.evaluate(() => window.location.hash)).includes("watchlist=1"), "Filtering to Watchlist should set watchlist=1 in hash");
  assert.ok(await page.locator("#active-filters-strip .active-filter-chip", { hasText: "My Watchlist" }).isVisible(), "Expected removable My Watchlist active filter chip");
  // Verify shared ?watch=... URL opens with Save banner in a fresh tab
  const wlCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await wlCtx.route("https://static.cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
  );
  const wlPage = await wlCtx.newPage();
  await wlPage.goto(`${BASE_URL}#feed?watch=${encodeURIComponent(`d:${watchedDocketId}`)}`, { waitUntil: "networkidle" });
  await wlPage.waitForSelector("#shared-watchlist-banner:not(.hidden)");
  assert.ok(await wlPage.isVisible("#save-shared-watchlist-btn"), "Shared ?watch= URL should display Save to My Watchlist button");
  await wlCtx.close();
  // Clean up local watchlist state
  await page.click("#watchlist-btn");
  await page.click('#watchlist-popover button:has-text("Clear")');
  await page.keyboard.press("Escape");
  pass("Zero-Backend My Watchlist & Shared URL", `Starred ${watchedDocketId}, verified popover axe-core, Wire filtering & shared ?watch= import banner`);

  // 7) Published Research Report pages — Light/Dark WCAG AA, 0 overflow, no WARNING draft banner
  const publicReports = (RESEARCH_DATA.reports || []).filter((r) => r && r.visibility !== "hidden" && r.reportPath);
  for (const rep of publicReports) {
    const repCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await repCtx.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
    );
    const repPage = await repCtx.newPage();
    const repErrors = [];
    repPage.on("pageerror", (err) => repErrors.push(err.message));
    await repPage.goto(`${BASE_URL}${rep.reportPath}`, { waitUntil: "networkidle" });
    await repPage.waitForSelector(".report-h1");
    assert.equal(repErrors.length, 0, `${rep.reportPath} errors: ${repErrors.join("; ")}`);
    assert.ok((await repPage.locator(".report-tldr").count()) >= 1, `${rep.reportPath} Executive Brief should include a 10-second TL;DR box`);
    const repBodyInitial = await repPage.evaluate(() => document.body.innerText || "");
    assert.ok(!repBodyInitial.includes("UNVERIFIED MODEL OUTPUT"), `${rep.reportPath} must not include stripped WARNING draft banner`);
    await assertNoHorizontalOverflow(repPage, `Desktop Published Report (${rep.reportPath})`);
    await runAxeCheck(repPage, `Desktop Published Report Light (${rep.reportPath})`);

    // Support Two-Mode Toggle reports (Executive Brief default <-> Full Institutional Dossier via #mode-btn-dossier)
    const hasModeToggle = (await repPage.locator("#mode-btn-dossier").count()) > 0;
    if (hasModeToggle) {
      await repPage.click("#mode-btn-dossier");
      await repPage.waitForTimeout(120);
      assert.equal(await repPage.evaluate(() => window.location.hash), "#dossier", `${rep.reportPath} dossier toggle should set #dossier hash`);
      assert.ok(await repPage.isVisible("#report-view-dossier"), `${rep.reportPath} Full Dossier view should become visible on toggle`);
      await assertNoHorizontalOverflow(repPage, `Desktop Published Report Dossier (${rep.reportPath})`);
      await runAxeCheck(repPage, `Desktop Published Report Dossier Light (${rep.reportPath})`);
    }

    const repBodyDossier = await repPage.evaluate(() => document.body.innerText || "");
    assert.ok(!repBodyDossier.includes("UNVERIFIED MODEL OUTPUT"), `${rep.reportPath} dossier must not include stripped WARNING draft banner`);
    assert.ok(repBodyDossier.includes("verification_harness_explainer.md"), `${rep.reportPath} Appendix must link to verification_harness_explainer.md`);
    // Verify report header Share popover opens with canonical report URL
    await repPage.click("#report-share-btn");
    await repPage.waitForSelector("#cprw-share-popover:not(.hidden)");
    const repXHref = await repPage.locator('#cprw-share-popover a[data-share-action="x"]').getAttribute("href");
    assert.ok(repXHref && repXHref.includes(encodeURIComponent(rep.reportPath)), `${rep.reportPath} X share link should target canonical report path, got: ${repXHref}`);
    await repPage.keyboard.press("Escape");

    // Verify full-screen chart magnification lightbox on reports with PNG figures
    const visibleZoomBtn = repPage.locator(".report-figure-frame .figure-zoom-btn:visible").first();
    if ((await visibleZoomBtn.count()) > 0) {
      await visibleZoomBtn.click();
      await repPage.waitForSelector("#cprw-lightbox:not(.hidden)");
      const lbSrc = await repPage.locator("#cprw-lightbox .cprw-lb-img").getAttribute("src");
      assert.ok(lbSrc && lbSrc.includes("assets/"), `${rep.reportPath} lightbox should load chart PNG, got: ${lbSrc}`);
      await runAxeCheck(repPage, `Desktop Published Report Lightbox (${rep.reportPath})`);
      await repPage.click('#cprw-lightbox [data-lb-zoom]');
      assert.equal(await repPage.locator('#cprw-lightbox [data-lb-zoom]').getAttribute("aria-pressed"), "true", `${rep.reportPath} lightbox 100% zoom toggle should activate`);
      await repPage.keyboard.press("Escape");
      assert.ok(await repPage.locator("#cprw-lightbox").isHidden(), `${rep.reportPath} lightbox should close on Escape`);
    }

    await repPage.click("#report-theme-toggle");
    await repPage.waitForTimeout(200);
    await runAxeCheck(repPage, `Desktop Published Report Dark (${rep.reportPath})`);
    await repCtx.close();
    pass(`Published Research Report (${rep.reportPath})`, hasModeToggle ? "Both Executive Brief & Full Dossier views loaded cleanly with 0 overflow, Appendix explainer link & Light/Dark axe-core passed" : "Loaded cleanly with 0 overflow, stripped WARNING banner, Appendix explainer link & Light/Dark axe-core passed");
  }

  await context.close();
}

async function runMobileAudit(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await context.route("https://static.cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
  );
  const page = await context.newPage();

  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.waitForSelector("#overview-section");
  assert.equal(consoleErrors.length, 0, `Mobile console errors: ${consoleErrors.join("; ")}`);
  await assertNoMobileCropping(page, "Mobile 390px Overview");

  // Switch to Power Wire to verify Briefing hero & mobile Jurisdiction popover
  await page.click('.nav-tab[data-pillar="power"]');
  await page.waitForSelector("#view-container .card");

  // Briefing hero visible above 844px fold on mobile with compact guide
  const mobileBriefingBox = await page.locator("#briefing-band").boundingBox();
  assert.ok(
    mobileBriefingBox && mobileBriefingBox.y < 520,
    `Mobile Briefing band should appear above 844px fold (got y=${Math.round(mobileBriefingBox?.y || 9999)})`
  );

  // Single-line "Get updates" button check
  const updatesBox = await page.locator("#updates-btn").boundingBox();
  assert.ok(updatesBox && updatesBox.height <= 42, `Mobile "Get updates" wrapped vertically (height=${updatesBox?.height})`);

  // Zero horizontal overflow across all 6 tabs on 390x844 (plus open sticky Jurisdiction popover)
  await page.click("#jurisdiction-btn");
  assert.ok(await page.isVisible("#jurisdiction-popover"), "Mobile sticky Jurisdiction popover should open cleanly");
  await assertNoHorizontalOverflow(page, "Mobile sticky Jurisdiction popover open");
  await page.keyboard.press("Escape");
  // Zero horizontal overflow across all 6 pillars & every sub-nav tab on 390x844
  for (const [pillar, subs] of [
    ["overview", ["#sub-overview-indicators", "#sub-overview-questions", "#sub-overview-recent"]],
    ["power", ["#sub-feed", "#sub-dockets", "#sub-deadlines", "#sub-tariffs", "#sub-signals"]],
    ["compute", ["#sub-feed", "#sub-dockets", "#sub-deadlines", "#sub-venues", "#sub-hedge"]],
    ["lab", ["#sub-stress", "#sub-credit", "#sub-bdc", "#sub-insurers", "#sub-comps", "#sub-exposure"]],
    ["models", ["#sub-shell-model", "#sub-gpu-spv", "#sub-models-hedge", "#sub-calc-tariff", "#sub-insurer-rbc"]],
    ["research", ["#sub-memos", "#sub-notes", "#sub-briefs", "#sub-data"]],
  ]) {
    await page.click(`.nav-tab[data-pillar="${pillar}"]`);
    await page.waitForTimeout(80);
    for (const subSel of subs) {
      await page.click(subSel);
      await page.waitForTimeout(80);
      await assertNoMobileCropping(page, `Mobile 390px ${pillar} ${subSel}`, {
        checkStackedTable: subSel === "#sub-tariffs" || subSel === "#sub-venues",
      });
    }
  }
  await page.click('.nav-tab[data-pillar="power"]');
  await page.click("#sub-feed");
  pass(
    "Mobile 390px layout, nav & table stacking",
    `0px overflow, 0 clipped nav tabs, full-width stacked tariff/venue tables across all 5 pillars & 22 sub-views; Briefing at y=${Math.round(mobileBriefingBox.y)}px`
  );

  // Open mobile Quick Guide via menu (collapsed by default on first visit)
  assert.ok(await page.locator("#onboarding-guide").isHidden(), "Mobile Quick Guide should be collapsed by default");
  await page.click("#mobile-menu-btn");
  await page.click("#mobile-guide-btn");
  assert.ok(await page.isVisible("#guide-body .preset-btn"), "Mobile guide body should open from menu");
  await page.click("#guide-mobile-expand");

  // Mobile menu -> Take 60-sec tour -> verify bottom-sheet & spotlight alignment across all 6 steps
  await page.click("#mobile-menu-btn");
  await page.click("#mobile-tour-btn");
  for (let i = 1; i <= 6; i += 1) {
    const stepLabel = await page.locator(".tour-step-count").textContent();
    assert.equal(stepLabel, `Step ${i} of 6`, `Mobile tour expected Step ${i} of 6, got ${stepLabel}`);
    const dialogBox = await page.locator(".tour-dialog").boundingBox();
    assert.ok(dialogBox && dialogBox.x >= 8 && dialogBox.x + dialogBox.width <= 386, `Mobile dialog out of bounds on Step ${i}`);
    if (i <= 5) {
      const spotBox = await page.locator(".tour-spotlight").boundingBox();
      assert.ok(spotBox && spotBox.width > 40 && spotBox.height > 20, `Mobile spotlight collapsed on Step ${i}`);
      assert.ok(spotBox.y >= 0 && spotBox.y < 600, `Mobile spotlight off-screen on Step ${i} (y=${spotBox.y})`);
    } else {
      const tourPresets = await page.locator(".tour-dialog .preset-btn").count();
      assert.equal(tourPresets, 6, `Expected 6 Role Playbook shortcuts on Mobile Step 6, found ${tourPresets}`);
    }
    await page.locator(".tour-nav-btns .btn-primary").click();
    await page.waitForTimeout(150);
  }
  await assertNoHorizontalOverflow(page, "Mobile after tour");
  pass("Mobile 6-step Spotlight Tour", "Bottom-sheet docked; spotlights aligned across all 4 pillars on Steps 1–5; 6 presets on Step 6");

  await runAxeCheck(page, "Mobile 390px Light Mode");
  await context.close();

  // Multi-width mobile tour verification (320, 375, 390, 430px) including Step 2 select containment & Step 6 action
  for (const [w, h] of [
    [320, 568],
    [375, 812],
    [390, 844],
    [430, 932],
  ]) {
    const mCtx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true });
    await mCtx.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
    );
    const mPage = await mCtx.newPage();
    await mPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await mPage.waitForSelector("#overview-section");
    await mPage.click("#mobile-menu-btn");
    await mPage.click("#mobile-tour-btn");
    for (let i = 1; i <= 6; i += 1) {
      await assertNoHorizontalOverflow(mPage, `Mobile ${w}px tour step ${i}`);
      const nextBtn = mPage.locator(".tour-nav-btns .btn-primary");
      const nextBox = await nextBtn.boundingBox();
      assert.ok(
        nextBox && nextBox.x >= 0 && nextBox.x + nextBox.width <= w + 1,
        `Mobile ${w}px tour step ${i}: Next button pushed off-screen (right=${Math.round((nextBox?.x || 0) + (nextBox?.width || 0))} > ${w})`
      );
      if (i < 6) {
        await nextBtn.click();
        await mPage.waitForTimeout(140);
      } else {
        await mPage.locator('.tour-dialog .preset-btn[data-preset-id="lender"]').click();
        await mPage.waitForTimeout(140);
        assert.equal(await mPage.evaluate(() => window.location.hash), "#exposure?lens=lender", `Mobile ${w}px tour Step 6 action should launch Lender lens`);
      }
    }
    await mCtx.close();
  }
  pass("Mobile tour across 320/375/390/430px", "0px overflow on Steps 1–6; Step 2 Next button tappable; Step 6 role launch verified");

  // Published Research Reports on Mobile 390x844 (iPhone 14/15/16) — verify zero clipping, compact header, lightbox & axe-core
  const publicReports = (RESEARCH_DATA.reports || []).filter((r) => r && r.visibility !== "hidden" && r.reportPath);
  for (const rep of publicReports) {
    const mRepCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await mRepCtx.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
    );
    const mRepPage = await mRepCtx.newPage();
    await mRepPage.goto(`${BASE_URL}${rep.reportPath}`, { waitUntil: "networkidle" });
    await mRepPage.waitForSelector(".report-h1");
    await assertNoMobileCropping(mRepPage, `Mobile 390px Report (${rep.reportPath})`, { isReport: true });

    const zoomBtn = mRepPage.locator(".report-figure-frame .figure-zoom-btn:visible").first();
    if ((await zoomBtn.count()) > 0) {
      await zoomBtn.click();
      await mRepPage.waitForSelector("#cprw-lightbox:not(.hidden)");
      await assertNoHorizontalOverflow(mRepPage, `Mobile 390px Report Lightbox (${rep.reportPath})`);
      await mRepPage.keyboard.press("Escape");
      assert.ok(await mRepPage.locator("#cprw-lightbox").isHidden(), `Mobile lightbox should close on Escape (${rep.reportPath})`);
    }
    await mRepCtx.close();
  }
  pass(`Mobile 390px Published Reports (${publicReports.length} pages)`, "0px overflow, compact header, unclipped prose/figures, and working chart lightbox across all published reports/notes");

  // Multi-device matrix (Android 360px, iPhone SE 375px, iPhone Pro Max 430px, iPad 768px)
  const deviceProfiles = [
    { name: "Android-360", w: 360, h: 800, touch: true },
    { name: "iPhoneSE-375", w: 375, h: 812, touch: true },
    { name: "iPhoneProMax-430", w: 430, h: 932, touch: true },
    { name: "iPad-768", w: 768, h: 1024, touch: true },
  ];
  for (const dev of deviceProfiles) {
    const dCtx = await browser.newContext({ viewport: { width: dev.w, height: dev.h }, hasTouch: dev.touch });
    await dCtx.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
    );
    const dPage = await dCtx.newPage();
    await dPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await dPage.waitForSelector("#overview-section");
    await assertNoMobileCropping(dPage, `${dev.name} #overview`);
    await dPage.click('.nav-tab[data-pillar="power"]');
    await dPage.waitForSelector("#view-container .card");
    await assertNoMobileCropping(dPage, `${dev.name} #feed (Power)`);
    await dPage.click("#sub-tariffs");
    await dPage.waitForTimeout(100);
    await assertNoMobileCropping(dPage, `${dev.name} Power Tariffs`, { checkStackedTable: dev.w <= 640 });
    await dPage.click('.nav-tab[data-pillar="compute"]');
    await dPage.waitForTimeout(100);
    await assertNoMobileCropping(dPage, `${dev.name} Compute Markets`);
    await dPage.click("#sub-venues");
    await dPage.waitForTimeout(100);
    await assertNoMobileCropping(dPage, `${dev.name} Compute Venues`, { checkStackedTable: dev.w <= 640 });
    await dPage.goto(`${BASE_URL}reports/nymex-jan8-cftc-gpu-futures.html`, { waitUntil: "networkidle" });
    await dPage.waitForSelector(".report-h1");
    await assertNoMobileCropping(dPage, `${dev.name} Note 01`, { isReport: true });
    await saveMobileShot(dPage, `chromium-${dev.name}-note01.png`);
    await dCtx.close();
  }
  pass("Multi-device Chromium matrix (360/375/430/768px)", "0px overflow, unclipped nav/tables & clean Note 01 layout across Android, iPhone SE, Pro Max & iPad");
}

async function runWebKitMobileAudit(webkitBrowser) {
  const iosProfiles = [
    { name: "iOS-WebKit-iPhone15-390", w: 390, h: 844 },
    { name: "iOS-WebKit-iPhoneSE-375", w: 375, h: 812 },
  ];
  for (const prof of iosProfiles) {
    const ctx = await webkitBrowser.newContext({
      viewport: { width: prof.w, height: prof.h },
      hasTouch: true,
      isMobile: true,
    });
    await ctx.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
    );
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));

    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForSelector("#overview-section");
    await assertNoMobileCropping(page, `${prof.name} Overview`);
    await page.click('.nav-tab[data-pillar="power"]');
    await page.waitForSelector("#view-container .card");
    await assertNoMobileCropping(page, `${prof.name} Power Markets`);
    await saveMobileShot(page, `${prof.name}-power-feed.png`);

    await page.click("#sub-tariffs");
    await page.waitForTimeout(120);
    await assertNoMobileCropping(page, `${prof.name} Power Tariffs`, { checkStackedTable: true });
    await saveMobileShot(page, `${prof.name}-tariffs.png`);

    await page.click('.nav-tab[data-pillar="compute"]');
    await page.waitForTimeout(120);
    await assertNoMobileCropping(page, `${prof.name} Compute Markets`);
    await saveMobileShot(page, `${prof.name}-compute-feed.png`);

    await page.click("#sub-venues");
    await page.waitForTimeout(120);
    await assertNoMobileCropping(page, `${prof.name} Compute Venues`, { checkStackedTable: true });

    await page.click('.nav-tab[data-pillar="lab"]');
    await page.waitForTimeout(120);
    await assertNoMobileCropping(page, `${prof.name} Credit`);

    await page.click('.nav-tab[data-pillar="models"]');
    await page.waitForTimeout(120);
    await assertNoMobileCropping(page, `${prof.name} Models`);

    await page.click('.nav-tab[data-pillar="research"]');
    await page.waitForTimeout(120);
    await assertNoMobileCropping(page, `${prof.name} Research`);

    for (const rpath of ["reports/nymex-jan8-cftc-gpu-futures.html", "reports/ai-credit-ledgers.html"]) {
      await page.goto(`${BASE_URL}${rpath}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".report-h1");
      await assertNoMobileCropping(page, `${prof.name} ${rpath}`, { isReport: true });
      if (rpath.includes("nymex")) {
        await saveMobileShot(page, `${prof.name}-note01.png`);
      }
    }

    assert.equal(errs.length, 0, `${prof.name} WebKit page errors: ${errs.join("; ")}`);
    await ctx.close();
  }
  pass("WebKit (iOS Safari engine) Mobile Audit (375px & 390px)", "0 page errors, 0 overflow, 0 clipped nav/prose/tables across SPA tabs & reports");
}

(async () => {
  let browser;
  let wkBrowser;
  try {
    browser = await chromium.launch({ headless: true });
    await runDesktopAudit(browser);
    await runMobileAudit(browser);

    try {
      wkBrowser = await webkit.launch({ headless: true });
    } catch (wkErr) {
      if (process.env.REQUIRE_WEBKIT === "1") throw wkErr;
      console.warn(`WebKit not installed locally (${wkErr.message}); skipping WebKit mobile pass.`);
    }
    if (wkBrowser) {
      await runWebKitMobileAudit(wkBrowser);
    }

    writeSummary(null);
    console.log("\nAll UI & accessibility checks PASSED.");
  } catch (err) {
    console.error(`::error::UI AUDIT FAILED: ${err.message}`);
    console.error("\nUI AUDIT FAILED:", err.message);
    writeSummary(err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (wkBrowser) await wkBrowser.close();
  }
})();
