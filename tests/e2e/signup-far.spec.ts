import { expect, test, type Browser } from "@playwright/test";
import { addContractLine, login, sql, uniq, pickPromised } from "./helpers";

test("a new salesperson registers, waits, the branch manager approves, then he logs in", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByRole("link", { name: "سجّل حساب" }).click();
  await expect(page).toHaveURL(/\/signup/);
  const username = `new.${Date.now().toString(36)}`;
  const phone = `015${String(Date.now()).slice(-8)}`;
  const [fsl] = await sql<{ id: string }>("SELECT id FROM locations WHERE code = 'FSL'");
  await page.locator("#nameAr").fill("سيلز جديد تجربة");
  await page.locator("#phone").fill(phone);
  await page.locator("#username").fill(username);
  await page.locator("#branchId").selectOption(fsl!.id);
  await page.locator("#password").fill("Sales@2026");
  await page.locator("#confirm").fill("Sales@2026");
  await page.getByRole("button", { name: "ابعت الطلب" }).click();
  await expect(page.getByTestId("signup-done")).toContainText("فرع فيصل");

  await page.goto("/login");
  await page.locator("#login").fill(username);
  await page.locator("#password").fill("Sales@2026");
  await page.locator("button[type=submit]").click();
  await expect(page.getByText("حسابك لسه مستني موافقة مدير الفرع")).toBeVisible();

  const bm = await login(browser, "bm.fsl");
  await bm.goto("/inbox");
  const card = bm.getByTestId("pending-signups").locator("li", { hasText: "سيلز جديد تجربة" });
  await card.getByRole("button", { name: "وافق", exact: true }).click();
  await bm.getByRole("dialog").getByRole("button", { name: "وافق", exact: true }).click();
  await expect(bm.getByTestId("pending-signups").locator("li", { hasText: "سيلز جديد تجربة" })).toHaveCount(0);

  await page.locator("#login").fill(username);
  await page.locator("#password").fill("Sales@2026");
  await page.locator("button[type=submit]").click();
  await expect(page).toHaveURL(/\/stock/);
});

async function setFarDays(browser: Browser, days: number) {
  const admin = await login(browser, "demo.admin");
  await admin.goto("/admin/settings");
  await admin.locator("#farContractDays").fill(String(days));
  await admin.getByRole("button", { name: "احفظ" }).click();
  await expect(admin.getByText("الإعدادات اتحفظت")).toBeVisible();
  await admin.context().close();
}

test("a contract delivered in 20 days holds nothing; the manager sends it to the factory", async ({ browser }) => {
  await setFarDays(browser, 10);
  try {
    const [p] = await sql<{ model_id: string; variant_id: string; piece_sku_id: string }>(
      `SELECT m.id model_id, v.id variant_id, ps.id piece_sku_id
         FROM stock_units u JOIN piece_skus ps ON ps.id = u.piece_sku_id JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
         JOIN locations l ON l.id = u.location_id
        WHERE u.commitment = 'FREE' AND u.status = 'IN_STOCK' AND l.type = 'WAREHOUSE' AND v.is_active AND m.is_active
        ORDER BY m.code LIMIT 1`,
    );
    const sales = await login(browser, "sales.nsr");
    await sales.goto("/contracts/new");
    const no = uniq("FAR");
    await sales.locator("#cn").fill(no);
    await sales.locator("#cname").fill("عميل بعيد");
    await sales.locator("#cphone").fill("01012345678");
    await sales.getByRole("button", { name: "التالي: القطع" }).click();
    await addContractLine(sales, { modelId: p!.model_id, variantId: p!.variant_id, pieceSkuId: p!.piece_sku_id, qty: 1 });
    await sales.getByRole("button", { name: "التالي: مراجعة" }).click();
    await pickPromised(sales, 20);
    await expect(sales.getByTestId("far-note")).toContainText("مش هيتمسك حاجة من المخزن");
    await expect(sales.locator("li[data-piece]").first()).toContainText("هيتعمل في المصنع");
    await sales.getByRole("button", { name: "ابعت لمدير الفرع" }).click();
    await expect(sales).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
    await expect(sales.getByTestId("far-banner").filter({ visible: true })).toContainText("مستني موافقة مدير الفرع");

    const bm = await login(browser, "bm.nsr");
    await bm.goto("/inbox");
    const card = bm.getByTestId("far-contracts").locator("li", { hasText: no });
    await card.getByRole("button", { name: "وافق وابعت للمصنع" }).click();
    await bm.getByRole("dialog").getByRole("button", { name: "ابعت للمصنع", exact: true }).click();
    await expect(bm.getByTestId("far-contracts").locator("li", { hasText: no })).toHaveCount(0);
    await sales.reload();
    await expect(sales.getByTestId("far-banner").filter({ visible: true })).toContainText("اتبعت للمصنع");
    const [pr] = await sql<{ is_auto: boolean }>("SELECT pr.is_auto FROM production_requests pr JOIN contracts c ON c.id = pr.contract_id WHERE c.contract_number = $1", [no]);
    expect(pr?.is_auto).toBe(true);
  } finally {
    await setFarDays(browser, 0);
  }
});
