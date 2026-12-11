"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { validateRepoSlug } = require("../../.github/triage/pr-signals.js");
const {
  REPO_ROOT,
  DEFAULT_POLICY_PATH,
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  buildBatchPrompt,
  buildFixturePrompt,
  findCopilotBinary,
  invokeRunner,
  loadPolicy,
  parseRunnerCommand
} = require("./policy-runner.js");
const {
  VALID_DISPOSITIONS,
  VALID_ISSUE_TYPES,
  VALID_READINESS,
  VALID_SUPPORT_EVIDENCE,
  checkInvariants,
  gradeFixture,
  normalizeIssueType,
  normalizeLabels,
  renderMarkdownReport,
  summarizeBatch
} = require("./grader.js");

const CASES_DIR = path.join(__dirname, "../cases");
const DEFAULT_FIXTURES_PATH = path.join(CASES_DIR, "sheet-fixtures.json");
const DEFAULT_GOLDEN_PATH = path.join(CASES_DIR, "golden-decisions.json");
const DEFAULT_SOURCE_REPO = "adobe/react-spectrum";
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, ".eval-cache", "issues");
const DEFAULT_MONTHS = 6;
const DEFAULT_LIMIT = 25;
const DEFAULT_MAX_CAP = 500;
const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 10;
const MAX_BODY_CHARS = 20000;
const VALID_GOLDEN_SPLITS = new Set(["dev", "holdout"]);
const FIXTURE_ID_RE = /^[A-Za-z0-9._-]+$/;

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

function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

// --- Fixture loading & validation ---

function validateFixtureSuite(suite) {
  const errors = [];
  if (!suite || typeof suite !== "object" || !Array.isArray(suite.cases) || suite.cases.length === 0) {
    return ["Fixture suite must contain a non-empty `cases` array."];
  }
  const seen = new Set();
  for (const c of suite.cases) {
    const prefix = `Case "${c && c.id ? c.id : "(missing id)"}"`;
    if (!c || typeof c.id !== "string" || !c.id) {
      errors.push("Case missing id");
      continue;
    }
    if (!FIXTURE_ID_RE.test(c.id) || c.id === "." || c.id === "..") {
      errors.push(`${prefix}: invalid id (allowed characters: A-Z, a-z, 0-9, ., _, -)`);
    }
    if (seen.has(c.id)) errors.push(`${prefix}: duplicate id`);
    seen.add(c.id);

    if (!c.issue || !c.issue.title || !c.issue.body) errors.push(`${prefix}: missing issue title/body`);
    const exp = c.expected;
    if (!exp) {
      errors.push(`${prefix}: missing expected object`);
      continue;
    }
    if (!Array.isArray(exp.readiness) || exp.readiness.some((r) => !VALID_READINESS.has(r))) {
      errors.push(`${prefix}: invalid expected.readiness`);
    }
    if (!Array.isArray(exp.disposition) || exp.disposition.some((d) => !VALID_DISPOSITIONS.has(d))) {
      errors.push(`${prefix}: invalid expected.disposition`);
    }
    if (exp.support_evidence !== null && !VALID_SUPPORT_EVIDENCE.has(exp.support_evidence)) {
      errors.push(`${prefix}: invalid expected.support_evidence`);
    }
    if (!VALID_ISSUE_TYPES.has(exp.issue_type)) errors.push(`${prefix}: invalid expected.issue_type`);
    if (!Array.isArray(exp.add_labels)) errors.push(`${prefix}: expected.add_labels must be an array`);
    if (exp.support_evidence === "unresolved" && exp.disposition.some((d) => d !== "Maintainer decision needed")) {
      errors.push(`${prefix}: unresolved support_evidence must expect Maintainer decision needed`);
    }
    if (exp.support_evidence === "explicitly excluded" && !exp.disposition.includes("Not planned (non-goal)")) {
      errors.push(`${prefix}: explicitly excluded support_evidence must allow Not planned (non-goal)`);
    }
  }
  return errors;
}

function loadFixtures(fixturesPath = DEFAULT_FIXTURES_PATH) {
  const suite = JSON.parse(fs.readFileSync(fixturesPath, "utf8"));
  const errors = validateFixtureSuite(suite);
  if (errors.length > 0) throw new Error(`Invalid fixture suite:\n- ${errors.join("\n- ")}`);
  return suite;
}

// --- Golden decisions loading, validation & editing ---

function validateGoldenDecisions(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Golden decisions file must be a JSON object.");
  }
  const decisions = raw.decisions && typeof raw.decisions === "object" && !Array.isArray(raw.decisions) ? raw.decisions : {};
  const normalized = new Map();

  for (const [key, entry] of Object.entries(decisions)) {
    if (!/^[1-9][0-9]*$/.test(key) || !Number.isSafeInteger(Number(key))) {
      throw new Error(`Golden decisions key "${key}" must be a positive issue number.`);
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Golden decision for #${key} must be an object.`);
    }
    const out = { note: typeof entry.note === "string" ? entry.note : "", split: null };

    if (entry.split !== undefined && entry.split !== null) {
      const splitNorm = String(entry.split).trim().toLowerCase();
      if (!VALID_GOLDEN_SPLITS.has(splitNorm)) {
        throw new Error(`Golden #${key}: invalid split "${entry.split}" (expected "dev" or "holdout").`);
      }
      out.split = splitNorm;
    }
    if (entry.readiness !== undefined) {
      const list = Array.isArray(entry.readiness) ? entry.readiness : [entry.readiness];
      for (const r of list) {
        if (!VALID_READINESS.has(r)) throw new Error(`Golden #${key}: invalid readiness "${r}".`);
      }
      out.readiness = list;
    }
    if (entry.disposition !== undefined) {
      const list = Array.isArray(entry.disposition) ? entry.disposition : [entry.disposition];
      for (const d of list) {
        if (!VALID_DISPOSITIONS.has(d)) throw new Error(`Golden #${key}: invalid recommended handling "${d}".`);
      }
      out.disposition = list;
    }
    if (entry.issue_type !== undefined) {
      const list = Array.isArray(entry.issue_type) ? entry.issue_type : [entry.issue_type];
      out.issue_type = list.map((t) => {
        const norm = normalizeIssueType(t);
        if (!VALID_ISSUE_TYPES.has(norm)) throw new Error(`Golden #${key}: invalid issue_type ${JSON.stringify(t)}.`);
        return norm;
      });
    }
    if (entry.support_evidence !== undefined) {
      const list = Array.isArray(entry.support_evidence) ? entry.support_evidence : [entry.support_evidence];
      out.support_evidence = list.map((s) => {
        if (s === null) return null;
        const norm = String(s).trim().toLowerCase();
        if (!VALID_SUPPORT_EVIDENCE.has(norm)) throw new Error(`Golden #${key}: invalid support_evidence ${JSON.stringify(s)}.`);
        return norm;
      });
    }
    if (entry.add_labels !== undefined) {
      if (!Array.isArray(entry.add_labels)) throw new Error(`Golden #${key}: add_labels must be an array.`);
      out.add_labels = normalizeLabels(entry.add_labels);
    }

    normalized.set(Number(key), out);
  }
  return normalized;
}

function loadGoldenDecisions(goldenPath = null) {
  const resolved = goldenPath
    ? path.resolve(goldenPath)
    : fs.existsSync(DEFAULT_GOLDEN_PATH)
      ? DEFAULT_GOLDEN_PATH
      : null;
  if (!resolved) return { path: null, map: new Map() };
  if (!fs.existsSync(resolved)) throw new Error(`Golden decisions file not found: ${resolved}`);
  const raw = JSON.parse(fs.readFileSync(resolved, "utf8"));
  return { path: resolved, map: validateGoldenDecisions(raw) };
}

function setGoldenDecision(opts) {
  const goldenPath = path.resolve(opts.golden || DEFAULT_GOLDEN_PATH);
  const issueNum = String(opts.issue || "").trim();
  if (!/^[1-9][0-9]*$/.test(issueNum) || !Number.isSafeInteger(Number(issueNum))) {
    throw new Error("--issue must be a positive integer (e.g. --issue 11059).");
  }

  let data = {
    source_repo: DEFAULT_SOURCE_REPO,
    description: "Maintainer-labeled expected triage outcomes keyed by issue number.",
    decisions: {}
  };
  if (fs.existsSync(goldenPath)) {
    data = JSON.parse(fs.readFileSync(goldenPath, "utf8"));
    if (!data.decisions || typeof data.decisions !== "object") data.decisions = {};
  }

  if (opts.remove) {
    delete data.decisions[issueNum];
    validateGoldenDecisions(data);
    fs.writeFileSync(goldenPath, JSON.stringify(data, null, 2) + "\n");
    console.log(`Removed #${issueNum} from ${goldenPath}`);
    return;
  }

  const entry = { ...(data.decisions[issueNum] || {}) };
  if (opts.split !== undefined) entry.split = String(opts.split).trim().toLowerCase();
  if (opts.readiness !== undefined) {
    entry.readiness = String(opts.readiness).split("|").map((s) => s.trim()).filter(Boolean);
  }
  if (opts.disposition !== undefined) {
    entry.disposition = String(opts.disposition).split("|").map((s) => s.trim()).filter(Boolean);
  }
  if (opts["issue-type"] !== undefined) {
    const rawType = String(opts["issue-type"]).trim();
    entry.issue_type = rawType.toLowerCase() === "neither" ? "" : normalizeIssueType(rawType);
  }
  if (opts["support-evidence"] !== undefined) {
    const rawEv = String(opts["support-evidence"]).trim();
    entry.support_evidence = rawEv.toLowerCase() === "null" || rawEv === "" ? null : rawEv.toLowerCase();
  }
  if (opts["add-labels"] !== undefined) {
    entry.add_labels = String(opts["add-labels"]).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  }
  if (opts.note !== undefined) entry.note = String(opts.note);

  data.decisions[issueNum] = entry;
  validateGoldenDecisions(data);
  fs.writeFileSync(goldenPath, JSON.stringify(data, null, 2) + "\n");
  console.log(`Saved golden decision for #${issueNum} in ${goldenPath}`);
}

// --- Fresh-intake fetching & batching ---

function parseIssueNumbers(raw) {
  if (!raw || !String(raw).trim()) return [];
  const seen = new Set();
  const numbers = [];
  for (const part of String(raw).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean)) {
    if (!/^[1-9][0-9]*$/.test(part) || !Number.isSafeInteger(Number(part))) {
      throw new Error(`Invalid issue number "${part}".`);
    }
    const n = Number(part);
    if (!seen.has(n)) {
      seen.add(n);
      numbers.push(n);
    }
  }
  return numbers;
}

function computeCutoffDate({ sinceDate = null, months = DEFAULT_MONTHS, now = new Date() } = {}) {
  if (sinceDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDate)) throw new Error(`Invalid --since-date "${sinceDate}" (expected YYYY-MM-DD).`);
    const parsed = new Date(`${sinceDate}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid --since-date "${sinceDate}".`);
    return parsed;
  }
  const m = Number(months);
  if (!Number.isInteger(m) || m < 1 || m > 36) throw new Error(`Invalid --months "${months}" (expected integer 1..36).`);
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - m);
  cutoff.setUTCHours(0, 0, 0, 0);
  return cutoff;
}

function truncateBody(body, maxChars = MAX_BODY_CHARS) {
  const text = typeof body === "string" ? body : "";
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[... truncated ${text.length - maxChars} characters for evaluation budget ...]`;
}

function toFreshIntakeIssue(rawIssue) {
  return {
    number: rawIssue.number,
    title: String(rawIssue.title || ""),
    body: truncateBody(rawIssue.body || ""),
    created_at: rawIssue.created_at || null
  };
}

function filterAndSliceIssues(rawIssues, { cutoffDate = null, offset = 0, limit = DEFAULT_LIMIT, maxCap = DEFAULT_MAX_CAP } = {}) {
  const onlyIssues = rawIssues.filter((item) => item && !item.pull_request);
  const inWindow = cutoffDate
    ? onlyIssues.filter((item) => {
        const created = new Date(item.created_at);
        return !Number.isNaN(created.getTime()) && created.getTime() >= cutoffDate.getTime();
      })
    : onlyIssues;

  const sorted = [...inWindow].sort((a, b) => b.number - a.number);
  const safeOffset = Math.max(0, Number(offset) || 0);
  const effectiveLimit = Number(limit) === 0 ? maxCap : Math.min(Math.max(1, Number(limit) || DEFAULT_LIMIT), maxCap);
  return { totalInWindow: sorted.length, selected: sorted.slice(safeOffset, safeOffset + effectiveLimit) };
}

function chunkIntoBatches(freshIssues, { sourceRepo, snapshotDate, batchSize = 1 }) {
  const size = Number(batchSize);
  if (!Number.isInteger(size) || size < 1 || size > 10) {
    throw new Error(`Invalid --batch-size "${batchSize}" (expected integer 1..10).`);
  }
  const batches = [];
  for (let i = 0; i < freshIssues.length; i += size) {
    batches.push({
      batch_id: `batch-${String(batches.length + 1).padStart(3, "0")}`,
      source_repo: sourceRepo,
      snapshot_date: snapshotDate,
      issues: freshIssues.slice(i, i + size)
    });
  }
  return batches;
}

function fetchRawIssuesViaGh({ sourceRepo, cutoffDate, issueNumbers = [] }) {
  const validRepo = validateRepoSlug(sourceRepo);
  if (issueNumbers.length > 0) {
    const fetched = [];
    for (const num of issueNumbers) {
      const stdout = execFileSync("gh", ["api", "--method", "GET", `repos/${validRepo}/issues/${num}`], {
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024
      });
      const item = JSON.parse(stdout);
      if (item.pull_request) throw new Error(`${validRepo}#${num} is a pull request, not an issue.`);
      fetched.push(item);
    }
    return fetched;
  }

  const endpoint = `repos/${validRepo}/issues?state=all&sort=created&direction=desc&per_page=100&since=${encodeURIComponent(cutoffDate.toISOString())}`;
  const stdout = execFileSync("gh", ["api", "--paginate", "--slurp", "--method", "GET", endpoint], {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024
  });
  const pages = JSON.parse(stdout);
  return Array.isArray(pages) ? pages.flat() : [];
}

function fetchSnapshot({ outDir, sourceRepo, issueNumbers, sinceDate, months, offset, limit, maxCap, batchSize }) {
  const cutoffDate = issueNumbers.length > 0 ? null : computeCutoffDate({ sinceDate, months });
  const rawIssues = fetchRawIssuesViaGh({ sourceRepo, cutoffDate, issueNumbers });
  const { selected } = filterAndSliceIssues(rawIssues, {
    cutoffDate,
    offset: issueNumbers.length > 0 ? 0 : offset,
    limit: issueNumbers.length > 0 ? Math.min(Math.max(1, issueNumbers.length), maxCap) : limit,
    maxCap
  });

  const snapshotDate = new Date().toISOString().slice(0, 10);
  const freshIssues = selected.map(toFreshIntakeIssue);
  const batches = chunkIntoBatches(freshIssues, { sourceRepo, snapshotDate, batchSize });

  const batchesDir = path.join(outDir, "intake", "batches");
  fs.mkdirSync(batchesDir, { recursive: true });
  for (const existing of fs.readdirSync(batchesDir)) {
    if (/^batch-\d+\.json$/i.test(existing)) fs.unlinkSync(path.join(batchesDir, existing));
  }
  for (const batch of batches) {
    fs.writeFileSync(path.join(batchesDir, `${batch.batch_id}.json`), JSON.stringify(batch, null, 2) + "\n");
  }

  const manifest = {
    source_repo: sourceRepo,
    snapshot_date: snapshotDate,
    issues: selected.map((i) => ({
      number: i.number,
      title: String(i.title || ""),
      html_url: i.html_url || `https://github.com/${sourceRepo}/issues/${i.number}`
    }))
  };
  fs.writeFileSync(path.join(outDir, "intake", "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

// --- Caching & result loading ---

function buildCacheMeta({ policyText, prompt, runnerCmd = null, model = DEFAULT_MODEL, reasoningEffort = DEFAULT_REASONING_EFFORT }) {
  const policySha = sha256(policyText);
  const promptSha = sha256(prompt);
  const runner = runnerCmd
    ? { type: "custom", command: String(runnerCmd) }
    : { type: "copilot", model: String(model), reasoning_effort: String(reasoningEffort) };
  return {
    version: 1,
    cache_key: sha256(JSON.stringify({ version: 1, policy_sha256: policySha, prompt_sha256: promptSha, runner })),
    policy_sha256: policySha,
    prompt_sha256: promptSha,
    runner
  };
}

function validateBatchPayload(payload, batch) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.results)) {
    throw new Error("Batch JSON missing `results` array.");
  }
  const expectedNums = new Set(batch.issues.map((i) => i.number));
  const gotNums = payload.results
    .map((r) => Number(r && r.issue_number))
    .filter((n) => Number.isInteger(n) && expectedNums.has(n));
  if (gotNums.length === 0) throw new Error("Batch JSON contained none of the expected issue numbers.");
  return { batch_id: batch.batch_id, source_repo: batch.source_repo, results: payload.results };
}

function isReusableCache(existing, batch, expectedCacheMeta) {
  if (!existing || typeof existing !== "object" || !existing.cache_meta) return false;
  if (existing.cache_meta.cache_key !== expectedCacheMeta.cache_key) return false;
  try {
    validateBatchPayload(existing, batch);
    return true;
  } catch {
    return false;
  }
}

function loadManifest(outDir) {
  const newPath = path.join(outDir, "intake", "manifest.json");
  if (fs.existsSync(newPath)) return JSON.parse(fs.readFileSync(newPath, "utf8"));
  // Also support snapshots created by earlier runs (ground-truth/ground-truth.json).
  const legacyPath = path.join(outDir, "ground-truth", "ground-truth.json");
  if (fs.existsSync(legacyPath)) return JSON.parse(fs.readFileSync(legacyPath, "utf8"));
  throw new Error(`No snapshot manifest found in ${outDir}.`);
}

function loadBatchResults(resultsDir) {
  const map = new Map();
  const parseErrors = [];
  if (!fs.existsSync(resultsDir)) {
    return { resultsByIssue: map, parseErrors: [`Results directory not found: ${resultsDir}`], filesLoaded: 0 };
  }
  const files = fs.readdirSync(resultsDir).filter((f) => /^eval-batch-.*\.json$/i.test(f)).sort();
  for (const file of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(resultsDir, file), "utf8"));
      const items = Array.isArray(raw) ? raw : Array.isArray(raw.results) ? raw.results : null;
      if (!items) {
        parseErrors.push(`${file}: missing results array`);
        continue;
      }
      for (const item of items) {
        const num = Number(item && item.issue_number);
        if (!Number.isInteger(num) || num <= 0) {
          parseErrors.push(`${file}: entry missing valid issue_number`);
          continue;
        }
        map.set(num, item);
      }
    } catch (err) {
      parseErrors.push(`${file}: JSON parse error (${err.message})`);
    }
  }
  return { resultsByIssue: map, parseErrors, filesLoaded: files.length };
}

function writeBatchReport({ outDir, goldenPath = null, noGolden = false }) {
  const manifest = loadManifest(outDir);
  const { resultsByIssue, parseErrors, filesLoaded } = loadBatchResults(path.join(outDir, "results"));
  const golden = noGolden ? { path: null, map: new Map() } : loadGoldenDecisions(goldenPath);
  const summary = summarizeBatch(manifest, resultsByIssue, parseErrors, golden.map);

  const reportDir = path.join(outDir, "report");
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(path.join(reportDir, "report.md"), renderMarkdownReport(summary));
  fs.writeFileSync(path.join(reportDir, "results.json"), JSON.stringify(summary, null, 2) + "\n");

  const splitParts = ["dev", "holdout"]
    .filter((k) => summary.counts.golden_splits[k])
    .map((k) => `${k} ${summary.counts.golden_splits[k].pass}/${summary.counts.golden_splits[k].total}`);
  const goldenNote =
    summary.counts.golden_total > 0
      ? `, golden ${summary.counts.golden_pass}/${summary.counts.golden_total} pass${splitParts.length ? ` (${splitParts.join(", ")})` : ""}`
      : "";
  console.log(
    `Loaded ${filesLoaded} batch file(s): ${summary.counts.evaluated}/${summary.counts.total} evaluated, ${summary.counts.invariant_pass} invariant pass, ${summary.counts.invariant_fail} fail, ${summary.counts.missing} missing${goldenNote}.`
  );
  console.error(`Reports written to:\n  - ${path.join(reportDir, "report.md")}\n  - ${path.join(reportDir, "results.json")}`);
  return summary;
}

// --- Top-level runners ---

async function runFixtures(opts) {
  const fixturesPath = opts.fixtures ? path.resolve(opts.fixtures) : DEFAULT_FIXTURES_PATH;
  const policyPath = opts.policy ? path.resolve(opts.policy) : DEFAULT_POLICY_PATH;
  const suite = loadFixtures(fixturesPath);
  const cases = opts.case ? suite.cases.filter((c) => c.id === opts.case) : suite.cases;
  if (cases.length === 0) throw new Error(`No matching case found for --case ${opts.case}`);

  if (opts.validate || opts["validate-fixtures"]) {
    console.log(`Validated ${cases.length} fixture case(s) in ${suite.suite}.`);
    return;
  }

  const runsRaw = opts.runs;
  if (
    runsRaw !== undefined &&
    (typeof runsRaw === "boolean" || (typeof runsRaw === "string" && !runsRaw.trim()))
  ) {
    throw new Error("--runs must be a positive integer.");
  }
  const runs = runsRaw !== undefined ? Number(runsRaw) : 1;
  if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs must be a positive integer.");
  const timeoutMs = parseTimeoutMs(opts["timeout-sec"], 180);
  const runnerCmd = resolveRunnerCmd(opts.runner);
  const gitRef = opts["git-ref"] !== undefined ? opts["git-ref"] : null;

  const policyText = loadPolicy({ policyPath, gitRef });

  if (opts["dump-prompts"]) {
    const dir = path.resolve(opts["dump-prompts"]);
    fs.mkdirSync(dir, { recursive: true });
    for (const fixture of cases) {
      const outPath = path.resolve(dir, `${fixture.id}.prompt.txt`);
      if (!outPath.startsWith(`${dir}${path.sep}`)) {
        throw new Error(`Refusing to write prompt outside target directory for case "${fixture.id}".`);
      }
      fs.writeFileSync(outPath, buildFixturePrompt(policyText, fixture) + "\n");
    }
    console.log(`Wrote ${cases.length} prompt(s) to ${dir}`);
    return;
  }

  const report = {
    suite: suite.suite,
    policy_source: gitRef !== null ? `${gitRef}:${path.relative(REPO_ROOT, policyPath)}` : policyPath,
    runs_per_case: runs,
    results: []
  };

  if (opts.evaluate) {
    const saved = JSON.parse(fs.readFileSync(path.resolve(opts.evaluate), "utf8"));
    for (const fixture of cases) {
      const entries = Array.isArray(saved)
        ? saved.filter((r) => r && r.case_id === fixture.id)
        : Array.isArray(saved[fixture.id])
          ? saved[fixture.id]
          : saved[fixture.id]
            ? [saved[fixture.id]]
            : [];
      if (entries.length === 0) {
        report.results.push({ case_id: fixture.id, run: 1, pass: false, failures: [`No saved output for "${fixture.id}"`], parsed: {} });
      } else {
        entries.forEach((entry, idx) => {
          report.results.push({ case_id: fixture.id, run: idx + 1, ...gradeFixture(fixture, entry) });
        });
      }
    }
  } else if (opts.run || runnerCmd) {
    const explicitCopilotBin = opts["copilot-bin"] !== undefined ? opts["copilot-bin"] : null;
    const copilotBin = runnerCmd ? null : findCopilotBinary(explicitCopilotBin);
    for (const fixture of cases) {
      const prompt = buildFixturePrompt(policyText, fixture);
      for (let run = 1; run <= runs; run += 1) {
        try {
          const output = await invokeRunner({
            prompt,
            runnerCmd,
            copilotBin,
            model: opts.model || DEFAULT_MODEL,
            reasoningEffort: opts["reasoning-effort"] || DEFAULT_REASONING_EFFORT,
            timeoutMs
          });
          report.results.push({ case_id: fixture.id, run, ...gradeFixture(fixture, output) });
        } catch (err) {
          report.results.push({ case_id: fixture.id, run, pass: false, failures: [err.message], parsed: {} });
        }
      }
    }
  } else {
    throw new Error("Pass --run, --runner <cmd>, --evaluate <file>, --dump-prompts <dir>, or --validate.");
  }

  const passed = report.results.filter((r) => r.pass).length;
  report.summary = { passed, failed: report.results.length - passed, total: report.results.length };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Policy: ${report.policy_source}`);
    for (const r of report.results) {
      console.log(`[${r.pass ? "PASS" : "FAIL"}] ${r.case_id} (run ${r.run})`);
      for (const f of r.failures) console.log(`  - ${f}`);
    }
    console.log(`\nSummary: ${passed}/${report.summary.total} passed`);
  }

  if (passed !== report.summary.total) process.exitCode = 1;
}

async function runBatch(opts) {
  const outDir = path.resolve(opts["out-dir"] || DEFAULT_OUT_DIR);
  const batchesDir = path.join(outDir, "intake", "batches");
  const resultsDir = path.join(outDir, "results");
  const force = Boolean(opts.force);
  const concurrency = parseConcurrency(opts.concurrency, DEFAULT_CONCURRENCY);
  const model = opts.model || DEFAULT_MODEL;
  const reasoningEffort = opts["reasoning-effort"] || DEFAULT_REASONING_EFFORT;
  const runnerCmd = resolveRunnerCmd(opts.runner);
  const explicitCopilotBin = opts["copilot-bin"] !== undefined ? opts["copilot-bin"] : null;
  const copilotBin = runnerCmd ? null : findCopilotBinary(explicitCopilotBin);
  const timeoutMs = parseTimeoutMs(opts["timeout-sec"], 180);
  const gitRef = opts["git-ref"] !== undefined ? opts["git-ref"] : null;
  const policyText = loadPolicy({
    policyPath: opts.policy ? path.resolve(opts.policy) : DEFAULT_POLICY_PATH,
    gitRef
  });

  const hasSnapshot =
    fs.existsSync(batchesDir) &&
    (fs.existsSync(path.join(outDir, "intake", "manifest.json")) ||
      fs.existsSync(path.join(outDir, "ground-truth", "ground-truth.json")));

  if (force || !hasSnapshot) {
    let issueNumbers = parseIssueNumbers(opts["issue-numbers"]);
    const usingDateWindow = opts.months !== undefined || opts["since-date"] !== undefined;
    if (issueNumbers.length === 0 && !usingDateWindow && !opts["no-golden"]) {
      const golden = loadGoldenDecisions(opts.golden || null);
      issueNumbers = [...golden.map.keys()].sort((a, b) => b - a);
    }
    const defaultBatchSize = issueNumbers.length > 0 ? 1 : 5;
    console.error(`Fetching fresh-intake snapshot into ${outDir}...`);
    fetchSnapshot({
      outDir,
      sourceRepo: opts["source-repo"] || DEFAULT_SOURCE_REPO,
      issueNumbers,
      sinceDate: opts["since-date"] || null,
      months: opts.months !== undefined ? Number(opts.months) : DEFAULT_MONTHS,
      offset: opts.offset !== undefined ? Number(opts.offset) : 0,
      limit: opts.limit !== undefined ? Number(opts.limit) : DEFAULT_LIMIT,
      maxCap: opts["max-cap"] !== undefined ? Number(opts["max-cap"]) : DEFAULT_MAX_CAP,
      batchSize: opts["batch-size"] !== undefined ? Number(opts["batch-size"]) : defaultBatchSize
    });
  } else {
    console.error(`Reusing existing snapshot in ${outDir} (pass --force to refetch/overwrite).`);
  }

  fs.mkdirSync(resultsDir, { recursive: true });
  const batchFiles = fs.readdirSync(batchesDir).filter((f) => /^batch-\d+\.json$/i.test(f)).sort();
  console.error(
    `Running ${batchFiles.length} batch(es) via ${runnerCmd ? "custom runner" : `Copilot CLI (${model}, effort=${reasoningEffort})`} with concurrency=${concurrency}...`
  );

  let nextIdx = 0;
  let completed = 0;

  async function worker() {
    while (nextIdx < batchFiles.length) {
      const file = batchFiles[nextIdx++];
      const batch = JSON.parse(fs.readFileSync(path.join(batchesDir, file), "utf8"));
      const outPath = path.join(resultsDir, `eval-${batch.batch_id}.json`);
      const prompt = buildBatchPrompt(policyText, batch);
      const cacheMeta = buildCacheMeta({ policyText, prompt, runnerCmd, model, reasoningEffort });

      if (fs.existsSync(outPath)) {
        if (!force) {
          try {
            const existing = JSON.parse(fs.readFileSync(outPath, "utf8"));
            if (isReusableCache(existing, batch, cacheMeta)) {
              completed += 1;
              console.error(`[${completed}/${batchFiles.length}] ${batch.batch_id} (cached)`);
              continue;
            }
            console.error(`  cache invalidated for ${batch.batch_id} (policy, prompt, or runner changed)`);
          } catch {
            // Corrupt cache — remove and rerun.
          }
        }
        fs.unlinkSync(outPath);
      }

      const started = Date.now();
      let lastErr = null;
      let saved = false;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const raw = await invokeRunner({ prompt, runnerCmd, copilotBin, model, reasoningEffort, timeoutMs });
          const normalized = validateBatchPayload(raw, batch);
          fs.writeFileSync(outPath, JSON.stringify({ ...normalized, cache_meta: cacheMeta }, null, 2) + "\n");
          const invPass = normalized.results.filter((r) => checkInvariants(r).pass).length;
          completed += 1;
          console.error(
            `[${completed}/${batchFiles.length}] ${batch.batch_id} (${batch.issues.length} issue(s)) -> ${invPass}/${normalized.results.length} invariant pass (${((Date.now() - started) / 1000).toFixed(1)}s)`
          );
          saved = true;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) console.error(`  retrying ${batch.batch_id}: ${err.message}`);
        }
      }
      if (!saved) {
        completed += 1;
        console.error(`[${completed}/${batchFiles.length}] ${batch.batch_id} FAILED: ${lastErr.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, batchFiles.length) }, () => worker()));
  return writeBatchReport({ outDir, goldenPath: opts.golden || null, noGolden: Boolean(opts["no-golden"]) });
}

function regradeBatch(opts) {
  const outDir = path.resolve(opts["out-dir"] || DEFAULT_OUT_DIR);
  return writeBatchReport({ outDir, goldenPath: opts.golden || null, noGolden: Boolean(opts["no-golden"]) });
}

module.exports = {
  DEFAULT_FIXTURES_PATH,
  DEFAULT_GOLDEN_PATH,
  DEFAULT_OUT_DIR,
  buildCacheMeta,
  chunkIntoBatches,
  computeCutoffDate,
  filterAndSliceIssues,
  isReusableCache,
  loadBatchResults,
  loadFixtures,
  loadGoldenDecisions,
  parseConcurrency,
  parseIssueNumbers,
  parseTimeoutMs,
  regradeBatch,
  resolveRunnerCmd,
  runBatch,
  runFixtures,
  setGoldenDecision,
  toFreshIntakeIssue,
  truncateBody,
  validateFixtureSuite,
  validateGoldenDecisions
};
