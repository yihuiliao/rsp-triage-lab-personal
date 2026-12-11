# PR triage output guide

Use this guide **after** locking in the PR outcome (Gates 1–7) and whether to
request `waiting for author` under `.github/triage/pull-requests.md`.

Skip this entire guide for ignored draft PRs (`is_draft === true`) and
unsigned-CLA PRs handled deterministically before the AI run.

## 5. Write the lab comment

Write a short, scannable handoff in plain English (~80–140 words, allowing
slightly more only for material caveats). Use **short, direct sentences**—avoid
packing 4+ clauses into one sentence. Put each section in its own paragraph
separated by a blank line—never collapse the comment into one paragraph (omit
optional paragraphs that do not apply).

For **`Needs author action`**:

```markdown
**Needs author action** (<likely area/packages>).

**Action needed from author:** <One clear, direct request ("Please ...") for the single highest-leverage blocker and why it blocks review.>

<Optional 1–2 short sentences: concise PR context, secondary Gate 2 blocker, or on Gate 2 at most one concise attributed Gate 4 heads-up.>
```

For **`Needs policy/design decision`**, **`Assessment incomplete`**, and
**`Ready for maintainer review`**:

```markdown
**<Outcome>** (<likely area/packages>).

<1–3 short, direct sentences: concise purpose, decisive policy/readiness reason, and any non-blocking reviewer flags or high-risk/security/core-layer focus notes.>

**Decision needed:** <Only for Needs policy/design decision — exact API, design, or policy question.>

**Next action:** <One specific maintainer decision or reviewer focus.>
```

### Section rules
- **`Needs author action` (Gates 2, 3, or 5):**
  - Make the required author step unmistakable at a glance ("Please ...").
  - Do not turn `**Action needed from author:**` into a multi-item checklist;
    mention any secondary active Gate 2 blocker briefly in the optional context
    paragraph.
  - On Gate 2 bounces only, if a material Gate 4 concern is already evident
    (e.g., an acknowledged spec/native-behavior deviation, disclosed a11y
    trade-off, or unagreed candidate public API), you may add **at most one
    concise attributed heads-up sentence** without adding a second author ask or
    implying it is already decided.
  - Keep future reviewer-risk previews and subtle implementation/test-assertion
    catches in the **digest only** on any `Needs author action` bounce so the
    comment stays focused on what the author must do.
- **`Needs policy/design decision` (Gates 1 or 4):**
  - Name the exact policy boundary, API/design choice, or unresolved contract
    question in `**Decision needed:**` (never flag an entire directory
    generically). Include userland/layer alternatives when evident.
  - Never claim agreement or approval—even when linked discussion looks aligned,
    maintainers own final sign-off.
- **`Ready for maintainer review` (Gate 7) & `Assessment incomplete` (Gate 6):**
  - State the PR's purpose and readiness reason concisely without re-narrating
    the full diff.
  - Call out high-risk review focus directly in the summary and `**Next
    action:**` when applicable (apparent security fixes, shared core/interaction
    layers or state machines, lifecycle/state-invalidation/a11y hazards, large
    coherent PRs, or non-blocking flags such as merge conflicts, lint-only CI
    failures, pending checks, or untested OS/browser/AT pairings).
  - For `Assessment incomplete`, name the exact inspection/coverage gap and the
    focused review needed.

### Comment hygiene
- **Omit passing CI / passing check counts:** do not say "CI reports passing" or
  recite passing check counts (GitHub already shows passing checks). Mention CI
  or CLA checks only when failing, pending, cancelled, or unavailable.
- **No raw signal tokens or verbose citation noise:** keep raw `pr-signals.json`
  field names and enums (such as `mergeable_state`, `api_surface_candidate`,
  `linked_issue_status`, `touches_core_paths`, `ci_failing`, `files_truncated`),
  full 40-character commit SHAs, and line-range citations in the **digest**, not
  the comment. Prefer symbol names or file basenames (`HiddenSelect.tsx`,
  `useDisclosure`) over full `packages/...` paths unless needed to disambiguate.
- Do not repeat label metadata, announce label actions, narrate policy rules or
  gate order ("Gate X precedes Gate Y"), add boilerplate approval disclaimers
  ("this is not implementation approval"), or append routine access/verification
  bookkeeping. Inspection status belongs in the digest unless decision-changing.
- Do not mention or link to the digest, artifacts, or Actions run in the comment
  body; leave the generated footer unchanged.

## 6. Write the digest

Use the workflow's report path and 350-word limit, with three sections:
- **Decision:** outcome (and whether `waiting for author` was requested),
  prior-alignment check result (including `linked_issue_status`), decisive
  policy or readiness reason, non-blocking reviewer flags or high-risk focus
  notes (plus Gate 2/3/5 digest-only notes and caveats), next action, and any
  incomplete-assessment caveat.
- **Evidence / signals:** concise summary of `pr-signals.json` (deterministic
  blockers, flags, diff stats, touched packages and `touched_areas`,
  non-passing/unavailable/truncated checks and reviews, advisory API candidate
  verification), minimal PR/comment/diff/linked-item citations (including full
  source paths, SHAs, and line ranges when an upstream lookup ran), and
  attributed claims. Omit empty categories and routine passing-CI counts.
- **Run notes:** selected PR link, discussion/review/diff pages and linked items
  (issues or prior PRs) read, omitted coverage, and upstream access status.
