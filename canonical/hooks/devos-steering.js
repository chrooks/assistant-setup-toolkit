#!/usr/bin/env node
// UserPromptSubmit hook: DevOS steering.
//
// Keeps a DevOS run alive across turns. If the current project has an active
// Throughline (a file matching .tasks/*/throughline.md with
// `status: in_progress`), this re-injects a one-line reminder of the current
// stage and next action. A skill is a one-shot injected prompt, so over a long
// session or after compaction the agent can forget a run is active; the harness
// does not forget. With no active run it adds one routing line instead: a
// build-shaped request opens with /dev, design questions go through /grill-me.
//
// Cadence (reminder-cadence.js): first prompt, every 20th, after a compaction,
// and at once when the run's stage changes.
//
// Ported from devos-steering.sh. `node {hook}` resolves identically on Mac,
// bare Windows, and Windows+WSL.
//
// Wire it in ~/.claude/settings.json (Claude Code):
//
//   { "hooks": { "UserPromptSubmit": [
//     { "hooks": [ { "type": "command", "command": "node ~/.claude/hooks/devos-steering.js" } ] }
//   ] } }
//
// Disable for a session: CLAUDE_DEVOS_STEERING=0 in the environment.
// Disable globally: touch ~/.claude/.devos-steering.off or ~/.codex/.devos-steering.off
//
// Verify it is firing: set CLAUDE_DEVOS_STEERING_DEBUG=1 to append a timestamped
// breadcrumb to ~/.claude/devos-steering.log on each invocation.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emitContext, readPayload, shouldRemind } from "./reminder-cadence.js";


/** Append an opt-in breadcrumb so we can confirm the hook fired. */
function debugLog(message) {
  if (process.env.CLAUDE_DEVOS_STEERING_DEBUG !== "1") return;
  try {
    const dir = path.join(os.homedir(), ".claude");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    fs.appendFileSync(
      path.join(dir, "devos-steering.log"),
      `${stamp}\t${process.cwd()}\t${message}\n`,
      "utf-8",
    );
  } catch {
    // Breadcrumb is best-effort.
  }
}

/** Extract the YAML frontmatter (text between the first two `---` lines). */
function readFrontmatter(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch {
    return "";
  }
  const lines = text.split(/\r?\n/);
  // Find the opening `---` fence (allow a leading blank line or BOM before it,
  // matching the bash awk that locates the first fence rather than requiring
  // line 0). Collect every line up to the closing fence.
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return "";
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join("\n");
}

function getField(frontmatter, key) {
  const match = frontmatter.match(new RegExp(`^${key}:\\s*(.*?)\\s*$`, "m"));
  return match ? match[1] : "";
}

function findThroughlines(cwd) {
  const found = [];

  // Current convention: .tasks/<issue#>-<slug>/throughline.md
  const tasksDir = path.join(cwd, ".tasks");
  let taskEntries = [];
  try {
    taskEntries = fs.readdirSync(tasksDir);
  } catch {
    // No .tasks directory — fine.
  }
  for (const name of taskEntries.sort()) {
    const file = path.join(tasksDir, name, "throughline.md");
    if (fs.existsSync(file)) found.push(file);
  }

  // ponytail: legacy feature_requests/*-throughline.md scan — drop once every
  // repo with an active run has migrated to .tasks/.
  const legacyDir = path.join(cwd, "feature_requests");
  let legacyEntries = [];
  try {
    legacyEntries = fs.readdirSync(legacyDir);
  } catch {
    // No feature_requests directory — fine.
  }
  for (const name of legacyEntries.filter((n) => n.endsWith("-throughline.md")).sort()) {
    found.push(path.join(legacyDir, name));
  }

  return found;
}

const IDLE_NUDGE =
  "No DevOS run is active. An open-ended build, change, or refactor request with no workflow named opens with /dev (the Conductor runs /scope first); a question, a one-line fix, or a correction does not. Design questions for the user, after /scope or at any point, go through /grill-me: batched, in its format, never loose in prose.";

function main() {
  const { raw, data } = readPayload();

  // Disable via env var
  if (process.env.CLAUDE_DEVOS_STEERING === "0") return;

  // Disable via flag file
  const home = os.homedir();
  if (
    fs.existsSync(path.join(home, ".claude", ".devos-steering.off")) ||
    fs.existsSync(path.join(home, ".codex", ".devos-steering.off"))
  ) {
    return;
  }

  // Find an active Throughline in the current project.
  let active = "";
  let activeFm = "";
  for (const file of findThroughlines(process.cwd())) {
    const fm = readFrontmatter(file);
    if (/^status:\s*in_progress\s*$/m.test(fm)) {
      active = file;
      activeFm = fm;
      break;
    }
  }

  // Codex displays UserPromptSubmit additionalContext as transcript noise, so
  // this hook stays quiet there (it is wired claude-code-only in wiring.yaml).
  const isCodex = /"turn_id"\s*:/.test(raw);

  // No active run: one-line routing nudge. The instructions already say a
  // build-shaped request opens with /dev and design questions go through
  // /grill-me, but the model forgets over a long session; the harness does not.
  if (!active) {
    if (isCodex) {
      debugLog("silent: codex turn_id (no active throughline)");
      return;
    }
    if (!shouldRemind("devos-idle", data)) {
      debugLog("silent: idle nudge off-cadence");
      return;
    }
    debugLog("fired: idle nudge");
    emitContext(IDLE_NUDGE);
    return;
  }

  const slug =
    getField(activeFm, "slug") ||
    (path.basename(active) === "throughline.md"
      ? path.basename(path.dirname(active))
      : path.basename(active).replace(/-throughline\.md$/, ""));
  const stage = getField(activeFm, "stage");
  const next = getField(activeFm, "next_action");

  const reminder = `DevOS run active: ${slug} — stage=${stage}, next=${next}. The Throughline at ${active} is the source of truth; continue the run with /dev (the Conductor). Read the Throughline before acting, do the current stage's work, then advance stage and next_action.`;

  if (isCodex) {
    debugLog(`silent: codex turn_id (active=${slug} stage=${stage})`);
    return;
  }

  // The counter is keyed on the stage, so a stage change fires at once.
  if (!shouldRemind(`devos-${slug}-${stage}`.replace(/[^A-Za-z0-9_-]/g, "_"), data)) {
    debugLog(`silent: ${slug} stage=${stage} off-cadence`);
    return;
  }
  debugLog(`fired: ${slug} stage=${stage} next=${next}`);
  emitContext(reminder);
}

try {
  main();
} finally {
  process.exit(0);
}
