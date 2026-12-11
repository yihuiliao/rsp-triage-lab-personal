#!/usr/bin/env node
"use strict";

const { DEFAULT_MODEL, DEFAULT_REASONING_EFFORT } = require("./lib/policy-runner.js");
const { DEFAULT_OUT_DIR, regradeBatch, runBatch, runFixtures, setGoldenDecision } = require("./lib/runner.js");
const {
  DEFAULT_PR_OUT_DIR,
  regradePrBatch,
  runPrBatch,
  runPrFixtures,
  setPrGoldenDecision
} = require("./lib/pr-eval.js");

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "-h") {
      opts.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const raw = arg.slice(2);
    const eqIdx = raw.indexOf("=");
    if (eqIdx !== -1) {
      const key = raw.slice(0, eqIdx);
      if (!key) throw new Error(`Unexpected argument: ${arg}`);
      opts[key] = raw.slice(eqIdx + 1);
      continue;
    }
    const key = raw;
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      opts[key] = true;
    } else {
      opts[key] = next;
      i += 1;
    }
  }
  return { command, opts };
}

function printUsage() {
  console.log(`Usage: node evals/run.js <command> [options]

Commands:
  fixtures       Run or validate the frozen issue edge-case suite (evals/cases/sheet-fixtures.json)
  batch          Run fresh-intake evaluation on real issues (defaults to evals/cases/golden-decisions.json)
  regrade        Re-score saved issue batch results against golden-decisions.json (0 AI calls)
  set-golden     Add, update, or remove an entry in evals/cases/golden-decisions.json
  pr-fixtures    Run or validate the frozen PR edge-case suite (evals/cases/pr-fixtures.json)
  pr-batch       Run fresh-intake evaluation on real PRs (defaults to evals/cases/pr-golden-decisions.json)
  pr-regrade     Re-score saved PR results against pr-golden-decisions.json (0 AI calls)
  set-pr-golden  Add, update, or remove an entry in evals/cases/pr-golden-decisions.json

Common options:
  --policy <path>          Policy file (default: issues.md or pull-requests.md + companion modules)
  --git-ref <ref>          Load policy from a git commit/ref (e.g. 54eb013f3b)
  --model <model>          Copilot model (default: ${DEFAULT_MODEL})
  --reasoning-effort <v>   Reasoning effort (default: ${DEFAULT_REASONING_EFFORT})
  --runner <cmd>           Custom CLI accepting prompt on stdin and printing JSON
  --copilot-bin <path>     Explicit Copilot CLI binary path
  --timeout-sec <n>        Per-call timeout in seconds (default: 180)

Fixtures / PR-fixtures options:
  --run                    Execute with tool-disabled Copilot CLI
  --runs <n>               Repeat each case N times (default: 1)
  --concurrency <n>        Parallel fixture evaluations (default: 1)
  --case <id>              Run a single fixture case ID
  --validate               Validate fixture JSON schema only (0 AI calls)
  --evaluate <file.json>   Grade saved JSON outputs offline (0 AI calls)
  --dump-prompts <dir>     Write prompts to disk without running the model
  --json                   Print machine-readable JSON output

Batch options:
  --out-dir <dir>          Snapshot, cached results, and reports (default: ${DEFAULT_OUT_DIR})
  --issue-numbers <list>   Comma/space-separated issue numbers (overrides golden default)
  --months <n> / --since-date <YYYY-MM-DD>  Fetch issues from a date window instead of golden list
  --limit <n>              Max issues for date-window fetch (default: 25; 0 = all up to 500)
  --batch-size <n>         Issues per prompt (default: 1 for golden/explicit, 5 for date window)
  --concurrency <n>        Parallel batches (default: 3)
  --force                  Refetch snapshot and ignore cached results
  --golden <path>          Custom golden-decisions.json path
  --no-golden              Disable golden grading
  --reveal-holdout         Include holdout mismatch details in report.md (regrade/batch)

Set-golden options:
  --issue <num>            Issue number (required)
  --split <dev|holdout>    Dataset split
  --readiness <a|b>        Allowed readiness value(s), pipe-separated
  --disposition <a|b>      Allowed recommended handling value(s), pipe-separated
  --issue-type <v>         Bug, Feature, neither, or skip
  --support-evidence <v>   established | confirmed unimplemented (in scope) | explicitly excluded | unresolved | null
  --add-labels <a,b>       Comma-separated expected labels (or empty string)
  --note <text>            Maintainer note
  --remove                 Delete the issue entry

PR batch / set-pr-golden options:
  --out-dir <dir>          PR snapshot, cached results, and reports (default: ${DEFAULT_PR_OUT_DIR})
  --pr-numbers <list>      Comma/space-separated PR numbers (overrides pr-golden-decisions.json)
  --concurrency <n>        Parallel PRs (default: 3)
  --force                  Refetch PR snapshot and ignore cached results
  --golden <path>          Custom pr-golden-decisions.json path
  --no-golden              Disable PR golden grading
  --reveal-holdout         Include holdout mismatch details in report.md (pr-regrade/pr-batch)
  --pr <num>               PR number for set-pr-golden
  --outcome <a|b>          Allowed PR outcome(s), pipe-separated (set-pr-golden)
  --gate <1|2|...>         Allowed PR gate(s) 1-7, pipe-separated (set-pr-golden)
`);
}

async function main(argv = process.argv.slice(2)) {
  const { command, opts } = parseArgs(argv);
  if (!command || command === "--help" || command === "-h" || opts.help) {
    printUsage();
    return;
  }
  if (command === "fixtures") {
    await runFixtures(opts);
  } else if (command === "batch") {
    await runBatch(opts);
  } else if (command === "regrade") {
    regradeBatch(opts);
  } else if (command === "set-golden") {
    setGoldenDecision(opts);
  } else if (command === "pr-fixtures") {
    await runPrFixtures(opts);
  } else if (command === "pr-batch") {
    await runPrBatch(opts);
  } else if (command === "pr-regrade") {
    regradePrBatch(opts);
  } else if (command === "set-pr-golden") {
    setPrGoldenDecision(opts);
  } else {
    throw new Error(`Unknown command: ${command}. Run with --help for usage.`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { main, parseArgs };
