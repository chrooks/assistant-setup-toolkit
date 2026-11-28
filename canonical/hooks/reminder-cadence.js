#!/usr/bin/env node
// Shared cadence for the per-prompt reminder hooks, plus its SessionStart reset.
//
// The reminder hooks (communication-style, quick-recap, devos-steering,
// ship-mode) repeat rules that CLAUDE.md already loads at session start. Paying
// for them on every prompt is waste; they matter when the instructions are far
// back in context or gone after a compaction. So each reminder fires on:
//   - the first prompt of a session,
//   - every REMIND_EVERY prompts after that,
//   - the first prompt after a compaction.
//
// State: one counter file per (session, reminder) under ~/.claude/.reminder-state/.
// Each hook keeps its own counter because the hooks run in parallel and a shared
// counter would race.
//
// As a module: import { shouldRemind, resetReminder, emitContext, readPayload }.
// As a script (wired on SessionStart): after a compaction, clears this
// session's counters so every reminder fires on the next prompt; on any start,
// prunes state files older than STALE_MS.
//
// Ship-mode state also lives in this directory (<session>.ship-mode.on) but is
// not a counter, so the compaction reset leaves it alone.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REMIND_EVERY = 20;
const STALE_MS = 3 * 24 * 60 * 60 * 1000;

export function stateDir() {
  return path.join(os.homedir(), ".claude", ".reminder-state");
}

export function readPayload() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf-8");
  } catch {
    return { raw, data: {} };
  }
  try {
    return { raw, data: JSON.parse(raw) ?? {} };
  } catch {
    return { raw, data: {} };
  }
}

// Session ids are UUIDs; strip anything else so a hostile id cannot escape the dir.
export function sessionKey(data) {
  return String(data?.session_id ?? "").replace(/[^A-Za-z0-9_-]/g, "");
}

function counterPath(name, data) {
  const key = sessionKey(data);
  return key ? path.join(stateDir(), `${key}.${name}.count`) : "";
}

// True when this prompt should carry the reminder. Counts the prompt either way.
// No session id (an old harness, a test): fire, because silence is the worse failure.
export function shouldRemind(name, data) {
  const file = counterPath(name, data);
  if (!file) return true;
  let seen = 0;
  try {
    seen = Number.parseInt(fs.readFileSync(file, "utf-8"), 10) || 0;
  } catch {
    // No counter yet: first prompt of the session.
  }
  try {
    fs.mkdirSync(stateDir(), { recursive: true });
    fs.writeFileSync(file, String(seen + 1));
  } catch {
    // Unwritable state means the reminder fires every prompt. Never break the turn.
  }
  return seen % REMIND_EVERY === 0;
}

// Make the next shouldRemind(name) fire, e.g. when a mode turns on mid-session.
export function resetReminder(name, data) {
  const file = counterPath(name, data);
  if (file) fs.rmSync(file, { force: true });
}

// Claude Code reads UserPromptSubmit context only from hookSpecificOutput.
// A flat { additionalContext } at the top level is silently dropped.
export function emitContext(text) {
  process.stdout.write(
    `${JSON.stringify({
      suppressOutput: true,
      hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text },
    })}\n`,
  );
}

function onSessionStart(data) {
  const dir = stateDir();
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const key = sessionKey(data);
  const now = Date.now();
  for (const name of names) {
    const file = path.join(dir, name);
    const isThisSessionCounter =
      data?.source === "compact" && key && name.startsWith(`${key}.`) && name.endsWith(".count");
    try {
      if (isThisSessionCounter || now - fs.statSync(file).mtimeMs > STALE_MS) {
        fs.rmSync(file, { force: true });
      }
    } catch {
      // A file another hook removed first is fine.
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    onSessionStart(readPayload().data);
  } finally {
    process.exit(0);
  }
}
