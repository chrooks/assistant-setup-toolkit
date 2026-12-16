#!/usr/bin/env python3
"""Self-check for stitch.py: a two-file fixture repo, stitched twice."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

STITCH = Path(__file__).resolve().parent / "stitch.py"

FILES = {
    "web/api.ts": (
        "export function listTeams() {\n"
        "  return apiFetch(`/api/teams/${id}?full=1`);\n"
        "}\n"
    ),
    "server/teams.py": (
        'bp = Blueprint("teams", __name__, url_prefix="/api")\n'
        "\n"
        '@bp.route("/teams/<team_id>/", methods=["GET"])\n'
        "def get_team():\n"
        '    return db.table("teams").select("*")\n'
    ),
    "db/schema.sql": "CREATE TABLE IF NOT EXISTS public.teams (\n  id uuid\n);\n",
    ".graphify-stitch.yaml": """
rules:
  - relation: http_calls
    normalize: path
    source: {glob: "web/*.ts", regex: '[`"''](/api/[^`"''?\\s]*)'}
    target:
      glob: "server/*.py"
      prefix: 'url_prefix="([^"]*)"'
      regex: '\\.route\\("([^"]*)"'
      anchor: next
  - relation: queries_table
    source: {glob: "server/*.py", regex: '\\.table\\("(\\w+)"'}
    target: {glob: "db/*.sql", regex: 'CREATE TABLE (?:IF NOT EXISTS )?(?:public\\.)?(\\w+)'}
""",
}


def node(nid, rel, line, label):
    return {"id": nid, "label": label, "file_type": "code", "source_file": rel,
            "source_location": f"L{line}" if line else None}


GRAPH = {
    "directed": False, "multigraph": False, "graph": {},
    "nodes": [
        node("web_api", "web/api.ts", 1, "api.ts"),
        node("web_api_listteams", "web/api.ts", 1, "listTeams()"),
        node("server_teams", "server/teams.py", 1, "teams.py"),
        node("server_teams_get_team", "server/teams.py", 4, "get_team()"),
        node("db_schema", "db/schema.sql", None, "schema.sql"),
        node("db_schema_teams", "db/schema.sql", 1, "teams"),
    ],
    "links": [{"relation": "contains", "source": "web_api", "target": "web_api_listteams"}],
}


def run(root):
    subprocess.run([sys.executable, str(STITCH), "--root", str(root)], check=True,
                   capture_output=True, text=True)
    return json.loads((root / "graphify-out" / "graph.json").read_text())["links"]


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for rel, text in FILES.items():
            (root / rel).parent.mkdir(parents=True, exist_ok=True)
            (root / rel).write_text(text)
        (root / "graphify-out").mkdir()
        (root / "graphify-out" / "graph.json").write_text(json.dumps(GRAPH))

        first = run(root)
        stitched = {(e["source"], e["target"], e["relation"])
                    for e in first if e.get("_origin") == "stitch"}
        assert stitched == {
            ("web_api_listteams", "server_teams_get_team", "http_calls"),
            ("server_teams_get_team", "db_schema_teams", "queries_table"),
        }, stitched
        assert len(first) == 3, first

        second = run(root)
        assert len(second) == len(first), "re-run must not add edges"
    print("test_stitch: ok")


if __name__ == "__main__":
    main()
