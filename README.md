# Personal triage experiment

Manually triage one issue or PR in `yihuiliao/rsp-triage-lab-personal` as a
React Spectrum simulation. Each run posts one findings comment on that same
item and uploads the detailed report as an Actions artifact.
For issues, it also sets the native issue type to **Bug**, **Feature**, or
**neither** (clears the existing type). PRs remain comment-only.
Scheduling, backlog scans, persistent memory, and live labeling are not enabled.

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

Issue triage reduces maintainer work or uncertainty. Reports lead with a
concrete disposition, decision-relevant evidence, and a specific next action,
not a restated issue. Using evidence already read, the handoff names the likely
component when supported, distinguishes reported observations from expected
environment reach, and preserves essential reproduction prerequisites.
Next actions address the observed behavior rather than adopting a proposed fix.
When the reporter asks for an approach decision or offers a PR pending feedback,
the handoff names that decision and its reported constraints instead of
defaulting to reproduction.
Public comments omit empty categories and routine process bookkeeping.
These synthesis requirements add no investigation calls.
Issue classification uses the same evidence: **Bug** for broken existing
behavior, **Feature** for new capabilities or intentional enhancements, and
**neither** for questions, maintenance, other work, or an unclear distinction.
Neither clears any existing type, including Task. Classification does not
verify the reported behavior or require extra investigation. The digest alone
records the requested classification and reason, not an unconfirmed successful
update. Public comments do not repeat issue-type metadata or announce absent
label proposals. Existing labels are unchanged.
Upstream calls default to zero, even for a named failing
method or proposed fix. An optional single-file lookup may resolve an unanswered
routing or readiness question, but cannot expand into cause or fix investigation.
Reports distinguish reporter claims, source-verified findings, and unknowns.
They include reported interaction impact only when it affects the decision.
They do not ask for information already supplied.
If the issue already has enough context for a maintainer to act, the agent
stops assessment and publishes the required report and comment. It does not
seek extra evidence, invent gaps, or suggest optional improvements.
This stop rule takes precedence over optional assessment instructions.
Otherwise the agent identifies one blocking gap and requests information or
uses a bounded lookup only to resolve that gap.
Issue reports have three sections: **Decision**, **Evidence / blocking gaps**,
and **Run notes**. "Ready for maintainer review; no additional author information
needed" is sufficient when no specific action remains.
Regression and labels are included only when decision-relevant; label discovery
is off by default. Regression status is **supported**, **reported**, or
**not established**. Only supported regressions get a proposed `regression`
label. Missing version comparisons are requested only if they change disposition.
Root-cause investigation, fix validation, caller/helper tracing, test inspection,
commit-history tracing, severity or complexity ratings, duplicate searches,
and test execution are out of scope for issues. Causes and fixes stay unverified.
Issue discussion reads are limited to two pages; unchanged evidence is not reread.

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
Future bot-eligible labels still need a maintainer-approved allowlist.

## Run

The existing Copilot inference credential (`COPILOT_GITHUB_TOKEN`) is still
required. The agent uses read-only GitHub tools. Compiler-managed publishing
jobs receive issue/PR comment and issue-type update permissions for this lab only.
The issue-type safe output allows only Bug, Feature, or clearing the type,
with at most one update on the selected item. Bug and Feature must already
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
Issue reports are limited to 300 words. Issue comments aim for roughly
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
The selected lab item also receives one concise findings comment, with a
workflow-run link for the full digest. Existing comments are not edited or hidden.

The workflow may comment only on the selected lab item and set or clear the
native issue type only when that selected item is an issue. It cannot
comment on related items or React Spectrum issues, change labels, assign users, close issues,
create issues or PRs, or approve/merge PRs. Automatic GitHub issue creation
is disabled, including failure reports; inspect Actions logs for failures.
The report states incomplete assessment and access limitations rather than
claiming verification it could not perform.

Trusted setup creates the digest directory before the agent starts. The agent
writes an initial partial report only when an optional lookup is needed, then
updates it with evidence. Otherwise it writes the final report once.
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
