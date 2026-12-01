#!/usr/bin/env node
// Self-contained checks for impeccable-detector.js: run with
//   node canonical/hooks/impeccable-detector.test.js
// Pins the branches: missing launcher is silent, the off-switches are honored,
// a healthy launcher's stdout passes through with the payload and `hook` verb,
// and a failing launcher fails open.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "win32") {
  console.log("impeccable-detector.test.js: skipped on win32 (sh fake launcher)");
  process.exit(0);
}

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "impeccable-detector.js");
const PAYLOAD = JSON.stringify({
  hook_event_name: "PostToolUse",
  tool_name: "Write",
  tool_input: { file_path: "/tmp/page.html" },
});

function makeTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "impeccable-detector-"));
}

function writeFakeLauncher(dir, body) {
  const file = path.join(dir, "impeccable");
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

function run({ home, env = {}, input = PAYLOAD }) {
  return spawnSync(process.execPath, [HOOK], {
    input,
    encoding: "utf-8",
    env: { PATH: process.env.PATH, HOME: home, ...env },
  });
}

// 1. No launcher anywhere → silent, exit 0.
{
  const home = makeTemp();
  const r = run({ home, env: { IMPECCABLE_HOOK_LAUNCHER: path.join(home, "missing") } });
  assert.equal(r.status, 0, "missing launcher exits 0");
  assert.equal(r.stdout, "", "missing launcher prints nothing");
}

// 2. Healthy launcher → args are ["hook"], stdin passes through, stdout passes back.
{
  const home = makeTemp();
  const argsFile = path.join(home, "args");
  const stdinFile = path.join(home, "stdin");
  const launcher = writeFakeLauncher(
    home,
    `printf '%s' "$*" > "${argsFile}"\ncat > "${stdinFile}"\nprintf '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"fake finding"}}'`,
  );
  const r = run({ home, env: { IMPECCABLE_HOOK_LAUNCHER: launcher } });
  assert.equal(r.status, 0, "healthy launcher exits 0");
  assert.equal(fs.readFileSync(argsFile, "utf-8"), "hook", "launcher gets the hook verb");
  assert.equal(fs.readFileSync(stdinFile, "utf-8"), PAYLOAD, "payload passes through unchanged");
  assert.match(r.stdout, /fake finding/, "launcher stdout passes back");
}

// 3. Launcher found via the Claude home path when no override is set.
{
  const home = makeTemp();
  const skillDir = path.join(home, ".claude", "skills", "impeccable", "scripts");
  fs.mkdirSync(skillDir, { recursive: true });
  writeFakeLauncher(skillDir, `printf 'from-claude-home'`);
  const r = run({ home });
  assert.equal(r.stdout, "from-claude-home", "resolves ~/.claude/skills/impeccable/scripts/impeccable");
}

// 4. Env off-switch → silent even with a healthy launcher.
{
  const home = makeTemp();
  const launcher = writeFakeLauncher(home, `printf 'should-not-run'`);
  const r = run({ home, env: { IMPECCABLE_HOOK_LAUNCHER: launcher, CLAUDE_IMPECCABLE_HOOK: "0" } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "", "CLAUDE_IMPECCABLE_HOOK=0 silences the hook");
}

// 5. Flag-file off-switch → silent.
{
  const home = makeTemp();
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", ".impeccable-hook.off"), "");
  const launcher = writeFakeLauncher(home, `printf 'should-not-run'`);
  const r = run({ home, env: { IMPECCABLE_HOOK_LAUNCHER: launcher } });
  assert.equal(r.stdout, "", "~/.claude/.impeccable-hook.off silences the hook");
}

// 6. Launcher exits non-zero → fail open, nothing forwarded.
{
  const home = makeTemp();
  const launcher = writeFakeLauncher(home, `printf 'partial'; exit 3`);
  const r = run({ home, env: { IMPECCABLE_HOOK_LAUNCHER: launcher } });
  assert.equal(r.status, 0, "failing launcher still exits 0");
  assert.equal(r.stdout, "", "failing launcher output is dropped");
}

// 7. Empty stdin → silent, launcher never runs.
{
  const home = makeTemp();
  const marker = path.join(home, "ran");
  const launcher = writeFakeLauncher(home, `touch "${marker}"`);
  const r = run({ home, env: { IMPECCABLE_HOOK_LAUNCHER: launcher }, input: "" });
  assert.equal(r.status, 0);
  assert.equal(fs.existsSync(marker), false, "empty payload skips the launcher");
}

console.log("impeccable-detector.test.js: 7 checks passed");
