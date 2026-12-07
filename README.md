# Manual triage lab

This repository is a React Spectrum test environment.
The repository name is `yihuiliao/rsp-triage-lab-personal`.

Each manual run examines one issue or pull request.
The workflow adds one findings comment to that item.
It also saves the full report as a GitHub Actions artifact.

An **item** is an issue or pull request.
A **PR** is a pull request.
An **artifact** is a file attached to an Actions run.

The workflow does not read or change `adobe/react-spectrum`.
It does not scan a backlog, run on a schedule, or change labels.
It does not keep state between runs.

## Report rules

Use the [issue rules](.github/triage/issues.md) for issues.
Use the [PR rules](.github/triage/pull-requests.md) for PRs.

The `item_number` input selects the item.
The workflow does not exclude that item because of its age, labels, state, or author.
It reads related items only as evidence.
All evidence searches stay in this lab repository.

The lab does not contain the full React Spectrum source.
The report must identify checks that this restriction prevents.
Label changes are suggestions only.

## Team-author list

[team-authors.json](.github/triage/team-authors.json) is an empty list for a future backlog workflow.
The list does not exclude authors from manual runs.
An empty list does not prove that an author is outside the team.

Before you add an author, get evidence of team membership.
Use this entry format:

```json
[
  {
    "login": "verified-team-login",
    "evidence": "Verified RSP team membership: https://github.com/..."
  }
]
```

## Access requirements

The workflow requires the `COPILOT_GITHUB_TOKEN` secret.
The agent has read-only GitHub tools.
The publishing jobs have issue and PR comment permissions in this lab only.
Your organization's Actions policy must permit these permissions.
No write token for React Spectrum is necessary.

Before you enable automatic label changes, configure a token.
A maintainer must also approve the permitted labels and enable label changes.
A token alone does not give approval.

## Model routing

The workflow uses `engine.model-routing` with `goal: cost` and `mode: economy`.
Do not replace this configuration with `model: router/economy`.
The pinned gh-aw v1.2.2 compiler passes that value as a model name.
That model name causes a failure before triage starts.

## Prepare the workflow

After you change the workflow or report rules, compile the workflow:

```sh
gh aw compile triage-lab
```

Use your normal Git procedure to publish the files.
Include the Markdown files and the updated `triage-lab.lock.yml` file.

## Start a manual run

1. Open the **Actions** tab in this lab repository.
2. Select **Manual item triage**.
3. Select **Run workflow**.
4. Enter an existing lab issue or PR number in `item_number`.
5. Start the run.

You can also start a run from the command line:

```sh
gh aw run triage-lab -F item_number=123
```

Replace `123` with the item number.
If the input is invalid or the item is unavailable, the run stops.
The workflow does not examine another item or post a comment elsewhere.

## Read the results

Read the findings comment on the selected item.
Use its run link to open the Actions run.
Download the full report artifact.

The report filename is `triage-item-NUMBER-YYYY-MM-DD.md`.
The filename date uses UTC.
The configured artifact retention period is seven days.
Repository or organization settings can change that period.

The workflow does not commit reports to a branch.
It does not change or hide previous comments.
It does not create issues, including error-report issues.
Read the Actions logs if a run fails.

The report must identify missing evidence.
It must not claim that an incomplete check passed.
