import { expect, test } from "@playwright/test";

import { SKILL_GROUPS } from "../lib/constants/skills";
import { waitForApp } from "./helpers";

/**
 * /setup — the newcomer's "set up your profile" page. Every write it makes on
 * Finish (weekly hours, the admins' bell, the tour_progress record) is mocked,
 * so the shared bot account and the real admins are never touched.
 */

test.skip(({ isMobile }) => isMobile, "one viewport is enough for a form walk");

test("set up your profile: steps in order, picks steer suggestions, Finish records it", async ({ page }) => {
  const writes: { url: string; body: string }[] = [];
  await page.route(/\/rest\/v1\/(notifications|weekly_capacity|tour_progress)/, async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.continue();
    writes.push({ url: req.url(), body: req.postData() ?? "" });
    await route.fulfill({ status: 201, body: "" });
  });

  await page.goto("/setup");
  await waitForApp(page);
  await expect(page.getByRole("heading", { name: "Set up your profile" })).toBeVisible();
  for (const s of ["Your photo and name", "What do you do?", "Your skills", "Your working week"]) {
    await expect(page.getByText(new RegExp(`Step \\d · ${s.replace("?", "\\?")}`))).toBeVisible();
  }

  // Picking Design puts design tools first in the skill suggestions.
  const design = page.getByRole("button", { name: "Design", exact: true });
  await design.click();
  await expect(design).toHaveAttribute("aria-pressed", "true");
  const first = page.getByText("Suggestions:").locator("xpath=following-sibling::button[1]");
  expect(SKILL_GROUPS.design.skills as readonly string[]).toContain((await first.innerText()).trim());

  await page.getByRole("button", { name: "Finish setup" }).click();
  await page.waitForURL("**/dashboard");
  await expect.poll(() => writes.some((w) => w.url.includes("tour_progress") && w.body.includes("profile-setup"))).toBe(true);
});
