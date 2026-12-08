// The review plan: the steps the model proposes, the person edits, and the
// review then walks through one by one. Shared by the route and the page, so
// it stays free of server-only and client-only code.

export type PlanStep = {
  // Assigned by the route, not the model: "step-1", "step-2", ...
  id: string;
  // WCAG 2.2 success criterion, number and name: "1.1.1 Non-text Content".
  criterion: string;
  // What to check for that criterion in this snippet, one sentence.
  check: string;
};

export const PROPOSE_PLAN_TOOL = "propose_plan";
export const PLAN_APPROVAL_INTERRUPT = "plan-approval";

export const MAX_STEPS = 8;
const MAX_FIELD_LENGTH = 400;

type StepFields = { id?: unknown; criterion?: unknown; check?: unknown };

const isText = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim() !== "" &&
  value.length <= MAX_FIELD_LENGTH;

function readSteps(value: unknown): StepFields[] | null {
  if (typeof value !== "object" || value === null || !("steps" in value)) {
    return null;
  }
  const { steps } = value as { steps: unknown };
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > MAX_STEPS) {
    return null;
  }
  if (!steps.every((step) => typeof step === "object" && step !== null)) {
    return null;
  }
  return steps as StepFields[];
}

// The model's propose_plan arguments: { steps: [{ criterion, check }] }.
// Returns the steps with ids, or null when anything is missing or malformed,
// so no code downstream has to guess.
export function parseProposedPlan(value: unknown): PlanStep[] | null {
  const steps = readSteps(value);
  if (!steps) return null;
  if (!steps.every((step) => isText(step.criterion) && isText(step.check))) {
    return null;
  }
  return steps.map((step, index) => ({
    id: `step-${index + 1}`,
    criterion: (step.criterion as string).trim(),
    check: (step.check as string).trim(),
  }));
}

// The plan the person approved, sent back to the route: { steps: [{ id, criterion, check }] }.
// Ids must be present and unique, because the review reports progress by id.
export function parseApprovedPlan(value: unknown): PlanStep[] | null {
  const steps = readSteps(value);
  if (!steps) return null;
  const valid = steps.every(
    (step) => isText(step.id) && isText(step.criterion) && isText(step.check),
  );
  if (!valid) return null;
  const ids = steps.map((step) => step.id as string);
  if (new Set(ids).size !== ids.length) return null;
  return steps.map((step) => ({
    id: step.id as string,
    criterion: step.criterion as string,
    check: step.check as string,
  }));
}
