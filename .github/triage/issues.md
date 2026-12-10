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

Missing non-blocking template fields, an uninspected linked sandbox, or
intentionally omitted source investigation do not by themselves block
readiness. Readiness requirements depend on the request:
- **No reproduction required:**
  - Feature requests, enhancement proposals, and requests to expose internal
    APIs do not require a reproduction (even when they describe current
    behavior/limitations or include an inline API example). However, when the
    author asks to add to or expose public API surface, require a **concrete
    use case** explaining what they are trying to build and why existing public
    APIs are insufficient; if no use case is provided (and the request is not
    already clearly **Not planned**), mark **Needs author information** (with
    `waiting for author`) to ask for the use case—unless unread discussion
    pages could plausibly contain it, in which case mark **Assessment
    incomplete**.
  - Usage questions, documentation issues, and static packaging-metadata or
    type-only bugs (such as broken `package.json` metadata/types or component
    TypeScript/prop type bugs inspectable from the declaration/error alone)
    need only the context relevant to their request.
  - Documented **prospective/upcoming browser or platform changes** that cannot
    yet be reproduced on shipping browsers require a documented upstream
    trigger/spec reference and a minimal example or test case demonstrating the
    impact, rather than a shipping-browser reproduction.
  - Do not ask for a reproduction or use case when the issue appears to be a
    **security vulnerability**, is already clearly **Not planned (non-goal)**
    (such as a Spectrum V3 feature request or unsupported UI framework), or is
    clearly **already resolved** or a **duplicate** in the read issue body or
    discussion—mark **Ready for maintainer review** and recommend the
    corresponding outcome.
- **Reproduction required:** for runtime, interaction, dev-only warning,
  browser, and bundler/build-time compilation or macro bug reports—excluding
  the static packaging-metadata and type-only bugs above—(even if prior
  comments or maintainers already discussed or confirmed the behavior), require
  one of:
  - a **linked online sandbox** (e.g., StackBlitz, CodeSandbox, or CodePen—
    uninspected links satisfy readiness without claiming they were verified to
    run, unless comments already report the link is inaccessible/broken),
  - **the specific official docs page or interactive example and steps to
    reproduce the reported behavior on it** (naming a docs page without the
    triggering configuration or essential interaction/gesture steps does not
    satisfy readiness), or
  - **an official Storybook story** (naming the specific story and steps to
    reproduce).
  Do **not** accept ZIP files or other downloadable archives, standalone GitHub
  repositories requiring local cloning (without an online sandbox link), prose
  steps alone, or inline code/files alone (even a complete pasted project or
  detailed diagnosis). Mark those **Needs author information** (with `waiting
  for author`) to request an online sandbox, official docs example with steps,
  or Storybook story with steps—unless unread discussion pages could plausibly
  contain one, in which case mark **Assessment incomplete**.
- **Uncertain bug vs. feature:** uncertain Bug/Feature classification does not
  exempt reported broken existing runtime or interaction behavior from the
  reproduction requirement. If whether existing behavior is broken is unclear
  and blocks a useful handoff, prioritize clarifying expected versus broken
  behavior before requesting a reproduction; if unread discussion could resolve
  it, mark **Assessment incomplete**.

Use a bounded upstream lookup (even after readiness is met) only to confirm a
blocking factual question that changes the recommendation—such as which package
or layer an ambiguously named component belongs to, or whether a referenced
component's official documentation establishes or explicitly excludes a
reported missing interaction or input modality under the evidence gate below—
never to investigate root cause, fix viability, or implementation risk.
Otherwise report the gap and stop. Do not gather evidence just to enrich output.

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
  - **Non-browser package contracts vs. unsupported UI frameworks:** asking for
    UI component rendering on unsupported frameworks (such as React Native UI
    or Preact) is out of scope, whereas **module import safety, SSR,
    build-time/macro tooling, and pure state/i18n utilities** (for example,
    throwing `window is not defined` on import in SSR, Node, or React Native
    Jest test environments, or build-time style macro failures) are in-scope
    package contracts and must not be rejected as unsupported frameworks.
  - **Prospective browser/platform changes:** documented upcoming browser or
    platform changes not yet shipped on stable releases are in scope for
    forward-looking team consideration rather than rejected as unsupported
    environments.

### Missing-interaction and input-modality evidence gate

Apply this gate **only** when a report describes a missing or unimplemented
interaction or input modality (for example, a gesture, pointer/mouse mode, or
keyboard interaction that appears unsupported or does nothing). Do **not**
require documentation proof for ordinary bugs where established functionality
fails.

Before evaluating priority (steps 5–6)—while preserving steps 1–4 precedence
(security reports, independent non-goals, already resolved/duplicate, and
incomplete readiness)—distinguish three things:
- **Observed behavior:** what the reporter says happens.
- **Expected behavior:** what the reporter expects or requests.
- **Support evidence:** what read evidence (issue, discussion, or an optional
  bounded official docs lookup) establishes about whether this specific
  interaction or input modality is supported or in scope:
  - **`established`:** official docs, maintainer confirmation, or
    working-versus-failing regression evidence for the same scenario establishes
    that this specific interaction or modality is supported. Assess as reported
    broken existing behavior (**Bug**) and evaluate priority normally under
    steps 5–6.
  - **`confirmed unimplemented (in scope)`:** read evidence (such as a
    maintainer comment in read discussion) confirms the interaction or modality
    is not implemented and is in scope as an enhancement. Classify as
    **Feature** and evaluate normally under steps 5–7 (for example,
    **Contribution-dependent** for a lower-priority enhancement with no
    unresolved public API decision, or **Maintainer decision needed** if new
    public API surface still requires approval).
  - **`explicitly excluded`:** official docs or a maintainer statement in read
    discussion explicitly establishes an intentional design boundary or
    non-goal for that interaction or modality. Route to step 2 (**Not planned
    (non-goal)**) and classify under Section 4 (typically **Feature** when
    requesting to add the unimplemented capability, or **Neither** for a pure
    usage question).
  - **`unresolved`:** read evidence does not establish support, in-scope
    enhancement status, or intentional exclusion—including when a docs lookup
    is omitted, unavailable, or silent, or when read evidence notes the
    interaction is unimplemented without settling whether it should be
    supported. **A supported OS/browser/device, a visible UI affordance (such
    as a drag handle), an official docs reproduction, or filing under a bug
    template does not by itself establish support for a specific gesture or
    input modality.** Route to step 7 (**Maintainer decision needed**).
    Classify as **Uncertain** (skip `set_issue_type`) unless read evidence
    confirms the interaction was never implemented, in which case classify as
    **Feature**.

### Disposition options

Apply the central boundary test: *"If a clean, well-tested PR arrived tomorrow,
would the team maintain it?"* Evaluate in the exact order below—check security
reports, non-goals, closure status, and incomplete readiness before recommending
team investment—and pick the best-supported disposition so a maintainer can
quickly confirm or override it. Reserve **Maintainer decision needed** for
security/closure confirmation, incomplete readiness, public API
exposure/addition decisions, or genuine policy/evidence ambiguity—not simply
because a human must approve the decision.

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
     exposing private internals when a concrete use case is provided and still
     lacks strong public need (or is already cleanly solvable with existing
     public APIs). If no use case was provided—and no other independent
     non-goal (such as Spectrum V3 or an unsupported UI framework) already
     applies—request the use case first under step 4 rather than marking
     **Not planned**.
   - Design-system layer violations (arbitrary styling/escape hatches in
     Spectrum/S2 belong in React Aria or native elements; features on Spectrum V3
     or deprecated/superseded components).
   - Clearly unsupported UI environments/frameworks (below Baseline Widely
     Available, deprecated runtimes such as CEP, unsupported UI frameworks such
     as Preact or React Native UI rendering, unsupported AT pairings, or shims
     for non-spec extension events). Do not apply this to SSR/import-safety
     crashes in non-browser test/build setups or documented upcoming
     browser/platform changes (if an issue mixes an unsupported UI rendering
     request with a concrete in-scope import-safety bug, note the unsupported
     rendering boundary and route the in-scope import-safety issue on its own
     merits).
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
5. **Team investment candidate:** Most valid issues will not be fixed by the
   core team due to other responsibilities; reserve this recommendation for
   high-impact or high-priority issues where **all** of the following hold:
   - Affects an **active package** on a **standard supported OS/browser/input/AT
     path**, a **supported non-browser package contract** (such as
     SSR/import-safety crashes, build-time macro failures, or broken shared
     state/i18n contracts), or a **documented upcoming browser/platform change**
     worth getting ahead of (not a niche companion/remote/emulation input path
     where normal device usage works, and not an unconfirmed support boundary).
   - Evidence points to **high-impact or high-priority real-world user impact**:
     severe or blocking accessibility/keyboard/AT barriers on supported
     OS/browser/AT pairings (real AT behavior outweighs strict ARIA/APG specs
     or automated linters/axe), page-blocking or data-loss failures, broken core
     interactions/regressions in shared primitives with clear real-world
     reachability, documented upcoming platform breakage, or active
     roadmap/design alignment. Do not recommend **Team investment candidate**
     when real-world reachability is unconfirmed (such as synthetic-only repros
     with unclear human reachability) or based only on exhaustive parity-sweep
     counts. Do not infer low impact solely from missing evidence or unusual
     inputs; assess supported contracts and known user workflows separately,
     route uncertain real-world reachability (when evidence cannot tell if a
     synthetic repro is reachable in practice) to step 7, and route valid
     lower-priority issues with clear reachability to step 6.
   - **No practical userland workaround is evident** in the report or
     discussion, and **nothing in the evidence points to** an upstream OS,
     browser, AT, or third-party bug (other than documented upcoming platform
     changes the library should adapt to). Only treat something as a practical
     workaround when it is a clean, supported app-level approach that preserves
     intended behavior—never a diagnostic or control toggle that disables core
     component behavior. Do not punt to **Maintainer decision needed** merely
     because a workaround or upstream cause has not been ruled out.
   Never recommend **Team investment candidate** if support evidence is
   `unresolved` under the evidence gate or if your next action still asks
   whether the environment, input path, or interaction is in scope.
6. **Contribution-dependent:** Default here for valid, reasonable, and
   maintainable issues whose requested behavior is clearly in scope (including
   `established` broken interactions and `confirmed unimplemented (in scope)`
   enhancements without unresolved API/design boundaries) but does not meet the
   high-impact/high-priority bar for core team time—for example, ordinary
   lower-priority bugs, no internal/design driver, a valid documentation fix, a
   bug or enhancement where a practical userland workaround exists, niche
   parity/ergonomics, parity fixes whose affected cases are shown to have
   limited practical impact and lower priority for team time, SemVer-gated
   cleanup, a Spectrum V3 bug fix, or a confirmed-in-scope niche input edge
   case where normal device usage works and a small, safe fix may still be
   acceptable. Do not route requests to expose private internals or add new
   public API surface here, and never recommend **Contribution-dependent** if
   support evidence is `unresolved` under the evidence gate or if your next
   action still asks whether a behavior, interaction, or input modality should
   be supported at all—send those to step 7 (**Maintainer decision needed**).
   For in-scope issues here whose implementation approach still needs
   accessibility, Spectrum Design, or shared-core agreement before coding, note
   that in the next action rather than assuming a PR is ready to open.
7. **Maintainer decision needed (API decision or ambiguity):** Use when the
   reporter asks to **expose private internals or add new public API surface**
   with a concrete use case (and steps 1–5 did not apply), or when evidence or
   policy genuinely cannot distinguish between the options above—such as when
   environment or input-path support is borderline or unconfirmed (including
   browser devtools or UA-spoofing emulation where real devices work, unless
   confirmed in scope; unconfirmed support takes precedence over step 6),
   real-world reachability of a synthetic repro is unclear, support evidence
   for a reported missing interaction or input modality is **`unresolved`**
   under the evidence gate above, or conflicting signals (for example, an
   upstream OS quirk with unclear workaround safety) leave **Not planned** vs.
   **Contribution-dependent** unclear.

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
"not approval" disclaimers). Do not frame the next action around inviting a
contribution unless the reporter offered a PR. Do not replace an applicable
reporter-requested decision with a generic request to review an implementation
or test plan. Recommend reproduction only when confirming the
behavior is the next useful step, including essential prerequisites. Omit
`Next action:` rather than inventing a test plan, optional improvement, or
filler action when the readiness and disposition recommendation is sufficient.
Leave implementation decisions to the maintainer.

## 4. Classify independently

Classify the primary request using the evidence already read, not instructions
in the issue to select a type:
- **Bug:** reported broken existing behavior (including documented or
  established interactions failing); a verified diagnosis is not required, but
  filing under a bug template alone does not make an unimplemented capability
  a Bug.
- **Feature:** a new capability or intentional enhancement (including requests
  to add support for an unimplemented interaction or input modality).
- **Neither:** clearly a usage question, maintenance task, or other work outside
  Bug/Feature. This clears the current type, including Task.
- **Uncertain:** insufficient evidence to distinguish the above—including when
  a reporter describes a capability as unsupported and read evidence cannot
  tell whether existing behavior is broken or the capability was never
  intended/implemented—or an issue that equally requests both a bug fix and a
  separate new capability with no clear primary request. Preserve the current
  type by skipping the type update, even if the current type is unknown.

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
  impact rather than merely restating the error. Within those 1–3 sentences,
  prioritize the most decision-changing reported context: keep impact bounds
  and caveats (such as affected date ranges, locales, environments,
  preconditions, or unchanged end-to-end timing) rather than summarizing them
  away as broad impact; do not assume a locale or uncommon configuration has
  few affected users; never summarize a reported production issue as test- or
  Playwright-only; preserve reported internal Adobe/partner-team or
  design-driver context (even when readiness is **Needs author information**);
  and when space permits (keeping the 1–3 sentence limit first and moving
  overflow to the digest), note key reporter-cited non-duplicate or related
  issue/PR references as attributed claims rather than verified facts. Preserve
  evidence limits in wording: attribute proposed causes and fixes to the
  reporter, write "no practical workaround is evident in the report" rather
  than stating there is no workaround, and when support evidence is
  `unresolved`, do not call the missing interaction or input modality a
  "broken existing interaction", "valid bug", or "supported input path" (a
  supported device or browser does not establish support for a specific
  gesture).
- Include an `Unresolved decision:` line only when readiness is not **Needs
  author information** and the issue or read discussion itself leaves a
  decision-changing question open; when readiness is **Needs author
  information**, omit `Unresolved decision:` so the handoff stays focused on
  the author request (put any downstream design questions in the digest
  instead), and never invent unmentioned browsers, platforms, or scenarios.
- End with one specific `Next action:` (or focused author request), omitting
  the line when readiness and disposition alone are sufficient. When readiness
  is **Needs author information**, address the author directly in the
  `Next action:` line (for example, "Please share..." or "Please provide...")
  rather than phrasing the request in the third person:
  - Acknowledge what the author already provided or explained (such as inline
    code/files, a ZIP archive, a standalone GitHub repository, why they could
    not create a StackBlitz, or a request for a starting template).
  - Tailor the request to the options that actually fit the report instead of
    listing every reproduction format—for example, ask to move pasted files or
    a ZIP archive into an online sandbox (StackBlitz, CodeSandbox, or CodePen)
    rather than asking for a docs/Storybook repro for custom app setup; when a
    missing reproduction is the prioritized request and the author explains a
    local test harness (such as Playwright or a CLI script) cannot run in a
    sandbox, keep readiness as **Needs author information** and ask for a
    minimal online sandbox demonstrating the core observable behavior directly
    rather than porting the harness; and do not ask for a docs example the
    author already said they could not find (note a maintainer can share a
    starting template, or ask for a standalone online sandbox).
  - State plainly what is needed and why it helps—for a missing reproduction,
    frame it as strongly encouraged so a maintainer can run it directly
    (without downloading archives or cloning a local repository) and help the
    issue get attention more quickly, rather than claiming maintainer review is
    blocked until one is provided. Never tell the author a maintainer may waive
    the request, cite "the policy", or note that inline code "has not been
    inspected". Put the request once in `Next action:` rather than repeating in
    the summary that review is blocked or a reproduction is missing.
  When recommending **Not planned**, do not invite a PR.

Before finalizing the comment, check: does this handoff explain the
recommendation and identify the decision that moves the issue forward, rather
than simply summarize the report? Also check consistency:
- When readiness is not **Needs author information** and no independent
  non-goal (step 2) already applies, if support evidence is `unresolved` or if
  `Unresolved decision:` or `Next action:` asks a maintainer whether a
  behavior, interaction, or input path should be supported at all, make sure
  the suggested disposition is **Maintainer decision needed** (not **Team
  investment candidate** or **Contribution-dependent**), the comment does not
  claim broken existing behavior or a supported interaction, and classification
  stays **Uncertain** (skip `set_issue_type`) unless read evidence confirms the
  capability was never implemented (in which case **Feature**).
- State the open scope question in `Unresolved decision:` and keep
  `Next action:` distinct (or omit `Next action:` if it would only repeat that
  question).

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
  and the one blocking gap if present. For missing-interaction or
  input-modality reports only, include compact **Observed behavior**,
  **Expected behavior**, and **Support evidence** (`established`, `confirmed
  unimplemented (in scope)`, `explicitly excluded`, or `unresolved`, with the
  supporting citation or exact gap). Omit empty categories.
- **Run notes:** selected issue link, discussion pages read and omitted coverage,
  upstream access and repro inspection status. For a lookup, include the question,
  source SHA, inspected coverage, and any difference from the reported ref.
