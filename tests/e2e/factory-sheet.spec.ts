import { expect, test } from "@playwright/test";
import { go, login, sql } from "./helpers";

/** Owner 2026-12-19 (DECISIONS 102): branch requests as one sheet, edited in place, filter on every column. */
test("factory picks a supplier in the sheet, filters by it and by delivery dates", async ({ browser }) => {
  const factory = await login(browser, "factory");
  await go(factory, "/factory", "[data-testid=\"factory-sheet\"]");
  const sheet = factory.getByTestId("factory-sheet");
  const open = await sql<{ code: string }>(`SELECT code FROM production_requests WHERE status IN ('NEW','IN_PROGRESS') ORDER BY code LIMIT 1`);
  const code = open[0]!.code;
  const row = sheet.getByTestId(`sheet-row-${code}`);
  await row.getByLabel(`مورد ${code}`).selectOption("الجحر");
  await expect(factory.getByText("المورد اتحفظ")).toBeVisible();
  await expect.poll(async () => (await sql<{ supplier: string }>(`SELECT supplier FROM production_requests WHERE code = '${code}'`))[0]!.supplier).toBe("الجحر");

  // Excel-style filter: only الجحر.
  await sheet.getByRole("button", { name: "فلتر المورد" }).click();
  await factory.getByRole("checkbox", { name: "الكل" }).uncheck();
  await factory.locator("label", { hasText: "الجحر" }).getByRole("checkbox").check();
  await factory.keyboard.press("Escape");
  await expect(sheet.locator("tbody tr")).toHaveCount(1);
  await expect(row).toBeVisible();

  // Date range on delivery: a range in the past hides it, clearing brings everything back.
  await sheet.getByRole("button", { name: "فلتر ميعاد التسليم" }).click();
  await factory.getByTestId("range-delivery").getByLabel("لحد").fill("2020-01-01");
  await factory.keyboard.press("Escape");
  await expect(sheet.getByText("مفيش طلبات بالفلاتر دي")).toBeVisible();
  await sheet.getByRole("button", { name: "امسح كل الفلاتر" }).click();
  await expect(row).toBeVisible();
});
