"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const {
  buildFixturePrompt,
  buildRunnerEnv,
  extractJsonObject,
  findCopilotBinary,
  invokeRunner,
  loadPolicy,
  parseRunnerCommand,
  validateGitRef
} = require("./lib/policy-runner.js");
const {
  checkInvariants,
  extractDisposition,
  gradeFixture,
  renderMarkdownReport,
  summarizeBatch
} = require("./lib/grader.js");
const {
  DEFAULT_OUT_DIR,
  buildCacheMeta,
  chunkIntoBatches,
  filterAndSliceIssues,
  loadFixtures,
  loadGoldenDecisions,
  parseConcurrency,
  parseIssueNumbers,
  parseTimeoutMs,
  resolveRunnerCmd,
  runBatch,
  runFixtures,
  setGoldenDecision,
  toFreshIntakeIssue,
  validateFixtureSuite,
  validateGoldenDecisions
} = require("./lib/runner.js");

const {
  DEFAULT_PR_OUT_DIR,
  checkPrInvariants,
  extractPrOutcome,
  fetchCommitChecks,
  fetchPrePrLinkedItems,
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

test("pr-signals validates repo/prNumber, strips comments linearly, parses spaced diff paths, and reminds on unsigned CLA", () => {
  const {
    UNSIGNED_CLA_COMMENT,
    buildPrSignals,
    checkPrClaStatus,
    collectPrSignals,
    parseDiffGitPath,
    planDeterministicPrPrecheck,
    stripHtmlCommentsAndCode,
    validatePrNumber,
    validateRepoSlug
  } = require("../.github/triage/pr-signals.js");

  assert.equal(validateRepoSlug("adobe/react-spectrum"), "adobe/react-spectrum");
  assert.equal(validatePrNumber("42"), 42);
  for (const badRepo of ["../etc", "owner/..", "./repo", "owner/repo?x=1", "-owner/repo", "owner/repo/extra", ""]) {
    assert.throws(() => validateRepoSlug(badRepo), /Invalid repository/);
    assert.throws(() => collectPrSignals({ repo: badRepo, prNumber: 1 }), /Invalid repository/);
    assert.throws(() => checkPrClaStatus({ repo: badRepo, prNumber: 1 }), /Invalid repository/);
  }
  for (const badNum of [0, -5, "1abc", "NaN", 1.5]) {
    assert.throws(() => validatePrNumber(badNum), /Invalid pull request number/);
  }

  // Linear-time HTML comment / code stripping
  assert.equal(
    stripHtmlCommentsAndCode("Keep <!-- Fixes #1 --> `Fixes #2` ```\nFixes #3\n``` Fixes #4")
      .replace(/\s+/g, " ")
      .trim(),
    "Keep Fixes #4"
  );
  const start = Date.now();
  const unclosed = "<!-- ".repeat(20000);
  assert.equal(stripHtmlCommentsAndCode(unclosed), unclosed);
  assert.equal(stripHtmlCommentsAndCode(`${unclosed}-->`).trim(), "");
  assert.ok(Date.now() - start < 250, "stripHtmlCommentsAndCode should scale linearly");

  // Space- and quote-safe diff path parsing + mode flip / API detection
  assert.equal(
    parseDiffGitPath("diff --git a/packages/my dir/src/index.ts b/packages/my dir/src/index.ts"),
    "packages/my dir/src/index.ts"
  );
  assert.equal(
    parseDiffGitPath('diff --git "a/packages/a b/file.ts" "b/packages/a b/file.ts"'),
    "packages/a b/file.ts"
  );
  assert.equal(
    parseDiffGitPath('diff --git "a/packages/foo/src/caf\\303\\251.ts" "b/packages/foo/src/caf\\303\\251.ts"'),
    "packages/foo/src/café.ts"
  );
  const spacedDiff = [
    "diff --git a/packages/my pkg/src/index.ts b/packages/my pkg/src/index.ts",
    "old mode 100644",
    "new mode 100755",
    "--- a/packages/my pkg/src/index.ts",
    "+++ b/packages/my pkg/src/index.ts",
    "@@ -1 +1,2 @@",
    " export interface ExistingProps {}",
    "+export interface NewSpacedProps { foo: string; }"
  ].join("\n");
  const spacedSignals = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: { number: 77, title: "Spaced path", body: "Fixes #10", user: { login: "contrib" }, draft: false },
    files: [{ filename: "packages/my pkg/src/index.ts", status: "modified", additions: 1, deletions: 0 }],
    reviews: [],
    comments: [],
    checkRuns: [],
    combinedStatus: { statuses: [] },
    rawDiff: spacedDiff,
    linkedItemsOverride: [{ repo: "adobe/react-spectrum", number: 10, is_closing: true, kind_hint: "issue" }]
  });
  assert.deepEqual(spacedSignals.hygiene.file_mode_flips, [
    { file: "packages/my_pkg/src/index.ts", old_mode: "100644", new_mode: "100755" }
  ]);
  assert.equal(spacedSignals.surfaces.api_candidate_status, "detected");
  assert.ok(
    spacedSignals.surfaces.api_candidate_files.includes("packages/my_pkg/src/index.ts")
  );

  // Unsigned CLA should still post reminder even when unsigned CLA label is already present
  const claPlan = planDeterministicPrPrecheck({
    isDraft: false,
    claStatus: "failing",
    existingLabels: ["unsigned CLA"]
  });
  assert.equal(claPlan.skip_agent, true);
  assert.deepEqual(claPlan.add_labels, []);
  assert.equal(claPlan.post_comment, UNSIGNED_CLA_COMMENT);
});

test("eval harness security guards: repo-local cache, git-ref, runner argv parsing, fixture id, and concurrency", async () => {
  const repoRoot = path.resolve(__dirname, "..");
  assert.equal(DEFAULT_OUT_DIR, path.join(repoRoot, ".eval-cache", "issues"));
  assert.equal(DEFAULT_PR_OUT_DIR, path.join(repoRoot, ".eval-cache", "prs"));

  assert.equal(validateGitRef("HEAD~1"), "HEAD~1");
  for (const badRef of ["--format=raw", "HEAD:path", "main branch", "", "HEAD~1..HEAD", "^HEAD", "HEAD@{0}"]) {
    assert.throws(() => validateGitRef(badRef), /Invalid --git-ref/);
    assert.throws(() => loadPolicy({ gitRef: badRef }), /Invalid --git-ref/);
  }
  assert.throws(() => loadPolicy({ policyPath: repoRoot, gitRef: "HEAD" }), /file inside the repository/);
  assert.throws(() => loadPolicy({ policyPath: path.join(repoRoot, ".github", "triage"), gitRef: "HEAD" }), /Expected a file blob/);
  assert.throws(() => loadPolicy({ policyPath: path.join(repoRoot, "..", "outside.md"), gitRef: "HEAD" }), /file inside the repository/);
  await assert.rejects(() => runFixtures({ "git-ref": "", validate: false }), /Invalid --git-ref/);

  assert.deepEqual(parseRunnerCommand(`"/path/with spaces/node" '/tmp/my runner.js' --flag`), {
    command: "/path/with spaces/node",
    args: ["/tmp/my runner.js", "--flag"]
  });
  for (const badCmd of [
    "node a.js; echo pwned",
    "node a.js && id",
    "node a.js | cat",
    "node `id`",
    'node "unterminated',
    '""',
    "''",
    '"" --flag',
    'node "foo\0bar"',
    "node 'foo\nbar'",
    "node foo\\\nbar",
    "node foo\\\0bar"
  ]) {
    assert.throws(() => parseRunnerCommand(badCmd), /Invalid --runner command/);
  }
  await assert.rejects(() => invokeRunner({ prompt: "hi", runnerCmd: "node x.js; echo nope" }), /Invalid --runner command/);
  await assert.rejects(() => invokeRunner({ prompt: "hi", runnerCmd: "" }), /Invalid --runner command/);
  assert.throws(() => resolveRunnerCmd(""), /Invalid --runner command/);
  assert.throws(() => resolveRunnerCmd(true), /Invalid --runner command/);

  assert.throws(() => findCopilotBinary(""), /Invalid --copilot-bin/);
  assert.throws(() => findCopilotBinary("   "), /Invalid --copilot-bin/);
  assert.throws(() => findCopilotBinary(true), /Invalid --copilot-bin/);
  assert.throws(() => findCopilotBinary("/tmp/definitely-missing-copilot-bin-xyz"), /not found/);
  assert.throws(() => findCopilotBinary(os.tmpdir()), /not found/);

  // Upfront --runner / --copilot-bin validation must not delete existing cached batch results
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-runner-failfast-"));
  try {
    fs.mkdirSync(path.join(tmpCache, "intake", "batches"), { recursive: true });
    fs.mkdirSync(path.join(tmpCache, "results"), { recursive: true });
    fs.writeFileSync(path.join(tmpCache, "intake", "manifest.json"), JSON.stringify({ issues: [] }));
    fs.writeFileSync(path.join(tmpCache, "intake", "batches", "batch-001.json"), JSON.stringify({ batch_id: "batch-001", issues: [] }));
    const cachedFile = path.join(tmpCache, "results", "eval-batch-001.json");
    fs.writeFileSync(cachedFile, '{"keep":true}\n');
    await assert.rejects(
      () => runBatch({ "out-dir": tmpCache, runner: "node bad.js; id" }),
      /Invalid --runner command/
    );
    assert.ok(fs.existsSync(cachedFile), "existing cached result must survive invalid --runner");

    const prOut = path.join(tmpCache, "prs");
    fs.mkdirSync(path.join(prOut, "intake", "prs"), { recursive: true });
    fs.mkdirSync(path.join(prOut, "results"), { recursive: true });
    fs.writeFileSync(path.join(prOut, "intake", "manifest.json"), JSON.stringify({ prs: [{ number: 1 }] }));
    fs.writeFileSync(path.join(prOut, "intake", "prs", "pr-1.json"), JSON.stringify({ pr_number: 1, signals: {} }));
    const cachedPrFile = path.join(prOut, "results", "eval-pr-1.json");
    fs.writeFileSync(cachedPrFile, '{"keep":true}\n');
    await assert.rejects(
      () => runPrBatch({ "out-dir": prOut, "no-golden": true, "copilot-bin": true }),
      /Invalid --copilot-bin/
    );
    await assert.rejects(
      () => runPrBatch({ "out-dir": prOut, "no-golden": true, "copilot-bin": path.join(tmpCache, "missing-copilot") }),
      /not found/
    );
    assert.ok(fs.existsSync(cachedPrFile), "existing cached PR result must survive invalid --copilot-bin");
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }

  const badSuite = {
    suite: "test",
    cases: [
      {
        id: "../escape",
        issue: { number: 1, title: "t", body: "b" },
        expect: { readiness: "Ready for maintainer review" }
      }
    ]
  };
  assert.ok(validateFixtureSuite(badSuite).some((e) => /invalid id/.test(e)));

  assert.equal(parseConcurrency("4"), 4);
  for (const bad of ["0", "-1", "abc", "1.5", "11", true, ""]) {
    assert.throws(() => parseConcurrency(bad), /Invalid --concurrency/);
  }
  assert.equal(parseTimeoutMs("30"), 30000);
  for (const bad of ["0", "-5", "abc", true, ""]) {
    assert.throws(() => parseTimeoutMs(bad), /Invalid --timeout-sec/);
  }

  // Detached runner children must be terminated when parent receives SIGINT (no orphans)
  if (process.platform !== "win32") {
    const tmpSig = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-sigint-test-"));
    let parent = null;
    let childPid = null;
    let childAlive = false;
    try {
      const pidFile = path.join(tmpSig, "child.pid");
      const tmpPidFile = path.join(tmpSig, "child.pid.tmp");
      const childScript = path.join(tmpSig, "sleep-runner.js");
      fs.writeFileSync(
        childScript,
        `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(tmpPidFile)}, String(process.pid)); fs.renameSync(${JSON.stringify(tmpPidFile)}, ${JSON.stringify(pidFile)}); setTimeout(() => {}, 30000);\n`
      );
      const policyRunnerPath = path.join(__dirname, "lib", "policy-runner.js");
      parent = spawn(
        process.execPath,
        [
          "-e",
          `const { invokeRunner } = require(${JSON.stringify(policyRunnerPath)}); invokeRunner({ prompt: "x", runnerCmd: ${JSON.stringify(`${JSON.stringify(process.execPath)} ${JSON.stringify(childScript)}`)}, timeoutMs: 30000 }).catch(() => {});`
        ],
        { stdio: "ignore" }
      );
      const deadline = Date.now() + 5000;
      while (!fs.existsSync(pidFile) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(fs.existsSync(pidFile), "child runner should have started");
      const rawPid = fs.readFileSync(pidFile, "utf8").trim();
      assert.match(rawPid, /^\d+$/, "pidfile must contain a positive integer");
      childPid = Number(rawPid);
      assert.ok(Number.isSafeInteger(childPid) && childPid > 0, "childPid must be a positive integer");
      childAlive = true;

      parent.kill("SIGINT");
      await new Promise((r) => parent.once("close", r));
      const exitDeadline = Date.now() + 3000;
      while (Date.now() < exitDeadline) {
        try {
          process.kill(childPid, 0);
          await new Promise((r) => setTimeout(r, 25));
        } catch {
          childAlive = false;
          break;
        }
      }
      assert.equal(childAlive, false, "detached runner child should exit on parent SIGINT");
    } finally {
      if (parent && parent.exitCode === null && parent.signalCode === null) {
        try {
          parent.kill("SIGKILL");
        } catch {}
      }
      if (childAlive && Number.isSafeInteger(childPid) && childPid > 0) {
        try {
          process.kill(childPid, "SIGKILL");
        } catch {}
      }
      fs.rmSync(tmpSig, { recursive: true, force: true });
    }
  }
});

test("grader flags unresolved 'valid bug' and 'supported interaction', and pr-eval fixes kind_hint, checks pagination, and missing golden counts", () => {
  const { buildPrSignals } = require("../.github/triage/pr-signals.js");

  const unresolvedLeak = checkInvariants({
    comment:
      "**Ready for maintainer review — recommended handling: Contribution-dependent.** This looks like a valid bug on a supported interaction.",
    digest:
      "# Triage digest\n- Observed behavior: click fails.\n- Expected behavior: click works.\n- Support evidence: unresolved\n- Recommended handling: Contribution-dependent.",
    set_issue_type: null,
    add_labels: [],
    support_evidence: "unresolved"
  });
  assert.equal(unresolvedLeak.pass, false);
  assert.ok(unresolvedLeak.failures.some((f) => f.includes("valid bug")));
  assert.ok(unresolvedLeak.failures.some((f) => f.includes("supported interaction")));

  // fetchPrePrLinkedItems sets kind_hint so buildPrSignals recognizes linked_issue
  const mockApi = (endpoint) => {
    if (endpoint === "repos/adobe/react-spectrum/issues/42") {
      return { title: "Bug report", body: "details", user: { login: "alice" }, labels: [{ name: "bug" }] };
    }
    if (endpoint.startsWith("repos/adobe/react-spectrum/issues/42/comments")) {
      return [];
    }
    throw new Error(`unexpected endpoint: ${endpoint}`);
  };
  const { resolvedLinked } = fetchPrePrLinkedItems(
    "Fixes #42",
    "adobe/react-spectrum",
    99,
    "2026-04-01T00:00:00Z",
    mockApi
  );
  assert.equal(resolvedLinked[0].kind_hint, "issue");
  const signals = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: { number: 99, title: "Fix #42", body: "Fixes #42", user: { login: "bob" }, draft: false },
    files: [],
    reviews: [],
    comments: [],
    checkRuns: [],
    combinedStatus: { statuses: [] },
    rawDiff: "",
    linkedItemsOverride: resolvedLinked
  });
  assert.equal(signals.linked_issue_status, "confirmed_issue");
  assert.throws(
    () => fetchPrePrLinkedItems("Fixes #42", "bad/repo?x=1", 99, "2026-04-01T00:00:00Z", mockApi),
    /Invalid repository/
  );

  // fetchPrePrLinkedItems preserves kind_hint: "pull_request" for /pull/ URLs on API failure
  const { resolvedLinked: prOnlyLinked } = fetchPrePrLinkedItems(
    "Related to https://github.com/adobe/react-spectrum/pull/1234",
    "adobe/react-spectrum",
    99,
    "2026-04-01T00:00:00Z",
    () => {
      throw new Error("transient failure");
    }
  );
  assert.equal(prOnlyLinked[0].kind_hint, "pull_request");
  const prOnlySignals = buildPrSignals({
    repo: "adobe/react-spectrum",
    pr: {
      number: 99,
      title: "Follow-up",
      body: "Related to https://github.com/adobe/react-spectrum/pull/1234",
      user: { login: "bob" },
      draft: false
    },
    files: [],
    reviews: [],
    comments: [],
    checkRuns: [],
    combinedStatus: { statuses: [] },
    rawDiff: "",
    linkedItemsOverride: prOnlyLinked
  });
  assert.equal(prOnlySignals.linked_issue_status, "pr_only");

  // fetchCommitChecks paginates check-runs & status and reports combinedStatus truncation
  const checkApi = (endpoint) => {
    if (endpoint.includes("/check-runs?") && endpoint.includes("&page=1")) {
      return { total_count: 102, check_runs: Array.from({ length: 100 }, (_, i) => ({ name: `cr-${i}` })) };
    }
    if (endpoint.includes("/check-runs?") && endpoint.includes("&page=2")) {
      return { total_count: 102, check_runs: [{ name: "cr-100" }, { name: "cr-101" }] };
    }
    if (endpoint.includes("/status?")) {
      return {
        state: "success",
        total_count: 350,
        statuses: Array.from({ length: 100 }, (_, i) => ({ context: `st-${i}`, state: "success" }))
      };
    }
    throw new Error(`unexpected endpoint: ${endpoint}`);
  };
  const checks = fetchCommitChecks("adobe/react-spectrum", "abc123", checkApi);
  assert.equal(checks.checkRuns.length, 102);
  assert.equal(checks.combinedStatus.statuses.length, 300);
  assert.equal(checks.checksTruncated, true);

  // summarizePrBatch counts missing golden PRs in golden_total, golden_fail, and split totals
  const manifest = {
    source_repo: "adobe/react-spectrum",
    snapshot_date: "2026-04-01",
    prs: [{ number: 500, title: "Missing PR", html_url: "https://github.com/adobe/react-spectrum/pull/500" }]
  };
  const goldenMap = new Map([
    [500, { split: "holdout", outcome: ["Needs author action"], gate: [2], add_labels: null, note: "" }]
  ]);
  const summary = summarizePrBatch(manifest, new Map(), goldenMap);
  assert.equal(summary.counts.missing, 1);
  assert.equal(summary.counts.golden_total, 1);
  assert.equal(summary.counts.golden_fail, 1);
  assert.equal(summary.counts.golden_splits.holdout.total, 1);
  assert.equal(summary.counts.golden_splits.holdout.fail, 1);
});
