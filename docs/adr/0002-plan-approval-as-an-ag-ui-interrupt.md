# 0002. Plan approval as an AG-UI interrupt

Date: 2026-12-08 · Status: accepted · Revisits: [0001](0001-ag-ui-without-the-sdk.md)

## Context

Session 3 splits a review in two: the model proposes a plan (one WCAG criterion per step), the person removes the steps they do not need, then the review runs the steps that are left. The plan must reach the code as data, not prose, and the review must not run a step the person removed.

AG-UI 1.0 has a pattern for "stop and ask the person": a run ends with `RUN_FINISHED` and `outcome: { type: "interrupt", interrupts: [...] }`, and the answer comes back in a new run on the same `threadId`, in `RunAgentInput.resume` as `{ interruptId, status: "resolved" | "cancelled", payload }`. An interrupt can point at the tool call it asks about through `toolCallId`. The spec has no pattern specific to editable plans.

ADR 0001 left two questions for this session: whether `@ag-ui/core` pays for itself, and whether the request body should become `RunAgentInput`.

## Decision

- The plan comes from a forced tool call: the model must call `propose_plan` with `{ steps: [{ criterion, check }] }`. The route validates the arguments, gives each step an id, and sends them to the page as `TOOL_CALL_START`, one `TOOL_CALL_ARGS` and `TOOL_CALL_END`.
- The plan run ends with a `plan-approval` interrupt pointing at that tool call. The edited plan goes back as the interrupt's answer: `resume: [{ interruptId: "plan-approval", status: "resolved", payload: { steps } }]`, with the same `threadId`.
- The review run makes one model request per approved step, each inside `STEP_STARTED` / `STEP_FINISHED` named by the step id. A removed step is never sent to the model, so respecting the edit does not depend on the model obeying a prompt.
- The route keeps no state between runs. The page sends the source and the approved steps again, and the route validates them like any other input.
- Still no SDK packages. The new events are typed by hand, and plan validation is a small function shared by the route and the page in `src/features/plan/`. `@ag-ui/core` would add `zod` for validation we already do in a few lines.
- The request body uses the spec's names for the fields it needs (`threadId`, `resume`) next to `source`, instead of the whole `RunAgentInput`. `messages`, `tools`, `context` and `state` have no use yet: the page is the only client and there is no conversation history.

## Consequences

- Planning and reviewing are two requests, so the plan can wait on screen for as long as the person needs, with no connection held open.
- One request per step costs one prompt read per step: with the local model, about 0.2 s of prompt reading each, plus the answer. Fine locally; to measure again with the cloud provider in session 7.
- The route trusts the steps the page sends back, after validation. A client could send steps the model never proposed. That is acceptable: the steps only shape the questions asked about the person's own code.
- Session 5 (redirect mid-run) can reuse the same thread-and-resume mechanism.
- Revisit `RunAgentInput` if a second client appears or the review becomes a conversation.
