import { expect, test } from "@playwright/test";
import { confirm, go, inDays, login, sql } from "./helpers";

/** Owner 2026-12-19 (DECISIONS 102): branch requests as one sheet, edited in place, filter on every column. */
test("factory picks a supplier in the sheet, filters by it and by delivery dates", async ({ browser }) => {
  const factory = await login(browser, "factory", { desktop: true });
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

/**
 * Owner 2026-12-19 (DECISIONS 103): one button orders upholstery from the supplier.
 * Owner 2026-12-21 (DECISIONS 110): the warehouse receives it only after «المورد بعته».
 */
test("upholstery: اتطلب من المورد, then المورد بعته, then the warehouse receives it", async ({ browser }) => {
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
  const status = async () => (await sql<{ status: string; ordered: string | null }>(`SELECT status, supplier_ordered_at::text AS ordered FROM production_requests WHERE id = $1`, [id]))[0]!;

  const factory = await login(browser, "factory", { desktop: true });
  await go(factory, "/factory?div=UPH", "[data-testid=\"factory-sheet\"]");
  const sheet = factory.getByTestId("factory-sheet").filter({ visible: true });
  const row = sheet.getByTestId(`sheet-row-${code}`).filter({ visible: true });
  await expect(row.getByRole("button", { name: "اختار المورد الأول" })).toBeDisabled();
  await row.locator(`select[aria-label="مورد ${code}"]`).selectOption("ايوب");
  await expect(factory.getByText("المورد اتحفظ")).toBeVisible();
  await row.getByRole("button", { name: "اتطلب من المورد" }).click();
  await expect(factory.getByText("اتسجل — الحالة بقت تحت التصنيع")).toBeVisible();
  // The only step left in the sheet: «المورد بعته».
  const statusSelect = row.locator(`select[aria-label="حالة ${code}"]`);
  await expect(statusSelect.locator("option")).toHaveText(["عند المورد", "المورد بعته"]);
  expect(await status()).toMatchObject({ status: "IN_PROGRESS", ordered: expect.any(String) });

  // DECISIONS 110: ordered but still at the supplier, so the warehouse can't record it yet.
  const wh = await login(browser, "warehouse");
  await go(wh, "/warehouse", "#suppliers");
  await wh.locator("#suppliers a").filter({ hasText: "ايوب" }).click();
  await expect(wh).toHaveURL(/supplier=/);
  const list = wh.getByTestId("supplier-list").filter({ visible: true });
  const item = list.locator("a").filter({ hasText: code });
  await expect(item.getByText("لسه عند المورد")).toBeVisible();
  await item.click();
  await expect(wh).toHaveURL(new RegExp(`/production/${id}`));
  await expect(wh.getByTestId("waiting-supplier").filter({ visible: true })).toContainText("المورد بعته");
  await expect(wh.locator('input[id^="r-"]')).toHaveCount(0);

  // The upholstery manager says the supplier sent it (here on the request page; the sheet does the same).
  await go(factory, `/production/${id}`, "main");
  await expect(factory.getByRole("button", { name: "جاهز للاستلام" })).toHaveCount(0);
  await confirm(factory, "المورد بعته", "أيوه بعته", factory.locator("main").filter({ visible: true }));
  await expect(factory.getByText("المخزن جاله إشعار يستلمه")).toBeVisible();
  await expect.poll(async () => (await status()).status).toBe("READY");

  await go(wh, "/warehouse?supplier=" + encodeURIComponent("ايوب"), "#suppliers");
  await expect(list.locator("a").filter({ hasText: code }).getByText("المورد بعته — سجّل الاستلام")).toBeVisible();
  await list.locator("a").filter({ hasText: code }).click();
  await expect(wh).toHaveURL(new RegExp(`/production/${id}`));
  await expect(wh.getByRole("heading", { name: "استلام في المخزن" })).toBeVisible();
  await expect(wh.locator('input[id^="r-"]').first()).toBeVisible();
});

/** DECISIONS 123: on a phone each request is a card with its next step as one big button. */
test("factory on a phone: the new requests as cards, started and finished with one button each", async ({ browser }) => {
  const [r] = await sql<{ id: string; code: string }>(
    `SELECT pr.id, pr.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id
      WHERE d.code = 'WOOD' AND pr.status = 'NEW' ORDER BY pr.code DESC LIMIT 1`,
  );
  expect(r).toBeTruthy();
  const status = async () => (await sql<{ status: string }>("SELECT status::text FROM production_requests WHERE id = $1", [r!.id]))[0]!.status;
  const wood = await login(browser, "factory.wood");
  await wood.getByTestId("task-start").click();
  await expect(wood).toHaveURL(/show=new/);
  const cards = wood.getByTestId("factory-cards").filter({ visible: true });
  await expect(wood.getByTestId("factory-quick").filter({ visible: true }).getByRole("button", { name: /^جديدة/ })).toHaveAttribute("aria-pressed", "true");
  const more = cards.getByRole("button", { name: /^اعرض كمان/ });
  while (await more.count()) await more.click();
  const card = cards.getByTestId(`card-${r!.code}`);
  await card.getByRole("button", { name: "ابدأ التصنيع" }).click();
  const start = wood.getByRole("dialog");
  await start.locator("#start-exp").fill(inDays(5));
  await start.getByRole("button", { name: "ابدأ", exact: true }).click();
  await expect(card).toHaveCount(0); // no longer one of the new ones
  await expect.poll(status).toBe("IN_PROGRESS");

  await wood.getByTestId("factory-quick").filter({ visible: true }).getByRole("button", { name: /^شغّالة/ }).click();
  while (await more.count()) await more.click();
  await confirm(wood, "خلص", "أيوه خلص", card);
  await expect.poll(status).toBe("READY");
});
