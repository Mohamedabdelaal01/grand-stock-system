import { expect, test } from "@playwright/test";
import { go, inDays, login, sql, uniq } from "./helpers";

test("stock search updates while typing and comes back when the box is emptied", async ({ browser }) => {
  const page = await login(browser, "sales.nsr");
  await page.goto("/stock");
  const count = page.getByTestId("stock-avail").locator("span");
  const all = await count.innerText();
  const [m] = await sql<{ name_ar: string }>(
    `SELECT m.name_ar FROM product_models m WHERE m.is_active
       AND EXISTS (SELECT 1 FROM variants v WHERE v.model_id = m.id AND v.is_active) ORDER BY m.code LIMIT 1`,
  );
  const box = page.getByRole("searchbox").or(page.getByLabel("بحث")).first();
  await box.pressSequentially(m!.name_ar, { delay: 20 });
  // no Enter, no button
  await expect(page).toHaveURL(/q=/);
  await expect(count).not.toHaveText(all);
  await box.fill("");
  await expect(page).not.toHaveURL(/q=/);
  await expect(count).toHaveText(all);
});

test("contract model search picks with a slow mouse click, not only Enter", async ({ browser }) => {
  const page = await login(browser, "sales.nsr");
  await go(page, "/contracts/new", "#cn");
  await page.locator("#cn").fill(uniq("S"));
  await page.locator("#cname").fill("عميل تجربة");
  await page.locator("#cphone").fill("01012345678");
  await page.locator("#cpromised").fill(inDays(21));
  await page.getByRole("button", { name: "التالي: القطع" }).click();
  const [m] = await sql<{ id: string; code: string }>(
    `SELECT m.id, m.code FROM product_models m WHERE m.is_active
       AND EXISTS (SELECT 1 FROM variants v WHERE v.model_id = m.id AND v.is_active) ORDER BY m.code LIMIT 1`,
  );
  await page.locator("#model-search").fill(m!.code);
  const option = page.locator(`[role="option"][data-model-id="${m!.id}"]`);
  const b = (await option.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.up();
  await expect(page.getByTestId("draft")).toHaveCount(1);
});
