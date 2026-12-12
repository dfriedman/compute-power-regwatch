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

  // First-visit layout + Quick Guide collapsed by default + single-row nav & filter bar
  assert.ok(await page.isVisible("#launch-banner"), "Automated tracker banner should be visible on first visit");
  assert.ok(await page.locator("#onboarding-guide").isHidden(), "Quick Guide should be collapsed by default on first visit");
  assert.equal(await page.locator("#kpi-grid").count(), 0, "Duplicate KPI strip should be removed");
  assert.equal(await page.locator(".primary-nav .nav-tab").count(), 6, "Expected 6 single-row primary nav tabs");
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

  // Milestone click opens exact proceeding directly (Dec 17 NERC RD27-3 check)
  const nercMilestone = page.locator('#briefing-band .catalyst-milestone[data-docket-id="nerc-rd26-7-computational-loads"]');
  assert.equal(await nercMilestone.count(), 1, "Expected Dec 17 NERC CLO milestone in Catalyst Timeline");
  await nercMilestone.click();
  await page.waitForSelector("#docket-nerc-rd26-7-computational-loads.highlight-target");
  await page.click('.nav-tab[data-view="feed"]');
  await page.waitForSelector("#view-container .card");

  pass(
    "Desktop Briefing band, collapsed guide & direct milestone nav",
    `Nav height=${Math.round(navBox.height)}px; Briefing at y=${Math.round(briefingBox.y)}px (${signalCount} signals, ${milestoneCount} milestones); Dec 17 milestone opened RD27-3 directly`
  );

  // Verify Compact default + per-card expand (including Bridge Analytical Framing box on Bridge card) + Evidence Depth badges + Detailed toggle
  assert.equal(await page.getAttribute("#density-compact-btn", "aria-pressed"), "true", "Compact view should be default");
  assert.ok(await page.locator("#view-container .badge-depth-headline_only").first().isVisible(), "Headline-only secondary card should display Evidence Depth badge");
  assert.ok(await page.locator("#view-container .badge-depth-full_document").first().isVisible(), "Full-document primary card should display Evidence Depth badge");
  assert.ok(await page.locator("#view-container .badge-depth-unrecorded").first().isVisible(), "Earlier untagged cards should display Depth unrecorded badge");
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
  pass("Goal preset & Primary-only filter", "Preset + Primary-only hid Secondary and doc-pending portal cards cleanly");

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

  // All 6 tabs + synchronous results-meta update + Exposure Matrix v2 lenses/URLs + compact Venue Board (0px table overflow)
  for (const [view, expectedMeta] of [
    ["dockets", /tracked proceedings/],
    ["deadlines", /upcoming .* completed\/closed tracked deadlines/],
    ["exposure", null],
    ["matrix", null],
    ["about", null],
    ["feed", /regulatory developments/],
  ]) {
    await page.click(`.nav-tab[data-view="${view}"]`);
    await assertNoHorizontalOverflow(page, `Desktop #${view}`);
    if (view === "dockets") {
      const stepperCount = await page.locator("#view-container .docket-stepper").count();
      const relCount = await page.locator("#view-container .related-docket-link").count();
      assert.ok(stepperCount > 0, "Expected 4-stage visual docket steppers on #dockets");
      assert.ok(relCount > 0, "Expected clickable related/successor docket links on #dockets");
    }
    if (view === "deadlines") {
      const earlyCount = await page.locator("#view-container .countdown-completed-early").count();
      assert.ok(earlyCount >= 1, "Expected completed_early pill for satisfied NERC Dec 31 deadline");
      const timedCutoffs = await page.locator("#view-container .deadline-countdown", { hasText: "5:00 p.m. ET cutoff" }).count();
      assert.ok(timedCutoffs >= 3, `Expected >= 3 timed 5:00 p.m. ET FERC filing cutoffs, found ${timedCutoffs}`);
      const timedMeetings = await page.locator("#view-container .deadline-countdown", { hasText: "10:00 a.m. ET meeting" }).count();
      assert.ok(timedMeetings >= 1, `Expected >= 1 timed 10:00 a.m. ET stakeholder meeting, found ${timedMeetings}`);
      const timedWatches = await page.locator("#view-container .deadline-countdown", { hasText: "Watch after 4:00 p.m. ET" }).count();
      assert.ok(timedWatches >= 1, `Expected >= 1 timed publication watch (PJM BRA), found ${timedWatches}`);
    }
    if (view === "exposure") {
      assert.ok(await page.isVisible("#exposure-matrix-section"), "Expected standalone Exposure Matrix on #exposure");
      assert.ok(await page.isVisible(".risk-taxonomy-strip"), "Expected Post-Hedge Risk Taxonomy Key on #exposure");
      const allRows = await page.locator("#exposure-matrix-section tbody tr").count();
      assert.equal(allRows, 8, `Expected 8 Exposure Matrix rows under All Exposures, found ${allRows}`);
      const expTableOverflow = await page.evaluate(() => {
        const wrap = document.querySelector("#exposure-matrix-section .table-wrap");
        const tbl = document.querySelector("#exposure-matrix-section .exposure-table");
        return tbl && wrap ? tbl.scrollWidth - wrap.clientWidth : 999;
      });
      assert.ok(expTableOverflow <= 2, `Exposure table overflowed wrapper by ${expTableOverflow}px on desktop`);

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
      assert.equal(await page.locator("#exposure-matrix-section tbody tr").count(), 8, "Expected All Exposures to restore 8 rows");
      await runAxeCheck(page, "Desktop #exposure Matrix");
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
    }
    if (view === "about") {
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
      assert.equal(aboutPulseCount, 5, `Expected 5 Activity Pulse bars on #about, found ${aboutPulseCount}`);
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
  pass("Desktop 6-tab nav, Exposure Matrix v2 & compact Venue Board", "0px table overflow, shareable #exposure?lens= URLs, audience-swapped analysis & expandable venue specs");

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

  // Zero horizontal overflow across all 6 tabs on 390x844
  for (const view of ["feed", "dockets", "deadlines", "exposure", "matrix", "about"]) {
    await page.click(`.nav-tab[data-view="${view}"]`);
    await page.waitForTimeout(80);
    await assertNoHorizontalOverflow(page, `Mobile #${view}`);
  }
  await page.click('.nav-tab[data-view="feed"]');
  pass(
    "Mobile 390px layout & overflow",
    `0px horizontal overflow on all 6 tabs; Briefing at y=${Math.round(mobileBriefingBox.y)}px`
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
