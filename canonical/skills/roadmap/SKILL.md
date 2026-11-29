---
name: roadmap
description: Choose, prioritize, sequence, and reshape issue-tracker work across open issues, sub-issues, Projects, milestones, labels, priorities, and blockers. Use when deciding what to pick up next, reviewing a Kanban board, milestone, roadmap, or backlog, triaging blocked work, drawing the backlog as a dependency graph in Orca, choosing between open issue records, or grooming a backlog by walking its milestones, cycles, and issues for keep, update, or remove verdicts.
argument-hint: "[next|board|milestone|blocked|reprioritize|graph|review] [issue|milestone|project|owner/repo]"
disable-model-invocation: false
---

# Roadmap

Use this Skill to choose, prioritize, sequence, and reshape work. It answers "What should I pick up next?" and keeps the issue tracker, Project board, milestones, priorities, and blockers coherent.

## Boundary

- `/roadmap` chooses, prioritizes, sequences, and reshapes work.
- `/to-issues` creates, updates, and closes issue records.
- `/scope` decides whether to implement, plan, or grill.

Do not create new issue records from `/roadmap`. If new work needs to be captured, recommend `/to-issues` with the exact source or target issue.

## Invocation forms

Parse arguments positionally from the user's invocation.

- `/roadmap` or `/roadmap next` -> recommend the next issue record to pick up.
- `/roadmap board [project]` -> review Kanban or Project status and suggest board moves.
- `/roadmap milestone <milestone>` -> review milestone health, priority, risk, and next slices.
- `/roadmap blocked` -> identify blocked work, missing dependencies, and unblock steps.
- `/roadmap reprioritize [scope]` -> propose priority, milestone, status, or dependency changes.
- `/roadmap graph [owner/repo]` -> draw the open issues as a dependency graph and open it in Orca (see Graph).
- `/roadmap review [project]` -> walk every milestone, Cycle, and open issue record for a keep, update, or remove verdict, in batches (see Review).

If the user asks "what should I pick up next?", "what is the next slice?", "what should move next?", or "what is highest priority?", infer `/roadmap next`.

If the user asks to "clean up the backlog", "groom the board", "go through the issues", or "what can we cut?", infer `/roadmap review`.

## Process

### 1. Gather source-of-truth context

Read the project `LEXICON.md` first when present, then the project-flow Contract:

- `project-flow.md`
- `issue-tracker.md`
- `triage-labels.md`

Each one lives as a bundled default at `~/.claude/skills/project-flow-setup/defaults/<name>.md`. A repo-local `docs/agents/<name>.md` is an **Override** — when it exists it replaces the default of that name entirely. Read the Override where present, the default otherwise. Most repos have no Override, and that is the normal case, not missing setup.

When the `issue-tracker.md` in force names Plane as the tracker, also read the bundled `issue-tracker.plane.md` next to it and make every tracker call through its **Tracker verbs**. The GitHub default answers the same verbs, so the rest of this Skill reads the same for both.

The signal that a repo was never set up is the **absence of a `type:` label family**, not a missing doc — check it with the tracker doc's **Setup check** verb (GitHub: `gh label list --json name`). When there are no `type:` labels, run `/project-flow-setup` inline first and say so in one line; do not stop to recommend it. Skip the setup only when the user asked for a one-off answer.

Then read any additional project planning docs or active ExecPlans.

Use live issue-tracker data when available, through the tracker doc's **List** and **Read** verbs. Inspect open issues, recently closed issues when relevant, milestones, Project items, labels, assignees, blockers, parent/sub-issue relationships, and pull requests.

If the user named a specific Project, milestone, label, issue, or board column, scope the lookup there first.

**Check the label invariant as you read.** Every issue record carries exactly one
`type:` category and at most one state label (`needs-scope`, `needs-decision`,
`blocked`) — see the `triage-labels.md` in force.

Label hygiene is AFK bookkeeping: fix violations as a batch immediately —
missing or duplicate `type:` labels, legacy default labels (e.g. `enhancement`)
standing in for a `type:`, conflicting state labels — then report the batch in
one line before the ranking. Never park the fix as a recommendation for the
human to trigger.

Ask first only when the fix is genuinely ambiguous — a record whose two state
labels claim it is waiting on two different things, or whose `type:` cannot be
inferred from title and body — and rank the rest without waiting.

### 2. Build the work map

Group work by:

- ready now
- in progress
- blocked
- needs scope or product decision
- dependency chain continuation
- milestone-critical
- stale, duplicate, or likely closeable

Track useful metadata:

- issue reference and title
- parent issue and sub-issue progress
- milestone
- Project status or Kanban column
- priority field or priority label
- blocker and blocked-by links
- recency and verification status
- expected next workflow: `/implement`, `/scope`, `/to-issues update`, or `/to-issues close`

### 3. Rank next candidates

Prefer work that is:

- unblocked and ready to execute
- part of an active dependency chain
- high priority or milestone-critical
- small enough to complete as a Vertical Slice
- already well specified with acceptance criteria
- likely to reduce uncertainty or unblock more work

Deprioritize work that is blocked, stale without evidence, too broad, missing acceptance criteria, or better handled by `/scope` first.

### 4. Recommend the next move

Answer with a short ranked list. For each candidate, include:

- **Issue**: rich issue reference
- **Why now**: priority, dependency, milestone, or risk reason
- **Next workflow**: `/implement`, `/scope`, `/to-issues update`, or `/to-issues close`
- **Confidence**: high, medium, or low
- **Caveat**: only if there is a real blocker or assumption

Always include one clear recommendation at the top. If nothing is ready, recommend the smallest unblock step.

### 5. Apply reshape actions

Non-destructive reshapes are yours to make. Apply them, then report them in one line — do not stage them for approval.

Reshape actions that proceed without asking:

- move issue records between Kanban columns
- set or change priority fields
- add or change milestones on issue records
- mark blockers or related issues
- move work into a parent/sub-issue hierarchy
- add comments that explain sequencing

Ask first only when the reshape crosses into the human's side of the **Division of Responsibility** — changing direction or destroying work:

- dropping work out of a milestone the human set
- reversing a prioritization the human made explicitly
- anything that reshapes product direction rather than sequencing it

Closures stay out of scope either way: identify issue records that should close and route them through `/to-issues close`.

## Graph

`/roadmap graph` is a view, not a ranking. One script does the whole job:

```bash
python3 scripts/backlog-graph.py [owner/repo] --open    # scripts/ sits next to this SKILL.md
```

1. It reads every open issue through `gh`: title, URL, milestone, labels, open blockers, parent, sub-issues. It never writes to GitHub. It is GitHub-only: on a Plane repo it reads the GitHub twins, which carry state, labels, and parents but not blockers yet.
2. One node per open issue. Red = blocked (an open blocker, or the `blocked` label). Amber = `needs-decision` or `needs-scope`. Green = ready.
3. Solid edge = blocker → blocked. Dashed edge = parent → sub-issue. Edges to closed issues are dropped.
4. It builds the page with `scripts/build-diagram.py` (vendored vis-network) and writes `<cwd>/.exports/backlog/<repo>.html`. Add `.exports/` to the repo's `.gitignore` if missing.
5. `--open` opens the page as a tab in Orca's embedded browser, scoped to the repo's worktree. Without the `orca` CLI, give the printed path.
6. Click a node for status, labels, milestone, and link. Double-click opens the issue on GitHub.

Report the script's count line (open, ready, waiting, blocked, links) and the path. Zero links means the tracker has no blocked-by or sub-issue relations recorded yet; `/to-issues` adds them. Offer the graph in one line after `/roadmap blocked` or `/roadmap board` when the repo has links. Re-run after the tracker changes; never edit the HTML.

## Review

`/roadmap review` grooms the backlog. It gives every open container and issue record a verdict: **keep**, **update**, or **remove**. It does not rank; `/roadmap next` ranks.

The pass exists so the human can see the board and judge the planned work. A verdict the human cannot understand is useless, so every line explains what the work is before it gives the verdict.

### Order

1. Read the open records with the tracker doc's **List** verb. Read container membership with its **Milestone** verb, and with its **Cycle** verb when the tracker has Cycles (the GitHub doc says it has none; skip that step).
2. Review the containers first: milestones, then Cycles. A container verdict changes the verdicts of its records.
3. Review the records next, grouped by container in container order. Records with no container come last, grouped by theme.

### Board brief

Open the pass with a brief of the board, before Batch 1. Keep it under 10 lines:

- What the project is for, in one sentence.
- Counts: open records, and how many are in progress, blocked, waiting on the human, or not yet scoped.
- What is moving now: the in-progress records and the current Cycle, if any.
- The containers, each with one sentence on what it delivers and how far along it is.
- The themes of the records with no container, for example "7 evaluations of outside tools".
- The signals that drive the verdicts: records that look shipped but are still open, records in progress but untouched for 30 days or more, records untouched for 90 days or more, and dates that have passed.

### Batches

Show about 10 records per batch, under the container name. Each record gets:

1. The rich reference.
2. Its age: when it was opened and when it was last touched, in plain units ("opened 2 months ago · last touched 9 weeks ago"). Last touched is the newest of a commit that names the record (`git log -1 --format=%cs --grep`), a comment, or a state change by a person. A bulk import or a mirror write is not a touch. The tracker doc's **Age** verb says where the true dates live.
3. 1-2 plain sentences on what the work is and where it stands. Read the body to write them; never restate the title. Name what the work does for the user or the project, what it waits on, and what is already done.
4. The proposed verdict, a one-line reason, and the evidence.

A container line gives the age of its oldest record and the last touch of its newest.

- **keep** — no change.
- **update** — name the exact change: title, description, priority, state, milestone, Cycle, labels, parent, or blocker. A duplicate closes as not planned, with a comment that links the record it duplicates.
- **remove** — close it. Close as completed when the evidence shows the work shipped, with that evidence as the closing comment (Verified Closure). Otherwise close as not planned. Delete only when the human says "delete". A removed container retires through the Milestone or Cycle verb; its open records keep their own verdicts.

Evidence is what you checked: the last update date, a commit that names the record (`git log --grep`), code that already ships the behavior, a duplicate, or a removed container. With no evidence either way, propose keep and say "no evidence".

**Quick wins.** Tag a record `quick win` when it is open, unblocked, has no open decision, and fits one S or M commit at the Quote Every Add rates (about 6-15 active minutes). Put the tag and the size on the verdict line. When the pass ends or stops, list every quick win found so far, ranked by what each one fixes or unblocks, so the human can pick one up next.

The human answers only the lines they disagree with. A line they do not mention takes its proposed verdict.

### Apply each batch

The human's answer to a batch is the approval. It covers the removals and milestone drops that step 5 of the Process would otherwise ask about. Apply the batch before you show the next one:

- field changes (priority, state, milestone, Cycle, labels, parent, blocker): apply them here as reshape actions.
- title or description edits: `/to-issues update`.
- removals: `/to-issues close`, with the evidence or the human's reason as the closing comment.

Report each batch in one line, then show the next: `Batch 2/6: kept 6, updated 3, removed 1.` The human can stop after any batch; applied batches stay applied. When the pass ends or stops, give one count line for the whole pass and name the first container not yet reviewed.

### Batch shape

```
Batch 2/5 — milestone "Upstream provenance" (3 open)
Notices when a Skill copied from another repo changes upstream.

1. [#12 Drift check cron](https://tracker/issue/12) · opened 3 weeks ago · last touched 3 weeks ago
   Runs the upstream drift check every night and posts what moved. Nothing is built yet; it waits on #4.
   → keep — next in the milestone plan.
2. [#9 Pin report colors](https://tracker/issue/9) · opened 2 months ago · last touched 6 weeks ago
   Colors the pin report so a behind source stands out from a current one.
   → remove (shipped) — commit a1b2c3d "feat(pins): color the report".
3. [#4 Vendored skill list](https://tracker/issue/4) · opened 2 months ago · never touched
   Lists every copied Skill with its source repo, so the drift check knows what to watch.
   → update: priority p3 → p2, quick win (S) — it blocks #12.

Answer only the lines you disagree with.
```

## Output shapes

### Next work

```
Recommended next:
- Issue: [#123 Short title](https://tracker/issue/123)
- Why now: unblocked P1 work that continues the active milestone dependency chain.
- Next workflow: `/implement #123`
- Confidence: high
```

### Board or milestone review

```
Board read:
- Ready: 3 issue records, 1 high-priority candidate
- Blocked: 2 issue records, both waiting on #120
- At risk: Milestone Beta has 4 open issue records and 1 unclear dependency

Applied:
- Moved #123 from Backlog to Ready.
- Added #125 to Milestone Beta.

Asking first:
- Dropping #127 from Milestone Beta reverses your sequencing call — confirm?
```

## Rules

- Use the project's Lexicon terms from `LEXICON.md`.
- Prefer live issue-tracker truth over memory or stale summaries.
- Keep recommendations grounded in visible issue records, milestones, Project fields, and blockers.
- Do not create new issue records.
- Do not close issue records. Route closures through `/to-issues close`.
- Apply non-destructive reshapes without asking; report them after in one line. Ask only for direction-changing or destructive reshapes.
- Do not run implementation. Route ready work through `/implement`.
- Do not overfit to priority alone; include dependency and milestone context.
