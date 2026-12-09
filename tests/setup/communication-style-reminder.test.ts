import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();
const hookPath = path.join(repoRoot, "canonical", "hooks", "communication-style-reminder.js");
const instructionsPath = path.join(repoRoot, "canonical", "INSTRUCTIONS.md");

function makeHome(withInstructions = true): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "comm-style-"));
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  if (withInstructions) {
    fs.copyFileSync(instructionsPath, path.join(home, ".claude", "CLAUDE.md"));
  }
  return home;
}

function run(home: string, input: unknown) {
  return spawnSync(process.execPath, [hookPath], {
    cwd: repoRoot,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    input: JSON.stringify(input),
    encoding: "utf-8",
  });
}

function context(stdout: string): string {
  return JSON.parse(stdout).hookSpecificOutput.additionalContext as string;
}

describe("communication-style reminder", () => {
  it("repeats the whole Communication Style section, subsections included", () => {
    const home = makeHome();
    try {
      const result = run(home, { session_id: "s1", prompt: "hi" });
      expect(result.status).toBe(0);
      const payload = JSON.parse(result.stdout);
      expect(payload.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
      const text = context(result.stdout);
      expect(text).toContain("## Communication Style");
      expect(text).toContain("Restate state every turn");
      expect(text).toContain("Never write a bare `#5`");
      expect(text).toContain("/visualize");
      expect(text).not.toContain("## Opening a handoff");
      expect(text).not.toContain("<!--");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("points the Communication Style section at the Lexicon file", async () => {
    const instructions = await readFile(instructionsPath, "utf-8");
    const section = instructions.slice(
      instructions.indexOf("## Communication Style"),
      instructions.indexOf("## Opening a handoff"),
    );
    expect(section).toContain("(~/.claude/LEXICON.md)");
  });

  it("fires on the first prompt and every 20th, not in between", () => {
    const home = makeHome();
    try {
      const fired = Array.from({ length: 41 }, () =>
        run(home, { session_id: "s2", prompt: "hi" }).stdout !== "",
      );
      expect(fired.map((f, i) => (f ? i : -1)).filter((i) => i >= 0)).toEqual([0, 20, 40]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("fires again on the first prompt after a compaction", () => {
    const home = makeHome();
    try {
      run(home, { session_id: "s3", prompt: "hi" });
      expect(run(home, { session_id: "s3", prompt: "hi" }).stdout).toBe("");
      spawnSync(process.execPath, [path.join(repoRoot, "canonical", "hooks", "reminder-cadence.js")], {
        env: { ...process.env, HOME: home, USERPROFILE: home },
        input: JSON.stringify({ session_id: "s3", source: "compact" }),
        encoding: "utf-8",
      });
      expect(run(home, { session_id: "s3", prompt: "hi" }).stdout).not.toBe("");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("stays quiet for Codex input and when no instructions are installed", () => {
    const home = makeHome(false);
    try {
      expect(run(home, { session_id: "s4", prompt: "hi" }).stdout).toBe("");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
    const home2 = makeHome();
    try {
      expect(run(home2, { turn_id: "t", prompt: "hi" }).stdout).toBe("");
    } finally {
      fs.rmSync(home2, { recursive: true, force: true });
    }
  });
});
