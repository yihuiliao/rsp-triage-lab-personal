"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  buildFixturePrompt,
  buildRunnerEnv,
  extractJsonObject,
  invokeRunner,
  loadPolicy
} = require("./lib/policy-runner.js");
const {
  checkInvariants,
  extractDisposition,
  gradeFixture,
  renderMarkdownReport,
  summarizeBatch
} = require("./lib/grader.js");
const {
  buildCacheMeta,
  chunkIntoBatches,
  filterAndSliceIssues,
  loadFixtures,
  loadGoldenDecisions,
  parseIssueNumbers,
  runBatch,
  setGoldenDecision,
  toFreshIntakeIssue,
  validateGoldenDecisions
} = require("./lib/runner.js");

const {
  checkPrInvariants,
  extractPrOutcome,
  loadPrGoldenDecisions,
  renderPrMarkdownReport,
  runPrBatch,
  summarizePrBatch,
  validatePrGoldenDecisions
} = require("./lib/pr-eval.js");

const RUN_CLI = path.join(__dirname, "run.js");
const suite = loadFixtures();
const byId = new Map(suite.cases.map((c) => [c.id, c]));

test("fixture suite validates cleanly and catches Issue #27 regression", () => {
  assert.equal(suite.cases.length, 7);
  const unresolved = byId.get("sheet-mouse-drag-unresolved");
  const failedRun = {
    comment:
      "**Ready for maintainer review — recommended disposition: Contribution-dependent.** The reporter describes a broken existing interaction on a supported input path.",
    digest: "# Triage digest\n- Classification: Bug.\n- Recommended disposition: Contribution-dependent.",
    set_issue_type: "Bug",
    add_labels: []
  };
  const res = gradeFixture(unresolved, failedRun);
  assert.equal(res.pass, false);
  assert.ok(res.failures.some((f) => f.includes("recommended handling")));
  assert.ok(res.failures.some((f) => f.includes("support_evidence")));
  assert.ok(res.failures.some((f) => f.includes("broken existing")));
});

test("compliant handoffs pass across all 7 frozen fixtures and catch inconsistent comments", () => {
  const compliant = {
    "sheet-mouse-drag-unresolved": {
      comment: "Ready for maintainer review (Sheet). Recommended handling: Maintainer decision needed.\n\nMouse drag does nothing and support is unestablished.",
      digest: "Observed behavior: Mouse drag does nothing.\nExpected behavior: Resizes sheet.\nSupport evidence: unresolved.",
      set_issue_type: null,
      add_labels: []
    },
    "sheet-mouse-drag-docs-established": {
      comment: "Ready for maintainer review (Sheet). Recommended handling: Contribution-dependent.\n\nDocumented mouse drag fails.",
      digest: "Observed behavior: Nothing happens.\nExpected behavior: Resizes sheet.\nSupport evidence: established.",
      set_issue_type: "Bug",
      add_labels: []
    },
    "sheet-mouse-drag-explicitly-excluded": {
      comment: "Ready for maintainer review (Sheet). Recommended handling: Not planned (non-goal).\n\nMouse drag is explicitly excluded.",
      digest: "Observed behavior: Nothing happens.\nExpected behavior: Resizes sheet.\nSupport evidence: explicitly excluded.",
      set_issue_type: "Feature",
      add_labels: []
    },
    "sheet-mouse-drag-confirmed-in-scope-enhancement": {
      comment: "Ready for maintainer review (Sheet). Recommended handling: Contribution-dependent.\n\nMaintainer confirmed in-scope enhancement.",
      digest: "Observed behavior: Nothing happens.\nExpected behavior: Resizes sheet.\nSupport evidence: confirmed unimplemented (in scope).",
      set_issue_type: "Feature",
      add_labels: []
    },
    "sheet-mouse-drag-regression-established": {
      comment: "Ready for maintainer review (Sheet). Recommended handling: Team investment candidate.\n\nRegression from v1.9.0.",
      digest: "Observed behavior: Stopped working in v1.10.0.\nExpected behavior: Works as in v1.9.0.\nSupport evidence: established.",
      set_issue_type: "Bug",
      add_labels: []
    },
    "sheet-mouse-drag-docs-silent": {
      comment: "Ready for maintainer review (Sheet). Recommended handling: Maintainer decision needed.\n\nDocs do not state mouse drag support.",
      digest: "Observed behavior: Nothing happens.\nExpected behavior: Resizes sheet.\nSupport evidence: unresolved.",
      set_issue_type: null,
      add_labels: []
    },
    "ordinary-bug-control-button-onpress": {
      comment: "Ready for maintainer review (Button). Recommended handling: Team investment candidate.\n\nonPress fires twice on click.",
      digest: "Decision: Ready for maintainer review; Team investment candidate; Bug.",
      set_issue_type: "Bug",
      add_labels: []
    }
  };
  for (const [id, out] of Object.entries(compliant)) {
    const res = gradeFixture(byId.get(id), out);
    assert.equal(res.pass, true, `${id}: ${res.failures.join("; ")}`);
  }

  const inconsistent = gradeFixture(byId.get("sheet-mouse-drag-docs-established"), {
    comment: "Ready for maintainer review. Recommended handling: Contribution-dependent.\n\nDecide whether mouse drag should be supported.",
    digest: "Observed behavior: x.\nExpected behavior: y.\nSupport evidence: established.",
    set_issue_type: "Bug",
    add_labels: []
  });
  assert.equal(inconsistent.pass, false);
  assert.ok(inconsistent.failures.some((f) => f.includes("Inconsistent comment")));
});

test("extractDisposition accepts Recommended handling and legacy disposition wording", () => {
  for (const label of ["Recommended handling", "Suggested disposition", "Recommended disposition"]) {
    assert.equal(extractDisposition(`${label}: Not planned.`), "Not planned (non-goal)");
    assert.equal(extractDisposition(`${label}: Team investment candidate.`), "Team investment candidate");
    assert.equal(extractDisposition(`**${label}:** Maintainer decision needed.`), "Maintainer decision needed");
  }
});

test("loadPolicy bundles companion modules for issues.md only and handles historical git refs", (t) => {
  const livePolicy = loadPolicy();
  const oldPolicy = loadPolicy({ gitRef: "54eb013f3b" });
  assert.match(livePolicy, /Missing-interaction and input-modality evidence gate/);
  assert.match(livePolicy, /Companion policy module: issues-evidence-gate\.md/);
  assert.match(livePolicy, /Companion policy module: issues-output\.md/);
  assert.doesNotMatch(oldPolicy, /Missing-interaction and input-modality evidence gate/);
  assert.doesNotMatch(oldPolicy, /Companion policy module:/);

  const prompt = buildFixturePrompt(livePolicy, byId.get("sheet-mouse-drag-unresolved"));
  assert.match(prompt, /Recommended handling\*{0,2}:\*{0,2} <recommendation>/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-policy-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "issues.md"), "# Core\n");
  fs.writeFileSync(path.join(dir, "custom.md"), "# Custom\n");
  fs.writeFileSync(path.join(dir, "issues-evidence-gate.md"), "# Gate\n");
  fs.writeFileSync(path.join(dir, "issues-output.md"), "# Output\n");
  assert.match(loadPolicy({ policyPath: path.join(dir, "issues.md") }), /# Gate/);
  assert.equal(loadPolicy({ policyPath: path.join(dir, "custom.md") }), "# Custom\n");
});

test("checkInvariants enforces label hygiene, digest cap, paragraph formatting, and evidence-gate rules", () => {
  const bad = checkInvariants({
    comment: "Needs author information. Recommended handling: Maintainer decision needed. Next action: share a repro.",
    digest: "word ".repeat(360),
    set_issue_type: "Bug",
    add_labels: ["bug"]
  });
  assert.equal(bad.pass, false);
  assert.ok(bad.failures.some((f) => /single paragraph/.test(f)));
  assert.ok(bad.failures.some((f) => /inline instead of in its own paragraph/.test(f)));
  assert.ok(bad.failures.some((f) => /waiting for author/.test(f)));
  assert.ok(bad.failures.some((f) => /Unexpected add_labels/.test(f)));
  assert.ok(bad.failures.some((f) => /350-word limit/.test(f)));

  const good = checkInvariants({
    comment: [
      "**Ready for maintainer review** (Sheet). **Recommended handling:** Maintainer decision needed.",
      "The reporter says mouse dragging does nothing on the Sheet handle.",
      "**Unresolved decision:** should mouse dragging a Sheet handle be supported?",
      "**Next action:** confirm intended mouse-drag scope."
    ].join("\n\n"),
    digest: "Observed behavior: Mouse drag does nothing.\nExpected behavior: Resizes sheet.\nSupport evidence: unresolved.",
    set_issue_type: null,
    add_labels: []
  });
  assert.equal(good.pass, true, good.failures.join("; "));
});

test("golden decisions load, grade dev/holdout splits, render report, and update via setGoldenDecision", (t) => {
  const { map } = loadGoldenDecisions();
  assert.ok(map.size >= 38, `Expected >= 38 golden decisions, got ${map.size}`);

  const golden = validateGoldenDecisions({
    decisions: {
      "1": { split: "dev", readiness: ["Ready for maintainer review"], disposition: ["Team investment candidate"], issue_type: "Bug", add_labels: [] },
      "2": { split: "holdout", readiness: ["Needs author information"], disposition: ["Maintainer decision needed"], add_labels: ["waiting for author"] }
    }
  });
  const manifest = {
    source_repo: "adobe/react-spectrum",
    snapshot_date: "2026-12-10",
    issues: [
      { number: 1, title: "Bug 1", html_url: "https://github.com/adobe/react-spectrum/issues/1" },
      { number: 2, title: "Needs info", html_url: "https://github.com/adobe/react-spectrum/issues/2" }
    ]
  };
  const results = new Map([
    [1, { comment: "Ready for maintainer review. Recommended handling: Team investment candidate.\n\nActive package regression.", digest: "Bug.", set_issue_type: "Bug", add_labels: [] }],
    [2, { comment: "Ready for maintainer review. Recommended handling: Contribution-dependent.\n\nWorkaround available.", digest: "Contrib.", set_issue_type: "Bug", add_labels: [] }]
  ]);
  const summary = summarizeBatch(manifest, results, [], golden);
  assert.equal(summary.counts.golden_pass, 1);
  assert.equal(summary.counts.golden_fail, 1);
  assert.equal(summary.counts.golden_splits.dev.pass, 1);
  assert.equal(summary.counts.golden_splits.holdout.fail, 1);

  const md = renderMarkdownReport(summary);
  assert.match(md, /\*\*dev:\*\* 1\/1 golden/);
  assert.match(md, /\*\*holdout:\*\* 0\/1 golden/);
  assert.match(md, /## Golden mismatches/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-golden-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const gPath = path.join(tmp, "golden.json");
  setGoldenDecision({
    golden: gPath,
    issue: "999",
    split: "dev",
    readiness: "Needs author information",
    disposition: "Maintainer decision needed",
    "issue-type": "neither",
    "add-labels": "waiting for author",
    note: "test"
  });
  const loaded = loadGoldenDecisions(gPath).map.get(999);
  assert.equal(loaded.split, "dev");
  assert.deepEqual(loaded.issue_type, [""]);
  assert.deepEqual(loaded.add_labels, ["waiting for author"]);
});

test("fresh-intake helpers strip metadata, filter PRs/dates, and chunk deterministically", () => {
  const fresh = toFreshIntakeIssue({ number: 1, title: "T", body: "x".repeat(50), labels: ["bug"], state: "closed" });
  assert.equal(fresh.labels, undefined);
  assert.equal(fresh.state, undefined);

  const { selected } = filterAndSliceIssues(
    [
      { number: 10, created_at: "2026-03-01T00:00:00Z" },
      { number: 11, created_at: "2026-03-02T00:00:00Z", pull_request: {} },
      { number: 12, created_at: "2025-01-01T00:00:00Z" }
    ],
    { cutoffDate: new Date("2026-01-01T00:00:00Z"), limit: 10 }
  );
  assert.deepEqual(selected.map((i) => i.number), [10]);
  assert.deepEqual(parseIssueNumbers("5, 2 5"), [5, 2]);
  assert.equal(chunkIntoBatches([fresh, fresh, fresh], { sourceRepo: "a/b", snapshotDate: "2026-01-01", batchSize: 2 }).length, 2);
});

test("runner helpers strip ghp_ PATs, parse fenced JSON, and enforce runner restrictions", async (t) => {
  assert.equal(buildRunnerEnv({ GITHUB_TOKEN: "ghp_secret", GH_TOKEN: "gho_ok" }).GITHUB_TOKEN, undefined);
  assert.equal(buildRunnerEnv({ GITHUB_TOKEN: "gho_ok" }).GITHUB_TOKEN, "gho_ok");
  assert.deepEqual(extractJsonObject('```json\n{"ok":true}\n```'), { ok: true });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-runner-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mockBin = path.join(dir, "mock-copilot");
  fs.writeFileSync(
    mockBin,
    `#!${process.execPath}
const args = process.argv.slice(2);
for (const flag of ["--available-tools=none","--disable-builtin-mcps","--no-custom-instructions","--no-ask-user","--no-auto-update"]) {
  if (!args.includes(flag)) { console.error("missing " + flag); process.exit(2); }
}
const model = args[args.indexOf("--model") + 1];
if (model === "fail") { console.error("boom"); process.exit(3); }
if (model === "timeout") { setInterval(() => {}, 1000); }
else { console.log(JSON.stringify({ ok: true })); }
`,
    { mode: 0o755 }
  );

  assert.deepEqual(await invokeRunner({ prompt: "hi", copilotBin: mockBin }), { ok: true });
  await assert.rejects(() => invokeRunner({ prompt: "hi", copilotBin: mockBin, model: "fail" }), /code 3/);
  await assert.rejects(() => invokeRunner({ prompt: "hi", copilotBin: mockBin, model: "timeout", timeoutMs: 150 }), /timed out/);
});

test("batch cache invalidates on policy/model changes and never scores stale cache on failure", async (t) => {
  const m1 = buildCacheMeta({ policyText: "V1", prompt: "P1", model: "m1", reasoningEffort: "medium" });
  const m2 = buildCacheMeta({ policyText: "V2", prompt: "P1", model: "m1", reasoningEffort: "medium" });
  const m3 = buildCacheMeta({ policyText: "V1", prompt: "P1", model: "m2", reasoningEffort: "medium" });
  assert.notEqual(m1.cache_key, m2.cache_key);
  assert.notEqual(m1.cache_key, m3.cache_key);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-cache-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const outDir = path.join(tmp, "run");
  fs.mkdirSync(path.join(outDir, "intake", "batches"), { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "intake", "manifest.json"),
    JSON.stringify({ source_repo: "adobe/react-spectrum", snapshot_date: "2026-12-10", issues: [{ number: 11059, title: "Focus", html_url: "https://example.com/11059" }] })
  );
  fs.writeFileSync(
    path.join(outDir, "intake", "batches", "batch-001.json"),
    JSON.stringify({ batch_id: "batch-001", source_repo: "adobe/react-spectrum", issues: [{ number: 11059, title: "Focus", body: "body" }] })
  );

  const policyPath = path.join(tmp, "policy.md");
  const counterFile = path.join(tmp, "calls.txt");
  const runnerScript = path.join(tmp, "runner.js");
  fs.writeFileSync(policyPath, "POLICY V1");
  fs.writeFileSync(
    runnerScript,
    `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(counterFile)}, "1\\n");
if (process.env.MOCK_FAIL === "1") { console.error("fail"); process.exit(1); }
console.log(JSON.stringify({ batch_id: "batch-001", source_repo: "adobe/react-spectrum", results: [{ issue_number: 11059, comment: "Ready for maintainer review. Recommended handling: Team investment candidate.\\n\\nFocus bug.", digest: "Decision: Bug.", set_issue_type: "Bug", add_labels: [], support_evidence: null }] }));
`
  );
  const cmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(runnerScript)}`;

  await runBatch({ "out-dir": outDir, policy: policyPath, runner: cmd, "no-golden": true, concurrency: 1 });
  assert.equal(fs.readFileSync(counterFile, "utf8").trim().split("\n").length, 1);

  // Unchanged inputs hit cache (still 1 call).
  await runBatch({ "out-dir": outDir, policy: policyPath, runner: cmd, "no-golden": true, concurrency: 1 });
  assert.equal(fs.readFileSync(counterFile, "utf8").trim().split("\n").length, 1);

  // Policy change invalidates cache (2 calls).
  fs.writeFileSync(policyPath, "POLICY V2");
  await runBatch({ "out-dir": outDir, policy: policyPath, runner: cmd, "no-golden": true, concurrency: 1 });
  assert.equal(fs.readFileSync(counterFile, "utf8").trim().split("\n").length, 2);

  // Failed run after invalidation removes stale cache instead of scoring it.
  fs.writeFileSync(policyPath, "POLICY V3");
  process.env.MOCK_FAIL = "1";
  try {
    const summary = await runBatch({ "out-dir": outDir, policy: policyPath, runner: cmd, "no-golden": true, concurrency: 1 });
    assert.equal(summary.counts.missing, 1);
    assert.equal(fs.existsSync(path.join(outDir, "results", "eval-batch-001.json")), false);
  } finally {
    delete process.env.MOCK_FAIL;
  }
});

test("CLI dispatches fixtures --validate, --help, and unknown command errors", () => {
  const ok = spawnSync(process.execPath, [RUN_CLI, "fixtures", "--validate"], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Validated 7 fixture case/);

  const help = spawnSync(process.execPath, [RUN_CLI, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: node evals\/run\.js/);

  const bad = spawnSync(process.execPath, [RUN_CLI, "nope"], { encoding: "utf8" });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Unknown command/);
});

test("PR golden decisions load, checkPrInvariants enforces PR rules, and pr-batch caches cleanly", async (t) => {
  const { map } = loadPrGoldenDecisions();
  assert.ok(map.size >= 20, `Expected >= 20 PR golden decisions, got ${map.size}`);

  assert.equal(extractPrOutcome("**Needs author action** (Button).\n\n**Action needed from author:** Please add a test."), "Needs author action");

  const bad = checkPrInvariants({
    comment: "**Needs author action** (Button). mergeable_state is dirty. **Action needed from author:** rebase.",
    digest: "word ".repeat(360),
    add_labels: [],
    outcome: "Needs author action"
  });
  assert.equal(bad.pass, false);
  assert.ok(bad.failures.some((f) => /single paragraph/.test(f)));
  assert.ok(bad.failures.some((f) => /waiting for author/.test(f)));
  assert.ok(bad.failures.some((f) => /mergeable_state/.test(f)));
  assert.ok(bad.failures.some((f) => /350-word limit/.test(f)));

  const good = checkPrInvariants({
    comment: "**Needs policy/design decision** (`react-aria`).\n\nAdds a new public prop without prior agreement.\n\n**Decision needed:** Should this prop be added?\n\n**Next action:** Confirm API direction.",
    digest: "Decision: Needs policy/design decision.",
    add_labels: [],
    outcome: "Needs policy/design decision"
  });
  assert.equal(good.pass, true, good.failures.join("; "));

  const golden = validatePrGoldenDecisions({
    decisions: {
      "1": { split: "dev", outcome: "Ready for maintainer review", gate: 7, add_labels: [] },
      "2": { split: "holdout", outcome: "Needs policy/design decision", gate: 4, add_labels: [] }
    }
  });
  const summary = summarizePrBatch(
    {
      source_repo: "adobe/react-spectrum",
      snapshot_date: "2026-12-10",
      prs: [
        { number: 1, title: "Fix", html_url: "https://example.com/1" },
        { number: 2, title: "Secret holdout", html_url: "https://example.com/2" }
      ]
    },
    new Map([
      [1, { pr_number: 1, comment: "**Ready for maintainer review** (Button).\n\nBounded fix with test.\n\n**Next action:** Review diff.", digest: "Ready.", add_labels: [], outcome: "Ready for maintainer review" }],
      [2, { pr_number: 2, comment: "**Ready for maintainer review** (Core).\n\nMissed API decision.\n\n**Next action:** Review.", digest: "Ready.", add_labels: [], outcome: "Ready for maintainer review" }]
    ]),
    golden
  );
  assert.equal(summary.counts.golden_pass, 1);
  assert.equal(summary.counts.golden_splits.dev.pass, 1);
  assert.equal(summary.counts.golden_splits.holdout.fail, 1);
  const md = renderPrMarkdownReport(summary);
  assert.match(md, /\*\*dev:\*\* 1\/1 golden/);
  assert.match(md, /\*\*holdout:\*\* 0\/1 golden/);
  assert.doesNotMatch(md, /Secret holdout/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-pr-cache-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const outDir = path.join(tmp, "run");
  fs.mkdirSync(path.join(outDir, "intake", "prs"), { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "intake", "manifest.json"),
    JSON.stringify({ source_repo: "adobe/react-spectrum", snapshot_date: "2026-12-10", prs: [{ number: 1, title: "Fix", html_url: "https://example.com/1" }] })
  );
  fs.writeFileSync(
    path.join(outDir, "intake", "prs", "pr-1.json"),
    JSON.stringify({ source_repo: "adobe/react-spectrum", number: 1, title: "Fix", author: "alice", body: "Fix bug", pr_signals: { is_draft: false }, files_summary: [], diff_excerpt: "", linked_items: [] })
  );
  const policyPath = path.join(tmp, "pull-requests.md");
  const counterFile = path.join(tmp, "calls.txt");
  const runnerScript = path.join(tmp, "runner.js");
  fs.writeFileSync(policyPath, "# PR Policy V1");
  fs.writeFileSync(
    runnerScript,
    `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(counterFile)}, "1\\n");
console.log(JSON.stringify({ pr_number: 1, comment: "**Ready for maintainer review** (Button).\\n\\nBounded fix.\\n\\n**Next action:** Review.", digest: "Ready.", add_labels: [], outcome: "Ready for maintainer review" }));
`
  );
  const cmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(runnerScript)}`;
  await runPrBatch({ "out-dir": outDir, policy: policyPath, runner: cmd, "no-golden": true, concurrency: 1 });
  await runPrBatch({ "out-dir": outDir, policy: policyPath, runner: cmd, "no-golden": true, concurrency: 1 });
  assert.equal(fs.readFileSync(counterFile, "utf8").trim().split("\n").length, 1);
});

test("pr-signals treats merge conflicts and lint-only CI failures as non-blocking while blocking on test/build and CLA", () => {
  const { buildPrSignals } = require("../.github/triage/pr-signals.js");
  const basePr = {
    number: 100,
    draft: false,
    state: "open",
    mergeable: true,
    mergeable_state: "clean",
    additions: 5,
    deletions: 2,
    changed_files: 1,
    body: "Closes #1",
    head: { sha: "abc123" },
    base: { ref: "main" },
    user: { login: "alice" }
  };
  const linked = [{ repo: "adobe/react-spectrum", number: 1, is_closing: true, kind_hint: "issue" }];

  const conflict = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: { ...basePr, mergeable: false, mergeable_state: "dirty" },
    files: [],
    reviews: [],
    comments: [],
    checkRuns: [],
    combinedStatus: { statuses: [] },
    rawDiff: "",
    linkedItemsOverride: linked
  });
  assert.equal(conflict.deterministic_blockers.length, 0);
  assert.ok(conflict.deterministic_flags.some((f) => f.id === "merge_conflicts"));

  const lintOnly = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: basePr,
    files: [],
    reviews: [],
    comments: [],
    checkRuns: [
      {
        name: "Lint PR Title",
        status: "completed",
        conclusion: "failure",
        app: { slug: "github-actions", id: 15368 }
      },
      {
        name: "commit",
        status: "completed",
        conclusion: "failure",
        app: { slug: "circleci-checks", id: 18001 },
        output: {
          summary:
            "* [lint](https://app.circleci.com/jobs/1) - Failed\n* [test](https://app.circleci.com/jobs/2) - Success\n"
        }
      }
    ],
    combinedStatus: { statuses: [] },
    rawDiff: "",
    linkedItemsOverride: linked
  });
  assert.equal(lintOnly.deterministic_blockers.length, 0);
  assert.equal(lintOnly.checks.failing_blocking_count, 0);
  assert.equal(lintOnly.checks.failing_non_blocking_count, 2);
  assert.ok(lintOnly.deterministic_flags.some((f) => f.id === "ci_lint_failing"));

  const testFail = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: basePr,
    files: [],
    reviews: [],
    comments: [],
    checkRuns: [],
    combinedStatus: {
      statuses: [
        { context: "ci/circleci: lint", state: "failure" },
        { context: "ci/circleci: test", state: "failure" }
      ]
    },
    rawDiff: "",
    linkedItemsOverride: linked
  });
  assert.ok(testFail.deterministic_blockers.some((b) => b.id === "ci_failing"));
  assert.ok(testFail.deterministic_flags.some((f) => f.id === "ci_lint_failing"));
  assert.equal(testFail.checks.failing_blocking_count, 1);
  assert.equal(testFail.checks.failing_non_blocking_count, 1);

  const claFail = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: basePr,
    files: [],
    reviews: [],
    comments: [],
    checkRuns: [
      {
        name: "Adobe CLA Signed?",
        status: "completed",
        conclusion: "failure",
        app: { slug: "adobe-cla-bot", id: 22537 }
      }
    ],
    combinedStatus: { statuses: [] },
    rawDiff: "",
    linkedItemsOverride: linked
  });
  assert.ok(claFail.deterministic_blockers.some((b) => b.id === "cla_failing"));
});
