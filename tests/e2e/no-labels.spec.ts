import { expect, test, type Browser, type Page } from "@playwright/test";
import { addContractLine, confirm, go, login, openFold, pickPromised, sql, uniq } from "./helpers";

/**
 * Owner 2026-12-19 (DECISIONS 105): nobody scans a QR or types a serial for now. The admin turns
 * the labels switch off; counts go by quantity, deliveries and returns pick pieces from a list,
 * and no serial shows. The other specs scan, so the switch is turned back on at the end.
 */
test.describe.configure({ mode: "serial" });

async function setLabels(browser: Browser, on: boolean) {
  const admin = await login(browser, "demo.admin");
  await admin.goto("/admin/settings");
  const box = admin.getByTestId("labels-enabled");
  if (on) await box.check();
  else await box.uncheck();
  await admin.getByRole("button", { name: "احفظ" }).click();
  await expect(admin.getByText("الإعدادات اتحفظت")).toBeVisible();
  await admin.context().close();
}

test.afterAll(async ({ browser }) => {
  await setLabels(browser, true);
});

type PieceRow = { variant_id: string; model_id: string; piece_sku_id: string; free: number };

async function pieceInWarehouse() {
  const [p] = await sql<PieceRow>(
    `SELECT v.id variant_id, m.id model_id, ps.id piece_sku_id,
            (SELECT count(*) FROM stock_units u JOIN locations l ON l.id = u.location_id
              WHERE u.piece_sku_id = ps.id AND l.type = 'WAREHOUSE' AND u.status = 'IN_STOCK' AND u.commitment = 'FREE')::int free
       FROM piece_skus ps JOIN piece_types pt ON pt.id = ps.piece_type_id
       JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
      WHERE pt.name_ar = 'كومود' AND ps.is_active AND v.is_active AND m.is_active
      ORDER BY free DESC, m.code LIMIT 1`,
  );
  expect(Number(p?.free ?? 0)).toBeGreaterThanOrEqual(2);
  return p!;
}

const noSerial = async (page: Page) => expect(page.locator("main")).not.toContainText(/U-\d{4,}/);

test("labels off: no printing page, delivery by ticking pieces, return picked from a list, no serials", async ({ browser }) => {
  await setLabels(browser, false);

  const wh = await login(browser, "warehouse");
  await wh.goto("/labels");
  await expect(wh.getByText("الملصقات والسيريال مقفولين دلوقتي")).toBeVisible();
  await wh.goto("/more");
  await expect(wh.getByRole("link", { name: /طباعة ملصقات/ })).toHaveCount(0);

  // A branch manager registers a two-piece contract; it is approved on the spot.
  const p = await pieceInWarehouse();
  const bm = await login(browser, "bm.nsr");
  await bm.goto("/contracts/new");
  await bm.locator("#cn").fill(uniq("NL"));
  await bm.locator("#cname").fill("عميل من غير ملصقات");
  await bm.locator("#cphone").fill("01012345678");
  await bm.getByRole("button", { name: "التالي: القطع" }).click();
  await addContractLine(bm, { modelId: p.model_id, variantId: p.variant_id, pieceSkuId: p.piece_sku_id, qty: 2 });
  await bm.getByRole("button", { name: "التالي: مراجعة" }).click();
  await pickPromised(bm, 21);
  await bm.getByRole("button", { name: "سجّل العقد" }).click();
  await expect(bm).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  const contractId = bm.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;

  // The warehouse delivers: no scanner, one "اتسلّمت" per piece, then "سلّم".
  await go(wh, `/deliver/${contractId}`, '[data-testid="deliver-units"]');
  await expect(wh.locator("#manual-scan")).toHaveCount(0);
  await noSerial(wh);
  const deliver = wh.getByRole("button", { name: /^سلّم/ });
  await expect(deliver).toBeDisabled();
  await wh.getByRole("button", { name: "اتسلّمت" }).first().click();
  await expect(wh.getByTestId("scan-count")).toHaveText("اتعلّم 1 من 2");
  await wh.getByRole("button", { name: "اتسلّمت" }).first().click();
  await expect(wh.getByTestId("scan-count")).toHaveText("اتعلّم 2 من 2");
  await deliver.click();
  await expect(wh.getByText("العقد ده اتقفل")).toBeVisible({ timeout: 20_000 });

  // The contract lists its pieces by name only.
  await go(wh, `/contracts/${contractId}`, "h1");
  await openFold(wh, "كل قطعة على العقد");
  await expect(wh.getByTestId("contract-units").filter({ visible: true }).locator("li")).toHaveCount(2);
  await noSerial(wh);

  // One piece comes back: picked from the pieces the customer has.
  await go(wh, `/returns/new?contract=${contractId}`, '[data-testid="return-pick"]');
  await expect(wh.locator("#manual-scan")).toHaveCount(0);
  await wh.getByTestId("return-pick").getByRole("button", { name: "راجعة" }).first().click();
  await expect(wh.getByRole("heading", { name: "القطع الراجعة (1)" })).toBeVisible();
  await wh.getByText("سليمة", { exact: true }).click();
  await wh.locator('select[id^="rr-"]').selectOption({ index: 1 });
  await wh.getByRole("button", { name: "سجّل المرتجع (1)" }).click();
  await expect(wh).toHaveURL(/\/returns\/[0-9a-f-]{36}/, { timeout: 15_000 });
  await noSerial(wh);
  const [row] = await sql<{ n: number }>(
    `SELECT count(*)::int n FROM customer_return_items i JOIN customer_returns r ON r.id = i.return_id WHERE r.contract_id = $1`,
    [contractId],
  );
  expect(row!.n).toBe(1);
});

test("labels off: the warehouse counts by quantity, the difference goes for approval", async ({ browser }) => {
  // The smallest category in the main warehouse keeps the list short.
  const [cat] = await sql<{ id: string; name: string }>(
    `SELECT c.id, c.name_ar name FROM stock_units u JOIN locations l ON l.id = u.location_id
       JOIN piece_skus ps ON ps.id = u.piece_sku_id JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
       JOIN categories c ON c.id = m.category_id
      WHERE l.code = 'WH1' AND u.status IN ('IN_STOCK','ON_DISPLAY','DAMAGED')
      GROUP BY c.id, c.name_ar HAVING count(*) >= 2 ORDER BY count(*), c.name_ar LIMIT 1`,
  );
  const wh = await login(browser, "warehouse");
  await wh.goto("/counts");
  await wh.locator("#cl").selectOption({ label: "المخزن الرئيسي" });
  await wh.locator("#cc").selectOption({ label: cat!.name });
  await wh.locator("#cw").selectOption({ label: "أنا هعدّ بنفسي" });
  await wh.getByRole("button", { name: "افتح الجلسة" }).click();
  await expect(wh).toHaveURL(/\/counts\/[0-9a-f-]{36}/);
  const sessionId = wh.url().match(/counts\/([0-9a-f-]{36})/)![1]!;
  await expect(wh.getByTestId("quantity-count")).toBeVisible();
  await expect(wh.locator("#manual-scan")).toHaveCount(0);

  // Type what is really there, one piece short.
  const have = await sql<{ piece_sku_id: string; n: number }>(
    `SELECT u.piece_sku_id, count(*)::int n FROM stock_units u JOIN locations l ON l.id = u.location_id
       JOIN piece_skus ps ON ps.id = u.piece_sku_id JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
      WHERE l.code = 'WH1' AND u.status IN ('IN_STOCK','ON_DISPLAY','DAMAGED') AND m.category_id = $1
      GROUP BY u.piece_sku_id ORDER BY count(*) DESC`,
    [cat!.id],
  );
  const total = have.reduce((s, h) => s + h.n, 0);
  for (const [i, h] of have.entries()) {
    const box = wh.locator(`#q-${h.piece_sku_id}`);
    await box.fill(String(i === 0 ? h.n - 1 : h.n));
    await box.press("Enter");
  }
  await expect(wh.getByTestId("count-total")).toHaveText(`اتعدّ ${total - 1} قطعة`);
  await confirm(wh, "خلّصت — ابعت للاعتماد", "ابعت للاعتماد");

  await expect(wh.getByRole("heading", { name: "الفروق (1)" })).toBeVisible();
  await expect(wh.getByTestId("count-quantities")).toBeVisible();
  await noSerial(wh);
  await wh.getByRole("button", { name: "اعتمد وعدّل 1 قطعة" }).click();
  await expect(wh.getByText("اتعتمد الجرد")).toBeVisible();
  const [s] = await sql<{ status: string; mode: string }>(`SELECT status::text, mode::text FROM count_sessions WHERE id = $1`, [sessionId]);
  expect(s).toEqual({ status: "APPROVED", mode: "QUANTITY" });
});
