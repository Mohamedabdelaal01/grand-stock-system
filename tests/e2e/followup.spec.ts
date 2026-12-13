import { expect, test, type Page } from "@playwright/test";
import { go, login, sql, uniq } from "./helpers";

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
