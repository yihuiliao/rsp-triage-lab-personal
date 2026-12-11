#!/usr/bin/env node
"use strict";

const {
  MAX_IDENTIFIER_LEN,
  MAX_REPORTED_ITEMS,
  MAX_TOUCHED_PACKAGES,
  sanitizeCheckName,
  sanitizeToken,
  validatePrNumber,
  validateRepoSlug
} = require("./lib/sanitize.js");
const {
  CORE_PATH_RE,
  DESIGN_SURFACE_RE,
  DOC_OR_CONFIG_RE,
  LOCKFILE_RE,
  MANIFEST_RE,
  PACKAGE_RUNTIME_RE,
  PUBLIC_API_INDEX_RE,
  PUBLIC_API_TYPES_RE,
  RFC_PATH_RE,
  STORY_OR_VISUAL_RE,
  TEST_FILE_RE,
  TOOLING_AREA_SET,
  UI_PATH_RE,
  classifyArea,
  classifyPackage,
  isActivePackage,
  isV3MaintenancePackage
} = require("./lib/package-scope.js");
const {
  countDiffFiles,
  detectApiCandidates,
  detectModeFlips,
  parseDiffGitPath,
  parseLinkedItems,
  stripHtmlCommentsAndCode
} = require("./lib/diff-parser.js");
const {
  AUTHORIZED_REVIEWER_ASSOCIATIONS,
  UNSIGNED_CLA_COMMENT,
  UNSIGNED_CLA_LABEL,
  findMatchingLabelName,
  isNonBlockingLintCheck,
  isTrustedClaCheckRun,
  isTrustedClaStatus,
  planDeterministicPrPrecheck,
  summarizeChecks,
  summarizeReviewDecision
} = require("./lib/checks-reviews.js");
const {
  MAX_COMMENT_PAGES,
  MAX_REVIEW_PAGES,
  fetchCommitChecks,
  fetchPrDiff,
  fetchPrFiles,
  ghApiDelete,
  ghApiJson,
  ghApiPost,
  ghApiRaw,
  resolveLinkedItemKinds
} = require("./lib/github-client.js");

const LARGE_DIFF_LINES = 400;
const LARGE_DIFF_FILES = 10;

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
  diffTruncated,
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

  const additions = Number(pr.additions || 0);
  const deletions = Number(pr.deletions || 0);
  const changedFilesCount = Number(pr.changed_files || filenames.length);
  const isLargeDiff =
    changedFilesCount > LARGE_DIFF_FILES || additions + deletions > LARGE_DIFF_LINES;

  const diffHeaderCount = skippedForDraft ? 0 : countDiffFiles(rawDiff);
  const isDiffTruncated = Boolean(
    filesTruncated ||
      diffTruncated ||
      (diffHeaderCount > 0 && changedFilesCount > diffHeaderCount)
  );

  const modeFlips = skippedForDraft ? [] : detectModeFlips(rawDiff);
  const apiCandidates = skippedForDraft
    ? { status: "skipped_draft", files: [] }
    : detectApiCandidates(rawDiff, diffError, isDiffTruncated);

  const hasTestFiles = filenames.some((f) => TEST_FILE_RE.test(f));
  const hasStoryOrVisual = filenames.some((f) => STORY_OR_VISUAL_RE.test(f));
  const isNonTestSource = (f) => !TEST_FILE_RE.test(f) && !DOC_OR_CONFIG_RE.test(f);
  const touchesRuntimeSource = filenames.some(
    (f) =>
      PACKAGE_RUNTIME_RE.test(f) &&
      isNonTestSource(f) &&
      !STORY_OR_VISUAL_RE.test(f) &&
      !/\.d\.ts$/i.test(f)
  );
  const touchesPublicApi = filenames.some(
    (f) =>
      RFC_PATH_RE.test(f) ||
      (PACKAGE_RUNTIME_RE.test(f) &&
        !TEST_FILE_RE.test(f) &&
        !STORY_OR_VISUAL_RE.test(f) &&
        (PUBLIC_API_TYPES_RE.test(f) ||
          (PUBLIC_API_INDEX_RE.test(f) && !DOC_OR_CONFIG_RE.test(f))))
  );
  const touchesDesignSurface = filenames.some(
    (f) => DESIGN_SURFACE_RE.test(f) && isNonTestSource(f) && !STORY_OR_VISUAL_RE.test(f)
  );
  const touchesUiPaths = filenames.some(
    (f) => UI_PATH_RE.test(f) && isNonTestSource(f) && !STORY_OR_VISUAL_RE.test(f)
  );
  const touchesCorePaths = filenames.some(
    (f) => CORE_PATH_RE.test(f) && isNonTestSource(f) && !STORY_OR_VISUAL_RE.test(f)
  );
  const touchesToolingOrInfra = allTouchedAreas.some((area) => TOOLING_AREA_SET.has(area));

  const eligibleLinkedRepos = new Set([
    String(repo || "").toLowerCase(),
    "adobe/react-spectrum"
  ]);
  const selfPrNumber = pr && Number.isSafeInteger(Number(pr.number)) ? Number(pr.number) : null;
  const rawLinkedItems = skippedForDraft
    ? []
    : Array.isArray(linkedItemsOverride)
      ? linkedItemsOverride
      : parseLinkedItems(pr.body || "", repo, selfPrNumber);
  const eligibleLinkedItems = rawLinkedItems
    .filter((item) => {
      if (!item || !item.repo) return false;
      const itemRepoLower = String(item.repo).toLowerCase();
      if (!eligibleLinkedRepos.has(itemRepoLower)) return false;
      if (
        selfPrNumber !== null &&
        Number(item.number) === selfPrNumber &&
        itemRepoLower === String(repo || "").toLowerCase()
      ) {
        return false;
      }
      return true;
    })
    .map((item) => ({
      repo: sanitizeToken(item.repo, MAX_IDENTIFIER_LEN),
      number: Number(item.number),
      is_closing: Boolean(item.is_closing),
      kind_hint:
        item.kind_hint === "issue" || item.kind_hint === "pull_request"
          ? item.kind_hint
          : "unknown"
    }))
    .sort((a, b) => Number(b.is_closing) - Number(a.is_closing))
    .slice(0, MAX_REPORTED_ITEMS);
  const linkedItems = eligibleLinkedItems;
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
  const reviewCoverageIncomplete = Boolean(
    reviewsTruncated || commentsTruncated || reviewsError || commentsError
  );
  if (reviewCoverageIncomplete && reviewSummary.unaddressed_change_request) {
    // Coverage limits must never emit an automatic Gate 2 blocker.
    reviewSummary.unaddressed_change_request = false;
    reviewSummary.change_request_coverage_incomplete = true;
  }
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
    if (checksSummary.failing_blocking_count > 0) {
      deterministicBlockers.push({
        id: "ci_failing",
        reason: `${checksSummary.failing_blocking_count} blocking automated check(s) failing.`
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

    if (hasMergeConflicts) {
      deterministicFlags.push({
        id: "merge_conflicts",
        detail:
          "PR has merge conflicts with its base branch (non-blocking callout; evaluate PR substance without blocking on rebase)."
      });
    }
    if (checksSummary.failing_non_blocking_count > 0) {
      deterministicFlags.push({
        id: "ci_lint_failing",
        detail: `${checksSummary.failing_non_blocking_count} lint/formatting/metadata check(s) failing (non-blocking callout).`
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
        detail:
          "No eligible issue reference found in PR body; run unlinked-PR readiness and alignment checks."
      });
    } else if (!hasConfirmedLinkedIssue && hasUnverifiedLinkedItem) {
      deterministicFlags.push({
        id: "unverified_linked_reference",
        detail:
          "Eligible linked reference(s) have unverified issue vs. PR kind; verify before waiving unlinked-PR checks."
      });
    } else if (hasLinkedPrOnly) {
      deterministicFlags.push({
        id: "linked_pr_only",
        detail:
          "Only pull request reference(s) found (no linked issue); verify direct follow-up or run unlinked-PR checks."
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
        detail:
          "Touches public exports, type declarations, @react-types, or rfcs/; check prior API agreement."
      });
    } else if (apiCandidates.status === "detected" || apiCandidates.status === "detected_partial") {
      deterministicFlags.push({
        id: "api_surface_candidate",
        detail:
          "Exported declaration/interface edits detected in runtime src/ files (advisory; verify public vs. private/internal)."
      });
    }
    if (touchesDesignSurface) {
      deterministicFlags.push({
        id: "design_surface",
        detail:
          "Touches design-system, theme, token, or style files; check visual/design alignment."
      });
    }
    if (!filesTruncated && !filesError && touchesUiPaths && !hasStoryOrVisual) {
      deterministicFlags.push({
        id: "ui_without_story",
        detail:
          "UI component source changed with no modified story or visual-regression files in the diff (soft flag; PR may still cite an existing covering story)."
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
      diff_truncated: isDiffTruncated,
      files_available: skippedForDraft ? false : !filesError,
      mode_flip_scan_status: skippedForDraft
        ? "skipped_draft"
        : diffError
          ? "unavailable"
          : isDiffTruncated
            ? "truncated"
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

function checkPrClaStatus({ repo, prNumber, apiGet = ghApiJson }) {
  const validRepo = validateRepoSlug(repo);
  const validPrNumber = validatePrNumber(prNumber);
  // Lightweight read-only CLA check for deterministic pre-triage (no diff/review/comment fetches).
  const pr = apiGet(`repos/${validRepo}/pulls/${validPrNumber}`);
  if (pr && pr.draft) {
    return {
      is_draft: true,
      cla_status: "skipped_draft",
      checks_truncated: false,
      checks_error: null
    };
  }

  const headSha = pr.head && pr.head.sha;
  const { checkRuns, combinedStatus, checksTruncated, checksError } = fetchCommitChecks(
    validRepo,
    headSha,
    apiGet
  );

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
    checks_truncated: checksSummary.checks_truncated,
    checks_error: checksError
  };
}

function collectPrSignals({ repo, prNumber, apiGet = ghApiJson, apiRaw = ghApiRaw }) {
  const validRepo = validateRepoSlug(repo);
  const validPrNumber = validatePrNumber(prNumber);
  // Fail closed if primary PR metadata (including draft status) cannot be read.
  const pr = apiGet(`repos/${validRepo}/pulls/${validPrNumber}`);
  if (pr && pr.draft) {
    return buildPrSignals({
      repo: validRepo,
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

  const { files, filesTruncated, filesError } = fetchPrFiles(
    validRepo,
    validPrNumber,
    pr.changed_files,
    apiGet
  );

  const reviews = [];
  let reviewsTruncated = false;
  let reviewsError = null;
  try {
    for (let page = 1; page <= MAX_REVIEW_PAGES; page += 1) {
      const batch = apiGet(
        `repos/${validRepo}/pulls/${validPrNumber}/reviews?per_page=100&page=${page}`
      );
      if (!Array.isArray(batch)) break;
      reviews.push(...batch);
      if (batch.length < 100) break;
      if (page === MAX_REVIEW_PAGES) reviewsTruncated = true;
    }
  } catch (err) {
    reviewsError = err && err.message ? err.message.split("\n")[0] : "reviews API unavailable";
  }

  const comments = [];
  let commentsTruncated = false;
  let commentsError = null;
  try {
    for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
      const batch = apiGet(
        `repos/${validRepo}/issues/${validPrNumber}/comments?per_page=100&page=${page}`
      );
      if (!Array.isArray(batch)) break;
      comments.push(...batch);
      if (batch.length < 100) break;
      if (page === MAX_COMMENT_PAGES) commentsTruncated = true;
    }
  } catch (err) {
    commentsError =
      err && err.message ? err.message.split("\n")[0] : "issue comments API unavailable";
  }
  try {
    for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
      const batch = apiGet(
        `repos/${validRepo}/pulls/${validPrNumber}/comments?per_page=100&page=${page}`
      );
      if (!Array.isArray(batch)) break;
      comments.push(...batch);
      if (batch.length < 100) break;
      if (page === MAX_COMMENT_PAGES) commentsTruncated = true;
    }
  } catch (err) {
    const msg = err && err.message ? err.message.split("\n")[0] : "review comments API unavailable";
    commentsError = commentsError ? `${commentsError}; ${msg}` : msg;
  }

  const headSha = pr.head && pr.head.sha;
  const { checkRuns, combinedStatus, checksTruncated, checksError } = fetchCommitChecks(
    validRepo,
    headSha,
    apiGet
  );

  const { rawDiff, diffError } = fetchPrDiff(validRepo, validPrNumber, apiRaw);

  const eligibleRepos = new Set([validRepo.toLowerCase(), "adobe/react-spectrum"]);
  const parsedLinked = parseLinkedItems(pr.body || "", validRepo, validPrNumber)
    .filter((item) => eligibleRepos.has(String(item.repo || "").toLowerCase()))
    .sort((a, b) => Number(b.is_closing) - Number(a.is_closing))
    .slice(0, MAX_REPORTED_ITEMS);
  const resolvedLinked = resolveLinkedItemKinds(parsedLinked, validRepo, apiGet);

  return buildPrSignals({
    repo: validRepo,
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
  const signals = collectPrSignals({
    repo: validateRepoSlug(repo),
    prNumber: Number(prNumberArg)
  });
  process.stdout.write(JSON.stringify(signals, null, 2) + "\n");
}

module.exports = {
  LARGE_DIFF_LINES,
  LARGE_DIFF_FILES,
  AUTHORIZED_REVIEWER_ASSOCIATIONS,
  UNSIGNED_CLA_LABEL,
  UNSIGNED_CLA_COMMENT,
  validateRepoSlug,
  validatePrNumber,
  sanitizeToken,
  sanitizeCheckName,
  stripHtmlCommentsAndCode,
  parseDiffGitPath,
  classifyPackage,
  classifyArea,
  isActivePackage,
  isV3MaintenancePackage,
  parseLinkedItems,
  countDiffFiles,
  detectApiCandidates,
  detectModeFlips,
  summarizeReviewDecision,
  summarizeChecks,
  isTrustedClaCheckRun,
  isTrustedClaStatus,
  isNonBlockingLintCheck,
  findMatchingLabelName,
  buildPrSignals,
  planDeterministicPrPrecheck,
  fetchCommitChecks,
  fetchPrFiles,
  fetchPrDiff,
  resolveLinkedItemKinds,
  ghApiJson,
  ghApiRaw,
  ghApiPost,
  ghApiDelete,
  checkPrClaStatus,
  collectPrSignals
};
