// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type AgUiEvent } from "@/features/ag-ui";
import { POST } from "./route";

// The route talks to mlx-serve through the global `fetch`. These tests replace
// it with a fake model server whose stream is fed by hand, one chunk at a time.
// Case numbers refer to the error list in PLANNING.md.

const MODEL_BASE_URL = "http://127.0.0.1:8080/v1";
const MODEL_NAME = "test-model";
const SOURCE = '<img src="a.png">';

const encoder = new TextEncoder();

const reviewRequest = (body: unknown = { source: SOURCE }) =>
  new NextRequest("http://localhost/api/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

// One OpenAI-style streaming chunk, as mlx-serve sends it.
const chunk = (content: string, finishReason: string | null = null) =>
  `data: ${JSON.stringify({
    choices: [{ delta: { content }, finish_reason: finishReason }],
  })}\n\n`;
const DONE = "data: [DONE]\n\n";

type FetchInit = RequestInit & { signal: AbortSignal };

// A fake mlx-serve that answers 200 and streams whatever the test sends.
// Like the real `fetch`, aborting the signal errors the body mid-stream.
function streamingModel({ respondAfterMs = 0 } = {}) {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  let signal: AbortSignal | undefined;
  let request: { url: string; body: unknown } | undefined;

  const fetchMock = vi.fn((url: string, init: FetchInit) => {
    signal = init.signal;
    request = { url, body: JSON.parse(init.body as string) };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller;
      },
    });
    init.signal.addEventListener("abort", () => {
      body.error(init.signal.reason);
    });

    const response = new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
    if (respondAfterMs === 0) return Promise.resolve(response);
    return new Promise<Response>((resolve) => {
      setTimeout(() => resolve(response), respondAfterMs);
    });
  });
  vi.stubGlobal("fetch", fetchMock);

  return {
    fetchMock,
    send: (text: string) => body.enqueue(encoder.encode(text)),
    sendBytes: (bytes: Uint8Array) => body.enqueue(bytes),
    close: () => body.close(),
    drop: () => body.error(new TypeError("terminated")),
    signal: () => signal,
    request: () => request,
  };
}

// A fake mlx-serve that answers once with a fixed response.
function respondingModel(response: Response) {
  const fetchMock = vi.fn(() => Promise.resolve(response));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function readEvents(response: Response): Promise<AgUiEvent[]> {
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe(
    "text/event-stream; charset=utf-8",
  );
  const text = await response.text();
  return text
    .split("\n\n")
    .filter((block) => block !== "")
    .map((block) => {
      expect(block.startsWith("data: ")).toBe(true);
      return JSON.parse(block.slice("data: ".length)) as AgUiEvent;
    });
}

const typesOf = (events: AgUiEvent[]) => events.map((event) => event.type);

// The AG-UI rules every stream must follow, whatever happened:
// starts with RUN_STARTED, ends with exactly one terminal event,
// and closes every message it opened before that terminal event.
function expectValidRun(events: AgUiEvent[]) {
  expect(events[0]?.type).toBe("RUN_STARTED");

  const terminalIndexes = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => ["RUN_FINISHED", "RUN_ERROR"].includes(event.type))
    .map(({ index }) => index);
  expect(terminalIndexes).toEqual([events.length - 1]);

  const starts = events.filter((event) => event.type === "TEXT_MESSAGE_START");
  const ends = events.filter((event) => event.type === "TEXT_MESSAGE_END");
  expect(starts).toHaveLength(ends.length);

  for (const event of events) {
    if (event.type === "TEXT_MESSAGE_CONTENT") {
      expect(event.delta).not.toBe("");
    }
  }
}

function expectRunError(events: AgUiEvent[], code: string) {
  expectValidRun(events);
  const last = events.at(-1);
  expect(last).toMatchObject({
    type: "RUN_ERROR",
    code,
    message: expect.stringMatching(/\S/),
  });
}

async function expectHttpError(
  response: Response,
  status: number,
  code: string,
) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({
    code,
    message: expect.stringMatching(/\S/),
  });
}

beforeEach(() => {
  vi.stubEnv("MODEL_BASE_URL", MODEL_BASE_URL);
  vi.stubEnv("MODEL_NAME", MODEL_NAME);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("before the stream: HTTP errors with a { code, message } body", () => {
  test("1. a body that is not JSON is INVALID_REQUEST (400)", async () => {
    const fetchMock = respondingModel(new Response(null));
    await expectHttpError(
      await POST(reviewRequest("not json")),
      400,
      "INVALID_REQUEST",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ["no source", {}],
    ["a source that is not a string", { source: 42 }],
    ["an empty source", { source: "" }],
    ["a source with only whitespace", { source: "  \n " }],
    ["null", null],
  ])("1. %s is INVALID_REQUEST (400)", async (_name, body) => {
    const fetchMock = respondingModel(new Response(null));
    await expectHttpError(
      await POST(reviewRequest(body)),
      400,
      "INVALID_REQUEST",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(["MODEL_BASE_URL", "MODEL_NAME"])(
    "2. a missing %s is SERVER_MISCONFIGURED (500)",
    async (name) => {
      vi.stubEnv(name, "");
      const fetchMock = respondingModel(new Response(null));
      await expectHttpError(
        await POST(reviewRequest()),
        500,
        "SERVER_MISCONFIGURED",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  test("3. mlx-serve not running is MODEL_UNREACHABLE (503)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("fetch failed"))),
    );
    await expectHttpError(
      await POST(reviewRequest()),
      503,
      "MODEL_UNREACHABLE",
    );
  });

  test("4. a 404 from the model server is MODEL_NOT_LOADED (503)", async () => {
    respondingModel(new Response("model not found", { status: 404 }));
    await expectHttpError(await POST(reviewRequest()), 503, "MODEL_NOT_LOADED");
  });

  // mlx-serve answers 400 to a malformed request, not to an unknown model:
  // a 400 means the route sent something wrong, so it is not MODEL_NOT_LOADED.
  test.each([400, 422, 500, 503])(
    "5. a %i from the model server is MODEL_ERROR (502) and names the status",
    async (status) => {
      respondingModel(new Response("error", { status }));
      const response = await POST(reviewRequest());
      expect(response.status).toBe(502);
      const body = (await response.json()) as { code: string; message: string };
      expect(body.code).toBe("MODEL_ERROR");
      expect(body.message).toContain(String(status));
    },
  );

  test("5. a 200 from the model server without a body is MODEL_ERROR (502)", async () => {
    respondingModel(new Response(null, { status: 200 }));
    await expectHttpError(await POST(reviewRequest()), 502, "MODEL_ERROR");
  });

  test("6. no answer from the model server within 30 s is MODEL_TIMEOUT (504)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: FetchInit) =>
          new Promise<Response>((_resolve, reject) => {
            signal = init.signal;
            init.signal.addEventListener("abort", () =>
              reject(init.signal.reason),
            );
          }),
      ),
    );

    const pending = POST(reviewRequest());
    await vi.advanceTimersByTimeAsync(29_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expectHttpError(await pending, 504, "MODEL_TIMEOUT");
    expect(signal?.aborted).toBe(true);
  });
});

describe("a run that succeeds", () => {
  test("sends the trimmed source to the configured model, streaming", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest({ source: `  ${SOURCE}\n` }));
    model.send(DONE);
    model.close();
    await readEvents(response);

    expect(model.request()).toMatchObject({
      url: `${MODEL_BASE_URL}/chat/completions`,
      body: {
        model: MODEL_NAME,
        stream: true,
        messages: [{ role: "system" }, { role: "user", content: SOURCE }],
      },
    });
  });

  test("turns model chunks into AG-UI events, from RUN_STARTED to RUN_FINISHED", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(chunk("The <img> "));
    model.send(chunk("has no alt."));
    model.send(chunk("", "stop"));
    model.send(DONE);
    model.close();
    const events = await readEvents(response);

    expectValidRun(events);
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_END",
      "RUN_FINISHED",
    ]);

    const [started, messageStart, first, second, messageEnd, finished] = events;
    expect(finished).toEqual({ ...started, type: "RUN_FINISHED" });
    expect(messageStart).toMatchObject({ role: "assistant" });
    for (const event of [first, second, messageEnd]) {
      expect(event).toMatchObject({
        messageId: (messageStart as { messageId: string }).messageId,
      });
    }
    expect(
      [first, second].map((event) => (event as { delta: string }).delta),
    ).toEqual(["The <img> ", "has no alt."]);
  });

  test("gives each run its own threadId, runId and messageId", async () => {
    const ids = [];
    for (let run = 0; run < 2; run++) {
      const model = streamingModel();
      const response = await POST(reviewRequest());
      model.send(chunk("a"));
      model.send(DONE);
      model.close();
      const [started, messageStart] = await readEvents(response);
      ids.push(started, messageStart);
    }
    const [firstRun, firstMessage, secondRun, secondMessage] =
      ids as unknown as [
        { threadId: string; runId: string },
        { messageId: string },
        { threadId: string; runId: string },
        { messageId: string },
      ];
    expect(secondRun.threadId).not.toBe(firstRun.threadId);
    expect(secondRun.runId).not.toBe(firstRun.runId);
    expect(secondMessage.messageId).not.toBe(firstMessage.messageId);
  });

  test("opens no message when the model sends no text", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(
      `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant" } }] })}\n\n`,
    );
    model.send(chunk(""));
    model.send(DONE);
    model.close();

    expect(typesOf(await readEvents(response))).toEqual([
      "RUN_STARTED",
      "RUN_FINISHED",
    ]);
  });

  test("joins a line split across chunks and skips keepalive comments", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    const line = chunk("Hello");
    model.send(": keepalive\n\n");
    model.send(line.slice(0, 20));
    model.send(line.slice(20));
    model.send(": keepalive\n\n");
    model.send(DONE);
    model.close();
    const events = await readEvents(response);

    expectValidRun(events);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "TEXT_MESSAGE_CONTENT", delta: "Hello" }),
    );
  });

  test("keeps a character whose bytes are split across chunks", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    const bytes = encoder.encode(chunk("Olá, “alt”"));
    const middleOfA = bytes.indexOf(0xc3) + 1;
    model.sendBytes(bytes.slice(0, middleOfA));
    model.sendBytes(bytes.slice(middleOfA));
    model.send(DONE);
    model.close();

    expect(await readEvents(response)).toContainEqual(
      expect.objectContaining({ delta: "Olá, “alt”" }),
    );
  });

  test("accepts [DONE] without a trailing newline", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(chunk("a"));
    model.send("data: [DONE]");
    model.close();

    expect(typesOf(await readEvents(response)).at(-1)).toBe("RUN_FINISHED");
  });

  test("closes the connection to the model when the run ends", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(DONE);
    model.close();
    await readEvents(response);

    expect(model.signal()?.aborted).toBe(true);
  });
});

describe("during the stream: RUN_ERROR with a code", () => {
  test("7. 45 s without a data line is MODEL_STALLED; keepalive comments do not count", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = streamingModel();
    const response = await POST(reviewRequest());
    const eventsPromise = readEvents(response);

    model.send(chunk("The <img> "));
    await vi.advanceTimersByTimeAsync(30_000);
    model.send(": keepalive\n\n");
    await vi.advanceTimersByTimeAsync(14_999);
    expect(model.signal()?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const events = await eventsPromise;
    expectRunError(events, "MODEL_STALLED");
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_END",
      "RUN_ERROR",
    ]);
  });

  test("7. 45 s with nothing at all after the headers is MODEL_STALLED", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    streamingModel();
    const response = await POST(reviewRequest());
    const eventsPromise = readEvents(response);

    await vi.advanceTimersByTimeAsync(45_000);

    const events = await eventsPromise;
    expectRunError(events, "MODEL_STALLED");
    expect(typesOf(events)).toEqual(["RUN_STARTED", "RUN_ERROR"]);
  });

  test("7. every data line restarts the 45 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = streamingModel();
    const response = await POST(reviewRequest());
    const eventsPromise = readEvents(response);

    model.send(chunk("a"));
    await vi.advanceTimersByTimeAsync(40_000);
    model.send(chunk("b"));
    await vi.advanceTimersByTimeAsync(40_000);
    model.send(chunk("c"));
    model.send(DONE);
    model.close();

    expect(typesOf(await eventsPromise).at(-1)).toBe("RUN_FINISHED");
  });

  test("6 and 7. the 30 s timer stops once the headers arrive, so a long review is not cut", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = streamingModel({ respondAfterMs: 29_000 });
    const pending = POST(reviewRequest());
    await vi.advanceTimersByTimeAsync(29_000);
    const eventsPromise = readEvents(await pending);

    model.send(chunk("a"));
    await vi.advanceTimersByTimeAsync(40_000);
    model.send(chunk("b"));
    model.send(DONE);
    model.close();

    expect(typesOf(await eventsPromise).at(-1)).toBe("RUN_FINISHED");
  });

  test("8. a connection drop mid-stream is MODEL_DISCONNECTED", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(chunk("The <img> "));
    model.drop();
    const events = await readEvents(response);

    expectRunError(events, "MODEL_DISCONNECTED");
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_END",
      "RUN_ERROR",
    ]);
  });

  test("8. a model stream that ends without [DONE] is MODEL_DISCONNECTED", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(chunk("The <img> "));
    model.close();

    expectRunError(await readEvents(response), "MODEL_DISCONNECTED");
  });

  test("9. a chunk that is not JSON is MODEL_BAD_RESPONSE, and the model connection closes", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(chunk("The <img> "));
    model.send("data: {not json\n\n");
    const events = await readEvents(response);

    expectRunError(events, "MODEL_BAD_RESPONSE");
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_END",
      "RUN_ERROR",
    ]);
    expect(model.signal()?.aborted).toBe(true);
  });

  test("9. a bad first chunk sends RUN_ERROR without closing a message that never opened", async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send("data: {not json\n\n");

    expect(typesOf(await readEvents(response))).toEqual([
      "RUN_STARTED",
      "RUN_ERROR",
    ]);
  });

  test('10. finish_reason "length" is MODEL_OUTPUT_LIMIT, after sending the text in the same chunk', async () => {
    const model = streamingModel();
    const response = await POST(reviewRequest());
    model.send(chunk("The <img> "));
    model.send(chunk("has no", "length"));
    const events = await readEvents(response);

    expectRunError(events, "MODEL_OUTPUT_LIMIT");
    expect(
      events
        .filter((event) => event.type === "TEXT_MESSAGE_CONTENT")
        .map((event) => event.delta),
    ).toEqual(["The <img> ", "has no"]);
    expect(model.signal()?.aborted).toBe(true);
  });
});
