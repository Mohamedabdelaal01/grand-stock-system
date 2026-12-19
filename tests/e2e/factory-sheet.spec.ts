import { expect, test } from "@playwright/test";
import { go, login, sql } from "./helpers";

/** Owner 2026-12-19 (DECISIONS 102): branch requests as one sheet, edited in place, filter on every column. */
test("factory picks a supplier in the sheet, filters by it and by delivery dates", async ({ browser }) => {
  const factory = await login(browser, "factory");
  await go(factory, "/factory", "[data-testid=\"factory-sheet\"]");
  // Next keeps the previous view hidden in the DOM: always work on the visible copy.
  const sheet = factory.getByTestId("factory-sheet").filter({ visible: true });
  const open = await sql<{ code: string }>(`SELECT pr.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id
      WHERE d.code = 'UPH' AND pr.status IN ('NEW','IN_PROGRESS') ORDER BY pr.code LIMIT 1`);
  const code = open[0]!.code;
  const row = sheet.getByTestId(`sheet-row-${code}`).filter({ visible: true });
  await row.locator(`select[aria-label="مورد ${code}"]`).selectOption("الجحر");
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

  // Wood: the same sheet and filters, no supplier column.
  const wood = await sql<{ code: string }>(
    `SELECT pr.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id WHERE d.code = 'WOOD' AND pr.status IN ('NEW','IN_PROGRESS') LIMIT 1`,
  );
  await go(factory, "/factory?div=WOOD", "[data-testid=\"factory-sheet\"]");
  await expect(sheet.getByRole("button", { name: "فلتر ميعاد التسليم" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "فلتر المورد" })).toHaveCount(0);
  if (wood.length) await expect(sheet.getByTestId(`sheet-row-${wood[0]!.code}`)).toBeVisible();
});
