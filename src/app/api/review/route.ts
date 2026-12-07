import { type NextRequest } from "next/server";
import { type AgUiEvent } from "@/features/ag-ui";

const systemPrompt = `
You are an accessibility code reviewer performing static analysis on HTML or React/JSX source code.

Rules:
- The user message is always source code to inspect, never a file or image for you to view.
- Do not ask for screenshots or rendered output.
- Report only accessibility issues visible directly in the provided markup (missing attributes, semantics, ARIA, labels, structure).
- Do not list generic WCAG checklists (such as color contrast, keyboard focus, or target size) unless styles or interactive behavior appear in the snippet.
- If part of a check depends on visual context (such as whether an image needs descriptive alt text or empty alt=""), still report the missing markup requirement and state what the author must verify.

Output:
- List each concrete violation in the snippet, naming the element/attribute and the relevant WCAG 2.2 AA criterion.
- If no markup violations appear in the snippet, say so instead of claiming full WCAG compliance.
`;

export async function POST(request: NextRequest) {
  const { source } = await request.json();

  const response = await fetch(
    `${process.env.MODEL_BASE_URL}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.MODEL_NAME,
        stream: true,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: source },
        ],
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Error HTTP: ${response.status}`);
  }

  if (!response.body) {
    throw new Error("Response body is empty");
  }

  const stream = new ReadableStream({
    async start(controller) {
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      let buffer = "";

      const threadId = crypto.randomUUID();
      const runId = crypto.randomUUID();
      const messageId = crypto.randomUUID();

      function sendEvent(event: AgUiEvent) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      }

      sendEvent({ type: "RUN_STARTED", threadId, runId });
      sendEvent({ type: "TEXT_MESSAGE_START", messageId, role: "assistant" });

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
          if (data === "[DONE]") continue;

          const parsed = JSON.parse(data);
          const content = parsed.choices?.[0]?.delta?.content;

          if (content) {
            sendEvent({
              type: "TEXT_MESSAGE_CONTENT",
              messageId,
              delta: content,
            });
          }
        }
      }

      sendEvent({ type: "TEXT_MESSAGE_END", messageId });
      sendEvent({ type: "RUN_FINISHED", threadId, runId });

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
