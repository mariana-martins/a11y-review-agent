import { describe, expect, test } from "vitest";
import {
  initialReviewState,
  reviewReducer,
  type ReviewAction,
  type ReviewState,
} from "./reviewReducer";

const threadId = "thread-1";
const runId = "run-1";
const messageId = "message-1";

const runStarted: ReviewAction = { type: "RUN_STARTED", threadId, runId };
const runFinished: ReviewAction = { type: "RUN_FINISHED", threadId, runId };
const runError: ReviewAction = {
  type: "RUN_ERROR",
  message: "The model is not loaded",
  code: "MODEL_NOT_LOADED",
};
const messageStart: ReviewAction = {
  type: "TEXT_MESSAGE_START",
  messageId,
  role: "assistant",
};
const messageEnd: ReviewAction = { type: "TEXT_MESSAGE_END", messageId };
const content = (delta: string, id = messageId): ReviewAction => ({
  type: "TEXT_MESSAGE_CONTENT",
  messageId: id,
  delta,
});
const requestFailed: ReviewAction = {
  type: "REQUEST_FAILED",
  message: "Could not reach the server",
  code: "NETWORK_ERROR",
};
const streamClosed: ReviewAction = { type: "STREAM_CLOSED" };
const submit: ReviewAction = { type: "SUBMIT" };

const run = (state: ReviewState, ...actions: ReviewAction[]) =>
  actions.reduce(reviewReducer, state);

const streaming = (
  text: string,
  openMessageId: string | null,
): ReviewState => ({
  status: "streaming",
  text,
  messageId: openMessageId,
});

describe("idle", () => {
  test("SUBMIT moves to starting", () => {
    expect(reviewReducer(initialReviewState, submit)).toEqual({
      status: "starting",
    });
  });

  test.each([runStarted, content("a"), runFinished, runError, streamClosed])(
    "ignores $type",
    (action) => {
      expect(reviewReducer(initialReviewState, action)).toBe(
        initialReviewState,
      );
    },
  );
});

describe("starting", () => {
  const starting: ReviewState = { status: "starting" };

  test("RUN_STARTED moves to streaming with empty text and no open message", () => {
    expect(reviewReducer(starting, runStarted)).toEqual(streaming("", null));
  });

  test("REQUEST_FAILED moves to error with the client code", () => {
    expect(reviewReducer(starting, requestFailed)).toEqual({
      status: "error",
      message: "Could not reach the server",
      code: "NETWORK_ERROR",
      text: "",
    });
  });

  test("RUN_ERROR before RUN_STARTED moves to error", () => {
    expect(reviewReducer(starting, runError)).toEqual({
      status: "error",
      message: "The model is not loaded",
      code: "MODEL_NOT_LOADED",
      text: "",
    });
  });

  test("STREAM_CLOSED before any event is a truncated run with no text", () => {
    expect(reviewReducer(starting, streamClosed)).toEqual({
      status: "truncated",
      text: "",
    });
  });

  test.each([submit, messageStart, content("a"), runFinished])(
    "ignores $type",
    (action) => {
      expect(reviewReducer(starting, action)).toBe(starting);
    },
  );
});

describe("streaming", () => {
  test("TEXT_MESSAGE_START opens the message", () => {
    expect(reviewReducer(streaming("", null), messageStart)).toEqual(
      streaming("", messageId),
    );
  });

  test("TEXT_MESSAGE_CONTENT appends the delta to the open message", () => {
    expect(
      run(
        streaming("", messageId),
        content("The <img> "),
        content("has no alt"),
      ),
    ).toEqual(streaming("The <img> has no alt", messageId));
  });

  test("ignores TEXT_MESSAGE_CONTENT before TEXT_MESSAGE_START", () => {
    const state = streaming("", null);
    expect(reviewReducer(state, content("a"))).toBe(state);
  });

  test("ignores TEXT_MESSAGE_CONTENT for another message", () => {
    const state = streaming("kept", messageId);
    expect(reviewReducer(state, content("a", "other-message"))).toBe(state);
  });

  test("TEXT_MESSAGE_END closes the message and keeps the text", () => {
    expect(reviewReducer(streaming("text", messageId), messageEnd)).toEqual(
      streaming("text", null),
    );
  });

  test("ignores TEXT_MESSAGE_CONTENT after TEXT_MESSAGE_END", () => {
    expect(
      run(streaming("text", messageId), messageEnd, content(" late")),
    ).toEqual(streaming("text", null));
  });

  test("ignores TEXT_MESSAGE_END for another message", () => {
    const state = streaming("text", messageId);
    expect(
      reviewReducer(state, { type: "TEXT_MESSAGE_END", messageId: "other" }),
    ).toBe(state);
  });

  test("RUN_FINISHED moves to done and keeps the text", () => {
    expect(reviewReducer(streaming("text", null), runFinished)).toEqual({
      status: "done",
      text: "text",
    });
  });

  test("RUN_ERROR moves to error and keeps the partial text", () => {
    expect(reviewReducer(streaming("partial", messageId), runError)).toEqual({
      status: "error",
      message: "The model is not loaded",
      code: "MODEL_NOT_LOADED",
      text: "partial",
    });
  });

  test("STREAM_CLOSED without a terminal event is a truncated run that keeps the text", () => {
    expect(
      reviewReducer(streaming("partial", messageId), streamClosed),
    ).toEqual({ status: "truncated", text: "partial" });
  });

  test.each([submit, runStarted, requestFailed])("ignores $type", (action) => {
    const state = streaming("text", messageId);
    expect(reviewReducer(state, action)).toBe(state);
  });
});

describe("done", () => {
  const done: ReviewState = { status: "done", text: "review" };

  test("SUBMIT starts a new run and clears the text", () => {
    expect(reviewReducer(done, submit)).toEqual({ status: "starting" });
  });

  test("RUN_ERROR after RUN_FINISHED turns the run into a failure and keeps the text", () => {
    expect(reviewReducer(done, runError)).toEqual({
      status: "error",
      message: "The model is not loaded",
      code: "MODEL_NOT_LOADED",
      text: "review",
    });
  });

  test.each([streamClosed, content("a"), runFinished, requestFailed])(
    "ignores $type",
    (action) => {
      expect(reviewReducer(done, action)).toBe(done);
    },
  );
});

describe.each<ReviewState>([
  { status: "truncated", text: "partial" },
  {
    status: "error",
    message: "The model is not loaded",
    code: "MODEL_NOT_LOADED",
    text: "partial",
  },
])("$status", (state) => {
  test("SUBMIT starts a new run and clears text and error", () => {
    expect(reviewReducer(state, submit)).toEqual({ status: "starting" });
  });

  test.each([streamClosed, runError, runFinished, content("a"), requestFailed])(
    "ignores $type",
    (action) => {
      expect(reviewReducer(state, action)).toBe(state);
    },
  );
});

test("a full run goes from idle to done with the whole text", () => {
  expect(
    run(
      initialReviewState,
      submit,
      runStarted,
      messageStart,
      content("The <img> "),
      content("has no alt attribute."),
      messageEnd,
      runFinished,
      streamClosed,
    ),
  ).toEqual({ status: "done", text: "The <img> has no alt attribute." });
});
