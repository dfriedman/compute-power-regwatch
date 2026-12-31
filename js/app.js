/**
 * Compute & Power RegWatch — Main client application.
 * Reads run health from data/status.json, full agency names from data/agencies.json,
 * supports #feed/<id> & #dockets/<id> deep links, Launch Edition banner,
 * NEW-flood suppression, CSV export (events + deadlines), and accessible focus return.
 */

import { filterDeadlines, filterDockets, filterEvents, matchesMarket, matchesRegion, matchesSearch } from "./filters.js?v=20261231e";
import { classifyCreditDealMatch, dedupeRecordsById } from "./issuers.js?v=20261231e";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261231e";
import { downloadMultiDeadlineIcs } from "./ics.js?v=20261231e";
import {
  clearWatchlist,
  countWatchlist,
  decodeWatchlistParam,
  encodeWatchlistParam,
  loadWatchlist,
  matchesWatchlistDeadline,
  matchesWatchlistDocket,
  matchesWatchlistEvent,
  mergeWatchlists,
  saveWatchlist,
  toggleWatchItem,
} from "./watchlist.js?v=20261231e";
import {
  renderAboutView,
  renderDeadlinesView,
  renderDocketsView,
  renderExposureView,
  renderFeedView,
  renderLoadError,
  renderMatrixView,
  renderOpenDataView,
  renderSkeletons,
} from "./render.js?v=20261231e";
import { FACILITY_PROFILES as GPU_SPV_PROFILES } from "./gpu_spv_model.js?v=20261231e";
import {
  DEFAULT_INSURER_RBC_INPUTS,
  INSURER_SCOPES as RBC_INSURER_SCOPES,
} from "./insurer_rbc_model.js?v=20261231e";
import { getPublicResearchMemos, getPublicResearchNotes, getPublicResearchReports, renderMondayBriefsView, renderResearchView } from "./research_ui.js?v=20261231e";
import { renderOverviewView } from "./overview_ui.js?v=20261231e";
import { getEnabledIssuerDossiers, renderIssuerDossierView } from "./issuer_page_ui.js?v=20261231e";
import { initGlobalSearch } from "./global_search.js?v=20261231e";
import { renderBriefingBand } from "./briefing.js?v=20261231e";
import { initOnboarding } from "./tour.js?v=20261231e";
import { initGlossary } from "./glossary.js?v=20261231e";

const REGION_NAMES = {
  US: "United States",
  UK: "United Kingdom",
  CA: "Canada",
  EU: "European Union",
  AU: "Australia",
  APAC: "Asia-Pacific (SG/MY/JP)",
};

const state = {
  view: "overview",
  marketContext: "power",
  density: "compact",
  deadlinesLayout: "list",
  exposureLens: "all",
  exposureMode: "stress",
  exposureOrigin: "lab",
  exposureStatus: "all",
  exposureRisk: "",
  fromDocketId: null,
  calcSub: "tariff",
  calcOrigin: "models",
  calcParams: {},
  shellParams: {},
  gpuSpvParams: {},
  insurerRbcParams: {},
  stressParams: {},
  bdcParams: {},
  creditParams: {},
  insurerParams: {},
  compsParams: {},
  issuerGroupId: "coreweave",
  issuerParams: {},
  matrixMode: "tariffs",
  matrixStatus: "all",
  researchSub: "memos",
  researchMarket: "all",
  researchQuery: "",
  regionOverrideAll: false,
  aboutTab: "roles",
  focusDocketId: null,
  focusEventId: null,
  focusAboutSection: null,
  page: 1,
  lastVisitIso: null,
  showNewMarks: false,
  sharedWatchlist: null,
  filters: {
    query: "",
    regions: [],
    sector: "hub",
    directOnly: false,
    watchlistOnly: false,
    agency: "all",
    impact: "all",
    days: "all",
    onlyNew: false,
    sinceIso: null,
    primaryOnly: false,
  },
  loaded: {
    booted: false,
    dockets: false,
    events: false,
    deadlines: false,
    matrix: false,
    stressRadar: false,
    bdcPrivateCredit: false,
    creditDeals: false,
    insurerScheduleD: false,
    dcLoansComps: false,
    entityRelationships: false,
    research: false,
    briefs: false,
  },
  errors: {},
  data: {
    schema: null,
    agenciesById: new Map(),
    dockets: [],
    docketsById: new Map(),
    events: [],
    deadlines: [],
    matrix: {},
    creditDeals: { deals: [] },
    bdcPrivateCredit: { positions: [], funds: [], trancheSummary: [] },
    insurerScheduleD: { positions: [], insurers: [], naicBreakdown: [], bucketBreakdown: [], migrationWatch: [] },
    dcLoansComps: { issuers: [], bridges2026: [] },
    entityRelationships: null,
    stressRadar: null,
    marketSignals: {},
    research: { memos: [] },
    meta: {},
    status: {},
    sources: {},
    sourceCatalog: null,
    rawEvents: [],
    rawDeadlines: [],
    changelog: [],
  },
};

let metaAnnounceTimer = null;
let searchDebounceTimer = null;
let activePopoverTrigger = null;
let onboardingController = null;
let glossaryController = null;

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // ignore storage errors
  }
}

const ABOUT_SECTION_IDS = {
  "how-its-built": "about-how-its-built",
  roles: "role-playbooks-section",
  sources: "about-sources",
  directory: "about-directory",
  data: "about-data",
  pulse: "activity-pulse-panel",
  health: "about-health",
  changelog: "about-changelog",
};

function getAvailableRegions() {
  const fromSchema = state.data.schema && Array.isArray(state.data.schema.regions) ? state.data.schema.regions : null;
  return fromSchema && fromSchema.length ? fromSchema.map((r) => String(r).toUpperCase()) : ["US", "UK", "CA", "EU", "AU", "APAC"];
}

function loadSavedMarket() {
  const saved = String(safeStorageGet("cprw-market") || "").toLowerCase();
  return saved === "compute" || saved === "power" ? saved : "power";
}

function saveSelectedMarket(mkt) {
  if (mkt === "compute" || mkt === "power") {
    safeStorageSet("cprw-market", mkt);
  }
}

function defaultFilters(preserveRegions = false) {
  return {
    query: "",
    regions: preserveRegions ? [...(state.filters.regions || [])] : [],
    sector: "hub",
    directOnly: false,
    watchlistOnly: false,
    agency: "all",
    impact: "all",
    days: "all",
    onlyNew: false,
    sinceIso: null,
    primaryOnly: false,
  };
}

function parseRegionsParam(raw) {
  const avail = getAvailableRegions();
  const availSet = new Set(avail);
  const parts = String(raw || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s && s !== "ALL" && availSet.has(s));
  const unique = Array.from(new Set(parts));
  if (!unique.length || unique.length >= avail.length) return [];
  return unique;
}

function loadSavedRegions() {
  const saved = safeStorageGet("cprw-regions");
  return saved ? parseRegionsParam(saved) : [];
}

function saveSelectedRegions(regions) {
  if (!regions || !regions.length) {
    try {
      localStorage.removeItem("cprw-regions");
    } catch {
      // ignore storage errors
    }
  } else {
    safeStorageSet("cprw-regions", regions.join(","));
  }
}

function regionsQueryValue() {
  return state.filters.regions && state.filters.regions.length
    ? state.filters.regions.map((r) => r.toLowerCase()).join(",")
    : "";
}

function clearFocusRecord() {
  state.focusDocketId = null;
  state.focusEventId = null;
  state.focusAboutSection = null;
}

function getEffectiveSinceIso() {
  return state.filters.sinceIso || state.lastVisitIso || null;
}

function getActiveFilters() {
  const sec = state.filters.sector || "hub";
  return {
    ...state.filters,
    market: sec === "all" ? "all" : state.marketContext,
    marketScopeOverride: sec === "all" ? "all" : null,
    sector: sec === "bridge" ? "bridge" : "all",
    directOnly: Boolean(state.filters.directOnly),
    lastVisitIso: getEffectiveSinceIso(),
  };
}

function getHubScopedBaseRecords() {
  const activeRegions = state.filters.regions || [];
  const sec = state.filters.sector || "hub";
  const mkt = sec === "all" ? "all" : state.marketContext;
  const opts = {
    includeBridge: !state.filters.directOnly,
    bridgeOnly: sec === "bridge",
    docketsById: state.data.docketsById,
  };
  return {
    events: state.data.events.filter((e) => matchesRegion(e, activeRegions) && matchesMarket(e, mkt, opts)),
    dockets: state.data.dockets.filter((d) => matchesRegion(d, activeRegions) && matchesMarket(d, mkt, opts)),
    deadlines: state.data.deadlines.filter((dl) => matchesRegion(dl, activeRegions) && matchesMarket(dl, mkt, opts)),
  };
}

function getActiveWatchlist() {
  return state.sharedWatchlist || loadWatchlist();
}

function getFilteredRecords() {
  const wl = getActiveWatchlist();
  const wlActive = Boolean((state.filters.watchlistOnly || state.sharedWatchlist) && countWatchlist(wl) > 0);
  const active = wlActive ? { ...getActiveFilters(), market: "all", marketScopeOverride: "all" } : getActiveFilters();
  let evs = filterEvents(state.data.events, state.data.docketsById, active, state.data.schema);
  let dks = filterDockets(state.data.dockets, active, state.data.schema);
  let dls = filterDeadlines(state.data.deadlines, active, state.data.schema, state.data.docketsById);
  if (wlActive) {
    evs = evs.filter((e) => matchesWatchlistEvent(e, state.data.docketsById, wl));
    dks = dks.filter((d) => matchesWatchlistDocket(d, wl));
    dls = dls.filter((dl) => matchesWatchlistDeadline(dl, state.data.docketsById, wl));
  }
  return { events: evs, dockets: dks, deadlines: dls };
}

function loadPreferredStartView() {
  const saved = safeStorageGet("cprw-start-view");
  return saved === "power" || saved === "stress" ? saved : "overview";
}

function savePreferredStartView(pref) {
  const clean = pref === "power" || pref === "stress" ? pref : "overview";
  safeStorageSet("cprw-start-view", clean);
}

let globalSearchController = null;

function parseHash() {
  const rawHash = String(window.location.hash || "").trim();
  const raw = rawHash.replace(/^#/, "");
  if (raw === "main-content") return;

  // Bare URL (no hash): honor local preferred start view if set, defaulting to Overview
  if (!raw) {
    const startPref = loadPreferredStartView();
    state.focusDocketId = null;
    state.focusEventId = null;
    state.focusAboutSection = null;
    state.fromDocketId = null;
    state.regionOverrideAll = false;
    state.filters.regions = loadSavedRegions();
    if (startPref === "power") {
      state.view = "feed";
      state.marketContext = "power";
      state.filters = defaultFilters(true);
      syncFilterInputsFromState();
      return;
    }
    if (startPref === "stress") {
      state.view = "exposure";
      state.exposureMode = "stress";
      state.stressParams = {};
      return;
    }
    state.view = "overview";
    return;
  }

  const [pathPart, queryPart] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean);
  const view = segments[0] || "overview";
  const validViews = new Set(["overview", "feed", "dockets", "deadlines", "exposure", "issuer", "matrix", "research", "about"]);
  state.view = validViews.has(view) ? view : "overview";
  state.focusDocketId = state.view === "dockets" && segments[1] ? decodeURIComponent(segments[1]) : null;
  state.focusEventId = state.view === "feed" && segments[1] ? decodeURIComponent(segments[1]) : null;
  state.fromDocketId = null;
  if (state.view === "overview") {
    state.focusAboutSection = null;
    state.regionOverrideAll = false;
    state.filters.regions = loadSavedRegions();
    return;
  }
  if (state.view === "issuer") {
    const iParams = new URLSearchParams(queryPart || "");
    const nextGroupId = segments[1] ? decodeURIComponent(segments[1]).trim().toLowerCase() : "coreweave";
    state.issuerGroupId = nextGroupId;
    state.issuerParams = {
      tab: (iParams.get("tab") || "").trim().toLowerCase(),
      entity: (iParams.get("entity") || "").trim(),
      instrument: (iParams.get("instrument") || "").trim(),
      deal: (iParams.get("deal") || "").trim(),
      tranche: (iParams.get("tranche") || "").trim(),
      cohort: (iParams.get("cohort") || "").trim(),
      pos: (iParams.get("pos") || "").trim(),
    };
    state.focusAboutSection = null;
    return;
  }
  const aboutSec = state.view === "about" && segments[1] ? decodeURIComponent(segments[1]).toLowerCase() : null;
  if (state.view === "about" && aboutSec === "data") {
    // Legacy alias: #about/data now lives under Research & Data -> Open Data & Python API
    state.view = "research";
    state.researchSub = "data";
    state.focusAboutSection = null;
  } else if (state.view === "about") {
    state.focusAboutSection = aboutSec && ABOUT_SECTION_IDS[aboutSec] ? aboutSec : null;
    if (aboutSec === "how-its-built") state.aboutTab = "how-its-built";
    else if (aboutSec === "pulse" || aboutSec === "health") state.aboutTab = "health";
    else if (aboutSec === "sources") state.aboutTab = "sources";
    else if (aboutSec === "directory") state.aboutTab = "directory";
    else if (aboutSec === "changelog") state.aboutTab = "changelog";
    else if (aboutSec === "roles") state.aboutTab = "roles";
    else state.aboutTab = "how-its-built";
  } else {
    state.focusAboutSection = null;
  }

  const params = new URLSearchParams(queryPart || "");
  const hasExplicitRegion = params.has("region");
  const rawRegionParam = (params.get("region") || "").trim().toLowerCase();
  const isExplicitAllRegions = hasExplicitRegion && rawRegionParam === "all";
  const parsedRegions = hasExplicitRegion ? parseRegionsParam(params.get("region")) : null;
  const rawMarketParam = (params.get("market") || "").toLowerCase();
  const rawSectorParam = (params.get("sector") || "").toLowerCase();

  if (isExplicitAllRegions) {
    state.filters.regions = [];
    state.regionOverrideAll = true;
  } else if (hasExplicitRegion) {
    state.filters.regions = parsedRegions;
    state.regionOverrideAll = false;
  } else {
    state.filters.regions = loadSavedRegions();
    state.regionOverrideAll = false;
  }

  if (rawMarketParam === "compute" || rawMarketParam === "power") {
    state.marketContext = rawMarketParam;
  } else if (rawSectorParam === "compute" || rawSectorParam === "power") {
    state.marketContext = rawSectorParam;
  }

  if (state.view === "exposure") {
    const rawMode = (params.get("mode") || "matrix").toLowerCase();
    state.exposureMode = ["matrix", "calculator", "credit", "stress", "bdc", "insurers", "comps", "shell_model", "gpu_spv", "insurer_rbc"].includes(rawMode) ? rawMode : "matrix";
    if (state.exposureMode === "insurer_rbc") {
      const rp = {};
      const parseNum = (k) => {
        const raw = params.get(k);
        if (raw === null || raw === "") return undefined;
        const n = Number(raw);
        return Number.isFinite(n) ? n : undefined;
      };
      if (params.get("ins") && RBC_INSURER_SCOPES.includes(params.get("ins"))) rp.insurerScope = params.get("ins");
      if (params.get("scope")) rp.shockScope = params.get("scope");
      if (params.get("amort")) rp.postArdAmortMode = params.get("amort");
      if (params.get("tax")) rp.taxBasis = params.get("tax");
      const rbcNumFields = [
        ["notches", "migrationNotches"],
        ["plr", "plrExtraNotches"],
        ["bps", "spreadWideningBps"],
        ["ext", "extensionSharePct"],
        ["ard", "illustrativeArdYears"],
        ["bsf", "bsfMultiplier"],
        ["rbc", "targetRbcPct"],
        ["cess", "reinsuranceCessionPct"],
      ];
      for (const [qKey, fKey] of rbcNumFields) {
        const v = parseNum(qKey);
        if (v !== undefined) rp[fKey] = v;
      }
      if (params.get("q3") === "0") rp.applyObservedQ3Migrations = false;
      else if (params.get("q3") === "1") rp.applyObservedQ3Migrations = true;
      const rawTab = params.get("tab");
      if (rawTab === "overview" || rawTab === "matrix" || rawTab === "ledger") {
        rp.activeTab = rawTab;
      }
      state.insurerRbcParams = rp;
    } else if (state.exposureMode === "gpu_spv") {
      const gp = {};
      const parseNum = (k) => {
        const raw = params.get(k);
        if (raw === null || raw === "") return undefined;
        const n = Number(raw);
        return Number.isFinite(n) ? n : undefined;
      };
      if (params.get("fac") && GPU_SPV_PROFILES[params.get("fac")]) gp.facilityId = params.get("fac");
      const numFields = [
        ["sofr", "sofrPct"],
        ["ltc", "ltcPct"],
        ["bal", "balloonPct"],
        ["amortq", "amortQuarters"],
        ["anchor", "anchorContractQuarters"],
        ["delay", "energizationDelayQuarters"],
        ["prepay", "prepaymentPctCapex"],
        ["dsra", "dsraQuarters"],
        ["rate", "contractedRatePerGpuHr"],
        ["haircut", "tailRateHaircutPct"],
        ["autil", "anchorUtilPct"],
        ["tutil", "tailUtilPct"],
        ["margin", "ebitdaMarginPct"],
        ["gpucost", "allInCostPerGpuUsd"],
        ["life", "siliconEconomicLifeYrs"],
        ["resale", "secondaryMarketHaircutPct"],
      ];
      for (const [qKey, fKey] of numFields) {
        const v = parseNum(qKey);
        if (v !== undefined) gp[fKey] = v;
      }
      if (params.get("prof")) gp.amortProfile = params.get("prof");
      if (params.get("sweep") === "0") gp.enableCashSweep = false;
      else if (params.get("sweep") === "1") gp.enableCashSweep = true;
      if (params.get("fliq") === "0") gp.useFiledLiquidityReserve = false;
      else if (params.get("fliq") === "1") gp.useFiledLiquidityReserve = true;
      if (params.get("iterm") === "0") gp.irenTrancheTerminated = false;
      else if (params.get("iterm") === "1") gp.irenTrancheTerminated = true;
      const rawTab = params.get("tab");
      if (rawTab === "overview" || rawTab === "matrix" || rawTab === "ledger") {
        gp.activeTab = rawTab;
      }
      state.gpuSpvParams = gp;
    } else if (state.exposureMode === "shell_model") {
      const sp = {};
      if (params.get("issuer")) sp.ticker = params.get("issuer").toUpperCase();
      if (params.get("jur")) sp.jurisdiction = params.get("jur");
      if (params.get("mw")) sp.criticalItMw = Number(params.get("mw"));
      if (params.get("pue")) sp.pue = Number(params.get("pue"));
      if (params.get("basis")) sp.headroomBasis = params.get("basis");
      if (params.get("credit")) sp.creditProfile = params.get("credit");
      if (params.get("mac") === "1") sp.macDowngrade = true;
      if (params.get("tier")) sp.takeoutTier = params.get("tier");
      if (params.get("escrow")) sp.escrowHoldPct = Number(params.get("escrow"));
      if (params.get("capex")) sp.capexPerItMwM = Number(params.get("capex"));
      if (params.get("ltc")) sp.projectLtcPct = Number(params.get("ltc"));
      if (params.get("amort")) sp.spvAnnualAmortPct = Number(params.get("amort"));
      if (params.get("rent")) sp.leaseRentKwMo = Number(params.get("rent"));
      state.fromDocketId = params.get("fromDocket") || null;
      state.shellParams = sp;
    } else if (state.exposureMode === "calculator") {
      const cp = {};
      if (params.get("jur")) cp.jurisdiction = params.get("jur");
      if (params.get("mw")) cp.mw = Number(params.get("mw"));
      if (params.get("credit")) cp.creditProfile = params.get("credit");
      if (params.get("gpu")) cp.gpuProfile = params.get("gpu");
      if (params.get("rate")) cp.powerRateMwh = Number(params.get("rate"));
      if (params.get("pf")) cp.powerFactor = Number(params.get("pf"));
      if (params.get("upg")) cp.ercotUpgradesM = Number(params.get("upg"));
      if (params.get("ciac")) cp.ercotCiacM = Number(params.get("ciac"));
      if (params.get("sites")) cp.ohioAffiliatedSites = Number(params.get("sites"));
      if (params.get("dccf")) cp.ukDccfRatePct = Number(params.get("dccf"));
      if (params.get("shock")) cp.shockPreset = params.get("shock");
      if (params.get("ltv")) cp.debtLtvPct = Number(params.get("ltv"));
      if (params.get("hr")) cp.hedgeRatioPct = Number(params.get("hr"));
      if (params.get("spot")) cp.spotGpuHr = Number(params.get("spot"));
      if (params.get("drate")) cp.debtRatePct = Number(params.get("drate"));
      state.fromDocketId = params.get("fromDocket") || null;
      const rawSub = (params.get("sub") || "").toLowerCase();
      state.calcSub =
        rawSub === "hedge" || cp.shockPreset || cp.hedgeRatioPct !== undefined || cp.debtLtvPct !== undefined
          ? "hedge"
          : "tariff";
      const rawFrom = (params.get("from") || "").toLowerCase();
      if (state.calcSub === "hedge") {
        if (rawFrom === "models") {
          state.calcOrigin = "models";
        } else if (rawMarketParam === "compute" || rawFrom === "compute") {
          state.calcOrigin = "compute";
          state.marketContext = "compute";
        } else {
          state.calcOrigin = "models";
        }
      } else {
        state.calcOrigin = "models";
      }
      cp.sub = state.calcSub;
      state.calcParams = cp;
    } else if (state.exposureMode === "stress") {
      state.stressParams = {
        bucket: params.get("bucket") || params.get("category") || "",
        sev: params.get("sev") || "",
        q: params.get("q") || "",
        sig: params.get("sig") || "",
        rule: params.get("rule") || "",
        year: params.get("year") || "",
        ver: params.get("ver") || "",
        cutoff: params.get("cutoff") || "",
        snap: params.get("snap") || "",
      };
    } else if (state.exposureMode === "bdc") {
      state.bdcParams = {
        view: params.get("view") || "",
        borrower: params.get("borrower") || "",
        tranche: params.get("tranche") || "",
        period: params.get("period") || "",
        ids: params.get("ids") || "",
        focus: params.get("focus") || "",
        rule: params.get("rule") || "",
        scope: params.get("scope") || "",
        ver: params.get("ver") || "",
        snap: params.get("snap") || "",
        q: params.get("q") || "",
        sort: params.get("sort") || "",
        dir: params.get("dir") || "",
      };
    } else if (state.exposureMode === "credit") {
      state.creditParams = {
        cat: params.get("cat") || "",
        col: params.get("col") || "",
        deal: params.get("deal") || "",
        ids: params.get("ids") || "",
        subject: params.get("subject") || "",
        rule: params.get("rule") || "",
        ver: params.get("ver") || "",
        cutoff: params.get("cutoff") || "",
        snap: params.get("snap") || "",
        q: params.get("q") || "",
        sort: params.get("sort") || "",
        dir: params.get("dir") || "",
      };
    } else if (state.exposureMode === "insurers") {
      state.insurerParams = {
        sub: params.get("sub") || "",
        insurer: params.get("insurer") || "",
        bucket: params.get("bucket") || "",
        naic: params.get("naic") || "",
        wall: params.get("wall") || "",
        cusips: params.get("cusips") || "",
        focus: params.get("focus") || "",
        q: params.get("q") || "",
        sort: params.get("sort") || "",
        dir: params.get("dir") || "",
      };
    } else if (state.exposureMode === "comps") {
      state.compsParams = {
        tab: params.get("tab") || "",
        cohort: params.get("cohort") || "",
        issuer: params.get("issuer") || "",
        issuers: params.get("issuers") || "",
        facility: params.get("facility") || "",
        q: params.get("q") || "",
        sort: params.get("sort") || "",
        dir: params.get("dir") || "",
      };
    } else {
      const rawLens = (params.get("lens") || "all").toLowerCase();
      state.exposureLens = ["all", "lender", "neocloud", "derivatives"].includes(rawLens) ? rawLens : "all";
      const rawSt = (params.get("status") || "all").toLowerCase();
      state.exposureStatus = ["all", "in_force", "pending"].includes(rawSt) ? rawSt : "all";
      state.exposureRisk = (params.get("risk") || "").toLowerCase().trim();
      const rawExpFrom = (params.get("from") || "").toLowerCase();
      state.exposureOrigin = rawExpFrom === "power" || rawExpFrom === "compute" ? rawExpFrom : "lab";
    }
    if (hasExplicitRegion) state.filters.regions = parsedRegions;
    return;
  }

  if (state.view === "matrix") {
    const rawMMode = (params.get("mode") || "").toLowerCase();
    const rawMSub = (params.get("sub") || "").toLowerCase();
    if (rawMMode === "signals" || rawMSub === "signals") {
      state.matrixMode = "signals";
      state.marketContext = "power";
    } else if (rawMSub === "venues" || rawMMode === "venues") {
      state.matrixMode = "venues";
      state.marketContext = "compute";
    } else {
      state.matrixMode = "tariffs";
      state.marketContext = "power";
    }
    const rawMSt = (params.get("status") || "all").toLowerCase();
    state.matrixStatus = ["all", "in_force", "pending"].includes(rawMSt) ? rawMSt : "all";
    if (hasExplicitRegion) state.filters.regions = parsedRegions;
    return;
  }

  if (state.view === "research") {
    const rawRSub = (params.get("sub") || "").toLowerCase();
    if (rawRSub === "data") state.researchSub = "data";
    else if (rawRSub === "briefs") state.researchSub = "briefs";
    else if (rawRSub === "notes") state.researchSub = "notes";
    else if (aboutSec !== "data") state.researchSub = "memos";
    state.researchQuery = (params.get("q") || "").trim();
    if (["all", "power", "compute", "compute_direct"].includes(rawMarketParam)) {
      state.researchMarket = rawMarketParam;
    } else {
      state.researchMarket = "all";
    }
    return;
  }

  if (state.view === "deadlines") {
    const rawLayout = (params.get("layout") || "list").toLowerCase();
    state.deadlinesLayout = rawLayout === "timeline" ? "timeline" : "list";
  }

  if (state.focusDocketId || state.focusEventId) {
    // Route directly to the focused record's market hub so shared deep links never 404
    if (state.focusEventId) {
      const targetEv = state.data.events.find((e) => e.id === state.focusEventId);
      if (targetEv && (targetEv.sector === "compute" || targetEv.sector === "power")) {
        state.marketContext = targetEv.sector;
      }
    } else if (state.focusDocketId) {
      const targetDk = state.data.docketsById.get(state.focusDocketId);
      if (targetDk && (targetDk.sector === "compute" || targetDk.sector === "power")) {
        state.marketContext = targetDk.sector;
      }
    }
    state.filters = defaultFilters(false);
    syncFilterInputsFromState();
    return;
  }

  if (queryPart !== undefined) {
    state.filters.query = params.get("q") || "";
    if (hasExplicitRegion) state.filters.regions = parsedRegions;
    if (rawSectorParam === "bridge") {
      state.filters.sector = "bridge";
    } else if (rawMarketParam === "all" || rawSectorParam === "all") {
      state.filters.sector = rawMarketParam === "all" ? "all" : "hub";
    } else {
      state.filters.sector = "hub";
    }
    state.filters.directOnly = params.get("direct") === "1";
    const watchParam = (params.get("watch") || "").trim();
    if (watchParam) {
      const decoded = decodeWatchlistParam(watchParam);
      state.sharedWatchlist = countWatchlist(decoded) > 0 ? decoded : null;
      state.filters.watchlistOnly = Boolean(state.sharedWatchlist);
    } else {
      state.sharedWatchlist = null;
      state.filters.watchlistOnly = params.get("watchlist") === "1";
    }
    state.filters.agency = params.get("agency") || "all";
    state.filters.impact = params.get("impact") || "all";
    const rawDays = (params.get("days") || "all").trim();
    state.filters.days = ["7", "30"].includes(rawDays) ? rawDays : "all";
    const sinceParam = (params.get("since") || "").trim();
    state.filters.sinceIso = sinceParam || null;
    state.filters.onlyNew = params.get("new") === "1" || Boolean(sinceParam);
    state.filters.primaryOnly = params.get("primary") === "1";
    syncFilterInputsFromState();
  } else if (state.view === "feed" || state.view === "dockets" || state.view === "deadlines") {
    state.filters = defaultFilters(true);
    syncFilterInputsFromState();
  }
}

let isRestoringHistory = false;
let hasBooted = false;
const routePositionCache = new Map();
let lastHandledHash = null;

function captureDepartingPosition(departingHash, explicitFocusId = null) {
  const key = departingHash || "#overview";
  const scrollY = Math.max(0, Math.round(window.scrollY || 0));
  const viewContainer = document.getElementById("view-container");
  const activeInView =
    document.activeElement &&
    document.activeElement.id &&
    viewContainer &&
    viewContainer.contains(document.activeElement)
      ? document.activeElement.id
      : null;
  const activeId = explicitFocusId || activeInView;
  const snapshot = { scrollY, focusId: activeId };
  routePositionCache.set(key, snapshot);
  try {
    const curState = history.state && typeof history.state === "object" ? { ...history.state } : {};
    curState.scrollY = scrollY;
    if (activeId) curState.focusId = activeId;
    else delete curState.focusId;
    history.replaceState(curState, "", key);
  } catch {
    // Ignore history state quota errors
  }
}

function hashRouteKey(rawHash) {
  const clean = String(rawHash || "").replace(/^#/, "");
  const [pathPart, queryPart] = clean.split("?");
  const params = new URLSearchParams(queryPart || "");
  const base = pathPart || "feed";
  return [
    base,
    params.get("market") || "",
    params.get("mode") || "",
    params.get("sub") || "",
    params.get("view") || "",
    params.get("bucket") || params.get("category") || "",
    params.get("sev") || "",
    params.get("sig") || "",
    params.get("borrower") || "",
    params.get("tranche") || "",
    params.get("deal") || "",
    params.get("ids") || "",
    params.get("tab") || "",
    params.get("issuer") || "",
    params.get("entity") || "",
    params.get("instrument") || "",
    params.get("cohort") || "",
    params.get("pos") || "",
    params.get("facility") || "",
    params.get("rule") || "",
    params.get("cutoff") || "",
    params.get("snap") || "",
    params.get("focus") || "",
    params.get("region") || "",
  ].join("|");
}

function commitHash(nextHash, forceReplace = false) {
  if (window.location.hash === nextHash) {
    lastHandledHash = nextHash;
    return;
  }
  const routeChanged = hashRouteKey(window.location.hash) !== hashRouteKey(nextHash);
  if (!forceReplace && !isRestoringHistory && hasBooted && routeChanged) {
    captureDepartingPosition(window.location.hash || "#overview");
    history.pushState({ scrollY: 0, focusId: null }, "", nextHash);
  } else {
    const curState = history.state && typeof history.state === "object" ? history.state : null;
    history.replaceState(curState, "", nextHash);
  }
  lastHandledHash = nextHash;
}

function writeFiltersToHash({ replace = false } = {}) {
  if (state.focusDocketId || state.focusEventId) return;
  const regVal = state.regionOverrideAll ? "all" : regionsQueryValue();
  if (state.view === "overview") {
    commitHash("#overview", replace);
    return;
  }
  if (state.view === "issuer") {
    const iParams = new URLSearchParams();
    const ip = state.issuerParams || {};
    if (ip.tab) iParams.set("tab", ip.tab);
    if (ip.entity) iParams.set("entity", ip.entity);
    if (ip.instrument) iParams.set("instrument", ip.instrument);
    if (ip.deal) iParams.set("deal", ip.deal);
    if (ip.tranche) iParams.set("tranche", ip.tranche);
    if (ip.cohort && ip.cohort !== "ALL") iParams.set("cohort", ip.cohort);
    if (ip.pos) iParams.set("pos", ip.pos);
    const iqs = iParams.toString();
    const gid = encodeURIComponent(state.issuerGroupId || "coreweave");
    commitHash(`#issuer/${gid}${iqs ? "?" + iqs : ""}`, replace);
    return;
  }
  if (state.view === "about") {
    const secKey = state.focusAboutSection || (state.aboutTab && state.aboutTab !== "how-its-built" ? state.aboutTab : null);
    const aboutHash = secKey && ABOUT_SECTION_IDS[secKey] ? `#about/${secKey}` : "#about";
    commitHash(aboutHash, replace);
    return;
  }
  if (state.view === "research") {
    const rParams = new URLSearchParams();
    if (state.researchSub === "data") rParams.set("sub", "data");
    else if (state.researchSub === "briefs") rParams.set("sub", "briefs");
    else if (state.researchSub === "notes") rParams.set("sub", "notes");
    else if (state.researchMarket && state.researchMarket !== "all") rParams.set("market", state.researchMarket);
    if (state.researchQuery && (state.researchSub === "memos" || state.researchSub === "notes")) {
      rParams.set("q", state.researchQuery);
    }
    if (regVal && (state.researchSub === "memos" || state.researchSub === "notes")) rParams.set("region", regVal);
    const rqs = rParams.toString();
    const rHash = `#research${rqs ? "?" + rqs : ""}`;
    commitHash(rHash, replace);
    return;
  }
  if (state.view === "matrix") {
    const mParams = new URLSearchParams();
    if (state.matrixMode === "signals") mParams.set("mode", "signals");
    else if (state.matrixMode === "venues") mParams.set("sub", "venues");
    else if (state.matrixStatus && state.matrixStatus !== "all") mParams.set("status", state.matrixStatus);
    if (regVal) mParams.set("region", regVal);
    const mqs = mParams.toString();
    const mHash = `#matrix${mqs ? "?" + mqs : ""}`;
    commitHash(mHash);
    return;
  }
  if (state.view === "exposure") {
    const eParams = new URLSearchParams();
    if (state.exposureMode === "calculator") {
      eParams.set("mode", "calculator");
      if (state.calcSub === "hedge") {
        eParams.set("sub", "hedge");
        if (state.calcOrigin === "compute") eParams.set("market", "compute");
        else eParams.set("from", "models");
      }
      const cp = state.calcParams || {};
      if (cp.jurisdiction && cp.jurisdiction !== "va_dominion") eParams.set("jur", cp.jurisdiction);
      if (cp.mw && cp.mw !== 100) eParams.set("mw", String(cp.mw));
      if (cp.creditProfile && cp.creditProfile !== "non_ig") eParams.set("credit", cp.creditProfile);
      if (cp.gpuProfile && cp.gpuProfile !== "b200") eParams.set("gpu", cp.gpuProfile);
      if (cp.powerRateMwh && cp.powerRateMwh !== 65) eParams.set("rate", String(cp.powerRateMwh));
      if (cp.ercotUpgradesM !== undefined && cp.ercotUpgradesM !== 40) eParams.set("upg", String(cp.ercotUpgradesM));
      if (cp.ohioAffiliatedSites === 2) eParams.set("sites", "2");
      if (cp.ukDccfRatePct !== undefined && cp.ukDccfRatePct !== 5) eParams.set("dccf", String(cp.ukDccfRatePct));
      if (cp.shockPreset && cp.shockPreset !== "spot_crash") eParams.set("shock", cp.shockPreset);
      if (cp.debtLtvPct !== undefined && cp.debtLtvPct !== 65) eParams.set("ltv", String(cp.debtLtvPct));
      if (cp.hedgeRatioPct !== undefined && cp.hedgeRatioPct !== 60) eParams.set("hr", String(cp.hedgeRatioPct));
      if (state.fromDocketId) eParams.set("fromDocket", state.fromDocketId);
    } else if (state.exposureMode === "credit") {
      eParams.set("mode", "credit");
      const crp = state.creditParams || {};
      if (crp.cat) eParams.set("cat", crp.cat);
      if (crp.col) eParams.set("col", crp.col);
      if (crp.deal) eParams.set("deal", crp.deal);
      if (crp.ids) eParams.set("ids", crp.ids);
      if (crp.subject) eParams.set("subject", crp.subject);
      if (crp.rule) eParams.set("rule", crp.rule);
      if (crp.ver) eParams.set("ver", crp.ver);
      if (crp.cutoff) eParams.set("cutoff", crp.cutoff);
      if (crp.snap) eParams.set("snap", crp.snap);
      if (crp.q) eParams.set("q", crp.q);
      if (crp.sort) eParams.set("sort", crp.sort);
      if (crp.dir && (crp.sort || crp.dir !== "desc")) eParams.set("dir", crp.dir);
    } else if (state.exposureMode === "stress") {
      eParams.set("mode", "stress");
      const srp = state.stressParams || {};
      if (srp.bucket) eParams.set("bucket", srp.bucket);
      if (srp.sev) eParams.set("sev", srp.sev);
      if (srp.q) eParams.set("q", srp.q);
      if (srp.sig) eParams.set("sig", srp.sig);
      if (srp.rule) eParams.set("rule", srp.rule);
      if (srp.year) eParams.set("year", srp.year);
      if (srp.ver) eParams.set("ver", srp.ver);
      if (srp.cutoff) eParams.set("cutoff", srp.cutoff);
      if (srp.snap) eParams.set("snap", srp.snap);
    } else if (state.exposureMode === "bdc") {
      eParams.set("mode", "bdc");
      const bp = state.bdcParams || {};
      if (bp.view) eParams.set("view", bp.view);
      if (bp.borrower) eParams.set("borrower", bp.borrower);
      if (bp.tranche) eParams.set("tranche", bp.tranche);
      if (bp.period) eParams.set("period", bp.period);
      if (bp.ids) eParams.set("ids", bp.ids);
      if (bp.focus) eParams.set("focus", bp.focus);
      if (bp.rule) eParams.set("rule", bp.rule);
      if (bp.scope) eParams.set("scope", bp.scope);
      if (bp.ver) eParams.set("ver", bp.ver);
      if (bp.snap) eParams.set("snap", bp.snap);
      if (bp.q) eParams.set("q", bp.q);
      if (bp.sort) eParams.set("sort", bp.sort);
      if (bp.dir && (bp.sort || bp.dir !== "desc")) eParams.set("dir", bp.dir);
    } else if (state.exposureMode === "insurers") {
      eParams.set("mode", "insurers");
      const ip = state.insurerParams || {};
      if (ip.sub) eParams.set("sub", ip.sub);
      if (ip.insurer) eParams.set("insurer", ip.insurer);
      if (ip.bucket) eParams.set("bucket", ip.bucket);
      if (ip.naic) eParams.set("naic", ip.naic);
      if (ip.wall) eParams.set("wall", ip.wall);
      if (ip.cusips) eParams.set("cusips", ip.cusips);
      if (ip.focus) eParams.set("focus", ip.focus);
      if (ip.q) eParams.set("q", ip.q);
      if (ip.sort) eParams.set("sort", ip.sort);
      if (ip.dir && (ip.sort || ip.dir !== "desc")) eParams.set("dir", ip.dir);
    } else if (state.exposureMode === "comps") {
      eParams.set("mode", "comps");
      const cmp = state.compsParams || {};
      if (cmp.tab) eParams.set("tab", cmp.tab);
      if (cmp.cohort) eParams.set("cohort", cmp.cohort);
      if (cmp.issuer) eParams.set("issuer", cmp.issuer);
      if (cmp.issuers) eParams.set("issuers", cmp.issuers);
      if (cmp.facility) eParams.set("facility", cmp.facility);
      if (cmp.q) eParams.set("q", cmp.q);
      if (cmp.sort) eParams.set("sort", cmp.sort);
      if (cmp.dir && (cmp.sort || cmp.dir !== "desc")) eParams.set("dir", cmp.dir);
    } else if (state.exposureMode === "insurer_rbc") {
      eParams.set("mode", "insurer_rbc");
      const rp = state.insurerRbcParams || {};
      const defs = DEFAULT_INSURER_RBC_INPUTS;
      if (rp.insurerScope && rp.insurerScope !== defs.insurerScope) eParams.set("ins", String(rp.insurerScope));
      if (rp.shockScope && rp.shockScope !== defs.shockScope) eParams.set("scope", String(rp.shockScope));
      if (rp.postArdAmortMode && rp.postArdAmortMode !== defs.postArdAmortMode) eParams.set("amort", String(rp.postArdAmortMode));
      if (rp.taxBasis && rp.taxBasis !== defs.taxBasis) eParams.set("tax", String(rp.taxBasis));
      const persistRbc = [
        ["notches", "migrationNotches"],
        ["plr", "plrExtraNotches"],
        ["bps", "spreadWideningBps"],
        ["ext", "extensionSharePct"],
        ["ard", "illustrativeArdYears"],
        ["bsf", "bsfMultiplier"],
        ["rbc", "targetRbcPct"],
        ["cess", "reinsuranceCessionPct"],
      ];
      for (const [qKey, fKey] of persistRbc) {
        if (rp[fKey] !== undefined && rp[fKey] !== defs[fKey]) {
          eParams.set(qKey, String(rp[fKey]));
        }
      }
      if (rp.applyObservedQ3Migrations !== undefined && Boolean(rp.applyObservedQ3Migrations) !== Boolean(defs.applyObservedQ3Migrations)) {
        eParams.set("q3", rp.applyObservedQ3Migrations ? "1" : "0");
      }
      if (rp.activeTab && rp.activeTab !== "overview") {
        eParams.set("tab", String(rp.activeTab));
      }
    } else if (state.exposureMode === "gpu_spv") {
      eParams.set("mode", "gpu_spv");
      const gp = state.gpuSpvParams || {};
      const fid = gp.facilityId && GPU_SPV_PROFILES[gp.facilityId] ? gp.facilityId : "crwv_ddtl_55";
      const fDefs = { sofrPct: 4.25, ...GPU_SPV_PROFILES[fid].defaults };
      if (fid !== "crwv_ddtl_55") eParams.set("fac", fid);
      const persistFields = [
        ["sofr", "sofrPct"],
        ["ltc", "ltcPct"],
        ["prof", "amortProfile"],
        ["bal", "balloonPct"],
        ["amortq", "amortQuarters"],
        ["anchor", "anchorContractQuarters"],
        ["delay", "energizationDelayQuarters"],
        ["prepay", "prepaymentPctCapex"],
        ["dsra", "dsraQuarters"],
        ["rate", "contractedRatePerGpuHr"],
        ["haircut", "tailRateHaircutPct"],
        ["autil", "anchorUtilPct"],
        ["tutil", "tailUtilPct"],
        ["margin", "ebitdaMarginPct"],
        ["gpucost", "allInCostPerGpuUsd"],
        ["life", "siliconEconomicLifeYrs"],
        ["resale", "secondaryMarketHaircutPct"],
      ];
      for (const [qKey, fKey] of persistFields) {
        if (gp[fKey] !== undefined && gp[fKey] !== fDefs[fKey]) {
          eParams.set(qKey, String(gp[fKey]));
        }
      }
      if (gp.enableCashSweep !== undefined && Boolean(gp.enableCashSweep) !== Boolean(fDefs.enableCashSweep)) {
        eParams.set("sweep", gp.enableCashSweep ? "1" : "0");
      }
      if (gp.useFiledLiquidityReserve !== undefined && Boolean(gp.useFiledLiquidityReserve) !== Boolean(fDefs.useFiledLiquidityReserve)) {
        eParams.set("fliq", gp.useFiledLiquidityReserve ? "1" : "0");
      }
      if (gp.irenTrancheTerminated !== undefined && Boolean(gp.irenTrancheTerminated) !== Boolean(fDefs.irenTrancheTerminated)) {
        eParams.set("iterm", gp.irenTrancheTerminated ? "1" : "0");
      }
      if (gp.activeTab && gp.activeTab !== "overview") {
        eParams.set("tab", String(gp.activeTab));
      }
    } else if (state.exposureMode === "shell_model") {
      eParams.set("mode", "shell_model");
      const sp = state.shellParams || {};
      if (sp.ticker && sp.ticker !== "APLD") eParams.set("issuer", sp.ticker);
      if (sp.jurisdiction && sp.jurisdiction !== "va_dominion") eParams.set("jur", sp.jurisdiction);
      if (sp.criticalItMw && sp.criticalItMw !== 150) eParams.set("mw", String(sp.criticalItMw));
      if (sp.pue && sp.pue !== 1.25) eParams.set("pue", String(sp.pue));
      if (sp.headroomBasis && sp.headroomBasis !== "covenant_capped") eParams.set("basis", sp.headroomBasis);
      if (sp.creditProfile && sp.creditProfile !== "auto") eParams.set("credit", sp.creditProfile);
      if (sp.macDowngrade) eParams.set("mac", "1");
      if (sp.takeoutTier && sp.takeoutTier !== "spv_wide_usd") eParams.set("tier", sp.takeoutTier);
      if (sp.escrowHoldPct && sp.escrowHoldPct > 0) eParams.set("escrow", String(sp.escrowHoldPct));
      if (sp.capexPerItMwM && sp.capexPerItMwM !== 16) eParams.set("capex", String(sp.capexPerItMwM));
      if (sp.projectLtcPct && sp.projectLtcPct !== 75) eParams.set("ltc", String(sp.projectLtcPct));
      if (sp.spvAnnualAmortPct !== undefined && sp.spvAnnualAmortPct !== 7) eParams.set("amort", String(sp.spvAnnualAmortPct));
      if (sp.leaseRentKwMo && sp.leaseRentKwMo !== 195) eParams.set("rent", String(sp.leaseRentKwMo));
      if (state.fromDocketId) eParams.set("fromDocket", state.fromDocketId);
    } else {
      if (state.exposureLens && state.exposureLens !== "all") eParams.set("lens", state.exposureLens);
      if (state.exposureStatus && state.exposureStatus !== "all") eParams.set("status", state.exposureStatus);
      if (state.exposureRisk) eParams.set("risk", state.exposureRisk);
      if (state.exposureOrigin === "power" || state.exposureOrigin === "compute") eParams.set("from", state.exposureOrigin);
      if (regVal) eParams.set("region", regVal);
    }
    const eqs = eParams.toString();
    const nextHash = `#exposure${eqs ? "?" + eqs : ""}`;
    commitHash(nextHash, replace);
    return;
  }
  const params = new URLSearchParams();
  if (state.filters.sector === "all") {
    params.set("market", "all");
  } else if (state.marketContext === "compute") {
    params.set("market", "compute");
  }
  if (state.filters.sector === "bridge") params.set("sector", "bridge");
  if (state.filters.directOnly) params.set("direct", "1");
  if (state.sharedWatchlist && countWatchlist(state.sharedWatchlist) > 0) {
    params.set("watch", encodeWatchlistParam(state.sharedWatchlist));
  } else if (state.filters.watchlistOnly) {
    params.set("watchlist", "1");
  }
  if (state.filters.query.trim()) params.set("q", state.filters.query.trim());
  if (regVal) params.set("region", regVal);
  if (state.filters.agency !== "all") params.set("agency", state.filters.agency);
  if (state.filters.impact !== "all") params.set("impact", state.filters.impact);
  if (state.view === "feed" && state.filters.days && state.filters.days !== "all") params.set("days", state.filters.days);
  if (state.view === "deadlines" && state.deadlinesLayout === "timeline") params.set("layout", "timeline");
  if (state.filters.onlyNew) {
    params.set("new", "1");
    const sinceIso = getEffectiveSinceIso();
    if (sinceIso) params.set("since", sinceIso);
  }
  if (state.filters.primaryOnly) params.set("primary", "1");
  const qs = params.toString();
  const nextHash = `#${state.view}${qs ? "?" + qs : ""}`;
  commitHash(nextHash, replace);
}

function syncFilterInputsFromState() {
  const searchInput = document.getElementById("search-input");
  const sectorSelect = document.getElementById("sector-select");
  const optHub = document.getElementById("opt-sector-hub");
  const directBtn = document.getElementById("direct-only-btn");
  const agencySelect = document.getElementById("agency-select");
  const impactSelect = document.getElementById("impact-select");
  const recencySelect = document.getElementById("recency-select");
  const isCompute = state.marketContext === "compute";
  if (optHub) optHub.textContent = isCompute ? "Compute + Bridge" : "Power Markets";
  if (searchInput) searchInput.value = state.filters.query;
  if (sectorSelect) sectorSelect.value = state.filters.sector || "hub";
  if (directBtn) {
    directBtn.textContent = "Direct Compute only";
    const showDirect = isCompute && state.filters.sector === "hub";
    directBtn.classList.toggle("hidden", !showDirect);
    directBtn.classList.toggle("active", Boolean(state.filters.directOnly && showDirect));
    directBtn.setAttribute("aria-pressed", state.filters.directOnly && showDirect ? "true" : "false");
    directBtn.disabled = !showDirect;
  }
  if (agencySelect) agencySelect.value = state.filters.agency;
  if (impactSelect) impactSelect.value = state.filters.impact;
  if (recencySelect) recencySelect.value = state.filters.days || "all";

  const compactBtn = document.getElementById("density-compact-btn");
  const detailedBtn = document.getElementById("density-detailed-btn");
  const isCompact = state.density !== "detailed";
  compactBtn?.classList.toggle("active", isCompact);
  compactBtn?.setAttribute("aria-pressed", isCompact ? "true" : "false");
  detailedBtn?.classList.toggle("active", !isCompact);
  detailedBtn?.setAttribute("aria-pressed", !isCompact ? "true" : "false");

  const primaryBtn = document.getElementById("primary-only-btn");
  if (primaryBtn) {
    primaryBtn.classList.toggle("active", Boolean(state.filters.primaryOnly));
    primaryBtn.setAttribute("aria-pressed", state.filters.primaryOnly ? "true" : "false");
  }
  updateMobileFilterCount();
}

function updateMobileFilterCount() {
  const btn = document.getElementById("mobile-filters-toggle");
  if (!btn) return;
  let activeCount = 0;
  if (state.filters.sector && state.filters.sector !== "hub") activeCount += 1;
  if (state.filters.directOnly) activeCount += 1;
  if (state.filters.agency !== "all") activeCount += 1;
  if (state.filters.impact !== "all") activeCount += 1;
  if (state.filters.days && state.filters.days !== "all") activeCount += 1;
  if (state.filters.onlyNew) activeCount += 1;
  if (state.filters.primaryOnly) activeCount += 1;
  btn.textContent = activeCount > 0 ? `Filters (${activeCount})` : "Filters";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const isDark = theme === "dark";
  const btn = document.getElementById("theme-toggle");
  if (btn) {
    btn.textContent = isDark ? "☀ Light" : "☾ Dark";
    btn.setAttribute("aria-pressed", isDark ? "true" : "false");
  }
  const mBtn = document.getElementById("mobile-theme-toggle");
  if (mBtn) {
    mBtn.textContent = isDark ? "Switch to Light Mode" : "Switch to Dark Mode";
  }
}

const TEXT_SIZE_ORDER = ["normal", "large", "xlarge"];

function normalizeTextSize(size) {
  return size === "large" || size === "xlarge" ? size : "normal";
}

function applyTextSize(rawSize) {
  const size = normalizeTextSize(rawSize);
  if (size === "normal") {
    document.documentElement.removeAttribute("data-text-size");
  } else {
    document.documentElement.setAttribute("data-text-size", size);
  }
  const meta = {
    normal: {
      btn: "Aa",
      mobile: "Text Size: Standard",
      aria: "Text size: Standard. Tap for Large text",
      title: "Text size: Standard (tap for Large / Extra Large)",
      enlarged: false,
    },
    large: {
      btn: "Aa+",
      mobile: "Text Size: Large",
      aria: "Text size: Large. Tap for Extra Large text",
      title: "Text size: Large (tap for Extra Large)",
      enlarged: true,
    },
    xlarge: {
      btn: "Aa++",
      mobile: "Text Size: Extra Large",
      aria: "Text size: Extra Large. Tap to reset to Standard text",
      title: "Text size: Extra Large (tap to reset to Standard)",
      enlarged: true,
    },
  }[size];

  const btn = document.getElementById("text-size-toggle");
  if (btn) {
    btn.textContent = meta.btn;
    btn.setAttribute("aria-pressed", meta.enlarged ? "true" : "false");
    btn.setAttribute("aria-label", meta.aria);
    btn.title = meta.title;
    btn.classList.toggle("is-enlarged", meta.enlarged);
  }
  const mBtn = document.getElementById("mobile-text-size-toggle");
  if (mBtn) {
    mBtn.textContent = meta.mobile;
  }
}

function initTextSize() {
  const current = normalizeTextSize(document.documentElement.getAttribute("data-text-size") || safeStorageGet("cprw-text-size"));
  applyTextSize(current);
  const cycle = () => {
    const cur = normalizeTextSize(document.documentElement.getAttribute("data-text-size"));
    const next = TEXT_SIZE_ORDER[(TEXT_SIZE_ORDER.indexOf(cur) + 1) % TEXT_SIZE_ORDER.length];
    applyTextSize(next);
    safeStorageSet("cprw-text-size", next);
  };
  document.getElementById("text-size-toggle")?.addEventListener("click", cycle);
  document.getElementById("mobile-text-size-toggle")?.addEventListener("click", () => {
    cycle();
  });
}

function initTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(current);
  const toggle = () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    safeStorageSet("cprw-theme", next);
  };
  document.getElementById("theme-toggle")?.addEventListener("click", toggle);
  document.getElementById("mobile-theme-toggle")?.addEventListener("click", () => {
    toggle();
    closeAllPopovers(true);
  });
}

function closeAllPopovers(restoreFocus = false) {
  for (const [btnId, popId] of [
    ["watchlist-btn", "watchlist-popover"],
    ["updates-btn", "updates-popover"],
    ["help-menu-btn", "help-popover"],
    ["mobile-menu-btn", "mobile-menu"],
    ["jurisdiction-btn", "jurisdiction-popover"],
  ]) {
    const btn = document.getElementById(btnId);
    const pop = document.getElementById(popId);
    if (pop) pop.classList.add("hidden");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
  if (restoreFocus && activePopoverTrigger) {
    activePopoverTrigger.focus();
  }
  activePopoverTrigger = null;
}

function wirePopovers() {
  for (const [btnId, popId] of [
    ["watchlist-btn", "watchlist-popover"],
    ["updates-btn", "updates-popover"],
    ["help-menu-btn", "help-popover"],
    ["mobile-menu-btn", "mobile-menu"],
    ["jurisdiction-btn", "jurisdiction-popover"],
  ]) {
    const btn = document.getElementById(btnId);
    const pop = document.getElementById(popId);
    if (!btn || !pop) continue;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = pop.classList.contains("hidden");
      closeAllPopovers(false);
      if (willOpen) {
        pop.style.left = "";
        pop.style.right = "";
        pop.classList.remove("hidden");
        const maxRight = (document.documentElement.clientWidth || window.innerWidth) - 8;
        const popRect = pop.getBoundingClientRect();
        if (popRect.left < 8) {
          pop.style.right = "auto";
          pop.style.left = "0";
          const flippedRect = pop.getBoundingClientRect();
          if (flippedRect.right > maxRight) {
            const shift = Math.max(0, flippedRect.right - maxRight);
            pop.style.left = `${-Math.ceil(shift)}px`;
          }
        } else if (popRect.right > maxRight) {
          const shift = Math.max(0, popRect.right - maxRight);
          pop.style.right = `${Math.ceil(shift)}px`;
        }
        btn.setAttribute("aria-expanded", "true");
        activePopoverTrigger = btn;
      }
    });
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".popover-anchor")) closeAllPopovers(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activePopoverTrigger) closeAllPopovers(true);
  });
}

function daysAgo(isoDate) {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.round((today - target) / 86400000));
}

function formatShortDate(isoDate) {
  if (!isoDate) return "—";
  try {
    const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(y, m - 1, d))
    );
  } catch {
    return isoDate.slice(0, 10);
  }
}

function formatLocalTimestamp(isoStamp) {
  if (!isoStamp) return "—";
  try {
    const dt = new Date(isoStamp);
    if (Number.isNaN(dt.getTime())) return isoStamp;
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(dt);
  } catch {
    return isoStamp.replace("T", " ").slice(0, 16) + " UTC";
  }
}

function applyRegionScope(nextRegions, { closePopover = false } = {}) {
  const avail = getAvailableRegions();
  const normalized = !nextRegions || !nextRegions.length || nextRegions.length >= avail.length ? [] : [...nextRegions];
  clearFocusRecord();
  state.regionOverrideAll = false;
  state.filters.regions = normalized;
  saveSelectedRegions(normalized);
  state.page = 1;
  populateStatsAndAgencies();
  syncFilterInputsFromState();
  writeFiltersToHash();
  if (closePopover) closeAllPopovers(false);
  render();
}

function isRegionApplicableView() {
  if (state.view === "overview") return false;
  if (state.view === "issuer") return false;
  if (state.view === "exposure") {
    return state.exposureMode === "matrix";
  }
  if (state.view === "about") return false;
  if (state.view === "research" && state.researchSub !== "memos" && state.researchSub !== "notes") return false;
  return true;
}

function getRegionScopeNoticeLabel() {
  if (state.view === "issuer") {
    return "Issuer dossier";
  }
  if (state.view === "exposure") {
    if (["shell_model", "gpu_spv", "insurer_rbc", "calculator"].includes(state.exposureMode)) {
      return "Model jurisdiction";
    }
    if (state.exposureMode === "stress") {
      return "Credit + catalysts";
    }
    return "US filings";
  }
  return "Global scope";
}

function renderJurisdictionPopover() {
  const btn = document.getElementById("jurisdiction-btn");
  const btnLabel = document.getElementById("jurisdiction-btn-label");
  const pop = document.getElementById("jurisdiction-popover");
  if (!btn || !pop) return;

  const avail = getAvailableRegions();
  const active = state.filters.regions || [];
  const isAll = active.length === 0;
  const regionApplies = isRegionApplicableView();

  btn.disabled = !regionApplies;
  btn.setAttribute("aria-disabled", regionApplies ? "false" : "true");
  btn.classList.toggle("is-scope-locked", !regionApplies);

  if (!regionApplies) {
    pop.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
    const scopeLbl = getRegionScopeNoticeLabel();
    if (btnLabel) {
      btnLabel.textContent = scopeLbl;
    }
    btn.classList.remove("is-scoped");
    const savedHint = isAll
      ? ""
      : ` Your ${active.map((c) => REGION_NAMES[c] || c).join(", ")} filter is preserved and will resume automatically on Power, Compute, Tariffs, and Research.`;
    btn.title = `${scopeLbl}: geography filter applies only to multi-region regulatory datasets.${savedHint}`;
    return;
  }

  if (btnLabel) {
    if (isAll) {
      btnLabel.textContent = "All regions";
    } else if (active.length <= 2) {
      btnLabel.textContent = active.join(" + ");
    } else {
      btnLabel.textContent = `${active.length} regions`;
    }
  }
  btn.classList.toggle("is-scoped", !isAll);
  btn.title = isAll
    ? `Showing all covered jurisdictions (${avail.join(" + ")}) — click to filter`
    : `Scoped to ${active.map((c) => REGION_NAMES[c] || c).join(", ")} on geographically scoped views — click to change`;

  pop.replaceChildren();

  const head = document.createElement("div");
  head.className = "jurisdiction-pop-head";
  const headTitle = document.createElement("span");
  headTitle.className = "popover-heading";
  headTitle.textContent = "Jurisdictions";
  const headSub = document.createElement("span");
  headSub.className = "jurisdiction-pop-sub";
  headSub.textContent = "Geographically scoped views";
  head.append(headTitle, headSub);
  pop.appendChild(head);

  const allEvents = state.data.events || [];
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = `jurisdiction-all-btn${isAll ? " active" : ""}`;
  allBtn.dataset.regionId = "all";
  allBtn.setAttribute("aria-pressed", isAll ? "true" : "false");
  const allLeft = document.createElement("span");
  allLeft.textContent = isAll ? "✓ All jurisdictions" : "All jurisdictions";
  const allCount = document.createElement("span");
  allCount.className = "jurisdiction-row-count";
  allCount.textContent = String(allEvents.length);
  allBtn.append(allLeft, allCount);
  allBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    applyRegionScope([], { closePopover: true });
  });
  pop.appendChild(allBtn);

  const list = document.createElement("div");
  list.className = "jurisdiction-check-list";

  const appendRegionRow = (code) => {
    const isSel = isAll || active.includes(code);
    const fullName = REGION_NAMES[code] || code;
    const count = allEvents.filter((ev) => String(ev.region || "US").toUpperCase() === code).length;

    const row = document.createElement("div");
    row.className = `jurisdiction-check-row${!isAll && isSel ? " is-selected" : ""}`;

    const label = document.createElement("label");
    label.className = "jurisdiction-check-label";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = isSel;
    cb.dataset.regionId = code;
    cb.addEventListener("change", (e) => {
      e.stopPropagation();
      const current = isAll ? [...avail] : [...active];
      const next = cb.checked ? Array.from(new Set([...current, code])) : current.filter((r) => r !== code);
      applyRegionScope(next, { closePopover: false });
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "jurisdiction-row-name";
    nameSpan.textContent = fullName;

    const countSpan = document.createElement("span");
    countSpan.className = "jurisdiction-row-count";
    countSpan.textContent = String(count);

    label.append(cb, nameSpan, countSpan);

    const onlyBtn = document.createElement("button");
    onlyBtn.type = "button";
    onlyBtn.className = "jurisdiction-only-btn";
    onlyBtn.dataset.regionOnly = code;
    onlyBtn.textContent = "Only";
    onlyBtn.title = `Show ${fullName} only`;
    onlyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      applyRegionScope([code], { closePopover: true });
    });

    row.append(label, onlyBtn);
    list.appendChild(row);
  };

  // P1-1: US stays primary; UK, Canada, EU & Australia grouped under "International (secondary)"
  const primaryCodes = avail.filter((c) => c === "US");
  const secondaryCodes = avail.filter((c) => c !== "US");
  for (const code of primaryCodes) appendRegionRow(code);
  if (secondaryCodes.length) {
    const groupLbl = document.createElement("div");
    groupLbl.className = "jurisdiction-group-label";
    groupLbl.textContent = "International (secondary)";
    list.appendChild(groupLbl);
    for (const code of secondaryCodes) appendRegionRow(code);
  }

  pop.appendChild(list);
}

function renderActiveFilterChips() {
  const strip = document.getElementById("active-filters-strip");
  if (!strip) return;
  strip.replaceChildren();

  const chips = [];
  const activeRegions = state.filters.regions || [];
  if (state.regionOverrideAll) {
    const savedRegs = loadSavedRegions();
    if (savedRegs.length) {
      chips.push({
        label: `All regions (saved: ${savedRegs.join(" + ")})`,
        onRemove: () => {
          state.regionOverrideAll = false;
          state.filters.regions = savedRegs;
          state.page = 1;
          populateStatsAndAgencies();
          syncFilterInputsFromState();
          writeFiltersToHash();
          render();
        },
      });
    }
  }
  for (const code of activeRegions) {
    chips.push({
      label: `Jurisdiction: ${REGION_NAMES[code] || code}`,
      onRemove: () => applyRegionScope(activeRegions.filter((r) => r !== code)),
    });
  }
  if (state.filters.query.trim()) {
    chips.push({
      label: `Search: "${state.filters.query.trim()}"`,
      onRemove: () => {
        state.filters.query = "";
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.sector && state.filters.sector !== "hub") {
    const sectorLabels = { bridge: "Cross-Market Bridge only", all: "All Markets (Combined)" };
    chips.push({
      label: `Scope: ${sectorLabels[state.filters.sector] || state.filters.sector}`,
      onRemove: () => {
        state.filters.sector = "hub";
        state.page = 1;
        populateStatsAndAgencies();
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.directOnly) {
    const hubLabel = state.marketContext === "compute" ? "Compute" : "Power";
    chips.push({
      label: `Direct ${hubLabel} only`,
      onRemove: () => {
        state.filters.directOnly = false;
        state.page = 1;
        populateStatsAndAgencies();
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.agency !== "all") {
    const agencyLabelMap = {
      "market:pjm": "PJM Footprint",
      "market:ercot": "Texas / ERCOT",
      "market:ferc-nerc": "Federal Grid (FERC/NERC/DOE)",
      "market:state-pucs": "US State PUCs",
      "market:uk": "United Kingdom",
      "market:ca": "Canada",
      "market:eu": "European Union",
      "market:au": "Australia",
      "market:apac": "Asia-Pacific (SG, MY, JP)",
    };
    chips.push({
      label: `Agency: ${agencyLabelMap[state.filters.agency] || state.filters.agency}`,
      onRemove: () => {
        state.filters.agency = "all";
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.impact !== "all") {
    chips.push({
      label: `Impact: ${state.filters.impact}`,
      onRemove: () => {
        state.filters.impact = "all";
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.view === "feed" && state.filters.days && state.filters.days !== "all") {
    chips.push({
      label: `Last ${state.filters.days} days`,
      onRemove: () => {
        state.filters.days = "all";
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.primaryOnly) {
    chips.push({
      label: "Primary filings only",
      onRemove: () => {
        state.filters.primaryOnly = false;
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.onlyNew) {
    chips.push({
      label: state.filters.sinceIso ? `New since ${state.filters.sinceIso.slice(0, 10)}` : "Only new",
      onRemove: () => {
        state.filters.onlyNew = false;
        state.filters.sinceIso = null;
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }
  if (state.filters.watchlistOnly || state.sharedWatchlist) {
    chips.push({
      label: state.sharedWatchlist ? "★ Shared Watchlist" : "★ My Watchlist",
      onRemove: () => {
        state.filters.watchlistOnly = false;
        state.sharedWatchlist = null;
        state.page = 1;
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
      },
    });
  }

  if (!chips.length) {
    strip.classList.add("hidden");
    return;
  }

  for (const ch of chips) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "active-filter-chip";
    btn.appendChild(document.createTextNode(ch.label + " "));
    const x = document.createElement("span");
    x.className = "active-filter-x";
    x.setAttribute("aria-hidden", "true");
    x.textContent = "×";
    btn.appendChild(x);
    btn.setAttribute("aria-label", `Remove filter: ${ch.label}`);
    btn.addEventListener("click", ch.onRemove);
    strip.appendChild(btn);
  }

  if (chips.length > 1) {
    const clearAll = document.createElement("button");
    clearAll.type = "button";
    clearAll.className = "active-filter-clear";
    clearAll.textContent = "Clear all";
    clearAll.addEventListener("click", () => {
      clearFocusRecord();
      state.filters = defaultFilters(false);
      saveSelectedRegions([]);
      state.page = 1;
      onboardingController?.clearActivePreset();
      populateStatsAndAgencies();
      syncFilterInputsFromState();
      writeFiltersToHash();
      render();
    });
    strip.appendChild(clearAll);
  }

  strip.classList.remove("hidden");
}

function populateStatsAndAgencies() {
  const { meta, status } = state.data;
  const activeRegions = state.filters.regions || [];
  const { events, dockets, deadlines } = getHubScopedBaseRecords();
  const regionEvents = state.data.events.filter((e) => matchesRegion(e, activeRegions));
  const todayIso = new Date().toISOString().slice(0, 10);

  // R1-6: Show "—" on failed loads instead of "0"
  const statDockets = document.getElementById("stat-dockets");
  const statEvents = document.getElementById("stat-events");
  const optBridge = document.getElementById("opt-sector-bridge");
  const statDeadlines = document.getElementById("stat-deadlines");
  const statLatest = document.getElementById("stat-latest");

  if (statDockets) statDockets.textContent = state.loaded.dockets ? String(dockets.length) : "—";
  if (statEvents) statEvents.textContent = state.loaded.events ? String(events.length) : "—";

  if (state.loaded.events) {
    const bridgeCount = regionEvents.filter((e) => e.crossMarket === true).length;
    if (optBridge) optBridge.textContent = `Cross-Market Bridge (${bridgeCount})`;
    const launchBanner = document.getElementById("launch-banner");
    if (launchBanner) launchBanner.classList.add("hidden");
  } else {
    if (optBridge) optBridge.textContent = "Cross-Market Bridge";
  }

  if (state.loaded.deadlines) {
    const upcomingCount = deadlines.filter((d) => (d.status === "upcoming" || d.status === "extended") && d.date >= todayIso).length;
    if (statDeadlines) statDeadlines.textContent = String(upcomingCount);
  } else {
    if (statDeadlines) statDeadlines.textContent = "—";
  }

  const latestDev = state.loaded.events && events.length ? events[0].publishedDate : meta.latestDevelopmentDate || "";
  if (statLatest) {
    if (latestDev) {
      const ago = daysAgo(latestDev);
      statLatest.textContent = ago === 0 ? "Today" : formatShortDate(latestDev);
      statLatest.title = latestDev;
    } else {
      statLatest.textContent = "—";
    }
  }

  // R0-1 & R0-8: Read lastPipelineRun from status.json; hide checked note while null
  const lastRun = status.lastPipelineRun || null;
  const checkedWrap = document.getElementById("kpi-checked-wrap");
  const checkedSep = document.getElementById("kpi-checked-sep");
  const statChecked = document.getElementById("stat-checked");
  const freshnessLink = document.getElementById("kpi-freshness");
  if (lastRun && checkedWrap && statChecked) {
    const utcFormatted = lastRun.replace("T", " ").slice(0, 16) + " UTC";
    statChecked.textContent = formatLocalTimestamp(lastRun);
    checkedWrap.classList.remove("hidden");
    if (checkedSep) checkedSep.classList.remove("hidden");
    if (freshnessLink) {
      freshnessLink.title = `Latest development: ${latestDev || "—"} · Last pipeline check: ${utcFormatted} · Click for sources & collector health`;
    }
    const ageHours = (Date.now() - Date.parse(lastRun)) / 3600000;
    const staleBanner = document.getElementById("stale-banner");
    if (ageHours > 48 && staleBanner) {
      staleBanner.textContent = `Data may be stale — last successful check ${utcFormatted}.`;
      staleBanner.classList.remove("hidden");
    }
  } else {
    if (checkedWrap) checkedWrap.classList.add("hidden");
    if (checkedSep) checkedSep.classList.add("hidden");
  }

  const agencies = Array.from(
    new Set([...dockets.map((d) => d.agency), ...events.map((e) => e.agency), ...deadlines.map((dl) => dl.agency)])
  )
    .filter(Boolean)
    .sort();
  const select = document.getElementById("agency-select");
  const curVal = select.value;
  select.replaceChildren();
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All Agencies";
  select.appendChild(allOpt);

  const groupPresets = [];
  if (!activeRegions.length || activeRegions.includes("US")) {
    groupPresets.push(
      { value: "market:pjm", label: "PJM Footprint (PJM + FERC & state orders)" },
      { value: "market:ercot", label: "Texas / ERCOT (ERCOT, PUCT, TCEQ)" },
      { value: "market:ferc-nerc", label: "Federal Grid & Nuclear (FERC, NERC, DOE, EIA, NRC, EPA, BPA)" },
      { value: "market:state-pucs", label: "US State PUCs (20 States, excl. TX/ERCOT)" }
    );
  }
  if (!activeRegions.length || activeRegions.includes("UK")) {
    groupPresets.push({ value: "market:uk", label: "United Kingdom (Ofgem, NESO, DSIT, DESNZ, FCA)" });
  }
  if (!activeRegions.length || activeRegions.includes("CA")) {
    groupPresets.push({ value: "market:ca", label: "Canada (AESO, IESO, Hydro-Québec, BC Hydro)" });
  }
  if (!activeRegions.length || activeRegions.includes("EU")) {
    groupPresets.push({ value: "market:eu", label: "European Union & Nordics (EC, ENTSO-E, ACER, CRU, ACM, BNetzA, Statnett, ESMA)" });
  }
  if (!activeRegions.length || activeRegions.includes("AU")) {
    groupPresets.push({ value: "market:au", label: "Australia (AEMC, AEMO, NSW Energy, ASIC)" });
  }
  if (!activeRegions.length || activeRegions.includes("APAC")) {
    groupPresets.push({ value: "market:apac", label: "Asia-Pacific (Singapore EMA/IMDA, Malaysia ST, Japan METI/OCCTO)" });
  }
  const optGroup = document.createElement("optgroup");
  optGroup.label = "Affected Markets";
  for (const gp of groupPresets) {
    const opt = document.createElement("option");
    opt.value = gp.value;
    opt.textContent = gp.label;
    optGroup.appendChild(opt);
  }
  select.appendChild(optGroup);

  // Group individual agencies by jurisdiction so dropdown scales cleanly to 50+ agencies
  const availRegions = getAvailableRegions();
  const byRegion = new Map();
  const otherAgencies = [];
  for (const agency of agencies) {
    const info = state.data.agenciesById.get(agency);
    const reg = info && info.region ? String(info.region).toUpperCase() : null;
    if (reg && availRegions.includes(reg)) {
      if (!byRegion.has(reg)) byRegion.set(reg, []);
      byRegion.get(reg).push(agency);
    } else {
      otherAgencies.push(agency);
    }
  }
  for (const code of availRegions) {
    const regList = byRegion.get(code) || [];
    if (!regList.length) continue;
    const regGroup = document.createElement("optgroup");
    regGroup.label = `${REGION_NAMES[code] || code} Agencies`;
    for (const agency of regList) {
      const opt = document.createElement("option");
      opt.value = agency;
      const info = state.data.agenciesById.get(agency);
      opt.textContent = info ? `${agency} — ${info.name}` : agency;
      regGroup.appendChild(opt);
    }
    select.appendChild(regGroup);
  }
  if (otherAgencies.length) {
    const otherGroup = document.createElement("optgroup");
    otherGroup.label = "Other / Secondary";
    for (const agency of otherAgencies) {
      const opt = document.createElement("option");
      opt.value = agency;
      const info = state.data.agenciesById.get(agency);
      opt.textContent = info ? `${agency} — ${info.name}` : agency;
      otherGroup.appendChild(opt);
    }
    select.appendChild(otherGroup);
  }

  const validValues = new Set(["all", ...agencies, ...groupPresets.map((g) => g.value)]);
  const nextVal = validValues.has(curVal) ? curVal : "all";
  select.value = nextVal;
  if (!validValues.has(state.filters.agency)) {
    state.filters.agency = "all";
  }
}

function initNewSinceLastVisit() {
  const prevVisit = safeStorageGet("cprw-lastVisit");
  const nowIso = new Date().toISOString();
  safeStorageSet("cprw-lastVisit", nowIso);

  if (!prevVisit || !state.loaded.events) return;

  // R0-8: Suppress NEW marks when previous visit was before launchDate, or >80% of items would be marked NEW
  const launchDate = (state.data.meta && state.data.meta.launchDate) || "2026-12-10";
  if (prevVisit.slice(0, 10) < launchDate) return;

  const newEventsCount = state.data.events.filter((e) => e.firstSeen && e.firstSeen > prevVisit).length;
  const newDeadlinesCount = state.data.deadlines.filter((d) => d.firstSeen && d.firstSeen > prevVisit).length;
  if (newEventsCount === 0 && newDeadlinesCount === 0) return;
  if (state.data.events.length > 0 && newEventsCount / state.data.events.length > 0.8) return;

  state.lastVisitIso = prevVisit;
  state.showNewMarks = true;

  const banner = document.getElementById("new-since-banner");
  if (!banner) return;
  banner.replaceChildren();
  const span = document.createElement("span");
  const dlPart = newDeadlinesCount > 0 ? ` and ${newDeadlinesCount} new deadline${newDeadlinesCount === 1 ? "" : "s"}` : "";
  span.textContent = `${newEventsCount} new development${newEventsCount === 1 ? "" : "s"}${dlPart} since your last visit on ${prevVisit.slice(0, 10)}.`;
  banner.appendChild(span);

  const actions = document.createElement("div");
  actions.className = "card-links";
  const showBtn = document.createElement("button");
  showBtn.type = "button";
  showBtn.className = "btn btn-outline btn-sm";
  showBtn.textContent = state.filters.onlyNew ? "Show all" : "Show only new";
  showBtn.addEventListener("click", () => {
    clearFocusRecord();
    state.filters.onlyNew = !state.filters.onlyNew;
    state.filters.sinceIso = state.filters.onlyNew ? state.lastVisitIso : null;
    state.page = 1;
    showBtn.textContent = state.filters.onlyNew ? "Show all" : "Show only new";
    updateMobileFilterCount();
    writeFiltersToHash();
    render();
  });
  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "btn btn-subtle btn-sm";
  dismissBtn.textContent = "Dismiss";
  dismissBtn.addEventListener("click", () => banner.classList.add("hidden"));
  actions.append(showBtn, dismissBtn);
  banner.appendChild(actions);
  banner.classList.remove("hidden");
}

function renderSitewideSearchStrip() {
  const host = document.getElementById("sitewide-search-strip");
  if (!host) return;
  const q = String(state.filters.query || "").trim();
  const isMonitor = state.view === "feed" || state.view === "dockets" || state.view === "deadlines";
  if (!q || !isMonitor) {
    host.classList.add("hidden");
    host.replaceChildren();
    return;
  }

  const countMatches = (arr, fn, idFn = (x) => x && x.id) =>
    Array.isArray(arr) ? dedupeRecordsById(arr.filter((x) => matchesSearch(fn(x), q)), idFn).length : 0;
  const wireN = countMatches(state.data.events, (e) => [e.title, e.summary, e.whyItMatters, e.agency, e.jurisdiction, e.docketId, ...(e.tags || [])]);
  const docketsN = countMatches(state.data.dockets, (d) => [d.title, d.docketNumber, d.summary, d.agency, d.jurisdiction, ...(d.tags || [])]);
  const dlN = countMatches(state.data.deadlines, (d) => [d.title, d.notes, d.agency, d.docketId, d.date]);
  const tariffsN = countMatches(
    state.data.matrix?.powerTariffsMatrix,
    (r) => [r.jurisdiction, r.regulator, r.docket, r.status, r.thresholdMw, r.minimumDemand, r.curtailmentColocation],
    (r) => r && (r.id || r.docket || r.jurisdiction)
  );
  const stressN = countMatches(
    state.data.stressRadar?.signals,
    (s) => [s.id, s.issuer, s.ticker, s.bucketLabel, s.headline, s.metric, s.detail, s.docketId, s.targetRef?.tranche, s.targetRef?.trancheLabel]
  );
  const creditN = Array.isArray(state.data.creditDeals?.deals)
    ? dedupeRecordsById(state.data.creditDeals.deals.filter((d) => Boolean(classifyCreditDealMatch(d, q)))).length
    : 0;
  const bdcN = countMatches(state.data.bdcPrivateCredit?.positions, (p) => [p.borrower, p.fund, p.fundLabel, p.tranche, p.spv, p.tierLabel, p.seniority, p.asc820, p.maturity]);
  const insN = countMatches(
    state.data.insurerScheduleD?.positions,
    (p) => [p.insurer, p.cusip, p.description, p.bucketLabel, p.naicDesignation, p.section, p.maturityDate],
    (p) => p && `${p.insurerId || p.insurer}:${p.cusip}`
  );
  const compsN = countMatches(
    state.data.dcLoansComps?.issuers,
    (r) => [r.ticker, r.issuer, r.cohort, r.revolverSecurity, r.revolverSpreadLabel, r.keyCovenant, r.jvNote, ...(r.gridRegions || [])],
    (r) => r && r.ticker
  );
  const researchItems = [
    ...getPublicResearchReports(state.data.research),
    ...getPublicResearchMemos(state.data.research),
  ];
  const researchN = countMatches(researchItems, (r) => [r.title, r.subtitle, r.summary, r.category, r.number]);

  const jumpWithInput = (inputId) => {
    setTimeout(() => {
      const inp = document.getElementById(inputId);
      if (inp) {
        inp.value = q;
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        inp.focus();
      }
    }, 30);
  };

  const buckets = [
    { id: "feed", label: "The Wire", n: wireN, active: state.view === "feed", go: () => { state.view = "feed"; clearFocusRecord(); state.page = 1; writeFiltersToHash(); render(); } },
    { id: "dockets", label: "Proceedings", n: docketsN, active: state.view === "dockets", go: () => { state.view = "dockets"; clearFocusRecord(); state.page = 1; writeFiltersToHash(); render(); } },
    { id: "deadlines", label: "Deadlines", n: dlN, active: state.view === "deadlines", go: () => { state.view = "deadlines"; clearFocusRecord(); state.page = 1; writeFiltersToHash(); render(); } },
    { id: "tariffs", label: "Power Tariffs", n: tariffsN, active: false, go: () => { state.view = "matrix"; state.matrixMode = "tariffs"; writeFiltersToHash(); render(); jumpWithInput("tariff-search-input"); } },
    { id: "stress", label: "Stress Radar", n: stressN, active: false, go: () => { state.view = "exposure"; state.exposureMode = "stress"; state.stressParams = { bucket: "", sev: "", q }; writeFiltersToHash(); render(); } },
    { id: "credit", label: "Credit Tape", n: creditN, active: false, go: () => { state.view = "exposure"; state.exposureMode = "credit"; state.creditParams = { q }; writeFiltersToHash(); render(); } },
    { id: "bdc", label: "BDC Tape", n: bdcN, active: false, go: () => { state.view = "exposure"; state.exposureMode = "bdc"; state.bdcParams = { q }; writeFiltersToHash(); render(); } },
    { id: "insurers", label: "Insurer Sched D", n: insN, active: false, go: () => { state.view = "exposure"; state.exposureMode = "insurers"; state.insurerParams = { q }; writeFiltersToHash(); render(); } },
    { id: "comps", label: "Issuer Comps", n: compsN, active: false, go: () => { state.view = "exposure"; state.exposureMode = "comps"; state.compsParams = { q }; writeFiltersToHash(); render(); } },
    { id: "research", label: "Research", n: researchN, active: false, go: () => { state.view = "research"; state.researchSub = "memos"; state.researchMarket = "all"; state.researchQuery = q; writeFiltersToHash(); render(); } },
  ];

  host.replaceChildren();
  const lbl = document.createElement("span");
  lbl.className = "sitewide-search-label";
  lbl.textContent = "Across site:";
  host.appendChild(lbl);
  for (const b of buckets) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip sitewide-search-pill${b.active ? " active" : ""}${b.n === 0 ? " is-zero" : ""}`;
    btn.textContent = `${b.label} (${b.n})`;
    btn.disabled = b.n === 0 && !b.active;
    btn.addEventListener("click", b.go);
    host.appendChild(btn);
  }
  host.classList.remove("hidden");
}

function announceMeta(text) {
  clearTimeout(metaAnnounceTimer);
  const el = document.getElementById("results-meta");
  if (el) el.textContent = text;
  renderSitewideSearchStrip();
}

function getActivePillar() {
  if (state.view === "overview") return "overview";
  if (state.view === "matrix") {
    return state.matrixMode === "venues" ? "compute" : "power";
  }
  if (state.view === "exposure" && state.exposureMode === "calculator" && state.calcSub === "hedge") {
    return state.calcOrigin === "compute" ? "compute" : "models";
  }
  if (state.view === "exposure" && state.exposureMode === "matrix") {
    return state.exposureOrigin === "power" || state.exposureOrigin === "compute" ? state.exposureOrigin : "lab";
  }
  if (state.view === "feed" || state.view === "dockets" || state.view === "deadlines") {
    return state.marketContext === "compute" ? "compute" : "power";
  }
  if (state.view === "issuer") {
    return "lab";
  }
  if (state.view === "exposure") {
    if (["shell_model", "gpu_spv", "insurer_rbc", "calculator"].includes(state.exposureMode)) {
      return "models";
    }
    return "lab";
  }
  if (state.view === "research") return "research";
  return "about";
}

function renderSubNav() {
  const host = document.getElementById("sub-nav-inner");
  if (!host) return;
  host.replaceChildren();

  const pillar = getActivePillar();
  const { events: hubEvents, dockets: hubDockets, deadlines: hubDeadlines } = getHubScopedBaseRecords();
  const evCount = state.loaded.events ? hubEvents.length : null;
  const dkCount = state.loaded.dockets ? hubDockets.length : null;
  const todayIso = new Date().toISOString().slice(0, 10);
  const dlCount = state.loaded.deadlines
    ? hubDeadlines.filter((d) => (d.status === "upcoming" || d.status === "extended") && d.date >= todayIso).length
    : null;
  const creditCount = Array.isArray(state.data.creditDeals?.deals) ? state.data.creditDeals.deals.length : null;
  const bdcCount = Array.isArray(state.data.bdcPrivateCredit?.positions) && state.data.bdcPrivateCredit.positions.length
    ? state.data.bdcPrivateCredit.positions.length
    : null;
  const insurerCount = Array.isArray(state.data.insurerScheduleD?.positions) && state.data.insurerScheduleD.positions.length
    ? state.data.insurerScheduleD.positions.length
    : null;
  const compsCount = Array.isArray(state.data.dcLoansComps?.issuers) && state.data.dcLoansComps.issuers.length
    ? state.data.dcLoansComps.issuers.length
    : null;

  let items = [];
  if (pillar === "overview") {
    const scrollOverview = (secId) => {
      const target = document.getElementById(secId);
      if (target) target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    };
    items = [
      { id: "sub-overview-indicators", label: "Indicators", href: "#overview", active: true, onClick: () => scrollOverview("overview-indicators") },
      { id: "sub-overview-questions", label: "Research questions", href: "#overview", active: false, onClick: () => scrollOverview("overview-questions") },
      { id: "sub-overview-recent", label: "Recent updates", href: "#overview", active: false, onClick: () => scrollOverview("overview-recent") },
    ];
  } else if (pillar === "power") {
    items = [
      { id: "sub-feed", label: "Wire", href: "#feed?market=power", count: evCount, countId: "stat-events", active: state.view === "feed", onClick: () => { state.marketContext = "power"; saveSelectedMarket("power"); state.view = "feed"; clearFocusRecord(); state.page = 1; populateStatsAndAgencies(); writeFiltersToHash(); render(); } },
      { id: "sub-dockets", label: "Proceedings", href: "#dockets?market=power", count: dkCount, countId: "stat-dockets", active: state.view === "dockets", onClick: () => { state.marketContext = "power"; saveSelectedMarket("power"); state.view = "dockets"; clearFocusRecord(); state.page = 1; populateStatsAndAgencies(); writeFiltersToHash(); render(); } },
      { id: "sub-deadlines", label: "Deadlines", href: "#deadlines?market=power", count: dlCount, countId: "stat-deadlines", active: state.view === "deadlines", onClick: () => { state.marketContext = "power"; saveSelectedMarket("power"); state.view = "deadlines"; clearFocusRecord(); state.page = 1; populateStatsAndAgencies(); writeFiltersToHash(); render(); } },
      { id: "sub-tariffs", label: "Tariffs", href: "#matrix", active: state.view === "matrix" && state.matrixMode === "tariffs", onClick: () => { state.marketContext = "power"; saveSelectedMarket("power"); state.view = "matrix"; state.matrixMode = "tariffs"; writeFiltersToHash(); render(); } },
      { id: "sub-signals", label: "Siting & Queues", href: "#matrix?mode=signals", active: state.view === "matrix" && state.matrixMode === "signals", onClick: () => { state.marketContext = "power"; saveSelectedMarket("power"); state.view = "matrix"; state.matrixMode = "signals"; writeFiltersToHash(); render(); } },
      { id: "sub-power-exposure", label: "Exposure Matrix", href: "#exposure?from=power", active: state.view === "exposure" && state.exposureMode === "matrix", onClick: () => { state.view = "exposure"; state.exposureMode = "matrix"; state.exposureOrigin = "power"; state.exposureLens = "all"; writeFiltersToHash(); render(); } },
    ];
  } else if (pillar === "compute") {
    items = [
      { id: "sub-feed", label: "Wire", href: "#feed?market=compute", count: evCount, countId: "stat-events", active: state.view === "feed", onClick: () => { state.marketContext = "compute"; saveSelectedMarket("compute"); state.view = "feed"; clearFocusRecord(); state.page = 1; populateStatsAndAgencies(); writeFiltersToHash(); render(); } },
      { id: "sub-dockets", label: "Proceedings", href: "#dockets?market=compute", count: dkCount, countId: "stat-dockets", active: state.view === "dockets", onClick: () => { state.marketContext = "compute"; saveSelectedMarket("compute"); state.view = "dockets"; clearFocusRecord(); state.page = 1; populateStatsAndAgencies(); writeFiltersToHash(); render(); } },
      { id: "sub-deadlines", label: "Deadlines", href: "#deadlines?market=compute", count: dlCount, countId: "stat-deadlines", active: state.view === "deadlines", onClick: () => { state.marketContext = "compute"; saveSelectedMarket("compute"); state.view = "deadlines"; clearFocusRecord(); state.page = 1; populateStatsAndAgencies(); writeFiltersToHash(); render(); } },
      { id: "sub-venues", label: "Trading Venues", href: "#matrix?sub=venues", active: state.view === "matrix" && state.matrixMode === "venues", onClick: () => { state.marketContext = "compute"; saveSelectedMarket("compute"); state.view = "matrix"; state.matrixMode = "venues"; writeFiltersToHash(); render(); } },
      { id: "sub-hedge", label: "Hedge Simulator", href: "#exposure?mode=calculator&sub=hedge&market=compute", active: state.view === "exposure" && state.exposureMode === "calculator" && state.calcSub === "hedge", onClick: () => { state.marketContext = "compute"; saveSelectedMarket("compute"); state.view = "exposure"; state.exposureMode = "calculator"; state.calcSub = "hedge"; state.calcOrigin = "compute"; state.fromDocketId = null; state.calcParams = { ...state.calcParams, sub: "hedge" }; writeFiltersToHash(); render(); } },
      { id: "sub-compute-exposure", label: "Exposure Matrix", href: "#exposure?lens=derivatives&from=compute", active: state.view === "exposure" && state.exposureMode === "matrix", onClick: () => { state.view = "exposure"; state.exposureMode = "matrix"; state.exposureOrigin = "compute"; state.exposureLens = "derivatives"; writeFiltersToHash(); render(); } },
    ];
  } else if (pillar === "lab") {
    const stressElevated = state.data.stressRadar && state.data.stressRadar.summary
      ? state.data.stressRadar.summary.elevatedSignals
      : null;
    const stressTotal = state.data.stressRadar && state.data.stressRadar.summary
      ? state.data.stressRadar.summary.totalSignals
      : null;
    const dossierNavItems = getEnabledIssuerDossiers().map((cfg) => ({
      id: cfg.navId,
      label: cfg.navLabel,
      href: `#issuer/${encodeURIComponent(cfg.groupId)}`,
      title: cfg.navTitle,
      active: state.view === "issuer" && state.issuerGroupId === cfg.groupId,
      onClick: () => {
        state.view = "issuer";
        state.issuerGroupId = cfg.groupId;
        state.issuerParams = {};
        writeFiltersToHash();
        render();
      },
    }));
    items = [
      { id: "sub-stress", label: "Stress Radar", href: "#exposure?mode=stress", count: stressElevated !== null ? `${stressElevated} elevated` : null, title: stressTotal !== null ? `${stressElevated} elevated of ${stressTotal} total stress signals` : "", active: state.view === "exposure" && state.exposureMode === "stress", onClick: () => { state.view = "exposure"; state.exposureMode = "stress"; state.stressParams = {}; writeFiltersToHash(); render(); } },
      ...dossierNavItems,
      { id: "sub-credit", label: "Financing Deals", href: "#exposure?mode=credit", count: creditCount, title: "SEC EDGAR AI Infrastructure Credit Tape", active: state.view === "exposure" && state.exposureMode === "credit", onClick: () => { state.view = "exposure"; state.exposureMode = "credit"; state.creditParams = {}; writeFiltersToHash(); render(); } },
      { id: "sub-bdc", label: "BDC Holdings", href: "#exposure?mode=bdc", count: bdcCount, title: "Private-Credit BDC Tape (ASC 820 Marks)", active: state.view === "exposure" && state.exposureMode === "bdc", onClick: () => { state.view = "exposure"; state.exposureMode = "bdc"; state.bdcParams = {}; writeFiltersToHash(); render(); } },
      { id: "sub-insurers", label: "Insurer Holdings", href: "#exposure?mode=insurers", count: insurerCount, title: "Life-Insurer NAIC Schedule D Tape", active: state.view === "exposure" && state.exposureMode === "insurers", onClick: () => { state.view = "exposure"; state.exposureMode = "insurers"; state.insurerParams = {}; writeFiltersToHash(); render(); } },
      { id: "sub-comps", label: "Issuer Comparisons", href: "#exposure?mode=comps", count: compsCount, title: "9-Issuer Consolidated Debt, Revolvers & 2026 Bridges", active: state.view === "exposure" && state.exposureMode === "comps", onClick: () => { state.view = "exposure"; state.exposureMode = "comps"; state.compsParams = {}; writeFiltersToHash(); render(); } },
      { id: "sub-exposure", label: "Exposure Matrix", href: "#exposure?lens=lender", title: "Lender / Project Finance Exposure Matrix", active: state.view === "exposure" && state.exposureMode === "matrix", onClick: () => { state.view = "exposure"; state.exposureMode = "matrix"; state.exposureOrigin = "lab"; state.exposureLens = "lender"; writeFiltersToHash(); render(); } },
    ];
  } else if (pillar === "models") {
    items = [
      { id: "sub-shell-model", label: "Powered Shell", href: "#exposure?mode=shell_model", active: state.exposureMode === "shell_model", onClick: () => { state.view = "exposure"; state.exposureMode = "shell_model"; state.fromDocketId = null; writeFiltersToHash(); render(); } },
      { id: "sub-gpu-spv", label: "GPU SPV", href: "#exposure?mode=gpu_spv", active: state.exposureMode === "gpu_spv", onClick: () => { state.view = "exposure"; state.exposureMode = "gpu_spv"; writeFiltersToHash(); render(); } },
      { id: "sub-models-hedge", label: "GPU Hedge & DSCR", href: "#exposure?mode=calculator&sub=hedge&from=models", active: state.exposureMode === "calculator" && state.calcSub === "hedge", onClick: () => { state.view = "exposure"; state.exposureMode = "calculator"; state.calcSub = "hedge"; state.calcOrigin = "models"; state.fromDocketId = null; state.calcParams = { ...state.calcParams, sub: "hedge" }; writeFiltersToHash(); render(); } },
      { id: "sub-calc-tariff", label: "Utility Collateral", href: "#exposure?mode=calculator", active: state.exposureMode === "calculator" && state.calcSub !== "hedge", onClick: () => { state.view = "exposure"; state.exposureMode = "calculator"; state.calcSub = "tariff"; state.calcOrigin = "models"; state.fromDocketId = null; state.calcParams = { ...state.calcParams, sub: "tariff" }; writeFiltersToHash(); render(); } },
      { id: "sub-insurer-rbc", label: "Insurer RBC", href: "#exposure?mode=insurer_rbc", active: state.exposureMode === "insurer_rbc", onClick: () => { state.view = "exposure"; state.exposureMode = "insurer_rbc"; writeFiltersToHash(); render(); } },
    ];
  } else if (pillar === "research") {
    const publicMemoCount = getPublicResearchMemos(state.data.research).length;
    const publicReportCount = getPublicResearchReports(state.data.research).length;
    const publicNotesCount = getPublicResearchNotes(state.data.research).length;
    const researchBreakdown =
      publicReportCount > 0 || publicMemoCount > 0
        ? `${publicReportCount} ${publicReportCount === 1 ? "report" : "reports"}${publicMemoCount > 0 ? ` · ${publicMemoCount} ${publicMemoCount === 1 ? "scenario" : "scenarios"}` : ""}`
        : null;
    const briefsCount = Array.isArray(state.data.briefs?.briefs) && state.data.briefs.briefs.length
      ? state.data.briefs.briefs.length
      : null;
    items = [
      { id: "sub-memos", label: "Reports & Scenarios", href: "#research", count: researchBreakdown, active: state.researchSub === "memos", onClick: () => { state.view = "research"; state.researchSub = "memos"; state.researchMarket = "all"; writeFiltersToHash(); render(); } },
      { id: "sub-notes", label: "Research Notes", href: "#research?sub=notes", count: publicNotesCount || null, active: state.researchSub === "notes", onClick: () => { state.view = "research"; state.researchSub = "notes"; state.researchMarket = "all"; writeFiltersToHash(); render(); } },
      { id: "sub-briefs", label: "Monday Briefs", href: "#research?sub=briefs", count: briefsCount, active: state.researchSub === "briefs", onClick: () => { state.view = "research"; state.researchSub = "briefs"; writeFiltersToHash(); render(); } },
      { id: "sub-data", label: "Open Data", href: "#research?sub=data", active: state.researchSub === "data", onClick: () => { state.view = "research"; state.researchSub = "data"; writeFiltersToHash(); render(); } },
      { id: "sub-methodology", label: "Methodology", href: "#about/sources", active: false, onClick: () => { state.view = "about"; state.aboutTab = "sources"; state.focusAboutSection = "sources"; writeFiltersToHash(); render(); } },
    ];
  } else {
    items = [
      { id: "sub-about-how", label: "How it's built", href: "#about/how-its-built", active: state.aboutTab === "how-its-built", onClick: () => { state.view = "about"; state.aboutTab = "how-its-built"; state.focusAboutSection = null; writeFiltersToHash(); render(); } },
      { id: "sub-about-roles", label: "Playbooks", href: "#about/roles", active: state.aboutTab === "roles", onClick: () => { state.view = "about"; state.aboutTab = "roles"; state.focusAboutSection = null; writeFiltersToHash(); render(); } },
      { id: "sub-about-sources", label: "Methodology & Labels", href: "#about/sources", active: state.aboutTab === "sources", onClick: () => { state.view = "about"; state.aboutTab = "sources"; state.focusAboutSection = null; writeFiltersToHash(); render(); } },
      { id: "sub-about-directory", label: "Source Directory", href: "#about/directory", active: state.aboutTab === "directory", onClick: () => { state.view = "about"; state.aboutTab = "directory"; state.focusAboutSection = null; writeFiltersToHash(); render(); } },
      { id: "sub-about-health", label: "Source Health & Pulse", href: "#about/health", active: state.aboutTab === "health", onClick: () => { state.view = "about"; state.aboutTab = "health"; state.focusAboutSection = null; writeFiltersToHash(); render(); } },
      { id: "sub-about-changelog", label: "Changelog", href: "#about/changelog", active: state.aboutTab === "changelog", onClick: () => { state.view = "about"; state.aboutTab = "changelog"; state.focusAboutSection = null; writeFiltersToHash(); render(); } },
    ];
  }

  let activeSubEl = null;
  for (const item of items) {
    const a = document.createElement("a");
    a.href = item.href;
    a.id = item.id;
    a.className = `sub-nav-tab${item.active ? " active" : ""}`;
    if (item.title) a.title = item.title;
    if (item.active) {
      a.setAttribute("aria-current", "page");
      activeSubEl = a;
    }
    a.appendChild(document.createTextNode(item.label));
    if (item.count !== null && item.count !== undefined) {
      const cnt = document.createElement("span");
      cnt.className = "nav-count";
      if (item.countId) cnt.id = item.countId;
      cnt.textContent = String(item.count);
      a.appendChild(cnt);
    }
    a.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      item.onClick();
    });
    host.appendChild(a);
  }
  if (activeSubEl && typeof activeSubEl.scrollIntoView === "function" && window.innerWidth <= 768) {
    requestAnimationFrame(() => {
      try {
        activeSubEl.scrollIntoView({ inline: "nearest", block: "nearest" });
      } catch {
        // Ignore
      }
    });
  }
}

function syncNavAndDisabledControls() {
  const activePillar = getActivePillar();
  for (const tab of document.querySelectorAll(".nav-tab")) {
    const active = tab.dataset.pillar === activePillar;
    tab.classList.toggle("active", active);
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  const aboutHdr = document.getElementById("header-about-link");
  if (aboutHdr) {
    aboutHdr.classList.toggle("is-active", activePillar === "about");
  }
  renderSubNav();

  const filterBar = document.getElementById("filter-bar");
  const hideFilters = state.view === "overview" || state.view === "exposure" || state.view === "issuer" || state.view === "matrix" || state.view === "research" || state.view === "about";
  filterBar.classList.toggle("hidden", hideFilters);

  const briefingBand = document.getElementById("briefing-band");
  if (briefingBand) {
    briefingBand.classList.toggle("hidden", state.view !== "feed" || !state.loaded.events);
  }

  const wireHeaderRow = document.getElementById("wire-header-row");
  if (wireHeaderRow) {
    wireHeaderRow.classList.toggle("hidden", state.view !== "feed");
  }

  const densityToggle = document.getElementById("density-toggle");
  if (densityToggle) {
    densityToggle.classList.toggle("hidden", state.view !== "feed");
  }

  const wireHeading = document.getElementById("wire-heading");
  const wireSub = document.getElementById("wire-sub");
  if (wireHeading && wireSub) {
    if (state.filters.sector === "all") {
      wireHeading.textContent = "All Markets — The Wire";
      wireSub.textContent = "Combined chronological regulatory filings across Power & Compute markets";
    } else if (state.marketContext === "compute") {
      wireHeading.textContent = state.filters.directOnly ? "Compute Markets (Direct) — The Wire" : "Compute Markets — The Wire";
      wireSub.textContent = "GPU futures, compute derivatives rules, export controls & cross-market grid impacts";
    } else {
      wireHeading.textContent = "Power Markets — The Wire";
      wireSub.textContent = "Utility tariffs, interconnection queues, ISO/RTO orders & power grid proceedings";
    }
  }

  const creditTab = document.querySelector('.nav-tab[data-pillar="lab"]');
  if (creditTab) {
    creditTab.setAttribute("href", "#exposure?mode=stress");
  }

  const isDeadlines = state.view === "deadlines";
  const isFeed = state.view === "feed";
  const impactSelect = document.getElementById("impact-select");
  const recencySelect = document.getElementById("recency-select");
  const optBridge = document.getElementById("opt-sector-bridge");
  if (impactSelect) {
    impactSelect.disabled = isDeadlines;
    impactSelect.classList.toggle("hidden", isDeadlines);
    impactSelect.setAttribute("aria-disabled", isDeadlines ? "true" : "false");
    impactSelect.title = isDeadlines ? "Not applicable here" : "";
  }
  if (recencySelect) {
    recencySelect.disabled = !isFeed;
    recencySelect.classList.toggle("hidden", !isFeed);
    recencySelect.setAttribute("aria-disabled", !isFeed ? "true" : "false");
    recencySelect.title = !isFeed ? "Applies to Regulatory Feed" : "Filter events published in the last 7 or 30 days";
  }
  if (optBridge) {
    optBridge.disabled = false;
  }
}

function scrollAndFocusTarget(elemId) {
  const target = document.getElementById(elemId);
  if (target) {
    // R1-6: Use block: "start" + scroll-margin-top: 56px so title stays visible on mobile
    target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    target.focus({ preventScroll: true });
  } else {
    const alertBox = document.getElementById("not-found-alert");
    if (alertBox) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      alertBox.focus({ preventScroll: true });
    }
  }
}

function renderSharedWatchlistBanner() {
  const banner = document.getElementById("shared-watchlist-banner");
  if (!banner) return;
  if (!state.sharedWatchlist || countWatchlist(state.sharedWatchlist) === 0) {
    banner.classList.add("hidden");
    banner.replaceChildren();
    return;
  }
  const n = countWatchlist(state.sharedWatchlist);
  banner.replaceChildren();
  const msg = document.createElement("span");
  msg.textContent = `Viewing shared watchlist (${n} item${n === 1 ? "" : "s"}).`;
  const actions = document.createElement("div");
  actions.className = "card-links";
  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "btn btn-primary btn-sm";
  saveBtn.id = "save-shared-watchlist-btn";
  saveBtn.textContent = "Save to My Watchlist";
  saveBtn.addEventListener("click", () => {
    const merged = mergeWatchlists(loadWatchlist(), state.sharedWatchlist);
    saveWatchlist(merged);
    state.sharedWatchlist = null;
    state.filters.watchlistOnly = true;
    writeFiltersToHash();
    render();
  });
  const exitBtn = document.createElement("button");
  exitBtn.type = "button";
  exitBtn.className = "btn btn-subtle btn-sm";
  exitBtn.textContent = "Exit shared view";
  exitBtn.addEventListener("click", () => {
    state.sharedWatchlist = null;
    state.filters.watchlistOnly = false;
    writeFiltersToHash();
    render();
  });
  actions.append(saveBtn, exitBtn);
  banner.append(msg, actions);
  banner.classList.remove("hidden");
}

function renderWatchlistPopover() {
  const btn = document.getElementById("watchlist-btn");
  const badge = document.getElementById("watchlist-count-badge");
  const pop = document.getElementById("watchlist-popover");
  if (!btn || !pop) return;

  const wl = getActiveWatchlist();
  const total = countWatchlist(wl);
  btn.classList.toggle("is-active", Boolean(state.filters.watchlistOnly || state.sharedWatchlist));
  if (badge) {
    badge.textContent = String(total);
    badge.classList.toggle("hidden", total === 0);
  }

  pop.replaceChildren();
  const head = document.createElement("div");
  head.className = "watchlist-pop-head";
  const title = document.createElement("span");
  title.className = "popover-heading";
  title.textContent = state.sharedWatchlist ? `Shared Watchlist (${total})` : `My Watchlist (${total})`;
  head.appendChild(title);
  if (total > 0 && !state.sharedWatchlist) {
    const clr = document.createElement("button");
    clr.type = "button";
    clr.className = "btn btn-subtle btn-sm";
    clr.textContent = "Clear";
    clr.addEventListener("click", (e) => {
      e.stopPropagation();
      clearWatchlist();
      state.filters.watchlistOnly = false;
      writeFiltersToHash();
      render();
    });
    head.appendChild(clr);
  }
  pop.appendChild(head);

  if (total === 0) {
    const empty = document.createElement("p");
    empty.className = "watchlist-empty-msg";
    empty.textContent = "Click ☆ Watch on any Proceeding, Power Tariff, or Credit Tape issuer to pin items here for custom filtering and .ics calendar export.";
    pop.appendChild(empty);
    const quickLinks = document.createElement("div");
    quickLinks.className = "watchlist-empty-links";
    for (const [href, lbl] of [
      ["#dockets?market=power", "Proceedings"],
      ["#matrix", "Power Tariffs"],
      ["#exposure?mode=credit", "Credit Tape"],
    ]) {
      const ql = document.createElement("a");
      ql.className = "btn btn-outline btn-sm";
      ql.href = href;
      ql.textContent = lbl;
      ql.addEventListener("click", () => closeAllPopovers(false));
      quickLinks.appendChild(ql);
    }
    pop.appendChild(quickLinks);
    return;
  }

  const list = document.createElement("div");
  list.className = "watchlist-pop-list";
  const addRow = (kind, id, label, href) => {
    const row = document.createElement("div");
    row.className = "watchlist-pop-item";
    const a = document.createElement("a");
    a.className = "watchlist-pop-link";
    a.href = href;
    const kSpan = document.createElement("span");
    kSpan.className = "watchlist-pop-kind";
    kSpan.textContent = kind === "dockets" ? "DOCKET" : kind === "tariffs" ? "TARIFF" : "ISSUER";
    a.append(kSpan, document.createTextNode(label));
    a.addEventListener("click", () => closeAllPopovers(false));
    row.appendChild(a);
    if (!state.sharedWatchlist) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "watchlist-pop-remove";
      rm.textContent = "×";
      rm.setAttribute("aria-label", `Remove ${label} from watchlist`);
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleWatchItem(kind, id);
      });
      row.appendChild(rm);
    }
    list.appendChild(row);
  };

  for (const did of wl.dockets) {
    const dk = state.data.docketsById.get(did);
    addRow("dockets", did, dk ? `${dk.agency} · ${dk.docketNumber || dk.title}` : did, `#dockets/${encodeURIComponent(did)}`);
  }
  for (const tid of wl.tariffs) {
    const dk = state.data.docketsById.get(tid);
    addRow("tariffs", tid, dk ? `${dk.jurisdiction} (${dk.docketNumber})` : tid, "#matrix");
  }
  for (const ticker of wl.issuers) {
    addRow("issuers", ticker, ticker, `#exposure?mode=credit&q=${encodeURIComponent(ticker)}`);
  }
  pop.appendChild(list);

  const actions = document.createElement("div");
  actions.className = "watchlist-pop-actions";

  const filterBtn = document.createElement("button");
  filterBtn.type = "button";
  filterBtn.id = "watchlist-filter-toggle-btn";
  filterBtn.className = `btn ${state.filters.watchlistOnly ? "btn-primary" : "btn-outline"} btn-sm btn-block`;
  filterBtn.textContent = state.filters.watchlistOnly ? "✓ Filtering Wire & Deadlines" : "Filter Wire & Deadlines to Watchlist";
  filterBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.filters.watchlistOnly = !state.filters.watchlistOnly;
    if (state.filters.watchlistOnly && !["feed", "dockets", "deadlines"].includes(state.view)) {
      state.view = "feed";
    }
    clearFocusRecord();
    state.page = 1;
    writeFiltersToHash();
    closeAllPopovers(false);
    render();
  });
  actions.appendChild(filterBtn);

  const rowBtns = document.createElement("div");
  rowBtns.className = "watchlist-pop-row";

  const todayIso = new Date().toISOString().slice(0, 10);
  const matchedUpcoming = state.data.deadlines.filter(
    (dl) => (dl.status === "upcoming" || dl.status === "extended") && dl.date >= todayIso && matchesWatchlistDeadline(dl, state.data.docketsById, wl)
  );
  const icsBtn = document.createElement("button");
  icsBtn.type = "button";
  icsBtn.id = "watchlist-export-ics-btn";
  icsBtn.className = "btn btn-outline btn-sm";
  icsBtn.textContent = `Export .ics (${matchedUpcoming.length})`;
  icsBtn.disabled = matchedUpcoming.length === 0;
  icsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    downloadMultiDeadlineIcs(matchedUpcoming, `regwatch-watchlist-${todayIso}.ics`);
  });

  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.id = "watchlist-copy-link-btn";
  shareBtn.className = "btn btn-outline btn-sm";
  shareBtn.textContent = "Copy share link";
  shareBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const encoded = encodeWatchlistParam(wl);
    const shareUrl = `${window.location.origin}${window.location.pathname}#feed?watch=${encodeURIComponent(encoded)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      shareBtn.textContent = "Link copied!";
      setTimeout(() => { shareBtn.textContent = "Copy share link"; }, 1800);
    } catch {
      window.location.hash = `#feed?watch=${encodeURIComponent(encoded)}`;
    }
  });

  rowBtns.append(icsBtn, shareBtn);
  actions.appendChild(rowBtns);
  pop.appendChild(actions);
}

function render() {
  renderJurisdictionPopover();
  renderWatchlistPopover();
  renderSharedWatchlistBanner();
  renderActiveFilterChips();
  syncNavAndDisabledControls();
  const container = document.getElementById("view-container");
  container.replaceChildren();
  const isLocalhost = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  const activeRegions = state.filters.regions || [];
  const { events: hubEvents, dockets: hubDockets, deadlines: hubDeadlines } = getHubScopedBaseRecords();
  const activeBriefMarket = state.filters.sector === "all" ? "all" : state.marketContext;

  if (state.view === "overview") {
    container.appendChild(
      renderOverviewView(state.data, state.loaded, {
        preferredStartView: loadPreferredStartView(),
        onPreferredStartViewChange: (nextPref) => {
          savePreferredStartView(nextPref);
          render();
        },
        onFocusGlobalSearch: () => globalSearchController?.focus(),
        onRetry: () => boot(),
      })
    );
  } else if (state.view === "issuer") {
    container.appendChild(
      renderIssuerDossierView(state.issuerGroupId || "coreweave", state.data, {
        params: state.issuerParams || {},
        loaded: state.loaded,
        errors: state.errors,
        onParamsChange: (nextP, { replace = false } = {}) => {
          state.issuerParams = nextP || {};
          writeFiltersToHash({ replace });
        },
        onSwitchIssuer: (nextGroupId) => {
          state.view = "issuer";
          state.issuerGroupId = nextGroupId;
          state.issuerParams = {};
          writeFiltersToHash({ replace: false });
          render();
        },
        onRetry: () => boot(),
      })
    );
  } else if (state.view === "feed") {
    if (!state.loaded.events) {
      document.getElementById("results-meta").textContent = "";
      container.appendChild(
        renderLoadError(`Unable to load regulatory events (${state.errors.events || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }

    const briefingBand = document.getElementById("briefing-band");
    renderBriefingBand(briefingBand, {
      events: hubEvents,
      deadlines: hubDeadlines,
      schema: state.data.schema,
      selectedRegions: activeRegions,
      selectedMarket: activeBriefMarket,
      directOnly: Boolean(state.filters.directOnly),
      onSelectEvent: (eventId) => {
        state.view = "feed";
        state.focusEventId = eventId;
        state.focusDocketId = null;
        state.page = 1;
        state.filters = defaultFilters(true);
        syncFilterInputsFromState();
        commitHash(`#feed/${encodeURIComponent(eventId)}`);
        render();
      },
      onSelectDocket: (docketId) => {
        state.view = "dockets";
        state.focusDocketId = docketId;
        state.focusEventId = null;
        state.page = 1;
        state.filters = defaultFilters(true);
        syncFilterInputsFromState();
        commitHash(`#dockets/${encodeURIComponent(docketId)}`);
        render();
      },
      onViewDeadlines: () => {
        state.view = "deadlines";
        clearFocusRecord();
        state.page = 1;
        state.filters = defaultFilters(true);
        syncFilterInputsFromState();
        writeFiltersToHash();
        render();
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      },
    });

    const { events: filtered } = getFilteredRecords();
    const PAGE_SIZE = 50;
    if (state.focusEventId) {
      const targetIdx = filtered.findIndex((e) => e.id === state.focusEventId);
      if (targetIdx >= 0) {
        state.page = Math.floor(targetIdx / PAGE_SIZE) + 1;
      }
    }
    const scopeParts = [];
    if (activeBriefMarket !== "all") {
      scopeParts.push(
        activeBriefMarket === "compute"
          ? state.filters.directOnly ? "Compute Direct" : "Compute + Bridge"
          : "Power"
      );
    }
    if (activeRegions.length) scopeParts.push(activeRegions.join(" + "));
    const scopeSuffix = scopeParts.length ? ` (${scopeParts.join(" · ")})` : "";
    announceMeta(`Showing ${filtered.length} of ${hubEvents.length} regulatory developments${scopeSuffix}`);
    container.appendChild(
      renderFeedView(filtered, state.data.docketsById, state.data.schema, {
        page: state.page,
        density: state.density,
        lastVisitIso: getEffectiveSinceIso(),
        showNewMarks: state.showNewMarks || Boolean(state.filters.sinceIso),
        focusEventId: state.focusEventId,
        agenciesById: state.data.agenciesById,
        onPageChange: (nextPage) => {
          state.page = nextPage;
          render();
          window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
        },
      })
    );
    if (state.focusEventId) scrollAndFocusTarget(`event-${state.focusEventId}`);
  } else if (state.view === "dockets") {
    if (!state.loaded.dockets) {
      document.getElementById("results-meta").textContent = "";
      container.appendChild(
        renderLoadError(`Unable to load proceedings (${state.errors.dockets || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    const { dockets: filtered } = getFilteredRecords();
    const scopeSuffix = activeRegions.length ? ` (${activeRegions.join(" + ")})` : "";
    announceMeta(`Showing ${filtered.length} of ${hubDockets.length} tracked proceedings${scopeSuffix}`);
    container.appendChild(
      renderDocketsView(
        filtered,
        state.data.events,
        state.data.schema,
        state.data.meta,
        state.data.agenciesById,
        state.focusDocketId,
        state.data.docketsById
      )
    );
    if (state.focusDocketId) scrollAndFocusTarget(`docket-${state.focusDocketId}`);
  } else if (state.view === "deadlines") {
    if (!state.loaded.deadlines) {
      document.getElementById("results-meta").textContent = "";
      container.appendChild(
        renderLoadError(`Unable to load deadlines (${state.errors.deadlines || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    const { deadlines: filtered } = getFilteredRecords();
    const todayIso = new Date().toISOString().slice(0, 10);
    const upCount = filtered.filter((d) => (d.status === "upcoming" || d.status === "extended") && d.date >= todayIso).length;
    const closedCount = filtered.length - upCount;
    const scopeSuffix = activeRegions.length ? ` (${activeRegions.join(" + ")})` : "";
    announceMeta(`Showing ${upCount} upcoming · ${closedCount} completed/closed tracked deadlines${scopeSuffix}`);
    container.appendChild(
      renderDeadlinesView(filtered, state.data.docketsById, state.data.schema, state.data.agenciesById, {
        layout: state.deadlinesLayout,
        onLayoutChange: (nextLayout) => {
          state.deadlinesLayout = nextLayout;
          writeFiltersToHash();
        },
      })
    );
  } else if (state.view === "exposure") {
    if (!state.loaded.matrix) {
      container.appendChild(
        renderLoadError(`Unable to load exposure matrix (${state.errors.matrix || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    container.appendChild(
      renderExposureView(state.data.matrix, state.data.docketsById, {
        mode: state.exposureMode,
        calcParams: { ...state.calcParams, sub: state.calcSub },
        shellParams: state.shellParams || {},
        gpuSpvParams: state.gpuSpvParams || {},
        insurerRbcParams: state.insurerRbcParams || {},
        stressParams: state.stressParams || {},
        bdcParams: state.bdcParams || {},
        creditParams: state.creditParams || {},
        insurerParams: state.insurerParams || {},
        compsParams: state.compsParams || {},
        fromDocketId: state.fromDocketId,
        creditDeals: state.data.creditDeals,
        events: state.data.events,
        bdcPrivateCredit: state.data.bdcPrivateCredit,
        insurerScheduleD: state.data.insurerScheduleD,
        dcLoansComps: state.data.dcLoansComps,
        stressRadar: state.data.stressRadar,
        activeLens: state.exposureLens,
        statusFilter: state.exposureStatus,
        riskFilter: state.exposureRisk,
        selectedRegions: activeRegions,
        onModeChange: (nextMode) => {
          if (nextMode === "calculator_hedge") {
            state.exposureMode = "calculator";
            state.calcSub = "hedge";
            state.calcOrigin = "models";
            state.calcParams = { ...state.calcParams, sub: "hedge" };
          } else {
            state.exposureMode = ["matrix", "calculator", "credit", "stress", "bdc", "insurers", "comps", "shell_model", "gpu_spv", "insurer_rbc"].includes(nextMode) ? nextMode : "matrix";
          }
          writeFiltersToHash();
          render();
        },
        onStressParamsChange: (nextP, { replace = false } = {}) => {
          state.stressParams = nextP || {};
          writeFiltersToHash({ replace });
        },
        onBdcParamsChange: (nextP, { replace = false } = {}) => {
          state.bdcParams = nextP || {};
          writeFiltersToHash({ replace });
        },
        onCreditParamsChange: (nextP, { replace = false } = {}) => {
          state.creditParams = nextP || {};
          writeFiltersToHash({ replace });
        },
        onInsurerParamsChange: (nextP, { replace = false } = {}) => {
          state.insurerParams = nextP || {};
          writeFiltersToHash({ replace });
        },
        onCompsParamsChange: (nextP, { replace = false } = {}) => {
          state.compsParams = nextP || {};
          writeFiltersToHash({ replace });
        },
        onShellParamsChange: (nextShellParams) => {
          state.shellParams = nextShellParams || {};
          writeFiltersToHash({ replace: true });
        },
        onGpuSpvParamsChange: (nextGpuSpvParams) => {
          state.gpuSpvParams = nextGpuSpvParams || {};
          writeFiltersToHash({ replace: true });
        },
        onInsurerRbcParamsChange: (nextInsurerRbcParams) => {
          state.insurerRbcParams = nextInsurerRbcParams || {};
          writeFiltersToHash({ replace: true });
        },
        onCalcSubChange: (nextSub) => {
          state.calcSub = nextSub === "hedge" ? "hedge" : "tariff";
          state.calcParams = { ...state.calcParams, sub: state.calcSub };
          writeFiltersToHash();
          renderSubNav();
        },
        onCalcParamsChange: (nextParams) => {
          state.calcParams = nextParams || {};
          if (nextParams && nextParams.sub) state.calcSub = nextParams.sub;
          writeFiltersToHash({ replace: true });
        },
        onLensChange: (nextLens) => {
          state.exposureLens = nextLens;
          writeFiltersToHash();
        },
        onFilterChange: ({ status, risk }) => {
          if (status !== undefined) state.exposureStatus = status;
          if (risk !== undefined) state.exposureRisk = risk;
          writeFiltersToHash();
        },
      })
    );
  } else if (state.view === "matrix") {
    if (!state.loaded.matrix) {
      container.appendChild(
        renderLoadError(`Unable to load venue & tariff board (${state.errors.matrix || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    container.appendChild(
      renderMatrixView(state.data.matrix, state.data.docketsById, state.data.schema, {
        mode: state.matrixMode,
        marketSignals: state.data.marketSignals,
        selectedRegions: activeRegions,
        statusFilter: state.matrixStatus,
        onModeChange: (nextMode) => {
          state.matrixMode = ["tariffs", "venues", "signals"].includes(nextMode) ? nextMode : "tariffs";
          writeFiltersToHash();
          render();
        },
        onStatusChange: (nextStatus) => {
          state.matrixStatus = nextStatus;
          writeFiltersToHash();
        },
      })
    );
  } else if (state.view === "research") {
    if (state.researchSub === "data") {
      container.appendChild(renderOpenDataView(state.data));
    } else if (state.researchSub === "briefs") {
      container.appendChild(renderMondayBriefsView(state.data.briefs));
    } else {
      container.appendChild(
        renderResearchView(state.data.research, state.data.docketsById, {
          selectedRegions: activeRegions,
          selectedMarket: state.researchMarket,
          searchQuery: state.researchQuery,
          briefsData: state.data.briefs,
          notesOnly: state.researchSub === "notes",
          onMarketChange: (nextMkt) => {
            state.researchMarket = nextMkt;
            writeFiltersToHash();
            render();
          },
          onClearSearch: () => {
            state.researchQuery = "";
            writeFiltersToHash();
            render();
          },
        })
      );
    }
  } else if (state.view === "about") {
    container.appendChild(
      renderAboutView(state.data.status, state.data.changelog, {
        activeTab: state.aboutTab,
        meta: state.data.meta,
        sources: state.data.sources,
        sourceCatalog: state.data.sourceCatalog,
        rawEvents: state.data.rawEvents,
        rawDeadlines: state.data.rawDeadlines,
        schema: state.data.schema,
        onOpenDirectory: () => {
          state.view = "about";
          state.aboutTab = "directory";
          state.focusAboutSection = null;
          writeFiltersToHash();
          render();
        },
        onOpenGuide: () => onboardingController?.openGuide(),
        onStartTour: (triggerEl) => onboardingController?.startTour(triggerEl),
        onOpenGlossary: (triggerEl) => glossaryController?.openGlossary(triggerEl),
        events: state.data.events,
        filters: state.filters,
        onApplyMarketFilter: (patch) => {
          state.view = "feed";
          state.focusEventId = null;
          state.focusDocketId = null;
          state.page = 1;
          const nextRegions = Array.isArray(patch.regions) ? patch.regions : [];
          if (patch.sector === "compute" || patch.sector === "power") {
            state.marketContext = patch.sector;
            saveSelectedMarket(patch.sector);
          }
          state.filters = {
            query: "",
            regions: nextRegions,
            sector: patch.sector === "bridge" ? "bridge" : "hub",
            directOnly: false,
            agency: patch.agency !== undefined ? patch.agency : "all",
            impact: "all",
            days: "all",
            onlyNew: false,
            sinceIso: null,
            primaryOnly: false,
          };
          saveSelectedRegions(nextRegions);
          onboardingController?.clearActivePreset();
          populateStatsAndAgencies();
          syncFilterInputsFromState();
          writeFiltersToHash();
          render();
          const anchor = document.getElementById("filter-bar");
          if (anchor) anchor.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        },
        onLaunchRole: (target) => applyRoleTarget(target),
      })
    );
    if (state.focusAboutSection && ABOUT_SECTION_IDS[state.focusAboutSection]) {
      scrollAndFocusTarget(ABOUT_SECTION_IDS[state.focusAboutSection]);
    }
  }
}

function applyRoleTarget(target = {}) {
  state.view = target.view || "feed";
  state.focusDocketId = null;
  state.focusEventId = null;
  state.focusAboutSection = null;
  state.page = 1;
  if (target.market === "compute" || target.market === "power") {
    state.marketContext = target.market;
    saveSelectedMarket(target.market);
  } else if (target.sector === "compute" || target.sector === "power") {
    state.marketContext = target.sector;
    saveSelectedMarket(target.sector);
  }
  if (target.matrixMode) {
    state.matrixMode = target.matrixMode;
  }
  if (target.exposureMode) {
    state.exposureMode = target.exposureMode;
  }
  if (target.lens) {
    state.exposureLens = target.lens;
    state.exposureMode = "matrix";
  }
  state.filters = {
    query: target.query || "",
    regions: Array.isArray(target.regions) ? [...target.regions] : [...(state.filters.regions || [])],
    sector: target.sector === "bridge" ? "bridge" : "hub",
    directOnly: Boolean(target.directOnly),
    agency: target.agency || "all",
    impact: target.impact || "all",
    days: target.days || "all",
    onlyNew: false,
    sinceIso: null,
    primaryOnly: Boolean(target.primaryOnly),
  };
  populateStatsAndAgencies();
  syncFilterInputsFromState();
  writeFiltersToHash();
  render();
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function exportJson() {
  const { events, dockets, deadlines } = getFilteredRecords();
  const payload = {
    exportedAt: new Date().toISOString(),
    filters: getActiveFilters(),
    events,
    dockets,
    deadlines,
    matrix: state.data.matrix,
  };
  triggerDownload(
    JSON.stringify(payload, null, 2),
    `compute-power-regwatch-${new Date().toISOString().slice(0, 10)}.json`,
    "application/json"
  );
  closeAllPopovers(true);
}

/**
 * R2: CSV export includes both events and deadlines.
 */
function exportCsv() {
  const { events, deadlines } = getFilteredRecords();
  const header = [
    "recordType",
    "region",
    "id",
    "docketId",
    "status",
    "date",
    "cutoffTime",
    "cutoffTimezone",
    "cutoffKind",
    "agency",
    "sector",
    "crossMarket",
    "type",
    "impactOrCertainty",
    "evidenceDepth",
    "reviewStatus",
    "title",
    "notesOrWhyItMatters",
    "sourceUrl",
  ];
  const rows = [];
  for (const ev of events) {
    rows.push([
      "event",
      ev.region || "US",
      ev.id,
      ev.docketId || "",
      ev.status || "active",
      ev.publishedDate,
      "",
      "",
      "",
      ev.agency,
      ev.sector,
      ev.crossMarket,
      ev.eventType,
      ev.impact,
      ev.evidenceDepth || "unrecorded",
      ev.reviewStatus,
      ev.title,
      ev.whyItMatters,
      ev.sourceUrl,
    ]);
  }
  for (const dl of deadlines) {
    rows.push([
      "deadline",
      dl.region || "US",
      dl.id,
      dl.docketId || "",
      dl.status || "upcoming",
      dl.date,
      dl.cutoffTime || "",
      dl.cutoffTimezone || "",
      dl.cutoffKind || "",
      dl.agency,
      dl.sector,
      "",
      dl.deadlineType,
      dl.dateCertainty,
      "",
      dl.reviewStatus,
      dl.title,
      dl.notes,
      dl.sourceUrl,
    ]);
  }
  triggerCsvDownload(header, rows, `compute-power-regwatch-${new Date().toISOString().slice(0, 10)}.csv`);
  closeAllPopovers(true);
}

function wireControls() {
  const searchInput = document.getElementById("search-input");
  const sectorSelect = document.getElementById("sector-select");
  const agencySelect = document.getElementById("agency-select");
  const impactSelect = document.getElementById("impact-select");
  const recencySelect = document.getElementById("recency-select");
  const resetBtn = document.getElementById("reset-filters-btn");
  const mobileFilterBtn = document.getElementById("mobile-filters-toggle");
  const filterPanel = document.getElementById("filter-controls-panel");

  if (filterPanel) filterPanel.classList.add("mobile-collapsed");
  mobileFilterBtn?.addEventListener("click", () => {
    const collapsed = filterPanel.classList.toggle("mobile-collapsed");
    mobileFilterBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
  });

  document.querySelector(".skip-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    const mainEl = document.getElementById("main-content");
    if (mainEl) {
      mainEl.focus({ preventScroll: true });
      mainEl.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    }
  });

  // 6-pillar primary nav: Overview | Power | Compute | Credit | Models | Research
  for (const tab of document.querySelectorAll(".nav-tab")) {
    tab.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      const pillar = tab.dataset.pillar;
      clearFocusRecord();
      state.fromDocketId = null;
      state.page = 1;
      if (pillar === "overview") {
        state.view = "overview";
      } else if (pillar === "power") {
        state.regionOverrideAll = false;
        state.filters.regions = loadSavedRegions();
        state.marketContext = "power";
        saveSelectedMarket("power");
        state.view = "feed";
        state.filters.sector = "hub";
        state.filters.directOnly = false;
        state.filters.agency = "all";
        populateStatsAndAgencies();
        syncFilterInputsFromState();
      } else if (pillar === "compute") {
        state.regionOverrideAll = false;
        state.filters.regions = loadSavedRegions();
        state.marketContext = "compute";
        saveSelectedMarket("compute");
        state.view = "feed";
        state.filters.sector = "hub";
        state.filters.directOnly = false;
        state.filters.agency = "all";
        populateStatsAndAgencies();
        syncFilterInputsFromState();
      } else if (pillar === "lab") {
        state.view = "exposure";
        state.exposureMode = "stress";
        state.stressParams = {};
      } else if (pillar === "models") {
        state.view = "exposure";
        state.exposureMode = "shell_model";
      } else if (pillar === "research") {
        state.view = "research";
        state.researchSub = "memos";
        state.researchMarket = "all";
        state.researchQuery = "";
      } else {
        state.view = tab.dataset.view || "overview";
      }
      writeFiltersToHash();
      render();
    });
  }

  document.getElementById("header-about-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    clearFocusRecord();
    state.view = "about";
    state.aboutTab = "how-its-built";
    state.page = 1;
    writeFiltersToHash();
    render();
  });

  document.getElementById("help-tour-btn")?.addEventListener("click", () => {
    closeAllPopovers(false);
    onboardingController?.startTour(document.getElementById("help-menu-btn"));
  });
  for (const link of document.querySelectorAll("#help-popover a, #mobile-menu a")) {
    link.addEventListener("click", () => closeAllPopovers(false));
  }

  searchInput.addEventListener("input", () => {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      clearFocusRecord();
      state.filters.query = searchInput.value;
      state.page = 1;
      writeFiltersToHash({ replace: true });
      render();
    }, 200);
  });

  sectorSelect?.addEventListener("change", () => {
    clearFocusRecord();
    state.filters.sector = sectorSelect.value;
    if (state.filters.sector !== "hub") state.filters.directOnly = false;
    state.page = 1;
    onboardingController?.clearActivePreset();
    populateStatsAndAgencies();
    syncFilterInputsFromState();
    writeFiltersToHash();
    render();
  });

  const directBtn = document.getElementById("direct-only-btn");
  directBtn?.addEventListener("click", () => {
    clearFocusRecord();
    state.filters.sector = "hub";
    state.filters.directOnly = !state.filters.directOnly;
    state.page = 1;
    onboardingController?.clearActivePreset();
    populateStatsAndAgencies();
    syncFilterInputsFromState();
    writeFiltersToHash();
    render();
  });

  agencySelect.addEventListener("change", () => {
    clearFocusRecord();
    state.filters.agency = agencySelect.value;
    state.page = 1;
    updateMobileFilterCount();
    writeFiltersToHash();
    render();
  });

  impactSelect.addEventListener("change", () => {
    clearFocusRecord();
    state.filters.impact = impactSelect.value;
    state.page = 1;
    updateMobileFilterCount();
    writeFiltersToHash();
    render();
  });

  recencySelect?.addEventListener("change", () => {
    clearFocusRecord();
    state.filters.days = recencySelect.value;
    state.page = 1;
    updateMobileFilterCount();
    writeFiltersToHash();
    render();
  });

  const compactBtn = document.getElementById("density-compact-btn");
  const detailedBtn = document.getElementById("density-detailed-btn");
  const syncDensityButtons = () => {
    const isCompact = state.density !== "detailed";
    compactBtn?.classList.toggle("active", isCompact);
    compactBtn?.setAttribute("aria-pressed", isCompact ? "true" : "false");
    detailedBtn?.classList.toggle("active", !isCompact);
    detailedBtn?.setAttribute("aria-pressed", !isCompact ? "true" : "false");
  };
  state.density = safeStorageGet("cprw-feed-density") === "detailed" ? "detailed" : "compact";
  syncDensityButtons();
  compactBtn?.addEventListener("click", () => {
    if (state.density === "compact") return;
    state.density = "compact";
    safeStorageSet("cprw-feed-density", "compact");
    syncDensityButtons();
    render();
  });
  detailedBtn?.addEventListener("click", () => {
    if (state.density === "detailed") return;
    state.density = "detailed";
    safeStorageSet("cprw-feed-density", "detailed");
    syncDensityButtons();
    render();
  });

  const primaryBtn = document.getElementById("primary-only-btn");
  primaryBtn?.addEventListener("click", () => {
    clearFocusRecord();
    state.filters.primaryOnly = !state.filters.primaryOnly;
    state.page = 1;
    onboardingController?.clearActivePreset();
    syncFilterInputsFromState();
    writeFiltersToHash();
    render();
  });

  resetBtn.addEventListener("click", () => {
    clearFocusRecord();
    state.filters = defaultFilters(true);
    state.page = 1;
    onboardingController?.clearActivePreset();
    populateStatsAndAgencies();
    syncFilterInputsFromState();
    writeFiltersToHash();
    render();
  });

  document.getElementById("export-json-btn")?.addEventListener("click", exportJson);
  document.getElementById("mobile-export-json")?.addEventListener("click", exportJson);
  document.getElementById("export-csv-btn")?.addEventListener("click", exportCsv);
  document.getElementById("mobile-export-csv")?.addEventListener("click", exportCsv);

  // Press "/" outside inputs to focus permanent Search RegWatch (fallback to active local filter)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (document.activeElement?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement?.isContentEditable) return;
    if (globalSearchController) {
      e.preventDefault();
      e.stopPropagation();
      globalSearchController.focus();
      return;
    }
    const candidates = [
      document.getElementById("search-input"),
      document.getElementById("exposure-search-input"),
      document.getElementById("credit-search-input"),
      document.getElementById("bdc-search-input"),
      document.getElementById("insurer-search-input"),
      document.getElementById("stress-search-input"),
      document.getElementById("comps-search-input"),
      document.getElementById("tariff-search-input"),
      document.getElementById("siting-search-input"),
      document.getElementById("source-dir-search-input"),
    ];
    const visibleInput = candidates.find((el) => el && el.offsetParent !== null);
    if (!visibleInput) return;
    e.preventDefault();
    visibleInput.focus();
  });

  // Capture departing scroll position & originating card/anchor ID before native <a href="#..."> navigation (QA A5)
  document.addEventListener(
    "click",
    (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const anchor = e.target && e.target.closest ? e.target.closest('#view-container a[href^="#"]') : null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (!href || href === "#" || href === "#main-content") return;
      const cardOrRow = anchor.closest("article[id], section[id] tr[id], [data-signal-id], [data-position-id]") || anchor.closest("[id]") || anchor;
      const focusId = cardOrRow && cardOrRow.id ? cardOrRow.id : anchor.id || null;
      captureDepartingPosition(window.location.hash || "#overview", focusId);
      // Forward clicks to a target hash should open fresh at top, while Back returns to departingHash's saved position
      routePositionCache.delete(href);
    },
    true
  );

  const restoreScrollAndFocus = (savedState) => {
    if (!savedState || typeof savedState !== "object") return;
    const targetScrollY = typeof savedState.scrollY === "number" && savedState.scrollY >= 0 ? savedState.scrollY : null;
    const targetFocusId = savedState.focusId ? String(savedState.focusId) : null;
    if (targetScrollY === null && !targetFocusId) return;

    const applyRestore = () => {
      const target = targetFocusId ? document.getElementById(targetFocusId) : null;
      if (targetScrollY !== null) {
        window.scrollTo(0, targetScrollY);
      }
      if (target) {
        // If sort order or layout shifted the card off-screen, center it cleanly
        const rect = target.getBoundingClientRect();
        const vh = window.innerHeight || document.documentElement.clientHeight || 800;
        if (targetScrollY === null || rect.bottom < 40 || rect.top > vh - 40) {
          target.scrollIntoView({ behavior: "auto", block: "center" });
        }
        if (!target.hasAttribute("tabindex") && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) {
          target.tabIndex = -1;
        }
        if (typeof target.focus === "function") {
          try {
            target.focus({ preventScroll: true });
          } catch {
            // Ignore
          }
        }
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(applyRestore));
  };

  const onHistoryRestore = (ev) => {
    const curHash = window.location.hash || "#overview";
    // Avoid double-rendering when browsers fire popstate followed immediately by hashchange for the same URL
    if (ev && ev.type === "hashchange" && lastHandledHash === curHash) {
      return;
    }
    const cached = routePositionCache.get(curHash) || null;
    const evState = ev && ev.state && typeof ev.state === "object" ? ev.state : null;
    const histState = history.state && typeof history.state === "object" ? history.state : null;
    const savedState =
      (evState && (evState.focusId || typeof evState.scrollY === "number") ? evState : null) ||
      (histState && (histState.focusId || typeof histState.scrollY === "number") ? histState : null) ||
      cached;

    lastHandledHash = curHash;
    isRestoringHistory = true;
    try {
      parseHash();
      state.page = 1;
      populateStatsAndAgencies();
      render();
      const hasExplicitDeepLinkFocus = Boolean(
        state.focusAboutSection ||
          state.focusDocketId ||
          state.focusEventId ||
          (state.view === "exposure" && state.exposureMode === "stress" && state.stressParams?.sig) ||
          (state.view === "exposure" && state.exposureMode === "bdc" && state.bdcParams?.focus)
      );
      if (!hasExplicitDeepLinkFocus) {
        restoreScrollAndFocus(savedState);
      }
    } finally {
      isRestoringHistory = false;
    }
  };
  window.addEventListener("hashchange", onHistoryRestore);
  window.addEventListener("popstate", onHistoryRestore);
  window.addEventListener("cprw-watchlist-changed", (e) => {
    const det = e && e.detail;
    if (det && det.kind && det.id) {
      for (const node of document.querySelectorAll(`.watch-toggle-btn[data-watch-kind="${det.kind}"]`)) {
        if (node.dataset.watchId === det.id) {
          node.classList.toggle("is-watched", Boolean(det.watched));
          node.setAttribute("aria-pressed", det.watched ? "true" : "false");
          node.textContent = det.watched ? "★ Watching" : "☆ Watch";
        }
      }
    }
    if (countWatchlist(loadWatchlist()) === 0 && state.filters.watchlistOnly && !state.sharedWatchlist) {
      state.filters.watchlistOnly = false;
      writeFiltersToHash();
    }
    renderWatchlistPopover();
    if (state.filters.watchlistOnly) render();
  });
}

async function fetchJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function boot() {
  const container = document.getElementById("view-container");
  container.replaceChildren(renderSkeletons(3));

  const results = await Promise.allSettled([
    fetchJson("data/schema.json"),
    fetchJson("data/agencies.json"),
    fetchJson("data/dockets.json"),
    fetchJson("data/events.json"),
    fetchJson("data/deadlines.json"),
    fetchJson("data/matrix.json"),
    fetchJson("data/credit_deals.json"),
    fetchJson("data/bdc_private_credit.json"),
    fetchJson("data/insurer_schedule_d.json"),
    fetchJson("data/dc_loans_comps.json"),
    fetchJson("data/market_signals.json"),
    fetchJson("data/research.json"),
    fetchJson("data/meta.json"),
    fetchJson("data/status.json"),
    fetchJson("data/sources.json"),
    fetchJson("data/changelog.json"),
    fetchJson("data/source_catalog.json"),
    fetchJson("data/stress_radar.json"),
    fetchJson("data/briefs.json"),
    fetchJson("data/entity_relationships.json"),
  ]);

  const [schemaR, agenciesR, docketsR, eventsR, deadlinesR, matrixR, creditR, bdcR, insurerR, compsR, signalsR, researchR, metaR, statusR, sourcesR, changelogR, sourceCatalogR, stressRadarR, briefsR, entityRelR] = results;

  if (schemaR.status === "fulfilled") state.data.schema = schemaR.value;
  if (agenciesR.status === "fulfilled") {
    const list = agenciesR.value.agencies || [];
    state.data.agenciesById = new Map(list.map((a) => [a.id, a]));
  }

  if (docketsR.status === "fulfilled") {
    state.data.dockets = docketsR.value.dockets || [];
    state.data.docketsById = new Map(state.data.dockets.map((d) => [d.id, d]));
    state.loaded.dockets = true;
  } else {
    state.loaded.dockets = false;
    state.errors.dockets = docketsR.reason?.message || "Failed";
  }

  if (eventsR.status === "fulfilled") {
    const rawEv = (eventsR.value.events || []).sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
    state.data.rawEvents = rawEv;
    state.data.events = rawEv.filter((e) => e.reviewStatus !== "rejected");
    state.loaded.events = true;
  } else {
    state.loaded.events = false;
    state.errors.events = eventsR.reason?.message || "Failed";
  }

  if (deadlinesR.status === "fulfilled") {
    const rawDl = deadlinesR.value.deadlines || [];
    state.data.rawDeadlines = rawDl;
    state.data.deadlines = rawDl.filter((d) => d.reviewStatus !== "rejected");
    state.loaded.deadlines = true;
  } else {
    state.loaded.deadlines = false;
    state.errors.deadlines = deadlinesR.reason?.message || "Failed";
  }

  if (matrixR.status === "fulfilled") {
    state.data.matrix = matrixR.value || {};
    state.loaded.matrix = true;
  } else {
    state.loaded.matrix = false;
    state.errors.matrix = matrixR.reason?.message || "Failed";
  }

  if (creditR.status === "fulfilled") {
    state.data.creditDeals = creditR.value || { deals: [] };
    state.loaded.creditDeals = true;
    delete state.errors.creditDeals;
  } else {
    state.loaded.creditDeals = false;
    state.errors.creditDeals = creditR.reason?.message || "Failed to load Financing Tape";
  }
  if (bdcR.status === "fulfilled") {
    state.data.bdcPrivateCredit = bdcR.value || { positions: [], funds: [], trancheSummary: [] };
    state.loaded.bdcPrivateCredit = true;
    delete state.errors.bdcPrivateCredit;
  } else {
    state.loaded.bdcPrivateCredit = false;
    state.errors.bdcPrivateCredit = bdcR.reason?.message || "Failed to load BDC Holdings";
  }
  if (insurerR.status === "fulfilled") {
    state.data.insurerScheduleD = insurerR.value || { positions: [], insurers: [], naicBreakdown: [], bucketBreakdown: [], migrationWatch: [] };
    state.loaded.insurerScheduleD = true;
    delete state.errors.insurerScheduleD;
  } else {
    state.loaded.insurerScheduleD = false;
    state.errors.insurerScheduleD = insurerR.reason?.message || "Failed to load Insurer Schedule D";
  }
  if (compsR.status === "fulfilled") {
    state.data.dcLoansComps = compsR.value || { issuers: [], bridges2026: [] };
    state.loaded.dcLoansComps = true;
    delete state.errors.dcLoansComps;
  } else {
    state.loaded.dcLoansComps = false;
    state.errors.dcLoansComps = compsR.reason?.message || "Failed to load Issuer Comps";
  }
  if (signalsR.status === "fulfilled") {
    state.data.marketSignals = signalsR.value || {};
  }
  if (researchR.status === "fulfilled") {
    state.data.research = researchR.value || { memos: [] };
    state.loaded.research = true;
    delete state.errors.research;
  } else {
    state.loaded.research = false;
    state.errors.research = researchR.reason?.message || "Failed to load Research Registry";
  }

  if (metaR.status === "fulfilled") state.data.meta = metaR.value || {};
  if (statusR.status === "fulfilled") state.data.status = statusR.value || {};
  if (sourcesR.status === "fulfilled") state.data.sources = sourcesR.value || {};
  if (changelogR.status === "fulfilled") state.data.changelog = changelogR.value.entries || [];
  if (sourceCatalogR.status === "fulfilled") state.data.sourceCatalog = sourceCatalogR.value || null;
  if (stressRadarR.status === "fulfilled") {
    state.data.stressRadar = stressRadarR.value || null;
    state.loaded.stressRadar = true;
    delete state.errors.stressRadar;
  } else {
    state.data.stressRadar = null;
    state.loaded.stressRadar = false;
    state.errors.stressRadar = stressRadarR.reason?.message || "Failed to load Stress Radar";
  }
  if (briefsR.status === "fulfilled") {
    state.data.briefs = briefsR.value || { briefs: [] };
    state.loaded.briefs = true;
    delete state.errors.briefs;
  } else {
    state.loaded.briefs = false;
    state.errors.briefs = briefsR.reason?.message || "Failed to load Monday Briefs";
  }
  if (entityRelR.status === "fulfilled") {
    state.data.entityRelationships = entityRelR.value || null;
    state.loaded.entityRelationships = true;
    delete state.errors.entityRelationships;
  } else {
    state.data.entityRelationships = null;
    state.loaded.entityRelationships = false;
    state.errors.entityRelationships = entityRelR.reason?.message || "Failed to load Legal Relationship Graph";
  }
  state.loaded.booted = true;

  state.filters.regions = loadSavedRegions();
  state.marketContext = loadSavedMarket();
  parseHash();
  populateStatsAndAgencies();
  syncFilterInputsFromState();
  initNewSinceLastVisit();
  render();
  hasBooted = true;
  lastHandledHash = window.location.hash || "#overview";
  globalSearchController?.refreshIfOpen();
}

initTheme();
initTextSize();
wirePopovers();
wireControls();
globalSearchController = initGlobalSearch({
  getData: () => state.data,
  getLoaded: () => state.loaded,
  onNavigateHash: (hash) => {
    window.location.hash = hash;
  },
});
onboardingController = initOnboarding({
  onApplyPreset: (target) => applyRoleTarget(target),
  onNavigateView: (view, opts = {}) => {
    state.view = view || "feed";
    if (opts && (opts.market === "compute" || opts.market === "power")) {
      state.marketContext = opts.market;
      saveSelectedMarket(opts.market);
    }
    if (opts && opts.matrixMode) {
      state.matrixMode = opts.matrixMode;
    }
    if (opts && opts.exposureMode) {
      state.exposureMode = opts.exposureMode;
    } else if (state.view === "exposure" && !state.exposureMode) {
      state.exposureMode = state.marketContext === "power" ? "calculator" : "credit";
    }
    state.focusDocketId = null;
    state.focusEventId = null;
    state.page = 1;
    populateStatsAndAgencies();
    syncFilterInputsFromState();
    writeFiltersToHash();
    render();
  },
  onEnsureFeedView: () => {
    if (state.view !== "feed") {
      state.view = "feed";
      state.focusDocketId = null;
      state.focusEventId = null;
      state.page = 1;
      writeFiltersToHash();
      render();
    }
  },
  onClosePopovers: () => closeAllPopovers(false),
});
glossaryController = initGlossary({
  onClosePopovers: () => closeAllPopovers(false),
});
boot();
