import { expect, test, type Page } from "@playwright/test";
import { confirm, go, inDays, login, sql, uniq } from "./helpers";

interface V {
  variant_id: string;
  model_id: string;
  code: string;
  pieces: { id: string; qty: number }[];
}

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

/**
 * Standard wood models with no free stock (warehouse or storerooms) and nothing ordered for the
 * warehouse, so stock can't give the set and the warehouse holds none of its pieces.
 */
async function emptyWoodVariants(n: number): Promise<V[]> {
  const rows = await sql<{ variant_id: string; model_id: string; code: string; pieces: { id: string; qty: number }[] }>(
    `SELECT v.id variant_id, m.id model_id, m.code,
            (SELECT json_agg(json_build_object('id', p.id, 'qty', p.qty_per_set) ORDER BY p.sku) FROM piece_skus p WHERE p.variant_id = v.id AND p.is_active) pieces
       FROM variants v JOIN product_models m ON m.id = v.model_id JOIN finishes f ON f.id = v.finish_id
       JOIN categories c ON c.id = m.category_id JOIN factory_divisions d ON d.id = c.division_id
      WHERE d.code = 'WOOD' AND v.is_active AND m.is_active AND f.code NOT LIKE 'C-%'
        AND (SELECT count(*) FROM piece_skus p WHERE p.variant_id = v.id AND p.is_active) >= 2
        AND NOT EXISTS (SELECT 1 FROM piece_skus p JOIN stock_units u ON u.piece_sku_id = p.id
                         WHERE p.variant_id = v.id AND u.status = 'IN_STOCK' AND u.commitment = 'FREE')
        AND NOT EXISTS (SELECT 1 FROM production_requests r WHERE r.variant_id = v.id AND r.purpose = 'STOCK' AND r.status IN ('NEW','IN_PROGRESS','READY'))
      ORDER BY m.code, v.id LIMIT $1`,
    [n],
  );
  expect(rows.length, `demo data has ${n} wood models with no free stock`).toBe(n);
  return rows;
}

/** Opening balance through the form: one line of the given model, quantities per piece. */
async function addOpening(page: Page, v: V, qty: (p: { id: string; qty: number }, i: number) => number, locationCode?: string) {
  await go(page, "/opening-balance", "#obl");
  if (locationCode) {
    const [l] = await sql<{ id: string }>(`SELECT id FROM locations WHERE code = $1`, [locationCode]);
    await page.locator("#obl").selectOption(l!.id);
  }
  const line = page.locator("fieldset").first();
  await line.locator('input[role="combobox"]').fill(v.code);
  await page.locator(`[role="option"][data-model-id="${v.model_id}"]`).click();
  await line.locator('select[id^="v"]').selectOption(v.variant_id);
  for (const [i, p] of v.pieces.entries()) await line.locator(`input[id$="${p.id}"]`).fill(String(qty(p, i)));
  await page.getByRole("button", { name: /^سجّل \d+ قطعة$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /اتسجل|اتضاف/ }).first()).toBeVisible();
}

test("another showroom's whole displayed set: offered only when stock can't give it, the CEO approves", async ({ browser }) => {
  const [v] = await emptyWoodVariants(1);
  const ain = await login(browser, "bm.ain");
  await addOpening(ain, v!, (p) => p.qty); // one whole set on display in عين شمس

  const sales = await login(browser, "sales.mad");
  const cn = uniq("BRW");
  await go(sales, "/contracts/new", "#cn");
  await sales.locator("#cn").fill(cn);
  await sales.locator("#cname").fill("عميل المعروض");
  await sales.locator("#cphone").fill("01012345678");
  await sales.locator("#cpromised").fill(inDays(7));
  await sales.getByRole("button", { name: "التالي: القطع" }).click();
  await sales.locator("#model-search").fill(v!.code);
  await sales.locator(`[role="option"][data-model-id="${v!.model_id}"]`).click();
  await sales.getByTestId("draft").last().locator('select[id^="finish-"]').selectOption(v!.variant_id);
  await sales.getByRole("button", { name: /^ضيف .*للعقد$/ }).click();
  await sales.getByRole("button", { name: "التالي: مراجعة" }).click();

  const offer = sales.getByTestId("borrow-options");
  await expect(offer).toContainText("المخزن مفيهوش الطقم ده كامل");
  await offer.getByRole("radio", { name: /عين شمس/ }).click();
  await expect(sales.getByText(/من معروض فرع عين شمس/).first()).toBeVisible();
  await shot(sales, "01-sales-review-borrow");
  await sales.getByRole("button", { name: "ابعت لمدير الفرع" }).click();
  await expect(sales).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  const contractId = sales.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;

  // Owner 2026-12-17: the CEO decides, from his dashboard; the showroom's manager is only told.
  await ain.goto("/inbox");
  await expect(ain.getByTestId("borrow-request")).toHaveCount(0);
  const ceo = await login(browser, "ceo");
  await ceo.goto("/dashboard");
  const card = ceo.getByTestId("borrow-request").filter({ hasText: cn });
  await expect(card).toContainText("عايز الطقم المعروض في فرع عين شمس");
  // The dashboard must fit the phone's width (its wide tables scroll inside their own box).
  expect(await ceo.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && window.innerWidth < 500)).toBe(true);
  await card.scrollIntoViewIfNeeded();
  if (SHOTS) await ceo.screenshot({ path: `${SHOTS}/02-ceo-dashboard.png` }); // the dashboard is long: this screen only
  await confirm(ceo, "وافق", "وافق", card);

  const [res] = await sql<{ status: string }>(`SELECT status::text FROM reservations WHERE contract_id = $1 AND source = 'DISPLAY_BORROW'`, [contractId]);
  expect(res!.status).toBe("APPROVED");
  const [t] = await sql<{ status: string; reason: string }>(
    `SELECT t.status::text, t.reason::text FROM transfers t JOIN transfer_items i ON i.transfer_id = t.id
       JOIN allocations a ON a.unit_id = i.unit_id JOIN reservations r ON r.id = a.reservation_id
      WHERE r.contract_id = $1 LIMIT 1`,
    [contractId],
  );
  expect(t).toMatchObject({ status: "DRAFT", reason: "DELIVERY" });
});

test("نواقص مخزون: a set missing a piece in the warehouse shows for its factory division; صنّع orders it once", async ({ browser }) => {
  const [, v] = await emptyWoodVariants(2);
  const wh = await login(browser, "warehouse");
  await addOpening(wh, v!, (p, i) => (i === 0 ? 0 : p.qty), "WH1"); // a set without its first piece

  const wood = await login(browser, "factory.wood");
  await go(wood, "/factory", "[data-testid=\"restock\"]");
  const row = wood.locator(`[data-restock="${v!.variant_id}"]`).first();
  await expect(row).toContainText("ناقص");
  await shot(wood, "03-factory-restock");
  await confirm(wood, "صنّع", "صنّع", row);
  await expect(row).toHaveCount(0);
  const reqs = await sql<{ n: number }>(`SELECT count(*)::int n FROM production_requests WHERE variant_id = $1 AND is_restock AND purpose = 'STOCK'`, [v!.variant_id]);
  expect(reqs[0]!.n).toBe(1);
});
