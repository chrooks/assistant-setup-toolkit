#!/usr/bin/env node
// UserPromptSubmit hook: communication-style reminder.
//
// Repeats the "Communication Style" section of the installed instructions
// (~/.claude/CLAUDE.md, projected from canonical/INSTRUCTIONS.md) — including
// its ASD-STE100, issue-reference, and visualize subsections. The section is
// read at run time, so the instructions stay the single source of truth.
//
// Cadence (reminder-cadence.js): the first prompt of a session, every 20th
// prompt, and the first prompt after a compaction. CLAUDE.md is already in
// context at session start; the repeat matters once it is far back or gone.
//
// Codex CLI displays UserPromptSubmit additionalContext in the transcript, so
// canonical/hooks/wiring.yaml wires this hook for Claude Code only.
//
// Disable for a session: CLAUDE_COMMUNICATION_STYLE_REMINDER=0 in the environment.
// Disable globally: touch ~/.claude/.communication-style-reminder.off

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emitContext, readPayload, shouldRemind } from "./reminder-cadence.js";

const NAME = "communication-style";
const HEADING = "## Communication Style";

// The section runs from its heading to the next level-2 heading. HTML comments
// (case notes for maintainers) are dropped; they are not instructions.
export function extractSection(markdown) {
  const start = markdown.indexOf(`${HEADING}\n`);
  if (start === -1) return "";
  const rest = markdown.slice(start);
  const next = rest.indexOf("\n## ", HEADING.length);
  const section = next === -1 ? rest : rest.slice(0, next);
  return section
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function main() {
  const { raw, data } = readPayload();
  if (process.env.CLAUDE_COMMUNICATION_STYLE_REMINDER === "0") return;
  const claudeDir = path.join(os.homedir(), ".claude");
  if (fs.existsSync(path.join(claudeDir, ".communication-style-reminder.off"))) return;
  if (/"turn_id"\s*:/.test(raw)) return;

  let instructions = "";
  try {
    instructions = fs.readFileSync(path.join(claudeDir, "CLAUDE.md"), "utf-8");
  } catch {
    return;
  }
  const section = extractSection(instructions);
  if (!section || !shouldRemind(NAME, data)) return;

  emitContext(`Communication style reminder (repeats your instructions):\n\n${section}`);
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("communication-style-reminder.js")) {
  try {
    main();
  } finally {
    process.exit(0);
  }
}
