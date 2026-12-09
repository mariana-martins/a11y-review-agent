import { NextResponse, type NextRequest } from "next/server";
import { type AgUiEvent } from "@/features/ag-ui";
import { parseFindings, REPORT_FINDINGS_TOOL } from "@/features/findings";
import {
  PLAN_APPROVAL_INTERRUPT,
  PROPOSE_PLAN_TOOL,
  parseApprovedPlan,
  parseProposedPlan,
  type PlanStep,
} from "@/features/plan";
import {
  callModel,
  ModelStreamError,
  readModelChunks,
  type ModelCall,
  type ModelConfig,
  type ModelFailure,
} from "./model";
import { planRequest, stepRequest } from "./prompts";

// One agent, two runs on the same thread:
//
// 1. Plan run. Body: { source }. The model proposes the steps through a
//    propose_plan tool call; the run ends with an interrupt asking the person
//    to approve the plan.
// 2. Review run. Body: { source, threadId, resume: [{ interruptId, status,
//    payload: { steps } }] }, with the steps the person kept. The route walks
//    through them one by one, one model request per step, each inside
//    STEP_STARTED / STEP_FINISHED. The model reports each step's findings
//    through a report_findings tool call.
//
// Errors before the stream opens are HTTP responses with { code, message };
// errors after it opens are RUN_ERROR events.

type PlanInput = { kind: "plan"; source: string };
type ReviewInput = {
  kind: "review";
  source: string;
  threadId: string;
  steps: PlanStep[];
};

export async function POST(request: NextRequest): Promise<Response> {
  const input = await readInput(request);
  if (input instanceof Response) return input;

  const baseUrl = process.env.MODEL_BASE_URL;
  const modelName = process.env.MODEL_NAME;
  if (!baseUrl || !modelName) {
    return errorResponse({
      status: 500,
      code: "SERVER_MISCONFIGURED",
      message: "Missing MODEL_BASE_URL or MODEL_NAME in .env.local.",
    });
  }
  const config = { baseUrl, modelName };

  return input.kind === "plan"
    ? planRun(config, input)
    : reviewRun(config, input);
}

async function readInput(
  request: NextRequest,
): Promise<PlanInput | ReviewInput | Response> {
  const invalid = (message: string) =>
    errorResponse({ status: 400, code: "INVALID_REQUEST", message });
  const noSource = () =>
    invalid("Paste some HTML or JSX code before starting a review.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return noSource();
  }
  if (typeof body !== "object" || body === null) return noSource();

  const fields = body as {
    source?: unknown;
    threadId?: unknown;
    resume?: unknown;
  };
  const source = typeof fields.source === "string" ? fields.source.trim() : "";
  if (!source) return noSource();

  if (fields.resume === undefined) return { kind: "plan", source };

  // A resume must answer the plan interrupt, on the thread that asked it.
  const badPlan = () => invalid("The approved plan is missing or malformed.");
  if (typeof fields.threadId !== "string" || fields.threadId === "") {
    return badPlan();
  }
  if (!Array.isArray(fields.resume) || fields.resume.length !== 1) {
    return badPlan();
  }
  const entry = fields.resume[0] as {
    interruptId?: unknown;
    status?: unknown;
    payload?: unknown;
  };
  if (
    entry?.interruptId !== PLAN_APPROVAL_INTERRUPT ||
    entry.status !== "resolved"
  ) {
    return badPlan();
  }
  const steps = parseApprovedPlan(entry.payload);
  if (!steps) return badPlan();

  return { kind: "review", source, threadId: fields.threadId, steps };
}

async function planRun(
  config: ModelConfig,
  { source }: PlanInput,
): Promise<Response> {
  const model = await callModel(config, planRequest(source));
  if (!model.ok) return errorResponse(model.failure);

  const threadId = crypto.randomUUID();
  const runId = crypto.randomUUID();

  return eventStream(async (send) => {
    send({ type: "RUN_STARTED", threadId, runId });

    let args: unknown;
    try {
      args = await readToolArguments(model.call);
    } catch (error) {
      send(runError(error));
      return;
    }

    const steps = parseProposedPlan(args);
    if (!steps) {
      send({
        type: "RUN_ERROR",
        code: "PLAN_INVALID",
        message: "The model did not return a usable plan. Try again.",
      });
      return;
    }

    // The validated plan, with ids, goes to the page as the tool call.
    const toolCallId = sendToolCall(send, PROPOSE_PLAN_TOOL, { steps });
    send({
      type: "RUN_FINISHED",
      threadId,
      runId,
      outcome: {
        type: "interrupt",
        interrupts: [
          {
            id: PLAN_APPROVAL_INTERRUPT,
            reason: "plan_approval",
            message:
              "Review the plan, remove the steps you do not need, then run it.",
            toolCallId,
          },
        ],
      },
    });
  });
}

async function reviewRun(
  config: ModelConfig,
  { source, threadId, steps }: ReviewInput,
): Promise<Response> {
  // The first request opens before the stream, so its failures are HTTP
  // errors like in the plan run. Later steps fail with RUN_ERROR.
  const first = await callModel(config, stepRequest(source, steps[0]));
  if (!first.ok) return errorResponse(first.failure);

  const runId = crypto.randomUUID();

  return eventStream(async (send) => {
    send({ type: "RUN_STARTED", threadId, runId });

    for (const [index, step] of steps.entries()) {
      let call: ModelCall;
      if (index === 0) {
        call = first.call;
      } else {
        const next = await callModel(config, stepRequest(source, step));
        if (!next.ok) {
          send(failureEvent(next.failure));
          return;
        }
        call = next.call;
      }

      send({ type: "STEP_STARTED", stepName: step.id });
      const finishStep = () =>
        send({ type: "STEP_FINISHED", stepName: step.id });

      let args: unknown;
      try {
        args = await readToolArguments(call);
      } catch (error) {
        finishStep();
        send(runError(error));
        return;
      }

      // Like the plan: an invalid answer ends the run. Earlier steps keep
      // their findings, because they were already sent.
      const findings = parseFindings(args);
      if (!findings) {
        finishStep();
        send({
          type: "RUN_ERROR",
          code: "FINDINGS_INVALID",
          message: `The model did not return usable findings for ${step.criterion}. Try again.`,
        });
        return;
      }

      sendToolCall(send, REPORT_FINDINGS_TOOL, { findings });
      finishStep();
    }

    send({ type: "RUN_FINISHED", threadId, runId });
  });
}

// Reads a forced tool call from the model stream. The arguments may arrive
// split across chunks, after reasoning text that is ignored: they are joined,
// and parsed only once the model has finished. Returns the parsed JSON, or
// null when it is not JSON, for the caller's parser to reject. Model
// failures throw ModelStreamError.
async function readToolArguments(call: ModelCall): Promise<unknown> {
  let args = "";
  for await (const chunk of readModelChunks(call)) {
    const toolCall = chunk.choices?.[0]?.delta?.tool_calls?.[0];
    args += toolCall?.function?.arguments ?? "";
  }
  try {
    return JSON.parse(args);
  } catch {
    return null;
  }
}

// Sends validated arguments to the page as one complete tool call, START,
// ARGS, END, and returns its id.
function sendToolCall(
  send: (event: AgUiEvent) => void,
  toolCallName: string,
  args: unknown,
): string {
  const toolCallId = crypto.randomUUID();
  send({ type: "TOOL_CALL_START", toolCallId, toolCallName });
  send({ type: "TOOL_CALL_ARGS", toolCallId, delta: JSON.stringify(args) });
  send({ type: "TOOL_CALL_END", toolCallId });
  return toolCallId;
}

// An SSE response whose events are written by `run`. `run` sends the terminal
// event itself; the stream closes when it returns.
function eventStream(
  run: (send: (event: AgUiEvent) => void) => Promise<void>,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AgUiEvent) =>
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      try {
        await run(send);
      } catch {
        // A bug, not a model failure: still end the run so the page is not left waiting.
        send({
          type: "RUN_ERROR",
          code: "INTERNAL_ERROR",
          message: "Something went wrong on the server.",
        });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}

function runError(error: unknown): AgUiEvent {
  if (error instanceof ModelStreamError) {
    return { type: "RUN_ERROR", code: error.code, message: error.message };
  }
  return {
    type: "RUN_ERROR",
    code: "INTERNAL_ERROR",
    message: "Something went wrong on the server.",
  };
}

const failureEvent = ({ code, message }: ModelFailure): AgUiEvent => ({
  type: "RUN_ERROR",
  code,
  message,
});

const errorResponse = ({ status, code, message }: ModelFailure) =>
  NextResponse.json({ code, message }, { status });
