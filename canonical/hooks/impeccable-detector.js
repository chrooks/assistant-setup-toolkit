#!/usr/bin/env node
// PostToolUse / Stop / SessionStart hook: Impeccable design detector.
//
// Runs the Impeccable skill's own `hook` verb after every Edit/Write so UI
// anti-patterns (banned fonts, bounce easing, clipped content, contrast,
// broken images, ...) are reported to the assistant on the edit that made
// them. This is the enforcement half of "/impeccable for all frontend and UI
// work" in INSTRUCTIONS.md; the rule alone leaves it to the model to remember.
//
// Upstream installs this hook per project through `/impeccable hooks on`,
// which writes `.claude/settings.local.json` in that repo. This wrapper wires
// it once, in the Assistant Home, so every project on every machine gets it
// without a per-repo step. It is a thin pass-through: the payload on stdin
// goes to the launcher unchanged and the launcher's stdout comes back
// unchanged. All design logic stays upstream.
//
// Which events: upstream's Claude manifest wires SessionStart (session
// identity for finding attribution), PostToolUse on Edit|Write (the per-edit
// scan), and Stop (the deeper end-of-turn pass). Codex gets PostToolUse only,
// matching upstream's Codex manifest.
//
// Launcher lookup, first hit wins: $IMPECCABLE_HOOK_LAUNCHER (tests and
// overrides), then the Claude home skill, then the Codex/agents skill. On
// Windows the `.cmd` shim next to the launcher is used. Missing launcher →
// silent exit 0: the hook must never break a session on a box where
// Impeccable is not installed.
//
// Per-project opt-out stays upstream's: `/impeccable hooks off` writes
// `.impeccable/config.json`, which the launcher honors. The launcher also
// writes `.impeccable/hook.cache.json` in the project to dedupe findings.
//
// Disable for a session: CLAUDE_IMPECCABLE_HOOK=0 in the environment.
// Disable globally: touch ~/.claude/.impeccable-hook.off

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Stay under the 5s upstream hook timeout for the per-edit scan; the Stop
// pass is wired with a 30s budget and is cut 2s short of it here.
const EDIT_TIMEOUT_MS = 4500;
const STOP_TIMEOUT_MS = 28000;
const LAUNCHER_REL = path.join("skills", "impeccable", "scripts", "impeccable");

function isDisabled() {
  if (process.env.CLAUDE_IMPECCABLE_HOOK === "0") return true;
  const claudeHome = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  return fs.existsSync(path.join(claudeHome, ".impeccable-hook.off"));
}

function launcherCandidates() {
  const home = os.homedir();
  const claudeHome = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const list = [];
  if (process.env.IMPECCABLE_HOOK_LAUNCHER) list.push(process.env.IMPECCABLE_HOOK_LAUNCHER);
  list.push(path.join(claudeHome, LAUNCHER_REL));
  list.push(path.join(home, ".agents", LAUNCHER_REL));
  if (process.platform === "win32") {
    return list.map((p) => (p.endsWith(".cmd") ? p : `${p}.cmd`));
  }
  return list;
}

function resolveLauncher() {
  for (const candidate of launcherCandidates()) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // not here — try the next home
    }
  }
  return null;
}

function readStdin() {
  try {
    return fs.readFileSync(0, "utf-8");
  } catch {
    return "";
  }
}

function eventName(raw) {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed?.hook_event_name === "string" ? parsed.hook_event_name : "";
  } catch {
    return "";
  }
}

function main() {
  if (isDisabled()) return;
  const launcher = resolveLauncher();
  if (!launcher) return;

  const raw = readStdin();
  if (!raw.trim()) return;
  const timeout = eventName(raw) === "Stop" ? STOP_TIMEOUT_MS : EDIT_TIMEOUT_MS;

  const result = spawnSync(launcher, ["hook"], {
    input: raw,
    encoding: "utf-8",
    timeout,
    env: process.env,
    shell: process.platform === "win32",
    stdio: ["pipe", "pipe", "ignore"],
  });

  if (result.error || result.status !== 0) return; // fail open
  if (result.stdout) process.stdout.write(result.stdout);
}

main();
process.exit(0);
