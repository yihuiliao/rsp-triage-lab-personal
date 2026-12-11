# Personal triage lab

A sandbox for testing AI-assisted triage on one React Spectrum issue or PR at a
time. Nothing runs on a schedule, nothing touches `adobe/react-spectrum`, and
every run is triggered manually on a single `item_number` in this repo.

## What happens when you run it

- **Issues:** Posts one short maintainer handoff comment, uploads a full report
  artifact (kept 7 days), sets or clears the native **Bug** / **Feature** issue
  type when clear, and adds `waiting for author` if blocking info is missing.
- **Draft PRs:** Skipped automatically before the AI starts (no comment, no
  label changes, 0 AI credits).
- **PRs without a signed CLA:** Handled automatically without AI — adds
  `unsigned CLA` and posts a short reminder. If the CLA check passes later, the
  label is removed before AI triage runs.
- **Other PRs:** Runs automated pre-checks first (conflicts, CI/CLA status,
  reviews, diff hygiene), then posts one review-readiness comment, uploads the
  report artifact, and adds `waiting for author` if author action is needed.

**Guardrails:** The bot never closes issues, merges or approves PRs, edits
existing comments, applies labels outside `waiting for author` / `unsigned CLA`,
or writes to `adobe/react-spectrum` (read-only lookups only, capped at 3 calls).

## How to run it

**Setup:** Set the `COPILOT_GITHUB_TOKEN` secret and make sure **Bug** and
**Feature** issue types are enabled in repo settings.

1. After editing any workflow or policy file, recompile and push:
   ```sh
   gh aw compile triage-lab
   ```
2. Trigger a run in **Actions → Manual item triage → Run workflow** with an
   `item_number`, or from the CLI:
   ```sh
   gh aw run triage-lab -F item_number=123
   ```
3. Check the comment posted on the item and download the full report artifact
   (`triage-item-NUMBER-YYYY-MM-DD.md`).

Runs use `gpt-5.6-luna` at medium reasoning effort (50-credit cap for triage,
25-credit cap for threat detection).

## Where things live

| Path | What it is |
| --- | --- |
| [`.github/triage/issues.md`](.github/triage/issues.md) | Core issue triage rules |
| [`.github/triage/issues-evidence-gate.md`](.github/triage/issues-evidence-gate.md) | Extra check for "missing interaction" claims |
| [`.github/triage/issues-output.md`](.github/triage/issues-output.md) | Issue comment and report formatting rules |
| [`.github/triage/pull-requests.md`](.github/triage/pull-requests.md) | Core PR triage rules (paired with [`pr-signals.js`](.github/triage/pr-signals.js) and [`lib/`](.github/triage/lib/)) |
| [`.github/triage/pull-requests-output.md`](.github/triage/pull-requests-output.md) | PR comment and report formatting rules |
| [`.github/triage/workflow-steps.js`](.github/triage/workflow-steps.js) | Deterministic workflow precheck & prepare steps called by `triage-lab.md` |
| [`.github/triage/team-authors.json`](.github/triage/team-authors.json) | Placeholder list of verified team authors (not used on manual runs) |
| [`.github/workflows/triage-lab.md`](.github/workflows/triage-lab.md) | Workflow source (compiles into `triage-lab.lock.yml`) |
| [`evals/`](evals/) | Local testing kit (not used by the live GitHub bot) |

## Testing policy changes locally

Before pushing changes to the issue or PR triage policy, you can test them
locally against saved answer keys using your local Copilot CLI (no GitHub
Actions runs needed):

```text
evals/
├── cases/                        # Answer keys (only folder you edit)
│   ├── golden-decisions.json     # Real issues + maintainer answers (dev & holdout)
│   ├── pr-golden-decisions.json  # Real PRs + maintainer answers (dev & holdout)
│   ├── sheet-fixtures.json       # 7 frozen issue edge-case tests
│   └── pr-fixtures.json          # 7 frozen PR edge-case tests (Gates 1-7)
├── lib/                          # Runner, grader, shared helpers, and caching machinery
├── run.js                        # Command you run
└── evals.test.js                 # Unit tests for signals, workflow steps, and evals (0 AI credits)
```

### Common commands

```sh
# 1. Quick sanity check (0 AI credits)
node --test evals/evals.test.js
node evals/run.js fixtures --validate
node evals/run.js pr-fixtures --validate

# 2. Run the frozen issue or PR edge-case tests
node evals/run.js fixtures --run --concurrency 4
node evals/run.js pr-fixtures --run --concurrency 4

# 3. Grade issues or PRs against your answer keys (cached in .eval-cache/ by policy + prompt)
node evals/run.js batch --concurrency 4
node evals/run.js pr-batch --concurrency 4

# 4. Re-score saved results after editing answer keys (0 AI credits)
node evals/run.js regrade
node evals/run.js pr-regrade
```

Completed batches are cached in `.eval-cache/` (or `--out-dir`), so re-running
skips unchanged items and writes `report/report.md` and `report/results.json`.
Holdout mismatch details are sealed in `report.md` by default; pass
`--reveal-holdout` to inspect them explicitly.

To add or update an answer key, edit
[`evals/cases/golden-decisions.json`](evals/cases/golden-decisions.json) or
[`evals/cases/pr-golden-decisions.json`](evals/cases/pr-golden-decisions.json)
directly or run `set-golden` / `set-pr-golden`:

```sh
node evals/run.js set-golden \
  --issue 11059 --split dev \
  --readiness "Ready for maintainer review" \
  --disposition "Team investment candidate" \
  --issue-type Bug \
  --note "Focus should start on the selected item"

node evals/run.js set-pr-golden \
  --pr 10946 --split dev \
  --outcome "Ready for maintainer review" \
  --gate 7 \
  --add-labels "" \
  --note "Bounded bug fix with regression tests"
```

Run `node evals/run.js --help` for extra options like `--git-ref`,
`--issue-numbers`, and `--model`.

