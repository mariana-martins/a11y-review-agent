import { type NextRequest } from "next/server";

const systemPrompt = `
You are an accessibility code reviewer performing static analysis on HTML or React/JSX source code.

Rules:
- The user message is always source code to inspect, never a file or image for you to view.
- Do not ask for screenshots or rendered output.
- Report only accessibility issues visible directly in the provided markup (missing attributes, semantics, ARIA, labels, structure).
- Do not list generic WCAG checklists (such as color contrast, keyboard focus, or target size) unless styles or interactive behavior appear in the snippet.
- If part of a check depends on visual context (such as whether an image needs descriptive alt text or empty alt=""), still report the missing markup requirement and state what the author must verify.

Output:
- List each concrete violation in the snippet, naming the element/attribute and the relevant WCAG 2.2 AAA criterion.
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
  const result = await response.json();
  const review = result.choices[0].message.content;
  return Response.json({ sourceResult: review });
}
