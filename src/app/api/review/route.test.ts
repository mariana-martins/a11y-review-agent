// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type AgUiEvent } from "@/features/ag-ui";
import { type Finding } from "@/features/findings";
import { MAX_STEPS, type PlanStep } from "@/features/plan";
import { POST } from "./route";

// The route talks to mlx-serve through the global `fetch`. These tests replace
// it with a fake model server: every request opens a stream the test feeds by
// hand. Case numbers refer to the error list in PLANNING.md.

const MODEL_BASE_URL = "http://127.0.0.1:8080/v1";
const MODEL_NAME = "test-model";
const SOURCE = '<img src="a.png">';
const THREAD_ID = "thread-1";

const encoder = new TextEncoder();

const STEPS: PlanStep[] = [
  {
    id: "step-1",
    criterion: "1.1.1 Non-text Content",
    check: "The img has an alt attribute.",
  },
  {
    id: "step-2",
    criterion: "4.1.2 Name, Role, Value",
    check: "The div with onClick has a role.",
  },
  {
    id: "step-3",
    criterion: "2.1.1 Keyboard",
    check: "The div with onClick works with a keyboard.",
  },
];

const postReview = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const planBody = { source: SOURCE };

const reviewBody = (steps: unknown = STEPS) => ({
  source: SOURCE,
  threadId: THREAD_ID,
  resume: [
    { interruptId: "plan-approval", status: "resolved", payload: { steps } },
  ],
});

// OpenAI-style streaming chunks, as mlx-serve sends them.
const chunk = (content: string, finishReason: string | null = null) =>
  `data: ${JSON.stringify({
    choices: [{ delta: { content }, finish_reason: finishReason }],
  })}\n\n`;
const toolChunk = (
  args: string,
  name = "propose_plan",
  finishReason: string | null = null,
) =>
  `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, function: { name, arguments: args } }],
        },
        finish_reason: finishReason,
      },
    ],
  })}\n\n`;
// A step's answer: a report_findings tool call with these findings.
const findingsChunk = (findings: unknown[]) =>
  toolChunk(JSON.stringify({ findings }), "report_findings");
const DONE = "data: [DONE]\n\n";

type FetchInit = RequestInit & { signal: AbortSignal };

type ModelStream = {
  body: {
    model: string;
    stream: boolean;
    messages: { role: string; content: string }[];
    tools?: { function: { name: string } }[];
    tool_choice?: { function: { name: string } };
  };
  signal: AbortSignal;
  send: (text: string) => void;
  sendBytes: (bytes: Uint8Array) => void;
  close: () => void;
  drop: () => void;
};

// A fake mlx-serve. Every request answers 200 with a stream the test feeds
// through `calls[i]`. Like the real `fetch`, aborting errors the body.
function fakeModel({ respondAfterMs = 0 } = {}) {
  const calls: ModelStream[] = [];
  const fetchMock = vi.fn((url: string, init: FetchInit) => {
    expect(url).toBe(`${MODEL_BASE_URL}/chat/completions`);
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    init.signal.addEventListener("abort", () => {
      controller.error(init.signal.reason);
    });
    calls.push({
      body: JSON.parse(init.body as string),
      signal: init.signal,
      send: (text) => controller.enqueue(encoder.encode(text)),
      sendBytes: (bytes) => controller.enqueue(bytes),
      close: () => controller.close(),
      drop: () => controller.error(new TypeError("terminated")),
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

  // Waits for the route to open its n-th model request (counted from 1).
  const call = async (n: number) => {
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(n));
    return calls[n - 1];
  };

  return { fetchMock, calls, call };
}

// A fake mlx-serve that answers every request with the same fixed response.
function respondingModel(response: () => Response) {
  const fetchMock = vi.fn(() => Promise.resolve(response()));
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

const typesOf = (events: AgUiEvent[]) =>
  events.map((event) =>
    "stepName" in event ? `${event.type} ${event.stepName}` : event.type,
  );

// The AG-UI rules every stream must follow, whatever happened: it starts with
// RUN_STARTED, ends with exactly one terminal event, and closes every message,
// step and tool call it opened. No delta is empty.
function expectValidRun(events: AgUiEvent[]) {
  expect(events[0]?.type).toBe("RUN_STARTED");

  const terminal = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => ["RUN_FINISHED", "RUN_ERROR"].includes(event.type));
  expect(terminal.map(({ index }) => index)).toEqual([events.length - 1]);

  const count = (type: AgUiEvent["type"]) =>
    events.filter((event) => event.type === type).length;
  expect(count("TEXT_MESSAGE_START")).toBe(count("TEXT_MESSAGE_END"));
  expect(count("STEP_STARTED")).toBe(count("STEP_FINISHED"));
  expect(count("TOOL_CALL_START")).toBe(count("TOOL_CALL_END"));

  for (const event of events) {
    if (event.type === "TEXT_MESSAGE_CONTENT") expect(event.delta).not.toBe("");
  }
}

function expectRunError(events: AgUiEvent[], code: string) {
  expectValidRun(events);
  expect(events.at(-1)).toMatchObject({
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

// The findings each step reported, read back from the TOOL_CALL_ARGS events.
const findingsOf = (events: AgUiEvent[]) =>
  events.flatMap((event) =>
    event.type === "TOOL_CALL_ARGS"
      ? [(JSON.parse(event.delta) as { findings: Finding[] }).findings]
      : [],
  );

beforeEach(() => {
  vi.stubEnv("MODEL_BASE_URL", MODEL_BASE_URL);
  vi.stubEnv("MODEL_NAME", MODEL_NAME);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("1 and 2. requests the route refuses before calling the model", () => {
  test.each([
    ["a body that is not JSON", "not json"],
    ["no source", {}],
    ["a source that is not a string", { source: 42 }],
    ["a source with only whitespace", { source: "  \n " }],
    ["null", null],
  ])("%s is INVALID_REQUEST (400)", async (_name, body) => {
    const fetchMock = respondingModel(() => new Response(null));
    await expectHttpError(await postReview(body), 400, "INVALID_REQUEST");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const tooMany = Array.from({ length: MAX_STEPS + 1 }, (_, index) => ({
    ...STEPS[0],
    id: `step-${index + 1}`,
  }));

  test.each([
    ["no threadId", { ...reviewBody(), threadId: undefined }],
    ["resume that is not a list", { ...reviewBody(), resume: {} }],
    [
      "two resume entries",
      {
        ...reviewBody(),
        resume: [...reviewBody().resume, ...reviewBody().resume],
      },
    ],
    [
      "another interrupt id",
      {
        ...reviewBody(),
        resume: [{ ...reviewBody().resume[0], interruptId: "other" }],
      },
    ],
    [
      "a cancelled plan",
      {
        ...reviewBody(),
        resume: [{ ...reviewBody().resume[0], status: "cancelled" }],
      },
    ],
    ["no steps", reviewBody([])],
    ["a step without an id", reviewBody([{ ...STEPS[0], id: undefined }])],
    ["a step without a check", reviewBody([{ ...STEPS[0], check: "" }])],
    ["two steps with the same id", reviewBody([STEPS[0], STEPS[0]])],
    [`more than ${MAX_STEPS} steps`, reviewBody(tooMany)],
  ])(
    "an approved plan with %s is INVALID_REQUEST (400)",
    async (_name, body) => {
      const fetchMock = respondingModel(() => new Response(null));
      await expectHttpError(await postReview(body), 400, "INVALID_REQUEST");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  test.each(["MODEL_BASE_URL", "MODEL_NAME"])(
    "2. a missing %s is SERVER_MISCONFIGURED (500)",
    async (name) => {
      vi.stubEnv(name, "");
      const fetchMock = respondingModel(() => new Response(null));
      await expectHttpError(
        await postReview(planBody),
        500,
        "SERVER_MISCONFIGURED",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe.each([
  ["plan run", planBody],
  ["review run", reviewBody()],
])(
  "3 to 6. %s: model failures before the stream are HTTP errors",
  (_name, body) => {
    test("3. mlx-serve not running is MODEL_UNREACHABLE (503)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.reject(new TypeError("fetch failed"))),
      );
      await expectHttpError(await postReview(body), 503, "MODEL_UNREACHABLE");
    });

    test("4. a 404 from the model server is MODEL_NOT_LOADED (503)", async () => {
      respondingModel(() => new Response("model not found", { status: 404 }));
      await expectHttpError(await postReview(body), 503, "MODEL_NOT_LOADED");
    });

    test.each([400, 422, 500, 503])(
      "5. a %i from the model server is MODEL_ERROR (502) and names the status",
      async (status) => {
        respondingModel(() => new Response("error", { status }));
        const response = await postReview(body);
        expect(response.status).toBe(502);
        const error = (await response.json()) as {
          code: string;
          message: string;
        };
        expect(error.code).toBe("MODEL_ERROR");
        expect(error.message).toContain(String(status));
      },
    );

    test("5. a 200 without a body is MODEL_ERROR (502)", async () => {
      respondingModel(() => new Response(null, { status: 200 }));
      await expectHttpError(await postReview(body), 502, "MODEL_ERROR");
    });

    test("6. no answer within 30 s is MODEL_TIMEOUT (504)", async () => {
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

      const pending = postReview(body);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);

      await expectHttpError(await pending, 504, "MODEL_TIMEOUT");
      expect(signal?.aborted).toBe(true);
    });
  },
);

describe("plan run: the model proposes the steps through a tool call", () => {
  const proposed = {
    steps: STEPS.map(({ criterion, check }) => ({ criterion, check })),
  };

  test("forces a propose_plan tool call and sends the source as code", async () => {
    const model = fakeModel();
    const response = await postReview({ source: `  ${SOURCE}\n` });
    const call = await model.call(1);
    call.send(DONE);
    call.close();
    await readEvents(response);

    expect(call.body).toMatchObject({
      model: MODEL_NAME,
      stream: true,
      tools: [{ function: { name: "propose_plan" } }],
      tool_choice: { function: { name: "propose_plan" } },
    });
    expect(call.body.messages.at(-1)?.content).toContain(
      `<source>\n${SOURCE}\n</source>`,
    );
  });

  test("sends the plan as a tool call with ids, then ends with a plan-approval interrupt", async () => {
    const model = fakeModel();
    const response = await postReview(planBody);
    const call = await model.call(1);
    const args = JSON.stringify(proposed);
    // Arguments split across chunks, with text that must be ignored.
    call.send(chunk("Let me think."));
    call.send(toolChunk(args.slice(0, 30)));
    call.send(": keepalive\n\n");
    call.send(toolChunk(args.slice(30)));
    call.send(DONE);
    call.close();
    const events = await readEvents(response);

    expectValidRun(events);
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      "TOOL_CALL_START",
      "TOOL_CALL_ARGS",
      "TOOL_CALL_END",
      "RUN_FINISHED",
    ]);

    const [started, toolStart, toolArgs, , finished] = events as [
      Extract<AgUiEvent, { type: "RUN_STARTED" }>,
      Extract<AgUiEvent, { type: "TOOL_CALL_START" }>,
      Extract<AgUiEvent, { type: "TOOL_CALL_ARGS" }>,
      AgUiEvent,
      Extract<AgUiEvent, { type: "RUN_FINISHED" }>,
    ];
    expect(toolStart.toolCallName).toBe("propose_plan");
    expect(JSON.parse(toolArgs.delta)).toEqual({ steps: STEPS });
    expect(finished).toMatchObject({
      threadId: started.threadId,
      runId: started.runId,
      outcome: {
        type: "interrupt",
        interrupts: [
          {
            id: "plan-approval",
            reason: "plan_approval",
            toolCallId: toolStart.toolCallId,
            message: expect.stringMatching(/\S/),
          },
        ],
      },
    });
  });

  test.each([
    ["arguments that are not JSON", toolChunk('{"steps": [')],
    ["no steps", toolChunk(JSON.stringify({ steps: [] }))],
    [
      "a step without a check",
      toolChunk(JSON.stringify({ steps: [{ criterion: "1.1.1" }] })),
    ],
    ["prose instead of a tool call", chunk("Here is my plan: check the alt.")],
  ])("%s is PLAN_INVALID", async (_name, line) => {
    const model = fakeModel();
    const response = await postReview(planBody);
    const call = await model.call(1);
    call.send(line);
    call.send(DONE);
    call.close();
    const events = await readEvents(response);

    expectRunError(events, "PLAN_INVALID");
    expect(typesOf(events)).toEqual(["RUN_STARTED", "RUN_ERROR"]);
  });

  test("a model failure during the plan is RUN_ERROR with its code", async () => {
    const model = fakeModel();
    const response = await postReview(planBody);
    const call = await model.call(1);
    call.send(toolChunk('{"steps":'));
    call.drop();

    expectRunError(await readEvents(response), "MODEL_DISCONNECTED");
  });
});

describe("review run: one model request per approved step", () => {
  const MISSING_ALT: Finding = {
    element: '<img src="a.png">',
    why: "Screen readers announce the file name or nothing.",
    fix: '<img src="a.png" alt="Company logo">',
    certainty: "needs_check",
    verify: 'If the image is decorative, use alt="".',
  };
  const NO_ROLE: Finding = {
    element: "<div onClick>",
    why: "Screen readers do not announce it as a button.",
    fix: '<button type="button">',
    certainty: "fails",
  };

  // Answers each step's request in turn with the given findings.
  async function answerSteps(
    model: ReturnType<typeof fakeModel>,
    answers: Finding[][],
  ) {
    for (const [index, findings] of answers.entries()) {
      const call = await model.call(index + 1);
      call.send(findingsChunk(findings));
      call.send(DONE);
      call.close();
    }
  }

  test("walks through the steps in order, each with a report_findings tool call inside STEP_STARTED and STEP_FINISHED", async () => {
    const model = fakeModel();
    const response = await postReview(reviewBody());
    const eventsPromise = readEvents(response);
    await answerSteps(model, [[MISSING_ALT], [NO_ROLE], []]);
    const events = await eventsPromise;

    expectValidRun(events);
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      ...STEPS.flatMap((step) => [
        `STEP_STARTED ${step.id}`,
        "TOOL_CALL_START",
        "TOOL_CALL_ARGS",
        "TOOL_CALL_END",
        `STEP_FINISHED ${step.id}`,
      ]),
      "RUN_FINISHED",
    ]);
    expect(findingsOf(events)).toEqual([[MISSING_ALT], [NO_ROLE], []]);
    expect(events[0]).toMatchObject({ threadId: THREAD_ID });
    expect(events.at(-1)).toEqual({ ...events[0], type: "RUN_FINISHED" });

    const starts = events.flatMap((event) =>
      event.type === "TOOL_CALL_START" ? [event] : [],
    );
    expect(starts.map((start) => start.toolCallName)).toEqual([
      "report_findings",
      "report_findings",
      "report_findings",
    ]);
    expect(new Set(starts.map((start) => start.toolCallId)).size).toBe(3);
  });

  test("forces a report_findings tool call about each step's criterion and check, and the source", async () => {
    const model = fakeModel();
    const response = await postReview(reviewBody());
    const eventsPromise = readEvents(response);
    await answerSteps(model, [[], [], []]);
    await eventsPromise;

    model.calls.forEach((call, index) => {
      const question = call.body.messages.at(-1)?.content ?? "";
      expect(question).toContain(STEPS[index].criterion);
      expect(question).toContain(STEPS[index].check);
      expect(question).toContain(`<source>\n${SOURCE}\n</source>`);
      expect(call.body).toMatchObject({
        tools: [{ function: { name: "report_findings" } }],
        tool_choice: { function: { name: "report_findings" } },
      });
    });
  });

  test("never asks the model about a step the person removed", async () => {
    const model = fakeModel();
    const kept = [STEPS[0], STEPS[2]];
    const response = await postReview(reviewBody(kept));
    const eventsPromise = readEvents(response);
    await answerSteps(model, [[], []]);
    const events = await eventsPromise;

    expect(model.fetchMock).toHaveBeenCalledTimes(2);
    for (const call of model.calls) {
      expect(call.body.messages.at(-1)?.content).not.toContain(
        STEPS[1].criterion,
      );
    }
    expect(
      events.flatMap((event) =>
        event.type === "STEP_STARTED" ? [event.stepName] : [],
      ),
    ).toEqual(["step-1", "step-3"]);
  });

  test("joins arguments split across chunks and ignores reasoning text", async () => {
    const model = fakeModel();
    const response = await postReview(reviewBody([STEPS[0]]));
    const call = await model.call(1);
    const args = JSON.stringify({ findings: [MISSING_ALT] });
    call.send(chunk("The img has no alt."));
    call.send(toolChunk(args.slice(0, 25), "report_findings"));
    call.send(toolChunk(args.slice(25), "report_findings"));
    call.send(DONE);
    call.close();

    expect(findingsOf(await readEvents(response))).toEqual([[MISSING_ALT]]);
  });

  test.each([
    [
      "arguments that are not JSON",
      toolChunk('{"findings": [', "report_findings"),
    ],
    ["no findings field", toolChunk("{}", "report_findings")],
    ["a finding without a fix", findingsChunk([{ ...NO_ROLE, fix: "" }])],
    [
      "an unknown certainty",
      findingsChunk([{ ...NO_ROLE, certainty: "maybe" }]),
    ],
    [
      "needs_check without verify",
      findingsChunk([{ ...MISSING_ALT, verify: undefined }]),
    ],
    ["prose instead of a tool call", chunk("The img has no alt.")],
  ])(
    "%s is FINDINGS_INVALID, keeping the steps already done",
    async (_name, line) => {
      const model = fakeModel();
      const response = await postReview(reviewBody());
      const eventsPromise = readEvents(response);
      await answerSteps(model, [[MISSING_ALT]]);
      const second = await model.call(2);
      second.send(line);
      second.send(DONE);
      second.close();
      const events = await eventsPromise;

      expectRunError(events, "FINDINGS_INVALID");
      expect(events.at(-1)).toMatchObject({
        message: expect.stringContaining(STEPS[1].criterion),
      });
      expect(typesOf(events)).toEqual([
        "RUN_STARTED",
        "STEP_STARTED step-1",
        "TOOL_CALL_START",
        "TOOL_CALL_ARGS",
        "TOOL_CALL_END",
        "STEP_FINISHED step-1",
        "STEP_STARTED step-2",
        "STEP_FINISHED step-2",
        "RUN_ERROR",
      ]);
      expect(findingsOf(events)).toEqual([[MISSING_ALT]]);
      expect(model.fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  test("a later step whose request fails ends the run with RUN_ERROR, keeping earlier steps", async () => {
    const model = fakeModel();
    const response = await postReview(reviewBody());
    const eventsPromise = readEvents(response);
    const first = await model.call(1);
    model.fetchMock.mockImplementationOnce(() =>
      Promise.resolve(new Response("not found", { status: 404 })),
    );
    first.send(findingsChunk([MISSING_ALT]));
    first.send(DONE);
    first.close();
    const events = await eventsPromise;

    expectRunError(events, "MODEL_NOT_LOADED");
    expect(typesOf(events)).toEqual([
      "RUN_STARTED",
      "STEP_STARTED step-1",
      "TOOL_CALL_START",
      "TOOL_CALL_ARGS",
      "TOOL_CALL_END",
      "STEP_FINISHED step-1",
      "RUN_ERROR",
    ]);
  });
});

describe("7 to 10. failures during the stream end the run with RUN_ERROR", () => {
  // A review run with a single step. The arguments never complete, so no tool
  // call is sent: the step closes, then RUN_ERROR.
  const oneStep = reviewBody([STEPS[0]]);
  const PARTIAL = toolChunk(
    '{"findings": [{"element": "<img',
    "report_findings",
  );
  const closedThenError = [
    "RUN_STARTED",
    "STEP_STARTED step-1",
    "STEP_FINISHED step-1",
    "RUN_ERROR",
  ];

  test("7. 45 s without a data line is MODEL_STALLED; keepalive comments do not count", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = fakeModel();
    const response = await postReview(oneStep);
    const eventsPromise = readEvents(response);
    const call = await model.call(1);

    call.send(PARTIAL);
    await vi.advanceTimersByTimeAsync(30_000);
    call.send(": keepalive\n\n");
    await vi.advanceTimersByTimeAsync(14_999);
    expect(call.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const events = await eventsPromise;
    expectRunError(events, "MODEL_STALLED");
    expect(typesOf(events)).toEqual(closedThenError);
  });

  test("7. 45 s with nothing at all after the headers is MODEL_STALLED", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = fakeModel();
    const response = await postReview(oneStep);
    const eventsPromise = readEvents(response);
    await model.call(1);

    await vi.advanceTimersByTimeAsync(45_000);

    const events = await eventsPromise;
    expectRunError(events, "MODEL_STALLED");
    expect(typesOf(events)).toEqual(closedThenError);
  });

  test("7. every data line restarts the 45 s, so slow reasoning is not cut", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = fakeModel();
    const response = await postReview(oneStep);
    const eventsPromise = readEvents(response);
    const call = await model.call(1);

    call.send(chunk("Thinking"));
    await vi.advanceTimersByTimeAsync(40_000);
    call.send(chunk(" about the img."));
    await vi.advanceTimersByTimeAsync(40_000);
    call.send(findingsChunk([]));
    call.send(DONE);
    call.close();

    expect(typesOf(await eventsPromise).at(-1)).toBe("RUN_FINISHED");
  });

  test("6 and 7. the 30 s timer stops once the headers arrive, so a long review is not cut", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = fakeModel({ respondAfterMs: 29_000 });
    const pending = postReview(oneStep);
    await vi.advanceTimersByTimeAsync(29_000);
    const eventsPromise = readEvents(await pending);
    const call = await model.call(1);

    call.send(chunk("Thinking"));
    await vi.advanceTimersByTimeAsync(40_000);
    call.send(findingsChunk([]));
    call.send(DONE);
    call.close();

    expect(typesOf(await eventsPromise).at(-1)).toBe("RUN_FINISHED");
  });

  test("8. a connection drop mid-stream is MODEL_DISCONNECTED", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    call.send(PARTIAL);
    call.drop();
    const events = await readEvents(response);

    expectRunError(events, "MODEL_DISCONNECTED");
    expect(typesOf(events)).toEqual(closedThenError);
  });

  test("8. a model stream that ends without [DONE] is MODEL_DISCONNECTED", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    call.send(findingsChunk([]));
    call.close();

    expectRunError(await readEvents(response), "MODEL_DISCONNECTED");
  });

  test("9. a chunk that is not JSON is MODEL_BAD_RESPONSE, and the model connection closes", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    call.send(PARTIAL);
    call.send("data: {not json\n\n");
    const events = await readEvents(response);

    expectRunError(events, "MODEL_BAD_RESPONSE");
    expect(typesOf(events)).toEqual(closedThenError);
    expect(call.signal.aborted).toBe(true);
  });

  test('10. finish_reason "length" is MODEL_OUTPUT_LIMIT, not FINDINGS_INVALID', async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    call.send(toolChunk('{"findings": [', "report_findings", "length"));
    const events = await readEvents(response);

    expectRunError(events, "MODEL_OUTPUT_LIMIT");
    expect(typesOf(events)).toEqual(closedThenError);
    expect(call.signal.aborted).toBe(true);
  });
});

describe("reading the model stream", () => {
  const oneStep = reviewBody([STEPS[0]]);
  const finding: Finding = {
    element: "<img>",
    why: "Olá, “alt” is missing.",
    fix: '<img alt="">',
    certainty: "fails",
  };

  test("joins a line split across chunks and skips keepalive comments", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    const line = findingsChunk([finding]);
    call.send(": keepalive\n\n");
    call.send(line.slice(0, 20));
    call.send(line.slice(20));
    call.send(DONE);
    call.close();

    expect(findingsOf(await readEvents(response))).toEqual([[finding]]);
  });

  test("keeps a character whose bytes are split across chunks", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    const bytes = encoder.encode(findingsChunk([finding]));
    const middleOfA = bytes.indexOf(0xc3) + 1;
    call.sendBytes(bytes.slice(0, middleOfA));
    call.sendBytes(bytes.slice(middleOfA));
    call.send(DONE);
    call.close();

    expect(findingsOf(await readEvents(response))).toEqual([[finding]]);
  });

  test("accepts [DONE] without a trailing newline", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    call.send(findingsChunk([]));
    call.send("data: [DONE]");
    call.close();

    expect(typesOf(await readEvents(response)).at(-1)).toBe("RUN_FINISHED");
  });

  test("closes the connection to the model when the step ends", async () => {
    const model = fakeModel();
    const response = await postReview(oneStep);
    const call = await model.call(1);
    call.send(findingsChunk([]));
    call.send(DONE);
    call.close();
    await readEvents(response);

    expect(call.signal.aborted).toBe(true);
  });
});
