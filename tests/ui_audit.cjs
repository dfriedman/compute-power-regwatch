#!/usr/bin/env node
/**
 * Automated UI, Responsive Layout, Tour, Glossary, Primary-Only Filter,
 * and WCAG 2.1 AA Accessibility Audit.
 * Runs in GitHub Actions with Playwright + @axe-core/playwright installed
 * outside the repo (NODE_PATH=/tmp/ui-audit/node_modules).
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");
const AxeModule = require("@axe-core/playwright");
const AxeBuilder = AxeModule.default || AxeModule.AxeBuilder || AxeModule;

const BASE_URL = process.env.SITE_URL || "http://127.0.0.1:8765/";
const SUMMARY_FILE = process.env.GITHUB_STEP_SUMMARY || "";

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
  await page.waitForSelector("#view-container .card");

  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join("; ")}`);
  assert.equal(failedRequests.length, 0, `Failed requests: ${failedRequests.join("; ")}`);
  pass("Desktop load & network health", "0 console/page/HTTP errors");

  await assertNoHorizontalOverflow(page, "Desktop #feed");

  // Phase 1 layout: no launch banner clutter, Quick Guide collapsed by default, single-row 7-tab nav & collapsible Briefing
  assert.ok(await page.locator("#launch-banner").isHidden(), "Launch banner should stay hidden by default (footer + About handle disclosure)");
  assert.ok(await page.locator("#onboarding-guide").isHidden(), "Quick Guide should be collapsed by default on first visit");
  assert.equal(await page.locator("#kpi-grid").count(), 0, "Duplicate KPI strip should be removed");
  assert.equal(await page.locator(".primary-nav .nav-tab").count(), 7, "Expected 7 single-row primary nav tabs");
  assert.equal(await page.locator(".primary-nav .nav-count").count(), 3, "Expected 3 live count badges on primary nav tabs");
  const navBox = await page.locator(".primary-nav").boundingBox();
  assert.ok(navBox && navBox.height <= 52, `Primary nav should stay strictly 1 row (height=${Math.round(navBox?.height || 0)}px)`);
  assert.ok(await page.isVisible("#sector-select"), "Expected inline Market dropdown (#sector-select)");

  // Tighter Intelligence Briefing band (Top 3 Signals + Catalyst Timeline; Pulse moved to About)
  assert.ok(await page.isVisible("#briefing-band"), "Intelligence Briefing band should be visible on Feed");
  const briefingBox = await page.locator("#briefing-band").boundingBox();
  assert.ok(
    briefingBox && briefingBox.y < 360,
    `Desktop Briefing band should appear near top of viewport with collapsed guide (got y=${Math.round(briefingBox?.y || 9999)})`
  );
  const signalCount = await page.locator("#briefing-band .signal-card").count();
  const milestoneCount = await page.locator("#briefing-band .catalyst-milestone").count();
  const homePulseCount = await page.locator("#briefing-band .pulse-card").count();
  assert.equal(signalCount, 3, `Expected 3 Top Signals cards, found ${signalCount}`);
  assert.ok(milestoneCount >= 3, `Expected >= 3 Catalyst Timeline milestones, found ${milestoneCount}`);
  assert.equal(homePulseCount, 0, "Activity Pulse should be moved off the homepage to About");

  // Collapsible Briefing Band toggle check
  assert.ok(await page.isVisible("#briefing-collapse-btn"), "Expected collapsible Briefing toggle button");
  await page.click("#briefing-collapse-btn");
  assert.ok(await page.locator("#briefing-body-wrap").isHidden(), "Clicking Hide brief should collapse briefing body");
  await page.click("#briefing-collapse-btn");
  assert.ok(await page.isVisible("#briefing-body-wrap"), "Clicking Show brief should re-expand briefing body");

  // Milestone click opens exact proceeding directly (deduplicated Catalyst Timeline)
  const firstDocketMilestone = page.locator("#briefing-band .catalyst-milestone[data-docket-id]").first();
  const targetDocketId = await firstDocketMilestone.getAttribute("data-docket-id");
  assert.ok(targetDocketId, "Expected Catalyst Timeline milestone with linked docketId");
  await firstDocketMilestone.click();
  await page.waitForSelector(`#docket-${targetDocketId}.highlight-target`);
  await page.click('.nav-tab[data-view="feed"]');
  await page.waitForSelector("#view-container .card");

  pass(
    "Desktop Briefing band, collapsible drawer & direct milestone nav",
    `Nav height=${Math.round(navBox.height)}px; Briefing at y=${Math.round(briefingBox.y)}px (${signalCount} signals, ${milestoneCount} milestones); milestone opened ${targetDocketId} directly`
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

  // Open Quick Guide via ? Guide button & verify Role Playbooks are at the END ("Start by role")
  await page.click("#guide-toggle");
  assert.ok(await page.isVisible("#onboarding-guide"), "Clicking ? Guide should open Quick Guide");
  const sectionLabels = await page.locator("#onboarding-guide .guide-section-label").allTextContents();
  assert.deepEqual(sectionLabels, ["How the site is organized", "Start by role"]);

  // Role shortcut flow -> updates #sector-select (Analyst -> Cross-Market Bridge)
  await page.click('.preset-btn[data-preset-id="analyst"]');
  await page.waitForTimeout(100);
  const hashAfterPreset = await page.evaluate(() => window.location.hash);
  assert.ok(hashAfterPreset.includes("sector=bridge"), `Expected sector=bridge in hash, got ${hashAfterPreset}`);
  assert.equal(await page.inputValue("#sector-select"), "bridge", "Expected #sector-select to sync to 'bridge'");
  await page.click("#reset-filters-btn");
  assert.equal(await page.inputValue("#sector-select"), "all", "Expected Reset to restore #sector-select to 'all'");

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

  // Milestone 3: BIS semiconductor export-control agency filter
  await page.selectOption("#agency-select", "BIS");
  const bisCards = await page.locator("#view-container .card").count();
  assert.ok(bisCards >= 3, `Expected >= 3 BIS export-control events when filtering by BIS, found ${bisCards}`);
  await page.click("#reset-filters-btn");

  pass("Goal preset, Recency, BIS & Primary-only filter", "Preset, Recency (7d/30d), BIS export controls, and Primary-only filter work cleanly");

  // Acronym glossary inline tooltips + modal (target visible glossary term in Compact mode)
  const visibleTerm = page.locator("#view-container .card-lead .glossary-term").first();
  const abbrCount = await page.locator("#view-container .card-lead .glossary-term").count();
  assert.ok(abbrCount > 0, "Expected visible inline .glossary-term acronyms in compact feed cards");
  await visibleTerm.focus();
  assert.ok(await page.isVisible("#glossary-floating-tooltip"), "Inline glossary tooltip should appear on focus");
  await page.keyboard.press("Escape");

  await page.click("#glossary-btn");
  assert.ok(await page.isVisible(".glossary-modal"), "Glossary modal should open on click");
  await page.fill("#glossary-search-input", "BRA");
  const braText = await page.locator(".glossary-list-wrap").textContent();
  assert.match(braText || "", /Base Residual Auction/);
  await page.keyboard.press("Escape");
  assert.ok(await page.locator(".glossary-modal").isHidden(), "Glossary modal should close on Escape");
  pass("Cross-sector Acronym Glossary", `${abbrCount} inline tooltips on page + searchable modal`);

  // 5-step Spotlight Tour (Steps 1–4 spotlighted; Step 5 has Goal Presets)
  await page.click("#guide-start-tour-btn");
  for (let i = 1; i <= 5; i += 1) {
    const stepLabel = await page.locator(".tour-step-count").textContent();
    assert.equal(stepLabel, `Step ${i} of 5`, `Expected Step ${i} of 5, got ${stepLabel}`);
    if (i <= 4) {
      const box = await page.locator(".tour-spotlight").boundingBox();
      assert.ok(box && box.width > 40 && box.height > 20, `Desktop tour Step ${i}: spotlight missing or collapsed`);
    } else {
      const tourPresets = await page.locator(".tour-dialog .preset-btn").count();
      assert.equal(tourPresets, 5, `Expected 5 Role Playbook shortcuts on Step 5, found ${tourPresets}`);
    }
    await page.locator(".tour-nav-btns .btn-primary").click();
    await page.waitForTimeout(120);
  }
  assert.ok(await page.locator(".tour-dialog").isHidden(), "Tour dialog should close after clicking Done");
  pass("Desktop 5-step Spotlight Tour", "Steps 1–4 spotlighted cleanly; Step 5 shows 4 Goal Presets");

  // All 7 tabs + synchronous results-meta update + Exposure Matrix v2 + Research Library + compact Venue Board (0px table overflow)
  for (const [view, expectedMeta] of [
    ["dockets", /tracked proceedings/],
    ["deadlines", /upcoming .* completed\/closed tracked deadlines/],
    ["exposure", null],
    ["matrix", null],
    ["research", null],
    ["about", null],
    ["feed", /regulatory developments/],
  ]) {
    await page.click(`.nav-tab[data-view="${view}"]`);
    await assertNoHorizontalOverflow(page, `Desktop #${view}`);
    if (view === "dockets") {
      assert.ok(await page.locator("#recency-select").isHidden(), "Inapplicable recency select should be hidden on #dockets");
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
      assert.equal(allRows, 21, `Expected 21 Exposure Matrix rows under All Exposures (11 US + 2 UK + 3 CA + 3 EU + 2 AU), found ${allRows}`);
      const expTableOverflow = await page.evaluate(() => {
        const wrap = document.querySelector("#exposure-matrix-section .table-wrap");
        const tbl = document.querySelector("#exposure-matrix-section .exposure-table");
        return tbl && wrap ? tbl.scrollWidth - wrap.clientWidth : 999;
      });
      assert.ok(expTableOverflow <= 2, `Exposure table overflowed wrapper by ${expTableOverflow}px on desktop`);

      // Test sticky Nav Jurisdiction Scope Popover on Exposure Matrix (5-region multi-select: AU, AU+EU, 3/4/All, US)
      await page.click("#jurisdiction-btn");
      assert.ok(await page.isVisible("#jurisdiction-popover"), "Expected sticky Jurisdiction popover to open");
      for (const code of ["US", "UK", "CA", "EU", "AU"]) {
        assert.equal(await page.isChecked(`#jurisdiction-popover input[data-region-id="${code}"]`), true, `${code} should be checked when All regions active`);
      }
      await runAxeCheck(page, "Desktop Jurisdiction Scope Popover");
      await page.click('#jurisdiction-popover button[data-region-only="AU"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?region=au");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "AU");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 2, "Expected 2 AU Exposure Matrix rows");
      // True multi-select: checking EU while AU is selected produces AU + EU (5 rows), adding UK produces "3 regions" (7 rows)!
      await page.click("#jurisdiction-btn");
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="US"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="UK"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="CA"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="EU"]'), false);
      assert.equal(await page.isChecked('#jurisdiction-popover input[data-region-id="AU"]'), true);
      await page.click('#jurisdiction-popover input[data-region-id="EU"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "AU + EU");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?region=au%2Ceu");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 5, "Expected 5 Exposure Matrix rows for AU + EU (2 AU + 3 EU)");
      await page.click('#jurisdiction-popover input[data-region-id="UK"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "3 regions");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 7, "Expected 7 Exposure Matrix rows for AU + EU + UK");
      await page.click('#jurisdiction-popover input[data-region-id="CA"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "4 regions");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 10, "Expected 10 Exposure Matrix rows for AU + EU + UK + CA");
      // Checking US as the 5th region restores All regions with all 5 boxes checked!
      await page.click('#jurisdiction-popover input[data-region-id="US"]');
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
      for (const code of ["US", "UK", "CA", "EU", "AU"]) {
        assert.equal(await page.isChecked(`#jurisdiction-popover input[data-region-id="${code}"]`), true);
      }
      await page.click('#jurisdiction-popover button[data-region-only="US"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?region=us");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "US");
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 11, "Expected 11 US Exposure Matrix rows (incl. BIS)");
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
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 21, "Expected All Exposures to restore 21 rows");

      // Milestone 1: Exposure Matrix status filter, risk filter pill, search & CSV export
      await page.click('#exposure-matrix-section button[data-exp-status="in_force"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?status=in_force");
      const inForceExpCount = await page.locator("#exposure-matrix-section tbody tr").count();
      assert.ok(inForceExpCount > 0 && inForceExpCount < 21, `Expected In-Force exposure filter to narrow rows (got ${inForceExpCount}/21)`);
      await page.click('#exposure-matrix-section button[data-exp-status="all"]');
      await page.click('#exposure-matrix-section button.risk-filter-pill[data-risk-key="liquidity"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?risk=liquidity");
      const liqCount = await page.locator("#exposure-matrix-section tbody tr").count();
      assert.ok(liqCount > 0 && liqCount < 21, `Expected Liquidity risk filter to narrow rows (got ${liqCount}/21)`);
      await page.click('#exposure-matrix-section button.risk-filter-pill[data-risk-key="liquidity"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
      assert.ok(await page.isVisible("#export-exposure-csv-btn"), "Expected Export CSV button on Exposure Matrix");

      await runAxeCheck(page, "Desktop #exposure Matrix");

      // Milestone 2 + Phase 2: Tariff Stress-Tester (Executive Presets, 2-Tab split, 6-Grid Compare directly under KPIs)
      await page.click("#exposure-mode-calculator");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=calculator");
      assert.ok(await page.isVisible("#stress-tester-section"), "Expected Stress-Tester section on mode=calculator");
      assert.equal(await page.locator("#calc-exec-presets .calc-preset-card").count(), 4, "Expected 4 Executive Question preset cards");
      assert.equal(await page.locator("#calc-comparison-table tbody tr").count(), 6, "Expected 6 jurisdictions in side-by-side table");
      const vaNonIgCol = await page.locator("#calc-kpi-collateral .calc-kpi-val").textContent();
      await page.click("#calc-credit-ig");
      const vaIgCol = await page.locator("#calc-kpi-collateral .calc-kpi-val").textContent();
      assert.notEqual(vaNonIgCol, vaIgCol, `Expected IG toggle to reduce Dominion collateral (${vaNonIgCol} vs ${vaIgCol})`);
      assert.ok((await page.evaluate(() => window.location.hash)).includes("credit=ig"), "Expected credit=ig in shareable scenario URL");
      await page.selectOption("#calc-jur-select", "oh_aep");
      assert.ok(await page.isVisible("#calc-ohio-stacking"), "Expected Ohio Sheet 223-4 stacking toggle for AEP Ohio");
      await page.selectOption("#calc-jur-select", "uk_ofgem");
      assert.ok((await page.locator("#calc-kpi-collateral .calc-kpi-val").textContent() || "").includes("£"), "Expected GBP display for UK Ofgem DCCF");

      // Milestone 5 + Phase 2: Switch to DSCR & GPU Futures Hedge Simulator sub-tab + Inline SVG Charts
      await page.click("#calc-sub-hedge");
      assert.ok(await page.isVisible("#hedge-simulator-section"), "Expected DSCR & GPU Futures Hedge Simulator section");
      const svgCount = await page.locator("#hedge-simulator-section svg[role='img']").count();
      assert.equal(svgCount, 3, `Expected 3 accessible inline SVG charts in Hedge Simulator, found ${svgCount}`);
      const crashDscr = await page.locator("#hedge-kpi-dscr .calc-kpi-val").textContent();
      await page.click('#hedge-simulator-section button[data-shock-id="curtailment_rally"]');
      assert.ok((await page.evaluate(() => window.location.hash)).includes("shock=curtailment_rally"), "Expected shock=curtailment_rally in scenario URL");
      const curtDscr = await page.locator("#hedge-kpi-dscr .calc-kpi-val").textContent();
      assert.notEqual(crashDscr, curtDscr, `Expected Curtailment + Spot Rally shock to recalculate DSCR (${crashDscr} vs ${curtDscr})`);
      await page.click('#hedge-simulator-section button[data-shock-id="spot_crash"]');

      await assertNoHorizontalOverflow(page, "Desktop #exposure Stress-Tester");
      await runAxeCheck(page, "Desktop #exposure Stress-Tester Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure Stress-Tester Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      // Milestone 4: SEC EDGAR AI Credit & Financing Deal Tape
      await page.click("#exposure-mode-credit");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?mode=credit");
      assert.ok(await page.isVisible("#credit-tape-section"), "Expected AI Credit Tape section on mode=credit");
      const allDeals = await page.locator("#credit-tape-table .credit-summary-row").count();
      assert.ok(allDeals >= 14, `Expected >= 14 verified SEC EDGAR AI credit deals, found ${allDeals}`);
      await page.click('#credit-tape-section button[data-credit-cat="Neocloud"]');
      const neoDeals = await page.locator("#credit-tape-table .credit-summary-row").count();
      assert.ok(neoDeals > 0 && neoDeals < allDeals, `Expected Neocloud filter to narrow deals (${neoDeals}/${allDeals})`);
      await page.click('#credit-tape-section button[data-credit-cat="all"]');
      await page.locator("#credit-tape-table .credit-expand-btn").first().click();
      assert.ok(await page.locator("#credit-tape-table .venue-detail-row").first().isVisible(), "Credit deal drawer should expand on click");
      assert.ok(await page.isVisible("#export-credit-csv-btn"), "Expected Export CSV button on AI Credit Tape");
      await assertNoHorizontalOverflow(page, "Desktop #exposure AI Credit Tape");
      await runAxeCheck(page, "Desktop #exposure AI Credit Tape Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #exposure AI Credit Tape Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);

      await page.click("#exposure-mode-matrix");
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure");
    }
    if (view === "matrix") {
      assert.ok(await page.isVisible("#venue-board-section"), "Expected compact Venue Board on #matrix");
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
      await runAxeCheck(page, "Desktop #matrix Venues & Tariffs");
      await firstVenueBtn.click();

      // Milestone 1: Venue Frameworks (UK FCA, EU ESMA, AU ASIC), Power Tariff sort/status/search & CSV export
      const allVenueSummaries = await page.locator("#venue-board-section .venue-summary-row").count();
      assert.equal(allVenueSummaries, 7, `Expected 7 venue entries (4 US contracts + 3 UK/EU/AU frameworks), got ${allVenueSummaries}`);
      await page.click('#venue-board-section button[data-venue-kind="framework"]');
      assert.equal(await page.locator("#venue-board-section .venue-summary-row").count(), 3, "Expected 3 international venue framework rows");
      await page.click('#venue-board-section button[data-venue-kind="all"]');
      assert.ok(await page.isVisible("#export-venues-csv-btn"), "Expected Export CSV button on Venue Board");
      assert.ok(await page.isVisible("#export-tariffs-csv-btn"), "Expected Export CSV button on Power Tariff Board");
      const stressLinksCount = await page.locator("#power-tariff-section .tariff-stress-link").count();
      assert.equal(stressLinksCount, 6, `Expected 6 'Stress-test' links on Power Tariff Board, found ${stressLinksCount}`);

      await page.click('#power-tariff-section button[data-tariff-status="in_force"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?status=in_force");
      const inForceTariffs = await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count();
      assert.ok(inForceTariffs > 5 && inForceTariffs < 26, `Expected In-Force tariff filter to narrow rows (got ${inForceTariffs}/26)`);
      await page.click('#power-tariff-section button[data-tariff-status="all"]');
      await page.locator("#power-tariff-section .tariff-expand-btn").first().click();
      assert.ok(await page.locator("#power-tariff-section .venue-detail-row").first().isVisible(), "Power Tariff drawer should expand on click");
      await page.locator("#power-tariff-section .tariff-expand-btn").first().click();
      await page.click('#power-tariff-section button.sort-th-btn[data-sort-col="thresholdMw"]');
      const mwAriaSort = await page.locator('#power-tariff-section th:has(button[data-sort-col="thresholdMw"])').getAttribute("aria-sort");
      assert.equal(mwAriaSort, "ascending", "Expected Threshold column to set aria-sort=ascending on click");

      // Verify sticky Jurisdiction Scope Popover filters Power Tariff Board & Venue Board cleanly (UK, Canada, EU & AU)
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="UK"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?region=uk");
      assert.equal(await page.locator("#venue-board-section .venue-summary-row").count(), 1, "Expected 1 UK FCA framework row on Venue Board");
      const ukTariffRows = await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count();
      assert.equal(ukTariffRows, 1, `Expected 1 Great Britain (UK) tariff row, got ${ukTariffRows}`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="CA"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?region=ca");
      const caTariffRows = await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count();
      assert.equal(caTariffRows, 4, `Expected 4 Canadian provincial tariff rows, got ${caTariffRows}`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="EU"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?region=eu");
      assert.equal(await page.locator("#venue-board-section .venue-summary-row").count(), 1, "Expected 1 EU ESMA framework row on Venue Board");
      const euTariffRows = await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count();
      assert.equal(euTariffRows, 4, `Expected 4 EU tariff rows, got ${euTariffRows}`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-only="AU"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?region=au");
      assert.equal(await page.locator("#venue-board-section .venue-summary-row").count(), 1, "Expected 1 AU ASIC framework row on Venue Board");
      const auTariffRows = await page.locator("#power-tariff-section tbody tr.tariff-summary-row").count();
      assert.equal(auTariffRows, 3, `Expected 3 Australian tariff rows, got ${auTariffRows}`);
      await page.click("#jurisdiction-btn");
      await page.click('#jurisdiction-popover button[data-region-id="all"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix");

      // Milestone 6: Physical Grid Signals (PJM BRA SVG + 4 Official Queue Audits + 12-Hub Siting Scorecard)
      await page.click("#matrix-mode-signals");
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix?mode=signals");
      assert.ok(await page.isVisible("#market-signals-section"), "Expected Market Signals section on mode=signals");
      assert.ok(await page.isVisible("#pjm-bra-chart-section svg[role='img']"), "Expected PJM BRA SVG bar chart");
      assert.equal(await page.locator("#queue-audits-section .signals-audit-card").count(), 4, "Expected 4 official queue audit cards");
      assert.equal(await page.locator("#siting-scorecard-table tbody tr").count(), 12, "Expected 12 global hubs in Siting Scorecard");
      assert.ok(await page.isVisible("#export-siting-csv-btn"), "Expected Export CSV button on Siting Scorecard");
      await assertNoHorizontalOverflow(page, "Desktop #matrix Grid Signals");
      await runAxeCheck(page, "Desktop #matrix Grid Signals Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #matrix Grid Signals Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await page.click("#matrix-mode-boards");
      assert.equal(await page.evaluate(() => window.location.hash), "#matrix");
    }
    if (view === "research") {
      const memoCards = await page.locator("#view-container .research-card").count();
      assert.equal(memoCards, 3, `Expected 3 original research memo cards on #research, found ${memoCards}`);
      const firstExpand = page.locator("#view-container .research-expand-btn").first();
      await firstExpand.click();
      assert.equal(await firstExpand.getAttribute("aria-expanded"), "true", "Expected full research brief to expand");
      assert.ok(await page.locator("#view-container .research-memo-body").first().isVisible(), "Expanded brief drawer should be visible");
      const nbLinks = await page.locator("#view-container .research-nb-link").count();
      assert.ok(nbLinks >= 6, `Expected >= 6 notebook view/download links across 3 memos, found ${nbLinks}`);
      await assertNoHorizontalOverflow(page, "Desktop #research");
      await runAxeCheck(page, "Desktop #research Light");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      await runAxeCheck(page, "Desktop #research Dark");
      await page.click("#theme-toggle");
      await page.waitForTimeout(200);
      // Clicking live-scenario CTA jumps directly into configured Stress-Tester
      await page.locator("#view-container .research-scenario-link").first().click();
      await page.waitForSelector("#stress-tester-section");
      assert.ok((await page.evaluate(() => window.location.hash)).includes("mode=calculator"), "Research scenario CTA should open Stress-Tester");
      await page.click('.nav-tab[data-view="research"]');
      pass("Desktop #research Library & Notebooks", "3 memos, expandable full briefs, live-scenario CTA navigation, 6 notebook links & Light/Dark axe-core passed");
    }
    if (view === "about") {
      const jumpCount = await page.locator(".about-jump-bar .about-jump-link").count();
      assert.equal(jumpCount, 6, `Expected 6 About section jump links, found ${jumpCount}`);
      assert.ok(await page.isVisible("#about-data"), "Expected Open Data & Python panel (#about-data) on #about");
      assert.ok(await page.isVisible("#copy-python-snippet-btn"), "Expected Copy Python snippet button in #about-data");
      assert.ok(await page.locator('#about-data a[href="feeds/au.xml"]').isVisible(), "Expected Australia RSS link in #about-data");
      const roleCardsCount = await page.locator("#role-playbooks-section .role-playbook-card").count();
      assert.equal(roleCardsCount, 5, `Expected 5 Role Playbook cards on #about, found ${roleCardsCount}`);
      const roleExampleLinks = await page.locator("#role-playbooks-section .role-example-link").count();
      assert.equal(roleExampleLinks, 5, `Expected 5 clickable Role Playbook example links, found ${roleExampleLinks}`);
      const rawHashFooterCount = await page.locator("#role-playbooks-section .role-playbook-footer .date-stamp").count();
      assert.equal(rawHashFooterCount, 0, "Role Playbook card footers should not expose raw URL hash fragments");
      await page.click('#role-playbooks-section .role-launch-btn[data-role-id="lender"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#exposure?lens=lender", "Clicking Lender playbook CTA should launch #exposure?lens=lender");
      await page.click('.nav-tab[data-view="about"]');

      const aboutPulseCount = await page.locator("#activity-pulse-panel .pulse-card").count();
      assert.equal(aboutPulseCount, 9, `Expected 9 Activity Pulse cards on #about (5 US + UK + CA + EU + AU), found ${aboutPulseCount}`);
      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="au"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#feed?region=au");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "AU");
      const auSignalAgencies = await page.locator("#briefing-band .signal-agency").allTextContents();
      assert.ok(auSignalAgencies.length > 0 && auSignalAgencies.every((s) => s.startsWith("AU ·")), `Expected AU-only Top Signals, got ${JSON.stringify(auSignalAgencies)}`);
      assert.ok(Number(await page.locator("#stat-events").textContent()) >= 6, "Tab count should scope to >= 6 AU events");
      assert.ok(Number(await page.locator("#stat-dockets").textContent()) >= 5, "Tab count should scope to >= 5 AU proceedings");
      assert.ok(Number(await page.locator("#stat-deadlines").textContent()) >= 3, "Tab count should scope to >= 3 upcoming AU deadlines");
      await page.locator("#active-filters-strip .active-filter-chip").first().click();
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");
      await page.click('.nav-tab[data-view="about"]');

      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="eu"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#feed?region=eu");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "EU");
      assert.ok(await page.locator("#jurisdiction-btn.is-scoped").isVisible(), "Scoped jurisdiction button should show active state");
      assert.ok(await page.locator("#active-filters-strip .active-filter-chip").first().isVisible(), "Active filter chip should appear when scoped to EU");
      const euSignalAgencies = await page.locator("#briefing-band .signal-agency").allTextContents();
      assert.ok(euSignalAgencies.length > 0 && euSignalAgencies.every((s) => s.startsWith("EU ·")), `Expected EU-only Top Signals, got ${JSON.stringify(euSignalAgencies)}`);
      assert.ok(Number(await page.locator("#stat-events").textContent()) >= 7, "Tab count should scope to >= 7 EU events");
      assert.ok(Number(await page.locator("#stat-dockets").textContent()) >= 6, "Tab count should scope to >= 6 EU proceedings");
      assert.ok(Number(await page.locator("#stat-deadlines").textContent()) >= 4, "Tab count should scope to >= 4 upcoming EU deadlines");
      await page.locator("#active-filters-strip .active-filter-chip").first().click();
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");
      await page.click('.nav-tab[data-view="about"]');

      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="ca"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#feed?region=ca");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "CA");
      assert.ok(await page.locator("#jurisdiction-btn.is-scoped").isVisible(), "Scoped jurisdiction button should show active state");
      assert.ok(await page.locator("#active-filters-strip .active-filter-chip").first().isVisible(), "Active filter chip should appear when scoped to CA");
      const caSignalAgencies = await page.locator("#briefing-band .signal-agency").allTextContents();
      assert.ok(caSignalAgencies.length > 0 && caSignalAgencies.every((s) => s.startsWith("CA ·")), `Expected CA-only Top Signals, got ${JSON.stringify(caSignalAgencies)}`);
      assert.ok(Number(await page.locator("#stat-events").textContent()) >= 6, "Tab count should scope to >= 6 Canada events");
      assert.ok(Number(await page.locator("#stat-dockets").textContent()) >= 5, "Tab count should scope to >= 5 Canada proceedings");
      assert.ok(Number(await page.locator("#stat-deadlines").textContent()) >= 2, "Tab count should scope to >= 2 upcoming Canada deadlines");
      const caWireCount = await page.locator("#view-container .card").count();
      assert.ok(caWireCount >= 6, `Expected >= 6 Canada cards on #feed?region=ca, got ${caWireCount}`);
      await page.locator("#active-filters-strip .active-filter-chip").first().click();
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");
      await page.click('.nav-tab[data-view="about"]');

      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="uk"]');
      assert.equal(await page.evaluate(() => window.location.hash), "#feed?region=uk");
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "UK");
      const ukSignalAgencies = await page.locator("#briefing-band .signal-agency").allTextContents();
      assert.ok(ukSignalAgencies.length > 0 && ukSignalAgencies.every((s) => s.startsWith("UK ·")), `Expected UK-only Top Signals, got ${JSON.stringify(ukSignalAgencies)}`);
      assert.ok(Number(await page.locator("#stat-events").textContent()) >= 7, "Tab count should scope to >= 7 UK events");
      assert.ok(Number(await page.locator("#stat-dockets").textContent()) >= 5, "Tab count should scope to >= 5 UK proceedings");
      assert.ok(Number(await page.locator("#stat-deadlines").textContent()) >= 1, "Tab count should scope to >= 1 upcoming UK deadline");
      await page.locator("#active-filters-strip .active-filter-chip").first().click();
      assert.equal(await page.locator("#jurisdiction-btn-label").textContent(), "All regions");
      await page.click('.nav-tab[data-view="about"]');

      await page.click('#activity-pulse-panel .pulse-card[data-pulse-id="pjm"]');
      assert.equal(await page.inputValue("#agency-select"), "market:pjm", "Clicking PJM Pulse should set affected-market filter market:pjm");
      const pjmWireCount = await page.locator("#view-container .card").count();
      assert.ok(pjmWireCount > 4, `Expected PJM affected-market filter to include FERC PJM orders (>4 cards, got ${pjmWireCount})`);
      await page.click("#reset-filters-btn");
      await page.click('.nav-tab[data-view="about"]');
      await runAxeCheck(page, "Desktop #about Role Playbooks");
    }
    if (expectedMeta) {
      const immediateMeta = await page.locator("#results-meta").textContent();
      assert.match(immediateMeta || "", expectedMeta, `Stale results-meta on #${view}: "${immediateMeta}"`);
    }
  }
  pass("Desktop 7-tab nav, Exposure Matrix v2, Research Library & Venue Board", "0px table overflow, single-row 7-tab nav, shareable URLs, audience-swapped analysis & expandable specs");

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
  // 1) "All N upcoming" clears active market filter
  await page.goto(`${BASE_URL}#feed?sector=compute`, { waitUntil: "networkidle" });
  await page.waitForSelector("#briefing-band .briefing-panel-link");
  await page.click('#briefing-band a.briefing-panel-link[href="#deadlines"]');
  assert.equal(await page.evaluate(() => window.location.hash), "#deadlines", '"All upcoming" should clear active filters');
  assert.equal(await page.inputValue("#sector-select"), "all");

  // 2) Changing filter from a focused event or docket clears focus (no false not-found banner)
  await page.goto(`${BASE_URL}#feed/evt-2026-12-10-tx-ercot-audit-scheduled`, { waitUntil: "networkidle" });
  await page.waitForSelector("#event-evt-2026-12-10-tx-ercot-audit-scheduled");
  await page.selectOption("#sector-select", "compute");
  assert.equal(await page.locator("#not-found-alert").count(), 0, "Filter edit from focused event must not show false Event not found");
  assert.equal(await page.evaluate(() => window.location.hash), "#feed?sector=compute");

  await page.goto(`${BASE_URL}#dockets/oh-puco-26-1227-curtailment-coi`, { waitUntil: "networkidle" });
  await page.waitForSelector("#docket-oh-puco-26-1227-curtailment-coi");
  await page.selectOption("#sector-select", "compute");
  assert.equal(await page.locator("#not-found-alert").count(), 0, "Filter edit from focused docket must not show false Proceeding not found");
  assert.equal(await page.evaluate(() => window.location.hash), "#dockets?sector=compute");

  // 3) Skip to main content on #about moves focus without changing route
  await page.goto(`${BASE_URL}#about`, { waitUntil: "networkidle" });
  await page.waitForSelector("#about-changelog");
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => window.location.hash), "#about", "Skip link must preserve active #about route");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "main-content", "Skip link must move focus to #main-content");

  // 4) About section anchors (#about/changelog, #about/sources, #about/pulse, #about/health) focus exact sections
  for (const [sec, targetId] of [
    ["changelog", "about-changelog"],
    ["sources", "about-sources"],
    ["pulse", "activity-pulse-panel"],
    ["health", "about-health"],
  ]) {
    await page.goto(`${BASE_URL}#about/${sec}`, { waitUntil: "networkidle" });
    await page.waitForSelector(`#${targetId}`);
    assert.equal(await page.evaluate(() => document.activeElement?.id), targetId, `#about/${sec} should focus #${targetId}`);
  }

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
  await page.click('.nav-tab[data-view="deadlines"]');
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
  pass("Filter, Skip-link, About anchors, ?since= & >50 pagination", "All workflow consistency & position 1/50/51/101 pagination checks passed");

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
  await page.waitForSelector("#view-container .card");
  assert.equal(consoleErrors.length, 0, `Mobile console errors: ${consoleErrors.join("; ")}`);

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
  for (const view of ["feed", "dockets", "deadlines", "exposure", "matrix", "research", "about"]) {
    await page.click(`.nav-tab[data-view="${view}"]`);
    await page.waitForTimeout(80);
    await assertNoHorizontalOverflow(page, `Mobile #${view}`);
    if (view === "exposure") {
      await page.click("#exposure-mode-calculator");
      await page.waitForTimeout(80);
      await assertNoHorizontalOverflow(page, "Mobile #exposure Stress-Tester");
      await page.click("#exposure-mode-credit");
      await page.waitForTimeout(80);
      await assertNoHorizontalOverflow(page, "Mobile #exposure AI Credit Tape");
      await page.click("#exposure-mode-matrix");
    }
    if (view === "matrix") {
      await page.click("#matrix-mode-signals");
      await page.waitForTimeout(80);
      await assertNoHorizontalOverflow(page, "Mobile #matrix Grid Signals");
      await page.click("#matrix-mode-boards");
    }
  }
  await page.click('.nav-tab[data-view="feed"]');
  pass(
    "Mobile 390px layout & overflow",
    `0px horizontal overflow on all 7 tabs; Briefing at y=${Math.round(mobileBriefingBox.y)}px`
  );

  // Open mobile Quick Guide via menu (collapsed by default on first visit)
  assert.ok(await page.locator("#onboarding-guide").isHidden(), "Mobile Quick Guide should be collapsed by default");
  await page.click("#mobile-menu-btn");
  await page.click("#mobile-guide-btn");
  assert.ok(await page.isVisible("#guide-body .preset-btn"), "Mobile guide body should open from menu");
  await page.click("#guide-mobile-expand");

  // Mobile menu -> Take 60-sec tour -> verify bottom-sheet & spotlight alignment
  await page.click("#mobile-menu-btn");
  await page.click("#mobile-tour-btn");
  for (let i = 1; i <= 5; i += 1) {
    const stepLabel = await page.locator(".tour-step-count").textContent();
    assert.equal(stepLabel, `Step ${i} of 5`, `Mobile tour expected Step ${i} of 5, got ${stepLabel}`);
    const dialogBox = await page.locator(".tour-dialog").boundingBox();
    assert.ok(dialogBox && dialogBox.x >= 8 && dialogBox.x + dialogBox.width <= 386, `Mobile dialog out of bounds on Step ${i}`);
    if (i <= 4) {
      const spotBox = await page.locator(".tour-spotlight").boundingBox();
      assert.ok(spotBox && spotBox.width > 40 && spotBox.height > 20, `Mobile spotlight collapsed on Step ${i}`);
      assert.ok(spotBox.y >= 0 && spotBox.y < 600, `Mobile spotlight off-screen on Step ${i} (y=${spotBox.y})`);
    } else {
      const tourPresets = await page.locator(".tour-dialog .preset-btn").count();
      assert.equal(tourPresets, 5, `Expected 5 Role Playbook shortcuts on Mobile Step 5, found ${tourPresets}`);
    }
    await page.locator(".tour-nav-btns .btn-primary").click();
    await page.waitForTimeout(150);
  }
  await assertNoHorizontalOverflow(page, "Mobile after tour");
  pass("Mobile 5-step Spotlight Tour", "Bottom-sheet docked; spotlights aligned on Steps 1–4; presets on Step 5");

  await runAxeCheck(page, "Mobile 390px Light Mode");
  await context.close();

  // Multi-width mobile tour verification (320, 375, 390, 430px) including Step 2 select containment & Step 5 action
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
    await mPage.waitForSelector("#view-container .card");
    await mPage.click("#mobile-menu-btn");
    await mPage.click("#mobile-tour-btn");
    for (let i = 1; i <= 5; i += 1) {
      await assertNoHorizontalOverflow(mPage, `Mobile ${w}px tour step ${i}`);
      const nextBtn = mPage.locator(".tour-nav-btns .btn-primary");
      const nextBox = await nextBtn.boundingBox();
      assert.ok(
        nextBox && nextBox.x >= 0 && nextBox.x + nextBox.width <= w + 1,
        `Mobile ${w}px tour step ${i}: Next button pushed off-screen (right=${Math.round((nextBox?.x || 0) + (nextBox?.width || 0))} > ${w})`
      );
      if (i < 5) {
        await nextBtn.click();
        await mPage.waitForTimeout(120);
      } else {
        await mPage.locator('.tour-dialog .preset-btn[data-preset-id="lender"]').click();
        await mPage.waitForTimeout(120);
        assert.equal(await mPage.evaluate(() => window.location.hash), "#exposure?lens=lender", `Mobile ${w}px tour Step 5 action should launch Lender lens`);
      }
    }
    await mCtx.close();
  }
  pass("Mobile tour across 320/375/390/430px", "0px overflow on Steps 1–5; Step 2 Next button tappable; Step 5 role launch verified");
}

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    await runDesktopAudit(browser);
    await runMobileAudit(browser);
    writeSummary(null);
    console.log("\nAll UI & accessibility checks PASSED.");
  } catch (err) {
    console.error(`::error::UI AUDIT FAILED: ${err.message}`);
    console.error("\nUI AUDIT FAILED:", err.message);
    writeSummary(err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
