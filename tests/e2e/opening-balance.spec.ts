import { expect, test, type Page } from "@playwright/test";
import { go, login, sql } from "./helpers";

/**
 * Owner 2026-12-19: "طقم كامل" fills a whole set's pieces; a showroom is all display (no status to
 * pick); the warehouse is sound or damaged only, and is the only place its manager can choose.
 */
type V = {
  variant_id: string;
  model_id: string;
  code: string;
  pieces: { id: string; qty: number }[];
};

async function aSet(): Promise<V> {
  const [v] = await sql<V>(
    `SELECT v.id variant_id, m.id model_id, m.code,
            (SELECT json_agg(json_build_object('id', p.id, 'qty', p.qty_per_set) ORDER BY p.sku) FROM piece_skus p WHERE p.variant_id = v.id AND p.is_active) pieces
       FROM variants v JOIN product_models m ON m.id = v.model_id JOIN finishes f ON f.id = v.finish_id
      WHERE v.is_active AND m.is_active AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER'
        AND (SELECT count(*) FROM piece_skus p WHERE p.variant_id = v.id AND p.is_active) >= 2
      ORDER BY (SELECT max(p.qty_per_set) FROM piece_skus p WHERE p.variant_id = v.id AND p.is_active) DESC, m.code
      LIMIT 1`,
  );
  expect(v, "demo data has a model with a set of several pieces").toBeTruthy();
  return v!;
}

async function pickModel(page: Page, v: V) {
  const line = page.locator("fieldset").first();
  await line.locator('input[role="combobox"]').fill(v.code);
  await page.locator(`[role="option"][data-model-id="${v.model_id}"]`).click();
  await line.locator('select[id^="v"]').selectOption(v.variant_id);
  return line;
}

const count = async (variantId: string, place: string, status: string) =>
  (
    await sql<{ n: number }>(
      `SELECT count(*)::int n FROM stock_units u JOIN piece_skus p ON p.id = u.piece_sku_id JOIN locations l ON l.id = u.location_id
        WHERE p.variant_id = $1 AND l.code = $2 AND u.status::text = $3`,
      [variantId, place, status],
    )
  )[0]!.n;

test("warehouse: only the warehouse, sound or damaged; طقم كامل fills the pieces of two sets", async ({ browser }) => {
  const v = await aSet();
  const perSet = v.pieces.reduce((s, p) => s + p.qty, 0);
  const before = await count(v.variant_id, "WH1", "IN_STOCK");

  const wh = await login(browser, "warehouse");
  await go(wh, "/opening-balance", "#obl");
  await expect(wh.locator("#obl option")).toHaveCount(1);
  const line = await pickModel(wh, v);
  await expect(line.locator('select[id^="s"] option')).toHaveText(["سليمة", "تالفة"]);

  await line.getByTestId("opening-add-set").click();
  await line.getByTestId("opening-add-set").click();
  await expect(line.getByTestId("opening-sets")).toHaveText("= طقمين كاملين");
  for (const p of v.pieces) await expect(line.locator(`input[id$="${p.id}"]`)).toHaveValue(String(p.qty * 2));
  await line.getByRole("button", { name: "شيل طقم" }).click();
  await expect(line.getByTestId("opening-sets")).toHaveText("= طقم كامل");
  await line.getByTestId("opening-add-set").click();

  await wh.getByRole("button", { name: `سجّل ${perSet * 2} قطعة` }).click();
  await expect(wh.getByRole("status").filter({ hasText: /اتضاف/ }).first()).toBeVisible();
  expect(await count(v.variant_id, "WH1", "IN_STOCK")).toBe(before + perSet * 2);
});

test("showroom: no stock or display to choose, everything goes on display", async ({ browser }) => {
  const v = await aSet();
  const perSet = v.pieces.reduce((s, p) => s + p.qty, 0);
  const before = await count(v.variant_id, "NSR", "ON_DISPLAY");

  const bm = await login(browser, "bm.nsr");
  await go(bm, "/opening-balance", "#obl");
  const line = await pickModel(bm, v);
  await expect(line.locator('select[id^="s"]')).toHaveCount(0);
  await expect(line.getByTestId("all-display")).toBeVisible();
  await line.getByTestId("opening-add-set").click();
  await bm.getByRole("button", { name: `سجّل ${perSet} قطعة` }).click();
  await expect(bm.getByRole("status").filter({ hasText: /اتضاف/ }).first()).toBeVisible();
  expect(await count(v.variant_id, "NSR", "ON_DISPLAY")).toBe(before + perSet);
  expect(await count(v.variant_id, "NSR", "IN_STOCK")).toBe(0);
});
