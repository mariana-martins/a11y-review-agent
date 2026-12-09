import { type AgUiEvent } from "@/features/ag-ui";
import {
  type Finding,
  REPORT_FINDINGS_TOOL,
  parseFindings,
} from "@/features/findings";
import {
  PLAN_APPROVAL_INTERRUPT,
  PROPOSE_PLAN_TOOL,
  parseApprovedPlan,
  type PlanStep,
} from "@/features/plan";

// The review session as a state machine, in two runs on one thread:
//
//   idle ─PLAN_REQUESTED─▶ planning ─RUN_FINISHED (interrupt)─▶ plan_ready
//   plan_ready ─STEP_REMOVED─▶ plan_ready
//   plan_ready ─REVIEW_REQUESTED─▶ reviewing ─RUN_FINISHED─▶ done
//   planning / reviewing ─RUN_ERROR, REQUEST_FAILED─▶ error
//   planning / reviewing ─STREAM_CLOSED─▶ truncated
//   any state but planning and reviewing ─PLAN_REQUESTED─▶ planning
//
// Each review step reports its findings through one report_findings tool
// call. Findings received before an error or a cut stay in the state.

export type RequestFailedCode =
  | "NETWORK_ERROR"
  | "HTTP_ERROR"
  | "EMPTY_BODY"
  // Codes read from the route's error body; `& {}` keeps the names above
  // in autocomplete instead of collapsing the union to plain string.
  | (string & {});

export type StepResult = {
  status: "pending" | "running" | "done";
  // null until the step's report_findings call ends. [] means the model
  // found no issue for this criterion.
  findings: Finding[] | null;
};

export type Phase = "plan" | "review";

type Review = { steps: PlanStep[]; results: Record<string, StepResult> };

export type ReviewState =
  | { status: "idle" }
  | {
      status: "planning";
      started: boolean;
      toolCall: { id: string; args: string; ended: boolean } | null;
    }
  | { status: "plan_ready"; threadId: string; steps: PlanStep[] }
  | ({
      status: "reviewing";
      threadId: string;
      started: boolean;
      currentStepId: string | null;
      // The current step's report_findings call while it is open: its id and
      // the arguments received so far. null outside a call.
      toolCall: { id: string; args: string } | null;
    } & Review)
  | ({ status: "done" } & Review)
  | ({ status: "truncated"; phase: Phase } & Review)
  | ({
      status: "error";
      phase: Phase;
      message: string;
      code?: string;
    } & Review);

export type ReviewAction =
  | AgUiEvent
  | { type: "PLAN_REQUESTED" }
  | { type: "STEP_REMOVED"; stepId: string }
  | { type: "REVIEW_REQUESTED" }
  | { type: "REQUEST_FAILED"; message: string; code: RequestFailedCode }
  | { type: "STREAM_CLOSED" };

export const initialReviewState: ReviewState = { status: "idle" };

const NO_REVIEW: Review = { steps: [], results: {} };

const planning: ReviewState = {
  status: "planning",
  started: false,
  toolCall: null,
};

export function reviewReducer(
  state: ReviewState,
  action: ReviewAction,
): ReviewState {
  switch (state.status) {
    case "planning":
      return planningReducer(state, action);
    case "plan_ready":
      return planReadyReducer(state, action);
    case "reviewing":
      return reviewingReducer(state, action);
    case "done":
      if (action.type === "RUN_ERROR") {
        // A RUN_ERROR after RUN_FINISHED turns the run into a failure.
        return {
          status: "error",
          phase: "review",
          message: action.message,
          code: action.code,
          steps: state.steps,
          results: state.results,
        };
      }
      return action.type === "PLAN_REQUESTED" ? planning : state;
    case "idle":
    case "truncated":
    case "error":
      return action.type === "PLAN_REQUESTED" ? planning : state;
  }
}

function planningReducer(
  state: Extract<ReviewState, { status: "planning" }>,
  action: ReviewAction,
): ReviewState {
  const fail = (message: string, code?: string): ReviewState => ({
    status: "error",
    phase: "plan",
    message,
    code,
    ...NO_REVIEW,
  });

  switch (action.type) {
    case "RUN_STARTED":
      return state.started ? state : { ...state, started: true };

    case "TOOL_CALL_START":
      if (
        !state.started ||
        state.toolCall ||
        action.toolCallName !== PROPOSE_PLAN_TOOL
      ) {
        return state;
      }
      return {
        ...state,
        toolCall: { id: action.toolCallId, args: "", ended: false },
      };

    case "TOOL_CALL_ARGS":
      if (state.toolCall?.id !== action.toolCallId || state.toolCall.ended) {
        return state;
      }
      return {
        ...state,
        toolCall: {
          ...state.toolCall,
          args: state.toolCall.args + action.delta,
        },
      };

    case "TOOL_CALL_END":
      if (state.toolCall?.id !== action.toolCallId) return state;
      return { ...state, toolCall: { ...state.toolCall, ended: true } };

    case "RUN_FINISHED": {
      if (!state.started) return state;
      const interrupt =
        action.outcome?.type === "interrupt"
          ? action.outcome.interrupts.find(
              (item) => item.id === PLAN_APPROVAL_INTERRUPT,
            )
          : undefined;
      const toolCall = state.toolCall;
      if (
        !interrupt ||
        !toolCall?.ended ||
        interrupt.toolCallId !== toolCall.id
      ) {
        return fail(
          "The run finished without a plan. Try again.",
          "PLAN_MISSING",
        );
      }
      // The arguments are only read once the tool call has ended.
      let args: unknown = null;
      try {
        args = JSON.parse(toolCall.args);
      } catch {
        // parseApprovedPlan(null) reports it below.
      }
      const steps = parseApprovedPlan(args);
      if (!steps) {
        return fail("The plan could not be read. Try again.", "PLAN_INVALID");
      }
      return { status: "plan_ready", threadId: action.threadId, steps };
    }

    case "RUN_ERROR":
      return fail(action.message, action.code);

    case "REQUEST_FAILED":
      return state.started ? state : fail(action.message, action.code);

    case "STREAM_CLOSED":
      return { status: "truncated", phase: "plan", ...NO_REVIEW };

    default:
      return state;
  }
}

function planReadyReducer(
  state: Extract<ReviewState, { status: "plan_ready" }>,
  action: ReviewAction,
): ReviewState {
  switch (action.type) {
    case "STEP_REMOVED":
      return {
        ...state,
        steps: state.steps.filter((step) => step.id !== action.stepId),
      };

    case "REVIEW_REQUESTED":
      if (state.steps.length === 0) return state;
      return {
        status: "reviewing",
        threadId: state.threadId,
        started: false,
        currentStepId: null,
        toolCall: null,
        steps: state.steps,
        results: Object.fromEntries(
          state.steps.map((step) => [
            step.id,
            { status: "pending", findings: null },
          ]),
        ),
      };

    case "PLAN_REQUESTED":
      return planning;

    default:
      return state;
  }
}

function reviewingReducer(
  state: Extract<ReviewState, { status: "reviewing" }>,
  action: ReviewAction,
): ReviewState {
  const review = { steps: state.steps, results: state.results };
  const withResult = (stepId: string, result: Partial<StepResult>) => ({
    ...state.results,
    [stepId]: { ...state.results[stepId], ...result },
  });

  switch (action.type) {
    case "RUN_STARTED":
      return state.started ? state : { ...state, started: true };

    case "STEP_STARTED":
      if (
        !state.started ||
        state.currentStepId !== null ||
        state.results[action.stepName]?.status !== "pending"
      ) {
        return state;
      }
      return {
        ...state,
        currentStepId: action.stepName,
        results: withResult(action.stepName, { status: "running" }),
      };

    case "TOOL_CALL_START": {
      if (
        !state.started ||
        state.currentStepId === null ||
        state.toolCall !== null ||
        action.toolCallName !== REPORT_FINDINGS_TOOL ||
        state.results[state.currentStepId]?.findings !== null
      ) {
        return state;
      }
      return {
        ...state,
        toolCall: { id: action.toolCallId, args: "" },
      };
    }

    case "TOOL_CALL_ARGS": {
      if (state.toolCall?.id !== action.toolCallId) {
        return state;
      }
      return {
        ...state,
        toolCall: {
          ...state.toolCall,
          args: state.toolCall.args + action.delta,
        },
      };
    }

    case "TOOL_CALL_END": {
      if (
        state.currentStepId === null ||
        state.toolCall?.id !== action.toolCallId
      ) {
        return state;
      }

      let args: unknown = null;
      try {
        args = JSON.parse(state.toolCall.args);
      } catch {
        // parseFindings(null) returns null and triggers FINDINGS_INVALID below.
      }

      const findings = parseFindings(args);
      if (!findings) {
        return {
          status: "error",
          phase: "review",
          code: "FINDINGS_INVALID",
          message: "The findings could not be read. Try again.",
          ...review,
        };
      }

      return {
        ...state,
        toolCall: null,
        results: withResult(state.currentStepId, { findings }),
      };
    }

    case "STEP_FINISHED":
      if (action.stepName !== state.currentStepId) return state;
      return {
        ...state,
        currentStepId: null,
        // A call that never ended is dropped: its arguments are incomplete.
        toolCall: null,
        results: withResult(action.stepName, { status: "done" }),
      };

    case "RUN_FINISHED":
      return state.started ? { status: "done", ...review } : state;

    case "RUN_ERROR":
      return {
        status: "error",
        phase: "review",
        message: action.message,
        code: action.code,
        ...review,
      };

    case "REQUEST_FAILED":
      if (state.started) return state;
      return {
        status: "error",
        phase: "review",
        message: action.message,
        code: action.code,
        ...review,
      };

    case "STREAM_CLOSED":
      return { status: "truncated", phase: "review", ...review };

    default:
      return state;
  }
}
