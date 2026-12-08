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
const VALID_NPM_PKG_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

const LOCKFILE_RE = /(^|\/)(yarn\.lock|package-lock\.json|pnpm-lock\.yaml)$/;
const MANIFEST_RE = /(^|\/)package\.json$/;
const EXECUTABLE_PATH_RE = /(^|\/)(bin|scripts)\/|\.sh$/i;
const TEST_FILE_RE = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[jt]sx?$/i;
const STORY_OR_VISUAL_RE = /(^|\/)(stories|__snapshots__)\/|\.stories\.[jt]sx?$|\.chromatic\./i;
const DOC_OR_CONFIG_RE = /(^|\/)(docs|examples|starters|\.github)\/|\.(md|mdx|json|ya?ml|lock|txt|svg|png|jpe?g|gif|webp)$/i;
const PUBLIC_API_RE = /(^|\/)index\.[jt]sx?$|\.d\.ts$|^packages\/@react-types\/|^rfcs\//i;
const DESIGN_SURFACE_RE = /^packages\/@react-spectrum\/|^packages\/@adobe\/react-spectrum\/|\.s2\.css$|\/(tokens|themes?|styles?)\//i;
const UI_PATH_RE = /^packages\/(@react-spectrum|@adobe\/react-spectrum|react-aria-components)\//i;
const CORE_PATH_RE = new RegExp(
  [
    "^packages/@react-aria/(interactions|focus|overlays|dnd|selection|grid|table|listbox|menu|combobox|datepicker|calendar|utils|ssr|i18n|live-announcer|virtualizer)/",
    "^packages/@react-stately/(collections|selection|layout|virtualizer|overlays|grid|table|tree|dnd|datepicker|calendar)/",
    "^packages/@internationalized/",
    "^packages/react-aria-components/src/(Collection|Selection|Focus|Overlay|Popover|Modal|Virtualizer|Table|GridList|ListBox|ComboBox|DatePicker|Calendar|Menu|Dialog)"
  ].join("|"),
  "i"
);
const CLA_CHECK_RE = /\b(cla|dco|license\/cla|adobe-cla)\b/i;

function sanitizeToken(value, maxLen = MAX_IDENTIFIER_LEN) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/[^A-Za-z0-9@._/:-]/g, "_")
    .replace(/_+/g, "_")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function classifyPackage(filePath) {
  if (typeof filePath !== "string") return null;
  let candidate = null;
  const scoped = filePath.match(/^packages\/(@[^/]+\/[^/]+)\//);
  if (scoped) {
    candidate = scoped[1];
  } else {
    const unscoped = filePath.match(/^packages\/([^/]+)\//);
    if (unscoped) {
      candidate = unscoped[1];
    } else if (/^rfcs\//.test(filePath)) {
      candidate = "rfcs";
    }
  }
  if (!candidate || candidate.length > MAX_PACKAGE_LEN || !VALID_NPM_PKG_RE.test(candidate)) {
    return null;
  }
  return candidate;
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
      if (!existing.kind_hint && kindHint) existing.kind_hint = kindHint;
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
    addRef(m[2], m[4], Boolean(m[1]), m[3] === "pull" ? "pull_request" : "issue");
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

function summarizeChecks(checkRuns, combinedStatus, accessError) {
  if (accessError) {
    return {
      status: "unavailable",
      error: "check API unavailable",
      total: 0,
      passing: 0,
      failing_count: 0,
      pending_count: 0,
      failing: [],
      pending: [],
      cla_status: "unavailable"
    };
  }

  const failing = [];
  const pending = [];
  let failingNonClaCount = 0;
  let passing = 0;
  let claState = "not_configured";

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
    const safeName = sanitizeToken(rawName, MAX_IDENTIFIER_LEN);
    if (run.status !== "completed") {
      pending.push(safeName);
      updateCla(rawName, "pending");
      continue;
    }
    const c = run.conclusion;
    if (c === "success" || c === "neutral" || c === "skipped") {
      passing += 1;
      updateCla(rawName, "passing");
    } else {
      failing.push(`${safeName}:${sanitizeToken(c || "failed", 24)}`);
      updateCla(rawName, "failing");
      if (!CLA_CHECK_RE.test(rawName)) failingNonClaCount += 1;
    }
  }

  for (const st of (combinedStatus && combinedStatus.statuses) || []) {
    const rawName = st.context || "unnamed-status";
    const safeName = sanitizeToken(rawName, MAX_IDENTIFIER_LEN);
    if (st.state === "success") {
      passing += 1;
      updateCla(rawName, "passing");
    } else if (st.state === "pending") {
      pending.push(safeName);
      updateCla(rawName, "pending");
    } else {
      failing.push(`${safeName}:${sanitizeToken(st.state || "failure", 24)}`);
      updateCla(rawName, "failing");
      if (!CLA_CHECK_RE.test(rawName)) failingNonClaCount += 1;
    }
  }

  const total = passing + failing.length + pending.length;
  let status = "not_configured";
  if (total > 0) {
    if (failing.length > 0) status = "failing";
    else if (pending.length > 0) status = "pending";
    else status = "passing";
  }

  return {
    status,
    total,
    passing,
    failing_count: failing.length,
    failing_non_cla_count: failingNonClaCount,
    pending_count: pending.length,
    failing: failing.slice(0, MAX_REPORTED_ITEMS),
    pending: pending.slice(0, MAX_REPORTED_ITEMS),
    cla_status: claState
  };
}

function buildPrSignals({
  repo,
  pr,
  files,
  filesTruncated,
  reviews,
  comments,
  checkRuns,
  combinedStatus,
  checksError,
  rawDiff,
  diffError
}) {
  const filenames = (files || []).map((f) => f.filename).filter(Boolean);
  const packagesSet = new Set();
  for (const f of filenames) {
    const pkg = classifyPackage(f);
    if (pkg) packagesSet.add(pkg);
  }
  const allTouchedPackages = Array.from(packagesSet).sort();
  const touchedPackages = allTouchedPackages.slice(0, MAX_TOUCHED_PACKAGES);
  const touchesActive = allTouchedPackages.some(isActivePackage);
  const touchesV3 = allTouchedPackages.some(isV3MaintenancePackage);

  const hasLockfile = filenames.some((f) => LOCKFILE_RE.test(f));
  const hasManifest = filenames.some((f) => MANIFEST_RE.test(f));
  const lockfileWithoutManifest = hasLockfile && !hasManifest;

  const modeFlips = detectModeFlips(rawDiff);

  const hasTestFiles = filenames.some((f) => TEST_FILE_RE.test(f));
  const hasStoryOrVisual = filenames.some((f) => STORY_OR_VISUAL_RE.test(f));
  const touchesRuntimeSource = filenames.some(
    (f) => !TEST_FILE_RE.test(f) && !STORY_OR_VISUAL_RE.test(f) && !DOC_OR_CONFIG_RE.test(f)
  );
  const touchesPublicApi = filenames.some((f) => PUBLIC_API_RE.test(f));
  const touchesDesignSurface = filenames.some((f) => DESIGN_SURFACE_RE.test(f));
  const touchesUiPaths = filenames.some(
    (f) => UI_PATH_RE.test(f) && !TEST_FILE_RE.test(f) && !STORY_OR_VISUAL_RE.test(f)
  );
  const touchesCorePaths = filenames.some((f) => CORE_PATH_RE.test(f) && !TEST_FILE_RE.test(f));

  const additions = Number(pr.additions || 0);
  const deletions = Number(pr.deletions || 0);
  const changedFilesCount = Number(pr.changed_files || filenames.length);
  const isLargeDiff =
    changedFilesCount > LARGE_DIFF_FILES || additions + deletions > LARGE_DIFF_LINES;

  const linkedItems = parseLinkedItems(pr.body || "", repo).slice(0, MAX_REPORTED_ITEMS);
  const hasLinkedIssue = linkedItems.some((item) => item.kind_hint !== "pull_request");

  const authorLogin = pr.user && pr.user.login ? pr.user.login : null;
  const headSha = pr.head && pr.head.sha ? sanitizeToken(pr.head.sha, 40) : null;
  const reviewSummary = summarizeReviewDecision(reviews, headSha, comments, authorLogin);
  const checksSummary = summarizeChecks(checkRuns, combinedStatus, checksError);

  const mergeableState = sanitizeToken(pr.mergeable_state || "unknown", 24);
  const hasMergeConflicts = pr.mergeable === false || pr.mergeable_state === "dirty";

  // Keep deterministic blocker reasons to fixed templates/counts with no raw attacker strings.
  const deterministicBlockers = [];
  if (pr.draft) {
    deterministicBlockers.push({ id: "draft", reason: "PR is marked as Draft / WIP." });
  }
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

  const deterministicFlags = [];
  if (isLargeDiff) {
    deterministicFlags.push({
      id: "large_diff",
      detail: `${changedFilesCount} files changed (+${additions}/-${deletions} lines).`
    });
  }
  if (!hasLinkedIssue) {
    deterministicFlags.push({
      id: "no_linked_issue",
      detail: "No issue reference found in PR body; run unlinked context and alignment checks."
    });
  }
  if (touchesRuntimeSource && !hasTestFiles) {
    deterministicFlags.push({
      id: "no_test_files_changed",
      detail: "Runtime source files changed with zero test-file changes; check test applicability."
    });
  }
  if (touchesCorePaths) {
    deterministicFlags.push({
      id: "high_risk_core_paths",
      detail: "Touches shared core/interaction/a11y/layout paths; specialist review candidate."
    });
  }
  if (touchesPublicApi) {
    deterministicFlags.push({
      id: "public_api_surface",
      detail: "Touches public exports, type declarations, @react-types, or rfcs/; check prior API agreement."
    });
  }
  if (touchesDesignSurface) {
    deterministicFlags.push({
      id: "design_surface",
      detail: "Touches design-system, theme, token, or style files; check visual/design alignment."
    });
  }
  if (touchesUiPaths && !hasStoryOrVisual) {
    deterministicFlags.push({
      id: "ui_without_story",
      detail: "UI component source changed without story or visual-regression updates (soft flag)."
    });
  }
  if (touchesV3) {
    deterministicFlags.push({
      id: "v3_maintenance_only",
      detail: "Touches Spectrum V3 maintenance-only package(s); bug fixes only, no new features."
    });
  }

  return {
    data_trust: "untrusted_pr_derived",
    is_draft: Boolean(pr.draft),
    state: sanitizeToken(pr.state || "unknown", 24),
    base_ref: pr.base && pr.base.ref ? sanitizeToken(pr.base.ref, MAX_IDENTIFIER_LEN) : null,
    head_sha: headSha,
    mergeable: pr.mergeable === undefined ? null : pr.mergeable,
    mergeable_state: mergeableState,
    has_merge_conflicts: hasMergeConflicts,
    diff_stats: {
      changed_files: changedFilesCount,
      additions,
      deletions,
      is_large_diff: isLargeDiff,
      files_inspected: filenames.length,
      files_truncated: Boolean(filesTruncated),
      mode_flip_scan_status: diffError ? "unavailable" : "scanned"
    },
    packages: {
      touched: touchedPackages,
      touched_truncated: allTouchedPackages.length > touchedPackages.length,
      touches_active_packages: touchesActive,
      touches_v3_maintenance_only: touchesV3
    },
    surfaces: {
      touches_runtime_source: touchesRuntimeSource,
      has_test_files: hasTestFiles,
      has_story_or_visual_test: hasStoryOrVisual,
      touches_ui_paths: touchesUiPaths,
      touches_public_api_surface: touchesPublicApi,
      touches_design_surface: touchesDesignSurface,
      touches_core_paths: touchesCorePaths
    },
    hygiene: {
      file_mode_flip_count: modeFlips.length,
      file_mode_flips: modeFlips.slice(0, MAX_REPORTED_ITEMS),
      lockfile_without_manifest: lockfileWithoutManifest
    },
    reviews: reviewSummary,
    checks: checksSummary,
    linked_items: linkedItems,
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

function collectPrSignals({ repo, prNumber }) {
  const pr = ghApiJson(`repos/${repo}/pulls/${prNumber}`);

  const files = [];
  let filesTruncated = false;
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

  const reviews = ghApiJson(`repos/${repo}/pulls/${prNumber}/reviews?per_page=100`);
  const issueComments = ghApiJson(`repos/${repo}/issues/${prNumber}/comments?per_page=100`);
  const reviewComments = ghApiJson(`repos/${repo}/pulls/${prNumber}/comments?per_page=100`);
  const comments = [...issueComments, ...reviewComments];

  let checkRuns = [];
  let combinedStatus = null;
  let checksError = null;
  const headSha = pr.head && pr.head.sha;
  if (headSha) {
    try {
      const cr = ghApiJson(`repos/${repo}/commits/${headSha}/check-runs?per_page=100`);
      checkRuns = Array.isArray(cr.check_runs) ? cr.check_runs : [];
      combinedStatus = ghApiJson(`repos/${repo}/commits/${headSha}/status`);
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

  return buildPrSignals({
    repo,
    pr,
    files,
    filesTruncated,
    reviews,
    comments,
    checkRuns,
    combinedStatus,
    checksError,
    rawDiff,
    diffError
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
  sanitizeToken,
  classifyPackage,
  isActivePackage,
  isV3MaintenancePackage,
  parseLinkedItems,
  detectModeFlips,
  summarizeReviewDecision,
  summarizeChecks,
  buildPrSignals,
  collectPrSignals
};
