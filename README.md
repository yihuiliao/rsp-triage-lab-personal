# Personal triage experiment

Manually triage one issue or PR in `yihuiliao/rsp-triage-lab-personal` as a
React Spectrum simulation. Each run posts one findings comment on that same
item and uploads the detailed report as an Actions artifact.
Scheduling, backlog scans, persistent memory, and live labeling are not enabled.

## Policy

Issues follow [the issue triage policy](.github/triage/issues.md).
PRs follow [the PR triage policy](.github/triage/pull-requests.md).
The explicit `item_number` selects the target; no age, label, state, or
team-author filters are applied. Related items may be read as evidence only.

The agent must write report artifacts and summary comments according to
ASD-STE100 Simplified Technical English. The prompt requires short sentences,
active voice, and consistent terms. Exact technical identifiers and marked
evidence quotations remain unchanged. This is a writing instruction, not a
formal conformance check against the official standard and dictionary.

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

The workflow reads the selected item and searches duplicates in the lab.
It can also read `adobe/react-spectrum` source, tests, documentation, and issue
templates through read-only GitHub tools. Upstream file reads use a resolved
`main` commit SHA, recorded with source citations in the report. Source and
tests are inspected, never executed; access failures and incomplete coverage
must be reported. No upstream writes or upstream issue/PR triage are enabled.
Future bot-eligible labels still need a maintainer-approved allowlist.

## Run

The existing Copilot inference credential (`COPILOT_GITHUB_TOKEN`) is still
required. The agent uses read-only GitHub tools. Compiler-managed publishing
jobs receive issue/PR comment permissions for this lab only. Organization
Actions policy must permit those permissions. No upstream write credential
is required. React Spectrum is public, so the default GitHub tools can read
it without an additional upstream credential, subject to GitHub API policy
and rate limits. The repository allowlist contains only the lab and
`adobe/react-spectrum`; the agent's GitHub tool allowlist remains read-only.

Economy routing is configured with `engine.model-routing` (`goal: cost`,
`mode: economy`). With the pinned gh-aw v1.2.2 compiler, `model: router/economy`
is passed to Copilot as a literal model name and fails before triage starts.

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

The workflow may comment only on the selected lab item. It cannot
comment on related items or React Spectrum issues, change labels, assign users, close issues,
create issues or PRs, or approve/merge PRs. Automatic GitHub issue creation
is disabled, including failure reports; inspect Actions logs for failures.
The report states incomplete assessment and access limitations rather than
claiming verification it could not perform.
