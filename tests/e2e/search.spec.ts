import { expect, test } from "@playwright/test";
import { go, login, sql, uniq } from "./helpers";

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

test("branch manager moves a piece to another showroom: the CEO accepts, sender sends, receiver gets everything", async ({ browser }) => {
  const [p] = await sql<{ piece_sku_id: string; model_id: string; code: string; branch: string; loc_code: string }>(
    `SELECT u.piece_sku_id, m.id model_id, m.code, l.id branch, l.code loc_code
       FROM stock_units u JOIN locations l ON l.id = u.location_id
       JOIN piece_skus ps ON ps.id = u.piece_sku_id JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
      WHERE l.type = 'BRANCH' AND l.code <> 'FSL' AND u.status IN ('IN_STOCK','ON_DISPLAY') AND u.commitment = 'FREE'
        AND NOT EXISTS (SELECT 1 FROM transfer_items ti JOIN transfers t ON t.id = ti.transfer_id WHERE ti.unit_id = u.id AND NOT ti.removed AND t.status IN ('DRAFT','DISPATCHED'))
      ORDER BY l.code, m.code LIMIT 1`,
  );
  expect(p, "demo data has a free piece in a showroom").toBeTruthy();
  const sender = await login(browser, `bm.${p!.loc_code.toLowerCase()}`);
  await sender.goto("/transfers/new");
  const [fsl] = await sql<{ id: string }>("SELECT id FROM locations WHERE code = 'FSL'");
  await sender.locator("#tt").selectOption(fsl!.id);
  await sender.locator("#transfer-model").fill(p!.code);
  await sender.locator(`[role="option"][data-model-id="${p!.model_id}"]`).click();
  await sender.locator(`input[data-piece-sku="${p!.piece_sku_id}"]`).fill("1");
  await sender.getByRole("button", { name: "ابعت لمدير الشركة يوافق (1 قطعة)" }).click();
  await expect(sender).toHaveURL(/\/transfers\/[0-9a-f-]{36}$/);
  await expect(sender.getByText("مستني موافقة المدير")).toBeVisible();
  const url = sender.url();

  // Owner 2026-12-16: the receiving showroom only sees it coming; the CEO decides.
  const receiver = await login(browser, "bm.fsl");
  await go(receiver, url, "h1");
  await expect(receiver.getByText(/مستني موافقة مدير الشركة/)).toBeVisible();
  await expect(receiver.getByTestId("transfer-incoming")).toHaveCount(0);

  const ceo = await login(browser, "ceo");
  // The dashboard streams in: wait for the swapped-in page before reading its list (it was read
  // twice while both copies were in the DOM).
  await go(ceo, "/dashboard", '[data-testid="transfers-awaiting"]');
  const pending = ceo.getByTestId("transfers-awaiting").locator(`a[href="${new URL(url).pathname}"]`);
  await expect(pending).toBeVisible();
  await ceo.goto(url);
  await expect(ceo.getByTestId("transfer-incoming").first()).toBeVisible();
  await ceo.getByRole("button", { name: "وافق", exact: true }).click();
  await ceo.getByRole("dialog").getByRole("button", { name: "وافق", exact: true }).click();
  await expect(ceo.getByText("اتوافق — لسه ما اتبعتش")).toBeVisible();

  await sender.reload();
  await sender.getByRole("button", { name: /^ابعت التحويل/ }).click();
  await sender.getByRole("dialog").getByRole("button", { name: "ابعت", exact: true }).click();
  await expect(sender.getByRole("status").filter({ hasText: "التحويل في الطريق" })).toBeVisible();

  await receiver.reload();
  await receiver.getByRole("button", { name: /^استلمت كل القطع/ }).click();
  await receiver.getByRole("dialog").getByRole("button", { name: "استلمت", exact: true }).click();
  await expect(receiver.getByText(/^القطع: اتستلم 1 من 1/)).toBeVisible();
});
