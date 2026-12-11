"use strict";

const { MAX_IDENTIFIER_LEN, MAX_REPORTED_ITEMS, sanitizeCheckName, sanitizeToken } = require("./sanitize.js");

const AUTHORIZED_REVIEWER_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const TRUSTED_CLA_APP_SLUGS = new Set([
  "adobe-cla-bot",
  "cla-assistant",
  "dco",
  "linux-foundation-easycla"
]);
const TRUSTED_CLA_APP_IDS = new Set([22537]);
const TRUSTED_CLA_STATUS_CREATORS = new Set([
  "adobe-cla-bot[bot]",
  "cla-assistant",
  "claassistant",
  "dco[bot]",
  "easycla[bot]"
]);
const UNSIGNED_CLA_LABEL = "unsigned CLA";
const UNSIGNED_CLA_COMMENT =
  "**Needs author action** — unsigned CLA.\n\n" +
  "**Action needed from author:** Please sign the Adobe CLA so the required CLA check passes before maintainer review.";

const CLA_CHECK_RE = /\b(cla|dco|license\/cla|adobe-cla)\b/i;
const NON_BLOCKING_LINT_CHECK_RE =
  /(?:^|[:/\s_-])(lint|eslint|stylelint|prettier|format(?:ting)?|commitlint|pr[-_\s]?title|markdownlint|spellcheck|labeler)(?:$|[:/\s_-])/i;
const BLOCKING_CI_KEYWORD_RE =
  /(?:^|[:/\s_-])(tests?|specs?|typecheck|tsc|ts[-_]?build|build|compile|ssr|browser|e2e|storybook|chromatic|bundle|deploy)(?:$|[:/\s_-])/i;

function summarizeReviewDecision(reviews, headSha, comments, authorLogin) {
  const latestByUser = new Map();
  for (const r of reviews || []) {
    const login = r.user && r.user.login;
    if (!login || login === authorLogin) continue;
    // Enforce repository reviewer authorization; ignore external/unprivileged reviews.
    if (!AUTHORIZED_REVIEWER_ASSOCIATIONS.has(r.author_association)) continue;
    const state = r.state;
    if (state === "APPROVED" || state === "CHANGES_REQUESTED" || state === "DISMISSED") {
      const existing = latestByUser.get(login);
      const existingTime = existing && existing.submitted_at ? Date.parse(existing.submitted_at) : NaN;
      const candidateTime = r.submitted_at ? Date.parse(r.submitted_at) : NaN;
      if (
        existing &&
        Number.isFinite(existingTime) &&
        Number.isFinite(candidateTime) &&
        candidateTime < existingTime
      ) {
        continue;
      }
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

  // Server-recorded GitHub timestamps for author comments (cannot be spoofed via Git metadata),
  // including top-level COMMENTED PR reviews submitted by the author.
  const authorCommentTimes = (comments || [])
    .filter((c) => c.user && c.user.login === authorLogin && c.created_at)
    .map((c) => Date.parse(c.created_at))
    .filter((t) => Number.isFinite(t));
  for (const r of reviews || []) {
    const login = r.user && r.user.login;
    if (
      login === authorLogin &&
      r.state === "COMMENTED" &&
      typeof r.body === "string" &&
      r.body.trim().length > 0 &&
      r.submitted_at
    ) {
      const t = Date.parse(r.submitted_at);
      if (Number.isFinite(t)) authorCommentTimes.push(t);
    }
  }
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

function isTrustedClaCheckRun(run) {
  if (!run || !CLA_CHECK_RE.test(run.name || "")) return false;
  const app = run.app;
  if (!app) return false;
  const slug = String(app.slug || "").toLowerCase();
  if (slug === "github-actions" || app.id === 15368) return false;
  return TRUSTED_CLA_APP_SLUGS.has(slug) || TRUSTED_CLA_APP_IDS.has(Number(app.id));
}

function isNonBlockingLintCheck(name) {
  if (typeof name !== "string") return false;
  return NON_BLOCKING_LINT_CHECK_RE.test(name) && !BLOCKING_CI_KEYWORD_RE.test(name);
}

function extractCircleCiRollupFailedJobs(run) {
  const summary =
    run && run.output && typeof run.output.summary === "string" ? run.output.summary : "";
  if (!summary) return [];
  const jobs = [];
  const re = /^\s*\*\s+\[([^\]\n]{1,80})\]\([^)\n]+\)\s+-\s+Failed\s*$/gim;
  for (const match of summary.matchAll(re)) {
    const name = sanitizeCheckName(match[1], MAX_IDENTIFIER_LEN);
    if (name) jobs.push(name);
  }
  return jobs;
}

function isTrustedClaStatus(st) {
  if (!st || !CLA_CHECK_RE.test(st.context || "")) return false;
  const creator = st.creator;
  if (!creator || !creator.login) return false;
  const login = String(creator.login).toLowerCase();
  if (login === "github-actions[bot]") return false;
  return TRUSTED_CLA_STATUS_CREATORS.has(login);
}

function emptyChecksSummary(status, claStatus, extra = {}) {
  return {
    status,
    ...extra,
    total: 0,
    passing: 0,
    failing_count: 0,
    failing_non_cla_count: 0,
    failing_blocking_count: 0,
    failing_non_blocking_count: 0,
    pending_count: 0,
    pending_non_cla_count: 0,
    cancelled_count: 0,
    has_pending_checks: false,
    has_pending_non_cla_checks: false,
    failing: [],
    failing_blocking: [],
    failing_non_blocking: [],
    pending: [],
    cancelled: [],
    cla_status: claStatus,
    checks_truncated: false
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
    return emptyChecksSummary("skipped_draft", "skipped_draft");
  }

  const runs = Array.isArray(checkRuns) ? checkRuns : [];
  const statuses = Array.isArray(combinedStatus && combinedStatus.statuses)
    ? combinedStatus.statuses
    : [];
  const hasPartialData = runs.length > 0 || statuses.length > 0;

  if (accessError && !hasPartialData) {
    return emptyChecksSummary("unavailable", "unavailable", { error: "check API unavailable" });
  }

  const failingItems = [];
  const pendingItems = [];
  const cancelled = [];
  let passing = 0;
  let claState = "not_configured";
  let hasCircleCiJobFailing = false;
  let hasCircleCiJobPending = false;

  // Priority: failing > unavailable > pending > passing > not_configured
  const updateCla = (state) => {
    if (state === "failing") {
      claState = "failing";
    } else if (state === "unavailable" && claState !== "failing") {
      claState = "unavailable";
    } else if (state === "pending" && claState !== "failing" && claState !== "unavailable") {
      claState = "pending";
    } else if (state === "passing" && claState === "not_configured") {
      claState = "passing";
    }
  };

  for (const run of runs) {
    const rawName = run.name || "unnamed-check";
    const safeName = sanitizeCheckName(rawName, MAX_IDENTIFIER_LEN);
    const isCla = isTrustedClaCheckRun(run);
    const isCircleCiRollup =
      rawName === "commit" &&
      Boolean(run.app && (run.app.slug === "circleci-checks" || run.app.id === 18001));
    if (run.status !== "completed") {
      pendingItems.push({ label: safeName, isCla, isCircleCiRollup });
      if (isCla) updateCla("pending");
      continue;
    }
    const c = run.conclusion;
    if (c === "success") {
      passing += 1;
      if (isCla) updateCla("passing");
    } else if (c === "neutral" || c === "skipped") {
      passing += 1;
      // Never treat skipped/neutral CLA check runs as passing.
      if (isCla) updateCla("unavailable");
    } else if (c === "cancelled") {
      cancelled.push(safeName);
      if (isCla) updateCla("unavailable");
    } else {
      const rollupFailedJobs = isCircleCiRollup ? extractCircleCiRollupFailedJobs(run) : [];
      if (rollupFailedJobs.length > 0) {
        for (const job of rollupFailedJobs) {
          failingItems.push({
            label: `ci/circleci: ${job}:${sanitizeToken(c || "failed", 24)}`,
            isCla: false,
            isNonBlockingLint: isNonBlockingLintCheck(job),
            isCircleCiRollup: true
          });
        }
      } else {
        failingItems.push({
          label: `${safeName}:${sanitizeToken(c || "failed", 24)}`,
          isCla,
          isNonBlockingLint: !isCla && isNonBlockingLintCheck(rawName),
          isCircleCiRollup
        });
      }
      if (isCla) updateCla("failing");
    }
  }

  for (const st of statuses) {
    const rawName = st.context || "unnamed-status";
    const safeName = sanitizeCheckName(rawName, MAX_IDENTIFIER_LEN);
    const isCla = isTrustedClaStatus(st);
    const isCircleCiJob = /^ci\/circleci:/i.test(rawName);
    if (st.state === "success") {
      passing += 1;
      if (isCla) updateCla("passing");
    } else if (st.state === "pending") {
      pendingItems.push({ label: safeName, isCla, isCircleCiRollup: false });
      if (isCla) updateCla("pending");
      if (!isCla && isCircleCiJob) hasCircleCiJobPending = true;
    } else {
      failingItems.push({
        label: `${safeName}:${sanitizeToken(st.state || "failure", 24)}`,
        isCla,
        isNonBlockingLint: !isCla && isNonBlockingLintCheck(rawName),
        isCircleCiRollup: false
      });
      if (isCla) updateCla("failing");
      if (!isCla && isCircleCiJob) hasCircleCiJobFailing = true;
    }
  }

  // If one of /check-runs or /status failed while the other succeeded, preserve observed
  // failures (including failing CLA), mark coverage truncated, and avoid claiming CLA is absent.
  if (accessError) {
    if (claState === "not_configured") {
      updateCla("unavailable");
    }
    checksTruncated = true;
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
  const failingNonCla = dedupedFailing.filter((item) => !item.isCla);
  const failingBlocking = failingNonCla
    .filter((item) => !item.isNonBlockingLint)
    .map((item) => item.label);
  const failingNonBlocking = failingNonCla
    .filter((item) => item.isNonBlockingLint)
    .map((item) => item.label);
  const failingNonClaCount = failingNonCla.length;
  const pendingNonClaCount = dedupedPending.filter((item) => !item.isCla).length;

  const total = passing + failing.length + pending.length + cancelled.length;
  let status = "not_configured";
  if (total > 0) {
    if (failing.length > 0) status = "failing";
    else if (pending.length > 0) status = "pending";
    else if (passing > 0) status = "passing";
    else status = "cancelled";
  }

  const out = {
    status,
    total,
    passing,
    failing_count: failing.length,
    failing_non_cla_count: failingNonClaCount,
    failing_blocking_count: failingBlocking.length,
    failing_non_blocking_count: failingNonBlocking.length,
    pending_count: pending.length,
    pending_non_cla_count: pendingNonClaCount,
    cancelled_count: cancelled.length,
    has_pending_checks: pending.length > 0,
    has_pending_non_cla_checks: pendingNonClaCount > 0,
    failing: failing.slice(0, MAX_REPORTED_ITEMS),
    failing_blocking: failingBlocking.slice(0, MAX_REPORTED_ITEMS),
    failing_non_blocking: failingNonBlocking.slice(0, MAX_REPORTED_ITEMS),
    pending: pending.slice(0, MAX_REPORTED_ITEMS),
    cancelled: cancelled.slice(0, MAX_REPORTED_ITEMS),
    cla_status: claState,
    checks_truncated: Boolean(checksTruncated)
  };
  if (accessError) {
    out.partial_error = "check API partially unavailable";
  }
  return out;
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

function planDeterministicPrPrecheck({
  isDraft,
  claStatus,
  existingLabels,
  checksTruncated = false
}) {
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

  // Never remove unsigned CLA when check coverage was truncated.
  if (claStatus === "passing" && existingClaLabel && !checksTruncated) {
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

module.exports = {
  AUTHORIZED_REVIEWER_ASSOCIATIONS,
  UNSIGNED_CLA_COMMENT,
  UNSIGNED_CLA_LABEL,
  extractCircleCiRollupFailedJobs,
  findMatchingLabelName,
  isNonBlockingLintCheck,
  isTrustedClaCheckRun,
  isTrustedClaStatus,
  planDeterministicPrPrecheck,
  summarizeChecks,
  summarizeReviewDecision
};
