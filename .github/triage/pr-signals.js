#!/usr/bin/env node
"use strict";

const { execFileSync } = require("node:child_process");

const LARGE_DIFF_LINES = 400;
const LARGE_DIFF_FILES = 10;
const MAX_FILE_PAGES = 3;
const FILES_PER_PAGE = 100;
const MAX_TOUCHED_PACKAGES = 25;
const MAX_REPORTED_ITEMS = 10;
const MAX_IDENTIFIER_LEN = 80;
const MAX_PATH_LEN = 120;
const MAX_PACKAGE_LEN = 214;

const AUTHORIZED_REVIEWER_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const UNSIGNED_CLA_LABEL = "unsigned CLA";
const UNSIGNED_CLA_COMMENT =
  "**Needs author action** — unsigned CLA.\n\n" +
  "**Action needed from author:** Please sign the Adobe CLA so the required CLA check passes before maintainer review.";
const VALID_NPM_PKG_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

const LOCKFILE_RE = /(^|\/)(yarn\.lock|package-lock\.json|pnpm-lock\.yaml)$/;
const MANIFEST_RE = /(^|\/)package\.json$/;
const EXECUTABLE_PATH_RE = /(^|\/)(bin|scripts)\/|\.sh$/i;
const TEST_FILE_RE = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;
const STORY_OR_VISUAL_RE = /(^|\/)(stories|__snapshots__)\/|\.stories\.[jt]sx?$|\.chromatic\./i;
const DOC_OR_CONFIG_RE = /(^|\/)(docs|examples|starters|\.github)\/|\.(md|mdx|json|ya?ml|lock|txt|svg|png|jpe?g|gif|webp)$/i;
const PUBLIC_API_RE = /(^|\/)index\.[jt]sx?$|\.d\.ts$|^packages\/@react-types\/|^rfcs\//i;
const DESIGN_SURFACE_RE = /^packages\/@react-spectrum\/|^packages\/@adobe\/react-spectrum\/|\.s2\.css$|\/(tokens|themes?|styles?)\//i;
const UI_PATH_RE = /^packages\/(@react-spectrum|@adobe\/react-spectrum|react-aria-components)\//i;
const CORE_PATH_RE = new RegExp(
  [
    "^packages/@react-aria/(collections|interactions|focus|overlays|dnd|selection|grid|gridlist|table|listbox|menu|combobox|datepicker|calendar|dialog|radio|select|tabs|form|tree|utils|ssr|i18n|live-announcer|virtualizer)/",
    "^packages/react-aria/src/(collections|interactions|focus|overlays|dnd|selection|grid|gridlist|table|listbox|menu|combobox|datepicker|calendar|dialog|radio|select|tabs|form|tree|utils|ssr|i18n|live-announcer|virtualizer)/",
    "^packages/@react-stately/(collections|selection|layout|virtualizer|overlays|grid|table|listbox|menu|combobox|list|tree|dnd|datepicker|calendar|data|select|radio|tabs|form)/",
    "^packages/react-stately/src/(collections|selection|layout|virtualizer|overlays|grid|table|listbox|menu|combobox|list|tree|dnd|datepicker|calendar|data|select|radio|tabs|form)/",
    "^packages/@internationalized/",
    "^packages/react-aria-components/src/(Collection|Selection|Focus|Overlay|Popover|Modal|Virtualizer|Table|GridList|ListBox|ComboBox|DatePicker|Calendar|Menu|Dialog|RadioGroup|Select|Tabs|Form|Tree)"
  ].join("|"),
  "i"
);
const PACKAGE_SRC_RE = /^packages\/(?!dev\/)(?:@[^/]+\/[^/]+|[^/]+)\/src\//i;
const PACKAGE_RUNTIME_RE = /^packages\/(?!dev\/)/i;
const TOOLING_AREA_SET = new Set(["perf", "scripts", ".github"]);
const CLA_CHECK_RE = /\b(cla|dco|license\/cla|adobe-cla)\b/i;
const EXPORT_DECL_RE = /^[+-]\s*export\s+(?:default\s+)?(?:declare\s+)?(?:interface|type|function|const|class|enum)\b/;
const EXPORT_INTERFACE_HEADER_RE = /\bexport\s+(?:declare\s+)?(?:interface|type)\s+[A-Za-z0-9_$]+/;
const INTERFACE_MEMBER_CHANGE_RE = /^[+-]\s*(?:readonly\s+)?[A-Za-z0-9_$'"]+\??\s*[:(]/;
const MAX_LINKED_KIND_LOOKUPS = 2;

function sanitizeToken(value, maxLen = MAX_IDENTIFIER_LEN) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/[^A-Za-z0-9@._/:-]/g, "_")
    .replace(/_+/g, "_")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function sanitizeCheckName(value, maxLen = MAX_IDENTIFIER_LEN) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/[^A-Za-z0-9@._/:? -]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/_+/g, "_")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function classifyPackage(filePath) {
  if (typeof filePath !== "string") return null;
  if (/^packages\/dev\//.test(filePath)) return null;
  let candidate = null;
  const scoped = filePath.match(/^packages\/(@[^/]+\/[^/]+)\//);
  if (scoped) {
    candidate = scoped[1];
  } else {
    const unscoped = filePath.match(/^packages\/([^/]+)\//);
    if (unscoped) {
      candidate = unscoped[1];
    }
  }
  if (!candidate || candidate.length > MAX_PACKAGE_LEN || !VALID_NPM_PKG_RE.test(candidate)) {
    return null;
  }
  return candidate;
}

function classifyArea(filePath) {
  if (typeof filePath !== "string") return null;
  if (/^packages\/dev\/s2-docs\//.test(filePath)) return "s2-docs";
  const devSub = filePath.match(/^packages\/dev\/([^/]+)\//);
  if (devSub) return sanitizeToken(`dev/${devSub[1]}`, 60);
  const top = filePath.match(/^(perf|rfcs|scripts|\.github|examples|starters)\//);
  if (top) return top[1];
  return null;
}

function isActivePackage(pkg) {
  if (!pkg) return false;
  return (
    pkg === "@react-spectrum/s2" ||
    pkg === "@react-spectrum/ai" ||
    pkg === "react-aria-components" ||
    pkg === "react-aria" ||
    pkg === "react-stately" ||
    pkg.startsWith("@react-aria/") ||
    pkg.startsWith("@react-stately/") ||
    pkg.startsWith("@internationalized/")
  );
}

function isV3MaintenancePackage(pkg) {
  if (!pkg) return false;
  if (pkg === "@adobe/react-spectrum") return true;
  if (pkg.startsWith("@react-spectrum/") && pkg !== "@react-spectrum/s2" && pkg !== "@react-spectrum/ai") {
    return true;
  }
  return false;
}

function parseLinkedItems(body, defaultRepo) {
  if (!body || typeof body !== "string") return [];
  const seen = new Map();
  const closingPrefix = "(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*:?\\s*";

  const addRef = (repo, number, isClosing, kindHint) => {
    const num = Number(number);
    if (!Number.isSafeInteger(num) || num <= 0) return;
    const key = `${repo.toLowerCase()}#${num}`;
    const existing = seen.get(key);
    if (existing) {
      existing.is_closing = existing.is_closing || isClosing;
      if (existing.kind_hint === "unknown" && kindHint && kindHint !== "unknown") {
        existing.kind_hint = kindHint;
      }
    } else {
      seen.set(key, {
        repo,
        number: num,
        is_closing: Boolean(isClosing),
        kind_hint: kindHint || "unknown"
      });
    }
  };

  // Full GitHub issue/PR URLs
  const urlRe = new RegExp(
    `(${closingPrefix})?https://github\\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(issues|pull)/(\\d+)`,
    "gi"
  );
  for (const m of body.matchAll(urlRe)) {
    addRef(m[2], m[4], Boolean(m[1]), m[3].toLowerCase() === "pull" ? "pull_request" : "issue");
  }

  // Cross-repo owner/repo#123
  const crossRe = new RegExp(
    `(${closingPrefix})?\\b([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#(\\d+)\\b`,
    "gi"
  );
  for (const m of body.matchAll(crossRe)) {
    addRef(m[2], m[3], Boolean(m[1]), "unknown");
  }

  // Same-repo #123 (avoid matching inside owner/repo#123 or URLs)
  const localRe = new RegExp(`(${closingPrefix})?(?<![A-Za-z0-9_./-])#(\\d+)\\b`, "gi");
  for (const m of body.matchAll(localRe)) {
    addRef(defaultRepo, m[2], Boolean(m[1]), "unknown");
  }

  return Array.from(seen.values());
}

function detectApiCandidates(rawDiff, diffError, filesTruncated) {
  if (diffError || typeof rawDiff !== "string") {
    return { status: "unavailable", files: [] };
  }
  const candidates = new Set();
  let currentFile = null;
  let isRuntimeSrc = false;
  let inExportedTypeContext = false;

  for (const line of rawDiff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      currentFile = m ? m[2] : null;
      isRuntimeSrc = Boolean(
        currentFile &&
          PACKAGE_SRC_RE.test(currentFile) &&
          !TEST_FILE_RE.test(currentFile) &&
          !STORY_OR_VISUAL_RE.test(currentFile) &&
          !DOC_OR_CONFIG_RE.test(currentFile) &&
          !/\.d\.ts$/i.test(currentFile) &&
          /\.[cm]?[jt]sx?$/i.test(currentFile)
      );
      inExportedTypeContext = false;
      continue;
    }
    if (!isRuntimeSrc || !currentFile) continue;

    if (line.startsWith("@@ ")) {
      inExportedTypeContext = EXPORT_INTERFACE_HEADER_RE.test(line);
      continue;
    }
    if (line.startsWith("+++ ") || line.startsWith("--- ")) continue;

    if (EXPORT_DECL_RE.test(line)) {
      candidates.add(sanitizeToken(currentFile, MAX_PATH_LEN));
      if (EXPORT_INTERFACE_HEADER_RE.test(line)) inExportedTypeContext = true;
      continue;
    }

    if (line.startsWith(" ")) {
      if (EXPORT_INTERFACE_HEADER_RE.test(line)) {
        inExportedTypeContext = true;
      } else if (/^ \}\s*;?\s*$/.test(line)) {
        inExportedTypeContext = false;
      }
      continue;
    }

    if (inExportedTypeContext && INTERFACE_MEMBER_CHANGE_RE.test(line)) {
      candidates.add(sanitizeToken(currentFile, MAX_PATH_LEN));
    }
  }

  const files = Array.from(candidates).sort().slice(0, MAX_REPORTED_ITEMS);
  if (files.length > 0) {
    return { status: filesTruncated ? "detected_partial" : "detected", files };
  }
  return { status: filesTruncated ? "truncated" : "none_detected", files: [] };
}

function detectModeFlips(rawDiff) {
  if (!rawDiff || typeof rawDiff !== "string") return [];
  const flips = [];
  let currentFile = null;
  let oldMode = null;

  for (const line of rawDiff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      currentFile = m ? m[2] : null;
      oldMode = null;
    } else if (line.startsWith("old mode ")) {
      oldMode = line.slice("old mode ".length).trim();
    } else if (line.startsWith("new mode ")) {
      const newMode = line.slice("new mode ".length).trim();
      if (
        currentFile &&
        oldMode === "100644" &&
        newMode === "100755" &&
        !EXECUTABLE_PATH_RE.test(currentFile)
      ) {
        flips.push({
          file: sanitizeToken(currentFile, MAX_PATH_LEN),
          old_mode: oldMode,
          new_mode: newMode
        });
      }
      oldMode = null;
    }
  }
  return flips;
}

function summarizeReviewDecision(reviews, headSha, comments, authorLogin) {
  const latestByUser = new Map();
  for (const r of reviews || []) {
    const login = r.user && r.user.login;
    if (!login || login === authorLogin) continue;
    // Enforce repository reviewer authorization; ignore external/unprivileged reviews.
    if (!AUTHORIZED_REVIEWER_ASSOCIATIONS.has(r.author_association)) continue;
    const state = r.state;
    if (state === "APPROVED" || state === "CHANGES_REQUESTED" || state === "DISMISSED") {
      latestByUser.set(login, {
        state,
        submitted_at: r.submitted_at || null,
        commit_id: r.commit_id || null
      });
    }
  }

  const changeRequests = [];
  let hasApproval = false;
  for (const [login, info] of latestByUser.entries()) {
    if (info.state === "CHANGES_REQUESTED") {
      changeRequests.push({
        reviewer: sanitizeToken(login, 40),
        submitted_at: info.submitted_at,
        commit_id: info.commit_id ? sanitizeToken(info.commit_id, 40) : null
      });
    } else if (info.state === "APPROVED") {
      hasApproval = true;
    }
  }

  let reviewDecision = "NONE";
  if (changeRequests.length > 0) {
    reviewDecision = "CHANGES_REQUESTED";
  } else if (hasApproval) {
    reviewDecision = "APPROVED";
  }

  // Server-recorded GitHub timestamps for author comments (cannot be spoofed via Git metadata).
  const authorCommentTimes = (comments || [])
    .filter((c) => c.user && c.user.login === authorLogin && c.created_at)
    .map((c) => Date.parse(c.created_at))
    .filter((t) => Number.isFinite(t));
  const latestAuthorComment =
    authorCommentTimes.length > 0 ? Math.max(...authorCommentTimes) : -Infinity;

  let unaddressedChangeRequest = false;
  let latestChangeRequestAt = null;
  if (changeRequests.length > 0) {
    const crTimes = changeRequests
      .map((c) => (c.submitted_at ? Date.parse(c.submitted_at) : NaN))
      .filter((t) => Number.isFinite(t));
    if (crTimes.length > 0) {
      latestChangeRequestAt = new Date(Math.max(...crTimes)).toISOString();
    }

    // A CHANGES_REQUESTED review is unaddressed if no new commit has been pushed since its
    // server-recorded commit_id AND the author has not replied since submitted_at.
    for (const cr of changeRequests) {
      const hasNewerCommit = Boolean(headSha && cr.commit_id && cr.commit_id !== headSha);
      const crTime = cr.submitted_at ? Date.parse(cr.submitted_at) : NaN;
      const hasNewerReply = Number.isFinite(crTime) && latestAuthorComment > crTime;
      if (!hasNewerCommit && !hasNewerReply) {
        unaddressedChangeRequest = true;
        break;
      }
    }
  }

  return {
    review_decision: reviewDecision,
    active_change_requests: changeRequests.slice(0, MAX_REPORTED_ITEMS),
    latest_change_request_at: latestChangeRequestAt,
    unaddressed_change_request: unaddressedChangeRequest
  };
}

function summarizeChecks(
  checkRuns,
  combinedStatus,
  accessError,
  skippedForDraft = false,
  checksTruncated = false
) {
  if (skippedForDraft) {
    return {
      status: "skipped_draft",
      total: 0,
      passing: 0,
      failing_count: 0,
      failing_non_cla_count: 0,
      pending_count: 0,
      pending_non_cla_count: 0,
      cancelled_count: 0,
      has_pending_checks: false,
      has_pending_non_cla_checks: false,
      failing: [],
      pending: [],
      cancelled: [],
      cla_status: "skipped_draft",
      checks_truncated: false
    };
  }

  if (accessError) {
    return {
      status: "unavailable",
      error: "check API unavailable",
      total: 0,
      passing: 0,
      failing_count: 0,
      failing_non_cla_count: 0,
      pending_count: 0,
      pending_non_cla_count: 0,
      cancelled_count: 0,
      has_pending_checks: false,
      has_pending_non_cla_checks: false,
      failing: [],
      pending: [],
      cancelled: [],
      cla_status: "unavailable",
      checks_truncated: false
    };
  }

  const failingItems = [];
  const pendingItems = [];
  const cancelled = [];
  let passing = 0;
  let claState = "not_configured";
  let hasCircleCiJobFailing = false;
  let hasCircleCiJobPending = false;

  const updateCla = (name, state) => {
    if (!CLA_CHECK_RE.test(name || "")) return;
    if (state === "failing") {
      claState = "failing";
    } else if (state === "pending" && claState !== "failing") {
      claState = "pending";
    } else if (state === "passing" && claState === "not_configured") {
      claState = "passing";
    }
  };

  for (const run of checkRuns || []) {
    const rawName = run.name || "unnamed-check";
    const safeName = sanitizeCheckName(rawName, MAX_IDENTIFIER_LEN);
    const isCla = CLA_CHECK_RE.test(rawName);
    const isCircleCiRollup =
      rawName === "commit" &&
      Boolean(run.app && (run.app.slug === "circleci-checks" || run.app.id === 18001));
    if (run.status !== "completed") {
      pendingItems.push({ label: safeName, isCla, isCircleCiRollup });
      updateCla(rawName, "pending");
      continue;
    }
    const c = run.conclusion;
    if (c === "success" || c === "neutral" || c === "skipped") {
      passing += 1;
      updateCla(rawName, "passing");
    } else if (c === "cancelled") {
      cancelled.push(safeName);
    } else {
      failingItems.push({
        label: `${safeName}:${sanitizeToken(c || "failed", 24)}`,
        isCla,
        isCircleCiRollup
      });
      updateCla(rawName, "failing");
    }
  }

  for (const st of (combinedStatus && combinedStatus.statuses) || []) {
    const rawName = st.context || "unnamed-status";
    const safeName = sanitizeCheckName(rawName, MAX_IDENTIFIER_LEN);
    const isCla = CLA_CHECK_RE.test(rawName);
    const isCircleCiJob = /^ci\/circleci:/i.test(rawName);
    if (st.state === "success") {
      passing += 1;
      updateCla(rawName, "passing");
    } else if (st.state === "pending") {
      pendingItems.push({ label: safeName, isCla, isCircleCiRollup: false });
      updateCla(rawName, "pending");
      if (!isCla && isCircleCiJob) hasCircleCiJobPending = true;
    } else {
      failingItems.push({
        label: `${safeName}:${sanitizeToken(st.state || "failure", 24)}`,
        isCla,
        isCircleCiRollup: false
      });
      updateCla(rawName, "failing");
      if (!isCla && isCircleCiJob) hasCircleCiJobFailing = true;
    }
  }

  // Deduplicate CircleCI's workflow-level "commit" rollup across lists and counts
  // when underlying ci/circleci:* job statuses already report the same state.
  const dedupedFailing = hasCircleCiJobFailing
    ? failingItems.filter((item) => !item.isCircleCiRollup)
    : failingItems;
  const dedupedPending = hasCircleCiJobPending
    ? pendingItems.filter((item) => !item.isCircleCiRollup)
    : pendingItems;

  const failing = dedupedFailing.map((item) => item.label);
  const pending = dedupedPending.map((item) => item.label);
  const failingNonClaCount = dedupedFailing.filter((item) => !item.isCla).length;
  const pendingNonClaCount = dedupedPending.filter((item) => !item.isCla).length;

  const total = passing + failing.length + pending.length + cancelled.length;
  let status = "not_configured";
  if (total > 0) {
    if (failing.length > 0) status = "failing";
    else if (pending.length > 0) status = "pending";
    else if (passing > 0) status = "passing";
    else status = "cancelled";
  }

  return {
    status,
    total,
    passing,
    failing_count: failing.length,
    failing_non_cla_count: failingNonClaCount,
    pending_count: pending.length,
    pending_non_cla_count: pendingNonClaCount,
    cancelled_count: cancelled.length,
    has_pending_checks: pending.length > 0,
    has_pending_non_cla_checks: pendingNonClaCount > 0,
    failing: failing.slice(0, MAX_REPORTED_ITEMS),
    pending: pending.slice(0, MAX_REPORTED_ITEMS),
    cancelled: cancelled.slice(0, MAX_REPORTED_ITEMS),
    cla_status: claState,
    checks_truncated: Boolean(checksTruncated)
  };
}

function buildPrSignals({
  repo,
  pr,
  files,
  filesTruncated,
  filesError,
  reviews,
  reviewsTruncated,
  reviewsError,
  comments,
  commentsTruncated,
  commentsError,
  checkRuns,
  combinedStatus,
  checksTruncated,
  checksError,
  rawDiff,
  diffError,
  linkedItemsOverride
}) {
  const isDraft = Boolean(pr && pr.draft);
  const skippedForDraft = isDraft;
  const filenames = skippedForDraft ? [] : (files || []).map((f) => f.filename).filter(Boolean);
  const packagesSet = new Set();
  const areasSet = new Set();
  for (const f of filenames) {
    const pkg = classifyPackage(f);
    if (pkg) packagesSet.add(pkg);
    const area = classifyArea(f);
    if (area) areasSet.add(area);
  }
  const allTouchedPackages = Array.from(packagesSet).sort();
  const touchedPackages = allTouchedPackages.slice(0, MAX_TOUCHED_PACKAGES);
  const allTouchedAreas = Array.from(areasSet).sort();
  const touchedAreas = allTouchedAreas.slice(0, MAX_REPORTED_ITEMS);
  const touchesActive = allTouchedPackages.some(isActivePackage);
  const touchesV3 = allTouchedPackages.some(isV3MaintenancePackage);

  const hasLockfile = filenames.some((f) => LOCKFILE_RE.test(f));
  const hasManifest = filenames.some((f) => MANIFEST_RE.test(f));
  const lockfileWithoutManifest =
    !filesTruncated && !filesError && hasLockfile && !hasManifest;

  const modeFlips = skippedForDraft ? [] : detectModeFlips(rawDiff);
  const apiCandidates = skippedForDraft
    ? { status: "skipped_draft", files: [] }
    : detectApiCandidates(rawDiff, diffError, Boolean(filesTruncated));

  const hasTestFiles = filenames.some((f) => TEST_FILE_RE.test(f));
  const hasStoryOrVisual = filenames.some((f) => STORY_OR_VISUAL_RE.test(f));
  const touchesRuntimeSource = filenames.some(
    (f) =>
      PACKAGE_RUNTIME_RE.test(f) &&
      !TEST_FILE_RE.test(f) &&
      !STORY_OR_VISUAL_RE.test(f) &&
      !DOC_OR_CONFIG_RE.test(f) &&
      !/\.d\.ts$/i.test(f)
  );
  const touchesPublicApi = filenames.some((f) => PUBLIC_API_RE.test(f) && !TEST_FILE_RE.test(f));
  const touchesDesignSurface = filenames.some(
    (f) => DESIGN_SURFACE_RE.test(f) && !TEST_FILE_RE.test(f)
  );
  const touchesUiPaths = filenames.some(
    (f) => UI_PATH_RE.test(f) && !TEST_FILE_RE.test(f) && !STORY_OR_VISUAL_RE.test(f)
  );
  const touchesCorePaths = filenames.some((f) => CORE_PATH_RE.test(f) && !TEST_FILE_RE.test(f));
  const touchesToolingOrInfra = allTouchedAreas.some((area) => TOOLING_AREA_SET.has(area));

  const additions = Number(pr.additions || 0);
  const deletions = Number(pr.deletions || 0);
  const changedFilesCount = Number(pr.changed_files || filenames.length);
  const isLargeDiff =
    changedFilesCount > LARGE_DIFF_FILES || additions + deletions > LARGE_DIFF_LINES;

  const eligibleLinkedRepos = new Set([
    String(repo || "").toLowerCase(),
    "adobe/react-spectrum"
  ]);
  const linkedItems = skippedForDraft
    ? []
    : (
        Array.isArray(linkedItemsOverride)
          ? linkedItemsOverride
          : parseLinkedItems(pr.body || "", repo)
      ).slice(0, MAX_REPORTED_ITEMS);
  const eligibleLinkedItems = linkedItems.filter((item) =>
    eligibleLinkedRepos.has(String(item.repo || "").toLowerCase())
  );
  const hasConfirmedLinkedIssue = eligibleLinkedItems.some((item) => item.kind_hint === "issue");
  const hasUnverifiedLinkedItem = eligibleLinkedItems.some((item) => item.kind_hint === "unknown");
  const hasLinkedPrOnly =
    eligibleLinkedItems.length > 0 && !hasConfirmedLinkedIssue && !hasUnverifiedLinkedItem;

  const authorLogin = pr.user && pr.user.login ? pr.user.login : null;
  const headSha = pr.head && pr.head.sha ? sanitizeToken(pr.head.sha, 40) : null;
  const reviewSummary = skippedForDraft
    ? summarizeReviewDecision([], headSha, [], authorLogin)
    : summarizeReviewDecision(reviews, headSha, comments, authorLogin);
  reviewSummary.reviews_truncated = Boolean(reviewsTruncated);
  reviewSummary.comments_truncated = Boolean(commentsTruncated);
  reviewSummary.reviews_available = !reviewsError;
  reviewSummary.comments_available = !commentsError;
  const checksSummary = summarizeChecks(
    checkRuns,
    combinedStatus,
    checksError,
    skippedForDraft,
    checksTruncated
  );

  const mergeableState = sanitizeToken(pr.mergeable_state || "unknown", 24);
  const hasMergeConflicts =
    !skippedForDraft && (pr.mergeable === false || pr.mergeable_state === "dirty");
  const mergeabilityUnknown =
    !skippedForDraft && !hasMergeConflicts && (pr.mergeable === null || pr.mergeable === undefined);

  // Keep deterministic blocker reasons to fixed templates/counts with no raw attacker strings.
  // Draft PRs are ignored before Gate 1 (not bounced as deterministic blockers).
  const deterministicBlockers = [];
  const deterministicFlags = [];

  if (!skippedForDraft) {
    if (checksSummary.cla_status === "failing") {
      deterministicBlockers.push({ id: "cla_failing", reason: "Required CLA/DCO check is failing." });
    }
    if (hasMergeConflicts) {
      deterministicBlockers.push({
        id: "merge_conflicts",
        reason: "PR has merge conflicts with its base branch."
      });
    }
    if (checksSummary.failing_non_cla_count > 0) {
      deterministicBlockers.push({
        id: "ci_failing",
        reason: `${checksSummary.failing_non_cla_count} automated check(s) failing.`
      });
    }
    if (reviewSummary.unaddressed_change_request) {
      deterministicBlockers.push({
        id: "unaddressed_change_request",
        reason: "Authorized CHANGES_REQUESTED review has no newer commits or author reply."
      });
    }
    if (modeFlips.length > 0) {
      deterministicBlockers.push({
        id: "file_mode_flip",
        reason: `${modeFlips.length} non-executable file(s) flipped mode 100644 -> 100755.`
      });
    }
    if (lockfileWithoutManifest) {
      deterministicBlockers.push({
        id: "lockfile_without_manifest",
        reason: "Lockfile edited with no corresponding package.json change."
      });
    }

    if (isLargeDiff) {
      deterministicFlags.push({
        id: "large_diff",
        detail: `${changedFilesCount} files changed (+${additions}/-${deletions} lines).`
      });
    }
    if (eligibleLinkedItems.length === 0) {
      deterministicFlags.push({
        id: "no_linked_issue",
        detail: "No eligible issue reference found in PR body; run unlinked-PR readiness and alignment checks."
      });
    } else if (!hasConfirmedLinkedIssue && hasUnverifiedLinkedItem) {
      deterministicFlags.push({
        id: "unverified_linked_reference",
        detail: "Eligible linked reference(s) have unverified issue vs. PR kind; verify before waiving unlinked-PR checks."
      });
    } else if (hasLinkedPrOnly) {
      deterministicFlags.push({
        id: "linked_pr_only",
        detail: "Only pull request reference(s) found (no linked issue); verify direct follow-up or run unlinked-PR checks."
      });
    }
    if (checksSummary.pending_non_cla_count > 0) {
      deterministicFlags.push({
        id: "ci_pending",
        detail: `${checksSummary.pending_non_cla_count} automated check(s) still pending.`
      });
    }
    if (checksSummary.cla_status === "pending") {
      deterministicFlags.push({
        id: "cla_pending",
        detail: "Required CLA/DCO check is still pending."
      });
    }
    if (!filesTruncated && !filesError && touchesRuntimeSource && !hasTestFiles) {
      deterministicFlags.push({
        id: "no_test_files_changed",
        detail: "Runtime source files changed with zero test-file changes; check test applicability."
      });
    }
    if (touchesCorePaths) {
      deterministicFlags.push({
        id: "high_risk_core_paths",
        detail: "Touches shared core/interaction/a11y/layout/state paths; specialist review candidate."
      });
    }
    if (touchesPublicApi) {
      deterministicFlags.push({
        id: "public_api_surface",
        detail: "Touches public exports, type declarations, @react-types, or rfcs/; check prior API agreement."
      });
    } else if (apiCandidates.status === "detected" || apiCandidates.status === "detected_partial") {
      deterministicFlags.push({
        id: "api_surface_candidate",
        detail: "Exported declaration/interface edits detected in runtime src/ files (advisory; verify public vs. private/internal)."
      });
    }
    if (touchesDesignSurface) {
      deterministicFlags.push({
        id: "design_surface",
        detail: "Touches design-system, theme, token, or style files; check visual/design alignment."
      });
    }
    if (!filesTruncated && !filesError && touchesUiPaths && !hasStoryOrVisual) {
      deterministicFlags.push({
        id: "ui_without_story",
        detail: "UI component source changed with no modified story or visual-regression files in the diff (soft flag; PR may still cite an existing covering story)."
      });
    }
    if (touchesToolingOrInfra) {
      deterministicFlags.push({
        id: "tooling_or_infra_paths",
        detail: "Touches non-package tooling, benchmark, or workflow areas (perf/, scripts/, or .github/)."
      });
    }
    if (touchesV3) {
      deterministicFlags.push({
        id: "v3_maintenance_only",
        detail: "Touches Spectrum V3 maintenance-only package(s); bug fixes only, no new features."
      });
    }
  }

  return {
    data_trust: "untrusted_pr_derived",
    is_draft: isDraft,
    ignored_reason: isDraft ? "draft" : null,
    state: sanitizeToken(pr.state || "unknown", 24),
    base_ref: pr.base && pr.base.ref ? sanitizeToken(pr.base.ref, MAX_IDENTIFIER_LEN) : null,
    head_sha: headSha,
    mergeable: pr.mergeable === undefined ? null : pr.mergeable,
    mergeable_state: mergeableState,
    has_merge_conflicts: hasMergeConflicts,
    mergeability_unknown: mergeabilityUnknown,
    diff_stats: {
      changed_files: changedFilesCount,
      additions,
      deletions,
      is_large_diff: isLargeDiff,
      files_inspected: filenames.length,
      files_truncated: Boolean(filesTruncated),
      files_available: skippedForDraft ? false : !filesError,
      mode_flip_scan_status: skippedForDraft
        ? "skipped_draft"
        : diffError
          ? "unavailable"
          : "scanned"
    },
    packages: {
      touched: touchedPackages,
      touched_truncated: allTouchedPackages.length > touchedPackages.length,
      touched_areas: touchedAreas,
      touched_areas_truncated: allTouchedAreas.length > touchedAreas.length,
      touches_active_packages: touchesActive,
      touches_v3_maintenance_only: touchesV3
    },
    surfaces: {
      touches_runtime_source: touchesRuntimeSource,
      has_test_files: hasTestFiles,
      has_story_or_visual_test: hasStoryOrVisual,
      touches_ui_paths: touchesUiPaths,
      touches_public_api_surface: touchesPublicApi,
      api_candidate_status: apiCandidates.status,
      api_candidate_files: apiCandidates.files,
      touches_design_surface: touchesDesignSurface,
      touches_core_paths: touchesCorePaths,
      touches_tooling_or_infra: touchesToolingOrInfra
    },
    hygiene: {
      file_mode_flip_count: modeFlips.length,
      file_mode_flips: modeFlips.slice(0, MAX_REPORTED_ITEMS),
      lockfile_without_manifest: lockfileWithoutManifest
    },
    reviews: reviewSummary,
    checks: checksSummary,
    linked_items: linkedItems,
    linked_issue_status: skippedForDraft
      ? "skipped_draft"
      : hasConfirmedLinkedIssue
        ? "confirmed_issue"
        : eligibleLinkedItems.length === 0
          ? "none"
          : hasUnverifiedLinkedItem
            ? "unverified_ref"
            : "pr_only",
    deterministic_blockers: deterministicBlockers,
    deterministic_flags: deterministicFlags
  };
}

function ghApiJson(endpoint) {
  const out = execFileSync("gh", ["api", "--method", "GET", endpoint], {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024
  });
  return JSON.parse(out);
}

function ghApiRaw(endpoint, acceptHeader) {
  return execFileSync(
    "gh",
    ["api", "--method", "GET", "-H", `Accept: ${acceptHeader}`, endpoint],
    {
      encoding: "utf8",
      maxBuffer: 15 * 1024 * 1024
    }
  );
}

function resolveLinkedItemKinds(linkedItems, currentRepo) {
  const allowedRepos = new Set([String(currentRepo || "").toLowerCase(), "adobe/react-spectrum"]);
  // Prioritize closing references so a "Closes #123" is resolved before non-closing refs.
  const indices = linkedItems.map((_, idx) => idx);
  indices.sort((a, b) => Number(Boolean(linkedItems[b].is_closing)) - Number(Boolean(linkedItems[a].is_closing)));
  const resolved = linkedItems.map((item) => ({ ...item }));
  let lookups = 0;
  for (const idx of indices) {
    const item = resolved[idx];
    if (
      item.kind_hint !== "unknown" ||
      lookups >= MAX_LINKED_KIND_LOOKUPS ||
      !allowedRepos.has(String(item.repo || "").toLowerCase())
    ) {
      continue;
    }
    lookups += 1;
    try {
      const target = ghApiJson(`repos/${item.repo}/issues/${item.number}`);
      resolved[idx] = { ...item, kind_hint: target && target.pull_request ? "pull_request" : "issue" };
    } catch {
      // Leave kind_hint as "unknown" on lookup failure.
    }
  }
  return resolved;
}

function findMatchingLabelName(labels, targetName) {
  const targetLower = String(targetName || "").toLowerCase();
  for (const label of Array.isArray(labels) ? labels : []) {
    const name = typeof label === "string" ? label : label && label.name;
    if (name && name.toLowerCase() === targetLower) {
      return name;
    }
  }
  return null;
}

function planDeterministicPrPrecheck({ isDraft, claStatus, existingLabels }) {
  if (isDraft) {
    return {
      skip_agent: true,
      skip_reason: "draft",
      unsigned_cla: false,
      add_labels: [],
      remove_labels: [],
      post_comment: null
    };
  }

  const existingClaLabel = findMatchingLabelName(existingLabels, UNSIGNED_CLA_LABEL);

  if (claStatus === "failing") {
    return {
      skip_agent: true,
      skip_reason: "unsigned_cla",
      unsigned_cla: true,
      add_labels: existingClaLabel ? [] : [UNSIGNED_CLA_LABEL],
      remove_labels: [],
      post_comment: UNSIGNED_CLA_COMMENT
    };
  }

  if (claStatus === "passing" && existingClaLabel) {
    return {
      skip_agent: false,
      skip_reason: "",
      unsigned_cla: false,
      add_labels: [],
      remove_labels: [existingClaLabel],
      post_comment: null
    };
  }

  return {
    skip_agent: false,
    skip_reason: "",
    unsigned_cla: false,
    add_labels: [],
    remove_labels: [],
    post_comment: null
  };
}

function checkPrClaStatus({ repo, prNumber }) {
  // Lightweight read-only CLA check for deterministic pre-triage (no diff/review/comment fetches).
  const pr = ghApiJson(`repos/${repo}/pulls/${prNumber}`);
  if (pr && pr.draft) {
    return {
      is_draft: true,
      cla_status: "skipped_draft",
      checks_error: null
    };
  }

  let checkRuns = [];
  let combinedStatus = null;
  let checksTruncated = false;
  let checksError = null;
  const headSha = pr.head && pr.head.sha;
  if (headSha) {
    try {
      const cr = ghApiJson(`repos/${repo}/commits/${headSha}/check-runs?per_page=100`);
      checkRuns = Array.isArray(cr.check_runs) ? cr.check_runs : [];
      combinedStatus = ghApiJson(`repos/${repo}/commits/${headSha}/status`);
      const statusesCount =
        combinedStatus && Array.isArray(combinedStatus.statuses) ? combinedStatus.statuses.length : 0;
      checksTruncated =
        (Number(cr.total_count || 0) > checkRuns.length) ||
        checkRuns.length >= 100 ||
        statusesCount >= 100;
    } catch (err) {
      checksError = err && err.message ? err.message.split("\n")[0] : "check API unavailable";
    }
  }

  const checksSummary = summarizeChecks(
    checkRuns,
    combinedStatus,
    checksError,
    false,
    checksTruncated
  );

  return {
    is_draft: false,
    cla_status: checksSummary.cla_status,
    checks_error: checksError
  };
}

function collectPrSignals({ repo, prNumber }) {
  // Fail closed if primary PR metadata (including draft status) cannot be read.
  const pr = ghApiJson(`repos/${repo}/pulls/${prNumber}`);
  if (pr && pr.draft) {
    return buildPrSignals({
      repo,
      pr,
      files: [],
      filesTruncated: false,
      filesError: null,
      reviews: [],
      reviewsTruncated: false,
      reviewsError: null,
      comments: [],
      commentsTruncated: false,
      commentsError: null,
      checkRuns: [],
      combinedStatus: null,
      checksTruncated: false,
      checksError: null,
      rawDiff: null,
      diffError: null
    });
  }

  const files = [];
  let filesTruncated = false;
  let filesError = null;
  try {
    for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
      const batch = ghApiJson(
        `repos/${repo}/pulls/${prNumber}/files?per_page=${FILES_PER_PAGE}&page=${page}`
      );
      files.push(...batch);
      if (batch.length < FILES_PER_PAGE) break;
      if (page === MAX_FILE_PAGES && Number(pr.changed_files || 0) > files.length) {
        filesTruncated = true;
      }
    }
  } catch (err) {
    filesError = err && err.message ? err.message.split("\n")[0] : "files API unavailable";
  }

  let reviews = [];
  let reviewsTruncated = false;
  let reviewsError = null;
  try {
    reviews = ghApiJson(`repos/${repo}/pulls/${prNumber}/reviews?per_page=100`);
    reviewsTruncated = Array.isArray(reviews) && reviews.length >= 100;
  } catch (err) {
    reviewsError = err && err.message ? err.message.split("\n")[0] : "reviews API unavailable";
  }

  let comments = [];
  let commentsTruncated = false;
  let commentsError = null;
  try {
    const issueComments = ghApiJson(`repos/${repo}/issues/${prNumber}/comments?per_page=100`);
    const reviewComments = ghApiJson(`repos/${repo}/pulls/${prNumber}/comments?per_page=100`);
    comments = [...issueComments, ...reviewComments];
    commentsTruncated =
      (Array.isArray(issueComments) && issueComments.length >= 100) ||
      (Array.isArray(reviewComments) && reviewComments.length >= 100);
  } catch (err) {
    commentsError = err && err.message ? err.message.split("\n")[0] : "comments API unavailable";
  }

  let checkRuns = [];
  let combinedStatus = null;
  let checksTruncated = false;
  let checksError = null;
  const headSha = pr.head && pr.head.sha;
  if (headSha) {
    try {
      const cr = ghApiJson(`repos/${repo}/commits/${headSha}/check-runs?per_page=100`);
      checkRuns = Array.isArray(cr.check_runs) ? cr.check_runs : [];
      combinedStatus = ghApiJson(`repos/${repo}/commits/${headSha}/status`);
      const statusesCount =
        combinedStatus && Array.isArray(combinedStatus.statuses) ? combinedStatus.statuses.length : 0;
      checksTruncated =
        (Number(cr.total_count || 0) > checkRuns.length) ||
        checkRuns.length >= 100 ||
        statusesCount >= 100;
    } catch (err) {
      checksError = err && err.message ? err.message.split("\n")[0] : "check API unavailable";
    }
  }

  let rawDiff = null;
  let diffError = null;
  try {
    rawDiff = ghApiRaw(`repos/${repo}/pulls/${prNumber}`, "application/vnd.github.v3.diff");
  } catch (err) {
    diffError = err && err.message ? err.message.split("\n")[0] : "diff API unavailable";
  }

  const parsedLinked = parseLinkedItems(pr.body || "", repo).slice(0, MAX_REPORTED_ITEMS);
  const resolvedLinked = resolveLinkedItemKinds(parsedLinked, repo);

  return buildPrSignals({
    repo,
    pr,
    files,
    filesTruncated,
    filesError,
    reviews,
    reviewsTruncated,
    reviewsError,
    comments,
    commentsTruncated,
    commentsError,
    checkRuns,
    combinedStatus,
    checksTruncated,
    checksError,
    rawDiff,
    diffError,
    linkedItemsOverride: resolvedLinked
  });
}

if (require.main === module) {
  const [repo, prNumberArg] = process.argv.slice(2);
  if (!repo || !/^[1-9][0-9]*$/.test(prNumberArg || "")) {
    console.error("Usage: node pr-signals.js <owner/repo> <pr_number>");
    process.exit(1);
  }
  const signals = collectPrSignals({ repo, prNumber: Number(prNumberArg) });
  process.stdout.write(JSON.stringify(signals, null, 2) + "\n");
}

module.exports = {
  LARGE_DIFF_LINES,
  LARGE_DIFF_FILES,
  AUTHORIZED_REVIEWER_ASSOCIATIONS,
  UNSIGNED_CLA_LABEL,
  UNSIGNED_CLA_COMMENT,
  sanitizeToken,
  sanitizeCheckName,
  classifyPackage,
  classifyArea,
  isActivePackage,
  isV3MaintenancePackage,
  parseLinkedItems,
  detectApiCandidates,
  detectModeFlips,
  summarizeReviewDecision,
  summarizeChecks,
  buildPrSignals,
  planDeterministicPrPrecheck,
  checkPrClaStatus,
  collectPrSignals
};
