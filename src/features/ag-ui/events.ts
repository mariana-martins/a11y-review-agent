// AG-UI events used by this app, following spec 1.0: https://docs.ag-ui.com/spec/1.0/
// Only the events and fields the app sends or reads are typed here.
// The `type` field tells the events apart, like the actions of a reducer.

export type RunStartedEvent = {
  type: "RUN_STARTED";
  threadId: string;
  runId: string;
};

// A run that stops to ask the person something. The answer comes back in the
// next run on the same thread, as a ResumeEntry with the same interruptId.
export type Interrupt = {
  // Unique within the run.
  id: string;
  // Open string: what kind of question this is.
  reason: string;
  // Human-readable prompt.
  message?: string;
  // The tool call this interrupt asks about, when there is one.
  toolCallId?: string;
};

// Absent outcome means success.
export type RunFinishedOutcome =
  | { type: "success" }
  | { type: "interrupt"; interrupts: Interrupt[] }
  | { type: "cancelled" };

export type RunFinishedEvent = {
  type: "RUN_FINISHED";
  threadId: string;
  runId: string;
  outcome?: RunFinishedOutcome;
};

export type RunErrorEvent = {
  type: "RUN_ERROR";
  // Human-readable: the text the screen shows.
  message: string;
  // Machine-readable: lets the screen pick an error state without parsing `message`.
  code?: string;
};

// A step is a label over a span of the stream, matched by name.
// Every step opened must be finished before RUN_FINISHED.
export type StepStartedEvent = {
  type: "STEP_STARTED";
  stepName: string;
};

export type StepFinishedEvent = {
  type: "STEP_FINISHED";
  stepName: string;
};

export type TextMessageStartEvent = {
  type: "TEXT_MESSAGE_START";
  messageId: string;
  role: "assistant";
};

export type TextMessageContentEvent = {
  type: "TEXT_MESSAGE_CONTENT";
  messageId: string;
  // Never empty: the spec forbids empty deltas.
  delta: string;
};

export type TextMessageEndEvent = {
  type: "TEXT_MESSAGE_END";
  messageId: string;
};

// A tool call is START, then ARGS pieces, then END. The arguments are a JSON
// string split across ARGS deltas; the client must not use them before END.
export type ToolCallStartEvent = {
  type: "TOOL_CALL_START";
  toolCallId: string;
  toolCallName: string;
};

export type ToolCallArgsEvent = {
  type: "TOOL_CALL_ARGS";
  toolCallId: string;
  delta: string;
};

export type ToolCallEndEvent = {
  type: "TOOL_CALL_END";
  toolCallId: string;
};

export type AgUiEvent =
  | RunStartedEvent
  | RunFinishedEvent
  | RunErrorEvent
  | StepStartedEvent
  | StepFinishedEvent
  | TextMessageStartEvent
  | TextMessageContentEvent
  | TextMessageEndEvent
  | ToolCallStartEvent
  | ToolCallArgsEvent
  | ToolCallEndEvent;

// The client's answer to an interrupt, sent in the next request's `resume`.
export type ResumeEntry = {
  interruptId: string;
  status: "resolved" | "cancelled";
  // Any JSON except null: the answer itself.
  payload?: unknown;
};
