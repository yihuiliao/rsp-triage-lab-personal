# Personal triage experiment

Manually triage one issue or PR in `yihuiliao/rsp-triage-lab-personal` as a
React Spectrum simulation. Each run posts one findings comment on that same
item and uploads the detailed report as an Actions artifact.
For issues with a known classification, it also sets the native issue type to
**Bug**, **Feature**, or **neither** (clears the existing type). Uncertain
classifications preserve the current type. When an issue's readiness is
**Needs author information**, it also applies the allowlisted
`waiting for author` label (skipping if already present). PRs remain
comment-only. Scheduling, backlog scans, persistent memory, and general live
labeling are not enabled.

## Policy

Issues follow [the issue triage policy](.github/triage/issues.md).
PRs follow [the PR triage policy](.github/triage/pull-requests.md).
The explicit `item_number` selects the target; no age, label, state, or
team-author filters are applied. Related items may be read as evidence only.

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

Issue triage separates readiness, policy-backed disposition recommendation,
next action, and Bug/Feature classification. Using only evidence already read,
it recommends **team investment candidate**, **contribution-dependent** (noting
whether a PR fits policy constraints or needs API/design agreement first),
**not planned (non-goal)**, or **maintainer decision needed**. Active
investment candidates are `@react-spectrum/s2`, `react-aria-components`,
`react-aria` hooks, `react-stately`, `@internationalized/*`, and
`@react-spectrum/ai`; Spectrum V3 (`@adobe/react-spectrum`) is maintenance-only
(no new features or planned team implementation; bug-fix contributions may be
accepted). Environment support covers the last two OS versions, browsers
meeting Baseline Widely Available, and supported OS/browser/AT pairings.
Recommendations never close issues, promise contribution acceptance, or claim
team commitment, and missing evidence is treated as unknown rather than a
negative finding. It prioritizes the reporter's actual request, attributes
claims, and stops gathering evidence once a useful handoff is possible.
Otherwise it identifies one blocking gap; access limits are not treated as
missing author information. Upstream lookups default to zero and may resolve
only a blocking routing or readiness question, not investigate causes, judge
disposition or risk, or validate fixes.

Classification is independent: **Bug** for reported broken behavior, **Feature**
for new capabilities, **neither** for clearly different work, and **uncertain**
when the evidence cannot distinguish them. Known neither clears the existing
type, including Task; uncertain skips the update. Classification and routine
coverage details appear only in the digest's **Decision** and **Run notes**
sections, alongside **Evidence / blocking gaps**.

Lab issue comments are self-contained maintainer handoffs, not execution
reports. They include the readiness assessment, suggested disposition and
policy reason (framed as a maintainer recommendation, never a commitment,
closure, or contribution promise), next action, and any unresolved decision
or decision-changing caveat. They omit metadata bookkeeping, routine inspection
disclaimers, and digest/artifact/Actions links. The generated Actions footer is
unchanged. Issue discussion is bounded to two pages of 30 comments, preferring
the first and last pages when a total is already known, and identifying omitted
coverage. Issues do not trigger label discovery.

PR triage focuses on readiness, component routing, concrete risks visible in
the inspected diff, and one specific next action. It recommends **ready for
review**, **needs author information**, or **needs specialist review**, not
approval or verified correctness. It starts with the description, changed
files, review status, and unresolved feedback. Discussion, review-feedback,
and diff listings are limited to two pages each; large or incomplete assessments
identify the gap and recommend focused review. It does not review every line,
search duplicates, broadly discover related items, or look up labels by default.
Directly linked lab issues are read only when their decisions affect the result.
Upstream reads default to zero and require a named question that could change
the disposition, routing, or next action. Only the source needed for that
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
required. The agent uses read-only GitHub tools. Compiler-managed publishing
jobs receive issue/PR comment, allowlisted label (`waiting for author`), and
issue-type update permissions for this lab only.
The issue-type safe output allows only Bug, Feature, or clearing the type,
with at most one update on the selected item. The label safe output allows only
`waiting for author` (at most one addition on the selected issue when readiness
is **Needs author information**). Bug and Feature must already
be enabled in the repository's available issue types. Organization
Actions policy must permit those permissions. No upstream write credential
is required. React Spectrum is public, so the default GitHub tools can read
it without an additional upstream credential, subject to GitHub API policy
and rate limits. The repository allowlist contains only the lab and
`adobe/react-spectrum`; the agent's GitHub tool allowlist remains read-only.

The agent uses the `haiku` model alias with explicit medium reasoning effort.
The alias resolves against the workflow's available model catalog. Automatic
economy routing is disabled because it can select expensive reasoning effort.
The main-agent cap remains 50 AI credits; threat detection has a separate
25-credit cap. These are limits, not expected costs or a strict combined cap.

Optional issue lookups permit at most three upstream GitHub calls: SHA lookup,
at most one code search, and at most one source or documentation file read.
Issue reports are limited to 350 words. Issue comments aim for roughly
100-150 words, allowing more for clarity or material caveats, and use a compact
disposition/evidence/next-action/limits pattern rather than a category checklist.
Optional PR lookups also permit at most
three upstream calls, including the SHA lookup and at most one code search.
PR reports are limited to 250 words and comments to 100 words.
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
The selected lab item also receives one concise findings comment.
PR comments include a workflow-run link for the full digest; issue comments
do not add that link in the agent-written body. The generated footer may still
link to the run. Existing comments are not edited or hidden.

The workflow may comment only on the selected lab item, set or clear the
native issue type only when that selected item is an issue, and add only the
allowlisted `waiting for author` label when issue readiness is **Needs author
information**. It cannot
comment on related items or React Spectrum issues, remove labels or apply other
labels, assign users, close issues,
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
