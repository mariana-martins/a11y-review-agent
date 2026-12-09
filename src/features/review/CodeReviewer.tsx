"use client";

import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type SubmitEvent,
} from "react";
import { type Finding } from "@/features/findings";
import { PLAN_APPROVAL_INTERRUPT } from "@/features/plan";
import {
  initialReviewState,
  reviewReducer,
  type ReviewState,
} from "./reviewReducer";
import { streamRun } from "./streamRun";

const STATUS_LABEL = {
  pending: "Waiting",
  running: "Reviewing...",
  done: "Done",
} as const;

export function CodeReviewer() {
  const [source, setSource] = useState("");
  // The source the plan was made for: the review must use the same one,
  // even if the textarea changes in between.
  const [plannedSource, setPlannedSource] = useState("");
  // Set when the person submits an empty source; cleared once they type code.
  const [sourceMissing, setSourceMissing] = useState(false);
  const [state, dispatch] = useReducer(reviewReducer, initialReviewState);

  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const planHeadingRef = useRef<HTMLHeadingElement>(null);
  const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  // Where focus goes after the next render: a step id, or the plan heading.
  const pendingFocus = useRef<string | null>(null);

  const isBusy = state.status === "planning" || state.status === "reviewing";

  // Runs after each render: once the target is on screen, focus it. Until
  // then (for example while the plan is still loading) the request waits.
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    const element =
      removeButtonRefs.current.get(target) ?? planHeadingRef.current;
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  }, [state]);

  async function handlePlan(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) return;
    // Nothing to review: say so on the field and send nothing.
    if (source.trim() === "") {
      setSourceMissing(true);
      sourceRef.current?.focus();
      return;
    }
    setPlannedSource(source);
    dispatch({ type: "PLAN_REQUESTED" });
    // When the plan arrives, move focus to it.
    pendingFocus.current = "plan";
    await streamRun({ source }, dispatch);
  }

  function handleRemove(stepId: string) {
    if (state.status !== "plan_ready") return;
    // Keep keyboard focus in the list: the next step, else the previous one,
    // else the plan heading.
    const index = state.steps.findIndex((step) => step.id === stepId);
    const neighbour = state.steps[index + 1] ?? state.steps[index - 1];
    pendingFocus.current = neighbour?.id ?? "plan";
    dispatch({ type: "STEP_REMOVED", stepId });
  }

  async function handleRun() {
    if (state.status !== "plan_ready" || state.steps.length === 0) return;
    const { threadId, steps } = state;
    dispatch({ type: "REVIEW_REQUESTED" });
    // Resume the thread: the answer to the plan interrupt is the edited plan.
    await streamRun(
      {
        source: plannedSource,
        threadId,
        resume: [
          {
            interruptId: PLAN_APPROVAL_INTERRUPT,
            status: "resolved",
            payload: { steps },
          },
        ],
      },
      dispatch,
    );
  }

  return (
    <section className="mx-auto max-w-3xl space-y-6 p-6">
      <form onSubmit={handlePlan} className="space-y-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="source-code" className="text-sm font-semibold">
            Source code to inspect
          </label>
          <textarea
            ref={sourceRef}
            id="source-code"
            name="source"
            rows={10}
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              if (event.target.value.trim() !== "") setSourceMissing(false);
            }}
            aria-invalid={sourceMissing || undefined}
            aria-describedby={sourceMissing ? "source-error" : undefined}
            placeholder="Paste your HTML or React/JSX code here..."
            className="w-full rounded-md border border-gray-300 bg-white p-3 font-mono text-sm text-gray-900 shadow-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600 focus:outline-hidden aria-invalid:border-red-700"
          />
          {sourceMissing && (
            <p id="source-error" className="text-sm text-red-800">
              Paste some HTML or JSX code before starting a review.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={isBusy}
          className="cursor-pointer rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {state.status === "planning"
            ? "Planning..."
            : state.status === "reviewing"
              ? "Reviewing..."
              : "Plan review"}
        </button>
      </form>

      {state.status === "planning" && (
        <p className="text-sm text-gray-600">
          Planning the review. The model may think for a while before the plan
          appears.
        </p>
      )}

      <Alert state={state} />

      {state.status === "plan_ready" && (
        <section aria-labelledby="plan-heading" className="space-y-4">
          <h2
            id="plan-heading"
            ref={planHeadingRef}
            tabIndex={-1}
            className="text-base font-semibold text-gray-900 focus:outline-hidden"
          >
            Review plan
          </h2>
          {state.steps.length > 0 ? (
            <>
              <p className="text-sm text-gray-600">
                Remove the steps you do not need, then run the review.
              </p>
              <ol className="space-y-3">
                {state.steps.map((step) => (
                  <li
                    key={step.id}
                    className="flex items-start justify-between gap-4 rounded-md border border-gray-200 bg-white p-4"
                  >
                    <div className="space-y-1 text-sm">
                      <p className="font-semibold text-gray-900">
                        {step.criterion}
                      </p>
                      <p className="text-gray-700">{step.check}</p>
                    </div>
                    <button
                      type="button"
                      ref={(element) => {
                        if (element) {
                          removeButtonRefs.current.set(step.id, element);
                        } else {
                          removeButtonRefs.current.delete(step.id);
                        }
                      }}
                      onClick={() => handleRemove(step.id)}
                      aria-label={`Remove ${step.criterion}`}
                      className="shrink-0 cursor-pointer rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
              <button
                type="button"
                onClick={handleRun}
                className="cursor-pointer rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Run review ({state.steps.length}{" "}
                {state.steps.length === 1 ? "step" : "steps"})
              </button>
            </>
          ) : (
            <p className="text-sm text-gray-600">
              Every step was removed. Plan the review again to get new steps.
            </p>
          )}
        </section>
      )}

      <Results state={state} />
    </section>
  );
}

// True once any step has reported, even with no findings.
const hasResults = (state: ReviewState) =>
  "results" in state &&
  Object.values(state.results).some((result) => result.findings !== null);

function Alert({ state }: { state: ReviewState }) {
  if (state.status === "error") {
    return (
      <div
        role="alert"
        className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800"
      >
        <p className="font-semibold">
          {state.phase === "plan" ? "Planning failed" : "Review failed"}
        </p>
        <p className="mt-1">
          {state.message}
          {hasResults(state) ? " The review below is incomplete." : ""}
        </p>
      </div>
    );
  }

  if (state.status === "truncated") {
    return (
      <div
        role="alert"
        className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <p className="font-semibold">Incomplete response</p>
        <p className="mt-1">
          {state.phase === "plan"
            ? "The connection closed before the plan arrived."
            : hasResults(state)
              ? "The connection closed before the review finished. The review below is incomplete."
              : "The connection closed before any response arrived."}
        </p>
      </div>
    );
  }

  return null;
}

function Results({ state }: { state: ReviewState }) {
  if (
    state.status !== "reviewing" &&
    state.status !== "done" &&
    !(state.status === "error" && state.phase === "review") &&
    !(state.status === "truncated" && state.phase === "review")
  ) {
    return null;
  }
  const isIncomplete = state.status === "error" || state.status === "truncated";

  return (
    <section aria-labelledby="results-heading" className="space-y-4">
      <h2
        id="results-heading"
        className="text-base font-semibold text-gray-900"
      >
        {isIncomplete ? "Partial review result" : "Review result"}
      </h2>
      <ol className="space-y-3">
        {state.steps.map((step) => {
          const result = state.results[step.id];
          return (
            <li
              key={step.id}
              className="space-y-2 rounded-md border border-gray-200 bg-gray-50 p-4"
            >
              <h3 className="text-sm font-semibold text-gray-900">
                {step.criterion}
              </h3>
              <p className="text-xs text-gray-600">
                {STATUS_LABEL[result.status]}
              </p>
              {result.findings !== null && (
                <FindingList findings={result.findings} />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const CERTAINTY_LABEL = {
  fails: "Fails",
  needs_check: "Needs check",
} as const;

// A plain list until the visual design lands.
function FindingList({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) {
    return (
      <p className="text-sm text-gray-800">None found for this criterion.</p>
    );
  }
  return (
    <ul className="space-y-3">
      {findings.map((finding, index) => (
        <li key={index} className="space-y-1 text-sm text-gray-800">
          <p>
            <span className="font-semibold">
              {CERTAINTY_LABEL[finding.certainty]}:
            </span>{" "}
            <code className="font-mono">{finding.element}</code>
          </p>
          <p>{finding.why}</p>
          <pre className="overflow-x-auto rounded-sm bg-white p-2 font-mono text-xs whitespace-pre-wrap">
            <code>{finding.fix}</code>
          </pre>
          {finding.verify && <p>Verify: {finding.verify}</p>}
        </li>
      ))}
    </ul>
  );
}
