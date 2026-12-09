import { describe, expect, test } from "vitest";
import { type Finding } from "@/features/findings";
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

// A step's report_findings tool call, as the route sends it: START, ARGS, END.
const findingsStart = (
  id = "f-1",
  toolCallName = "report_findings",
): ReviewAction => ({ type: "TOOL_CALL_START", toolCallId: id, toolCallName });
const findingsArgs = (delta: string, id = "f-1"): ReviewAction => ({
  type: "TOOL_CALL_ARGS",
  toolCallId: id,
  delta,
});
const findingsEnd = (id = "f-1"): ReviewAction => ({
  type: "TOOL_CALL_END",
  toolCallId: id,
});
const report = (id: string, findings: Finding[]): ReviewAction[] => [
  findingsStart(id),
  findingsArgs(JSON.stringify({ findings }), id),
  findingsEnd(id),
];

// Findings the local model returned for the session 3 snippet.
const NO_KEYBOARD: Finding = {
  element: "<div onClick={save}>Save</div>",
  why: "A div is not focusable, so keyboard users cannot activate Save.",
  fix: '<button type="button" onClick={save}>Save</button>',
  certainty: "fails",
};
const EMPTY_ALT: Finding = {
  element: '<img src="hero.jpg" alt="">',
  why: "An empty alt hides the image, which is right only if it is decorative.",
  fix: '<img src="hero.jpg" alt="[what the hero image conveys]">',
  certainty: "needs_check",
  verify: "Confirm the hero image is purely decorative.",
};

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
const pending = { status: "pending", findings: null } as const;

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
      toolCall: null,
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
    ...report("f-1", [EMPTY_ALT]),
    stepFinished("step-1"),
    stepStarted("step-2"),
    ...report("f-2", [NO_KEYBOARD]),
    stepFinished("step-2"),
    runFinished,
    streamClosed,
  ];

  test("marks the current step as running", () => {
    expect(run(reviewing, runStarted, stepStarted("step-1"))).toMatchObject({
      currentStepId: "step-1",
      results: { "step-1": { status: "running" }, "step-2": pending },
    });
  });

  test.each([
    ["a step that is not in the plan", [runStarted, stepStarted("step-9")]],
    ["a step before RUN_STARTED", [stepStarted("step-1")]],
  ])("ignores %s", (_name, actions) => {
    const state = run(reviewing, ...(actions as ReviewAction[]));
    expect(state).toMatchObject({
      currentStepId: null,
      results: { "step-1": pending, "step-2": pending },
    });
  });

  test("ignores text messages: findings only come through tool calls", () => {
    const before = run(reviewing, runStarted, stepStarted("step-1"));
    const after = run(
      before,
      { type: "TEXT_MESSAGE_START", messageId: "m1", role: "assistant" },
      { type: "TEXT_MESSAGE_CONTENT", messageId: "m1", delta: "Missing alt." },
      { type: "TEXT_MESSAGE_END", messageId: "m1" },
    );
    expect(after).toBe(before);
  });

  test("STEP_FINISHED drops a tool call that never ended, leaving no findings", () => {
    expect(
      run(
        reviewing,
        runStarted,
        stepStarted("step-1"),
        findingsStart(),
        findingsArgs('{"findings": ['),
        stepFinished("step-1"),
      ),
    ).toMatchObject({
      toolCall: null,
      results: { "step-1": { status: "done", findings: null } },
    });
  });

  test("REQUEST_FAILED before the run starts is an error", () => {
    expect(reviewReducer(reviewing, requestFailed)).toMatchObject({
      status: "error",
      phase: "review",
      code: "MODEL_UNREACHABLE",
    });
  });

  // These need your TOOL_CALL cases too: they read the findings.

  test("collects each step's findings under its own step and ends done", () => {
    expect(run(reviewing, ...fullRun)).toEqual({
      status: "done",
      steps: STEPS,
      results: {
        "step-1": { status: "done", findings: [EMPTY_ALT] },
        "step-2": { status: "done", findings: [NO_KEYBOARD] },
      },
    });
  });

  test("RUN_ERROR keeps the findings received so far", () => {
    // Up to step-2's TOOL_CALL_START: step-2 is running, without findings yet.
    expect(run(reviewing, ...fullRun.slice(0, 7), runError)).toEqual({
      status: "error",
      phase: "review",
      code: "MODEL_STALLED",
      message: "The model stopped responding for 45s.",
      steps: STEPS,
      results: {
        "step-1": { status: "done", findings: [EMPTY_ALT] },
        "step-2": { status: "running", findings: null },
      },
    });
  });

  test("STREAM_CLOSED before RUN_FINISHED is a truncated review that keeps the findings", () => {
    expect(run(reviewing, ...fullRun.slice(0, 6), streamClosed)).toMatchObject({
      status: "truncated",
      phase: "review",
      results: {
        "step-1": { status: "done", findings: [EMPTY_ALT] },
        "step-2": pending,
      },
    });
  });
});

// Your piece: the TOOL_CALL_START, TOOL_CALL_ARGS and TOOL_CALL_END cases in
// reviewingReducer. Same idea as planningReducer, with two differences: the
// findings belong to the current step, and they are read at TOOL_CALL_END,
// not at RUN_FINISHED.
describe("reviewing: report_findings tool calls", () => {
  // step-1 is running, no tool call yet.
  const inStep = run(reviewing, runStarted, stepStarted("step-1"));
  const args = JSON.stringify({ findings: [EMPTY_ALT] });

  test("TOOL_CALL_START in a running step opens the tool call, with no arguments yet", () => {
    expect(reviewReducer(inStep, findingsStart("f-1"))).toEqual({
      ...inStep,
      toolCall: { id: "f-1", args: "" },
    });
  });

  test("TOOL_CALL_ARGS adds each delta to the arguments", () => {
    expect(
      run(
        inStep,
        findingsStart("f-1"),
        findingsArgs(args.slice(0, 20), "f-1"),
        findingsArgs(args.slice(20), "f-1"),
      ),
    ).toEqual({ ...inStep, toolCall: { id: "f-1", args } });
  });

  test("TOOL_CALL_END stores the findings in the current step and closes the tool call", () => {
    expect(run(inStep, ...report("f-1", [EMPTY_ALT]))).toEqual({
      ...inStep,
      toolCall: null,
      results: {
        // Still running: STEP_FINISHED is what marks it done.
        "step-1": { status: "running", findings: [EMPTY_ALT] },
        "step-2": pending,
      },
    });
  });

  test("an empty list is stored as [], meaning no issue found", () => {
    expect(run(inStep, ...report("f-1", []))).toMatchObject({
      results: { "step-1": { status: "running", findings: [] } },
    });
  });

  // Each case returns the same state object, unchanged.
  const open = reviewReducer(inStep, findingsStart("f-1"));
  const reported = run(inStep, ...report("f-1", [EMPTY_ALT]));
  test.each<[string, ReviewState, ReviewAction]>([
    [
      "TOOL_CALL_START outside a step",
      run(reviewing, runStarted),
      findingsStart(),
    ],
    [
      "TOOL_CALL_START for another tool",
      inStep,
      findingsStart("f-1", "propose_plan"),
    ],
    ["TOOL_CALL_START while a tool call is open", open, findingsStart("f-2")],
    [
      "TOOL_CALL_START when the step already has findings",
      reported,
      findingsStart("f-2"),
    ],
    ["TOOL_CALL_ARGS with no open tool call", inStep, findingsArgs("{}")],
    ["TOOL_CALL_ARGS from another tool call", open, findingsArgs("{}", "f-2")],
    ["TOOL_CALL_END with no open tool call", inStep, findingsEnd()],
    ["TOOL_CALL_END from another tool call", open, findingsEnd("f-2")],
  ])("ignores %s", (_name, state, action) => {
    expect(reviewReducer(state, action)).toBe(state);
  });

  test.each([
    ["arguments that are not JSON", '{"findings": ['],
    [
      "needs_check without verify",
      JSON.stringify({ findings: [{ ...EMPTY_ALT, verify: undefined }] }),
    ],
  ])(
    "%s are FINDINGS_INVALID, keeping the steps already done",
    (_name, badArgs) => {
      const secondStep = run(
        reviewing,
        runStarted,
        stepStarted("step-1"),
        ...report("f-1", [EMPTY_ALT]),
        stepFinished("step-1"),
        stepStarted("step-2"),
      );
      expect(
        run(
          secondStep,
          findingsStart("f-2"),
          findingsArgs(badArgs, "f-2"),
          findingsEnd("f-2"),
        ),
      ).toEqual({
        status: "error",
        phase: "review",
        code: "FINDINGS_INVALID",
        message: "The findings could not be read. Try again.",
        steps: STEPS,
        results: {
          "step-1": { status: "done", findings: [EMPTY_ALT] },
          "step-2": { status: "running", findings: null },
        },
      });
    },
  );
});

describe("after a run", () => {
  const done: ReviewState = {
    status: "done",
    steps: STEPS,
    results: { "step-1": { status: "done", findings: [] } },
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
