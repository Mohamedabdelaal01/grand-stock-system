import { expect, test, type Page } from "@playwright/test";
import { confirm, go, login, scan, sql, uniq, pickPromised } from "./helpers";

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
    await page.locator("#obl").filter({ visible: true }).selectOption(l!.id);
  }
  const line = page.locator("fieldset").filter({ visible: true }).first();
  await line.locator('input[role="combobox"]').fill(v.code);
  await page.locator(`[role="option"][data-model-id="${v.model_id}"]`).click();
  await line.locator('select[id^="v"]').selectOption(v.variant_id);
  for (const [i, p] of v.pieces.entries()) await line.locator(`input[id$="${p.id}"]`).fill(String(qty(p, i)));
  await page.getByRole("button", { name: /^سجّل \d+ قطعة$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /اتسجل|اتضاف/ }).first()).toBeVisible();
}

test("owner's example: a piece the warehouse lacks comes from another showroom's display; the CEO approves; each place delivers its part", async ({ browser }) => {
  const [v] = await emptyWoodVariants(1);
  const first = v!.pieces[0]!;
  const wh = await login(browser, "warehouse");
  await addOpening(wh, v!, (p, i) => (i === 0 ? 0 : p.qty), "WH1"); // the warehouse lacks the first piece
  const ain = await login(browser, "bm.ain");
  await addOpening(ain, v!, (p, i) => (i === 0 ? p.qty : 0)); // عين شمس shows it

  const sales = await login(browser, "sales.mad");
  const cn = uniq("MIRA");
  await go(sales, "/contracts/new", "#cn");
  await sales.locator("#cn").fill(cn);
  await sales.locator("#cname").fill("عميل المعروض");
  await sales.locator("#cphone").fill("01012345678");
  await sales.getByRole("button", { name: "التالي: القطع" }).click();
  await sales.locator("#model-search").fill(v!.code);
  await sales.locator(`[role="option"][data-model-id="${v!.model_id}"]`).click();
  await sales.getByTestId("draft").last().locator('select[id^="finish-"]').selectOption(v!.variant_id);
  await sales.getByRole("button", { name: /^ضيف .*للعقد$/ }).click();
  await sales.getByRole("button", { name: "التالي: مراجعة" }).click();
  await pickPromised(sales, 7);
  await expect(sales.getByTestId("borrow-options")).toHaveCount(0); // عين شمس doesn't show the whole set
  await sales.getByRole("button", { name: "ابعت لمدير الفرع" }).click();
  await expect(sales).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  const contractId = sales.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;

  // The branch manager takes the missing piece from عين شمس on the contract page, then approves the rest.
  const bm = await login(browser, "bm.mad");
  await go(bm, `/contracts/${contractId}`, "[data-testid=\"borrow-piece\"]");
  const offer = bm.getByTestId("borrow-piece").first();
  await expect(offer).toContainText("عين شمس");
  await offer.scrollIntoViewIfNeeded();
  if (SHOTS) await bm.screenshot({ path: `${SHOTS}/01-bm-borrow-piece.png` });
  await confirm(bm, /عين شمس/, "امسكها", offer);
  await expect(bm.getByTestId("borrow-piece")).toHaveCount(0);
  await confirm(bm, "وافق", "وافق");

  // Only the CEO decides; the showroom's manager is only told.
  await ain.goto("/inbox");
  await expect(ain.getByTestId("borrow-request")).toHaveCount(0);
  const ceo = await login(browser, "ceo");
  await ceo.goto("/dashboard");
  const card = ceo.getByTestId("borrow-request").filter({ hasText: cn });
  await expect(card).toContainText("عايز قطع من المعروض في فرع عين شمس");
  // The dashboard must fit the phone's width (its wide tables scroll inside their own box).
  expect(await ceo.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && window.innerWidth < 500)).toBe(true);
  await card.scrollIntoViewIfNeeded();
  if (SHOTS) await ceo.screenshot({ path: `${SHOTS}/02-ceo-dashboard.png` }); // the dashboard is long: this screen only
  await confirm(ceo, "وافق", "وافق", card);
  const [res] = await sql<{ status: string }>(`SELECT status::text FROM reservations WHERE contract_id = $1 AND source = 'DISPLAY_BORROW'`, [contractId]);
  expect(res!.status).toBe("APPROVED");
  const moved = await sql<{ n: number }>(
    `SELECT count(*)::int n FROM transfer_items i JOIN allocations a ON a.unit_id = i.unit_id JOIN reservations r ON r.id = a.reservation_id WHERE r.contract_id = $1`,
    [contractId],
  );
  expect(moved[0]!.n).toBe(0); // no transfer: the customer gets it in عين شمس

  // The warehouse hands over its pieces; عين شمس hands over the borrowed one.
  await go(wh, `/deliver/${contractId}`, "#manual-scan");
  await expect(wh.getByTestId("delivery-others").filter({ visible: true })).toContainText("عين شمس");
  if (SHOTS) await wh.screenshot({ path: `${SHOTS}/03-warehouse-delivers-its-part.png` });
  const whSerials = (await wh.locator('[data-testid="deliver-units"] li bdi').filter({ visible: true }).allInnerTexts()).map((x) => x.trim());
  expect(whSerials.length).toBe(v!.pieces.slice(1).reduce((n, p) => n + p.qty, 0));
  for (const x of whSerials) await scan(wh, x);
  await wh.getByRole("button", { name: /^سلّم/ }).click();
  await expect(wh.locator("#main").getByRole("alert")).toContainText("مفيش قطع للعقد ده في المخزن", { timeout: 20_000 });

  await go(ain, `/deliver/${contractId}`, "#manual-scan");
  const ainSerials = (await ain.locator('[data-testid="deliver-units"] li bdi').filter({ visible: true }).allInnerTexts()).map((x) => x.trim());
  expect(ainSerials.length).toBe(first.qty);
  for (const x of ainSerials) await scan(ain, x);
  await ain.getByRole("button", { name: /^سلّم/ }).click();
  await expect(ain.getByText("العقد ده اتقفل")).toBeVisible({ timeout: 20_000 });
  const [c] = await sql<{ status: string }>(`SELECT status::text FROM contracts WHERE id = $1`, [contractId]);
  expect(c!.status).toBe("DELIVERED");
});

test("نواقص مخزون: a set missing a piece in the warehouse shows for its factory division; صنّع orders it once", async ({ browser }) => {
  const [, v] = await emptyWoodVariants(2);
  const wh = await login(browser, "warehouse");
  await addOpening(wh, v!, (p, i) => (i === 0 ? 0 : p.qty), "WH1"); // a set without its first piece

  const wood = await login(browser, "factory.wood");
  await go(wood, "/factory", "[data-testid=\"restock\"]");
  const panel = wood.getByTestId("stock-panel").filter({ visible: true });
  await panel.locator("summary").click(); // folded on a phone
  const row = panel.locator(`[data-restock="${v!.variant_id}"]`);
  await expect(row).toContainText("ناقص");
  await shot(wood, "03-factory-restock");
  await confirm(wood, "صنّع", "صنّع", row);
  await expect(row).toHaveCount(0);
  const reqs = await sql<{ n: number }>(`SELECT count(*)::int n FROM production_requests WHERE variant_id = $1 AND is_restock AND purpose = 'STOCK'`, [v!.variant_id]);
  expect(reqs[0]!.n).toBe(1);
});
