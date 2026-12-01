# a11y-review-agent

An accessibility reviewer with an agentic interface. Paste a React component or an HTML snippet: the model first proposes a review plan, you edit it before running, then findings stream in criterion by criterion, with the model flagging where it is uncertain.

The reviewer is the vehicle. The point is four interaction patterns for AI interfaces, all usable with a screen reader:

1. Plan before executing, editable by the person
2. Streaming with a state that is readable at any moment
3. Errors early and cheap instead of at the end
4. Interruption and redirection mid-run

Work in progress. See [`PLANNING.md`](PLANNING.md) for where it stands.

## Run locally

Requires Node.js 20.9 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Demo mode

Planned for session 7. The published version will default to a demo mode that replays recorded model responses at their original pace, making zero API calls. To run live, you will paste your own API key, which stays in your browser.

## License

[MIT](LICENSE)
