import { expect, test } from "@playwright/test";
import { confirm, go, login, sql } from "./helpers";

/**
 * Owner 2026-12-19 (DECISIONS 106): the warehouse puts a piece in a bay (ب1، ح3…), moves pieces
 * between bays, notes a part missing from a piece and closes it when it arrives.
 */
test("bay on the unit page, move between bays, missing part noted and completed", async ({ browser }) => {
  const [u] = await sql<{ id: string }>(
    `SELECT u.id FROM stock_units u JOIN locations l ON l.id = u.location_id
      WHERE l.code = 'WH1' AND u.status = 'IN_STOCK' AND u.commitment = 'FREE' AND u.bin IS NULL
      ORDER BY u.created_at DESC LIMIT 1`,
  );
  expect(u).toBeTruthy();
  const page = await login(browser, "warehouse");

  await go(page, `/units/${u!.id}`, "[data-testid=unit-bin]");
  await page.locator("#ubin").selectOption("ح3");
  await page.getByRole("button", { name: "احفظ المكان" }).click();
  await expect(page.getByTestId("unit-place")).toContainText("ح3");

  await page.locator("#upart").fill("برواز");
  await page.getByTestId("unit-parts").getByRole("button", { name: "سجّل", exact: true }).click();
  await expect(page.getByTestId("unit-parts")).toContainText("ناقص: برواز");

  // The bays page: the piece is in ح3 with its missing part; move it to ب2.
  await go(page, `/warehouse/bins?bin=${encodeURIComponent("ح3")}`, "[data-testid=bin-units]");
  const row = page.getByTestId("bin-units").filter({ visible: true }).locator("li").filter({ has: page.locator(`a[href="/units/${u!.id}"]`) });
  await expect(row).toContainText("ناقص: برواز");
  await row.getByRole("checkbox").check();
  await page.getByLabel("انقلها لـ").selectOption("ب2");
  await page.getByRole("button", { name: "انقل", exact: true }).click();
  await expect(page.getByText("اتنقلت لـ ب2")).toBeVisible();
  await go(page, `/warehouse/bins?bin=${encodeURIComponent("ب2")}`, "[data-testid=bin-units]");
  await expect(page.getByTestId("bin-units").filter({ visible: true }).locator(`a[href="/units/${u!.id}"]`)).toHaveCount(1);

  // The warehouse home counts the open missing part; the parts page closes it.
  await go(page, "/warehouse/parts", "[data-testid=parts-list]");
  // Next keeps the previous page hidden in the DOM: look at the visible list only.
  const part = page.getByTestId("parts-list").filter({ visible: true }).locator("li").filter({ has: page.locator(`a[href="/units/${u!.id}"]`) });
  await expect(part).toContainText("برواز");
  await confirm(page, "اتستكمل", "اتستكمل", part);
  await expect(page.locator(`a[href="/units/${u!.id}"]`).filter({ visible: true })).toHaveCount(0);

  const moves = await sql<{ n: number }>(`SELECT count(*)::int n FROM stock_movements WHERE unit_id = $1 AND type = 'BIN_CHANGE'`, [u!.id]);
  expect(moves[0]!.n).toBe(2);
  await page.context().close();
});
