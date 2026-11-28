#!/usr/bin/env node
// Context report: how much context Claude Code sessions carry before the first
// prompt, and how much hook text they add per prompt.
//
//   node scripts/context-report.mjs                 # last 20 sessions, all projects
//   node scripts/context-report.mjs --since 2026-11-28T22:00
//   node scripts/context-report.mjs --limit 50 --project toolkit
//
// Columns:
//   start ctx   tokens in context on the first model call (instructions, skills,
//               MCP, tools, SessionStart hooks, first prompt)
//   prompts     user prompts typed in the session
//   hook tok    hook additionalContext injected into the session, chars / 4
//   per prompt  hook tok / prompts
//
// Compare a "before" window with an "after" window via --since / --until.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const limit = Number(flag("limit", 20));
const since = flag("since") ? new Date(flag("since")) : null;
const until = flag("until") ? new Date(flag("until")) : null;
const project = flag("project", "");

const root = path.join(os.homedir(), ".claude", "projects");
const files = fs
  .readdirSync(root)
  .filter((dir) => dir.includes(project))
  .flatMap((dir) =>
    fs
      .readdirSync(path.join(root, dir))
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => path.join(root, dir, f)),
  )
  .map((file) => ({ file, mtime: fs.statSync(file).mtime }))
  .sort((a, b) => b.mtime - a.mtime);

const rows = [];
for (const { file } of files) {
  if (rows.length >= limit) break;
  let startCtx = null;
  let started = null;
  let prompts = 0;
  let hookChars = 0;
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    if (!line) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    started ??= e.timestamp ? new Date(e.timestamp) : null;
    if (e.type === "user" && typeof e.message?.content === "string") prompts++;
    if (e.type === "attachment" && e.attachment?.type === "hook_additional_context") {
      hookChars += JSON.stringify(e.attachment.content ?? "").length;
    }
    const u = e.type === "assistant" && e.message?.usage;
    if (u && startCtx === null) {
      startCtx =
        (u.input_tokens ?? 0) +
        (u.cache_read_input_tokens ?? 0) +
        (u.cache_creation_input_tokens ?? 0);
    }
  }
  if (startCtx === null || prompts === 0 || !started) continue;
  if (since && started < since) continue;
  if (until && started > until) continue;
  rows.push({
    started: started.toISOString().slice(0, 16),
    startCtx,
    prompts,
    hookTok: Math.round(hookChars / 4),
    project: path.basename(path.dirname(file)).replace(/^-home-[^-]+-/, ""),
  });
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
console.log("started           start ctx  prompts  hook tok  per prompt  project");
for (const r of rows) {
  console.log(
    `${r.started}  ${String(r.startCtx).padStart(9)}  ${String(r.prompts).padStart(7)}  ${String(r.hookTok).padStart(8)}  ${String(Math.round(r.hookTok / r.prompts)).padStart(10)}  ${r.project}`,
  );
}
console.log(
  `\nmedian start ctx: ${median(rows.map((r) => r.startCtx))}  median hook tok/prompt: ${median(rows.map((r) => Math.round(r.hookTok / r.prompts)))}  sessions: ${rows.length}`,
);
