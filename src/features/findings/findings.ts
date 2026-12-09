// The findings of one review step: what the model reports for one WCAG
// criterion through a report_findings tool call. Shared by the route, which
// validates the model's arguments, and the page, which reads them back, so it
// stays free of server-only and client-only code.

export type Certainty = "fails" | "needs_check";

export type Finding = {
  // The element or attribute at fault, as it appears in the source.
  element: string;
  // The barrier it creates for assistive technology or keyboard users.
  why: string;
  // The minimal corrected snippet.
  fix: string;
  // "fails": the markup alone shows the failure. "needs_check": it depends
  // on context the markup cannot show, which `verify` names.
  certainty: Certainty;
  // What the author must check. Present only when certainty is "needs_check".
  verify?: string;
};

export const REPORT_FINDINGS_TOOL = "report_findings";

export const MAX_FINDINGS = 10;
const MAX_TEXT_LENGTH = 400;
// A corrected snippet can span several lines of markup.
const MAX_FIX_LENGTH = 1200;

type FindingFields = {
  element?: unknown;
  why?: unknown;
  fix?: unknown;
  certainty?: unknown;
  verify?: unknown;
};

const isText = (value: unknown, maxLength = MAX_TEXT_LENGTH): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= maxLength;

function readFinding(value: unknown): Finding | null {
  if (typeof value !== "object" || value === null) return null;
  const { element, why, fix, certainty, verify } = value as FindingFields;
  if (!isText(element) || !isText(why) || !isText(fix, MAX_FIX_LENGTH)) {
    return null;
  }
  const finding = { element: element.trim(), why: why.trim(), fix: fix.trim() };
  if (certainty === "fails") return { ...finding, certainty };
  if (certainty === "needs_check" && isText(verify)) {
    return { ...finding, certainty, verify: verify.trim() };
  }
  return null;
}

// The report_findings arguments: { findings: [{ element, why, fix, certainty,
// verify? }] }. An empty list means no issue for this criterion. Returns the
// findings, or null when anything is missing or malformed, so no code
// downstream has to guess. A `verify` sent with certainty "fails" is dropped.
export function parseFindings(value: unknown): Finding[] | null {
  if (typeof value !== "object" || value === null || !("findings" in value)) {
    return null;
  }
  const { findings } = value as { findings: unknown };
  if (!Array.isArray(findings) || findings.length > MAX_FINDINGS) return null;
  const parsed = findings.map(readFinding);
  return parsed.every((finding) => finding !== null)
    ? (parsed as Finding[])
    : null;
}
