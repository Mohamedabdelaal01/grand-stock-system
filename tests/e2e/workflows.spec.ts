import { expect, test, type Page } from "@playwright/test";
import { confirm, go, login, PDF, scan, sql, uniq, inDays } from "./helpers";

test.describe.configure({ mode: "serial" });

type VariantRow = { variant_id: string; model_id: string; category_id: string; model: string; finish: string };

/** Variants whose every piece has at least `sets` free sets in the warehouse. */
async function warehouseVariants(sets: number) {
  return sql<VariantRow>(
    `SELECT v.id variant_id, m.id model_id, m.category_id, m.name_ar model, f.name_ar finish
       FROM variants v JOIN product_models m ON m.id = v.model_id JOIN finishes f ON f.id = v.finish_id
      WHERE v.is_active AND m.is_active
        AND NOT EXISTS (
          SELECT 1 FROM piece_skus p
           WHERE p.variant_id = v.id AND p.is_active
             AND p.qty_per_set * $1 > (SELECT count(*) FROM stock_units u JOIN locations l ON l.id = u.location_id
                                        WHERE u.piece_sku_id = p.id AND l.type = 'WAREHOUSE' AND u.status = 'IN_STOCK' AND u.commitment = 'FREE'))
      ORDER BY m.code, f.code`,
    [sets],
  );
}

async function pickVariant(page: Page, v: VariantRow) {
  await page.locator("#cat").selectOption(v.category_id);
  await page.locator("#model").selectOption(v.model_id);
  await page.locator("#finish").selectOption(v.variant_id);
}

async function startContract(page: Page, cn: string) {
  await go(page, "/contracts/new", "#cn");
  await page.locator("#cn").fill(cn);
  await page.locator("#cname").fill("عميل تجربة");
  await page.locator("#cphone").fill("01012345678");
  await page.locator("#cpromised").fill(inDays(21));
  await page.getByRole("button", { name: "التالي: القطع" }).click();
}

async function finishContract(page: Page, submitLabel: string) {
  await page.getByRole("button", { name: "التالي: مراجعة" }).click();
  await page.getByRole("button", { name: submitLabel }).click();
  await expect(page).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  return page.url().match(/contracts\/([0-9a-f-]{36})/)![1]!;
}

/** Factory opens the attached PDF (if any) and moves the request to READY. */
async function factoryMakesReady(page: Page, requestId: string, expectPdf: boolean) {
  await page.goto(`/production/${requestId}`);
  if (expectPdf) {
    const href = await page.getByRole("link", { name: "افتح", exact: true }).getAttribute("href");
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
    expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  }
  await page.getByRole("button", { name: "ابدأ التصنيع" }).click();
  const start = page.getByRole("dialog");
  await start.locator("#start-exp").fill(inDays(7));
  await start.getByRole("button", { name: "ابدأ", exact: true }).click();
  await expect(start).toBeHidden();
  await confirm(page, "جاهز للاستلام", "جاهز");
  await expect(page.getByRole("button", { name: "جاهز للاستلام" })).toHaveCount(0);
}

/** Warehouse opens the ready request from its home screen and receives everything left. */
async function warehouseReceives(page: Page, requestCode: string) {
  await go(page, "/warehouse", "#ready");
  await page.locator("#ready a").filter({ hasText: requestCode }).first().click();
  await expect(page).toHaveURL(/\/production\//);
  const inputs = page.locator('input[id^="r-"]');
  await expect(inputs.first()).toBeVisible();
  const n = await inputs.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const input = inputs.nth(i);
    const id = await input.getAttribute("id");
    const label = await page.locator(`label[for="${id}"]`).innerText();
    const left = Number(label.match(/باقي\s*(\d+)/)![1]);
    await input.fill(String(left));
  }
  await page.getByRole("button", { name: /^استلم \d+ قطعة$/ }).click();
  // the receipt stays printable after the page refreshes to RECEIVED
  await expect(page.getByRole("heading", { name: /^القطع اللي اتستلمت/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "اطبع الملصقات" }).first()).toBeVisible();
}

test("(a) sales registers a contract → warehouse sees the hold live → branch manager approves → warehouse delivers by serial", async ({ browser }) => {
  const [v] = await warehouseVariants(2);
  expect(v, "demo data has a variant with 2 free sets in the warehouse").toBeTruthy();

  // Warehouse watches the stock card; it must update without a reload (SSE).
  const wh = await login(browser, "warehouse");
  await wh.goto(`/stock?q=${encodeURIComponent(v!.model)}`);
  const card = wh.locator("article").filter({ has: wh.locator("h2", { hasText: v!.finish }) }).filter({ hasText: v!.model }).first();
  const setsText = async () => Number((await card.locator("p.mt-1").innerText()).match(/المخزن الرئيسي:\s*(\d+)/)?.[1] ?? 0);
  const before = await setsText();
  expect(before).toBeGreaterThanOrEqual(2);

  const sales = await login(browser, "sales.nsr");
  const cn = uniq("A");
  await startContract(sales, cn);
  await pickVariant(sales, v!);
  await sales.locator("#qty").fill("1");
  await sales.getByRole("button", { name: "ضيف للعقد" }).click();
  const contractId = await finishContract(sales, "ابعت لمدير الفرع");

  await expect.poll(setsText, { timeout: 20_000 }).toBe(before - 1);
  await card.getByRole("button").first().click();
  await expect(card.getByText(/ممسوك مؤقتاً/).first()).toBeVisible();

  // Branch manager approves from the inbox.
  const bm = await login(browser, "bm.nsr");
  await bm.goto("/inbox");
  const item = bm.locator("li").filter({ hasText: cn }).first();
  await confirm(bm, "وافق", "وافق", item);
  await expect(bm.locator("li").filter({ hasText: cn }).getByRole("button", { name: "وافق" })).toHaveCount(0);

  // Warehouse delivers by typing serials (camera fallback).
  await wh.goto("/deliver");
  await wh.getByRole("link").filter({ hasText: cn }).first().click();
  await expect(wh).toHaveURL(new RegExp(`/deliver/${contractId}`));
  const mine = wh.locator("section").filter({ has: wh.locator("h2", { hasText: "قطع تسلّمها انت" }) });
  const serials = await mine.locator("li bdi").allInnerTexts();
  expect(serials.length).toBeGreaterThan(0);
  for (const s of serials) await scan(wh, s.trim());
  await expect(wh.getByText("العقد ده اتقفل")).toBeVisible({ timeout: 20_000 });

  await sales.goto(`/contracts/${contractId}`);
  await expect(sales.getByText("اتسلّم").first()).toBeVisible();
  const [row] = await sql<{ status: string }>(`SELECT status::text FROM contracts WHERE id = $1`, [contractId]);
  expect(row!.status).toBe("DELIVERED");
});

test("(b) missing nightstands → manager orders from the factory with a PDF → factory makes it → warehouse receives → contract is ready", async ({ browser }) => {
  const [p] = await sql<VariantRow & { piece_sku_id: string; free: string }>(
    `SELECT v.id variant_id, m.id model_id, m.category_id, m.name_ar model, f.name_ar finish, ps.id piece_sku_id,
            (SELECT count(*) FROM stock_units u JOIN locations l ON l.id = u.location_id
              WHERE u.piece_sku_id = ps.id AND l.type IN ('WAREHOUSE','BRANCH') AND u.status = 'IN_STOCK' AND u.commitment = 'FREE')::text free
       FROM piece_skus ps JOIN piece_types pt ON pt.id = ps.piece_type_id
       JOIN variants v ON v.id = ps.variant_id JOIN product_models m ON m.id = v.model_id JOIN finishes f ON f.id = v.finish_id
      WHERE pt.name_ar = 'كومود' AND ps.is_active AND v.is_active AND m.is_active
      ORDER BY 7::int ASC, m.code LIMIT 1`,
  );
  expect(p).toBeTruthy();
  const qty = Number(p!.free) + 2; // whatever is free gets held, two are short

  const bm = await login(browser, "bm.fsl");
  const cn = uniq("B");
  await startContract(bm, cn);
  await pickVariant(bm, p!);
  await bm.locator("label").filter({ hasText: /^قطع$/ }).click();
  await bm.locator("#piece").selectOption(p!.piece_sku_id);
  await bm.locator("#qty").fill(String(qty));
  await bm.getByRole("button", { name: "ضيف للعقد" }).click();
  const contractId = await finishContract(bm, "سجّل العقد");
  await expect(bm.getByText("جاهز للتسليم")).toHaveCount(0);

  await go(bm, "/production/new", 'input[aria-label="ملف PDF"]');
  await bm.locator("label").filter({ hasText: /^لعقد$/ }).click();
  await bm.locator("#contract").selectOption(contractId);
  const cv = bm.locator("#cvariant");
  if ((await cv.inputValue()) !== p!.variant_id) await cv.selectOption(p!.variant_id);
  const q = bm.locator('input[id^="q-"]').first();
  await q.fill("2");
  await bm.locator('input[aria-label="ملف PDF"]').setInputFiles(PDF);
  await expect(bm.getByText(PDF.name)).toBeVisible();
  await bm.getByRole("button", { name: "إرسال للمصنع" }).click();
  await expect(bm).toHaveURL(/\/production\/[0-9a-f-]{36}/);
  const requestId = bm.url().match(/production\/([0-9a-f-]{36})/)![1]!;
  const [req] = await sql<{ code: string }>(`SELECT code FROM production_requests WHERE id = $1`, [requestId]);

  const factory = await login(browser, "factory");
  await factoryMakesReady(factory, requestId, true);

  const wh = await login(browser, "warehouse");
  await warehouseReceives(wh, req!.code);

  await bm.goto(`/contracts/${contractId}`);
  await expect(bm.getByText("جاهز للتسليم").first()).toBeVisible();
});

test("(c) display request without a contract, end to end: order → factory → warehouse → transfer → branch receives", async ({ browser }) => {
  const [v] = await warehouseVariants(0);
  const bm = await login(browser, "bm.hlw");
  await go(bm, "/production/new", 'input[aria-label="ملف PDF"]');
  await bm.locator("label").filter({ hasText: /^للعرض في الفرع$/ }).click();
  await pickVariant(bm, v!);
  await bm.locator("#sets").fill("1");
  await bm.getByRole("button", { name: "إرسال للمصنع" }).click();
  await expect(bm).toHaveURL(/\/production\/[0-9a-f-]{36}/);
  const requestId = bm.url().match(/production\/([0-9a-f-]{36})/)![1]!;
  const [req] = await sql<{ code: string; purpose: string }>(`SELECT code, purpose::text FROM production_requests WHERE id = $1`, [requestId]);
  expect(req!.purpose).toBe("DISPLAY");

  const factory = await login(browser, "factory");
  await factoryMakesReady(factory, requestId, false);

  const wh = await login(browser, "warehouse");
  await warehouseReceives(wh, req!.code);
  await wh.locator("section").filter({ has: wh.getByRole("heading", { name: "تحويلات العرض" }) }).getByRole("link").first().click();
  await expect(wh).toHaveURL(/\/transfers\/[0-9a-f-]{36}/);
  const transferId = wh.url().match(/transfers\/([0-9a-f-]{36})/)![1]!;
  await confirm(wh, /^ابعت التحويل/, "ابعت");
  await expect(wh.getByText("في الطريق").first()).toBeVisible();

  await go(bm, `/transfers/${transferId}`, "#manual-scan");
  const serials = [...new Set((await bm.locator("section li bdi").allInnerTexts()).map((s) => s.trim()).filter((s) => /^U-\d+$/.test(s)))];
  expect(serials.length).toBeGreaterThan(0);
  for (const s of serials) await scan(bm, s);
  // receiving the last unit closes the transfer on its own
  await expect(bm.getByRole("button", { name: "قفل الاستلام" })).toHaveCount(0);
  await expect(bm.getByText(`اتستلم ${serials.length} من ${serials.length}`)).toBeVisible();

  const units = await sql<{ status: string; code: string }>(
    `SELECT u.status::text, l.code FROM stock_units u JOIN locations l ON l.id = u.location_id WHERE u.serial = ANY($1)`,
    [serials],
  );
  expect(units.every((u) => u.status === "ON_DISPLAY" && u.code === "HLW")).toBe(true);
});

test("(d) count a branch → submit → warehouse manager approves the variance", async ({ browser }) => {
  const units = await sql<{ serial: string }>(
    `SELECT u.serial FROM stock_units u JOIN locations l ON l.id = u.location_id
      WHERE l.code = 'AIN' AND u.status IN ('IN_STOCK','ON_DISPLAY','DAMAGED') ORDER BY u.serial`,
  );
  expect(units.length).toBeGreaterThanOrEqual(2);
  const [ain] = await sql<{ id: string }>(`SELECT id FROM locations WHERE code = 'AIN'`);
  const [counterUser] = await sql<{ id: string }>(`SELECT id FROM users WHERE username = 'counter'`);

  const wh = await login(browser, "warehouse");
  await go(wh, "/counts", "#cl");
  await wh.locator("#cl").selectOption(ain!.id);
  await wh.locator("#cw").selectOption(counterUser!.id);
  await wh.getByRole("button", { name: "افتح الجلسة" }).click();
  await expect(wh).toHaveURL(/\/counts\/[0-9a-f-]{36}/);
  const countId = wh.url().match(/counts\/([0-9a-f-]{36})/)![1]!;

  const counter = await login(browser, "counter");
  await go(counter, `/counts/${countId}`, "#manual-scan");
  const missing = units.at(-1)!.serial;
  for (const u of units.slice(0, -1)) await scan(counter, u.serial);
  await confirm(counter, "خلّصت — ابعت للاعتماد", "ابعت للاعتماد");

  await wh.goto(`/counts/${countId}`);
  await expect(wh.getByText(missing).first()).toBeVisible();
  await wh.getByRole("button", { name: "اعتمد وعدّل 1 قطعة" }).click();
  await expect(wh.getByRole("heading", { name: "اللي اتعمل" })).toBeVisible();

  const [u] = await sql<{ status: string }>(`SELECT status::text FROM stock_units WHERE serial = $1`, [missing]);
  expect(u!.status).toBe("LOST");
  const [s] = await sql<{ status: string }>(`SELECT status::text FROM count_sessions WHERE id = $1`, [countId]);
  expect(s!.status).toBe("APPROVED");
});
