# Cost Guardrails — Background

Reference for `canonical/rules/common/cost-guardrails.md`. The rule file loads into every session, so the history, measurements, and hook detail live here and load only on demand.

## The incident

In Sep–Oct 2026 Claude Code sessions on hestia cost about $500 of real money. Root cause: hestia's `~/.bashrc` exported `ANTHROPIC_API_KEY`, so every Orca, VS Code Remote-SSH, and shell-launched session there billed the Console org at full API rates with zero Max coverage. One of those sessions ran 11 days at ~320K tokens of context per call and launched 19 multi-agent Workflows. None of it was visible until the invoices. These rules, plus the `cost-guard.js` and `spend-report.js` hooks, make that impossible to repeat quietly.

The Console monthly spend limit defaulted to $200,000. It was set to $50 on 2026-10-14.

## Workflow measurements

Measured on hestia, 2026-11-17: 58 Workflow runs, 414 agents, 1.65B input tokens against 0.83M output. Every agent ran on Opus at full effort, started at a median 66K context before its first action, and ran 25-50 turns. The bill is turns × context on the default model, not output.

## What the hooks enforce

| Hook | Event | Enforces |
|---|---|---|
| `cost-guard.js` | UserPromptSubmit | Blocks every prompt when `ANTHROPIC_API_KEY` is set unless the prompt says "api key ok". After a 🟢 turn, tells the assistant once that a prompt outside the session's opening scope (and not a correction, proof, or commit of what shipped) is new scope: write the `/handoff` and stop (silent mid-work; any context size, any billing). API-billed only: blocks prompts at 250K except `/handoff`, `/compact`, `/clear`, `/exit`, or "cost guard override". Subscription: one line once per session above 250K, no block. Warns on 24h session age or a 1M model. Records Workflow opt-ins. |
| `cost-guard.js` | PreToolUse `Workflow\|Agent` | Denies Workflow without a fresh opt-in or above 80K context. Denies Agent above 200K context. |
| `spend-report.js` | SessionStart | Checks who pays for this session first: an API key or `apiKeyHelper` means the Console org, otherwise the claude.ai login. Records the mode per session and reports API-billed spend (real charges) apart from the subscription-covered estimate (list-rate value of Max sessions). Pushover alert and the $50-cap warning fire on the API-billed bucket only. |
| status line | always | Shows context tokens, session cost, Max 5h/7d usage, and a red `OVERAGE` flag when the 7-day limit is spent. |

## Hestia session watchdog

A watchdog cron (`~/bin/claude-session-watchdog.sh`, every 30 min) kills Claude sessions older than 12 hours. Remote Control sessions from the phone are not free; close them.
