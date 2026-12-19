import { expect, test } from "@playwright/test";
import { go, login, sql } from "./helpers";

/** Owner 2026-12-19 (DECISIONS 102): branch requests as one sheet, edited in place, filter on every column. */
test("factory picks a supplier in the sheet, filters by it and by delivery dates", async ({ browser }) => {
  const factory = await login(browser, "factory");
  await go(factory, "/factory", "[data-testid=\"factory-sheet\"]");
  // Next keeps the previous view hidden in the DOM: always work on the visible copy.
  const sheet = factory.getByTestId("factory-sheet").filter({ visible: true });
  const open = await sql<{ code: string }>(`SELECT pr.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id
      WHERE d.code = 'UPH' AND pr.status IN ('NEW','IN_PROGRESS') ORDER BY pr.code LIMIT 1`);
  const code = open[0]!.code;
  const row = sheet.getByTestId(`sheet-row-${code}`).filter({ visible: true });
  await row.locator(`select[aria-label="مورد ${code}"]`).selectOption("الجحر");
  await expect(factory.getByText("المورد اتحفظ")).toBeVisible();
  await expect.poll(async () => (await sql<{ supplier: string }>(`SELECT supplier FROM production_requests WHERE code = '${code}'`))[0]!.supplier).toBe("الجحر");

  // Excel-style filter: only الجحر.
  await sheet.getByRole("button", { name: "فلتر المورد" }).click();
  await factory.getByRole("checkbox", { name: "الكل" }).uncheck();
  await factory.locator("label", { hasText: "الجحر" }).getByRole("checkbox").check();
  await factory.keyboard.press("Escape");
  await expect(sheet.locator("tbody tr")).toHaveCount(1);
  await expect(row).toBeVisible();

  // Date range on delivery: a range in the past hides it, clearing brings everything back.
  await sheet.getByRole("button", { name: "فلتر ميعاد التسليم" }).click();
  await factory.getByTestId("range-delivery").getByLabel("لحد").fill("2020-01-01");
  await factory.keyboard.press("Escape");
  await expect(sheet.getByText("مفيش طلبات بالفلاتر دي")).toBeVisible();
  await sheet.getByRole("button", { name: "امسح كل الفلاتر" }).click();
  await expect(row).toBeVisible();

  // Wood: the same sheet and filters, no supplier column.
  const wood = await sql<{ code: string }>(
    `SELECT pr.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id WHERE d.code = 'WOOD' AND pr.status IN ('NEW','IN_PROGRESS') LIMIT 1`,
  );
  await go(factory, "/factory?div=WOOD", "[data-testid=\"factory-sheet\"]");
  await expect(sheet.getByRole("button", { name: "فلتر ميعاد التسليم" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "فلتر المورد" })).toHaveCount(0);
  if (wood.length) await expect(sheet.getByTestId(`sheet-row-${wood[0]!.code}`)).toBeVisible();
});

/** Owner 2026-12-19 (DECISIONS 103): one button orders upholstery from the supplier; the warehouse receives it next. */
test("upholstery: pick a supplier, press اتطلب من المورد, the warehouse finds it under that supplier", async ({ browser }) => {
  // A branch manager asks for one upholstery display set.
  const [v] = await sql<{ variant_id: string; model_id: string; code: string }>(
    `SELECT v.id variant_id, m.id model_id, m.code FROM variants v JOIN product_models m ON m.id = v.model_id
       JOIN categories c ON c.id = m.category_id WHERE c.name_ar IN ('انتريهات', 'ركنات') AND v.is_active AND m.is_active ORDER BY m.code LIMIT 1`,
  );
  const bm = await login(browser, "bm.hlw");
  await go(bm, "/production/new", 'input[aria-label="ملف PDF"]');
  await bm.locator("label").filter({ hasText: /^للعرض في الفرع$/ }).click();
  await bm.locator("#model-search").fill(v!.code);
  await bm.locator(`[role="option"][data-model-id="${v!.model_id}"]`).click();
  const draft = bm.getByTestId("draft");
  if (await draft.count()) await draft.last().locator('select[id^="finish-"]').selectOption(v!.variant_id);
  else await bm.locator("#finish").selectOption(v!.variant_id);
  await bm.locator("#sets").fill("1");
  await bm.getByRole("button", { name: "إرسال للمصنع" }).click();
  await expect(bm).toHaveURL(/\/production\/[0-9a-f-]{36}/);
  const id = bm.url().match(/production\/([0-9a-f-]{36})/)![1]!;
  const code = (await sql<{ code: string }>(`SELECT code FROM production_requests WHERE id = $1`, [id]))[0]!.code;

  const factory = await login(browser, "factory");
  await go(factory, "/factory?div=UPH", "[data-testid=\"factory-sheet\"]");
  const sheet = factory.getByTestId("factory-sheet").filter({ visible: true });
  const row = sheet.getByTestId(`sheet-row-${code}`).filter({ visible: true });
  await expect(row.getByRole("button", { name: "اختار المورد الأول" })).toBeDisabled();
  await row.locator(`select[aria-label="مورد ${code}"]`).selectOption("ايوب");
  await expect(factory.getByText("المورد اتحفظ")).toBeVisible();
  await row.getByRole("button", { name: "اتطلب من المورد" }).click();
  await expect(factory.getByText("اتسجل — الحالة بقت تحت التصنيع")).toBeVisible();
  await expect(row.getByText("تحت التصنيع")).toBeVisible();
  await expect(row.locator(`select[aria-label="حالة ${code}"]`)).toHaveCount(0);
  const db = await sql<{ status: string; ordered: string | null }>(`SELECT status, supplier_ordered_at::text AS ordered FROM production_requests WHERE id = $1`, [id]);
  expect(db[0]).toMatchObject({ status: "IN_PROGRESS" });
  expect(db[0]!.ordered).not.toBeNull();

  // DECISIONS 104: no "جاهز للاستلام" for upholstery; the warehouse sees it under its supplier.
  await go(factory, `/production/${id}`, "main");
  await expect(factory.getByRole("button", { name: "جاهز للاستلام" })).toHaveCount(0);

  const wh = await login(browser, "warehouse");
  await go(wh, "/warehouse", "#suppliers");
  await wh.locator("#suppliers a").filter({ hasText: "ايوب" }).click();
  await expect(wh).toHaveURL(/supplier=/);
  const list = wh.getByTestId("supplier-list").filter({ visible: true });
  await expect(list.locator("a").filter({ hasText: code })).toBeVisible();
  await expect(list.getByText("بيتصنع عند")).not.toHaveCount(0);
  await list.locator("a").filter({ hasText: code }).click();
  await expect(wh).toHaveURL(new RegExp(`/production/${id}`));
  await expect(wh.getByRole("heading", { name: "استلام في المخزن" })).toBeVisible();
});
