# a11y-review-agent

An accessibility reviewer with an agentic interface. Paste a React component or an HTML snippet: the model first proposes a review plan, you edit it before running, then findings stream in criterion by criterion, with the model flagging where it is uncertain.

The reviewer is the vehicle. The point is four interaction patterns for AI interfaces, all usable with a screen reader:

1. Plan before executing, editable by the person
2. Streaming with a state that is readable at any moment
3. Errors early and cheap instead of at the end
4. Interruption and redirection mid-run

## Status

Work in progress, built in seven sessions. [`PLANNING.md`](PLANNING.md) says where it stands and why each decision was made.

What works today:

- Paste HTML or JSX and the model proposes a review plan: one WCAG 2.2 AA criterion per step. Remove the steps you do not need, then run the review, which streams in step by step. A removed step is never sent to the model.
- The server speaks [AG-UI](https://docs.ag-ui.com/), an open protocol for agent events, so the page knows when a run starts, when text arrives, and how it ends.
- Every failure ends in its own state, and none leaves the screen stuck: invalid input, a misconfigured server, a model server that is down, slow, silent or cut off, and a connection that drops mid-review. Text already received stays on screen, marked as partial.

Not yet: the designed interface (session 4), interruption (session 5), screen reader announcements (session 6) and the public demo (session 7).

## How it works

A review is two runs of one agent, on the same thread:

```text
Browser                            /api/review                            Model server
1. POST { source } ───────────────▶ forced propose_plan tool call ───────▶ OpenAI-compatible
   plan on screen ◀── TOOL_CALL_* ── RUN_FINISHED (interrupt: plan-approval)  (local in development)
   person removes steps
2. POST { source, threadId, ──────▶ one request per kept step ──────────▶
         resume: [kept steps] }
   results per step ◀── STEP_STARTED, TEXT_MESSAGE_*, STEP_FINISHED ... RUN_FINISHED
```

- **Route** (`src/app/api/review/`): adds the prompts and model name on the server. The plan run forces a `propose_plan` tool call, validates the plan and ends with an [AG-UI interrupt](docs/adr/0002-plan-approval-as-an-ag-ui-interrupt.md) asking for approval. The review run walks through the approved steps, one model request each. Errors before the stream opens are HTTP responses with a `{ code, message }` body; after, `RUN_ERROR`. Two timers guard the model: 30 s for it to answer, 45 s of silence once it streams.
- **Page** (`src/features/review/`): reads the event stream line by line and feeds each event to a `useReducer` state machine: `idle`, `planning`, `plan_ready`, `reviewing`, `done`, `error`, `truncated`. A stream that closes without a final event is `truncated`, never mistaken for success.
- **Plan** (`src/features/plan/`): the plan's shape and validation, shared by the route and the page.

The full error list, with what triggers each case and what the person reads, is in [`PLANNING.md`](PLANNING.md#error-list).

## Run locally

Requires:

- Node.js 24 or later
- An OpenAI-compatible model server listening on `127.0.0.1`. Development uses [`mlx-serve`](https://mlxserve.com/) on Apple silicon; any server with a streaming `/chat/completions` endpoint works.

```bash
npm install
cp .env.example .env.local   # then set the model server URL and model name
npm run dev
```

Start the model server, then open http://127.0.0.1:3000.

`.env.local` is git-ignored. It holds two values:

| Variable         | Example                    | What it is                                         |
| ---------------- | -------------------------- | -------------------------------------------------- |
| `MODEL_BASE_URL` | `http://127.0.0.1:8080/v1` | Base URL of the model server, up to `/v1`          |
| `MODEL_NAME`     | `your-model-id`            | The model id, exactly as the model server lists it |

If either is missing, or the server is down, the page says which and what to check.

## Scripts

| Command                | What it does                                                 |
| ---------------------- | ------------------------------------------------------------ |
| `npm run dev`          | Development server on `127.0.0.1:3000`                       |
| `npm test`             | Unit and component tests (Vitest, Testing Library)           |
| `npm run test:e2e`     | End-to-end tests with an axe accessibility scan (Playwright) |
| `npm run typecheck`    | TypeScript, no output                                        |
| `npm run lint`         | ESLint                                                       |
| `npm run format:check` | Prettier                                                     |
| `npm run build`        | Production build                                             |

The route's tests replace the model server with a fake one and cover every row of the error list, timers included.

## Accessibility testing

axe runs in the end-to-end tests, but it catches only part of WCAG. Passing it does not make the page accessible: every interface change is also tested by hand with a screen reader.

## Documentation

- [`PLANNING.md`](PLANNING.md): the seven sessions, their "done when" criteria, the error list and a log of decisions
- [`AGENTS.md`](AGENTS.md): conventions for the coding agents that work in this repository
- [`docs/adr/`](docs/adr/): decisions that outlive a session, such as [speaking AG-UI without the SDK](docs/adr/0001-ag-ui-without-the-sdk.md)

## Demo mode

Planned for session 7. The published version will default to a demo mode that replays recorded model responses at their original pace, making zero API calls. To run live, you will paste your own API key, which stays in your browser.

## License

[MIT](LICENSE)
