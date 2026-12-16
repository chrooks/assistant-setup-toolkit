#!/usr/bin/env python3
"""Roll a Graphify graph up into a system-level architecture digest.

Reads the `diagram:` group map in `.graphify-stitch.yaml`, maps every code node
to a system by its source file (first matching glob wins), drops rationale,
document, and concept nodes, and counts the edges that cross two systems, per
relation. Prints the digest shape the diagram-design import flow reads: nodes,
edges, containers, hubs, budget flags, plus a fidelity ledger that accounts for
every graph edge of each relation.

Usage:
  diagram_digest.py [--root DIR] [--config FILE] [--graph FILE] [--json]
  diagram_digest.py --propose [--root DIR] [--graph FILE]

Group map:
  diagram:
    exclude: ["*/tests/*"]            # fnmatch globs; `*` crosses `/`
    systems:
      - name: API routes
        container: Backend            # optional
        glob: backend/api/*           # a glob or a list of globs
"""
import argparse
import fnmatch
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

MAX_NODES = 9          # diagram-design node budget
MAX_EDGES = 12         # diagram-design edge budget
SHOWN = 5
MIN_PROPOSED_NODES = 10
TEST_GLOBS = ["*/tests/*", "*/test/*", "*/__tests__/*", "*.test.*", "*.spec.*"]
EXCLUDED, UNMAPPED = "(excluded)", "(unmapped)"
CODE = "code"          # label for folded imports/calls/references arrows


def load_group_map(path):
    try:
        import yaml
    except ImportError:
        sys.exit("diagram_digest: PyYAML is missing; install it with `pip install pyyaml`")
    if not path.exists():
        return None
    with open(path, encoding="utf-8") as fh:
        diagram = (yaml.safe_load(fh) or {}).get("diagram")
    if not diagram:
        return None
    systems = diagram.get("systems")
    if not isinstance(systems, list) or not systems:
        sys.exit(f"diagram_digest: {path} `diagram:` has no `systems:` list")
    for s in systems:
        if "name" not in s or "glob" not in s:
            sys.exit(f"diagram_digest: a system in {path} is missing `name` or `glob`")
        s["glob"] = [s["glob"]] if isinstance(s["glob"], str) else s["glob"]
    return {"exclude": diagram.get("exclude") or [], "systems": systems,
            "min_count": int(diagram.get("min_count", 1))}


def matches(path, globs):
    return any(fnmatch.fnmatch(path, g) for g in globs)


def code_nodes(graph):
    return {n["id"]: n for n in graph["nodes"]
            if n.get("file_type") == "code" and n.get("source_file")}


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def build(graph, group_map):
    nodes = code_nodes(graph)
    container = {s["name"]: s.get("container") for s in group_map["systems"]}
    cache = {}

    def system_of(path):
        if path not in cache:
            if matches(path, group_map["exclude"]):
                cache[path] = EXCLUDED
            else:
                cache[path] = next((s["name"] for s in group_map["systems"]
                                    if matches(path, s["glob"])), UNMAPPED)
        return cache[path]

    sys_of = {nid: system_of(n["source_file"]) for nid, n in nodes.items()}
    sizes = Counter(sys_of.values())
    unmapped = Counter("/".join(nodes[nid]["source_file"].split("/")[:2])
                       for nid, s in sys_of.items() if s == UNMAPPED)

    # Stitched relations keep their own arrow; every other relation between a
    # pair folds into one `code` arrow, with the per-relation split kept.
    stitched = {l.get("relation") for l in graph["links"] if l.get("_origin") == "stitch"}
    arrows = Counter()
    split = defaultdict(Counter)
    ledger = defaultdict(Counter)
    for link in graph["links"]:
        rel = link.get("relation", "?")
        src, tgt = sys_of.get(link["source"]), sys_of.get(link["target"])
        ledger[rel]["graph"] += 1
        if src is None or tgt is None:
            ledger[rel]["non-code"] += 1
        elif {src, tgt} & {EXCLUDED, UNMAPPED}:
            ledger[rel]["excluded/unmapped"] += 1
        elif src == tgt:
            ledger[rel]["one system"] += 1
        else:
            ledger[rel]["between systems"] += 1
            family = rel if rel in stitched else CODE
            arrows[(src, tgt, family)] += 1
            split[(src, tgt, family)][rel] += 1

    cut = group_map["min_count"]
    faint = {k: n for k, n in arrows.items() if n < cut}
    arrows = {k: n for k, n in arrows.items() if n >= cut}

    names = [s["name"] for s in group_map["systems"]]
    degree = Counter()
    ins, outs = Counter(), Counter()
    for (s, t, _), n in arrows.items():
        degree[s] += n
        degree[t] += n
        outs[s] += 1
        ins[t] += 1
    def rows(items):
        return [{"source": s, "target": t, "relation": r, "count": n,
                 "label": f"{r} · {n}", "stitched": r in stitched,
                 "split": dict(sorted(split[(s, t, r)].items(), key=lambda kv: (-kv[1], kv[0])))}
                for (s, t, r), n in sorted(items.items(), key=lambda kv: (-kv[1], kv[0]))]
    return {
        "graph": {"nodes": len(graph["nodes"]), "edges": len(graph["links"]),
                  "stitched": sum(1 for l in graph["links"] if l.get("_origin") == "stitch"),
                  "code_nodes": len(nodes), "excluded": sizes[EXCLUDED],
                  "unmapped": sizes[UNMAPPED]},
        "systems": [{"id": slug(n), "label": n, "container": container[n],
                     "code_nodes": sizes[n], "in": ins[n], "out": outs[n]} for n in names],
        "edges": rows(arrows),
        "faint": {"min_count": cut, "edges": rows(faint)},
        "hubs": [{"label": n, "degree": d}
                 for n, d in sorted(degree.items(), key=lambda kv: (-kv[1], kv[0]))[:3]],
        "unmapped": unmapped.most_common(SHOWN),
        "ledger": {rel: dict(c) for rel, c in sorted(ledger.items())},
    }


def esc(text):
    return str(text).replace("|", "\\|")


def digest(repo, ir):
    g, systems, edges = ir["graph"], ir["systems"], ir["edges"]
    containers = defaultdict(list)
    for s in systems:
        if s["container"]:
            containers[s["container"]].append(s["label"])
    linked = {e["source"] for e in edges} | {e["target"] for e in edges}
    out = [f"# Graphify system IR — {esc(repo)}", ""]
    out.append(f"- graph: {g['nodes']} nodes / {g['edges']} edges ({g['stitched']} stitched); "
               f"code nodes: {g['code_nodes']} ({g['excluded']} excluded, {g['unmapped']} unmapped)")
    out.append(f"- nodes: {len(systems)} systems / {len(containers)} containers")
    out.append(f"- edges: {len(edges)} arrows, each labeled `relation · count`")
    out.append("- type candidates: architecture")
    out.append(f"- budget: nodes {'OVER' if len(systems) > MAX_NODES else 'ok'} (max {MAX_NODES}), "
               f"edges {'OVER' if len(edges) > MAX_EDGES else 'ok'} (max {MAX_EDGES})")
    if ir["hubs"]:
        out.append("- hubs (focal candidates): "
                   + ", ".join(f"{esc(h['label'])}({h['degree']})" for h in ir["hubs"]))
    entries = [s["label"] for s in systems if s["out"] and not s["in"]]
    terminals = [s["label"] for s in systems if s["in"] and not s["out"]]
    orphans = [s["label"] for s in systems if s["label"] not in linked]
    for name, items in (("entry points", entries), ("terminals", terminals), ("unconnected", orphans)):
        if items:
            out.append(f"- {name}: {', '.join(esc(i) for i in items)}")
    if ir["unmapped"]:
        out.append("- unmapped code (add to a system or to exclude): "
                   + ", ".join(f"{esc(p)}({n})" for p, n in ir["unmapped"]))

    out += ["", "### Containers", "", "| container | systems |", "|---|---|"]
    out += [f"| {esc(c)} | {', '.join(esc(m) for m in ms)} |" for c, ms in containers.items()]
    out += ["", "### Nodes", "", "| id | label | container | code nodes | in/out |",
            "|---|---|---|---|---|"]
    out += [f"| {s['id']} | {esc(s['label'])} | {esc(s['container'] or '-')} | "
            f"{s['code_nodes']} | {s['in']}/{s['out']} |" for s in systems]
    def edge_rows(rows):
        return [f"| {esc(e['source'])} | {esc(e['target'])} | {esc(e['label'])} | "
                f"{'stitched' if e['stitched'] else '-'} | "
                f"{', '.join(f'{r} {n}' for r, n in e['split'].items())} |" for e in rows]

    head = ["| source | target | label | style | split |", "|---|---|---|---|---|"]
    out += ["", "### Edges", ""] + head + edge_rows(edges)
    faint = ir["faint"]
    if faint["edges"]:
        out += ["", f"### Faint edges (below min_count {faint['min_count']}; not drawn)", ""]
        out += head + edge_rows(faint["edges"])
    out += ["", "### Fidelity ledger (every graph edge, per relation)", "",
            "| relation | graph | between systems | inside one system | excluded/unmapped | non-code |",
            "|---|---|---|---|---|---|"]
    for rel, c in ir["ledger"].items():
        out.append(f"| {esc(rel)} | {c.get('graph', 0)} | {c.get('between systems', 0)} | "
                   f"{c.get('one system', 0)} | {c.get('excluded/unmapped', 0)} | "
                   f"{c.get('non-code', 0)} |")
    out.append("")
    return "\n".join(out)


def propose(graph):
    """A first group map: one system per second-level folder, one container per
    top folder, small folders folded into `<Top> (other)`, tests excluded.
    The dominant Graphify community name rides along as a naming hint."""
    nodes = code_nodes(graph).values()
    excluded = sorted({g for n in nodes for g in TEST_GLOBS if fnmatch.fnmatch(n["source_file"], g)})
    kept = [n for n in nodes if not matches(n["source_file"], excluded)]
    folders = defaultdict(list)
    for n in kept:
        parts = n["source_file"].split("/")
        if parts[0].startswith("."):
            continue
        if len(parts) > 2:
            folders[(parts[0], parts[1])].append(n)
        elif len(parts) == 2:
            folders[(parts[0], None)].append(n)
    lines = ["diagram:", "  exclude:"] + [f'    - "{g}"' for g in excluded] + ["  systems:"]
    for top in sorted({t for t, _ in folders}):
        big = sorted(sub for (t, sub), ns in folders.items()
                     if t == top and sub and len(ns) >= MIN_PROPOSED_NODES)
        for sub in big:
            hint = Counter(n.get("community_name") for n in folders[(top, sub)]).most_common(1)[0][0]
            lines.append(f'    - name: "{top.title()} {sub}"  # {len(folders[(top, sub)])} nodes'
                         + (f"; community: {hint}" if hint else ""))
            lines += [f'      container: "{top.title()}"', f'      glob: "{top}/{sub}/*"']
        rest = sum(len(ns) for (t, sub), ns in folders.items() if t == top and sub not in big)
        if rest:
            lines.append(f'    - name: "{top.title()} (other)"  # {rest} nodes')
            lines += [f'      container: "{top.title()}"', f'      glob: "{top}/*"']
    return "\n".join(lines) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=".")
    ap.add_argument("--config", help="default: <root>/.graphify-stitch.yaml")
    ap.add_argument("--graph", help="default: <root>/graphify-out/graph.json")
    ap.add_argument("--json", action="store_true", help="print the IR as JSON")
    ap.add_argument("--propose", action="store_true", help="print a proposed `diagram:` section")
    args = ap.parse_args()
    root = Path(args.root).resolve()
    graph_path = Path(args.graph) if args.graph else root / "graphify-out" / "graph.json"
    if not graph_path.exists():
        sys.exit(f"diagram_digest: no graph at {graph_path}; build it with /graphify")
    with open(graph_path, encoding="utf-8") as fh:
        graph = json.load(fh)
    if args.propose:
        print(propose(graph), end="")
        return
    config = Path(args.config) if args.config else root / ".graphify-stitch.yaml"
    group_map = load_group_map(config)
    if group_map is None:
        sys.exit(f"diagram_digest: {config} has no `diagram:` section; run with --propose")
    ir = build(graph, group_map)
    print(json.dumps(ir, indent=2) if args.json else digest(root.name, ir))


if __name__ == "__main__":
    main()
