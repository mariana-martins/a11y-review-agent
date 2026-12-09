import { describe, expect, test } from "vitest";
import { MAX_FINDINGS, parseFindings, type Finding } from "./findings";

// parseFindings reads the model's report_findings arguments. These are the
// shapes it accepts and the ones it turns into null.

const FAILS: Finding = {
  element: "<div onClick>",
  why: "Screen readers do not announce it as a button.",
  fix: '<button type="button">',
  certainty: "fails",
};

const NEEDS_CHECK: Finding = {
  element: '<img src="logo.png">',
  why: "Screen readers announce the file name or nothing.",
  fix: '<img src="logo.png" alt="Company name">',
  certainty: "needs_check",
  verify: 'If the image is decorative, use alt="".',
};

describe("parseFindings", () => {
  test("returns the findings, both certainties", () => {
    expect(parseFindings({ findings: [FAILS, NEEDS_CHECK] })).toEqual([
      FAILS,
      NEEDS_CHECK,
    ]);
  });

  test("an empty list means no issue for the criterion", () => {
    expect(parseFindings({ findings: [] })).toEqual([]);
  });

  test("trims every field", () => {
    expect(
      parseFindings({
        findings: [
          { ...NEEDS_CHECK, element: "  <img>\n", verify: " Check. " },
        ],
      }),
    ).toEqual([{ ...NEEDS_CHECK, element: "<img>", verify: "Check." }]);
  });

  test("drops verify when certainty is fails", () => {
    expect(
      parseFindings({ findings: [{ ...FAILS, verify: "Nothing to check." }] }),
    ).toEqual([FAILS]);
  });

  test("drops fields it does not know", () => {
    expect(
      parseFindings({ findings: [{ ...FAILS, severity: "high" }] }),
    ).toEqual([FAILS]);
  });

  test("accepts a fix longer than the other fields", () => {
    const fix = "<label>\n  Name\n  <input>\n</label>\n".repeat(20);
    expect(parseFindings({ findings: [{ ...FAILS, fix }] })).toEqual([
      { ...FAILS, fix: fix.trim() },
    ]);
  });

  test.each([
    ["null", null],
    ["a string", "none"],
    ["no findings field", {}],
    ["findings that are not a list", { findings: FAILS }],
    [
      `more than ${MAX_FINDINGS} findings`,
      { findings: Array(MAX_FINDINGS + 1).fill(FAILS) },
    ],
    ["a finding that is not an object", { findings: ["Missing alt."] }],
    ["an empty element", { findings: [{ ...FAILS, element: " " }] }],
    ["no why", { findings: [{ ...FAILS, why: undefined }] }],
    ["a fix that is not text", { findings: [{ ...FAILS, fix: 42 }] }],
    ["an unknown certainty", { findings: [{ ...FAILS, certainty: "maybe" }] }],
    [
      "needs_check without verify",
      { findings: [{ ...NEEDS_CHECK, verify: undefined }] },
    ],
    [
      "a why over 400 characters",
      { findings: [{ ...FAILS, why: "a".repeat(401) }] },
    ],
    [
      "one bad finding among good ones",
      { findings: [FAILS, { ...FAILS, fix: "" }] },
    ],
  ])("%s is null", (_name, value) => {
    expect(parseFindings(value)).toBeNull();
  });
});
