# VibeCheck Architecture Overview

## Event Schema

- Common fields: `schemaVersion`, `type`, `time`, `data`
- Types:
  - `task_started`, `task_completed`, `plan`, `note`
  - `tool_start`, `tool_result`, `file_patch`, `git_commit`
  - `run_result`, `permission_required`
  - Final: `note{phase:summary}` with `{ ok, failedStep, artifacts }`

### Artifacts (previews only)
- read → `{ path, startLine, maxLines, truncated, contentPreview }`
- search → `{ query, count, topMatches:[{file,line,snippet}] }`
- edit → `{ applied:[{path,hunks}], artifacts:{ diffPreview, files:[{path,hunks,added,removed}] } }`
- run_result → `{ cmd, args, exitCode, durationMs, stdoutPreview, stderrPreview, stdoutPath, stderrPath }`

## Tools

- read: bounded file access with truncation
- search: ripgrep-first with JS fallback
- edit: unified diff apply (strict), optional create
- run: sandboxed shell wrapper with allowlist/blocklist gates, timeouts, and log files
- git: checkpoints and revert

### Helpers
- README resolver: resolves README across variants for single-op reads
- Demo picker: newest demo folder by mtime within `<repo>/.vibecheck`
- Filename resolver: resolves `@filename` with disambiguation for writeTests

## Orchestrator Modes

- `answer_only`: no tool calls; the agent should answer directly (stubbed)
- `single_op`: one safe op (default: read README)
- `multi_step`: provider-driven plan (scripted provider for tests)

## Replay

Deterministic replay via `vibecheck replay <events.jsonl>` renders a timeline from logged events.
