#!/usr/bin/env python3
"""Self-check for diagram_digest.py: a 3-system fixture graph, digested twice."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

DIGEST = Path(__file__).resolve().parent / "diagram_digest.py"

CONFIG = """
diagram:
  exclude: ["*/tests/*"]
  systems:
    - {name: API client, container: Frontend, glob: "web/*"}
    - {name: API routes, container: Backend, glob: "server/*"}
    - {name: Tables, container: Data, glob: "db/*"}
"""


def node(nid, rel, file_type="code"):
    return {"id": nid, "label": nid, "file_type": file_type, "source_file": rel,
            "community": 0, "community_name": "c0"}


def link(src, tgt, relation, origin="ast"):
    return {"source": src, "target": tgt, "relation": relation, "_origin": origin}


GRAPH = {
    "directed": False, "multigraph": False, "graph": {},
    "nodes": [
        node("web_a", "web/api.ts"), node("web_b", "web/api.ts"),
        node("srv_a", "server/teams.py"), node("srv_b", "server/players.py"),
        node("db_t", "db/schema.sql"),
        node("srv_test", "server/tests/test_teams.py"),
        node("odd", "scripts/seed.py"),
        node("why", "server/teams.py", file_type="rationale"),
    ],
    "links": [
        link("web_a", "srv_a", "http_calls", "stitch"),
        link("web_b", "srv_b", "http_calls", "stitch"),
        link("srv_a", "db_t", "queries_table", "stitch"),
        link("srv_b", "db_t", "queries_table", "stitch"),
        link("srv_test", "db_t", "queries_table", "stitch"),  # excluded endpoint
        link("srv_a", "srv_b", "calls"),                       # inside one system
        link("odd", "srv_a", "calls"),                         # unmapped endpoint
        link("why", "srv_a", "rationale_for"),                 # non-code endpoint
    ],
}


def run(root, *args):
    out = subprocess.run([sys.executable, str(DIGEST), "--root", str(root), *args],
                         capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return out.stdout


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "graphify-out").mkdir()
        (root / "graphify-out" / "graph.json").write_text(json.dumps(GRAPH))

        proposed = run(root, "--propose")
        assert 'glob: "server/*"' in proposed and '"*/tests/*"' in proposed, proposed

        missing = subprocess.run([sys.executable, str(DIGEST), "--root", str(root)],
                                 capture_output=True, text=True)
        assert missing.returncode != 0 and "--propose" in missing.stderr

        (root / ".graphify-stitch.yaml").write_text(CONFIG)
        ir = json.loads(run(root, "--json"))
        arrows = {(e["source"], e["target"]): e["label"] for e in ir["edges"]}
        assert arrows == {("API client", "API routes"): "http_calls · 2",
                          ("API routes", "Tables"): "queries_table · 2"}, arrows
        assert ir["ledger"]["queries_table"] == {"graph": 3, "between systems": 2, "excluded/unmapped": 1}
        assert ir["faint"]["edges"] == []
        assert ir["ledger"]["calls"] == {"graph": 2, "one system": 1, "excluded/unmapped": 1}
        assert ir["ledger"]["rationale_for"] == {"graph": 1, "non-code": 1}
        assert ir["graph"]["code_nodes"] == 7 and ir["graph"]["excluded"] == 1
        assert ir["unmapped"] == [["scripts/seed.py", 1]]

        text = run(root)
        assert "| API client | API routes | http_calls · 2 | stitched | http_calls 2 |" in text, text
        assert "- entry points: API client" in text and "- terminals: Tables" in text
        assert run(root) == text, "digest is not stable across runs"

        # A cross-system call folds into a `code` arrow; min_count moves it to faint.
        GRAPH["links"].append(link("web_a", "srv_b", "calls"))
        (root / "graphify-out" / "graph.json").write_text(json.dumps(GRAPH))
        ir = json.loads(run(root, "--json"))
        pair = [e["label"] for e in ir["edges"] if e["target"] == "API routes"]
        assert pair == ["http_calls · 2", "code · 1"], pair
        (root / ".graphify-stitch.yaml").write_text(CONFIG + "  min_count: 2\n")
        ir = json.loads(run(root, "--json"))
        assert [e["label"] for e in ir["faint"]["edges"]] == ["code · 1"], ir["faint"]
    print("diagram_digest self-test: ok")


if __name__ == "__main__":
    main()
