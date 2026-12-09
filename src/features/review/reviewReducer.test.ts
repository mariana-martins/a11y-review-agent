import { describe, expect, test } from "vitest";
import { type PlanStep } from "@/features/plan";
import {
  initialReviewState,
  reviewReducer,
  type ReviewAction,
  type ReviewState,
} from "./reviewReducer";

const threadId = "thread-1";
const runId = "run-1";
const toolCallId = "tool-1";

const STEPS: PlanStep[] = [
  { id: "step-1", criterion: "1.1.1 Non-text Content", check: "img alt" },
  { id: "step-2", criterion: "4.1.2 Name, Role, Value", check: "div role" },
];

const run = (state: ReviewState, ...actions: ReviewAction[]) =>
  actions.reduce(reviewReducer, state);

// Plan run events, as the route sends them.
const runStarted: ReviewAction = { type: "RUN_STARTED", threadId, runId };
const toolStart: ReviewAction = {
  type: "TOOL_CALL_START",
  toolCallId,
  toolCallName: "propose_plan",
};
const toolArgs = (delta: string): ReviewAction => ({
  type: "TOOL_CALL_ARGS",
  toolCallId,
  delta,
});
const toolEnd: ReviewAction = { type: "TOOL_CALL_END", toolCallId };
const planInterrupt = (id = toolCallId): ReviewAction => ({
  type: "RUN_FINISHED",
  threadId,
  runId,
  outcome: {
    type: "interrupt",
    interrupts: [
      { id: "plan-approval", reason: "plan_approval", toolCallId: id },
    ],
  },
});
const planArgs = JSON.stringify({ steps: STEPS });

// Review run events.
const runFinished: ReviewAction = { type: "RUN_FINISHED", threadId, runId };
const runError: ReviewAction = {
  type: "RUN_ERROR",
  code: "MODEL_STALLED",
  message: "The model stopped responding for 45s.",
};
const stepStarted = (stepName: string): ReviewAction => ({
  type: "STEP_STARTED",
  stepName,
});
const stepFinished = (stepName: string): ReviewAction => ({
  type: "STEP_FINISHED",
  stepName,
});
const messageStart = (messageId: string): ReviewAction => ({
  type: "TEXT_MESSAGE_START",
  messageId,
  role: "assistant",
});
const content = (messageId: string, delta: string): ReviewAction => ({
  type: "TEXT_MESSAGE_CONTENT",
  messageId,
  delta,
});
const messageEnd = (messageId: string): ReviewAction => ({
  type: "TEXT_MESSAGE_END",
  messageId,
});
const requestFailed: ReviewAction = {
  type: "REQUEST_FAILED",
  code: "MODEL_UNREACHABLE",
  message: "Could not reach mlx-serve.",
};
const streamClosed: ReviewAction = { type: "STREAM_CLOSED" };
const planRequested: ReviewAction = { type: "PLAN_REQUESTED" };
const reviewRequested: ReviewAction = { type: "REVIEW_REQUESTED" };

const planning = reviewReducer(initialReviewState, planRequested);
const planReady: ReviewState = { status: "plan_ready", threadId, steps: STEPS };
const reviewing = reviewReducer(planReady, reviewRequested);
const pending = { status: "pending", text: "" } as const;

describe("planning", () => {
  test("PLAN_REQUESTED starts planning from idle", () => {
    expect(planning).toEqual({
      status: "planning",
      started: false,
      toolCall: null,
    });
  });

  test("a propose_plan tool call followed by the plan interrupt makes the plan ready", () => {
    expect(
      run(
        planning,
        runStarted,
        toolStart,
        toolArgs(planArgs.slice(0, 20)),
        toolArgs(planArgs.slice(20)),
        toolEnd,
        planInterrupt(),
        streamClosed,
      ),
    ).toEqual(planReady);
  });

  test("ignores tool call arguments after TOOL_CALL_END", () => {
    expect(
      run(
        planning,
        runStarted,
        toolStart,
        toolArgs(planArgs),
        toolEnd,
        toolArgs("garbage"),
        planInterrupt(),
      ),
    ).toEqual(planReady);
  });

  test("ignores a tool call that is not propose_plan", () => {
    const state = run(planning, runStarted);
    expect(
      reviewReducer(state, {
        ...toolStart,
        toolCallName: "other",
      } as ReviewAction),
    ).toBe(state);
  });

  test.each([
    ["no interrupt", [toolStart, toolArgs(planArgs), toolEnd, runFinished]],
    [
      "an interrupt about another tool call",
      [toolStart, toolArgs(planArgs), toolEnd, planInterrupt("other")],
    ],
    [
      "a tool call that never ended",
      [toolStart, toolArgs(planArgs), planInterrupt()],
    ],
  ])("finishing with %s is PLAN_MISSING", (_name, actions) => {
    expect(
      run(planning, runStarted, ...(actions as ReviewAction[])),
    ).toMatchObject({
      status: "error",
      phase: "plan",
      code: "PLAN_MISSING",
    });
  });

  test("arguments that do not hold a valid plan are PLAN_INVALID", () => {
    expect(
      run(
        planning,
        runStarted,
        toolStart,
        toolArgs('{"steps":[]}'),
        toolEnd,
        planInterrupt(),
      ),
    ).toMatchObject({ status: "error", phase: "plan", code: "PLAN_INVALID" });
  });

  test("RUN_ERROR and REQUEST_FAILED end planning in error", () => {
    expect(run(planning, runStarted, runError)).toMatchObject({
      status: "error",
      phase: "plan",
      code: "MODEL_STALLED",
      steps: [],
    });
    expect(reviewReducer(planning, requestFailed)).toMatchObject({
      status: "error",
      phase: "plan",
      code: "MODEL_UNREACHABLE",
    });
  });

  test("STREAM_CLOSED before the plan is a truncated plan run", () => {
    expect(run(planning, runStarted, toolStart, streamClosed)).toEqual({
      status: "truncated",
      phase: "plan",
      steps: [],
      results: {},
    });
  });
});

describe("plan_ready", () => {
  test("STEP_REMOVED removes that step only", () => {
    expect(
      reviewReducer(planReady, { type: "STEP_REMOVED", stepId: "step-1" }),
    ).toEqual({ ...planReady, steps: [STEPS[1]] });
  });

  test("REVIEW_REQUESTED starts the review with every kept step pending", () => {
    expect(reviewing).toEqual({
      status: "reviewing",
      threadId,
      started: false,
      currentStepId: null,
      openMessageId: null,
      steps: STEPS,
      results: { "step-1": pending, "step-2": pending },
    });
  });

  test("REVIEW_REQUESTED does nothing when every step was removed", () => {
    const empty: ReviewState = { ...planReady, steps: [] };
    expect(reviewReducer(empty, reviewRequested)).toBe(empty);
  });

  test("PLAN_REQUESTED plans again", () => {
    expect(reviewReducer(planReady, planRequested)).toEqual(planning);
  });

  test.each([runStarted, runError, streamClosed, requestFailed])(
    "ignores $type",
    (action) => {
      expect(reviewReducer(planReady, action)).toBe(planReady);
    },
  );
});

describe("reviewing", () => {
  const fullRun: ReviewAction[] = [
    runStarted,
    stepStarted("step-1"),
    messageStart("m1"),
    content("m1", "Missing "),
    content("m1", "alt."),
    messageEnd("m1"),
    stepFinished("step-1"),
    stepStarted("step-2"),
    messageStart("m2"),
    content("m2", "No role."),
    messageEnd("m2"),
    stepFinished("step-2"),
    runFinished,
    streamClosed,
  ];

  test("collects each step's text under its own step and ends done", () => {
    expect(run(reviewing, ...fullRun)).toEqual({
      status: "done",
      steps: STEPS,
      results: {
        "step-1": { status: "done", text: "Missing alt." },
        "step-2": { status: "done", text: "No role." },
      },
    });
  });

  test("marks the current step as running", () => {
    expect(run(reviewing, runStarted, stepStarted("step-1"))).toMatchObject({
      currentStepId: "step-1",
      results: { "step-1": { status: "running" }, "step-2": pending },
    });
  });

  test.each([
    ["a step that is not in the plan", [runStarted, stepStarted("step-9")]],
    ["a step before RUN_STARTED", [stepStarted("step-1")]],
    [
      "text outside a step",
      [runStarted, messageStart("m1"), content("m1", "x")],
    ],
    [
      "text from another message",
      [
        runStarted,
        stepStarted("step-1"),
        messageStart("m1"),
        content("m2", "x"),
      ],
    ],
  ])("ignores %s", (_name, actions) => {
    const state = run(reviewing, ...(actions as ReviewAction[]));
    expect(
      Object.values((state as { results: object }).results),
    ).not.toContainEqual(expect.objectContaining({ text: "x" }));
    expect(
      (state as { results: Record<string, unknown> }).results["step-9"],
    ).toBeUndefined();
  });

  test("RUN_ERROR keeps the text of finished and running steps", () => {
    expect(run(reviewing, ...fullRun.slice(0, 10), runError)).toEqual({
      status: "error",
      phase: "review",
      code: "MODEL_STALLED",
      message: "The model stopped responding for 45s.",
      steps: STEPS,
      results: {
        "step-1": { status: "done", text: "Missing alt." },
        "step-2": { status: "running", text: "No role." },
      },
    });
  });

  test("STREAM_CLOSED before RUN_FINISHED is a truncated review that keeps the text", () => {
    expect(run(reviewing, ...fullRun.slice(0, 7), streamClosed)).toMatchObject({
      status: "truncated",
      phase: "review",
      results: {
        "step-1": { status: "done", text: "Missing alt." },
        "step-2": pending,
      },
    });
  });

  test("REQUEST_FAILED before the run starts is an error", () => {
    expect(reviewReducer(reviewing, requestFailed)).toMatchObject({
      status: "error",
      phase: "review",
      code: "MODEL_UNREACHABLE",
    });
  });
});

describe("after a run", () => {
  const done: ReviewState = {
    status: "done",
    steps: STEPS,
    results: { "step-1": { status: "done", text: "a" } },
  };

  test("RUN_ERROR after RUN_FINISHED turns the run into a failure", () => {
    expect(reviewReducer(done, runError)).toMatchObject({
      status: "error",
      phase: "review",
      results: done.results,
    });
  });

  test.each<ReviewState>([
    done,
    { status: "error", phase: "plan", message: "x", steps: [], results: {} },
    { status: "truncated", phase: "review", steps: [], results: {} },
  ])("PLAN_REQUESTED from $status plans again", (state) => {
    expect(reviewReducer(state, planRequested)).toEqual(planning);
  });

  test.each([runStarted, streamClosed, requestFailed, stepStarted("step-1")])(
    "done ignores $type",
    (action) => {
      expect(reviewReducer(done, action)).toBe(done);
    },
  );

  test.each([runStarted, runError, streamClosed, reviewRequested])(
    "idle ignores $type",
    (action) => {
      expect(reviewReducer(initialReviewState, action)).toBe(
        initialReviewState,
      );
    },
  );
});
