import { expect, test, type Page } from "@playwright/test";
import { go, login, scan, sql, uniq, inDays } from "./helpers";

test.describe.configure({ mode: "serial" });

type PieceRow = { variant_id: string; model_id: string; category_id: string; piece_sku_id: string; free: number };

/** A piece type with at least `min` free in-stock units (same pool the server picks from). */
async function pieceWithFree(min: number, pieceType = "كومود") {
  const [p] = await sql<PieceRow>(
    `SELECT * FROM (
       SELECT v.id variant_id, m.id model_id, m.category_id, ps.id piece_sku_id, m.code,
              (SELECT count(*) FROM stock_units u JOIN locations l ON l.id = u.location_id
                WHERE u.piece_sku_id = ps.id AND l.is_active AND l.type IN ('WAREHOUSE','BRANCH')
                  AND u.status = 'IN_STOCK' AND u.commitment = 'FREE')::int free
         FROM piece_skus ps JOIN piece_types pt ON pt.id = ps.piece_type_id
         JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
        WHERE pt.name_ar = $1 AND ps.is_active AND v.is_active AND m.is_active) x
      ORDER BY free DESC, code LIMIT 1`,
    [pieceType],
  );
  expect(Number(p?.free ?? 0), `demo data has ${min} free ${pieceType}`).toBeGreaterThanOrEqual(min);
  return p!;
}

async function contractWithPiece(page: Page, p: PieceRow, qty: number) {
  await page.goto("/contracts/new");
  await page.locator("#cn").fill(uniq("L"));
  await page.locator("#cname").fill("عميل تجربة");
  await page.locator("#cphone").fill("01012345678");
  await page.locator("#cpromised").fill(inDays(21));
  await page.getByRole("button", { name: "التالي: القطع" }).click();
  await page.locator("#cat").selectOption(p.category_id);
  await page.locator("#model").selectOption(p.model_id);
  await page.locator("#finish").selectOption(p.variant_id);
  await page.locator("label").filter({ hasText: /^قطع$/ }).click();
  await page.locator("#piece").selectOption(p.piece_sku_id);
  await page.locator("#qty").fill(String(qty));
  await page.getByRole("button", { name: "ضيف للعقد" }).click();
  await page.getByRole("button", { name: "التالي: مراجعة" }).click();
}

test("(A) stock changes while the salesperson reviews → live note → change screen after submit", async ({ browser }) => {
  const p = await pieceWithFree(2);
  const free = Number(p.free);

  const first = await login(browser, "sales.fsl");
  await contractWithPiece(first, p, free);
  const row = first.locator("li[data-piece]").first();
  await expect(row.getByText(`موجود ${free}`)).toBeVisible();
  await expect(row.getByText("اتغيّرت دلوقتي")).toHaveCount(0);

  // Another salesperson takes one unit of the same piece and submits first.
  const second = await login(browser, "sales.nsr");
  await contractWithPiece(second, p, 1);
  await second.getByRole("button", { name: "ابعت لمدير الفرع" }).click();
  await expect(second).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);

  // The first screen updates without a reload and keeps everything typed.
  await expect(row.getByText("اتغيّرت دلوقتي")).toBeVisible({ timeout: 20_000 });
  await expect(row.getByText(`موجود ${free - 1}`)).toBeVisible();
  await expect(row.getByText("ناقص 1")).toBeVisible();

  // The race the live note can't close: stock changes in the last moment before the tap.
  // Hold back this screen's re-checks (the read-only preview calls) so it keeps the older number.
  await first.route("**/contracts/new", async (route) => {
    const req = route.request();
    if (req.method() === "POST" && !(req.postData() ?? "").includes("contractNumber")) return route.abort();
    return route.continue();
  });
  const third = await login(browser, "bm.nsr");
  await contractWithPiece(third, p, 1);
  await third.getByRole("button", { name: "سجّل العقد" }).click();
  await expect(third).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  await expect(row.getByText(`موجود ${free - 1}`)).toBeVisible();
  await first.getByRole("button", { name: "ابعت لمدير الفرع" }).click();

  const dialog = first.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: "اتبعت، بس فيه تغيير" })).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("القطعة دي اتمسكت لطلب تاني، بقت ناقصة")).toBeVisible();
  await expect(dialog.getByText("الناقص هيظهر عند مدير الفرع يطلب تصنيعه")).toBeVisible();
  // Never says who took it.
  await expect(dialog.getByText(/مدينة نصر|النصر|nsr/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "تمام" }).click();
  await expect(first).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
});

const PNG = {
  name: "scratch.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
};

test("(B) warehouse rejects a scratched piece with a photo → request goes back to the factory", async ({ browser }) => {
  const [r] = await sql<{ id: string; code: string; line_id: string }>(
    `SELECT pr.id, pr.code, l.id line_id FROM production_requests pr JOIN production_request_lines l ON l.request_id = pr.id
      WHERE pr.status = 'READY' AND pr.purpose = 'CONTRACT' AND l.qty - l.qty_received >= 2
      ORDER BY pr.created_at LIMIT 1`,
  );
  expect(r, "demo data has a READY contract request with 2 pieces left on a line").toBeTruthy();

  const wh = await login(browser, "warehouse");
  await go(wh, `/production/${r!.id}`, `#x-${r!.line_id}`);
  const rejected = wh.locator(`#x-${r!.line_id}`);
  await rejected.fill("1");
  await wh.locator(`#xr-${r!.line_id}`).selectOption({ label: "كسر أو خدش" });
  await wh.locator(`#xn-${r!.line_id}`).fill("خدش في الضلفة");
  await wh.locator(`#xp-${r!.line_id}`).setInputFiles(PNG);
  await expect(wh.getByRole("img", { name: "صورة 1" })).toBeVisible();
  await wh.getByRole("button", { name: /^استلم \d+ وارفض 1$/ }).click();
  // The page refreshes to "تحت التصنيع": the form goes away and the rejection history stays.
  await expect(wh.getByRole("heading", { name: "المرفوض (1)" })).toBeVisible({ timeout: 15_000 });
  await expect(wh.getByText("اترفض قبل كده")).toBeVisible();
  await expect(wh.getByText("خدش في الضلفة")).toBeVisible();
  const [row] = await sql<{ status: string; rework_count: number }>(`SELECT status::text, rework_count FROM production_requests WHERE id = $1`, [r!.id]);
  expect(row).toEqual({ status: "IN_PROGRESS", rework_count: 1 });

  const factory = await login(browser, "factory");
  await factory.goto("/factory/requests");
  await expect(factory.locator("a").filter({ hasText: r!.code }).getByText("اترفض قبل كده").first()).toBeVisible();
  await factory.goto(`/production/${r!.id}`);
  const photo = factory.getByRole("img", { name: /صورة 1/ });
  await expect(photo).toBeVisible();
  const src = await photo.getAttribute("src");
  expect((await factory.request.get(src!)).status()).toBe(200);
});

/** A piece type with at least `min` free units in the warehouse itself (picked first, delivered by the warehouse). */
async function pieceInWarehouse(min: number) {
  const [p] = await sql<PieceRow>(
    `SELECT * FROM (
       SELECT v.id variant_id, m.id model_id, m.category_id, ps.id piece_sku_id, m.code,
              (SELECT count(*) FROM stock_units u JOIN locations l ON l.id = u.location_id
                WHERE u.piece_sku_id = ps.id AND l.is_active AND l.type = 'WAREHOUSE'
                  AND u.status = 'IN_STOCK' AND u.commitment = 'FREE')::int free
         FROM piece_skus ps JOIN piece_types pt ON pt.id = ps.piece_type_id
         JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id
        WHERE pt.name_ar = 'كومود' AND ps.is_active AND v.is_active AND m.is_active) x
      ORDER BY free DESC, code LIMIT 1`,
  );
  expect(Number(p?.free ?? 0), `demo data has ${min} free كومود in the warehouse`).toBeGreaterThanOrEqual(min);
  return p!;
}

async function deliverAll(wh: Page, contractId: string) {
  await go(wh, `/deliver/${contractId}`, "#manual-scan");
  const mine = wh.locator("section").filter({ has: wh.locator("h2", { hasText: "قطع تسلّمها انت" }) });
  const serials = await mine.locator("li bdi").allInnerTexts();
  expect(serials.length).toBeGreaterThan(0);
  for (const s of serials) await scan(wh, s.trim());
  await expect(wh.getByText("العقد ده اتقفل")).toBeVisible({ timeout: 20_000 });
  return serials.map((s) => s.trim());
}

test("(C) delivered piece comes back damaged with a photo → manager asks for a replacement → fills it from stock → warehouse delivers again", async ({ browser }) => {
  const p = await pieceInWarehouse(2);

  // A branch manager registers a one-piece contract (approved on the spot); the warehouse delivers it.
  const bm = await login(browser, "bm.nsr");
  await contractWithPiece(bm, p, 1);
  await bm.getByRole("button", { name: "سجّل العقد" }).click();
  await expect(bm).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  const contractId = bm.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;
  const wh = await login(browser, "warehouse");
  const [serial] = await deliverAll(wh, contractId);

  // The warehouse records the return: scan, "تالفة", reason, photo.
  await go(wh, `/returns/new?contract=${contractId}`, "#manual-scan");
  await scan(wh, serial!);
  const item = wh.locator(`li[data-serial="${serial}"]`);
  await expect(item).toBeVisible();
  const [{ id: unitId }] = await sql<{ id: string }>(`SELECT id FROM stock_units WHERE serial = $1`, [serial]);
  await item.getByText("تالفة", { exact: true }).click();
  await wh.locator(`#rr-${unitId}`).selectOption({ label: "كسر في النقل أو التركيب" });
  await wh.locator(`#rp-${unitId}`).setInputFiles(PNG);
  await expect(item.getByRole("img", { name: "صورة 1" })).toBeVisible();
  await wh.getByRole("button", { name: "سجّل المرتجع (1)" }).click();
  await expect(wh).toHaveURL(/\/returns\/[0-9a-f-]{36}/, { timeout: 15_000 });
  const [unit] = await sql<{ status: string; commitment: string }>(`SELECT status::text, commitment::text FROM stock_units WHERE id = $1`, [unitId]);
  expect(unit).toEqual({ status: "DAMAGED", commitment: "FREE" });

  // The manager sees it in the inbox and asks for a replacement.
  await bm.goto("/inbox");
  await expect(bm.getByRole("heading", { name: /مرتجعات محتاجة قرار/ })).toBeVisible();
  await go(bm, `/contracts/${contractId}`, "h1");
  await expect(bm.getByText("مرتجع — مستني قرار").first()).toBeVisible();
  await bm.goto(wh.url().replace(/^https?:\/\/[^/]+/, ""));
  await bm.getByRole("button", { name: "العميل عايز بديل" }).click();
  const dialog = bm.getByRole("dialog");
  await dialog.locator("#reason").fill("العميل عايز نفس القطعة سليمة");
  await dialog.getByRole("button", { name: "بديل", exact: true }).click();
  await expect(dialog).toBeHidden();

  // The contract is open again with one short piece; fill it from the warehouse stock.
  await go(bm, `/contracts/${contractId}`, "h1");
  const short = bm.locator("li[data-short]").first();
  await expect(short.getByText(/متاح في المخزن: \d+/)).toBeVisible();
  await short.getByRole("button", { name: "سكّن من المخزون" }).click();
  await expect(bm.locator("li[data-short]")).toHaveCount(0, { timeout: 15_000 });

  // The warehouse delivers the replacement by scan → contract delivered again.
  const [replacement] = await deliverAll(wh, contractId);
  expect(replacement).not.toBe(serial);
  const [row] = await sql<{ status: string }>(`SELECT status::text FROM contracts WHERE id = $1`, [contractId]);
  expect(row!.status).toBe("DELIVERED");
  const [ret] = await sql<{ decision: string; photos: number }>(
    `SELECT r.decision::text, (SELECT count(*) FROM entity_attachments ea WHERE ea.entity_type = 'customer_return_item' AND ea.entity_id = i.id)::int photos
       FROM customer_returns r JOIN customer_return_items i ON i.return_id = r.id WHERE r.contract_id = $1`,
    [contractId],
  );
  expect(ret).toEqual({ decision: "REPLACEMENT", photos: 1 });
});
