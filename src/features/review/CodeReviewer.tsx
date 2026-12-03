"use client";

import { useState, type SubmitEvent } from "react";

export function CodeReviewer() {
  const [source, setSource] = useState("");
  const [review, setReview] = useState("");

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setReview("");

    const response = await fetch("/api/review", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ source }),
    });

    if (!response.body) return;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const piece = decoder.decode(value, { stream: true });
      setReview((prev) => prev + piece);
    }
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
          className="cursor-pointer rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          Review accessibility
        </button>
      </form>

      {review && (
        <div className="space-y-2 rounded-md border border-gray-200 bg-gray-50 p-4">
          <h2 className="text-base font-semibold text-gray-900">
            Review result
          </h2>
          <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-gray-800">
            {review}
          </pre>
        </div>
      )}
    </section>
  );
}
