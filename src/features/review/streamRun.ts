import { type AgUiEvent } from "@/features/ag-ui";
import { type ReviewAction } from "./reviewReducer";

type ErrorBody = { code?: string; message: string };

function isErrorBody(value: unknown): value is ErrorBody {
  if (typeof value !== "object" || value === null || !("message" in value)) {
    return false;
  }
  const candidate = value as { code?: unknown; message?: unknown };
  return (
    typeof candidate.message === "string" &&
    (candidate.code === undefined || typeof candidate.code === "string")
  );
}

// Posts one run to the route and turns the response into reducer actions:
// REQUEST_FAILED when the request fails before the stream, one action per
// AG-UI event while it streams, and STREAM_CLOSED when it ends, however it
// ends. The reducer decides whether that close was normal or a cut.
// This is the loop written by hand in sessions 1 and 2, moved out of the
// component so both runs (plan and review) share it.
export async function streamRun(
  body: unknown,
  dispatch: (action: ReviewAction) => void,
): Promise<void> {
  // 1. Request (failure here -> NETWORK_ERROR)
  let response: Response;
  try {
    response = await fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    dispatch({
      type: "REQUEST_FAILED",
      code: "NETWORK_ERROR",
      message: "Could not reach the server. Check your connection.",
    });
    return;
  }

  // 2. Non-200: read the route's { code, message }, or fall back to the status.
  if (!response.ok) {
    let code = "HTTP_ERROR";
    let message = `Server returned HTTP ${response.status}.`;
    try {
      const errorBody: unknown = await response.json();
      if (isErrorBody(errorBody)) {
        message = errorBody.message;
        if (errorBody.code) code = errorBody.code;
      }
    } catch {
      // Not JSON: keep HTTP_ERROR.
    }
    dispatch({ type: "REQUEST_FAILED", code, message });
    return;
  }

  if (!response.body) {
    dispatch({
      type: "REQUEST_FAILED",
      code: "EMPTY_BODY",
      message: "The server returned an empty response.",
    });
    return;
  }

  // 3. SSE lines, buffered, one event per `data:` line.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine.startsWith("data:")) continue;
        // A malformed line throws: the run ends as truncated.
        dispatch(JSON.parse(trimmedLine.replace(/^data:\s*/, "")) as AgUiEvent);
      }
    }
  } catch {
    // Network drop or malformed line: stop reading.
    await reader.cancel().catch(() => {});
  }

  dispatch({ type: "STREAM_CLOSED" });
}
