import { type AgUiEvent } from "@/features/ag-ui";

export type RequestFailedCode =
  "NETWORK_ERROR" | "HTTP_ERROR" | "EMPTY_BODY" | (string & {});

export type ReviewState =
  | { status: "idle" }
  | { status: "starting" }
  | { status: "streaming"; text: string; messageId: string | null }
  | { status: "done"; text: string }
  | { status: "truncated"; text: string }
  | { status: "error"; message: string; code?: string; text: string };

export type ReviewAction =
  | AgUiEvent
  | { type: "SUBMIT" }
  | { type: "REQUEST_FAILED"; message: string; code: RequestFailedCode }
  | { type: "STREAM_CLOSED" };

export const initialReviewState: ReviewState = { status: "idle" };

export function reviewReducer(
  state: ReviewState,
  action: ReviewAction,
): ReviewState {
  switch (state.status) {
    case "idle": {
      if (action.type === "SUBMIT") {
        return { status: "starting" };
      }
      return state;
    }

    case "starting": {
      switch (action.type) {
        case "REQUEST_FAILED":
          return {
            status: "error",
            message: action.message,
            code: action.code,
            text: "",
          };
        case "RUN_STARTED":
          return {
            status: "streaming",
            text: "",
            messageId: null,
          };
        case "RUN_ERROR":
          return {
            status: "error",
            message: action.message,
            code: action.code,
            text: "",
          };
        case "STREAM_CLOSED":
          return {
            status: "truncated",
            text: "",
          };
        default:
          return state;
      }
    }

    case "streaming": {
      switch (action.type) {
        case "TEXT_MESSAGE_START":
          return {
            ...state,
            messageId: action.messageId,
          };
        case "TEXT_MESSAGE_CONTENT":
          if (
            state.messageId === null ||
            action.messageId !== state.messageId
          ) {
            return state;
          }
          return {
            ...state,
            text: state.text + action.delta,
          };
        case "TEXT_MESSAGE_END":
          if (action.messageId !== state.messageId) {
            return state;
          }
          return {
            ...state,
            messageId: null,
          };
        case "RUN_FINISHED":
          return {
            status: "done",
            text: state.text,
          };
        case "RUN_ERROR":
          return {
            status: "error",
            message: action.message,
            code: action.code,
            text: state.text,
          };
        case "STREAM_CLOSED":
          return {
            status: "truncated",
            text: state.text,
          };
        default:
          return state;
      }
    }

    case "done": {
      switch (action.type) {
        case "SUBMIT":
          return { status: "starting" };
        case "RUN_ERROR":
          return {
            status: "error",
            message: action.message,
            code: action.code,
            text: state.text,
          };
        default:
          return state;
      }
    }

    case "truncated":
    case "error": {
      if (action.type === "SUBMIT") {
        return { status: "starting" };
      }
      return state;
    }
  }
}
