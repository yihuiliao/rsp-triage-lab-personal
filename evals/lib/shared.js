"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  parseRunnerCommand
} = require("./policy-runner.js");

const DEFAULT_SOURCE_REPO = "adobe/react-spectrum";
const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 10;
const MAX_DIGEST_WORDS = 350;
const SOFT_COMMENT_WORD_WARN = 200;
const VALID_GOLDEN_SPLITS = new Set(["dev", "holdout"]);
const FIXTURE_ID_RE = /^[A-Za-z0-9._-]+$/;

const FORBIDDEN_INTERNAL_COMMENT_RE =
  /\b(?:triage digest|uploaded artifact|triage-item-\d|actions run|workflow run)\b/i;

function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function countWords(text) {
  if (typeof text !== "string") return 0;
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function normalizeLabels(labels) {
  return Array.isArray(labels)
    ? labels.map((l) => String(l).trim().toLowerCase()).filter(Boolean).sort()
    : [];
}

function pct(n, d) {
  return d ? `${((n / d) * 100).toFixed(1)}%` : "0.0%";
}

function escMd(val) {
  return String(val === null || val === undefined ? "" : val)
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

function parseConcurrency(raw, defaultValue = DEFAULT_CONCURRENCY, max = MAX_CONCURRENCY) {
  if (raw === undefined || raw === null) return defaultValue;
  if (
    typeof raw === "boolean" ||
    (typeof raw !== "number" && typeof raw !== "string") ||
    (typeof raw === "string" && !raw.trim())
  ) {
    throw new Error(`Invalid --concurrency "${raw}" (expected integer 1..${max}).`);
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new Error(`Invalid --concurrency "${raw}" (expected integer 1..${max}).`);
  }
  return n;
}

function parseTimeoutMs(raw, defaultSec = 180) {
  if (raw === undefined || raw === null) return defaultSec * 1000;
  if (
    typeof raw === "boolean" ||
    (typeof raw !== "number" && typeof raw !== "string") ||
    (typeof raw === "string" && !raw.trim())
  ) {
    throw new Error(`Invalid --timeout-sec "${raw}" (expected a positive number).`);
  }
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) {
    throw new Error(`Invalid --timeout-sec "${raw}" (expected a positive number).`);
  }
  return sec * 1000;
}

function resolveRunnerCmd(raw) {
  if (raw === undefined || raw === null) return null;
  parseRunnerCommand(raw);
  return raw;
}

function parseItemNumbers(raw, itemLabel = "issue") {
  if (!raw || !String(raw).trim()) return [];
  const seen = new Set();
  const numbers = [];
  for (const part of String(raw)
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (!/^[1-9][0-9]*$/.test(part) || !Number.isSafeInteger(Number(part))) {
      throw new Error(`Invalid ${itemLabel} number "${part}".`);
    }
    const n = Number(part);
    if (!seen.has(n)) {
      seen.add(n);
      numbers.push(n);
    }
  }
  return numbers;
}

function buildCacheMeta({
  policyText,
  prompt,
  runnerCmd = null,
  model = DEFAULT_MODEL,
  reasoningEffort = DEFAULT_REASONING_EFFORT
}) {
  const policySha = sha256(policyText);
  const promptSha = sha256(prompt);
  const runner = runnerCmd
    ? { type: "custom", command: String(runnerCmd) }
    : { type: "copilot", model: String(model), reasoning_effort: String(reasoningEffort) };
  return {
    version: 1,
    cache_key: sha256(
      JSON.stringify({ version: 1, policy_sha256: policySha, prompt_sha256: promptSha, runner })
    ),
    policy_sha256: policySha,
    prompt_sha256: promptSha,
    runner
  };
}

function readCacheKey(existing) {
  if (!existing || typeof existing !== "object") return null;
  if (existing.cache_meta && typeof existing.cache_meta.cache_key === "string") {
    return existing.cache_meta.cache_key;
  }
  if (existing._cache && typeof existing._cache.cache_key === "string") {
    return existing._cache.cache_key;
  }
  return null;
}

function checkCommonCommentHygiene(comment, { sectionHeaders = [], forbiddenTokens = [] } = {}) {
  const failures = [];
  const warnings = [];
  if (!comment || !comment.trim()) {
    failures.push("Comment is empty.");
    return { failures, warnings, commentWords: 0 };
  }

  const trimmed = comment.trim();
  const paragraphs = trimmed
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length < 2) {
    failures.push(
      "Comment collapses into a single paragraph; separate sections with blank lines."
    );
  }

  if (sectionHeaders.length > 0) {
    const escaped = sectionHeaders
      .map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    const leadingRe = new RegExp(`^\\*{0,2}(?:${escaped})\\*{0,2}\\s*:`, "i");
    const inlineRe = new RegExp(`\\S[\\s\\S]*\\b(?:${escaped})\\*{0,2}\\s*:`, "i");
    const inlineSection = paragraphs.some((p) => inlineRe.test(p.replace(leadingRe, "")));
    if (inlineSection) {
      failures.push(
        `Comment places ${sectionHeaders.join(" / ")} inline instead of in its own paragraph.`
      );
    }
  }

  for (const token of forbiddenTokens) {
    if (trimmed.includes(token)) {
      failures.push(`Comment leaks raw pr-signals.json token "${token}".`);
    }
  }

  if (/\b[0-9a-f]{40}\b/i.test(trimmed)) {
    failures.push("Comment contains a raw 40-character SHA.");
  }

  const internalMention = trimmed.match(FORBIDDEN_INTERNAL_COMMENT_RE);
  if (internalMention) {
    failures.push(
      `Comment mentions internal workflow/digest artifact ("${internalMention[0]}").`
    );
  }

  const commentWords = countWords(trimmed);
  if (commentWords > SOFT_COMMENT_WORD_WARN) {
    warnings.push(
      `Comment is long (${commentWords} words; target is roughly 80-140 words).`
    );
  }

  return { failures, warnings, commentWords };
}

async function runConcurrentPool(items, concurrency, fn) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, items.length));
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await fn(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

module.exports = {
  DEFAULT_CONCURRENCY,
  DEFAULT_SOURCE_REPO,
  FIXTURE_ID_RE,
  MAX_CONCURRENCY,
  MAX_DIGEST_WORDS,
  SOFT_COMMENT_WORD_WARN,
  VALID_GOLDEN_SPLITS,
  buildCacheMeta,
  checkCommonCommentHygiene,
  countWords,
  escMd,
  normalizeLabels,
  parseConcurrency,
  parseItemNumbers,
  parseTimeoutMs,
  pct,
  readCacheKey,
  readJson,
  resolveRunnerCmd,
  runConcurrentPool,
  sha256,
  writeJson
};
