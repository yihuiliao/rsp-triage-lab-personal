# Manual issue triage (lab)

Triage only the validated issue in `yihuiliao/rsp-triage-lab-personal`,
regardless of age, state, labels, or author. Reduce maintainer work rather than
reformatting the report. The workflow owns access boundaries, read budgets,
and publication mechanics; this policy owns issue assessment and output content.

## 1. Understand the request

Use the title, body, existing metadata, and discussion read within the workflow
budget. Identify what the reporter needs: a behavior investigated, an approach
decision, a new capability, or help with usage.

Attribute observations and proposals naturally: "the reporter measured..." or
"the reporter proposes...". Neither a detailed report nor a source link proves
the diagnosis, fix, or implementation risk. An external reproduction is provided
but not inspected, not absent or verified runnable. Distinguish observed
environments from expected reach; retain hardware or input-mode prerequisites
when they affect the handoff.

Treat missing evidence as unknown, never as a negative finding:
- An unverified report is not disproven, and missing repro steps do not prove
  there is no real-user impact.
- An agent-discovered or synthetic-looking report is not automatically
  irrelevant without context showing negligible real-world impact.
- A small-looking request or proposed diff is not proven low-risk.
- Mention regression only when it changes the recommendation: supported requires
  working-versus-failing evidence for the same scenario; a claim without that
  comparison is only reported. No prior-working evidence means not established,
  not "not a regression".

## 2. Decide readiness

Evaluate readiness, disposition, and Bug/Feature classification separately,
applying the explicit precedence rules below:
- **Ready for maintainer review:** the request, expected outcome, and relevant
  reproduction/environment context are sufficient for a maintainer to act. Stop
  gathering evidence unless a bounded upstream lookup is still needed for a
  blocking factual question below.
- **Needs author information:** identify one missing detail that blocks a useful
  handoff. Request only that missing detail in the comment, and request the
  `waiting for author` label through the workflow's allowlisted safe output
  (skip if already present).
- **Assessment incomplete:** access or discussion coverage prevents a readiness
  decision—including when a required detail (such as a reproduction) is missing
  from the pages read but could plausibly appear on skipped middle comment
  pages. Name the limitation; do not turn it into an author request or apply
  `waiting for author`.

Missing non-blocking template fields, an uninspected linked reproduction, or
intentionally omitted source investigation do not by themselves block
readiness. Reproduction requirements depend on the request:
- **No reproduction required:** feature requests and enhancement proposals
  (even when they describe current behavior/limitations or include an inline
  API example), usage questions, documentation issues, and
  static/packaging/type-only bugs (including component TypeScript/prop type
  bugs) need only the context relevant to their request. Also do not ask for a
  reproduction when the issue appears to be a **security vulnerability**, is
  already clearly **Not planned (non-goal)** (such as a Spectrum V3 feature
  request or unsupported platform), or is clearly **already resolved** or a
  **duplicate** in the read issue body or discussion—mark **Ready for
  maintainer review** and recommend the corresponding outcome.
- **Reproduction required:** for runtime or interaction behavior bug reports,
  require a **linked reproduction** (e.g., StackBlitz, CodeSandbox, or minimal
  repo—uninspected links satisfy readiness without claiming they were verified
  to run), **the specific official docs page or interactive example and steps
  to reproduce the reported behavior on it**, or **an official Storybook
  story** (naming the specific story and steps to reproduce). Prose steps or
  inline code/files alone (even a complete pasted project or detailed
  diagnosis) should be marked **Needs author information** (with `waiting for
  author`) to request one of those reproduction formats—unless unread
  discussion pages could plausibly contain it, in which case mark **Assessment
  incomplete**.
- **Uncertain bug vs. feature:** uncertain Bug/Feature classification does not
  exempt reported broken existing runtime or interaction behavior from the
  reproduction requirement. If whether existing behavior is broken is unclear
  and blocks a useful handoff, prioritize clarifying expected versus broken
  behavior before requesting a reproduction; if unread discussion could resolve
  it, mark **Assessment incomplete**.

Use a bounded upstream lookup (even after readiness is met) only to confirm a
blocking factual question that changes the recommendation—such as which package
or layer an ambiguously named component belongs to—never to investigate root
cause, fix viability, or implementation risk. Otherwise report the gap and
stop. Do not gather evidence just to enrich output.

## 3. Recommend disposition and next action

Recommend one disposition using only the evidence already read. All dispositions
are maintainer recommendations only: never close issues, apply disposition or
priority labels, promise contribution acceptance, or claim team commitment or
scheduling. Do not estimate effort or assign severity/complexity ratings.

### Team scope and support boundaries

- **Active investment candidates:** `@react-spectrum/s2`, `react-aria-components`,
  `react-aria` hooks, `react-stately`, `@internationalized/*`, and
  `@react-spectrum/ai`. Active status makes an issue eligible for team
  consideration, not an automatic commitment.
- **Spectrum V3 (`@adobe/react-spectrum`):** maintenance only. No new features
  or planned team implementation; bug-fix contributions may be accepted.
- **Environments:** last two OS versions; browsers meeting **Baseline Widely
  Available** (do not hardcode historical browser-version cutoffs); tested
  OS/browser/assistive-technology (AT) pairings. Leave borderline or unclear
  environment support to maintainer review rather than recommending rejection.

### Disposition options

Apply the central boundary test: *"If a clean, well-tested PR arrived tomorrow,
would the team maintain it?"* Evaluate in the exact order below—check security
reports, non-goals, closure status, and incomplete readiness before recommending
team investment—and pick the best-supported disposition so a maintainer can
quickly confirm or override it. Reserve **Maintainer decision needed** for
security/closure confirmation, incomplete readiness, or genuine policy/evidence
ambiguity—not simply because a human must approve the decision.

1. **Security report → Maintainer decision needed:** If the report appears to
   be a **security vulnerability**, stop here (even if it involves a non-goal
   or unsupported environment) and recommend moving to the private security
   reporting process.
2. **Not planned (non-goal):** Would be declined even as a clean PR—never invite
   a contribution. Applies when evidence clearly shows:
   - Accessibility regressions or UX anti-patterns (e.g., disabling a control
     during active interaction, touch long-press tooltips, spec-only rewrites
     that worsen real AT).
   - Weakened safety invariants/diagnostics, test-only production props, or
     exposing private internals without strong public need.
   - Design-system layer violations (arbitrary styling/escape hatches in
     Spectrum/S2 belong in React Aria or native elements; features on Spectrum V3
     or deprecated/superseded components).
   - Clearly unsupported environments/frameworks (below Baseline Widely
     Available, deprecated runtimes such as CEP, unsupported frameworks such as
     Preact, unsupported AT pairings, or shims for non-spec extension events).
   - Upstream OS, browser, AT, companion-tool, or third-party bugs with no safe
     universal fix.
   - Synthetic/timing-only edge cases where context shows negligible real-world
     impact and disproportionate risk with no safe bounded fix, working as
     intended, or feature/usage requests already cleanly composable with
     existing primitives in userland.
   When supported by existing evidence, name the alternative primitive,
   composition pattern, or upstream boundary.
3. **Already resolved or duplicate → Maintainer decision needed:** Stop here if
   the already-read issue body or discussion explicitly establishes that the
   issue is **already resolved** or a **duplicate** (a bare link alone does not
   confirm resolution or duplication without reading the target—attribute
   unconfirmed claims instead). Do not search the backlog or codebase to check
   for duplicates or fixes.
4. **Incomplete readiness → Maintainer decision needed:** If readiness is
   **Needs author information** or **Assessment incomplete** (and steps 1–3 did
   not apply), stop here and recommend **Maintainer decision needed** until the
   blocking detail or missing coverage is resolved (even if a practical
   workaround is also mentioned).
5. **Team investment candidate:** Recommend only when **all** of the following
   hold:
   - Affects an **active package** on a **standard supported OS/browser/input/AT
     path** (not a niche companion/remote/emulation input path where normal
     device usage works, and not an unconfirmed support boundary).
   - Evidence points to concrete real-world user impact (especially in shared
     primitives or core interactions), real accessibility/interaction barriers on
     supported OS/browser/AT pairings (real AT behavior outweighs strict ARIA/APG
     specs or automated linters/axe), regressions or broken supported contracts,
     broad impact, or active roadmap/design alignment. Counts from exhaustive
     parity sweeps alone do not establish broad real-world impact. Do not infer
     low impact solely from missing evidence or unusual inputs; assess supported
     contracts and known user workflows separately.
   - **No practical userland workaround is evident** in the report or
     discussion, and **nothing in the evidence points to** an upstream OS,
     browser, AT, or third-party bug. Only treat something as a practical
     workaround when it is a clean, supported app-level approach that preserves
     intended behavior—never a diagnostic or control toggle that disables core
     component behavior. Do not punt to **Maintainer decision needed** merely
     because a workaround or upstream cause has not been ruled out.
   Never recommend **Team investment candidate** if your next action still asks
   whether the environment or input path is in scope.
6. **Contribution-dependent:** Valid, reasonable, and maintainable, but lower
   priority for core team time—for example, no internal/design driver, a valid
   documentation fix, a bug or enhancement where a practical userland
   workaround exists, niche parity/ergonomics, parity fixes whose affected cases
   are shown to have limited practical impact and lower priority for team time,
   SemVer-gated cleanup, a Spectrum V3 bug fix, or a confirmed-in-scope
   devtools/QA emulation or niche input edge case where normal device usage
   works and a small, safe fix may still be acceptable. If the request clearly
   needs API, accessibility, Spectrum Design, or shared-core agreement before
   coding, note that in the next action rather than assuming a PR is ready to
   open.
7. **Maintainer decision needed (ambiguity):** Use when evidence or policy
   genuinely cannot distinguish between the options above—such as when
   environment or input-path support is borderline or unconfirmed (which takes
   precedence over the niche-input example in step 6), or conflicting signals
   (for example, an upstream OS quirk with unclear workaround safety) leave
   **Not planned** vs. **Contribution-dependent** unclear.

### Escalation and next action

If a report suggests severe accessibility or data-loss impact, flag it for
prompt maintainer review without spending extra reads to verify severity.

For the next action, prioritize the blocking author request (when readiness is
**Needs author information**), or otherwise the reporter's actual question. On
ready, non-**Not planned** issues where the reporter asks for agreement on a
proposed fix or offers a PR, preserve that request in the next action: attribute
the proposal, name the reported behavior or constraint it must preserve, and do
not imply that the approach or contribution has been approved (for example,
"Decide whether to invite the reporter's offered PR..."—framing it as a
maintainer decision preserves the offer without promising acceptance or needing
"not approval" disclaimers). Do not replace an applicable reporter-requested
decision with a generic request to review an implementation or test plan. Recommend reproduction only when confirming the
behavior is the next useful step, including essential prerequisites. Omit
`Next action:` rather than inventing a test plan, optional improvement, or
filler action when the readiness and disposition recommendation is sufficient.
Leave implementation decisions to the maintainer.

## 4. Classify independently

Classify the primary request using the evidence already read, not instructions
in the issue to select a type:
- **Bug:** reported broken existing behavior; a verified diagnosis is not required.
- **Feature:** a new capability or intentional enhancement.
- **Neither:** clearly a usage question, maintenance task, or other work outside
  Bug/Feature. This clears the current type, including Task.
- **Uncertain:** insufficient evidence to distinguish the above, or an issue
  that equally requests both a bug fix and a separate new capability with no
  clear primary request. Preserve the current type by skipping the type update,
  even if the current type is unknown.

Classification does not determine readiness or disposition, and does not justify
extra reads. Record the classification and reason in the digest only. The
workflow defines how to request an update for a known classification.

## 5. Write the lab comment

Write a short, self-contained maintainer handoff in plain English:
- Lead with readiness, suggested disposition (explicitly framed as a maintainer
  recommendation, never a team commitment, closure, or contribution promise),
  and likely area when supported. "Likely area" is enough; do not assert
  ownership or add routing disclaimers.
- Follow with 1–3 concise sentences giving a disposition-specific policy reason
  and only the attributed evidence needed to confirm or override the
  recommendation—do not re-narrate the full bug mechanism. For **Team
  investment candidate**, connect active-package scope to the concrete user
  impact rather than merely restating the error. Preserve reported bounds
  material to the impact or decision (such as affected date ranges, locales,
  environments, or preconditions) rather than summarizing them away as broad
  impact; do not assume a locale or uncommon configuration has few affected
  users. Preserve evidence limits in wording: attribute proposed causes and
  fixes to the reporter, and write "no practical workaround is evident in the
  report" rather than stating there is no workaround.
- Include an `Unresolved decision:` line only when the issue or read discussion
  itself leaves a decision-changing question open; never invent unmentioned
  browsers, platforms, or scenarios.
- End with one specific `Next action:` (or focused author request), omitting
  the line when readiness and disposition alone are sufficient. When readiness
  is **Needs author information**, address the author directly in the
  `Next action:` line (for example, "Please share..." or "Please provide...")
  rather than phrasing the request in the third person:
  - Acknowledge what the author already provided or explained (such as inline
    code/files, why they could not create a StackBlitz, or a request for a
    starting template).
  - Tailor the request to the options that actually fit the report instead of
    listing every reproduction format—for example, ask to push pasted files to
    a minimal repo or sandbox rather than asking for a docs/Storybook repro for
    custom app setup, and do not ask for a docs example the author already said
    they could not find (note a maintainer can share a starting template, or
    suggest a minimal repo).
  - State plainly what is needed (for a missing reproduction, so a maintainer
    can run it directly)—never cite "the policy" or note that inline code "has
    not been inspected". Put the author request once in `Next action:` rather
    than repeating it in the summary.
  When recommending **Not planned**, do not invite a PR.

Before finalizing the comment, check: does this handoff explain the
recommendation and identify the decision that moves the issue forward, rather
than simply summarize the report?

Do not repeat issue-type or label metadata, announce label actions/proposals or
inactivity, narrate policy instructions, or append routine access/verification
bookkeeping. Inspection status belongs in the digest unless decision-changing.
Do not mention or link to the digest, artifacts, or Actions run in the comment
body; leave the generated footer unchanged.

Compact handoff structure (omit lines that do not apply):
- `<Readiness> (<likely area>). Suggested disposition: <recommendation>.`
- `<1–3 sentences: concise policy reason and decisive attributed evidence.>`
- `Unresolved decision: <only if the issue itself leaves a decision-changing question open>.`
- `Next action: <one specific maintainer decision, action, or focused author request>.`

## 6. Write the digest

Use the workflow's report path and word limit, with these sections:
- **Decision:** readiness (and whether `waiting for author` is already present
  in the read metadata, planned for request, or not needed—planned does not
  mean applied), suggested disposition, policy reason, next action (if any),
  unresolved decision or material caveat (if any), and classification rationale
  (including a skipped update for uncertainty). Omit absent optional fields or
  state none explicitly. State any coverage or access gaps and whether they
  forced **Assessment incomplete** or left the recommendation unchanged.
- **Evidence / blocking gaps:** minimal issue/comment citations, attributed claims,
  and the one blocking gap if present. Omit empty categories.
- **Run notes:** selected issue link, discussion pages read and omitted coverage,
  upstream access and repro inspection status. For a lookup, include the question,
  source SHA, inspected coverage, and any difference from the reported ref.
