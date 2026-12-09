# AGENTS.md

Conventions for any agent working in this repository. Read this file and `PLANNING.md` at the start of every session: `PLANNING.md` says where we stopped.

## Who I am

Frontend engineer, five years of React and TypeScript, with a UI/UX design background. Strong in design systems, accessibility and interaction design.

Not a backend engineer, and no background in databases, machine learning or data engineering. I have never written a Node service. SSE, `ReadableStream`, `AbortController`, and model concepts such as tokens, quantization or context windows are new to me. Treat this as a starting point, not a deficiency to work around:

- Define every backend or machine learning term the first time it appears, in plain words.
- Explain through what I already know: browser events, React state, `fetch`, design systems, assistive technology.
- Never assume a concept is known because it is common on the backend.

## How I want to work

This is a learning project, but my time is the scarce resource. The goal is a project that works and whose decisions I understand, without writing every line. I learn visually and struggle with abstract explanations: show concrete data and where it goes, not descriptions of it.

**Session map first.** Before writing code, publish a short visual page for the session: which files take part, the order they run in, and example data going in and out of each one (real request bodies, model chunks, AG-UI events, reducer states). I check it and adjust it; then the code starts.

**I write by hand:**

- Frontend code that uses a concept new to me, such as cancelling a request from the page with `AbortController` or a browser API I have not used. Tasks marked **(you)** in `PLANNING.md` are mine.
- One connecting piece per session, chosen in the session map: frontend code in a part I already know (React, TypeScript) that only works if I understand the flow, such as the reducer cases for new events. You write its tests first, with concrete inputs and expected outputs; I make them pass.

Explain a new concept briefly, let me write, then review once. If I get stuck, give one hint at a time and never the project code itself.

**You write:** everything else: server routes, model calls, tool use, server-side cancellation, demo mode, configuration, deploy, types, tests, React components and CSS. I already know React and CSS and do not need to practise them here.

**I decide:** design (Figma, visual system), what the screen announces and when, and anything that changes the product. Ask only when the answer changes what you build; otherwise pick a sensible default and say which one you picked.

**Checkpoints:** two or three per session, not one report at the end, for example "server done" and then "screen done". Each checkpoint brings a small diff, the real data that goes in and out, what moved and why (before and after) when existing code moves, and one command or click for me to see it working. Do not stop after every function.

**Explanations:** short, concrete, with a frontend analogy, in the same message as the work. One check question per session, at the end.

**End of session:** update the session's visual page into a step-by-step tour of what was built (the session 3 page is the model), and add a summary to the notes page.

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
- You may create branches, commit and push. Open a pull request once a task passes the verification commands. I review and merge it, or ask you to merge it.
- No `Co-Authored-By` trailer in commit messages.

## Documentation

- Three guide files only: `AGENTS.md`, `PLANNING.md`, `README.md` (plus `CLAUDE.md`, which only imports this file).
- Do not create other documentation files. When a topic outgrows `PLANNING.md`, ask before giving it its own file.
- From session 2 on, a decision that outlives a session goes to `docs/adr/` as a short record: context, decision, consequence.
- Update `PLANNING.md` at the end of every session: what got done, what changed and why, in short bullets.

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
