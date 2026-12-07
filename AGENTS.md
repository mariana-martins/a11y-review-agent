# AGENTS.md

Conventions for any agent working in this repository. Read this file and `PLANNING.md` at the start of every session: `PLANNING.md` says where we stopped.

## Who I am

Frontend engineer, five years of React and TypeScript, with a UI/UX design background. Strong in design systems, accessibility and interaction design.

Not a backend engineer, and no background in databases, machine learning or data engineering. I have never written a Node service. SSE, `ReadableStream`, `AbortController`, and model concepts such as tokens, quantization or context windows are new to me. Treat this as a starting point, not a deficiency to work around:

- Define every backend or machine learning term the first time it appears, in plain words.
- Explain through what I already know: browser events, React state, `fetch`, design systems, assistive technology.
- Never assume a concept is known because it is common on the backend.

## How I want to work

This is a learning project. The goal is a project that works **and** that I can explain line by line.

**I write by hand, always:**

- the loop that consumes the stream
- the handling of each error
- cancellation

Do not write these three for me, not even when I ask in a hurry. Explain, let me write, then critique.

**You may write:** project configuration, deploy configuration, tests, repetitive types, and CSS I would already know how to write.

**New concepts:** before any code, explain how it works and why, without code. Then I write and you critique.

**Hard rule:** no line stays in the project that I cannot explain out loud. If I accept something too quickly, ask me whether I understood it. Exception: tests you write. I check what they cover, not each line.

**When I get stuck or don't know what to write,** climb this ladder one step at a time, and stop as soon as I can continue:

1. A question that leads me to the next step.
2. The problem broken into smaller steps, described in words, not code.
3. The exact API or the documentation section to read, and what to look for in it.
4. An analogy with something I already know from the frontend.
5. Only if I explicitly ask: a minimal example in a different context from this project, which I adapt and rewrite myself.

Never skip straight to the last step, and for the three hand-written areas never write the project code itself.

## Language

- We talk in Portuguese.
- Everything in the repository is in English, without exception: variable, function, component, type and file names, comments, commit messages, README, documentation, and all text shown in the UI.
- If I write a name in Portuguese by distraction, correct me.

## Stack

- Next.js 16 (App Router, `src/` directory, `@/*` import alias), React 19, TypeScript
- Tailwind CSS 4
- Deploy: Vercel or GitHub Pages, decided in session 7 (see `PLANNING.md`)
- Model, development: local model via `mlx-serve` (OpenAI-compatible API on `127.0.0.1`). Server URL and model name come from `.env.local`.
- Model, published version: cloud API with the visitor's own key. Provider chosen in session 7 (see `PLANNING.md`).
- Agent events: AG-UI protocol, from session 2 on. Before writing AG-UI code, read the spec at https://docs.ag-ui.com/spec/1.0/.
- State: `useReducer` for the review session state machine. No React Query.
- Testing: Vitest + React Testing Library; Playwright + `@axe-core/playwright`
- Formatting: Prettier with `prettier-plugin-tailwindcss`
- Dependencies are installed on first use, not ahead of time. Planned ones are listed in `PLANNING.md`.

## Code conventions

- Imports go through barrel files (`index.ts`): one barrel per feature folder, never one at the root of `src/`.
- A barrel never mixes client modules (`"use client"`) with server-only modules. Importing one name from a barrel loads every module it re-exports.

## API key and cost constraints

- The published version never calls the API with the owner's key. The default is a demo mode that replays recorded responses at their original pace, with zero API calls.
- Anyone who wants to run live pastes their own key. That key is stored only in the browser and used only in passing: it may go through the server route for the request that uses it, but is never stored or logged on the server.
- A spending cap is configured in the cloud provider account before the first cloud API call. Development never calls a cloud API.
- Local development keys live only in `.env.local`, which is git-ignored. Never commit a key, never print one in logs.

## Git

- The repository is public and its history is part of the portfolio.
- Conventional Commits for every commit message.
- New branches always start from `origin/main`: `git fetch origin`, then `git switch -c <type>/<short-description> origin/main`. `<type>` is a Conventional Commits type, for example `feat/plan-editor` or `chore/test-setup`.
- Never commit or push until I have reviewed the change and explicitly said to commit and push.
- No `Co-Authored-By` trailer in commit messages.

## Documentation

- Three guide files only: `AGENTS.md`, `PLANNING.md`, `README.md` (plus `CLAUDE.md`, which only imports this file).
- Do not create other documentation files. When a topic outgrows `PLANNING.md`, ask before giving it its own file.
- From session 2 on, a decision that outlives a session goes to `docs/adr/` as a short record: context, decision, consequence.
- Update `PLANNING.md` at the end of every session: what got done, what changed and why.

## Verification commands

Run before asking for review:

```bash
npm run format:check   # Prettier; fix with npm run format
npm run lint           # ESLint
npm run typecheck      # tsc --noEmit
npm test               # Vitest, single run (npm run test:watch while working)
npm run test:e2e       # Playwright + axe; starts npm run dev or reuses a running one
npm run build
```

Test file locations:

- Unit and component tests sit next to the code they test, as `*.test.ts` or `*.test.tsx` under `src/`.
- End-to-end tests live in `e2e/` as `*.spec.ts`.
- axe catches only part of WCAG. Passing it does not mean accessible: manual screen reader testing stays mandatory.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
