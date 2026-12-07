// AG-UI events used by this app, following spec 1.0: https://docs.ag-ui.com/spec/1.0/
// Only the events and fields the app sends or reads are typed here.
// The `type` field tells the events apart, like the actions of a reducer.

export type RunStartedEvent = {
  type: "RUN_STARTED";
  threadId: string;
  runId: string;
};

export type RunFinishedEvent = {
  type: "RUN_FINISHED";
  threadId: string;
  runId: string;
};

export type RunErrorEvent = {
  type: "RUN_ERROR";
  // Human-readable: the text the screen shows.
  message: string;
  // Machine-readable: lets the screen pick an error state without parsing `message`.
  code?: string;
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

export type AgUiEvent =
  | RunStartedEvent
  | RunFinishedEvent
  | RunErrorEvent
  | TextMessageStartEvent
  | TextMessageContentEvent
  | TextMessageEndEvent;
