# Personal triage experiment

Manually triage one issue or PR in `yihuiliao/rsp-triage-lab-personal` as a
React Spectrum simulation. Each run posts one findings comment on that same
item and uploads the detailed report as an Actions artifact—except draft PRs,
which are skipped deterministically in `deterministic_precheck` without
starting the AI runner (no comment, no label changes, and no digest), and
non-draft PRs with an unsigned CLA, which are handled deterministically without
AI (`deterministic_precheck` applies `unsigned CLA`, posts a short template
comment asking the author to sign the CLA, and skips the AI run). When a
non-draft PR's CLA check is passing and `unsigned CLA` is still present,
`deterministic_precheck` removes `unsigned CLA` deterministically before AI
triage runs.
For issues with a known classification, it also sets the native issue type to
**Bug**, **Feature**, or **neither** (clears the existing type). Uncertain
classifications preserve the current type. When an issue's readiness is
**Needs author information** or an AI-triaged non-draft PR's outcome is **Needs
author action**, it also applies the allowlisted `waiting for author` label
(skipping if already present). Scheduling, backlog scans, persistent memory,
and general live labeling are not enabled.

## Policy

Issues follow [the core issue triage policy](.github/triage/issues.md), with
the conditional [missing-interaction evidence gate](.github/triage/issues-evidence-gate.md)
and [comment/digest formatting guide](.github/triage/issues-output.md).
PRs follow [the PR triage policy](.github/triage/pull-requests.md).
The explicit `item_number` selects the target; no age, label, or
team-author filters are applied, though draft PRs are skipped deterministically
without running the AI agent.
Related items may be read as evidence only.

Issue and PR reports and comments use short, plain English.
Exact technical identifiers and marked evidence quotations remain unchanged.
No formal writing standard or separate language conformance review is required.

[team-authors.json](.github/triage/team-authors.json) is a maintainer-managed
list retained for a future backlog rollout. It starts empty and does not
filter manual runs. Future entries need verified membership evidence:

```json
[
  {
    "login": "verified-team-login",
    "evidence": "Verified RSP team membership: https://github.com/..."
  }
]
```

Issue triage separates readiness, policy-backed recommended handling,
next action, and Bug/Feature classification. Using only evidence already read,
it recommends **team investment candidate**, **contribution-dependent** (noting
whether an in-scope implementation still needs accessibility, design, or
shared-core agreement before coding),
**not planned (non-goal)**, or **maintainer decision needed**. Active
investment candidates are `@react-spectrum/s2`, `react-aria-components`,
`react-aria` hooks, `react-stately`, `@internationalized/*`, and
`@react-spectrum/ai`; Spectrum V3 (`@adobe/react-spectrum`) is maintenance-only
(no new features or planned team implementation; bug-fix contributions may be
accepted). Environment support covers the last two OS versions, browsers
meeting Baseline Widely Available, and supported OS/browser/AT pairings.
Recommendations never close issues, promise contribution acceptance, or claim
team commitment, and missing evidence is treated as unknown rather than a
negative finding. For reports of a missing interaction or input modality, an
explicit evidence gate distinguishes observed behavior, expected behavior, and
support evidence (`established`, `confirmed unimplemented (in scope)`,
`explicitly excluded`, or `unresolved`) before prioritization, so general
environment support, a visible drag handle, or an official reproduction cannot
be treated as proof that a specific gesture is supported. It prioritizes the
reporter's actual request, attributes claims, and stops gathering evidence once
a useful handoff is possible. Otherwise it identifies one blocking gap; access
limits are not treated as missing author information. Upstream lookups default
to zero and may resolve only a blocking factual question that changes routing,
readiness, or a missing-interaction support boundary (such as package/layer
ownership or whether official docs establish or exclude a reported interaction),
never to investigate root causes, assess fix viability or risk, or validate
fixes.

Classification is independent: **Bug** for reported broken behavior, **Feature**
for new capabilities, **neither** for clearly different work, and **uncertain**
when the evidence cannot distinguish them. Known neither clears the existing
type, including Task; uncertain skips the update. Classification and routine
coverage details appear only in the digest's **Decision** and **Run notes**
sections, alongside **Evidence / blocking gaps**.

Lab issue comments are self-contained maintainer handoffs, not execution
reports. They include the readiness assessment, recommended handling and
policy reason (framed as a maintainer recommendation, never a commitment,
closure, or contribution promise), next action, and any unresolved decision
or decision-changing caveat. They omit metadata bookkeeping, routine inspection
disclaimers, and digest/artifact/Actions links. The generated Actions footer is
unchanged. Issue discussion is bounded to two pages of 30 comments, preferring
the first and last pages when a total is already known, and identifying omitted
coverage. Issues do not trigger label discovery.

PR triage pairs deterministic pre-checks in
[pr-signals.js](.github/triage/pr-signals.js) (invoked from
`deterministic_precheck` and `pre-agent-steps`, and reusable in a separate
GitHub Action) with policy-backed agent judgment in
[pull-requests.md](.github/triage/pull-requests.md). Draft PRs are skipped
deterministically in `deterministic_precheck` before the AI runner starts (no
signal fetches, comment publication, label changes, or digest upload; an
in-agent `noop` guard remains as a fallback). Non-draft PRs with a failing
required CLA check (`cla_status === "failing"`) are short-circuited
deterministically without AI in `deterministic_precheck` (applying `unsigned
CLA` if absent, posting a short template comment on each manual dispatch, and
skipping the AI run); when
`cla_status === "passing"` and `unsigned CLA` is still present,
`deterministic_precheck` removes `unsigned CLA` deterministically before AI
triage continues. For other non-draft PRs, deterministic
signals cover merge conflicts, failing, pending, and cancelled CI/CLA checks
(treating unconfigured lab checks as `not_configured`), unaddressed
`CHANGES_REQUESTED` reviews, accidental diff hygiene (file-mode flips and
lockfile edits without manifest changes when files are not truncated), diff
size, touched npm packages and non-package `touched_areas` (`perf`, `s2-docs`,
`scripts`, `rfcs`, `.github`), test/story/design/core path flags (covering both
legacy `@react-aria`/`@react-stately` and consolidated
`react-aria`/`react-stately` paths including `collections`), advisory package
`src/` API candidates, and parsed eligible linked references with issue-vs-PR
kind resolution. The agent evaluates remaining non-draft PRs in strict
precedence order—**clear policy non-goals** → **deterministic blockers** (with
at most one attributed Gate 4 heads-up sentence on any Gate 2 bounce) →
**unlinked PR readiness (issue-aligned problem/use-case/reproduction bar)** →
**unagreed policy/API/design/semantic trade-offs** (checking directly linked
issues or prior PRs in the lab repo or `adobe/react-spectrum` for prior
agreement, without treating maintainer silence alone as disagreement) →
**non-deterministic readiness blockers** (including author-reported unverified
tests) → **incomplete assessment** → **specialist escalation** → **ready for
review**—and outputs **Ready for review**, **Needs author action** (leading
directly with `**Action needed from author:**` and applying `waiting for
author`), **Needs policy/design decision**, **Needs specialist review**, or
**Assessment incomplete**. Comments omit routine passing-CI mentions, raw
signal tokens, and full 40-character SHAs (keeping full citations in the
digest). Non-blocking flags (missing manual browser/OS/AT matrix, pending
CI/CLA checks, missing visual proof/story, coherent large PR, suspected
root-cause mismatch) are surfaced for reviewers without bouncing the PR.

Agent reads of PR discussion, review-feedback, and diff listings are limited to
two pages each (separate from trusted `pre-agent-steps` signal collection in
`pr-signals.js`), and prior-agreement checks are bounded to at most two directly
linked items total—issues or prior PRs (at most two comment pages per linked
issue, or at most two pages each of discussion comments and review feedback per
linked PR).
It does not review every line, search duplicates, broadly discover related
items, or perform label discovery.
Upstream code reads default to zero and require a named question that could
change the outcome, routing, or next action. Only the source needed for that
question is inspected; routine source/test/doc inspection is not required.
The workflow can read `adobe/react-spectrum` through read-only GitHub tools.
Issue lookups cover only one source or documentation file; PR reads may also
include tests and issue templates. Issue source reads use the reported
upstream commit when given, otherwise `main`; unresolved reported refs stop
source investigation rather than silently switching versions.
PR source reads use a resolved `main` commit SHA.
Resolved SHAs are recorded with source citations in the report. Source and
tests are inspected, never executed; access failures and incomplete coverage
must be reported. No upstream writes or upstream issue/PR triage are enabled.
Any additional bot-eligible labels still need a maintainer-approved allowlist.

## Run

The existing Copilot inference credential (`COPILOT_GITHUB_TOKEN`) is still
required. The agent uses read-only GitHub tools. A deterministic pre-check job
(`deterministic_precheck`, no AI) holds `issues: write` only to skip draft PRs
before the AI runner starts, apply `unsigned CLA` and post the short
unsigned-CLA template comment on non-draft PRs whose CLA check is failing
(skipping the AI run), and remove a stale `unsigned CLA` label on non-draft PRs
whose CLA check is passing. Compiler-managed
publishing jobs receive issue/PR comment, allowlisted label (`waiting for
author`), and issue-type update permissions for this lab only.
The issue-type safe output allows only Bug, Feature, or clearing the type,
with at most one update on the selected item. The label safe output allows only
`waiting for author` (at most one addition on the selected issue when readiness
is **Needs author information**, or on the selected AI-triaged non-draft PR when
the outcome is **Needs author action**). Bug and Feature must already
be enabled in the repository's available issue types. Organization
Actions policy must permit those permissions. No upstream write credential
is required. React Spectrum is public, so the default GitHub tools can read
it without an additional upstream credential, subject to GitHub API policy
and rate limits. The repository allowlist contains only the lab and
`adobe/react-spectrum`; the agent's GitHub tool allowlist remains read-only.

The agent uses `gpt-5.6-luna` with explicit medium reasoning effort.
Automatic economy routing is disabled because it can select expensive reasoning effort.
The main-agent cap remains 50 AI credits; threat detection has a separate
25-credit cap. These are limits, not expected costs or a strict combined cap.

Optional issue lookups permit at most three upstream GitHub calls: SHA lookup,
at most one code search, and at most one source or documentation file read.
Optional PR code lookups also permit at most three upstream calls, including
the SHA lookup and at most one code search. Both issue and PR reports are
limited to 350 words, and comments aim for roughly 80-140 words (allowing
slightly more only for clarity or material caveats) using a compact,
self-contained handoff pattern without routine bookkeeping, passing-CI filler,
or digest/Actions links.
The agent must stop sooner when it has enough evidence and finalize at the
first 80% budget warning. Missing evidence must remain explicit; these
instructions do not establish completeness or deterministically enforce
per-repository call counts.

After changing workflow configuration or policy, compile locally:

```sh
gh aw compile triage-lab
```

Publish the source, policy, and regenerated lock file through your normal
Git workflow. Then select **Manual item triage** in this repository's
Actions tab and choose **Run workflow**. Enter `item_number`: an existing
issue or PR number in this lab repository. Invalid or inaccessible targets
fail in Actions logs without analyzing another item or posting elsewhere.

Alternatively, after publishing:

```sh
gh aw run triage-lab -F item_number=123
```

Download the digest artifact from the completed run. Its file is
`triage-item-NUMBER-YYYY-MM-DD.md`, dated in UTC. Artifacts are configured for
seven-day retention, subject to repository/organization retention settings.
Runtime digests are not committed to `triage_support` or any other branch.
The selected lab item also receives one concise, self-contained findings
comment; the generated Actions footer may still link to the run. Existing
comments are not edited or hidden.

The workflow may comment only on the selected lab item, set or clear the
native issue type only when that selected item is an issue, add or remove
`unsigned CLA` deterministically (without AI) on non-draft PRs based on the
required CLA check status, and
add only the allowlisted `waiting for author` label via safe outputs when issue
readiness is **Needs author information** or an AI-triaged non-draft PR's
outcome is **Needs author action**. It cannot
comment on related items or React Spectrum issues, remove `waiting for author`
or other labels, apply other labels, assign users, close issues,
create issues or PRs, or approve/merge PRs. Automatic GitHub issue creation
is disabled, including failure reports; inspect Actions logs for failures.
The report states incomplete assessment and access limitations rather than
claiming verification it could not perform.

Trusted setup creates the digest directory before the agent starts. The agent
writes an initial partial report only when an optional lookup is needed, then
updates it with evidence. Otherwise it writes the final report once.
If a budget or time/turn warning arrives first, it stops investigation and
creates the report if absent, or finishes the existing file, before publication.
The agent uploads the report using its literal absolute workspace path;
artifact staging stores it by basename to avoid dropping the hidden `.github`
directory. The workflow retains the exact path instructions.
An independent post-step attempts to upload existing reports
as `triage-draft-RUN_ID-RUN_ATTEMPT`, including after agent failure. Drafts are
unreviewed, can be incomplete, and are not the safety-checked published report.
The draft upload does not post a comment or bypass comment threat detection.
It uploads only matching digest Markdown files, includes the hidden `.github`
path, and retains them for seven days. No draft is uploaded if no report
exists. Runner loss or cancellation can still prevent an upload.

Steering warnings and early reports cannot guarantee publication if one model
response spends the remaining budget before a warning is delivered. Inspect
the run's usage and proxy diagnostics before treating HTTP 403 as a bad token.

## Regression evaluation

The local evaluation kit lives in [evals/](evals/), kept separate from the
live workflow under `.github/`:

```text
evals/
├── cases/                       # Answer keys (only folder maintainers edit)
│   ├── golden-decisions.json    # Real issues + maintainer-approved answers (dev / holdout)
│   └── sheet-fixtures.json      # 7 frozen edge-case tests for the evidence gate
├── lib/                         # Shared policy runner, grader, and batch engine
├── run.js                       # Single CLI entry point
└── evals.test.js                # Unit tests for the harness (0 AI calls)
```

Run the zero-credit checks first:

```sh
node --test evals/evals.test.js
node evals/run.js fixtures --validate
```

### Frozen edge-case fixtures

Run the 7 Sheet evidence-gate scenarios with the tool-disabled Copilot CLI (or
compare against an older git revision):

```sh
node evals/run.js fixtures --run
node evals/run.js fixtures --run --git-ref 54eb013f3b --runs 3
```

Use `fixtures --evaluate <file.json>` to score saved outputs without model
calls, or `fixtures --dump-prompts <dir>` to inspect prompts.

### Real-issue batch evaluation (no Actions credits)

By default, `batch` runs all issues in
[evals/cases/golden-decisions.json](evals/cases/golden-decisions.json) as fresh
intake (0 comments, no labels/type) using your local Copilot CLI (`gpt-5.6-luna`,
`effort=medium`, `--available-tools=none --disable-builtin-mcps`). Completed
batches are cached by SHA-256 of the policy, prompt, and runner config under
`--out-dir` (default `/tmp/rsp-issue-eval`), writing `report/report.md` and
`report/results.json`.

```sh
# Evaluate the full golden suite (resumable)
node evals/run.js batch --concurrency 4 --out-dir /tmp/rsp-eval-golden

# Spot-check specific issues or sweep recent months
node evals/run.js batch --issue-numbers "11100,11102" --out-dir /tmp/rsp-eval-spot
node evals/run.js batch --months 6 --limit 25 --batch-size 5 --out-dir /tmp/rsp-eval-6m

# Compare against an older policy revision
node evals/run.js batch --git-ref 54eb013f3b --out-dir /tmp/rsp-eval-before

# Re-grade saved results after editing golden-decisions.json (0 AI calls)
node evals/run.js regrade --out-dir /tmp/rsp-eval-golden
```

Add or update a golden entry directly in `evals/cases/golden-decisions.json` or
with the validated helper:

```sh
node evals/run.js set-golden \
  --issue 11059 \
  --split dev \
  --readiness "Ready for maintainer review" \
  --disposition "Team investment candidate" \
  --issue-type Bug \
  --note "Focus should start on the selected item"
```

Pass `--model <model>`, `--copilot-bin <path>`, or `--runner "<cmd>"` to switch
models or CLIs (custom `--runner` commands are trusted operator code and must
enforce their own tool/network restrictions). Run `node evals/run.js --help`
for all options.

