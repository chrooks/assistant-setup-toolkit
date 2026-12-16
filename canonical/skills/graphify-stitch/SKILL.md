---
name: graphify-stitch
description: "Stitch cross-layer edges into a Graphify knowledge graph so one flow can be followed from a frontend call through its HTTP route to the database table it touches. Reads a repo-local .graphify-stitch.yaml of join rules and injects edges into graphify-out/graph.json after each `graphify update`. Use when a repo has graphify-out/ and `graphify path` or `graphify affected` stops at an HTTP call, a queue, or a table; when adopting Graphify stitching in a new repo; or when the user says 'stitch the graph', 'connect frontend to backend in graphify', or 'graphify can't cross HTTP'."
argument-hint: "[adopt | run | hook | diagram]"
---

# graphify-stitch

Graphify links code by imports and calls, so `graphify path` and `graphify affected`
stop where a flow leaves the language: an HTTP request, a database query. This
Skill adds those missing edges from rules a repo declares, and keeps them after
every rebuild.

The script is `scripts/stitch.py`, next to this file. It needs Python 3 and PyYAML.

## How a rule works

A rule names a `relation`, a `source` side, and a `target` side. Each side has a
file `glob` and a `regex` with one capture group: the join key. Every source match
whose key equals a target key becomes one edge, from the graph node that holds the
source match to the node that holds the target match.

```yaml
rules:
  - relation: http_calls          # edge label in the graph
    normalize: path               # optional: path | lower
    source:
      glob: frontend/lib/api.ts   # fnmatch over `git ls-files`; `*` crosses `/`
      regex: '[`"''](/api/[^`"''?\s]*)'
    target:
      glob: backend/api/*.py
      prefix: 'url_prefix\s*=\s*"([^"]*)"'   # optional: first capture in the file, prepended to each key
      regex: '\.route\(\s*"([^"]*)"'
      anchor: next                # optional: enclosing (default) | next
```

- `normalize: path` makes a client URL and a server route spell the same key:
  `${id}` and `<id>` both become `{}`, and a query string or trailing slash drops.
- `anchor: enclosing` picks the last graph node that starts at or before the match
  line (the function the call sits in). `anchor: next` picks the first node at or
  after it (the function under a route decorator).
- Each run removes every edge tagged `_origin: "stitch"` and adds the current set,
  so a re-run leaves the edge count unchanged.
- The run prints each rule's edge count and up to five unmatched source keys. An
  unmatched key is a regex or normalize gap, or a call with no server route.

## Adopt it in a repo

1. Build the graph once if `graphify-out/graph.json` is missing: run `/graphify`.
2. Write `.graphify-stitch.yaml` at the repo root, one rule per layer crossing.
   Start from the example above.
3. Run `python3 <this skill>/scripts/stitch.py` from the repo root. Read the
   counts; fix any rule with zero edges or many unmatched keys, then run it again.
4. Check one known flow: `graphify path "<client function>" "<route function>"`
   shows a one-hop path through the stitched relation.
5. Install the hook: `python3 <this skill>/scripts/stitch.py --install-hook`.
   It appends a post-commit block that runs `graphify update .` and then the stitch
   in the background, logging to `~/.cache/graphify-stitch.log`. Linked worktrees
   skip it.
   - Do not also run `graphify hook install`. Its post-commit rebuild runs detached,
     finishes after the stitch, and rewrites the graph without the stitched edges.
     The installer refuses when it finds that hook; run `graphify hook uninstall`.
   - `graphify watch` rewrites the graph the same way. Re-run the stitch after it.
6. Paste the guidance block below into the repo's CLAUDE.md `## graphify` section,
   with the repo's own relation names.

## Guidance block for a repo's CLAUDE.md

```markdown
- Stitched edges cross the layers Graphify cannot see. `<relation>` links
  `<source layer>` to `<target layer>` (rules in `.graphify-stitch.yaml`). So
  `graphify path "<client fn>" "<route fn>"` follows a flow across HTTP and the DB.
- For change impact, run `graphify affected "<node>" --depth 3`. Stitched relations
  are not in its default set: add `--relation <relation>` for each one, plus
  `--relation calls --relation imports`.
- `affected` needs a unique seed. When a label repeats (a table created in several
  migrations), pass the node id from `graphify explain` or graph.json.
- Ask narrow questions; a broad `query` truncates and the answer is often in the cut.
```

## Diagram mode

`/graphify-stitch diagram` (or "diagram this repo's architecture") draws one
system-level architecture diagram from the stitched graph. `scripts/diagram_digest.py`
rolls code nodes up into systems and counts the edges between them; diagram-design
redraws that digest. Rationale, document, and concept nodes never count.

1. **Graph.** `graphify-out/graph.json` missing → run `/graphify` first.
2. **Stitch config.** `.graphify-stitch.yaml` missing or no stitched edges in the
   graph → run "Adopt it in a repo" above. Without stitching, the diagram shows no
   arrow across HTTP or into the database.
3. **Group map.** The `diagram:` section of `.graphify-stitch.yaml` maps file globs
   to systems. Missing → run `diagram_digest.py --propose`, show the proposal, and
   ask the user once to confirm, rename, or merge systems. The names are their
   call. Save the answer under `diagram:`.
   ```yaml
   diagram:
     exclude: ["*/tests/*", "docs/*"]   # never drawn; counted in the ledger
     min_count: 20                      # thinner arrows go to the faint list
     systems:                           # first matching glob wins: list narrow before broad
       - {name: API client, container: Frontend, glob: frontend/lib/api.ts}
       - {name: Frontend lib, container: Frontend, glob: frontend/lib/*}
   ```
4. **Digest.** From the repo root run `python3 <this skill>/scripts/diagram_digest.py`.
   It prints systems, containers, arrows, hubs, budget flags, faint edges, and a
   fidelity ledger. Each stitched relation is its own arrow; all other relations
   between a pair fold into one `code` arrow, with the split listed. Unmapped code
   shows up in the summary: add it to a system or to `exclude`, then run it again.
5. **Redraw.** Hand the digest to `/diagram-design` as an import (§11, "Extract,
   don't render"): Architecture type, HTML, containers as groups, every arrow
   labeled `relation · count` from the digest, stitched arrows visually distinct.
   Over the edge budget → merge back-and-forth pairs or move a thin arrow to a
   footnote; never invent an arrow or a count. Report the fidelity ledger with
   each drawn arrow tied to its digest row. Save as
   `docs/diagrams/architecture.html`.
6. **Prove.** Serve the file on a URL the user's browser can open, drive it
   headless, and confirm each arrow label matches the digest.

On a second run, steps 1-3 pass silently; start at the digest. The same graph
and map give the same digest, byte for byte.

## Gotchas

- Graphify stores the graph undirected, so `affected` decides an edge's direction
  from node order, not from the stored source and target. It can miss a hop that
  is in the graph. When an expected caller is missing, confirm it with
  `graphify path`.
- A source key that matches several targets links to all of them. A frontend URL
  served by GET and DELETE routes on one path links to both functions.
- The enclosing anchor uses line order only; a nested function defined earlier in
  the same function can claim the match.

## Test

`python3 scripts/test_stitch.py` builds a tiny repo and graph in a temp dir, stitches
it twice, and checks the edges and the idempotency.
`python3 scripts/test_diagram_digest.py` digests a 3-system fixture graph and checks
the arrows, the fidelity ledger, `--propose`, `min_count`, and a stable re-run.
