# Cost Guardrails

> Background (the 2026 billing incident, the measurements behind these rules, and the full hook table) lives in the toolkit repo at `docs/cost-guardrails-background.md`. Read it only when a rule here is in question.

## How billing works (do not assume otherwise)

- Two separate bills exist. The Max subscription (claude.ai) covers sessions logged in with OAuth, up to its 5-hour and 7-day limits, then extra usage if enabled. The Console org (console.anthropic.com) bills any session that finds `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in its environment, at full API rates, from the first token. Claude Code prefers the key over the login when both exist.
- The Console monthly spend limit is $50. The error "You have reached your specified API usage limits" is that cap working.
- Never export an Anthropic key in a shell profile. Apps that need one read it from their own `.env`. A key in the environment is a billing bug, and the cost guard blocks the session until the user types "api key ok".
- Cost per call scales with context. A call at 400K context costs about 40x a call at 10K context, even on cache reads.
- Workflows and subagents each pay their own context. A fan-out from a large session multiplies the bill.

## Session hygiene (the assistant's side)

- One task, one session. The scope of a session is what it was opened for: its handoff or first request. A 🟢 closes a unit of work, and a prompt outside that scope does not start here: say so in one line, write the `/handoff` for it, and stop; the user continues in a fresh session. Under Orca (`ORCA_AGENT_SESSION_ID` is set), offer to start that session yourself instead of asking the user to copy the handoff: on their yes, run `orca agent launch --agent claude --worktree current --prompt "<handoff>" --focus` and report the launch. A prompt that continues the opening scope, corrects, proves, or commits what just shipped, or says "same scope" continues in place. A 🟢 on a side task does not close the session. The hook fires this once per 🟢 at any context size, on any billing. It is a scope delimiter, not a cost control. Never keep a session alive across days by compacting.
- Say the context size only where context costs money. On an API-billed session the hook blocks new prompts above 250K. On a subscription session the cost is quota, which the status line already shows: the hook says one line once above 250K and never blocks. Do not raise context on your own.
- Prefer inline work over subagents. Spawn an Agent only when the task needs a separate context, and never above 200K.
- Workflows need a user opt-in in their own words ("ultracode", "use a workflow") in the last 2 hours, and a context under 80K. Quote the cost before launching: agents × expected turns.
- Never pick a `[1m]` model variant. The default model in settings is the standard window. If the user needs 1M for one task, they switch and switch back.
- Bash output is context. Pipe through `head`, `tail`, `grep`, or `wc` instead of dumping files or logs.
- No unattended loops without a cap. `/loop`, cron routines, and Remote Control sessions each need an end condition and a cost quote.

## Lean workflow defaults

The bill is turns × context on the default model, not output. Apply these defaults to every Workflow script:

- Set `model` and `effort` per stage. Mechanical stages (map, capture, survey, list, verify) run on Haiku or Sonnet with `effort: 'low'`. Only the judge and synthesize stages inherit Opus.
- Read-only stages use `agentType: 'Explore'`. It skips the CLAUDE.md files and reads excerpts instead of whole files.
- Brief each agent narrowly: give it the file paths and excerpts it needs, and require a `schema` result. Orientation turns are the most expensive turns.
- One verifier per finding. Use a 3-vote panel only when the user asks for an audit or ultracode is on.
- Never build, test, deploy, or fix inside a workflow agent. Long edit loops belong to `/implement`; a workflow returns findings or options.
- The cost quote names the agent count per stage and each stage's model.

## Hooks

`cost-guard.js` and `spend-report.js` enforce these rules. Kill switch for one session: `COST_GUARD=0`. Global: `touch ~/.claude/.cost-guard.off`. Say so to the user if you ever use one.
