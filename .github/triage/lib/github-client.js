"use strict";

const { execFileSync } = require("node:child_process");
const { validatePrNumber, validateRepoSlug } = require("./sanitize.js");

const MAX_FILE_PAGES = 3;
const FILES_PER_PAGE = 100;
const MAX_CHECK_PAGES = 3;
const MAX_REVIEW_PAGES = 5;
const MAX_COMMENT_PAGES = 3;
const MAX_LINKED_KIND_LOOKUPS = 2;

function ghApiJson(endpoint, { maxBuffer = 25 * 1024 * 1024 } = {}) {
  const out = execFileSync("gh", ["api", "--method", "GET", endpoint], {
    encoding: "utf8",
    maxBuffer,
    stdio: ["ignore", "pipe", "pipe"]
  });
  return JSON.parse(out);
}

function ghApiRaw(endpoint, acceptHeader, { maxBuffer = 25 * 1024 * 1024 } = {}) {
  return execFileSync(
    "gh",
    ["api", "--method", "GET", "-H", `Accept: ${acceptHeader}`, endpoint],
    {
      encoding: "utf8",
      maxBuffer,
      stdio: ["ignore", "pipe", "pipe"]
    }
  );
}

function ghApiPost(endpoint, payload) {
  return execFileSync("gh", ["api", "--method", "POST", endpoint, "--input", "-"], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"]
  });
}

function ghApiDelete(endpoint) {
  return execFileSync("gh", ["api", "--method", "DELETE", endpoint], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function fetchCommitChecks(repo, headSha, apiGet = ghApiJson) {
  const validRepo = validateRepoSlug(repo);
  if (!headSha) {
    return { checkRuns: [], combinedStatus: null, checksTruncated: false, checksError: null };
  }

  const encodedSha = encodeURIComponent(headSha);
  const checkRuns = [];
  let checksTruncated = false;
  let checksError = null;

  try {
    for (let page = 1; page <= MAX_CHECK_PAGES; page += 1) {
      const res = apiGet(`repos/${validRepo}/commits/${encodedSha}/check-runs?per_page=100&page=${page}`);
      const batch = Array.isArray(res && res.check_runs) ? res.check_runs : [];
      checkRuns.push(...batch);
      const total = res && typeof res.total_count === "number" ? res.total_count : null;
      if (total !== null && checkRuns.length >= total) break;
      if (batch.length < 100) {
        if (total !== null && checkRuns.length < total) checksTruncated = true;
        break;
      }
      if (page === MAX_CHECK_PAGES) checksTruncated = true;
    }
  } catch (err) {
    checksError = err && err.message ? err.message.split("\n")[0] : "check-runs API unavailable";
  }

  let combinedStatus = null;
  try {
    const statuses = [];
    for (let page = 1; page <= MAX_CHECK_PAGES; page += 1) {
      const res = apiGet(`repos/${validRepo}/commits/${encodedSha}/status?per_page=100&page=${page}`);
      if (!combinedStatus && res && typeof res === "object") {
        combinedStatus = { ...res, statuses };
      }
      const batch = Array.isArray(res && res.statuses) ? res.statuses : [];
      statuses.push(...batch);
      const total = res && typeof res.total_count === "number" ? res.total_count : null;
      if (total !== null && statuses.length >= total) break;
      if (batch.length < 100) {
        if (total !== null && statuses.length < total) checksTruncated = true;
        break;
      }
      if (page === MAX_CHECK_PAGES) checksTruncated = true;
    }
  } catch (err) {
    const msg = err && err.message ? err.message.split("\n")[0] : "commit status API unavailable";
    checksError = checksError ? `${checksError}; ${msg}` : msg;
  }

  return { checkRuns, combinedStatus, checksTruncated, checksError };
}

function fetchPrFiles(repo, prNumber, changedFilesHint = 0, apiGet = ghApiJson) {
  const validRepo = validateRepoSlug(repo);
  const validPrNumber = validatePrNumber(prNumber);
  const files = [];
  let filesTruncated = false;
  let filesError = null;
  try {
    for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
      const batch = apiGet(
        `repos/${validRepo}/pulls/${validPrNumber}/files?per_page=${FILES_PER_PAGE}&page=${page}`
      );
      if (!Array.isArray(batch)) break;
      files.push(...batch);
      if (batch.length < FILES_PER_PAGE) break;
      if (page === MAX_FILE_PAGES && Number(changedFilesHint || 0) > files.length) {
        filesTruncated = true;
      }
    }
  } catch (err) {
    filesError = err && err.message ? err.message.split("\n")[0] : "files API unavailable";
  }
  return { files, filesTruncated, filesError };
}

function fetchPrDiff(repo, prNumber, apiRaw = ghApiRaw) {
  const validRepo = validateRepoSlug(repo);
  const validPrNumber = validatePrNumber(prNumber);
  let rawDiff = null;
  let diffError = null;
  try {
    rawDiff = apiRaw(`repos/${validRepo}/pulls/${validPrNumber}`, "application/vnd.github.v3.diff");
  } catch (err) {
    diffError = err && err.message ? err.message.split("\n")[0] : "diff API unavailable";
  }
  return { rawDiff, diffError };
}

function resolveLinkedItemKinds(linkedItems, currentRepo, apiGet = ghApiJson) {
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
      const targetRepo = validateRepoSlug(item.repo);
      const targetNum = validatePrNumber(item.number);
      const target = apiGet(`repos/${targetRepo}/issues/${targetNum}`);
      resolved[idx] = { ...item, kind_hint: target && target.pull_request ? "pull_request" : "issue" };
    } catch {
      // Leave kind_hint as "unknown" on lookup failure.
    }
  }
  return resolved;
}

module.exports = {
  FILES_PER_PAGE,
  MAX_CHECK_PAGES,
  MAX_COMMENT_PAGES,
  MAX_FILE_PAGES,
  MAX_LINKED_KIND_LOOKUPS,
  MAX_REVIEW_PAGES,
  fetchCommitChecks,
  fetchPrDiff,
  fetchPrFiles,
  ghApiDelete,
  ghApiJson,
  ghApiPost,
  ghApiRaw,
  resolveLinkedItemKinds
};
