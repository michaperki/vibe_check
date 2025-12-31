# VibeCheck Conversations — Threads, Runs, and a Path Forward

This note captures how the system works today (runs-only), the problem you’re seeing (every Chat is a new “thread”), and a concrete, incremental design to introduce first‑class conversation threads without losing the observability and safety you already have.

## Where We Are (Today)

- Event store: single JSONL file (e.g., `.vibecheck/events.jsonl`).
- Identity:
  - `runId` is created per Chat send (`agent-<ts>`), and added to every event via `CombinedEventLog` context.
  - No `threadId` exists; the UI groups by `runId` using a sticky-runId heuristic.
- UI model:
  - Left: Runs list. Each Chat → a new Run → a new list item.
  - Main: Run details (Context, Steps timeline, Artifacts, Raw events).
- Provider modes (OpenAI):
  - `chat` (message_only): emits assistant text only (no tools).
  - `plan` (proposed): strict JSON plan, no execution.
  - `apply` (gated): strict JSON plan; executes only if approved.
- Safety/observability:
  - Provider beacon note (`phase=provider`) logs `providerName`, `providerSource`, `providerMode`, `hasOpenAIKey`.
  - Edit/run events and file diffs are logged deterministically.

Consequence: every Chat send is an isolated run with no thread context; the LLM only sees the latest user message.

## The Problem (User Experience)

- Feels like “new thread every time.” There’s no persistent conversation context like Codex/GPT/Claude chat.
- You can’t “continue” a conversation because there is no thread identity or message history.
- Runs (and their artifacts) aren’t aggregated under a human‑named conversation.

## Goal: GPT‑style Threads, VibeCheck‑style Safety

- First‑class `threadId` to group messages/runs.
- “Chat” view per thread while preserving run‑level timeline / artifacts / approvals.
- LLM context built from thread history (bounded + summarized), not the whole repo history.

## Proposed Design

### Identity/Events
- Add `threadId` to every event (alongside `runId`, `cwd`).
- Server creates a `threadId` unless provided by client; client can send `?thread=<id>` to continue a conversation.
- Backward compatibility: legacy events without `threadId` can be treated as single‑run threads; UI can let user adopt old runs into a new thread.

### API
- `POST /api/agent?thread=<id>&mode=<chat|plan|apply>&approve=0|1`
  - Creates a new Run under thread `<id>` (or creates a new thread if omitted).
- `GET /api/threads`
  - Returns thread summaries: `{ threadId, title, createdAt, updatedAt, runCount, lastMessage }`.
- `GET /api/thread/:threadId`
  - Returns a derived thread model (messages, runs[] with summaries, artifacts summary) and raw events.

### UI
- Sidebar: Threads list + “New Chat” button.
- Main (thread view):
  - Messages timeline (user/assistant) derived from `task_started` + `assistant` notes across runs.
  - Runs list scoped to the thread (select to see full Run details: steps, diffs, logs).
  - Chat input bound to the selected thread; Mode selector + Approve checkbox already exist.

### Derived Models
- `buildThreadModel(events) => { threadId, title, messages[], runs[], lastUpdated, artifactsSummary }`
  - messages[] derived from `task_started/request` and `note.phase=assistant`.
  - runs[] are the existing run summaries in this thread.
  - artifactsSummary aggregates edit counts and last run status across runs.
- Keep `buildRunModel` for per‑run details (already implemented).

### LLM Context (When provider = openai)
- Chat mode: construct messages from the thread’s last N exchanges:
  - `[system]` persona + guardrails
  - `[user/assistant]` pairs from prior runs in this thread (bounded)
  - `[user]` current instruction
- Plan/apply modes: use a concise preface (e.g., last assistant’s plan summary) + current instruction; still require strict JSON for plan/apply.
- Optional rolling thread summary note to keep token usage small for long threads.

### Safety and Approvals
- Apply remains gated (env `VIBECHECK_APPROVE=1` or `?approve=1`).
- Only execute parsed JSON plans (never freeform prose).
- Provider beacon includes `threadId` and `runId` so provenance is unambiguous.

## Incremental Implementation Plan

1) Thread IDs (plumbing)
- Add `threadId` support to POST `/api/agent`; generate a new `thread-<ts>-<rand>` when omitted.
- Include `{ threadId }` in CombinedEventLog context so all events carry it.

2) API: Threads
- Add `GET /api/threads` and `GET /api/thread/:threadId` using the existing log + a new `buildThreadModel`.

3) UI: Threads Sidebar
- Add a Threads list view; “New Chat” creates a new `threadId` and focuses Chat bound to it.
- Update Chat send to include `?thread=<id>`.

4) LLM Context
- In OpenAI provider, when `threadId` is present, load prior thread messages (bounded), build the message array, and pass it to the API call.
- For plan/apply, keep strict JSON; add a concise context prefix if needed.

5) Thread Summaries / Token Control (optional)
- Emit thread summary notes to cap context (e.g., after every N runs, create/update a summary note).

6) Backfill/Adoption (optional)
- UI affordance to adopt a legacy run into a thread (adds a small `note phase=thread` marker that links them logically in UI models).

## Acceptance Criteria

- Sending multiple messages under a chosen thread produces runs with the same `threadId`.
- Thread view shows a coherent message history (user/assistant) across runs, plus per‑run timelines/artefacts.
- Chat mode uses last N messages in the thread for context; plan/apply remain strict & gated.
- Provider beacon clearly logs `threadId`, `runId`, `providerName`, `providerMode`, `hasOpenAIKey`.

## Risks & Mitigations

- Misattribution across threads: fixed by explicit `threadId`; don’t rely on sticky `runId` for thread grouping.
- Token growth: bound thread history + rolling summaries.
- Backwards compatibility: legacy runs appear as one‑run threads; users can adopt them.

## Open Questions

- Thread titles/naming: derive from first instruction vs editable by user.
- SSE for live updates by thread: nice‑to‑have after V0 threads.
- Cross‑thread search: eventually index assistant text and artifacts to let users find prior work.

---

This plan extends current primitives (events.jsonl, derived models, UI components) without large migrations, keeps safety controls intact (gated apply), and makes conversation context a first‑class concept that can scale with longer projects.
