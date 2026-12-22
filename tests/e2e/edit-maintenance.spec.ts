import { expect, test, type Page } from "@playwright/test";
import { go, login, openFold, sql } from "./helpers";

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

/**
 * Owner 2026-12-21 (DECISIONS 113–116): the branch manager edits an open contract, a delivered
 * contract gets a maintenance visit scheduled and closed, and the two new reports open.
 */
test("branch manager edits an open contract: customer name and a piece taken off with a reason", async ({ browser }) => {
  const [c] = await sql<{ id: string; req: string; name: string }>(
    `SELECT c.id, r.id req, pt.name_ar name FROM contracts c
       JOIN locations l ON l.id = c.branch_id AND l.code = 'FSL'
       JOIN contract_requirements r ON r.contract_id = c.id AND r.qty_required - r.qty_delivered > 0
       JOIN piece_skus ps ON ps.id = r.piece_sku_id JOIN piece_types pt ON pt.id = ps.piece_type_id
      WHERE c.status = 'OPEN'
        AND (SELECT count(*) FROM contract_requirements r2 WHERE r2.contract_id = c.id AND r2.qty_required > 0) > 1
        AND NOT EXISTS (SELECT 1 FROM production_requests p WHERE p.contract_id = c.id AND p.status IN ('IN_PROGRESS','READY','RECEIVED'))
        AND NOT EXISTS (SELECT 1 FROM contract_outside_items o WHERE o.contract_id = c.id)
      ORDER BY c.created_at DESC LIMIT 1`,
  );
  expect(c).toBeTruthy();
  const page = await login(browser, "bm.fsl");
  await go(page, `/contracts/${c!.id}`, "main");
  await page.getByRole("link", { name: "عدّل العقد" }).first().click();
  await expect(page.locator("#cname")).toBeVisible();
  await page.locator("#cname").fill("عميل اتعدّل اسمه");
  await page.getByRole("button", { name: `شيل ${c!.name}` }).first().click();
  await page.locator("#ereason").fill("العميل مش عايز القطعة دي");
  await shot(page, "01-edit-contract");
  await page.getByRole("button", { name: "التالي: مراجعة" }).click();
  await expect(page.getByTestId("edit-review")).toBeVisible();
  await shot(page, "02-edit-review");
  await page.getByRole("button", { name: "احفظ التعديل" }).click();
  await openFold(page, "التعديلات على العقد");
  await expect(page.getByTestId("contract-edits").filter({ visible: true })).toContainText("العميل مش عايز القطعة دي");
  await expect(page.getByText("عميل اتعدّل اسمه").first()).toBeVisible();
  await shot(page, "03-contract-edits");
  await page.context().close();
});

test("a contract that went into manufacturing: pieces are locked, only the customer's data is editable (owner 2026-12-22)", async ({ browser }) => {
  const [c] = await sql<{ id: string; branch: string }>(
    `SELECT c.id, l.code branch FROM contracts c JOIN locations l ON l.id = c.branch_id
      WHERE c.status = 'OPEN'
        AND EXISTS (SELECT 1 FROM production_requests p WHERE p.contract_id = c.id AND p.status = 'IN_PROGRESS')
      ORDER BY c.created_at DESC LIMIT 1`,
  );
  expect(c).toBeTruthy();
  const page = await login(browser, `bm.${c!.branch.toLowerCase()}`);
  await go(page, `/contracts/${c!.id}/edit`, "main");
  await expect(page.getByTestId("edit-locked").filter({ visible: true })).toContainText("العقد دخل تصنيع");
  await expect(page.locator("#cname")).toBeVisible();
  await expect(page.getByRole("button", { name: "شيل الموديل كله" })).toHaveCount(0);
  await expect(page.locator("#ereason")).toHaveCount(0);
  await shot(page, "03b-edit-locked");
  await page.context().close();
});

test("maintenance on a delivered contract: recorded by the branch, scheduled and closed by the warehouse", async ({ browser }) => {
  const [c] = await sql<{ id: string; branch: string }>(
    `SELECT c.id, l.code branch FROM contracts c JOIN locations l ON l.id = c.branch_id
      WHERE c.status = 'DELIVERED' ORDER BY c.delivered_at DESC LIMIT 1`,
  );
  expect(c).toBeTruthy();
  const bm = await login(browser, `bm.${c!.branch.toLowerCase()}`);
  await go(bm, `/contracts/${c!.id}`, "main");
  await bm.getByRole("link", { name: "طلب صيانة" }).first().click();
  await bm.locator("input[type=checkbox]").first().check();
  await bm.getByText("كسر أو خدش").click();
  await bm.locator("#mproblem").fill("ضلفة الدولاب نازلة");
  await shot(bm, "04-maintenance-new");
  await bm.getByRole("button", { name: "سجّل طلب الصيانة" }).click();
  await expect(bm).toHaveURL(/\/maintenance\/[0-9a-f-]{36}/);
  const id = bm.url().split("/maintenance/")[1]!.split(/[?#]/)[0]!;
  await bm.context().close();

  const wh = await login(browser, "warehouse");
  await go(wh, "/maintenance", "main");
  await expect(wh.getByTestId("maintenance-card").filter({ visible: true }).first()).toBeVisible();
  await shot(wh, "05-maintenance-list");
  await go(wh, `/maintenance/${id}`, "main");
  await wh.getByRole("button", { name: "حدد مين يروح" }).click();
  const dialog = wh.getByRole("dialog");
  await dialog.locator("#mtyped").fill("عم سيد النجار");
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  await dialog.locator("#mdate").fill(tomorrow);
  await dialog.getByRole("button", { name: "احفظ" }).click();
  await expect(dialog).toBeHidden();
  await expect(wh.getByText("عم سيد النجار").first()).toBeVisible();
  await shot(wh, "06-maintenance-scheduled");
  await wh.getByRole("button", { name: "خلصت" }).click();
  await wh.getByRole("dialog").locator("#mnote").fill("اتغيّرت المفصلة واتظبطت الضلفة");
  await wh.getByRole("dialog").getByRole("button", { name: "اقفل الطلب" }).click();
  // The note is typed inside the dialog too: wait for the save to finish before reading the row.
  await expect(wh.getByRole("dialog")).toBeHidden();
  await expect(wh.getByText("اتغيّرت المفصلة واتظبطت الضلفة").first()).toBeVisible();
  await shot(wh, "07-maintenance-done");
  const rows = await sql<{ status: string }>(`SELECT status FROM maintenance_requests WHERE id = $1`, [id]);
  expect(rows[0]!.status).toBe("DONE");
  await wh.context().close();
});

test("the CEO opens the supplier report and the performance report", async ({ browser }) => {
  const page = await login(browser, "ceo");
  await go(page, "/reports", "main");
  await expect(page.getByTestId("open-report-suppliers")).toBeVisible();
  await go(page, "/reports/suppliers", "[data-testid=report-tiles]");
  await shot(page, "08-report-suppliers");
  await go(page, "/reports/performance", "[data-testid=report-tiles]");
  await expect(page.getByTestId("report-applied").filter({ visible: true })).toContainText("الشهر ده");
  await shot(page, "09-report-performance");
  await go(page, "/reports/performance?view=sales", "[data-testid=report-tiles]");
  await shot(page, "10-report-performance-sales");
  await page.context().close();
});
