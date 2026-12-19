---
name: plan
description: Turn a resolved design into an ExecPlan, define acceptance criteria with proof methods, walk the human through it, and gate on approval. Writes the plan into the DevOS Throughline when one exists. Use when the user types /plan, asks to plan a feature or refactor, or as the DevOS plan stage after a grill.
user-invocable: true
argument-hint: "<feature, issue number, or what to plan>"
---

# Plan

Produce the plan of record for a piece of work: a detailed ExecPlan, a set of
acceptance criteria each with a recorded proof method, a human walkthrough, and
an explicit approval gate before any code is written.

## When to Use

- The user types `/plan` or asks to plan a feature, change, or refactor.
- Scope routed here (`grillable: false`, but the work needs a real plan).
- The DevOS grill stage finished and `next_action` points at `/plan`.

## Quick start

1. Read the inputs: the ask/issue, and — if a Throughline exists — its resolved
   `## Decision Ledger`. When `research/requirements.md` exists, read it too: an
   acceptance criterion derived from a requirement names that requirement ID, and a
   criterion built on a `pending` requirement says so. When `sketch.md` exists, write the
   criteria against its chosen layout, and name the Affordance each one serves.
2. Write an ExecPlan to `.tasks/<issue#>-<slug>/plan.md`.
3. Define acceptance criteria, each with a `proof_method`.
4. Walk the human through it and wait for approval before implementing.

## The ExecPlan format

The ExecPlan is the detailed living plan document. Follow the format guide at
`~/.claude/PLAN.md` (Claude Code) or `~/.codex/PLAN.md` (Codex) to the letter:
prose-first narrative, self-contained for a novice, with the mandatory living
sections — `Progress`, `Surprises & Discoveries`, `Decision Log`, and
`Outcomes & Retrospective`. Write it to the project at
`.tasks/<issue#>-<slug>/plan.md` — the same folder as the work's Throughline;
name the folder `<issue#>-<kebab-slug>` from the tracker issue, or `<slug>`
alone until one exists (rename when `/to-issues` creates it). `.tasks/` is
local working state: ensure the project's `.gitignore` lists it, adding the
entry if missing. If the guide is not present, still produce those sections;
do not invent a different shape.

The ExecPlan is the heavy detail. The Throughline is the lightweight control
file that points at it. They are different files in the same
`.tasks/<issue#>-<slug>/` folder and both are kept current.

## Process

### Step 1 — Gather inputs

Read the ask and the issue. If a Throughline exists at
`.tasks/*/throughline.md` with `status: in_progress`, read its
resolved `## Decision Ledger` — those decisions are settled and the plan must
honor them, not reopen them.

### Step 2 — Write the ExecPlan

Author or update `.tasks/<issue#>-<slug>/plan.md` per the format above. Break
the work into independently verifiable milestones. Record the design choices
you make in its Decision Log.

Fill the **Four Principles** section first: one line per principle naming what
it demands of this work, carried from the `/scope` sizing when one exists. The
build order then proves the first case by hand without blocking the rest — the
milestones follow from the "solve at scale" line, not the other way round.

The human-centered design line is the **blueprint position**: the Journey or
Loop the work moves, its stage, frontstage or backstage, and where it crosses
the line of visibility. Draw the full **Service Blueprint** (Step 6) by
default for every plan with a human Touchpoint. Skip it only for a one-file bug
fix or work with no human Touchpoint; those carry the one line instead. A bug
fix names both ends: the backstage fault and the frontstage Touchpoint where it
surfaces, which is where its proof drives. Work with no human Touchpoint writes
"no human Touchpoint — <why>".

Within each milestone, decompose the work into tasks sized **2–5 minutes** for
a competent agent. Each task names its **exact file paths** and ends with a
**one-line verification step** — a command to run or a thing to observe. A task
that cannot name its files is not ready: split it, or send the open question
back to design. Small tasks make sub-agent dispatch cheap to review and hard
to misinterpret.

### Step 3 — Sketch the seams before writing criteria

Decide **where** the feature will be proved before deciding what to prove. Doing
this after the criteria exist is how a feature ends up proved at five scattered
points instead of one good one.

Name the [Seams](~/.claude/LEXICON.md) the work will be tested at:

- **Prefer existing Seams to new ones.** A Seam the codebase already has is one
  the tests already reach.
- **Use the highest Seam possible.** If a new one is needed, propose it at the
  highest point you can — the higher it sits, the more behavior one proof covers.
- **Fewer is better; one is the target.** Say the count out loud, so a sprawl of
  five is visible as a choice rather than an accident.

Confirm the Seam list with the human before moving on. They know which surfaces
are stable and which are about to change; you do not.

### Step 4 — Define acceptance criteria with proof methods

Each `proof_method` below attaches to one of the Seams just confirmed. If a
criterion needs a Seam that is not on the list, that is a signal the sketch was
wrong — go back and revise it with the human rather than quietly adding a sixth.

For each user-visible behavior, write an acceptance criterion as a concrete,
checkable statement, and pair it with a `proof_method` — how it will be proven
at the prove stage. A UI change gets a Playwright or DOM assertion; an endpoint
gets an integration test; a pure function gets a unit test. Never write a
criterion without its proof method — that is the contract the prove stage runs
against.

Some criteria are genuinely a matter of taste — whether a layout reads right,
whether a flow feels smooth. Do not invent a brittle assertion for those. Record
their proof method as a **recorded clip** and let the prove stage hand the human
something to watch, per
[`~/.claude/rules/web/demo-recording.md`](../../rules/web/demo-recording.md).

**When the work touches a Surface, the criteria carry the design, not only the
logic.** This Skill's job is to turn *a resolved design* into an ExecPlan — so
first check that there is one. If `surface: true` and no design frame arrived
from `/idea-to-design` or a grill, **stop and get it** rather than planning
around the hole; a plan that never names the states is how design becomes a
finishing coat.

Write criteria for the things a user actually meets:

- the **Hierarchy** the screen establishes, and the primary **Affordance**
- the **Signifier** for each action, and the **Feedback** it gives
- the **Empty State** and the **Error State** — both are behavior, and both are
  where a Surface is most often unfinished
- what **Progressive Disclosure** hides, and what reveals it

Each still gets a `proof_method`, and for a Surface that means **driving the
flow in a browser** — a Playwright or DOM assertion, or a recorded clip for the
taste-based ones. **"Tests pass" is never proof for something a human looks at.**

### Step 5 — Map the work to issue records

Size the breakdown to the tier scope stamped — issue ceremony follows the work,
not the other way round:

- Trivial work (`tier: light`, `effort: low`) → no issue ceremony at all.
- A single-slice change → one issue record.
- Multi-slice or `tier: heavy` work → a tracker milestone grouping its issues.

Draft the breakdown as tracer-bullet Vertical Slices per the `/to-issues` rules
— thin end-to-end increments, not Layer slices. Each plan milestone (or group of
acceptance criteria) maps to one issue record carrying those criteria as its
acceptance criteria.

**Plan proposes; `/to-issues` mutates.** Approving the plan approves its
breakdown — there is no second review round. On plan approval (Step 8), publish
the breakdown through `/to-issues` immediately (create, or `sub-issues` under a
parent), create the milestone, and set it through `/to-issues update`. Never
mutate the tracker from `/plan` directly.
`/roadmap` stays the sequencing authority — consult it when the new issues need
prioritizing into existing work.

Record the mapping in the ExecPlan's `## Issue Map` section and keep it current
through execution: a work stage completing updates its mapped issue
(`/to-issues update`), and a verified completion closes it (`/to-issues close`)
with the proof evidence.

**Later slices never live only in the conversation.** A plan usually covers the
first Vertical Slice of a larger piece of work, and the grill that preceded it
settled decisions about slices two and three as well. Those decisions evaporate
the moment the session ends unless they are written somewhere durable *before
the approval gate*. For every later slice the conversation shaped:

- Post its decisions as a comment on that slice's tracker issue (`/to-issues
  update`), or create the issue when none exists. Lead the comment with the
  date and "do not re-decide", then the settled shape, the open knobs, and what
  the current slice must leave in place for it.
- Add a `## Later slices` section to the ExecPlan that names each later slice,
  links its issue, and states its dependency on the current slice.

The ExecPlan is local and gitignored; the tracker is the record that crosses
sessions and machines. A plan whose later slices exist only in chat is not
ready for the approval gate.

Observed failure this guards against (Cornerstone #164, 2026-10-28): slice 1
was planned in full while the slice 2 and slice 3 decisions — the career-prior
knob, the two-blend-then-combine shape — existed only in the conversation
until the human asked where they were.

### Step 6 — Walk the human through it

Present the plan as a walkthrough, not a wall of text:

- A one-line recap of the settled decisions (from the Decision Ledger).
- The approach and the milestones, in order.
- The **Service Blueprint** (default per Step 2), via `/diagram` (the
  editorial diagram-design page by default; `md` only when the user asks for a
  quick in-chat sketch). Four lanes, top to bottom: user actions, frontstage,
  backstage, support. Loops are return arrows or a stated return; each Seam is
  marked where it crosses the line of visibility. Save it beside the plan as
  `.tasks/<issue#>-<slug>/blueprint.html`. **Show it inline**: when
  `ORCA_CHAT_SCRATCH_DIR` is set (an Orca chat), copy the HTML into that folder
  under a fresh name, drop any `min-height: 100vh`, and put
  `::orca-visual{file="<name>.html" title="Service blueprint"}` on its own line in
  the walkthrough. Elsewhere, render a PNG beside it and point at the file. When
  the blueprint is skipped, give the one-line blueprint position instead.
- The acceptance criteria, each beside its proof method (a `/table md` table
  reads well here).

### Step 7 — Offer a visual plan

After the walkthrough, propose rendering it as a visual plan with `/visual-plan`
— the richer review surface (inline diagrams, file-by-file map, annotated code,
wireframe/prototype canvas, commentable open questions) backed by the Plan MCP.

Offer it; don't force it. Reach for it when the work is UI-heavy, multi-file,
ambiguous, risky, or long-running, or when the human needs to compare and
approve a direction before code. Skip it for trivial, well-specified work whose
diff fits in one sentence. `/visual-plan` reuses this ExecPlan as its source, so
it builds the surface from the plan instead of starting over.

### Step 8 — Approval gate

Ask the human to approve, tweak, or reject. Do not start implementing until
they approve. This is the human-in-the-loop gate, and the only one — the plan is
the shape of the product, which is the human's side of the **Division of
Responsibility**; publishing it is the assistant's, so plan approval doubles as
breakdown approval. On approval, publish the issue
breakdown from Step 5 via `/to-issues` straight away, write the resulting
records into the ExecPlan's `## Issue Map`, and report what landed in one line.

## DevOS: write the plan into the Throughline

When a Throughline exists:

- Write the `acceptance_criteria` into the frontmatter — each entry an `id`, a
  `statement`, a `proof_method`, and `status: pending`.
- Write the human walkthrough (or a tight summary plus a pointer to the
  ExecPlan file) into the `## Plan Walkthrough` body section.
- On approval, set `next_action` to the implement stage and advance `stage`.
  If the human rejects, keep `stage: plan` and record why in the Decision
  Ledger.

Editing the Throughline is mechanical: change only what moved, keep the file
valid YAML, preserve everything else.

## Rules

- Follow the ExecPlan format guide; keep the mandatory living sections.
- Never record an acceptance criterion without its proof method.
- Never reach the approval gate with a later slice's decisions recorded only in
  the conversation — tracker comment plus `## Later slices`, every time.
- Never start implementing before the human approves.
- Plan proposes the issue breakdown; `/to-issues` is the only thing that
  mutates the tracker — and a closure only lands with verification evidence.
- The ExecPlan and the Throughline are both kept current; they do not duplicate
  each other — the Throughline points at the ExecPlan.
