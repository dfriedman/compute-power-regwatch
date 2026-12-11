#!/usr/bin/env node
/**
 * Automated UI, Responsive Layout, Tour, and WCAG 2.1 AA Accessibility Audit.
 * Designed to run in GitHub Actions with Playwright + @axe-core/playwright
 * installed outside the repo (NODE_PATH=/tmp/ui-audit/node_modules).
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
      .map((v) => `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`)
      .join("\n  ");
    throw new Error(`${contextLabel}: axe-core found ${severe.length} serious/critical violation(s):\n  ${formatted}`);
  }
  pass(`axe-core (${contextLabel})`, `0 serious/critical violations (${results.violations.length} minor/moderate)`);
}

async function runDesktopAudit(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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

  // First-visit onboarding & banner checks
  assert.ok(await page.isVisible("#launch-banner"), "Automated tracker banner should be visible on first visit");
  assert.ok(await page.isVisible("#onboarding-guide"), "Quick Guide should be visible on first visit");
  const kpiCount = await page.locator("#kpi-grid .kpi-card").count();
  assert.equal(kpiCount, 4, `Expected 4 simplified KPI cards, found ${kpiCount}`);
  pass("First-visit desktop layout", "4 KPI tiles, Automated tracker banner, and Quick Guide visible");

  // Goal preset flow
  await page.click('.preset-btn[data-preset-id="compute-futures"]');
  await page.waitForTimeout(100);
  const hashAfterPreset = await page.evaluate(() => window.location.hash);
  assert.ok(hashAfterPreset.includes("sector=compute"), `Expected sector=compute in hash, got ${hashAfterPreset}`);
  const metaTextCompute = await page.locator("#results-meta").textContent();
  assert.match(metaTextCompute || "", /Showing \d+ of \d+ regulatory developments/);
  await page.click("#reset-filters-btn");
  pass("Goal preset & reset flow", `${hashAfterPreset} -> Reset`);

  // 6-step Spotlight Tour
  await page.click("#guide-start-tour-btn");
  for (let i = 1; i <= 6; i += 1) {
    const stepLabel = await page.locator(".tour-step-count").textContent();
    assert.equal(stepLabel, `Step ${i} of 6`, `Expected Step ${i} of 6, got ${stepLabel}`);
    if (i >= 2) {
      const box = await page.locator(".tour-spotlight").boundingBox();
      assert.ok(box && box.width > 40 && box.height > 20, `Desktop tour Step ${i}: spotlight missing or collapsed`);
    }
    const nextBtn = page.locator(".tour-nav-btns .btn-primary");
    await nextBtn.click();
    await page.waitForTimeout(120);
  }
  assert.ok(await page.locator(".tour-dialog").isHidden(), "Tour dialog should close after clicking Done");
  pass("Desktop 6-step Spotlight Tour", "All 6 steps spotlighted cleanly and closed");

  // All 5 tabs + synchronous results-meta update (no stale count flash)
  for (const [view, expectedMeta] of [
    ["dockets", /tracked proceedings/],
    ["deadlines", /tracked deadlines/],
    ["matrix", null],
    ["about", null],
    ["feed", /regulatory developments/],
  ]) {
    await page.click(`.nav-tab[data-view="${view}"]`);
    await assertNoHorizontalOverflow(page, `Desktop #${view}`);
    if (expectedMeta) {
      const immediateMeta = await page.locator("#results-meta").textContent();
      assert.match(immediateMeta || "", expectedMeta, `Stale results-meta on #${view}: "${immediateMeta}"`);
    }
  }
  pass("Desktop 5-tab navigation", "Zero overflow & synchronous counts across all views");

  // Light Mode & Dark Mode axe-core accessibility audits
  await runAxeCheck(page, "Desktop Light Mode");
  await page.click("#theme-toggle");
  assert.equal(await page.getAttribute("html", "data-theme"), "dark");
  await runAxeCheck(page, "Desktop Dark Mode");
  await page.click("#theme-toggle");

  await context.close();
}

async function runMobileAudit(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.waitForSelector("#view-container .card");
  assert.equal(consoleErrors.length, 0, `Mobile console errors: ${consoleErrors.join("; ")}`);

  // Single-line "Get updates" button check
  const updatesBox = await page.locator("#updates-btn").boundingBox();
  assert.ok(updatesBox && updatesBox.height <= 42, `Mobile "Get updates" wrapped vertically (height=${updatesBox?.height})`);

  // Zero horizontal overflow across all 5 tabs on 390x844
  for (const view of ["feed", "dockets", "deadlines", "matrix", "about"]) {
    await page.click(`.nav-tab[data-view="${view}"]`);
    await page.waitForTimeout(80);
    await assertNoHorizontalOverflow(page, `Mobile #${view}`);
  }
  await page.click('.nav-tab[data-view="feed"]');
  pass("Mobile 390px layout & overflow", "0px horizontal overflow across all 5 tabs; single-line header CTA");

  // Mobile menu -> Take 60-sec tour -> verify bottom-sheet & spotlight alignment
  await page.click("#mobile-menu-btn");
  await page.click("#mobile-tour-btn");
  for (let i = 1; i <= 6; i += 1) {
    const stepLabel = await page.locator(".tour-step-count").textContent();
    assert.equal(stepLabel, `Step ${i} of 6`, `Mobile tour expected Step ${i} of 6, got ${stepLabel}`);
    const dialogBox = await page.locator(".tour-dialog").boundingBox();
    assert.ok(dialogBox && dialogBox.x >= 8 && dialogBox.x + dialogBox.width <= 386, `Mobile dialog out of bounds on Step ${i}`);
    if (i >= 2) {
      const spotBox = await page.locator(".tour-spotlight").boundingBox();
      assert.ok(spotBox && spotBox.width > 40 && spotBox.height > 20, `Mobile spotlight collapsed on Step ${i}`);
      assert.ok(spotBox.y >= 0 && spotBox.y < 600, `Mobile spotlight off-screen on Step ${i} (y=${spotBox.y})`);
    }
    await page.locator(".tour-nav-btns .btn-primary").click();
    await page.waitForTimeout(150);
  }
  await assertNoHorizontalOverflow(page, "Mobile after tour");
  pass("Mobile 6-step Spotlight Tour", "Bottom-sheet docked and spotlights on-screen across Steps 1–6");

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
    console.error("\nUI AUDIT FAILED:", err.message);
    writeSummary(err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
