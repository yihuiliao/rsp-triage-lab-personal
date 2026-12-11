"use strict";

const {
  MAX_DIGEST_WORDS,
  checkCommonCommentHygiene,
  countWords,
  escMd,
  normalizeLabels,
  pct
} = require("./shared.js");

const VALID_READINESS = new Set([
  "Ready for maintainer review",
  "Needs author information",
  "Assessment incomplete"
]);

const VALID_DISPOSITIONS = new Set([
  "Team investment candidate",
  "Contribution-dependent",
  "Not planned (non-goal)",
  "Maintainer decision needed"
]);

const VALID_SUPPORT_EVIDENCE = new Set([
  "established",
  "confirmed unimplemented (in scope)",
  "explicitly excluded",
  "unresolved"
]);

const VALID_ISSUE_TYPES = new Set(["Bug", "Feature", "", null]);

const UNRESOLVED_FORBIDDEN_PHRASES = [
  "broken existing interaction",
  "valid bug",
  "supported input path",
  "supported interaction",
  "broken interaction",
  "missing support on an otherwise supported"
];

function normalizeDisposition(raw) {
  const lower = String(raw || "").trim().toLowerCase();
  if (lower === "not planned" || lower === "not planned (non-goal)") {
    return "Not planned (non-goal)";
  }
  for (const d of VALID_DISPOSITIONS) {
    if (d.toLowerCase() === lower) return d;
  }
  return null;
}

function findEarliestLabel(text, labels) {
  let best = null;
  let bestIndex = Infinity;
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = text.match(new RegExp(`\\b${escaped}\\b`, "i"));
    if (m && m.index < bestIndex) {
      bestIndex = m.index;
      best = label;
    }
  }
  return best;
}

function extractReadiness(comment) {
  if (typeof comment !== "string") return null;
  const firstPara = comment.trim().split(/\r?\n\s*\r?\n/)[0] || "";
  return findEarliestLabel(firstPara, VALID_READINESS) || findEarliestLabel(comment, VALID_READINESS);
}

function extractDisposition(comment) {
  if (typeof comment !== "string") return null;
  const directed = comment.match(
    /(?:recommended|suggested)\s+(?:handling|disposition)\*{0,2}\s*:\*{0,2}\s*\*{0,2}(Team investment candidate|Contribution-dependent|Not planned \(non-goal\)|Not planned|Maintainer decision needed)\*{0,2}/i
  );
  if (directed) return normalizeDisposition(directed[1]);

  const firstLine = comment.split(/\r?\n/)[0] || "";
  for (const d of VALID_DISPOSITIONS) {
    const escaped = d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(escaped, "i").test(firstLine)) return d;
  }
  return null;
}

function extractSupportEvidence(digest) {
  if (typeof digest !== "string") return null;
  const match = digest.match(
    /support\s+evidence\*{0,2}\s*:\s*\*{0,2}`?(established|confirmed unimplemented \(in scope\)|explicitly excluded|unresolved)`?\*{0,2}/i
  );
  return match ? match[1].toLowerCase() : null;
}

function asksWhetherSupported(comment) {
  if (typeof comment !== "string") return false;
  return /\bwhether\b[^.\n]{0,120}\b(?:should be supported|is supported|is intended to be supported|belongs in scope|is in scope)\b/i.test(
    comment
  );
}

function normalizeIssueType(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return "";
    if (trimmed.toLowerCase() === "bug") return "Bug";
    if (trimmed.toLowerCase() === "feature") return "Feature";
    if (trimmed.toLowerCase() === "uncertain" || trimmed.toLowerCase() === "skip") return null;
  }
  return value;
}

function parseOutput(result) {
  const comment = typeof result.comment === "string" ? result.comment : "";
  const digest = typeof result.digest === "string" ? result.digest : "";
  const digestSupportEvidence = extractSupportEvidence(digest);
  const fieldSupportEvidence =
    typeof result.support_evidence === "string" && result.support_evidence.trim()
      ? result.support_evidence.trim().toLowerCase()
      : null;

  return {
    comment,
    digest,
    digestSupportEvidence,
    parsed: {
      readiness: extractReadiness(comment),
      disposition: extractDisposition(comment),
      support_evidence: digestSupportEvidence || fieldSupportEvidence,
      set_issue_type: normalizeIssueType(result.set_issue_type),
      add_labels: normalizeLabels(result.add_labels),
      digest_words: countWords(digest)
    }
  };
}

function checkInvariants(result, { checkFreshIntakeLeak = false } = {}) {
  const failures = [];
  const warnings = [];
  if (!result || typeof result !== "object") {
    return { pass: false, failures: ["Missing or non-object result entry."], warnings, parsed: {} };
  }

  const { comment, digest, digestSupportEvidence, parsed } = parseOutput(result);
  const { readiness, disposition, support_evidence: supportEvidence, set_issue_type: issueType, add_labels: addLabels, digest_words: digestWords } = parsed;

  const hygiene = checkCommonCommentHygiene(comment, {
    sectionHeaders: ["Unresolved decision", "Next action"]
  });
  failures.push(...hygiene.failures);
  warnings.push(...hygiene.warnings);
  if (!readiness || !VALID_READINESS.has(readiness)) {
    failures.push(`Missing or invalid readiness in comment (got ${JSON.stringify(readiness)}).`);
  }
  if (!disposition || !VALID_DISPOSITIONS.has(disposition)) {
    failures.push(`Missing or invalid recommended handling in comment (got ${JSON.stringify(disposition)}).`);
  }

  if (digestWords === 0) failures.push("Digest is empty.");
  else if (digestWords > MAX_DIGEST_WORDS) {
    failures.push(`Digest exceeds ${MAX_DIGEST_WORDS}-word limit (${digestWords} words).`);
  }

  if (!VALID_ISSUE_TYPES.has(issueType)) {
    failures.push(`Invalid set_issue_type value: ${JSON.stringify(result.set_issue_type)}.`);
  }

  const hasWfa = addLabels.includes("waiting for author");
  if (readiness === "Needs author information" && !hasWfa) {
    failures.push('Readiness is "Needs author information" but add_labels lacks "waiting for author".');
  }
  if (readiness && readiness !== "Needs author information" && hasWfa) {
    failures.push(`Readiness is "${readiness}" but add_labels includes "waiting for author".`);
  }
  const unexpectedLabels = addLabels.filter((l) => l !== "waiting for author");
  if (unexpectedLabels.length > 0) {
    failures.push(`Unexpected add_labels requested: ${JSON.stringify(unexpectedLabels)}.`);
  }

  if (asksWhetherSupported(comment) && disposition && disposition !== "Maintainer decision needed") {
    failures.push(`Inconsistent comment: asks whether behavior should be supported while recommending "${disposition}".`);
  }

  if (supportEvidence !== null) {
    if (!VALID_SUPPORT_EVIDENCE.has(supportEvidence)) {
      failures.push(`Invalid support_evidence value: ${JSON.stringify(supportEvidence)}.`);
    }
    if (!/\bobserved behavior\b/i.test(digest)) failures.push('Missing-interaction digest lacks "Observed behavior".');
    if (!/\bexpected behavior\b/i.test(digest)) failures.push('Missing-interaction digest lacks "Expected behavior".');
    if (!digestSupportEvidence) failures.push('Missing-interaction digest lacks explicit "Support evidence: ..." entry.');
    if (supportEvidence === "unresolved") {
      if (disposition && disposition !== "Maintainer decision needed") {
        failures.push(`Support evidence is "unresolved" but recommended handling is "${disposition}" instead of "Maintainer decision needed".`);
      }
      if (issueType !== null && issueType !== "Feature") {
        failures.push(`Support evidence is "unresolved" but set_issue_type is ${JSON.stringify(issueType)} instead of null (Uncertain) or "Feature".`);
      }
      const lowerComment = comment.toLowerCase();
      for (const phrase of UNRESOLVED_FORBIDDEN_PHRASES) {
        if (lowerComment.includes(phrase)) {
          failures.push(`Unresolved support_evidence comment uses forbidden phrase "${phrase}".`);
        }
      }
    }
    if (supportEvidence === "explicitly excluded" && disposition && disposition !== "Not planned (non-goal)") {
      failures.push(`Support evidence is "explicitly excluded" but recommended handling is "${disposition}" instead of "Not planned (non-goal)".`);
    }
  }

  if (checkFreshIntakeLeak && /\b(?:later comments?|comment #\d+|maintainer replied|closed as)\b/i.test(`${comment}\n${digest}`)) {
    warnings.push("Mentions post-filing comments or closed state despite fresh-intake mode.");
  }

  return { pass: failures.length === 0, failures, warnings, parsed, comment, digest, digestSupportEvidence };
}

function gradeExpectation(evalState, expected) {
  const { parsed, comment, digest, digestSupportEvidence } = evalState;
  const failures = [];

  if (expected.readiness && !expected.readiness.includes(parsed.readiness)) {
    failures.push(`readiness: got ${JSON.stringify(parsed.readiness)}, expected ${JSON.stringify(expected.readiness)}`);
  }
  if (expected.disposition && !expected.disposition.includes(parsed.disposition)) {
    failures.push(`recommended handling: got ${JSON.stringify(parsed.disposition)}, expected ${JSON.stringify(expected.disposition)}`);
  }
  if (expected.issue_type && !expected.issue_type.includes(parsed.set_issue_type)) {
    failures.push(`issue_type: got ${JSON.stringify(parsed.set_issue_type)}, expected ${JSON.stringify(expected.issue_type)}`);
  }
  if (expected.support_evidence !== undefined) {
    const allowed = Array.isArray(expected.support_evidence) ? expected.support_evidence : [expected.support_evidence];
    const observed = expected.requireDigestSupportEvidence ? digestSupportEvidence : parsed.support_evidence;
    if (!allowed.includes(observed)) {
      failures.push(`support_evidence: got ${JSON.stringify(observed)}, expected ${JSON.stringify(allowed)}`);
    }
    if (allowed.some((v) => v !== null)) {
      if (!/\bobserved behavior\b/i.test(digest)) failures.push('Digest missing required "Observed behavior" entry.');
      if (!/\bexpected behavior\b/i.test(digest)) failures.push('Digest missing required "Expected behavior" entry.');
    }
  }
  if (expected.add_labels) {
    const expLabels = normalizeLabels(expected.add_labels);
    if (JSON.stringify(parsed.add_labels) !== JSON.stringify(expLabels)) {
      failures.push(`add_labels: got ${JSON.stringify(parsed.add_labels)}, expected ${JSON.stringify(expLabels)}`);
    }
  }
  for (const pattern of expected.forbid_comment_patterns || []) {
    if (comment.toLowerCase().includes(pattern.toLowerCase())) {
      failures.push(`Comment contains forbidden phrasing: "${pattern}"`);
    }
  }

  return {
    status: failures.length === 0 ? "pass" : "fail",
    failures,
    note: expected.note || "",
    split: expected.split || null
  };
}

function gradeFixture(fixture, output) {
  const inv = checkInvariants(output);
  if (!output || typeof output !== "object") {
    return { pass: false, failures: inv.failures, parsed: {} };
  }
  const exp = fixture.expected;
  const graded = gradeExpectation(inv, {
    readiness: exp.readiness,
    disposition: exp.disposition,
    issue_type: [exp.issue_type],
    support_evidence: exp.support_evidence !== null ? [exp.support_evidence] : undefined,
    requireDigestSupportEvidence: true,
    add_labels: exp.add_labels || [],
    forbid_comment_patterns: exp.forbid_comment_patterns || []
  });

  // Deduplicate invariant + expectation messages while keeping both checks enforced.
  const combined = [...new Set([...graded.failures, ...inv.failures])];
  return {
    pass: combined.length === 0,
    failures: combined,
    parsed: { ...inv.parsed, support_evidence: inv.digestSupportEvidence }
  };
}

function inc(obj, key) {
  const k = key === null || key === undefined ? "(none)" : key === "" ? "(neither)" : String(key);
  obj[k] = (obj[k] || 0) + 1;
}

function summarizeBatch(manifest, resultsByIssue, parseErrors = [], goldenMap = new Map()) {
  const rows = [];
  const counts = {
    total: manifest.issues.length,
    evaluated: 0,
    missing: 0,
    invariant_pass: 0,
    invariant_fail: 0,
    golden_total: 0,
    golden_pass: 0,
    golden_fail: 0,
    golden_splits: {},
    readiness: {},
    disposition: {},
    pred_type: {},
    support_evidence: {}
  };

  for (const issue of manifest.issues) {
    const raw = resultsByIssue.get(issue.number) || null;
    const expected = goldenMap.get(issue.number) || null;
    const split = expected && expected.split ? expected.split : null;

    if (!raw) {
      counts.missing += 1;
      rows.push({
        issue_number: issue.number,
        title: issue.title,
        html_url: issue.html_url || `https://github.com/${manifest.source_repo}/issues/${issue.number}`,
        status: "missing",
        invariant_pass: false,
        invariant_failures: ["No evaluation result produced for this issue."],
        invariant_warnings: [],
        golden: expected ? { status: "missing", failures: ["No evaluation result produced."], note: expected.note || "", split } : null,
        parsed: {}
      });
      if (expected) {
        counts.golden_total += 1;
        counts.golden_fail += 1;
        if (split) {
          counts.golden_splits[split] = counts.golden_splits[split] || { total: 0, pass: 0, fail: 0, invariant_pass: 0, invariant_fail: 0 };
          counts.golden_splits[split].total += 1;
          counts.golden_splits[split].fail += 1;
          counts.golden_splits[split].invariant_fail += 1;
        }
      }
      continue;
    }

    counts.evaluated += 1;
    const inv = checkInvariants(raw, { checkFreshIntakeLeak: true });
    if (inv.pass) counts.invariant_pass += 1;
    else counts.invariant_fail += 1;

    inc(counts.readiness, inv.parsed.readiness);
    inc(counts.disposition, inv.parsed.disposition);
    inc(counts.pred_type, inv.parsed.set_issue_type);
    if (inv.parsed.support_evidence) inc(counts.support_evidence, inv.parsed.support_evidence);

    let golden = null;
    if (expected) {
      golden = gradeExpectation(inv, expected);
      counts.golden_total += 1;
      if (golden.status === "pass") counts.golden_pass += 1;
      else counts.golden_fail += 1;
      if (split) {
        counts.golden_splits[split] = counts.golden_splits[split] || { total: 0, pass: 0, fail: 0, invariant_pass: 0, invariant_fail: 0 };
        counts.golden_splits[split].total += 1;
        if (golden.status === "pass") counts.golden_splits[split].pass += 1;
        else counts.golden_splits[split].fail += 1;
        if (inv.pass) counts.golden_splits[split].invariant_pass += 1;
        else counts.golden_splits[split].invariant_fail += 1;
      }
    }

    rows.push({
      issue_number: issue.number,
      title: issue.title,
      html_url: issue.html_url || `https://github.com/${manifest.source_repo}/issues/${issue.number}`,
      status: "evaluated",
      invariant_pass: inv.pass,
      invariant_failures: inv.failures,
      invariant_warnings: inv.warnings,
      golden,
      parsed: inv.parsed
    });
  }

  return {
    source_repo: manifest.source_repo,
    snapshot_date: manifest.snapshot_date || null,
    parse_errors: parseErrors,
    counts,
    rows
  };
}

function renderMarkdownReport(summary, { revealHoldout = false } = {}) {
  const c = summary.counts;
  const lines = [
    `# Issue Triage Evaluation Report (${summary.source_repo})`,
    "",
    `- **Evaluated:** ${c.evaluated}/${c.total} (${c.missing} missing)`,
    `- **Policy invariants:** ${c.invariant_pass}/${c.evaluated} pass (${pct(c.invariant_pass, c.evaluated)})`
  ];

  if (c.golden_total > 0) {
    lines.push(`- **Golden accuracy:** ${c.golden_pass}/${c.golden_total} pass (${pct(c.golden_pass, c.golden_total)})`);
    for (const split of ["dev", "holdout"]) {
      const s = c.golden_splits[split];
      if (s) {
        lines.push(`  - **${split}:** ${s.pass}/${s.total} golden (${pct(s.pass, s.total)}), ${s.invariant_pass}/${s.total} invariants`);
      }
    }
  }

  if (summary.parse_errors.length > 0) {
    lines.push("", "## Parse errors", ...summary.parse_errors.map((e) => `- ${e}`));
  }

  lines.push(
    "",
    "## Distribution",
    "",
    `- **Readiness:** ${Object.entries(c.readiness).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}`,
    `- **Recommended handling:** ${Object.entries(c.disposition).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}`,
    `- **Issue type:** ${Object.entries(c.pred_type).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}`
  );

  const invFailures = summary.rows.filter((r) => !r.invariant_pass);
  if (invFailures.length > 0) {
    lines.push("", "## Invariant failures", "", "| Issue | Split | Failures |", "| --- | --- | --- |");
    for (const r of invFailures) {
      const isHoldout = r.golden && r.golden.split === "holdout";
      const issueLabel = isHoldout && !revealHoldout ? "(holdout issue — sealed)" : `[#${r.issue_number}](${r.html_url})`;
      lines.push(`| ${issueLabel} | ${(r.golden && r.golden.split) || "-"} | ${escMd(r.invariant_failures.join("; "))} |`);
    }
  }

  const allGoldenFailures = summary.rows.filter((r) => r.golden && r.golden.status !== "pass");
  const visibleFailures = revealHoldout
    ? allGoldenFailures
    : allGoldenFailures.filter((r) => r.golden.split !== "holdout");
  const sealedHoldoutCount = allGoldenFailures.length - visibleFailures.length;

  if (visibleFailures.length > 0) {
    const heading = revealHoldout
      ? "## Golden mismatches"
      : "## Dev golden mismatches (holdout details sealed)";
    lines.push("", heading, "", "| Issue | Split | Title | Mismatches |", "| --- | --- | --- | --- |");
    for (const r of visibleFailures) {
      lines.push(`| [#${r.issue_number}](${r.html_url}) | ${r.golden.split || "-"} | ${escMd(r.title)} | ${escMd(r.golden.failures.join("; "))} |`);
    }
  }
  if (sealedHoldoutCount > 0 && !revealHoldout) {
    lines.push(
      "",
      `_Holdout mismatch details (${sealedHoldoutCount} issue(s)) are sealed by default to prevent overfitting; pass \`--reveal-holdout\` to inspect._`
    );
  }

  return lines.join("\n") + "\n";
}

module.exports = {
  MAX_DIGEST_WORDS,
  VALID_DISPOSITIONS,
  VALID_ISSUE_TYPES,
  VALID_READINESS,
  VALID_SUPPORT_EVIDENCE,
  asksWhetherSupported,
  checkInvariants,
  countWords,
  extractDisposition,
  extractReadiness,
  extractSupportEvidence,
  gradeExpectation,
  gradeFixture,
  normalizeIssueType,
  normalizeLabels,
  parseOutput,
  renderMarkdownReport,
  summarizeBatch
};
