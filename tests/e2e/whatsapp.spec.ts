import { expect, test, type Page } from "@playwright/test";
import { confirm, go, login, sql, uniq, inDays } from "./helpers";

/**
 * Follow-up 02, Section 10 E2E: a sales contract queues a WhatsApp delivery for the branch
 * manager (template, params, button path); the approval queues deliveries for the sales person
 * and the warehouse manager. The server runs with WHATSAPP_ENABLED=true and the log driver.
 */
test.describe.configure({ mode: "serial" });

type VariantRow = { variant_id: string; model_id: string; category_id: string };
type Delivery = { template_name: string; params: string[]; button_path: string; username: string };

async function variantWithStock() {
  const [v] = await sql<VariantRow>(
    `SELECT v.id variant_id, m.id model_id, m.category_id
       FROM variants v JOIN product_models m ON m.id = v.model_id
      WHERE v.is_active AND m.is_active
        AND NOT EXISTS (
          SELECT 1 FROM piece_skus p
           WHERE p.variant_id = v.id AND p.is_active
             AND p.qty_per_set * 2 > (SELECT count(*) FROM stock_units u JOIN locations l ON l.id = u.location_id
                                       WHERE u.piece_sku_id = p.id AND l.type = 'WAREHOUSE' AND u.status = 'IN_STOCK' AND u.commitment = 'FREE'))
      ORDER BY m.code DESC LIMIT 1`,
  );
  return v!;
}

const deliveries = (event: string, contractNo: string) =>
  sql<Delivery>(
    `SELECT d.template_name, d.params, d.button_path, u.username
       FROM whatsapp_deliveries d JOIN users u ON u.id = d.user_id
      WHERE d.event_type = $1 AND d.params->>0 = $2
      ORDER BY u.username`,
    [event, contractNo],
  );

async function registerContract(page: Page, cn: string, v: VariantRow) {
  await go(page, "/contracts/new", "#cn");
  await page.locator("#cn").fill(cn);
  await page.locator("#cname").fill("عميل واتساب");
  await page.locator("#cphone").fill("01012345678");
  await page.locator("#cpromised").fill(inDays(21));
  await page.getByRole("button", { name: "التالي: القطع" }).click();
  await page.locator("#cat").selectOption(v.category_id);
  await page.locator("#model").selectOption(v.model_id);
  await page.locator("#finish").selectOption(v.variant_id);
  await page.locator("#qty").fill("1");
  await page.getByRole("button", { name: "ضيف للعقد" }).click();
  await page.getByRole("button", { name: "التالي: مراجعة" }).click();
  await page.getByRole("button", { name: "ابعت لمدير الفرع" }).click();
  await expect(page).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  return page.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;
}

test("sales contract → WhatsApp for the branch manager; approval → WhatsApp for sales and warehouse", async ({ browser }) => {
  const v = await variantWithStock();
  const sales = await login(browser, "sales.fsl");
  const cn = uniq("WA");
  const contractId = await registerContract(sales, cn, v);

  await expect.poll(async () => (await deliveries("contract.hold_pending_approval", cn)).map((d) => d.username)).toEqual(["bm.fsl"]);
  const [forBm] = await deliveries("contract.hold_pending_approval", cn);
  expect(forBm!.template_name).toBe("grand_hold_pending_approval_v1");
  expect(forBm!.params[1]).toBe("سيلز");
  expect(Number(forBm!.params[2])).toBeGreaterThan(0);
  expect(forBm!.button_path).toBe("inbox");
  expect(JSON.stringify(forBm!.params)).not.toContain("01012345678");

  const bm = await login(browser, "bm.fsl");
  await bm.goto("/inbox");
  const item = bm.locator("li").filter({ hasText: cn }).first();
  await confirm(bm, "وافق", "وافق", item);
  await expect(bm.locator("li").filter({ hasText: cn }).getByRole("button", { name: "وافق" })).toHaveCount(0);

  await expect.poll(async () => (await deliveries("contract.hold_approved", cn)).map((d) => d.username)).toEqual(["sales.fsl", "warehouse"]);
  for (const d of await deliveries("contract.hold_approved", cn)) {
    expect(d.template_name).toBe("grand_hold_approved_v1");
    expect(d.button_path).toBe(`contracts/${contractId}`);
  }
});

test("notification settings and the admin WhatsApp page open", async ({ browser }) => {
  const bm = await login(browser, "bm.fsl");
  await bm.goto("/me/notifications");
  await expect(bm.getByRole("heading", { name: "إشعارات واتساب" })).toBeVisible();
  await expect(bm.getByRole("switch", { name: "حجز مستني موافقتك" })).toHaveAttribute("aria-checked", "true");

  const admin = await login(browser, "demo.admin");
  await admin.goto("/admin/whatsapp");
  await expect(admin.getByRole("heading", { name: "القوالب" })).toBeVisible();
  await expect(admin.getByRole("button", { name: "زامن القوالب" })).toBeVisible();
  await expect(admin.getByText("أرقام مش صحيحة (1)")).toBeVisible();

  // The person who was never asked sees the first-login card.
  const fresh = await login(browser, "sales.hlw");
  await expect(fresh.getByRole("heading", { name: "تستلم إشعارات السيستم على واتساب؟" })).toBeVisible();
  await fresh.getByRole("button", { name: "لا", exact: true }).click();
  await expect(fresh.getByRole("heading", { name: "تستلم إشعارات السيستم على واتساب؟" })).toHaveCount(0);
});
