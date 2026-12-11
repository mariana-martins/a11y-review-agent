# Planning

Seven sessions. Each task has a "done when" criterion; a task is done only when the criterion holds, not when the code exists.

Status: `[ ]` not started · `[~]` in progress · `[x]` done

Tasks marked **(you)** are mine: design, manual testing, writing, and frontend code that uses a concept new to me. Each session I also write one connecting piece, chosen in the session map, against tests the agent writes first. The agent writes the rest (see `AGENTS.md`).

At the end of every session, update this file: what got done, what changed and why.

Each session ends with something that works. Sessions 1–3 are ugly on purpose: design comes in at session 4, once there is real behavior to design for. If energy runs out, stop after session 4: sessions 1–4 already make a presentable project, and 5–7 are what make it different.

## Session 1 — make text appear

Understand by the end: streaming end to end, and why the key stays on the server.

- [x] Create the public GitHub repository, the guide files, and the first commit
      Done when: the repository is live with `AGENTS.md`, `PLANNING.md` and `README.md`
- [x] Create the Next.js project with TypeScript and Tailwind
      Done when: `npm run dev` opens a page of yours on localhost
- [x] Set up tooling: Prettier, Vitest + React Testing Library, Playwright + `@axe-core/playwright`
      Done when: the format, test and end-to-end commands run and pass on the empty project, and are listed in `AGENTS.md`
- [x] Set up the local model for development
      Done when: the local server listens only on `127.0.0.1`, the chosen model answers a request, and the server URL and model name are in `.env.local`, which is git-ignored
- [x] Write the server route that calls the model and returns the whole response
      Done when: you call the route and see the complete text, still without streaming
- [x] Turn the route into a stream and consume it in the browser
      Done when: the text appears progressively, and you can explain out loud what each end does

## Session 2 — events and errors

Understand by the end: the AG-UI event model, and the failure taxonomy, which is what separates a demo from a product.

- [x] Make the route emit AG-UI events instead of raw text
      Done when: the stream is a sequence of AG-UI events, from `RUN_STARTED` to `RUN_FINISHED` or `RUN_ERROR`, and you can explain each one out loud

- [x] List the possible errors and what each one should tell the person
      Done when: the list exists in writing, before any code
- [x] Trigger each error on purpose and handle it
      Done when: local server down, model not loaded, timeout and a connection dropped mid-stream show different states, and none leaves the screen stuck

### Error list

Written before the code, then updated to the messages the code uses. Messages are UI text, so they are in English. Cases 2, 3, 4 and 6 name `.env.local` or `mlx-serve` on purpose: they only happen in local development, where the reader is the developer. Tests: `src/app/api/review/route.test.ts` (cases 1 to 10) and `src/features/review/CodeReviewer.test.tsx` (cases 11 to 15) use these case numbers. The local-model errors (2 to 5) exist only in development; in session 7 the cloud provider's errors take their place.

Rules:

- Every path ends in `done`, `error` or `truncated`. Timeouts make sure nothing waits forever.
- Before the stream opens, the route answers with an HTTP status and a JSON body `{ code, message }`. The browser reads that body on a non-200 response and shows its `message`.
- Once the stream is open, the route reports what it knows with `RUN_ERROR` and a `code`. Its message names the cause only: the route does not know whether the screen received any text.
- Results already received stay on screen. When an `error` or `truncated` state keeps results (from session 4, a step's findings; before, its text), the screen adds "The review below is incomplete." to the alert and titles them "Partial review result".
- `truncated` is left for what only the browser sees: the connection to the route closing, or a malformed event line.
- The screen does not show `code`; it is for the code that picks the state. Revisit in sessions 4 and 6.

| #   | What happens                                                                                                     | Detected by              | Reported as                       | Code                            | Message                                                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Empty or whitespace-only textarea; or, from another client, a body that is not JSON or without a string `source` | Browser, then route      | Field error, no request; HTTP 400 | `INVALID_REQUEST`               | Paste some HTML or JSX code before starting a review.                                                                                                       |
| 2   | `MODEL_BASE_URL` or `MODEL_NAME` missing                                                                         | Route, before the stream | HTTP 500                          | `SERVER_MISCONFIGURED`          | Missing MODEL_BASE_URL or MODEL_NAME in .env.local.                                                                                                         |
| 3   | `mlx-serve` not running: the route's `fetch` rejects                                                             | Route, before the stream | HTTP 503                          | `MODEL_UNREACHABLE`             | Could not reach mlx-serve. Start the model server and check MODEL_BASE_URL.                                                                                 |
| 4   | Model not loaded or `MODEL_NAME` wrong: the model server answers 404                                             | Route, before the stream | HTTP 503                          | `MODEL_NOT_LOADED`              | Model not loaded. Check MODEL_NAME and ensure it is loaded in mlx-serve.                                                                                    |
| 5   | The model server answers any other 4xx or a 5xx, or 200 without a body                                           | Route, before the stream | HTTP 502                          | `MODEL_ERROR`                   | Other 4xx or 5xx: The model server rejected the request or failed (HTTP {status}). No body: The model server returned an empty response.                    |
| 6   | No response headers from the model server within 30 s                                                            | Route, before the stream | HTTP 504                          | `MODEL_TIMEOUT`                 | The model took longer than 30s to respond. Check mlx-serve or try a smaller snippet.                                                                        |
| 7   | No `data:` line from the model for 45 s; `: keepalive` comments do not count, reasoning chunks do                | Route, during the stream | `RUN_ERROR`                       | `MODEL_STALLED`                 | The model stopped responding for 45s.                                                                                                                       |
| 8   | The model connection drops, or its stream ends without `[DONE]`                                                  | Route, during the stream | `RUN_ERROR`                       | `MODEL_DISCONNECTED`            | Drop: The connection to the model server was interrupted. No `[DONE]`: The model ended the response early.                                                  |
| 9   | A model chunk is not valid JSON                                                                                  | Route, during the stream | `RUN_ERROR`                       | `MODEL_BAD_RESPONSE`            | Received an unreadable response from the model server.                                                                                                      |
| 10  | The model stops with `finish_reason: "length"`                                                                   | Route, during the stream | `RUN_ERROR`                       | `MODEL_OUTPUT_LIMIT`            | The review reached the model's maximum length. Try reviewing a smaller snippet.                                                                             |
| 11  | The browser cannot reach the route                                                                               | Browser                  | `REQUEST_FAILED`                  | `NETWORK_ERROR`                 | Could not reach the server. Check your connection.                                                                                                          |
| 12  | Non-200 response without a readable `{ code, message }` body                                                     | Browser                  | `REQUEST_FAILED`                  | `HTTP_ERROR`                    | Server returned HTTP {status}.                                                                                                                              |
| 13  | 200 response without a body                                                                                      | Browser                  | `REQUEST_FAILED`                  | `EMPTY_BODY`                    | The server returned an empty response.                                                                                                                      |
| 14  | The connection to the route closes before a terminal event, or an event line is malformed                        | Browser                  | `truncated`                       | none                            | With results: The connection closed before the review finished. The review below is incomplete. Without: The connection closed before any response arrived. |
| 15  | `RUN_ERROR` without a known `code`                                                                               | Browser                  | `error`                           | any                             | The `message` from the event, as sent.                                                                                                                      |
| 16  | The plan run's `propose_plan` arguments are not JSON or not a valid plan, or the model answers in prose          | Route, during the stream | `RUN_ERROR`                       | `PLAN_INVALID`                  | The model did not return a usable plan. Try again.                                                                                                          |
| 17  | The plan run finishes without a plan interrupt for its tool call, or the page cannot read the plan               | Browser                  | `error`                           | `PLAN_MISSING` / `PLAN_INVALID` | The run finished without a plan. Try again. / The plan could not be read. Try again.                                                                        |
| 18  | A review request whose approved plan is missing or malformed                                                     | Route, before the stream | HTTP 400                          | `INVALID_REQUEST`               | The approved plan is missing or malformed.                                                                                                                  |
| 19  | A bug in the route while streaming                                                                               | Route, during the stream | `RUN_ERROR`                       | `INTERNAL_ERROR`                | Something went wrong on the server.                                                                                                                         |
| 20  | A step's `report_findings` arguments are not JSON or not valid findings, or the model answers in prose           | Route, during the stream | `RUN_ERROR`                       | `FINDINGS_INVALID`              | The model did not return usable findings for {criterion}. Try again.                                                                                        |
| 21  | The page cannot read a step's findings at `TOOL_CALL_END`                                                        | Browser                  | `error`                           | `FINDINGS_INVALID`              | The findings could not be read. Try again.                                                                                                                  |

Timeouts: the model has been seen thinking for up to 23 s before its first word, and `mlx-serve` sent `: keepalive` lines for about 17 s before a tool call in session 1. Thirty seconds to answer and 45 s of silence leave room for both. Status codes checked against the real `mlx-serve`: it ignores the `model` field and answers 200 with the loaded model, so case 4 cannot happen with it; it answers 400 to a malformed request, which is why only 404 means `MODEL_NOT_LOADED` (the code cloud providers use for an unknown model) and other 4xx are `MODEL_ERROR`. No 5xx could be triggered: case 5 is covered by a fake model server and the route tests.

## Session 3 — the structured plan

Understand by the end: tool use (function calling), and reliable output instead of prose.

Decided: the plan run ends with an AG-UI interrupt, and the edited plan resumes the thread. See `docs/adr/0002-plan-approval-as-an-ag-ui-interrupt.md`.

- [x] Make the model return a list of steps instead of prose
      Done when: the route returns steps your code walks through without guessing anything
- [x] Show the plan and allow editing before running
      Done when: you can delete a step and the run respects it

## Session 4 — the interface

Understand by the end: how each agent state looks, now designed against real behavior.

Decided: each review step reports structured findings through a forced `report_findings` tool call instead of prose. See `docs/adr/0003-structured-findings-through-a-tool-call.md`.

Open questions, to answer in this session:

- When a run finishes normally with all its findings, which of the seven states does the screen show? Is "finished" an eighth state?
- How does a screen reader user learn that the run has ended? (Crosses with session 6.)

- [x] Report each step's findings as data: element, why, fix, certainty (`fails` or `needs_check`) and what to verify
      Done when: the finding and uncertainty states have real data to show, and the page lists it
- [ ] **(you)** Design the seven states in Figma: empty, plan, running, finding, uncertainty, error, cancelled
      Done when: seven screens exist, not only the happy path
- [ ] **(you)** Define the visual system: typography, color, spacing, border weight
      Done when: a small set of tokens exists and the screen does not look like a template
- [ ] Implement the states
      Done when: each of the seven can be reached on the real screen

## Session 5 — cancel and redirect

Understand by the end: `AbortController` on the client and on the server.

To evaluate: AG-UI has no cancel event, but spec 1.0 adds `RUN_FINISHED` with `outcome: { type: "cancelled" }`, sent by the server when it stops a run on purpose. A client that abandons the stream has a "truncated run", not a cancelled one, and must not invent a `RUN_FINISHED`. Redirecting may fit the same interrupt and resume mechanism as session 3.

- [ ] **(you)** Cancel on the client
      Done when: the button stops the screen from updating
- [ ] Propagate the cancellation to the server
      Done when: cancelling actually stops spending tokens, instead of only hiding the result
- [ ] Redirect mid-run
      Done when: you can change course during a run without starting over, and the findings already received are kept

## Session 6 — accessibility

Understand by the end: the angle nobody has solved, and the basis for the article.

You decide how streaming content, focus and state are announced; the agent implements it, and you verify each change with a screen reader.

- [ ] **(you)** Test what exists with a screen reader and write down what is unbearable
      Done when: a list of observed problems exists, not assumed ones
- [ ] Solve the announcement of streaming content
      Done when: you can follow along without being interrupted at every token
- [ ] Solve focus when content changes under the cursor
      Done when: keyboard navigation during a run does not lose its place
- [ ] Announce agent state, progress and errors
      Done when: without looking at the screen you can tell whether it is running, stuck or finished
- [ ] Solve the focus indicator within the chosen visual style
      Done when: focus is obvious even with heavy borders everywhere

## Session 7 — publish

Understand by the end: how the project becomes a public portfolio piece without exposing your key.

Publishing has three layers, none of which costs money: demo mode as the default, an option to use your own key, and a short screen recording in the README and portfolio page.

Hosting: Vercel or GitHub Pages, to decide in this session. Both are free. GitHub Pages serves static files only, so there is no server route: demo mode must replay fixtures in the browser, and the own key would have to go from the browser straight to the provider.

Open question, to answer in this session: the own key passes through our server route for the single request that uses it. The alternative is the browser calling the provider directly, so the key goes only to the provider. Pass-through keeps one code path; direct calls ask less trust from the visitor. Decide and record an ADR.

- [ ] Record real responses as fixtures
      Done when: files exist with the chunks and timings of a real run
- [ ] Build the demo mode that replays the fixtures at the original pace
      Done when: the full experience runs with zero API calls
- [ ] **(you)** Choose the cloud provider and set a spending cap
      Done when: the cloud provider is chosen and recorded in an ADR, and a monthly limit exists in its dashboard before the first cloud call
- [ ] Add the bring-your-own-key field
      Done when: whoever pastes their own key runs live; invalid key and rate limit show their own error states; the key is stored only in the browser and used only in passing, never stored or logged on the server
- [ ] Deploy to Vercel with demo mode as the default
      Done when: a public URL exists that works and does not spend your money
- [ ] **(you)** Record a short video and write the README
      Done when: the project can be understood in thirty seconds without running anything
- [ ] **(you)** Write the case study
      Done when: it is in the portfolio with the design reasoning, not only screenshots

## Planned dependencies

Installed on first use, not before, so `package.json` never holds a line nobody can explain.

- Radix Primitives — session 4. Before installing, compare with native `<dialog>` / Popover API and check Radix's maintenance status.
- `clsx` — session 4, when the first component combines conditional classes. Add `tailwind-merge` only if components accept an external `className`.
- `@ag-ui/core` — evaluated in session 3 and not adopted: hand-written types and a small plan validator cover what the app uses. See `docs/adr/0002-plan-approval-as-an-ag-ui-interrupt.md`.
- `lucide-react` — session 4. Decorative icons get `aria-hidden`; icon-only buttons need an accessible name.

## Session log

### Session 1

Decisions so far:

- Name: `a11y-review-agent`.
- Testing: Vitest + React Testing Library for units and components; Playwright + `@axe-core/playwright` for flows and automated accessibility checks. axe covers only part of WCAG, so manual screen reader testing stays mandatory.
- Formatting: Prettier with `prettier-plugin-tailwindcss`.
- State: `useReducer` for the review session state machine. No React Query: there is no server state to cache, demo mode makes no requests, and its streaming helpers would hide the loop and the cancellation that are meant to be written by hand.
- Model: development runs against a local model, to avoid API costs. The cloud API is used only in the published version, with the visitor's own key. Cloud provider chosen in session 7.
- Local model: `mlx-serve` with `scottlowry/Swift-1.5-Qwen3.8-27b-oQ8e-mtp` (8-bit), OpenAI-compatible API. Smoke test with a forced `propose_plan` tool call: valid JSON with relevant WCAG criteria; prompt read at ~840 tokens/s, output at ~18 tokens/s; tool call arguments arrived in a single chunk after ~17 s of `: keepalive` comment lines.
- Session 2 errors are local failures (server down, model not loaded, timeout, dropped connection). Cloud errors (invalid key, rate limit) are tested in session 7, when the cloud is first called.
- Second local model: `mlx-community/Inkling-2-Mini-oQ4e-mtp` (4-bit). Same smoke test: six relevant criteria, including 2.4.7 and 2.5.8 from WCAG 2.2, phrased as checks to run rather than findings; output at ~90 tokens/s, about five times faster than Swift. Prompt read at ~80 tokens/s, likely slowed by the first load. One sample each: compare again in session 3.
- Default development model: Inkling, until we decide otherwise. Fast iterations matter more while writing the streaming loop. Swift stays available for slow-stream testing in session 6.
- `mlx-serve` now listens only on `127.0.0.1` (it was `0.0.0.0`, reachable from the local network).
- `@types/node` raised from 20 to 24: Vitest 5 requires 22 or later, and 24 is the Node version in use.
- Smoke tests: a Vitest test that the page renders its `h1`, and a Playwright test that axe finds no violations on the home page. The axe test was checked to fail on an `<img>` without `alt`.
- AG-UI enters in session 2, after session 1 has shown raw streaming without layers on top.
- Out of scope: showing how the model uses the machine's memory and resources.
- ADRs start in session 2.
- `CLAUDE.md` contains only `@AGENTS.md`, so Claude Code always loads the conventions without depending on its native `AGENTS.md` fallback.
- `create-next-app` ran with `--disable-git` so the first commit follows Conventional Commits.
- Leftover to fix in session 4: `layout.tsx` loads Geist, but `globals.css` overrides the body font with Arial.
- Route: `POST /api/review` takes `{ source }` only. Model name and system prompt are added on the server, so the browser cannot change them. The route returns only the review text, so a provider change in session 7 touches the route and not the screen.
- `next dev` now listens on `127.0.0.1` only; Playwright targets `127.0.0.1` because `localhost` may resolve to `::1`.
- Streaming: the route reads the model's SSE (buffering incomplete lines, skipping `[DONE]`), and forwards plain text chunks. The browser reads plain text, so it needs no line buffer, only `TextDecoder` with `stream: true`.
- `reasoning_content` is dropped for now: a screen reader would read the whole draft before the review. Cost: silence while the model reasons, observed from 1 s to 23 s. Sessions 4 and 6 must cover that wait with an announcement, not only an animation.
- Model changed to `ddalcu/Inkling-2-Mini-MLX-8bit`: the 4-bit model was removed from the machine. Output at ~50 tokens/s, against ~120 for the 4-bit one in the same test.
- System prompt, first draft: the model treated `<img src="a.png">` as an image it could not see and returned a generic checklist. Rewritten to state that the message is always source code, and to target WCAG 2.2 AA. Prompt design proper is session 3.
- Minimal Tailwind kept on the form for legibility; replaced in session 4. Main heading is now "Accessibility Code Reviewer".
- For the session 2 error list, found along the way: missing env vars (the URL becomes `undefined/chat/completions`); `MODEL_NAME` not matching a loaded model; a body without `source`; `request.json()` typed as `any`; a chunk that is not valid JSON; the browser not checking `response.ok`, so an error page would show as the review.
- Not handled yet, session 5: the stream reader is never cancelled when the person leaves or cancels.

### Session 2

- Default development model: `ddalcu/Qwen4-35B-A3B-MLX-Serve-8bit` (early December 2026). Mixture of experts, 35B parameters with about 3B active per token, so it is fast for its size. Not measured yet: compare with the others in session 3.
- AG-UI spec 1.0 rules that shape the route: start with `RUN_STARTED` or `RUN_ERROR`; nothing after `RUN_ERROR`; close every message before the run ends; no empty deltas; errors before the stream are HTTP errors, errors after are `RUN_ERROR`; a 200 alone is not success; consumers ignore `event:`, `id:`, `retry:` and comment lines. Reasoning events are `REASONING_*`.
- AG-UI events typed by hand, without the SDK packages, and the request body stays `{ source }` instead of `RunAgentInput`. ADR 0001; revisit in session 3.
- Review state machine: `idle`, `starting`, `streaming`, `done`, `truncated`, `error`. Actions: `SUBMIT`, `REQUEST_FAILED`, the six AG-UI events, and `STREAM_CLOSED` on every close; the current state decides whether a close is normal or truncated. Partial text stays on `error` and `truncated`.
- A malformed event line ends the reading, cancels the reader, and the run becomes `truncated`.
- Error list above. The route reports what it knows; `truncated` is for what only the browser sees. A model stream without `[DONE]` is a failure. Timeouts: 30 s to answer, 45 s of silence.
- Every case triggered against a running dev server (a fake model server, and the real `mlx-serve`). `mlx-serve` ignores the model name and answers 400 to malformed requests, so only 404 maps to `MODEL_NOT_LOADED`.
- Messages: the route names the cause; the screen, which knows whether text arrived, marks partial text. Local-only errors name `.env.local` or `mlx-serve`.
- Workflow changed at the end of the session: the question-and-answer rounds took too long and cost too much. The agent now writes everything except frontend code that uses a concept new to me, explains in one paragraph, asks one check question per session, and opens pull requests on its own. See `AGENTS.md`.

### Session 3

- The plan comes from a forced `propose_plan` tool call (`tool_choice`), so the route gets JSON arguments instead of prose. `mlx-serve` sends the arguments in a single chunk after the model reasons; the route still joins split chunks. The route validates the plan and assigns the step ids; the model never does.
- Plan approval is an AG-UI interrupt: the plan run ends with `RUN_FINISHED` and a `plan-approval` interrupt pointing at the tool call; the page answers with `resume` on the same `threadId`. ADR 0002. `@ag-ui/core` and `RunAgentInput` not adopted.
- The review run makes one model request per approved step, inside `STEP_STARTED` / `STEP_FINISHED`. A removed step is never sent to the model, so the run respects the edit by construction, not by prompt.
- The route keeps no state between runs: the page sends the source it planned for and the kept steps back, and the route validates them.
- Model streaming moved to `src/app/api/review/model.ts` (one call, read as chunks, every failure as a code), prompts to `prompts.ts`. The error codes and timers are unchanged; errors in a later step become `RUN_ERROR`, since the stream is already open.
- Page: the reducer gained `planning`, `plan_ready` and `reviewing`, with results per step. Removing a step moves focus to the next step's Remove button, else the previous one, else the plan heading; the plan heading takes focus when the plan arrives. Announcements stay for session 6.
- Model measured on the plan request: prompt read at ~1650 tokens/s, output at ~22 tokens/s; a plan takes about 20 s, most of it reasoning; a two-step review took 22 s. The other models were not compared: only this one is loaded.
- Workflow: the agent wrote the whole session under the new rules and reported it as a summary, which was too abstract to learn from. Adjusted in `AGENTS.md`: each session now starts with a visual map of the flow with example data, has two or three checkpoints, and I write one connecting piece against tests written first.

### Session 4

- Session map first (https://claude.ai/artifact/9cUMAxWWzwbi53PEnpASyj): the seven states against the current code showed that "finding" and "uncertainty" need structured output, "cancelled" waits for session 5, and error list row 1 was wrong (the browser never blocked an empty submit; the route answered 400).
- Decided: the screen blocks an empty submit. The button stays enabled; submitting marks the textarea `aria-invalid`, describes it with the row 1 message and focuses it, with no request. A disabled button would give no reason and leave the Tab order. The route's 400 stays for other clients.
- Option B over streaming prose: every step forces a `report_findings` tool call; `parseFindings` in `src/features/findings/` validates it for the route and the page. ADR 0003. New error rows 20 and 21, `FINDINGS_INVALID`.
- The route's plan run and review run share `readToolArguments` (join the tool call's argument chunks, parse once the model is done) and `sendToolCall` (START, ARGS, END). The step prompt forbids invented content in `fix`: the model had made up chart data for an alt text; it now writes placeholders such as `alt="[what the chart shows]"`.
- My connecting piece: the reducer's `TOOL_CALL_START`, `TOOL_CALL_ARGS` and `TOOL_CALL_END` cases in `reviewing`, written against tests the agent wrote first, with a frame-by-frame page of the reducer to get unstuck (https://claude.ai/artifact/6Z7pzLAzEwC1ei92VDzBTR). `StepResult` holds `findings` (`null` until the call ends, `[]` for none) instead of `text`.
- Measured in the browser with the local model and a four-element snippet: plan 20 s, four-step review 31.5 s (about 8 s per step). A single curl with a smaller snippet was faster (6 s plan, 2 s per step), so design for the browser numbers.
- Seen in real answers, for the design: `needs_check` appears only when the markup is truly ambiguous; the same element shows up under several criteria; `fix` sometimes holds two alternatives joined by prose.
- Visual system: tokens exported from Figma to `src/app/tokens.css` and imported by `globals.css`; nothing uses them yet. Dark theme only: the Figma Starter plan allows one mode per variable collection. Draft screens for sessions 5 and 7 already exist in Figma (redirect, demo mode, own key, key rejected, rate limit), to adjust when those sessions start.
