import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("reports open in the app, switch between sets and single pieces, and download the same view", async ({ browser }) => {
  const page = await login(browser, "ceo");
  await page.goto("/reports");
  await page.getByTestId("open-report-stock").click();
  await expect(page.getByTestId("report-stock")).toBeVisible();
  await expect(page.getByTestId("report-tiles")).toContainText("كل القطع");
  await expect(page.getByTestId("report-card").first()).toBeVisible();

  await page.getByTestId("report-views").getByRole("link", { name: "قطع منفردة" }).click();
  await expect(page).toHaveURL(/view=pieces/);
  await expect(page.getByTestId("report-excel")).toHaveAttribute("href", /\/api\/reports\/stock\?.*view=pieces/);

  // A tile narrows the list and the Excel link follows it.
  await page.getByTestId("report-tiles").getByRole("link", { name: /قطع متاحة/ }).click();
  await expect(page).toHaveURL(/show=free/);
  await expect(page.getByTestId("report-applied")).toContainText("متاح");
  const href = await page.getByTestId("report-excel").getAttribute("href");
  expect(href).toMatch(/show=free/);
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("spreadsheetml");

  await page.goto("/reports/contracts?view=branches");
  await expect(page.getByTestId("report-contracts")).toBeVisible();
  await expect(page.getByTestId("report-views").getByRole("link", { name: "بالفرع" })).toHaveAttribute("aria-current", "page");
});

test("a branch manager gets only his reports; the factory can't open the stock report", async ({ browser }) => {
  const bm = await login(browser, "bm.nsr");
  await bm.goto("/reports");
  await expect(bm.getByTestId("open-report-transfers")).toHaveCount(0);
  await bm.goto("/reports/stock");
  await expect(bm.getByTestId("report-stock")).toBeVisible();
  const factory = await login(browser, "factory");
  await factory.goto("/reports/stock");
  await expect(factory.getByTestId("report-stock")).toHaveCount(0);
  await factory.goto("/reports/production");
  await expect(factory.locator("#main").getByTestId("report-production")).toBeVisible();
});
