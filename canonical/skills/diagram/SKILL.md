---
name: diagram
description: "Render a diagram — `/diagram html` (the default) for an editorial static HTML + SVG diagram via the diagram-design Skill, `/diagram md` for an in-chat ASCII sketch plus a Mermaid picture. Use when explaining architecture, a pipeline, a user flow, a sequence, a state machine, or any nodes-and-edges structure, especially when bringing the user along on something they are not yet deep in."
argument-hint: "[md|html] [kind] <what to diagram>"
---

# /diagram — ASCII + Mermaid sketch, or an editorial diagram page

The user learns visually. When you explain a structure or a process, show it as a diagram
instead of (or alongside) prose. Two fidelities: a sketch that lands in the chat, and a
built artifact someone else can open.

## Invocation

```
/diagram            <what>   → html (the default; see below)
/diagram md         <what>   → ASCII in chat + auto-rendered Mermaid picture
/diagram html       <what>   → call the diagram-design Skill (see below)
```

You may name a `kind` after the mode: `flow` (default), `architecture`, `sequence`,
`state`, `er`, `mindmap`, `roadmap`. The kind drives layout and node vocabulary, not a
separate tool.

## The Diagram Model (`md` mode)

Author the structure once as nodes + edges; `md` mode renders from this. diagram-design
does **not** — it picks a type and authors its own SVG.

```json
{
  "title": "Setup Wizard pipeline",
  "kind": "architecture",
  "nodes": [
    { "id": "cli", "label": "cli.ts", "group": "entry", "description": "Parses flags + prompts into a SetupProfile.", "meta": { "stage": 1 } }
  ],
  "edges": [
    { "from": "cli", "to": "manifest", "label": "SetupProfile", "description": "Hands the parsed profile to manifest resolution." }
  ]
}
```

- `id` is referenced by edges. `label` is the visible name. `group` is an optional
  category (a Mermaid subgraph or class). `description` and `meta` are notes for you;
  carry them into the prose around the sketch, since Mermaid has no tooltip.
- Edge `label` is the relationship, drawn on the arrow.

## Mode Selection (bare `/diagram`)

Default to **`html`** — the diagram-design page is the user's chosen default
(2026-11-29: "use diagram-design by default"). Choose **`md`** only when the user names it,
or when a calling Skill asks for an in-chat sketch by name (e.g. `/wym`'s sandwich). After an
`html` build, also give a short ASCII outline in chat so the shape lands without opening a file.

## `md` Mode — ASCII in chat + Mermaid picture

Do BOTH, every time:

1. **Print an ASCII/Unicode sketch inline** so the user sees the shape immediately in the
   chat. Use box-drawing characters; keep it scannable. Conventions:
   - Boxes: `┌─┐ │ │ └─┘`  · Flows: `──▶`  `──┤`  · Trees: `├──` `└──`
   - Lead each box with the node label; keep it to the essential nodes if the graph is large.
2. **Write the Mermaid source** to `<cwd>/.exports/diagram/<slug>.mmd`, generated from the
   model by `kind`:
   - `flow` / `architecture` → `flowchart TD` (or `LR`): `cli["cli.ts"] --> manifest["manifest.ts"]`
   - `sequence` → `sequenceDiagram` with `A->>B: label`
   - `state` → `stateDiagram-v2`
   - `er` → `erDiagram`
   - `mindmap` → `mindmap`
   Put edge labels on the arrows (`A -->|SetupProfile| B`).
3. **Render and open the Mermaid picture** (the user chose auto-open): if `mmdc` is on PATH,
   run `mmdc -i <slug>.mmd -o <slug>.svg` then `open "<slug>.svg"`. If `mmdc` is missing
   or the browser renderer fails, skip the picture, keep the `.mmd`, and tell the user it is
   ready to preview (VSCode Markdown Preview Enhanced / Mermaid Chart render it).

`.exports/` is the shared generated-output root for visual skills (`table/`,
`diagram/`, `figure/`). If the project does not ignore it, add `.exports/` to its
`.gitignore` — one entry covers every visual skill.

## `html` Mode — call the diagram-design Skill

**Call the Skill tool with "diagram-design" and hand it the subject.** Do not restate its
contract here; it owns type choice, layout rules, the style guide, and its own checks
(`scripts/self_check.py`, `scripts/verify_geometry.py`).

- **Static by design.** The page is one HTML file with inline SVG and no JavaScript: no pan,
  zoom, or drag. That was accepted (2026-11-29) for the visual quality. If a reader truly
  must rearrange nodes, say so and stop; do not hand-roll a graph library.
- **Style.** The shipped skin (jet-black and tangerine) is the chosen default. At its
  first-run style-guide gate, answer **(e) keep default** unless the user names a brand or
  a saved profile.
- **Output.** Write to `<cwd>/.exports/diagram/<slug>.html` unless the user names a home,
  then open the path (`xdg-open` Linux, `open` macOS) and report it. `/export-diagram` adds
  SVG, PNG, or PDF next to it. PNG and PDF need Python Playwright; when `import playwright`
  fails, run the helper as `uv run --no-project --with playwright==<v> python -I <script> …`,
  where `<v>` is the release whose browser build is already in `~/.cache/ms-playwright`
  (1.62.0 → build 1234). No install, no browser download.
- **Imports.** A Mermaid, draw.io, Excalidraw, or PlantUML source → `/import-mermaid`,
  `/import-drawio`, `/import-excalidraw`, or `/import-plantuml`.

diagram-design is a **fetched External Source**, not a local Skill. If it is missing, the
`diagram-design` entry in `manifests/install.yaml` was disabled — re-enable it and re-run
the wizard rather than hand-rolling a replacement.

### `kind` mapping

| `/diagram` kind | diagram-design type |
|---|---|
| `architecture` | architecture (or high-level, deployment, layers) |
| `flow`, process, pipeline | flowchart, process, swimlane, or data flow |
| `sequence` | sequence |
| `state` | state machine |
| `er` | ER / data model, or database schema |
| `mindmap` | tree or nested |
| `roadmap` | Gantt, timeline, story map, or dependency graph |

It has 52 types in all; let it pick when the shape fits a type outside this table.

## Living Diagrams (committed, update-on-change)

Some diagrams are durable project surfaces — an architecture map that tracks reality. For those:

- **Commit the HTML** in the project (e.g. `docs/architecture/<name>.html`), not in
  `.exports/diagram/`. The file is plain SVG markup, so an edit diffs cleanly.
- **Update loop**: whenever the underlying facts change (an issue closes, a component
  lands), edit the diagram in the same pass — a stale living diagram is worse than none.
  Note the update trigger in the project's CLAUDE.md or memory so future sessions keep it current.
- A live, clickable **issue backlog graph** is `/roadmap graph` (it keeps its own
  vis-network builder), not this skill.

## Behavior

- No confirmation prompts. `/diagram md X` → sketch + Mermaid immediately. `/diagram html X`
  → build, open, report path.
- This skill is for *communicating structure*. It does not analyze a codebase for you —
  it renders the model you give it. (For deep code-graph extraction, that is a different
  job; this is the lightweight "show me what we're building" view.)
- Reach for `/diagram` (html by default) proactively when explaining architecture, a pipeline, a user
  flow, or a sequence — especially when the user is working on something they are not yet deep in.
