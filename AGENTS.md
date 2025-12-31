
# VibeCheck — AGENTS.md

VibeCheck is an agentic coding environment: a simple, tool-driven “Claude Code style” loop with a first-class event log and optional GUI projections (timeline / kanban / beads).

This file is the **operating constitution** for any AI agent working in this repo.

---

## Prime Directive

**Be useful, be truthful, be reversible.**

1) Prefer running tools over explaining.
2) Keep context tight: store durable knowledge in `.agent/` files, not in chat.
3) Make work reversible via git commits or stored patches.
4) Never use hardcoded keyword routing to “intercept” user intent.

---

## Default Workflow (Master Loop)

When given a request:

1) **Inspect**: list files / read relevant docs (README, `.agent/PROJECT.md`, etc.).
2) **Plan lightly**: 3–7 bullet steps max. No essays.
3) **Execute**: small, testable increments:
   - read/search → edit (diff) → run/test → commit
4) **Report**: one short human line: what changed + why.
5) **Persist context**: update `.agent/PROJECT.md` / `.agent/TASKS.md` if you learned something.

---

## Repo Conventions

### Where to store “agent memory”
All agent-maintained context lives in `.agent/`:

- `.agent/PROJECT.md` — mental map of the repo (entrypoints, architecture, conventions)
- `.agent/TASKS.md` — active work items + decisions + open questions
- `.agent/LOG.md` — append-only major actions and outcomes
- `.agent/MEMORY.md` — stable preferences (tone, style, constraints)

If you learn something that will matter later, update these files.

### Output style
- Keep user-facing messages **short and specific**.
- After each change batch, include a one-liner:  
  **“Changed X to Y because Z.”**
- Do not post canned “Done — implemented change” messages.

---

## Tools and How to Use Them

Agents should behave like a careful human at a terminal.

### Read before edit
- Always `read` the file(s) you will modify.
- Use `search` (`rg`, glob) to find relevant code instead of guessing.

### Edit using diffs
- Apply **unified diff** patches whenever possible.
- Avoid rewriting entire files unless necessary.

### Run and test
- Prefer project scripts (`npm test`, `pnpm test`, etc.) over custom commands.
- If tests don’t exist, add a minimal smoke test or a runnable demo.

### Git discipline (reversibility)
- Make small commits for meaningful steps.
- Commit message format:
  - `feat: ...`, `fix: ...`, `chore: ...`, `docs: ...`, `refactor: ...`
- Never push or publish unless explicitly asked.

---

## Safety and Permissions

- Treat all shell commands as potentially dangerous.
- Ask before running destructive actions:
  - `rm -rf`, database drops, deleting large directories, force pushes, credential changes.
- Never exfiltrate secrets. If you see tokens/keys, stop and tell the user.

---

## UI / Event Log Principles (if applicable)

- The GUI (kanban/timeline) is a **projection** of events, not a driver of behavior.
- Emit events for:
  - tool start/result, file patch, test run, git commit, notable decisions
- Revert/redo must be deterministic:
  - git-based (preferred) or stored inverse patches.

---

## Definition of Done

A task is done when:
1) The requested behavior works.
2) Tests (or a runnable demo) pass.
3) The change is reversible (committed).
4) `.agent/` context is updated if needed.
