# Planning

Seven sessions. Each task has a "done when" criterion; a task is done only when the criterion holds, not when the code exists.

Status: `[ ]` not started · `[~]` in progress · `[x]` done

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

- [ ] Make the route emit AG-UI events instead of raw text
      Done when: the stream is a sequence of AG-UI events, from `RUN_STARTED` to `RUN_FINISHED` or `RUN_ERROR`, and you can explain each one out loud

- [ ] List the possible errors and what each one should tell the person
      Done when: the list exists in writing, before any code
- [ ] Trigger each error on purpose and handle it
      Done when: local server down, model not loaded, timeout and a connection dropped mid-stream show different states, and none leaves the screen stuck

## Session 3 — the structured plan

Understand by the end: tool use (function calling), and reliable output instead of prose.

To evaluate: AG-UI models "pause for human input" as `RUN_FINISHED` with an `interrupt` outcome, resumed by a new run on the same thread. Candidate fit for editing the plan before running.

- [ ] Make the model return a list of steps instead of prose
      Done when: the route returns steps your code walks through without guessing anything
- [ ] Show the plan and allow editing before running
      Done when: you can delete a step and the run respects it

## Session 4 — the interface

Understand by the end: how each agent state looks, now designed against real behavior.

Open questions, to answer in this session:

- When a run finishes normally with all its findings, which of the seven states does the screen show? Is "finished" an eighth state?
- How does a screen reader user learn that the run has ended? (Crosses with session 6.)

- [ ] Design the seven states in Figma: empty, plan, running, finding, uncertainty, error, cancelled
      Done when: seven screens exist, not only the happy path
- [ ] Define the visual system: typography, color, spacing, border weight
      Done when: a small set of tokens exists and the screen does not look like a template
- [ ] Implement the states
      Done when: each of the seven can be reached on the real screen

## Session 5 — cancel and redirect

Understand by the end: `AbortController` on the client and on the server.

To evaluate: AG-UI has no cancel event, but spec 1.0 adds `RUN_FINISHED` with `outcome: { type: "cancelled" }`, sent by the server when it stops a run on purpose. A client that abandons the stream has a "truncated run", not a cancelled one, and must not invent a `RUN_FINISHED`. Redirecting may fit the same interrupt and resume mechanism as session 3.

- [ ] Cancel on the client
      Done when: the button stops the screen from updating
- [ ] Propagate the cancellation to the server
      Done when: cancelling actually stops spending tokens, instead of only hiding the result
- [ ] Redirect mid-run
      Done when: you can change course during a run without starting over, and the findings already received are kept

## Session 6 — accessibility

Understand by the end: the angle nobody has solved, and the basis for the article.

- [ ] Test what exists with a screen reader and write down what is unbearable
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
- [ ] Choose the cloud provider and set a spending cap
      Done when: the cloud provider is chosen and recorded in an ADR, and a monthly limit exists in its dashboard before the first cloud call
- [ ] Add the bring-your-own-key field
      Done when: whoever pastes their own key runs live; invalid key and rate limit show their own error states; the key is stored only in the browser and used only in passing, never stored or logged on the server
- [ ] Deploy to Vercel with demo mode as the default
      Done when: a public URL exists that works and does not spend your money
- [ ] Record a short video and write the README
      Done when: the project can be understood in thirty seconds without running anything
- [ ] Write the case study
      Done when: it is in the portfolio with the design reasoning, not only screenshots

## Planned dependencies

Installed on first use, not before, so `package.json` never holds a line nobody can explain.

- Radix Primitives — session 4. Before installing, compare with native `<dialog>` / Popover API and check Radix's maintenance status.
- `clsx` — session 4, when the first component combines conditional classes. Add `tailwind-merge` only if components accept an external `className`.
- `@ag-ui/core` — evaluate in session 3, when tool calls and interrupts enter. Requires `zod`. See `docs/adr/0001-ag-ui-without-the-sdk.md`.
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

- Default development model changed to `ddalcu/Qwen4-35B-A3B-MLX-Serve-8bit`, released early December 2026. Mixture of experts: 35B parameters, about 3B active per token, so it answers fast for its size. First impression: faster than Inkling 8-bit with good review quality. Not measured yet: run the same smoke test (tokens/s, relevant criteria) in session 3, when the models are compared.
- AG-UI docs checked against spec 1.0 (`@ag-ui/core` 1.0.5, published 2026-11-17). Rules that shape the route: a stream must begin with `RUN_STARTED` or `RUN_ERROR`; nothing follows `RUN_ERROR`; every message must be closed before the run ends; `TEXT_MESSAGE_CONTENT` deltas are non-empty; a 200 response alone is not success; errors before the stream opens are HTTP errors, errors after are `RUN_ERROR` in the stream; the SSE consumer ignores `event:`, `id:`, `retry:` and comment lines such as `: keepalive`. Reasoning events are `REASONING_*`; `THINKING_*` is deprecated.
- The spec's request body is `RunAgentInput` (thread, run, messages, tools, state). The route keeps `{ source }` for now: this page is its only client. Revisit in session 3, when threads and resume need `threadId`.
- AG-UI events typed by hand in `src/features/ag-ui/`, without the SDK packages; the request body stays `{ source }`. Recorded in ADR 0001.
- Review state machine drafted before the reducer: `idle`, `starting`, `streaming`, `done`, `truncated`, `error`. Actions: `SUBMIT`, `REQUEST_FAILED`, the six AG-UI events, and `STREAM_CLOSED`, sent by the loop on every close; the current state decides whether the close is normal or a truncated run. Partial text stays on `error` and `truncated`, so work the person was already reading never disappears.
- `reviewReducer` written in `src/features/review/reviewReducer.ts`, with one test per table cell in `reviewReducer.test.ts`. Change from the table: when reading the stream fails mid-run, the loop dispatches `STREAM_CLOSED`, not `REQUEST_FAILED`, so a dropped connection is a truncated run however the browser reports it.
- A malformed event line ends the reading and the run becomes `truncated`, rather than skipping the line and reading on. The reader is still not cancelled when that happens: session 5.
