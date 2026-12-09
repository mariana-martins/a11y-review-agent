import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("home page has no automatically detectable accessibility violations", async ({
  page,
}) => {
  await page.goto("/");
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test("an empty submit sends nothing and marks the field, with no axe violations", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/review", async (route) => {
    requests += 1;
    await route.abort();
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Plan review" }).click();

  const field = page.getByLabel("Source code to inspect");
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(
    "Paste some HTML or JSX code before starting a review.",
  );
  expect(requests).toBe(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
