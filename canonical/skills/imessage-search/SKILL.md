---
name: imessage-search
description: "Search the user's iMessage history with one contact for instances of something — exact words, or fuzzy patterns like \"times they cancelled plans\" or \"every time we talked about moving\" — and report each hit with its surrounding conversation, verified in context. macOS only, read-only, private. Use when the user asks to search, find, dig up, or count things in their texts or iMessages with a specific person."
argument-hint: "<contact name, phone, or email> <what to look for>"
allowed-tools: Bash, Read
---

# /imessage-search — Find It, Then Check It in Context

A keyword hit is a candidate, not a finding. The first pass over-counts: a
"rain check" turns out to be mutual, a "can't make it" turns out to be a
family emergency, a cancellation turns out to be someone else's. **Every hit
is re-read inside its surrounding messages and re-classified before it is
reported.** That verification pass is the point of this Skill.

## Privacy Contract

- Read-only. Open `chat.db` and the AddressBook with `mode=ro`. Never write to them.
- Exports go in the session scratchpad, never the repo, the brain, or any upload.
- Never send message content to an external service, MCP, subagent, or artifact.
- Delete every export when the user says they are done, and confirm the folder is empty.

## Workflow

`scripts/thread.py` (relative to this Skill) does the mechanical parts. Run it
with `python3 -I`. Set `S` to the scratchpad path.

1. **Check access.** `sqlite3 -readonly ~/Library/Messages/chat.db "select count(*) from message"`.
   "authorization denied" / "unable to open" → Full Disk Access is missing for
   the terminal or editor. Tell the user (System Settings → Privacy & Security →
   Full Disk Access, then restart the app). Do not work around it.
2. **Resolve the contact.** `thread.py handles "<name|phone|email>"`. Any of the
   three resolves through the Contacts card, so a phone number also pulls in the
   person's emails (and vice versa). One person usually has several handles
   (iMessage, SMS, RCS, email) — all are included. Show the user which handles
   matched if there is any doubt.
3. **Export the 1:1 thread.** `thread.py export "<contact>" $S/thread.tsv <FirstName>`.
   It decodes `attributedBody` (where newer macOS keeps the text), drops tapback
   reactions, and prints the message count and date span. Only chats whose sole
   other participant is this person are included — group chats are out unless
   the user asks.
4. **Pass 1 — keywords.** `grep -n -i -E` the TSV for the obvious phrasings of
   the target. Pull ±3-line windows and read them.
5. **Pass 2 — their dialect.** From pass-1 hits, learn how *this person* says
   it ("it's slow for me", "fade", "punt", "I'm out"). Grep again on those
   terms, filtered to their side, and read the new windows. Fuzzy topics need
   this pass; keywords alone miss most of them.
   **"Who started it" questions** (who sends good morning first, who reaches
   out after a fight): `thread.py firsts $S/thread.tsv '<regex>' [day_start_hour]`
   tags every match **first** (nobody texted earlier that day), **reply** (the
   other side matched earlier that day), or **midthread**. Treat `first` and
   `midthread` as candidates for pass 3 — a `midthread` is often a real
   initiation preceded by "I just woke up", and a `first` can still be a false
   match ("Saturday morning").
6. **Pass 3 — verify in context.** For each candidate, read a wider window:
   `thread.py context $S/thread.tsv <line>:<before>:<after>` (default 8 before,
   4 after; widen until the plan's setup is visible). For each, decide:
   - Did the thing actually happen as the user framed it? (Was there a real plan?
     Who backed out first? Was it rescheduled rather than dropped? Did they
     start it, or answer the user?)
   - Classify it: **strong** (clear instance), **weak** (loose plan, never
     committed, rescheduled, or a reply rather than an initiation), **mutual**
     (both agreed), **excusable** (illness, emergency, outside their control),
     or **drop** (false positive). Adapt the class names to the question and
     say what each means in the report.
   - Write one plain-English note on what the context shows.
7. **Report.** Lead with the verified count by class. Then each instance,
   newest first: a heading with date, what it was, and its class; the excerpt
   in a code block with `▶` on the key line; one line of what the context shows.
8. **Name the blind spots** in a short section:
   - Silent no-shows, calls, and FaceTime leave no text to find.
   - Group chats were excluded.
   - Coverage starts at the export's first date (older history may not be synced).
   - For a pattern the user is using in an argument, count the user's own
     instances too, so they see both sides.
9. **Clean up.** When the user says they are done, `rm` the exports and `ls -A`
   the scratchpad to prove it is empty.

## Completion criteria

- [ ] Every reported hit was read in a context window, not just matched
- [ ] Each hit carries a class and a one-line context note
- [ ] Counts reported are post-verification counts
- [ ] Blind spots named
- [ ] Exports deleted on "done", folder shown empty
