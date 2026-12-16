#!/usr/bin/env python3
"""Stitch cross-layer edges into a Graphify graph.

Graphify links code by imports and calls, so a path stops at an HTTP call or a
database query. This script reads a repo-local `.graphify-stitch.yaml`, finds
the join keys each rule names (a URL, a table name), and adds one edge per
source/target pair that share a key. Every stitched edge carries
`_origin: "stitch"`; each run drops the old stitched edges first, so a re-run
never adds duplicates.

Usage:
  stitch.py [--root DIR] [--config FILE] [--graph FILE]
  stitch.py --install-hook [--root DIR]
"""
import argparse
import fnmatch
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

STITCH_ORIGIN = "stitch"
HOOK_START = "# graphify-stitch-start"
HOOK_END = "# graphify-stitch-end"
GRAPHIFY_HOOK_MARKER = "# graphify-hook-start"
SHOWN_UNMATCHED = 5


def load_config(path):
    try:
        import yaml
    except ImportError:
        sys.exit("stitch: PyYAML is missing; install it with `pip install pyyaml`")
    with open(path, encoding="utf-8") as fh:
        config = yaml.safe_load(fh) or {}
    rules = config.get("rules")
    if not isinstance(rules, list) or not rules:
        sys.exit(f"stitch: {path} has no `rules:` list")
    for rule in rules:
        for key in ("relation", "source", "target"):
            if key not in rule:
                sys.exit(f"stitch: a rule in {path} is missing `{key}`")
        for side in ("source", "target"):
            for key in ("glob", "regex"):
                if key not in rule[side]:
                    sys.exit(f"stitch: rule {rule['relation']} {side} is missing `{key}`")
    return rules


def list_files(root):
    """Tracked files, so venvs and node_modules stay out. Falls back to a walk."""
    try:
        out = subprocess.run(
            ["git", "ls-files"], cwd=root, capture_output=True, text=True, check=True
        ).stdout
        return out.splitlines()
    except (OSError, subprocess.CalledProcessError):
        return [str(p.relative_to(root)) for p in Path(root).rglob("*") if p.is_file()]


def normalize_path(key):
    """Make a frontend URL and a backend route spell the same key.

    `${id}` after a slash and `<id>` become `{}`; a `${...}` glued to a word is
    a query-string suffix and is dropped, as is `?...` and a trailing slash.
    """
    key = key.split("?", 1)[0]
    key = re.sub(r"/\$\{[^}]*\}", "/{}", key)
    key = re.sub(r"\$\{[^}]*\}", "", key)
    key = re.sub(r"<[^>]*>", "{}", key)
    key = re.sub(r"\$\{.*$", "", key)  # a `${a ? `?${b}` : ""}` cut short by the regex
    return key.rstrip("/") or "/"


NORMALIZERS = {None: lambda k: k, "path": normalize_path, "lower": str.lower}


def line_of(text, index):
    return text.count("\n", 0, index) + 1


def scan(root, files, side):
    """Yield (file, line, key) for every regex capture in the side's files."""
    pattern = re.compile(side["regex"], re.MULTILINE)
    prefix = re.compile(side["prefix"], re.MULTILINE) if side.get("prefix") else None
    for rel in files:
        if not fnmatch.fnmatch(rel, side["glob"]):
            continue
        try:
            text = (Path(root) / rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        head = ""
        if prefix:
            found = prefix.search(text)
            head = found.group(1) if found else ""
        for match in pattern.finditer(text):
            yield rel, line_of(text, match.start(1)), head + match.group(1)


def index_nodes(nodes):
    """file -> sorted [(line, id)] of code nodes, plus file -> file-level node id."""
    by_file, file_node = {}, {}
    for node in nodes:
        rel = node.get("source_file")
        if not rel or node.get("file_type") != "code":
            continue
        if node.get("label") == Path(rel).name:
            file_node[rel] = node["id"]
            continue
        loc = node.get("source_location") or ""
        if re.fullmatch(r"L\d+", loc):
            by_file.setdefault(rel, []).append((int(loc[1:]), node["id"]))
    for entries in by_file.values():
        entries.sort()
    return by_file, file_node


def anchor(by_file, file_node, rel, line, mode):
    """The node a match belongs to.

    enclosing: the last node that starts at or before the match line.
    next: the first node that starts at or after it (a decorator above a def).
    ponytail: line-order heuristic; a nested def earlier in the same function
    can win `enclosing`. Use node end lines if Graphify ever records them.
    """
    entries = by_file.get(rel, [])
    if mode == "next":
        hit = next((nid for ln, nid in entries if ln >= line), None)
    else:
        hit = next((nid for ln, nid in reversed(entries) if ln <= line), None)
    return hit or file_node.get(rel)


def stitch(root, config_path, graph_path):
    rules = load_config(config_path)
    graph = json.loads(Path(graph_path).read_text(encoding="utf-8"))
    edge_key = "links" if "links" in graph else "edges"
    kept = [e for e in graph[edge_key] if e.get("_origin") != STITCH_ORIGIN]
    dropped = len(graph[edge_key]) - len(kept)
    by_file, file_node = index_nodes(graph["nodes"])
    files = list_files(root)

    added, seen = [], set()
    for rule in rules:
        norm = NORMALIZERS.get(rule.get("normalize"))
        if norm is None:
            sys.exit(f"stitch: rule {rule['relation']} has unknown normalize `{rule['normalize']}`")
        targets = {}
        for rel, line, key in scan(root, files, rule["target"]):
            nid = anchor(by_file, file_node, rel, line, rule["target"].get("anchor"))
            if nid:
                targets.setdefault(norm(key), set()).add(nid)
        count, unmatched = 0, set()
        for rel, line, key in scan(root, files, rule["source"]):
            src = anchor(by_file, file_node, rel, line, rule["source"].get("anchor"))
            hits = targets.get(norm(key))
            if not src or not hits:
                unmatched.add(norm(key))
                continue
            for dst in sorted(hits):
                ident = (src, dst, rule["relation"])
                if src == dst or ident in seen:
                    continue
                seen.add(ident)
                count += 1
                added.append({
                    "relation": rule["relation"],
                    "context": "stitch",
                    "confidence": "INFERRED",
                    "confidence_score": 0.9,
                    "source_file": rel,
                    "source_location": f"L{line}",
                    "weight": 1.0,
                    "_origin": STITCH_ORIGIN,
                    "stitch_key": norm(key),
                    "source": src,
                    "target": dst,
                })
        print(f"stitch: {rule['relation']}: {count} edges, {len(targets)} target keys, "
              f"{len(unmatched)} unmatched source keys")
        for key in sorted(unmatched)[:SHOWN_UNMATCHED]:
            print(f"  unmatched: {key}")

    graph[edge_key] = kept + added
    tmp = Path(str(graph_path) + ".stitch-tmp")
    tmp.write_text(json.dumps(graph), encoding="utf-8")
    os.replace(tmp, graph_path)
    print(f"stitch: replaced {dropped} old stitched edges with {len(added)}; "
          f"{len(graph[edge_key])} edges total")
    return len(added)


def install_hook(root):
    git_dir = subprocess.run(
        ["git", "rev-parse", "--git-path", "hooks"], cwd=root,
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    hook = (Path(root) / git_dir / "post-commit").resolve()
    graphify = shutil.which("graphify") or "graphify"
    script = Path(__file__).resolve()
    block = (
        f"{HOOK_START}\n"
        "# Rebuild the Graphify graph, then re-stitch cross-layer edges, in the background.\n"
        "# Linked worktrees skip it: graphify-out/ belongs to the main checkout.\n"
        'if [ -d graphify-out ] && [ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ]; then\n'
        f"  ( '{graphify}' update . ; '{sys.executable}' '{script}' ) "
        '>> "$HOME/.cache/graphify-stitch.log" 2>&1 &\n'
        "fi\n"
        f"{HOOK_END}\n"
    )
    text = hook.read_text(encoding="utf-8") if hook.exists() else "#!/bin/sh\n"
    if GRAPHIFY_HOOK_MARKER in text:
        print("stitch: graphify's own post-commit hook is installed; it rebuilds in the "
              "background and would erase stitched edges after stitch runs. "
              "Run `graphify hook uninstall` first.")
        return 1
    text = re.sub(rf"\n?{HOOK_START}.*?{HOOK_END}\n", "\n", text, flags=re.S)
    hook.write_text(text.rstrip("\n") + "\n\n" + block, encoding="utf-8")
    hook.chmod(0o755)
    Path.home().joinpath(".cache").mkdir(exist_ok=True)
    print(f"stitch: post-commit hook written at {hook}")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--config")
    ap.add_argument("--graph")
    ap.add_argument("--install-hook", action="store_true")
    args = ap.parse_args()
    root = Path(args.root).resolve()
    if args.install_hook:
        return install_hook(root)
    config = Path(args.config) if args.config else root / ".graphify-stitch.yaml"
    graph = Path(args.graph) if args.graph else root / "graphify-out" / "graph.json"
    for path in (config, graph):
        if not path.exists():
            sys.exit(f"stitch: {path} not found")
    stitch(root, config, graph)
    return 0


if __name__ == "__main__":
    sys.exit(main())
