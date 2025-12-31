
# VibeCheck

VibeCheck is a **Claude Code–style coding agent runtime**: a simple master loop + a small set of powerful tools (read/search/edit/run/test/git), with strong context hygiene and reversible changes.

The goal: an agent that feels **human**, stays **fast**, and doesn’t become brittle from over-engineered routing.

---

## What VibeCheck Is

- **CLI-first agent runtime** with a clean “while loop + tool calls” architecture
- **Context engineering** via durable repo files (`.agent/PROJECT.md`, etc.)
- **Event stream** that can power a GUI (timeline / kanban / beads) without forcing behavior
- **Deterministic undo/redo** via git commits or patch inversion

---

## Core Principles

1) **Simple architecture wins**: one loop, few tools.
2) **Tools over talk**: read/search/edit/run instead of guessing.
3) **Context is precious**: compress outputs; persist durable knowledge on disk.
4) **Reversibility is mandatory**: every meaningful step can be reverted.
5) **No hardcoded intent interception**: avoid keyword routers and canned replies.

---

## Repo Structure (planned)

- `.agent/` — durable agent context
  - `PROJECT.md` (mental map)
  - `TASKS.md` (work items + decisions)
  - `LOG.md` (append-only actions)
  - `MEMORY.md` (stable preferences)
- `src/` — agent runtime + tool implementations
- `ui/` (optional) — GUI that renders the event stream
- `examples/` — demo repos / tasks
- `docs/` — deeper design notes

---

## How It Works (high level)

1) User gives a request.
2) Agent reads/searches the repo.
3) Agent edits via **unified diffs**.
4) Agent runs/tests changes.
5) Agent commits a reversible step.
6) Agent emits events the UI can render.

---

## Getting Started

> Coming soon: CLI install + first “hello world” agent run.

For now, the two key docs:
- `AGENTS.md` — operating rules for any agent working in this repo
- `.agent/PROJECT.md` — the evolving mental map (created as the repo grows)

---

## Try It In 30 Seconds

1) `npm run build`
2) `node dist/cli.js watch --root`  (Terminal A)
3) `node dist/cli.js demo`          (Terminal B)
4) `node dist/cli.js watch --demo`  (optional)

Notes:
- `watch --root` streams all events to the repo log.
- `demo` writes to its own demo log and the repo root log by default.
- Use `patch`, `patch-inline`, and `revert` to see live updates.

---

## CLI Cheatsheet

- Demo and Watch
  - `node dist/cli.js demo` — scaffolds a demo workspace and runs a smoke patch+run
  - `node dist/cli.js watch --root` — tail the repo root events
  - `node dist/cli.js watch --demo` — follow the newest demo’s log

- UI
  - `node dist/cli.js ui --file .vibecheck/events.jsonl --port 8787` — serve a local UI (polls the events log)

- Agent (scripted provider)
  - `node dist/cli.js agent "script:hello"` — auto-picks newest demo cwd
  - `node dist/cli.js agent "write tests for @hello"` — resolves filename to hello.js
  - All support `--cwd <path>` to target any workspace

- OpenAI provider (chat-only)
  - Put `OPENAI_API_KEY=...` (and optional `OPENAI_MODEL`) in `.env`
  - Set provider: `VIBECHECK_PROVIDER=openai`
  - Launch UI and use Chat: `node dist/cli.js ui --file .vibecheck/events.jsonl --port 8787`
  - Or CLI: `node dist/cli.js agent --provider openai "Hello world"`
  Notes:
  - The UI server exposes POST `/api/agent` as localhost-only and requires a random token automatically handled by the web client via GET `/api/meta`. The header name is `x-vibe-token` (or `Authorization: Bearer <token>`).
  - The assistant response appears as an `assistant` note in the run details; no tools are executed in this mode.
  - The run will log a `provider` note with `providerName`, `providerSource` (query|flag|env|process_env|default), and `hasOpenAIKey` (boolean only).

- Patch tools
  - `node dist/cli.js patch <diff> [--allow-create] [--dry-run] [--no-commit]`
  - `node dist/cli.js patch-inline --file <p> --from ".." --to ".." [--force]`

- Git safety
  - Auto-commit checkpoints after successful patch if inside a git repo
  - `node dist/cli.js revert` reverts the last checkpoint deterministically

- Replay filters
  - `node dist/cli.js replay .vibecheck/events.jsonl --runs 3`
  - `node dist/cli.js replay .vibecheck/events.jsonl --since "2025-12-29T13:50:00Z"`
  - `node dist/cli.js replay .vibecheck/events.jsonl --runId demo-`

---

## Event Schema (v1)

- Every event includes `schemaVersion: "1"`, `type`, `time`, and `data`.
- Tools emit artifacts and previews (bounded length); full logs live on disk.
- Notable events:
  - `task_started`, `task_completed`, `plan`, `note`
  - `tool_start`, `tool_result`, `file_patch`, `git_commit`
  - `run_result`, `permission_required`
- Notes phases used by the CLI and UI hints:
  - `context`, `inspect`, `resolve_target`, `disambiguate`, `assistant`, `remediation`, `demo_created`, `ui_hint`, `summary`

## Roadmap

### MVP
- master loop + tool schemas
- read/search/edit/run
- event log (JSONL)
- git-based undo

### V1
- sub-agent tasks
- test runner integration
- streaming timeline UI
 - OpenAI (or other) provider plan approval and tool execution

### V2
- multi-ticket context packs (Jira-like)
- per-ticket branches + PR creation
- model/budget switching per ticket

---

## Contributing

- Keep changes small and reversible.
- Prefer tests or runnable demos over screenshots.
- If you change behavior, update `.agent/PROJECT.md` or docs accordingly.

---

## License

TBD
