import { expect, test, type Page } from "@playwright/test";
import { deliverWhole, factoryMakesReady, go, login, PDF, sql, uniq, inDays, warehouseReceives } from "./helpers";

/**
 * Follow-up 03 E2E (mobile): a contract with a living room and a bedroom, both short → two
 * requests routed to two divisions → upholstery finishes and is received → the wood manager sees
 * "العقد مستنيك" → the warehouse can't deliver → wood finishes and is received → the contract is
 * ready → full delivery in one step.
 */
test.describe.configure({ mode: "serial" });

type V = { variant_id: string; model_id: string; category_id: string };

/** An active variant of the division with no free unit of any of its pieces anywhere. */
async function shortVariant(division: "UPH" | "WOOD") {
  const [v] = await sql<V>(
    `SELECT v.id variant_id, m.id model_id, m.category_id
       FROM variants v JOIN product_models m ON m.id = v.model_id JOIN categories c ON c.id = m.category_id
       JOIN factory_divisions d ON d.id = c.division_id
      WHERE d.code = $1 AND v.is_active AND m.is_active
        AND NOT EXISTS (SELECT 1 FROM piece_skus p JOIN stock_units u ON u.piece_sku_id = p.id
                         WHERE p.variant_id = v.id AND u.commitment = 'FREE' AND u.status IN ('IN_STOCK','ON_DISPLAY'))
      ORDER BY m.code LIMIT 1`,
    [division],
  );
  expect(v, `demo data has a ${division} variant with nothing free`).toBeTruthy();
  return v!;
}

async function addSet(page: Page, v: V) {
  await page.locator("#cat").selectOption(v.category_id);
  await page.locator("#model").selectOption(v.model_id);
  await page.locator("#finish").selectOption(v.variant_id);
  await page.locator("#qty").fill("1");
  await page.getByRole("button", { name: "ضيف للعقد" }).click();
}

async function orderFromFactory(bm: Page, contractId: string, v: V, division: string) {
  await go(bm, `/production/new?contract=${contractId}&variant=${v.variant_id}`, 'input[aria-label="ملف PDF"]');
  await expect(bm.getByTestId("routed-to")).toContainText(division);
  await bm.locator('input[aria-label="ملف PDF"]').setInputFiles(PDF);
  await expect(bm.getByText(PDF.name)).toBeVisible();
  await bm.getByRole("button", { name: "إرسال للمصنع" }).click();
  await expect(bm).toHaveURL(/\/production\/[0-9a-f-]{36}/);
  const id = bm.url().match(/production\/([0-9a-f-]{36})/)![1]!;
  const [row] = await sql<{ code: string; division: string }>(
    `SELECT pr.code, d.code division FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id WHERE pr.id = $1`,
    [id],
  );
  return { id, code: row!.code, division: row!.division };
}

test("two divisions, one contract, one delivery", async ({ browser }) => {
  const living = await shortVariant("UPH");
  const bedroom = await shortVariant("WOOD");

  const bm = await login(browser, "bm.nsr");
  const cn = uniq("DIV");
  await go(bm, "/contracts/new", "#cn");
  await bm.locator("#cn").fill(cn);
  await bm.locator("#cname").fill("عميل القسمين");
  await bm.locator("#cphone").fill("01012345678");
  await bm.locator("#cpromised").fill(inDays(30));
  await bm.getByRole("button", { name: "التالي: القطع" }).click();
  await addSet(bm, living);
  await addSet(bm, bedroom);
  await bm.getByRole("button", { name: "التالي: مراجعة" }).click();
  await bm.getByRole("button", { name: "سجّل العقد" }).click();
  await expect(bm).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  const contractId = bm.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;

  const up = await orderFromFactory(bm, contractId, living, "الانتريهات والركنات");
  const wd = await orderFromFactory(bm, contractId, bedroom, "غرف النوم والسفرة والشبابي");
  expect([up.division, wd.division]).toEqual(["UPH", "WOOD"]);

  // Each division manager sees only his own request.
  const uph = await login(browser, "factory.uph");
  await uph.goto(`/production/${wd.id}`);
  await expect(uph.getByRole("button", { name: "ابدأ التصنيع" })).toHaveCount(0);
  await factoryMakesReady(uph, up.id, true);
  const wh = await login(browser, "warehouse");
  await warehouseReceives(wh, up.code);

  // The wood manager sees the contract waiting on him.
  const wood = await login(browser, "factory.wood");
  await go(wood, "/factory/shared", "main");
  const row = wood.getByTestId("shared-row").filter({ hasText: cn }).filter({ hasText: "الطرف التاني جاهز — العقد مستنيك" });
  await expect(row.first()).toBeVisible();
  await go(wood, `/production/${wd.id}`, "main");
  await expect(wood.getByTestId("contract-rest")).toContainText("جاهز في المخزن");

  // The warehouse can't deliver an incomplete contract.
  await wh.goto("/deliver");
  await expect(wh.getByRole("link").filter({ hasText: cn })).toHaveCount(0);
  await wh.goto(`/deliver/${contractId}`);
  await expect(wh.locator("#main").getByRole("alert")).toContainText("العقد لسه مش جاهز للتسليم");
  await expect(wh.locator("#manual-scan")).toHaveCount(0);

  // Wood finishes; the warehouse receives; the whole contract goes out at once.
  await factoryMakesReady(wood, wd.id, true);
  await warehouseReceives(wh, wd.code);
  await bm.goto(`/contracts/${contractId}`);
  await expect(bm.getByRole("link", { name: "سلّم للعميل" })).toHaveCount(0); // the warehouse delivers
  const serials = await deliverWhole(wh, contractId);
  expect(serials.length).toBeGreaterThanOrEqual(2);
  const [c] = await sql<{ status: string }>(`SELECT status::text FROM contracts WHERE id = $1`, [contractId]);
  expect(c!.status).toBe("DELIVERED");
});
