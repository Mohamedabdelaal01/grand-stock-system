import { expect, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";

export const PASSWORD = "Demo@2026";

const dbUrl = () => `${process.env.E2E_DATABASE_BASE ?? "postgresql://grand:grand@localhost:5432"}/${process.env.E2E_DATABASE_NAME ?? "grand_e2e"}`;

/** Read-only lookups so a test can pick its data; every change goes through the UI. */
export async function sql<T extends Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: dbUrl() });
  await c.connect();
  try {
    return (await c.query<T>(q, params)).rows;
  } finally {
    await c.end();
  }
}

/** `desktop`: a computer screen (the factory sheet; on a phone the same requests are cards). */
export async function login(browser: Browser, username: string, opts: { desktop?: boolean } = {}): Promise<Page> {
  const ctx = await browser.newContext(opts.desktop ? { viewport: { width: 1366, height: 768 }, isMobile: false, hasTouch: false } : {});
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.locator("#login").fill(username);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("button[type=submit]").click();
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** Click a ConfirmAction trigger, then its confirm button inside the dialog. */
export async function confirm(page: Page, trigger: string | RegExp, confirmLabel: string, scope = page.locator("body")) {
  await scope.getByRole("button", { name: trigger }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: confirmLabel, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Type a serial into the scanner's manual box and wait for the result. */
export async function scan(page: Page, serial: string, ok = true) {
  const input = page.locator("#manual-scan");
  // A refresh pushed by a live event can briefly mount the page twice; wait for it to settle.
  await expect(input).toHaveCount(1);
  await input.fill(serial);
  await page.getByRole("button", { name: "سجّل", exact: true }).click();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("button", { name: "لحظة..." })).toHaveCount(0);
  // Read the result in one DOM snapshot: the last scan of a delivery or transfer closes it, and
  // the refreshed page drops the scanner at any moment.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          if (!document.querySelector("#manual-scan")) return "closed";
          const box = document.querySelector('[role="status"][aria-live="assertive"] > div');
          return box ? `${box.className} ${box.textContent}` : "";
        }),
      { message: `scan ${serial}` },
    )
    .toMatch(ok ? /bg-success-tint|closed/ : /bg-danger-tint/);
}

/**
 * Navigate and wait until the streamed page has settled: while the loading skeleton is swapped
 * for the page, the same element can briefly exist twice.
 */
export async function go(page: Page, url: string, ready: string) {
  await page.goto(url);
  await expect(page.locator(ready)).toHaveCount(1);
  await page.waitForFunction(() => {
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id).filter(Boolean);
    return ids.length === new Set(ids).size;
  });
}

/** DECISIONS 123: details that are folded on a page: open one by its title. */
export async function openFold(page: Page, title: string) {
  const summary = page.locator("details > summary").filter({ visible: true }).filter({ hasText: title }).first();
  await expect(summary).toBeVisible();
  if (!(await summary.evaluate((s) => (s.parentElement as HTMLDetailsElement).open))) await summary.click();
}

export const uniq = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}`;

/** A minimal valid PDF file. */
export const PDF = { name: "مواصفات.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n") };

/** A Cairo day `n` days from today (YYYY-MM-DD) for date inputs. */
export function inDays(n: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(Date.now() + n * 86400000));
}

/**
 * Follow-up 03 D3: open the delivery of a ready contract, scan every unit it lists, then press
 * "سلّم" once. Returns the delivered serials.
 */
/** `tickLast`: the last piece is ticked with its "اتمسح" button instead of a scan (owner 2026-12-18). */
export async function deliverWhole(page: Page, contractId: string, opts: { tickLast?: boolean } = {}) {
  await go(page, `/deliver/${contractId}`, "#manual-scan");
  // The page streams in: while both copies are in the DOM every serial would be read twice.
  await expect(page.getByTestId("deliver-units")).toHaveCount(1);
  const serials = (await page.locator('[data-testid="deliver-units"] li bdi').allInnerTexts()).map((s) => s.trim());
  expect(serials.length).toBeGreaterThan(0);
  const deliver = page.getByRole("button", { name: /^سلّم/ });
  await expect(deliver).toBeDisabled();
  for (const [i, s] of serials.entries()) {
    if (opts.tickLast && i === serials.length - 1) {
      await page.locator('[data-testid="deliver-units"] li', { hasText: s }).getByTestId("tick-unit").click();
    } else {
      await scan(page, s);
    }
    await expect(page.getByTestId("scan-count")).toHaveText(`اتمسح ${i + 1} من ${serials.length}`);
  }
  await deliver.click();
  await expect(page.getByText("العقد ده اتقفل")).toBeVisible({ timeout: 20_000 });
  return serials;
}

/** Factory opens the attached PDF (if any) and moves the request to READY. */
export async function factoryMakesReady(page: Page, requestId: string, expectPdf: boolean) {
  await page.goto(`/production/${requestId}`);
  if (expectPdf) {
    const href = await page.getByRole("link", { name: "افتح", exact: true }).getAttribute("href");
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
    expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  }
  // DECISIONS 103/110: upholstery is ordered from a supplier, then marked «المورد بعته».
  await expect(page.getByRole("button", { name: /ابدأ التصنيع|اتطلب من المورد/ })).toBeVisible();
  // Next may keep the previous page hidden in the DOM: act on the visible copy.
  const order = page.getByRole("button", { name: "اتطلب من المورد" }).filter({ visible: true });
  if (await order.count()) {
    await page.getByLabel("المورد", { exact: true }).filter({ visible: true }).selectOption("المصنع");
    await order.click();
    await expect(page.getByText("اتسجل — الحالة بقت تحت التصنيع")).toBeVisible();
    await confirm(page, "المورد بعته", "أيوه بعته", page.locator("main").filter({ visible: true }));
    await expect(page.getByText("المخزن جاله إشعار يستلمه")).toBeVisible();
    return;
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
export async function warehouseReceives(page: Page, requestCode: string) {
  // DECISIONS 104/110: wood READY is under "جاهز في المصنع", upholstery the supplier sent under "جايلي من موردين الانتريهات".
  await page.goto("/warehouse");
  await page.locator('#ready a, [data-testid="supplier-list"] a').filter({ visible: true }).filter({ hasText: requestCode }).first().click();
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

/** Contract form: find the model by typing, pick the finish, then a full set or one piece, and add it. */
export async function addContractLine(page: Page, l: { modelId: string; variantId: string; pieceSkuId?: string; qty: number }) {
  const [m] = await sql<{ code: string }>("SELECT code FROM product_models WHERE id = $1", [l.modelId]);
  await page.locator("#model-search").fill(m!.code);
  await page.locator(`[role="option"][data-model-id="${l.modelId}"]`).click();
  const d = page.getByTestId("draft").last();
  await d.locator('select[id^="finish-"]').selectOption(l.variantId);
  if (l.pieceSkuId) {
    await d.locator("label").filter({ hasText: /^قطع$/ }).click();
    await d.locator(`input[data-piece-sku="${l.pieceSkuId}"]`).fill(String(l.qty));
  } else {
    await d.locator('input[id^="qty-"]').fill(String(l.qty));
  }
  await page.getByRole("button", { name: /^ضيف .*للعقد$/ }).click();
}

/**
 * Contract review step (DECISIONS 101): the delivery date comes after the pieces and can't be
 * before the earliest day shown. Pick `days` from today, or that earliest day if it is later.
 */
export async function pickPromised(page: Page, days: number) {
  const input = page.locator("#cpromised");
  await expect(input).toBeVisible();
  await expect(input).toHaveAttribute("min", /\d{4}-\d\d-\d\d/);
  const min = (await input.getAttribute("min"))!;
  const want = inDays(days);
  await input.fill(want > min ? want : min);
  await expect(page.getByRole("button", { name: /سجّل|ابعت لمدير الفرع/ }).first()).toBeEnabled();
}
