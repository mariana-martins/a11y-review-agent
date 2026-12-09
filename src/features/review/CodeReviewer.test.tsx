import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type AgUiEvent } from "@/features/ag-ui";
import { type Finding } from "@/features/findings";
import { type PlanStep } from "@/features/plan";
import { CodeReviewer } from "./CodeReviewer";

// The component talks to the route through the global `fetch`. These tests
// replace it with canned responses, one per request, and check what the
// screen shows. Case numbers refer to the error list in PLANNING.md.

const SOURCE = '<img src="a.png"><div onClick="go()">Go</div>';
const encoder = new TextEncoder();
const threadId = "thread-1";

const STEPS: PlanStep[] = [
  {
    id: "step-1",
    criterion: "1.1.1 Non-text Content",
    check: "The img has alt.",
  },
  {
    id: "step-2",
    criterion: "4.1.2 Name, Role, Value",
    check: "The div has a role.",
  },
  {
    id: "step-3",
    criterion: "2.1.1 Keyboard",
    check: "The div works with keys.",
  },
];

const sse = (...events: AgUiEvent[]) =>
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");

// A 200 SSE response that sends the given chunks, then closes unless `keepOpen`.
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

const planStream = (steps: PlanStep[] = STEPS) =>
  streamResponse([
    sse(
      { type: "RUN_STARTED", threadId, runId: "run-1" },
      {
        type: "TOOL_CALL_START",
        toolCallId: "tool-1",
        toolCallName: "propose_plan",
      },
      {
        type: "TOOL_CALL_ARGS",
        toolCallId: "tool-1",
        delta: JSON.stringify({ steps }),
      },
      { type: "TOOL_CALL_END", toolCallId: "tool-1" },
      {
        type: "RUN_FINISHED",
        threadId,
        runId: "run-1",
        outcome: {
          type: "interrupt",
          interrupts: [
            {
              id: "plan-approval",
              reason: "plan_approval",
              toolCallId: "tool-1",
            },
          ],
        },
      },
    ),
  ]);

// A finding whose "why" is the given text.
const finding = (why: string): Finding => ({
  element: "<img>",
  why,
  fix: '<img alt="">',
  certainty: "fails",
});

// One review step's events: a report_findings tool call inside the step.
// A string stands for one finding with that "why".
const stepEvents = (
  stepId: string,
  findings: string | Finding[],
): AgUiEvent[] => [
  { type: "STEP_STARTED", stepName: stepId },
  {
    type: "TOOL_CALL_START",
    toolCallId: `f-${stepId}`,
    toolCallName: "report_findings",
  },
  {
    type: "TOOL_CALL_ARGS",
    toolCallId: `f-${stepId}`,
    delta: JSON.stringify({
      findings: typeof findings === "string" ? [finding(findings)] : findings,
    }),
  },
  { type: "TOOL_CALL_END", toolCallId: `f-${stepId}` },
  { type: "STEP_FINISHED", stepName: stepId },
];
const reviewStarted: AgUiEvent = {
  type: "RUN_STARTED",
  threadId,
  runId: "run-2",
};
const reviewFinished: AgUiEvent = {
  type: "RUN_FINISHED",
  threadId,
  runId: "run-2",
};

// Each call to fetch gets the next response (or rejects with the next error).
function mockFetch(...results: (Response | Error)[]) {
  const fetchMock = vi.fn(() => {
    const result = results.shift();
    if (!result) throw new Error("Unexpected fetch");
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const sentBody = (fetchMock: ReturnType<typeof mockFetch>, call: number) =>
  JSON.parse(
    (fetchMock.mock.calls[call] as unknown as [string, RequestInit])[1]
      .body as string,
  );

function requestPlan() {
  render(<CodeReviewer />);
  fireEvent.change(screen.getByLabelText("Source code to inspect"), {
    target: { value: SOURCE },
  });
  fireEvent.click(screen.getByRole("button", { name: "Plan review" }));
}

async function planShown() {
  return screen.findByRole("heading", { name: "Review plan" });
}

const planItems = () =>
  within(screen.getByRole("list")).getAllByRole("listitem");

// "None leaves the screen stuck": every ending gives the button back.
async function expectReadyForAnotherRun() {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Plan review" })).toHaveProperty(
      "disabled",
      false,
    );
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the plan", () => {
  test("posts the source and shows the proposed steps, moving focus to the plan", async () => {
    const fetchMock = mockFetch(planStream());
    requestPlan();
    const heading = await planShown();

    expect(sentBody(fetchMock, 0)).toEqual({ source: SOURCE });
    expect(planItems().map((item) => item.textContent)).toEqual(
      STEPS.map((step) => expect.stringContaining(step.criterion)),
    );
    expect(document.activeElement).toBe(heading);
    expect(
      screen.getByRole("button", { name: "Run review (3 steps)" }),
    ).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("removing a step takes it out and moves focus to the next step's button", async () => {
    mockFetch(planStream());
    requestPlan();
    await planShown();

    fireEvent.click(
      screen.getByRole("button", { name: `Remove ${STEPS[0].criterion}` }),
    );

    expect(planItems()).toHaveLength(2);
    expect(screen.queryByText(STEPS[0].criterion)).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: `Remove ${STEPS[1].criterion}` }),
      );
    });
    expect(
      screen.getByRole("button", { name: "Run review (2 steps)" }),
    ).toBeDefined();
  });

  test("removing the last step moves focus to the previous one", async () => {
    mockFetch(planStream());
    requestPlan();
    await planShown();

    fireEvent.click(
      screen.getByRole("button", { name: `Remove ${STEPS[2].criterion}` }),
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: `Remove ${STEPS[1].criterion}` }),
      );
    });
  });

  test("removing every step hides the run button and returns focus to the plan heading", async () => {
    mockFetch(planStream([STEPS[0]]));
    requestPlan();
    const heading = await planShown();

    fireEvent.click(
      screen.getByRole("button", { name: `Remove ${STEPS[0].criterion}` }),
    );

    expect(screen.getByText(/Every step was removed/)).toBeDefined();
    expect(screen.queryByRole("button", { name: /Run review/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

describe("the review", () => {
  test("sends only the kept steps, on the plan's thread, for the source that was planned", async () => {
    const fetchMock = mockFetch(
      planStream(),
      streamResponse([
        sse(
          reviewStarted,
          ...stepEvents("step-1", "a"),
          ...stepEvents("step-3", "c"),
          reviewFinished,
        ),
      ]),
    );
    requestPlan();
    await planShown();

    fireEvent.click(
      screen.getByRole("button", { name: `Remove ${STEPS[1].criterion}` }),
    );
    // Editing the textarea after planning does not change what gets reviewed.
    fireEvent.change(screen.getByLabelText("Source code to inspect"), {
      target: { value: "<p>other</p>" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Run review (2 steps)" }),
    );
    await screen.findByRole("heading", { name: "Review result" });

    expect(sentBody(fetchMock, 1)).toEqual({
      source: SOURCE,
      threadId,
      resume: [
        {
          interruptId: "plan-approval",
          status: "resolved",
          payload: { steps: [STEPS[0], STEPS[2]] },
        },
      ],
    });
  });

  test("shows each step's result under its criterion, and no alert", async () => {
    mockFetch(
      planStream(),
      streamResponse([
        sse(reviewStarted, ...stepEvents("step-1", "Missing alt.")),
        sse(
          ...stepEvents("step-2", "No role."),
          ...stepEvents("step-3", "Not focusable."),
          reviewFinished,
        ),
      ]),
    );
    requestPlan();
    await planShown();
    fireEvent.click(
      screen.getByRole("button", { name: "Run review (3 steps)" }),
    );

    await screen.findByRole("heading", { name: "Review result" });
    const results = await screen.findAllByRole("heading", { level: 3 });
    expect(results.map((heading) => heading.textContent)).toEqual(
      STEPS.map((step) => step.criterion),
    );
    await waitFor(() =>
      expect(screen.getByText("Not focusable.")).toBeDefined(),
    );
    expect(screen.getByText("Missing alt.")).toBeDefined();
    expect(screen.getAllByText("Done")).toHaveLength(3);
    expect(screen.queryByRole("alert")).toBeNull();
    await expectReadyForAnotherRun();
  });

  test("shows each finding's certainty, element, fix and what to verify, and says when there is none", async () => {
    mockFetch(
      planStream([STEPS[0], STEPS[1]]),
      streamResponse([
        sse(
          reviewStarted,
          ...stepEvents("step-1", [
            {
              element: '<img src="hero.jpg" alt="">',
              why: "An empty alt hides the image.",
              fix: '<img src="hero.jpg" alt="[what the image conveys]">',
              certainty: "needs_check",
              verify: "Confirm the image is decorative.",
            },
          ]),
          ...stepEvents("step-2", []),
          reviewFinished,
        ),
      ]),
    );
    requestPlan();
    await planShown();
    fireEvent.click(
      screen.getByRole("button", { name: "Run review (2 steps)" }),
    );

    await screen.findByRole("heading", { name: "Review result" });
    const [first, second] = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.closest("li") as HTMLElement);
    await waitFor(() =>
      expect(
        within(second).getByText("None found for this criterion."),
      ).toBeDefined(),
    );
    expect(first.textContent).toContain(
      'Needs check: <img src="hero.jpg" alt="">',
    );
    expect(first.textContent).toContain("An empty alt hides the image.");
    expect(first.textContent).toContain(
      '<img src="hero.jpg" alt="[what the image conveys]">',
    );
    expect(first.textContent).toContain(
      "Verify: Confirm the image is decorative.",
    );
  });

  test("15. RUN_ERROR mid-review keeps finished steps and marks the result partial", async () => {
    mockFetch(
      planStream(),
      streamResponse([
        sse(reviewStarted, ...stepEvents("step-1", "Missing alt."), {
          type: "RUN_ERROR",
          code: "SOMETHING_NEW",
          message: "The model stopped responding.",
        }),
      ]),
    );
    requestPlan();
    await planShown();
    fireEvent.click(
      screen.getByRole("button", { name: "Run review (3 steps)" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Review failed");
    expect(alert.textContent).toContain("The model stopped responding.");
    expect(alert.textContent).toContain("The review below is incomplete.");
    expect(
      screen.getByRole("heading", { name: "Partial review result" }),
    ).toBeDefined();
    expect(screen.getByText("Missing alt.")).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("14. a review stream that closes early is truncated and keeps the findings", async () => {
    mockFetch(
      planStream(),
      streamResponse([
        sse(reviewStarted, ...stepEvents("step-1", "Missing alt.")),
      ]),
    );
    requestPlan();
    await planShown();
    fireEvent.click(
      screen.getByRole("button", { name: "Run review (3 steps)" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Incomplete response");
    expect(alert.textContent).toContain("The review below is incomplete.");
    expect(
      screen.getByRole("heading", { name: "Partial review result" }),
    ).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("14. a malformed event line is truncated and cancels the reader", async () => {
    const onCancel = vi.fn();
    mockFetch(
      planStream(),
      streamResponse(
        [
          sse(reviewStarted, ...stepEvents("step-1", "Missing alt.")),
          "data: {not json\n\n",
        ],
        { keepOpen: true, onCancel },
      ),
    );
    requestPlan();
    await planShown();
    fireEvent.click(
      screen.getByRole("button", { name: "Run review (3 steps)" }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Incomplete response",
    );
    expect(screen.getByText("Missing alt.")).toBeDefined();
    expect(onCancel).toHaveBeenCalled();
    await expectReadyForAnotherRun();
  });
});

describe("an empty source", () => {
  test.each([
    ["empty", ""],
    ["only whitespace", "  \n\t "],
  ])(
    "%s: sends nothing, marks the field invalid with the reason, and focuses it",
    (_name, value) => {
      const fetchMock = mockFetch();
      render(<CodeReviewer />);
      const field = screen.getByLabelText("Source code to inspect");
      fireEvent.change(field, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Plan review" }));

      expect(fetchMock).not.toHaveBeenCalled();
      expect(field.getAttribute("aria-invalid")).toBe("true");
      expect(
        document.getElementById(field.getAttribute("aria-describedby") ?? "")
          ?.textContent,
      ).toBe("Paste some HTML or JSX code before starting a review.");
      expect(document.activeElement).toBe(field);
    },
  );

  test("typing code clears the error, and whitespace alone does not", () => {
    mockFetch();
    render(<CodeReviewer />);
    const field = screen.getByLabelText("Source code to inspect");
    fireEvent.click(screen.getByRole("button", { name: "Plan review" }));

    fireEvent.change(field, { target: { value: "   " } });
    expect(field.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(field, { target: { value: "<img>" } });
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    expect(field.hasAttribute("aria-describedby")).toBe(false);
    expect(
      screen.queryByText(
        "Paste some HTML or JSX code before starting a review.",
      ),
    ).toBeNull();
  });
});

describe("failures before or during the plan", () => {
  test("11. a route that cannot be reached shows an alert", async () => {
    mockFetch(new TypeError("Failed to fetch"));
    requestPlan();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Planning failed",
    );
    await expectReadyForAnotherRun();
  });

  test("a non-200 response with a { code, message } body shows its message", async () => {
    mockFetch(
      Response.json(
        { code: "MODEL_UNREACHABLE", message: "Could not reach mlx-serve." },
        { status: 503 },
      ),
    );
    requestPlan();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not reach mlx-serve.",
    );
    await expectReadyForAnotherRun();
  });

  test.each([
    [
      "an HTML page",
      () => new Response("<h1>Bad gateway</h1>", { status: 502 }),
    ],
    [
      "JSON without a message",
      () => Response.json({ code: "X" }, { status: 502 }),
    ],
    ["no body", () => new Response(null, { status: 502 })],
  ])(
    "12. a non-200 response with %s falls back to the HTTP status",
    async (_name, response) => {
      mockFetch(response());
      requestPlan();

      expect((await screen.findByRole("alert")).textContent).toContain("502");
      await expectReadyForAnotherRun();
    },
  );

  test("13. a 200 response without a body shows an alert", async () => {
    mockFetch(new Response(null, { status: 200 }));
    requestPlan();

    expect(await screen.findByRole("alert")).toBeDefined();
    await expectReadyForAnotherRun();
  });

  test("14. a plan stream that closes before the plan is truncated", async () => {
    mockFetch(
      streamResponse([sse({ type: "RUN_STARTED", threadId, runId: "run-1" })]),
    );
    requestPlan();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The connection closed before the plan arrived.",
    );
    await expectReadyForAnotherRun();
  });

  test("RUN_ERROR during the plan shows its message, without calling anything incomplete", async () => {
    mockFetch(
      streamResponse([
        sse(
          { type: "RUN_STARTED", threadId, runId: "run-1" },
          {
            type: "RUN_ERROR",
            code: "PLAN_INVALID",
            message: "The model did not return a usable plan. Try again.",
          },
        ),
      ]),
    );
    requestPlan();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Planning failed");
    expect(alert.textContent).toContain(
      "The model did not return a usable plan.",
    );
    expect(alert.textContent).not.toContain("incomplete");
    expect(screen.queryByRole("heading")).toBeNull();
    await expectReadyForAnotherRun();
  });
});
