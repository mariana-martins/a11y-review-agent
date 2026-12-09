import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The plan-then-review flow in a real browser, with the route answered by
// canned SSE so no model is needed. axe scans each new state.

const threadId = "thread-1";
const steps = [
  {
    id: "step-1",
    criterion: "1.1.1 Non-text Content",
    check: "The img has alt.",
  },
  {
    id: "step-2",
    criterion: "4.1.2 Name, Role, Value",
    check: "The div has a role.",
  },
];

const sse = (...events: object[]) =>
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");

const planEvents = sse(
  { type: "RUN_STARTED", threadId, runId: "run-1" },
  {
    type: "TOOL_CALL_START",
    toolCallId: "tool-1",
    toolCallName: "propose_plan",
  },
  {
    type: "TOOL_CALL_ARGS",
    toolCallId: "tool-1",
    delta: JSON.stringify({ steps }),
  },
  { type: "TOOL_CALL_END", toolCallId: "tool-1" },
  {
    type: "RUN_FINISHED",
    threadId,
    runId: "run-1",
    outcome: {
      type: "interrupt",
      interrupts: [
        { id: "plan-approval", reason: "plan_approval", toolCallId: "tool-1" },
      ],
    },
  },
);

const reviewEvents = sse(
  { type: "RUN_STARTED", threadId, runId: "run-2" },
  { type: "STEP_STARTED", stepName: "step-2" },
  {
    type: "TOOL_CALL_START",
    toolCallId: "tool-2",
    toolCallName: "report_findings",
  },
  {
    type: "TOOL_CALL_ARGS",
    toolCallId: "tool-2",
    delta: JSON.stringify({
      findings: [
        {
          element: '<div onClick="go()">Go</div>',
          why: "The div has no role.",
          fix: '<button type="button" onClick="go()">Go</button>',
          certainty: "fails",
        },
        {
          element: '<img src="a.png">',
          why: "The image may need a text alternative.",
          fix: '<img src="a.png" alt="[what the image conveys]">',
          certainty: "needs_check",
          verify: "Check whether the image is decorative.",
        },
      ],
    }),
  },
  { type: "TOOL_CALL_END", toolCallId: "tool-2" },
  { type: "STEP_FINISHED", stepName: "step-2" },
  { type: "RUN_FINISHED", threadId, runId: "run-2" },
);

test("plan, remove a step, run the review, with no axe violations along the way", async ({
  page,
}) => {
  const bodies: unknown[] = [];
  await page.route("**/api/review", async (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream; charset=utf-8",
      body: "resume" in body ? reviewEvents : planEvents,
    });
  });

  await page.goto("/");
  await page.getByLabel("Source code to inspect").fill('<img src="a.png">');
  await page.getByRole("button", { name: "Plan review" }).click();

  const planHeading = page.getByRole("heading", { name: "Review plan" });
  await expect(planHeading).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page
    .getByRole("button", { name: "Remove 1.1.1 Non-text Content" })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove 4.1.2 Name, Role, Value" }),
  ).toBeFocused();

  await page.getByRole("button", { name: "Run review (1 step)" }).click();
  await expect(page.getByText("The div has no role.")).toBeVisible();
  await expect(
    page.getByText("Verify: Check whether the image is decorative."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Review result" }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  expect(bodies[1]).toMatchObject({
    threadId,
    resume: [{ interruptId: "plan-approval", payload: { steps: [steps[1]] } }],
  });
});
