"use client";

import { useReducer, useState, type SubmitEvent } from "react";
import { type AgUiEvent } from "@/features/ag-ui";
import { initialReviewState, reviewReducer } from "./reviewReducer";

export function CodeReviewer() {
  const [source, setSource] = useState("");
  const [state, dispatch] = useReducer(reviewReducer, initialReviewState);

  const isRunning = state.status === "starting" || state.status === "streaming";

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isRunning) return;

    dispatch({ type: "SUBMIT" });

    let response: Response;
    try {
      response = await fetch("/api/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source }),
      });
    } catch {
      dispatch({
        type: "REQUEST_FAILED",
        code: "NETWORK_ERROR",
        message: "Could not reach the server. Check your connection.",
      });
      return;
    }

    if (!response.ok) {
      dispatch({
        type: "REQUEST_FAILED",
        code: "HTTP_ERROR",
        message: `Server returned HTTP ${response.status}.`,
      });
      return;
    }

    if (!response.body) {
      dispatch({
        type: "REQUEST_FAILED",
        code: "EMPTY_BODY",
        message: "Server returned an empty response body.",
      });
      return;
    }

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

          const data = trimmedLine.replace(/^data:\s*/, "");
          const agUiEvent = JSON.parse(data) as AgUiEvent;
          dispatch(agUiEvent);
        }
      }
    } catch {
      // // Network drop or malformed JSON aborts the stream and falls through to STREAM_CLOSED
    }

    dispatch({ type: "STREAM_CLOSED" });
  }

  return (
    <section className="mx-auto max-w-3xl space-y-6 p-6">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="source-code" className="text-sm font-semibold">
            Source code to inspect
          </label>
          <textarea
            id="source-code"
            name="source"
            rows={10}
            value={source}
            onChange={(event) => setSource(event.target.value)}
            placeholder="Paste your HTML or React/JSX code here..."
            className="w-full rounded-md border border-gray-300 bg-white p-3 font-mono text-sm text-gray-900 shadow-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
          />
        </div>

        <button
          type="submit"
          disabled={isRunning}
          className="cursor-pointer rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isRunning ? "Reviewing..." : "Review accessibility"}
        </button>
      </form>

      {state.status === "starting" && (
        <p className="text-sm text-gray-600">Starting analysis...</p>
      )}

      {state.status === "error" && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <p className="font-semibold">
            Review failed {state.code ? `(${state.code})` : ""}
          </p>
          <p className="mt-1">{state.message}</p>
        </div>
      )}

      {state.status === "truncated" && (
        <div
          role="alert"
          className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <p className="font-semibold">Incomplete response</p>
          <p className="mt-1">
            {state.text
              ? "The connection closed before the review finished."
              : "The server closed the connection before sending any response."}
          </p>
        </div>
      )}

      {"text" in state && state.text && (
        <div className="space-y-2 rounded-md border border-gray-200 bg-gray-50 p-4">
          <h2 className="text-base font-semibold text-gray-900">
            Review result
          </h2>
          <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-gray-800">
            {state.text}
          </pre>
        </div>
      )}
    </section>
  );
}
