import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type AgUiEvent } from "@/features/ag-ui";
import { CodeReviewer } from "./CodeReviewer";

// The component talks to the route through the global `fetch`. These tests
// replace it with canned responses and check what the screen ends up showing.
// Case numbers refer to the error list in PLANNING.md.

const SOURCE = '<img src="a.png">';
const encoder = new TextEncoder();

const ids = { threadId: "thread-1", runId: "run-1", messageId: "message-1" };
const runStarted: AgUiEvent = { type: "RUN_STARTED", ...ids };
const runFinished: AgUiEvent = { type: "RUN_FINISHED", ...ids };
const messageStart: AgUiEvent = {
  type: "TEXT_MESSAGE_START",
  messageId: ids.messageId,
  role: "assistant",
};
const messageEnd: AgUiEvent = {
  type: "TEXT_MESSAGE_END",
  messageId: ids.messageId,
};
const content = (delta: string): AgUiEvent => ({
  type: "TEXT_MESSAGE_CONTENT",
  messageId: ids.messageId,
  delta,
});

const sse = (...events: AgUiEvent[]) =>
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");

// A 200 SSE response that sends the given chunks. It closes after them
// unless `keepOpen` is set, which lets a test check that the reader is cancelled.
function streamResponse(
  chunks: string[],
  { keepOpen = false, onCancel = () => {} } = {},
) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!keepOpen) controller.close();
    },
    cancel: onCancel,
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

function mockFetch(result: Response | Error) {
  const fetchMock = vi.fn(() =>
    result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function submitReview() {
  render(<CodeReviewer />);
  fireEvent.change(screen.getByLabelText("Source code to inspect"), {
    target: { value: SOURCE },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review accessibility" }));
}

// "None leaves the screen stuck": every ending gives the button back.
async function expectReadyForAnotherRun() {
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: "Review accessibility" }),
    ).toHaveProperty("disabled", false);
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a run that succeeds", () => {
  test("posts the source to the route", async () => {
    const fetchMock = mockFetch(streamResponse([sse(runStarted, runFinished)]));
    submitReview();
    await expectReadyForAnotherRun();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/review",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ source: SOURCE }),
      }),
    );
  });

  test("shows the whole review and no alert", async () => {
    mockFetch(
      streamResponse([
        sse(runStarted, messageStart, content("The <img> ")),
        sse(content("has no alt."), messageEnd, runFinished),
      ]),
    );
    submitReview();

    expect(await screen.findByText("The <img> has no alt.")).toBeDefined();
    await expectReadyForAnotherRun();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Review result" }),
    ).toBeDefined();
  });

  test("joins an event line split across chunks", async () => {
    const stream = sse(runStarted, messageStart, content("Hello"));
    mockFetch(
      streamResponse([
        stream.slice(0, stream.length - 10),
        stream.slice(stream.length - 10),
        ": keepalive\n\n",
        sse(messageEnd, runFinished),
      ]),
    );
    submitReview();

    expect(await screen.findByText("Hello")).toBeDefined();
    await expectReadyForAnotherRun();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("before the stream: REQUEST_FAILED", () => {
  test("11. a route that cannot be reached shows an alert", async () => {
    mockFetch(new TypeError("Failed to fetch"));
    submitReview();

    expect(await screen.findByRole("alert")).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("a non-200 response with a { code, message } body shows its message", async () => {
    mockFetch(
      Response.json(
        {
          code: "MODEL_UNREACHABLE",
          message: "Could not reach the local model server.",
        },
        { status: 503 },
      ),
    );
    submitReview();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not reach the local model server.",
    );
    await expectReadyForAnotherRun();
  });

  test.each([
    ["an HTML page", new Response("<h1>Bad gateway</h1>", { status: 502 })],
    ["JSON without a message", Response.json({ code: "X" }, { status: 502 })],
    ["no body", new Response(null, { status: 502 })],
  ])(
    "12. a non-200 response with %s falls back to the HTTP status",
    async (_name, response) => {
      mockFetch(response);
      submitReview();

      expect((await screen.findByRole("alert")).textContent).toContain("502");
      await expectReadyForAnotherRun();
    },
  );

  test("13. a 200 response without a body shows an alert", async () => {
    mockFetch(new Response(null, { status: 200 }));
    submitReview();

    expect(await screen.findByRole("alert")).toBeDefined();
    await expectReadyForAnotherRun();
  });
});

describe("during the stream", () => {
  test("14. a stream that closes before a terminal event is truncated and keeps the text", async () => {
    mockFetch(
      streamResponse([sse(runStarted, messageStart, content("The <img> "))]),
    );
    submitReview();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Incomplete response");
    expect(alert.textContent).toContain("The review below is incomplete.");
    expect(
      screen.getByRole("heading", { name: "Partial review result" }),
    ).toBeDefined();
    expect(screen.getByText("The <img>")).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("14. a stream that closes before any event is truncated", async () => {
    mockFetch(streamResponse([]));
    submitReview();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Incomplete response",
    );
    expect(screen.queryByRole("heading", { name: "Review result" })).toBeNull();
    await expectReadyForAnotherRun();
  });

  test("14. a malformed event line is truncated, keeps the text and cancels the reader", async () => {
    const onCancel = vi.fn();
    mockFetch(
      streamResponse(
        [
          sse(runStarted, messageStart, content("The <img> ")),
          "data: {not json\n\n",
        ],
        { keepOpen: true, onCancel },
      ),
    );
    submitReview();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Incomplete response",
    );
    expect(screen.getByText("The <img>")).toBeDefined();
    expect(onCancel).toHaveBeenCalled();
    await expectReadyForAnotherRun();
  });

  test("15. RUN_ERROR shows its message as sent and keeps the partial text", async () => {
    mockFetch(
      streamResponse([
        sse(runStarted, messageStart, content("The <img> "), messageEnd, {
          type: "RUN_ERROR",
          code: "SOMETHING_NEW",
          message: "The model stopped responding.",
        }),
      ]),
    );
    submitReview();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The model stopped responding.");
    expect(alert.textContent).toContain("The review below is incomplete.");
    expect(
      screen.getByRole("heading", { name: "Partial review result" }),
    ).toBeDefined();
    expect(screen.getByText("The <img>")).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("RUN_ERROR before any text does not call a review incomplete", async () => {
    mockFetch(
      streamResponse([
        sse(runStarted, {
          type: "RUN_ERROR",
          code: "MODEL_STALLED",
          message: "The model stopped responding for 45s.",
        }),
      ]),
    );
    submitReview();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "The model stopped responding for 45s.",
    );
    expect(alert.textContent).not.toContain("incomplete");
    expect(screen.queryByRole("heading")).toBeNull();
    await expectReadyForAnotherRun();
  });
});
