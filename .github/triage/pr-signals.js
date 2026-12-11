#!/usr/bin/env node
"use strict";

const { execFileSync } = require("node:child_process");

const LARGE_DIFF_LINES = 400;
const LARGE_DIFF_FILES = 10;
const MAX_FILE_PAGES = 3;
const FILES_PER_PAGE = 100;
const MAX_CHECK_PAGES = 3;
const MAX_REVIEW_PAGES = 5;
const MAX_COMMENT_PAGES = 3;
const MAX_TOUCHED_PACKAGES = 25;
const MAX_REPORTED_ITEMS = 10;
const MAX_IDENTIFIER_LEN = 80;
const MAX_PATH_LEN = 120;
const MAX_PACKAGE_LEN = 214;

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
const VALID_NPM_PKG_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

const LOCKFILE_RE = /(^|\/)(yarn\.lock|package-lock\.json|pnpm-lock\.yaml)$/;
const MANIFEST_RE = /(^|\/)package\.json$/;
const EXECUTABLE_PATH_RE = /(^|\/)(bin|scripts)\/|\.sh$/i;
const TEST_FILE_RE = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;
const STORY_OR_VISUAL_RE = /(^|\/)(stories|__snapshots__)\/|\.stories\.[jt]sx?$|\.chromatic\./i;
const DOC_OR_CONFIG_RE = /(^|\/)(docs|examples|starters|\.github)\/|\.(md|mdx|json|ya?ml|lock|txt|svg|png|jpe?g|gif|webp)$/i;
const PUBLIC_API_INDEX_RE = /(^|\/)index\.[cm]?[jt]sx?$/i;
const PUBLIC_API_TYPES_RE = /\.d\.ts$|^packages\/@react-types\/.*\.(?:[cm]?[jt]sx?|d\.ts)$/i;
const RFC_PATH_RE = /^rfcs\//i;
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
const NON_BLOCKING_LINT_CHECK_RE =
  /(?:^|[:/\s_-])(lint|eslint|stylelint|prettier|format(?:ting)?|commitlint|pr[-_\s]?title|markdownlint|spellcheck|labeler)(?:$|[:/\s_-])/i;
const BLOCKING_CI_KEYWORD_RE =
  /(?:^|[:/\s_-])(tests?|specs?|typecheck|tsc|ts[-_]?build|build|compile|ssr|browser|e2e|storybook|chromatic|bundle|deploy)(?:$|[:/\s_-])/i;
const EXPORT_DECL_RE =
  /^[+-]\s*export\s+(?:default\b|(?:declare\s+)?(?:async\s+function|abstract\s+class|interface|type|function|const|let|var|class|enum)\b|(?:type\s+)?\{|\*)/;
const EXPORT_INTERFACE_HEADER_RE = /\bexport\s+(?:declare\s+)?(?:interface|type)\s+[A-Za-z0-9_$]+/;
const EXPORT_MULTILINE_TYPE_OPEN_RE =
  /\bexport\s+(?:declare\s+)?(?:interface|type)\s+[A-Za-z0-9_$]+[^}]*\{[^}]*$/;
const TOP_LEVEL_DECL_RE =
  /^[ +-](?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+function|abstract\s+class|interface|type|function|const|let|var|class|enum)\b/;
const INTERFACE_MEMBER_CHANGE_RE = /^[+-]\s*(?:readonly\s+)?[A-Za-z0-9_$'"]+\??\s*[:(]/;
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_LINKED_KIND_LOOKUPS = 2;

function validateRepoSlug(repo) {
  if (typeof repo !== "string" || !REPO_SLUG_RE.test(repo)) {
    throw new Error(`Invalid repository slug "${repo}" (expected owner/repo).`);
  }
  const [owner, name] = repo.split("/");
  if (owner.startsWith("-") || owner === "." || owner === ".." || name === "." || name === "..") {
    throw new Error(`Invalid repository slug "${repo}" (invalid owner or path traversal segment).`);
  }
  return repo;
}

function validatePrNumber(prNumber) {
  const num = typeof prNumber === "number" ? prNumber : Number(prNumber);
  if (!Number.isSafeInteger(num) || num <= 0 || String(num) !== String(prNumber)) {
    throw new Error(`Invalid pull request number "${prNumber}".`);
  }
  return num;
}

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

function stripDelimited(text, open, close) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf(open, i);
    if (start === -1) {
      out += text.slice(i);
      break;
    }
    const end = text.indexOf(close, start + open.length);
    if (end === -1) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, start) + " ";
    i = end + close.length;
  }
  return out;
}

function stripInlineCode(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("`", i);
    if (start === -1) {
      out += text.slice(i);
      break;
    }
    let end = start + 1;
    while (end < text.length && text[end] !== "`" && text[end] !== "\n") {
      end += 1;
    }
    if (end < text.length && text[end] === "`" && end > start + 1) {
      out += text.slice(i, start) + " ";
      i = end + 1;
    } else {
      const next = end < text.length && text[end] === "\n" ? end + 1 : start + 1;
      out += text.slice(i, next);
      i = next;
    }
  }
  return out;
}

function stripHtmlCommentsAndCode(text) {
  if (!text || typeof text !== "string") return "";
  let out = stripDelimited(text, "<!--", "-->");
  out = stripDelimited(out, "```", "```");
  out = stripDelimited(out, "~~~", "~~~");
  out = stripInlineCode(out);
  return out;
}

const GIT_C_ESCAPES = {
  a: 0x07,
  b: 0x08,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b,
  "\\": 0x5c,
  '"': 0x22
};

function readQuotedGitToken(str, start) {
  if (start >= str.length || str[start] !== '"') return null;
  const bytes = [];
  let segStart = start + 1;
  let i = start + 1;
  const flushSegment = (end) => {
    if (end > segStart) {
      for (const byte of Buffer.from(str.slice(segStart, end), "utf8")) {
        bytes.push(byte);
      }
    }
  };
  while (i < str.length) {
    if (str[i] === "\\" && i + 1 < str.length) {
      flushSegment(i);
      const next = str[i + 1];
      if (i + 3 < str.length && /^[0-7]{3}$/.test(str.slice(i + 1, i + 4))) {
        const octVal = parseInt(str.slice(i + 1, i + 4), 8);
        if (octVal <= 0xff) {
          bytes.push(octVal);
          i += 4;
          segStart = i;
          continue;
        }
      }
      if (Object.prototype.hasOwnProperty.call(GIT_C_ESCAPES, next)) {
        bytes.push(GIT_C_ESCAPES[next]);
      } else {
        for (const byte of Buffer.from(next, "utf8")) {
          bytes.push(byte);
        }
      }
      i += 2;
      segStart = i;
      continue;
    }
    if (str[i] === '"') {
      flushSegment(i);
      return { value: Buffer.from(bytes).toString("utf8"), nextIndex: i + 1 };
    }
    i += 1;
  }
  return null;
}

function unquoteGitPath(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"')) {
    const parsed = readQuotedGitToken(trimmed, 0);
    return parsed && parsed.nextIndex === trimmed.length ? parsed.value : null;
  }
  return trimmed;
}

function parseDiffGitPath(line) {
  if (typeof line !== "string" || !line.startsWith("diff --git ")) return null;
  const rest = line.slice("diff --git ".length);
  if (!rest) return null;

  // Quoted first token (e.g. "a/foo\tbar" "b/foo\tbar" or "a/foo\tbar" b/new name).
  if (rest[0] === '"') {
    const first = readQuotedGitToken(rest, 0);
    if (!first) return null;
    let idx = first.nextIndex;
    while (idx < rest.length && rest[idx] === " ") idx += 1;
    if (idx >= rest.length) return null;
    const second =
      rest[idx] === '"'
        ? (() => {
            const parsed = readQuotedGitToken(rest, idx);
            return parsed && parsed.nextIndex === rest.length ? parsed.value : null;
          })()
        : rest.slice(idx);
    if (!second || !second.startsWith("b/")) return null;
    return second.slice(2);
  }

  if (!rest.startsWith("a/")) return null;

  // Unquoted first token + quoted second token (e.g. a/old name "b/new\tname").
  if (rest.endsWith('"')) {
    let searchFrom = 2;
    while (searchFrom < rest.length) {
      const idx = rest.indexOf(' "b/', searchFrom);
      if (idx === -1) break;
      const parsed = readQuotedGitToken(rest, idx + 1);
      if (parsed && parsed.nextIndex === rest.length && parsed.value.startsWith("b/")) {
        return parsed.value.slice(2);
      }
      searchFrom = idx + 1;
    }
    return null;
  }

  // Exact unquoted same-path match: "a/<X> b/<X>" (handles arbitrary spaces or " b/" in <X>).
  const mid = (rest.length - 1) / 2;
  if (
    Number.isInteger(mid) &&
    mid >= 2 &&
    rest[mid] === " " &&
    rest.startsWith("b/", mid + 1) &&
    rest.slice(2, mid) === rest.slice(mid + 3)
  ) {
    return rest.slice(mid + 3);
  }

  // Fallback for unquoted renames: "a/<old> b/<new>".
  const splitIdx = rest.lastIndexOf(" b/");
  if (splitIdx >= 2) {
    return rest.slice(splitIdx + 3);
  }
  return null;
}

function parseLinkedItems(body, defaultRepo, selfPrNumber = null) {
  if (!body || typeof body !== "string") return [];
  const cleaned = stripHtmlCommentsAndCode(body);
  const seen = new Map();
  // Non-backtracking separator avoids quadratic ReDoS on long whitespace runs.
  const closingPrefix = "\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?:\\s*:\\s*|\\s+)";
  const defaultRepoLower = String(defaultRepo || "").toLowerCase();
  const selfNum = Number.isSafeInteger(Number(selfPrNumber)) ? Number(selfPrNumber) : null;

  const addRef = (rawRepo, number, isClosing, kindHint) => {
    const num = Number(number);
    if (!Number.isSafeInteger(num) || num <= 0 || String(number).length > 9) return;
    const repo = sanitizeToken(rawRepo, MAX_IDENTIFIER_LEN);
    if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return;
    if (selfNum !== null && num === selfNum && repo.toLowerCase() === defaultRepoLower) return;
    const key = `${repo.toLowerCase()}#${num}`;
    const existing = seen.get(key);
    if (existing) {
      existing.is_closing = existing.is_closing || Boolean(isClosing);
      if (existing.kind_hint === "unknown" && kindHint === "pull_request") {
        existing.kind_hint = "pull_request";
      }
    } else {
      seen.set(key, {
        repo,
        number: num,
        is_closing: Boolean(isClosing),
        // Never trust an untrusted "/issues/" URL segment as a confirmed issue without API lookup;
        // only "/pull/" URLs are marked as pull_request (non-issue) upfront.
        kind_hint: kindHint === "pull_request" ? "pull_request" : "unknown"
      });
    }
  };

  // Full GitHub issue/PR URLs
  const urlRe = new RegExp(
    `(${closingPrefix})?https://github\\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(issues|pull)/([1-9]\\d{0,8})(?!\\d)`,
    "gi"
  );
  for (const m of cleaned.matchAll(urlRe)) {
    addRef(m[2], m[4], Boolean(m[1]), m[3].toLowerCase() === "pull" ? "pull_request" : "unknown");
  }

  // Cross-repo owner/repo#123 (exclude @scope/pkg#123 and URL path fragments)
  const crossRe = new RegExp(
    `(${closingPrefix})?(?<![A-Za-z0-9_./@-])([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#([1-9]\\d{0,8})\\b(?![A-Fa-f0-9])`,
    "gi"
  );
  for (const m of cleaned.matchAll(crossRe)) {
    addRef(m[2], m[3], Boolean(m[1]), "unknown");
  }

  // Same-repo #123 (avoid matching inside owner/repo#123, URLs, or hex-like tokens)
  const localRe = new RegExp(
    `(${closingPrefix})?(?<![A-Za-z0-9_./-])#([1-9]\\d{0,8})\\b(?![A-Fa-f0-9])`,
    "gi"
  );
  for (const m of cleaned.matchAll(localRe)) {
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

  const isRuntimeSourceFile = (filePath) =>
    Boolean(
      filePath &&
        PACKAGE_SRC_RE.test(filePath) &&
        !TEST_FILE_RE.test(filePath) &&
        !STORY_OR_VISUAL_RE.test(filePath) &&
        !DOC_OR_CONFIG_RE.test(filePath) &&
        !/\.d\.ts$/i.test(filePath) &&
        /\.[cm]?[jt]sx?$/i.test(filePath)
    );

  let inHeader = false;
  for (const line of rawDiff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      currentFile = parseDiffGitPath(line);
      isRuntimeSrc = isRuntimeSourceFile(currentFile);
      inExportedTypeContext = false;
      inHeader = true;
      continue;
    }
    if (inHeader && line.startsWith("rename to ")) {
      const renamed = unquoteGitPath(line.slice("rename to ".length));
      if (renamed) {
        currentFile = renamed;
        isRuntimeSrc = isRuntimeSourceFile(currentFile);
      }
      continue;
    }
    if (inHeader && line.startsWith("+++ ")) {
      const target = unquoteGitPath(line.slice(4));
      if (target && target !== "/dev/null" && target.startsWith("b/")) {
        currentFile = target.slice(2);
        isRuntimeSrc = isRuntimeSourceFile(currentFile);
      }
      continue;
    }
    if (inHeader && line.startsWith("--- ")) continue;
    if (line.startsWith("@@ ")) {
      inHeader = false;
      if (isRuntimeSrc && currentFile) {
        inExportedTypeContext = EXPORT_INTERFACE_HEADER_RE.test(line) && !/;\s*$/.test(line);
      }
      continue;
    }
    if (!isRuntimeSrc || !currentFile) continue;

    if (EXPORT_DECL_RE.test(line)) {
      candidates.add(sanitizeToken(currentFile, MAX_PATH_LEN));
      inExportedTypeContext = EXPORT_MULTILINE_TYPE_OPEN_RE.test(line);
      continue;
    }

    if (line.startsWith(" ")) {
      if (EXPORT_MULTILINE_TYPE_OPEN_RE.test(line)) {
        inExportedTypeContext = true;
      } else if (/^ \}(?:\s*;\s*|\s*)$/.test(line) || TOP_LEVEL_DECL_RE.test(line)) {
        inExportedTypeContext = false;
      }
      continue;
    }

    if (/^[+-]\}(?:\s*;\s*|\s*)$/.test(line) || TOP_LEVEL_DECL_RE.test(line)) {
      inExportedTypeContext = false;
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
  let pendingFlip = null;
  let inHeader = false;

  const flushPending = () => {
    if (pendingFlip && currentFile && !EXECUTABLE_PATH_RE.test(currentFile)) {
      flips.push({
        file: sanitizeToken(currentFile, MAX_PATH_LEN),
        old_mode: pendingFlip.old_mode,
        new_mode: pendingFlip.new_mode
      });
    }
    pendingFlip = null;
  };

  for (const line of rawDiff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      flushPending();
      currentFile = parseDiffGitPath(line);
      oldMode = null;
      inHeader = true;
    } else if (inHeader && line.startsWith("rename to ")) {
      const renamed = unquoteGitPath(line.slice("rename to ".length));
      if (renamed) currentFile = renamed;
    } else if (inHeader && line.startsWith("+++ ")) {
      const target = unquoteGitPath(line.slice(4));
      if (target && target !== "/dev/null" && target.startsWith("b/")) {
        currentFile = target.slice(2);
      }
    } else if (line.startsWith("@@ ")) {
      inHeader = false;
      flushPending();
    } else if (inHeader && line.startsWith("old mode ")) {
      oldMode = line.slice("old mode ".length).trim();
    } else if (inHeader && line.startsWith("new mode ")) {
      const newMode = line.slice("new mode ".length).trim();
      if (oldMode === "100644" && newMode === "100755") {
        pendingFlip = { old_mode: oldMode, new_mode: newMode };
      }
      oldMode = null;
    }
  }
  flushPending();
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

  for (const run of checkRuns || []) {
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

  for (const st of (combinedStatus && combinedStatus.statuses) || []) {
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

  return {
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
        (PUBLIC_API_TYPES_RE.test(f) || (PUBLIC_API_INDEX_RE.test(f) && !DOC_OR_CONFIG_RE.test(f))))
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

  const additions = Number(pr.additions || 0);
  const deletions = Number(pr.deletions || 0);
  const changedFilesCount = Number(pr.changed_files || filenames.length);
  const isLargeDiff =
    changedFilesCount > LARGE_DIFF_FILES || additions + deletions > LARGE_DIFF_LINES;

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
        detail: "PR has merge conflicts with its base branch (non-blocking callout; evaluate PR substance without blocking on rebase)."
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
          : filesTruncated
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

function fetchCommitChecks(repo, headSha) {
  let checkRuns = [];
  let combinedStatus = null;
  let checksTruncated = false;
  let checksError = null;
  if (!headSha) {
    return { checkRuns, combinedStatus, checksTruncated, checksError };
  }

  try {
    let totalCheckRuns = 0;
    for (let page = 1; page <= MAX_CHECK_PAGES; page += 1) {
      const cr = ghApiJson(
        `repos/${repo}/commits/${headSha}/check-runs?per_page=100&page=${page}`
      );
      const batch = Array.isArray(cr && cr.check_runs) ? cr.check_runs : [];
      totalCheckRuns = Number((cr && cr.total_count) || 0);
      checkRuns.push(...batch);
      if (batch.length < 100 || (totalCheckRuns > 0 && checkRuns.length >= totalCheckRuns)) {
        break;
      }
      if (page === MAX_CHECK_PAGES) {
        checksTruncated = true;
      }
    }
    if (totalCheckRuns > checkRuns.length) {
      checksTruncated = true;
    }

    const allStatuses = [];
    let totalStatuses = 0;
    for (let page = 1; page <= MAX_CHECK_PAGES; page += 1) {
      const st = ghApiJson(
        `repos/${repo}/commits/${headSha}/status?per_page=100&page=${page}`
      );
      if (page === 1) combinedStatus = st;
      const batch = Array.isArray(st && st.statuses) ? st.statuses : [];
      totalStatuses = Number((st && st.total_count) || 0);
      allStatuses.push(...batch);
      if (batch.length < 100 || (totalStatuses > 0 && allStatuses.length >= totalStatuses)) {
        break;
      }
      if (page === MAX_CHECK_PAGES) {
        checksTruncated = true;
      }
    }
    if (totalStatuses > allStatuses.length) {
      checksTruncated = true;
    }
    if (combinedStatus) {
      combinedStatus = { ...combinedStatus, statuses: allStatuses };
    }
  } catch (err) {
    checksError = err && err.message ? err.message.split("\n")[0] : "check API unavailable";
  }

  return { checkRuns, combinedStatus, checksTruncated, checksError };
}

function checkPrClaStatus({ repo, prNumber }) {
  const validRepo = validateRepoSlug(repo);
  const validPrNumber = validatePrNumber(prNumber);
  // Lightweight read-only CLA check for deterministic pre-triage (no diff/review/comment fetches).
  const pr = ghApiJson(`repos/${validRepo}/pulls/${validPrNumber}`);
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
    headSha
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

function collectPrSignals({ repo, prNumber }) {
  const validRepo = validateRepoSlug(repo);
  const validPrNumber = validatePrNumber(prNumber);
  // Fail closed if primary PR metadata (including draft status) cannot be read.
  const pr = ghApiJson(`repos/${validRepo}/pulls/${validPrNumber}`);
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

  const reviews = [];
  let reviewsTruncated = false;
  let reviewsError = null;
  try {
    for (let page = 1; page <= MAX_REVIEW_PAGES; page += 1) {
      const batch = ghApiJson(`repos/${repo}/pulls/${prNumber}/reviews?per_page=100&page=${page}`);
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
      const batch = ghApiJson(`repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`);
      if (!Array.isArray(batch)) break;
      comments.push(...batch);
      if (batch.length < 100) break;
      if (page === MAX_COMMENT_PAGES) commentsTruncated = true;
    }
  } catch (err) {
    commentsError = err && err.message ? err.message.split("\n")[0] : "issue comments API unavailable";
  }
  try {
    for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
      const batch = ghApiJson(`repos/${repo}/pulls/${prNumber}/comments?per_page=100&page=${page}`);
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
    repo,
    headSha
  );

  let rawDiff = null;
  let diffError = null;
  try {
    rawDiff = ghApiRaw(`repos/${repo}/pulls/${prNumber}`, "application/vnd.github.v3.diff");
  } catch (err) {
    diffError = err && err.message ? err.message.split("\n")[0] : "diff API unavailable";
  }

  const eligibleRepos = new Set([String(repo || "").toLowerCase(), "adobe/react-spectrum"]);
  const parsedLinked = parseLinkedItems(pr.body || "", repo, prNumber)
    .filter((item) => eligibleRepos.has(String(item.repo || "").toLowerCase()))
    .sort((a, b) => Number(b.is_closing) - Number(a.is_closing))
    .slice(0, MAX_REPORTED_ITEMS);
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
  const signals = collectPrSignals({ repo: validateRepoSlug(repo), prNumber: Number(prNumberArg) });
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
  detectApiCandidates,
  detectModeFlips,
  summarizeReviewDecision,
  summarizeChecks,
  buildPrSignals,
  planDeterministicPrPrecheck,
  checkPrClaStatus,
  collectPrSignals
};
