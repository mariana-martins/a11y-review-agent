# 0001. Speak AG-UI without the SDK packages

Date: 2026-12-07 · Status: accepted

## Context

From session 2 the review route streams AG-UI events instead of plain text. The protocol ships `@ag-ui/core` (types and validation schemas, requires `zod`) and `@ag-ui/encoder` (event encoding, depends on `@ag-ui/proto`, a protobuf package). The spec's request body is `RunAgentInput` (thread, run, messages, tools, state). Session 2 uses six events: `RUN_STARTED`, `RUN_FINISHED`, `RUN_ERROR` and the three `TEXT_MESSAGE_*` events. The route has one client, the app's own page.

## Decision

- Type the six events by hand in `src/features/ag-ui/`, as a union told apart by `type`.
- Encode each event for SSE by hand: one `data:` line with the JSON, then a blank line. No `@ag-ui/encoder`.
- Keep `{ source }` as the request body instead of `RunAgentInput`.

## Consequences

- No new dependencies, and every line of the event code can be explained.
- Nothing checks at runtime that an event matches the spec: the types only check the app's own code.
- Revisit in session 3, when tool calls and interrupts make the event set larger and resuming a run needs `threadId` in the request: that is when `@ag-ui/core` and `RunAgentInput` may pay for themselves.
