"use strict";

const { MAX_IDENTIFIER_LEN, MAX_PATH_LEN, MAX_REPORTED_ITEMS, sanitizeToken } = require("./sanitize.js");
const {
  DOC_OR_CONFIG_RE,
  EXECUTABLE_PATH_RE,
  PACKAGE_SRC_RE,
  STORY_OR_VISUAL_RE,
  TEST_FILE_RE
} = require("./package-scope.js");

const EXPORT_DECL_RE =
  /^[+-]\s*export\s+(?:default\b|(?:declare\s+)?(?:async\s+function|abstract\s+class|interface|type|function|const|let|var|class|enum)\b|(?:type\s+)?\{|\*)/;
const EXPORT_INTERFACE_HEADER_RE = /\bexport\s+(?:declare\s+)?(?:interface|type)\s+[A-Za-z0-9_$]+/;
const EXPORT_MULTILINE_TYPE_OPEN_RE =
  /\bexport\s+(?:declare\s+)?(?:interface|type)\s+[A-Za-z0-9_$]+[^}]*\{[^}]*$/;
const TOP_LEVEL_DECL_RE =
  /^[ +-](?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+function|abstract\s+class|interface|type|function|const|let|var|class|enum)\b/;
const INTERFACE_MEMBER_CHANGE_RE = /^[+-]\s*(?:readonly\s+)?[A-Za-z0-9_$'"]+\??\s*[:(]/;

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

  const urlRe = new RegExp(
    `(${closingPrefix})?https://github\\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(issues|pull)/([1-9]\\d{0,8})(?!\\d)`,
    "gi"
  );
  for (const m of cleaned.matchAll(urlRe)) {
    addRef(m[2], m[4], Boolean(m[1]), m[3].toLowerCase() === "pull" ? "pull_request" : "unknown");
  }

  const crossRe = new RegExp(
    `(${closingPrefix})?(?<![A-Za-z0-9_./@-])([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#([1-9]\\d{0,8})\\b(?![A-Fa-f0-9])`,
    "gi"
  );
  for (const m of cleaned.matchAll(crossRe)) {
    addRef(m[2], m[3], Boolean(m[1]), "unknown");
  }

  const localRe = new RegExp(
    `(${closingPrefix})?(?<![A-Za-z0-9_./-])#([1-9]\\d{0,8})\\b(?![A-Fa-f0-9])`,
    "gi"
  );
  for (const m of cleaned.matchAll(localRe)) {
    addRef(defaultRepo, m[2], Boolean(m[1]), "unknown");
  }

  return Array.from(seen.values());
}

function countDiffFiles(rawDiff) {
  if (!rawDiff || typeof rawDiff !== "string") return 0;
  let count = 0;
  for (const line of rawDiff.split("\n")) {
    if (line.startsWith("diff --git ")) count += 1;
  }
  return count;
}

function detectApiCandidates(rawDiff, diffError, diffTruncated) {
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
    return { status: diffTruncated ? "detected_partial" : "detected", files };
  }
  return { status: diffTruncated ? "truncated" : "none_detected", files: [] };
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

module.exports = {
  countDiffFiles,
  detectApiCandidates,
  detectModeFlips,
  parseDiffGitPath,
  parseLinkedItems,
  readQuotedGitToken,
  stripDelimited,
  stripHtmlCommentsAndCode,
  stripInlineCode,
  unquoteGitPath
};
