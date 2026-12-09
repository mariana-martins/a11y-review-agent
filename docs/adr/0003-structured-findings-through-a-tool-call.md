# 0003. Structured findings through a tool call

Date: 2026-12-09 · Status: accepted · Builds on: [0002](0002-plan-approval-as-an-ag-ui-interrupt.md)

## Context

Until session 3, each review step returned prose: the model wrote numbered blocks in plain text, streamed as `TEXT_MESSAGE_CONTENT`, and the page showed them in a `<pre>`. Session 4 designs the screen's states, and two of them, "finding" and "uncertainty", need data the page can read: which element fails, why, the fix, and whether the markup alone proves the failure. Prose would have to be parsed by guessing.

The plan already solved the same problem in session 3 with a forced tool call (ADR 0002), and the local model handles `tool_choice` reliably: it reasons, then sends the arguments in one chunk.

Two options were weighed in the session 4 map:

- A. Keep streaming prose and add a final structured summary.
- B. Each step answers only with a forced `report_findings` tool call.

## Decision

Option B.

- Each step's request forces `report_findings` with `{ findings: [{ element, why, fix, certainty, verify? }] }`. `certainty` is `fails` (the markup shows the failure) or `needs_check` (it depends on context the markup cannot show); `verify`, required with `needs_check`, says what the author must check. An empty list means no issue for the criterion.
- The route validates the arguments with `parseFindings` (`src/features/findings/`, shared by the route and the page) and sends them inside the step as `TOOL_CALL_START`, one `TOOL_CALL_ARGS` and `TOOL_CALL_END`. Invalid findings end the run with `RUN_ERROR` `FINDINGS_INVALID`; the steps already sent stay on screen.
- The page reads the arguments only at `TOOL_CALL_END`, as the spec requires, and stores the findings on the current step.
- The prompt forbids invented content in `fix`: anything the source does not show, such as alt text or label wording, is a placeholder in square brackets.

## Consequences

- Nothing streams within a step: the findings arrive whole after the model reasons, about 8 s per step with the local model. The screen shows a step as running, then complete; there is no partial text to show or to lose.
- The screen can lay out findings, count them, and tell failures from things to check, without parsing prose.
- A model that answers in prose, or with malformed arguments, fails loudly (`FINDINGS_INVALID`) instead of showing unreadable text.
- Steps are reviewed independently, so the same element can appear under several criteria. Merging or grouping them is a design question, not a route one.
- `fix` sometimes holds two alternatives joined by prose. Tighten the prompt if the design needs pure code there.
